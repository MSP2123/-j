/* TestLock — student exam page with anti-cheat */
(() => {
  const root = document.getElementById('root');
  const CODE = location.pathname.split('/').filter(Boolean)[1]?.toUpperCase() || '';
  const KEY = 'testlock:' + CODE;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function confirmDlg({ title = 'Are you sure?', body = '', okText = 'Confirm', danger = false } = {}) {
    return new Promise((resolve) => {
      const el = document.createElement('div');
      el.className = 'overlay';
      el.innerHTML = `<div class="modal" style="max-width:420px">
        <h3 style="margin-top:0">${esc(title)}</h3>
        ${body ? `<p class="mute">${esc(body)}</p>` : ''}
        <div class="row" style="justify-content:flex-end;margin-top:18px">
          <button id="c-no">Cancel</button>
          <button class="${danger ? 'danger solid' : 'primary'}" id="c-yes">${esc(okText)}</button>
        </div></div>`;
      const done = (v) => { el.remove(); resolve(v); };
      el.querySelector('#c-no').onclick = () => done(false);
      el.querySelector('#c-yes').onclick = () => done(true);
      el.onclick = (e) => { if (e.target === el) done(false); };
      document.body.appendChild(el);
    });
  }
  const canFullscreen = !!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen);
  /* Anti-tamper: an extension can overwrite document.hidden, hasFocus(), fullscreenElement, screen.width and
     addEventListener in the page. A hidden same-origin iframe gets its own untouched copies of those APIs, so we
     read the real state through those pristine getters instead of trusting the (possibly patched) page objects. */
  let P = null;
  function pristine() {
    if (P) return P;
    try {
      const f = document.createElement('iframe');
      f.setAttribute('aria-hidden', 'true'); f.tabIndex = -1;
      f.style.cssText = 'position:absolute;left:-9999px;width:1px;height:1px;border:0;visibility:hidden';
      document.body.appendChild(f);
      const w = f.contentWindow;
      const get = (C, k) => Object.getOwnPropertyDescriptor(w[C].prototype, k)?.get;
      P = { w, fsEl: get('Document', 'fullscreenElement'), wkFsEl: get('Document', 'webkitFullscreenElement'), hidden: get('Document', 'hidden'),
        vis: get('Document', 'visibilityState'), hasFocus: w.Document.prototype.hasFocus, sw: get('Screen', 'width'), sh: get('Screen', 'height'), ts: w.Function.prototype.toString };
    } catch { P = {}; }
    return P;
  }
  const safe = (fn, thisArg, dflt) => { try { return fn ? fn.call(thisArg) : dflt; } catch { return dflt; } };
  const claimsFs = () => { const p = pristine(); return !!(safe(p.fsEl, document, document.fullscreenElement) || safe(p.wkFsEl, document, document.webkitFullscreenElement)); };
  const realHidden = () => { const p = pristine(); return !!safe(p.hidden, document, document.hidden) || safe(p.vis, document, 'visible') === 'hidden'; };
  const realFocused = () => { const p = pristine(); return p.hasFocus ? !!p.hasFocus.call(document) : document.hasFocus(); };
  const scr = () => { const p = pristine(); return [safe(p.sw, screen, screen.width), safe(p.sh, screen, screen.height)]; };
  // Does the window really fill the screen?
  const sizeOk = () => { const [sw, sh] = scr(); return Math.abs(innerWidth - sw) <= sw * 0.05 && Math.abs(innerHeight - sh) <= sh * 0.05; };
  // Detect patched detection-critical APIs: a native function stringifies as "[native code]" when asked by a pristine toString.
  const tampered = () => {
    const p = pristine(); if (!p.ts) return false;
    const g = (o, k) => Object.getOwnPropertyDescriptor(o, k)?.get;
    const fns = [EventTarget.prototype.addEventListener, Document.prototype.hasFocus, Element.prototype.requestFullscreen, Document.prototype.exitFullscreen,
      g(Document.prototype, 'hidden'), g(Document.prototype, 'visibilityState'), g(Document.prototype, 'fullscreenElement'), g(Screen.prototype, 'width'), g(Screen.prototype, 'height')];
    return fns.some((fn) => { try { return typeof fn === 'function' && !/\[native code\]/.test(p.ts.call(fn)); } catch { return true; } });
  };
  const isFs = () => claimsFs() && sizeOk();
  const enterFs = () => {
    const el = document.documentElement;
    const p = el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : el.webkitRequestFullscreen?.();
    return Promise.resolve(p).catch(() => {});
  };

  let st = null;           // {attemptId, token}
  let info = null;         // attempt view from server
  let questions = [], answers = {};
  let syncInt = null, examActive = false, locked = false, ws = null, wsTimer = null, timerInt = null, saveTimer = null, lastLeave = 0;

  async function api(path, method = 'GET', data) {
    const res = await fetch(path, { method, headers: data ? { 'content-type': 'application/json' } : {}, body: data ? JSON.stringify(data) : undefined });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(j.error || 'Request failed'); e.status = res.status; throw e; }
    return j;
  }
  const A = (p) => `/api/attempts/${st.attemptId}${p}?t=${encodeURIComponent(st.token)}`;

  /* ---------- screens ---------- */
  function msg(title, body) {
    root.innerHTML = `<div class="wrap"><div class="card" style="margin-top:40px;text-align:center"><h2>${title}</h2><p class="mute">${body}</p></div></div>`;
  }

  async function landing() {
    let meta;
    try { meta = await api('/api/join/' + CODE); } catch (e) { return msg('Test not found', esc(e.message)); }
    if (meta.status !== 'live') return msg(esc(meta.title), 'This test has ended.');
    const rules = [
      'The test opens in <b>full screen</b>. Do not exit it.',
      'Do not switch tabs or apps, or minimise the window.',
      matchMedia('(pointer:fine)').matches ? 'Keep your <b>mouse cursor on the page</b> — moving it off the page is a violation.' : '',
      'Copy, paste, right-click and printing are <b>blocked</b>.',
      'Closing or reloading the page is recorded.',
      meta.maxStrikes ? `After <b>${meta.maxStrikes} violations</b> your test is <b>submitted automatically</b>.` : 'Your teacher is notified instantly of every violation.',
    ];
    root.innerHTML = `<div class="wrap"><div class="card" style="margin-top:30px">
      <h2>${esc(meta.title)}</h2>
      <p class="mute">${meta.questionCount} questions${meta.timeLimitMin ? ' · ' + meta.timeLimitMin + ' minutes' : ''}</p>
      <ul style="line-height:1.8">${rules.filter(Boolean).map((r) => `<li>${r}</li>`).join('')}</ul>
      ${canFullscreen ? '' : '<p class="small" style="color:var(--warn)">⚠ Your device can\'t force full screen. Tab switching is still tracked and reported.</p>'}
      <label class="f">Your full name</label><input id="name" maxlength="60" autocomplete="off" placeholder="First and last name">
      <div class="err" id="err"></div>
      <button class="primary" id="go" style="width:100%;margin-top:8px;padding:12px">I understand — Start test</button></div></div>`;
    document.getElementById('go').onclick = async () => {
      const name = document.getElementById('name').value.trim();
      if (name.length < 2) { document.getElementById('err').textContent = 'Enter your name'; return; }
      document.getElementById('go').disabled = true;
      await enterFs(); // must happen inside the click handler
      await new Promise((r) => setTimeout(r, 350));
      if (canFullscreen && !isFs()) {
        document.getElementById('err').textContent = 'Full screen was blocked. Turn off any extension that blocks full screen (or use a clean browser profile / Incognito with extensions off), then try again.';
        document.getElementById('go').disabled = false;
        return;
      }
      try {
        st = await api(`/api/join/${CODE}/start`, 'POST', { name });
        localStorage.setItem(KEY, JSON.stringify(st));
        await begin();
      } catch (e) { document.getElementById('err').textContent = e.message; document.getElementById('go').disabled = false; if (isFs()) document.exitFullscreen?.(); }
    };
  }

  async function resume() {
    try { st = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { st = null; }
    if (!st) return landing();
    try { info = await api(A('')); } catch { localStorage.removeItem(KEY); st = null; return landing(); }
    if (info.status === 'submitted') return finished();
    // Page was reloaded mid-test: record it, then require a click to re-enter fullscreen.
    questions = info.questions; answers = info.answers;
    root.innerHTML = `<div class="wrap"><div class="card" style="margin-top:40px;text-align:center"><h2>Welcome back</h2>
      <p class="mute">Your test is still in progress. Reloading counts as a violation.</p>
      <button class="primary" id="re" style="padding:12px 24px">Continue test</button></div></div>`;
    sendViolation('reloaded', 'Page was reloaded / reopened', true);
    document.getElementById('re').onclick = async () => { await enterFs(); await new Promise((r) => setTimeout(r, 350)); begin(true); };
  }

  let curQ = 0;

  async function begin(resumed = false) {
    if (!resumed) { info = await api(A('')); questions = info.questions; answers = info.answers; }
    examActive = true;
    curQ = 0;
    arm();
    openWs();
    clearInterval(syncInt); syncInt = setInterval(refreshState, 20000);
    renderExam();
    startTimer();
  }

  function answered(q) { const v = answers[q.id]; return v !== undefined && v !== ''; }

  function goto(i) {
    curQ = Math.max(0, Math.min(questions.length - 1, i));
    renderExam();
    root.scrollTo(0, 0); window.scrollTo(0, 0);
  }

  function sideRows() {
    return questions.map((qq, i) => `<div class="qrow ${i === curQ ? 'cur' : ''} ${answered(qq) ? 'answered' : ''}" data-jump="${i}">
      <span class="dot2">${answered(qq) ? '✓' : i + 1}</span><span>Question ${i + 1}</span>
      <span class="pts">${qq.points} pt${qq.points > 1 ? 's' : ''}</span></div>`).join('');
  }

  function renderExam() {
    const total = questions.length;
    const q = questions[curQ];
    const ansCount = questions.filter(answered).length;
    root.innerHTML = `
      <div class="bar">
        <b class="grow" style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(info.title)}</b>
        <span id="strikes" class="small"></span>
        <span id="timer" class="badge b-gray" style="display:none"></span>
        <button class="side-toggle" id="sideToggle">☰ ${ansCount}/${total}</button>
      </div>
      <div class="exam-layout">
        <div class="exam-main" id="qs">
          ${qHtml(q, curQ)}
          <div class="row" style="margin:20px 0">
            <button id="prev" ${curQ === 0 ? 'disabled' : ''}>← Previous</button>
            <span class="grow mute small" id="prog" style="text-align:center"></span>
            ${curQ < total - 1 ? '<button class="primary" id="next">Next →</button>' : '<button class="primary" id="submit" style="padding:12px 28px">Submit test</button>'}
          </div>
        </div>
        <div class="side-backdrop" id="sideBack"></div>
        <div class="exam-side" id="side"><h3>Questions</h3>${sideRows()}</div>
      </div>`;
    root.querySelectorAll('[data-c]').forEach((el) => el.onclick = () => {
      const [qid, k] = el.dataset.c.split('|'); answers[qid] = +k;
      el.parentElement.querySelectorAll('.choice').forEach((c) => c.classList.remove('sel')); el.classList.add('sel');
      scheduleSave();
      refreshSide();
    });
    root.querySelectorAll('[data-s]').forEach((el) => {
      el.oninput = () => { answers[el.dataset.s] = el.value; scheduleSave(); refreshSide(); };
      el.onpaste = (e) => e.preventDefault();
    });
    root.querySelectorAll('[data-jump]').forEach((el) => el.onclick = () => { goto(+el.dataset.jump); closeSide(); });
    if (document.getElementById('prev')) document.getElementById('prev').onclick = () => goto(curQ - 1);
    if (document.getElementById('next')) document.getElementById('next').onclick = () => goto(curQ + 1);
    if (document.getElementById('submit')) document.getElementById('submit').onclick = async () => {
      const left = questions.filter((qq) => !answered(qq)).length;
      const ok = await confirmDlg({ title: left ? `${left} question(s) unanswered` : 'Submit your test?', body: left ? 'You can still submit, or go back and finish.' : '', okText: 'Submit', danger: !!left });
      if (ok) submit();
    };
    document.getElementById('sideToggle').onclick = () => { document.getElementById('side').classList.add('open'); document.getElementById('sideBack').classList.add('open'); };
    document.getElementById('sideBack').onclick = closeSide;
    updateHud();
  }

  function closeSide() {
    document.getElementById('side')?.classList.remove('open');
    document.getElementById('sideBack')?.classList.remove('open');
  }

  // Cheap refresh after an answer: update the side list and the toggle count without rebuilding the question.
  function refreshSide() {
    const side = document.getElementById('side');
    if (side) side.innerHTML = '<h3>Questions</h3>' + sideRows();
    root.querySelectorAll('[data-jump]').forEach((el) => el.onclick = () => { goto(+el.dataset.jump); closeSide(); });
    const t = document.getElementById('sideToggle');
    if (t) t.textContent = `☰ ${questions.filter(answered).length}/${questions.length}`;
    updateHud();
  }

  function qHtml(q, i) {
    const a = answers[q.id];
    let body;
    if (q.type === 'short') body = `<input type="text" data-s="${q.id}" value="${esc(a ?? '')}" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="Your answer">`;
    else body = q.options.map((o, k) => `<div class="choice ${a === k ? 'sel' : ''}" data-c="${q.id}|${k}"><span>${'ABCDEFGH'[k] || ''}.</span><span>${esc(o)}</span></div>`).join('');
    return `<div class="q"><div class="small mute">Question ${i + 1} of ${questions.length} · ${q.points} pt${q.points > 1 ? 's' : ''}</div><div class="t">${esc(q.text)}</div>${body}</div>`;
  }

  function updateHud() {
    const s = document.getElementById('strikes');
    if (s) s.innerHTML = info.maxStrikes ? `Violations: <b style="color:${info.strikes ? 'var(--bad)' : 'inherit'}">${info.strikes}/${info.maxStrikes}</b>` : '';
    const p = document.getElementById('prog');
    if (p) p.textContent = `${questions.filter((q) => answers[q.id] !== undefined && answers[q.id] !== '').length} of ${questions.length} answered`;
  }

  function startTimer() {
    clearInterval(timerInt);
    const el = document.getElementById('timer');
    if (!info.deadline || !el) return;
    el.style.display = '';
    const tick = () => {
      const left = Math.max(0, info.deadline - Date.now());
      const m = Math.floor(left / 60000), s = Math.floor((left % 60000) / 1000);
      el.textContent = `⏱ ${m}:${String(s).padStart(2, '0')}`;
      el.className = 'badge ' + (left < 60000 ? 'b-off' : 'b-gray');
      if (left <= 0) { clearInterval(timerInt); submit(true); }
    };
    tick(); timerInt = setInterval(tick, 1000);
  }

  /* ---------- saving / submitting ---------- */
  function scheduleSave() { updateHud(); clearTimeout(saveTimer); saveTimer = setTimeout(save, 600); }
  async function save() {
    clearTimeout(saveTimer);
    try { await api(A('/answers'), 'PUT', { answers }); }
    catch (e) { if (e.status === 409) finished(); }
  }
  async function submit() {
    if (!examActive) return;
    await save();
    try { info = await api(A('/submit'), 'POST'); } catch { /* ended elsewhere */ }
    finished();
  }
  function finished() {
    examActive = false; disarm(); clearInterval(timerInt); clearInterval(syncInt);
    if (ws) { try { ws.close(); } catch { /* */ } ws = null; }
    localStorage.removeItem(KEY);
    if (isFs()) (document.exitFullscreen || document.webkitExitFullscreen)?.call(document);
    const lockEl = document.getElementById('lock'); if (lockEl) lockEl.remove();
    const r = info?.result;
    const auto = info?.autoSubmitted;
    root.innerHTML = `<div class="wrap"><div class="card" style="margin-top:40px;text-align:center">
      <h2>${auto ? '🚫 Test submitted automatically' : '✅ Test submitted'}</h2>
      <p class="mute">${auto ? 'Too many violations were recorded, so your test was submitted and your teacher was notified.' : 'Your answers were saved. You can close this page.'}</p>
      ${r ? `<p style="font-size:28px;margin:12px 0"><b>${r.score} / ${r.max}</b></p>` : ''}</div></div>`;
  }

  /* ---------- realtime link to teacher ---------- */
  function openWs() {
    if (!examActive) return;
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/ws/attempt/${st.attemptId}?t=${encodeURIComponent(st.token)}`);
    ws.onmessage = (e) => {
      if (e.data === 'pong') return;
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.type === 'announce') banner('📣 Teacher: ' + m.text, 12000);
      else if (m.type === 'ended' || m.type === 'refresh') { if (m.text) banner(m.text, 6000); refreshState(); }
    };
    ws.onclose = () => { clearInterval(ws?.__ping); if (examActive) wsTimer = setTimeout(openWs, 1500); };
    ws.onopen = () => { refreshState(); ws.__ping = setInterval(() => { try { ws.send('ping'); } catch { /* */ } }, 25000); };
  }
  async function refreshState() {
    try {
      info = await api(A(''));
      if (info.status === 'submitted') return finished();
      updateHud(); startTimer();
      if (locked) showLock('Violation recorded');
    } catch { /* */ }
  }
  function banner(text, ms) {
    const b = document.createElement('div');
    b.style.cssText = 'position:fixed;top:60px;left:50%;transform:translateX(-50%);background:#1e3a8a;color:#fff;padding:12px 18px;border-radius:10px;z-index:150;max-width:90vw;box-shadow:0 6px 20px #0004;font-size:16px';
    b.textContent = text; document.body.appendChild(b); setTimeout(() => b.remove(), ms);
  }

  /* ---------- anti-cheat ---------- */
  async function sendViolation(kind, detail, beacon = false) {
    if (!st) return;
    const url = A('/violation');
    const payload = JSON.stringify({ kind, detail });
    if (beacon && navigator.sendBeacon) { navigator.sendBeacon(url, payload); return; }
    try {
      const v = await api(url, 'POST', { kind, detail });
      info = { ...info, ...v };
      updateHud();
      if (v.status === 'submitted') finished();
    } catch { /* offline: teacher will see a disconnect */ }
  }

  function showLock(reason) {
    if (!examActive) return;
    let el = document.getElementById('lock');
    if (!el) { el = document.createElement('div'); el.id = 'lock'; el.className = 'lock'; document.body.appendChild(el); }
    locked = true;
    const left = info.maxStrikes ? info.maxStrikes - info.strikes : null;
    el.innerHTML = `<div style="font-size:56px">⚠️</div><h1 style="margin:0">Violation recorded</h1>
      <p style="max-width:420px;font-size:18px;margin:0">${esc(reason)}. Your teacher has been notified.${left !== null ? `<br><b>${left} more and your test is submitted automatically.</b>` : ''}</p>
      <button id="back">${canFullscreen ? 'Return to full screen' : 'Back to test'}</button>`;
    el.querySelector('#back').onclick = async () => {
      if (canFullscreen) { await enterFs(); await new Promise((r) => setTimeout(r, 350)); if (!isFs()) { el.querySelector('p').insertAdjacentHTML('beforeend', '<br><b>Full screen is being blocked. Disable any full-screen-blocking extension.</b>'); return; } }
      el.remove(); locked = false;
    };
  }

  // leave events (fullscreen exit, tab hidden, blur) usually fire together: report the first only
  function leave(kind, reason) {
    if (!examActive) return;
    const t = Date.now();
    showLock(reason);
    if (t - lastLeave < 1500) return;
    lastLeave = t;
    sendViolation(kind, reason).then(() => { if (locked) showLock(reason); });
  }

  const block = (kind, reason) => (e) => {
    if (!examActive) return;
    e.preventDefault();
    sendViolation(kind, reason);
    toastMsg(reason + ' is blocked');
  };
  function toastMsg(text) {
    let t = document.getElementById('tl-toast');
    if (!t) { t = document.createElement('div'); t.id = 'tl-toast'; t.style.cssText = 'position:fixed;left:16px;bottom:16px;background:#313036;color:#F4EFF4;padding:14px 16px;border-radius:4px;z-index:200;font-size:14px;box-shadow:0 3px 8px #0004'; document.body.appendChild(t); }
    t.textContent = '🚫 ' + text + ' — teacher notified'; clearTimeout(t._t); t._t = setTimeout(() => t.remove(), 2500);
  }

  const handlers = {
    resize: () => { if (canFullscreen && examActive && !locked && claimsFs() && !sizeOk()) leave('fullscreen_blocked', 'Window shrank (fake full screen?)'); },
    fullscreenchange: () => { if (canFullscreen && examActive && !isFs()) leave('fullscreen_exit', 'You exited full screen'); },
    webkitfullscreenchange: () => { if (canFullscreen && examActive && !isFs()) leave('fullscreen_exit', 'You exited full screen'); },
    visibilitychange: () => { if (realHidden()) leave('tab_hidden', 'You switched tab or minimised the window'); },
    blur: (e) => { if (e.target === window && !realHidden() && !realFocused()) leave('window_blur', 'You left the test window'); },
    copy: block('copy', 'Copying'), cut: block('cut', 'Cutting'), paste: block('paste', 'Pasting'),
    contextmenu: (e) => { if (examActive) { e.preventDefault(); sendViolation('contextmenu', 'Right-click'); } },
    dragstart: (e) => e.preventDefault(), selectstart: (e) => { if (!e.target.closest?.('input,textarea') && e.target.nodeType !== 3) e.preventDefault(); },
    keydown: (e) => {
      if (!examActive) return;
      const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
      if (mod && ['c', 'x', 'v'].includes(k)) { e.preventDefault(); sendViolation({ c: 'copy', x: 'cut', v: 'paste' }[k], 'Keyboard shortcut'); toastMsg('Clipboard shortcut is blocked'); }
      else if (mod && ['p', 's', 'u', 'a'].includes(k)) { e.preventDefault(); sendViolation(k === 'p' ? 'print' : 'blocked_key', `Ctrl+${k.toUpperCase()}`); }
      else if (e.key === 'F12' || (mod && e.shiftKey && ['i', 'j', 'c'].includes(k))) { e.preventDefault(); sendViolation('devtools', 'Dev tools shortcut'); }
      else if (e.key === 'PrintScreen') { sendViolation('print', 'PrintScreen'); try { navigator.clipboard.writeText(''); } catch { /* */ } }
    },
    beforeprint: () => { if (examActive) sendViolation('print', 'Print dialog'); },
    pagehide: () => { if (examActive) sendViolation('page_closing', 'Page closed / reloaded', true); },
    beforeunload: (e) => { if (examActive) { e.preventDefault(); e.returnValue = ''; } },
  };
  const targets = { resize: window, blur: window, beforeprint: window, pagehide: window, beforeunload: window };
  // Cursor off the page (e.g. dragged to a second monitor or the browser toolbar). Mouse devices only.
  let cursorTimer = null;
  const cursorOut = () => {
    if (!examActive || locked || !matchMedia('(pointer:fine)').matches) return;
    clearTimeout(cursorTimer);
    cursorTimer = setTimeout(() => { // short grace so a quick flick to the edge isn't punished
      let b = document.getElementById('cursor-warn');
      if (!b) {
        b = document.createElement('div'); b.id = 'cursor-warn';
        b.style.cssText = 'position:fixed;inset:0 0 auto 0;background:#b91c1c;color:#fff;text-align:center;padding:14px;z-index:120;font-weight:700';
        b.textContent = '⚠ Cursor left the page — move it back. Your teacher has been notified.'; document.body.appendChild(b);
      }
      sendViolation('cursor_left', 'Mouse cursor left the page');
    }, 400);
  };
  const cursorIn = () => { clearTimeout(cursorTimer); document.getElementById('cursor-warn')?.remove(); };
  const root_el = document.documentElement;
  // Watchdog: don't rely on events alone (extensions can suppress them).
  let fsWatch = null;
  let frames = 0, lastFrames = 0, lastCheck = Date.now(), slow = 0, tamperReported = false;
  const raf = () => { frames++; requestAnimationFrame(raf); };
  const watchFs = () => {
    if (!examActive || locked) return;
    // Rendering heartbeat: a backgrounded tab stops painting, whatever document.hidden claims.
    const t = Date.now(), fps = (frames - lastFrames) / ((t - lastCheck) / 1000);
    lastFrames = frames; lastCheck = t;
    slow = fps < 4 ? slow + 1 : 0;
    if (!tamperReported && tampered()) { tamperReported = true; sendViolation('tampering', 'Browser APIs were modified (extension/script)'); }
    if (realHidden()) return leave('tab_hidden', 'You switched tab or minimised the window');
    if (slow >= 2) { slow = 0; return leave('tab_hidden', 'Page stopped rendering (tab hidden?)'); }
    if (!realFocused()) return leave('window_blur', 'You left the test window');
    if (!canFullscreen) return;
    if (!claimsFs()) leave('fullscreen_exit', 'Full screen is off');
    else if (!sizeOk()) leave('fullscreen_blocked', 'Full screen is faked or blocked (extension?)');
  };
  function arm() {
    clearInterval(fsWatch); fsWatch = setInterval(watchFs, 700); frames = lastFrames = 0; lastCheck = Date.now(); slow = 0; raf();
    // property handlers: extensions that drop addEventListener registrations don't catch these
    document.documentElement.onmouseleave = cursorOut; document.documentElement.onmouseenter = cursorIn;
    root_el.addEventListener('mouseleave', cursorOut); root_el.addEventListener('mouseenter', cursorIn); for (const [ev, fn] of Object.entries(handlers)) (targets[ev] || document).addEventListener(ev, fn, true); }
  function disarm() {
    clearInterval(fsWatch); document.documentElement.onmouseleave = null; document.documentElement.onmouseenter = null;
    root_el.removeEventListener('mouseleave', cursorOut); root_el.removeEventListener('mouseenter', cursorIn); cursorIn(); for (const [ev, fn] of Object.entries(handlers)) (targets[ev] || document).removeEventListener(ev, fn, true); }

  // Best-effort: stop back-navigation closing the exam
  history.pushState(null, '', location.href);
  window.addEventListener('popstate', () => { if (examActive) { history.pushState(null, '', location.href); sendViolation('page_closing', 'Back button', false); } });

  resume();
})();
