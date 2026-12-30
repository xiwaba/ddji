import type { Task } from '@ddji/core';
import { describe, expect, it } from 'vitest';
import { buildScheduledReminders, collectDueReminders } from '../src/lib/reminderScheduler.js';

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 't1',
    listId: 'inbox',
    title: '准备周会材料',
    notes: '',
    priority: 2,
    status: 'todo',
    dueDate: '2026-12-29',
    dueTime: '15:00',
    allDay: false,
    tags: [],
    subtasks: [],
    reminderOffsetMinutes: 15,
    sortOrder: 0,
    createdAt: '2026-12-29T01:00:00.000Z',
    updatedAt: '2026-12-29T01:00:00.000Z',
    ...overrides,
  };
}

describe('local offline reminder scheduler', () => {
  it('builds reminders using timezone offset and skips completed/deleted tasks', () => {
    const tasks = [
      makeTask({ id: 't-active' }),
      makeTask({ id: 't-done', status: 'completed' }),
      makeTask({ id: 't-del', deletedAt: '2026-12-29T02:00:00.000Z' }),
      makeTask({ id: 't-none', reminderOffsetMinutes: null }),
    ];
    // UTC+8 offset is -480 => 15:00 - 15m = 14:45 UTC+8 = 06:45 UTC
    const items = buildScheduledReminders(tasks, -480);
    expect(items).toHaveLength(1);
    expect(items[0].id).toBe('t-active');
    expect(new Date(items[0].triggerAtMs).toISOString()).toBe('2026-12-29T06:45:00.000Z');
  });

  it('collects reminders within 10-minute firing window and deduplicates fired keys', () => {
    const task = makeTask({ id: 't-fire' });
    const fired = new Set<string>();

    // Before trigger (06:44 UTC) -> not due
    expect(collectDueReminders([task], Date.parse('2026-12-29T06:44:00.000Z'), fired, -480)).toHaveLength(0);

    // At 06:46 UTC -> due!
    const due = collectDueReminders([task], Date.parse('2026-12-29T06:46:00.000Z'), fired, -480);
    expect(due).toHaveLength(1);
    fired.add(due[0].key);

    // Already fired -> skipped
    expect(collectDueReminders([task], Date.parse('2026-12-29T06:47:00.000Z'), fired, -480)).toHaveLength(0);

    // Stale (>10 min past trigger, 06:56 UTC) -> skipped
    expect(collectDueReminders([task], Date.parse('2026-12-29T06:56:00.000Z'), new Set(), -480)).toHaveLength(0);
  });
});
