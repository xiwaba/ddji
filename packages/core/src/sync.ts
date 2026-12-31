import { addDays, formatLocalDate } from './id.js';
import type { Task } from './types.js';

export interface SyncableRecord {
  id: string;
  updatedAt: string;
  deletedAt?: string | null;
}

/** LWW（Last-Write-Wins）：仅当远端 updatedAt 严格晚于本地时采用远端 */
export function shouldApplyRemote(localUpdatedAt: string | null | undefined, remoteUpdatedAt: string): boolean {
  if (!localUpdatedAt) return true;
  const localMs = Date.parse(localUpdatedAt);
  const remoteMs = Date.parse(remoteUpdatedAt);
  if (Number.isNaN(localMs)) return true;
  if (Number.isNaN(remoteMs)) return false;
  return remoteMs !== localMs ? remoteMs > localMs : remoteUpdatedAt > localUpdatedAt;
}

export function mergeEntityRecord<T extends SyncableRecord>(local: T | undefined, remote: T): T {
  return !local || shouldApplyRemote(local.updatedAt, remote.updatedAt) ? remote : local;
}

export const isTaskOverdue = (task: Task, todayYmd = formatLocalDate(new Date())): boolean =>
  !task.deletedAt && task.status !== 'completed' && Boolean(task.dueDate && task.dueDate < todayYmd);

export const isTaskDueToday = (task: Task, todayYmd = formatLocalDate(new Date())): boolean =>
  !task.deletedAt && task.dueDate === todayYmd;

export function isTaskDueWithinDays(
  task: Task,
  days: number,
  todayYmd = formatLocalDate(new Date()),
): boolean {
  if (task.deletedAt || !task.dueDate) return false;
  return task.dueDate >= todayYmd && task.dueDate <= addDays(todayYmd, days);
}

const cmpNullable = (a?: string | null, b?: string | null): number =>
  a === b ? 0 : !a ? 1 : !b ? -1 : a.localeCompare(b);

export function sortTasksForView(tasks: Task[]): Task[] {
  return [...tasks].sort((a, b) => {
    if (a.status !== b.status) return a.status === 'todo' ? -1 : 1;
    if (a.status === 'todo') {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      return (
        b.priority - a.priority ||
        cmpNullable(a.dueDate, b.dueDate) ||
        cmpNullable(a.dueTime, b.dueTime) ||
        a.sortOrder - b.sortOrder ||
        a.createdAt.localeCompare(b.createdAt)
      );
    }
    const doneCmp = (b.completedAt ?? b.updatedAt).localeCompare(a.completedAt ?? a.updatedAt);
    return doneCmp || a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt);
  });
}

/** 计算任务提醒时间戳（ISO UTC 字符串），供 Cloudflare Cron 扫描 */
export function computeReminderAtIso(
  task: Pick<Task, 'dueDate' | 'dueTime' | 'allDay' | 'reminderOffsetMinutes' | 'status' | 'deletedAt'>,
  timezoneOffsetMinutes = -480,
): string | null {
  if (task.deletedAt || task.status === 'completed' || !task.dueDate || task.reminderOffsetMinutes == null) {
    return null;
  }
  const [y, m, d] = task.dueDate.split('-').map(Number);
  if (!y || !m || !d) return null;

  let hour = 9;
  let minute = 0;
  if (!task.allDay && task.dueTime) {
    const [hh, mm] = task.dueTime.split(':').map(Number);
    if (!Number.isNaN(hh) && !Number.isNaN(mm)) [hour, minute] = [hh, mm];
  }

  const utcMs = Date.UTC(y, m - 1, d, hour, minute, 0, 0) + timezoneOffsetMinutes * 60_000;
  return new Date(utcMs - task.reminderOffsetMinutes * 60_000).toISOString();
}
