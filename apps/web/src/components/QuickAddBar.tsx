import {
  addDays,
  formatChineseDateLabel,
  formatLocalDate,
  formatRepeatRuleLabel,
  normalizeSpokenTaskText,
  parseTaskInput,
  PRIORITY_META,
  type Priority,
  type TaskList,
  type VoiceSettings,
} from '@ddji/core';
import { ArrowUp, Calendar, Clock, Flag, Folder, Hash, Loader2, Mic, Plus, Repeat, Square } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CreateTaskInput } from '../db/database.js';
import {
  getVoiceApiKey,
  resolveVoiceSettings,
  startAudioRecording,
  startBrowserSpeechRecognition,
  transcribeAudioBlob,
  type AudioRecorderHandle,
  type VoiceController,
} from '../lib/speech.js';

interface QuickAddBarProps {
  lists: TaskList[];
  defaultListId: string;
  defaultDueDate?: string | null;
  defaultPriority?: Priority;
  placeholder?: string;
  voiceSettings?: VoiceSettings;
  onOpenSettings?: () => void;
  onAdd: (input: CreateTaskInput) => Promise<void>;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  variant?: 'default' | 'mobileSheet';
}

function Chip({ icon, label, accent, color }: { icon: ReactNode; label: string; accent?: boolean; color?: string }) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 tabular-nums font-medium"
      style={{
        background: accent ? 'var(--accent-soft)' : 'var(--bg-hover)',
        color: color ?? (accent ? 'var(--accent-ink)' : 'var(--ink-secondary)'),
      }}
    >
      {icon}
      {label}
    </span>
  );
}

export function QuickAddBar({
  lists, defaultListId, defaultDueDate = null, defaultPriority = 0,
  placeholder = '添加任务，例如：明天下午3点 开会 #工作 !高 每周一',
  voiceSettings, onOpenSettings, onAdd, inputRef, variant = 'default',
}: QuickAddBarProps) {
  const [value, setValue] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [pickedDue, setPickedDue] = useState<string | null>(defaultDueDate);
  const [pickedPriority, setPickedPriority] = useState<Priority>(defaultPriority);
  const [pickedListId, setPickedListId] = useState<string>(defaultListId);
  const [voicePhase, setVoicePhase] = useState<'idle' | 'recording' | 'transcribing'>('idle');
  const [recordSec, setRecordSec] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [voiceNotice, setVoiceNotice] = useState<{ text: string; needsConfig?: boolean } | null>(null);

  const recorderRef = useRef<AudioRecorderHandle | null>(null);
  const browserSpeechRef = useRef<VoiceController | null>(null);
  const prefixRef = useRef('');
  const resolvedVoice = useMemo(() => resolveVoiceSettings(voiceSettings), [voiceSettings]);

  useEffect(() => () => { recorderRef.current?.cancel(); browserSpeechRef.current?.abort(); }, []);

  const parsed = useMemo(() => (value.trim() ? parseTaskInput(value, { lists }) : null), [value, lists]);
  const hasChips = Boolean(parsed && (parsed.dueDate || parsed.dueTime || parsed.repeat || parsed.priority !== null || parsed.tags.length > 0 || parsed.listName));

  const commitTaskText = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed) return;
    setSubmitting(true);
    try {
      const r = parseTaskInput(trimmed, { lists });
      const effectiveDue = variant === 'mobileSheet' ? pickedDue : defaultDueDate;
      const effectivePriority = variant === 'mobileSheet' ? pickedPriority : defaultPriority;
      const effectiveList = variant === 'mobileSheet' ? pickedListId : defaultListId;
      await onAdd({
        listId: r.listId ?? effectiveList, title: r.title, priority: r.priority ?? effectivePriority,
        dueDate: r.dueDate ?? effectiveDue, dueTime: r.dueTime, startDate: r.dueDate ?? effectiveDue,
        startTime: r.startTime, durationMinutes: r.durationMinutes, allDay: r.allDay, repeat: r.repeat, tags: r.tags,
      });
      setValue('');
      setVoiceNotice(null);
    } finally {
      setSubmitting(false);
    }
  };

  const applyTranscript = async (rawSpoken: string) => {
    const normalized = normalizeSpokenTaskText(rawSpoken);
    if (!normalized) { setVoiceNotice({ text: '未识别到有效语音内容，请再试一次。' }); return; }
    const nextValue = prefixRef.current ? `${prefixRef.current} ${normalized}` : normalized;
    if (resolvedVoice.autoSubmit) await commitTaskText(nextValue);
    else { setValue(nextValue); inputRef?.current?.focus(); }
  };

  const stopAndTranscribe = async () => {
    const handle = recorderRef.current;
    if (!handle) return;
    recorderRef.current = null;
    setVoicePhase('transcribing');
    setAudioLevel(0);
    try {
      const { blob, filename } = await handle.stop();
      await applyTranscript(await transcribeAudioBlob(blob, filename, resolvedVoice));
    } catch (err) {
      const msg = err instanceof Error ? err.message : '语音转写失败，请重试。';
      if (msg === 'NEED_VOICE_CONFIG') {
        setVoiceNotice({ text: '请先在「设置 → 语音速记引擎」填写硅基流动免费 API Key（或切换其他语音引擎）。', needsConfig: true });
      } else if (msg === 'NEED_WORKERS_AUTH') {
        setVoiceNotice({ text: '使用 Cloudflare Workers AI 需先在设置中登录云同步账号。', needsConfig: true });
      } else {
        setVoiceNotice({ text: msg });
      }
    } finally {
      setVoicePhase('idle');
      setRecordSec(0);
    }
  };

  const handleCancelVoice = () => {
    recorderRef.current?.cancel(); recorderRef.current = null;
    browserSpeechRef.current?.abort(); browserSpeechRef.current = null;
    setVoicePhase('idle'); setRecordSec(0); setAudioLevel(0);
  };

  const handleToggleVoice = async () => {
    if (voicePhase === 'transcribing') return;
    if (voicePhase === 'recording') {
      if (resolvedVoice.provider === 'browser') { browserSpeechRef.current?.stop(); browserSpeechRef.current = null; setVoicePhase('idle'); }
      else await stopAndTranscribe();
      return;
    }

    setVoiceNotice(null);
    prefixRef.current = value.trim();

    if (resolvedVoice.provider === 'browser') {
      browserSpeechRef.current = startBrowserSpeechRecognition({
        onStart: () => setVoicePhase('recording'),
        onInterim: (s) => { const n = normalizeSpokenTaskText(s); setValue(prefixRef.current ? `${prefixRef.current} ${n}` : n); },
        onFinal: (s) => { void applyTranscript(s); },
        onError: (text) => { setVoiceNotice({ text, needsConfig: true }); setVoicePhase('idle'); },
        onEnd: () => { setVoicePhase('idle'); browserSpeechRef.current = null; },
      });
      return;
    }
    if (resolvedVoice.provider === 'siliconflow' && !getVoiceApiKey()) {
      setVoiceNotice({ text: '首次使用语音速记：请在「设置 → 语音速记引擎」填入免费硅基流动 API Key，或切换为 Workers AI / 自定义接口。', needsConfig: true });
      return;
    }
    if (resolvedVoice.provider === 'openai_compatible' && !resolvedVoice.endpoint.trim()) {
      setVoiceNotice({ text: '请先在设置中填写自定义语音转写 API 地址。', needsConfig: true });
      return;
    }

    try {
      setRecordSec(0);
      recorderRef.current = await startAudioRecording({
        onLevel: setAudioLevel, onDuration: setRecordSec, onAutoStop: () => { void stopAndTranscribe(); }, maxSeconds: 60,
      });
      setVoicePhase('recording');
    } catch (err) {
      setVoiceNotice({ text: err instanceof Error ? err.message : '无法开启麦克风录音' });
    }
  };

  const isRec = voicePhase === 'recording';
  const isBusy = voicePhase === 'transcribing';
  const todayYmd = formatLocalDate(new Date());
  const tomorrowYmd = addDays(todayYmd, 1);
  const activeLists = useMemo(() => lists.filter((l) => !l.deletedAt).sort((a, b) => a.sortOrder - b.sortOrder), [lists]);
  const currentListName = activeLists.find((l) => l.id === pickedListId)?.name ?? '收集箱';

  const cycleMobileDate = () => {
    if (!pickedDue) setPickedDue(todayYmd);
    else if (pickedDue === todayYmd) setPickedDue(tomorrowYmd);
    else setPickedDue(null);
  };
  const cycleMobilePriority = () => {
    const order: Priority[] = [0, 3, 2, 1];
    setPickedPriority(order[(order.indexOf(pickedPriority) + 1) % order.length]);
  };
  const cycleMobileList = () => {
    if (activeLists.length <= 1) return;
    const idx = activeLists.findIndex((l) => l.id === pickedListId);
    setPickedListId(activeLists[(idx + 1) % activeLists.length].id);
  };

  if (variant === 'mobileSheet') {
    return (
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!value.trim() || submitting || isBusy) return;
          if (isRec) handleCancelVoice();
          await commitTaskText(value);
        }}
        className="flex flex-col"
      >
        <input
          ref={inputRef}
          type="text"
          value={value}
          onChange={(e) => { setValue(e.target.value); if (voiceNotice) setVoiceNotice(null); }}
          placeholder={isRec ? '正在录音… 点击红色方块停止' : isBusy ? '正在识别语音…' : '准备做什么？'}
          className="w-full bg-transparent px-4 pt-4 pb-3 text-[16px] outline-none placeholder:opacity-50"
        />

        {hasChips && parsed && (
          <div className="flex flex-wrap items-center gap-1.5 px-4 pb-2.5 text-[11px]">
            {parsed.dueDate && <Chip icon={<Calendar size={11} />} label={formatChineseDateLabel(parsed.dueDate)} accent />}
            {parsed.dueTime && <Chip icon={<Clock size={11} />} label={`${parsed.dueTime}${parsed.durationMinutes ? ` (${parsed.durationMinutes}m)` : ''}`} accent />}
            {parsed.repeat && <Chip icon={<Repeat size={11} />} label={formatRepeatRuleLabel(parsed.repeat)} />}
            {parsed.priority !== null && <Chip icon={<Flag size={11} />} label={PRIORITY_META[parsed.priority].shortLabel} color={PRIORITY_META[parsed.priority].color} />}
            {parsed.tags.map((tag) => <Chip key={tag} icon={<Hash size={11} />} label={tag} />)}
            {parsed.listName && <Chip icon={<Folder size={11} />} label={parsed.listName} />}
          </div>
        )}

        {isRec && (
          <div className="flex items-center justify-between px-4 pb-2 text-xs" style={{ color: 'var(--danger)' }}>
            <span className="tabular-nums font-medium">
              录音中 {String(Math.floor(recordSec / 60)).padStart(2, '0')}:{String(recordSec % 60).padStart(2, '0')}
            </span>
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => void handleToggleVoice()} className="rounded-full px-2.5 py-0.5 text-[11px] font-medium text-white cursor-pointer" style={{ background: 'var(--danger)' }}>完成</button>
              <button type="button" onClick={handleCancelVoice} className="text-[11px] dd-muted cursor-pointer">取消</button>
            </div>
          </div>
        )}

        {isBusy && (
          <div className="flex items-center gap-2 px-4 pb-2 text-xs" style={{ color: 'var(--accent-ink)' }}>
            <Loader2 size={13} className="animate-spin" /><span>正在转写语音…</span>
          </div>
        )}

        {voiceNotice && voicePhase === 'idle' && (
          <div className="flex items-center justify-between gap-2 px-4 pb-2 text-[11px] dd-muted">
            <span className="truncate">{voiceNotice.text}</span>
            {voiceNotice.needsConfig && onOpenSettings && (
              <button type="button" onClick={onOpenSettings} className="shrink-0 font-medium cursor-pointer" style={{ color: 'var(--accent)' }}>去配置</button>
            )}
          </div>
        )}

        <div className="flex h-12 items-center justify-between px-3 pb-1">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={cycleMobileDate}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium cursor-pointer"
              style={{ color: pickedDue ? 'var(--accent)' : 'var(--ink-muted)' }}
            >
              <Calendar size={17} />
              <span>{pickedDue ? formatChineseDateLabel(pickedDue, todayYmd) : '日期'}</span>
            </button>
            <button
              type="button"
              onClick={cycleMobilePriority}
              aria-label="切换优先级"
              className="rounded-lg p-2 cursor-pointer"
              style={{ color: pickedPriority > 0 ? PRIORITY_META[pickedPriority].color : 'var(--ink-muted)' }}
            >
              <Flag size={17} />
            </button>
            <button
              type="button"
              onClick={() => { setValue((v) => `${v}${v && !v.endsWith(' ') ? ' ' : ''}#`); inputRef?.current?.focus(); }}
              aria-label="添加标签"
              className="rounded-lg p-2 cursor-pointer dd-muted"
            >
              <Hash size={17} />
            </button>
            <button
              type="button"
              onClick={cycleMobileList}
              className="inline-flex max-w-[92px] items-center gap-1 rounded-lg px-2 py-1.5 text-xs cursor-pointer dd-muted"
            >
              <Folder size={16} className="shrink-0" />
              <span className="truncate">{currentListName}</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleToggleVoice()}
              disabled={isBusy}
              aria-label={isRec ? '停止录音' : '语音速记'}
              className={`inline-flex h-9 w-9 items-center justify-center rounded-full cursor-pointer ${isRec ? 'animate-pulse' : ''}`}
              style={{
                background: isRec ? 'color-mix(in srgb, var(--danger) 15%, transparent)' : 'transparent',
                color: isRec ? 'var(--danger)' : 'var(--ink-muted)',
              }}
            >
              {isBusy ? <Loader2 size={17} className="animate-spin" /> : isRec ? <Square size={14} fill="currentColor" /> : <Mic size={19} />}
            </button>
            <button
              type="submit"
              disabled={!value.trim() || submitting || isBusy}
              aria-label="添加任务"
              className="flex h-9 w-9 items-center justify-center rounded-full text-white disabled:opacity-35 cursor-pointer"
              style={{ background: 'var(--accent)' }}
            >
              <ArrowUp size={18} strokeWidth={2.5} />
            </button>
          </div>
        </div>
      </form>
    );
  }

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!value.trim() || submitting || isBusy) return;
        if (isRec) handleCancelVoice();
        await commitTaskText(value);
      }}
      className="dd-card transition-colors"
      style={{ borderColor: isRec ? 'var(--danger)' : value.trim() ? 'var(--accent)' : 'var(--border-subtle)' }}
    >
      <div className="flex items-center gap-2 px-3.5 py-2.5">
        <Plus size={16} style={{ color: 'var(--accent)' }} />
        <input
          ref={inputRef}
          type="text"
          value={value}
          onChange={(e) => { setValue(e.target.value); if (voiceNotice) setVoiceNotice(null); }}
          placeholder={isRec ? '正在录音… 说完点击红色方块停止并转写' : isBusy ? '正在将语音转为待办…' : placeholder}
          className="min-w-0 flex-1 bg-transparent text-[14px] md:text-[13.5px] outline-none placeholder:opacity-55"
        />

        <button
          type="button"
          onClick={() => void handleToggleVoice()}
          disabled={isBusy}
          title={isRec ? '停止录音并转写' : isBusy ? '正在转写中…' : '语音速记（录音转中文 + NLP 自动解析）'}
          aria-label={isRec ? '停止录音并转写' : '语音速记'}
          className={`dd-btn inline-flex h-7 w-7 shrink-0 items-center justify-center disabled:opacity-60 ${isRec ? 'animate-pulse' : ''}`}
          style={{
            borderColor: isRec ? 'var(--danger)' : 'var(--border-subtle)',
            background: isRec ? 'color-mix(in srgb, var(--danger) 14%, transparent)' : 'var(--bg-canvas)',
            color: isRec ? 'var(--danger)' : 'var(--ink-secondary)',
          }}
        >
          {isBusy ? <Loader2 size={14} className="animate-spin" /> : isRec ? <Square size={12} fill="currentColor" /> : <Mic size={14} />}
        </button>

        <button type="submit" disabled={!value.trim() || submitting || isBusy} className="dd-btn-primary px-3 py-1 text-xs disabled:opacity-35">
          添加
        </button>
      </div>

      {isRec && (
        <div className="flex items-center justify-between gap-3 border-t dd-divider px-3.5 py-2 text-[11px]" style={{ color: 'var(--danger)' }}>
          <div className="flex items-center gap-2.5">
            <div className="flex items-end gap-0.5 h-3.5" aria-hidden="true">
              {[0.35, 0.75, 1, 0.65, 0.4].map((s, i) => (
                <span key={i} className="w-1 rounded-full transition-all duration-75" style={{ background: 'var(--danger)', height: `${Math.max(22, Math.round(audioLevel * s * 100))}%` }} />
              ))}
            </div>
            <span className="tabular-nums font-medium">
              录音中 {String(Math.floor(recordSec / 60)).padStart(2, '0')}:{String(recordSec % 60).padStart(2, '0')}
            </span>
            <span className="hidden sm:inline dd-muted">试说「明天下午3点 开会 高优先级 标签工作」</span>
          </div>
          <div className="flex items-center gap-2.5">
            <button type="button" onClick={() => void handleToggleVoice()} className="rounded px-2 py-0.5 font-medium text-white cursor-pointer" style={{ background: 'var(--danger)' }}>完成并转写</button>
            <button type="button" onClick={handleCancelVoice} className="underline underline-offset-2 cursor-pointer dd-muted">取消</button>
          </div>
        </div>
      )}

      {isBusy && (
        <div className="flex items-center gap-2 border-t dd-divider px-3.5 py-1.5 text-[11px]" style={{ color: 'var(--accent-ink)' }}>
          <Loader2 size={12} className="animate-spin" />
          <span>正在将 16kHz 音频上传至语音引擎识别并解析待办字段…</span>
        </div>
      )}

      {voiceNotice && voicePhase === 'idle' && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t dd-divider px-3.5 py-2 text-[11px] dd-muted">
          <span>{voiceNotice.text}</span>
          <div className="flex items-center gap-2 shrink-0">
            {voiceNotice.needsConfig && onOpenSettings && (
              <button type="button" onClick={onOpenSettings} className="dd-btn-primary px-2 py-0.5">去设置配置</button>
            )}
            <button type="button" onClick={() => setVoiceNotice(null)} className="underline underline-offset-2 cursor-pointer">关闭</button>
          </div>
        </div>
      )}

      {hasChips && parsed && (
        <div className="flex flex-wrap items-center gap-1.5 border-t dd-divider px-3.5 py-2 text-[11px]">
          <span className="dd-muted">识别：</span>
          {parsed.dueDate && <Chip icon={<Calendar size={11} />} label={formatChineseDateLabel(parsed.dueDate)} accent />}
          {parsed.dueTime && <Chip icon={<Clock size={11} />} label={`${parsed.dueTime}${parsed.durationMinutes ? ` (${parsed.durationMinutes}分钟)` : ''}`} accent />}
          {parsed.repeat && <Chip icon={<Repeat size={11} />} label={formatRepeatRuleLabel(parsed.repeat)} />}
          {parsed.priority !== null && <Chip icon={<Flag size={11} />} label={PRIORITY_META[parsed.priority].shortLabel} color={PRIORITY_META[parsed.priority].color} />}
          {parsed.tags.map((tag) => <Chip key={tag} icon={<Hash size={11} />} label={tag} />)}
          {parsed.listName && <Chip icon={<Folder size={11} />} label={parsed.listName} />}
        </div>
      )}
    </form>
  );
}
