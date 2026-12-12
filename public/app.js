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
  };

  const state = {
    mode: 'motion',
    aspect: '1:1',
    config: null,
    pollTimer: null,
    currentJob: null,
    busy: false,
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
      const ok = Boolean(sel && sel.configured);
      el.hint.textContent = !sel
        ? 'مفيش موديلات فيديو متاحة. كل حاجة مجانية شغّالة من غير مفتاح — استخدم «حركة سينمائية».'
        : ok
          ? hasUpload
            ? `${sel.label} بياخد الصورة المرفوعة كأول فريم (image-to-video) ويحرّكها حسب البرومبت.`
            : `${sel.label} جاهز عبر ${sel.via || 'المزوّد'}. ده اختياري — الحركة السينمائية المجانية موجودة في تاب تاني.`
          : `${sel.label} محتاج مفتاح (${(sel.keys && sel.keys.join(' أو ')) || sel.keyName || 'API key'}). ده اختياري تمامًا ومش مطلوب — «حركة سينمائية» المجانية شغّالة من غير أي مفتاح.`;
      if (el.keyNote) {
        el.keyNote.hidden = ok || !sel;
        el.keyNote.textContent = !ok && sel ? `محتاج مفتاح ${(sel.keys && sel.keys[0]) || sel.keyName || 'API key'} — اختياري` : '';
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

  boot();
})();
