import { createId, nowIso } from '@ddji/core';
import { Hono } from 'hono';
import { z } from 'zod';
import { getJwtSecret, getJwtTtlSeconds, getRefreshTtlSeconds, isRegistrationAllowed, type AppEnv, type Env } from '../env.js';
import { requireAuth } from '../lib/auth.js';
import { hashPassword, randomToken, sha256Base64Url, signJwt, timingSafeStringEqual, verifyPassword } from '../lib/crypto.js';

const registerSchema = z.object({
  email: z.string().email().max(160),
  password: z.string().min(8).max(128),
  displayName: z.string().trim().min(1).max(60).optional(),
  inviteCode: z.string().trim().max(128).optional(),
});
const loginSchema = z.object({ email: z.string().email().max(160), password: z.string().min(1).max(128) });
const refreshSchema = z.object({ refreshToken: z.string().min(16).max(512) });

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  created_at: string;
}

const toAuthUser = (u: UserRow) => ({ id: u.id, email: u.email, displayName: u.display_name, createdAt: u.created_at });

async function issueTokens(env: Env, user: { id: string; email: string }) {
  const jwtTtl = getJwtTtlSeconds(env);
  const accessToken = await signJwt({ sub: user.id, email: user.email }, getJwtSecret(env), jwtTtl);
  const refreshToken = randomToken(32);
  const expiresAt = new Date(Date.now() + getRefreshTtlSeconds(env) * 1000).toISOString();

  await env.DB.prepare(`INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)`)
    .bind(createId(), user.id, await sha256Base64Url(refreshToken), expiresAt, nowIso())
    .run();

  return { accessToken, refreshToken, expiresIn: jwtTtl };
}

export const authRoutes = new Hono<AppEnv>();

authRoutes.get('/config', (c) =>
  c.json({ allowRegistration: isRegistrationAllowed(c.env), inviteCodeRequired: Boolean(c.env.INVITE_CODE?.trim()) }),
);

authRoutes.post('/register', async (c) => {
  if (!isRegistrationAllowed(c.env)) return c.json({ error: '当前实例已关闭新用户注册' }, 403);

  const parsed = registerSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: '注册信息不合法（邮箱格式正确且密码至少 8 位）' }, 400);

  const requiredInvite = c.env.INVITE_CODE?.trim();
  if (requiredInvite) {
    const supplied = parsed.data.inviteCode?.trim() ?? '';
    if (!supplied || !timingSafeStringEqual(supplied, requiredInvite)) return c.json({ error: '邀请码无效' }, 403);
  }

  const email = parsed.data.email.trim().toLowerCase();
  if (await c.env.DB.prepare(`SELECT id FROM users WHERE email = ?`).bind(email).first<{ id: string }>()) {
    return c.json({ error: '该邮箱已注册' }, 409);
  }

  const userId = createId();
  const displayName = parsed.data.displayName || email.split('@')[0];
  const { hash, salt, iterations } = await hashPassword(parsed.data.password);
  const now = nowIso();

  await c.env.DB.prepare(
    `INSERT INTO users (id, email, display_name, password_hash, password_salt, password_iterations, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(userId, email, displayName, hash, salt, iterations, now, now)
    .run();

  return c.json({ user: { id: userId, email, displayName, createdAt: now }, ...(await issueTokens(c.env, { id: userId, email })) }, 201);
});

authRoutes.post('/login', async (c) => {
  const parsed = loginSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: '邮箱或密码格式错误' }, 400);

  const row = await c.env.DB.prepare(
    `SELECT id, email, display_name, password_hash, password_salt, password_iterations, created_at FROM users WHERE email = ?`,
  )
    .bind(parsed.data.email.trim().toLowerCase())
    .first<UserRow & { password_hash: string; password_salt: string; password_iterations: number }>();

  if (!row || !(await verifyPassword(parsed.data.password, row.password_hash, row.password_salt, row.password_iterations))) {
    return c.json({ error: '邮箱或密码错误' }, 401);
  }

  return c.json({ user: toAuthUser(row), ...(await issueTokens(c.env, row)) });
});

authRoutes.post('/refresh', async (c) => {
  const parsed = refreshSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: '缺少有效的 Refresh Token' }, 400);

  const stored = await c.env.DB.prepare(
    `SELECT rt.id AS token_id, rt.user_id AS id, rt.expires_at, rt.revoked_at, u.email, u.display_name, u.created_at
     FROM refresh_tokens rt JOIN users u ON u.id = rt.user_id WHERE rt.token_hash = ?`,
  )
    .bind(await sha256Base64Url(parsed.data.refreshToken))
    .first<UserRow & { token_id: string; expires_at: string; revoked_at: string | null }>();

  if (!stored || stored.revoked_at || Date.parse(stored.expires_at) <= Date.now()) {
    return c.json({ error: 'Refresh Token 无效或已过期' }, 401);
  }

  // 轮换吊销旧 token
  await c.env.DB.prepare(`UPDATE refresh_tokens SET revoked_at = ? WHERE id = ?`).bind(nowIso(), stored.token_id).run();
  return c.json({ user: toAuthUser(stored), ...(await issueTokens(c.env, stored)) });
});

authRoutes.post('/logout', async (c) => {
  const parsed = refreshSchema.safeParse(await c.req.json().catch(() => null));
  if (parsed.success) {
    await c.env.DB.prepare(`UPDATE refresh_tokens SET revoked_at = ? WHERE token_hash = ?`)
      .bind(nowIso(), await sha256Base64Url(parsed.data.refreshToken))
      .run();
  }
  return c.json({ ok: true });
});

authRoutes.get('/me', requireAuth, async (c) => {
  const user = await c.env.DB.prepare(`SELECT id, email, display_name, created_at FROM users WHERE id = ?`)
    .bind(c.get('userId'))
    .first<UserRow>();
  return user ? c.json({ user: toAuthUser(user) }) : c.json({ error: '用户不存在' }, 404);
});
