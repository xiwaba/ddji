import { describe, expect, it } from 'vitest';
import { normalizeSpokenTaskText, parseTaskInput } from '@ddji/core';

describe('parseTaskInput (Chinese NLP)', () => {
  // 2026-12-29 是星期二
  const now = new Date(2026, 11, 29, 10, 0, 0);
  const lists = [
    { id: 'inbox', name: '收集箱', kind: 'inbox' as const },
    { id: 'work', name: '工作', kind: 'custom' as const },
    { id: 'life', name: '生活', kind: 'custom' as const },
  ];

  it('parses relative date, Chinese afternoon time, tag, and high priority with exact token spans', () => {
    const raw = '明天下午3点 开会 #工作 !高';
    const res = parseTaskInput(raw, { now, lists });
    expect(res.title).toBe('开会');
    expect(res.dueDate).toBe('2026-12-30');
    expect(res.dueTime).toBe('15:00');
    expect(res.allDay).toBe(false);
    expect(res.priority).toBe(3);
    expect(res.tags).toEqual(['工作']);
    expect(res.tokens.length).toBeGreaterThanOrEqual(4);
    for (let i = 0; i < res.tokens.length; i += 1) {
      const t = res.tokens[i];
      expect(raw.slice(t.start, t.end)).toBe(t.text);
      if (i > 0) expect(t.start).toBeGreaterThanOrEqual(res.tokens[i - 1].end);
    }
  });

  it('parses weekly repeat rule with clock time', () => {
    const res = parseTaskInput('每周一 9:30 交周报 ^工作 !p1', { now, lists });
    expect(res.title).toBe('交周报');
    expect(res.repeat).toEqual({ frequency: 'weekly', interval: 1, daysOfWeek: [1] });
    expect(res.dueDate).toBe('2027-01-04');
    expect(res.dueTime).toBe('09:30');
    expect(res.priority).toBe(2);
    expect(res.listId).toBe('work');
    expect(res.listName).toBe('工作');
  });

  it('parses time range and calculates durationMinutes', () => {
    const res = parseTaskInput('后天下午2点到4点 评审架构方案', { now, lists });
    expect(res.title).toBe('评审架构方案');
    expect(res.dueDate).toBe('2026-12-31');
    expect(res.startTime).toBe('14:00');
    expect(res.dueTime).toBe('14:00');
    expect(res.durationMinutes).toBe(120);
    expect(res.allDay).toBe(false);
  });

  it('parses colon time range across morning', () => {
    const res = parseTaskInput('今天 10:00-11:30 写核心测试', { now, lists });
    expect(res.dueDate).toBe('2026-12-29');
    expect(res.startTime).toBe('10:00');
    expect(res.durationMinutes).toBe(90);
    expect(res.title).toBe('写核心测试');
  });

  it('parses weekdays and monthly day rules', () => {
    const w = parseTaskInput('每个工作日 8:45 站会', { now, lists });
    expect(w.repeat?.frequency).toBe('weekdays');
    expect(w.dueTime).toBe('08:45');

    const m = parseTaskInput('每月15号 缴房租 @生活', { now, lists });
    expect(m.repeat).toEqual({ frequency: 'monthly', interval: 1, dayOfMonth: 15 });
    expect(m.dueDate).toBe('2027-01-15');
    expect(m.listId).toBe('life');
  });

  it('parses next week weekday, explicit dates, 今晚/明晚, month-end, and minute words', () => {
    expect(parseTaskInput('下周三 牙齿复查', { now, lists }).dueDate).toBe('2027-01-06');
    expect(parseTaskInput('1月20日 体检', { now, lists }).dueDate).toBe('2027-01-20');
    expect(parseTaskInput('2027年3月5日 报税', { now, lists }).dueDate).toBe('2027-03-05');
    expect(parseTaskInput('月底 报销发票', { now, lists }).dueDate).toBe('2026-12-31');
    expect(parseTaskInput('3天后 跟进客户', { now, lists }).dueDate).toBe('2027-01-01');

    const tonight = parseTaskInput('今晚 整理周记', { now, lists });
    expect(tonight.dueDate).toBe('2026-12-29');
    expect(tonight.dueTime).toBe('20:00');
    expect(tonight.allDay).toBe(false);

    const tomorrowNightRange = parseTaskInput('明晚7点一刻到9点三刻 读书', { now, lists });
    expect(tomorrowNightRange.dueDate).toBe('2026-12-30');
    expect(tomorrowNightRange.startTime).toBe('19:15');
    expect(tomorrowNightRange.durationMinutes).toBe(150);

    const midnight = parseTaskInput('明天凌晨12点 发布脚本', { now, lists });
    expect(midnight.dueTime).toBe('00:00');

    const biweekly = parseTaskInput('每两周二四 英语口语 ^学习', { now, lists });
    expect(biweekly.repeat).toEqual({ frequency: 'weekly', interval: 2, daysOfWeek: [2, 4] });
    expect(biweekly.listName).toBe('学习');
    expect(biweekly.listId).toBeNull();

    // Unknown @mention stays in title
    const unknownAt = parseTaskInput('联系 @张三 确认合同', { now, lists });
    expect(unknownAt.listName).toBeNull();
    expect(unknownAt.title).toContain('@张三');
  });

  it('keeps plain title untouched when no tokens match', () => {
    const res = parseTaskInput('买牛奶和鸡蛋', { now, lists });
    expect(res.title).toBe('买牛奶和鸡蛋');
    expect(res.dueDate).toBeNull();
    expect(res.priority).toBeNull();
    expect(res.tags).toEqual([]);
    expect(res.tokens).toEqual([]);
  });

  it('normalizes spoken Chinese transcripts and edge cases into structured NLP tokens', () => {
    expect(normalizeSpokenTaskText('   ')).toBe('');

    const normalized = normalizeSpokenTaskText('明天下午三点开会，高优先级，标签工作，放到工作清单。');
    expect(normalized).toBe('明天下午三点开会 !高 #工作 ^工作');

    const res = parseTaskInput(normalized, { now, lists });
    expect(res.title).toBe('开会');
    expect(res.dueDate).toBe('2026-12-30');
    expect(res.dueTime).toBe('15:00');
    expect(res.priority).toBe(3);
    expect(res.tags).toEqual(['工作']);
    expect(res.listId).toBe('work');

    const spoken2 = normalizeSpokenTaskText('后天十点半复盘；设为中优先级、井号复盘、加入生活清单！？');
    expect(spoken2).toBe('后天十点半复盘 !中 #复盘 ^生活');
    const parsed2 = parseTaskInput(spoken2, { now, lists });
    expect(parsed2.dueDate).toBe('2026-12-31');
    expect(parsed2.dueTime).toBe('10:30');
    expect(parsed2.priority).toBe(2);
    expect(parsed2.tags).toEqual(['复盘']);
    expect(parsed2.listId).toBe('life');

    expect(normalizeSpokenTaskText('买菜，低优先级，打标签买菜')).toBe('买菜 !低 #买菜');
  });

  it('parses 今晚/明晚 combined with explicit clock times without dropping the hour', () => {
    const a = parseTaskInput('今晚9点 健身', { now, lists });
    expect(a.title).toBe('健身');
    expect(a.dueDate).toBe('2026-12-29');
    expect(a.dueTime).toBe('21:00');

    const b = parseTaskInput('明晚7点半 聚餐', { now, lists });
    expect(b.title).toBe('聚餐');
    expect(b.dueDate).toBe('2026-12-30');
    expect(b.dueTime).toBe('19:30');

    const c = parseTaskInput('今晚 21:30 复盘', { now, lists });
    expect(c.title).toBe('复盘');
    expect(c.dueDate).toBe('2026-12-29');
    expect(c.dueTime).toBe('21:30');
  });
});
