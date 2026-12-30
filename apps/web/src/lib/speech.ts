import { DEFAULT_VOICE_SETTINGS, type VoiceProvider, type VoiceSettings } from '@ddji/core';
import { transcribeViaServer } from './syncClient.js';

const VOICE_KEY_STORAGE = 'ddji-voice-api-key';

export const VOICE_PRESETS: Record<VoiceProvider, { label: string; description: string; defaultEndpoint: string; defaultModel: string }> = {
  siliconflow: {
    label: '硅基流动 SenseVoice（推荐 · 免费）',
    description: '国内直连秒出，中文口语识别极准；在 cloud.siliconflow.cn 免费注册即可获取 API Key。',
    defaultEndpoint: 'https://api.siliconflow.cn/v1/audio/transcriptions',
    defaultModel: 'FunAudioLLM/SenseVoiceSmall',
  },
  workers_ai: {
    label: 'Cloudflare Workers AI（免费 Whisper）',
    description: '复用 DD记 云同步后端（每日 10,000 Neurons 免费额度），客户端免填 Key。',
    defaultEndpoint: '/api/voice/transcribe',
    defaultModel: '@cf/openai/whisper',
  },
  openai_compatible: {
    label: '自定义 OpenAI 兼容接口',
    description: '兼容 Groq 免费 Whisper、自建 Faster-Whisper / FunASR 等 /v1/audio/transcriptions 服务。',
    defaultEndpoint: 'https://api.groq.com/openai/v1/audio/transcriptions',
    defaultModel: 'whisper-large-v3-turbo',
  },
  browser: {
    label: '浏览器内置语音（仅 Edge 推荐）',
    description: '零配置免 Key；Microsoft Edge 国内可用，Chrome/内置预览窗通常无法直连 Google 语音。',
    defaultEndpoint: '',
    defaultModel: '',
  },
};

export const resolveVoiceSettings = (voice?: VoiceSettings): VoiceSettings => ({ ...DEFAULT_VOICE_SETTINGS, ...(voice ?? {}) });
export const getVoiceApiKey = (): string => { try { return localStorage.getItem(VOICE_KEY_STORAGE) ?? ''; } catch { return ''; } };
export const setVoiceApiKey = (key: string): void => {
  try {
    const trimmed = key.trim();
    if (trimmed) localStorage.setItem(VOICE_KEY_STORAGE, trimmed);
    else localStorage.removeItem(VOICE_KEY_STORAGE);
  } catch { /* ignore */ }
};

const getAudioCtxCtor = () =>
  window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

export function encodeWavPcm16(samples: Float32Array, rate: number): Blob {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (off: number, s: string) => [...s].forEach((c, i) => v.setUint8(off + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

async function convertToWav16k(rawBlob: Blob): Promise<{ blob: Blob; filename: string }> {
  try {
    const AudioCtx = getAudioCtxCtor();
    if (!AudioCtx || typeof OfflineAudioContext === 'undefined') return { blob: rawBlob, filename: 'voice.webm' };
    const ctx = new AudioCtx();
    let decoded: AudioBuffer;
    try { decoded = await ctx.decodeAudioData((await rawBlob.arrayBuffer()).slice(0)); } finally { await ctx.close().catch(() => {}); }
    const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * 16000)), 16000);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    return { blob: encodeWavPcm16((await offline.startRendering()).getChannelData(0), 16000), filename: 'voice.wav' };
  } catch {
    return { blob: rawBlob, filename: rawBlob.type.includes('mp4') ? 'voice.mp4' : 'voice.webm' };
  }
}

export interface AudioRecorderHandle {
  stop: () => Promise<{ blob: Blob; filename: string; durationSec: number }>;
  cancel: () => void;
}

export async function startAudioRecording(cb: {
  onLevel?: (level: number) => void;
  onDuration?: (seconds: number) => void;
  onAutoStop?: () => void;
  maxSeconds?: number;
}): Promise<AudioRecorderHandle> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    throw new Error('当前环境不支持麦克风录音（缺少 MediaRecorder 或 getUserMedia）');
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (err) {
    if (err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')) {
      throw new Error('未获得麦克风权限，请在浏览器地址栏允许访问麦克风。');
    }
    if (err instanceof DOMException && err.name === 'NotFoundError') throw new Error('未检测到可用麦克风设备。');
    throw new Error(err instanceof Error ? `无法打开麦克风：${err.message}` : '无法打开麦克风');
  }

  const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) => MediaRecorder.isTypeSupported(m));
  const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };

  let audioCtx: AudioContext | null = null;
  let rafId = 0;
  try {
    const AudioCtx = getAudioCtxCtor();
    if (AudioCtx && cb.onLevel) {
      audioCtx = new AudioCtx();
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      audioCtx.createMediaStreamSource(stream).connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const pump = () => {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) { const n = (data[i] - 128) / 128; sum += n * n; }
        cb.onLevel?.(Math.min(1, Math.sqrt(sum / data.length) * 4.5));
        rafId = window.requestAnimationFrame(pump);
      };
      rafId = window.requestAnimationFrame(pump);
    }
  } catch { /* ignore visualizer failure */ }

  const startedAt = Date.now();
  const timer = window.setInterval(() => {
    const sec = Math.floor((Date.now() - startedAt) / 1000);
    cb.onDuration?.(sec);
    if (sec >= (cb.maxSeconds ?? 60)) cb.onAutoStop?.();
  }, 250);

  const cleanup = () => {
    window.clearInterval(timer);
    if (rafId) window.cancelAnimationFrame(rafId);
    if (audioCtx) void audioCtx.close().catch(() => {});
    stream.getTracks().forEach((t) => t.stop());
  };

  recorder.start(200);
  return {
    stop: () => new Promise((resolve, reject) => {
      const durationSec = Math.max(0.2, (Date.now() - startedAt) / 1000);
      if (recorder.state === 'inactive') { cleanup(); reject(new Error('录音已结束')); return; }
      recorder.onstop = async () => {
        cleanup();
        try {
          const rawBlob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          if (rawBlob.size < 256) { reject(new Error('录音时间过短，请多说几个字再停止。')); return; }
          resolve({ ...(await convertToWav16k(rawBlob)), durationSec });
        } catch (e) { reject(e); }
      };
      recorder.onerror = () => { cleanup(); reject(new Error('录音过程发生异常')); };
      recorder.stop();
    }),
    cancel: () => { try { if (recorder.state !== 'inactive') recorder.stop(); } catch { /* ignore */ } cleanup(); },
  };
}

export async function transcribeAudioBlob(blob: Blob, filename: string, voice: VoiceSettings): Promise<string> {
  if (voice.provider === 'workers_ai') return transcribeViaServer(blob, filename);
  const endpoint = voice.endpoint.trim();
  if (!endpoint) throw new Error('请先在设置中填写语音转写 API 地址');
  const apiKey = getVoiceApiKey();
  if (!apiKey && voice.provider === 'siliconflow') throw new Error('NEED_VOICE_CONFIG');

  const form = new FormData();
  form.append('file', blob, filename);
  if (voice.model.trim()) form.append('model', voice.model.trim());
  form.append('language', 'zh');

  let res: Response;
  try {
    res = await fetch(endpoint, { method: 'POST', headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined, body: form });
  } catch (err) {
    throw new Error(err instanceof Error ? `无法连接语音接口（请检查网络或跨域设置）：${err.message}` : '无法连接语音接口');
  }

  const data = (await res.json().catch(() => ({}))) as { text?: string; message?: string; error?: { message?: string } | string };
  if (!res.ok) {
    const msg = typeof data.error === 'string' ? data.error : data.error?.message || data.message || `语音接口返回 HTTP ${res.status}`;
    throw new Error(msg);
  }
  return (data.text ?? '').trim();
}

export interface VoiceController { stop: () => void; abort: () => void; }

const SPEECH_ERRORS: Record<string, string> = {
  'not-allowed': '未获得麦克风权限，请在浏览器地址栏允许访问麦克风。',
  'service-not-allowed': '未获得麦克风权限，请在浏览器地址栏允许访问麦克风。',
  'no-speech': '未检测到说话声音，请靠近麦克风重试。',
  'audio-capture': '未检测到可用麦克风设备。',
  network: '浏览器在线语音引擎无法连接，推荐在「设置 → 语音速记引擎」切换为硅基流动免费 SenseVoice 或 Cloudflare Workers AI。',
  aborted: '',
};

export function startBrowserSpeechRecognition(
  cb: { onStart?: () => void; onInterim?: (t: string) => void; onFinal?: (t: string) => void; onError?: (m: string) => void; onEnd?: () => void },
  lang = 'zh-CN',
): VoiceController | null {
  type Rec = {
    lang: string; continuous: boolean; interimResults: boolean; maxAlternatives: number;
    onstart: (() => void) | null; onend: (() => void) | null;
    onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0?: { transcript: string } }> }) => void) | null;
    onerror: ((e: { error: string }) => void) | null;
    start(): void; stop(): void; abort(): void;
  };
  const w = typeof window !== 'undefined' ? (window as unknown as { SpeechRecognition?: new () => Rec; webkitSpeechRecognition?: new () => Rec }) : null;
  const Ctor = w?.SpeechRecognition ?? w?.webkitSpeechRecognition;
  if (!Ctor) {
    cb.onError?.('当前浏览器不支持原生 Web Speech API，请在设置中改用硅基流动免费 SenseVoice 或 Workers AI。');
    return null;
  }

  const rec = new Ctor();
  Object.assign(rec, { lang, continuous: false, interimResults: true, maxAlternatives: 1 });
  let finalText = '';
  rec.onstart = () => cb.onStart?.();
  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i += 1) {
      const t = e.results[i][0]?.transcript ?? '';
      if (e.results[i].isFinal) finalText += t; else interim += t;
    }
    const combined = `${finalText}${interim}`.trim();
    if (combined) cb.onInterim?.(combined);
  };
  rec.onerror = (e) => { const msg = SPEECH_ERRORS[e.error] ?? `浏览器语音识别失败（${e.error}）`; if (msg) cb.onError?.(msg); };
  rec.onend = () => { if (finalText.trim()) cb.onFinal?.(finalText.trim()); cb.onEnd?.(); };

  try { rec.start(); } catch (err) { cb.onError?.(err instanceof Error ? err.message : '无法启动浏览器语音识别'); return null; }
  return {
    stop: () => { try { rec.stop(); } catch { /* ignore */ } },
    abort: () => { try { rec.abort(); } catch { /* ignore */ } },
  };
}
