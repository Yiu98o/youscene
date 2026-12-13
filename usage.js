'use strict';
/** عدّادات الاستخدام — بتتحفظ على التخزين الدائم عشان تفضل بعد أي إعادة تشغيل */
const storage = require('./storage');

const KEY = '_index/usage.json';
let data = { totals: {}, failures: {}, daily: {}, updatedAt: null };
let loaded = false;
let saveTimer = null;

async function load() {
  if (loaded || !storage.state.durable) { loaded = true; return data; }
  try {
    const signed = await storage.signedUrl(KEY, 60);
    if (signed) {
      const r = await fetch(signed);
      if (r.ok) {
        const j = await r.json();
        if (j && typeof j === 'object') data = Object.assign(data, j);
      }
    }
  } catch { /* نكمل من الصفر */ }
  loaded = true;
  return data;
}

function persist() {
  if (!storage.state.durable) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    storage.put(KEY, Buffer.from(JSON.stringify(data)), 'application/json').catch(() => {});
  }, 400);
}

function bump(modelId, ok) {
  const day = new Date().toISOString().slice(0, 10);
  const m = modelId || 'unknown';
  if (ok) {
    data.totals[m] = (data.totals[m] || 0) + 1;
    data.daily[day] = data.daily[day] || {};
    data.daily[day][m] = (data.daily[day][m] || 0) + 1;
  } else {
    data.failures[m] = (data.failures[m] || 0) + 1;
  }
  data.updatedAt = new Date().toISOString();
  persist();
}

function snapshot() {
  const days = Object.keys(data.daily).sort().slice(-14);
  return {
    totals: data.totals,
    failures: data.failures,
    daily: days.reduce((acc, d) => { acc[d] = data.daily[d]; return acc; }, {}),
    updatedAt: data.updatedAt,
  };
}

module.exports = { load, bump, snapshot };
