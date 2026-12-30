import { Hono } from 'hono';
import type { AppEnv } from '../env.js';

const MAX_ICS_BYTES = 2 * 1024 * 1024;
const ICS_HEADERS = {
  'Content-Type': 'text/calendar; charset=utf-8',
  'Cache-Control': 'public, max-age=1800',
};

export function isBlockedIcsHost(rawUrl: string): { ok: boolean; reason?: string; parsed?: URL } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'ICS 链接格式无效' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, reason: '仅支持 http/https 协议的 ICS 链接' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    ['localhost', '0.0.0.0', '::1'].includes(host) ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return { ok: false, reason: '禁止代理内网或本地地址' };
  }

  // IPv4 private / loopback / link-local / CGNAT / metadata ranges
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (
      a === 10 || a === 127 || a === 0 ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
    ) {
      return { ok: false, reason: '禁止代理内网 IP 地址' };
    }
  }

  if (host.includes(':') && (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80'))) {
    return { ok: false, reason: '禁止代理内网 IPv6 地址' };
  }

  return { ok: true, parsed };
}

export const icsRoutes = new Hono<AppEnv>();

icsRoutes.get('/proxy', async (c) => {
  const check = isBlockedIcsHost(c.req.query('url') ?? '');
  if (!check.ok || !check.parsed) {
    return c.json({ error: check.reason ?? '无效的 ICS 地址' }, 400);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  const fetchFn = c.env.__fetch ?? fetch;
  const fetchIcs = (url: string) =>
    fetchFn(url, {
      method: 'GET',
      headers: { Accept: 'text/calendar, text/plain;q=0.9, */*;q=0.1', 'User-Agent': 'DDji-Calendar-Proxy/1.0' },
      redirect: 'manual',
      signal: controller.signal,
    });

  try {
    let res = await fetchIcs(check.parsed.toString());

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) return c.json({ error: '上游重定向无效' }, 502);
      const nextUrl = new URL(location, check.parsed).toString();
      const nextCheck = isBlockedIcsHost(nextUrl);
      if (!nextCheck.ok) return c.json({ error: nextCheck.reason ?? '拒绝重定向到受限地址' }, 400);
      res = await fetchIcs(nextUrl);
    }

    if (!res.ok) return c.json({ error: `上游日历返回 HTTP ${res.status}` }, 502);

    const body = await res.text();
    if (body.length > MAX_ICS_BYTES) return c.json({ error: 'ICS 文件过大（超过 2MB）' }, 413);
    return c.text(body, 200, ICS_HEADERS);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : '拉取 ICS 失败' }, 502);
  } finally {
    clearTimeout(timer);
  }
});
