import {
  computeReminderAtIso,
  nowIso,
  shouldApplyRemote,
  type FocusSession,
  type IcsSubscription,
  type KanbanColumn,
  type Priority,
  type RepeatRule,
  type Subtask,
  type SyncPushResponse,
  type SyncPushResultBucket,
  type Task,
  type TaskList,
  type UserSettings,
} from '@ddji/core';
import { Hono } from 'hono';
import { z } from 'zod';
import { getTimezoneOffsetMinutes, type AppEnv } from '../env.js';
import { requireAuth } from '../lib/auth.js';

const reqStr = (max: number) => z.string().min(1).max(max);
const optStr = (max: number) => z.string().max(max).nullable().optional();
const intRange = (min: number, max: number) => z.number().int().min(min).max(max);
const idStr = reqStr(128);
const isoStr = reqStr(64);
const nullableIso = isoStr.nullable().optional();
const baseFields = { id: idStr, createdAt: isoStr, updatedAt: isoStr, deletedAt: nullableIso };

const listSchema = z.object({
  ...baseFields,
  name: reqStr(120),
  color: reqStr(32),
  icon: optStr(64),
  kind: z.enum(['inbox', 'custom']),
  viewMode: z.enum(['list', 'kanban']),
  sortOrder: z.number().int(),
});

const columnSchema = z.object({
  ...baseFields,
  listId: idStr,
  name: reqStr(80),
  color: optStr(32),
  sortOrder: z.number().int(),
});

const repeatSchema = z.object({
  frequency: z.enum(['daily', 'weekdays', 'weekly', 'monthly', 'yearly']),
  interval: intRange(1, 365).optional(),
  daysOfWeek: z.array(intRange(0, 6)).optional(),
  dayOfMonth: intRange(1, 31).optional(),
  endDate: optStr(32),
  from: z.enum(['due', 'completed']).optional(),
}).nullable().optional();

const subtaskSchema = z.object({ id: idStr, title: z.string().max(300), completed: z.boolean(), sortOrder: z.number().int() });

const taskSchema = z.object({
  ...baseFields,
  listId: idStr,
  columnId: optStr(128),
  title: reqStr(500),
  notes: z.string().max(20000).default(''),
  priority: intRange(0, 3),
  status: z.enum(['todo', 'completed']),
  dueDate: optStr(32),
  dueTime: optStr(16),
  startDate: optStr(32),
  startTime: optStr(16),
  durationMinutes: intRange(1, 1440).nullable().optional(),
  allDay: z.boolean(),
  repeat: repeatSchema,
  tags: z.array(z.string().max(64)).max(50).default([]),
  subtasks: z.array(subtaskSchema).max(200).default([]),
  reminderOffsetMinutes: intRange(0, 10080).nullable().optional(),
  pinned: z.boolean().optional(),
  sortOrder: z.number().int().default(0),
  completedAt: nullableIso,
});

const focusSchema = z.object({
  ...baseFields,
  taskId: optStr(128),
  mode: z.enum(['pomodoro', 'stopwatch']),
  targetMinutes: intRange(1, 360),
  durationSeconds: intRange(0, 86400),
  startedAt: isoStr,
  endedAt: isoStr,
  completed: z.boolean(),
  note: z.string().max(500).optional(),
});

const icsSchema = z.object({
  ...baseFields,
  name: reqStr(120),
  url: z.string().url().max(1024),
  color: reqStr(32),
  enabled: z.boolean(),
  lastSyncedAt: nullableIso,
});

const settingsSchema = z.object({
  theme: z.enum(['light', 'dark', 'system']),
  modules: z.object({ calendar: z.boolean(), matrix: z.boolean(), kanban: z.boolean(), focus: z.boolean() }),
  pomodoroMinutes: intRange(5, 180),
  shortBreakMinutes: intRange(1, 60),
  longBreakMinutes: intRange(1, 90),
  weekdayStart: z.union([z.literal(0), z.literal(1)]),
  showLunar: z.boolean(),
  showHolidays: z.boolean(),
  browserNotifications: z.boolean(),
  voice: z.object({
    provider: z.enum(['siliconflow', 'workers_ai', 'openai_compatible', 'browser']),
    endpoint: z.string().max(512),
    model: z.string().max(128),
    autoSubmit: z.boolean(),
  }).optional(),
  updatedAt: isoStr,
}).nullable().optional();

const pushSchema = z.object({
  changes: z.object({
    lists: z.array(listSchema).max(500).optional(),
    columns: z.array(columnSchema).max(500).optional(),
    tasks: z.array(taskSchema).max(1000).optional(),
    focusSessions: z.array(focusSchema).max(1000).optional(),
    icsSubscriptions: z.array(icsSchema).max(200).optional(),
    settings: settingsSchema,
  }),
});

type Row = Record<string, unknown>;
type Cursor = { updatedAt: string; id: string };

const parseCursor = (raw?: string | null): Cursor => {
  if (!raw) return { updatedAt: '', id: '' };
  const idx = raw.indexOf('|');
  return idx === -1 ? { updatedAt: raw, id: '' } : { updatedAt: raw.slice(0, idx), id: raw.slice(idx + 1) };
};

const cmpCursor = (a: Cursor, b: Cursor): number =>
  a.updatedAt !== b.updatedAt ? a.updatedAt.localeCompare(b.updatedAt) : a.id.localeCompare(b.id);

const safeJson = <T>(raw: unknown, fallback: T): T => {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
};

const colStr = (v: unknown): string | null => (v ? String(v) : null);
const colNum = (v: unknown): number | null => (v == null ? null : Number(v));
const mapBase = (r: Row) => ({
  id: String(r.id),
  userId: String(r.user_id),
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at),
  deletedAt: colStr(r.deleted_at),
});

function buildUpsertSql(table: string, cols: readonly string[], extraSet?: string): string {
  const updates = cols.filter((c) => c !== 'id' && c !== 'user_id' && c !== 'created_at').map((c) => `${c} = excluded.${c}`);
  if (extraSet) updates.push(extraSet);
  return `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ON CONFLICT(id) DO UPDATE SET ${updates.join(', ')} WHERE ${table}.user_id = excluded.user_id`;
}

const UPSERT_SQL = {
  lists: buildUpsertSql('lists', ['id', 'user_id', 'name', 'color', 'icon', 'kind', 'view_mode', 'sort_order', 'created_at', 'updated_at', 'deleted_at']),
  columns: buildUpsertSql('kanban_columns', ['id', 'user_id', 'list_id', 'name', 'color', 'sort_order', 'created_at', 'updated_at', 'deleted_at']),
  tasks: buildUpsertSql(
    'tasks',
    [
      'id', 'user_id', 'list_id', 'column_id', 'title', 'notes', 'priority', 'status',
      'due_date', 'due_time', 'start_date', 'start_time', 'duration_minutes', 'all_day',
      'repeat_json', 'tags_json', 'subtasks_json', 'reminder_offset_minutes', 'reminder_at',
      'pinned', 'sort_order', 'completed_at', 'created_at', 'updated_at', 'deleted_at',
    ],
    'reminder_sent_at = CASE WHEN tasks.reminder_at IS NOT excluded.reminder_at THEN NULL ELSE tasks.reminder_sent_at END',
  ),
  focusSessions: buildUpsertSql('focus_sessions', ['id', 'user_id', 'task_id', 'mode', 'target_minutes', 'duration_seconds', 'started_at', 'ended_at', 'completed', 'note', 'created_at', 'updated_at', 'deleted_at']),
  icsSubscriptions: buildUpsertSql('ics_subscriptions', ['id', 'user_id', 'name', 'url', 'color', 'enabled', 'last_synced_at', 'created_at', 'updated_at', 'deleted_at']),
} as const;

async function upsertWithLww<T extends { id: string; updatedAt: string }>(
  db: D1Database,
  userId: string,
  table: string,
  items: T[] | undefined,
  bucket: SyncPushResultBucket,
  sql: string,
  toParams: (item: T) => unknown[],
): Promise<void> {
  for (const item of items ?? []) {
    const existing = await db
      .prepare(`SELECT user_id, updated_at FROM ${table} WHERE id = ?`)
      .bind(item.id)
      .first<{ user_id: string; updated_at: string }>();
    if (existing && (existing.user_id !== userId || !shouldApplyRemote(existing.updated_at, item.updatedAt))) {
      bucket.rejected.push(item.id);
      continue;
    }
    await db.prepare(sql).bind(...toParams(item)).run();
    bucket.accepted.push(item.id);
  }
}

export const syncRoutes = new Hono<AppEnv>();
syncRoutes.use('*', requireAuth);

syncRoutes.get('/pull', async (c) => {
  const userId = c.get('userId');
  const cursor = parseCursor(c.req.query('cursor'));
  const limit = Math.min(500, Math.max(1, Number.parseInt(c.req.query('limit') ?? '200', 10) || 200));

  const queryAfter = (table: string) =>
    c.env.DB.prepare(
      `SELECT * FROM ${table} WHERE user_id = ? AND (updated_at > ? OR (updated_at = ? AND id > ?)) ORDER BY updated_at ASC, id ASC LIMIT ?`,
    )
      .bind(userId, cursor.updatedAt, cursor.updatedAt, cursor.id, limit + 1)
      .all<Row>();

  const [listsRes, colsRes, tasksRes, focusRes, icsRes, settingsRow] = await Promise.all([
    queryAfter('lists'),
    queryAfter('kanban_columns'),
    queryAfter('tasks'),
    queryAfter('focus_sessions'),
    queryAfter('ics_subscriptions'),
    c.env.DB.prepare(`SELECT settings_json, updated_at FROM user_settings WHERE user_id = ?`)
      .bind(userId)
      .first<{ settings_json: string; updated_at: string }>(),
  ]);

  const hasMore = [listsRes, colsRes, tasksRes, focusRes, icsRes].some((r) => r.results.length > limit);
  let maxCursor = cursor;
  let minTruncated: Cursor | null = null;

  const take = <T>(res: { results: Row[] }, map: (r: Row) => T): T[] => {
    const sliced = res.results.slice(0, limit);
    if (sliced.length) {
      const last = sliced[sliced.length - 1];
      const cur = { updatedAt: String(last.updated_at), id: String(last.id) };
      if (cmpCursor(cur, maxCursor) > 0) maxCursor = cur;
      if (res.results.length > limit && (!minTruncated || cmpCursor(cur, minTruncated) < 0)) minTruncated = cur;
    }
    return sliced.map(map);
  };

  const lists: TaskList[] = take(listsRes, (r) => ({
    ...mapBase(r), name: String(r.name), color: String(r.color), icon: colStr(r.icon),
    kind: r.kind === 'inbox' ? 'inbox' : 'custom', viewMode: r.view_mode === 'kanban' ? 'kanban' : 'list', sortOrder: Number(r.sort_order),
  }));
  const columns: KanbanColumn[] = take(colsRes, (r) => ({
    ...mapBase(r), listId: String(r.list_id), name: String(r.name), color: colStr(r.color), sortOrder: Number(r.sort_order),
  }));
  const tasks: Task[] = take(tasksRes, (r) => ({
    ...mapBase(r), listId: String(r.list_id), columnId: colStr(r.column_id), title: String(r.title), notes: String(r.notes ?? ''),
    priority: Math.max(0, Math.min(3, Number(r.priority))) as Priority, status: r.status === 'completed' ? 'completed' : 'todo',
    dueDate: colStr(r.due_date), dueTime: colStr(r.due_time), startDate: colStr(r.start_date), startTime: colStr(r.start_time),
    durationMinutes: colNum(r.duration_minutes), allDay: Boolean(r.all_day),
    repeat: safeJson<RepeatRule | null>(r.repeat_json, null), tags: safeJson<string[]>(r.tags_json, []),
    subtasks: safeJson<Subtask[]>(r.subtasks_json, []), reminderOffsetMinutes: colNum(r.reminder_offset_minutes),
    pinned: Boolean(r.pinned), sortOrder: Number(r.sort_order), completedAt: colStr(r.completed_at),
  }));
  const focusSessions: FocusSession[] = take(focusRes, (r) => ({
    ...mapBase(r), taskId: colStr(r.task_id), mode: r.mode === 'stopwatch' ? 'stopwatch' : 'pomodoro',
    targetMinutes: Number(r.target_minutes), durationSeconds: Number(r.duration_seconds),
    startedAt: String(r.started_at), endedAt: String(r.ended_at), completed: Boolean(r.completed), note: r.note ? String(r.note) : undefined,
  }));
  const icsSubscriptions: IcsSubscription[] = take(icsRes, (r) => ({
    ...mapBase(r), name: String(r.name), url: String(r.url), color: String(r.color), enabled: Boolean(r.enabled), lastSyncedAt: colStr(r.last_synced_at),
  }));
  const settings =
    settingsRow && (!cursor.updatedAt || settingsRow.updated_at > cursor.updatedAt)
      ? safeJson<UserSettings | null>(settingsRow.settings_json, null)
      : null;

  const next = minTruncated ?? maxCursor;
  return c.json({
    changes: { lists, columns, tasks, focusSessions, icsSubscriptions, settings },
    nextCursor: `${next.updatedAt}|${next.id}`,
    hasMore,
    serverTime: nowIso(),
  });
});

syncRoutes.post('/push', async (c) => {
  const userId = c.get('userId');
  const parsed = pushSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: '同步数据结构不合法', details: parsed.error.flatten() }, 400);

  const results: SyncPushResponse['results'] = {
    lists: { accepted: [], rejected: [] },
    columns: { accepted: [], rejected: [] },
    tasks: { accepted: [], rejected: [] },
    focusSessions: { accepted: [], rejected: [] },
    icsSubscriptions: { accepted: [], rejected: [] },
  };
  const { changes } = parsed.data;
  const db = c.env.DB;
  const tzOffset = getTimezoneOffsetMinutes(c.env);

  await upsertWithLww(db, userId, 'lists', changes.lists, results.lists, UPSERT_SQL.lists, (x) => [
    x.id, userId, x.name, x.color, x.icon ?? null, x.kind, x.viewMode, x.sortOrder, x.createdAt, x.updatedAt, x.deletedAt ?? null,
  ]);
  await upsertWithLww(db, userId, 'kanban_columns', changes.columns, results.columns, UPSERT_SQL.columns, (x) => [
    x.id, userId, x.listId, x.name, x.color ?? null, x.sortOrder, x.createdAt, x.updatedAt, x.deletedAt ?? null,
  ]);
  await upsertWithLww(db, userId, 'tasks', changes.tasks, results.tasks, UPSERT_SQL.tasks, (x) => [
    x.id, userId, x.listId, x.columnId ?? null, x.title, x.notes, x.priority, x.status,
    x.dueDate ?? null, x.dueTime ?? null, x.startDate ?? null, x.startTime ?? null,
    x.durationMinutes ?? null, x.allDay ? 1 : 0, x.repeat ? JSON.stringify(x.repeat) : null,
    JSON.stringify(x.tags), JSON.stringify(x.subtasks), x.reminderOffsetMinutes ?? null,
    computeReminderAtIso(
      { dueDate: x.dueDate ?? null, dueTime: x.dueTime ?? null, allDay: x.allDay, reminderOffsetMinutes: x.reminderOffsetMinutes ?? null, status: x.status, deletedAt: x.deletedAt ?? null },
      tzOffset,
    ),
    x.pinned ? 1 : 0, x.sortOrder, x.completedAt ?? null, x.createdAt, x.updatedAt, x.deletedAt ?? null,
  ]);
  await upsertWithLww(db, userId, 'focus_sessions', changes.focusSessions, results.focusSessions, UPSERT_SQL.focusSessions, (x) => [
    x.id, userId, x.taskId ?? null, x.mode, x.targetMinutes, x.durationSeconds,
    x.startedAt, x.endedAt, x.completed ? 1 : 0, x.note ?? null, x.createdAt, x.updatedAt, x.deletedAt ?? null,
  ]);
  await upsertWithLww(db, userId, 'ics_subscriptions', changes.icsSubscriptions, results.icsSubscriptions, UPSERT_SQL.icsSubscriptions, (x) => [
    x.id, userId, x.name, x.url, x.color, x.enabled ? 1 : 0, x.lastSyncedAt ?? null, x.createdAt, x.updatedAt, x.deletedAt ?? null,
  ]);

  let settingsAccepted = false;
  if (changes.settings) {
    const incoming = changes.settings;
    const existing = await db.prepare(`SELECT updated_at FROM user_settings WHERE user_id = ?`).bind(userId).first<{ updated_at: string }>();
    if (!existing || shouldApplyRemote(existing.updated_at, incoming.updatedAt)) {
      await db
        .prepare(`INSERT INTO user_settings (user_id, settings_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at`)
        .bind(userId, JSON.stringify(incoming), incoming.updatedAt)
        .run();
      settingsAccepted = true;
    }
  }

  return c.json({ results, settingsAccepted, serverTime: nowIso() } satisfies SyncPushResponse);
});
