import { showBrowserNotification } from './sound.js';

export type RuntimePlatform = 'tauri' | 'android' | 'web';

interface AndroidBridge {
  syncReminders(args: { reminders: Array<{ id: string; title: string; body: string; triggerAtMs: number }> }): Promise<void>;
  startFocusService(args: { title: string; mode: 'pomodoro' | 'stopwatch'; targetEndMs: number; startedAtMs: number }): Promise<void>;
  stopFocusService(): Promise<void>;
  syncWidgetTasks(args: { tasks: Array<{ id: string; title: string; dueTime?: string | null; priority: number; completed: boolean }> }): Promise<void>;
  consumeWidgetActions(): Promise<{ actions: Array<{ taskId: string; completed: boolean; timestamp: number }> }>;
  consumeLaunchAction(): Promise<{ action?: string | null }>;
  setSystemBarStyle(args: { dark: boolean }): Promise<void>;
  getSystemInsets(): Promise<{ safeBottomPx?: number }>;
}

const getTauriInvoke = () =>
  typeof window === 'undefined'
    ? null
    : (window as unknown as { __TAURI_INTERNALS__?: { invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T> } }).__TAURI_INTERNALS__?.invoke ?? null;

const getAndroidPlugin = (): AndroidBridge | null => {
  if (typeof window === 'undefined') return null;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean; Plugins?: { DdjiNative?: AndroidBridge } } }).Capacitor;
  return cap?.isNativePlatform?.() ? (cap.Plugins?.DdjiNative ?? null) : null;
};

const invokeTauri = (cmd: string, args?: Record<string, unknown>) =>
  getTauriInvoke()?.(cmd, args).catch(() => {}) ?? Promise.resolve();

export const getRuntimePlatform = (): RuntimePlatform =>
  getTauriInvoke() ? 'tauri' : getAndroidPlugin() ? 'android' : 'web';

export async function sendPlatformNotification(title: string, body: string): Promise<void> {
  const invoke = getTauriInvoke();
  if (invoke) {
    await invoke('notify_native', { title, body }).catch(() => showBrowserNotification(title, body));
    return;
  }
  showBrowserNotification(title, body);
}

export const hideDesktopQuickAdd = () => invokeTauri('hide_quick_add');
export const showDesktopMainWindow = () => invokeTauri('show_main_window');
export const emitDesktopTasksChanged = () => invokeTauri('emit_tasks_changed');
export const updateDesktopTrayTooltip = (tooltip: string) => invokeTauri('update_tray_tooltip', { tooltip });

export function subscribeDesktopEvents(handlers: { onNavigate?: (target: string) => void; onTasksChanged?: () => void }): () => void {
  const listen = typeof window !== 'undefined'
    ? (window as unknown as { __TAURI__?: { event?: { listen?: <T>(ev: string, fn: (e: { payload: T }) => void) => Promise<() => void> } } }).__TAURI__?.event?.listen
    : undefined;
  if (!listen) return () => {};
  const unsubs: Array<() => void> = [];
  if (handlers.onNavigate) void listen<string>('ddji://navigate', (e) => handlers.onNavigate?.(e.payload)).then((u) => unsubs.push(u)).catch(() => {});
  if (handlers.onTasksChanged) void listen('ddji://tasks-changed', () => handlers.onTasksChanged?.()).then((u) => unsubs.push(u)).catch(() => {});
  return () => unsubs.forEach((u) => u());
}

export const syncAndroidReminders = (reminders: Array<{ id: string; title: string; body: string; triggerAtMs: number }>) =>
  getAndroidPlugin()?.syncReminders({ reminders }).catch(() => {}) ?? Promise.resolve();

export const startAndroidFocusService = (args: { title: string; mode: 'pomodoro' | 'stopwatch'; targetEndMs: number; startedAtMs: number }) =>
  getAndroidPlugin()?.startFocusService(args).catch(() => {}) ?? Promise.resolve();

export const stopAndroidFocusService = () =>
  getAndroidPlugin()?.stopFocusService().catch(() => {}) ?? Promise.resolve();

export const syncAndroidWidgetTasks = (tasks: Array<{ id: string; title: string; dueTime?: string | null; priority: number; completed: boolean }>) =>
  getAndroidPlugin()?.syncWidgetTasks({ tasks }).catch(() => {}) ?? Promise.resolve();

export const consumeAndroidWidgetActions = async () =>
  (await getAndroidPlugin()?.consumeWidgetActions().catch(() => ({ actions: [] })))?.actions ?? [];

export const consumeAndroidLaunchAction = async () =>
  (await getAndroidPlugin()?.consumeLaunchAction().catch(() => ({ action: null })))?.action ?? null;

export const setAndroidSystemBarStyle = (dark: boolean) =>
  getAndroidPlugin()?.setSystemBarStyle({ dark }).catch(() => {}) ?? Promise.resolve();

export const getAndroidSystemInsets = async () =>
  (await getAndroidPlugin()?.getSystemInsets().catch(() => ({ safeBottomPx: 0 }))) ?? { safeBottomPx: 0 };
