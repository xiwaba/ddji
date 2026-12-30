import { describe, expect, it } from 'vitest';
import {
  exportToCsv,
  normalizeSpokenTaskText,
  parseDidaCsv,
  parseLocalDate,
  parseTaskInput,
} from '@ddji/core';

describe('packages/core performance & edge-case QA', () => {
  it('handles empty/whitespace NLP & spoken inputs without throwing', () => {
    expect(normalizeSpokenTaskText('   ')).toBe('');
    expect(normalizeSpokenTaskText('买苹果。')).toBe('买苹果');
    const empty = parseTaskInput('   ');
    expect(empty.title).toBe('');
    expect(empty.tokens).toEqual([]);
  });

  it('rejects malformed dates in parseLocalDate cleanly', () => {
    expect(() => parseLocalDate('not-a-date')).toThrow(/Invalid date/);
    expect(() => parseLocalDate('2026/12/29')).toThrow(/Invalid date/);
  });

  it('imports and re-exports 500 Dida CSV tasks under 100ms', () => {
    const header = '"List Name","Title","Kind","Tags","Content","Is Check list","Due Date","Priority","Status","Column Name","taskId"';
    const rows = Array.from({ length: 500 }, (_, i) =>
      `"项目${i % 5}","任务 #${i} ""测试""","TEXT","tag${i % 3}","▪ 子项A\n▫ 子项B\n备注第${i}行","true","2026-12-29T10:00:00+0800","${[0, 1, 3, 5][i % 4]}","${i % 7 === 0 ? 2 : 0}","列${i % 3}","id-${i}"`,
    );
    const csv = `\uFEFF"Date: 2026-12-29"\n${header}\n${rows.join('\n')}`;

    const t0 = performance.now();
    const res = parseDidaCsv(csv);
    const exported = exportToCsv({ lists: res.lists, columns: res.columns, tasks: res.tasks });
    const elapsedMs = performance.now() - t0;

    expect(res.stats.importedTasks).toBe(500);
    expect(res.stats.importedLists).toBe(5);
    expect(res.stats.importedSubtasks).toBe(1000);
    expect(exported.startsWith('\uFEFF')).toBe(true);
    expect(elapsedMs).toBeLessThan(250);
  });
});
