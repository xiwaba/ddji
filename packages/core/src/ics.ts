import { addDays, formatLocalDate, pad2 } from './id.js';
import { computeNextOccurrence, parseRRule } from './repeat.js';
import type { IcsEvent } from './types.js';

function unfoldIcsLines(raw: string): string[] {
  const unfolded: string[] = [];
  for (const line of raw.replace(/\r\n?/g, '\n').split('\n')) {
    if ((line.startsWith(' ') || line.startsWith('\t')) && unfolded.length > 0) {
      unfolded[unfolded.length - 1] += line.slice(1);
    } else if (line) {
      unfolded.push(line);
    }
  }
  return unfolded;
}

const unescapeIcsText = (value: string): string =>
  value.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');

function parseIcsDateTime(
  value: string,
  params: string,
): { date: string; time: string | null; allDay: boolean } | null {
  const v = value.trim();
  if ((/VALUE=DATE(?:;|$)/i.test(params) || /^\d{8}$/.test(v)) && /^\d{8}$/.test(v)) {
    return { date: `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`, time: null, allDay: true };
  }
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/i.exec(v);
  if (!m) return null;
  if (m[7]) {
    const dt = new Date(
      Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] ?? '0')),
    );
    return { date: formatLocalDate(dt), time: `${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`, allDay: false };
  }
  return { date: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}`, allDay: false };
}

export interface ParseIcsOptions {
  subscriptionId?: string;
  color?: string;
  rangeStart?: string;
  rangeEnd?: string;
  maxOccurrencesPerEvent?: number;
}

type IcsFields = Record<string, { value: string; params: string }>;

function emitEvent(fields: IcsFields, options: ParseIcsOptions, events: IcsEvent[]): void {
  const start = fields.DTSTART ? parseIcsDateTime(fields.DTSTART.value, fields.DTSTART.params) : null;
  if (!start) return;

  const endRaw = fields.DTEND ? parseIcsDateTime(fields.DTEND.value, fields.DTEND.params) : null;
  // ICS 全天事件的 DTEND 为排他日期，转成闭区间最后一天
  const endDate =
    start.allDay && endRaw?.date && endRaw.date > start.date ? addDays(endRaw.date, -1) : (endRaw?.date ?? null);

  const base: IcsEvent = {
    uid: fields.UID?.value ?? `${start.date}-${fields.SUMMARY?.value ?? 'event'}`,
    subscriptionId: options.subscriptionId,
    color: options.color,
    title: fields.SUMMARY ? unescapeIcsText(fields.SUMMARY.value) : '未命名日程',
    description: fields.DESCRIPTION ? unescapeIcsText(fields.DESCRIPTION.value) : undefined,
    location: fields.LOCATION ? unescapeIcsText(fields.LOCATION.value) : undefined,
    startDate: start.date,
    startTime: start.time,
    endDate,
    endTime: endRaw?.time ?? null,
    allDay: start.allDay,
  };

  const rrule = fields.RRULE ? parseRRule(fields.RRULE.value) : null;
  if (rrule && options.rangeStart && options.rangeEnd) {
    const maxOccurrences = options.maxOccurrencesPerEvent ?? 60;
    let occDate: string | null = base.startDate;
    for (let count = 0; occDate && occDate <= options.rangeEnd && count < maxOccurrences; count += 1) {
      if (occDate >= options.rangeStart) {
        events.push({ ...base, uid: `${base.uid}#${occDate}`, startDate: occDate, endDate: occDate });
      }
      occDate = computeNextOccurrence(occDate, rrule, occDate);
    }
    return;
  }

  if (
    !options.rangeStart ||
    !options.rangeEnd ||
    ((endDate ?? base.startDate) >= options.rangeStart && base.startDate <= options.rangeEnd)
  ) {
    events.push(base);
  }
}

/** 解析只读 ICS（RFC 5545）日历订阅，提取 VEVENT 并按需展开常见 RRULE */
export function parseIcsCalendar(icsText: string, options: ParseIcsOptions = {}): IcsEvent[] {
  const events: IcsEvent[] = [];
  let current: IcsFields | null = null;

  for (const line of unfoldIcsLines(icsText)) {
    if (line === 'BEGIN:VEVENT') {
      current = {};
    } else if (line === 'END:VEVENT') {
      if (current) emitEvent(current, options, events);
      current = null;
    } else if (current) {
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) continue;
      const left = line.slice(0, colonIdx);
      const semiIdx = left.indexOf(';');
      const key = (semiIdx === -1 ? left : left.slice(0, semiIdx)).toUpperCase();
      current[key] = { value: line.slice(colonIdx + 1), params: semiIdx === -1 ? '' : left.slice(semiIdx + 1) };
    }
  }

  return events.sort((a, b) => a.startDate.localeCompare(b.startDate));
}
