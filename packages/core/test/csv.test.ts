import { describe, expect, it } from 'vitest';
import {
  createDefaultSettings,
  exportToCsv,
  exportToJson,
  exportToMarkdown,
  parseCsvRows,
  parseDidaCsv,
  parseJsonBackup,
} from '@ddji/core';

describe('Dida CSV import and multi-format export', () => {
  it('parses RFC 4180 quoted multiline fields with BOM', () => {
    const rows = parseCsvRows('\uFEFF"a","b,c","line1\nline2 ""quoted"""\r\n1,2,3');
    expect(rows).toEqual([
      ['a', 'b,c', 'line1\nline2 "quoted"'],
      ['1', '2', '3'],
    ]);
  });

  it('imports Dida backup CSV, skips notes, maps priorities/subtasks/kanban columns', () => {
    const didaCsv = [
      '"Date: 2026-12-29+0800"',
      '"Version: 7.0"',
      '"Folder Name","List Name","Title","Kind","Tags","Content","Is Check list","Start Date","Due Date","Reminder","Repeat","Priority","Status","Created Time","Completed Time","Order","Timezone","Is All Day","Is Floating","Column Name","Parent ID","taskId"',
      '"","工作","发布 v1.0","TEXT","发布,后端","▪ 打包前端\n▫ 部署 D1\n注意核对变量","true","2026-12-29T10:00:00+0800","2026-12-30T18:00:00+0800","","","5","0","2026-12-28T09:00:00+0800","","0","Asia/Shanghai","false","false","进行中","","ext-1"',
      '"","工作","子任务行","TEXT","","","","","","","",0,"2","","","1","Asia/Shanghai","true","false","","ext-1","ext-2"',
      '"","随记","长文笔记","NOTE","","不应导入的笔记","false","","","","","","","","","","Asia/Shanghai","true","false","","","ext-3"',
      '"","Inbox","买咖啡","TEXT","生活","","false","","2026-12-29","","","","0","","","","Asia/Shanghai","true","false","","","ext-4"',
      '"","工作","","TEXT","","","","","","","","0","0","","","","Asia/Shanghai","true","false","","","ext-5"',
      '"","工作","孤儿任务","TEXT","","","","","","","","0","0","","","","Asia/Shanghai","true","false","","missing-parent","ext-6"',
    ].join('\n');

    const result = parseDidaCsv(didaCsv);
    expect(result.stats.importedTasks).toBe(3);
    expect(result.stats.skippedNotes).toBe(1);
    expect(result.stats.skippedEmpty).toBe(1);
    expect(result.stats.importedColumns).toBe(1);
    expect(result.stats.importedSubtasks).toBe(3);

    const releaseTask = result.tasks.find((t) => t.title === '发布 v1.0')!;
    expect(releaseTask.priority).toBe(3);
    expect(releaseTask.tags).toEqual(['发布', '后端']);
    expect(releaseTask.notes).toBe('注意核对变量');
    expect(releaseTask.subtasks.map((s) => s.title)).toEqual(['打包前端', '部署 D1', '子任务行']);
    expect(releaseTask.subtasks[2].completed).toBe(true);
    expect(releaseTask.columnId).toBeTruthy();

    const workList = result.lists.find((l) => l.name === '工作')!;
    expect(workList.viewMode).toBe('kanban');

    const snapshot = {
      app: 'ddji' as const,
      schemaVersion: 1 as const,
      exportedAt: '2026-12-29T12:00:00.000Z',
      lists: result.lists,
      columns: result.columns,
      tasks: result.tasks,
      focusSessions: [],
      icsSubscriptions: [],
      settings: createDefaultSettings('2026-12-29T12:00:00.000Z'),
    };
    const csvOut = exportToCsv(snapshot);
    expect(csvOut.startsWith('\uFEFF')).toBe(true);
    expect(csvOut).toContain('发布 v1.0');
    expect(csvOut).toContain('进行中');

    const mdOut = exportToMarkdown(snapshot);
    expect(mdOut).toContain('## 工作');
    expect(mdOut).toContain('- [ ] 发布 v1.0 `P0`');
    expect(mdOut).toContain('  - [x] 打包前端');

    const jsonText = exportToJson(snapshot);
    const jsonOut = parseJsonBackup(jsonText);
    expect(jsonOut.app).toBe('ddji');
    expect(jsonOut.tasks).toHaveLength(3);
  });

  it('validates JSON backup errors and populates defaults for omitted optional sections', () => {
    expect(() => parseJsonBackup('{bad json')).toThrow('无法解析');
    expect(() => parseJsonBackup('null')).toThrow('为空或结构无效');
    expect(() => parseJsonBackup('"not-an-object"')).toThrow('为空或结构无效');
    expect(() => parseJsonBackup('{"app":"other","schemaVersion":1,"lists":[],"tasks":[]}')).toThrow('非 DD记 v1');
    expect(() => parseJsonBackup('{"app":"ddji","schemaVersion":2,"lists":[],"tasks":[]}')).toThrow('非 DD记 v1');
    expect(() => parseJsonBackup('{"app":"ddji","schemaVersion":1,"lists":{},"tasks":[]}')).toThrow('lists 或 tasks');
    expect(() => parseJsonBackup('{"app":"ddji","schemaVersion":1,"lists":[],"tasks":null}')).toThrow('lists 或 tasks');

    const minimal = parseJsonBackup(JSON.stringify({ app: 'ddji', schemaVersion: 1, lists: [], tasks: [] }));
    expect(minimal.columns).toEqual([]);
    expect(minimal.focusSessions).toEqual([]);
    expect(minimal.icsSubscriptions).toEqual([]);
    expect(minimal.settings.theme).toBe('system');
    expect(minimal.settings.pomodoroMinutes).toBe(25);
  });

  it('throws on CSV without Title header and supports Chinese headers', () => {
    expect(() => parseDidaCsv('Foo,Bar\n1,2')).toThrow('表头');
    const cnCsv = '清单名称,标题,优先级,状态,截止日期\n生活,买水果,3,2,2026-12-30';
    const imported = parseDidaCsv(cnCsv);
    expect(imported.tasks).toHaveLength(1);
    expect(imported.tasks[0].priority).toBe(2);
    expect(imported.tasks[0].status).toBe('completed');
    expect(imported.tasks[0].dueDate).toBe('2026-12-30');
  });

  it('splits literal escaped \\r / \\n checklist lines from TickTick CSV exports', () => {
    const csv = [
      '"List Name","Title","Kind","Content","Is Check list"',
      '"工作","转义检查项","TEXT","▪ 第一项\\n▫ 第二项\\r备注正文","true"',
    ].join('\n');
    const res = parseDidaCsv(csv);
    expect(res.stats.importedSubtasks).toBe(2);
    expect(res.tasks[0].subtasks.map((s) => [s.title, s.completed])).toEqual([
      ['第一项', true],
      ['第二项', false],
    ]);
    expect(res.tasks[0].notes).toBe('备注正文');
  });
});
