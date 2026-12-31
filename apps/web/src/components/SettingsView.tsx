import {
  exportToCsv,
  exportToJson,
  exportToMarkdown,
  normalizeSpokenTaskText,
  parseDidaCsv,
  parseJsonBackup,
  type BackupSnapshot,
  type DidaImportResult,
  type IcsSubscription,
  type TaskList,
  type ThemeMode,
  type UserSettings,
  type VoiceProvider,
  type WebhookChannel,
} from '@ddji/core';
import { Bell, Calendar, Cloud, Download, Eye, Loader2, Mic, Palette, Square, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  addIcsSubscription, buildBackupSnapshot, commitDidaImport,
  deleteIcsSubscription, restoreJsonBackup, toggleIcsSubscription,
} from '../db/database.js';
import { requestBrowserNotificationPermission } from '../lib/sound.js';
import {
  getVoiceApiKey, resolveVoiceSettings, setVoiceApiKey,
  startAudioRecording, transcribeAudioBlob, VOICE_PRESETS, type AudioRecorderHandle,
} from '../lib/speech.js';
import {
  fetchAuthConfig, loadAuthSession, loadNotificationChannels, loginAccount,
  logoutAccount, registerAccount, saveNotificationChannel, testNotificationChannel,
  type ChannelSummary, type StoredAuthSession,
} from '../lib/syncClient.js';

interface SettingsViewProps {
  settings: UserSettings;
  lists: TaskList[];
  icsSubscriptions: IcsSubscription[];
  onUpdateSettings: (patch: Partial<UserSettings>) => Promise<void>;
  onSyncNow: () => Promise<void>;
  onToast: (message: string) => void;
}

function downloadText(filename: string, content: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  Object.assign(document.createElement('a'), { href: url, download: filename }).click();
  URL.revokeObjectURL(url);
}

export function SettingsView({ settings, lists, icsSubscriptions, onUpdateSettings, onSyncNow, onToast }: SettingsViewProps) {
  const [importPreview, setImportPreview] = useState<DidaImportResult | null>(null);
  const [jsonPreview, setJsonPreview] = useState<BackupSnapshot | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [icsName, setIcsName] = useState('');
  const [icsUrl, setIcsUrl] = useState('');

  const [session, setSession] = useState<StoredAuthSession | null>(null);
  const [apiBaseUrl, setApiBaseUrl] = useState('');
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [inviteRequired, setInviteRequired] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);

  const [whChannel, setWhChannel] = useState<WebhookChannel>('wecom');
  const [whForm, setWhForm] = useState({ enabled: true, endpoint: '', secret: '', chatId: '', email: '' });
  const [savedChannels, setSavedChannels] = useState<ChannelSummary[]>([]);

  const voice = resolveVoiceSettings(settings.voice);
  const [voiceApiKeyInput, setVoiceApiKeyInput] = useState(() => getVoiceApiKey());
  const [testPhase, setTestPhase] = useState<'idle' | 'recording' | 'transcribing'>('idle');
  const [testResult, setTestResult] = useState<string | null>(null);
  const testRecorderRef = useRef<AudioRecorderHandle | null>(null);

  useEffect(() => () => { testRecorderRef.current?.cancel(); }, []);

  useEffect(() => {
    loadAuthSession().then((s) => {
      setSession(s);
      if (s?.apiBaseUrl) setApiBaseUrl(s.apiBaseUrl);
      if (s) loadNotificationChannels().then(setSavedChannels).catch(() => {});
    });
  }, []);

  useEffect(() => {
    const hit = savedChannels.find((c) => c.channel === whChannel);
    setWhForm({ enabled: hit?.enabled ?? false, endpoint: hit?.endpoint ?? '', secret: '', chatId: hit?.chatId ?? '', email: hit?.email ?? '' });
  }, [whChannel, savedChannels]);

  const handleExport = async (fmt: 'json' | 'csv' | 'md') => {
    const snap = await buildBackupSnapshot();
    const d = snap.exportedAt.slice(0, 10);
    if (fmt === 'json') downloadText(`ddji-backup-${d}.json`, exportToJson(snap), 'application/json');
    else if (fmt === 'csv') downloadText(`ddji-tasks-${d}.csv`, exportToCsv(snap), 'text/csv;charset=utf-8');
    else downloadText(`ddji-tasks-${d}.md`, exportToMarkdown(snap), 'text/markdown;charset=utf-8');
    onToast(`已导出 ${fmt.toUpperCase()} 备份文件`);
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>, kind: 'csv' | 'json') => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    try {
      const text = await file.text();
      if (kind === 'csv') setImportPreview(parseDidaCsv(text, { existingLists: lists, inboxListId: 'inbox' }));
      else setJsonPreview(parseJsonBackup(text));
    } catch (err) {
      if (kind === 'csv') setImportPreview(null); else setJsonPreview(null);
      setImportError(err instanceof Error ? err.message : '解析文件失败');
    } finally {
      e.target.value = '';
    }
  };

  const activeIcs = icsSubscriptions.filter((s) => !s.deletedAt);

  return (
    <div className="mx-auto flex h-full w-full max-w-3xl flex-col gap-5 overflow-y-auto px-3.5 py-3 pb-24 md:px-6 md:py-6 md:pb-16">
      <div>
        <h1 className="hidden md:block text-[22px] font-semibold tracking-tight">设置</h1>
        <p className="mt-0.5 text-xs dd-muted">数据默认保存在本机 IndexedDB，零费用即可完整使用；连接 Cloudflare Workers 后端即可多端增量同步。</p>
      </div>

      {/* Theme */}
      <section className="dd-card p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold"><Palette size={15} style={{ color: 'var(--accent)' }} />外观主题</div>
        <div className="flex gap-2">
          {([['light', '浅色'], ['dark', '深色'], ['system', '跟随系统']] as Array<[ThemeMode, string]>).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => void onUpdateSettings({ theme: mode })}
              className="dd-btn px-4 py-1.5 text-xs font-medium"
              style={{
                borderColor: settings.theme === mode ? 'var(--accent)' : undefined,
                background: settings.theme === mode ? 'var(--bg-active)' : undefined,
                color: settings.theme === mode ? 'var(--accent-ink)' : undefined,
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      {/* Module toggles */}
      <section className="dd-card p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold"><Eye size={15} style={{ color: 'var(--accent)' }} />模块显示开关</div>
        <p className="text-xs dd-muted">关闭不常用的效率视图后，侧栏将立即隐藏对应入口，保持零干扰极简体验。</p>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 text-xs">
          {([['calendar', '日历视图'], ['matrix', '四象限'], ['kanban', '看板'], ['focus', '番茄专注']] as const).map(([key, label]) => (
            <label key={key} className="dd-surface flex items-center justify-between rounded-lg px-3 py-2 cursor-pointer">
              <span>{label}</span>
              <input type="checkbox" checked={settings.modules[key]} onChange={(e) => void onUpdateSettings({ modules: { ...settings.modules, [key]: e.target.checked } })} />
            </label>
          ))}
        </div>
      </section>

      {/* Calendar & ICS */}
      <section className="dd-card p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold"><Calendar size={15} style={{ color: 'var(--accent)' }} />日历、农历与只读 ICS 订阅</div>
        <div className="flex flex-wrap gap-4 text-xs">
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={settings.showLunar} onChange={(e) => void onUpdateSettings({ showLunar: e.target.checked })} />显示中国农历与传统节日
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={settings.showHolidays} onChange={(e) => void onUpdateSettings({ showHolidays: e.target.checked })} />显示法定节假日与调休（休/班）
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            周起始日：
            <select value={settings.weekdayStart} onChange={(e) => void onUpdateSettings({ weekdayStart: Number(e.target.value) as 0 | 1 })} className="dd-input px-2 py-0.5">
              <option value={1}>周一</option><option value={0}>周日</option>
            </select>
          </label>
        </div>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!icsName.trim() || !icsUrl.trim()) return;
            await addIcsSubscription(icsName, icsUrl, '#0891B2');
            setIcsName(''); setIcsUrl(''); onToast('已添加只读 ICS 日历订阅');
          }}
          className="grid grid-cols-1 gap-2 sm:grid-cols-[140px_1fr_auto]"
        >
          <input type="text" value={icsName} onChange={(e) => setIcsName(e.target.value)} placeholder="订阅名称" className="dd-input px-2.5 py-1.5 text-xs" />
          <input type="url" value={icsUrl} onChange={(e) => setIcsUrl(e.target.value)} placeholder="https://... 只读 .ics 链接" className="dd-input px-2.5 py-1.5 text-xs" />
          <button type="submit" className="dd-btn-primary px-3 py-1.5 text-xs">添加订阅</button>
        </form>

        {activeIcs.length > 0 && (
          <div className="space-y-1.5 text-xs">
            {activeIcs.map((sub) => (
              <div key={sub.id} className="dd-surface flex items-center justify-between gap-2 rounded-lg px-3 py-1.5">
                <label className="flex items-center gap-2 truncate cursor-pointer">
                  <input type="checkbox" checked={sub.enabled} onChange={(e) => void toggleIcsSubscription(sub.id, e.target.checked)} />
                  <span className="font-medium">{sub.name}</span><span className="truncate opacity-60">{sub.url}</span>
                </label>
                <button type="button" onClick={() => void deleteIcsSubscription(sub.id)} className="text-[11px] cursor-pointer" style={{ color: 'var(--danger)' }}>移除</button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Focus & Browser notification */}
      <section className="dd-card p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold"><Bell size={15} style={{ color: 'var(--accent)' }} />专注时长与浏览器通知</div>
        <div className="flex flex-wrap items-center gap-4 text-xs">
          {([
            ['pomodoroMinutes', '番茄（分钟）', 5, 120, 25],
            ['shortBreakMinutes', '短休', 1, 30, 5],
            ['longBreakMinutes', '长休', 5, 60, 15],
          ] as const).map(([field, label, min, max, def]) => (
            <label key={field} className="flex items-center gap-2">
              {label}
              <input
                type="number" min={min} max={max} value={settings[field]}
                onChange={(e) => void onUpdateSettings({ [field]: Math.max(min, Number(e.target.value) || def) })}
                className="dd-input w-15 px-2 py-1 tabular-nums"
              />
            </label>
          ))}
          <button
            type="button"
            onClick={async () => {
              const perm = await requestBrowserNotificationPermission();
              await onUpdateSettings({ browserNotifications: perm === 'granted' });
              onToast(perm === 'granted' ? '已开启浏览器提醒通知' : '未获得浏览器通知权限');
            }}
            className="dd-btn px-3 py-1.5 text-xs font-medium"
          >
            {settings.browserNotifications ? '已启用通知' : '申请通知权限'}
          </button>
        </div>
      </section>

      {/* Voice ASR engine */}
      <section className="dd-card p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold"><Mic size={15} style={{ color: 'var(--accent)' }} />语音速记引擎（录音 + 免费中文转写）</div>
        <p className="text-xs leading-relaxed dd-muted">
          使用浏览器标准麦克风录音并自动转为 16kHz WAV 上传识别，不依赖 Google 服务，所有浏览器均可稳定使用。API Key 仅保存在本机浏览器，不随云同步或备份导出。
        </p>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-xs">
          {(Object.keys(VOICE_PRESETS) as VoiceProvider[]).map((provider) => {
            const p = VOICE_PRESETS[provider];
            const active = voice.provider === provider;
            return (
              <button
                key={provider}
                type="button"
                onClick={() => void onUpdateSettings({ voice: { ...voice, provider, endpoint: p.defaultEndpoint, model: p.defaultModel } })}
                className="dd-btn flex flex-col items-start gap-1 p-2.5 text-left"
                style={{ borderColor: active ? 'var(--accent)' : undefined, background: active ? 'var(--bg-active)' : undefined }}
              >
                <span className="font-medium">{p.label}</span>
                <span className="text-[11px] leading-snug dd-muted">{p.description}</span>
              </button>
            );
          })}
        </div>

        {(voice.provider === 'siliconflow' || voice.provider === 'openai_compatible') && (
          <div className="space-y-2.5 text-xs pt-1">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="dd-muted">
                  API Key（仅存本机）
                  {voice.provider === 'siliconflow' && (
                    <a href="https://cloud.siliconflow.cn/account/ak" target="_blank" rel="noopener noreferrer" className="ml-1.5 underline underline-offset-2" style={{ color: 'var(--accent)' }}>免费获取</a>
                  )}
                </span>
                <input type="password" value={voiceApiKeyInput} onChange={(e) => { setVoiceApiKeyInput(e.target.value); setVoiceApiKey(e.target.value); }} placeholder="sk-..." className="dd-input w-full px-2.5 py-1.5" />
              </label>
              <label className="space-y-1">
                <span className="dd-muted">模型名称</span>
                <input type="text" value={voice.model} onChange={(e) => void onUpdateSettings({ voice: { ...voice, model: e.target.value } })} placeholder="FunAudioLLM/SenseVoiceSmall" className="dd-input w-full px-2.5 py-1.5" />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="dd-muted">转写接口地址（OpenAI Audio Transcriptions 兼容）</span>
              <input type="url" value={voice.endpoint} onChange={(e) => void onUpdateSettings({ voice: { ...voice, endpoint: e.target.value } })} placeholder="https://api.siliconflow.cn/v1/audio/transcriptions" className="dd-input w-full px-2.5 py-1.5" />
            </label>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={voice.autoSubmit} onChange={(e) => void onUpdateSettings({ voice: { ...voice, autoSubmit: e.target.checked } })} />
            语音识别完成后自动添加任务（关闭则先填入输入框供核对）
          </label>

          {voice.provider !== 'browser' && (
            <button
              type="button"
              disabled={testPhase === 'transcribing'}
              onClick={async () => {
                setTestResult(null);
                if (testPhase === 'recording') {
                  const handle = testRecorderRef.current; testRecorderRef.current = null;
                  if (!handle) return;
                  setTestPhase('transcribing');
                  try {
                    const { blob, filename } = await handle.stop();
                    const raw = await transcribeAudioBlob(blob, filename, voice);
                    setTestResult(`识别原文：「${raw}」 → 规整后：「${normalizeSpokenTaskText(raw)}」`);
                  } catch (err) { setTestResult(`测试失败：${err instanceof Error ? err.message : '未知错误'}`); }
                  finally { setTestPhase('idle'); }
                  return;
                }
                try { testRecorderRef.current = await startAudioRecording({ maxSeconds: 15 }); setTestPhase('recording'); }
                catch (err) { setTestResult(`无法录音：${err instanceof Error ? err.message : '未知错误'}`); }
              }}
              className="dd-btn inline-flex items-center gap-1.5 px-3 py-1.5 font-medium disabled:opacity-50"
              style={{ borderColor: testPhase === 'recording' ? 'var(--danger)' : undefined, color: testPhase === 'recording' ? 'var(--danger)' : undefined }}
            >
              {testPhase === 'transcribing' ? <><Loader2 size={13} className="animate-spin" /> 转写中…</> : testPhase === 'recording' ? <><Square size={12} fill="currentColor" /> 停止并测试识别</> : <><Mic size={13} /> 录音测试</>}
            </button>
          )}
        </div>
        {testResult && <div className="dd-surface rounded-lg px-3 py-2 text-xs">{testResult}</div>}
      </section>

      {/* Data Import & Export */}
      <section className="dd-card p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold"><Upload size={15} style={{ color: 'var(--accent)' }} />数据迁移（滴答清单 CSV 导入与全量导出）</div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="dd-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2">
            <Upload size={14} />导入滴答清单 CSV
            <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => void handleFilePick(e, 'csv')} />
          </label>
          <label className="dd-btn inline-flex items-center gap-1.5 px-3 py-2">
            <Upload size={14} />恢复 JSON 备份
            <input type="file" accept=".json,application/json" className="hidden" onChange={(e) => void handleFilePick(e, 'json')} />
          </label>
          {([['json', '导出 JSON'], ['csv', '导出 CSV'], ['md', '导出 Markdown']] as const).map(([fmt, label]) => (
            <button key={fmt} type="button" onClick={() => void handleExport(fmt)} className="dd-btn inline-flex items-center gap-1.5 px-3 py-2">
              <Download size={14} />{label}
            </button>
          ))}
        </div>

        {importError && <p className="text-xs" style={{ color: 'var(--danger)' }}>{importError}</p>}

        {jsonPreview && (
          <div className="dd-surface rounded-lg p-3 text-xs space-y-2" style={{ borderColor: 'var(--accent)' }}>
            <div>
              已校验 DD记 备份（导出于 {jsonPreview.exportedAt.slice(0, 16).replace('T', ' ')}）：包含 <strong>{jsonPreview.tasks.length}</strong> 条任务、<strong>{jsonPreview.lists.length}</strong> 个清单、<strong>{jsonPreview.focusSessions.length}</strong> 条专注记录。
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={async () => { await restoreJsonBackup(jsonPreview); onToast(`已恢复 ${jsonPreview.tasks.length} 条任务与 ${jsonPreview.lists.length} 个清单`); setJsonPreview(null); }} className="dd-btn-primary px-3 py-1">确认合并恢复</button>
              <button type="button" onClick={() => setJsonPreview(null)} className="dd-btn px-3 py-1">取消</button>
            </div>
          </div>
        )}

        {importPreview && (
          <div className="dd-surface rounded-lg p-3 text-xs space-y-2" style={{ borderColor: 'var(--accent)' }}>
            <div>
              解析完成：待导入 <strong>{importPreview.stats.importedTasks}</strong> 条任务、<strong>{importPreview.stats.importedLists}</strong> 个新清单、<strong>{importPreview.stats.importedSubtasks}</strong> 条子任务
              {importPreview.stats.skippedNotes > 0 ? `（已跳过 ${importPreview.stats.skippedNotes} 条长文笔记）` : ''}。
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={async () => { await commitDidaImport(importPreview); onToast(`已导入 ${importPreview.stats.importedTasks} 条任务`); setImportPreview(null); }} className="dd-btn-primary px-3 py-1">确认写入本地库</button>
              <button type="button" onClick={() => setImportPreview(null)} className="dd-btn px-3 py-1">取消</button>
            </div>
          </div>
        )}
      </section>

      {/* Cloud Sync & Webhook */}
      <section className="dd-card p-4 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold"><Cloud size={15} style={{ color: 'var(--accent)' }} />云同步账号与多端推送（可选）</div>

        {!session ? (
          <form
            onSubmit={async (e) => {
              e.preventDefault(); setAuthBusy(true);
              try {
                const next = authMode === 'login'
                  ? await loginAccount(apiBaseUrl, { email, password })
                  : await registerAccount(apiBaseUrl, { email, password, displayName: displayName || undefined, inviteCode: inviteCode || undefined });
                setSession(next); setPassword('');
                onToast(authMode === 'login' ? '已登录云同步账号' : '注册成功并已登录');
                await onSyncNow();
              } catch (err) { onToast(err instanceof Error ? err.message : '认证失败'); }
              finally { setAuthBusy(false); }
            }}
            className="space-y-2.5 text-xs"
          >
            <div className="flex gap-2">
              <input type="text" value={apiBaseUrl} onChange={(e) => setApiBaseUrl(e.target.value)} placeholder="API 地址（留空走同源 /api，或填 https://ddji-api.xxx.workers.dev）" className="dd-input flex-1 px-2.5 py-1.5" />
              <button type="button" onClick={async () => { try { const c = await fetchAuthConfig(apiBaseUrl); setInviteRequired(c.inviteCodeRequired); onToast(c.inviteCodeRequired ? '该服务器已开启邀请码注册' : '该服务器允许开放注册'); } catch (err) { onToast(err instanceof Error ? err.message : '无法连接同步服务器'); } }} className="dd-btn px-3 py-1.5">检测服务</button>
            </div>

            <div className="flex gap-2">
              {(['login', 'register'] as const).map((m) => (
                <button key={m} type="button" onClick={() => setAuthMode(m)} className="rounded-md px-3 py-1 font-medium cursor-pointer" style={{ background: authMode === m ? 'var(--bg-active)' : 'transparent', color: authMode === m ? 'var(--accent-ink)' : 'var(--ink-muted)' }}>
                  {m === 'login' ? '登录' : '注册新账号'}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="邮箱" className="dd-input px-2.5 py-1.5" />
              <input required minLength={8} type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="密码（至少 8 位）" className="dd-input px-2.5 py-1.5" />
              {authMode === 'register' && (
                <>
                  <input type="text" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="昵称（可选）" className="dd-input px-2.5 py-1.5" />
                  <input type="text" value={inviteCode} onChange={(e) => setInviteCode(e.target.value)} placeholder={inviteRequired ? '邀请码（必填）' : '邀请码（如服务器已开启）'} required={inviteRequired} className="dd-input px-2.5 py-1.5" />
                </>
              )}
            </div>
            <button type="submit" disabled={authBusy} className="dd-btn-primary px-4 py-1.5 disabled:opacity-50">{authMode === 'login' ? '登录并同步' : '注册并开启同步'}</button>
          </form>
        ) : (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>已登录：<strong>{session.user.displayName}</strong>（{session.user.email}）</div>
              <div className="flex gap-2">
                <button type="button" onClick={() => void onSyncNow()} className="dd-btn-primary px-3 py-1.5">立即同步</button>
                <button type="button" onClick={async () => { await logoutAccount(); setSession(null); onToast('已退出云同步账号（本地数据完整保留）'); }} className="dd-btn px-3 py-1.5">退出登录</button>
              </div>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await saveNotificationChannel({ channel: whChannel, enabled: whForm.enabled, endpoint: whForm.endpoint || undefined, secret: whForm.secret || undefined, chatId: whForm.chatId || undefined, email: whForm.email || undefined });
                  setWhForm((prev) => ({ ...prev, secret: '' }));
                  setSavedChannels(await loadNotificationChannels().catch(() => savedChannels));
                  onToast('Webhook 提醒配置已保存');
                } catch (err) { onToast(err instanceof Error ? err.message : '保存失败'); }
              }}
              className="space-y-2 border-t dd-divider pt-3"
            >
              <div className="font-medium">服务端定时提醒推送（Cloudflare Cron 每 5 分钟扫描）</div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <select value={whChannel} onChange={(e) => setWhChannel(e.target.value as WebhookChannel)} className="dd-input px-2.5 py-1.5">
                  <option value="wecom">企业微信机器人</option><option value="feishu">飞书机器人</option>
                  <option value="telegram">Telegram Bot</option><option value="bark">Bark (iOS/推送)</option><option value="email">邮件 Webhook</option>
                </select>
                <label className="flex items-center gap-2 cursor-pointer px-2">
                  <input type="checkbox" checked={whForm.enabled} onChange={(e) => setWhForm((p) => ({ ...p, enabled: e.target.checked }))} />启用该提醒渠道
                </label>
                <input type="url" value={whForm.endpoint} onChange={(e) => setWhForm((p) => ({ ...p, endpoint: e.target.value }))} placeholder="Webhook / Bark Endpoint 地址" className="dd-input px-2.5 py-1.5 sm:col-span-2" />
                {(whChannel === 'telegram' || whChannel === 'email') && (
                  <input type="password" value={whForm.secret} onChange={(e) => setWhForm((p) => ({ ...p, secret: e.target.value }))} placeholder={whChannel === 'telegram' ? 'Telegram Bot Token' : 'Authorization Bearer Key'} className="dd-input px-2.5 py-1.5" />
                )}
                {whChannel === 'telegram' && <input type="text" value={whForm.chatId} onChange={(e) => setWhForm((p) => ({ ...p, chatId: e.target.value }))} placeholder="Telegram Chat ID" className="dd-input px-2.5 py-1.5" />}
                {whChannel === 'email' && <input type="email" value={whForm.email} onChange={(e) => setWhForm((p) => ({ ...p, email: e.target.value }))} placeholder="接收提醒邮箱" className="dd-input px-2.5 py-1.5" />}
              </div>
              <div className="flex gap-2">
                <button type="submit" className="dd-btn px-3 py-1.5 font-medium">保存提醒渠道</button>
                <button type="button" onClick={async () => { try { const hit = (await testNotificationChannel(whChannel))[0]; onToast(!hit ? '尚未保存该渠道配置' : hit.ok ? '测试推送已发送成功' : `推送失败：${hit.error ?? '未知错误'}`); } catch (err) { onToast(err instanceof Error ? err.message : '测试失败'); } }} className="dd-btn px-3 py-1.5">发送测试消息</button>
              </div>
            </form>
          </div>
        )}
      </section>
    </div>
  );
}
