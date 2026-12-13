'use strict';
/**
 * مفاتيح المزوّدين — سيرفر فقط.
 * الأولوية دايمًا لمتغيرات البيئة؛ ولو مش موجودة، مفتاح يتضاف من صفحة الاتصالات
 * بيتحفظ على التخزين الخاص (بكت مش عام) ومش بيتبعت للمتصفح ولا بيتكتب في أي لوج.
 */
const crypto = require('crypto');
const storage = require('./storage');

const STORE_KEY = '_secrets/keys.json';

const PROVIDERS = [
  {
    id: 'wavespeed',
    label: 'WaveSpeed',
    env: ['WAVESPEED_API_KEY'],
    usedBy: ['minimax-h3', 'kling-4', 'seedance-2-5'],
    note: { ar: 'بيمشي MiniMax H3 وKling 4.0 وSeedance 2.5. الاختبار بيستخدم واجهة الأسعار (مجانية).', en: 'Carries MiniMax H3, Kling 4.0 and Seedance 2.5. The test uses their pricing endpoint (free).' },
  },
  {
    id: 'replicate',
    label: 'Replicate',
    env: ['REPLICATE_API_TOKEN'],
    extraEnv: ['REPLICATE_VIDEO_MODEL', 'REPLICATE_IMAGE_FIELD'],
    usedBy: ['replicate-generic'],
    note: { ar: 'الاختبار بيقرا بيانات الحساب بس — من غير أي توليد أو خصم.', en: 'The test only reads the account — no generation, no charge.' },
  },
  {
    id: 'fal',
    label: 'fal.ai',
    env: ['FAL_KEY'],
    extraEnv: ['FAL_VIDEO_MODEL'],
    usedBy: ['ltx-2'],
    note: { ar: 'مفيش اختبار آمن من غير تشغيل مدفوع، فمش بنعمل واحد.', en: 'There is no safe test without a paid run, so we do not run one.' },
  },
  {
    id: 'huggingface',
    label: 'Hugging Face (صور)',
    env: ['HF_TOKEN'],
    extraEnv: ['HF_IMAGE_MODEL'],
    usedBy: [],
    note: { ar: 'اختياري لصور أعلى جودة. الاختبار بيقرا بيانات الحساب.', en: 'Optional for better images. The test reads the account.' },
  },
  {
    id: 'pollinations',
    label: 'Pollinations (صور مجانية)',
    env: ['POLLINATIONS_TOKEN'],
    usedBy: [],
    note: { ar: 'مجاني بدون مفتاح. التوكن بيرفع حد الصور المتتالية بس.', en: 'Free without a key. A token only lifts the image rate limit.' },
  },
];

let store = {};
let loaded = false;

function fingerprint(v) {
  if (!v) return null;
  return 'sha256:' + crypto.createHash('sha256').update(String(v)).digest('hex').slice(0, 10);
}

async function load() {
  if (loaded || !storage.state.durable) return;
  try {
    const signed = await storage.signedUrl(STORE_KEY, 60);
    if (!signed) { loaded = true; return; }
    const r = await fetch(signed);
    if (r.ok) {
      const j = await r.json();
      if (j && typeof j === 'object') store = j;
    }
  } catch { /* مخزن مش متاح: نكمل بالبيئة بس */ }
  loaded = true;
}

async function save() {
  if (!storage.state.durable) throw Object.assign(new Error('التخزين الدائم مش متظبط، فمش ممكن نحفظ مفتاح'), { code: 'no_durable' });
  await storage.put(STORE_KEY, Buffer.from(JSON.stringify(store)), 'application/json');
}

/** قيمة المفتاح للمزوّد: البيئة الأول، وبعدها المخزن السري */
function valueFor(id) {
  const p = PROVIDERS.find((x) => x.id === id);
  if (!p) return '';
  for (const e of p.env) if (process.env[e]) return process.env[e];
  if (store[id] && store[id].value) return store[id].value;
  return '';
}

function status() {
  return PROVIDERS.map((p) => {
    const envVar = p.env.find((e) => process.env[e]) || null;
    const stored = Boolean(store[p.id] && store[p.id].value);
    const v = envVar ? process.env[envVar] : stored ? store[p.id].value : '';
    return {
      id: p.id,
      label: p.label,
      env: p.env,
      extraEnv: p.extraEnv || [],
      usedBy: p.usedBy,
      note: p.note,
      configured: Boolean(v),
      source: envVar ? 'env' : stored ? 'store' : null,
      sourceVar: envVar,
      fingerprint: fingerprint(v),
      addedAt: stored ? store[p.id].addedAt || null : null,
      testable: p.id !== 'fal',
      removable: stored && !envVar,
    };
  });
}

async function setKey(id, value) {
  const p = PROVIDERS.find((x) => x.id === id);
  if (!p) throw Object.assign(new Error('مزوّد غير معروف'), { code: 'unknown_provider' });
  const v = String(value || '').trim();
  if (v.length < 12 || v.length > 400) throw Object.assign(new Error('طول المفتاح مش منطقي'), { code: 'bad_key' });
  store[id] = { value: v, addedAt: new Date().toISOString() };
  await save();
  return status().find((s) => s.id === id);
}

async function removeKey(id) {
  const p = PROVIDERS.find((x) => x.id === id);
  if (!p) throw Object.assign(new Error('مزوّد غير معروف'), { code: 'unknown_provider' });
  const envVar = p.env.find((e) => process.env[e]);
  if (envVar) throw Object.assign(new Error(`المفتاح جاي من متغير البيئة ${envVar} — شيله من إعدادات السيرفر`), { code: 'from_env' });
  delete store[id];
  await save();
  return true;
}

/** اختبار اتصال حقيقي — كل اختبار نداء فعلي للمزوّد، ومفيش أي توليد مدفوع */
async function test(id) {
  const key = valueFor(id);
  const started = Date.now();
  const out = (ok, message, extra) => Object.assign({ provider: id, ok, message, ms: Date.now() - started, testedAt: new Date().toISOString() }, extra || {});
  if (!key && id !== 'pollinations') return out(false, 'مفيش مفتاح متظبط للمزوّد ده', { code: 'no_key' });
  try {
    if (id === 'wavespeed') {
      const r = await fetch('https://api.wavespeed.ai/api/v3/model/price', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model_id: 'wavespeed-ai/minimax-h3/text-to-video', input: { prompt: 'a scene', resolution: '480p', duration: 5 } }),
        signal: AbortSignal.timeout(20000),
      });
      const text = await r.text();
      if (r.status === 401 || r.status === 403) return out(false, `المفتاح مرفوض (${r.status})`, { status: r.status });
      if (!r.ok) return out(false, `المزوّد رجّع ${r.status}: ${text.slice(0, 120)}`, { status: r.status });
      let price = null;
      try {
        const j = JSON.parse(text);
        const d = (j && j.data) || j || {};
        price = d.discounted_price != null ? d.discounted_price : d.price != null ? d.price : null;
      } catch { /* مش JSON */ }
      if (price == null) return out(false, 'المفتاح اتقبل بس واجهة الأسعار مردّتش سعر — راجع الرصيد', { status: r.status });
      return out(true, `المفتاح شغّال — سعر 480p لـ5 ثواني: $${price}`, { status: r.status, price });
    }
    if (id === 'replicate') {
      const r = await fetch('https://api.replicate.com/v1/account', { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20000) });
      if (r.status === 401) return out(false, 'التوكن مرفوض (401)', { status: 401 });
      if (!r.ok) return out(false, `Replicate رجّع ${r.status}`, { status: r.status });
      const j = await r.json().catch(() => ({}));
      return out(true, `التوكن شغّال${j.username ? ' — الحساب: ' + j.username : ''}`, { status: r.status });
    }
    if (id === 'huggingface') {
      const r = await fetch('https://huggingface.co/api/whoami-v2', { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20000) });
      if (r.status === 401) return out(false, 'التوكن مرفوض (401)', { status: 401 });
      if (!r.ok) return out(false, `Hugging Face رجّع ${r.status}`, { status: r.status });
      const j = await r.json().catch(() => ({}));
      return out(true, `التوكن شغّال${j.name ? ' — ' + j.name : ''}`, { status: r.status });
    }
    if (id === 'pollinations') {
      const r = await fetch('https://image.pollinations.ai/models', { signal: AbortSignal.timeout(20000) });
      if (!r.ok) return out(false, `Pollinations رجّع ${r.status}`, { status: r.status });
      const j = await r.json().catch(() => []);
      return out(true, `الخدمة شغّالة — ${Array.isArray(j) ? j.length : 0} موديل صورة متاح`, { status: r.status });
    }
    return out(false, 'مفيش اختبار آمن للمزوّد ده من غير تشغيل مدفوع', { code: 'no_safe_test' });
  } catch (err) {
    return out(false, `النداء فشل: ${err.message}`, { code: 'network' });
  }
}

module.exports = { PROVIDERS, status, setKey, removeKey, test, load, valueFor };
