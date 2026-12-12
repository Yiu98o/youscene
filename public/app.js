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
  };

  const state = {
    mode: 'image',
    aspect: '1:1',
    config: null,
    pollTimer: null,
    currentJob: null,
    busy: false,
  };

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

    // provider pill
    const freeSec = cfg.image.freeIntervalSeconds;
    el.pill.querySelector('span').textContent = freeSec
      ? `صور مجانية · صورة كل ${freeSec}ث`
      : 'صور مجانية · بدون حدود';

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

    // video providers
    el.videoProvider.innerHTML = '';
    (cfg.video.providers || []).forEach((p) => {
      const o = document.createElement('option');
      o.value = p.id;
      o.textContent = p.configured ? `${p.label} · جاهز` : `${p.label} · محتاج مفتاح`;
      el.videoProvider.appendChild(o);
    });

    el.prompt.addEventListener('input', updateCount);
    updateCount();
    loadGallery();
    renderMode();
  }

  /* ─────────── mode ─────────── */
  function renderMode() {
    const isVideo = state.mode === 'video';
    el.videoField.hidden = !isVideo;

    if (state.mode === 'image') {
      el.hint.textContent = state.config && state.config.image.freeIntervalSeconds
        ? `المزوّد المجاني بيسمح بصورة كل ${state.config.image.freeIntervalSeconds} ثانية — الاستوديو بيمشي بالدور لوحده.`
        : 'الصور شغّالة من غير أي مفتاح.';
      el.generate.disabled = false;
      el.generate.querySelector('.label').textContent = 'ولّد صورة';
    } else if (state.mode === 'motion') {
      el.hint.textContent = 'بنولّد الصورة الأول، بعدين بنعمل عليها حركة كاميرا سينمائية (ffmpeg محلي) — من غير أي مفتاح.';
      el.generate.disabled = false;
      el.generate.querySelector('.label').textContent = 'ولّد مشهد';
    } else {
      const configured = ((state.config && state.config.video.providers) || []).filter(
        (p) => p.configured && p.id !== 'motion'
      );
      el.hint.textContent = configured.length
        ? 'الفيديو بالذكاء الاصطناعي بيشتغل على المزوّد اللي مفتاحه متظبط في .env.'
        : 'مفيش مفتاح مزوّد فيديو متظبط. ضيف مفتاح Replicate أو fal.ai في ملف .env — أو استخدم «حركة سينمائية» اللي شغّالة من غير مفتاح.';
      el.generate.disabled = false;
      el.generate.querySelector('.label').textContent = 'ولّد فيديو';
    }
  }

  el.tabs.addEventListener('click', (e) => {
    const tab = e.target.closest('.tab');
    if (!tab) return;
    [...el.tabs.children].forEach((t) => t.classList.toggle('active', t === tab));
    state.mode = tab.dataset.mode;
    renderMode();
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
    if (prompt.length < 3) {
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
    };
    if (state.mode === 'video') body.provider = el.videoProvider.value;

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
    el.galleryCount.textContent = items.length ? `${items.length} عنصر` : '';
    el.empty.hidden = items.length > 0;
    el.grid.innerHTML = '';
    items.forEach((it) => {
      const tile = document.createElement('div');
      tile.className = 'tile';
      const isVideo = it.type === 'video';
      tile.innerHTML = `
        ${isVideo
          ? `<video src="${it.url}" ${it.poster ? `poster="${it.poster}"` : ''} muted loop playsinline preload="metadata"></video>`
          : `<img src="${it.url}" alt="" loading="lazy" />`}
        <span class="badge">${isVideo ? 'فيديو' : 'صورة'}</span>
        <div class="ov">
          <p>${escapeHtml(it.prompt || '')}</p>
          <a class="mini" href="${it.url}?download=1" download title="تحميل">↓</a>
        </div>`;
      tile.querySelector('.ov a').addEventListener('click', (e) => e.stopPropagation());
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
