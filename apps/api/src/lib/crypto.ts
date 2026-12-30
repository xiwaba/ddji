const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const PBKDF2_ITERATIONS = 100_000;

function bytesToBase64Url(bytes: Uint8Array): string {
  const binary = Array.from(bytes, (b) => String.fromCharCode(b)).join('');
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  return Uint8Array.from(atob(padded), (ch) => ch.charCodeAt(0));
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

export const randomToken = (bytesLength = 32): string =>
  bytesToBase64Url(crypto.getRandomValues(new Uint8Array(bytesLength)));

export async function sha256Base64Url(input: string): Promise<string> {
  return bytesToBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(input))));
}

export async function hashPassword(
  password: string,
  existingSalt?: string,
  iterations = PBKDF2_ITERATIONS,
): Promise<{ hash: string; salt: string; iterations: number }> {
  const saltBytes = existingSalt ? base64UrlToBytes(existingSalt) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes as BufferSource, iterations, hash: 'SHA-256' },
    key,
    256,
  );
  return { hash: bytesToBase64Url(new Uint8Array(derived)), salt: bytesToBase64Url(saltBytes), iterations };
}

export async function verifyPassword(
  password: string,
  storedHash: string,
  storedSalt: string,
  iterations: number,
): Promise<boolean> {
  const { hash } = await hashPassword(password, storedSalt, iterations);
  return constantTimeEqual(base64UrlToBytes(hash), base64UrlToBytes(storedHash));
}

export interface JwtPayload {
  sub: string;
  email: string;
  iat: number;
  exp: number;
}

const importHmacKey = (secret: string) =>
  crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);

const JWT_HEADER_B64 = bytesToBase64Url(encoder.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));

export async function signJwt(
  payload: Omit<JwtPayload, 'iat' | 'exp'>,
  secret: string,
  ttlSeconds: number,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<string> {
  const fullPayload: JwtPayload = { ...payload, iat: nowSec, exp: nowSec + ttlSeconds };
  const signingInput = `${JWT_HEADER_B64}.${bytesToBase64Url(encoder.encode(JSON.stringify(fullPayload)))}`;
  const sig = await crypto.subtle.sign('HMAC', await importHmacKey(secret), encoder.encode(signingInput));
  return `${signingInput}.${bytesToBase64Url(new Uint8Array(sig))}`;
}

export async function verifyJwt(
  token: string,
  secret: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<JwtPayload | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  try {
    const ok = await crypto.subtle.verify(
      'HMAC',
      await importHmacKey(secret),
      base64UrlToBytes(sigB64) as BufferSource,
      encoder.encode(`${headerB64}.${payloadB64}`),
    );
    if (!ok) return null;
    const payload = JSON.parse(decoder.decode(base64UrlToBytes(payloadB64))) as JwtPayload;
    return payload.sub && typeof payload.exp === 'number' && payload.exp > nowSec ? payload : null;
  } catch {
    return null;
  }
}

export const timingSafeStringEqual = (a: string, b: string): boolean =>
  constantTimeEqual(encoder.encode(a), encoder.encode(b));
