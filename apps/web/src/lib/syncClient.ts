import {
  mergeEntityRecord,
  shouldApplyRemote,
  type AuthResponse,
  type AuthUser,
  type SyncChangesPayload,
  type SyncPullResponse,
  type SyncPushResponse,
  type SyncableRecord,
  type WebhookChannel,
} from '@ddji/core';
import type { Table } from 'dexie';
import { db, getSettingsRecord, getSyncMeta, setSyncMeta } from '../db/database.js';

export interface StoredAuthSession {
  apiBaseUrl: string;
  accessToken: string;
  refreshToken: string;
  user: AuthUser;
}

export interface ChannelSummary {
  channel: WebhookChannel;
  enabled: boolean;
  endpoint: string;
  hasSecret: boolean;
  chatId: string;
  email: string;
}

const SESSION_KEY = 'authSession';
const CURSOR_KEY = 'syncCursor';
const LAST_SYNC_KEY = 'lastSyncedAt';

const apiUrl = (base: string, pathname: string) => {
  const trimmed = base.trim().replace(/\/+$/, '');
  return trimmed ? `${trimmed}${pathname}` : pathname;
};

export async function loadAuthSession(): Promise<StoredAuthSession | null> {
  const raw = await getSyncMeta(SESSION_KEY);
  if (!raw) return null;
  try { return JSON.parse(raw) as StoredAuthSession; } catch { return null; }
}

const saveAuthSession = (s: StoredAuthSession | null) =>
  setSyncMeta(SESSION_KEY, s ? JSON.stringify(s) : '');

async function apiJson<T>(baseUrl: string, pathname: string, init: RequestInit = {}, token?: string): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) headers.set('Content-Type', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(apiUrl(baseUrl, pathname), { ...init, headers });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(String(data.error ?? `请求失败 (HTTP ${res.status})`));
  return data as T;
}

async function persistAuth(apiBaseUrl: string, pathname: string, body: unknown): Promise<StoredAuthSession> {
  const data = await apiJson<AuthResponse>(apiBaseUrl, pathname, { method: 'POST', body: JSON.stringify(body) });
  const session: StoredAuthSession = {
    apiBaseUrl: apiBaseUrl.trim().replace(/\/+$/, ''),
    accessToken: data.accessToken,
    refreshToken: data.refreshToken,
    user: data.user,
  };
  await saveAuthSession(session);
  return session;
}

export const fetchAuthConfig = (apiBaseUrl: string) =>
  apiJson<{ allowRegistration: boolean; inviteCodeRequired: boolean }>(apiBaseUrl, '/api/auth/config');

export const registerAccount = (
  apiBaseUrl: string,
  payload: { email: string; password: string; displayName?: string; inviteCode?: string },
) => persistAuth(apiBaseUrl, '/api/auth/register', payload);

export const loginAccount = (apiBaseUrl: string, payload: { email: string; password: string }) =>
  persistAuth(apiBaseUrl, '/api/auth/login', payload);

export async function logoutAccount(): Promise<void> {
  const session = await loadAuthSession();
  if (session) {
    await apiJson(session.apiBaseUrl, '/api/auth/logout', {
      method: 'POST', body: JSON.stringify({ refreshToken: session.refreshToken }),
    }).catch(() => {});
  }
  await saveAuthSession(null);
}

const refreshIfNeeded = (session: StoredAuthSession) =>
  persistAuth(session.apiBaseUrl, '/api/auth/refresh', { refreshToken: session.refreshToken });

async function authorizedJson<T>(
  session: StoredAuthSession,
  pathname: string,
  init: RequestInit = {},
): Promise<{ data: T; session: StoredAuthSession }> {
  try {
    return { data: await apiJson<T>(session.apiBaseUrl, pathname, init, session.accessToken), session };
  } catch (err) {
    if (err instanceof Error && /过期|无效|401/.test(err.message)) {
      const next = await refreshIfNeeded(session);
      return { data: await apiJson<T>(next.apiBaseUrl, pathname, init, next.accessToken), session: next };
    }
    throw err;
  }
}

async function mergeTable<T extends SyncableRecord>(table: Table<T, string>, remotes?: T[]): Promise<number> {
  let count = 0;
  for (const remote of remotes ?? []) {
    const local = await table.get(remote.id);
    if (mergeEntityRecord(local, remote) === remote) {
      await table.put(remote);
      count += 1;
    }
  }
  return count;
}

export async function runSyncCycle(): Promise<{ pushed: number; pulled: number; syncedAt: string }> {
  const initialSession = await loadAuthSession();
  if (!initialSession) throw new Error('尚未登录云同步账号');
  let session: StoredAuthSession = initialSession;

  const dirty = await db.dirtyQueue.toArray();
  let pushed = 0;

  if (dirty.length > 0) {
    const changes: SyncChangesPayload = { lists: [], columns: [], tasks: [], focusSessions: [], icsSubscriptions: [], settings: null };
    const tableMap = {
      lists: [db.lists, changes.lists!],
      columns: [db.columns, changes.columns!],
      tasks: [db.tasks, changes.tasks!],
      focusSessions: [db.focusSessions, changes.focusSessions!],
      icsSubscriptions: [db.icsSubscriptions, changes.icsSubscriptions!],
    } as const;

    for (const d of dirty) {
      if (d.entity === 'settings') {
        changes.settings = await getSettingsRecord();
      } else {
        const [table, bucket] = tableMap[d.entity];
        const item = await (table as Table<unknown, string>).get(d.recordId);
        if (item) (bucket as unknown[]).push(item);
      }
    }

    const pushOut = await authorizedJson<SyncPushResponse>(session, '/api/sync/push', {
      method: 'POST', body: JSON.stringify({ changes }),
    });
    session = pushOut.session;
    pushed =
      Object.values(pushOut.data.results).reduce((sum, b) => sum + b.accepted.length, 0) +
      (pushOut.data.settingsAccepted ? 1 : 0);
    await db.dirtyQueue.bulkDelete(dirty.map((d) => d.id));
  }

  let cursor = (await getSyncMeta(CURSOR_KEY)) ?? '';
  let pulled = 0;
  let serverTime = new Date().toISOString();

  for (let page = 0; page < 20; page += 1) {
    const pullOut: { data: SyncPullResponse; session: StoredAuthSession } =
      await authorizedJson<SyncPullResponse>(session, `/api/sync/pull?cursor=${encodeURIComponent(cursor)}&limit=200`);
    session = pullOut.session;
    const { changes, nextCursor, hasMore } = pullOut.data;
    serverTime = pullOut.data.serverTime;

    await db.transaction(
      'rw',
      [db.lists, db.columns, db.tasks, db.focusSessions, db.icsSubscriptions, db.settings],
      async () => {
        pulled += await mergeTable(db.lists, changes.lists);
        pulled += await mergeTable(db.columns, changes.columns);
        pulled += await mergeTable(db.tasks, changes.tasks);
        pulled += await mergeTable(db.focusSessions, changes.focusSessions);
        pulled += await mergeTable(db.icsSubscriptions, changes.icsSubscriptions);
        if (changes.settings && shouldApplyRemote((await getSettingsRecord()).updatedAt, changes.settings.updatedAt)) {
          await db.settings.put({ id: 'default', ...changes.settings });
          pulled += 1;
        }
      },
    );

    cursor = nextCursor;
    if (!hasMore) break;
  }

  await setSyncMeta(CURSOR_KEY, cursor);
  await setSyncMeta(LAST_SYNC_KEY, serverTime);
  return { pushed, pulled, syncedAt: serverTime };
}

export const getLastSyncedAt = () => getSyncMeta(LAST_SYNC_KEY);

export async function fetchIcsText(url: string): Promise<string> {
  const session = await loadAuthSession();
  try {
    const proxyRes = await fetch(apiUrl(session?.apiBaseUrl ?? '', `/api/ics/proxy?url=${encodeURIComponent(url)}`));
    if (proxyRes.ok) return await proxyRes.text();
  } catch { /* fallback to direct CORS fetch */ }
  const direct = await fetch(url);
  if (!direct.ok) throw new Error(`拉取日历失败 (HTTP ${direct.status})`);
  return direct.text();
}

export async function loadNotificationChannels(): Promise<ChannelSummary[]> {
  const session = await loadAuthSession();
  if (!session) return [];
  const { data } = await authorizedJson<{ channels: ChannelSummary[] }>(session, '/api/notifications/config');
  return data.channels;
}

export async function saveNotificationChannel(payload: {
  channel: WebhookChannel; enabled: boolean; endpoint?: string; secret?: string; chatId?: string; email?: string;
}): Promise<void> {
  const session = await loadAuthSession();
  if (!session) throw new Error('请先登录云同步账号');
  await authorizedJson(session, '/api/notifications/config', { method: 'PUT', body: JSON.stringify(payload) });
}

export async function testNotificationChannel(channel?: WebhookChannel) {
  const session = await loadAuthSession();
  if (!session) throw new Error('请先登录云同步账号');
  const { data } = await authorizedJson<{ outcomes: Array<{ channel: WebhookChannel; ok: boolean; error?: string }> }>(
    session, '/api/notifications/test', { method: 'POST', body: JSON.stringify(channel ? { channel } : {}) },
  );
  return data.outcomes;
}

export async function transcribeViaServer(blob: Blob, filename: string): Promise<string> {
  let session = await loadAuthSession();
  if (!session) throw new Error('NEED_WORKERS_AUTH');

  const send = async (s: StoredAuthSession) => {
    const form = new FormData();
    form.append('file', blob, filename);
    form.append('language', 'zh');
    const res = await fetch(apiUrl(s.apiBaseUrl, '/api/voice/transcribe'), {
      method: 'POST', headers: { Authorization: `Bearer ${s.accessToken}` }, body: form,
    });
    return { res, data: (await res.json().catch(() => ({}))) as { text?: string; error?: string } };
  };

  let { res, data } = await send(session);
  if (res.status === 401) ({ res, data } = await send(await refreshIfNeeded(session)));
  if (!res.ok) throw new Error(data.error ?? `服务端语音转写失败 (HTTP ${res.status})`);
  return (data.text ?? '').trim();
}
