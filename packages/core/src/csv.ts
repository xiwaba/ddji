import { createId, formatLocalDate, nowIso, pad2 } from './id.js';
import { formatRepeatRuleLabel, formatRRule, parseRRule } from './repeat.js';
import {
  createDefaultSettings,
  PRIORITY_META,
  type BackupSnapshot,
  type KanbanColumn,
  type Priority,
  type Subtask,
  type Task,
  type TaskList,
} from './types.js';

/** RFC 4180 CSV 解析器（完整支持引号转义与单元格内换行） */
export function parseCsvRows(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const pushRow = () => {
    row.push(field);
    rows.push(row);
    row = [];
    field = '';
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') inQuotes = false;
      else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      pushRow();
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
    } else field += ch;
  }

  if (field.length > 0 || row.length > 0) pushRow();
  return rows;
}

const escapeCsvCell = (value: string | number | boolean | null | undefined): string => {
  const str = value == null ? '' : String(value);
  return /[",\r\n]/.test(str) ? `"${str.replaceAll('"', '""')}"` : str;
};

function parseDidaDateTime(raw?: string): { date: string | null; time: string | null } {
  const s = raw?.trim();
  if (!s) return { date: null, time: null };
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?)?/.exec(s);
  if (!m) return { date: null, time: null };
  const ms = s.includes('T') ? Date.parse(s.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')) : Number.NaN;
  if (!Number.isNaN(ms)) {
    const dt = new Date(ms);
    return { date: formatLocalDate(dt), time: `${pad2(dt.getHours())}:${pad2(dt.getMinutes())}` };
  }
  return { date: m[1], time: m[2] && m[3] ? `${m[2]}:${m[3]}` : null };
}

const toDidaIso = (raw: string, fallback: string): string => {
  const p = parseDidaDateTime(raw);
  return p.date ? `${p.date}T${p.time ?? '00:00'}:00.000Z` : fallback;
};

const mapDidaPriority = (raw?: string): Priority => {
  const n = Number.parseInt((raw ?? '0').trim(), 10);
  return n >= 5 ? 3 : n >= 3 ? 2 : n >= 1 ? 1 : 0;
};

function extractChecklistFromContent(content: string): { notes: string; subtasks: Subtask[] } {
  const subtasks: Subtask[] = [];
  const noteLines: string[] = [];
  // 兼容滴答清单导出中真实换行与字面量 \r / \n 转义换行
  for (const line of content.replace(/\\r\\n|\\n|\\r/g, '\n').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (/^[▪▫•□■☑✓✔]\s*/.test(trimmed)) {
      const title = trimmed.replace(/^[▪▫•□■☑✓✔]\s*/, '').trim();
      if (title) subtasks.push({ id: createId(), title, completed: /^[▪■☑✓✔]/.test(trimmed), sortOrder: subtasks.length });
    } else {
      noteLines.push(line);
    }
  }
  return { notes: noteLines.join('\n').trim(), subtasks };
}

const LIST_PALETTE = ['#2563EB', '#059669', '#D97706', '#7C3AED', '#DB2777', '#0891B2'];
const DIDA_COL_ALIASES = {
  list: ['list name', '清单名称', '清单'], title: ['title', '标题'], kind: ['kind', '类型'],
  tags: ['tags', '标签'], content: ['content', '内容', '备注'], checklist: ['is check list', '检查项'],
  startDate: ['start date', '开始日期'], dueDate: ['due date', '截止日期'], repeat: ['repeat', '重复'],
  priority: ['priority', '优先级'], status: ['status', '状态'], created: ['created time', '创建时间'],
  completed: ['completed time', '完成时间'], allDay: ['is all day', '全天'], column: ['column name', '分组名称', '列名称'],
  taskId: ['taskid', 'task id', 'id'], parentId: ['parent id', 'parentid', '父任务id'],
} as const;
type DidaColKey = keyof typeof DIDA_COL_ALIASES;

export interface DidaImportResult {
  lists: TaskList[];
  columns: KanbanColumn[];
  tasks: Task[];
  stats: {
    importedTasks: number;
    importedLists: number;
    importedColumns: number;
    importedSubtasks: number;
    skippedNotes: number;
    skippedEmpty: number;
  };
}

export interface DidaImportOptions {
  existingLists?: TaskList[];
  inboxListId?: string;
}

/** 解析滴答清单（TickTick / Dida365）官方导出的 CSV 备份文件 */
export function parseDidaCsv(csvContent: string, options: DidaImportOptions = {}): DidaImportResult {
  const rows = parseCsvRows(csvContent);
  const now = nowIso();
  const headerIdx = rows.findIndex((r) => r.some((cell) => ['title', '标题'].includes(cell.trim().toLowerCase())));
  if (headerIdx === -1) throw new Error('未识别到滴答清单 CSV 表头（缺少 Title / 标题 列）');

  const headers = rows[headerIdx].map((h) => h.trim().toLowerCase());
  const idx = Object.fromEntries(
    (Object.entries(DIDA_COL_ALIASES) as [DidaColKey, readonly string[]][]).map(([k, aliases]) => [
      k,
      headers.findIndex((h) => aliases.includes(h)),
    ]),
  ) as Record<DidaColKey, number>;

  const existingLists = options.existingLists ?? [];
  const listByName = new Map(existingLists.filter((l) => !l.deletedAt).map((l) => [l.name.toLowerCase(), l]));
  const inboxList =
    (options.inboxListId ? existingLists.find((l) => l.id === options.inboxListId) : undefined) ??
    existingLists.find((l) => l.kind === 'inbox' && !l.deletedAt);

  const createdLists: TaskList[] = [];
  const createdColumns: KanbanColumn[] = [];
  const columnKeyMap = new Map<string, KanbanColumn>();
  const tasksByExternalId = new Map<string, Task>();
  const pendingChildRows: Array<{ parentExtId: string; title: string; completed: boolean }> = [];
  const tasks: Task[] = [];
  let skippedNotes = 0;
  let skippedEmpty = 0;
  let importedSubtasks = 0;

  const ensureList = (rawName?: string): TaskList => {
    const clean = (rawName ?? '').trim();
    const isInbox = !clean || clean === 'Inbox' || clean === '收集箱';
    if (isInbox && inboxList) return inboxList;
    const key = isInbox ? '收集箱' : clean.toLowerCase();
    const existing = listByName.get(key);
    if (existing) return existing;

    const total = existingLists.length + createdLists.length;
    const created: TaskList = {
      id: createId(), name: isInbox ? '收集箱' : clean,
      color: isInbox ? '#2563EB' : LIST_PALETTE[total % LIST_PALETTE.length],
      kind: isInbox ? 'inbox' : 'custom', viewMode: 'list', sortOrder: isInbox ? 0 : total,
      createdAt: now, updatedAt: now,
    };
    listByName.set(key, created);
    createdLists.push(created);
    return created;
  };

  const ensureColumn = (listId: string, rawCol?: string): KanbanColumn | null => {
    const clean = (rawCol ?? '').trim();
    if (!clean) return null;
    const key = `${listId}::${clean.toLowerCase()}`;
    const existing = columnKeyMap.get(key);
    if (existing) return existing;
    const created: KanbanColumn = {
      id: createId(), listId, name: clean,
      sortOrder: [...columnKeyMap.values()].filter((c) => c.listId === listId).length,
      createdAt: now, updatedAt: now,
    };
    columnKeyMap.set(key, created);
    createdColumns.push(created);
    return created;
  };

  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row || row.every((c) => !c.trim())) continue;

    const get = (k: DidaColKey) => (idx[k] >= 0 ? (row[idx[k]] ?? '').trim() : '');
    const kind = get('kind').toUpperCase();
    if (kind === 'NOTE' || kind === '笔记') { skippedNotes += 1; continue; }

    const title = get('title');
    if (!title) { skippedEmpty += 1; continue; }

    const rawStatus = get('status').toLowerCase();
    const isCompleted = rawStatus === '2' || rawStatus === '1' || rawStatus === 'completed';
    const parentExtId = get('parentId');
    if (parentExtId) {
      pendingChildRows.push({ parentExtId, title, completed: isCompleted });
      continue;
    }

    const list = ensureList(get('list'));
    const column = ensureColumn(list.id, get('column'));
    if (column) list.viewMode = 'kanban';

    const rawTags = get('tags');
    const tags = rawTags ? [...new Set(rawTags.split(/[,，\s]+/).map((t) => t.replace(/^#/, '').trim()).filter(Boolean))] : [];
    const rawContent = idx.content >= 0 ? (row[idx.content] ?? '') : '';
    const extracted = ['true', '1', 'yes', '是'].includes(get('checklist').toLowerCase())
      ? extractChecklistFromContent(rawContent)
      : { notes: rawContent.trim(), subtasks: [] as Subtask[] };
    importedSubtasks += extracted.subtasks.length;

    const startParsed = parseDidaDateTime(get('startDate'));
    const dueParsed = parseDidaDateTime(get('dueDate'));
    const allDayRaw = get('allDay').toLowerCase();
    const allDay = allDayRaw === 'true' || allDayRaw === '1' || (!dueParsed.time && !startParsed.time);

    const task: Task = {
      id: createId(), listId: list.id, columnId: column?.id ?? null, title, notes: extracted.notes,
      priority: mapDidaPriority(get('priority')), status: isCompleted ? 'completed' : 'todo',
      startDate: startParsed.date, startTime: allDay ? null : startParsed.time,
      dueDate: dueParsed.date ?? startParsed.date, dueTime: allDay ? null : (dueParsed.time ?? startParsed.time),
      durationMinutes: null, allDay, repeat: parseRRule(get('repeat')), tags, subtasks: extracted.subtasks,
      reminderOffsetMinutes: null, sortOrder: tasks.length,
      completedAt: isCompleted ? toDidaIso(get('completed'), now) : null,
      createdAt: toDidaIso(get('created'), now), updatedAt: now,
    };

    const extId = get('taskId');
    if (extId) tasksByExternalId.set(extId, task);
    tasks.push(task);
  }

  for (const child of pendingChildRows) {
    const parent = tasksByExternalId.get(child.parentExtId);
    if (parent) {
      parent.subtasks.push({ id: createId(), title: child.title, completed: child.completed, sortOrder: parent.subtasks.length });
      importedSubtasks += 1;
    } else {
      tasks.push({
        id: createId(), listId: ensureList('收集箱').id, title: child.title, notes: '', priority: 0,
        status: child.completed ? 'completed' : 'todo', allDay: true, tags: [], subtasks: [],
        sortOrder: tasks.length, completedAt: child.completed ? now : null, createdAt: now, updatedAt: now,
      });
    }
  }

  return {
    lists: createdLists,
    columns: createdColumns,
    tasks,
    stats: {
      importedTasks: tasks.length, importedLists: createdLists.length, importedColumns: createdColumns.length,
      importedSubtasks, skippedNotes, skippedEmpty,
    },
  };
}

export const exportToJson = (snapshot: BackupSnapshot): string => JSON.stringify(snapshot, null, 2);

/** 解析并校验 DD记 导出的 JSON 全量备份 */
export function parseJsonBackup(jsonText: string): BackupSnapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    throw new Error('JSON 备份文件格式无效，无法解析');
  }
  if (!raw || typeof raw !== 'object') throw new Error('备份文件内容为空或结构无效');
  const obj = raw as Record<string, unknown>;
  if (obj.app !== 'ddji' || obj.schemaVersion !== 1) {
    throw new Error('非 DD记 v1 格式备份文件（缺少 app: "ddji" 或 schemaVersion: 1）');
  }
  if (!Array.isArray(obj.lists) || !Array.isArray(obj.tasks)) {
    throw new Error('备份文件缺少必需的 lists 或 tasks 数组');
  }

  return {
    app: 'ddji',
    schemaVersion: 1,
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : nowIso(),
    lists: obj.lists as TaskList[],
    columns: Array.isArray(obj.columns) ? (obj.columns as KanbanColumn[]) : [],
    tasks: obj.tasks as Task[],
    focusSessions: Array.isArray(obj.focusSessions) ? (obj.focusSessions as BackupSnapshot['focusSessions']) : [],
    icsSubscriptions: Array.isArray(obj.icsSubscriptions) ? (obj.icsSubscriptions as BackupSnapshot['icsSubscriptions']) : [],
    settings: (obj.settings ?? createDefaultSettings()) as BackupSnapshot['settings'],
  };
}

const EXPORT_PRIORITY: Record<Priority, number> = { 3: 5, 2: 3, 1: 1, 0: 0 };
const CSV_HEADERS = [
  'List Name', 'Column Name', 'Title', 'Priority', 'Status', 'Due Date', 'Due Time',
  'Is All Day', 'Repeat', 'Tags', 'Subtasks', 'Content', 'Created Time', 'Completed Time',
];

/** 导出 RFC 4180 CSV（含 UTF-8 BOM 方便 Windows Excel 直接打开） */
export function exportToCsv(snapshot: Pick<BackupSnapshot, 'lists' | 'columns' | 'tasks'>): string {
  const listMap = new Map(snapshot.lists.map((l) => [l.id, l.name]));
  const colMap = new Map(snapshot.columns.map((c) => [c.id, c.name]));

  const rows = snapshot.tasks.filter((t) => !t.deletedAt).map((task) =>
    [
      listMap.get(task.listId) ?? '收集箱',
      task.columnId ? (colMap.get(task.columnId) ?? '') : '',
      task.title,
      EXPORT_PRIORITY[task.priority],
      task.status === 'completed' ? 2 : 0,
      task.dueDate ?? '',
      task.dueTime ?? '',
      task.allDay ? 'true' : 'false',
      task.repeat ? formatRRule(task.repeat) : '',
      task.tags.join(','),
      task.subtasks.map((s) => `${s.completed ? '[x]' : '[ ]'} ${s.title}`).join('\n'),
      task.notes,
      task.createdAt,
      task.completedAt ?? '',
    ].map(escapeCsvCell).join(','),
  );

  return `\uFEFF${[CSV_HEADERS.map(escapeCsvCell).join(','), ...rows].join('\r\n')}`;
}

export function exportToMarkdown(snapshot: Pick<BackupSnapshot, 'lists' | 'tasks' | 'exportedAt'>): string {
  const activeLists = snapshot.lists.filter((l) => !l.deletedAt).sort((a, b) => a.sortOrder - b.sortOrder);
  const lines = ['# DD记 数据导出', '', `> 导出时间：${snapshot.exportedAt}`, ''];

  for (const list of activeLists) {
    const listTasks = snapshot.tasks.filter((t) => !t.deletedAt && t.listId === list.id);
    if (!listTasks.length) continue;
    lines.push(`## ${list.name}`, '');

    for (const task of listTasks) {
      const parts = [
        task.title,
        ...(task.priority > 0 ? [`\`${PRIORITY_META[task.priority].shortLabel}\``] : []),
        ...(task.dueDate ? [`@${task.dueDate}${!task.allDay && task.dueTime ? ` ${task.dueTime}` : ''}`] : []),
        ...(task.repeat ? [`(${formatRepeatRuleLabel(task.repeat)})`] : []),
        ...task.tags.map((tag) => `#${tag}`),
      ];
      lines.push(`- [${task.status === 'completed' ? 'x' : ' '}] ${parts.join(' ')}`);
      for (const sub of task.subtasks) lines.push(`  - [${sub.completed ? 'x' : ' '}] ${sub.title}`);
      if (task.notes.trim()) {
        for (const noteLine of task.notes.trim().split(/\r?\n/)) lines.push(`  > ${noteLine}`);
      }
    }
    lines.push('');
  }

  return lines.join('\n');
}
