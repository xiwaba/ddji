let fallbackCounter = 0;

export function createId(): string {
  const gCrypto = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof gCrypto?.randomUUID === 'function') return gCrypto.randomUUID();
  fallbackCounter += 1;
  return `ddji-${Date.now().toString(36)}-${fallbackCounter.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export const nowIso = (): string => new Date().toISOString();
export const pad2 = (n: number): string => (n < 10 ? `0${n}` : String(n));

/** 将 Date 格式化为本地 YYYY-MM-DD */
export const formatLocalDate = (date: Date): string =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;

/** 解析 YYYY-MM-DD 为本地正午 Date（避免夏令时/时区偏移问题） */
export function parseLocalDate(ymd: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd.trim());
  if (!m) throw new Error(`Invalid date string: ${ymd}`);
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0);
}

export function addDays(ymd: string, delta: number): string {
  const date = parseLocalDate(ymd);
  date.setDate(date.getDate() + delta);
  return formatLocalDate(date);
}

export function addMonthsClamped(ymd: string, months: number, targetDay?: number): string {
  const date = parseLocalDate(ymd);
  const desiredDay = targetDay ?? date.getDate();
  const totalMonths = date.getFullYear() * 12 + date.getMonth() + months;
  const year = Math.floor(totalMonths / 12);
  const month = ((totalMonths % 12) + 12) % 12;
  const daysInMonth = new Date(year, month + 1, 0, 12, 0, 0, 0).getDate();
  return `${year}-${pad2(month + 1)}-${pad2(Math.min(desiredDay, daysInMonth))}`;
}

export const addYearsClamped = (ymd: string, years: number): string =>
  addMonthsClamped(ymd, years * 12);

export const formatTimeHm = (hour: number, minute: number): string =>
  `${pad2(hour)}:${pad2(minute)}`;

export function parseTimeHm(hm?: string | null): { hour: number; minute: number } | null {
  const m = hm ? /^(\d{1,2}):(\d{2})$/.exec(hm.trim()) : null;
  if (!m) return null;
  const [hour, minute] = [Number(m[1]), Number(m[2])];
  return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59 ? { hour, minute } : null;
}

export const diffDays = (fromYmd: string, toYmd: string): number =>
  Math.round((parseLocalDate(toYmd).getTime() - parseLocalDate(fromYmd).getTime()) / 86_400_000);

export const getWeekday = (ymd: string): number => parseLocalDate(ymd).getDay();

export const isValidYmd = (value?: string | null): value is string =>
  Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value));

const RELATIVE_LABELS: Record<number, string> = { [-1]: '昨天', 0: '今天', 1: '明天', 2: '后天' };
const WEEK_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

export function formatChineseDateLabel(ymd: string, todayYmd = formatLocalDate(new Date())): string {
  const rel = RELATIVE_LABELS[diffDays(todayYmd, ymd)];
  if (rel) return rel;
  const d = parseLocalDate(ymd);
  return ymd.slice(0, 4) === todayYmd.slice(0, 4)
    ? `${d.getMonth() + 1}月${d.getDate()}日 ${WEEK_NAMES[d.getDay()]}`
    : `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}
