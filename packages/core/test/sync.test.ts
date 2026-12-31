import { describe, expect, it } from 'vitest';
import {
  computeReminderAtIso,
  isTaskDueToday,
  isTaskOverdue,
  mergeEntityRecord,
  shouldApplyRemote,
  sortTasksForView,
  type Task,
} from '@ddji/core';

describe('sync & task helpers', () => {
  it('applies LWW strictly newer wins', () => {
    expect(shouldApplyRemote('2026-12-29T10:00:00.000Z', '2026-12-29T10:00:01.000Z')).toBe(true);
    expect(shouldApplyRemote('2026-12-29T10:00:00.000Z', '2026-12-29T10:00:00.000Z')).toBe(false);
    expect(shouldApplyRemote('2026-12-29T10:00:05.000Z', '2026-12-29T10:00:01.000Z')).toBe(false);

    const local = { id: '1', updatedAt: '2026-12-29T10:00:00.000Z', title: 'local' };
    const remote = { id: '1', updatedAt: '2026-12-29T10:01:00.000Z', title: 'remote' };
    expect(mergeEntityRecord(local, remote)).toBe(remote);
  });

  it('computes reminder UTC ISO timestamp in Asia/Shanghai (+08:00)', () => {
    const iso = computeReminderAtIso({
      dueDate: '2026-12-30',
      dueTime: '15:00',
      allDay: false,
      reminderOffsetMinutes: 30,
      status: 'todo',
      deletedAt: null,
    });
    // 15:00 UTC+8 - 30min = 14:30 UTC+8 = 06:30 UTC
    expect(iso).toBe('2026-12-30T06:30:00.000Z');

    expect(
      computeReminderAtIso({
        dueDate: '2026-12-30',
        dueTime: '15:00',
        allDay: false,
        reminderOffsetMinutes: 15,
        status: 'completed',
        deletedAt: null,
      }),
    ).toBeNull();
  });

  it('classifies overdue, today, and sorts todo before completed', () => {
    const base: Task = {
      id: 'a',
      listId: 'inbox',
      title: 'A',
      notes: '',
      priority: 1,
      status: 'todo',
      allDay: true,
      tags: [],
      subtasks: [],
      sortOrder: 0,
      createdAt: '2026-12-28T00:00:00Z',
      updatedAt: '2026-12-28T00:00:00Z',
    };
    const tOverdue = { ...base, id: '1', dueDate: '2026-12-28' };
    const tToday = { ...base, id: '2', dueDate: '2026-12-29', priority: 3 as const };
    const tDone = { ...base, id: '3', dueDate: '2026-12-29', status: 'completed' as const };

    expect(isTaskOverdue(tOverdue, '2026-12-29')).toBe(true);
    expect(isTaskOverdue(tDone, '2026-12-29')).toBe(false);
    expect(isTaskDueToday(tToday, '2026-12-29')).toBe(true);

    const sorted = sortTasksForView([tDone, tOverdue, tToday]);
    expect(sorted.map((t) => t.id)).toEqual(['2', '1', '3']);

    const tPinned = { ...base, id: '4', priority: 0 as const, pinned: true };
    expect(sortTasksForView([tToday, tPinned, tDone]).map((t) => t.id)).toEqual(['4', '2', '3']);
  });
});
