import { nowIso } from '@ddji/core';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { AppEnv, Env } from './env.js';
import { runReminderSweep } from './lib/webhook.js';
import { authRoutes } from './routes/auth.js';
import { icsRoutes } from './routes/ics.js';
import { notificationRoutes } from './routes/notifications.js';
import { syncRoutes } from './routes/sync.js';
import { voiceRoutes } from './routes/voice.js';

export const app = new Hono<AppEnv>();

app.use('*', (c, next) => {
  const origin = c.env.CORS_ORIGIN || '*';
  return cors({
    origin: origin === '*' ? '*' : origin.split(',').map((s) => s.trim()),
    allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization'],
    maxAge: 86400,
  })(c, next);
});

app.get('/api/health', (c) => c.json({ ok: true, service: 'ddji-api', timestamp: nowIso() }));

app.route('/api/auth', authRoutes);
app.route('/api/sync', syncRoutes);
app.route('/api/ics', icsRoutes);
app.route('/api/notifications', notificationRoutes);
app.route('/api/voice', voiceRoutes);

app.onError((err, c) => {
  console.error('[ddji-api error]', err);
  return c.json({ error: '服务器内部错误' }, 500);
});

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runReminderSweep(env, new Date()));
  },
};
