import { addDays, parseLocalDate } from './id.js';

export type HolidayTagType = 'rest' | 'work';
export interface HolidayInfo { type: HolidayTagType; name: string }
export interface LunarDayInfo {
  lunarMonth: string;
  lunarDay: number;
  lunarDayLabel: string;
  /** 日历格最优先展示的短标签（节日 > 初一月份 > 农历日） */
  displayLabel: string;
  festival?: string;
  holiday?: HolidayInfo;
}

const LUNAR_DAY_LABELS = [
  '', '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
  '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
  '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十',
] as const;

const LUNAR_MONTH_NAMES = [
  '', '正月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '腊月',
] as const;

const LUNAR_FESTIVALS: Record<string, string> = {
  '正月-1': '春节', '正月-15': '元宵', '二月-2': '龙抬头', '五月-5': '端午', '七月-7': '七夕',
  '七月-15': '中元', '八月-15': '中秋', '九月-9': '重阳', '腊月-8': '腊八', '腊月-23': '小年',
};

const SOLAR_FESTIVALS: Record<string, string> = {
  '01-01': '元旦', '02-14': '情人节', '03-08': '妇女节', '04-04': '清明',
  '05-01': '劳动节', '05-04': '青年节', '06-01': '儿童节', '10-01': '国庆', '12-25': '圣诞',
};

/**
 * 国务院办公厅法定节假日与调休安排（声明式区间/日期元组，后项可覆盖前项）：
 * 2025：国办发明电〔2024〕12号 | 2026：国办发明电〔2025〕7号 | 2027：国办发明电〔2026〕10号
 */
const REST_RANGES: Array<[name: string, start: string, end?: string]> = [
  // 2025
  ['元旦', '2025-01-01'], ['春节', '2025-01-28', '2025-02-04'], ['除夕', '2025-01-28'],
  ['清明', '2025-04-04', '2025-04-06'], ['劳动节', '2025-05-01', '2025-05-05'], ['端午', '2025-05-31', '2025-06-02'],
  ['国庆', '2025-10-01', '2025-10-08'], ['中秋', '2025-10-06'],
  // 2026
  ['元旦', '2026-01-01', '2026-01-03'], ['春节', '2026-02-15', '2026-02-23'], ['除夕', '2026-02-16'],
  ['清明', '2026-04-04', '2026-04-06'], ['劳动节', '2026-05-01', '2026-05-05'], ['端午', '2026-06-19', '2026-06-21'],
  ['中秋', '2026-09-25', '2026-09-27'], ['国庆', '2026-10-01', '2026-10-07'],
  // 2027
  ['元旦', '2027-01-01', '2027-01-03'], ['春节', '2027-02-05', '2027-02-13'], ['除夕', '2027-02-05'],
  ['清明', '2027-04-03', '2027-04-05'], ['劳动节', '2027-05-01', '2027-05-05'],
  ['端午', '2027-06-09'], ['中秋', '2027-09-15'], ['国庆', '2027-10-01', '2027-10-07'],
];

const WORK_DAYS: Array<[name: string, ...dates: string[]]> = [
  ['元旦调休', '2026-01-04'],
  ['春节调休', '2025-01-26', '2025-02-08', '2026-02-14', '2026-02-28', '2027-01-31', '2027-02-14'],
  ['劳动节调休', '2025-04-27', '2026-05-09', '2027-05-08'],
  ['国庆调休', '2025-09-28', '2025-10-11', '2026-09-20', '2026-10-10', '2027-09-26', '2027-10-09'],
];

const CHINA_HOLIDAYS: Record<string, HolidayInfo> = {};
for (const [name, start, end = start] of REST_RANGES) {
  for (let cur = start; cur <= end; cur = addDays(cur, 1)) CHINA_HOLIDAYS[cur] = { type: 'rest', name };
}
for (const [name, ...dates] of WORK_DAYS) {
  for (const d of dates) CHINA_HOLIDAYS[d] = { type: 'work', name };
}

let chineseFormatter: Intl.DateTimeFormat | null = null;
function getChineseFormatter(): Intl.DateTimeFormat | null {
  if (chineseFormatter) return chineseFormatter;
  try {
    return (chineseFormatter = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', {
      timeZone: 'Asia/Shanghai',
      month: 'long',
      day: 'numeric',
    }));
  } catch {
    return null;
  }
}

function normalizeLunarMonth(raw: string): string {
  const trimmed = raw.trim();
  const leap = /^(\d{1,2})bis$/i.exec(trimmed);
  if (leap) return `闰${LUNAR_MONTH_NAMES[Number(leap[1])] ?? trimmed}`;
  return /^\d{1,2}$/.test(trimmed) ? (LUNAR_MONTH_NAMES[Number(trimmed)] ?? trimmed) : trimmed;
}

function getRawLunarParts(ymd: string): { month: string; day: number } {
  const fmt = getChineseFormatter();
  if (!fmt) return { month: '', day: 0 };
  const parts = fmt.formatToParts(parseLocalDate(ymd));
  return {
    month: normalizeLunarMonth(parts.find((p) => p.type === 'month')?.value ?? ''),
    day: Number.parseInt(parts.find((p) => p.type === 'day')?.value ?? '0', 10) || 0,
  };
}

export const getHolidayInfo = (ymd: string): HolidayInfo | undefined => CHINA_HOLIDAYS[ymd];

export function getLunarDayInfo(ymd: string): LunarDayInfo {
  const { month, day } = getRawLunarParts(ymd);
  const holiday = CHINA_HOLIDAYS[ymd];
  const lunarDayLabel = LUNAR_DAY_LABELS[day] ?? '';

  let festival = !month.startsWith('闰') ? LUNAR_FESTIVALS[`${month}-${day}`] : undefined;
  // 判断除夕：明天是正月初一
  if (!festival && month.replace(/^闰/, '') === '腊月' && (day === 29 || day === 30)) {
    const tomorrow = getRawLunarParts(addDays(ymd, 1));
    if (tomorrow.month === '正月' && tomorrow.day === 1) festival = '除夕';
  }
  festival ??= SOLAR_FESTIVALS[ymd.slice(5, 10)];

  return { lunarMonth: month, lunarDay: day, lunarDayLabel, displayLabel: festival || (day === 1 ? month : lunarDayLabel), festival, holiday };
}
