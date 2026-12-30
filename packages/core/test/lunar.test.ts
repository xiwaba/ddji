import { describe, expect, it } from 'vitest';
import { addDays, getHolidayInfo, getLunarDayInfo } from '@ddji/core';

function countHolidaysInYear(year: number) {
  let rest = 0;
  let work = 0;
  for (let d = `${year}-01-01`; d <= `${year}-12-31`; d = addDays(d, 1)) {
    const info = getHolidayInfo(d);
    if (info?.type === 'rest') rest += 1;
    else if (info?.type === 'work') work += 1;
  }
  return { rest, work, total: rest + work };
}

describe('lunar & China holidays', () => {
  it('detects 2025/2026/2027 lunar festivals including Eve (除夕) and solar festivals', () => {
    expect(getLunarDayInfo('2025-01-28').festival).toBe('除夕');
    expect(getLunarDayInfo('2025-01-29').festival).toBe('春节');
    expect(getLunarDayInfo('2026-02-16').festival).toBe('除夕');
    expect(getLunarDayInfo('2026-02-17').festival).toBe('春节');
    expect(getLunarDayInfo('2026-06-19').festival).toBe('端午');
    expect(getLunarDayInfo('2026-09-25').festival).toBe('中秋');
    expect(getLunarDayInfo('2027-02-06').festival).toBe('除夕');
    expect(getLunarDayInfo('2027-02-07').festival).toBe('春节');
    expect(getLunarDayInfo('2026-10-01').festival).toBe('国庆');
    expect(getLunarDayInfo('2026-12-25').festival).toBe('圣诞');
  });

  it('provides exact 2025, 2026, and 2027 statutory holiday & 调休 coverage', () => {
    expect(countHolidaysInYear(2025)).toEqual({ rest: 28, work: 5, total: 33 });
    expect(countHolidaysInYear(2026)).toEqual({ rest: 33, work: 6, total: 39 });
    expect(countHolidaysInYear(2027)).toEqual({ rest: 29, work: 5, total: 34 });

    // 2025 spot checks including 除夕 and 中秋 inside 国庆
    expect(getHolidayInfo('2025-01-01')).toEqual({ type: 'rest', name: '元旦' });
    expect(getHolidayInfo('2025-01-26')).toEqual({ type: 'work', name: '春节调休' });
    expect(getHolidayInfo('2025-01-28')).toEqual({ type: 'rest', name: '除夕' });
    expect(getHolidayInfo('2025-01-29')).toEqual({ type: 'rest', name: '春节' });
    expect(getHolidayInfo('2025-02-04')).toEqual({ type: 'rest', name: '春节' });
    expect(getHolidayInfo('2025-02-08')).toEqual({ type: 'work', name: '春节调休' });
    expect(getHolidayInfo('2025-04-27')).toEqual({ type: 'work', name: '劳动节调休' });
    expect(getHolidayInfo('2025-05-31')).toEqual({ type: 'rest', name: '端午' });
    expect(getHolidayInfo('2025-10-05')).toEqual({ type: 'rest', name: '国庆' });
    expect(getHolidayInfo('2025-10-06')).toEqual({ type: 'rest', name: '中秋' });
    expect(getHolidayInfo('2025-10-08')).toEqual({ type: 'rest', name: '国庆' });
    expect(getHolidayInfo('2025-10-11')).toEqual({ type: 'work', name: '国庆调休' });

    // 2026 spot checks including 除夕 override on Feb 16
    expect(getHolidayInfo('2026-01-04')).toEqual({ type: 'work', name: '元旦调休' });
    expect(getHolidayInfo('2026-02-14')).toEqual({ type: 'work', name: '春节调休' });
    expect(getHolidayInfo('2026-02-15')).toEqual({ type: 'rest', name: '春节' });
    expect(getHolidayInfo('2026-02-16')).toEqual({ type: 'rest', name: '除夕' });
    expect(getHolidayInfo('2026-02-17')).toEqual({ type: 'rest', name: '春节' });
    expect(getHolidayInfo('2026-09-25')).toEqual({ type: 'rest', name: '中秋' });
    expect(getHolidayInfo('2026-10-01')).toEqual({ type: 'rest', name: '国庆' });
    expect(getHolidayInfo('2026-10-10')).toEqual({ type: 'work', name: '国庆调休' });

    // 2027 spot checks
    expect(getHolidayInfo('2027-01-01')).toEqual({ type: 'rest', name: '元旦' });
    expect(getHolidayInfo('2027-01-31')).toEqual({ type: 'work', name: '春节调休' });
    expect(getHolidayInfo('2027-02-05')).toEqual({ type: 'rest', name: '除夕' });
    expect(getHolidayInfo('2027-02-06')).toEqual({ type: 'rest', name: '春节' });
    expect(getHolidayInfo('2027-05-05')).toEqual({ type: 'rest', name: '劳动节' });
    expect(getHolidayInfo('2027-05-08')).toEqual({ type: 'work', name: '劳动节调休' });
    expect(getHolidayInfo('2027-06-09')).toEqual({ type: 'rest', name: '端午' });
    expect(getHolidayInfo('2027-09-15')).toEqual({ type: 'rest', name: '中秋' });
    expect(getHolidayInfo('2027-10-09')).toEqual({ type: 'work', name: '国庆调休' });

    // Ordinary non-holiday workday returns undefined
    expect(getHolidayInfo('2026-03-10')).toBeUndefined();
  });
});
