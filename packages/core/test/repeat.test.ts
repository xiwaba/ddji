import { describe, expect, it } from 'vitest';
import {
  computeNextOccurrence,
  formatRepeatRuleLabel,
  formatRRule,
  parseRRule,
} from '@ddji/core';

describe('repeat rules', () => {
  it('advances daily, weekdays, weekly, monthly (clamped), and yearly', () => {
    expect(computeNextOccurrence('2026-12-29', { frequency: 'daily', interval: 2 })).toBe('2026-12-31');
    // 2027-01-01 is Friday -> next weekday is Monday 2027-01-04
    expect(computeNextOccurrence('2027-01-01', { frequency: 'weekdays' })).toBe('2027-01-04');
    expect(computeNextOccurrence('2027-01-02', { frequency: 'weekdays' })).toBe('2027-01-04');
    expect(computeNextOccurrence('2027-01-03', { frequency: 'weekdays' })).toBe('2027-01-04');
    // Weekly Mon/Wed/Fri from Monday 2026-12-28 -> Wed 2026-12-30
    expect(computeNextOccurrence('2026-12-28', { frequency: 'weekly', daysOfWeek: [1, 3, 5] })).toBe('2026-12-30');
    // Biweekly Mon/Wed from Wednesday 2026-12-30 -> wraps across 2-week interval to Monday 2027-01-11
    expect(computeNextOccurrence('2026-12-30', { frequency: 'weekly', interval: 2, daysOfWeek: [1, 3] })).toBe('2027-01-11');
  });

  it('handles leap-year and month-end clamping across transitions', () => {
    // Leap year 2024: Jan 31 -> Feb 29 -> Mar 31 -> Apr 30
    expect(computeNextOccurrence('2024-01-31', { frequency: 'monthly', dayOfMonth: 31 })).toBe('2024-02-29');
    expect(computeNextOccurrence('2024-02-29', { frequency: 'monthly', dayOfMonth: 31 })).toBe('2024-03-31');
    expect(computeNextOccurrence('2024-03-31', { frequency: 'monthly', dayOfMonth: 31 })).toBe('2024-04-30');
    // Non-leap 2027: Jan 31 -> Feb 28 -> Mar 31
    expect(computeNextOccurrence('2027-01-31', { frequency: 'monthly', dayOfMonth: 31 })).toBe('2027-02-28');
    expect(computeNextOccurrence('2027-02-28', { frequency: 'monthly', dayOfMonth: 31 })).toBe('2027-03-31');
    // Leap day yearly: +1yr clamps to Feb 28, +4yr stays Feb 29
    expect(computeNextOccurrence('2024-02-29', { frequency: 'yearly' })).toBe('2025-02-28');
    expect(computeNextOccurrence('2024-02-29', { frequency: 'yearly', interval: 4 })).toBe('2028-02-29');
  });

  it('respects endDate boundary and falls back to referenceDate when baseDueDate is empty', () => {
    expect(computeNextOccurrence('2026-12-30', { frequency: 'daily', endDate: '2026-12-31' })).toBe('2026-12-31');
    expect(computeNextOccurrence('2026-12-31', { frequency: 'daily', endDate: '2026-12-31' })).toBeNull();
    expect(computeNextOccurrence(null, { frequency: 'daily' }, '2026-12-29')).toBe('2026-12-30');
  });

  it('round-trips RRULE formatting, parsing, and Chinese labels', () => {
    const weekdays = parseRRule('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR');
    expect(weekdays).toEqual({ frequency: 'weekdays', interval: 1 });
    expect(formatRepeatRuleLabel(weekdays)).toBe('每个工作日');
    expect(formatRRule(weekdays!)).toBe('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR');

    const monthly = parseRRule('RRULE:FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=15;UNTIL=20271231');
    expect(monthly).toEqual({ frequency: 'monthly', interval: 2, dayOfMonth: 15, endDate: '2027-12-31' });
    expect(formatRepeatRuleLabel(monthly)).toBe('每2个月15日');
    expect(formatRRule(monthly!)).toBe('FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=15;UNTIL=20271231');

    expect(parseRRule('DAILY')).toEqual({ frequency: 'daily', interval: 1 });
    expect(parseRRule('UNKNOWN')).toBeNull();
    expect(parseRRule('')).toBeNull();
    expect(formatRepeatRuleLabel(null)).toBe('');
    expect(formatRepeatRuleLabel({ frequency: 'weekly', interval: 2, daysOfWeek: [1, 4] })).toBe('每2周一、四');
  });

  it('supports repeat from completion date (overdue task advances from referenceDate)', () => {
    expect(computeNextOccurrence('2026-12-20', { frequency: 'daily', interval: 7, from: 'completed' }, '2026-12-31')).toBe('2027-01-07');
    expect(computeNextOccurrence('2026-12-20', { frequency: 'daily', interval: 7 }, '2026-12-31')).toBe('2026-12-27');
  });
});
