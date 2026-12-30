import { describe, expect, it } from 'vitest';
import { formatLocalDate, pad2, parseIcsCalendar } from '@ddji/core';

describe('parseIcsCalendar', () => {
  it('unfolds lines, parses all-day exclusive DTEND, and expands RRULE inside range', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:ev-1',
      'SUMMARY:季度规划会\\, 核心',
      ' 议题',
      'DTSTART;VALUE=DATE:20261229',
      'DTEND;VALUE=DATE:20261231',
      'DESCRIPTION:讨论 Q1\\n目标\\; 里程碑',
      'LOCATION:会议室\\\\A',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:ev-2',
      'SUMMARY:周例会',
      'DTSTART:20261228T093000',
      'DTEND:20261228T103000',
      'RRULE:FREQ=WEEKLY;BYDAY=MO',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const events = parseIcsCalendar(ics, {
      rangeStart: '2026-12-28',
      rangeEnd: '2027-01-12',
    });

    const planning = events.find((e) => e.uid === 'ev-1')!;
    expect(planning.title).toBe('季度规划会, 核心议题');
    expect(planning.startDate).toBe('2026-12-29');
    expect(planning.endDate).toBe('2026-12-30');
    expect(planning.description).toBe('讨论 Q1\n目标; 里程碑');
    expect(planning.location).toBe('会议室\\A');

    const recurring = events.filter((e) => e.title === '周例会');
    expect(recurring.map((e) => e.startDate)).toEqual(['2026-12-28', '2027-01-04', '2027-01-11']);
    expect(recurring[0].startTime).toBe('09:30');
  });

  it('converts UTC (Z) timestamps, handles multi-day range overlaps, and respects maxOccurrencesPerEvent', () => {
    const expectedUtc = new Date(Date.UTC(2026, 11, 29, 8, 15, 0));
    const expectedDate = formatLocalDate(expectedUtc);
    const expectedTime = `${pad2(expectedUtc.getHours())}:${pad2(expectedUtc.getMinutes())}`;

    const ics = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'UID:utc-ev',
      'SUMMARY:UTC 同步会议',
      'DTSTART:20261229T081500Z',
      'DTEND:20261229T091500Z',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:multiday-overlap',
      'DTSTART;VALUE=DATE:20261225',
      'DTEND;VALUE=DATE:20270102',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:outside',
      'SUMMARY:已过期事件',
      'DTSTART;VALUE=DATE:20261201',
      'DTEND;VALUE=DATE:20261203',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:daily-cap',
      'SUMMARY:每日打卡',
      'DTSTART:20261228T080000',
      'RRULE:FREQ=DAILY',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\n');

    const events = parseIcsCalendar(ics, {
      subscriptionId: 'sub-1',
      color: '#2563EB',
      rangeStart: '2026-12-28',
      rangeEnd: '2027-01-10',
      maxOccurrencesPerEvent: 3,
    });

    const utcEv = events.find((e) => e.uid === 'utc-ev')!;
    expect(utcEv.allDay).toBe(false);
    expect(utcEv.startDate).toBe(expectedDate);
    expect(utcEv.startTime).toBe(expectedTime);
    expect(utcEv.subscriptionId).toBe('sub-1');

    const multiDay = events.find((e) => e.uid === 'multiday-overlap')!;
    expect(multiDay.title).toBe('未命名日程');
    expect(multiDay.startDate).toBe('2026-12-25');
    expect(multiDay.endDate).toBe('2027-01-01');

    expect(events.some((e) => e.uid === 'outside')).toBe(false);
    expect(events.filter((e) => e.title === '每日打卡')).toHaveLength(3);
  });
});
