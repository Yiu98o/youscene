#!/usr/bin/env node
'use strict';
/**
 * You Scene — fullstack image & video generator.
 * Zero npm dependencies. Node 18+.
 *
 * Images : Pollinations (free, no key)  |  optional Hugging Face (key)
 * Video  : Replicate (key)  |  fal.ai (key)  |  local cinematic move (ffmpeg, no key)
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const storage = require('./storage');
const enhanceLib = require('./enhance');
const keys = require('./keys');
const usage = require('./usage');

// ─────────────────────────── env ───────────────────────────
function loadEnv() {
  const p = path.join(__dirname, '.env');
  if (!fs.existsSync(p)) return;
  for (const raw of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = raw.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}
loadEnv();

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const FREE_IMAGE_INTERVAL_MS = Math.max(0, Number(process.env.MIN_IMAGE_INTERVAL_MS || 45000));
const VIDEO_TIMEOUT_MS = Number(process.env.VIDEO_TIMEOUT_S || 600) * 1000;
// صورة مرجعية: 10 ميجا كحد أقصى (يتغيّر من MAX_UPLOAD_MB)
const MAX_UPLOAD_BYTES = Math.max(1, Number(process.env.MAX_UPLOAD_MB || 10)) * 1024 * 1024;
const UPLOAD_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
// أقصى ضلع في فيديو الحركة السينمائية (بيفضل سريع على الاستضافة المجانية)
const MOTION_MAX_EDGE = Math.max(256, Number(process.env.MOTION_MAX_EDGE || 1024));
// خيارات الجودة للحركة المحلية: الضلع الأطول بالبكسل (نسبة الصورة الأصلية بتتحفظ)
const MOTION_RESOLUTIONS = { '480p': 854, '720p': 1280, '1080p': 1920 };
const MOTION_RESOLUTION_DEFAULT = '720p';

const ENV = {
  pollinationsToken: process.env.POLLINATIONS_TOKEN || process.env.POLLINATIONS_API_KEY || '',
  hfToken: process.env.HF_TOKEN || process.env.HUGGINGFACE_TOKEN || '',
  replicateToken: process.env.REPLICATE_API_TOKEN || '',
  falKey: process.env.FAL_KEY || process.env.FAL_API_KEY || '',
  replicateVideoModel: process.env.REPLICATE_VIDEO_MODEL || 'minimax/video-01',
  falVideoModel: process.env.FAL_VIDEO_MODEL || 'fal-ai/kling-video/v1.6/standard/text-to-video',
  hfImageModel: process.env.HF_IMAGE_MODEL || 'black-forest-labs/FLUX.1-schnell',
  // اسم الحقل اللي بياخد الصورة في Replicate (minimax بيستخدم first_frame_image)
  replicateImageField: process.env.REPLICATE_IMAGE_FIELD || '',
  // WaveSpeed — مزوّد واحد بيربط Kling / Seedance / MiniMax H3
  wavespeedKey: process.env.WAVESPEED_API_KEY || '',
};

// ─────────────────────────── paths ───────────────────────────
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const OUT_DIR = path.join(ROOT, 'generated');
const GALLERY_KEY = '_index/gallery.json';
const DATA_DIR = path.join(ROOT, 'data');
const GALLERY_FILE = path.join(DATA_DIR, 'gallery.json');
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(DATA_DIR, { recursive: true });

// ── runtime settings: keys the owner pastes on /settings (never returned) ──
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const SETTING_KEYS = ['pollinationsToken', 'hfToken', 'replicateToken', 'falKey', 'replicateVideoModel', 'falVideoModel'];
let settings = {};
try { settings = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) || {}; } catch { settings = {}; }
const BASE_ENV = Object.assign({}, ENV);
function applySettings() {
  Object.assign(ENV, BASE_ENV);
  for (const k of SETTING_KEYS) if (settings[k]) ENV[k] = settings[k];
}
applySettings();
function settingsStatus() {
  return {
    pollinationsToken: Boolean(ENV.pollinationsToken),
    hfToken: Boolean(ENV.hfToken),
    replicateToken: Boolean(ENV.replicateToken),
    falKey: Boolean(ENV.falKey),
  };
}
const LOCAL_ONLY = ['127.0.0.1', '::1', '::ffff:127.0.0.1', '::ffff:localhost'];
function isLocal(req) {
  const a = req.socket.remoteAddress || '';
  return LOCAL_ONLY.includes(a) || a.endsWith('127.0.0.1');
}

// ─────────────────────────── helpers ───────────────────────────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uid = (p) => p + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
const nowIso = () => new Date().toISOString();

// the free tier renders up to 768px on the long edge, so ask for sizes inside that
const ASPECTS = {
  '1:1': { w: 768, h: 768 },
  '4:3': { w: 768, h: 576 },
  '3:4': { w: 576, h: 768 },
  '16:9': { w: 768, h: 432 },
  '9:16': { w: 432, h: 768 },
  '21:9': { w: 768, h: 330 },
};
// نسب الأبعاد الحقيقية — بتستخدم في حساب مقاس فيديو الحركة
const ASPECT_RATIO = { '1:1': 1, '4:3': 4 / 3, '3:4': 3 / 4, '16:9': 16 / 9, '9:16': 9 / 16, '21:9': 21 / 9 };

/** read real pixel size from jpeg/png bytes */
function imageSize(buf) {
  if (!buf || buf.length < 24) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const fourcc = buf.toString('ascii', 12, 16);
    try {
      if (fourcc === 'VP8X' && buf.length >= 30) {
        return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
      }
      if (fourcc === 'VP8 ' && buf.length >= 30) {
        const s = 23; // بعد 3 بايت frame tag
        if (buf[s] === 0x9d && buf[s + 1] === 0x01 && buf[s + 2] === 0x2a) {
          return { width: buf.readUInt16LE(s + 3) & 0x3fff, height: buf.readUInt16LE(s + 5) & 0x3fff };
        }
      }
      if (fourcc === 'VP8L' && buf.length >= 25) {
        const b = buf.readUInt32LE(21);
        return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
      }
    } catch { /* ignore */ }
    return null;
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i < buf.length - 9) {
      if (buf[i] !== 0xff) { i++; continue; }
      const m = buf[i + 1];
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(m)) {
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      }
      if (m === 0xd8 || m === 0xd9 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      i += 2 + buf.readUInt16BE(i + 2);
    }
  }
  return null;
}

// ── Arabic → English prompt translation (free, Pollinations text endpoint) ──
const TRANSLATIONS_FILE = path.join(DATA_DIR, 'translations.json');
let translations = {};
try { translations = JSON.parse(fs.readFileSync(TRANSLATIONS_FILE, 'utf8')) || {}; } catch { translations = {}; }
const ARABIC_RE = /[\u0600-\u06FF]/;

async function translatePrompt(prompt) {
  if (!ARABIC_RE.test(prompt)) return prompt;
  const key = crypto.createHash('sha1').update(prompt).digest('hex');
  if (translations[key]) return translations[key];
  const instruction =
    'Translate this image prompt to English. Keep every visual detail. Output only the English prompt, no quotes, no explanation:\n' +
    prompt;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch('https://text.pollinations.ai/' + encodeURIComponent(instruction), {
        signal: AbortSignal.timeout(50000),
      });
      const raw = (await r.text()).trim();
      if (r.status === 402) {
        const m = /retry after (\d+)\s*s/i.exec(raw);
        const waitS = m ? Number(m[1]) : 0;
        if (attempt === 0 && waitS > 0 && waitS <= 60) { await sleep(waitS * 1000 + 500); continue; }
        return prompt;
      }
      const t = raw.replace(/^["'«“]+|["'»”]+$/g, '').replace(/\s+/g, ' ').trim();
      if (!r.ok || t.length < 3 || ARABIC_RE.test(t)) return prompt;
      translations[key] = t;
      fs.writeFile(TRANSLATIONS_FILE, JSON.stringify(translations, null, 1), () => {});
      log('translated prompt →', t.slice(0, 80));
      return t;
    } catch {
      return prompt;
    }
  }
  return prompt;
}

function log(...a) {
  console.log(new Date().toISOString().slice(11, 19), ...a);
}

// ─────────────────────────── gallery (persisted) ───────────────────────────
let gallery = [];
try {
  gallery = JSON.parse(fs.readFileSync(GALLERY_FILE, 'utf8'));
  if (!Array.isArray(gallery)) gallery = [];
} catch { gallery = []; }

let saveTimer = null;
function saveGallery() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.writeFile(GALLERY_FILE, JSON.stringify(gallery.slice(0, 200), null, 2), () => {});
    // فهرس المعرض على التخزين الدائم كمان، عشان الفيديوهات تفضل ظاهرة بعد إعادة التشغيل
    if (storage.state.durable) {
      const payload = Buffer.from(JSON.stringify(gallery.slice(0, 200), null, 2));
      storage.put(GALLERY_KEY, payload, 'application/json').catch((err) => log('gallery index upload failed', err.message));
    }
  }, 150);
}

/** نسخة على التخزين الدائم لملف محلي — بترجع اللينك اللي بيتعرض للزائر */
async function persistLocalFile(name, mime) {
  if (!storage.state.durable) return { storedOn: 'disk' };
  try {
    const buf = await fs.promises.readFile(path.join(OUT_DIR, name));
    await storage.put(name, buf, mime);
    return { storedOn: storage.state.driver, storageKey: name, url: `/media/${name}` };
  } catch (err) {
    log('storage-error', name, err.code || '', err.message);
    return { storedOn: 'disk-only', storageError: err.message };
  }
}

async function addToGallery(job) {
  const r = job.result || {};
  const item = {
    id: job.id,
    type: r.type || job.type,
    kind: job.kind || job.type,
    url: r.url,
    poster: r.poster || null,
    thumb: r.thumb || (r.type === 'image' ? r.url : null),
    prompt: job.prompt,
    promptEnglish: r.promptEnglish || null,
    negativePrompt: job.negativePrompt || null,
    model: r.model || job.model || null,
    modelId: job.provider || null,
    provider: r.provider || job.provider || null,
    width: r.width || null,
    height: r.height || null,
    duration: r.duration || null,
    fps: r.fps || job.fps || null,
    seed: job.seed || null,
    bytes: r.bytes || null,
    createdAt: nowIso(),
    owner: job.owner || null,
    status: 'ready',
    settings: {
      mode: job.mode || job.type,
      aspect: job.aspect || null,
      resolution: job.resolution || null,
      duration: job.duration || null,
      fps: job.fps || null,
      camera: job.camera || null,
      style: job.style || null,
      audio: Boolean(job.audio),
      count: job.count || 1,
      countIndex: job.countIndex || 0,
      sourceId: job.sourceId || null,
      enhanced: Boolean(job.enhanced),
    },
  };
  item.localUrl = item.url;
  if (storage.state.durable && r.file) {
    job.state = 'storing';
    job.note = 'بنرفع الملف على التخزين الدائم…';
    const stored = await persistLocalFile(r.file, r.type === 'video' ? 'video/mp4' : 'image/jpeg');
    item.storedOn = stored.storedOn;
    if (stored.storageKey) { item.storageKey = stored.storageKey; item.url = stored.url; }
    if (stored.storageError) item.storageError = stored.storageError;
    if (r.thumbFile) {
      const t = await persistLocalFile(r.thumbFile, 'image/jpeg');
      if (t.storageKey) { item.thumbKey = t.storageKey; item.thumb = t.url; }
    }
  } else {
    item.storedOn = 'disk';
  }
  gallery.unshift(item);
  gallery = gallery.slice(0, 200);
  saveGallery();
  return item;
}

// ─────────────────────────── jobs + queue ───────────────────────────
const jobs = new Map();
const queue = [];
let running = false;
let lastFreeImageAt = 0;

function createJob(fields) {
  const job = Object.assign(
    { id: uid('job_'), status: 'queued', state: 'queued', createdAt: nowIso(), queuePosition: 0, waitUntil: null, note: null },
    fields
  );
  jobs.set(job.id, job);
  return job;
}

function publicJob(job) {
  const waitMs = job.waitUntil ? Math.max(0, job.waitUntil - Date.now()) : 0;
  return {
    id: job.id,
    status: job.status,
    state: job.state || (job.status === 'done' ? 'completed' : job.status === 'error' ? 'failed' : job.status),
    type: job.type,
    kind: job.kind || job.type,
    mode: job.mode || null,
    prompt: job.prompt,
    negativePrompt: job.negativePrompt || null,
    model: job.model || null,
    modelId: job.provider || null,
    provider: job.provider || null,
    batchId: job.batchId || null,
    count: job.count || 1,
    countIndex: job.countIndex || 0,
    settings: {
      aspect: job.aspect || null,
      resolution: job.resolution || null,
      duration: job.duration || null,
      fps: job.fps || null,
      camera: job.camera || null,
      style: job.style || null,
      audio: Boolean(job.audio),
    },
    queuePosition: job.queuePosition || 0,
    waitSeconds: Math.ceil(waitMs / 1000),
    note: job.note || null,
    createdAt: job.createdAt,
    startedAt: job.startedAt || null,
    finishedAt: job.finishedAt || null,
    result: job.result || null,
    error: job.error || null,
  };
}

function enqueue(job) {
  queue.push(job);
  queue.forEach((j, i) => (j.queuePosition = i + 1));
  pump();
}

async function pump() {
  if (running) return;
  const job = queue.shift();
  if (!job) return;
  running = true;
  queue.forEach((j, i) => (j.queuePosition = i + 1));
  job.queuePosition = 0;
  job.status = 'running';
  job.state = 'validating';
  job.startedAt = nowIso();
  try {
    job.result = await runJob(job);
    // الترتيب مهم: الرفع على التخزين الدائم جزء من المهمة، وحالته لازم تبان قبل «جاهز»
    try {
      await addToGallery(job);
    } catch (err) {
      log('gallery error', job.id, err.message);
    }
    job.status = 'done';
    job.state = 'completed';
    job.note = null;
    job.finishedAt = nowIso();
    usage.bump(job.provider || job.type, true);
    log('done', job.type, job.id, job.result.url);
  } catch (err) {
    job.status = 'error';
    job.state = 'failed';
    job.note = null;
    job.finishedAt = nowIso();
    job.error = {
      code: err.code || 'provider_error',
      message: err.publicMessage || err.message || 'حصل خطأ غير متوقع',
      retryAfter: err.retryAfter || 0,
    };
    usage.bump(job.provider || job.type, false);
    log('error', job.type, job.id, err.code || '', err.message);
  } finally {
    running = false;
    setImmediate(pump);
  }
}

// ─────────────────────────── providers: images ───────────────────────────

class ProviderError extends Error {
  constructor(message, code, retryAfter) {
    super(message);
    this.code = code || 'provider_error';
    this.retryAfter = retryAfter || 0;
    this.publicMessage = message;
  }
}

/** Pollinations — free, keyless. Free tier: 1 image / 45s per IP. */
async function pollinationsImage({ prompt, width, height, seed, model }) {
  const params = new URLSearchParams({
    width: String(width),
    height: String(height),
    model: model || 'sana',
    nologo: 'true',
    enhance: 'true',
  });
  if (seed) params.set('seed', String(seed));
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?${params.toString()}`;

  const headers = { Accept: 'image/*' };
  if (ENV.pollinationsToken) headers.Authorization = `Bearer ${ENV.pollinationsToken}`;

  const res = await fetch(url, { headers, signal: AbortSignal.timeout(180000) });
  const ct = res.headers.get('content-type') || '';
  const buffer = Buffer.from(await res.arrayBuffer());
  const looksImage = buffer.length > 2000 && ((buffer[0] === 0xff && buffer[1] === 0xd8) || (buffer[0] === 0x89 && buffer[1] === 0x50));

  if (res.ok && looksImage) {
    return { buffer, contentType: ct.startsWith('image/') ? ct.split(';')[0] : 'image/jpeg', model: model || 'sana', provider: 'pollinations' };
  }

  {
    const text = buffer.toString('utf8', 0, Math.min(buffer.length, 4000));
    let msg = text;
    let code = 'pollinations_error';
    let retryAfter = 0;
    try {
      const j = JSON.parse(text);
      msg = (j.error && j.error.message) || j.message || text;
      code = (j.error && j.error.code) || code;
      const m = /retry after (\d+)\s*s/i.exec(msg || '');
      if (m) retryAfter = Number(m[1]);
    } catch { msg = ''; }
    if (res.status >= 500) {
      throw new ProviderError('المزوّد مشغول حاليًا (' + res.status + ') — إعادة محاولة تلقائية', 'upstream_5xx', 6);
    }
    if (res.status === 402 || code === 'FREE_LIMIT') {
      throw new ProviderError(
        `المزوّد المجاني يسمح بصورة واحدة كل ${Math.round(FREE_IMAGE_INTERVAL_MS / 1000)} ثانية. جرّب تاني بعد شوية.`,
        'FREE_LIMIT',
        retryAfter || Math.round(FREE_IMAGE_INTERVAL_MS / 1000)
      );
    }
    const clean = String(msg).replace(/[^\x20-\x7E\u0600-\u06FF]+/g, ' ').trim().slice(0, 200) || 'رد غير متوقع من المزوّد';
    throw new ProviderError(`تعذّر توليد الصورة (${res.status}): ${clean}`, code);
  }
}

/** Hugging Face Inference — optional, needs HF_TOKEN. */
async function huggingfaceImage({ prompt, width, height }) {
  const res = await fetch(`https://router.huggingface.co/hf-inference/models/${ENV.hfImageModel}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${ENV.hfToken}`,
      'Content-Type': 'application/json',
      Accept: 'image/png',
    },
    body: JSON.stringify({ inputs: prompt, parameters: { width, height } }),
    signal: AbortSignal.timeout(180000),
  });
  const ct = res.headers.get('content-type') || '';
  if (!res.ok || !ct.startsWith('image/')) {
    const text = await res.text().catch(() => '');
    throw new ProviderError(`Hugging Face: ${res.status} ${String(text).slice(0, 240)}`, 'hf_error');
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  return { buffer, contentType: ct.split(';')[0] || 'image/png', model: ENV.hfImageModel, provider: 'huggingface' };
}

async function generateStill(job) {
  const aspect = ASPECTS[job.aspect] || ASPECTS['1:1'];
  job.note = ARABIC_RE.test(job.prompt) && !job.translatedPrompt ? 'بنترجم البرومبت للإنجليزي…' : job.note;
  if (!job.translatedPrompt) {
    job.translatedPrompt = await translatePrompt(job.prompt);
  }
  job.state = 'processing';
  const prompt = job.translatedPrompt || job.prompt;
  const width = Number(job.width) || aspect.w;
  const height = Number(job.height) || aspect.h;
  const wantHf = job.provider === 'huggingface' && ENV.hfToken;
  const provider = wantHf ? 'huggingface' : 'pollinations';

  if (provider === 'pollinations' && !ENV.pollinationsToken) {
    const gap = FREE_IMAGE_INTERVAL_MS - (Date.now() - lastFreeImageAt);
    if (gap > 0) {
      job.waitUntil = Date.now() + gap;
      job.note = 'المزوّد المجاني: صورة واحدة كل ' + Math.round(FREE_IMAGE_INTERVAL_MS / 1000) + ' ثانية — في انتظار الدور';
      log('wait', Math.round(gap / 1000) + 's', 'before free image');
      await sleep(gap);
      job.waitUntil = null;
    }
    job.note = 'جاري التوليد على المزوّد المجاني…';
  } else {
    job.note = 'جاري التوليد…';
  }

  let attempt = 0;
  for (;;) {
    try {
      const out = provider === 'huggingface'
        ? await huggingfaceImage({ prompt, width, height })
        : await pollinationsImage({ prompt, width, height, seed: job.seed, model: job.model });

      if (provider === 'pollinations') lastFreeImageAt = Date.now();

      const ext = out.contentType.includes('png') ? 'png' : 'jpg';
      const name = `img_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}.${ext}`;
      await fs.promises.writeFile(path.join(OUT_DIR, name), out.buffer);
      const real = imageSize(out.buffer);
      return {
        type: 'image',
        url: `/generated/${name}`,
        width: (real && real.width) || width,
        height: (real && real.height) || height,
        promptEnglish: prompt !== job.prompt ? prompt : null,
        model: out.model,
        provider: out.provider,
        bytes: out.buffer.length,
        file: name,
      };
    } catch (err) {
      attempt++;
      const waitS = err.retryAfter || 0;
      if ((err.code === 'FREE_LIMIT' || err.code === 'upstream_5xx') && attempt <= 2 && waitS > 0 && waitS <= 120) {
        job.waitUntil = Date.now() + waitS * 1000;
        job.note = `المزوّد مشغول — إعادة محاولة بعد ${waitS} ثانية`;
        log('retry', err.code, 'in', waitS + 's');
        await sleep(waitS * 1000 + 500);
        job.waitUntil = null;
        lastFreeImageAt = Date.now();
        continue;
      }
      throw err;
    }
  }
}

// ─────────────────────────── providers: video (key) ───────────────────────────

/** input الـ Replicate — لو فيه صورة مرفوعة بنبعتها كأول فريم / مرجع */
function replicateInput(job) {
  const input = { prompt: job.prompt };
  const img = job.sourceImage && job.sourceImage.publicUrl;
  if (!img) return input;
  const field = ENV.replicateImageField || (/minimax/i.test(ENV.replicateVideoModel) ? 'first_frame_image' : 'image');
  input[field] = img;
  return input;
}

async function replicateVideo(job) {
  const token = ENV.replicateToken;
  const [owner, name] = ENV.replicateVideoModel.split('/');
  if (!owner || !name) throw new ProviderError('اسم موديل Replicate غير صحيح في الإعدادات', 'config_error');

  const create = await fetch(`https://api.replicate.com/v1/models/${owner}/${name}/predictions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ input: replicateInput(job) }),
    signal: AbortSignal.timeout(60000),
  });
  const created = await create.json().catch(() => ({}));
  if (!create.ok) {
    throw new ProviderError(`Replicate: ${create.status} ${(created && created.detail) || 'خطأ في إنشاء المهمة'}`, 'replicate_error');
  }
  const id = created.id;
  job.state = 'submitted';
  job.note = 'Replicate بيولّد الفيديو…';
  const deadline = Date.now() + VIDEO_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await sleep(4000);
    const r = await fetch(`https://api.replicate.com/v1/predictions/${id}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30000),
    });
    const p = await r.json().catch(() => ({}));
    if (p.status === 'succeeded') {
      const out = Array.isArray(p.output) ? p.output[0] : p.output;
      const url = typeof out === 'string' ? out : out && (out.url || out.video);
      if (!url) throw new ProviderError('Replicate رجّع نتيجة من غير رابط فيديو', 'replicate_empty');
      return saveRemoteVideo(url, job, { model: ENV.replicateVideoModel, provider: 'replicate' });
    }
    if (p.status === 'failed' || p.status === 'canceled') {
      throw new ProviderError(`Replicate: ${p.error || 'فشل التوليد'}`, 'replicate_failed');
    }
  }
  throw new ProviderError('Replicate أخد وقت أطول من المسموح', 'timeout');
}

async function falQueue({ key, model, input, job, label }) {
  const name = label || 'fal.ai';
  const submit = await fetch(`https://queue.fal.run/${model}`, {
    method: 'POST',
    headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(60000),
  });
  const s = await submit.json().catch(() => ({}));
  if (!submit.ok || !s.request_id) {
    throw new ProviderError(`${name}: ${submit.status} ${(s && s.detail) || 'خطأ في إنشاء المهمة'}`, 'fal_error');
  }
  const statusUrl = s.status_url || `https://queue.fal.run/${model}/requests/${s.request_id}/status`;
  const responseUrl = s.response_url || `https://queue.fal.run/${model}/requests/${s.request_id}`;
  job.state = 'submitted';
  job.note = `${name} بيولّد الفيديو…`;
  const deadline = Date.now() + VIDEO_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await sleep(4000);
    const r = await fetch(statusUrl, { headers: { Authorization: `Key ${key}` }, signal: AbortSignal.timeout(30000) });
    const st = await r.json().catch(() => ({}));
    if (st.status && st.status !== 'COMPLETED') job.state = 'processing';
    if (st.status === 'COMPLETED') {
      const rr = await fetch(responseUrl, { headers: { Authorization: `Key ${key}` }, signal: AbortSignal.timeout(30000) });
      const out = await rr.json().catch(() => ({}));
      const video = (out.video && (out.video.url || out.video)) || (out.videos && out.videos[0] && out.videos[0].url);
      if (!video) throw new ProviderError(`${name} رجّع نتيجة من غير رابط فيديو`, 'fal_empty');
      return saveRemoteVideo(video, job, { model, provider: 'fal' });
    }
    if (st.status === 'FAILED' || st.status === 'ERROR') {
      throw new ProviderError(`${name}: فشل التوليد`, 'fal_failed');
    }
  }
  throw new ProviderError(`${name} أخد وقت أطول من المسموح`, 'timeout');
}

async function falVideo(job) {
  const key = ENV.falKey;
  const img = job.sourceImage && job.sourceImage.publicUrl;
  let model = ENV.falVideoModel;
  const input = { prompt: job.prompt };
  if (img) {
    // موديلات fal بتفصل بين text-to-video و image-to-video
    if (/text-to-video/.test(model)) model = model.replace('text-to-video', 'image-to-video');
    input.image_url = img;
  }
  return falQueue({ key, model, input, job, label: 'fal.ai' });
}

// ── أسعار WaveSpeed: بنسأل الـPricing API بتاعهم بدل ما نخمّن ──
const priceCache = new Map();
async function wavespeedQuote(modelId, input) {
  const key = wavespeedKey();
  if (!key) return null;
  try {
    const r = await fetch('https://api.wavespeed.ai/api/v3/model/price', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model_id: modelId, input }),
      signal: AbortSignal.timeout(20000),
    });
    const b = await r.json().catch(() => ({}));
    if (!r.ok || !b || b.code !== 200 || !b.data) return null;
    return b.data;
  } catch {
    return null;
  }
}

/** رسالة مفهومة للمستخدم بدل نص المزوّد الخام */
function humanProviderError(raw, label) {
  const text = String(raw || '');
  if (/insufficient|not enough|credit|balance|top up|topup|quota|payment required|402/i.test(text)) {
    return `رصيد ${label} على WaveSpeed خلص، فالموديلات المدفوعة مش هتشتغل لحد ما يتم شحن الرصيد. الحركة السينمائية المجانية شغّالة عادي من غير أي مفتاح.`;
  }
  if (/unauthor|invalid api key|401/i.test(text)) {
    return `مفتاح WaveSpeed مرفوض (${label}). راجع المفتاح في إعدادات Render.`;
  }
  return `WaveSpeed (${label}): ${text.slice(0, 200)}`;
}

/** WaveSpeed: مزوّد واحد لـ MiniMax H3 / Kling 4.0 / Seedance 2.5 (Bearer WAVESPEED_API_KEY) */
async function wavespeedVideo(job, def) {
  const key = wavespeedKey();
  const ws = def.wavespeed || {};
  if (!key) {
    throw new ProviderError(
      `مفتاح WaveSpeed مش متظبط (WAVESPEED_API_KEY). ${def.label} اختياري — الحركة السينمائية المجانية شغّالة من غير أي مفتاح.`,
      'no_key'
    );
  }
  const withImage = Boolean(job.sourceImage && job.sourceImage.publicUrl);
  const model = (withImage ? ws.i2v : ws.t2v) || ws.t2v;
  if (!model) throw new ProviderError(`مفيش endpoint متظبط لـ${def.label} على WaveSpeed`, 'config_error');

  const input = { prompt: job.prompt };
  if (withImage) input.image = job.sourceImage.publicUrl;
  const allowed = def.resolutions || [];
  const resolution =
    (job.resolution && allowed.includes(job.resolution) && job.resolution) ||
    process.env.WAVESPEED_RESOLUTION ||
    ws.resolution;
  if (resolution) input.resolution = resolution;
  const wantDur = Math.round(Number(job.duration) || 5);
  input.duration = Math.min(ws.durMax || wantDur, Math.max(ws.durMin || 3, wantDur));

  // مرة واحدة بس: الوثائق بتحذّر إن إعادة الإرسال ممكن تتحسب مرتين
  const submit = await fetch(`https://api.wavespeed.ai/api/v3/${model}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(60000),
  });
  const body = await submit.json().catch(() => ({}));
  const task = body && body.data;
  if (!submit.ok || !task || !task.id) {
    const msg = (body && (body.message || (body.data && body.data.error))) || `HTTP ${submit.status}`;
    throw new ProviderError(humanProviderError(msg, def.label), 'wavespeed_error');
  }
  job.state = 'submitted';
  job.note = `WaveSpeed (${def.label}) بيولّد الفيديو…`;
  const resultUrl = (task.urls && task.urls.get) || `https://api.wavespeed.ai/api/v3/predictions/${task.id}/result`;
  const deadline = Date.now() + VIDEO_TIMEOUT_MS;
  let lastStatus = task.status || 'created';
  while (Date.now() < deadline) {
    await sleep(4000);
    const pr = await fetch(resultUrl, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(30000) });
    // أخطاء مؤقتة: نكمّل الاستعلام بدل ما نفشّل المهمة
    if ([429, 500, 502, 503, 504].includes(pr.status)) continue;
    const p = await pr.json().catch(() => ({}));
    const d = (p && p.data) || {};
    if (d.status) lastStatus = d.status;
    if (d.status && d.status !== 'completed') job.state = 'processing';
    if (d.status === 'completed') {
      const out = Array.isArray(d.outputs) ? d.outputs[0] : d.outputs;
      if (!out) throw new ProviderError(`WaveSpeed (${def.label}) رجّع نتيجة من غير فيديو`, 'wavespeed_empty');
      return saveRemoteVideo(out, job, { model, provider: 'wavespeed' });
    }
    if (['failed', 'cancelled', 'timeout', 'deleted'].includes(d.status)) {
      const em = d.error || d.message || 'فشل التوليد';
      throw new ProviderError(humanProviderError(em, def.label), 'wavespeed_failed');
    }
  }
  throw new ProviderError(`WaveSpeed (${def.label}) أخد وقت أطول من المسموح (${lastStatus})`, 'timeout');
}

/** موديل فيديو باسمه (Kling / Seedance / LTX / MiniMax) — بيتفعّل بمفتاحه بس */
async function falModelVideo(job, def) {
  const key = modelKey(def);
  if (!key) {
    throw new ProviderError(
      `مفتاح ${def.label} مش متظبط. الموديل ده اختياري — ضيف ${def.keyEnv}${def.host === 'fal' ? ' أو FAL_KEY' : ''} في إعدادات Render. المسار المجاني (حركة سينمائية) شغّال من غير أي مفتاح.`,
      'no_key'
    );
  }
  const withImage = Boolean(job.sourceImage && job.sourceImage.publicUrl);
  const model = modelEndpoint(def, withImage);
  if (!model) throw new ProviderError(`مفيش endpoint متظبط لـ${def.label}`, 'config_error');
  const input = { prompt: job.prompt };
  if (withImage) input.image_url = job.sourceImage.publicUrl;
  return falQueue({ key, model, input, job, label: def.label });
}

async function saveRemoteVideo(url, job, meta) {
  const r = await fetch(url, { signal: AbortSignal.timeout(300000) });
  if (!r.ok) throw new ProviderError(`تعذّر تحميل الفيديو (${r.status})`, 'download_error');
  const buf = Buffer.from(await r.arrayBuffer());
  const name = `vid_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}.mp4`;
  await fs.promises.writeFile(path.join(OUT_DIR, name), buf);
  return {
    type: 'video',
    url: `/generated/${name}`,
    poster: null,
    width: null,
    height: null,
    duration: null,
    bytes: buf.length,
    file: name,
    ...meta,
  };
}

// ─────────────────────────── local cinematic move (ffmpeg) ───────────────────────────

let FFMPEG = null;
function ffmpegBin() {
  if (FFMPEG) return FFMPEG;
  for (const c of ['ffmpeg', '/opt/instinct/media/bin/ffmpeg', '/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg']) {
    try {
      const st = fs.statSync(c);
      if (st.isFile()) { FFMPEG = c; return c; }
    } catch { /* keep looking */ }
  }
  return null;
}

function run(cmd, args, timeout = 180000) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout, maxBuffer: 1024 * 1024 * 16 }, (err, stdout, stderr) => {
      if (err) return reject(Object.assign(err, { stderr: String(stderr || '').slice(-800) }));
      resolve(stdout);
    });
  });
}

/** حركة كاميرا حقيقية على صورة ثابتة: كل بريست بيتحول لتعبير zoompan */
function cameraExpr(camera, frames, W, H, fps) {
  const cx = 'iw/2-(iw/zoom/2)';
  const cy = 'ih/2-(ih/zoom/2)';
  const last = Math.max(1, frames - 1);
  const tail = `d=${frames}:s=${W}x${H}:fps=${fps}`;
  switch (camera) {
    case 'zoom-in':
      return `zoompan=z='min(1+0.0018*on,1.28)':x='${cx}':y='${cy}':${tail}`;
    case 'zoom-out':
      return `zoompan=z='max(1.28-0.0018*on,1.0)':x='${cx}':y='${cy}':${tail}`;
    case 'pan-right':
      return `zoompan=z='1.16':x='(iw-iw/zoom)*(on/${last})':y='${cy}':${tail}`;
    case 'pan-left':
      return `zoompan=z='1.16':x='(iw-iw/zoom)*(1-on/${last})':y='${cy}':${tail}`;
    case 'tilt-down':
      return `zoompan=z='1.16':x='${cx}':y='(ih-ih/zoom)*(on/${last})':${tail}`;
    case 'tilt-up':
      return `zoompan=z='1.16':x='${cx}':y='(ih-ih/zoom)*(1-on/${last})':${tail}`;
    case 'static':
    default:
      return null;
  }
}

async function cinematicMove(imageFile, { width, height, seconds, fps = 30, camera = 'zoom-in', grade = '' }) {
  const bin = ffmpegBin();
  if (!bin) throw new ProviderError('ffmpeg غير متاح على الجهاز، فمش ممكن نعمل الحركة السينمائية', 'no_ffmpeg');
  const W = width % 2 ? width - 1 : width;
  const H = height % 2 ? height - 1 : height;
  const dur = Math.min(15, Math.max(2, Number(seconds) || 5));
  const FPS = [24, 30].includes(Number(fps)) ? Number(fps) : 30;
  const frames = Math.max(2, Math.round(dur * FPS));
  // المقاسات الكبيرة (1080p+) بتاخد وقت أطول على CPU مشترك: تكبير أقل + preset أسرع
  const heavy = W * H > 1200000;
  const up = heavy ? 1.25 : 1.6;
  const upW = Math.round((W * up) / 2) * 2;
  const upH = Math.round((H * up) / 2) * 2;
  const outName = `vid_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}.mp4`;
  const outPath = path.join(OUT_DIR, outName);
  const move = cameraExpr(camera, frames, W, H, FPS);
  const chain = [];
  if (move) {
    chain.push(`scale=${upW}:${upH}:force_original_aspect_ratio=increase`, `crop=${upW}:${upH}`, move);
  } else {
    chain.push(`scale=${W}:${H}:force_original_aspect_ratio=increase`, `crop=${W}:${H}`, `fps=${FPS}`);
  }
  if (grade) chain.push(grade);
  chain.push('format=yuv420p');
  await run(bin, [
    '-y', '-loop', '1', '-framerate', String(FPS), '-i', path.join(OUT_DIR, imageFile),
    '-vf', chain.join(','), '-t', String(dur), '-r', String(FPS),
    '-c:v', 'libx264', '-preset', heavy ? 'veryfast' : 'medium', '-crf', heavy ? '22' : '20',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', outPath,
  ], heavy ? 900000 : 300000);
  const st = await fs.promises.stat(outPath);
  return { name: outName, bytes: st.size, duration: dur, width: W, height: H, fps: FPS, camera: camera || 'static' };
}

/** صورة مصغّرة حقيقية من أول الفيديو (بتستخدم في المكتبة) */
async function makeThumb(videoFile) {
  const bin = ffmpegBin();
  if (!bin) return null;
  const name = `thumb_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}.jpg`;
  const out = path.join(OUT_DIR, name);
  for (const ss of ['0.5', '0']) {
    try {
      await run(bin, ['-y', '-ss', ss, '-i', path.join(OUT_DIR, videoFile), '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', out], 60000);
      const st = await fs.promises.stat(out);
      if (st.size > 0) return name;
    } catch (err) {
      log('thumb failed at', ss, err.message);
    }
  }
  return null;
}

// ─────────────────────────── job runners ───────────────────────────

function aspectDims(aspect, resolution) {
  const ratio = ASPECT_RATIO[aspect] || 1;
  const longEdge = MOTION_RESOLUTIONS[resolution] || MOTION_MAX_EDGE;
  let w;
  let h;
  if (ratio >= 1) { w = longEdge; h = Math.round(longEdge / ratio); } else { h = longEdge; w = Math.round(longEdge * ratio); }
  w = Math.max(2, w - (w % 2));
  h = Math.max(2, h - (h % 2));
  return { width: w, height: h };
}

/** الحركة المحلية: صورة (مرفوعة أو مولّدة) + حركة كاميرا + تدريج لوني → mp4 */
async function motionJob(job) {
  let still = null;
  if (job.sourceImage) {
    still = { url: job.sourceImage.url, file: path.basename(job.sourceImage.url), width: job.sourceImage.width, height: job.sourceImage.height };
  } else if (job.sourceId) {
    const src = gallery.find((g) => g.id === job.sourceId);
    if (!src) throw new ProviderError('الصورة المطلوبة مش موجودة في المكتبة', 'not_found');
    still = { url: src.url, file: path.basename(src.url), width: src.width, height: src.height };
  } else {
    const img = await generateStill(job);
    still = { url: img.url, file: img.file, width: img.width, height: img.height };
  }
  let outW;
  let outH;
  if (job.aspect && job.aspect !== 'auto' && ASPECT_RATIO[job.aspect]) {
    const d = aspectDims(job.aspect, job.resolution);
    outW = d.width;
    outH = d.height;
  } else {
    const srcW = Number(still.width) || 1024;
    const srcH = Number(still.height) || 1024;
    const longEdge = MOTION_RESOLUTIONS[job.resolution] || MOTION_MAX_EDGE;
    const k = Math.min(2, longEdge / Math.max(srcW, srcH));
    outW = Math.max(2, Math.round(srcW * k));
    outH = Math.max(2, Math.round(srcH * k));
  }
  job.state = 'encoding';
  job.note = `بنعمل الحركة (${job.camera || 'zoom-in'}) وتدريج «${job.style || 'none'}»…`;
  const grade = enhanceLib.gradeFor(job.style || '');
  const out = await cinematicMove(still.file, {
    width: outW,
    height: outH,
    seconds: job.duration || 5,
    fps: job.fps || 30,
    camera: job.camera || 'zoom-in',
    grade,
  });
  const thumb = await makeThumb(out.name);
  return {
    type: 'video',
    url: `/generated/${out.name}`,
    poster: still.url,
    thumb: thumb ? `/generated/${thumb}` : still.url,
    thumbFile: thumb,
    width: out.width,
    height: out.height,
    duration: out.duration,
    fps: out.fps,
    bytes: out.bytes,
    file: out.name,
    model: 'cinematic-move (ffmpeg)',
    provider: 'local',
  };
}

async function runJob(job) {
  if (job.type === 'image') {
    return await generateStill(job);
  }

  const def = modelById(job.provider);
  if (!def) throw new ProviderError('موديل مش موجود في سجل الموديلات', 'unknown_model');
  if (def.free && def.host === 'local') return await motionJob(job);

  const route = activeRoute(def);
  if (route && route.host === 'wavespeed') return await wavespeedVideo(job, def);
  if (def.host === 'fal') return await falModelVideo(job, def);
  const provider = def.host || job.provider || '';
  if (provider === 'replicate') {
    if (!ENV.replicateToken) throw new ProviderError('مفتاح Replicate مش متظبط — ده اختياري. المسار المجاني (حركة سينمائية) شغّال من غير أي مفتاح.', 'no_key');
    return await replicateVideo(job);
  }
  if (provider === 'fal') {
    if (!ENV.falKey) throw new ProviderError('مفتاح fal.ai مش متظبط — ده اختياري. المسار المجاني (حركة سينمائية) شغّال من غير أي مفتاح.', 'no_key');
    return await falVideo(job);
  }
  throw new ProviderError('مفيش مزوّد فيديو متظبط للموديل ده.', 'no_key');
}

// ─────────────────────────── HTTP ───────────────────────────

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req, limit = 1024 * 64) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('invalid json')); }
    });
    req.on('error', reject);
  });
}

/** قراءة جسم الطلب كـ binary مع حد أقصى — بيكمّل التنزيل ويقطع الذاكرة عند الحد */
function readBinary(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { tooLarge = true; chunks.length = 0; return; }
      if (!tooLarge) chunks.push(c);
    });
    req.on('end', () => {
      if (tooLarge) return reject(Object.assign(new Error('too large'), { code: 'too_large' }));
      resolve(Buffer.concat(chunks));
    });
    req.on('error', reject);
  });
}

/** نوع الصورة من البايتات نفسها (مش من الاسم ولا الـ content-type) */
function sniffImage(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return { ext: 'png', mime: 'image/png' };
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
  return null;
}

function serveFile(res, filePath, { download = false, cache = 'no-cache' } = {}) {
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found'); }
    const ext = path.extname(filePath).toLowerCase();
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': cache,
    };
    if (download) headers['Content-Disposition'] = `attachment; filename="${path.basename(filePath)}"`;
    res.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(res);
  });
}

function safeJoin(base, rel) {
  const p = path.normalize(path.join(base, rel));
  if (!p.startsWith(base)) return null;
  return p;
}

const CONFIG_PUBLIC = () => ({
  name: 'OpenVideo Studio',
  freeMode: FREE_MODE,
  storage: storageInfo(),
  registry: {
    endpoint: '/api/registry',
    count: registry.models.length,
    updatedAt: registry.updatedAt,
    statuses: registry.statusVocabulary,
  },
  version: '1.3.0',
  studio: {
    modelsEndpoint: '/api/models',
    presetsEndpoint: '/api/presets',
    enhanceEndpoint: '/api/enhance',
    local: true,
  },
  pricing: { endpoint: '/api/pricing', source: 'wavespeed' },
  upload: {
    maxMB: Math.round(MAX_UPLOAD_BYTES / 1048576),
    types: UPLOAD_TYPES,
    accepts: ['jpg', 'jpeg', 'png', 'webp'],
  },
  image: {
    free: true,
    provider: ENV.hfToken ? 'pollinations + huggingface' : 'pollinations',
    pollinationsToken: Boolean(ENV.pollinationsToken),
    hf: Boolean(ENV.hfToken),
    freeIntervalSeconds: ENV.pollinationsToken ? 0 : Math.round(FREE_IMAGE_INTERVAL_MS / 1000),
    models: ENV.hfToken ? ['sana', 'flux', ENV.hfImageModel] : ['sana'],
  },
  video: {
    models: VIDEO_MODELS.map((m) => {
      const route = activeRoute(m);
      const keys = modelKeyNames(m);
      const reg = registryById(m.registryId);
      const blockedByFreeMode = FREE_MODE && !m.free;
      return {
        id: m.id,
        label: m.label,
        registryId: m.registryId || null,
        registryStatus: reg ? reg.status : null,
        blocked: blockedByFreeMode,
        blockReason: blockedByFreeMode
          ? (reg && reg.costNote ? reg.costNote : { ar: 'موديل مدفوع — FREE MODE مقفول عليه', en: 'Paid model, blocked by FREE MODE' })
          : null,
        free: Boolean(m.free),
        resolutions: m.free ? Object.keys(MOTION_RESOLUTIONS) : m.resolutions || [],
        configured: m.free ? Boolean(ffmpegBin()) : Boolean(route),
        via: route ? route.label : null,
        keys,
        keyName: keys[0] || null,
        note: m.free
          ? 'مجاني — ffmpeg محلي بدون أي مفتاح'
          : route
            ? `جاهز عبر ${route.label}`
            : `اختياري — محتاج ${keys.join(' أو ')}`,
      };
    }),
    providers: [
      { id: 'replicate', label: 'Replicate', configured: Boolean(ENV.replicateToken), model: ENV.replicateVideoModel },
      { id: 'fal', label: 'fal.ai', configured: Boolean(ENV.falKey), model: ENV.falVideoModel },
      { id: 'motion', label: 'حركة سينمائية (محلية)', configured: Boolean(ffmpegBin()), model: 'ffmpeg' },
    ],
  },
  aspects: Object.keys(ASPECTS),
});

// ─────────────────── سجل الموديلات (data، مش كود) ───────────────────
// FREE_MODE=1 (افتراضي): أي موديل مش مجاني بيتمنع قبل ما يتبعت للمزوّد.
const FREE_MODE = String(process.env.FREE_MODE || '1') !== '0';
const REGISTRY_FILE = path.join(DATA_DIR, 'models.json');
const REGISTRY_OVERRIDE = path.join(DATA_DIR, 'registry-override.json');
const REGISTRY_OVERRIDE_KEY = '_index/registry-override.json';
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';

function loadJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

let durableOverride = { models: {} };

async function loadDurableOverride() {
  if (!storage.state.durable) return;
  try {
    const signed = await storage.signedUrl(REGISTRY_OVERRIDE_KEY, 60);
    if (!signed) return;
    const r = await fetch(signed);
    if (!r.ok) return;
    const j = await r.json();
    if (j && j.models) durableOverride = j;
  } catch { /* نكمل بالنسخة المحلية */ }
}

async function saveOverride(over) {
  durableOverride = over;
  // متزامن عشان أي قراءة بعد الحفظ تشوف القيمة الجديدة فورًا
  try { fs.writeFileSync(REGISTRY_OVERRIDE, JSON.stringify(over, null, 1)); } catch (err) { log('override write failed', err.message); }
  if (storage.state.durable) {
    await storage.put(REGISTRY_OVERRIDE_KEY, Buffer.from(JSON.stringify(over)), 'application/json').catch((err) => log('override save failed', err.message));
  }
}

function loadRegistry() {
  const base = loadJson(REGISTRY_FILE, { schema: 1, models: [] });
  const local = loadJson(REGISTRY_OVERRIDE, { models: {} });
  // النسخة الدائمة هي المصدر: بتتغلب على أي ملف محلي قديم
  const over = { models: Object.assign({}, local.models || {}, durableOverride.models || {}), updatedAt: durableOverride.updatedAt || local.updatedAt || null };
  const models = (base.models || []).map((m) => Object.assign({}, m, (over.models && over.models[m.id]) || {}));
  return {
    schema: base.schema || 1,
    updatedAt: over.updatedAt || base.updatedAt || null,
    statusVocabulary: base.statusVocabulary || [],
    models,
  };
}

let registry = loadRegistry();
function registryById(id) {
  return registry.models.find((m) => m.id === id) || null;
}

// ── التخزين: أي مخزن متوافق مع S3 (R2 / Supabase) من متغيرات البيئة، وإلا القرص المؤقت ──
function storageInfo() {
  const i = storage.info();
  return {
    driver: i.driver,
    durable: i.durable,
    bucket: i.bucket,
    healthy: i.healthy,
    error: i.error,
    lastCheck: i.lastCheck,
    uploaded: i.uploaded,
    note: i.durable
      ? (i.healthy === false
        ? 'التخزين الدائم مش شغّال: ' + (i.error || 'المخزن مش متاح')
        : 'تخزين دائم (S3-compatible) — الملفات بتفضل موجودة بعد إعادة التشغيل')
      : 'قرص السيرفر المؤقت — بيتفضى مع النوم/إعادة النشر على خطة Render المجانية',
  };
}

// ── مزوّدو الفيديو: الحركة المحلية مجانية، والباقي اختياري وبمفتاح ──
// كل موديل بيتفعّل بس لو مفتاحه موجود (أو FAL_KEY للموديلات المستضافة على fal).
const VIDEO_MODELS = [
  { id: 'motion', label: 'حركة سينمائية (مجانية)', host: 'local', free: true, registryId: 'motion-local' },
  {
    id: 'minimax',
    registryId: 'minimax-h3',
    label: 'MiniMax H3',
    host: 'fal',
    keyEnv: 'MINIMAX_API_KEY',
    t2v: 'minimax/h3/text-to-video',
    i2v: 'minimax/h3/image-to-video',
    wavespeed: {
      t2v: 'wavespeed-ai/minimax-h3/text-to-video',
      i2v: 'wavespeed-ai/minimax-h3/image-to-video',
      resolution: '480p',
      durMin: 3,
      durMax: 15,
    },
    resolutions: ['480p', '540p', '768p', '1080p'],
  },
  {
    id: 'kling',
    registryId: 'kling-4',
    label: 'Kling 4.0',
    host: 'fal',
    keyEnv: 'KLING_API_KEY',
    t2v: 'kling/v4/text-to-video',
    i2v: 'kling/v4/image-to-video',
    wavespeed: {
      t2v: 'kwaivgi/kling-v4.0/text-to-video',
      i2v: 'kwaivgi/kling-v4.0/image-to-video',
      resolution: '720p',
      durMin: 3,
      durMax: 30,
    },
    resolutions: ['720p', '1080p', '4k'],
  },
  {
    id: 'seedance',
    registryId: 'seedance-2-5',
    label: 'Seedance 2.5',
    host: 'fal',
    keyEnv: 'SEEDANCE_API_KEY',
    t2v: 'fal-ai/bytedance/seedance/v1.5/pro/text-to-video',
    i2v: 'fal-ai/bytedance/seedance/v1.5/pro/image-to-video',
    wavespeed: {
      t2v: 'bytedance/seedance-2.5/text-to-video',
      i2v: 'bytedance/seedance-2.5/image-to-video',
      resolution: '480p',
      durMin: 4,
      durMax: 30,
    },
    resolutions: ['480p', '720p', '1080p', '4k'],
  },
  {
    id: 'ltx',
    registryId: 'ltx-2',
    label: 'LTX 2',
    host: 'fal',
    keyEnv: 'LTX_API_KEY',
    t2v: 'fal-ai/ltx-2-19b/text-to-video',
    i2v: 'fal-ai/ltx-2-19b/image-to-video',
  },
  {
    id: 'replicate',
    registryId: 'replicate-generic',
    label: 'Replicate (عام)',
    host: 'replicate',
    keyEnv: 'REPLICATE_API_TOKEN',
  },
];

function modelById(id) {
  return VIDEO_MODELS.find((m) => m.id === id) || null;
}

/** مفتاح الموديل: مفتاحه الخاص، أو FAL_KEY لو مستضاف على fal */
function modelKey(def) {
  if (!def || !def.keyEnv) return '';
  const own = ENV[def.keyEnv];
  if (own) return own;
  if (def.host === 'fal') return ENV.falKey || '';
  return '';
}

function wavespeedKey() {
  return ENV.wavespeedKey || '';
}

/** المسار اللي هيتنفّذ فعلًا: WaveSpeed لو مفتاحه موجود، وإلا مفتاح المزوّد الأصلي */
function activeRoute(def) {
  if (!def || def.free) return null;
  if (def.wavespeed && wavespeedKey()) return { host: 'wavespeed', key: wavespeedKey(), label: 'WaveSpeed' };
  const k = modelKey(def);
  if (k) return { host: def.host, key: k, label: def.host === 'replicate' ? 'Replicate' : 'fal' };
  return null;
}

/** أسماء المفاتيح المقبولة للموديل (بالأولوية) — للعرض في الواجهة */
function modelKeyNames(def) {
  const keys = [];
  if (def.wavespeed) keys.push('WAVESPEED_API_KEY');
  if (def.keyEnv) keys.push(def.keyEnv);
  if (def.host === 'fal' && def.keyEnv !== 'FAL_KEY') keys.push('FAL_KEY');
  return keys.filter((k, i) => keys.indexOf(k) === i);
}

/** endpoint الموديل مع إمكانية تغييره من env (مثال: KLING_MODEL / KLING_I2V_MODEL) */
function modelEndpoint(def, withImage) {
  const prefix = def.id.toUpperCase().replace(/[^A-Z0-9]/g, '_');
  const override = process.env[`${prefix}_${withImage ? 'I2V' : 'MODEL'}`];
  if (override) return override;
  if (withImage) return def.i2v || (def.t2v || '').replace('text-to-video', 'image-to-video');
  return def.t2v || '';
}

// ─────────────── هوية الزائر + المشرف + حدود الاستخدام ───────────────
const OWNER_COOKIE = 'ovs_owner';
const ADMIN_COOKIE = 'ovs_admin';

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

/** معرّف مالك مجهول وثابت للمتصفح ده — بيحدد مين يشوف أي ميديا */
function ownerOf(req, res) {
  const c = parseCookies(req)[OWNER_COOKIE];
  if (c && /^[a-f0-9]{32}$/.test(c)) return c;
  const id = crypto.randomBytes(16).toString('hex');
  const prev = res.getHeader('Set-Cookie');
  const cookie = `${OWNER_COOKIE}=${id}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax`;
  res.setHeader('Set-Cookie', prev ? [].concat(prev, cookie) : cookie);
  return id;
}

function adminCookieValue() {
  return crypto.createHmac('sha256', ADMIN_TOKEN).update('ovs-admin-v1').digest('hex');
}
function isAdmin(req) {
  if (!ADMIN_TOKEN) return false;
  const c = parseCookies(req)[ADMIN_COOKIE];
  if (!c) return false;
  const want = adminCookieValue();
  if (c.length !== want.length) return false;
  return crypto.timingSafeEqual(Buffer.from(c), Buffer.from(want));
}
function requireAdmin(req, res) {
  if (!ADMIN_TOKEN) {
    sendJson(res, 503, { error: 'لوحة المشرف مش متظبطة: ضيف ADMIN_TOKEN في متغيرات البيئة الأول', code: 'admin_not_configured' });
    return false;
  }
  if (!isAdmin(req)) {
    sendJson(res, 403, { error: 'محتاج تسجيل دخول المشرف', code: 'admin_auth' });
    return false;
  }
  return true;
}

// حدود حقيقية لكل IP — بتتحسب في الذاكرة وبترجع 429 مع Retry-After
const RATE_LIMITS = {
  generate: { max: 12, windowMs: 3600e3 },
  upload: { max: 20, windowMs: 3600e3 },
  enhance: { max: 60, windowMs: 3600e3 },
};
const rateBuckets = new Map();
function rateLimit(kind, req, res) {
  const cfg = RATE_LIMITS[kind];
  if (!cfg) return true;
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();
  const key = `${kind}|${ip}`;
  const now = Date.now();
  const hits = (rateBuckets.get(key) || []).filter((t) => now - t < cfg.windowMs);
  if (hits.length >= cfg.max) {
    const retry = Math.max(1, Math.ceil((cfg.windowMs - (now - hits[0])) / 1000));
    res.setHeader('Retry-After', String(retry));
    sendJson(res, 429, {
      error: `وصلت لحد ${cfg.max} طلب ${kind === 'generate' ? 'توليد' : kind === 'upload' ? 'رفع' : 'تحسين'} في الساعة. جرّب بعد ${retry} ثانية.`,
      code: 'rate_limited',
      retryAfter: retry,
    });
    return false;
  }
  hits.push(now);
  rateBuckets.set(key, hits);
  return true;
}

const SUPABASE_FREE_BYTES = 1024 * 1024 * 1024; // 1 GB — من صفحة أسعار Supabase نفسها

// ─────────────── قدرات الموديلات: اللي الواجهة بتعرضه واللي السيرفر بيقبله ───────────────
const DEFAULT_PARAMS = {
  modes: [],
  referenceImage: false,
  firstFrame: false,
  lastFrame: false,
  negativePrompt: false,
  duration: null,
  resolutions: [],
  aspectRatios: [],
  frameRates: [],
  audio: false,
  cameraPresets: [],
  stylePresets: [],
  count: { min: 1, max: 1 },
  promptMax: 2000,
};

const AVAILABILITY = {
  usable: { ar: 'شغّال دلوقتي', en: 'Usable now' },
  free_mode_blocked: { ar: 'ممنوع في FREE MODE', en: 'Blocked by FREE MODE' },
  needs_key: { ar: 'محتاج مفتاح', en: 'Needs a key' },
  no_gpu: { ar: 'محتاج GPU', en: 'Needs a GPU' },
  needs_verification: { ar: 'محتاج تحقق', en: 'Needs verification' },
  not_installable: { ar: 'مش قابل للتشغيل هنا', en: 'Not installable here' },
  disabled_by_admin: { ar: 'مقفول من المشرف', en: 'Turned off by admin' },
};

function studioParams(reg) {
  const raw = (reg && reg.params) || {};
  const p = Object.assign({}, DEFAULT_PARAMS, raw);
  p.count = Object.assign({ min: 1, max: 1 }, raw.count || {});
  return p;
}

/** ليه الموديل متاح أو مش متاح — من بيانات السجل + حالة التشغيل الفعلية */
function availabilityOf(def, reg, params) {
  if (reg && reg.enabled === false) return 'disabled_by_admin';
  if (reg && reg.status === 'UNAVAILABLE') return 'no_gpu';
  if (reg && reg.status === 'NEEDS_VERIFICATION') return 'needs_verification';
  if (!params.modes || !params.modes.length) return 'not_installable';
  if (def.free) return 'usable';
  if (FREE_MODE) return 'free_mode_blocked';
  if (activeRoute(def)) return 'usable';
  return 'needs_key';
}

function whyNotUsable(def, reg) {
  const why = (reg && reg.why && reg.why.ar) || '';
  const enable = (reg && reg.enable && reg.enable.ar) || '';
  return [`«${def.label}» مش متاح للتشغيل دلوقتي.`, why, enable ? `عشان يشتغل: ${enable}` : ''].filter(Boolean).join(' ');
}

function studioModelList() {
  return VIDEO_MODELS.map((def) => {
    const reg = registryById(def.registryId) || null;
    const params = studioParams(reg);
    const route = activeRoute(def);
    const availability = availabilityOf(def, reg, params);
    return {
      id: def.id,
      label: def.label,
      name: (reg && reg.name) || def.label,
      developer: (reg && reg.developer) || null,
      version: (reg && reg.version) || null,
      registryId: def.registryId || null,
      wired: Boolean(reg),
      status: (reg && reg.status) || null,
      lastVerified: (reg && reg.lastVerified) || null,
      license: (reg && reg.license) || null,
      gpu: (reg && reg.gpu) || null,
      api: (reg && reg.api) || null,
      repo: (reg && reg.repo) || null,
      docs: (reg && reg.docs) || null,
      free: Boolean(def.free),
      availability,
      availabilityLabel: AVAILABILITY[availability],
      why: (reg && reg.why) || { ar: '', en: '' },
      enable: (reg && reg.enable) || { ar: '', en: '' },
      costNote: (reg && reg.costNote) || null,
      limits: (reg && reg.limits) || null,
      configured: def.free ? Boolean(ffmpegBin()) : Boolean(route),
      via: route ? route.label : null,
      keys: modelKeyNames(def),
      params,
    };
  });
}

/** ملف ميديا يتقرا بس لصاحبه أو للمشرف */
function canReadMedia(req, name) {
  if (isAdmin(req)) return true;
  const owner = parseCookies(req)[OWNER_COOKIE] || '';
  const item = gallery.find((g) => g && (
    path.basename(g.url || '') === name ||
    (g.storageKey && g.storageKey === name) ||
    (g.thumbKey && g.thumbKey === name) ||
    path.basename(g.poster || '') === name ||
    path.basename(g.thumb || '') === name
  ));
  if (!item) return true;
  if (!item.owner) return true;
  return item.owner === owner;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(url.pathname);

  try {
    // ---- API ----
    if (pathname === '/api/config' && req.method === 'GET') {
      return sendJson(res, 200, CONFIG_PUBLIC());
    }

    if (pathname === '/api/health' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, uptime: Math.round(process.uptime()), queue: queue.length, running });
    }

    if (pathname === '/api/gallery' && req.method === 'GET') {
      const limit = Math.min(60, Number(url.searchParams.get('limit') || 30));
      const owner = ownerOf(req, res);
      // على الاستضافة المجانية القرص مؤقت: بنستبعد أي عنصر ملفّه اتمسح
      const alive = gallery.filter((g) => {
        if (g.owner && g.owner !== owner && !isAdmin(req)) return false;
        // العناصر المرفوعة على التخزين الدائم بتفضل "حيّة" حتى لو القرص المؤقت اتمسح
        if (g.storageKey && storage.state.durable) return true;
        try { return fs.existsSync(path.join(OUT_DIR, path.basename(g.url))); } catch { return false; }
      });
      return sendJson(res, 200, { items: alive.slice(0, limit) });
    }

    if (pathname.startsWith('/api/gallery/') && req.method === 'DELETE') {
      const id = pathname.split('/').pop();
      const idx = gallery.findIndex((g) => g.id === id);
      if (idx === -1) return sendJson(res, 404, { error: 'not_found' });
      const owner = parseCookies(req)[OWNER_COOKIE] || '';
      const item = gallery[idx];
      if (item.owner && item.owner !== owner && !isAdmin(req)) {
        return sendJson(res, 403, { error: 'الميديا دي مش بتاعتك', code: 'not_owner' });
      }
      gallery.splice(idx, 1);
      saveGallery();
      // الملفات: النسخة المحلية والنسخة الدائمة
      for (const f of [item.url, item.poster, item.thumb]) {
        if (!f) continue;
        const p = safeJoin(OUT_DIR, path.basename(f));
        if (p) fs.unlink(p, () => {});
      }
      const removedKeys = [];
      for (const k of [item.storageKey, item.thumbKey]) {
        if (!k) continue;
        try { await storage.remove(k); removedKeys.push(k); } catch (err) { log('storage delete failed', k, err.message); }
      }
      return sendJson(res, 200, { deleted: id, storageRemoved: removedKeys });
    }

    if (pathname === '/api/settings' && req.method === 'GET') {
      return sendJson(res, 200, settingsStatus());
    }

    if (pathname === '/api/settings' && req.method === 'POST') {
      if (!isLocal(req)) return sendJson(res, 403, { error: 'الإعدادات متاحة من الجهاز نفسه بس (127.0.0.1)' });
      const body = await readBody(req);
      for (const k of SETTING_KEYS) {
        if (!Object.prototype.hasOwnProperty.call(body, k)) continue;
        const v = String(body[k] || '').trim().slice(0, 400);
        if (v) settings[k] = v; else delete settings[k];
      }
      fs.writeFile(SETTINGS_FILE, JSON.stringify(settings, null, 1), () => {});
      applySettings();
      log('settings updated →', Object.keys(settings).join(',') || 'all cleared');
      return sendJson(res, 200, Object.assign({ ok: true }, settingsStatus()));
    }

    // ---- رفع صورة مرجعية (binary body، من غير مكتبات) ----
    if (pathname === '/api/upload' && req.method === 'POST') {
      if (!rateLimit('upload', req, res)) return;
      // رفع المشرف = مرجع مشترك: العنصر بيتخزن من غير مالك عشان يفضل مقروء لأي حد
      const adminUpload = isAdmin(req);
      const uploadOwner = adminUpload ? null : ownerOf(req, res);
      let buf;
      try {
        buf = await readBinary(req, MAX_UPLOAD_BYTES);
      } catch (err) {
        if (err && err.code === 'too_large') {
          return sendJson(res, 413, {
            error: `الصورة أكبر من ${Math.round(MAX_UPLOAD_BYTES / 1048576)} ميجا. اختار صورة أصغر وحاول تاني.`,
          });
        }
        return sendJson(res, 400, { error: 'مقدرناش نقرا الملف — جرّب تاني' });
      }
      if (!buf || !buf.length) return sendJson(res, 400, { error: 'مفيش صورة في الطلب' });

      const kind = sniffImage(buf);
      if (!kind) {
        return sendJson(res, 415, { error: 'نوع الصورة مش مدعوم. المسموح: JPG أو PNG أو WebP' });
      }
      const size = imageSize(buf);
      if (!size || !size.width || !size.height) {
        return sendJson(res, 400, { error: 'الملف مش صورة سليمة — جرّب صورة تانية' });
      }
      if (size.width < 64 || size.height < 64) {
        return sendJson(res, 400, { error: `الصورة صغيرة أوي (${size.width}×${size.height}) — الحد الأدنى 64×64`, code: 'too_small' });
      }
      if (size.width > 8192 || size.height > 8192) {
        return sendJson(res, 400, { error: `أقصى ضلع مسموح 8192 بكسل (صورتك ${size.width}×${size.height})`, code: 'too_large_dims' });
      }
      if (size.width * size.height > 40000000) {
        return sendJson(res, 400, { error: 'عدد بكسل الصورة أكبر من الحد المسموح (40 ميجابكسل)', code: 'too_many_pixels' });
      }

      const name = `upl_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}.${kind.ext}`;
      await fs.promises.writeFile(path.join(OUT_DIR, name), buf);
      const item = {
        id: uid('img_'),
        type: 'image',
        kind: 'upload',
        url: `/generated/${name}`,
        poster: null,
        prompt: 'صورة مرفوعة',
        model: 'upload',
        provider: 'upload',
        width: size.width,
        height: size.height,
        duration: null,
        seed: null,
        bytes: buf.length,
        createdAt: nowIso(),
        uploaded: true,
        owner: uploadOwner,
        reference: adminUpload,
      };
      if (storage.state.durable) {
        const stored = await persistLocalFile(name, kind.mime);
        if (stored.storageKey) { item.storageKey = stored.storageKey; item.url = stored.url; item.storedOn = stored.storedOn; }
      }
      gallery.unshift(item);
      gallery = gallery.slice(0, 200);
      saveGallery();
      log('uploaded', name, `${size.width}x${size.height}`, buf.length, 'bytes');
      return sendJson(res, 201, { image: item });
    }

    // ── موديلات الاستوديو بقدراتها (اللي الواجهة بتبني منها الكنترولز) ──
    if (pathname === '/api/models' && req.method === 'GET') {
      return sendJson(res, 200, {
        freeMode: FREE_MODE,
        updatedAt: registry.updatedAt,
        statusVocabulary: registry.statusVocabulary,
        statusMeaning: registry.statusMeaning || {},
        availability: AVAILABILITY,
        presets: enhanceLib.listPresets(),
        aspects: Object.keys(ASPECTS),
        models: studioModelList(),
      });
    }

    if (pathname === '/api/presets' && req.method === 'GET') {
      return sendJson(res, 200, { updatedAt: enhanceLib.PRESETS.updatedAt || null, presets: enhanceLib.listPresets() });
    }

    // تحسين البرومبت — قواعد محلية، بدون أي API خارجي
    if (pathname === '/api/enhance' && req.method === 'POST') {
      if (!rateLimit('enhance', req, res)) return;
      const body = await readBody(req);
      const out = enhanceLib.enhance(String(body.prompt || ''), String(body.preset || ''), {
        video: body.mode !== 'image',
      });
      return sendJson(res, 200, out);
    }

    // ── سجل الموديلات ──
    if (pathname === '/api/registry' && req.method === 'GET') {
      const models = registry.models.map((m) => {
        const def = VIDEO_MODELS.find((v) => v.registryId === m.id);
        const configured = def ? Boolean(activeRoute(def)) : false;
        const available = Boolean(m.free) || (configured && !FREE_MODE);
        return Object.assign({}, m, {
          wired: Boolean(def),
          providerConfigured: configured,
          available,
          blockedReason: available
            ? null
            : m.status === 'UNAVAILABLE'
              ? 'unavailable (needs a GPU this host does not have)'
              : m.status === 'NEEDS_VERIFICATION'
                ? 'needs verification before it can be offered'
                : FREE_MODE
                  ? 'FREE MODE'
                  : configured
                    ? null
                    : m.requiresKey || 'not configured',
        });
      });
      return sendJson(res, 200, {
        schema: registry.schema,
        updatedAt: registry.updatedAt,
        statusVocabulary: registry.statusVocabulary,
        freeMode: FREE_MODE,
        storage: storageInfo(),
        models,
      });
    }

    if (pathname === '/api/registry' && req.method === 'POST') {
      if (!ADMIN_TOKEN) return sendJson(res, 503, { error: 'admin مش متظبط: ضيف ADMIN_TOKEN في env الأول' });
      if (String(req.headers['x-admin-token'] || '') !== ADMIN_TOKEN) return sendJson(res, 403, { error: 'توكن الإدارة غلط' });
      const body = await readBody(req, 1024 * 32);
      const id = String(body.id || '');
      const patch = body.patch || {};
      if (!registryById(id)) return sendJson(res, 404, { error: 'موديل مش موجود في السجل' });
      const allowed = ['status', 'lastVerified', 'limits', 'costNote', 'name', 'resolutions', 'duration'];
      const clean = {};
      for (const k of allowed) if (patch[k] !== undefined) clean[k] = patch[k];
      if (clean.status && registry.statusVocabulary.length && !registry.statusVocabulary.includes(clean.status)) {
        return sendJson(res, 400, { error: `حالة غير معروفة: ${clean.status}`, allowed: registry.statusVocabulary });
      }
      const over = loadJson(REGISTRY_OVERRIDE, { models: {} });
      over.models = over.models || {};
      over.models[id] = Object.assign({}, over.models[id] || {}, clean);
      over.updatedAt = nowIso();
      await saveOverride(over);
      registry = loadRegistry();
      return sendJson(res, 200, { ok: true, model: registryById(id) });
    }

    // ── الاتصالات: مفاتيح المزوّدين (سيرفر فقط، مشرف فقط) ──
    if (pathname === '/api/connections' && req.method === 'GET') {
      if (!requireAdmin(req, res)) return;
      return sendJson(res, 200, { adminConfigured: Boolean(ADMIN_TOKEN), providers: keys.status() });
    }

    if (pathname === '/api/connections/test' && req.method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const body = await readBody(req);
      const result = await keys.test(String(body.provider || ''));
      log('connection test', result.provider, result.ok ? 'ok' : 'failed');
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/connections' && req.method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const body = await readBody(req);
      try {
        const p = await keys.setKey(String(body.provider || ''), body.key);
        log('key stored', p.id, p.fingerprint);
        return sendJson(res, 200, { ok: true, provider: p });
      } catch (err) {
        return sendJson(res, 400, { error: err.message, code: err.code || 'error' });
      }
    }

    if (pathname.startsWith('/api/connections/') && req.method === 'DELETE') {
      if (!requireAdmin(req, res)) return;
      const id = pathname.split('/').pop();
      try {
        await keys.removeKey(id);
        log('key removed', id);
        return sendJson(res, 200, { ok: true, removed: id });
      } catch (err) {
        return sendJson(res, 400, { error: err.message, code: err.code || 'error' });
      }
    }

    // ── الاستخدام والحصص ──
    if (pathname === '/api/usage' && req.method === 'GET') {
      const snap = usage.snapshot();
      const bytes = gallery.reduce((sum, g) => sum + (Number(g.bytes) || 0), 0);
      const prices = {};
      for (const def of VIDEO_MODELS) {
        const reg = registryById(def.registryId);
        if (!reg || def.free) continue;
        prices[def.id] = {
          note: reg.costNote || null,
          lastVerified: reg.lastVerified || null,
          resolutions: (reg.params && reg.params.resolutions) || reg.resolutions || [],
        };
      }
      return sendJson(res, 200, {
        freeMode: FREE_MODE,
        usage: snap,
        queue: { waiting: queue.length, running },
        limits: {
          generatePerHour: RATE_LIMITS.generate.max,
          uploadPerHour: RATE_LIMITS.upload.max,
          enhancePerHour: RATE_LIMITS.enhance.max,
          imageIntervalSeconds: ENV.pollinationsToken ? 0 : Math.round(FREE_IMAGE_INTERVAL_MS / 1000),
        },
        storage: {
          driver: storage.state.driver,
          durable: storage.state.durable,
          healthy: storage.state.healthy,
          bucket: storage.state.bucket,
          bytes,
          items: gallery.length,
          quotaBytes: SUPABASE_FREE_BYTES,
          quotaSource: 'https://supabase.com/pricing',
        },
        prices,
      });
    }

    // ── المشرف ──
    if (pathname === '/api/admin/login' && req.method === 'POST') {
      if (!ADMIN_TOKEN) return sendJson(res, 503, { error: 'لوحة المشرف مش متظبطة: ضيف ADMIN_TOKEN في متغيرات البيئة', code: 'admin_not_configured' });
      const body = await readBody(req);
      const given = String(body.token || '');
      const ok = given.length === ADMIN_TOKEN.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(ADMIN_TOKEN));
      if (!ok) return sendJson(res, 403, { error: 'كلمة المرور غلط', code: 'bad_password' });
      res.setHeader('Set-Cookie', `${ADMIN_COOKIE}=${adminCookieValue()}; Path=/; Max-Age=43200; HttpOnly; SameSite=Lax`);
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/admin/logout' && req.method === 'POST') {
      res.setHeader('Set-Cookie', `${ADMIN_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`);
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/admin/state' && req.method === 'GET') {
      if (!requireAdmin(req, res)) return;
      const recent = [...jobs.values()].slice(-60).reverse().map((j) => {
        const p = publicJob(j);
        return { id: p.id, model: p.model, modelId: p.modelId, state: p.state, status: p.status, createdAt: p.createdAt, finishedAt: p.finishedAt, error: p.error, settings: p.settings };
      });
      return sendJson(res, 200, {
        freeMode: FREE_MODE,
        adminConfigured: Boolean(ADMIN_TOKEN),
        models: studioModelList().map((m) => {
          const reg = registryById(m.registryId);
          return {
            id: m.id,
            name: m.name,
            status: m.status,
            lastVerified: m.lastVerified,
            enabled: !(reg && reg.enabled === false),
            availability: m.availability,
            availabilityLabel: m.availabilityLabel,
            why: m.why,
            params: m.params,
          };
        }),
        providers: keys.status(),
        jobs: recent,
        usage: usage.snapshot(),
        storage: storageInfo(),
        queue: { waiting: queue.length, running },
        limits: RATE_LIMITS,
      });
    }

    if (pathname === '/api/admin/model' && req.method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const body = await readBody(req);
      const id = String(body.id || '');
      if (!registryById(id)) return sendJson(res, 404, { error: 'موديل مش موجود في السجل' });
      const over = loadJson(REGISTRY_OVERRIDE, { models: {} });
      over.models = over.models || {};
      over.models[id] = Object.assign({}, over.models[id] || {}, { enabled: Boolean(body.enabled) });
      over.updatedAt = nowIso();
      await saveOverride(over);
      registry = loadRegistry();
      log('model toggle', id, body.enabled ? 'on' : 'off');
      return sendJson(res, 200, { ok: true, model: registryById(id) });
    }

    if (pathname === '/api/admin/verify' && req.method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const body = await readBody(req);
      const id = String(body.id || '');
      if (!registryById(id)) return sendJson(res, 404, { error: 'موديل مش موجود في السجل' });
      const over = loadJson(REGISTRY_OVERRIDE, { models: {} });
      over.models = over.models || {};
      const patch = { lastVerified: nowIso().slice(0, 10) };
      if (body.status && registry.statusVocabulary.includes(body.status)) patch.status = body.status;
      over.models[id] = Object.assign({}, over.models[id] || {}, patch);
      over.updatedAt = nowIso();
      await saveOverride(over);
      registry = loadRegistry();
      return sendJson(res, 200, { ok: true, model: registryById(id) });
    }

    // ── المساعدة ──
    if (pathname === '/api/help' && req.method === 'GET') {
      return sendJson(res, 200, {
        freeMode: {
          on: FREE_MODE,
          what: {
            ar: 'FREE MODE شغّال معناها إن أي موديل مدفوع بيتمنع قبل ما يتبعت للمزوّد: السيرفر بيرفض الطلب وبيقول السبب. مفيش تحويل صامت لمزوّد مدفوع، ومفيش مفتاح بيتعرض في المتصفح.',
            en: 'FREE MODE on means every paid model is blocked before it reaches a provider: the server rejects the request and names the reason. There is no silent routing to a paid provider, and no key is exposed to the browser.',
          },
          off: {
            ar: 'لو FREE_MODE=0 اتظبط، الموديلات المدفوعة بتشتغل بس لو مفتاحها موجود — وكل تشغيل بيتخصم من رصيد المزوّد.',
            en: 'With FREE_MODE=0, paid models run only when their key is configured, and every run is charged by the provider.',
          },
        },
        providers: keys.status().map((p) => ({ id: p.id, label: p.label, env: p.env, extraEnv: p.extraEnv, usedBy: p.usedBy, note: p.note })),
        limits: {
          generatePerHour: RATE_LIMITS.generate.max,
          uploadPerHour: RATE_LIMITS.upload.max,
          enhancePerHour: RATE_LIMITS.enhance.max,
          queueCap: 12,
        },
        upload: { maxMB: Math.round(MAX_UPLOAD_BYTES / 1048576), types: UPLOAD_TYPES, maxEdge: 8192, maxPixels: 40000000 },
      });
    }

    if (pathname.startsWith('/api/jobs/') && req.method === 'DELETE') {
      const id = pathname.split('/').pop();
      const job = jobs.get(id);
      if (!job) return sendJson(res, 404, { error: 'not_found' });
      if (job.state === 'queued') {
        const i = queue.indexOf(job);
        if (i !== -1) queue.splice(i, 1);
        job.status = 'error';
        job.state = 'cancelled';
        job.error = { code: 'cancelled', message: 'المهمة اتلغت قبل ما تبدأ' };
        job.finishedAt = nowIso();
        return sendJson(res, 200, { job: publicJob(job) });
      }
      return sendJson(res, 409, { error: 'المهمة بدأت خلاص — مش ممكن تتلغي' });
    }

    // أسعار كل جودة من WaveSpeed نفسه — بنسأل على نفس المسار اللي هيتنفّذ
    // (image-to-video لو فيه صورة مرفوعة، وإلا text-to-video) عشان السعر يطابق الفاتورة
    if (pathname === '/api/pricing' && req.method === 'GET') {
      const id = String(url.searchParams.get('model') || '');
      const def = modelById(id);
      if (!def || !def.wavespeed) return sendJson(res, 400, { error: 'الموديل ده مش على WaveSpeed' });
      const duration = Math.max(1, Math.min(30, Number(url.searchParams.get('duration') || 5)));
      const imageUrl = String(url.searchParams.get('image') || '').trim();
      const withImage = Boolean(imageUrl);
      const modelId = (withImage ? def.wavespeed.i2v : def.wavespeed.t2v) || def.wavespeed.t2v;
      const resolutions = def.resolutions || [];
      if (!wavespeedKey()) {
        return sendJson(res, 200, {
          model: id,
          modelId,
          configured: false,
          withImage,
          duration,
          options: resolutions.map((r) => ({ resolution: r })),
        });
      }
      const cacheKey = `${modelId}|${duration}|${withImage ? imageUrl : ''}`;
      const hit = priceCache.get(cacheKey);
      if (hit && Date.now() - hit.at < 10 * 60 * 1000) return sendJson(res, 200, hit.data);
      const options = [];
      for (const resolution of resolutions) {
        const input = { resolution, duration, prompt: 'a scene' };
        if (withImage) input.image = imageUrl;
        const q = await wavespeedQuote(modelId, input);
        options.push({
          resolution,
          price: q ? q.price : null,
          discountedPrice: q ? q.discounted_price : null,
          discountRate: q ? q.discount_rate : null,
          currency: q ? q.currency : null,
        });
      }
      const payload = {
        model: id,
        modelId,
        configured: true,
        withImage,
        duration,
        options,
        fetchedAt: nowIso(),
        source: 'wavespeed-pricing-api',
      };
      priceCache.set(cacheKey, { at: Date.now(), data: payload });
      return sendJson(res, 200, payload);
    }

    if (pathname === '/api/generate' && req.method === 'POST') {
      if (!rateLimit('generate', req, res)) return;
      if (queue.length >= 12) {
        res.setHeader('Retry-After', '120');
        return sendJson(res, 429, { error: 'الطابور مليان (12 مهمة في الانتظار). جرّب بعد شوية.', code: 'queue_full' });
      }
      const jobOwner = ownerOf(req, res);
      const body = await readBody(req);
      const isStill = body.type === 'image';
      let prompt = String(body.prompt || '').trim();
      const negativePrompt = String(body.negativePrompt || '').trim().slice(0, 800);
      if (prompt.length > 2000) return sendJson(res, 400, { error: 'البرومبت طويل جدًا (2000 حرف كحد أقصى)', code: 'prompt_long' });

      // صورة مرجعية / أول فريم (جاية من /api/upload)
      let sourceImage = null;
      const sourceId = body.sourceId ? String(body.sourceId).slice(0, 80) : '';
      if (sourceId) {
        const src = gallery.find((g) => g.id === sourceId);
        if (!src) return sendJson(res, 404, { error: 'الصورة المرفوعة مش موجودة — ارفعها تاني', code: 'source_missing' });
        const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
        const host = req.headers.host || `localhost:${PORT}`;
        sourceImage = {
          id: src.id,
          url: src.url,
          publicUrl: `${proto}://${host}${src.url}`,
          width: src.width || null,
          height: src.height || null,
        };
      }

      if (storage.state.durable && storage.state.healthy === false) {
        return sendJson(res, 503, {
          error: 'التخزين الدائم مش متاح دلوقتي، فمش هنسجّل الملف في مكان بيتمسح. ' + (storage.state.error || ''),
          code: 'storage_unavailable',
          hint: 'راجع إعدادات التخزين في متغيرات البيئة.',
        });
      }

      // ── صورة من نص (المزوّد المجاني) ──
      if (isStill) {
        if (prompt.length < 3) return sendJson(res, 400, { error: 'البرومبت قصير جدًا', code: 'prompt_short' });
        const aspect = ASPECTS[body.aspect] ? body.aspect : '1:1';
        const job = createJob({
          type: 'image',
          kind: 'image',
          prompt,
          aspect,
          width: ASPECTS[aspect].w,
          height: ASPECTS[aspect].h,
          model: body.model ? String(body.model).slice(0, 120) : null,
          seed: Number.isFinite(Number(body.seed)) && Number(body.seed) > 0 ? Math.floor(Number(body.seed)) : null,
          count: 1,
          countIndex: 0,
          owner: jobOwner,
        });
        enqueue(job);
        return sendJson(res, 202, { jobs: [publicJob(job)], batchId: job.id });
      }

      // ── فيديو: كل باراميتر بيتحقق من قدرات الموديل المسجّلة، مش من تخمين ──
      const modelId = String(body.provider || 'motion').slice(0, 40);
      const def = modelById(modelId);
      if (!def) {
        return sendJson(res, 400, {
          error: `الموديل «${modelId}» مش في سجل الموديلات، فمش هيتبعت لأي مزوّد.`,
          code: 'unknown_model',
          hint: 'اختار موديل من صفحة «موديلات الفيديو».',
        });
      }
      const reg = registryById(def.registryId);
      const params = studioParams(reg);
      const availability = availabilityOf(def, reg, params);
      if (availability !== 'usable') {
        return sendJson(res, 403, {
          error: whyNotUsable(def, reg),
          code: availability,
          model: def.id,
          registryStatus: reg ? reg.status : null,
        });
      }

      const mode = body.mode === 'image-to-video' || (!body.mode && sourceImage) ? 'image-to-video' : 'text-to-video';
      if (!params.modes.includes(mode)) {
        return sendJson(res, 400, { error: `${def.label} مش بيدعم النمط ده.`, code: 'unsupported_mode', allowed: params.modes });
      }
      if (mode === 'image-to-video' && !sourceImage) {
        return sendJson(res, 400, { error: 'ارفع صورة الأول عشان نمشي على نمط صورة ← فيديو.', code: 'missing_source' });
      }
      if (mode === 'text-to-video' && prompt.length < 3) {
        return sendJson(res, 400, { error: 'البرومبت قصير جدًا', code: 'prompt_short' });
      }
      if (!prompt) prompt = 'subtle natural motion, cinematic camera move';

      const aspect = String(body.aspect || '');
      if (aspect && aspect !== 'auto' && params.aspectRatios.length && !params.aspectRatios.includes(aspect)) {
        return sendJson(res, 400, {
          error: `نسبة الأبعاد «${aspect}» مش مدعومة في ${def.label}. المتاح: ${params.aspectRatios.join(' / ')}`,
          code: 'unsupported_aspect',
          allowed: params.aspectRatios,
        });
      }
      const resolution = String(body.resolution || '');
      if (resolution && params.resolutions.length && !params.resolutions.includes(resolution)) {
        return sendJson(res, 400, {
          error: `الجودة «${resolution}» مش مدعومة في ${def.label}. المتاح: ${params.resolutions.join(' / ')}`,
          code: 'unsupported_resolution',
          allowed: params.resolutions,
        });
      }
      const duration = Number(body.duration) || (params.duration ? params.duration.default : 5);
      if (params.duration && (duration < params.duration.min || duration > params.duration.max)) {
        return sendJson(res, 400, {
          error: `المدة المسموحة في ${def.label}: ${params.duration.min}–${params.duration.max} ثانية`,
          code: 'unsupported_duration',
        });
      }
      const fps = Number(body.fps) || params.frameRates[0] || 30;
      if (body.fps && params.frameRates.length && !params.frameRates.includes(Number(body.fps))) {
        return sendJson(res, 400, { error: `معدل الإطارات «${body.fps}» مش مدعوم. المتاح: ${params.frameRates.join(' / ')}`, code: 'unsupported_fps' });
      }
      if (negativePrompt && !params.negativePrompt) {
        return sendJson(res, 400, { error: `${def.label} مش بيدعم البرومبت السلبي، فمش هبعته.`, code: 'unsupported_negative' });
      }
      if (body.audio && !params.audio) {
        return sendJson(res, 400, { error: `${def.label} مش بيطلّع صوت.`, code: 'unsupported_audio' });
      }
      const camera = String(body.camera || '');
      if (camera && params.cameraPresets.length && !params.cameraPresets.includes(camera)) {
        return sendJson(res, 400, {
          error: `حركة الكاميرا «${camera}» مش مدعومة. المتاح: ${params.cameraPresets.join(' / ')}`,
          code: 'unsupported_camera',
          allowed: params.cameraPresets,
        });
      }
      const style = String(body.style || '');
      if (style && params.stylePresets.length && !params.stylePresets.includes(style)) {
        return sendJson(res, 400, { error: `البريست «${style}» مش متاح للموديل ده.`, code: 'unsupported_style' });
      }
      const count = Math.min(params.count.max, Math.max(params.count.min, Number(body.count) || 1));
      const seed = Number.isFinite(Number(body.seed)) && Number(body.seed) > 0 ? Math.floor(Number(body.seed)) : null;
      const batchId = uid('batch_');

      const created = [];
      for (let i = 0; i < count; i++) {
        created.push(createJob({
          type: 'video',
          kind: 'video',
          provider: def.id,
          model: def.label,
          mode,
          prompt,
          negativePrompt: params.negativePrompt ? negativePrompt : null,
          aspect: aspect || 'auto',
          resolution: resolution || null,
          duration,
          fps,
          camera: camera || null,
          style: style || null,
          audio: Boolean(body.audio && params.audio),
          seed,
          sourceImage,
          sourceId: sourceId || null,
          count,
          countIndex: i,
          batchId,
          owner: jobOwner,
          enhanced: Boolean(body.enhanced),
        }));
      }
      const jobsOut = created.map(publicJob);
      created.forEach(enqueue);
      return sendJson(res, 202, { jobs: jobsOut, batchId });
    }

    if (pathname.startsWith('/api/jobs/') && req.method === 'GET') {
      const id = pathname.split('/').pop();
      const job = jobs.get(id);
      if (!job) return sendJson(res, 404, { error: 'not_found' });
      return sendJson(res, 200, { job: publicJob(job) });
    }

    // ---- media: لينك موقّت للتخزين الدائم، وإلا النسخة المحلية ----
    if (pathname.startsWith('/media/')) {
      const name = path.basename(pathname.replace('/media/', ''));
      if (!/^[A-Za-z0-9._-]+$/.test(name)) { res.writeHead(400); return res.end('Bad path'); }
      if (!canReadMedia(req, name)) { res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Forbidden'); }
      if (storage.state.durable && storage.state.healthy !== false) {
        const signed = await storage.signedUrl(name, 3600).catch(() => null);
        if (signed) { res.writeHead(302, { location: signed, 'cache-control': 'private, max-age=1800' }); return res.end(); }
      }
      return serveFile(res, path.join(OUT_DIR, name), { cache: 'private, max-age=600' });
    }

    // ---- static ----
    if (pathname.startsWith('/generated/')) {
      const p = safeJoin(OUT_DIR, pathname.replace('/generated/', ''));
      if (!p) { res.writeHead(400); return res.end('Bad path'); }
      if (!canReadMedia(req, path.basename(p))) { res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Forbidden'); }
      const dl = url.searchParams.get('download') === '1';
      return serveFile(res, p, { download: dl, cache: 'public, max-age=31536000, immutable' });
    }

    const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const filePath = safeJoin(PUBLIC_DIR, rel);
    if (!filePath) { res.writeHead(400); return res.end('Bad path'); }
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      return serveFile(res, filePath, { cache: rel === 'index.html' ? 'no-cache' : 'public, max-age=3600' });
    }
    // SPA fallback
    return serveFile(res, path.join(PUBLIC_DIR, 'index.html'), { cache: 'no-cache' });
  } catch (err) {
    log('http error', err && err.message);
    if (!res.headersSent) sendJson(res, 500, { error: 'server_error', message: String(err && err.message) });
    else res.end();
  }
});

async function restoreGalleryIndex() {
  if (!storage.state.durable) return;
  try {
    const signed = await storage.signedUrl(GALLERY_KEY, 600);
    if (!signed) return;
    const res = await fetch(signed);
    if (!res.ok) return;
    const remote = await res.json();
    if (!Array.isArray(remote) || !remote.length) return;
    const seen = new Set(gallery.map((g) => g.id));
    const merged = gallery.concat(remote.filter((g) => g && g.id && !seen.has(g.id)));
    merged.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    gallery = merged.slice(0, 200);
    fs.writeFileSync(GALLERY_FILE, JSON.stringify(gallery, null, 2));
    log('gallery index restored from durable storage:', gallery.length, 'items');
  } catch (err) {
    log('gallery restore failed', err.message);
  }
}

server.listen(PORT, HOST, () => {
  log(`You Scene → http://localhost:${PORT}`);
  log(`images: pollinations (free, no key)${ENV.pollinationsToken ? ' [token]' : ` · ${Math.round(FREE_IMAGE_INTERVAL_MS / 1000)}s between images`}`);
  log(`video providers: replicate=${Boolean(ENV.replicateToken)} fal=${Boolean(ENV.falKey)} local-ffmpeg=${Boolean(ffmpegBin())}`);
  log(`storage: driver=${storage.state.driver} bucket=${storage.state.bucket || '-'}`);
  if (storage.state.durable) {
    restoreGalleryIndex();
    loadDurableOverride().then(() => { registry = loadRegistry(); log('registry override loaded from durable storage'); }).catch(() => {});
    keys.load().catch(() => {});
    usage.load().catch(() => {});
    storage.check().then((st) => {
      if (st.healthy) log('storage: دائم وشغّال ✓');
      else log('storage: مش متاح ✗', st.error || '');
    });
    // فحص دوري كل 10 دقايق، عشان الموقع يبان مكسور بوضوح لو المخزن وقع
    setInterval(() => storage.check().catch(() => {}), 10 * 60 * 1000).unref();
  }
});

process.on('SIGINT', () => { log('bye'); process.exit(0); });
process.on('SIGTERM', () => { log('bye'); process.exit(0); });
