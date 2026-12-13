/* OpenVideo Studio — stage 3: connections, usage, admin, help */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const L = (ar, en) => (localStorage.getItem('ovs.lang') === 'en' ? en : ar);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtBytes = (b) => {
    if (!b && b !== 0) return '—';
    if (b >= 1073741824) return (b / 1073741824).toFixed(2) + ' GB';
    if (b >= 1048576) return (b / 1048576).toFixed(1) + ' MB';
    return Math.max(1, Math.round(b / 1024)) + ' KB';
  };
  const fmtDate = (s) => (s ? new Date(s).toLocaleString(L('ar-EG', 'en-GB'), { dateStyle: 'medium', timeStyle: 'short' }) : '—');
  const toast = (msg) => {
    const t = $('#toast');
    if (!t) return;
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (t.hidden = true), 3200);
  };

  async function api(path, opts) {
    const r = await fetch(path, Object.assign({ headers: { 'content-type': 'application/json' } }, opts || {}));
    let body = null;
    try { body = await r.json(); } catch { body = null; }
    return { ok: r.ok, status: r.status, body: body || {} };
  }

  /* ─────────── admin gate ─────────── */
  function loginForm(container, onDone) {
    container.innerHTML = `
      <div class="card pad gate">
        <h3>${L('لوحة المشرف', 'Admin')}</h3>
        <p class="muted">${L('الصفحة دي مقفولة بكلمة مرور المشرف (ADMIN_TOKEN). الزائر العادي مش بيقدر يوصلها.', 'This page is locked with the admin password (ADMIN_TOKEN). A normal visitor cannot reach it.')}</p>
        <div class="gate-row">
          <input type="password" id="adminPass" placeholder="${L('كلمة مرور المشرف', 'Admin password')}" autocomplete="current-password" />
          <button class="primary" id="adminGo" type="button">${L('دخول', 'Sign in')}</button>
        </div>
        <p class="muted" id="gateMsg"></p>
      </div>`;
    $('#adminGo').addEventListener('click', async () => {
      const token = $('#adminPass').value;
      if (!token) return;
      const res = await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ token }) });
      if (res.ok) { onDone(); return; }
      $('#gateMsg').textContent = res.body.error || L('الدخول فشل', 'Sign-in failed');
    });
    $('#adminPass').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#adminGo').click(); });
  }

  /* ─────────── connections ─────────── */
  async function renderConnections() {
    const box = $('#connectionsBody');
    if (!box) return;
    box.innerHTML = '<p class="muted">…</p>';
    const res = await api('/api/connections');
    if (res.status === 503) {
      box.innerHTML = `<div class="card pad"><b>${L('مش متظبط', 'Not configured')}</b><p class="muted">${esc(res.body.error)}</p></div>`;
      return;
    }
    if (res.status === 403) { loginForm(box, renderConnections); return; }
    const providers = res.body.providers || [];
    box.innerHTML = providers.map((p) => `
      <article class="card pad prov" data-prov="${esc(p.id)}">
        <div class="prov-head">
          <b>${esc(p.label)}</b>
          <span class="avail-chip ${p.configured ? 'a-usable' : 'a-needs_key'}">${p.configured ? L('متظبط', 'configured') : L('مش متظبط', 'not configured')}</span>
        </div>
        <div class="prov-meta">
          <span><b>${L('المتغيرات', 'Env vars')}:</b> <code dir="ltr">${esc(p.env.join(' , '))}</code>${p.extraEnv && p.extraEnv.length ? ` + <code dir="ltr">${esc(p.extraEnv.join(' , '))}</code>` : ''}</span>
          ${p.configured ? `<span><b>${L('المصدر', 'Source')}:</b> ${p.source === 'env' ? L('متغير بيئة على السيرفر', 'server env var') + ' <code dir="ltr">' + esc(p.sourceVar || '') + '</code>' : L('محفوظ على السيرفر', 'stored server-side')}</span>
          <span><b>${L('بصمة', 'Fingerprint')}:</b> <code dir="ltr">${esc(p.fingerprint || '')}</code></span>` : ''}
          ${p.usedBy && p.usedBy.length ? `<span><b>${L('بيشغّل', 'Powers')}:</b> ${esc(p.usedBy.join(' · '))}</span>` : ''}
        </div>
        <p class="model-note">${esc((p.note && (p.note[localStorage.getItem('ovs.lang') === 'en' ? 'en' : 'ar'] || p.note.ar)) || '')}</p>
        <div class="prov-actions">
          ${p.testable ? `<button class="btn" data-act="test">${L('اختبر الاتصال', 'Test connection')}</button>` : `<span class="muted">${L('مفيش اختبار آمن بدون تشغيل مدفوع', 'No safe test without a paid run')}</span>`}
          ${p.removable ? `<button class="btn danger" data-act="remove">${L('شيل المفتاح', 'Remove key')}</button>` : ''}
        </div>
        ${!p.configured ? `<div class="gate-row">
          <input type="password" data-role="key" placeholder="${L('الصق المفتاح هنا', 'Paste the key here')}" autocomplete="off" />
          <button class="btn accent" data-act="save">${L('احفظ', 'Save')}</button>
        </div>` : ''}
        <p class="muted" data-role="result"></p>
      </article>`).join('');

    box.querySelectorAll('.prov').forEach((card) => {
      const id = card.dataset.prov;
      const out = card.querySelector('[data-role=result]');
      const test = card.querySelector('[data-act=test]');
      if (test) test.addEventListener('click', async () => {
        test.disabled = true;
        out.textContent = L('بيكلم المزوّد…', 'Calling the provider…');
        const r = await api('/api/connections/test', { method: 'POST', body: JSON.stringify({ provider: id }) });
        const b = r.body || {};
        out.className = b.ok ? 'ok' : 'bad';
        out.textContent = `${b.ok ? '✓' : '✕'} ${b.message || ''}${b.ms ? ' · ' + b.ms + 'ms' : ''}`;
        test.disabled = false;
      });
      const save = card.querySelector('[data-act=save]');
      if (save) save.addEventListener('click', async () => {
        const v = card.querySelector('[data-role=key]').value.trim();
        if (!v) return;
        const r = await api('/api/connections', { method: 'POST', body: JSON.stringify({ provider: id, key: v }) });
        if (r.ok) { toast(L('المفتاح اتحفظ على السيرفر', 'Key stored server-side')); renderConnections(); }
        else { out.className = 'bad'; out.textContent = r.body.error || L('الحفظ فشل', 'Save failed'); }
      });
      const rm = card.querySelector('[data-act=remove]');
      if (rm) rm.addEventListener('click', async () => {
        if (!confirm(L('تشيل المفتاح؟', 'Remove this key?'))) return;
        const r = await api('/api/connections/' + encodeURIComponent(id), { method: 'DELETE' });
        if (r.ok) { toast(L('اتشال', 'Removed')); renderConnections(); }
        else { out.className = 'bad'; out.textContent = r.body.error || L('المسح فشل', 'Remove failed'); }
      });
    });
  }

  /* ─────────── usage ─────────── */
  async function renderUsage() {
    const box = $('#usageBody');
    if (!box) return;
    const { body } = await api('/api/usage');
    const st = body.storage || {};
    const u = body.usage || { totals: {}, failures: {}, daily: {} };
    const pct = st.quotaBytes ? Math.min(100, (st.bytes / st.quotaBytes) * 100) : 0;
    const models = Object.keys(Object.assign({}, u.totals, u.failures));
    const rows = models.length
      ? models.map((m) => `<tr><td>${esc(m)}</td><td>${u.totals[m] || 0}</td><td>${u.failures[m] || 0}</td></tr>`).join('')
      : `<tr><td colspan="3" class="muted">${L('لسه مفيش توليد', 'No generations yet')}</td></tr>`;
    const priceRows = Object.entries(body.prices || {}).map(([id, p]) => `<li><b>${esc(id)}</b>: ${esc((p.note && (p.note[localStorage.getItem('ovs.lang') === 'en' ? 'en' : 'ar'] || p.note.ar)) || '')} <span class="muted">· ${L('آخر تحقق', 'verified')} ${esc(p.lastVerified || '—')}</span></li>`).join('') || `<li class="muted">—</li>`;
    const daily = Object.entries(u.daily || {}).slice(-7).map(([d, m]) => `<li><bdir dir="ltr">${esc(d)}</bdir>: ${esc(Object.entries(m).map(([k, v]) => k + ' ×' + v).join(' · '))}</li>`).join('') || `<li class="muted">—</li>`;
    box.innerHTML = `
      <div class="usage-grid">
        <div class="card pad">
          <h3>${L('التوليد لكل موديل', 'Generations per model')}</h3>
          <table class="tbl"><thead><tr><th>${L('الموديل', 'Model')}</th><th>${L('نجح', 'Done')}</th><th>${L('فشل', 'Failed')}</th></tr></thead><tbody>${rows}</tbody></table>
          <p class="muted">${L('آخر 7 أيام', 'Last 7 days')}</p><ul class="plain">${daily}</ul>
        </div>
        <div class="card pad">
          <h3>${L('التخزين', 'Storage')}</h3>
          <p class="big">${fmtBytes(st.bytes || 0)} <span class="muted">/ ${fmtBytes(st.quotaBytes || 0)}</span></p>
          <div class="bar"><span style="width:${pct.toFixed(2)}%"></span></div>
          <p class="muted">${L('الحد من خطة Supabase المجانية', 'Free Supabase plan limit')} — <a href="${esc(st.quotaSource || 'https://supabase.com/pricing')}" target="_blank" rel="noopener">supabase.com/pricing</a></p>
          <p class="muted">${L('السواق', 'Driver')}: ${esc(st.driver || '—')} · ${L('دائم', 'durable')}: ${st.durable ? L('أيوه', 'yes') : L('لأ', 'no')} · ${L('عناصر', 'items')}: ${st.items || 0}</p>
        </div>
        <div class="card pad">
          <h3>${L('الحصص والحدود', 'Quotas and limits')}</h3>
          <ul class="plain">
            <li>${L('توليد', 'Generations')}: ${body.limits.generatePerHour} / ${L('ساعة لكل IP', 'hour per IP')}</li>
            <li>${L('رفع صور', 'Uploads')}: ${body.limits.uploadPerHour} / ${L('ساعة', 'hour')}</li>
            <li>${L('تحسين برومبت', 'Prompt enhance')}: ${body.limits.enhancePerHour} / ${L('ساعة', 'hour')}</li>
            <li>${L('الطابور', 'Queue')}: ${body.queue.waiting} ${L('في الانتظار', 'waiting')}${body.queue.running ? L(' · واحدة شغالة', ' · one running') : ''}</li>
            <li>${L('الصور المجانية', 'Free images')}: ${body.limits.imageIntervalSeconds ? L('صورة كل ' + body.limits.imageIntervalSeconds + ' ثانية', 'one every ' + body.limits.imageIntervalSeconds + 's') : L('بدون فاصل (توكن)', 'no interval (token)')}</li>
          </ul>
        </div>
        <div class="card pad">
          <h3>${L('تكلفة التشغيل المدفوع', 'What a paid run costs')}</h3>
          <ul class="plain">${priceRows}</ul>
          <p class="muted">${L('أرقام من WaveSpeed نفسه وقت آخر تحقق. مفيش تشغيل مدفوع بيحصل من غير موافقة.', 'Figures from WaveSpeed at last verification. No paid run happens without approval.')}</p>
        </div>
      </div>`;
  }

  /* ─────────── admin ─────────── */
  async function renderAdmin() {
    const box = $('#adminBody');
    if (!box) return;
    const res = await api('/api/admin/state');
    if (res.status === 503) { box.innerHTML = `<div class="card pad"><b>${L('مش متظبط', 'Not configured')}</b><p class="muted">${esc(res.body.error)}</p></div>`; return; }
    if (res.status === 403) { loginForm(box, renderAdmin); return; }
    const s = res.body;
    const models = s.models || [];
    box.innerHTML = `
      <div class="card pad">
        <div class="admin-head"><h3>${L('الموديلات', 'Models')}</h3><button class="btn ghost" id="adminOut">${L('خروج', 'Sign out')}</button></div>
        <table class="tbl">
          <thead><tr><th>${L('الموديل', 'Model')}</th><th>${L('الحالة', 'Status')}</th><th>${L('آخر تحقق', 'Last verified')}</th><th>${L('شغّال', 'Enabled')}</th><th></th></tr></thead>
          <tbody>${models.map((m) => `<tr>
            <td>${esc(m.name)}<div class="muted">${esc(m.id)}</div></td>
            <td><span class="status-chip s-${esc(String(m.status || '').toLowerCase())}">${esc(m.status || '—')}</span><div class="muted">${esc((m.availabilityLabel && (m.availabilityLabel[localStorage.getItem('ovs.lang') === 'en' ? 'en' : 'ar'] || m.availabilityLabel.ar)) || '')}</div></td>
            <td>${esc(m.lastVerified || '—')}</td>
            <td><button class="toggle ${m.enabled ? 'on' : ''}" data-toggle="${esc(m.id)}"><span></span></button></td>
            <td><button class="btn sm" data-verify="${esc(m.id)}">${L('حدّث التحقق', 'Mark verified')}</button></td>
          </tr>`).join('')}</tbody>
        </table>
      </div>
      <div class="usage-grid">
        <div class="card pad">
          <h3>${L('المزوّدون', 'Providers')}</h3>
          <ul class="plain">${(s.providers || []).map((p) => `<li><b>${esc(p.label)}</b> — ${p.configured ? L('متظبط', 'configured') : L('مش متظبط', 'not configured')} ${p.fingerprint ? `<code dir="ltr">${esc(p.fingerprint)}</code>` : ''}</li>`).join('')}</ul>
          <p class="muted">${L('التحكم الكامل في المفاتيح في صفحة الاتصالات.', 'Full key control is on the Connections page.')}</p>
        </div>
        <div class="card pad">
          <h3>${L('آخر المهام', 'Recent jobs')}</h3>
          <table class="tbl"><thead><tr><th>${L('الموديل', 'Model')}</th><th>${L('الحالة', 'State')}</th><th>${L('الوقت', 'Time')}</th><th>${L('خطأ', 'Error')}</th></tr></thead><tbody>
          ${(s.jobs || []).slice(0, 15).map((j) => `<tr><td>${esc(j.model || j.modelId || '—')}</td><td>${esc(j.state)}</td><td class="muted">${esc(fmtDate(j.createdAt))}</td><td class="muted">${esc((j.error && j.error.message) || '')}</td></tr>`).join('') || `<tr><td colspan="4" class="muted">—</td></tr>`}
          </tbody></table>
        </div>
      </div>`;

    box.querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', async () => {
      const id = b.dataset.toggle;
      const on = !b.classList.contains('on');
      const r = await api('/api/admin/model', { method: 'POST', body: JSON.stringify({ id, enabled: on }) });
      if (r.ok) { toast(on ? L('الموديل اتفعّل', 'Model enabled') : L('الموديل اتقفل', 'Model disabled')); renderAdmin(); }
      else toast(r.body.error || 'failed');
    }));
    box.querySelectorAll('[data-verify]').forEach((b) => b.addEventListener('click', async () => {
      const r = await api('/api/admin/verify', { method: 'POST', body: JSON.stringify({ id: b.dataset.verify }) });
      if (r.ok) { toast(L('تاريخ التحقق اتحدّث', 'Verification date updated')); renderAdmin(); }
      else toast(r.body.error || 'failed');
    }));
    const out = $('#adminOut');
    if (out) out.addEventListener('click', async () => { await api('/api/admin/logout', { method: 'POST' }); renderAdmin(); });
  }

  /* ─────────── help ─────────── */
  async function renderHelp() {
    const box = $('#helpBody');
    if (!box) return;
    const { body } = await api('/api/help');
    const lang = localStorage.getItem('ovs.lang') === 'en' ? 'en' : 'ar';
    const fm = body.freeMode || {};
    box.innerHTML = `
      <div class="card pad">
        <h3>FREE MODE</h3>
        <p>${esc((fm.on ? fm.what[lang] : fm.off[lang]) || '')}</p>
      </div>
      <div class="card pad">
        <h3>${L('المتغيرات اللي كل مزوّد محتاجها', 'Env vars each provider needs')}</h3>
        <table class="tbl"><thead><tr><th>${L('المزوّد', 'Provider')}</th><th>${L('المتغيرات', 'Env vars')}</th><th>${L('بيشغّل', 'Powers')}</th></tr></thead><tbody>
        ${(body.providers || []).map((p) => `<tr><td>${esc(p.label)}</td><td><code dir="ltr">${esc(p.env.join(' , '))}${p.extraEnv && p.extraEnv.length ? ' , ' + esc(p.extraEnv.join(' , ')) : ''}</code></td><td class="muted">${esc((p.usedBy || []).join(' · ') || '—')}</td></tr>`).join('')}
        </tbody></table>
        <p class="muted">${L('المفاتيح بتتحط في متغيرات بيئة السيرفر أو من صفحة الاتصالات، وبتتحفظ على السيرفر بس — مش في المتصفح ولا في أي لوج.', 'Keys go in the server environment or on the Connections page, and stay server-side — never in the browser or in a log.')}</p>
      </div>
      <div class="card pad">
        <h3>${L('الحدود', 'Limits')}</h3>
        <ul class="plain">
          <li>${L('توليد', 'Generate')}: ${body.limits.generatePerHour} / ${L('ساعة لكل IP', 'hour per IP')}</li>
          <li>${L('رفع', 'Upload')}: ${body.limits.uploadPerHour} / ${L('ساعة', 'hour')} · ${L('أقصى حجم', 'max size')} ${body.upload.maxMB} MB · ${L('أقصى ضلع', 'max edge')} ${body.upload.maxEdge}px</li>
          <li>${L('طابور', 'Queue cap')}: ${body.limits.queueCap}</li>
        </ul>
      </div>`;
  }

  const ROUTES = { connections: renderConnections, usage: renderUsage, admin: renderAdmin, help: renderHelp };
  function run() {
    const page = (location.hash || '').replace('#', '');
    if (ROUTES[page]) ROUTES[page]();
  }
  window.addEventListener('hashchange', run);
  setTimeout(run, 600);
})();
