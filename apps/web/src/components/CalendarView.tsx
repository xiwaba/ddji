import {
  addDays,
  formatLocalDate,
  getLunarDayInfo,
  parseIcsCalendar,
  parseLocalDate,
  PRIORITY_META,
  type IcsEvent,
  type IcsSubscription,
  type Task,
  type UserSettings,
} from '@ddji/core';
import { Calendar, CalendarDays, Check, ChevronLeft, ChevronRight, LayoutGrid, Plus, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { CreateTaskInput } from '../db/database.js';
import { fetchIcsText } from '../lib/syncClient.js';

interface CalendarViewProps {
  tasks: Task[];
  icsSubscriptions: IcsSubscription[];
  settings: UserSettings;
  onSelectTask: (id: string) => void;
  onToggleComplete?: (id: string) => Promise<void>;
  onAddTask: (input: CreateTaskInput) => Promise<void>;
  onScheduleTask: (taskId: string, patch: { dueDate: string; dueTime?: string | null; startTime?: string | null; allDay: boolean }) => Promise<void>;
}

const WEEKDAYS_SUN = ['日', '一', '二', '三', '四', '五', '六'];
const WEEKDAYS_MON = ['一', '二', '三', '四', '五', '六', '日'];
const HOURS = Array.from({ length: 15 }, (_, i) => i + 8);

function HolidayBadge({ type }: { type: 'rest' | 'work' }) {
  return (
    <span className="rounded px-1 text-[10px] font-medium text-white" style={{ background: type === 'rest' ? 'var(--holiday-rest)' : 'var(--holiday-work)' }}>
      {type === 'rest' ? '休' : '班'}
    </span>
  );
}

export function CalendarView({ tasks, icsSubscriptions, settings, onSelectTask, onToggleComplete, onAddTask, onScheduleTask }: CalendarViewProps) {
  const [mode, setMode] = useState<'month' | 'week' | 'day'>('month');
  const [mobileMode, setMobileMode] = useState<'week' | 'month' | 'day'>('week');
  const [mobileModeMenuOpen, setMobileModeMenuOpen] = useState(false);
  const [anchorDate, setAnchorDate] = useState(() => formatLocalDate(new Date()));
  const [icsEvents, setIcsEvents] = useState<IcsEvent[]>([]);
  const [draggingTaskId, setDraggingTaskId] = useState<string | null>(null);
  const [quickSlot, setQuickSlot] = useState<{ date: string; time: string | null } | null>(null);
  const [slotTitle, setSlotTitle] = useState('');

  const todayYmd = formatLocalDate(new Date());
  const weekdayLabels = settings.weekdayStart === 1 ? WEEKDAYS_MON : WEEKDAYS_SUN;
  const activeTasks = useMemo(() => tasks.filter((t) => !t.deletedAt && t.status === 'todo'), [tasks]);
  const unscheduled = useMemo(() => activeTasks.filter((t) => !t.dueDate), [activeTasks]);

  const monthDays = useMemo(() => {
    const dt = parseLocalDate(anchorDate);
    const first = new Date(dt.getFullYear(), dt.getMonth(), 1, 12, 0, 0, 0);
    const wd = first.getDay();
    const start = addDays(formatLocalDate(first), settings.weekdayStart === 1 ? (wd === 0 ? -6 : 1 - wd) : -wd);
    return Array.from({ length: 42 }, (_, i) => addDays(start, i));
  }, [anchorDate, settings.weekdayStart]);

  const weekDays = useMemo(() => {
    const wd = parseLocalDate(anchorDate).getDay();
    const start = addDays(anchorDate, settings.weekdayStart === 1 ? (wd === 0 ? -6 : 1 - wd) : -wd);
    return Array.from({ length: 7 }, (_, i) => addDays(start, i));
  }, [anchorDate, settings.weekdayStart]);

  const rangeStart = mode === 'month' ? monthDays[0] : mode === 'week' ? weekDays[0] : anchorDate;
  const rangeEnd = mode === 'month' ? monthDays[41] : mode === 'week' ? weekDays[6] : anchorDate;

  useEffect(() => {
    const enabled = icsSubscriptions.filter((s) => !s.deletedAt && s.enabled);
    if (enabled.length === 0) { setIcsEvents([]); return; }
    let cancelled = false;
    Promise.allSettled(
      enabled.map(async (sub) => parseIcsCalendar(await fetchIcsText(sub.url), { subscriptionId: sub.id, color: sub.color, rangeStart, rangeEnd })),
    ).then((res) => {
      if (!cancelled) setIcsEvents(res.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])));
    });
    return () => { cancelled = true; };
  }, [icsSubscriptions, rangeStart, rangeEnd]);

  const stepAnchor = (dir: -1 | 1) => {
    if (mode === 'month') {
      const dt = parseLocalDate(anchorDate);
      setAnchorDate(formatLocalDate(new Date(dt.getFullYear(), dt.getMonth() + dir, 1, 12, 0, 0, 0)));
    } else {
      setAnchorDate(addDays(anchorDate, dir * (mode === 'week' ? 7 : 1)));
    }
  };

  const dtAnchor = parseLocalDate(anchorDate);
  const titleLabel = mode === 'month'
    ? `${dtAnchor.getFullYear()}年 ${dtAnchor.getMonth() + 1}月`
    : mode === 'week'
      ? `${weekDays[0].slice(5)} 至 ${weekDays[6].slice(5)}`
      : `${dtAnchor.getFullYear()}年${dtAnchor.getMonth() + 1}月${dtAnchor.getDate()}日`;

  const tasksForDay = (ymd: string) => activeTasks.filter((t) => t.dueDate === ymd);
  const eventsForDay = (ymd: string) => icsEvents.filter((ev) => ev.startDate <= ymd && (ev.endDate ?? ev.startDate) >= ymd);

  const dropTo = async (ymd: string, hour?: number) => {
    if (!draggingTaskId) return;
    const hh = hour !== undefined ? `${String(hour).padStart(2, '0')}:00` : null;
    await onScheduleTask(draggingTaskId, { dueDate: ymd, dueTime: hh, startTime: hh, allDay: !hh });
    setDraggingTaskId(null);
  };

  const renderTaskPill = (t: Task, timed?: boolean) => (
    <div
      key={t.id}
      draggable
      onDragStart={() => setDraggingTaskId(t.id)}
      onDragEnd={() => setDraggingTaskId(null)}
      onClick={() => onSelectTask(t.id)}
      className={`truncate rounded px-1.5 py-0.5 text-[11px] cursor-pointer ${timed ? 'font-medium' : ''}`}
      style={{
        background: timed ? `color-mix(in srgb, ${PRIORITY_META[t.priority].color} 15%, var(--bg-canvas))` : 'var(--bg-hover)',
        borderLeft: `${timed ? 3 : 2.5}px solid ${PRIORITY_META[t.priority].color}`,
      }}
    >
      {!t.allDay && t.dueTime ? `${t.dueTime} ` : ''}{t.title}
      {timed && t.durationMinutes ? ` (${t.durationMinutes >= 60 && t.durationMinutes % 60 === 0 ? `${t.durationMinutes / 60}h` : `${t.durationMinutes}m`})` : ''}
    </div>
  );

  const renderIcsPill = (ev: IcsEvent, withTime?: boolean) => (
    <div
      key={ev.uid}
      className="truncate rounded px-1.5 py-0.5 text-[10px]"
      style={{ background: `color-mix(in srgb, ${ev.color ?? '#0891B2'} 16%, transparent)`, color: ev.color ?? '#0891B2' }}
    >
      {withTime && ev.startTime ? `${ev.startTime} ` : ''}{ev.title}
    </div>
  );

  const cols = mode === 'week' ? weekDays : [anchorDate];
  const mobileDays = mobileMode === 'month' ? monthDays : weekDays;
  const selectedDayTasks = tasksForDay(anchorDate);
  const selectedDayEvents = eventsForDay(anchorDate);
  const mobileStep = (dir: -1 | 1) => {
    if (mobileMode === 'month') {
      const dt = parseLocalDate(anchorDate);
      setAnchorDate(formatLocalDate(new Date(dt.getFullYear(), dt.getMonth() + dir, 1, 12, 0, 0, 0)));
    } else {
      setAnchorDate(addDays(anchorDate, dir * (mobileMode === 'week' ? 7 : 1)));
    }
  };
  const mobileMonthLabel = `${dtAnchor.getFullYear()}年 ${dtAnchor.getMonth() + 1}月`;

  return (
    <div className="flex h-full overflow-hidden">
      {/* Mobile TickTick-style Calendar (Week Strip / Month Grid + Selected-Day Agenda) */}
      <div className="flex h-full w-full flex-col overflow-hidden md:hidden">
        <div className="relative flex h-12 shrink-0 items-center justify-between px-4">
          <div className="flex items-center gap-1.5">
            <span className="text-[19px] font-semibold tracking-tight tabular-nums">{mobileMonthLabel}</span>
            <button type="button" onClick={() => mobileStep(-1)} aria-label="上一周期" className="rounded-lg p-1 dd-muted cursor-pointer"><ChevronLeft size={16} /></button>
            <button type="button" onClick={() => mobileStep(1)} aria-label="下一周期" className="rounded-lg p-1 dd-muted cursor-pointer"><ChevronRight size={16} /></button>
          </div>
          <div className="flex items-center gap-1">
            {anchorDate !== todayYmd && (
              <button
                type="button"
                onClick={() => setAnchorDate(todayYmd)}
                className="rounded-full px-2.5 py-1 text-xs font-medium cursor-pointer"
                style={{ background: 'var(--bg-active)', color: 'var(--accent-ink)' }}
              >
                今
              </button>
            )}
            <button
              type="button"
              onClick={() => setMobileModeMenuOpen((v) => !v)}
              aria-label="切换日历视图"
              className="rounded-lg p-2 cursor-pointer dd-muted"
            >
              <LayoutGrid size={19} />
            </button>
          </div>

          {mobileModeMenuOpen && (
            <div className="fixed inset-0 z-40" onClick={() => setMobileModeMenuOpen(false)}>
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute top-12 right-3 w-48 rounded-2xl py-1.5 shadow-[0_8px_30px_rgba(0,0,0,0.12)]"
                style={{ background: 'var(--bg-canvas)' }}
              >
                {([['week', '周视图（日程）'], ['month', '月视图'], ['day', '日时间轴']] as const).map(([k, lbl]) => {
                  const active = mobileMode === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => { setMobileMode(k); setMobileModeMenuOpen(false); }}
                      className="flex h-11 w-full items-center justify-between px-4 text-[15px] cursor-pointer"
                      style={{ color: active ? 'var(--accent)' : 'var(--ink-primary)', fontWeight: active ? 500 : 400 }}
                    >
                      <span>{lbl}</span>
                      {active && <Check size={16} />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Borderless weekday header + date strip / month grid */}
        <div className="shrink-0 px-2 pb-2 bg-transparent">
          <div className="grid grid-cols-7 pb-1 text-center text-[11px] font-medium dd-muted">
            {weekdayLabels.map((lbl) => <div key={lbl}>{lbl}</div>)}
          </div>
          <div className="grid grid-cols-7 gap-y-1">
            {mobileDays.map((ymd) => {
              const isSel = ymd === anchorDate;
              const isToday = ymd === todayYmd;
              const inMonth = mobileMode !== 'month' || ymd.slice(0, 7) === anchorDate.slice(0, 7);
              const lunar = settings.showLunar || settings.showHolidays ? getLunarDayInfo(ymd) : null;
              const hasItems = tasksForDay(ymd).length > 0 || eventsForDay(ymd).length > 0;
              return (
                <button
                  key={ymd}
                  type="button"
                  onClick={() => setAnchorDate(ymd)}
                  className="relative flex flex-col items-center justify-center rounded-[18px] py-1.5 cursor-pointer transition-all active:scale-90"
                  style={{ opacity: inMonth ? 1 : 0.35 }}
                >
                  {settings.showHolidays && lunar?.holiday && (
                    <span
                      className="absolute top-0 right-0 flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-bold text-white shadow-sm"
                      style={{ background: lunar.holiday.type === 'rest' ? 'var(--success)' : 'var(--holiday-work)' }}
                    >
                      {lunar.holiday.type === 'rest' ? '休' : '班'}
                    </span>
                  )}
                  <span
                    className="flex h-8 w-8 items-center justify-center rounded-full text-[15px] font-medium tabular-nums"
                    style={{
                      background: isSel ? 'var(--accent)' : 'transparent',
                      color: isSel ? '#fff' : isToday ? 'var(--accent)' : 'var(--ink-primary)',
                      fontWeight: isSel || isToday ? 600 : 500,
                    }}
                  >
                    {Number(ymd.slice(8, 10))}
                  </span>
                  {settings.showLunar && lunar && (
                    <span
                      className="mt-0.5 max-w-full truncate text-[9.5px] leading-none"
                      style={{ color: lunar.festival ? 'var(--accent)' : 'var(--ink-muted)' }}
                    >
                      {lunar.displayLabel}
                    </span>
                  )}
                  <span
                    className="mt-1 h-1 w-1 rounded-full"
                    style={{ background: hasItems ? (isSel ? 'var(--accent)' : 'var(--accent)') : 'transparent', opacity: hasItems ? 0.85 : 0 }}
                  />
                </button>
              );
            })}
          </div>
        </div>

        {/* Below calendar: Day Timeline OR Selected-Day Agenda */}
        {mobileMode === 'day' ? (
          <div className="flex-1 overflow-y-auto px-4 pb-28 no-scrollbar">
            <div className="grid" style={{ gridTemplateColumns: '56px minmax(0, 1fr)' }}>
              <div className="flex flex-col">
                {HOURS.map((hour) => (
                  <div key={hour} className="h-16 pr-3 pt-1 text-right text-[11px] font-bold tabular-nums text-slate-400 dark:text-zinc-500">
                    {String(hour).padStart(2, '0')}:00
                  </div>
                ))}
              </div>
              <div className="relative border-l border-white/20 dark:border-white/5">
                {/* No horizontal dividers for clean timeline look */}
                {selectedDayTasks.filter((t) => !t.allDay && t.dueTime).map((t, idx) => {
                  const [h, m] = t.dueTime!.split(':').map(Number);
                  const top = Math.max(0, ((h - HOURS[0]) + (m || 0) / 60) * 64) + 2;
                  const dur = Math.max(30, t.durationMinutes ?? 60);
                  const height = Math.max(32, Math.min(HOURS.length * 64 - top - 2, (dur / 60) * 64 - 4));
                  return (
                    <div
                      key={t.id}
                      onClick={() => onSelectTask(t.id)}
                      className="dd-glass-card absolute right-2 left-2 overflow-hidden rounded-[16px] px-3 py-2 text-[13px] font-semibold tracking-tight cursor-pointer"
                      style={{ top: `${top}px`, height: `${height}px`, color: 'var(--ink-primary)', zIndex: 2 + idx }}
                    >
                      <div className="truncate">{t.dueTime} {t.title}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto px-5 pt-2 pb-36 no-scrollbar">
            {selectedDayTasks.length === 0 && selectedDayEvents.length === 0 ? (
              <div className="flex h-full min-h-[240px] flex-col items-center justify-center text-center">
                <CalendarDays size={48} strokeWidth={1.5} className="mb-4 text-slate-300 dark:text-zinc-700" />
                <div className="text-[17px] font-bold tracking-tight" style={{ color: 'var(--ink-secondary)' }}>这一天没有任务</div>
                <div className="mt-1 text-[13px] font-medium dd-muted">点击右下角 + 添加日程</div>
              </div>
            ) : (
              <div className="space-y-4">
                {selectedDayEvents.length > 0 && (
                  <div className="dd-glass-card rounded-[24px] px-5 py-4">
                    <div className="pb-2 text-[13px] font-extrabold uppercase tracking-widest dd-muted">订阅日程 ({selectedDayEvents.length})</div>
                    <div className="space-y-2">
                      {selectedDayEvents.map((ev) => (
                        <div key={ev.uid} className="flex items-center gap-3 py-2 text-[15px] font-medium">
                          <span className="h-3 w-3 shrink-0 rounded-full shadow-sm" style={{ background: ev.color ?? '#0891B2' }} />
                          <span className="flex-1 truncate text-slate-800 dark:text-zinc-100">{ev.title}</span>
                          {ev.startTime && <span className="text-[13px] tabular-nums font-semibold dd-muted">{ev.startTime}</span>}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {selectedDayTasks.length > 0 && (
                  <div className="space-y-3">
                    {selectedDayTasks.map((t) => (
                      <div
                        key={t.id}
                        onClick={() => onSelectTask(t.id)}
                        className="dd-glass-card group flex items-start gap-4 transition-all duration-300 cursor-pointer px-5 py-4 rounded-[24px]"
                      >
                        {onToggleComplete && (
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); void onToggleComplete(t.id); }}
                            aria-label="完成任务"
                            className="mt-1 flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full cursor-pointer transition-all duration-300 active:scale-75"
                            style={{
                              backgroundColor: t.status === 'completed' ? 'var(--accent)' : 'color-mix(in srgb, var(--bg-canvas) 70%, transparent)',
                              border: t.status === 'completed' ? 'none' : `2px solid ${PRIORITY_META[t.priority].color === 'var(--ink-tertiary)' ? 'var(--ink-muted)' : PRIORITY_META[t.priority].color}`,
                              boxShadow: t.status === 'completed' ? '0 0 15px var(--accent)' : 'none',
                              color: '#fff',
                            }}
                          >
                            {t.status === 'completed' && <Check size={14} strokeWidth={3.5} />}
                          </button>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className={`text-[17px] tracking-[-0.03em] font-bold leading-tight truncate ${t.status === 'completed' ? 'line-through opacity-40' : 'text-slate-900 dark:text-zinc-50'}`}>
                            {t.title}
                          </div>
                          {(!t.allDay && t.dueTime) || t.tags.length > 0 ? (
                            <div className="mt-1.5 flex flex-wrap items-center gap-2.5 text-[12px] dd-muted font-medium">
                              {!t.allDay && t.dueTime && <span className="inline-flex items-center gap-1 tabular-nums"><Calendar size={13} strokeWidth={2.5} />{t.dueTime}</span>}
                              {t.tags.map((tag) => <span key={tag} className="rounded px-2 py-0.5" style={{ background: 'var(--bg-hover)', color: 'var(--ink-secondary)' }}>#{tag}</span>)}
                            </div>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Desktop full Calendar (unchanged) */}
      <div className="hidden md:flex h-full w-full overflow-hidden">
      <div className="hidden w-[210px] shrink-0 flex-col border-r dd-divider lg:flex" style={{ background: 'var(--bg-panel)' }}>
        <div className="border-b dd-divider px-3.5 py-3 text-xs font-medium dd-muted">待排期任务 ({unscheduled.length})</div>
        <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
          {unscheduled.map((task) => (
            <div
              key={task.id}
              draggable
              onDragStart={() => setDraggingTaskId(task.id)}
              onDragEnd={() => setDraggingTaskId(null)}
              onClick={() => onSelectTask(task.id)}
              className="dd-surface rounded-lg px-2.5 py-2 text-xs cursor-grab active:cursor-grabbing"
              style={{ borderLeft: `3px solid ${PRIORITY_META[task.priority].color}` }}
            >
              {task.title}
            </div>
          ))}
          {unscheduled.length === 0 && <p className="px-1 py-4 text-center text-[11px] dd-muted">所有任务均已安排日期，也可拖动日历上的任务改期。</p>}
        </div>
      </div>

      <div className="flex flex-1 flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b dd-divider px-5 py-3">
          <div className="flex items-center gap-2">
            <h1 className="text-[18px] font-semibold tracking-tight tabular-nums">{titleLabel}</h1>
            <button type="button" onClick={() => stepAnchor(-1)} aria-label="上一周期" className="dd-btn p-1"><ChevronLeft size={14} /></button>
            <button type="button" onClick={() => setAnchorDate(todayYmd)} className="dd-btn px-2 py-1 text-xs">今天</button>
            <button type="button" onClick={() => stepAnchor(1)} aria-label="下一周期" className="dd-btn p-1"><ChevronRight size={14} /></button>
          </div>
          <div className="flex overflow-hidden rounded-lg border dd-divider text-xs">
            {([['month', '月'], ['week', '周'], ['day', '日']] as const).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setMode(k)}
                className="px-3 py-1 font-medium cursor-pointer"
                style={{ background: mode === k ? 'var(--bg-active)' : 'transparent', color: mode === k ? 'var(--accent-ink)' : 'var(--ink-secondary)' }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {quickSlot && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!slotTitle.trim()) return;
              await onAddTask({
                listId: 'inbox', title: slotTitle.trim(), dueDate: quickSlot.date, startDate: quickSlot.date,
                dueTime: quickSlot.time, startTime: quickSlot.time, durationMinutes: quickSlot.time ? 60 : null, allDay: !quickSlot.time,
              });
              setSlotTitle('');
              setQuickSlot(null);
            }}
            className="flex flex-wrap items-center gap-2 border-b dd-divider px-5 py-2.5 text-xs"
            style={{ background: 'var(--bg-panel)' }}
          >
            <span className="font-medium tabular-nums" style={{ color: 'var(--accent-ink)' }}>
              新建日程：{quickSlot.date}{quickSlot.time ? ` ${quickSlot.time}` : ' 全天'}
            </span>
            <input autoFocus type="text" value={slotTitle} onChange={(e) => setSlotTitle(e.target.value)} placeholder="输入任务标题按回车安排到该时段" className="dd-input flex-1 min-w-[180px] px-2.5 py-1" />
            <button type="submit" className="dd-btn-primary px-3 py-1">安排</button>
            <button type="button" onClick={() => setQuickSlot(null)} aria-label="取消新建" className="rounded p-1 cursor-pointer dd-muted"><X size={14} /></button>
          </form>
        )}

        {mode === 'month' ? (
          <div className="flex flex-1 flex-col overflow-hidden">
            <div className="grid grid-cols-7 border-b dd-divider text-center text-[11px] font-medium py-1.5 dd-muted">
              {weekdayLabels.map((lbl) => <div key={lbl}>周{lbl}</div>)}
            </div>
            <div className="grid flex-1 grid-cols-7 grid-rows-6 overflow-y-auto">
              {monthDays.map((ymd) => {
                const isToday = ymd === todayYmd;
                const dayTasks = tasksForDay(ymd);
                const lunar = settings.showLunar || settings.showHolidays ? getLunarDayInfo(ymd) : null;
                return (
                  <div
                    key={ymd}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => { e.preventDefault(); void dropTo(ymd); }}
                    className="group flex min-h-[88px] flex-col gap-1 border-r border-b dd-divider p-1.5"
                    style={{ opacity: ymd.slice(0, 7) === anchorDate.slice(0, 7) ? 1 : 0.45, background: isToday ? 'var(--accent-soft)' : 'transparent' }}
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px]">
                      <div className="flex items-center gap-1">
                        <span className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 tabular-nums font-medium ${isToday ? 'text-white' : ''}`} style={{ background: isToday ? 'var(--accent)' : 'transparent' }}>
                          {Number(ymd.slice(8, 10))}
                        </span>
                        {settings.showHolidays && lunar?.holiday && <HolidayBadge type={lunar.holiday.type} />}
                      </div>
                      <div className="flex items-center gap-1 min-w-0">
                        {settings.showLunar && lunar && (
                          <span className="truncate text-[10px]" style={{ color: lunar.festival ? 'var(--accent-ink)' : 'var(--ink-muted)' }}>{lunar.displayLabel}</span>
                        )}
                        <button type="button" title={`在 ${ymd} 新建任务`} onClick={() => setQuickSlot({ date: ymd, time: null })} className="hidden rounded p-0.5 group-hover:inline-flex cursor-pointer dd-muted">
                          <Plus size={11} />
                        </button>
                      </div>
                    </div>
                    <div className="space-y-0.5 overflow-y-auto">
                      {eventsForDay(ymd).slice(0, 2).map((ev) => renderIcsPill(ev))}
                      {dayTasks.slice(0, 3).map((t) => renderTaskPill(t))}
                      {dayTasks.length > 3 && <div className="px-1 text-[10px] dd-muted">还有 {dayTasks.length - 3} 项</div>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-auto">
            <div className="grid min-w-[640px]" style={{ gridTemplateColumns: `56px repeat(${cols.length}, minmax(0, 1fr))` }}>
              <div className="sticky top-0 z-10 border-r border-b dd-divider p-2 text-[11px] dd-muted" style={{ background: 'var(--bg-canvas)' }}>全天</div>
              {cols.map((ymd) => {
                const lunar = getLunarDayInfo(ymd);
                return (
                  <div
                    key={ymd}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => { e.preventDefault(); void dropTo(ymd); }}
                    className="sticky top-0 z-10 border-r border-b dd-divider p-2"
                    style={{ background: ymd === todayYmd ? 'var(--accent-soft)' : 'var(--bg-canvas)' }}
                  >
                    <div className="flex items-center justify-between text-xs font-medium tabular-nums">
                      <span>{ymd.slice(5)} {settings.showLunar ? lunar.displayLabel : ''}</span>
                      {settings.showHolidays && lunar.holiday && <HolidayBadge type={lunar.holiday.type} />}
                    </div>
                    <div className="mt-1 space-y-0.5">
                      {eventsForDay(ymd).filter((ev) => ev.allDay || !ev.startTime).map((ev) => renderIcsPill(ev))}
                      {tasksForDay(ymd).filter((t) => t.allDay || !t.dueTime).map((t) => renderTaskPill(t))}
                    </div>
                  </div>
                );
              })}

              <div className="contents">
                {/* Left hour labels column */}
                <div className="flex flex-col">
                  {HOURS.map((hour) => (
                    <div key={hour} className="h-14 border-r border-b dd-divider px-1.5 pt-1 text-right text-[10px] tabular-nums dd-muted">
                      {String(hour).padStart(2, '0')}:00
                    </div>
                  ))}
                </div>

                {/* Day columns with drop slots + duration-scaled time blocks */}
                {cols.map((ymd) => {
                  const dayTimedTasks = tasksForDay(ymd).filter((t) => !t.allDay && t.dueTime);
                  const dayTimedEvents = eventsForDay(ymd).filter((ev) => !ev.allDay && ev.startTime);
                  const rowHeight = 56;
                  const toTopPx = (hm: string) => {
                    const [h, m] = hm.split(':').map(Number);
                    return Math.max(0, ((h - HOURS[0]) + (m || 0) / 60) * rowHeight);
                  };
                  return (
                    <div key={`col-${ymd}`} className="relative">
                      {HOURS.map((hour) => {
                        const hh = `${String(hour).padStart(2, '0')}:00`;
                        return (
                          <div
                            key={`${ymd}-${hour}`}
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={(e) => { e.preventDefault(); void dropTo(ymd, hour); }}
                            onDoubleClick={() => setQuickSlot({ date: ymd, time: hh })}
                            title="双击或拖入任务安排到此时间块"
                            className="h-14 border-r border-b dd-divider"
                          />
                        );
                      })}
                      {/* Duration-scaled overlay blocks */}
                      {dayTimedEvents.map((ev) => (
                        <div
                          key={ev.uid}
                          className="pointer-events-none absolute right-1 left-1 overflow-hidden rounded px-1.5 py-0.5 text-[10px]"
                          style={{
                            top: `${toTopPx(ev.startTime!) + 2}px`,
                            height: '24px',
                            background: `color-mix(in srgb, ${ev.color ?? '#0891B2'} 16%, transparent)`,
                            color: ev.color ?? '#0891B2',
                          }}
                        >
                          {ev.startTime} {ev.title}
                        </div>
                      ))}
                      {dayTimedTasks.map((t, idx) => {
                        const dur = Math.max(30, t.durationMinutes ?? 60);
                        const top = toTopPx(t.dueTime!) + 2;
                        const height = Math.max(24, Math.min(HOURS.length * rowHeight - top - 2, (dur / 60) * rowHeight - 4));
                        const durLabel = dur >= 60 && dur % 60 === 0 ? `${dur / 60}h` : `${dur}m`;
                        return (
                          <div
                            key={t.id}
                            draggable
                            onDragStart={() => setDraggingTaskId(t.id)}
                            onDragEnd={() => setDraggingTaskId(null)}
                            onClick={() => onSelectTask(t.id)}
                            className="absolute overflow-hidden rounded-md px-1.5 py-1 text-[11px] font-medium shadow-xs cursor-pointer"
                            style={{
                              top: `${top}px`,
                              height: `${height}px`,
                              left: `${4 + (idx % 2) * 4}px`,
                              right: '4px',
                              background: `color-mix(in srgb, ${PRIORITY_META[t.priority].color} 16%, var(--bg-canvas))`,
                              borderLeft: `3px solid ${PRIORITY_META[t.priority].color}`,
                              zIndex: 2 + idx,
                            }}
                          >
                            <div className="truncate">{t.dueTime} {t.title}</div>
                            {height >= 42 && <div className="text-[10px] dd-muted tabular-nums">时长 {durLabel}</div>}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
      </div>
    </div>
  );
}
