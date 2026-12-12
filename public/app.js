/* You Scene — front-end */
(function () {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const el = {
    tabs: $('#tabs'),
    prompt: $('#prompt'),
    styles: $('#styles'),
    count: $('#count'),
    aspects: $('#aspects'),
    model: $('#model'),
    seed: $('#seed'),
    videoField: $('#videoProviderField'),
    videoProvider: $('#videoProvider'),
    generate: $('#generate'),
    hint: $('#modeHint'),
    resultCard: $('#resultCard'),
    statusText: $('#statusText'),
    timer: $('#timer'),
    progress: $('#progressBar span'),
    resultBody: $('#resultBody'),
    grid: $('#grid'),
    empty: $('#empty'),
    galleryCount: $('#galleryCount'),
    pill: $('#providerPill'),
    toast: $('#toast'),
    lightbox: $('#lightbox'),
    lbMedia: $('#lbMedia'),
    lbPrompt: $('#lbPrompt'),
    lbDownload: $('#lbDownload'),
    lbClose: $('#lbClose'),
    dropzone: $('#dropzone'),
    fileInput: $('#fileInput'),
    dzEmpty: $('#dzEmpty'),
    dzPreview: $('#dzPreview'),
    previewImg: $('#previewImg'),
    previewMeta: $('#previewMeta'),
    removeUpload: $('#removeUpload'),
    dzProgress: $('#dzProgress span'),
    uploadMotion: $('#uploadMotion'),
    recentList: $('#recentList'),
    keyNote: $('#keyNote'),
    resolutions: $('#resolutions'),
    resNote: $('#resNote'),
    navLinks: $('#navLinks'),
    langBtn: $('#langBtn'),
    freeModeBadge: $('#freeModeBadge'),
    libraryGrid: $('#libraryGrid'),
    libraryEmpty: $('#libraryEmpty'),
    storageNote: $('#storageNote'),
    modelsList: $('#modelsList'),
    statusLegend: $('#statusLegend'),
    settingsBody: $('#settingsBody'),
  };

  const state = {
    mode: 'motion',
    aspect: '1:1',
    config: null,
    pollTimer: null,
    currentJob: null,
    busy: false,
    lang: (localStorage.getItem('ovs.lang') || 'ar'),
    registry: null,
    resolution: '720p',
    prices: {},
    upload: null,
    uploading: false,
    maxUploadMB: 10,
  };

  function videoModels() {
    return ((state.config && state.config.video && state.config.video.models) || []).filter((m) => !m.free);
  }
  function selectedVideoModel() {
    const vids = videoModels();
    const id = el.videoProvider.value;
    // لو كل الموديلات معطّلة (مفيش مفاتيح) بنعرض أول واحد كمثال مع رسالة «محتاج مفتاح»
    return vids.find((m) => m.id === id) || vids[0] || null;
  }

  const MOTION_RES = ['480p', '720p', '1080p'];

  function resolutionOptions() {
    if (state.mode !== 'video') return MOTION_RES.slice();
    const sel = selectedVideoModel();
    return (sel && sel.resolutions) || [];
  }

  function priceKey(modelId) {
    return `${modelId}|${state.upload ? 'img' : 'txt'}`;
  }

  function currentPrices() {
    if (state.mode !== 'video') return null;
    return state.prices[priceKey(el.videoProvider.value)] || null;
  }

  function renderResolutions() {
    if (!el.resolutions) return;
    const opts = resolutionOptions();
    const wrap = el.resolutions.closest('.field');
    if (wrap) wrap.hidden = opts.length === 0;
    if (opts.length && opts.indexOf(state.resolution) === -1) state.resolution = opts[0];
    const prices = currentPrices();
    el.resolutions.innerHTML = '';
    opts.forEach((r) => {
      const b = document.createElement('button');
      b.type = 'button';
      const p = prices && prices.options ? prices.options.find((x) => x.resolution === r) : null;
      const amount = p && (p.discountedPrice != null ? p.discountedPrice : p.price);
      b.textContent = p && amount != null ? `${r} · $${Number(amount).toFixed(2)}` : r;
      if (r === state.resolution) b.classList.add('active');
      b.addEventListener('click', () => {
        state.resolution = r;
        renderResolutions();
      });
      el.resolutions.appendChild(b);
    });
    if (el.resNote) {
      if (state.mode !== 'video') {
        el.resNote.hidden = false;
        el.resNote.textContent = 'كل درجات الجودة مجانية على الحركة المحلية — 1080p أبطأ شوية على الاستضافة المجانية.';
      } else if (prices && prices.options && prices.options.some((o) => o.price != null)) {
        const cur = (prices.options.find((o) => o.currency) || {}).currency || 'USD';
        el.resNote.hidden = false;
        el.resNote.textContent = `الأسعار من WaveSpeed لنفس المدة (${prices.duration}ث)${prices.withImage ? ' لمسار image-to-video' : ''} بالـ${cur} — السعر النهائي بيتحدد وقت التوليد.`;
      } else {
        el.resNote.hidden = true;
        el.resNote.textContent = '';
      }
    }
  }

  async function loadPrices() {
    if (state.mode !== 'video') return;
    const sel = selectedVideoModel();
    if (!sel || !sel.configured) {
      renderResolutions();
      return;
    }
    const key = priceKey(sel.id);
    if (state.prices[key]) {
      renderResolutions();
      return;
    }
    try {
      const qs = new URLSearchParams({ model: sel.id, duration: '5' });
      if (state.upload) qs.set('image', new URL(state.upload.url, location.origin).href);
      const r = await fetch(`/api/pricing?${qs.toString()}`);
      const d = await r.json();
      if (d && d.options) {
        state.prices[key] = d;
        renderResolutions();
      }
    } catch {
      /* الأسعار اختيارية — من غيرها بنعرض الجودة بس */
    }
  }

  const ASPECT_LABEL = { '1:1': 'مربع', '4:3': 'أفقي', '3:4': 'طولي', '16:9': 'عريض', '9:16': 'ستوري' };
  const VIDEO_LABEL = { replicate: 'Replicate', fal: 'fal.ai' };

  function toast(msg, ms = 3200) {
    el.toast.textContent = msg;
    el.toast.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (el.toast.hidden = true), ms);
  }

  function updateCount() {
    el.count.textContent = `${el.prompt.value.length} / 2000`;
  }

  /* ─────────── boot ─────────── */
  async function boot() {
    try {
      const r = await fetch('/api/config');
      state.config = await r.json();
    } catch (e) {
      el.pill.classList.add('warn');
      el.pill.querySelector('span').textContent = 'السيرفر مش متاح';
      return;
    }
    const cfg = state.config;

    // provider pill — أول حاجة لازم تبان: مجاني وبدون مفتاح
    const paidReady = ((cfg.video && cfg.video.models) || []).filter((m) => !m.free && m.configured).length;
    el.pill.querySelector('span').textContent = paidReady
      ? `مجاني · + ${paidReady} مزوّد اختياري`
      : 'مجاني · بدون مفتاح';

    // aspects
    el.aspects.innerHTML = '';
    cfg.aspects.forEach((a) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = `${ASPECT_LABEL[a] || a} <bdi dir="ltr">${a}</bdi>`;
      if (a === state.aspect) b.classList.add('active');
      b.addEventListener('click', () => {
        state.aspect = a;
        [...el.aspects.children].forEach((c) => c.classList.toggle('active', c === b));
      });
      el.aspects.appendChild(b);
    });

    // image models
    el.model.innerHTML = '';
    const models = cfg.image.models && cfg.image.models.length ? cfg.image.models : ['sana'];
    models.forEach((m) => {
      const o = document.createElement('option');
      o.value = m;
      o.textContent = m === 'sana' ? 'Sana · مجاني وسريع' : m;
      el.model.appendChild(o);
    });

    // موديلات الفيديو (كلها اختيارية وبمفتاح)
    el.videoProvider.innerHTML = '';
    const vids = videoModels();
    vids.forEach((m) => {
      const o = document.createElement('option');
      o.value = m.id;
      // بنسيب الخيار قابل للاختيار عشان يبان في القايمة، والتوليد نفسه بيتقفل لو مفيش مفتاح
      o.textContent = `${m.label} · ${m.configured ? (m.via ? `جاهز · ${m.via}` : 'جاهز') : 'محتاج مفتاح'}`;
      el.videoProvider.appendChild(o);
    });
    const firstReady = vids.find((m) => m.configured);
    if (firstReady) el.videoProvider.value = firstReady.id;
    el.videoProvider.addEventListener('change', () => { renderMode(); loadPrices(); });

    if (cfg.upload) {
      state.maxUploadMB = cfg.upload.maxMB || 10;
      const note = $('#uploadNote');
      if (note) note.textContent = `JPG · PNG · WebP — حتى ${state.maxUploadMB} ميجا`;
    }
    wireUpload();
    applyLang();
    route();

    el.prompt.addEventListener('input', updateCount);
    updateCount();
    loadGallery();
    renderMode();
  }

  /* ─────────── mode ─────────── */
  function setMode(mode) {
    state.mode = mode;
    [...el.tabs.children].forEach((t) => t.classList.toggle('active', t.dataset.mode === mode));
    renderMode();
  }

  function renderMode() {
    const isVideo = state.mode === 'video';
    const hasUpload = Boolean(state.upload);
    el.videoField.hidden = !isVideo;

    if (state.mode === 'image') {
      el.hint.textContent = hasUpload
        ? 'الصورة المرفوعة بتتستخدم في «حركة سينمائية» أو «فيديو AI» — لو عايز صورة جديدة اكتب برومبت.'
        : state.config && state.config.image.freeIntervalSeconds
          ? `المزوّد المجاني بيسمح بصورة كل ${state.config.image.freeIntervalSeconds} ثانية — الاستوديو بيمشي بالدور لوحده.`
          : 'الصور شغّالة من غير أي مفتاح.';
      el.generate.disabled = false;
      el.generate.querySelector('.label').textContent = 'ولّد صورة';
    } else if (state.mode === 'motion') {
      el.hint.textContent = hasUpload
        ? 'هنعمل الحركة على الصورة المرفوعة كأول فريم — ffmpeg محلي، مجاني ومن غير أي مفتاح.'
        : 'بنولّد الصورة الأول وبعدين نعمل عليها حركة كاميرا سينمائية — ffmpeg محلي، مجاني ومن غير أي مفتاح. ارفع صورة لو عايز الحركة عليها.';
      el.generate.disabled = false;
      el.generate.querySelector('.label').textContent = hasUpload ? 'حركة على الصورة' : 'ولّد مشهد';
    } else {
      const sel = selectedVideoModel();
      const freeBlocked = Boolean(sel && sel.blocked);
      const ok = Boolean(sel && sel.configured && !freeBlocked);
      el.hint.textContent = !sel
        ? 'مفيش موديلات فيديو متاحة. كل حاجة مجانية شغّالة من غير مفتاح — استخدم «حركة سينمائية».'
        : freeBlocked
          ? `FREE MODE شغّال: ${sel.label} مش هيتبعت للمزوّد. ${(sel.blockReason && (sel.blockReason[state.lang] || sel.blockReason.ar)) || ''}`
        : ok
          ? hasUpload
            ? `${sel.label} بياخد الصورة المرفوعة كأول فريم (image-to-video) ويحرّكها حسب البرومبت.`
            : `${sel.label} جاهز عبر ${sel.via || 'المزوّد'}. ده اختياري — الحركة السينمائية المجانية موجودة في تاب تاني.`
          : `${sel.label} محتاج مفتاح (${(sel.keys && sel.keys.join(' أو ')) || sel.keyName || 'API key'}). ده اختياري تمامًا ومش مطلوب — «حركة سينمائية» المجانية شغّالة من غير أي مفتاح.`;
      if (el.keyNote) {
        el.keyNote.hidden = ok || !sel;
        el.keyNote.textContent = !sel
          ? ''
          : freeBlocked
            ? 'FREE MODE مقفول على المدفوع'
            : ok
              ? ''
              : `محتاج مفتاح ${(sel.keys && sel.keys[0]) || sel.keyName || 'API key'} — اختياري`;
      }
      el.generate.disabled = !ok;
      el.generate.querySelector('.label').textContent = ok ? 'ولّد فيديو' : 'محتاج مفتاح (اختياري)';
      loadPrices();
    }
    renderResolutions();
  }

  el.tabs.addEventListener('click', (e) => {
    const tab = e.target.closest('.tab');
    if (!tab) return;
    setMode(tab.dataset.mode);
  });

  el.styles.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    chip.classList.toggle('on');
    const suffix = chip.dataset.suffix || '';
    const p = el.prompt;
    if (chip.classList.contains('on')) {
      if (!p.value.includes(suffix)) p.value = (p.value.trim() + suffix).trim();
    } else {
      p.value = p.value.replace(suffix, '').trim();
    }
    updateCount();
  });

  /* ─────────── generate ─────────── */
  el.generate.addEventListener('click', async () => {
    if (state.busy) return;
    const prompt = el.prompt.value.trim();
    const needsPrompt = !(state.upload && state.mode !== 'image');
    if (needsPrompt && prompt.length < 3) {
      el.prompt.focus();
      toast('اكتب وصف المشهد الأول');
      return;
    }
    const body = {
      type: state.mode,
      prompt,
      aspect: state.aspect,
      model: el.model.value,
      seed: el.seed.value ? Number(el.seed.value) : null,
      duration: 5,
      resolution: state.resolution,
    };
    if (state.mode === 'video') {
      const sel = selectedVideoModel();
      if (!sel || !sel.configured) {
        toast('الموديل ده محتاج مفتاح — اختار «حركة سينمائية» المجانية بدلًا منه');
        state.busy = false;
        el.generate.disabled = false;
        return;
      }
      body.provider = el.videoProvider.value;
    }
    if (state.upload) body.sourceId = state.upload.id;

    state.busy = true;
    el.generate.disabled = true;
    el.resultCard.hidden = false;
    el.resultBody.innerHTML = '';
    el.timer.hidden = true;
    el.progress.style.width = '6%';
    el.statusText.innerHTML = '<span class="spin"></span> بنجهّز الطلب…';

    try {
      const r = await fetch('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'تعذّر بدء التوليد');
      state.currentJob = data.job;
      poll();
    } catch (err) {
      state.busy = false;
      el.generate.disabled = false;
      el.statusText.textContent = 'مشكلة في الطلب';
      el.resultBody.innerHTML = `<div class="error-box">${escapeHtml(err.message)}</div>`;
    }
  });

  function poll() {
    clearInterval(state.pollTimer);
    state.pollTimer = setInterval(async () => {
      if (!state.currentJob) return;
      let job;
      try {
        const r = await fetch(`/api/jobs/${state.currentJob.id}`);
        job = (await r.json()).job;
      } catch {
        return;
      }
      if (!job) return;
      state.currentJob = job;

      if (job.status === 'queued') {
        el.statusText.innerHTML = `<span class="spin"></span> في الدور${job.queuePosition > 1 ? ` — المركز ${job.queuePosition}` : ''}`;
        el.progress.style.width = '12%';
      } else if (job.status === 'running') {
        el.statusText.innerHTML = `<span class="spin"></span> ${escapeHtml(job.note || 'جاري التوليد…')}`;
        el.progress.style.width = job.waitSeconds ? '55%' : '80%';
      }

      if (job.waitSeconds > 0) {
        el.timer.hidden = false;
        el.timer.textContent = `باقي ${job.waitSeconds} ثانية`;
      } else {
        el.timer.hidden = true;
      }

      if (job.status === 'done') {
        finish(job);
      } else if (job.status === 'error') {
        clearInterval(state.pollTimer);
        state.busy = false;
        el.generate.disabled = false;
        el.progress.style.width = '100%';
        el.statusText.textContent = 'ما اتولّدش';
        el.resultBody.innerHTML = `<div class="error-box">${escapeHtml((job.error && job.error.message) || 'خطأ غير معروف')}</div>`;
        el.timer.hidden = true;
        loadGallery();
      }
    }, 1200);
  }

  function finish(job) {
    clearInterval(state.pollTimer);
    state.busy = false;
    el.generate.disabled = false;
    el.progress.style.width = '100%';
    el.timer.hidden = true;
    el.statusText.innerHTML = '<span style="color:#3ddc97">✓</span> جاهز';
    const res = job.result || {};
    const isVideo = res.type === 'video';
    const media = isVideo
      ? `<video src="${res.url}" ${res.poster ? `poster="${res.poster}"` : ''} controls autoplay loop muted playsinline></video>`
      : `<img src="${res.url}" alt="${escapeHtml(job.prompt)}" />`;

    el.resultBody.innerHTML = `
      <div class="result-media">${media}</div>
      <div class="result-side">
        <div class="meta">
          <span><b>النوع:</b> ${isVideo ? 'فيديو' : 'صورة'}${res.duration ? ` · ${res.duration}ث` : ''}</span>
          <span><b>الموديل:</b> ${escapeHtml(res.model || '—')}</span>
          <span><b>المقاس:</b> ${res.width && res.height ? `${res.width}×${res.height}` : '—'}</span>
          <span><b>الحجم:</b> ${res.bytes ? (res.bytes / 1024).toFixed(0) + ' KB' : '—'}</span>
        </div>
        <div class="actions">
          <a class="btn gold" href="${res.url}?download=1" download>تحميل</a>
          <a class="btn" href="${res.url}" target="_blank" rel="noopener">فتح</a>
          <button class="btn" id="copyPrompt">نسخ البرومبت</button>
          ${!isVideo ? '<button class="btn" id="toMotion">حوّلها لفيديو</button>' : ''}
        </div>
      </div>`;

    const cp = $('#copyPrompt');
    if (cp) cp.addEventListener('click', () => copy(job.prompt));
    const tm = $('#toMotion');
    if (tm) tm.addEventListener('click', () => motionFrom(job.id));

    loadGallery();
  }

  async function motionFrom(sourceId) {
    if (state.busy) return;
    state.busy = true;
    el.generate.disabled = true;
    el.resultCard.hidden = false;
    el.resultBody.innerHTML = '';
    el.statusText.innerHTML = '<span class="spin"></span> بنعمل الحركة السينمائية…';
    el.progress.style.width = '30%';
    try {
      const r = await fetch('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'motion', sourceId, duration: 5 }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'تعذّر بدء الحركة');
      state.currentJob = data.job;
      poll();
    } catch (err) {
      state.busy = false;
      el.generate.disabled = false;
      el.resultBody.innerHTML = `<div class="error-box">${escapeHtml(err.message)}</div>`;
    }
  }

  /* ─────────── gallery ─────────── */
  async function loadGallery() {
    try {
      const r = await fetch('/api/gallery?limit=40');
      const { items } = await r.json();
      renderGallery(items || []);
    } catch {
      /* ignore */
    }
  }

  function renderGallery(items) {
    renderRecent(items);
    el.galleryCount.textContent = items.length ? `${items.length} عنصر` : '';
    el.empty.hidden = items.length > 0;
    el.grid.innerHTML = '';
    items.forEach((it) => {
      const tile = document.createElement('div');
      tile.className = 'tile';
      const isVideo = it.type === 'video';
      tile.innerHTML = `
        <div class="thumb">
          ${isVideo
            ? `<video src="${it.url}" ${it.poster ? `poster="${it.poster}"` : ''} muted loop playsinline preload="metadata"></video>`
            : `<img src="${it.url}" alt="" loading="lazy" />`}
          <span class="badge">${it.uploaded ? 'مرفوعة' : isVideo ? 'فيديو' : 'صورة'}</span>
        </div>
        <div class="tile-body">
          <p class="tile-title">${escapeHtml(it.prompt || 'بدون وصف')}</p>
          <div class="tile-meta">
            <span>${isVideo ? 'فيديو' : 'صورة'}${it.duration ? ` · ${it.duration}ث` : ''}${it.width ? ` · ${it.width}×${it.height}` : ''}</span>
            <a class="mini" href="${it.url}?download=1" download title="تحميل">↓</a>
          </div>
        </div>`;
      tile.querySelector('.tile-meta .mini').addEventListener('click', (e) => e.stopPropagation());
      tile.addEventListener('click', () => openLightbox(it));
      if (isVideo) {
        tile.addEventListener('mouseenter', () => tile.querySelector('video').play().catch(() => {}));
        tile.addEventListener('mouseleave', () => {
          const v = tile.querySelector('video');
          v.pause();
          v.currentTime = 0;
        });
      }
      el.grid.appendChild(tile);
    });
  }

  function renderRecent(items) {
    if (!el.recentList) return;
    const recent = (items || []).slice(0, 4);
    if (!recent.length) {
      el.recentList.innerHTML = '<span class="empty-mini">لسه مفيش أعمال</span>';
      return;
    }
    el.recentList.innerHTML = recent
      .map(
        (it) => `<a href="${it.url}" target="_blank" rel="noopener" title="${escapeHtml(it.prompt || '')}">
          <img src="${it.type === 'video' ? it.poster || it.url : it.url}" alt="" />
          <span>${escapeHtml((it.prompt || 'بدون وصف').slice(0, 28))}</span>
        </a>`
      )
      .join('');
  }

  function openLightbox(it) {
    const isVideo = it.type === 'video';
    el.lbMedia.innerHTML = isVideo
      ? `<video src="${it.url}" ${it.poster ? `poster="${it.poster}"` : ''} controls autoplay loop muted playsinline></video>`
      : `<img src="${it.url}" alt="" />`;
    el.lbPrompt.textContent = it.prompt || '';
    el.lbDownload.href = `${it.url}?download=1`;
    el.lightbox.hidden = false;
  }
  el.lbClose.addEventListener('click', () => (el.lightbox.hidden = true));
  el.lightbox.addEventListener('click', (e) => {
    if (e.target === el.lightbox) el.lightbox.hidden = true;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') el.lightbox.hidden = true;
  });

  /* ─────────── upload (صورة مرجعية) ─────────── */
  const UPLOAD_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  const UPLOAD_EXT = /\.(jpe?g|png|webp)$/i;

  function wireUpload() {
    if (!el.dropzone) return;
    el.dropzone.addEventListener('click', (e) => {
      if (e.target.closest('#removeUpload') || e.target.closest('#uploadMotion')) return;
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
    ['dragleave', 'dragend'].forEach((ev) =>
      el.dropzone.addEventListener(ev, () => el.dropzone.classList.remove('drag'))
    );
    el.dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      el.dropzone.classList.remove('drag');
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) handleFile(f);
    });
    el.removeUpload.addEventListener('click', (e) => {
      e.stopPropagation();
      clearUpload();
      toast('اتشالت الصورة المرفوعة');
    });
    if (el.uploadMotion) {
      el.uploadMotion.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!state.upload) return;
        setMode('motion');
        el.generate.click();
      });
    }
  }

  function handleFile(file) {
    if (state.uploading) return;
    const type = String(file.type || '').toLowerCase();
    const okType = UPLOAD_TYPES.indexOf(type) !== -1 || (!type && UPLOAD_EXT.test(file.name || ''));
    if (!okType) {
      toast('نوع الملف مش مدعوم — JPG أو PNG أو WebP بس');
      return;
    }
    const max = (state.maxUploadMB || 10) * 1024 * 1024;
    if (file.size > max) {
      toast(`الصورة ${(file.size / 1048576).toFixed(1)} ميجا — الحد ${Math.round(max / 1048576)} ميجا`);
      return;
    }
    if (file.size < 512) {
      toast('الملف فاضي أو تالف — جرّب صورة تانية');
      return;
    }
    uploadFile(file);
  }

  async function uploadFile(file) {
    state.uploading = true;
    el.dropzone.classList.add('busy');
    el.dzProgress.parentElement.hidden = false;
    el.dzProgress.style.width = '30%';
    try {
      const r = await fetch('/api/upload', {
        method: 'POST',
        headers: { 'Content-Type': file.type || 'application/octet-stream' },
        body: file,
      });
      el.dzProgress.style.width = '75%';
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !data.image) throw new Error(data.error || 'الرفع فشل — جرّب تاني');
      state.upload = data.image;
      showPreview(data.image);
      el.dzProgress.style.width = '100%';
      toast('الصورة اتظبطت ✓');
    } catch (err) {
      clearUpload();
      toast((err && err.message) || 'الرفع فشل — جرّب تاني');
    } finally {
      state.uploading = false;
      el.dropzone.classList.remove('busy');
      setTimeout(() => {
        el.dzProgress.parentElement.hidden = true;
        el.dzProgress.style.width = '0';
      }, 600);
    }
  }

  function showPreview(img) {
    el.previewImg.src = img.url;
    el.previewMeta.textContent = `${img.width}×${img.height} · ${(img.bytes / 1024).toFixed(0)} KB`;
    el.dzEmpty.hidden = true;
    el.dzPreview.hidden = false;
    el.dropzone.classList.add('has-image');
    renderMode();
    loadPrices();
  }

  function clearUpload() {
    state.upload = null;
    el.previewImg.removeAttribute('src');
    el.previewMeta.textContent = '';
    el.dzPreview.hidden = true;
    el.dzEmpty.hidden = false;
    el.dropzone.classList.remove('has-image');
    renderMode();
    loadPrices();
  }

  /* ─────────── utils ─────────── */
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast('البرومبت اتنسخ');
    } catch {
      toast('مش قادر أنسخ — انسخه يدوي');
    }
  }


  /* ─────────── shell: i18n + routing ─────────── */
  const I18N = {
    ar: {
      'nav.studio': 'الاستوديو', 'nav.library': 'المكتبة', 'nav.models': 'موديلات الفيديو', 'nav.settings': 'الإعدادات',
      'tab.motion': 'حركة سينمائية · مجاني', 'tab.image': 'صورة من نص · مجاني', 'tab.video': 'فيديو AI · متقدم',
      'freeMode.on': 'FREE MODE شغّال', 'freeMode.off': 'FREE MODE مقفول',
      'library.title': 'المكتبة', 'library.sub': 'كل اللي اتولّد على السيرفر ده. القرص مؤقت على الخطة المجانية، فالتخزين الدائم لسه محتاج إعداد.',
      'library.empty': 'لسه مفيش فيديوهات. ابدأ من الاستوديو.',
      'models.title': 'موديلات الفيديو', 'models.sub': 'سجل من ملف بيانات (data/models.json) — بيتحدّث من غير ما نعيد بناء الموقع. الحالة وتاريخ آخر تحقق لكل موديل.',
      'settings.title': 'الإعدادات', 'settings.sub': 'حالة النظام: FREE MODE، التخزين، وسجل الموديلات.',
      'status.FREE_LOCAL': 'مجاني محلي', 'status.FREE_QUOTA_AVAILABLE': 'حصة مجانية متاحة', 'status.TRIAL_CREDITS': 'رصيد تجربة',
      'status.USER_API_KEY_REQUIRED': 'محتاج مفتاحك', 'status.PAID_API': 'مدفوع', 'status.UNAVAILABLE': 'غير متاح', 'status.NEEDS_VERIFICATION': 'محتاج تحقق',
      'label.modes': 'الأنماط', 'label.res': 'الدقة', 'label.duration': 'المدة', 'label.license': 'الترخيص', 'label.gpu': 'GPU',
      'label.verified': 'آخر تحقق', 'label.never': 'لسه', 'label.blocked': 'ممنوع دلوقتي',
      'storage.title': 'التخزين', 'storage.driver': 'السواق', 'storage.durable': 'دائم', 'storage.planned': 'الخطة',
      'yes': 'أيوه', 'no': 'لأ', 'freeMode.label': 'FREE MODE', 'models.count': 'موديل في السجل', 'updated': 'آخر تحديث',
    },
    en: {
      'nav.studio': 'Studio', 'nav.library': 'Library', 'nav.models': 'Video models', 'nav.settings': 'Settings',
      'tab.motion': 'Cinematic motion · Free', 'tab.image': 'Text to image · Free', 'tab.video': 'AI video · Advanced',
      'freeMode.on': 'FREE MODE on', 'freeMode.off': 'FREE MODE off',
      'library.title': 'Library', 'library.sub': 'Everything generated on this server. Disk is ephemeral on the free tier, so durable storage still needs setup.',
      'library.empty': 'No videos yet. Start in the studio.',
      'models.title': 'Video models', 'models.sub': 'Registry loaded from data/models.json — editable without a rebuild. Each model carries a status and a last-verified date.',
      'settings.title': 'Settings', 'settings.sub': 'System state: FREE MODE, storage, and the model registry.',
      'status.FREE_LOCAL': 'Free local', 'status.FREE_QUOTA_AVAILABLE': 'Free quota', 'status.TRIAL_CREDITS': 'Trial credits',
      'status.USER_API_KEY_REQUIRED': 'Needs your key', 'status.PAID_API': 'Paid API', 'status.UNAVAILABLE': 'Unavailable', 'status.NEEDS_VERIFICATION': 'Needs verification',
      'label.modes': 'Modes', 'label.res': 'Resolution', 'label.duration': 'Duration', 'label.license': 'License', 'label.gpu': 'GPU',
      'label.verified': 'Last verified', 'label.never': 'never', 'label.blocked': 'Blocked now',
      'storage.title': 'Storage', 'storage.driver': 'Driver', 'storage.durable': 'Durable', 'storage.planned': 'Planned',
      'yes': 'yes', 'no': 'no', 'freeMode.label': 'FREE MODE', 'models.count': 'models in registry', 'updated': 'Updated',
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
    renderShellPages();
  }

  function route() {
    const page = (location.hash || '#studio').replace('#', '') || 'studio';
    document.querySelectorAll('.page').forEach((p) => (p.hidden = p.id !== 'page-' + page));
    document.querySelectorAll('.nav-link').forEach((a) => a.classList.toggle('active', a.dataset.page === page));
    if (page === 'models') loadRegistry();
    if (page === 'library') renderLibrary();
    if (page === 'settings') renderSettings();
    window.scrollTo(0, 0);
  }

  function renderShellPages() {
    if (el.freeModeBadge && state.config) {
      el.freeModeBadge.textContent = state.config.freeMode ? t('freeMode.on') : t('freeMode.off');
      el.freeModeBadge.classList.toggle('off', !state.config.freeMode);
    }
    renderSettings();
    renderModels();
    renderLibrary();
  }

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
    const reg = state.registry;
    if (!reg) {
      el.modelsList.innerHTML = '<p class="empty">…</p>';
      return;
    }
    if (el.statusLegend) {
      el.statusLegend.innerHTML = (reg.statusVocabulary || [])
        .map((st) => `<span class="status-chip s-${st.toLowerCase()}">${st}</span>`)
        .join('');
    }
    el.modelsList.innerHTML = reg.models
      .map((m) => {
        const note = m.costNote ? m.costNote[state.lang] || m.costNote.ar : '';
        const limits = m.limits ? m.limits[state.lang] || m.limits.ar : '';
        const blocked = m.available ? '' : `<span class="blocked">${t('label.blocked')}: ${m.blockedReason || ''}</span>`;
        return `<article class="model-card">
          <div class="model-top">
            <span class="model-name">${m.name}</span>
            <span class="model-dev">${m.developer} · v${m.version}</span>
            <span class="status-chip s-${String(m.status).toLowerCase()}">${t('status.' + m.status)}</span>
          </div>
          <div class="model-meta">
            <span>${t('label.modes')}: ${(m.modes || []).join(' · ')}</span>
            <span>${t('label.res')}: ${(m.resolutions || []).join(' · ')}</span>
            <span>${t('label.duration')}: ${m.duration || '—'}</span>
            <span>${t('label.license')}: ${m.license || '—'}</span>
            <span>${t('label.gpu')}: ${m.gpu || '—'}</span>
            <span>${t('label.verified')}: ${m.lastVerified || t('label.never')}</span>
            ${blocked}
          </div>
          ${note ? `<p class="model-note">${note}</p>` : ''}
          ${limits ? `<p class="model-note" style="color:var(--muted)">${limits}</p>` : ''}
          <div class="model-links">
            ${m.repo ? `<a href="${m.repo}" target="_blank" rel="noopener">repo</a>` : ''}
            ${m.docs ? `<a href="${m.docs}" target="_blank" rel="noopener">docs</a>` : ''}
            ${m.api ? `<span class="muted">${m.api}</span>` : ''}
          </div>
        </article>`;
      })
      .join('');
  }

  async function renderLibrary() {
    if (!el.libraryGrid) return;
    if (state.config && state.config.storage && el.storageNote) {
      const st = state.config.storage;
      el.storageNote.textContent =
        state.lang === 'ar'
          ? `التخزين الحالي: ${st.driver} — دائم؟ ${st.durable ? 'أيوه' : 'لأ'}. ${st.note}`
          : `Storage driver: ${st.driver} — durable? ${st.durable ? 'yes' : 'no'}. ${st.note}`;
    }
    try {
      const { items } = await (await fetch('/api/gallery?limit=60')).json();
      const list = items || [];
      el.libraryEmpty.hidden = list.length > 0;
      el.libraryGrid.innerHTML = '';
      list.forEach((it) => {
        const tile = document.createElement('div');
        tile.className = 'tile';
        const isVideo = it.type === 'video';
        tile.innerHTML = `
          <div class="thumb">
            ${isVideo
              ? `<video src="${it.url}" ${it.poster ? `poster="${it.poster}"` : ''} muted loop playsinline preload="metadata"></video>`
              : `<img src="${it.url}" alt="" loading="lazy" />`}
            <span class="badge">${it.uploaded ? 'upload' : isVideo ? 'video' : 'image'}</span>
          </div>
          <div class="tile-body">
            <p class="tile-title">${escapeHtml(it.prompt || '—')}</p>
            <div class="tile-meta">
              <span>${it.width ? `${it.width}×${it.height}` : ''}${it.duration ? ` · ${it.duration}s` : ''}</span>
              <a class="mini" href="${it.url}?download=1" download title="download">↓</a>
            </div>
          </div>`;
        tile.addEventListener('click', () => openLightbox(it));
        el.libraryGrid.appendChild(tile);
      });
    } catch {
      /* ignore */
    }
  }

  function renderSettings() {
    if (!el.settingsBody || !state.config) return;
    const cfg = state.config;
    const st = cfg.storage || {};
    const rows = [
      [t('freeMode.label'), cfg.freeMode ? `<span class="ok">${t('yes')}</span>` : `<span class="warn">${t('no')}</span>`],
      [t('storage.driver'), `${st.driver || '—'} — ${t('storage.durable')}: ${st.durable ? `<span class="ok">${t('yes')}</span>` : `<span class="warn">${t('no')}</span>`}`],
      [t('storage.planned'), st.planned || '—'],
      [t('models.count'), String((cfg.registry && cfg.registry.count) || 0)],
      [t('updated'), (cfg.registry && cfg.registry.updatedAt) || '—'],
    ];
    el.settingsBody.innerHTML = rows
      .map(([k, v]) => `<div class="settings-row"><span class="muted">${k}</span><span>${v}</span></div>`)
      .join('');
  }

  if (el.langBtn) {
    el.langBtn.addEventListener('click', () => {
      state.lang = state.lang === 'ar' ? 'en' : 'ar';
      localStorage.setItem('ovs.lang', state.lang);
      applyLang();
    });
  }
  window.addEventListener('hashchange', route);

  boot();
})();
