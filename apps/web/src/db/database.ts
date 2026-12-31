import {
  addDays,
  computeNextOccurrence,
  createDefaultSettings,
  createId,
  DEFAULT_VOICE_SETTINGS,
  formatLocalDate,
  nowIso,
  type BackupSnapshot,
  type DidaImportResult,
  type FocusSession,
  type IcsSubscription,
  type KanbanColumn,
  type Priority,
  type Subtask,
  type SyncEntityType,
  type Task,
  type TaskList,
  type UserSettings,
} from '@ddji/core';
import Dexie, { type Table } from 'dexie';

export interface SyncMetaRecord { key: string; value: string; }
export interface DirtyRecord { id: string; entity: SyncEntityType | 'settings'; recordId: string; updatedAt: string; }

export class DdjiDatabase extends Dexie {
  lists!: Table<TaskList, string>;
  columns!: Table<KanbanColumn, string>;
  tasks!: Table<Task, string>;
  focusSessions!: Table<FocusSession, string>;
  icsSubscriptions!: Table<IcsSubscription, string>;
  settings!: Table<UserSettings & { id: string }, string>;
  syncMeta!: Table<SyncMetaRecord, string>;
  dirtyQueue!: Table<DirtyRecord, string>;

  constructor() {
    super('ddji-local');
    this.version(1).stores({
      lists: 'id, kind, sortOrder, updatedAt, deletedAt',
      columns: 'id, listId, sortOrder, updatedAt, deletedAt',
      tasks: 'id, listId, columnId, status, priority, dueDate, sortOrder, updatedAt, deletedAt',
      focusSessions: 'id, taskId, startedAt, updatedAt, deletedAt',
      icsSubscriptions: 'id, enabled, updatedAt, deletedAt',
      settings: 'id, updatedAt',
      syncMeta: 'key',
      dirtyQueue: 'id, entity, recordId, updatedAt',
    });
  }
}

export const db = new DdjiDatabase();
const SETTINGS_KEY = 'default';

const markDirty = (entity: SyncEntityType | 'settings', recordId: string, updatedAt: string) =>
  db.dirtyQueue.put({ id: `${entity}:${recordId}`, entity, recordId, updatedAt });

async function putDirty<T extends { id: string; updatedAt: string }>(
  table: Table<T, string>,
  entity: SyncEntityType,
  record: T,
): Promise<T> {
  await table.put(record);
  await markDirty(entity, record.id, record.updatedAt);
  return record;
}

async function patchDirty<T extends { id: string; updatedAt: string }>(
  table: Table<T, string>,
  entity: SyncEntityType,
  id: string,
  patch: NoInfer<Partial<T>>,
): Promise<T | undefined> {
  const existing = await table.get(id);
  if (!existing) return undefined;
  return putDirty(table, entity, { ...existing, ...patch, updatedAt: nowIso() });
}

let seedPromise: Promise<void> | null = null;

export function ensureSeeded(): Promise<void> {
  if (seedPromise) return seedPromise;
  seedPromise = (async () => {
    const now = nowIso();
    if ((await db.lists.count()) === 0) {
      const today = formatLocalDate(new Date());
      const workId = createId();
      const lifeId = createId();
      const cols: KanbanColumn[] = ['待处理', '进行中', '已完成'].map((name, i) => ({
        id: createId(), listId: workId, name, sortOrder: i, createdAt: now, updatedAt: now,
      }));
      const lists: TaskList[] = [
        { id: 'inbox', name: '收集箱', color: '#2563EB', kind: 'inbox', viewMode: 'list', sortOrder: 0, createdAt: now, updatedAt: now },
        { id: workId, name: '工作', color: '#059669', kind: 'custom', viewMode: 'kanban', sortOrder: 1, createdAt: now, updatedAt: now },
        { id: lifeId, name: '生活', color: '#D97706', kind: 'custom', viewMode: 'list', sortOrder: 2, createdAt: now, updatedAt: now },
      ];
      const baseTask = { status: 'todo' as const, allDay: true, tags: [] as string[], subtasks: [] as Subtask[], completedAt: null, createdAt: now, updatedAt: now };
      const tasks: Task[] = [
        {
          ...baseTask, id: createId(), listId: 'inbox', priority: 2, dueDate: today, sortOrder: 0, tags: ['引导'],
          title: '试试上方智能速记：输入「明天下午3点 开会 #工作 !高」',
          notes: '支持识别日期、时间段、重复规则（如「每个工作日」）、优先级（`!高`/`!中`/`!低`）、标签（`#标签`）与清单（`^清单名`）。',
          subtasks: [
            { id: createId(), title: '在日历视图中拖拽任务到时间块', completed: false, sortOrder: 0 },
            { id: createId(), title: '在设置里按需隐藏不用的模块', completed: false, sortOrder: 1 },
          ],
        },
        {
          ...baseTask, id: createId(), listId: workId, columnId: cols[1].id, priority: 3, dueDate: today,
          dueTime: '10:00', startTime: '10:00', durationMinutes: 60, allDay: false, sortOrder: 1, tags: ['工作'],
          title: '梳理本周关键优先级', notes: '在四象限视图中拖拽调整任务紧急程度。',
        },
        {
          ...baseTask, id: createId(), listId: workId, columnId: cols[0].id, priority: 1, dueDate: addDays(today, 1), sortOrder: 2, tags: ['迁移'],
          title: '导入滴答清单 CSV 历史任务', notes: '前往「设置 → 数据迁移」，一键上传滴答官方导出的 CSV 备份文件。',
        },
        {
          ...baseTask, id: createId(), listId: lifeId, priority: 0, dueDate: today,
          dueTime: '21:00', startTime: '21:00', durationMinutes: 30, allDay: false, sortOrder: 3, tags: ['阅读'],
          repeat: { frequency: 'daily', interval: 1 }, title: '晚间阅读 30 分钟', notes: '',
        },
      ];
      await db.transaction('rw', [db.lists, db.columns, db.tasks, db.settings], async () => {
        await db.lists.bulkPut(lists);
        await db.columns.bulkPut(cols);
        await db.tasks.bulkPut(tasks);
        await db.settings.put({ id: SETTINGS_KEY, ...createDefaultSettings(now) });
      });
    } else if (!(await db.settings.get(SETTINGS_KEY))) {
      await db.settings.put({ id: SETTINGS_KEY, ...createDefaultSettings(now) });
    }
  })();
  return seedPromise;
}

export async function getSettingsRecord(): Promise<UserSettings> {
  const rec = await db.settings.get(SETTINGS_KEY);
  if (!rec) return createDefaultSettings();
  const { id: _id, ...rest } = rec;
  return rest;
}

export async function updateSettings(patch: Partial<UserSettings>): Promise<UserSettings> {
  const cur = await getSettingsRecord();
  const next: UserSettings = {
    ...cur,
    ...patch,
    modules: { ...cur.modules, ...(patch.modules ?? {}) },
    ...(patch.voice || cur.voice
      ? { voice: { ...DEFAULT_VOICE_SETTINGS, ...(cur.voice ?? {}), ...(patch.voice ?? {}) } }
      : {}),
    updatedAt: nowIso(),
  };
  await db.settings.put({ id: SETTINGS_KEY, ...next });
  await markDirty('settings', SETTINGS_KEY, next.updatedAt);
  return next;
}

export async function createList(name: string, color: string, viewMode: 'list' | 'kanban' = 'list'): Promise<TaskList> {
  const now = nowIso();
  const list = await putDirty(db.lists, 'lists', {
    id: createId(), name: name.trim(), color, kind: 'custom', viewMode,
    sortOrder: await db.lists.count(), createdAt: now, updatedAt: now,
  });
  if (viewMode === 'kanban') await ensureDefaultColumns(list.id);
  return list;
}

export const updateList = (id: string, patch: Partial<Pick<TaskList, 'name' | 'color' | 'viewMode' | 'sortOrder'>>) =>
  patchDirty(db.lists, 'lists', id, patch);

export async function deleteList(id: string) {
  const existing = await db.lists.get(id);
  if (!existing || existing.kind === 'inbox') return;
  const now = nowIso();
  await db.transaction('rw', [db.lists, db.tasks, db.columns, db.dirtyQueue], async () => {
    await putDirty(db.lists, 'lists', { ...existing, deletedAt: now, updatedAt: now });
    for (const t of await db.tasks.where('listId').equals(id).toArray()) {
      if (!t.deletedAt) await putDirty(db.tasks, 'tasks', { ...t, listId: 'inbox', columnId: null, updatedAt: now });
    }
    for (const c of await db.columns.where('listId').equals(id).toArray()) {
      if (!c.deletedAt) await putDirty(db.columns, 'columns', { ...c, deletedAt: now, updatedAt: now });
    }
  });
}

export async function ensureDefaultColumns(listId: string): Promise<KanbanColumn[]> {
  const existing = (await db.columns.where('listId').equals(listId).toArray()).filter((c) => !c.deletedAt);
  if (existing.length > 0) return existing.sort((a, b) => a.sortOrder - b.sortOrder);
  const now = nowIso();
  const cols = ['待处理', '进行中', '已完成'].map((name, i) => ({
    id: createId(), listId, name, sortOrder: i, createdAt: now, updatedAt: now,
  }));
  for (const c of cols) await putDirty(db.columns, 'columns', c);
  return cols;
}

export async function createColumn(listId: string, name: string): Promise<KanbanColumn> {
  const existing = (await db.columns.where('listId').equals(listId).toArray()).filter((c) => !c.deletedAt);
  const now = nowIso();
  return putDirty(db.columns, 'columns', {
    id: createId(), listId, name: name.trim(), sortOrder: existing.length, createdAt: now, updatedAt: now,
  });
}

export const updateColumn = (id: string, patch: Partial<Pick<KanbanColumn, 'name' | 'sortOrder' | 'color'>>) =>
  patchDirty(db.columns, 'columns', id, patch);

export async function deleteColumn(id: string) {
  const existing = await db.columns.get(id);
  if (!existing) return;
  const now = nowIso();
  await db.transaction('rw', [db.columns, db.tasks, db.dirtyQueue], async () => {
    await putDirty(db.columns, 'columns', { ...existing, deletedAt: now, updatedAt: now });
    for (const t of await db.tasks.where('columnId').equals(id).toArray()) {
      if (!t.deletedAt) await putDirty(db.tasks, 'tasks', { ...t, columnId: null, updatedAt: now });
    }
  });
}

export interface CreateTaskInput {
  listId: string;
  columnId?: string | null;
  title: string;
  notes?: string;
  priority?: Priority;
  dueDate?: string | null;
  dueTime?: string | null;
  startDate?: string | null;
  startTime?: string | null;
  durationMinutes?: number | null;
  allDay?: boolean;
  repeat?: Task['repeat'];
  tags?: string[];
  subtasks?: Subtask[];
  reminderOffsetMinutes?: number | null;
}

export function createTask(input: CreateTaskInput): Promise<Task> {
  const now = nowIso();
  return putDirty(db.tasks, 'tasks', {
    id: createId(), listId: input.listId, columnId: input.columnId ?? null,
    title: input.title.trim(), notes: input.notes ?? '', priority: input.priority ?? 0,
    status: 'todo', dueDate: input.dueDate ?? null, dueTime: input.dueTime ?? null,
    startDate: input.startDate ?? input.dueDate ?? null, startTime: input.startTime ?? input.dueTime ?? null,
    durationMinutes: input.durationMinutes ?? null, allDay: input.allDay ?? !input.dueTime,
    repeat: input.repeat ?? null, tags: input.tags ?? [], subtasks: input.subtasks ?? [],
    reminderOffsetMinutes: input.reminderOffsetMinutes ?? null, sortOrder: Date.now(),
    completedAt: null, createdAt: now, updatedAt: now,
  });
}

export const updateTask = (id: string, patch: Partial<Omit<Task, 'id' | 'createdAt'>>) =>
  patchDirty(db.tasks, 'tasks', id, patch);

export const deleteTask = async (id: string) => { await patchDirty(db.tasks, 'tasks', id, { deletedAt: nowIso() }); };
export const restoreTask = async (id: string) => { await patchDirty(db.tasks, 'tasks', id, { deletedAt: null }); };
export const permanentlyDeleteTask = async (id: string) => { await db.tasks.delete(id); };

export async function emptyTrash(): Promise<number> {
  const deleted = (await db.tasks.toArray()).filter((t) => Boolean(t.deletedAt));
  if (deleted.length === 0) return 0;
  await db.tasks.bulkDelete(deleted.map((t) => t.id));
  return deleted.length;
}

export async function duplicateTask(id: string): Promise<Task | undefined> {
  const src = await db.tasks.get(id);
  if (!src) return undefined;
  const now = nowIso();
  return putDirty(db.tasks, 'tasks', {
    ...src,
    id: createId(),
    title: `${src.title} (副本)`,
    status: 'todo',
    completedAt: null,
    subtasks: src.subtasks.map((s) => ({ ...s, id: createId(), completed: false })),
    sortOrder: Date.now(),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  });
}

export async function bulkUpdateTasks(ids: string[], patch: Partial<Omit<Task, 'id' | 'createdAt'>>): Promise<void> {
  const now = nowIso();
  await db.transaction('rw', [db.tasks, db.dirtyQueue], async () => {
    for (const id of ids) {
      const t = await db.tasks.get(id);
      if (t && !t.deletedAt) await putDirty(db.tasks, 'tasks', { ...t, ...patch, updatedAt: now });
    }
  });
}

export async function bulkDeleteTasks(ids: string[]): Promise<void> {
  await bulkUpdateTasks(ids, { deletedAt: nowIso() });
}

export async function toggleTaskComplete(id: string): Promise<{ task: Task; nextTask?: Task } | null> {
  const existing = await db.tasks.get(id);
  if (!existing) return null;
  const now = nowIso();
  const completing = existing.status !== 'completed';
  const updated: Task = {
    ...existing, status: completing ? 'completed' : 'todo', completedAt: completing ? now : null, updatedAt: now,
  };
  let nextTask: Task | undefined;
  if (completing && existing.repeat) {
    const nextDate = computeNextOccurrence(existing.dueDate, existing.repeat);
    if (nextDate) {
      nextTask = {
        ...existing, id: createId(), status: 'todo', dueDate: nextDate, startDate: nextDate,
        subtasks: existing.subtasks.map((s) => ({ ...s, id: createId(), completed: false })),
        completedAt: null, createdAt: now, updatedAt: now, sortOrder: existing.sortOrder + 1,
      };
    }
  }
  await db.transaction('rw', [db.tasks, db.dirtyQueue], async () => {
    await putDirty(db.tasks, 'tasks', updated);
    if (nextTask) await putDirty(db.tasks, 'tasks', nextTask);
  });
  return { task: updated, nextTask };
}

export const recordFocusSession = (session: Omit<FocusSession, 'id' | 'createdAt' | 'updatedAt'>) => {
  const now = nowIso();
  return putDirty(db.focusSessions, 'focusSessions', { ...session, id: createId(), createdAt: now, updatedAt: now });
};

export const addIcsSubscription = (name: string, url: string, color: string) => {
  const now = nowIso();
  return putDirty(db.icsSubscriptions, 'icsSubscriptions', {
    id: createId(), name: name.trim(), url: url.trim(), color, enabled: true, createdAt: now, updatedAt: now,
  });
};

export const toggleIcsSubscription = (id: string, enabled: boolean) =>
  patchDirty(db.icsSubscriptions, 'icsSubscriptions', id, { enabled });

export const deleteIcsSubscription = (id: string) =>
  patchDirty(db.icsSubscriptions, 'icsSubscriptions', id, { deletedAt: nowIso() });

export async function commitDidaImport(result: DidaImportResult): Promise<void> {
  const now = nowIso();
  await db.transaction('rw', [db.lists, db.columns, db.tasks, db.dirtyQueue], async () => {
    for (const l of result.lists) await putDirty(db.lists, 'lists', { ...l, updatedAt: now });
    for (const c of result.columns) await putDirty(db.columns, 'columns', { ...c, updatedAt: now });
    for (const t of result.tasks) await putDirty(db.tasks, 'tasks', { ...t, updatedAt: now });
  });
}

export async function restoreJsonBackup(snapshot: BackupSnapshot): Promise<void> {
  const now = nowIso();
  await db.transaction(
    'rw',
    [db.lists, db.columns, db.tasks, db.focusSessions, db.icsSubscriptions, db.settings, db.dirtyQueue],
    async () => {
      for (const l of snapshot.lists) await putDirty(db.lists, 'lists', { ...l, updatedAt: now });
      for (const c of snapshot.columns) await putDirty(db.columns, 'columns', { ...c, updatedAt: now });
      for (const t of snapshot.tasks) await putDirty(db.tasks, 'tasks', { ...t, updatedAt: now });
      for (const s of snapshot.focusSessions) await putDirty(db.focusSessions, 'focusSessions', { ...s, updatedAt: now });
      for (const i of snapshot.icsSubscriptions) await putDirty(db.icsSubscriptions, 'icsSubscriptions', { ...i, updatedAt: now });
      if (snapshot.settings) {
        await db.settings.put({ id: SETTINGS_KEY, ...snapshot.settings, updatedAt: now });
        await markDirty('settings', SETTINGS_KEY, now);
      }
    },
  );
}

export async function buildBackupSnapshot(): Promise<BackupSnapshot> {
  const [lists, columns, tasks, focusSessions, icsSubscriptions, settings] = await Promise.all([
    db.lists.toArray(), db.columns.toArray(), db.tasks.toArray(),
    db.focusSessions.toArray(), db.icsSubscriptions.toArray(), getSettingsRecord(),
  ]);
  const active = <T extends { deletedAt?: string | null }>(arr: T[]) => arr.filter((x) => !x.deletedAt);
  return {
    app: 'ddji', schemaVersion: 1, exportedAt: nowIso(),
    lists: active(lists), columns: active(columns), tasks: active(tasks),
    focusSessions: active(focusSessions), icsSubscriptions: active(icsSubscriptions), settings,
  };
}

export const getSyncMeta = async (key: string) => (await db.syncMeta.get(key))?.value ?? null;
export const setSyncMeta = async (key: string, value: string) => { await db.syncMeta.put({ key, value }); };
