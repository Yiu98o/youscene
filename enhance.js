'use strict';
/**
 * تحسين البرومبت — قواعد محلية بالكامل.
 * مفيش أي API، مفيش إنترنت، مفيش موديل خارجي. بيضيف تفاصيل كاميرا وإضاءة وعدسة
 * من بريستات في data/presets.json، وبيسيب موضوع المشهد زي ما هو.
 */

const fs = require('fs');
const path = require('path');

let PRESETS = { presets: [], grades: {} };
try {
  PRESETS = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'presets.json'), 'utf8'));
} catch {
  PRESETS = { presets: [], grades: {} };
}

const MAX = 2000;

function presetById(id) {
  return (PRESETS.presets || []).find((p) => p.id === id) || null;
}

function listPresets() {
  return (PRESETS.presets || []).map((p) => ({
    id: p.id,
    icon: p.icon || '',
    label: p.label,
    tip: p.tip || null,
    aspect: p.aspect || null,
    negative: p.negative || '',
  }));
}

function gradeFor(id) {
  const g = (PRESETS.grades || {})[id];
  if (!g) return '';
  // فلتر ffmpeg بيتقري من ملف البيانات بس، وبنرفض أي حاجة فيها رموز خطرة
  return /^[a-z0-9=:.,_-]+$/i.test(g) ? g : '';
}

/** تنظيف البرومبت من غير ما نلمس معناه */
function cleanPrompt(raw) {
  let s = String(raw == null ? '' : raw);
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/\s*([,;،])\s*/g, '$1 ').replace(/([,;،]\s*){2,}/g, ', ');
  s = s.replace(/^[,;،.\s]+/, '').replace(/[\s,;،]+$/, '');
  return s;
}

function norm(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** هل الجزء ده موجود أصلًا في البرومبت؟ (بنقارن كلمات مش حروف) */
function alreadyThere(haystack, phrase) {
  const h = norm(haystack);
  const words = norm(phrase).split(' ').filter(Boolean);
  if (!words.length) return true;
  // لو أغلب كلمات العبارة موجودة، نعتبرها مكرّرة
  const hit = words.filter((w) => h.includes(w)).length;
  return hit / words.length >= 0.7;
}

function enhance(rawPrompt, presetId, { video = true, max = MAX } = {}) {
  const subject = cleanPrompt(rawPrompt);
  const preset = presetById(presetId);
  const out = {
    preset: preset ? preset.id : null,
    presetLabel: preset ? preset.label : null,
    prompt: subject,
    negative: '',
    added: [],
    changed: false,
    notes: [],
  };
  if (!preset) {
    out.notes.push({ ar: 'مفيش بريست مختار — البرومبت اتظبط بس من غير إضافات.', en: 'No preset selected, the prompt was only tidied.' });
    return out;
  }
  if (!subject) {
    out.notes.push({ ar: 'اكتب وصف المشهد الأول.', en: 'Write a scene description first.' });
    return out;
  }

  const candidates = [preset.shot, preset.light, preset.lens, preset.color, video ? preset.motion : null, preset.quality].filter(Boolean);
  const added = [];
  let body = subject;
  for (const phrase of candidates) {
    if (alreadyThere(body, phrase)) continue;
    if ((body + ', ' + phrase).length > max) continue;
    body = body + ', ' + phrase;
    added.push(phrase);
  }

  out.prompt = body;
  out.negative = preset.negative || '';
  out.added = added;
  out.changed = added.length > 0;
  out.suggestedAspect = preset.aspect || null;
  out.notes.push({
    ar: `بريست «${preset.label.ar}» ضاف ${added.length} تفصيلة تقنية. الموضوع نفسه زي ما هو.`,
    en: `The "${preset.label.en}" preset added ${added.length} craft details. The subject itself is unchanged.`,
  });
  return out;
}

module.exports = { enhance, listPresets, presetById, gradeFor, cleanPrompt, MAX, PRESETS };
