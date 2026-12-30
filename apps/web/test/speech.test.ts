import { DEFAULT_VOICE_SETTINGS, normalizeSpokenTaskText, parseTaskInput } from '@ddji/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeWavPcm16, setVoiceApiKey, transcribeAudioBlob } from '../src/lib/speech.js';

describe('apps/web voice WAV encoding & ASR upload client', () => {
  const store = new Map<string, string>();
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    globalThis.fetch = origFetch;
  });

  it('encodes valid 16kHz 16-bit mono RIFF/WAVE PCM binary', async () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1, -1]);
    const wav = encodeWavPcm16(samples, 16000);
    expect(wav.type).toBe('audio/wav');
    const bytes = new Uint8Array(await wav.arrayBuffer());
    const view = new DataView(bytes.buffer);
    const ascii = (off: number, len: number) => String.fromCharCode(...bytes.slice(off, off + len));

    expect(bytes.byteLength).toBe(44 + samples.length * 2);
    expect(ascii(0, 4)).toBe('RIFF');
    expect(ascii(8, 4)).toBe('WAVE');
    expect(ascii(12, 4)).toBe('fmt ');
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // Mono
    expect(view.getUint32(24, true)).toBe(16000); // 16 kHz
    expect(view.getUint16(34, true)).toBe(16); // 16-bit
    expect(ascii(36, 4)).toBe('data');
    expect(view.getUint32(40, true)).toBe(samples.length * 2);
  });

  it('requires API key for siliconflow, uploads multipart WAV, and integrates with spoken NLP', async () => {
    const wav = encodeWavPcm16(new Float32Array(160), 16000);
    await expect(transcribeAudioBlob(wav, 'voice.wav', DEFAULT_VOICE_SETTINGS)).rejects.toThrow('NEED_VOICE_CONFIG');

    setVoiceApiKey('sk-test-siliconflow');
    let capturedUrl = '';
    let capturedAuth = '';
    let capturedModel = '';
    let capturedLang = '';
    let capturedFileName = '';

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedAuth = (init?.headers as Record<string, string>)?.Authorization ?? '';
      const fd = init?.body as FormData;
      capturedModel = String(fd.get('model'));
      capturedLang = String(fd.get('language'));
      capturedFileName = (fd.get('file') as File).name;
      return new Response(JSON.stringify({ text: '今晚9点健身，高优先级，标签健康。' }), { status: 200 });
    }) as typeof fetch;

    const rawText = await transcribeAudioBlob(wav, 'voice.wav', DEFAULT_VOICE_SETTINGS);
    expect(capturedUrl).toBe('https://api.siliconflow.cn/v1/audio/transcriptions');
    expect(capturedAuth).toBe('Bearer sk-test-siliconflow');
    expect(capturedModel).toBe('FunAudioLLM/SenseVoiceSmall');
    expect(capturedLang).toBe('zh');
    expect(capturedFileName).toBe('voice.wav');

    const normalized = normalizeSpokenTaskText(rawText);
    const parsed = parseTaskInput(normalized, { now: new Date(2026, 11, 29, 10, 0, 0) });
    expect(parsed.title).toBe('健身');
    expect(parsed.dueDate).toBe('2026-12-29');
    expect(parsed.dueTime).toBe('21:00');
    expect(parsed.priority).toBe(3);
    expect(parsed.tags).toEqual(['健康']);
  });

  it('surfaces clear error message when upstream ASR returns HTTP error', async () => {
    setVoiceApiKey('sk-invalid');
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: { message: 'Invalid API key' } }), { status: 401 })) as typeof fetch;

    const wav = encodeWavPcm16(new Float32Array(32), 16000);
    await expect(transcribeAudioBlob(wav, 'voice.wav', DEFAULT_VOICE_SETTINGS)).rejects.toThrow('Invalid API key');
  });
});
