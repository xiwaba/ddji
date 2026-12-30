import { computeReminderAtIso, type Task } from '@ddji/core';
import { getRuntimePlatform, sendPlatformNotification, syncAndroidReminders } from './platform.js';
import { playChime } from './sound.js';

const FIRED_KEY = 'ddji-fired-reminders-v1';
const WINDOW_PAST_MS = 10 * 60_000;

export interface ScheduledReminderItem {
  id: string;
  key: string;
  title: string;
  body: string;
  triggerAtMs: number;
}

export function buildScheduledReminders(tasks: Task[], tzOffset = new Date().getTimezoneOffset()): ScheduledReminderItem[] {
  const out: ScheduledReminderItem[] = [];
  for (const t of tasks) {
    const iso = computeReminderAtIso(t, tzOffset);
    const triggerAtMs = iso ? Date.parse(iso) : Number.NaN;
    if (!iso || Number.isNaN(triggerAtMs)) continue;
    const dueLabel = [t.dueDate, !t.allDay ? t.dueTime : null].filter(Boolean).join(' ');
    out.push({
      id: t.id, key: `${t.id}::${iso}`,
      title: `DD记提醒：${t.title}`,
      body: dueLabel ? `截止时间：${dueLabel}` : '请及时处理该待办任务。',
      triggerAtMs,
    });
  }
  return out;
}

export const collectDueReminders = (tasks: Task[], nowMs: number, firedKeys: Set<string>, tzOffset = new Date().getTimezoneOffset()) =>
  buildScheduledReminders(tasks, tzOffset).filter(
    (r) => !firedKeys.has(r.key) && r.triggerAtMs <= nowMs && r.triggerAtMs >= nowMs - WINDOW_PAST_MS,
  );

export async function processLocalReminders(tasks: Task[], enableBrowserNotifications: boolean): Promise<number> {
  const platform = getRuntimePlatform();
  const nowMs = Date.now();
  const tzOffset = new Date().getTimezoneOffset();

  if (platform === 'android') {
    await syncAndroidReminders(
      buildScheduledReminders(tasks, tzOffset)
        .filter((r) => r.triggerAtMs > nowMs)
        .map(({ id, title, body, triggerAtMs }) => ({ id, title, body, triggerAtMs })),
    );
    return 0;
  }
  if (platform === 'web' && !enableBrowserNotifications) return 0;

  let fired = new Set<string>();
  try {
    const raw = JSON.parse(localStorage.getItem(FIRED_KEY) ?? '[]');
    if (Array.isArray(raw)) fired = new Set(raw.filter((v): v is string => typeof v === 'string'));
  } catch { /* ignore */ }

  const due = collectDueReminders(tasks, nowMs, fired, tzOffset);
  if (due.length === 0) return 0;

  for (const item of due) {
    await sendPlatformNotification(item.title, item.body);
    fired.add(item.key);
  }
  playChime();
  try { localStorage.setItem(FIRED_KEY, JSON.stringify([...fired].slice(-300))); } catch { /* ignore */ }
  return due.length;
}
