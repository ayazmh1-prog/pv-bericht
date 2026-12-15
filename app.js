/* PV-Bericht – Oberfläche. Alle Daten bleiben auf dem Gerät (localStorage). */
(function () {
  'use strict';
  const { parseAppointment, TEMPLATES, missingOf, evaluateTab, buildMessage, emptyTab, formatDate } = window.PVB;

  const DRAFT_KEY = 'pvb_draft_v1';
  const HIST_KEY = 'pvb_history_v1';
  const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
  const CUSTOMER_KEYS = ['kunde', 'von', 'bis', 'adresse', 'kwp', 'kwh', 'module'];
  const OPTIONAL = { bis: true };

  const $ = (s) => document.querySelector(s);
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  /* ---------- Zustand ---------- */
  function newState() {
    return {
      sessionId: uid(),
      fromHistory: false,
      tab: 'AC',
      customer: { kunde: '', von: '', bis: '', adresse: '', kwp: '', kwh: '', module: '' },
      tabs: { AC: emptyTab(), DC: emptyTab() },
    };
  }
  function loadJSON(key, fallback) {
    try { const x = JSON.parse(localStorage.getItem(key)); return x == null ? fallback : x; } catch (e) { return fallback; }
  }
  let state = Object.assign(newState(), loadJSON(DRAFT_KEY, {}));
  let saveTimer = null;
  function persist() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => localStorage.setItem(DRAFT_KEY, JSON.stringify(state)), 200);
  }
  const tabState = () => state.tabs[state.tab];
  const vals = (id) => (tabState().values[id] = tabState().values[id] || {});

  /* ---------- Kundendaten ---------- */
  const custInputs = [...document.querySelectorAll('[data-c]')];

  function renderCustomer() {
    custInputs.forEach((el) => { el.value = state.customer[el.dataset.c] || ''; });
    markCustomer();
  }
  function markCustomer() {
    custInputs.forEach((el) => {
      el.classList.toggle('missing', !OPTIONAL[el.dataset.c] && !el.value.trim());
    });
  }
  // Werte aus den Kundendaten in verknüpfte Lücken übernehmen (nur wenn leer oder noch der alte Wert)
  function propagate(key, oldVal, newVal) {
    for (const tabName of ['AC', 'DC']) {
      for (const tpl of TEMPLATES[tabName]) {
        const tokens = tpl.layout.filter((t) => typeof t === 'object').concat(tpl.extra ? [tpl.extra] : []);
        for (const t of tokens) {
          if (t.link !== key) continue;
          const vv = (state.tabs[tabName].values[tpl.id] = state.tabs[tabName].values[tpl.id] || {});
          const cur = (vv[t.f] || '').trim();
          if (!cur || cur === (oldVal || '').trim()) vv[t.f] = newVal;
        }
      }
    }
  }
  function setCustomer(key, value) {
    const old = state.customer[key];
    state.customer[key] = value;
    propagate(key, old, value);
  }
  custInputs.forEach((el) => {
    el.addEventListener('input', () => {
      setCustomer(el.dataset.c, el.value);
      markCustomer();
      syncLinkedInputs();
      update();
    });
  });

  /* ---------- Arbeiten ---------- */
  const itemsEl = $('#items');

  function makeInput(tplId, tok) {
    const inp = document.createElement('input');
    inp.dataset.id = tplId;
    inp.dataset.f = tok.f;
    inp.placeholder = tok.ph || '';
    inp.autocomplete = 'off';
    inp.setAttribute('autocorrect', 'off');
    inp.style.width = (tok.w || 8) + 1.5 + 'ch';
    if (tok.num) inp.inputMode = 'decimal';
    inp.value = vals(tplId)[tok.f] || '';
    inp.addEventListener('input', () => { vals(tplId)[tok.f] = inp.value; update(); });
    return inp;
  }

  function renderItems() {
    itemsEl.innerHTML = '';
    const ts = tabState();
    for (const tpl of TEMPLATES[state.tab]) {
      const row = document.createElement('div');
      row.className = 'item';
      row.dataset.id = tpl.id;

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'check';
      cb.checked = !!ts.checked[tpl.id];
      cb.setAttribute('aria-label', 'تم التنفيذ');
      cb.addEventListener('change', () => { ts.checked[tpl.id] = cb.checked; update(); });

      const sent = document.createElement('div');
      sent.className = 'sentence';
      sent.lang = 'de';
      for (const tok of tpl.layout) {
        if (typeof tok === 'string') sent.appendChild(document.createTextNode(tok));
        else sent.appendChild(makeInput(tpl.id, tok));
      }
      if (tpl.select) {
        const sel = document.createElement('select');
        sel.dataset.id = tpl.id;
        sel.dataset.f = tpl.select.f;
        const o0 = document.createElement('option');
        o0.value = ''; o0.textContent = '— Speicher wählen —';
        sel.appendChild(o0);
        for (const [val, label] of tpl.select.options) {
          const o = document.createElement('option');
          o.value = val; o.textContent = label;
          sel.appendChild(o);
        }
        sel.value = vals(tpl.id)[tpl.select.f] || '';
        sel.addEventListener('change', () => { vals(tpl.id)[tpl.select.f] = sel.value; update(); });
        sent.appendChild(sel);
      }
      if (tpl.extra) {
        const sub = document.createElement('label');
        sub.className = 'sub';
        sub.dataset.extraFor = tpl.id;
        sub.appendChild(document.createTextNode(tpl.extra.label + ' '));
        sub.appendChild(makeInput(tpl.id, tpl.extra));
        sent.appendChild(sub);
      }
      // Tippen auf den Text (nicht auf Felder) hakt an
      sent.addEventListener('click', (e) => {
        if (e.target === sent) { cb.checked = !cb.checked; cb.dispatchEvent(new Event('change')); }
      });

      row.append(cb, sent);
      itemsEl.appendChild(row);
    }

    // Eigene Zeilen
    for (const c of ts.custom) {
      const row = document.createElement('div');
      row.className = 'item';
      row.dataset.id = c.id;
      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.className = 'check'; cb.checked = !!c.checked;
      cb.addEventListener('change', () => { c.checked = cb.checked; update(); });
      const sent = document.createElement('div');
      sent.className = 'sentence';
      const inp = document.createElement('input');
      inp.className = 'custom-input';
      inp.dataset.id = c.id; inp.dataset.f = 'text';
      inp.placeholder = 'Eigene Arbeit (auf Deutsch) …';
      inp.lang = 'de';
      inp.value = c.text || '';
      inp.addEventListener('input', () => { c.text = inp.value; update(); });
      sent.appendChild(inp);
      const del = document.createElement('button');
      del.type = 'button'; del.className = 'del'; del.textContent = '🗑️'; del.setAttribute('aria-label', 'حذف السطر');
      del.addEventListener('click', () => {
        ts.custom = ts.custom.filter((x) => x !== c);
        renderItems(); update();
      });
      row.append(cb, sent, del);
      itemsEl.appendChild(row);
    }
  }

  function syncLinkedInputs() {
    itemsEl.querySelectorAll('input[data-f]').forEach((inp) => {
      const id = inp.dataset.id, f = inp.dataset.f;
      const tv = tabState().values[id];
      if (tv && document.activeElement !== inp && tv[f] !== undefined) inp.value = tv[f];
    });
  }

  $('#btnAddCustom').addEventListener('click', () => {
    const c = { id: 'c_' + uid(), text: '', checked: true };
    tabState().custom.push(c);
    renderItems(); update();
    const inp = itemsEl.querySelector(`input[data-id="${c.id}"]`);
    if (inp) inp.focus();
  });

  /* ---------- Tabs ---------- */
  document.querySelectorAll('.tab').forEach((b) => {
    b.addEventListener('click', () => { state.tab = b.dataset.tab; renderTab(); update(); });
  });
  function renderTab() {
    document.querySelectorAll('.tab').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === state.tab);
      b.setAttribute('aria-selected', b.dataset.tab === state.tab);
    });
    $('#tabLabel').textContent = state.tab;
    $('#abschluss').checked = !!tabState().abschluss;
    renderItems();
  }
  $('#abschluss').addEventListener('change', (e) => { tabState().abschluss = e.target.checked; update(); });

  /* ---------- Prüfen + Vorschau ---------- */
  let current = { text: '', ok: false };
  function update() {
    const ts = tabState();
    const { lines, errors } = evaluateTab(state.tab, ts);
    const bad = new Set(errors.map((e) => e.id + '|' + e.field));

    itemsEl.querySelectorAll('.item').forEach((row) => {
      const id = row.dataset.id;
      const isCustom = id.startsWith('c_');
      const on = isCustom ? !!(ts.custom.find((c) => c.id === id) || {}).checked : !!ts.checked[id];
      row.classList.toggle('on', on);
      row.classList.toggle('err', errors.some((e) => e.id === id));
      row.querySelectorAll('[data-f]').forEach((el) => el.classList.toggle('invalid', bad.has(id + '|' + el.dataset.f)));
      const extra = row.querySelector('[data-extra-for]');
      if (extra) {
        const tpl = TEMPLATES[state.tab].find((t) => t.id === id);
        extra.hidden = !tpl.extra.showIf(vals(id));
      }
    });

    const text = buildMessage(state.customer, state.tab, ts);
    $('#preview').textContent = text;

    let hint = '';
    if (errors.length) hint = '⛔ أكمل الحقول الحمراء في الأعمال المحددة قبل النسخ.';
    else if (!lines.length) hint = 'حدّد عملاً واحداً على الأقل.';
    const hintEl = $('#errorHint');
    hintEl.textContent = hint;
    hintEl.hidden = !hint;

    current = { text, ok: !hint };
    $('#btnCopy').disabled = !current.ok;
    $('#btnShare').disabled = !current.ok;
    $('#btnSave').disabled = !current.ok;
    $('#editBanner').hidden = !state.fromHistory;
    persist();
  }

  /* ---------- Kopieren / Teilen ---------- */
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.hidden = true; }, 2200);
  }
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
      ta.remove();
      return ok;
    }
  }
  $('#btnCopy').addEventListener('click', async () => {
    if (!current.ok) return;
    if (await copyText(current.text)) { saveToHistory(); toast('✅ تم النسخ'); }
    else toast('تعذّر النسخ');
  });
  $('#btnShare').addEventListener('click', async () => {
    if (!current.ok) return;
    if (navigator.share) {
      try { await navigator.share({ text: current.text }); saveToHistory(); }
      catch (e) { if (e && e.name !== 'AbortError') toast('تعذّرت المشاركة'); }
    } else {
      saveToHistory();
      window.location.href = 'https://wa.me/?text=' + encodeURIComponent(current.text);
    }
  });

  /* ---------- Verlauf ---------- */
  const getHistory = () => loadJSON(HIST_KEY, []);
  const setHistory = (h) => localStorage.setItem(HIST_KEY, JSON.stringify(h));

  function saveToHistory(showToast) {
    if (!current.ok) return;
    const h = getHistory();
    const id = state.sessionId + '-' + state.tab;
    const entry = {
      id, sessionId: state.sessionId, tab: state.tab, savedAt: Date.now(),
      kunde: state.customer.kunde || '', datum: formatDate(state.customer, tabState().abschluss),
      text: current.text,
      state: JSON.parse(JSON.stringify({ customer: state.customer, tabs: state.tabs })),
    };
    const i = h.findIndex((x) => x.id === id);
    if (i >= 0) h.splice(i, 1);
    h.unshift(entry);
    setHistory(h);
    if (showToast) toast('💾 تم الحفظ في السجل');
  }
  $('#btnSave').addEventListener('click', () => saveToHistory(true));

  function renderHistory() {
    const q = $('#historySearch').value.trim().toLowerCase();
    const list = $('#historyList');
    list.innerHTML = '';
    const items = getHistory().filter((e) => !q || (e.kunde || '').toLowerCase().includes(q));
    if (!items.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = q ? 'لا توجد نتائج.' : 'السجل فارغ.';
      list.appendChild(li);
      return;
    }
    for (const e of items) {
      const li = document.createElement('li');
      const title = document.createElement('div');
      title.className = 'title'; title.dir = 'auto';
      title.textContent = (e.kunde || '(بدون اسم)') + '  ·  ' + e.tab;
      const meta = document.createElement('div');
      meta.className = 'meta'; meta.dir = 'ltr'; meta.style.textAlign = 'right';
      meta.textContent = (e.datum || '') + '  —  gespeichert ' + new Date(e.savedAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
      const row = document.createElement('div');
      row.className = 'row';
      const bEdit = btn('✏️ تعديل', () => {
        state = Object.assign(newState(), JSON.parse(JSON.stringify(e.state)), { sessionId: e.sessionId, tab: e.tab, fromHistory: true });
        closeHistory(); renderAll(); window.scrollTo(0, 0);
      });
      const bCopy = btn('📋 نسخ', async () => { toast((await copyText(e.text)) ? '✅ تم النسخ' : 'تعذّر النسخ'); });
      const bDel = btn('🗑️ حذف', () => {
        if (!confirm('حذف هذا التقرير من السجل نهائياً؟')) return;
        setHistory(getHistory().filter((x) => x.id !== e.id));
        renderHistory();
      });
      bDel.classList.add('danger-ghost');
      row.append(bEdit, bCopy, bDel);
      li.append(title, meta, row);
      list.appendChild(li);
    }
  }
  function btn(label, fn) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn'; b.textContent = label;
    b.addEventListener('click', fn);
    return b;
  }
  function openHistory() { $('#historySearch').value = ''; renderHistory(); $('#historyPanel').hidden = false; document.body.style.overflow = 'hidden'; }
  function closeHistory() { $('#historyPanel').hidden = true; document.body.style.overflow = ''; }
  $('#btnHistory').addEventListener('click', openHistory);
  $('#btnCloseHistory').addEventListener('click', closeHistory);
  $('#historySearch').addEventListener('input', renderHistory);

  /* ---------- Neu ---------- */
  function resetAll() { state = newState(); renderAll(); window.scrollTo(0, 0); }
  $('#btnReset').addEventListener('click', () => { if (confirm('بدء تقرير جديد؟ سيتم مسح الحقول الحالية (السجل يبقى).')) resetAll(); });
  $('#btnStopEdit').addEventListener('click', resetAll);

  /* ---------- OCR (Tesseract.js, läuft komplett im Browser) ---------- */
  let workerPromise = null;
  const STATUS_AR = {
    'loading tesseract core': 'تحميل محرك القراءة…',
    'initializing tesseract': 'تهيئة المحرك…',
    'loading language traineddata': 'تحميل بيانات اللغة الألمانية…',
    'initializing api': 'تهيئة…',
    'recognizing text': 'جارٍ قراءة النص…',
  };
  function onLog(m) {
    if (!m || !m.status) return;
    $('#ocrStatus').textContent = STATUS_AR[m.status] || m.status;
    if (typeof m.progress === 'number') $('#ocrBar').style.width = Math.round(m.progress * 100) + '%';
  }
  function loadScript(src) {
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src; s.onload = res; s.onerror = () => rej(new Error('script'));
      document.head.appendChild(s);
    });
  }
  function getWorker() {
    if (!workerPromise) {
      workerPromise = (async () => {
        if (!window.Tesseract) await loadScript(TESSERACT_URL);
        return window.Tesseract.createWorker('deu', 1, { logger: onLog });
      })();
      workerPromise.catch(() => { workerPromise = null; });
    }
    return workerPromise;
  }

  // Bild vorbereiten: Graustufen, bei Dark-Mode-Screenshots invertieren, kleine Bilder vergrößern
  async function prepareImage(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
      let scale = img.naturalWidth < 1000 ? 2 : 1;
      if (img.naturalHeight * scale > 5000) scale = 5000 / img.naturalHeight;
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * scale);
      c.height = Math.round(img.naturalHeight * scale);
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const d = ctx.getImageData(0, 0, c.width, c.height);
      const px = d.data;
      let sum = 0;
      for (let i = 0; i < px.length; i += 4) {
        const g = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
        px[i] = px[i + 1] = px[i + 2] = g;
        sum += g;
      }
      if (sum / (px.length / 4) < 120) {
        for (let i = 0; i < px.length; i += 4) px[i] = px[i + 1] = px[i + 2] = 255 - px[i];
      }
      ctx.putImageData(d, 0, 0);
      return c;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function runOcr(source) {
    $('#ocrBox').hidden = false;
    $('#ocrBar').style.width = '0%';
    $('#ocrStatus').textContent = 'جارٍ التحضير…';
    const worker = await getWorker();
    const { data } = await worker.recognize(source);
    return data.text || '';
  }

  function applyParsed(p) {
    let found = 0;
    for (const k of CUSTOMER_KEYS) {
      setCustomer(k, p[k] || '');
      if (p[k]) found++;
    }
    renderCustomer();
    syncLinkedInputs();
    update();
    return found;
  }

  $('#fileInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const canvas = await prepareImage(file);
      const text = await runOcr(canvas);
      const found = applyParsed(parseAppointment(text));
      $('#ocrBar').style.width = '100%';
      $('#ocrStatus').textContent = `✅ تم التعرف على ${found} من ${CUSTOMER_KEYS.length} حقول. راجع البيانات وأكمل الحقول الصفراء.`;
    } catch (err) {
      console.error(err);
      $('#ocrStatus').textContent = '⚠️ تعذّرت القراءة. تحقق من الاتصال بالإنترنت عند أول استخدام، أو أدخل البيانات يدوياً.';
    }
  });

  /* ---------- Start ---------- */
  function renderAll() { renderCustomer(); renderTab(); update(); }
  renderAll();

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  // Für Tests
  window.__pvb = { runOcr, applyParsed, getState: () => state, renderAll, update };
})();
