/* TestLock — teacher app (vanilla JS, hash router) */
const $app = document.getElementById('app');
let me = null, ws = null, wsTimer = null, refreshTimer = null;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2));
const fmtTime = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const fmtDate = (t) => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

async function api(path, method = 'GET', data) {
  const res = await fetch(path, { method, headers: data ? { 'content-type': 'application/json' } : {}, body: data ? JSON.stringify(data) : undefined });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(j.error || 'Request failed'); e.status = res.status; throw e; }
  return j;
}

function toast(msg, cls = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + cls; el.textContent = msg;
  document.getElementById('toasts').appendChild(el);
  setTimeout(() => el.remove(), 7000);
}
function beep() {
  try {
    const c = new (window.AudioContext || window.webkitAudioContext)();
    const o = c.createOscillator(), g = c.createGain();
    o.connect(g); g.connect(c.destination); o.frequency.value = 760; g.gain.value = 0.06;
    o.start(); o.stop(c.currentTime + 0.18);
  } catch { /* no audio */ }
}

const VIOLATION_LABELS = {
  fullscreen_exit: 'left fullscreen', tab_hidden: 'switched tab / minimised', window_blur: 'left the test window',
  copy: 'tried to COPY', cut: 'tried to CUT', paste: 'tried to PASTE', contextmenu: 'right-clicked',
  page_closing: 'tried to close / reload the page', disconnected: 'disconnected', devtools: 'opened dev tools',
  print: 'tried to print', cursor_left: 'moved the cursor off the test page', fullscreen_blocked: 'is faking/blocking fullscreen (extension?)', tampering: 'has a script/extension modifying the browser (cheat tool?)', blocked_key: 'pressed a blocked key', reloaded: 'reloaded the page', unsupported_fullscreen: 'device has no fullscreen',
};
const vlabel = (k) => VIOLATION_LABELS[k] || k;

/* ---------- shell ---------- */
function shell(inner) {
  $app.innerHTML = `
    <header class="top">
      <h1><a href="#/tests">🔒 TestLock</a></h1>
      <span class="mute small">${esc(me.name)}</span>
      <button id="logout">Sign out</button>
    </header>
    <main>${inner}</main>`;
  document.getElementById('logout').onclick = async () => { await api('/api/auth/logout', 'POST'); me = null; location.hash = '#/login'; };
}

/* ---------- auth ---------- */
function viewAuth(mode) {
  const signup = mode === 'signup';
  $app.innerHTML = `
    <div class="auth card">
      <h2>🔒 TestLock</h2>
      <p class="mute">${signup ? 'Create your teacher account' : 'Teacher sign in'}</p>
      <form id="f">
        ${signup ? '<label class="f">Your name</label><input name="name" required autocomplete="name">' : ''}
        <label class="f">Email</label><input name="email" type="email" required autocomplete="email">
        <label class="f">Password ${signup ? '(8+ characters)' : ''}</label><input name="password" type="password" required minlength="${signup ? 8 : 1}" autocomplete="${signup ? 'new-password' : 'current-password'}">
        <div class="err" id="err"></div>
        <button class="primary" style="width:100%;margin-top:6px">${signup ? 'Create account' : 'Sign in'}</button>
      </form>
      <p class="small mute" style="margin-top:14px">${signup ? 'Have an account? <a href="#/login">Sign in</a>' : 'New here? <a href="#/signup">Create an account</a>'}</p>
    </div>`;
  document.getElementById('f').onsubmit = async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    try {
      await api(signup ? '/api/auth/signup' : '/api/auth/login', 'POST', d);
      me = await api('/api/me'); location.hash = '#/tests'; route();
    } catch (er) { document.getElementById('err').textContent = er.message; }
  };
}

/* ---------- dashboard ---------- */
async function viewTests() {
  shell('<p class="mute">Loading…</p>');
  const [tests, sessions] = await Promise.all([api('/api/tests'), api('/api/sessions')]);
  const live = sessions.filter((s) => s.status === 'live');
  shell(`
    ${live.length ? `<div class="card" style="background:var(--ok-c);border-color:transparent"><h3>🟢 Live sessions</h3>${live.map((s) => `
      <div class="row" style="padding:6px 0"><span class="grow"><b>${esc(s.title)}</b> <span class="mute small">· code ${esc(s.code)} · ${s.students} student(s)</span></span>
      <a class="btn primary" href="#/session/${s.id}">Open monitor</a></div>`).join('')}</div>` : ''}
    <div class="row" style="margin-bottom:12px"><h2 class="grow" style="margin:0">My tests</h2><a class="btn primary" href="#/tests/new">+ New test</a></div>
    ${tests.length ? tests.map((t) => `
      <div class="card row">
        <div class="grow"><h3 style="margin:0">${esc(t.title)}</h3>
          <span class="mute small">${t.questions.length} questions · ${t.timeLimitMin ? t.timeLimitMin + ' min' : 'no time limit'} · ${t.maxStrikes ? 'auto-submit at ' + t.maxStrikes + ' strikes' : 'warn only'}</span></div>
        <button data-dup="${t.id}" title="Duplicate">⧉</button><a class="btn" href="#/tests/${t.id}">Edit</a>
        <button class="primary" data-start="${t.id}">▶ Start test</button>
      </div>`).join('') : '<div class="card mute">No tests yet. Create your first one!</div>'}
    <h2 style="margin-top:28px">Past sessions</h2>
    ${sessions.filter((s) => s.status !== 'live').length ? `<div class="card"><table><tr><th>Test</th><th>Date</th><th>Students</th><th></th></tr>
      ${sessions.filter((s) => s.status !== 'live').map((s) => `<tr><td>${esc(s.title)}</td><td>${fmtDate(s.created_at)}</td><td>${s.students}</td><td><a href="#/session/${s.id}">Results</a></td></tr>`).join('')}</table></div>` : '<p class="mute">None yet.</p>'}
  `);
  document.querySelectorAll('[data-dup]').forEach((b) => b.onclick = async () => {
    const t = tests.find((x) => x.id === b.dataset.dup);
    await api('/api/tests', 'POST', { ...t, title: 'Copy of ' + t.title, questions: t.questions.map((q) => ({ ...q, id: uid() })) });
    viewTests();
  });
  document.querySelectorAll('[data-start]').forEach((b) => b.onclick = async () => {
    b.disabled = true;
    try { const s = await api(`/api/tests/${b.dataset.start}/sessions`, 'POST'); location.hash = '#/session/' + s.id; }
    catch (e) { toast(e.message, 'info'); b.disabled = false; }
  });
}

/* ---------- test editor ---------- */
let draft;
const blankQ = (type = 'mc') => ({ id: uid(), type, text: '', points: 1, options: type === 'mc' ? ['', '', '', ''] : type === 'tf' ? ['True', 'False'] : undefined, correct: type === 'short' ? [] : 0 });

async function viewEditor(id) {
  shell('<p class="mute">Loading…</p>');
  if (id === 'new') draft = { title: '', timeLimitMin: 0, shuffle: false, maxStrikes: 3, showScore: true, questions: [blankQ()] };
  else draft = await api('/api/tests/' + id);
  renderEditor(id);
}

function renderEditor(id) {
  const d = draft;
  shell(`
    <div class="row" style="margin-bottom:12px"><h2 class="grow" style="margin:0">${id === 'new' ? 'New test' : 'Edit test'}</h2>
      <a class="btn" href="#/tests">Cancel</a>
      ${id !== 'new' ? '<button class="danger" id="del">Delete</button>' : ''}
      <button class="primary" id="save">Save</button></div>
    <div class="card">
      <label class="f" style="margin-top:0">Title</label><input id="title" value="${esc(d.title)}" placeholder="e.g. Chapter 4 quiz">
      <div class="grid2">
        <div><label class="f">Time limit (minutes, 0 = none)</label><input id="tl" type="number" min="0" max="600" value="${d.timeLimitMin}"></div>
        <div><label class="f">Auto-submit after N violations (0 = warn only)</label><input id="ms" type="number" min="0" max="20" value="${d.maxStrikes}"></div>
      </div>
      <div class="row" style="margin-top:12px">
        <label><input type="checkbox" id="sh" ${d.shuffle ? 'checked' : ''}> Shuffle question order per student</label>
        <label><input type="checkbox" id="ss" ${d.showScore ? 'checked' : ''}> Show score to student after submitting</label>
      </div>
    </div>
    <div id="qs">${d.questions.map((q, i) => qHtml(q, i)).join('')}</div>
    <div class="row">
      <button data-add="mc">+ Multiple choice</button><button data-add="tf">+ True / False</button><button data-add="short">+ Short answer</button>
    </div>
    <div class="err" id="err"></div>`);
  bindEditor(id);
}

function qHtml(q, i) {
  const n = i + 1;
  let body = '';
  if (q.type === 'mc') {
    body = q.options.map((o, k) => `
      <div class="opt"><input type="radio" name="c${i}" data-correct="${i}:${k}" ${q.correct === k ? 'checked' : ''} title="Correct answer">
      <input type="text" data-opt="${i}:${k}" value="${esc(o)}" placeholder="Option ${k + 1}">
      ${q.options.length > 2 ? `<button data-rmopt="${i}:${k}" title="Remove">✕</button>` : ''}</div>`).join('') +
      (q.options.length < 8 ? `<button data-addopt="${i}">+ option</button>` : '') + '<div class="small mute">Select the radio button next to the correct option.</div>';
  } else if (q.type === 'tf') {
    body = ['True', 'False'].map((o, k) => `<label class="opt"><input type="radio" name="c${i}" data-correct="${i}:${k}" ${q.correct === k ? 'checked' : ''}> ${o}</label>`).join('');
  } else {
    body = `<label class="f">Accepted answers (one per line, case-insensitive)</label><textarea rows="3" data-short="${i}">${esc((q.correct || []).join('\n'))}</textarea>`;
  }
  const label = { mc: 'Multiple choice', tf: 'True / False', short: 'Short answer' }[q.type];
  return `<div class="qcard"><div class="row"><b>Q${n}</b><span class="badge b-gray">${label}</span><span class="grow"></span>
    <span class="small mute">Points</span><input style="width:70px" type="number" min="1" max="100" data-pts="${i}" value="${q.points}">
    <button data-up="${i}" ${i === 0 ? 'disabled' : ''}>↑</button><button data-down="${i}" ${i === draft.questions.length - 1 ? 'disabled' : ''}>↓</button><button class="danger" data-rmq="${i}">Delete</button></div>
    <label class="f">Question</label><textarea rows="2" data-text="${i}" placeholder="Type your question…">${esc(q.text)}</textarea>${body}</div>`;
}

function bindEditor(id) {
  const $ = (s) => $app.querySelector(s);
  const d = draft;
  $('#title').oninput = (e) => d.title = e.target.value;
  $('#tl').oninput = (e) => d.timeLimitMin = parseInt(e.target.value) || 0;
  $('#ms').oninput = (e) => d.maxStrikes = Math.max(0, parseInt(e.target.value) || 0);
  $('#sh').onchange = (e) => d.shuffle = e.target.checked;
  $('#ss').onchange = (e) => d.showScore = e.target.checked;
  const each = (sel, fn) => $app.querySelectorAll(sel).forEach(fn);
  const parse = (s) => s.split(':').map(Number);
  each('[data-text]', (el) => el.oninput = () => d.questions[+el.dataset.text].text = el.value);
  each('[data-pts]', (el) => el.oninput = () => d.questions[+el.dataset.pts].points = parseInt(el.value) || 1);
  each('[data-opt]', (el) => el.oninput = () => { const [i, k] = parse(el.dataset.opt); d.questions[i].options[k] = el.value; });
  each('[data-correct]', (el) => el.onchange = () => { const [i, k] = parse(el.dataset.correct); d.questions[i].correct = k; });
  each('[data-short]', (el) => el.oninput = () => d.questions[+el.dataset.short].correct = el.value.split('\n').map((s) => s.trim()).filter(Boolean));
  const redo = () => renderEditor(id);
  each('[data-addopt]', (el) => el.onclick = () => { d.questions[+el.dataset.addopt].options.push(''); redo(); });
  each('[data-rmopt]', (el) => el.onclick = () => { const [i, k] = parse(el.dataset.rmopt); const q = d.questions[i]; q.options.splice(k, 1); if (q.correct >= q.options.length) q.correct = 0; redo(); });
  each('[data-rmq]', (el) => el.onclick = () => { d.questions.splice(+el.dataset.rmq, 1); redo(); });
  each('[data-up]', (el) => el.onclick = () => { const i = +el.dataset.up; [d.questions[i - 1], d.questions[i]] = [d.questions[i], d.questions[i - 1]]; redo(); });
  each('[data-down]', (el) => el.onclick = () => { const i = +el.dataset.down; [d.questions[i + 1], d.questions[i]] = [d.questions[i], d.questions[i + 1]]; redo(); });
  each('[data-add]', (el) => el.onclick = () => { d.questions.push(blankQ(el.dataset.add)); redo(); window.scrollTo(0, document.body.scrollHeight); });
  $('#save').onclick = async () => {
    try {
      if (id === 'new') await api('/api/tests', 'POST', d); else await api('/api/tests/' + id, 'PUT', d);
      location.hash = '#/tests';
    } catch (e) { $('#err').textContent = e.message; }
  };
  if ($('#del')) $('#del').onclick = async () => { if (await confirmDlg({ title: 'Delete this test?', body: 'Past session results are kept.', okText: 'Delete', danger: true })) { await api('/api/tests/' + id, 'DELETE'); location.hash = '#/tests'; } };
}

/* ---------- live session monitor / results ---------- */
let S = null, feed = [], online = new Set();

function qrSvg(text, cell = 6) {
  const qr = qrcode(0, 'M'); qr.addData(text); qr.make();
  return qr.createSvgTag({ cellSize: cell, margin: 2, scalable: true });
}

async function viewSession(id) {
  shell('<p class="mute">Loading…</p>');
  feed = [];
  await loadSession(id, true);
  connectWs(id);
}

async function loadSession(id, first = false) {
  S = await api('/api/sessions/' + id);
  online = new Set(S.online);
  if (location.hash.startsWith('#/session/' + id)) renderSession(first);
}

function attemptRows() {
  const total = S.questions.length;
  return S.attempts.map((a) => {
    const on = online.has(a.id);
    const answered = Object.keys(a.answers).length;
    const status = a.status === 'submitted' ? `<span class="badge b-done">${a.autoSubmitted ? 'auto-submitted' : 'submitted'}</span>` : on ? '<span class="badge b-ok">online</span>' : '<span class="badge b-off">offline</span>';
    const vs = S.violations.filter((v) => v.attemptId === a.id);
    const last = vs[vs.length - 1];
    const hot = a.strikes > 0;
    return `<tr class="click" data-att="${a.id}"><td><b>${esc(a.name)}</b></td><td>${status}</td>
      <td class="strikes ${hot ? 'hot' : ''}">${a.strikes}${S.maxStrikes ? '/' + S.maxStrikes : ''}</td>
      <td>${answered}/${total}</td><td class="small mute">${last ? esc(vlabel(last.kind)) + ' · ' + fmtTime(last.at) : '—'}</td>
      <td>${a.status === 'submitted' ? `<b>${a.score}/${a.max_score}</b>` : '—'}</td></tr>`;
  }).join('');
}

function renderSession(first) {
  const live = S.status === 'live';
  const link = `${location.origin}/s/${S.code}`;
  const submitted = S.attempts.filter((a) => a.status === 'submitted').length;
  const flagged = S.attempts.filter((a) => a.strikes > 0).length;
  const scroll = window.scrollY;
  shell(`
    <div class="row" style="margin-bottom:12px"><a href="#/tests">← Back</a><span class="grow"></span>
      ${live ? `<button id="announce">📣 Message class</button>${S.timeLimitMin ? '<button id="extend">⏱ +5 min</button>' : ''}` : ''}
      ${live ? '<button class="danger solid" id="end">■ End test for everyone</button>' : '<button id="csv">⬇ Export CSV</button><button class="danger" id="delsess">Delete session</button>'}</div>
    <div class="card"><div class="row" style="gap:24px;align-items:flex-start">
      ${live ? `<div><div class="qrbox" id="qr">${qrSvg(link)}</div><button id="present" style="margin-top:8px;width:200px">⛶ Show QR full screen</button></div>` : ''}
      <div class="grow"><h2 style="margin-bottom:4px">${esc(S.title)}</h2>
        <span class="badge ${live ? 'b-ok' : 'b-gray'}">${live ? '● LIVE' : 'Ended'}</span>
        <span class="mute small"> ${S.questions.length} questions · ${S.timeLimitMin ? S.timeLimitMin + ' min' : 'no time limit'} · ${S.maxStrikes ? 'auto-submit at ' + S.maxStrikes + ' strikes' : 'warn only'}</span>
        ${live ? `<div style="margin-top:14px"><span class="mute small">Join code</span><div class="code">${esc(S.code)}</div>
          <div class="small">Or open: <a href="${link}" target="_blank">${link}</a> <button id="copy" class="small" style="padding:2px 8px">Copy link</button></div></div>` : ''}
        <div class="row" style="margin-top:14px;gap:24px"><div><b>${S.attempts.length}</b><div class="mute small">joined</div></div>
          <div><b>${submitted}</b><div class="mute small">submitted</div></div><div><b style="color:${flagged ? 'var(--bad)' : 'inherit'}">${flagged}</b><div class="mute small">with violations</div></div></div>
      </div></div></div>
    <div class="card"><h3>Students</h3>
      ${S.attempts.length ? `<table><tr><th>Name</th><th>Status</th><th>Strikes</th><th>Answered</th><th>Last event</th><th>Score</th></tr>${attemptRows()}</table>` : '<p class="mute">Waiting for students to join… have them scan the QR code.</p>'}
      <p class="small mute" style="margin-bottom:0">Click a student to see their full violation timeline and answers.</p></div>
    ${analyticsHtml()}
    <div class="card"><h3>Live alerts</h3><div class="feed" id="feed">${feed.length ? feed.map((f) => `<div>${f}</div>`).join('') : '<span class="mute small">Nothing yet — violations will appear here instantly.</span>'}</div></div>`);
  window.scrollTo(0, scroll);
  const $ = (s) => $app.querySelector(s);
  if ($('#end')) $('#end').onclick = async () => { if (await confirmDlg({ title: 'End the test now?', body: 'All in-progress attempts will be submitted and graded.', okText: 'End test', danger: true })) { await api(`/api/sessions/${S.id}/end`, 'POST'); loadSession(S.id); } };
  if ($('#announce')) $('#announce').onclick = async () => { const text = await promptDlg({ title: 'Message the whole class', placeholder: 'e.g. 5 minutes left!', okText: 'Send', multiline: true }); if (text) { await api(`/api/sessions/${S.id}/announce`, 'POST', { text }); toast('Message sent', 'info'); } };
  if ($('#extend')) $('#extend').onclick = async () => { await api(`/api/sessions/${S.id}/extend`, 'POST', { minutes: 5 }); toast('Added 5 minutes for everyone', 'info'); loadSession(S.id); };
  if ($('#copy')) $('#copy').onclick = () => { navigator.clipboard.writeText(link); toast('Link copied', 'info'); };
  if ($('#present')) $('#present').onclick = () => presentQr(link);
  if ($('#csv')) $('#csv').onclick = exportCsv;
  if ($('#delsess')) $('#delsess').onclick = async () => { if (await confirmDlg({ title: 'Delete this session?', body: 'All results will be lost.', okText: 'Delete', danger: true })) { await api('/api/sessions/' + S.id, 'DELETE'); location.hash = '#/tests'; } };
  $app.querySelectorAll('[data-att]').forEach((tr) => tr.onclick = () => attemptModal(tr.dataset.att));
}

function analyticsHtml() {
  const done = S.attempts.filter((a) => a.status === 'submitted');
  if (!done.length) return '';
  const okq = (q, v) => { if (v === undefined || v === '') return false; const n = (s) => String(s).trim().toLowerCase().replace(/\s+/g, ' '); return q.type === 'short' ? q.correct.some((c) => n(c) === n(v)) : Number(v) === q.correct; };
  const avg = done.reduce((s, a) => s + (a.max_score ? a.score / a.max_score : 0), 0) / done.length;
  const rows = S.questions.map((q, i) => {
    const pct = Math.round(100 * done.filter((a) => okq(q, a.answers[q.id])).length / done.length);
    return `<tr><td class="small mute">Q${i + 1}</td><td>${esc(q.text.slice(0, 70))}</td><td style="width:140px"><div style="background:var(--surf-max);border-radius:6px;height:10px"><div style="width:${pct}%;background:${pct < 40 ? 'var(--bad)' : pct < 70 ? 'var(--warn)' : 'var(--ok)'};height:10px;border-radius:6px"></div></div></td><td><b>${pct}%</b></td></tr>`;
  }).join('');
  return `<div class="card"><h3>Results overview</h3><p class="mute small">Class average: <b>${Math.round(avg * 100)}%</b> across ${done.length} submission(s). Share of students answering each question correctly:</p><table>${rows}</table></div>`;
}

function presentQr(link) {
  const el = document.createElement('div');
  el.className = 'overlay present';
  el.innerHTML = `<h1 style="margin:0">${esc(S.title)}</h1><div class="big">${qrSvg(link, 10)}</div>
    <div><div class="code" style="font-size:44px">${esc(S.code)}</div><div class="mute">${esc(link)}</div></div><button>Close</button>`;
  el.querySelector('button').onclick = () => el.remove();
  document.body.appendChild(el);
}

function attemptModal(attId) {
  const a = S.attempts.find((x) => x.id === attId);
  const vs = S.violations.filter((v) => v.attemptId === attId);
  const el = document.createElement('div');
  el.className = 'overlay';
  const answerText = (q) => {
    const v = a.answers[q.id];
    if (v === undefined || v === '') return '<i class="mute">no answer</i>';
    return esc(q.type === 'short' ? v : q.options[v]);
  };
  const correctText = (q) => esc(q.type === 'short' ? q.correct.join(' / ') : q.options[q.correct]);
  const ok = (q) => { const v = a.answers[q.id]; if (v === undefined || v === '') return false; return q.type === 'short' ? q.correct.some((c) => c.trim().toLowerCase().replace(/\s+/g, ' ') === String(v).trim().toLowerCase().replace(/\s+/g, ' ')) : Number(v) === q.correct; };
  el.innerHTML = `<div class="modal"><div class="row"><h2 class="grow" style="margin:0">${esc(a.name)}</h2>${a.status === 'in_progress' ? '<button id="rst">Reset strikes</button><button class="danger" id="sub">Force submit</button>' : ''}<button id="x">Close</button></div>
    <p class="mute small">Joined ${fmtTime(a.started_at)}${a.submitted_at ? ' · submitted ' + fmtTime(a.submitted_at) : ''}${a.autoSubmitted ? ' · <b style="color:var(--bad)">auto-submitted due to violations</b>' : ''}${a.status === 'submitted' ? ` · score <b>${a.score}/${a.max_score}</b>` : ''}</p>
    <h3>Violation timeline (${vs.length})</h3>
    ${vs.length ? `<table>${vs.map((v) => `<tr><td class="small mute">${fmtTime(v.at)}</td><td>${esc(vlabel(v.kind))}${v.detail ? ` <span class="mute small">${esc(v.detail)}</span>` : ''}</td><td>${v.strike ? '<span class="badge b-off">strike</span>' : '<span class="badge b-gray">logged</span>'}</td></tr>`).join('')}</table>` : '<p class="mute">No violations 🎉</p>'}
    ${a.status === 'submitted' ? `<h3 style="margin-top:16px">Answers</h3><table>${S.questions.map((q, i) => `<tr><td class="small mute">Q${i + 1}</td><td>${esc(q.text)}<div class="small">Answer: ${answerText(q)} ${ok(q) ? '<span class="ok">✓</span>' : `<span class="no">✗</span> <span class="mute">(correct: ${correctText(q)})</span>`}</div></td></tr>`).join('')}</table>` : ''}
  </div>`;
  el.querySelector('#x').onclick = () => el.remove();
  const act = (sel, what, ask) => { const b = el.querySelector(sel); if (b) b.onclick = async () => { if (ask && !(await confirmDlg({ title: ask, okText: 'Confirm' }))) return; await api(`/api/sessions/${S.id}/attempts/${attId}/${what}`, 'POST'); el.remove(); loadSession(S.id); }; };
  act('#rst', 'reset'); act('#sub', 'submit', `Submit ${a.name}'s test now?`);
  el.onclick = (e) => { if (e.target === el) el.remove(); };
  document.body.appendChild(el);
}

function exportCsv() {
  const rows = [['Name', 'Status', 'Score', 'Max', 'Strikes', 'Auto-submitted', 'Violations']];
  for (const a of S.attempts) {
    const vs = S.violations.filter((v) => v.attemptId === a.id).map((v) => `${fmtTime(v.at)} ${v.kind}`).join('; ');
    rows.push([a.name, a.status, a.score ?? '', a.max_score ?? '', a.strikes, a.autoSubmitted ? 'yes' : 'no', vs]);
  }
  const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""').replace(/^([=+\-@])/, "'$1")}"`).join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = `${S.title.replace(/\W+/g, '_')}_results.csv`; a.click();
}

function connectWs(id) {
  closeWs();
  const open = () => {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/ws/session/${id}`);
    ws.onmessage = (e) => { if (e.data !== 'pong') onWsMessage(JSON.parse(e.data), id); };
    ws.onclose = () => { if (location.hash.startsWith('#/session/' + id)) wsTimer = setTimeout(open, 2000); };
    ws.onopen = () => { loadSession(id); };
  };
  open();
  wsTimer = null;
  ws.__ping = setInterval(() => { try { ws.send('ping'); } catch { /* */ } }, 25000);
}
function closeWs() {
  clearTimeout(wsTimer); clearTimeout(refreshTimer);
  if (ws) { clearInterval(ws.__ping); ws.onclose = null; try { ws.close(); } catch { /* */ } ws = null; }
}

function onWsMessage(m, id) {
  const t = fmtTime(Date.now());
  if (m.type === 'violation') {
    const hot = m.strike;
    feed.unshift(`<b>${t}</b> <span style="color:${hot ? 'var(--bad)' : 'inherit'}">${esc(m.name)} ${esc(vlabel(m.kind))}</span>${hot ? ` · strike ${m.strikes}` : ''}`);
    if (m.kind !== 'contextmenu' && m.kind !== 'blocked_key') { toast(`⚠️ ${m.name} ${vlabel(m.kind)}${hot ? ` (strike ${m.strikes})` : ''}`); beep(); }
    if (document.hidden && 'Notification' in window && Notification.permission === 'granted') new Notification('TestLock alert', { body: `${m.name} ${vlabel(m.kind)}` });
  } else if (m.type === 'joined') { feed.unshift(`<b>${t}</b> ${esc(m.name)} joined`); toast(`${m.name} joined`, 'info'); }
  else if (m.type === 'submitted') { feed.unshift(`<b>${t}</b> ${esc(m.name)} ${m.auto ? '<span style="color:var(--bad)">was auto-submitted</span>' : 'submitted'} (${m.score}/${m.max})`); if (m.auto) { toast(`🚫 ${m.name} was auto-submitted`); beep(); } }
  else if (m.type === 'presence') {
    if (!m.online) feed.unshift(`<b>${t}</b> ${esc(m.name)} went offline`);
    m.online ? online.add(m.attemptId) : online.delete(m.attemptId);
  }
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => loadSession(id), 250);
}

/* ---------- router ---------- */
async function route() {
  const h = location.hash || '#/tests';
  if (!h.startsWith('#/session/')) closeWs();
  if (!me) { try { me = await api('/api/me'); } catch { /* not signed in */ } }
  if (!me) return viewAuth(h === '#/signup' ? 'signup' : 'login');
  if (h === '#/login' || h === '#/signup') { location.hash = '#/tests'; return; }
  try {
    let m;
    if ((m = h.match(/^#\/tests\/([\w-]+)$/))) await viewEditor(m[1]);
    else if ((m = h.match(/^#\/session\/([\w-]+)$/))) {
      if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
      await viewSession(m[1]);
    } else await viewTests();
  } catch (e) {
    if (e.status === 401) { me = null; return viewAuth('login'); }
    shell(`<div class="card"><b>Error:</b> ${esc(e.message)} <a href="#/tests">Back</a></div>`);
  }
}
window.addEventListener('hashchange', route);
route();

/* ---------- custom dialogs (replace native confirm/prompt) ---------- */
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
    const done = (v) => { el.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') done(false); if (e.key === 'Enter') done(true); };
    el.querySelector('#c-no').onclick = () => done(false);
    el.querySelector('#c-yes').onclick = () => done(true);
    el.onclick = (e) => { if (e.target === el) done(false); };
    document.addEventListener('keydown', onKey);
    document.body.appendChild(el);
    el.querySelector('#c-yes').focus();
  });
}

function promptDlg({ title = 'Enter a value', placeholder = '', okText = 'Send', multiline = false } = {}) {
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'overlay';
    el.innerHTML = `<div class="modal" style="max-width:440px">
      <h3 style="margin-top:0">${esc(title)}</h3>
      ${multiline ? `<textarea id="p-in" rows="3" placeholder="${esc(placeholder)}"></textarea>` : `<input id="p-in" placeholder="${esc(placeholder)}">`}
      <div class="row" style="justify-content:flex-end;margin-top:14px">
        <button id="p-no">Cancel</button>
        <button class="primary" id="p-yes">${esc(okText)}</button>
      </div></div>`;
    const input = el.querySelector('#p-in');
    const done = (v) => { el.remove(); resolve(v); };
    el.querySelector('#p-no').onclick = () => done(null);
    el.querySelector('#p-yes').onclick = () => done(input.value.trim() || null);
    input.onkeydown = (e) => { if (e.key === 'Enter' && !multiline) { e.preventDefault(); done(input.value.trim() || null); } if (e.key === 'Escape') done(null); };
    el.onclick = (e) => { if (e.target === el) done(null); };
    document.body.appendChild(el);
    input.focus();
  });
}
