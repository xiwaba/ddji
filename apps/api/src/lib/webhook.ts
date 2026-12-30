import { createId, nowIso, type WebhookChannel } from '@ddji/core';
import type { Env } from '../env.js';

export interface NotificationChannelRow {
  id: string;
  user_id: string;
  channel: WebhookChannel;
  enabled: number;
  config_json: string;
  updated_at: string;
}

export interface ChannelConfig {
  endpoint?: string;
  secret?: string;
  chatId?: string;
  email?: string;
}

export interface DispatchPayload {
  title: string;
  body: string;
  taskId?: string;
}

type SendResult = { ok: boolean; error?: string };

async function postJson(
  fetchFn: typeof fetch,
  url: string,
  body: unknown,
  extraHeaders?: Record<string, string>,
): Promise<SendResult> {
  const res = await fetchFn(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
    body: JSON.stringify(body),
  });
  return res.ok ? { ok: true } : { ok: false, error: `HTTP ${res.status}` };
}

async function sendToChannel(
  channel: WebhookChannel,
  config: ChannelConfig,
  payload: DispatchPayload,
  fetchFn: typeof fetch,
): Promise<SendResult> {
  const endpoint = config.endpoint?.trim();
  const text = `${payload.title}\n${payload.body}`;

  try {
    switch (channel) {
      case 'wecom':
        return endpoint
          ? postJson(fetchFn, endpoint, { msgtype: 'text', text: { content: text } })
          : { ok: false, error: '缺少企业微信 Webhook 地址' };
      case 'feishu':
        return endpoint
          ? postJson(fetchFn, endpoint, { msg_type: 'text', content: { text } })
          : { ok: false, error: '缺少飞书 Webhook 地址' };
      case 'telegram':
        return config.secret && config.chatId
          ? postJson(fetchFn, endpoint || `https://api.telegram.org/bot${config.secret}/sendMessage`, { chat_id: config.chatId, text })
          : { ok: false, error: '缺少 Telegram Bot Token 或 Chat ID' };
      case 'bark': {
        if (!endpoint) return { ok: false, error: '缺少 Bark 推送地址' };
        const url = `${endpoint.replace(/\/+$/, '')}/${encodeURIComponent(payload.title)}/${encodeURIComponent(payload.body)}`;
        const res = await fetchFn(url, { method: 'GET' });
        return res.ok ? { ok: true } : { ok: false, error: `HTTP ${res.status}` };
      }
      case 'email':
        return endpoint && config.email
          ? postJson(
              fetchFn,
              endpoint,
              { to: config.email, subject: payload.title, text: payload.body },
              config.secret ? { Authorization: `Bearer ${config.secret}` } : undefined,
            )
          : { ok: false, error: '缺少邮件 Webhook 地址或收件邮箱' };
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : '推送失败' };
  }
}

export async function dispatchToUserChannels(
  env: Env,
  userId: string,
  payload: DispatchPayload,
  onlyChannel?: WebhookChannel,
): Promise<Array<{ channel: WebhookChannel; ok: boolean; error?: string }>> {
  const fetchFn = env.__fetch ?? fetch;
  const query = onlyChannel
    ? env.DB.prepare(`SELECT * FROM notification_channels WHERE user_id = ? AND channel = ?`).bind(userId, onlyChannel)
    : env.DB.prepare(`SELECT * FROM notification_channels WHERE user_id = ? AND enabled = 1`).bind(userId);
  const { results } = await query.all<NotificationChannelRow>();

  const outcomes: Array<{ channel: WebhookChannel; ok: boolean; error?: string }> = [];
  for (const row of results) {
    let config: ChannelConfig;
    try {
      config = JSON.parse(row.config_json) as ChannelConfig;
    } catch {
      outcomes.push({ channel: row.channel, ok: false, error: '渠道配置 JSON 无效' });
      continue;
    }
    outcomes.push({ channel: row.channel, ...(await sendToChannel(row.channel, config, payload, fetchFn)) });
  }
  return outcomes;
}

/** Cloudflare Cron Trigger 调用：扫描最近到期且尚未提醒的任务并推送到已启用渠道 */
export async function runReminderSweep(
  env: Env,
  now = new Date(),
): Promise<{ scanned: number; sent: number; failed: number }> {
  const nowStr = now.toISOString();
  const cutoffStr = new Date(now.getTime() - 24 * 3_600_000).toISOString();
  const { results } = await env.DB.prepare(
    `SELECT id, user_id, title, due_date, due_time, reminder_at FROM tasks
     WHERE status = 'todo' AND deleted_at IS NULL AND reminder_at IS NOT NULL
       AND reminder_at >= ? AND reminder_at <= ?
       AND (reminder_sent_at IS NULL OR reminder_sent_at < reminder_at)
     LIMIT 100`,
  )
    .bind(cutoffStr, nowStr)
    .all<{ id: string; user_id: string; title: string; due_date: string | null; due_time: string | null; reminder_at: string }>();

  let sent = 0;
  let failed = 0;
  for (const task of results) {
    const dueLabel = [task.due_date, task.due_time].filter(Boolean).join(' ');
    const outcomes = await dispatchToUserChannels(env, task.user_id, {
      title: `DD记提醒：${task.title}`,
      body: dueLabel ? `截止时间：${dueLabel}` : '请及时处理该任务。',
      taskId: task.id,
    });
    const timestamp = nowIso();
    for (const outcome of outcomes) {
      await env.DB.prepare(
        `INSERT INTO reminder_logs (id, user_id, task_id, channel, scheduled_for, status, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(createId(), task.user_id, task.id, outcome.channel, task.reminder_at, outcome.ok ? 'sent' : 'failed', outcome.error ?? null, timestamp)
        .run();
      if (outcome.ok) sent += 1;
      else failed += 1;
    }
    // 即使某用户暂未启用 Webhook 渠道，也标记已扫描，避免重复查询
    await env.DB.prepare(`UPDATE tasks SET reminder_sent_at = ? WHERE id = ? AND user_id = ?`).bind(task.reminder_at, task.id, task.user_id).run();
  }
  return { scanned: results.length, sent, failed };
}
