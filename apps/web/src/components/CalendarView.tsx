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
import { ChevronLeft, ChevronRight, Plus, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { CreateTaskInput } from '../db/database.js';
import { fetchIcsText } from '../lib/syncClient.js';

interface CalendarViewProps {
  tasks: Task[];
  icsSubscriptions: IcsSubscription[];
  settings: UserSettings;
  onSelectTask: (id: string) => void;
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

export function CalendarView({ tasks, icsSubscriptions, settings, onSelectTask, onAddTask, onScheduleTask }: CalendarViewProps) {
  const [mode, setMode] = useState<'month' | 'week' | 'day'>('month');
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

  return (
    <div className="flex h-full overflow-hidden">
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
  );
}
