import { addDays, formatLocalDate, type FocusSession, type Task, type UserSettings } from '@ddji/core';
import { ChevronRight, Pause, PieChart, Play, RotateCcw, Square, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { sendPlatformNotification, startAndroidFocusService, stopAndroidFocusService } from '../lib/platform.js';
import { playChime } from '../lib/sound.js';

interface FocusViewProps {
  tasks: Task[];
  sessions: FocusSession[];
  settings: UserSettings;
  initialTaskId?: string | null;
  onSaveSession: (session: Omit<FocusSession, 'id' | 'createdAt' | 'updatedAt'>) => Promise<void>;
}

type PomodoroPhase = 'focus' | 'shortBreak' | 'longBreak';
const TIMER_KEY = 'ddji-active-focus-timer';

const fmtClock = (sec: number) => {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${p(h)}:${p(m)}:${p(r)}` : `${p(m)}:${p(r)}`;
};

const fmtHoursMins = (mins: number) => {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
};

const TICKS = Array.from({ length: 60 }, (_, i) => i);

export function FocusView({ tasks, sessions, settings, initialTaskId = null, onSaveSession }: FocusViewProps) {
  const [mode, setMode] = useState<'pomodoro' | 'stopwatch'>('pomodoro');
  const [phase, setPhase] = useState<PomodoroPhase>('focus');
  const [selectedTaskId, setSelectedTaskId] = useState(initialTaskId ?? '');
  const [running, setRunning] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [statsOpen, setStatsOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  const startedAtRef = useRef<number | null>(null);
  const accRef = useRef(0);
  const sessionIsoRef = useRef<string | null>(null);

  const phaseMin = phase === 'focus' ? settings.pomodoroMinutes : phase === 'shortBreak' ? settings.shortBreakMinutes : settings.longBreakMinutes;
  const targetSec = phaseMin * 60;
  const openTasks = useMemo(() => tasks.filter((t) => !t.deletedAt && t.status === 'todo'), [tasks]);

  useEffect(() => { if (initialTaskId) setSelectedTaskId(initialTaskId); }, [initialTaskId]);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(TIMER_KEY) ?? 'null');
      if (!saved) return;
      setMode(saved.mode);
      if (saved.taskId) setSelectedTaskId(saved.taskId);
      accRef.current = saved.accumulatedSeconds ?? 0;
      if (saved.running) {
        startedAtRef.current = saved.startedAtMs;
        sessionIsoRef.current = new Date(saved.startedAtMs).toISOString();
        setRunning(true);
        setElapsedSec(accRef.current + Math.floor((Date.now() - saved.startedAtMs) / 1000));
      } else {
        setElapsedSec(accRef.current);
      }
    } catch { localStorage.removeItem(TIMER_KEY); }
  }, []);

  const persist = (nextRun: boolean, startMs: number | null, acc: number) =>
    localStorage.setItem(TIMER_KEY, JSON.stringify({ mode, taskId: selectedTaskId || null, targetSeconds: targetSec, running: nextRun, startedAtMs: startMs ?? Date.now(), accumulatedSeconds: acc }));

  const clearTimer = () => {
    setRunning(false); setElapsedSec(0); startedAtRef.current = null; accRef.current = 0; sessionIsoRef.current = null;
    localStorage.removeItem(TIMER_KEY);
    void stopAndroidFocusService();
  };

  const finishSession = async (durationSec: number, completed: boolean) => {
    if (durationSec >= 10 && (mode === 'stopwatch' || phase === 'focus')) {
      const endedAt = new Date().toISOString();
      await onSaveSession({
        taskId: selectedTaskId || null, mode,
        targetMinutes: mode === 'pomodoro' ? phaseMin : Math.max(1, Math.round(durationSec / 60)),
        durationSeconds: Math.floor(durationSec),
        startedAt: sessionIsoRef.current ?? new Date(Date.now() - durationSec * 1000).toISOString(),
        endedAt, completed,
      });
    }
    clearTimer();
  };

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      const total = accRef.current + Math.floor((Date.now() - (startedAtRef.current ?? Date.now())) / 1000);
      setElapsedSec(total);
      if (mode === 'pomodoro' && total >= targetSec) {
        window.clearInterval(id);
        playChime();
        if (settings.browserNotifications) {
          void sendPlatformNotification(
            phase === 'focus' ? 'DD记 番茄专注完成' : 'DD记 休息结束',
            phase === 'focus' ? `已完成 ${phaseMin} 分钟专注，休息一下吧。` : `${phaseMin} 分钟休息结束，准备开始下一轮专注。`,
          );
        }
        void finishSession(targetSec, true);
      }
    }, 500);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, mode, phase, phaseMin, targetSec, settings.browserNotifications]);

  const handleToggleRun = () => {
    if (running) {
      const total = accRef.current + Math.floor((Date.now() - (startedAtRef.current ?? Date.now())) / 1000);
      accRef.current = total; startedAtRef.current = null; setRunning(false); setElapsedSec(total);
      persist(false, null, total);
      void stopAndroidFocusService();
    } else {
      const nowMs = Date.now();
      startedAtRef.current = nowMs;
      if (!sessionIsoRef.current) sessionIsoRef.current = new Date(nowMs).toISOString();
      setRunning(true);
      persist(true, nowMs, accRef.current);
      const boundTitle = openTasks.find((t) => t.id === selectedTaskId)?.title ?? '自由专注';
      void startAndroidFocusService({
        title: phase === 'focus' ? boundTitle : phase === 'shortBreak' ? '短休息' : '长休息',
        mode, startedAtMs: nowMs - accRef.current * 1000,
        targetEndMs: nowMs + Math.max(0, targetSec - accRef.current) * 1000,
      });
    }
  };

  const displayedSec = mode === 'pomodoro' ? Math.max(0, targetSec - elapsedSec) : elapsedSec;
  const progress = mode === 'pomodoro' ? Math.min(1, elapsedSec / Math.max(1, targetSec)) : Math.min(1, (elapsedSec % 3600) / 3600);
  const litTicks = mode === 'stopwatch' ? Math.floor((elapsedSec % 60)) : 0;
  const circ = 2 * Math.PI * 116;

  const todayYmd = formatLocalDate(new Date());
  const validSessions = useMemo(() => sessions.filter((s) => !s.deletedAt).sort((a, b) => b.startedAt.localeCompare(a.startedAt)), [sessions]);
  const minutesOn = (ymd: string) => {
    const sec = validSessions.filter((s) => formatLocalDate(new Date(s.startedAt)) === ymd).reduce((a, s) => a + s.durationSeconds, 0);
    return sec > 0 ? Math.max(1, Math.round(sec / 60)) : 0;
  };
  const todayMinutes = useMemo(() => minutesOn(todayYmd), [validSessions, todayYmd]);
  const todayCount = useMemo(() => validSessions.filter((s) => formatLocalDate(new Date(s.startedAt)) === todayYmd).length, [validSessions, todayYmd]);
  const totalMinutes = useMemo(() => Math.round(validSessions.reduce((a, s) => a + s.durationSeconds, 0) / 60), [validSessions]);
  const weeklyBars = useMemo(() => Array.from({ length: 7 }, (_, i) => { const ymd = addDays(todayYmd, i - 6); return { ymd, label: ymd.slice(5), mins: minutesOn(ymd) }; }), [validSessions, todayYmd]);
  const maxBar = Math.max(30, ...weeklyBars.map((b) => b.mins));
  const taskMap = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const selectedTaskTitle = openTasks.find((t) => t.id === selectedTaskId)?.title ?? '专注';

  const renderDial = (size: number) => (
    <div className="relative flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox="0 0 260 260" className="-rotate-90">
        {mode === 'stopwatch' ? (
          TICKS.map((i) => {
            const angle = (i / 60) * Math.PI * 2;
            const r1 = i % 5 === 0 ? 110 : 114;
            const r2 = 122;
            return (
              <line
                key={i}
                x1={130 + r1 * Math.cos(angle)}
                y1={130 + r1 * Math.sin(angle)}
                x2={130 + r2 * Math.cos(angle)}
                y2={130 + r2 * Math.sin(angle)}
                stroke={i < litTicks || (elapsedSec > 0 && i === litTicks) ? 'var(--accent)' : 'var(--border-strong)'}
                strokeWidth={i % 5 === 0 ? 2.2 : 1.5}
                strokeLinecap="round"
              />
            );
          })
        ) : (
          <>
            <circle cx="130" cy="130" r="116" strokeWidth="3.5" fill="none" stroke="var(--border-subtle)" />
            <circle cx="130" cy="130" r="116" strokeWidth="3.5" fill="none" strokeLinecap="round" stroke="var(--accent)" strokeDasharray={circ} strokeDashoffset={circ * (1 - progress)} style={{ transition: 'stroke-dashoffset 0.3s ease' }} />
          </>
        )}
      </svg>
      <div className="absolute flex flex-col items-center">
        <span className="font-sans text-[46px] font-medium tracking-tight tabular-nums">{fmtClock(displayedSec)}</span>
        <span className="mt-1 hidden md:inline text-xs dd-muted">
          {mode === 'pomodoro' ? `${phase === 'focus' ? '目标专注' : phase === 'shortBreak' ? '短休息' : '长休息'} ${phaseMin} 分钟` : '持续正计时'}
        </span>
      </div>
    </div>
  );

  const renderWeeklyChart = () => (
    <div className="grid grid-cols-7 gap-2 items-end h-28">
      {weeklyBars.map((bar) => (
        <div key={bar.ymd} className="flex flex-col items-center gap-1 h-full justify-end">
          <span className="tabular-nums text-[10px] dd-muted">{bar.mins > 0 ? bar.mins : ''}</span>
          <div className="w-full max-w-[32px] rounded-t-md" style={{ height: `${Math.max(bar.mins > 0 ? 8 : 2, Math.round((bar.mins / maxBar) * 100))}%`, background: bar.ymd === todayYmd ? 'var(--accent)' : 'color-mix(in srgb, var(--accent) 45%, transparent)' }} />
          <span className="tabular-nums text-[10px] dd-muted">{bar.label}</span>
        </div>
      ))}
    </div>
  );

  return (
    <div className="flex h-full w-full flex-col overflow-hidden">
      {/* Mobile TickTick-style full-canvas Focus */}
      <div className="flex h-full flex-col md:hidden">
        <div className="flex h-12 shrink-0 items-center justify-between px-4">
          <div className="flex items-center gap-5">
            {([['pomodoro', '番茄计时'], ['stopwatch', '正计时']] as const).map(([k, label]) => {
              const active = mode === k;
              return (
                <button
                  key={k}
                  type="button"
                  disabled={running}
                  onClick={() => { clearTimer(); setMode(k); }}
                  className="relative py-2 text-[17px] disabled:opacity-50 cursor-pointer"
                  style={{ color: active ? 'var(--ink-primary)' : 'var(--ink-muted)', fontWeight: active ? 600 : 400 }}
                >
                  {label}
                  {active && <span className="absolute right-2 bottom-0 left-2 h-[3px] rounded-full" style={{ background: 'var(--accent)' }} />}
                </button>
              );
            })}
          </div>
          <button type="button" onClick={() => setStatsOpen(true)} aria-label="专注统计" className="rounded-lg p-2 cursor-pointer dd-muted">
            <PieChart size={20} />
          </button>
        </div>

        <div className="flex flex-1 flex-col items-center justify-evenly px-6 pb-6">
          <div className="flex flex-col items-center gap-2.5">
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              className="inline-flex max-w-[260px] items-center gap-1 text-[16px] font-medium cursor-pointer"
              style={{ color: 'var(--ink-secondary)' }}
            >
              <span className="truncate">{selectedTaskTitle}</span>
              <ChevronRight size={16} className="shrink-0 dd-muted" />
            </button>
            {mode === 'pomodoro' && (
              <div className="flex items-center gap-1.5 text-xs">
                {([['focus', `专注 ${settings.pomodoroMinutes}m`], ['shortBreak', `短休 ${settings.shortBreakMinutes}m`], ['longBreak', `长休 ${settings.longBreakMinutes}m`]] as const).map(([p, label]) => (
                  <button
                    key={p}
                    type="button"
                    disabled={running}
                    onClick={() => { clearTimer(); setPhase(p); }}
                    className="rounded-full px-3 py-1 font-medium disabled:opacity-50 cursor-pointer"
                    style={{
                      background: phase === p ? 'var(--bg-active)' : 'transparent',
                      color: phase === p ? 'var(--accent-ink)' : 'var(--ink-muted)',
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {renderDial(256)}

          <div className="flex flex-col items-center gap-3">
            <button
              type="button"
              onClick={handleToggleRun}
              className="dd-btn-primary inline-flex h-12 w-44 items-center justify-center gap-2 rounded-full text-[16px] font-medium shadow-sm active:scale-95 transition-transform"
            >
              {running ? '暂停' : elapsedSec > 0 ? '继续' : '开始'}
            </button>
            {elapsedSec > 0 && (
              <div className="flex items-center gap-3">
                {elapsedSec >= 10 && (
                  <button type="button" onClick={() => void finishSession(elapsedSec, mode === 'stopwatch')} className="rounded-full px-4 py-1.5 text-xs font-medium cursor-pointer" style={{ background: 'var(--bg-canvas)', color: 'var(--ink-secondary)' }}>
                    保存记录
                  </button>
                )}
                <button type="button" onClick={clearTimer} className="rounded-full px-4 py-1.5 text-xs cursor-pointer dd-muted" style={{ background: 'var(--bg-canvas)' }}>
                  重置
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Mobile Task Picker Bottom Sheet */}
      {pickerOpen && (
        <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/35 md:hidden" onClick={() => setPickerOpen(false)}>
          <div onClick={(e) => e.stopPropagation()} className="dd-safe-bottom max-h-[65dvh] overflow-y-auto rounded-t-2xl p-4 shadow-2xl" style={{ background: 'var(--bg-canvas)' }}>
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm font-semibold">绑定专注任务</span>
              <button type="button" onClick={() => setPickerOpen(false)} className="rounded p-1 dd-muted cursor-pointer"><X size={16} /></button>
            </div>
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => { setSelectedTaskId(''); setPickerOpen(false); }}
                className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm cursor-pointer"
                style={{ background: !selectedTaskId ? 'var(--bg-active)' : 'transparent', color: !selectedTaskId ? 'var(--accent-ink)' : 'var(--ink-primary)' }}
              >
                <span>自由专注（不绑定任务）</span>
              </button>
              {openTasks.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => { setSelectedTaskId(t.id); setPickerOpen(false); }}
                  className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm cursor-pointer"
                  style={{ background: selectedTaskId === t.id ? 'var(--bg-active)' : 'transparent', color: selectedTaskId === t.id ? 'var(--accent-ink)' : 'var(--ink-primary)' }}
                >
                  <span className="truncate">{t.title}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Mobile Full-Screen Focus Statistics Modal */}
      {statsOpen && (
        <div className="dd-mobile-canvas fixed inset-0 z-50 flex flex-col md:hidden">
          <div className="flex h-12 shrink-0 items-center justify-between px-3">
            <button type="button" onClick={() => setStatsOpen(false)} aria-label="关闭统计" className="rounded-lg p-1.5 cursor-pointer"><X size={20} /></button>
            <span className="text-[17px] font-semibold">专注统计</span>
            <span className="w-8" />
          </div>
          <div className="flex-1 space-y-3 overflow-y-auto px-4 pb-8">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl p-4" style={{ background: 'var(--bg-canvas)' }}>
                <div className="text-xs dd-muted">今日番茄</div>
                <div className="mt-2 text-2xl font-semibold tabular-nums" style={{ color: 'var(--accent)' }}>{todayCount}</div>
              </div>
              <div className="rounded-2xl p-4" style={{ background: 'var(--bg-canvas)' }}>
                <div className="text-xs dd-muted">今日专注时长</div>
                <div className="mt-2 text-2xl font-semibold tabular-nums" style={{ color: 'var(--accent)' }}>{fmtHoursMins(todayMinutes)}</div>
              </div>
              <div className="rounded-2xl p-4" style={{ background: 'var(--bg-canvas)' }}>
                <div className="text-xs dd-muted">总番茄</div>
                <div className="mt-2 text-xl font-semibold tabular-nums" style={{ color: 'var(--accent)' }}>{validSessions.length}</div>
              </div>
              <div className="rounded-2xl p-4" style={{ background: 'var(--bg-canvas)' }}>
                <div className="text-xs dd-muted">总专注时长</div>
                <div className="mt-2 text-xl font-semibold tabular-nums" style={{ color: 'var(--accent)' }}>{fmtHoursMins(totalMinutes)}</div>
              </div>
            </div>
            <div className="rounded-2xl p-4" style={{ background: 'var(--bg-canvas)' }}>
              <h2 className="mb-3 text-sm font-semibold">近 7 天专注时长（分钟）</h2>
              {renderWeeklyChart()}
            </div>
            <div className="rounded-2xl p-4" style={{ background: 'var(--bg-canvas)' }}>
              <h2 className="mb-2.5 text-sm font-semibold">专注记录</h2>
              {validSessions.length === 0 ? (
                <p className="py-6 text-center text-xs dd-muted">暂无专注记录</p>
              ) : (
                <div className="divide-y dd-divider">
                  {validSessions.slice(0, 12).map((s) => (
                    <div key={s.id} className="flex items-center justify-between py-2.5 text-xs">
                      <div className="min-w-0 pr-2">
                        <div className="truncate font-medium">{(s.taskId && taskMap.get(s.taskId)?.title) || '自由专注'}</div>
                        <div className="mt-0.5 text-[11px] dd-muted tabular-nums">
                          {new Date(s.startedAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })}
                        </div>
                      </div>
                      <span className="shrink-0 font-medium tabular-nums" style={{ color: 'var(--accent)' }}>
                        {Math.max(1, Math.round(s.durationSeconds / 60))}m
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Desktop full dashboard (unchanged) */}
      <div className="mx-auto hidden md:flex h-full w-full max-w-3xl flex-col gap-6 overflow-y-auto px-6 py-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight">番茄专注</h1>
            <p className="mt-0.5 text-xs dd-muted">今日已专注 <strong className="tabular-nums">{todayMinutes}</strong> 分钟 · 支持番茄钟与正计时双模式</p>
          </div>
          <div className="flex overflow-hidden rounded-lg border dd-divider text-xs">
            {([['pomodoro', '番茄钟'], ['stopwatch', '正计时']] as const).map(([k, label]) => (
              <button key={k} type="button" disabled={running} onClick={() => { clearTimer(); setMode(k); }} className="px-3 py-1.5 font-medium disabled:opacity-50 cursor-pointer" style={{ background: mode === k ? 'var(--bg-active)' : 'transparent', color: mode === k ? 'var(--accent-ink)' : 'var(--ink-secondary)' }}>
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="dd-card flex flex-col items-center gap-5 rounded-2xl py-8 px-6">
          {mode === 'pomodoro' && (
            <div className="flex items-center gap-1.5 text-xs">
              {([['focus', `专注 ${settings.pomodoroMinutes}m`], ['shortBreak', `短休 ${settings.shortBreakMinutes}m`], ['longBreak', `长休 ${settings.longBreakMinutes}m`]] as const).map(([p, label]) => (
                <button key={p} type="button" disabled={running} onClick={() => { clearTimer(); setPhase(p); }} className="dd-btn px-3 py-1 font-medium disabled:opacity-50" style={{ borderColor: phase === p ? 'var(--accent)' : undefined, background: phase === p ? 'var(--bg-active)' : undefined, color: phase === p ? 'var(--accent-ink)' : 'var(--ink-secondary)' }}>
                  {label}
                </button>
              ))}
            </div>
          )}

          <select value={selectedTaskId} onChange={(e) => setSelectedTaskId(e.target.value)} className="dd-input w-full max-w-xs px-3 py-1.5 text-xs">
            <option value="">自由专注（不绑定任务）</option>
            {openTasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </select>

          {renderDial(244)}

          <div className="flex items-center gap-3">
            <button type="button" onClick={handleToggleRun} className="dd-btn-primary inline-flex items-center gap-2 rounded-xl px-6 py-2.5 text-sm">
              {running ? <Pause size={16} /> : <Play size={16} />}
              {running ? '暂停' : elapsedSec > 0 ? '继续' : '开始专注'}
            </button>
            {elapsedSec >= 10 && (
              <button type="button" onClick={() => void finishSession(elapsedSec, mode === 'stopwatch')} className="dd-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-medium">
                <Square size={13} />保存记录
              </button>
            )}
            {elapsedSec > 0 && <button type="button" onClick={clearTimer} title="重置" className="dd-btn rounded-xl p-2.5 dd-muted"><RotateCcw size={15} /></button>}
          </div>
        </div>

        <section className="dd-card p-4">
          <h2 className="mb-3 text-xs font-medium dd-muted">近 7 天专注时长（分钟）</h2>
          {renderWeeklyChart()}
        </section>

        {validSessions.length > 0 && (
          <section className="space-y-2 pb-6">
            <h2 className="text-xs font-medium dd-muted">最近记录</h2>
            <div className="space-y-1.5">
              {validSessions.slice(0, 8).map((s) => (
                <div key={s.id} className="dd-surface flex items-center justify-between rounded-lg px-3 py-2 text-xs">
                  <div className="truncate">
                    <span className="font-medium">{(s.taskId && taskMap.get(s.taskId)?.title) || '自由专注'}</span>
                    <span className="ml-2 text-[11px] dd-muted">{s.mode === 'pomodoro' ? '番茄钟' : '正计时'}</span>
                  </div>
                  <span className="shrink-0 tabular-nums dd-muted">
                    {Math.max(1, Math.round(s.durationSeconds / 60))} 分钟 · {new Date(s.startedAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
