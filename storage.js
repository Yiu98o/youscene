'use strict';
// طبقة تخزين واحدة تشتغل مع أي مخزن متوافق مع S3 (Cloudflare R2 / Supabase Storage / غيرهم).
// المفاتيح بتتقري من متغيرات البيئة بس — مفيش أي سر في الكود ولا في الريبو.
const crypto = require('crypto');

const ENV = {
  driver: String(process.env.STORAGE_DRIVER || 'disk').toLowerCase(), // disk | s3 | supabase
  supabaseUrl: (process.env.SUPABASE_URL || '').replace(/\/+$/, ''),
  supabaseKey: process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_KEY || '',
  supabaseBucket: process.env.SUPABASE_BUCKET || '',
  endpoint: (process.env.S3_ENDPOINT || '').replace(/\/+$/, ''),
  region: process.env.S3_REGION || 'auto',
  bucket: process.env.S3_BUCKET || '',
  accessKey: process.env.S3_ACCESS_KEY_ID || '',
  secretKey: process.env.S3_SECRET_ACCESS_KEY || '',
  publicBase: (process.env.S3_PUBLIC_BASE || '').replace(/\/+$/, ''),
};

const MODE = ENV.driver === 's3' ? 's3' : ENV.driver === 'supabase' ? 'supabase' : 'disk';

const state = {
  driver: MODE,
  durable: MODE !== 'disk',
  bucket: MODE === 'supabase' ? (ENV.supabaseBucket || null) : (ENV.bucket || null),
  endpoint: ENV.endpoint || null,
  healthy: null, // null = لسه متفحصش
  error: null,
  lastCheck: null,
  uploaded: 0,
};

function configured() {
  return Boolean(ENV.endpoint && ENV.bucket && ENV.accessKey && ENV.secretKey);
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmac(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

// RFC3986 لكل جزء من المسار
function uriEncode(str) {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

function signedHeaders({ method, key, body, contentType }) {
  const url = new URL(ENV.endpoint);
  const canonicalUri = url.pathname.replace(/\/+$/, '') + '/' + ENV.bucket + (key ? '/' + String(key).split('/').map(uriEncode).join('/') : '');
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(body || '');

  const headers = {
    host: url.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (contentType) headers['content-type'] = contentType;

  const names = Object.keys(headers).sort();
  const canonicalHeaders = names.map((n) => `${n}:${String(headers[n]).trim()}\n`).join('');
  const signedHeaderList = names.join(';');
  const canonicalRequest = [method, canonicalUri, '', canonicalHeaders, signedHeaderList, payloadHash].join('\n');
  const scope = `${dateStamp}/${ENV.region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
  const kDate = hmac('AWS4' + ENV.secretKey, dateStamp);
  const kRegion = hmac(kDate, ENV.region);
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const out = { ...headers };
  out.authorization = `AWS4-HMAC-SHA256 Credential=${ENV.accessKey}/${scope}, SignedHeaders=${signedHeaderList}, Signature=${signature}`;
  return { url: `${ENV.endpoint}${canonicalUri}`, headers: out };
}

async function check() {
  if (state.driver === 'supabase') {
    if (!ENV.supabaseUrl || !ENV.supabaseKey || !ENV.supabaseBucket) {
      state.healthy = false;
      state.error = 'إعدادات التخزين الدائم ناقصة: SUPABASE_URL / SUPABASE_SECRET_KEY / SUPABASE_BUCKET';
      state.lastCheck = new Date().toISOString();
      return state;
    }
    try {
      const res = await fetch(`${ENV.supabaseUrl}/storage/v1/bucket/${ENV.supabaseBucket}`, {
        headers: { authorization: `Bearer ${ENV.supabaseKey}` },
      });
      if (res.ok) { state.healthy = true; state.error = null; }
      else {
        state.healthy = false;
        state.error = `البكت مش متاح (${res.status}) — راجع المفتاح والاسم`;
      }
    } catch (err) {
      state.healthy = false;
      state.error = `مش قادر أوصل للتخزين: ${err.message}`;
    }
    state.lastCheck = new Date().toISOString();
    return state;
  }
  if (state.driver !== 's3') {
    state.healthy = null;
    state.error = null;
    return state;
  }
  if (!configured()) {
    state.healthy = false;
    state.error = 'إعدادات التخزين الدائم ناقصة: S3_ENDPOINT / S3_BUCKET / S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY';
    state.lastCheck = new Date().toISOString();
    return state;
  }
  try {
    const req = signedHeaders({ method: 'HEAD', key: '' });
    const res = await fetch(req.url, { method: 'HEAD', headers: req.headers });
    if (res.status === 200 || res.status === 204) {
      state.healthy = true;
      state.error = null;
    } else {
      state.healthy = false;
      state.error = `المخزن رجّع ${res.status} — البكت مش متاح أو الصلاحيات غلط`;
    }
  } catch (err) {
    state.healthy = false;
    state.error = `مش قادر أوصل للمخزن: ${err.message}`;
  }
  state.lastCheck = new Date().toISOString();
  return state;
}

async function put(key, buffer, contentType) {
  if (state.driver === 'supabase') {
    const res = await fetch(`${ENV.supabaseUrl}/storage/v1/object/${ENV.supabaseBucket}/${key}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${ENV.supabaseKey}`,
        'content-type': contentType || 'application/octet-stream',
        'x-upsert': 'true',
      },
      body: buffer,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      state.healthy = false;
      state.error = `رفع الملف فشل (${res.status}) ${text.slice(0, 200)}`;
      throw Object.assign(new Error(state.error), { code: 'storage_upload_failed' });
    }
    state.uploaded += 1;
    state.healthy = true;
    state.error = null;
    return { key, driver: 'supabase' };
  }
  if (state.driver !== 's3') throw Object.assign(new Error('التخزين الدائم مش مفعّل'), { code: 'storage_not_configured' });
  const req = signedHeaders({ method: 'PUT', key, body: buffer, contentType });
  const res = await fetch(req.url, { method: 'PUT', headers: req.headers, body: buffer });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    state.healthy = false;
    state.error = `رفع الملف فشل (${res.status}) ${text.slice(0, 200)}`;
    throw Object.assign(new Error(state.error), { code: 'storage_upload_failed' });
  }
  state.uploaded += 1;
  state.healthy = true;
  state.error = null;
  return publicUrl(key);
}

// لينك موقّت للقراءة (البكت مش عام) — الافتراضي ساعة
async function signedUrl(key, expiresIn = 3600) {
  if (state.driver === 'supabase') {
    const res = await fetch(`${ENV.supabaseUrl}/storage/v1/object/sign/${ENV.supabaseBucket}/${key}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${ENV.supabaseKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ expiresIn }),
    });
    if (!res.ok) return null;
    const j = await res.json().catch(() => null);
    if (!j || !j.signedURL) return null;
    return `${ENV.supabaseUrl}/storage/v1${j.signedURL}`;
  }
  return null;
}

function publicUrl(key) {
  if (!ENV.publicBase) return null;
  return `${ENV.publicBase}/${String(key).split('/').map(uriEncode).join('/')}`;
}

function info() {
  return {
    driver: state.driver,
    durable: state.durable,
    bucket: state.bucket,
    healthy: state.healthy,
    error: state.error,
    lastCheck: state.lastCheck,
    uploaded: state.uploaded,
    publicBase: ENV.publicBase || null,
  };
}

module.exports = { ENV, state, configured, check, put, publicUrl, signedUrl, info, remove };

// حذف ملف من المخزن الدائم (بيتستدعى لما حد يمسح عنصر من المكتبة)
async function remove(key) {
  if (!key) return { removed: false, reason: 'no_key' };
  if (state.driver === 'supabase') {
    const res = await fetch(`${ENV.supabaseUrl}/storage/v1/object/${ENV.supabaseBucket}/${key}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${ENV.supabaseKey}` },
    });
    if (!res.ok && res.status !== 404) {
      const text = await res.text().catch(() => '');
      throw Object.assign(new Error(`حذف الملف فشل (${res.status}) ${text.slice(0, 200)}`), { code: 'storage_delete_failed' });
    }
    return { removed: true, driver: 'supabase' };
  }
  if (state.driver !== 's3') return { removed: false, reason: 'not_durable' };
  const req = signedHeaders({ method: 'DELETE', key });
  const res = await fetch(req.url, { method: 'DELETE', headers: req.headers });
  if (!res.ok && res.status !== 404) {
    const text = await res.text().catch(() => '');
    throw Object.assign(new Error(`حذف الملف فشل (${res.status}) ${text.slice(0, 200)}`), { code: 'storage_delete_failed' });
  }
  return { removed: true, driver: 's3' };
}
