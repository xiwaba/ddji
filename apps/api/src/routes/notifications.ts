import { createId, nowIso, type WebhookChannel } from '@ddji/core';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env.js';
import { requireAuth } from '../lib/auth.js';
import { dispatchToUserChannels, type NotificationChannelRow } from '../lib/webhook.js';

const channelEnum = z.enum(['wecom', 'feishu', 'telegram', 'bark', 'email']);

const upsertChannelSchema = z.object({
  channel: channelEnum,
  enabled: z.boolean(),
  endpoint: z.string().max(1024).optional(),
  secret: z.string().max(512).optional(),
  chatId: z.string().max(128).optional(),
  email: z.string().email().max(160).optional(),
});

const testChannelSchema = z.object({ channel: channelEnum.optional() });

function parseConfigJson(raw?: string): Record<string, string | undefined> {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, string | undefined>;
  } catch {
    return {};
  }
}

export const notificationRoutes = new Hono<AppEnv>();
notificationRoutes.use('*', requireAuth);

notificationRoutes.get('/config', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT channel, enabled, config_json, updated_at FROM notification_channels WHERE user_id = ?`,
  )
    .bind(c.get('userId'))
    .all<Pick<NotificationChannelRow, 'channel' | 'enabled' | 'config_json' | 'updated_at'>>();

  const channels = results.map((r) => {
    const config = parseConfigJson(r.config_json);
    return {
      channel: r.channel,
      enabled: Boolean(r.enabled),
      endpoint: config.endpoint ?? '',
      hasSecret: Boolean(config.secret),
      chatId: config.chatId ?? '',
      email: config.email ?? '',
      updatedAt: r.updated_at,
    };
  });
  return c.json({ channels });
});

notificationRoutes.put('/config', async (c) => {
  const userId = c.get('userId');
  const parsed = upsertChannelSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: '推送渠道配置无效' }, 400);

  const existing = await c.env.DB.prepare(
    `SELECT id, config_json FROM notification_channels WHERE user_id = ? AND channel = ?`,
  )
    .bind(userId, parsed.data.channel)
    .first<{ id: string; config_json: string }>();

  const prev = parseConfigJson(existing?.config_json);
  const nextConfig = {
    endpoint: parsed.data.endpoint ?? prev.endpoint ?? '',
    secret: parsed.data.secret !== undefined ? parsed.data.secret : (prev.secret ?? ''),
    chatId: parsed.data.chatId ?? prev.chatId ?? '',
    email: parsed.data.email ?? prev.email ?? '',
  };

  const now = nowIso();
  await c.env.DB.prepare(
    `INSERT INTO notification_channels (id, user_id, channel, enabled, config_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, channel) DO UPDATE SET
       enabled = excluded.enabled, config_json = excluded.config_json, updated_at = excluded.updated_at`,
  )
    .bind(existing?.id ?? createId(), userId, parsed.data.channel, parsed.data.enabled ? 1 : 0, JSON.stringify(nextConfig), now)
    .run();

  return c.json({ ok: true, channel: parsed.data.channel as WebhookChannel, updatedAt: now });
});

notificationRoutes.post('/test', async (c) => {
  const parsed = testChannelSchema.safeParse(await c.req.json().catch(() => ({})));
  const outcomes = await dispatchToUserChannels(
    c.env,
    c.get('userId'),
    { title: 'DD记 测试提醒', body: '如果你看到这条消息，说明 Webhook 提醒渠道配置成功。' },
    parsed.success ? parsed.data.channel : undefined,
  );
  return c.json({ outcomes });
});
