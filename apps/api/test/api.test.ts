import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Env } from '../src/env.js';
import { app } from '../src/index.js';
import { runReminderSweep } from '../src/lib/webhook.js';

function createSqliteD1(): D1Database {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  const migDir = path.resolve(__dirname, '../migrations');
  for (const file of fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort()) {
    db.exec(fs.readFileSync(path.join(migDir, file), 'utf-8'));
  }

  const makeStatement = (sql: string, params: unknown[] = []) => ({
    bind(...nextParams: unknown[]) {
      return makeStatement(sql, nextParams);
    },
    async first<T = Record<string, unknown>>(): Promise<T | null> {
      const row = db.prepare(sql).get(...(params as never[]));
      return (row as T | undefined) ?? null;
    },
    async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
      return { results: db.prepare(sql).all(...(params as never[])) as T[] };
    },
    async run() {
      return { success: true, meta: db.prepare(sql).run(...(params as never[])) };
    },
  });

  return { prepare: (sql: string) => makeStatement(sql) } as unknown as D1Database;
}

describe('apps/api integration (Hono + SQLite D1 shim)', () => {
  let env: Env;
  const mockCalls: Array<{ url: string; method?: string; headers?: Record<string, string>; body?: string }> = [];

  beforeEach(() => {
    mockCalls.length = 0;
    env = {
      DB: createSqliteD1(),
      JWT_SECRET: 'ddji-super-secret-test-key-at-least-32-chars',
      INVITE_CODE: 'FAMILY2026',
      ALLOW_REGISTRATION: 'true',
      DEFAULT_TIMEZONE_OFFSET_MINUTES: '-480',
      __fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = init?.headers instanceof Headers
          ? Object.fromEntries(init.headers.entries())
          : ((init?.headers as Record<string, string> | undefined) ?? {});
        mockCalls.push({ url, method: init?.method ?? 'GET', headers, body: init?.body ? String(init.body) : undefined });

        if (url.includes('redirect-local.example.com')) {
          return new Response(null, { status: 302, headers: { Location: 'http://127.0.0.1:8080/internal.ics' } });
        }
        if (url.includes('redirect-ok.example.com')) {
          return new Response(null, { status: 302, headers: { Location: 'https://calendar.example.com/final.ics' } });
        }
        if (url.includes('calendar.example.com')) {
          return new Response('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR', {
            status: 200,
            headers: { 'Content-Type': 'text/calendar' },
          });
        }
        return new Response(JSON.stringify({ errcode: 0 }), { status: 200 });
      }) as typeof fetch,
    };
  });

  const req = (pathname: string, init?: RequestInit) =>
    app.fetch(new Request(`https://api.ddji.test${pathname}`, init), env);

  const authJson = (token: string, body?: unknown) => ({
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

  async function registerUser(email: string, password = 'Password123!', inviteCode = 'FAMILY2026') {
    const res = await req('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, inviteCode }),
    });
    return { status: res.status, data: (await res.json()) as Record<string, unknown> };
  }

  it('enforces invite code, authenticates, rotates refresh tokens, and exposes /auth/config', async () => {
    const cfg = await (await req('/api/auth/config')).json();
    expect(cfg).toEqual({ allowRegistration: true, inviteCodeRequired: true });

    const denied = await registerUser('a@example.com', 'Password123!', 'WRONG');
    expect(denied.status).toBe(403);

    const created = await registerUser('alice@example.com');
    expect(created.status).toBe(201);
    const accessToken = String(created.data.accessToken);
    const refreshToken = String(created.data.refreshToken);

    const me = await req('/api/auth/me', { headers: { Authorization: `Bearer ${accessToken}` } });
    expect(me.status).toBe(200);
    expect(((await me.json()) as { user: { email: string } }).user.email).toBe('alice@example.com');

    // Refresh rotates old refresh token
    const refreshed = await req('/api/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
    expect(refreshed.status).toBe(200);
    const reuseOld = await req('/api/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
    expect(reuseOld.status).toBe(401);
  });

  it('isolates lists, columns, tasks, and focusSessions across users and resolves LWW + soft-delete propagation', async () => {
    const alice = await registerUser('alice@example.com');
    const bob = await registerUser('bob@example.com');
    const aliceToken = String(alice.data.accessToken);
    const bobToken = String(bob.data.accessToken);

    const pushRes = await req('/api/sync/push', {
      method: 'POST',
      ...authJson(aliceToken, {
        changes: {
          lists: [
            {
              id: 'list-1', name: '工作', color: '#2563EB', kind: 'custom', viewMode: 'kanban', sortOrder: 1,
              createdAt: '2026-12-29T10:00:00.000Z', updatedAt: '2026-12-29T10:00:00.000Z',
            },
          ],
          columns: [
            {
              id: 'col-1', listId: 'list-1', name: '进行中', color: '#059669', sortOrder: 0,
              createdAt: '2026-12-29T10:00:00.000Z', updatedAt: '2026-12-29T10:00:00.000Z',
            },
          ],
          tasks: [
            {
              id: 'task-1', listId: 'list-1', columnId: 'col-1', title: 'Alice task v1', notes: '', priority: 2,
              status: 'todo', dueDate: '2026-12-29', dueTime: '15:00', allDay: false, tags: ['工作'], subtasks: [],
              repeat: { frequency: 'daily', interval: 7, from: 'completed' }, pinned: true,
              reminderOffsetMinutes: 10, sortOrder: 0,
              createdAt: '2026-12-29T10:00:00.000Z', updatedAt: '2026-12-29T10:00:00.000Z',
            },
          ],
          focusSessions: [
            {
              id: 'focus-1', taskId: 'task-1', mode: 'pomodoro', targetMinutes: 25, durationSeconds: 1500,
              startedAt: '2026-12-29T10:00:00.000Z', endedAt: '2026-12-29T10:25:00.000Z', completed: true,
              createdAt: '2026-12-29T10:25:00.000Z', updatedAt: '2026-12-29T10:25:00.000Z',
            },
          ],
        },
      }),
    });
    expect(pushRes.status).toBe(200);
    const pushBody = (await pushRes.json()) as {
      results: Record<'lists' | 'columns' | 'tasks' | 'focusSessions', { accepted: string[]; rejected: string[] }>;
    };
    expect(pushBody.results.lists.accepted).toEqual(['list-1']);
    expect(pushBody.results.columns.accepted).toEqual(['col-1']);
    expect(pushBody.results.tasks.accepted).toEqual(['task-1']);
    expect(pushBody.results.focusSessions.accepted).toEqual(['focus-1']);

    // Bob cannot read any of Alice's entities
    const bobPull = (await (await req('/api/sync/pull', { headers: { Authorization: `Bearer ${bobToken}` } })).json()) as {
      changes: { lists: unknown[]; columns: unknown[]; tasks: unknown[]; focusSessions: unknown[] };
    };
    expect(bobPull.changes.lists).toEqual([]);
    expect(bobPull.changes.columns).toEqual([]);
    expect(bobPull.changes.tasks).toEqual([]);
    expect(bobPull.changes.focusSessions).toEqual([]);

    // Bob cannot overwrite Alice's list, column, task, or focusSession even with newer timestamps
    const bobAttack = (await (
      await req('/api/sync/push', {
        method: 'POST',
        ...authJson(bobToken, {
          changes: {
            lists: [
              {
                id: 'list-1', name: 'Hacked list', color: '#000', kind: 'custom', viewMode: 'list', sortOrder: 0,
                createdAt: '2026-12-29T10:00:00.000Z', updatedAt: '2026-12-30T10:00:00.000Z',
              },
            ],
            columns: [
              {
                id: 'col-1', listId: 'list-1', name: 'Hacked col', sortOrder: 0,
                createdAt: '2026-12-29T10:00:00.000Z', updatedAt: '2026-12-30T10:00:00.000Z',
              },
            ],
            tasks: [
              {
                id: 'task-1', listId: 'list-1', title: 'Hacked', notes: '', priority: 3, status: 'todo', allDay: true,
                tags: [], subtasks: [], sortOrder: 0,
                createdAt: '2026-12-29T10:00:00.000Z', updatedAt: '2026-12-30T10:00:00.000Z',
              },
            ],
            focusSessions: [
              {
                id: 'focus-1', taskId: 'task-1', mode: 'stopwatch', targetMinutes: 10, durationSeconds: 600,
                startedAt: '2026-12-29T10:00:00.000Z', endedAt: '2026-12-29T10:10:00.000Z', completed: false,
                createdAt: '2026-12-29T10:25:00.000Z', updatedAt: '2026-12-30T10:00:00.000Z',
              },
            ],
          },
        }),
      })
    ).json()) as {
      results: Record<'lists' | 'columns' | 'tasks' | 'focusSessions', { accepted: string[]; rejected: string[] }>;
    };
    expect(bobAttack.results.lists.rejected).toEqual(['list-1']);
    expect(bobAttack.results.columns.rejected).toEqual(['col-1']);
    expect(bobAttack.results.tasks.rejected).toEqual(['task-1']);
    expect(bobAttack.results.focusSessions.rejected).toEqual(['focus-1']);

    // Alice stale update rejected by LWW
    const lwwRes = (await (
      await req('/api/sync/push', {
        method: 'POST',
        ...authJson(aliceToken, {
          changes: {
            tasks: [
              {
                id: 'task-1', listId: 'list-1', title: 'Stale title', notes: '', priority: 0, status: 'todo', allDay: true,
                tags: [], subtasks: [], sortOrder: 0,
                createdAt: '2026-12-29T10:00:00.000Z', updatedAt: '2026-12-29T09:59:00.000Z',
              },
            ],
          },
        }),
      })
    ).json()) as { results: { tasks: { rejected: string[] } } };
    expect(lwwRes.results.tasks.rejected).toEqual(['task-1']);

    // Pull initial state and capture cursor
    const pull1 = (await (await req('/api/sync/pull', { headers: { Authorization: `Bearer ${aliceToken}` } })).json()) as {
      changes: { tasks: Array<{ title: string; deletedAt: string | null; pinned?: boolean; repeat?: { from?: string } | null }> };
      nextCursor: string;
    };
    expect(pull1.changes.tasks[0].title).toBe('Alice task v1');
    expect(pull1.changes.tasks[0].deletedAt).toBeNull();
    expect(pull1.changes.tasks[0].pinned).toBe(true);
    expect(pull1.changes.tasks[0].repeat?.from).toBe('completed');

    // Alice soft-deletes task-1 -> propagated cleanly to incremental pull
    const delPush = (await (
      await req('/api/sync/push', {
        method: 'POST',
        ...authJson(aliceToken, {
          changes: {
            tasks: [
              {
                id: 'task-1', listId: 'list-1', title: 'Alice task v1', notes: '', priority: 2, status: 'todo', allDay: true,
                tags: [], subtasks: [], sortOrder: 0,
                createdAt: '2026-12-29T10:00:00.000Z', updatedAt: '2026-12-29T11:00:00.000Z', deletedAt: '2026-12-29T11:00:00.000Z',
              },
            ],
          },
        }),
      })
    ).json()) as { results: { tasks: { accepted: string[] } } };
    expect(delPush.results.tasks.accepted).toEqual(['task-1']);

    const pullDeleted = (await (
      await req(`/api/sync/pull?cursor=${encodeURIComponent(pull1.nextCursor)}`, {
        headers: { Authorization: `Bearer ${aliceToken}` },
      })
    ).json()) as { changes: { tasks: Array<{ id: string; deletedAt: string | null }> }; nextCursor: string };
    expect(pullDeleted.changes.tasks).toHaveLength(1);
    expect(pullDeleted.changes.tasks[0].deletedAt).toBe('2026-12-29T11:00:00.000Z');

    const pullEmpty = (await (
      await req(`/api/sync/pull?cursor=${encodeURIComponent(pullDeleted.nextCursor)}`, {
        headers: { Authorization: `Bearer ${aliceToken}` },
      })
    ).json()) as { changes: { tasks: unknown[] } };
    expect(pullEmpty.changes.tasks).toEqual([]);
  });

  it('paginates /api/sync/pull cleanly with limit=1, compound updated_at|id cursor, and hasMore', async () => {
    const user = await registerUser('page@example.com');
    const token = String(user.data.accessToken);

    await req('/api/sync/push', {
      method: 'POST',
      ...authJson(token, {
        changes: {
          tasks: [
            {
              id: 't-a', listId: 'inbox', title: 'Task A', notes: '', priority: 1, status: 'todo', allDay: true,
              tags: [], subtasks: [], sortOrder: 0, createdAt: '2026-12-29T10:00:00.000Z', updatedAt: '2026-12-29T10:00:00.000Z',
            },
            {
              id: 't-b', listId: 'inbox', title: 'Task B (same ts)', notes: '', priority: 1, status: 'todo', allDay: true,
              tags: [], subtasks: [], sortOrder: 1, createdAt: '2026-12-29T10:00:00.000Z', updatedAt: '2026-12-29T10:00:00.000Z',
            },
            {
              id: 't-c', listId: 'inbox', title: 'Task C', notes: '', priority: 1, status: 'todo', allDay: true,
              tags: [], subtasks: [], sortOrder: 2, createdAt: '2026-12-29T10:01:00.000Z', updatedAt: '2026-12-29T10:01:00.000Z',
            },
          ],
        },
      }),
    });

    const seen: string[] = [];
    const hasMoreFlags: boolean[] = [];
    let cursor = '';
    for (let page = 0; page < 5; page += 1) {
      const qs = cursor ? `?limit=1&cursor=${encodeURIComponent(cursor)}` : '?limit=1';
      const data = (await (await req(`/api/sync/pull${qs}`, { headers: { Authorization: `Bearer ${token}` } })).json()) as {
        changes: { tasks: Array<{ id: string }> };
        nextCursor: string;
        hasMore: boolean;
      };
      seen.push(...data.changes.tasks.map((t) => t.id));
      hasMoreFlags.push(data.hasMore);
      cursor = data.nextCursor;
      if (!data.hasMore) break;
    }

    expect(seen).toEqual(['t-a', 't-b', 't-c']);
    expect(hasMoreFlags).toEqual([true, true, false]);
  });

  it('blocks SSRF hosts and redirect-to-localhost in /api/ics/proxy, and allows valid HTTPS calendars/redirects', async () => {
    expect((await req('/api/ics/proxy?url=http://127.0.0.1:8080/secret.ics')).status).toBe(400);
    expect((await req('/api/ics/proxy?url=http://169.254.169.254/latest/meta-data/')).status).toBe(400);

    // Redirect to localhost must be blocked without contacting 127.0.0.1
    const redirectBlocked = await req('/api/ics/proxy?url=https://redirect-local.example.com/cal.ics');
    expect(redirectBlocked.status).toBe(400);
    expect(mockCalls.some((c) => c.url.includes('127.0.0.1'))).toBe(false);

    // Valid redirect to public HTTPS calendar succeeds
    const redirectAllowed = await req('/api/ics/proxy?url=https://redirect-ok.example.com/cal.ics');
    expect(redirectAllowed.status).toBe(200);
    expect(await redirectAllowed.text()).toContain('BEGIN:VCALENDAR');

    const allowed = await req('/api/ics/proxy?url=https://calendar.example.com/holidays.ics');
    expect(allowed.status).toBe(200);
    expect(await allowed.text()).toContain('BEGIN:VCALENDAR');
  });

  it('configures and dispatches all 5 webhook channels (wecom, feishu, telegram, bark, email)', async () => {
    const user = await registerUser('webhooks@example.com');
    const token = String(user.data.accessToken);

    const configs = [
      { channel: 'wecom', enabled: true, endpoint: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=k1' },
      { channel: 'feishu', enabled: true, endpoint: 'https://open.feishu.cn/open-apis/bot/v2/hook/k2' },
      { channel: 'telegram', enabled: true, secret: 'tg-bot-token', chatId: '123456' },
      { channel: 'bark', enabled: true, endpoint: 'https://api.day.app/bark-key/' },
      { channel: 'email', enabled: true, endpoint: 'https://mail.example.com/send', secret: 'mail-api-key', email: 'me@example.com' },
    ];

    for (const cfg of configs) {
      const res = await req('/api/notifications/config', { method: 'PUT', ...authJson(token, cfg) });
      expect(res.status).toBe(200);
    }

    const listRes = (await (await req('/api/notifications/config', { headers: { Authorization: `Bearer ${token}` } })).json()) as {
      channels: Array<{ channel: string; hasSecret: boolean; secret?: string }>;
    };
    expect(listRes.channels).toHaveLength(5);
    expect(listRes.channels.find((ch) => ch.channel === 'telegram')?.hasSecret).toBe(true);
    expect(listRes.channels.find((ch) => ch.channel === 'telegram')?.secret).toBeUndefined();

    const testRes = (await (await req('/api/notifications/test', { method: 'POST', ...authJson(token, {}) })).json()) as {
      outcomes: Array<{ channel: string; ok: boolean }>;
    };
    expect(testRes.outcomes).toHaveLength(5);
    expect(testRes.outcomes.every((o) => o.ok)).toBe(true);

    expect(mockCalls.some((c) => c.url.includes('qyapi.weixin.qq.com') && c.body?.includes('"msgtype":"text"'))).toBe(true);
    expect(mockCalls.some((c) => c.url.includes('open.feishu.cn') && c.body?.includes('"msg_type":"text"'))).toBe(true);
    expect(mockCalls.some((c) => c.url === 'https://api.telegram.org/bottg-bot-token/sendMessage' && c.body?.includes('"chat_id":"123456"'))).toBe(true);
    expect(mockCalls.some((c) => c.url.startsWith('https://api.day.app/bark-key/') && c.method === 'GET')).toBe(true);
    expect(
      mockCalls.some(
        (c) =>
          c.url === 'https://mail.example.com/send' &&
          c.headers?.Authorization === 'Bearer mail-api-key' &&
          c.body?.includes('"to":"me@example.com"'),
      ),
    ).toBe(true);
  });

  it('dispatches due task reminders via Cron sweep without duplicating', async () => {
    const alice = await registerUser('cron@example.com');
    const token = String(alice.data.accessToken);

    await req('/api/notifications/config', {
      method: 'PUT',
      ...authJson(token, {
        channel: 'wecom',
        enabled: true,
        endpoint: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=demo',
      }),
    });

    await req('/api/sync/push', {
      method: 'POST',
      ...authJson(token, {
        changes: {
          tasks: [
            {
              id: 'remind-1', listId: 'inbox', title: '提交季度复盘', notes: '', priority: 3, status: 'todo',
              dueDate: '2026-12-29', dueTime: '15:00', allDay: false, tags: [], subtasks: [],
              reminderOffsetMinutes: 15, sortOrder: 0,
              createdAt: '2026-12-29T06:00:00.000Z', updatedAt: '2026-12-29T06:00:00.000Z',
            },
          ],
        },
      }),
    });

    const firstSweep = await runReminderSweep(env, new Date('2026-12-29T06:50:00.000Z'));
    expect(firstSweep).toEqual({ scanned: 1, sent: 1, failed: 0 });
    expect(mockCalls.some((c) => c.url.includes('qyapi.weixin.qq.com'))).toBe(true);

    const secondSweep = await runReminderSweep(env, new Date('2026-12-29T06:55:00.000Z'));
    expect(secondSweep).toEqual({ scanned: 0, sent: 0, failed: 0 });
  });

  it('transcribes uploaded audio via Workers AI binding and enforces auth', async () => {
    const alice = await registerUser('voice@example.com');
    const token = String(alice.data.accessToken);

    const formMissing = new FormData();
    formMissing.append('file', new File([new Uint8Array([1, 2, 3, 4])], 'voice.wav', { type: 'audio/wav' }));
    const res501 = await req('/api/voice/transcribe', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: formMissing,
    });
    expect(res501.status).toBe(501);

    env.AI = {
      async run(model, input) {
        expect(model).toBe('@cf/openai/whisper');
        expect(Array.isArray(input.audio)).toBe(true);
        return { text: '明天下午三点开会 高优先级' };
      },
    };
    const formOk = new FormData();
    formOk.append('file', new File([new Uint8Array([1, 2, 3, 4])], 'voice.wav', { type: 'audio/wav' }));
    const resOk = await req('/api/voice/transcribe', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: formOk,
    });
    expect(resOk.status).toBe(200);
    expect(await resOk.json()).toEqual({ text: '明天下午三点开会 高优先级', provider: 'workers_ai' });
  });
});
