import {
  addDays,
  addMonthsClamped,
  formatLocalDate,
  formatTimeHm,
  getWeekday,
  pad2,
  parseLocalDate,
} from './id.js';
import type { Priority, RepeatRule, TaskList } from './types.js';

export type NlpTokenKind = 'date' | 'time' | 'repeat' | 'priority' | 'tag' | 'list';
export interface NlpToken { start: number; end: number; kind: NlpTokenKind; text: string }
export interface ParseTaskOptions { now?: Date; lists?: Pick<TaskList, 'id' | 'name' | 'kind'>[] }

export interface ParsedTaskInput {
  raw: string;
  title: string;
  dueDate: string | null;
  dueTime: string | null;
  startTime: string | null;
  durationMinutes: number | null;
  allDay: boolean;
  repeat: RepeatRule | null;
  priority: Priority | null;
  tags: string[];
  listId: string | null;
  listName: string | null;
  tokens: NlpToken[];
}

const WEEKDAY_MAP: Record<string, number> = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
const CN_NUM_MAP: Record<string, number> = {
  零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12,
};
const PRIORITY_MAP: Record<string, Priority> = {
  '!!': 3, '!高': 3, '!p0': 3, '!重要且紧急': 3, '!非常高': 3, '!紧急': 3,
  '!中': 2, '!p1': 2, '!重要': 2, '!低': 1, '!p2': 1, '!无': 0, '!p3': 0,
};
const MINUTE_WORD_MAP: Record<string, number> = { 半: 30, 一刻: 15, 三刻: 45 };
const REL_OFFSETS: Record<string, number> = { 今天: 0, 今日: 0, 今晚: 0, 明天: 1, 明日: 1, 明晚: 1, 后天: 2, 大后天: 3 };
const WEEK_SHIFT: Record<string, number> = { 下下周: 14, 下周: 7, 本周: 0, 这周: 0 };

const PERIOD_SRC = '(凌晨|清晨|早上|上午|中午|下午|傍晚|晚上|今晚|明晚)';
const PERIOD_END_SRC = '(凌晨|清晨|早上|上午|中午|下午|傍晚|晚上)';
const CN_HOUR_SRC = '(\\d{1,2}|[一二两三四五六七八九十]{1,2})[点时](半|一刻|三刻|\\d{1,2}分?)?';

const PRIORITY_RE = /(?:^|\s)(!(?:重要且紧急|非常高|紧急|重要|高|中|低|无|p[0-3]|P[0-3])|!!)(?=\s|$)/g;
const TAG_RE = /(?:^|\s)(#[^\s#!@^~]+)/g;
const LIST_RE = /(?:^|\s)([\^~@][^\s#!@^~]+)/g;
const RANGE_COLON_RE = new RegExp(`${PERIOD_SRC}?(\\d{1,2}):(\\d{2})\\s*[-~～到至]\\s*${PERIOD_END_SRC}?(\\d{1,2}):(\\d{2})`, 'g');
const RANGE_CN_RE = new RegExp(`${PERIOD_SRC}?${CN_HOUR_SRC}\\s*(?:到|至|-|~|～)\\s*${PERIOD_END_SRC}?${CN_HOUR_SRC}`, 'g');
const TIME_COLON_RE = new RegExp(`${PERIOD_SRC}?\\s*(\\d{1,2}):(\\d{2})`, 'g');
const TIME_CN_RE = new RegExp(`${PERIOD_SRC}?\\s*${CN_HOUR_SRC}`, 'g');

function parseHourNumber(raw: string): number {
  if (/^\d+$/.test(raw)) return Number.parseInt(raw, 10);
  if (raw in CN_NUM_MAP) return CN_NUM_MAP[raw];
  return raw.startsWith('十') && raw.length === 2 && raw[1] in CN_NUM_MAP ? 10 + CN_NUM_MAP[raw[1]] : Number.NaN;
}

function adjustPeriodHour(hour: number, period?: string): number {
  if (!period) return hour;
  if (/(下午|傍晚|晚上|今晚|明晚|夜间)/.test(period) && hour >= 1 && hour < 12) return hour + 12;
  if (/中午/.test(period) && hour >= 1 && hour <= 5) return hour + 12;
  return /凌晨/.test(period) && hour === 12 ? 0 : hour;
}

function parseMinuteSuffix(part?: string): number {
  if (!part) return 0;
  if (part in MINUTE_WORD_MAP) return MINUTE_WORD_MAP[part];
  const digits = part.replace(/分$/, '');
  return /^\d{1,2}$/.test(digits) ? Math.min(59, Number.parseInt(digits, 10)) : 0;
}

const parseInterval = (raw?: string): number => (raw === '两' ? 2 : raw ? Number.parseInt(raw, 10) || 1 : 1);

/** 识别自然语言中的日期、时间段、重复规则、优先级、标签和目标清单，并保留 tokens 区间 */
export function parseTaskInput(raw: string, options: ParseTaskOptions = {}): ParsedTaskInput {
  const now = options.now ?? new Date();
  const todayYmd = formatLocalDate(now);
  const lists = options.lists ?? [];

  const tokens: NlpToken[] = [];
  let dueDate: string | null = null;
  let dueTime: string | null = null;
  let startTime: string | null = null;
  let durationMinutes: number | null = null;
  let allDay = true;
  let repeat: RepeatRule | null = null;
  let priority: Priority | null = null;
  const tags: string[] = [];
  let listId: string | null = null;
  let listName: string | null = null;

  const overlaps = (start: number, end: number) => tokens.some((t) => start < t.end && end > t.start);
  const claim = (start: number, end: number, kind: NlpTokenKind): boolean => {
    if (end <= start || overlaps(start, end)) return false;
    tokens.push({ start, end, kind, text: raw.slice(start, end) });
    return true;
  };
  const scan = (re: RegExp, onMatch: (m: RegExpMatchArray, start: number, end: number) => boolean | void) => {
    for (const m of raw.matchAll(re)) {
      const start = m.index ?? 0;
      const end = start + m[0].length;
      if (!overlaps(start, end) && onMatch(m, start, end)) break;
    }
  };
  const applyTime = (start: number, end: number, h1: number, m1: number, period?: string, h2?: number, m2?: number): boolean => {
    const valid = (h: number, m: number) => !Number.isNaN(h) && h >= 0 && h <= 23 && m >= 0 && m <= 59;
    if (!valid(h1, m1) || (h2 !== undefined && !valid(h2, m2 ?? 0)) || !claim(start, end, 'time')) return false;
    startTime = dueTime = formatTimeHm(h1, m1);
    allDay = false;
    if (h2 !== undefined && m2 !== undefined) {
      const diff = h2 * 60 + m2 - (h1 * 60 + m1);
      durationMinutes = diff > 0 ? diff : 60;
    }
    if (period && (h2 !== undefined || !dueDate)) {
      if (period.includes('今晚')) dueDate = todayYmd;
      else if (period.includes('明晚')) dueDate = addDays(todayYmd, 1);
    }
    return true;
  };

  // 1-3. 优先级 / 标签 / 清单
  for (const m of raw.matchAll(PRIORITY_RE)) {
    const s = (m.index ?? 0) + m[0].indexOf(m[1]);
    if (claim(s, s + m[1].length, 'priority')) priority = PRIORITY_MAP[m[1].toLowerCase()] ?? 0;
  }
  for (const m of raw.matchAll(TAG_RE)) {
    const s = (m.index ?? 0) + m[0].indexOf(m[1]);
    const name = m[1].slice(1).trim();
    if (claim(s, s + m[1].length, 'tag') && name && !tags.includes(name)) tags.push(name);
  }
  for (const m of raw.matchAll(LIST_RE)) {
    const name = m[1].slice(1).trim();
    if (!name) continue;
    const matched = lists.find((l) => l.name.toLowerCase() === name.toLowerCase());
    if (m[1][0] === '^' || m[1][0] === '~' || matched) {
      const s = (m.index ?? 0) + m[0].indexOf(m[1]);
      if (claim(s, s + m[1].length, 'list')) {
        listName = matched ? matched.name : name;
        listId = matched ? matched.id : null;
      }
    }
  }

  // 4. 重复规则（优先于普通星期/日期）
  const repeatPatterns: Array<[RegExp, (m: RegExpMatchArray) => RepeatRule | null]> = [
    [/(?:每(?:个)?工作日|工作日)/g, () => ({ frequency: 'weekdays', interval: 1 })],
    [
      /每(\d+|两)?周([一二三四五六日天](?:[、,和及]?[一二三四五六日天])*)/g,
      (m) => {
        const days = [...new Set([...m[2]].filter((c) => c in WEEKDAY_MAP).map((c) => WEEKDAY_MAP[c]))].sort((a, b) => a - b);
        if (!days.length) return null;
        if (!dueDate) {
          const todayWd = getWeekday(todayYmd);
          const nextWd = days.find((d) => d >= todayWd);
          dueDate = addDays(todayYmd, nextWd !== undefined ? nextWd - todayWd : 7 - todayWd + days[0]);
        }
        return { frequency: 'weekly', interval: parseInterval(m[1]), daysOfWeek: days };
      },
    ],
    [
      /每(\d+|两)?个月(\d{1,2})[日号]|每月(\d{1,2})[日号]/g,
      (m) => {
        const day = Number.parseInt(m[2] ?? m[3], 10);
        if (day < 1 || day > 31) return null;
        if (!dueDate) {
          const d = parseLocalDate(todayYmd);
          const maxDay = new Date(d.getFullYear(), d.getMonth() + 1, 0, 12, 0, 0, 0).getDate();
          const target = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(Math.min(day, maxDay))}`;
          dueDate = target >= todayYmd ? target : addMonthsClamped(todayYmd, 1, day);
        }
        return { frequency: 'monthly', interval: parseInterval(m[1]), dayOfMonth: day };
      },
    ],
    [/每(\d+|两)?[天日]|每日/g, (m) => ({ frequency: 'daily', interval: parseInterval(m[1]) })],
    [/每(\d+|两)?周/g, (m) => ({ frequency: 'weekly', interval: parseInterval(m[1]) })],
    [/每(\d+|两)?个月|每月/g, (m) => ({ frequency: 'monthly', interval: parseInterval(m[1]) })],
    [/每(\d+|两)?年/g, (m) => ({ frequency: 'yearly', interval: parseInterval(m[1]) })],
  ];
  for (const [re, build] of repeatPatterns) {
    if (repeat) break;
    scan(re, (m, s, e) => {
      const rule = build(m);
      if (rule && claim(s, e, 'repeat')) { repeat = rule; return true; }
    });
  }

  // 5. 时间范围与时间点（先于相对日期，确保「今晚9点」「明晚7点半」「今晚 21:30」完整归并）
  scan(RANGE_COLON_RE, (m, s, e) =>
    applyTime(s, e, adjustPeriodHour(Number(m[2]), m[1]), Number(m[3]), m[1], adjustPeriodHour(Number(m[5]), m[4] || m[1]), Number(m[6])),
  );
  if (allDay) {
    scan(RANGE_CN_RE, (m, s, e) =>
      applyTime(s, e, adjustPeriodHour(parseHourNumber(m[2]), m[1]), parseMinuteSuffix(m[3]), m[1], adjustPeriodHour(parseHourNumber(m[5]), m[4] || m[1]), parseMinuteSuffix(m[6])),
    );
  }
  if (allDay) scan(TIME_COLON_RE, (m, s, e) => applyTime(s, e, adjustPeriodHour(Number(m[2]), m[1]), Number(m[3]), m[1]));
  if (allDay) scan(TIME_CN_RE, (m, s, e) => applyTime(s, e, adjustPeriodHour(parseHourNumber(m[2]), m[1]), parseMinuteSuffix(m[3]), m[1]));

  // 6. 绝对日期 & 相对日期
  if (!dueDate) {
    scan(/(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})[日号]?/g, (m, s, e) => {
      const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && claim(s, e, 'date')) {
        dueDate = `${y}-${pad2(mo)}-${pad2(d)}`;
        return true;
      }
    });
  }
  if (!dueDate) {
    scan(/(\d{1,2})月(\d{1,2})[日号]?/g, (m, s, e) => {
      const [mo, d] = [Number(m[1]), Number(m[2])];
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && claim(s, e, 'date')) {
        const y = now.getFullYear();
        const candidate = `${y}-${pad2(mo)}-${pad2(d)}`;
        dueDate = candidate < todayYmd ? `${y + 1}-${pad2(mo)}-${pad2(d)}` : candidate;
        return true;
      }
    });
  }
  let eveningHint = false;
  if (!dueDate) {
    scan(/(大后天|后天|明天|明日|今天|今日|今晚|明晚|月底|(\d+)天后)/g, (m, s, e) => {
      const word = m[1];
      const target =
        word in REL_OFFSETS
          ? addDays(todayYmd, REL_OFFSETS[word])
          : word === '月底'
            ? `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(new Date(now.getFullYear(), now.getMonth() + 1, 0, 12, 0, 0, 0).getDate())}`
            : m[2]
              ? addDays(todayYmd, Number.parseInt(m[2], 10))
              : null;
      if (target && claim(s, e, 'date')) {
        dueDate = target;
        if (word === '今晚' || word === '明晚') eveningHint = true;
        return true;
      }
    });
  }
  if (!dueDate) {
    scan(/(下下周|下周|本周|这周|周|星期)([一二三四五六日天])/g, (m, s, e) => {
      const targetWd = WEEKDAY_MAP[m[2]];
      const todayWd = getWeekday(todayYmd);
      const offset =
        m[1] in WEEK_SHIFT
          ? (todayWd === 0 ? -6 : 1 - todayWd) + WEEK_SHIFT[m[1]] + (targetWd === 0 ? 6 : targetWd - 1)
          : (targetWd - todayWd + 7) % 7;
      if (claim(s, e, 'date')) { dueDate = addDays(todayYmd, offset); return true; }
    });
  }

  if (eveningHint && allDay) { dueTime = startTime = '20:00'; allDay = false; }
  if (!dueDate && (repeat || !allDay)) dueDate = todayYmd;

  tokens.sort((a, b) => a.start - b.start);
  let titleBuf = '';
  let cursor = 0;
  for (const token of tokens) {
    titleBuf += raw.slice(cursor, token.start);
    cursor = token.end;
  }
  titleBuf += raw.slice(cursor);
  const title = titleBuf.replace(/\s+/g, ' ').replace(/^[\s,，、;；]+|[\s,，、;；]+$/g, '').trim() || raw.trim();

  return { raw, title, dueDate, dueTime, startTime, durationMinutes, allDay, repeat, priority, tags, listId, listName, tokens };
}

/** 将中文口语语音转写结果规整为 DD记 NLP 速记语法 */
export function normalizeSpokenTaskText(raw: string): string {
  const text = raw.trim();
  if (!text) return '';
  return text
    .replace(/[。！？.!?]+$/g, '')
    .replace(/[，,、；;]+/g, ' ')
    .replace(/(?:放到|放入|加入|归类到|移到)\s*([^\s清单]{1,12})清单/g, ' ^$1 ')
    .replace(/(?:打标签|加标签|标签是|标签为|标签|井号)\s*([^\s#!@^~]{1,16})/g, ' #$1 ')
    .replace(/(?:重要且紧急|非常紧急|高优先级|优先级高|优先级为高|设为高优先级)/g, ' !高 ')
    .replace(/(?:中优先级|优先级中|优先级为中|设为中优先级)/g, ' !中 ')
    .replace(/(?:低优先级|优先级低|优先级为低|设为低优先级)/g, ' !低 ')
    .replace(/\s+/g, ' ')
    .trim();
}
