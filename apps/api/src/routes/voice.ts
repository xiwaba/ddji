import { Hono } from 'hono';
import type { AppEnv } from '../env.js';
import { requireAuth } from '../lib/auth.js';

const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB

export const voiceRoutes = new Hono<AppEnv>();
voiceRoutes.use('*', requireAuth);

voiceRoutes.get('/status', (c) => {
  const hasWorkersAi = Boolean(c.env.AI);
  const hasRelay = Boolean(c.env.VOICE_API_URL && c.env.VOICE_API_KEY);
  return c.json({
    available: hasWorkersAi || hasRelay,
    provider: hasWorkersAi ? 'workers_ai' : hasRelay ? 'relay' : null,
  });
});

voiceRoutes.post('/transcribe', async (c) => {
  const form = await c.req.formData().catch(() => null);
  if (!form) return c.json({ error: '请使用 multipart/form-data 上传音频文件' }, 400);

  const rawFile = form.get('file');
  if (!rawFile || typeof rawFile === 'string') return c.json({ error: '缺少音频文件字段 file' }, 400);
  const file = rawFile as File;
  if (file.size === 0) return c.json({ error: '录音内容为空' }, 400);
  if (file.size > MAX_AUDIO_BYTES) return c.json({ error: '音频文件过大（上限 10MB）' }, 413);

  const language = String(form.get('language') ?? 'zh').slice(0, 16);

  // 1. 优先使用 Cloudflare Workers AI
  if (c.env.AI) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const result = await c.env.AI.run('@cf/openai/whisper', { audio: Array.from(bytes), language });
      return c.json({ text: (result?.text ?? '').trim(), provider: 'workers_ai' });
    } catch (err) {
      return c.json({ error: err instanceof Error ? `Workers AI 转写失败：${err.message}` : 'Workers AI 转写失败' }, 502);
    }
  }

  // 2. 备选：OpenAI 兼容语音中转（如硅基流动 SenseVoiceSmall）
  if (c.env.VOICE_API_URL && c.env.VOICE_API_KEY) {
    const fetchFn = c.env.__fetch ?? fetch;
    const upstreamForm = new FormData();
    upstreamForm.append('file', file, file.name || 'voice.wav');
    upstreamForm.append('model', c.env.VOICE_MODEL || 'FunAudioLLM/SenseVoiceSmall');
    upstreamForm.append('language', language);

    try {
      const res = await fetchFn(c.env.VOICE_API_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${c.env.VOICE_API_KEY}` },
        body: upstreamForm,
      });
      const data = (await res.json().catch(() => ({}))) as { text?: string; error?: { message?: string } | string };
      if (!res.ok) {
        const msg = typeof data.error === 'string' ? data.error : data.error?.message || `上游语音服务返回 HTTP ${res.status}`;
        return c.json({ error: msg }, 502);
      }
      return c.json({ text: (data.text ?? '').trim(), provider: 'relay' });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : '服务端语音中转失败' }, 502);
    }
  }

  return c.json(
    { error: '服务端尚未启用语音转写：请在 wrangler.toml 开启 [ai] binding = "AI"，或配置 VOICE_API_URL / VOICE_API_KEY。' },
    501,
  );
});
