import type { MiddlewareHandler } from 'hono';
import { getJwtSecret, type AppEnv } from '../env.js';
import { verifyJwt } from './crypto.js';

export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const match = /^Bearer\s+(.+)$/i.exec(c.req.header('Authorization') ?? '');
  if (!match) return c.json({ error: '未登录或缺少令牌' }, 401);
  const payload = await verifyJwt(match[1].trim(), getJwtSecret(c.env));
  if (!payload) return c.json({ error: '访问令牌无效或已过期' }, 401);
  c.set('userId', payload.sub);
  c.set('userEmail', payload.email);
  await next();
};
