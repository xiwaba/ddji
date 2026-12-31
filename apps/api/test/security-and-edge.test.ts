import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Env } from '../src/env.js';
import { app } from '../src/index.js';
import { signJwt } from '../src/lib/crypto.js';
import { runReminderSweep } from '../src/lib/webhook.js';

function createSqliteD1(): D1Database {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  const migDir = path.resolve(__dirname, '../migrations');
  for (const file of fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort()) {
    db.exec(fs.readFileSync(path.join(migDir, file), 'utf-8'));
  }
  const make = (sql: string, params: unknown[] = []) => ({
    bind: (...p: unknown[]) => make(sql, p),
    async first<T>() { return ((db.prepare(sql).get(...(params as never[])) as T | undefined) ?? null); },
    async all<T>() { return { results: db.prepare(sql).all(...(params as never[])) as T[] }; },
    async run() { return { success: true, meta: db.prepare(sql).run(...(params as never[])) }; },
  });
  return { prepare: (sql: string) => make(sql) } as unknown as D1Database;
}

describe('apps/api adversarial security & edge-case QA', () => {
  let env: Env;
  let relayShouldFail = false;

  beforeEach(() => {
    relayShouldFail = false;
    env = {
      DB: createSqliteD1(),
      JWT_SECRET: 'ddji-adversarial-qa-secret-key-32bytes!',
      ALLOW_REGISTRATION: 'true',
      DEFAULT_TIMEZONE_OFFSET_MINUTES: '-480',
      __fetch: (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('huge.example.com')) {
          return new Response('A'.repeat(2 * 1024 * 1024 + 100), { status: 200 });
        }
        if (url.includes('relay.example.com')) {
          if (relayShouldFail) return new Response(JSON.stringify({ error: { message: 'upstream rate limit' } }), { status: 429 });
          return new Response(JSON.stringify({ text: '明天上午十点 复盘 #产品' }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }) as typeof fetch,
    };
  });

  const req = (pathname: string, init?: RequestInit) =>
    app.fetch(new Request(`https://api.ddji.test${pathname}`, init), env);

  async function register(email: string, password = 'StrongPassword1!') {
    const res = await req('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  }

  it('rejects registration when disabled, blocks duplicate emails, and revokes refresh token on logout', async () => {
    env.ALLOW_REGISTRATION = 'false';
    expect((await register('closed@example.com')).status).toBe(403);

    env.ALLOW_REGISTRATION = 'true';
    const first = await register('user@example.com');
    expect(first.status).toBe(201);
    expect((await register('USER@example.com')).status).toBe(409); // case-insensitive unique email

    // Wrong password rejected
    const badLogin = await req('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'user@example.com', password: 'WrongPassword!' }),
    });
    expect(badLogin.status).toBe(401);

    // Logout revokes refresh token
    const refreshToken = String(first.body.refreshToken);
    expect((await req('/api/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    })).status).toBe(200);

    expect((await req('/api/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    })).status).toBe(401);
  });

  it('rejects tampered, expired, and malformed JWT tokens', async () => {
    const u = await register('jwt@example.com');
    const validToken = String(u.body.accessToken);
    const parts = validToken.split('.');
    // Tamper payload
    const tampered = `${parts[0]}.${parts[1]}x.${parts[2]}`;
    expect((await req('/api/auth/me', { headers: { Authorization: `Bearer ${tampered}` } })).status).toBe(401);

    // Expired JWT
    const expired = await signJwt({ sub: 'u1', email: 'a@b.com' }, env.JWT_SECRET, 60, Math.floor(Date.now() / 1000) - 120);
    expect((await req('/api/auth/me', { headers: { Authorization: `Bearer ${expired}` } })).status).toBe(401);

    // Missing / malformed header
    expect((await req('/api/auth/me')).status).toBe(401);
    expect((await req('/api/auth/me', { headers: { Authorization: 'Basic abc' } })).status).toBe(401);
  });

  it('neutralizes SQL injection payloads in cursor and task fields', async () => {
    const u = await register('sqli@example.com');
    const token = String(u.body.accessToken);

    const push = await req('/api/sync/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        changes: {
          tasks: [{
            id: "t1'; DROP TABLE tasks; --",
            listId: 'inbox',
            title: "Robert'); DROP TABLE users;--",
            notes: '',
            priority: 1,
            status: 'todo',
            allDay: true,
            tags: [],
            subtasks: [],
            sortOrder: 0,
            createdAt: '2026-12-29T10:00:00.000Z',
            updatedAt: '2026-12-29T10:00:00.000Z',
          }],
        },
      }),
    });
    expect(push.status).toBe(200);

    const evilCursor = encodeURIComponent("2000-01-01' OR '1'='1|x");
    const pull = await req(`/api/sync/pull?cursor=${evilCursor}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(pull.status).toBe(200);
    const data = (await pull.json()) as { changes: { tasks: Array<{ title: string }> } };
    expect(data.changes.tasks[0].title).toBe("Robert'); DROP TABLE users;--");
  });

  it('blocks all private IPv4/IPv6/scheme SSRF vectors and enforces 2MB ICS limit', async () => {
    const blockedUrls = [
      'file:///etc/passwd',
      'http://localhost/cal.ics',
      'http://[::1]/cal.ics',
      'http://[fe80::1]/cal.ics',
      'http://[fd00::1]/cal.ics',
      'http://10.0.0.1/cal.ics',
      'http://172.16.0.1/cal.ics',
      'http://192.168.1.10/cal.ics',
      'http://100.64.0.1/cal.ics',
      'http://internal.local/cal.ics',
    ];
    for (const bad of blockedUrls) {
      const res = await req(`/api/ics/proxy?url=${encodeURIComponent(bad)}`);
      expect(res.status, `Expected 400 for ${bad}`).toBe(400);
    }

    const huge = await req('/api/ics/proxy?url=https://huge.example.com/big.ics');
    expect(huge.status).toBe(413);
  });

  it('validates voice upload boundaries, auth, and server relay mode', async () => {
    // Unauthenticated rejected
    expect((await req('/api/voice/transcribe', { method: 'POST' })).status).toBe(401);

    const u = await register('voice-edge@example.com');
    const token = String(u.body.accessToken);

    // Empty 0-byte audio rejected
    const emptyForm = new FormData();
    emptyForm.append('file', new File([], 'empty.wav', { type: 'audio/wav' }));
    expect((await req('/api/voice/transcribe', {
      method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: emptyForm,
    })).status).toBe(400);

    // Relay mode success & upstream error propagation
    env.VOICE_API_URL = 'https://relay.example.com/v1/audio/transcriptions';
    env.VOICE_API_KEY = 'sk-relay-test';

    const statusRes = await (await req('/api/voice/status', { headers: { Authorization: `Bearer ${token}` } })).json();
    expect(statusRes).toEqual({ available: true, provider: 'relay' });

    const okForm = new FormData();
    okForm.append('file', new File([new Uint8Array(64)], 'voice.wav', { type: 'audio/wav' }));
    const okRes = await req('/api/voice/transcribe', {
      method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: okForm,
    });
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({ text: '明天上午十点 复盘 #产品', provider: 'relay' });

    relayShouldFail = true;
    const errForm = new FormData();
    errForm.append('file', new File([new Uint8Array(64)], 'voice.wav', { type: 'audio/wav' }));
    const errRes = await req('/api/voice/transcribe', {
      method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: errForm,
    });
    expect(errRes.status).toBe(502);
  });

  it('ignores >24h stale reminders and re-fires when task reminder time is rescheduled', async () => {
    const u = await register('resched@example.com');
    const token = String(u.body.accessToken);

    await req('/api/notifications/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ channel: 'bark', enabled: true, endpoint: 'https://api.day.app/demo' }),
    });

    const pushTask = (dueDate: string, dueTime: string, updatedAt: string) =>
      req('/api/sync/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          changes: {
            tasks: [{
              id: 'r-task', listId: 'inbox', title: '核对账单', notes: '', priority: 2, status: 'todo',
              dueDate, dueTime, allDay: false, tags: [], subtasks: [], reminderOffsetMinutes: 0,
              sortOrder: 0, createdAt: '2026-12-20T00:00:00.000Z', updatedAt,
            }],
          },
        }),
      });

    // Stale (>24h ago) ignored
    await pushTask('2026-12-27', '10:00', '2026-12-27T01:00:00.000Z');
    expect(await runReminderSweep(env, new Date('2026-12-29T06:00:00.000Z'))).toEqual({ scanned: 0, sent: 0, failed: 0 });

    // Schedule for 14:00+08:00 (06:00 UTC) -> fires once
    await pushTask('2026-12-29', '14:00', '2026-12-29T05:00:00.000Z');
    expect(await runReminderSweep(env, new Date('2026-12-29T06:01:00.000Z'))).toEqual({ scanned: 1, sent: 1, failed: 0 });

    // Reschedule to 16:00+08:00 (08:00 UTC) -> reminder_sent_at reset, fires again at 08:01 UTC!
    await pushTask('2026-12-29', '16:00', '2026-12-29T07:00:00.000Z');
    expect(await runReminderSweep(env, new Date('2026-12-29T08:01:00.000Z'))).toEqual({ scanned: 1, sent: 1, failed: 0 });
  });
});
