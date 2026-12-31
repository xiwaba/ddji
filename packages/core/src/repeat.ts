import { addDays, addMonthsClamped, addYearsClamped, formatLocalDate, getWeekday, isValidYmd, parseLocalDate } from './id.js';
import type { RepeatFrequency, RepeatRule } from './types.js';

const JS_DAY_TO_RRULE = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;
const WEEKDAY_CN = ['日', '一', '二', '三', '四', '五', '六'] as const;
const FREQ_MAP: Record<string, RepeatFrequency> = { DAILY: 'daily', WEEKLY: 'weekly', MONTHLY: 'monthly', YEARLY: 'yearly' };

const isWeekdaySet = (days?: number[], interval = 1): boolean =>
  interval === 1 && days?.length === 5 && days.join(',') === '1,2,3,4,5';

export function normalizeRepeatRule(rule: RepeatRule): RepeatRule {
  const interval = rule.interval && rule.interval >= 1 ? Math.floor(rule.interval) : 1;
  const daysOfWeek = rule.daysOfWeek
    ? [...new Set(rule.daysOfWeek.filter((d) => d >= 0 && d <= 6))].sort((a, b) => a - b)
    : undefined;
  return {
    frequency: rule.frequency,
    interval,
    ...(daysOfWeek?.length ? { daysOfWeek } : {}),
    ...(rule.dayOfMonth ? { dayOfMonth: Math.max(1, Math.min(31, Math.floor(rule.dayOfMonth))) } : {}),
    ...(rule.endDate ? { endDate: rule.endDate } : {}),
    ...(rule.from === 'completed' ? { from: 'completed' as const } : {}),
  };
}

/** 计算下一次重复日期（YYYY-MM-DD）；超出 endDate 返回 null */
export function computeNextOccurrence(
  baseDueDate: string | null | undefined,
  rawRule: RepeatRule,
  referenceDate = formatLocalDate(new Date()),
): string | null {
  const rule = normalizeRepeatRule(rawRule);
  const interval = rule.interval ?? 1;
  const anchor = rule.from === 'completed' ? referenceDate : isValidYmd(baseDueDate) ? baseDueDate : referenceDate;

  let next: string;
  switch (rule.frequency) {
    case 'daily':
      next = addDays(anchor, interval);
      break;
    case 'weekdays':
      next = addDays(anchor, 1);
      while (getWeekday(next) === 0 || getWeekday(next) === 6) next = addDays(next, 1);
      break;
    case 'weekly': {
      if (rule.daysOfWeek?.length) {
        const anchorWd = getWeekday(anchor);
        const later = rule.daysOfWeek.find((d) => d > anchorWd);
        next = addDays(anchor, later !== undefined ? later - anchorWd : 7 - anchorWd + rule.daysOfWeek[0] + (interval - 1) * 7);
      } else {
        next = addDays(anchor, 7 * interval);
      }
      break;
    }
    case 'monthly':
      next = addMonthsClamped(anchor, interval, rule.dayOfMonth ?? parseLocalDate(anchor).getDate());
      break;
    case 'yearly':
      next = addYearsClamped(anchor, interval);
      break;
  }
  return rule.endDate && next > rule.endDate ? null : next;
}

export function formatRepeatRuleLabel(rawRule?: RepeatRule | null): string {
  if (!rawRule) return '';
  const rule = normalizeRepeatRule(rawRule);
  const interval = rule.interval ?? 1;
  const every = (unit: string) => (interval === 1 ? `每${unit}` : `每${interval}${unit}`);

  if (rule.frequency === 'weekdays' || (rule.frequency === 'weekly' && isWeekdaySet(rule.daysOfWeek, interval))) {
    return '每个工作日';
  }
  switch (rule.frequency) {
    case 'daily': return every('天');
    case 'weekly': return `${every('周')}${rule.daysOfWeek?.map((d) => WEEKDAY_CN[d]).join('、') ?? ''}`;
    case 'monthly': return `${interval === 1 ? '每月' : `每${interval}个月`}${rule.dayOfMonth ? `${rule.dayOfMonth}日` : ''}`;
    case 'yearly': return every('年');
  }
}

export function formatRRule(rawRule: RepeatRule): string {
  const rule = normalizeRepeatRule(rawRule);
  const interval = rule.interval ?? 1;
  const parts =
    rule.frequency === 'weekdays'
      ? ['FREQ=WEEKLY', 'BYDAY=MO,TU,WE,TH,FR']
      : [
          `FREQ=${rule.frequency.toUpperCase()}`,
          ...(interval > 1 ? [`INTERVAL=${interval}`] : []),
          ...(rule.frequency === 'weekly' && rule.daysOfWeek?.length ? [`BYDAY=${rule.daysOfWeek.map((d) => JS_DAY_TO_RRULE[d]).join(',')}`] : []),
          ...(rule.frequency === 'monthly' && rule.dayOfMonth ? [`BYMONTHDAY=${rule.dayOfMonth}`] : []),
        ];
  if (rule.endDate) parts.push(`UNTIL=${rule.endDate.replaceAll('-', '')}`);
  return parts.join(';');
}

export function parseRRule(input?: string | null): RepeatRule | null {
  const cleaned = input?.trim().replace(/^RRULE:/i, '');
  if (!cleaned) return null;

  const map: Record<string, string> = {};
  for (const segment of cleaned.split(';')) {
    const [k, v] = segment.split('=');
    if (k && v) map[k.trim().toUpperCase()] = v.trim().toUpperCase();
  }

  const frequency = FREQ_MAP[map.FREQ ?? cleaned.toUpperCase()];
  if (!frequency) return null;

  const interval = map.INTERVAL ? Math.max(1, Number.parseInt(map.INTERVAL, 10) || 1) : 1;
  const daysOfWeek = map.BYDAY
    ? map.BYDAY.split(',')
        .map((code) => JS_DAY_TO_RRULE.indexOf(code.slice(-2) as (typeof JS_DAY_TO_RRULE)[number]))
        .filter((d) => d >= 0)
        .sort((a, b) => a - b)
    : undefined;
  if (frequency === 'weekly' && isWeekdaySet(daysOfWeek, interval)) return { frequency: 'weekdays', interval: 1 };

  const dayOfMonth = map.BYMONTHDAY ? Math.max(1, Math.min(31, Number.parseInt(map.BYMONTHDAY, 10) || 1)) : undefined;
  const endDate = map.UNTIL && /^\d{8}/.test(map.UNTIL) ? `${map.UNTIL.slice(0, 4)}-${map.UNTIL.slice(4, 6)}-${map.UNTIL.slice(6, 8)}` : null;

  return normalizeRepeatRule({ frequency, interval, daysOfWeek, dayOfMonth, endDate });
}
