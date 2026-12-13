/* OpenVideo Studio — front-end (stage 2) */
(function () {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const el = {
    nav: $('#navLinks'),
    langBtn: $('#langBtn'),
    freeBadge: $('#freeModeBadge'),
    tabs: $('#studioTabs'),
    pill: $('#providerPill'),
    rowModel: $('#rowModel'),
    modelSelect: $('#modelSelect'),
    modeField: $('#modeField'),
    modeSeg: $('#modeSeg'),
    prompt: $('#prompt'),
    count: $('#count'),
    enhanceBtn: $('#enhanceBtn'),
    presetSelect: $('#presetSelect'),
    undoEnhance: $('#undoEnhance'),
    enhancePanel: $('#enhancePanel'),
    enhanceOut: $('#enhanceOut'),
    enhanceAdded: $('#enhanceAdded'),
    enhanceNeg: $('#enhanceNeg'),
    enhancePresetLabel: $('#enhancePresetLabel'),
    applyEnhance: $('#applyEnhance'),
    closeEnhance: $('#closeEnhance'),
    negativeField: $('#negativeField'),
    negativePrompt: $('#negativePrompt'),
    attach: $('#attach'),
    dropzone: $('#dropzone'),
    fileInput: $('#fileInput'),
    dzEmpty: $('#dzEmpty'),
    dzLabel: $('#dzLabel'),
    dzPreview: $('#dzPreview'),
    previewImg: $('#previewImg'),
    previewMeta: $('#previewMeta'),
    previewHint: $('#previewHint'),
    removeUpload: $('#removeUpload'),
    dzProgress: $('#dzProgress span'),
    uploadNote: $('#uploadNote'),
    fDuration: $('#fDuration'),
    durationRange: $('#durationRange'),
    durationOut: $('#durationOut'),
    fResolution: $('#fResolution'),
    resSeg: $('#resSeg'),
    fAspect: $('#fAspect'),
    aspectSeg: $('#aspectSeg'),
    fFps: $('#fFps'),
    fpsSeg: $('#fpsSeg'),
    fCamera: $('#fCamera'),
    cameraSelect: $('#cameraSelect'),
    fStyle: $('#fStyle'),
    styleSelect: $('#styleSelect'),
    fAudio: $('#fAudio'),
    audioToggle: $('#audioToggle'),
    fCount: $('#fCount'),
    countMinus: $('#countMinus'),
    countOut: $('#countOut'),
    countPlus: $('#countPlus'),
    fSeed: $('#fSeed'),
    seed: $('#seed'),
    generate: $('#generate'),
    hint: $('#hint'),
    sideCard: $('#sideCard'),
    capList: $('#capList'),
    sideWhy: $('#sideWhy'),
    results: $('#results'),
    grid: $('#grid'),
    empty: $('#empty'),
    libraryGrid: $('#libraryGrid'),
    libraryEmpty: $('#libraryEmpty'),
    storageNote: $('#storageNote'),
    libraryFilters: $('#libraryFilters'),
    modelsList: $('#modelsList'),
    statusLegend: $('#statusLegend'),
    truthNote: $('#truthNote'),
    settingsBody: $('#settingsBody'),
    footNote: $('#footNote'),
    toast: $('#toast'),
    lightbox: $('#lightbox'),
    lbMedia: $('#lbMedia'),
    lbPrompt: $('#lbPrompt'),
    lbMeta: $('#lbMeta'),
    lbDownload: $('#lbDownload'),
    lbDelete: $('#lbDelete'),
    lbClose: $('#lbClose'),
  };

  const ASPECT_LABEL = {
    '16:9': { ar: 'عريض', en: 'Wide' },
    '9:16': { ar: 'ستوري', en: 'Story' },
    '1:1': { ar: 'مربع', en: 'Square' },
    '4:3': { ar: 'كلاسيك', en: 'Classic' },
    '3:4': { ar: 'طولي', en: 'Portrait' },
    '21:9': { ar: 'سينما', en: 'Cinema' },
  };
  const CAMERA_LABEL = {
    static: { ar: 'ثابتة (بدون حركة)', en: 'Static (no move)' },
    'zoom-in': { ar: 'زوم داخل', en: 'Zoom in' },
    'zoom-out': { ar: 'زوم خارج', en: 'Zoom out' },
    'pan-left': { ar: 'بان يسار', en: 'Pan left' },
    'pan-right': { ar: 'بان يمين', en: 'Pan right' },
    'tilt-up': { ar: 'تلت لأعلى', en: 'Tilt up' },
    'tilt-down': { ar: 'تلت لتحت', en: 'Tilt down' },
  };
  const STATE_LABEL = {
    queued: { ar: 'في الدور', en: 'Queued' },
    validating: { ar: 'بنراجع الطلب', en: 'Validating' },
    waiting: { ar: 'مستنيين دور المزوّد', en: 'Waiting for the provider' },
    generating: { ar: 'جاري التوليد', en: 'Generating' },
    processing: { ar: 'معالجة', en: 'Processing' },
    encoding: { ar: 'بنعمل الفيديو', en: 'Encoding video' },
    storing: { ar: 'بنحفظ على التخزين الدائم', en: 'Storing durably' },
    completed: { ar: 'جاهز', en: 'Ready' },
    failed: { ar: 'فشل', en: 'Failed' },
    cancelled: { ar: 'اتلغى', en: 'Cancelled' },
  };

  const state = {
    kind: 'video',
    config: null,
    models: [],
    presets: [],
    modelId: 'motion',
    mode: 'text-to-video',
    upload: null,
    uploading: false,
    maxUploadMB: 10,
    originalPrompt: null,
    enhanced: false,
    jobs: [],
    pollTimer: null,
    lang: localStorage.getItem('ovs.lang') || 'ar',
    library: [],
    filter: 'all',
    registry: null,
    params: { duration: 5, resolution: '', aspect: '16:9', fps: 0, audio: false, camera: '', style: '', count: 1 },
  };

  const L = (ar, en) => (state.lang === 'ar' ? ar : en);

  /* ─────────────── utils ─────────────── */
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function toast(msg, ms = 3200) {
    el.toast.textContent = msg;
    el.toast.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (el.toast.hidden = true), ms);
  }
  function fmtDate(iso) {
    if (!iso) return '—';
    try {
      return new Date(iso).toLocaleString(state.lang === 'ar' ? 'ar-EG' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });
    } catch {
      return iso;
    }
  }
  function fmtBytes(b) {
    if (!b) return '—';
    if (b > 1048576) return (b / 1048576).toFixed(1) + ' MB';
    return Math.max(1, Math.round(b / 1024)) + ' KB';
  }
  function pick(obj) {
    if (!obj) return '';
    return obj[state.lang] || obj.ar || obj.en || '';
  }

  function currentModel() {
    return state.models.find((m) => m.id === state.modelId) || null;
  }
  function params() {
    return (currentModel() && currentModel().params) || { modes: [], resolutions: [], aspectRatios: [], frameRates: [], cameraPresets: [], stylePresets: [], count: { min: 1, max: 1 }, duration: null };
  }

  /* ─────────────── boot ─────────────── */
  async function boot() {
    try {
      const [cfg, mods] = await Promise.all([
        fetch('/api/config').then((r) => r.json()),
        fetch('/api/models').then((r) => r.json()),
      ]);
      state.config = cfg;
      state.models = mods.models || [];
      state.presets = mods.presets || [];
      state.maxUploadMB = (cfg.upload && cfg.upload.maxMB) || 10;
    } catch (err) {
      el.pill.classList.add('warn');
      el.pill.querySelector('span').textContent = L('السيرفر مش متاح', 'Server unreachable');
      return;
    }

    const usable = state.models.filter((m) => m.availability === 'usable');
    el.pill.querySelector('span').textContent = usable.length
      ? L(`${usable.length} موديل شغّال · بدون مفتاح`, `${usable.length} usable · no key`)
      : L('مفيش موديل شغّال', 'No usable model');
    el.pill.classList.toggle('warn', !usable.length);

    if (!state.models.find((m) => m.id === state.modelId)) state.modelId = (usable[0] || state.models[0] || {}).id || '';

    buildModelSelect();
    buildPresetSelect();
    wire();
    applyLang();
    syncParamsToModel(true);
    renderControls();
    renderModeSeg();
    route();
    loadGallery();
    if (el.uploadNote) el.uploadNote.textContent = `JPG · PNG · WebP — ${L('حتى', 'up to')} ${state.maxUploadMB} ${L('ميجا', 'MB')}`;
  }

  /* ─────────────── model + presets ─────────────── */
  function buildModelSelect() {
    el.modelSelect.innerHTML = '';
    const order = { usable: 0, free_mode_blocked: 1, needs_key: 2, needs_verification: 3, no_gpu: 4, not_installable: 5 };
    [...state.models]
      .sort((a, b) => (order[a.availability] || 9) - (order[b.availability] || 9))
      .forEach((m) => {
        const o = document.createElement('option');
        o.value = m.id;
        const tag = m.availability === 'usable' ? L('شغّال', 'usable') : pick(m.availabilityLabel);
        o.textContent = `${m.label} — ${tag}`;
        if (m.availability !== 'usable') o.classList.add('blocked');
        el.modelSelect.appendChild(o);
      });
    el.modelSelect.value = state.modelId;
  }

  function buildPresetSelect() {
    el.presetSelect.innerHTML = '';
    const none = document.createElement('option');
    none.value = '';
    none.textContent = L('من غير بريست', 'No preset');
    el.presetSelect.appendChild(none);
    state.presets.forEach((p) => {
      const o = document.createElement('option');
      o.value = p.id;
      o.textContent = `${p.icon || ''} ${pick(p.label)}`;
      el.presetSelect.appendChild(o);
    });
    // نفس قايمة البريستات في مكانين: أدوات البرومبت وفي الباراميترات — بنسيبهم متزامنين
    el.styleSelect.innerHTML = '';
    state.presets.forEach((p) => {
      const o = document.createElement('option');
      o.value = p.id;
      o.textContent = `${p.icon || ''} ${pick(p.label)}`;
      el.styleSelect.appendChild(o);
    });
    if (state.presets.find((p) => p.id === 'cinematic')) {
      el.presetSelect.value = 'cinematic';
      el.styleSelect.value = 'cinematic';
    }
    state.params.style = el.presetSelect.value;
  }

  function setStyle(id) {
    state.params.style = id;
    el.presetSelect.value = id;
    el.styleSelect.value = id;
  }

  /** لما الموديل يتغيّر: نقرّب كل باراميتر لقيمة مدعومة فعلًا */
  function syncParamsToModel(reset) {
    const p = params();
    if (p.duration) {
      const d = Number(state.params.duration) || p.duration.default;
      state.params.duration = Math.min(p.duration.max, Math.max(p.duration.min, d));
    }
    if (p.resolutions.length && (!state.params.resolution || p.resolutions.indexOf(state.params.resolution) === -1 || reset)) {
      state.params.resolution = p.resolutions[0];
    }
    if (p.aspectRatios.length && (!state.params.aspect || p.aspectRatios.indexOf(state.params.aspect) === -1 || reset)) {
      state.params.aspect = p.aspectRatios.indexOf('16:9') !== -1 ? '16:9' : p.aspectRatios[0];
    }
    if (p.frameRates.length && (!state.params.fps || p.frameRates.indexOf(state.params.fps) === -1 || reset)) {
      state.params.fps = p.frameRates[0];
    }
    if (p.cameraPresets.length && (!state.params.camera || p.cameraPresets.indexOf(state.params.camera) === -1 || reset)) {
      state.params.camera = p.cameraPresets[0];
    }
    if (p.count && state.params.count > p.count.max) state.params.count = p.count.max;
    if (p.count && state.params.count < p.count.min) state.params.count = p.count.min;
    if (!p.modes.includes(state.mode)) state.mode = p.modes[0] || 'text-to-video';
  }

  function renderModeSeg() {
    const p = params();
    el.modeSeg.innerHTML = '';
    if (state.kind !== 'video' || !p.modes.length) {
      el.modeField.hidden = true;
      return;
    }
    el.modeField.hidden = false;
    const modes = [
      { id: 'text-to-video', label: L('نص ← فيديو', 'Text → video') },
      { id: 'image-to-video', label: L('صورة ← فيديو', 'Image → video') },
    ].filter((m) => p.modes.includes(m.id));
    modes.forEach((m) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = m.label;
      if (m.id === state.mode) b.classList.add('active');
      b.addEventListener('click', () => {
        state.mode = m.id;
        renderModeSeg();
        renderControls();
      });
      el.modeSeg.appendChild(b);
    });
  }

  /* ─────────────── controls ─────────────── */
  function seg(container, values, current, onPick, labelFn) {
    container.innerHTML = '';
    values.forEach((v) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = labelFn ? labelFn(v) : escapeHtml(String(v));
      if (v === current) b.classList.add('active');
      b.addEventListener('click', () => {
        onPick(v);
        [...container.children].forEach((c) => c.classList.toggle('active', c === b));
      });
      container.appendChild(b);
    });
  }

  function renderControls() {
    const p = params();
    const isVideo = state.kind === 'video';
    const model = currentModel();
    const usable = Boolean(model && model.availability === 'usable');
    const hasImage = Boolean(state.upload);

    el.rowModel.hidden = !isVideo;

    // المدة
    el.fDuration.hidden = !(isVideo && p.duration);
    if (p.duration) {
      el.durationRange.min = String(p.duration.min);
      el.durationRange.max = String(p.duration.max);
      el.durationRange.step = String(p.duration.step || 1);
      el.durationRange.value = String(state.params.duration);
      el.durationOut.textContent = `${state.params.duration}s`;
    }
    // الجودة
    el.fResolution.hidden = !(isVideo && p.resolutions.length);
    if (p.resolutions.length) {
      seg(el.resSeg, p.resolutions, state.params.resolution, (v) => (state.params.resolution = v));
    }
    // نسبة الأبعاد
    el.fAspect.hidden = !(isVideo ? p.aspectRatios.length : true);
    const aspects = isVideo ? p.aspectRatios : (state.config.aspects || []);
    if (aspects.length) {
      if (aspects.indexOf(state.params.aspect) === -1) state.params.aspect = aspects[0];
      seg(el.aspectSeg, aspects, state.params.aspect, (v) => (state.params.aspect = v), (v) => {
        const lab = ASPECT_LABEL[v];
        return `${lab ? escapeHtml(pick(lab)) : v} <bdi dir="ltr" class="mono">${escapeHtml(v)}</bdi>`;
      });
    }
    // الإطارات
    el.fFps.hidden = !(isVideo && p.frameRates.length);
    if (p.frameRates.length) {
      seg(el.fpsSeg, p.frameRates, state.params.fps, (v) => (state.params.fps = v), (v) => `${v} fps`);
    }
    // الكاميرا
    el.fCamera.hidden = !(isVideo && p.cameraPresets.length);
    if (p.cameraPresets.length) {
      el.cameraSelect.innerHTML = '';
      p.cameraPresets.forEach((c) => {
        const o = document.createElement('option');
        o.value = c;
        o.textContent = pick(CAMERA_LABEL[c]) || c;
        el.cameraSelect.appendChild(o);
      });
      el.cameraSelect.value = state.params.camera;
    }
    // البريست
    el.fStyle.hidden = !(isVideo && p.stylePresets.length);
    if (p.stylePresets.length) {
      if (p.stylePresets.indexOf(state.params.style) === -1) state.params.style = p.stylePresets[0];
      el.styleSelect.value = state.params.style;
      el.presetSelect.value = state.params.style;
    }
    // الصوت
    el.fAudio.hidden = !(isVideo && p.audio);
    el.audioToggle.classList.toggle('on', Boolean(state.params.audio));
    el.audioToggle.setAttribute('aria-pressed', String(Boolean(state.params.audio)));
    // العدد
    el.fCount.hidden = !(isVideo && p.count && p.count.max > 1);
    el.countOut.textContent = String(state.params.count);
    // Seed
    el.fSeed.hidden = !isVideo;
    // البرومبت السلبي
    el.negativeField.hidden = !(isVideo && p.negativePrompt);
    // الصورة المرجعية
    el.attach.hidden = !(isVideo && p.referenceImage && state.mode === 'image-to-video');

    // الزرار + الهينت
    let hint = '';
    let disabled = false;
    if (isVideo) {
      if (!model) {
        hint = L('اختار موديل.', 'Pick a model.');
        disabled = true;
      } else if (!usable) {
        hint = pick(model.why) || L('الموديل ده مش متاح للتشغيل دلوقتي.', 'This model is not usable right now.');
        disabled = true;
      } else if (state.mode === 'image-to-video' && !hasImage) {
        hint = L('ارفع صورة الأول — النمط ده بيمشي من صورة.', 'Upload an image first, this mode starts from one.');
        disabled = true;
      } else if (state.mode === 'text-to-video' && el.prompt.value.trim().length < 3) {
        hint = L('اكتب وصف المشهد.', 'Describe the scene.');
        disabled = true;
      } else {
        hint = L(
          'كل باراميتر فوق متحقق من قدرات الموديل نفسه. اللي مش مدعوم مش ظاهر أصلًا.',
          'Every parameter above comes from the model’s own capabilities. Anything unsupported is not shown at all.'
        );
      }
      el.generate.querySelector('.label').textContent = state.params.count > 1 ? L(`ولّد ${state.params.count} نسخ`, `Generate ${state.params.count}`) : L('ولّد فيديو', 'Generate video');
    } else {
      disabled = el.prompt.value.trim().length < 3;
      hint = L('صورة من نص على المزوّد المجاني، بدون أي مفتاح.', 'Text to image on the free provider, no key needed.');
      el.generate.querySelector('.label').textContent = L('ولّد صورة', 'Generate image');
    }
    el.generate.disabled = disabled;
    el.hint.textContent = hint;
    renderSide();
  }

  function renderSide() {
    const model = currentModel();
    if (!model) {
      el.capList.innerHTML = '';
      el.sideWhy.textContent = '';
      return;
    }
    const p = model.params || {};
    const rows = [];
    const yes = `<span class="ok">✓</span>`;
    const no = `<span class="bad">✕</span>`;
    rows.push([L('النمط', 'Modes'), (p.modes || []).map((m) => (m === 'text-to-video' ? L('نص←فيديو', 'text→video') : L('صورة←فيديو', 'image→video'))).join(' · ') || '—']);
    if (p.duration) rows.push([L('المدة', 'Duration'), `${p.duration.min}–${p.duration.max}s`]);
    if ((p.resolutions || []).length) rows.push([L('الجودة', 'Resolution'), p.resolutions.join(' · ')]);
    if ((p.aspectRatios || []).length) rows.push([L('نسب الأبعاد', 'Aspect'), p.aspectRatios.join(' · ')]);
    if ((p.frameRates || []).length) rows.push([L('إطارات/ث', 'Frame rate'), p.frameRates.join(' · ')]);
    rows.push([L('برومبت سلبي', 'Negative prompt'), p.negativePrompt ? yes : no]);
    rows.push([L('صوت', 'Audio'), p.audio ? yes : no]);
    rows.push([L('أول/آخر فريم', 'First / last frame'), p.firstFrame || p.lastFrame ? yes : no]);
    if ((p.cameraPresets || []).length) rows.push([L('حركات كاميرا', 'Camera moves'), String(p.cameraPresets.length)]);
    if (p.count) rows.push([L('عدد النسخ', 'Batch size'), `1–${p.count.max}`]);
    rows.push([L('آخر تحقق', 'Last verified'), escapeHtml(model.lastVerified || L('لسه', 'never'))]);
    el.capList.innerHTML = rows.map(([k, v]) => `<li><span class="k">${escapeHtml(k)}</span><span class="v">${v}</span></li>`).join('');

    const bits = [];
    if (model.availability !== 'usable') {
      bits.push(pick(model.why));
      if (pick(model.enable)) bits.push(L('عشان يشتغل: ', 'To enable: ') + pick(model.enable));
    } else {
      bits.push(pick(model.costNote));
      if (pick(model.limits)) bits.push(pick(model.limits));
    }
    el.sideWhy.innerHTML = bits.filter(Boolean).map((b) => `<span>${escapeHtml(b)}</span>`).join('');
  }

  /* ─────────────── wiring ─────────────── */
  function wire() {
    el.modelSelect.addEventListener('change', () => {
      state.modelId = el.modelSelect.value;
      syncParamsToModel(true);
      renderModeSeg();
      renderControls();
    });
    el.prompt.addEventListener('input', () => {
      el.count.textContent = `${el.prompt.value.length} / 2000`;
      renderControls();
    });
    el.tabs.addEventListener('click', (e) => {
      const t = e.target.closest('.tab');
      if (!t) return;
      state.kind = t.dataset.kind;
      [...el.tabs.children].forEach((c) => c.classList.toggle('active', c === t));
      renderModeSeg();
      renderControls();
    });
    el.durationRange.addEventListener('input', () => {
      state.params.duration = Number(el.durationRange.value);
      el.durationOut.textContent = `${state.params.duration}s`;
    });
    el.cameraSelect.addEventListener('change', () => (state.params.camera = el.cameraSelect.value));
    el.styleSelect.addEventListener('change', () => setStyle(el.styleSelect.value));
    el.presetSelect.addEventListener('change', () => setStyle(el.presetSelect.value));
    el.audioToggle.addEventListener('click', () => {
      state.params.audio = !state.params.audio;
      renderControls();
    });
    el.countMinus.addEventListener('click', () => {
      state.params.count = Math.max(params().count.min || 1, state.params.count - 1);
      renderControls();
    });
    el.countPlus.addEventListener('click', () => {
      state.params.count = Math.min(params().count.max || 1, state.params.count + 1);
      renderControls();
    });
    el.enhanceBtn.addEventListener('click', runEnhance);
    el.applyEnhance.addEventListener('click', applyEnhance);
    el.closeEnhance.addEventListener('click', () => (el.enhancePanel.hidden = true));
    el.undoEnhance.addEventListener('click', () => {
      if (state.originalPrompt == null) return;
      el.prompt.value = state.originalPrompt;
      state.originalPrompt = null;
      state.enhanced = false;
      el.undoEnhance.hidden = true;
      el.count.textContent = `${el.prompt.value.length} / 2000`;
      renderControls();
    });
    el.generate.addEventListener('click', generate);
    el.removeUpload.addEventListener('click', (e) => {
      e.stopPropagation();
      clearUpload();
    });
    wireUpload();
    el.libraryFilters.addEventListener('click', (e) => {
      const b = e.target.closest('.chip');
      if (!b) return;
      state.filter = b.dataset.filter;
      [...el.libraryFilters.children].forEach((c) => c.classList.toggle('active', c === b));
      renderLibrary();
    });
    if (el.langBtn) {
      el.langBtn.addEventListener('click', () => {
        state.lang = state.lang === 'ar' ? 'en' : 'ar';
        localStorage.setItem('ovs.lang', state.lang);
        applyLang();
        renderControls();
        renderModeSeg();
        buildModelSelect();
        renderLibrary();
        renderModels();
        renderSettings();
      });
    }
    window.addEventListener('hashchange', route);
    el.lbClose.addEventListener('click', () => (el.lightbox.hidden = true));
    el.lightbox.addEventListener('click', (e) => {
      if (e.target === el.lightbox) el.lightbox.hidden = true;
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') el.lightbox.hidden = true;
    });
  }

  /* ─────────────── enhancement ─────────────── */
  async function runEnhance() {
    const prompt = el.prompt.value.trim();
    if (prompt.length < 3) {
      el.prompt.focus();
      toast(L('اكتب وصف المشهد الأول', 'Describe the scene first'));
      return;
    }
    el.enhanceBtn.disabled = true;
    try {
      const r = await fetch('/api/enhance', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt, preset: el.presetSelect.value, mode: state.kind === 'image' ? 'image' : 'video' }),
      });
      const out = await r.json();
      if (!r.ok) throw new Error(out.error || 'enhance failed');
      el.enhanceOut.value = out.prompt;
      el.enhancePresetLabel.textContent = out.presetLabel ? pick(out.presetLabel) : L('من غير بريست', 'No preset');
      el.enhanceAdded.innerHTML = (out.added || []).map((a) => `<span class="tag">${escapeHtml(a)}</span>`).join('') || `<span class="muted">${L('مفيش إضافات', 'Nothing added')}</span>`;
      const p = params();
      if (out.negative) {
        el.enhanceNeg.hidden = false;
        el.enhanceNeg.innerHTML = `<b>${L('برومبت سلبي مقترح', 'Suggested negative prompt')}:</b> <span dir="ltr">${escapeHtml(out.negative)}</span>` +
          (state.kind === 'video' && !p.negativePrompt ? `<em>${L('— الموديل ده مش بياخد برومبت سلبي، فمش هيتستخدم.', ' — this model takes no negative prompt, so it will not be used.')}</em>` : '');
      } else {
        el.enhanceNeg.hidden = true;
      }
      el.enhancePanel.hidden = false;
      el.enhancePanel.dataset.prompt = out.prompt;
      el.enhancePanel.dataset.negative = out.negative || '';
    } catch (err) {
      toast(err.message || L('التحسين فشل', 'Enhancement failed'));
    } finally {
      el.enhanceBtn.disabled = false;
    }
  }

  function applyEnhance() {
    if (state.originalPrompt == null) state.originalPrompt = el.prompt.value;
    el.prompt.value = el.enhancePanel.dataset.prompt || el.prompt.value;
    const p = params();
    if (p.negativePrompt && el.enhancePanel.dataset.negative && !el.negativePrompt.value.trim()) {
      el.negativePrompt.value = el.enhancePanel.dataset.negative;
    }
    state.enhanced = true;
    el.undoEnhance.hidden = false;
    el.enhancePanel.hidden = true;
    el.count.textContent = `${el.prompt.value.length} / 2000`;
    renderControls();
    toast(L('البرومبت المحسّن اتطبق', 'Enhanced prompt applied'));
  }

  /* ─────────────── upload ─────────────── */
  function wireUpload() {
    el.dropzone.addEventListener('click', (e) => {
      if (e.target.closest('#removeUpload')) return;
      el.fileInput.click();
    });
    el.dropzone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        el.fileInput.click();
      }
    });
    el.fileInput.addEventListener('change', () => {
      const f = el.fileInput.files && el.fileInput.files[0];
      el.fileInput.value = '';
      if (f) handleFile(f);
    });
    ['dragenter', 'dragover'].forEach((ev) =>
      el.dropzone.addEventListener(ev, (e) => {
        e.preventDefault();
        el.dropzone.classList.add('drag');
      })
    );
    ['dragleave', 'dragend'].forEach((ev) => el.dropzone.addEventListener(ev, () => el.dropzone.classList.remove('drag')));
    el.dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      el.dropzone.classList.remove('drag');
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) handleFile(f);
    });
  }

  function handleFile(file) {
    if (state.uploading) return;
    const ok = ['image/jpeg', 'image/png', 'image/webp'].indexOf(String(file.type || '').toLowerCase()) !== -1 || /\.(jpe?g|png|webp)$/i.test(file.name || '');
    if (!ok) return toast(L('نوع الملف مش مدعوم — JPG أو PNG أو WebP', 'Unsupported file type — JPG, PNG or WebP'));
    if (file.size > state.maxUploadMB * 1048576) return toast(L(`الحد ${state.maxUploadMB} ميجا`, `Limit is ${state.maxUploadMB} MB`));
    uploadFile(file);
  }

  async function uploadFile(file) {
    state.uploading = true;
    el.dropzone.classList.add('busy');
    el.dzProgress.parentElement.hidden = false;
    el.dzProgress.style.width = '40%';
    try {
      const r = await fetch('/api/upload', { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !data.image) throw new Error(data.error || L('الرفع فشل', 'Upload failed'));
      state.upload = data.image;
      el.previewImg.src = data.image.url;
      el.previewMeta.textContent = `${data.image.width}×${data.image.height} · ${fmtBytes(data.image.bytes)}`;
      el.previewHint.textContent = L('هتستخدم كأول فريم', 'Used as the first frame');
      el.dzEmpty.hidden = true;
      el.dzPreview.hidden = false;
      el.dropzone.classList.add('has-image');
      el.dzProgress.style.width = '100%';
      renderControls();
    } catch (err) {
      clearUpload();
      toast(err.message || L('الرفع فشل', 'Upload failed'));
    } finally {
      state.uploading = false;
      el.dropzone.classList.remove('busy');
      setTimeout(() => {
        el.dzProgress.parentElement.hidden = true;
        el.dzProgress.style.width = '0';
      }, 600);
    }
  }

  function clearUpload() {
    state.upload = null;
    el.previewImg.removeAttribute('src');
    el.dzPreview.hidden = true;
    el.dzEmpty.hidden = false;
    el.dropzone.classList.remove('has-image');
    renderControls();
  }

  /* ─────────────── generate + job tracking ─────────────── */
  async function generate() {
    if (el.generate.disabled) return;
    const prompt = el.prompt.value.trim();
    const body = { type: state.kind, prompt, aspect: state.params.aspect };
    if (state.kind === 'image') {
      if (el.seed.value) body.seed = Number(el.seed.value);
    } else {
      Object.assign(body, {
        provider: state.modelId,
        mode: state.mode,
        negativePrompt: el.negativePrompt.value.trim(),
        duration: state.params.duration,
        resolution: state.params.resolution,
        fps: state.params.fps,
        camera: state.params.camera,
        style: state.params.style,
        audio: state.params.audio,
        count: state.params.count,
        enhanced: state.enhanced,
      });
      if (el.seed.value) body.seed = Number(el.seed.value);
      if (state.upload) body.sourceId = state.upload.id;
    }

    el.generate.disabled = true;
    el.results.innerHTML = '';
    state.jobs = [];
    try {
      const r = await fetch('/api/generate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || L('تعذّر بدء التوليد', 'Could not start generation'));
      state.jobs = (data.jobs || []).map((j) => ({ job: j, states: [j.state] }));
      state.jobs.forEach((j) => el.results.appendChild(jobCard(j)));
      pollJobs();
    } catch (err) {
      el.results.innerHTML = `<div class="card pad error-box">${escapeHtml(err.message)}</div>`;
      renderControls();
    }
  }

  function jobCard(entry) {
    const card = document.createElement('article');
    card.className = 'card job-card';
    card.dataset.jobId = entry.job.id;
    card.innerHTML = `
      <div class="job-head">
        <span class="job-title">${escapeHtml(entry.job.model || '')}</span>
        <span class="job-state" data-role="state"></span>
      </div>
      <div class="job-body" data-role="body"></div>
      <div class="job-foot">
        <span class="muted" data-role="elapsed"></span>
        <span class="muted" data-role="settings"></span>
      </div>`;
    paintJob(card, entry);
    return card;
  }

  function paintJob(card, entry) {
    const job = entry.job;
    const st = STATE_LABEL[job.state] || { ar: job.state, en: job.state };
    const stateEl = card.querySelector('[data-role=state]');
    stateEl.textContent = pick(st);
    stateEl.className = `job-state s-${job.state}`;
    const s = job.settings || {};
    card.querySelector('[data-role=settings]').textContent = [
      s.aspect,
      s.resolution,
      s.duration ? `${s.duration}s` : null,
      s.fps ? `${s.fps}fps` : null,
      s.camera,
      s.style,
    ].filter(Boolean).join(' · ');

    const elapsed = job.startedAt || job.createdAt;
    card.querySelector('[data-role=elapsed]').textContent = elapsed ? L(`منذ ${Math.max(0, Math.round((Date.now() - new Date(elapsed)) / 1000))} ثانية`, `${Math.max(0, Math.round((Date.now() - new Date(elapsed)) / 1000))}s elapsed`) : '';

    const body = card.querySelector('[data-role=body]');
    if (job.status === 'done' && job.result) {
      const res = job.result;
      const isVideo = res.type === 'video';
      body.innerHTML = `
        <div class="job-media">
          ${isVideo
            ? `<video src="${res.url}" ${res.poster ? `poster="${res.poster}"` : ''} controls autoplay loop muted playsinline></video>`
            : `<img src="${res.url}" alt="" />`}
        </div>
        <div class="job-meta">
          <span><b>${L('المقاس', 'Size')}:</b> ${res.width}×${res.height}</span>
          <span><b>${L('الحجم', 'Bytes')}:</b> ${fmtBytes(res.bytes)}</span>
          ${res.duration ? `<span><b>${L('المدة', 'Duration')}:</b> ${res.duration}s</span>` : ''}
          ${res.fps ? `<span><b>${L('إطارات', 'FPS')}:</b> ${res.fps}</span>` : ''}
          <div class="job-actions">
            <a class="btn gold" href="${res.url}?download=1" download>${L('تحميل', 'Download')}</a>
            <button class="btn" data-act="reuse">${L('اعمل نسخة تانية', 'Generate again')}</button>
          </div>
        </div>`;
      body.querySelector('[data-act=reuse]').addEventListener('click', generate);
    } else if (job.status === 'error') {
      body.innerHTML = `<div class="error-box"><b>${escapeHtml(pick(st))}</b><p>${escapeHtml((job.error && job.error.message) || '')}</p></div>`;
    } else {
      const trail = (entry.states || []).map((x) => pick(STATE_LABEL[x] || { ar: x, en: x })).join(' → ');
      body.innerHTML = `<div class="job-wait"><span class="spin"></span><p>${escapeHtml(job.note || pick(st))}</p><small>${escapeHtml(trail)}</small></div>`;
    }
  }

  function pollJobs() {
    clearInterval(state.pollTimer);
    state.pollTimer = setInterval(async () => {
      if (!state.jobs.length) return clearInterval(state.pollTimer);
      let pending = 0;
      for (const entry of state.jobs) {
        if (entry.job.status === 'done' || entry.job.status === 'error') continue;
        pending++;
        try {
          const r = await fetch(`/api/jobs/${entry.job.id}`);
          const data = await r.json();
          if (!data.job) continue;
          if (data.job.state !== entry.job.state) entry.states.push(data.job.state);
          entry.job = data.job;
          const card = el.results.querySelector(`[data-job-id="${entry.job.id}"]`);
          if (card) paintJob(card, entry);
        } catch {
          /* نحاول تاني في الدورة الجاية */
        }
      }
      if (!pending) {
        clearInterval(state.pollTimer);
        loadGallery();
        if (location.hash === '#library') loadLibrary();
        renderControls();
      }
    }, 1500);
  }

  /* ─────────────── gallery + library ─────────────── */
  async function loadGallery() {
    try {
      const { items } = await (await fetch('/api/gallery?limit=40')).json();
      state.library = items || [];
      el.empty.hidden = state.library.length > 0;
      el.grid.innerHTML = '';
      state.library.slice(0, 8).forEach((it) => el.grid.appendChild(tile(it, false)));
    } catch {
      /* ignore */
    }
  }

  async function loadLibrary() {
    try {
      const { items } = await (await fetch('/api/gallery?limit=60')).json();
      state.library = items || [];
    } catch {
      state.library = [];
    }
    renderLibrary();
  }

  function renderLibrary() {
    if (!el.libraryGrid) return;
    const st = state.config && state.config.storage;
    if (st) {
      el.storageNote.textContent = L(
        `التخزين: ${st.driver} — دائم؟ ${st.durable ? 'أيوه' : 'لأ'}. ${st.note}`,
        `Storage: ${st.driver} — durable? ${st.durable ? 'yes' : 'no'}. ${st.note}`
      );
      el.storageNote.classList.toggle('warn', st.durable && st.healthy === false);
    }
    const list = state.library.filter((it) => state.filter === 'all' || it.type === state.filter);
    el.libraryEmpty.hidden = list.length > 0;
    el.libraryGrid.innerHTML = '';
    list.forEach((it) => el.libraryGrid.appendChild(tile(it, true)));
  }

  function tile(it, detailed) {
    const node = document.createElement('div');
    node.className = 'tile' + (detailed ? ' detailed' : '');
    const isVideo = it.type === 'video';
    const s = it.settings || {};
    const img = it.thumb || (isVideo ? it.poster : it.url) || it.url;
    const statusText = it.storedOn === 'disk' ? L('قرص مؤقت', 'Ephemeral disk') : L('تخزين دائم', 'Durable');
    node.innerHTML = `
      <div class="thumb">
        ${isVideo
          ? `<img src="${img}" alt="" loading="lazy" /><span class="play">▶</span>`
          : `<img src="${it.url}" alt="" loading="lazy" />`}
        <span class="badge">${it.uploaded ? L('مرفوعة', 'Upload') : isVideo ? L('فيديو', 'Video') : L('صورة', 'Image')}</span>
      </div>
      <div class="tile-body">
        <p class="tile-title">${escapeHtml(it.prompt || '—')}</p>
        ${detailed
          ? `<div class="tile-chips">${[s.aspect, s.resolution, s.duration ? s.duration + 's' : null, s.fps ? s.fps + 'fps' : null, s.camera, s.style]
              .filter(Boolean)
              .map((c) => `<span class="tag sm">${escapeHtml(String(c))}</span>`)
              .join('')}</div>`
          : ''}
        <div class="tile-meta">
          <span>${escapeHtml(it.model || '—')}${it.width ? ` · ${it.width}×${it.height}` : ''}</span>
          <span class="muted">${fmtDate(it.createdAt)}</span>
        </div>
        ${detailed
          ? `<div class="tile-foot">
              <span class="st ${it.storedOn === 'disk' ? 'warn' : 'ok'}">${statusText}</span>
              <span class="muted">${fmtBytes(it.bytes)}</span>
              <a class="mini" href="${it.url}?download=1" download title="${L('تحميل', 'Download')}">↓</a>
              <button class="mini danger" data-act="del" title="${L('امسح', 'Delete')}">✕</button>
            </div>`
          : ''}
      </div>`;
    node.addEventListener('click', (e) => {
      if (e.target.closest('[data-act=del]')) return;
      if (e.target.closest('a')) return;
      openLightbox(it);
    });
    const del = node.querySelector('[data-act=del]');
    if (del) {
      del.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!confirm(L('تمسح الملف نهائيًا؟', 'Delete this file for good?'))) return;
        try {
          const r = await fetch(`/api/gallery/${it.id}`, { method: 'DELETE' });
          if (!r.ok) throw new Error(L('المسح فشل', 'Delete failed'));
          state.library = state.library.filter((x) => x.id !== it.id);
          renderLibrary();
          loadGallery();
          toast(L('اتمسح', 'Deleted'));
        } catch (err) {
          toast(err.message);
        }
      });
    }
    return node;
  }

  function openLightbox(it) {
    const isVideo = it.type === 'video';
    el.lbMedia.innerHTML = isVideo
      ? `<video src="${it.url}" ${it.poster ? `poster="${it.poster}"` : ''} controls autoplay loop muted playsinline></video>`
      : `<img src="${it.url}" alt="" />`;
    el.lbPrompt.textContent = it.prompt || '';
    const s = it.settings || {};
    el.lbMeta.innerHTML = [
      [L('الموديل', 'Model'), it.model],
      [L('التاريخ', 'Date'), fmtDate(it.createdAt)],
      [L('المقاس', 'Size'), it.width ? `${it.width}×${it.height}` : null],
      [L('المدة', 'Duration'), it.duration ? `${it.duration}s` : null],
      [L('إطارات', 'FPS'), it.fps || null],
      [L('نسبة الأبعاد', 'Aspect'), s.aspect],
      [L('الجودة', 'Resolution'), s.resolution],
      [L('الكاميرا', 'Camera'), s.camera],
      [L('البريست', 'Preset'), s.style],
      [L('التخزين', 'Storage'), it.storedOn],
    ]
      .filter(([, v]) => v)
      .map(([k, v]) => `<span><b>${escapeHtml(k)}:</b> ${escapeHtml(String(v))}</span>`)
      .join('');
    el.lbDownload.href = `${it.url}?download=1`;
    el.lbDelete.onclick = async () => {
      if (!confirm(L('تمسح الملف نهائيًا؟', 'Delete this file for good?'))) return;
      const r = await fetch(`/api/gallery/${it.id}`, { method: 'DELETE' });
      if (r.ok) {
        el.lightbox.hidden = true;
        state.library = state.library.filter((x) => x.id !== it.id);
        renderLibrary();
        loadGallery();
      }
    };
    el.lightbox.hidden = false;
  }

  /* ─────────────── models page ─────────────── */
  async function loadRegistry() {
    try {
      state.registry = await (await fetch('/api/registry')).json();
    } catch {
      return;
    }
    renderModels();
  }

  function renderModels() {
    if (!el.modelsList) return;
    const usable = state.models.filter((m) => m.availability === 'usable');
    el.truthNote.innerHTML = L(
      `الموديل الوحيد اللي بيولّد فيديو فعليًا على السيرفر ده دلوقتي: <b>${usable.map((m) => escapeHtml(m.label)).join(' · ') || '—'}</b>. الباقي مسجّل بحالته وسببه، ومش بيتبعت لأي مزوّد وهو في الحالة دي.`,
      `The only model that actually generates video on this server right now: <b>${usable.map((m) => escapeHtml(m.label)).join(' · ') || '—'}</b>. The rest are listed with their status and reason, and are never sent to a provider in that state.`
    );

    const reg = state.registry;
    if (reg && el.statusLegend) {
      const meaning = reg.statusMeaning || {};
      el.statusLegend.innerHTML = (reg.statusVocabulary || [])
        .map((st) => `<span class="status-chip s-${st.toLowerCase()}" title="${escapeHtml(pick(meaning[st]) || '')}">${st}</span>`)
        .join('');
    }

    const groups = [
      ['usable', L('شغّال دلوقتي', 'Usable now')],
      ['free_mode_blocked', L('ممنوع في FREE MODE', 'Blocked by FREE MODE')],
      ['needs_key', L('محتاج مفتاح', 'Needs a key')],
      ['needs_verification', L('محتاج تحقق', 'Needs verification')],
      ['no_gpu', L('محتاج GPU — مش ممكن هنا', 'Needs a GPU, impossible here')],
    ];

    el.modelsList.innerHTML = groups
      .map(([key, title]) => {
        const list = state.models.filter((m) => m.availability === key);
        if (!list.length) return '';
        return `<h3 class="group-head">${escapeHtml(title)} <span class="muted">(${list.length})</span></h3>` +
          list.map((m) => {
            const p = m.params || {};
            const caps = [
              (p.modes || []).length ? (p.modes || []).map((x) => (x === 'text-to-video' ? L('نص←فيديو', 'text→video') : L('صورة←فيديو', 'image→video'))).join(' · ') : null,
              p.duration ? `${p.duration.min}–${p.duration.max}s` : null,
              (p.resolutions || []).join(' · ') || null,
              p.audio ? L('صوت', 'audio') : null,
              p.negativePrompt ? L('برومبت سلبي', 'negative prompt') : null,
            ].filter(Boolean);
            return `<article class="model-card">
              <div class="model-top">
                <span class="model-name">${escapeHtml(m.name)}</span>
                <span class="model-dev">${escapeHtml(m.developer || '')}${m.version ? ' · v' + escapeHtml(m.version) : ''}</span>
                <span class="status-chip s-${String(m.status || '').toLowerCase()}">${escapeHtml(pick((reg && reg.statusMeaning && reg.statusMeaning[m.status]) || { ar: m.status || '', en: m.status || '' }))}</span>
                <span class="avail-chip a-${m.availability}">${escapeHtml(pick(m.availabilityLabel))}</span>
              </div>
              <div class="model-meta">
                <span>${L('آخر تحقق', 'Last verified')}: ${escapeHtml(m.lastVerified || L('لسه', 'never'))}</span>
                ${m.license ? `<span>${L('الترخيص', 'License')}: ${escapeHtml(m.license)}</span>` : ''}
                ${m.gpu ? `<span>${L('GPU', 'GPU')}: ${escapeHtml(m.gpu)}</span>` : ''}
                ${caps.length ? `<span>${caps.map(escapeHtml).join(' · ')}</span>` : ''}
              </div>
              ${pick(m.why) ? `<p class="model-why"><b>${L('ليه مش متاح', 'Why not usable')}:</b> ${escapeHtml(pick(m.why))}</p>` : ''}
              ${pick(m.enable) ? `<p class="model-why muted"><b>${L('عشان يشتغل', 'To enable')}:</b> ${escapeHtml(pick(m.enable))}</p>` : ''}
              ${pick(m.costNote) ? `<p class="model-note">${escapeHtml(pick(m.costNote))}</p>` : ''}
              <div class="model-links">
                ${m.repo ? `<a href="${escapeHtml(m.repo)}" target="_blank" rel="noopener">repo</a>` : ''}
                ${m.docs ? `<a href="${escapeHtml(m.docs)}" target="_blank" rel="noopener">docs</a>` : ''}
                ${m.api ? `<span class="muted" dir="ltr">${escapeHtml(m.api)}</span>` : ''}
              </div>
            </article>`;
          }).join('');
      })
      .join('');
  }

  /* ─────────────── settings ─────────────── */
  function renderSettings() {
    if (!el.settingsBody || !state.config) return;
    const cfg = state.config;
    const st = cfg.storage || {};
    const yes = `<span class="ok">${L('أيوه', 'yes')}</span>`;
    const no = `<span class="bad">${L('لأ', 'no')}</span>`;
    const rows = [
      [L('FREE MODE', 'FREE MODE'), cfg.freeMode ? yes : no],
      [L('الموديلات الشغّالة', 'Usable models'), String(state.models.filter((m) => m.availability === 'usable').length)],
      [L('التخزين', 'Storage'), `${st.driver || '—'} — ${L('دائم', 'durable')}: ${st.durable ? yes : no}`],
      [L('حالة المخزن', 'Bucket health'), st.healthy === false ? `<span class="bad">${escapeHtml(st.error || '')}</span>` : st.healthy ? yes : '—'],
      [L('آخر فحص', 'Last check'), st.lastCheck ? fmtDate(st.lastCheck) : '—'],
      [L('نسخ مرفوعة', 'Uploads'), String(st.uploaded || 0)],
      [L('موديلات في السجل', 'Registry models'), String((cfg.registry && cfg.registry.count) || 0)],
      [L('آخر تحديث للسجل', 'Registry updated'), (cfg.registry && cfg.registry.updatedAt) || '—'],
      [L('إصدار', 'Version'), cfg.version || '—'],
    ];
    el.settingsBody.innerHTML = rows.map(([k, v]) => `<div class="settings-row"><span class="muted">${escapeHtml(k)}</span><span>${v}</span></div>`).join('');
    if (el.footNote) {
      el.footNote.textContent = L(
        'الصور: Pollinations (مجاني) · الفيديو: ffmpeg محلي · الموديلات المدفوعة ممنوعة في FREE MODE',
        'Images: Pollinations (free) · Video: local ffmpeg · paid models blocked in FREE MODE'
      );
    }
  }

  /* ─────────────── i18n + routing ─────────────── */
  const I18N = {
    ar: {
      'nav.studio': 'الاستوديو', 'nav.library': 'المكتبة', 'nav.models': 'موديلات الفيديو', 'nav.settings': 'الإعدادات',
      'kind.video': 'فيديو', 'kind.image': 'صورة من نص',
      'freeMode.on': 'FREE MODE شغّال', 'freeMode.off': 'FREE MODE مقفول',
      'label.model': 'الموديل', 'label.mode': 'النمط', 'label.prompt': 'وصف المشهد', 'label.negative': 'البرومبت السلبي',
      'label.duration': 'المدة', 'label.resolution': 'الجودة', 'label.aspect': 'نسبة الأبعاد', 'label.fps': 'الإطارات/ث',
      'label.camera': 'حركة الكاميرا', 'label.style': 'البريست البصري', 'label.audio': 'صوت', 'label.count': 'عدد النسخ',
      'btn.enhance': '✨ حسّن البرومبت', 'btn.undoEnhance': 'رجّع الأصلي', 'btn.useIt': 'استخدم النسخة دي', 'btn.close': 'اقفل',
      'btn.download': 'تحميل', 'btn.delete': 'امسح',
      'enhance.title': 'نسخة محسّنة — راجعها قبل ما تستخدمها',
      'side.title': 'اللي الموديل ده بيدعمه فعلًا',
      'gallery.title': 'أحدث الأعمال', 'gallery.all': 'كل المكتبة ←', 'gallery.empty': 'لسه مفيش حاجة هنا.',
      'library.title': 'المكتبة', 'library.sub': 'كل ملف اتولّد، بحالته الحقيقية وبياناته وإعداداته.', 'library.empty': 'لسه مفيش ملفات.',
      'models.title': 'موديلات الفيديو المجانية والمتاحة', 'models.sub': 'السجل من ملف بيانات، وكل موديل بحالته وتاريخ آخر تحقق وسبب عدم توفّره.',
      'settings.title': 'الإعدادات', 'settings.sub': 'حالة النظام: FREE MODE، التخزين، والسجل.',
      'filter.all': 'الكل', 'filter.video': 'فيديو', 'filter.image': 'صور',
    },
    en: {
      'nav.studio': 'Studio', 'nav.library': 'Library', 'nav.models': 'Video models', 'nav.settings': 'Settings',
      'kind.video': 'Video', 'kind.image': 'Text to image',
      'freeMode.on': 'FREE MODE on', 'freeMode.off': 'FREE MODE off',
      'label.model': 'Model', 'label.mode': 'Mode', 'label.prompt': 'Scene description', 'label.negative': 'Negative prompt',
      'label.duration': 'Duration', 'label.resolution': 'Resolution', 'label.aspect': 'Aspect ratio', 'label.fps': 'Frame rate',
      'label.camera': 'Camera move', 'label.style': 'Visual preset', 'label.audio': 'Audio', 'label.count': 'Copies',
      'btn.enhance': '✨ Enhance prompt', 'btn.undoEnhance': 'Restore original', 'btn.useIt': 'Use this version', 'btn.close': 'Close',
      'btn.download': 'Download', 'btn.delete': 'Delete',
      'enhance.title': 'Enhanced version — review it before using',
      'side.title': 'What this model actually supports',
      'gallery.title': 'Latest work', 'gallery.all': 'Full library →', 'gallery.empty': 'Nothing here yet.',
      'library.title': 'Library', 'library.sub': 'Every generated file, with its real state, metadata and settings.', 'library.empty': 'No files yet.',
      'models.title': 'Free and available video models', 'models.sub': 'The registry is data, and each model carries a status, a last-verified date and the reason it is not usable.',
      'settings.title': 'Settings', 'settings.sub': 'System state: FREE MODE, storage and the registry.',
      'filter.all': 'All', 'filter.video': 'Video', 'filter.image': 'Images',
    },
  };

  function t(key) {
    const dict = I18N[state.lang] || I18N.ar;
    return dict[key] || I18N.ar[key] || key;
  }

  function applyLang() {
    document.documentElement.lang = state.lang;
    document.documentElement.dir = state.lang === 'ar' ? 'rtl' : 'ltr';
    document.querySelectorAll('[data-i18n]').forEach((n) => {
      const v = t(n.getAttribute('data-i18n'));
      if (v) n.textContent = v;
    });
    if (el.langBtn) el.langBtn.textContent = state.lang === 'ar' ? 'EN' : 'ع';
    if (el.freeBadge && state.config) {
      el.freeBadge.textContent = state.config.freeMode ? t('freeMode.on') : t('freeMode.off');
      el.freeBadge.classList.toggle('off', !state.config.freeMode);
    }
    renderSettings();
  }

  function route() {
    const page = (location.hash || '#studio').replace('#', '') || 'studio';
    document.querySelectorAll('.page').forEach((p) => (p.hidden = p.id !== 'page-' + page));
    document.querySelectorAll('.nav-link').forEach((a) => a.classList.toggle('active', a.dataset.page === page));
    if (page === 'models') loadRegistry();
    if (page === 'library') loadLibrary();
    if (page === 'settings') renderSettings();
    window.scrollTo(0, 0);
  }

  boot();
})();
