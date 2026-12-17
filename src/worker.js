import { DurableObject } from 'cloudflare:workers';
import { SCHEMA } from './schema.js';
import ASSETS from './assets.generated.js';


/* ---------- storage: SQLite-backed Durable Object with a D1-style API ---------- */
export class Store extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      for (const stmt of SCHEMA.split(';').map((s) => s.trim()).filter(Boolean)) ctx.storage.sql.exec(stmt);
      try { ctx.storage.sql.exec('ALTER TABLE sessions ADD COLUMN extra_min INTEGER NOT NULL DEFAULT 0'); } catch { /* already there */ }
    });
  }
  run(sql, params, mode) {
    const cur = this.ctx.storage.sql.exec(sql, ...params);
    const rows = cur.toArray();
    if (mode === 'first') return rows[0] ?? null;
    if (mode === 'all') return { results: rows };
    return { meta: { changes: cur.rowsWritten } };
  }
  batch(list) {
    return this.ctx.storage.transactionSync(() => list.map(([sql, params]) => this.run(sql, params, 'run')));
  }
}
function withDb(env) {
  if (env.DB) return env;
  const stub = env.STORE.get(env.STORE.idFromName('main'));
  const stmt = (sql, params = []) => ({
    sql, params,
    bind: (...p) => stmt(sql, p),
    first: () => stub.run(sql, params, 'first'),
    all: () => stub.run(sql, params, 'all'),
    run: () => stub.run(sql, params, 'run'),
  });
  return { ...env, DB: { prepare: (sql) => stmt(sql), batch: (list) => stub.batch(list.map((s) => [s.sql, s.params])) } };
}

/* ---------- helpers ---------- */
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });

const enc = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const rid = () => crypto.randomUUID();
const now = () => Date.now();
const safeEq = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
};

async function hashPassword(password, salt) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256);
  return b64u(bits);
}

let secretCache;
async function getSecret(env) {
  if (secretCache) return secretCache;
  let row = await env.DB.prepare("SELECT v FROM config WHERE k='jwt'").first();
  if (!row) {
    const fresh = b64u(crypto.getRandomValues(new Uint8Array(32)));
    await env.DB.prepare("INSERT OR IGNORE INTO config (k, v) VALUES ('jwt', ?)").bind(fresh).run();
    row = await env.DB.prepare("SELECT v FROM config WHERE k='jwt'").first();
  }
  return (secretCache = row.v);
}
async function hmac(env, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(await getSecret(env)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}
async function signToken(env, payload) {
  const body = b64u(enc.encode(JSON.stringify(payload)));
  return `${body}.${await hmac(env, body)}`;
}
async function verifyToken(env, token) {
  if (!token || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  if (!safeEq(sig, await hmac(env, body))) return null;
  try {
    const p = JSON.parse(new TextDecoder().decode(unb64u(body)));
    return p.exp > now() ? p : null;
  } catch { return null; }
}
function getCookie(request, name) {
  const m = (request.headers.get('cookie') || '').match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return m ? m[1] : null;
}
async function requireTeacher(request, env) {
  const p = await verifyToken(env, getCookie(request, 'tok'));
  if (!p) throw new HttpError(401, 'Not signed in');
  return p.sub;
}
const cookie = (value, maxAge) => `tok=${value}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;

async function body(request) {
  const text = await request.text();
  if (!text) return {};
  try { return JSON.parse(text); } catch { throw new HttpError(400, 'Invalid JSON'); }
}

/* ---------- questions ---------- */
const clip = (s, n) => String(s ?? '').trim().slice(0, n);

function cleanQuestions(arr) {
  if (!Array.isArray(arr) || arr.length === 0) throw new HttpError(400, 'Add at least one question');
  if (arr.length > 200) throw new HttpError(400, 'Max 200 questions');
  return arr.map((q, i) => {
    const n = i + 1;
    const type = ['mc', 'tf', 'short'].includes(q.type) ? q.type : null;
    if (!type) throw new HttpError(400, `Question ${n}: invalid type`);
    const text = clip(q.text, 2000);
    if (!text) throw new HttpError(400, `Question ${n}: text is empty`);
    const points = Math.max(0, Math.min(100, Number(q.points) || 0)) || 1;
    const out = { id: clip(q.id, 64) || rid(), type, text, points };
    if (type === 'mc') {
      const options = (Array.isArray(q.options) ? q.options : []).map((o) => clip(o, 500));
      if (options.length < 2 || options.length > 8 || options.some((o) => !o)) throw new HttpError(400, `Question ${n}: needs 2–8 non-empty options`);
      const correct = Number(q.correct);
      if (!Number.isInteger(correct) || correct < 0 || correct >= options.length) throw new HttpError(400, `Question ${n}: pick the correct option`);
      out.options = options; out.correct = correct;
    } else if (type === 'tf') {
      const correct = Number(q.correct);
      if (correct !== 0 && correct !== 1) throw new HttpError(400, `Question ${n}: pick True or False`);
      out.options = ['True', 'False']; out.correct = correct;
    } else {
      const correct = (Array.isArray(q.correct) ? q.correct : []).map((c) => clip(c, 200)).filter(Boolean);
      if (!correct.length) throw new HttpError(400, `Question ${n}: add at least one accepted answer`);
      out.correct = correct;
    }
    return out;
  });
}

const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
function isCorrect(q, a) {
  if (a === undefined || a === null || a === '') return false;
  if (q.type === 'short') return q.correct.some((c) => norm(c) === norm(a));
  return Number(a) === q.correct;
}
function grade(questions, answers) {
  let score = 0, max = 0;
  for (const q of questions) { max += q.points; if (isCorrect(q, answers[q.id])) score += q.points; }
  return { score, max };
}
const publicQuestion = (q) => ({ id: q.id, type: q.type, text: q.text, options: q.options, points: q.points });
const shuffled = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};

/* ---------- realtime ---------- */
async function notify(env, sessionId, target, payload) {
  try {
    const stub = env.ROOM.get(env.ROOM.idFromName(sessionId));
    await stub.fetch('https://room/broadcast', { method: 'POST', body: JSON.stringify({ target, payload }) });
  } catch (e) { console.error('notify failed', e); }
}

const STRIKE_KINDS = new Set(['fullscreen_exit', 'tab_hidden', 'window_blur', 'copy', 'cut', 'paste', 'page_closing', 'devtools', 'print', 'cursor_left', 'fullscreen_blocked', 'tampering']);

async function logViolation(env, attempt, kind, detail) {
  const t = now();
  let strike = STRIKE_KINDS.has(kind) ? 1 : 0;
  if (strike) { // collapse bursts (e.g. fullscreen exit + blur + hidden fire together) into one strike
    const last = await env.DB.prepare('SELECT MAX(created_at) AS t FROM violations WHERE attempt_id=? AND strike=1').bind(attempt.id).first();
    if (last?.t && t - last.t < 2500) strike = 0;
  }
  await env.DB.prepare('INSERT INTO violations (attempt_id, session_id, kind, detail, strike, created_at) VALUES (?,?,?,?,?,?)')
    .bind(attempt.id, attempt.session_id, kind, clip(detail, 200), strike, t).run();
  let strikes = attempt.strikes;
  if (strike) {
    strikes += 1;
    await env.DB.prepare('UPDATE attempts SET strikes=? WHERE id=?').bind(strikes, attempt.id).run();
  }
  await notify(env, attempt.session_id, 'teacher', { type: 'violation', attemptId: attempt.id, name: attempt.name, kind, detail: clip(detail, 200), strike, strikes, at: t });
  return { strikes, strike };
}

async function finalize(env, attempt, auto = false) {
  const questions = JSON.parse(attempt.questions);
  const answers = JSON.parse(attempt.answers);
  const { score, max } = grade(questions, answers);
  await env.DB.prepare("UPDATE attempts SET status='submitted', score=?, max_score=?, auto_submitted=?, submitted_at=? WHERE id=? AND status='in_progress'")
    .bind(score, max, auto ? 1 : 0, now(), attempt.id).run();
  await notify(env, attempt.session_id, 'teacher', { type: 'submitted', attemptId: attempt.id, name: attempt.name, auto, score, max });
  return { score, max };
}

/* ---------- attempt auth ---------- */
async function loadAttempt(env, id, token) {
  const a = await env.DB.prepare(
    `SELECT a.*, s.questions, s.status AS sstatus, s.time_limit_min, s.extra_min, s.max_strikes, s.title, s.show_score, s.code
     FROM attempts a JOIN sessions s ON s.id = a.session_id WHERE a.id = ?`).bind(id).first();
  if (!a || !safeEq(a.token, token || '')) throw new HttpError(403, 'Invalid attempt');
  a.deadline = a.time_limit_min ? a.started_at + (a.time_limit_min + (a.extra_min || 0)) * 60000 : null;
  // lazily close attempts whose time ran out
  if (a.status === 'in_progress' && a.deadline && now() > a.deadline + 30000) {
    const r = await finalize(env, a);
    a.status = 'submitted'; a.score = r.score; a.max_score = r.max;
  }
  return a;
}
const studentView = (a) => ({
  status: a.status, strikes: a.strikes, maxStrikes: a.max_strikes, deadline: a.deadline, title: a.title,
  autoSubmitted: !!a.auto_submitted, result: a.status === 'submitted' && a.show_score ? { score: a.score, max: a.max_score } : null,
});

/* ---------- API ---------- */
const routes = [];
const route = (method, pattern, handler) => routes.push({ method, re: new RegExp(`^${pattern}$`), handler });

route('POST', '/api/auth/signup', async (req, env) => {
  const { email, password, name } = await body(req);
  const e = clip(email, 200).toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new HttpError(400, 'Enter a valid email');
  if (String(password || '').length < 8) throw new HttpError(400, 'Password must be at least 8 characters');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const id = rid();
  try {
    await env.DB.prepare('INSERT INTO teachers (id,email,name,salt,hash,created_at) VALUES (?,?,?,?,?,?)')
      .bind(id, e, clip(name, 100) || e.split('@')[0], b64u(salt), await hashPassword(password, salt), now()).run();
  } catch { throw new HttpError(409, 'That email is already registered'); }
  const tok = await signToken(env, { sub: id, exp: now() + 7 * 864e5 });
  return json({ ok: true }, 200, { 'set-cookie': cookie(tok, 7 * 86400) });
});

route('POST', '/api/auth/login', async (req, env) => {
  const { email, password } = await body(req);
  const t = await env.DB.prepare('SELECT * FROM teachers WHERE email=?').bind(clip(email, 200).toLowerCase()).first();
  const salt = t ? unb64u(t.salt) : new Uint8Array(16);
  const h = await hashPassword(String(password || ''), salt);
  if (!t || !safeEq(h, t.hash)) throw new HttpError(401, 'Wrong email or password');
  const tok = await signToken(env, { sub: t.id, exp: now() + 7 * 864e5 });
  return json({ ok: true }, 200, { 'set-cookie': cookie(tok, 7 * 86400) });
});

route('POST', '/api/auth/logout', async () => json({ ok: true }, 200, { 'set-cookie': cookie('', 0) }));

route('GET', '/api/me', async (req, env) => {
  const id = await requireTeacher(req, env);
  const t = await env.DB.prepare('SELECT id,email,name FROM teachers WHERE id=?').bind(id).first();
  if (!t) throw new HttpError(401, 'Not signed in');
  return json(t);
});

/* tests */
const testRow = (r) => ({ id: r.id, title: r.title, questions: JSON.parse(r.questions), timeLimitMin: r.time_limit_min, shuffle: !!r.shuffle, maxStrikes: r.max_strikes, showScore: !!r.show_score, updatedAt: r.updated_at });

function testFields(b) {
  const title = clip(b.title, 200);
  if (!title) throw new HttpError(400, 'Give the test a title');
  return {
    title, questions: cleanQuestions(b.questions),
    timeLimitMin: Math.max(0, Math.min(600, parseInt(b.timeLimitMin) || 0)),
    shuffle: b.shuffle ? 1 : 0,
    maxStrikes: Math.max(0, Math.min(20, Number.isFinite(parseInt(b.maxStrikes)) ? parseInt(b.maxStrikes) : 3)),
    showScore: b.showScore === false ? 0 : 1,
  };
}

route('GET', '/api/tests', async (req, env) => {
  const tid = await requireTeacher(req, env);
  const { results } = await env.DB.prepare('SELECT * FROM tests WHERE teacher_id=? ORDER BY updated_at DESC').bind(tid).all();
  return json(results.map(testRow));
});
route('POST', '/api/tests', async (req, env) => {
  const tid = await requireTeacher(req, env);
  const f = testFields(await body(req));
  const id = rid(), t = now();
  await env.DB.prepare('INSERT INTO tests (id,teacher_id,title,questions,time_limit_min,shuffle,max_strikes,show_score,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .bind(id, tid, f.title, JSON.stringify(f.questions), f.timeLimitMin, f.shuffle, f.maxStrikes, f.showScore, t, t).run();
  return json({ id });
});
route('GET', '/api/tests/([\\w-]+)', async (req, env, m) => {
  const tid = await requireTeacher(req, env);
  const r = await env.DB.prepare('SELECT * FROM tests WHERE id=? AND teacher_id=?').bind(m[1], tid).first();
  if (!r) throw new HttpError(404, 'Test not found');
  return json(testRow(r));
});
route('PUT', '/api/tests/([\\w-]+)', async (req, env, m) => {
  const tid = await requireTeacher(req, env);
  const f = testFields(await body(req));
  const r = await env.DB.prepare('UPDATE tests SET title=?,questions=?,time_limit_min=?,shuffle=?,max_strikes=?,show_score=?,updated_at=? WHERE id=? AND teacher_id=?')
    .bind(f.title, JSON.stringify(f.questions), f.timeLimitMin, f.shuffle, f.maxStrikes, f.showScore, now(), m[1], tid).run();
  if (!r.meta.changes) throw new HttpError(404, 'Test not found');
  return json({ ok: true });
});
route('DELETE', '/api/tests/([\\w-]+)', async (req, env, m) => {
  const tid = await requireTeacher(req, env);
  await env.DB.prepare('DELETE FROM tests WHERE id=? AND teacher_id=?').bind(m[1], tid).run();
  return json({ ok: true });
});

/* sessions */
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => CODE_CHARS[b % CODE_CHARS.length]).join('');

route('POST', '/api/tests/([\\w-]+)/sessions', async (req, env, m) => {
  const tid = await requireTeacher(req, env);
  const t = await env.DB.prepare('SELECT * FROM tests WHERE id=? AND teacher_id=?').bind(m[1], tid).first();
  if (!t) throw new HttpError(404, 'Test not found');
  const id = rid();
  for (let i = 0; i < 8; i++) {
    const code = newCode();
    try {
      await env.DB.prepare('INSERT INTO sessions (id,test_id,teacher_id,code,status,title,questions,time_limit_min,shuffle,max_strikes,show_score,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
        .bind(id, t.id, tid, code, 'live', t.title, t.questions, t.time_limit_min, t.shuffle, t.max_strikes, t.show_score, now()).run();
      return json({ id, code });
    } catch (e) { if (i === 7) throw e; }
  }
});

route('GET', '/api/sessions', async (req, env) => {
  const tid = await requireTeacher(req, env);
  const { results } = await env.DB.prepare(
    `SELECT s.id, s.code, s.title, s.status, s.created_at, (SELECT COUNT(*) FROM attempts a WHERE a.session_id=s.id) AS students
     FROM sessions s WHERE s.teacher_id=? ORDER BY s.created_at DESC LIMIT 30`).bind(tid).all();
  return json(results);
});

async function ownedSession(env, id, tid) {
  const s = await env.DB.prepare('SELECT * FROM sessions WHERE id=? AND teacher_id=?').bind(id, tid).first();
  if (!s) throw new HttpError(404, 'Session not found');
  return s;
}

route('GET', '/api/sessions/([\\w-]+)', async (req, env, m) => {
  const tid = await requireTeacher(req, env);
  const s = await ownedSession(env, m[1], tid);
  const [att, vio] = await Promise.all([
    env.DB.prepare('SELECT id,name,status,answers,score,max_score,strikes,auto_submitted,started_at,submitted_at FROM attempts WHERE session_id=? ORDER BY started_at').bind(s.id).all(),
    env.DB.prepare('SELECT attempt_id AS attemptId, kind, detail, strike, created_at AS at FROM violations WHERE session_id=? ORDER BY created_at').bind(s.id).all(),
  ]);
  let online = [];
  try {
    online = await (await env.ROOM.get(env.ROOM.idFromName(s.id)).fetch('https://room/presence')).json();
  } catch { /* ignore */ }
  return json({
    id: s.id, code: s.code, title: s.title, status: s.status, createdAt: s.created_at, endedAt: s.ended_at,
    timeLimitMin: s.time_limit_min, extraMin: s.extra_min || 0, maxStrikes: s.max_strikes, questions: JSON.parse(s.questions),
    attempts: att.results.map((a) => ({ ...a, answers: JSON.parse(a.answers), autoSubmitted: !!a.auto_submitted })),
    violations: vio.results, online,
  });
});

route('POST', '/api/sessions/([\\w-]+)/end', async (req, env, m) => {
  const tid = await requireTeacher(req, env);
  const s = await ownedSession(env, m[1], tid);
  await env.DB.prepare("UPDATE sessions SET status='ended', ended_at=? WHERE id=? AND status='live'").bind(now(), s.id).run();
  const { results } = await env.DB.prepare("SELECT * FROM attempts WHERE session_id=? AND status='in_progress'").bind(s.id).all();
  for (const a of results) await finalize(env, { ...a, questions: s.questions });
  await notify(env, s.id, 'all', { type: 'ended' });
  return json({ ok: true });
});

route('POST', '/api/sessions/([\\w-]+)/announce', async (req, env, m) => {
  const tid = await requireTeacher(req, env);
  const s = await ownedSession(env, m[1], tid);
  const text = clip((await body(req)).text, 300);
  if (!text) throw new HttpError(400, 'Write a message');
  await notify(env, s.id, 'student', { type: 'announce', text });
  return json({ ok: true });
});

route('POST', '/api/sessions/([\\w-]+)/extend', async (req, env, m) => {
  const tid = await requireTeacher(req, env);
  const s = await ownedSession(env, m[1], tid);
  if (!s.time_limit_min) throw new HttpError(400, 'This test has no time limit');
  const mins = Math.max(1, Math.min(120, parseInt((await body(req)).minutes) || 5));
  await env.DB.prepare('UPDATE sessions SET extra_min = extra_min + ? WHERE id=?').bind(mins, s.id).run();
  await notify(env, s.id, 'student', { type: 'refresh', text: `Your teacher added ${mins} minute${mins > 1 ? 's' : ''}` });
  return json({ ok: true, extraMin: (s.extra_min || 0) + mins });
});

route('POST', '/api/sessions/([\\w-]+)/attempts/([\\w-]+)/(submit|reset)', async (req, env, m) => {
  const tid = await requireTeacher(req, env);
  const s = await ownedSession(env, m[1], tid);
  const a = await env.DB.prepare('SELECT * FROM attempts WHERE id=? AND session_id=?').bind(m[2], s.id).first();
  if (!a) throw new HttpError(404, 'Student not found');
  if (m[3] === 'submit') {
    if (a.status === 'in_progress') await finalize(env, { ...a, questions: s.questions });
    await notify(env, s.id, 'student', { type: 'refresh' });
  } else {
    await env.DB.prepare('UPDATE attempts SET strikes=0 WHERE id=? AND status=?').bind(a.id, 'in_progress').run();
    await notify(env, s.id, 'student', { type: 'refresh', text: 'Your teacher reset your violations' });
    await notify(env, s.id, 'teacher', { type: 'progress', attemptId: a.id });
  }
  return json({ ok: true });
});

route('DELETE', '/api/sessions/([\\w-]+)', async (req, env, m) => {
  const tid = await requireTeacher(req, env);
  const s = await ownedSession(env, m[1], tid);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM violations WHERE session_id=?').bind(s.id),
    env.DB.prepare('DELETE FROM attempts WHERE session_id=?').bind(s.id),
    env.DB.prepare('DELETE FROM sessions WHERE id=?').bind(s.id),
  ]);
  return json({ ok: true });
});

route('GET', '/api/ws/session/([\\w-]+)', async (req, env, m) => {
  const tid = await requireTeacher(req, env);
  const s = await ownedSession(env, m[1], tid);
  return forwardWs(req, env, s.id, 'role=teacher');
});

function forwardWs(req, env, sessionId, qs) {
  if (req.headers.get('upgrade') !== 'websocket') throw new HttpError(426, 'Expected WebSocket');
  const u = new URL(req.url);
  u.pathname = '/ws'; u.search = qs;
  return env.ROOM.get(env.ROOM.idFromName(sessionId)).fetch(new Request(u, req));
}

/* student side */
route('GET', '/api/join/([A-Za-z0-9]+)', async (req, env, m) => {
  const s = await env.DB.prepare('SELECT title,status,time_limit_min,max_strikes,questions FROM sessions WHERE code=?').bind(m[1].toUpperCase()).first();
  if (!s) throw new HttpError(404, 'Test not found — check the code');
  return json({ title: s.title, status: s.status, timeLimitMin: s.time_limit_min, maxStrikes: s.max_strikes, questionCount: JSON.parse(s.questions).length });
});

route('POST', '/api/join/([A-Za-z0-9]+)/start', async (req, env, m) => {
  const s = await env.DB.prepare('SELECT * FROM sessions WHERE code=?').bind(m[1].toUpperCase()).first();
  if (!s) throw new HttpError(404, 'Test not found');
  if (s.status !== 'live') throw new HttpError(409, 'This test has ended');
  const name = clip((await body(req)).name, 60);
  if (name.length < 2) throw new HttpError(400, 'Enter your name');
  const questions = JSON.parse(s.questions);
  const order = s.shuffle ? shuffled(questions.map((q) => q.id)) : questions.map((q) => q.id);
  const id = rid(), token = b64u(crypto.getRandomValues(new Uint8Array(24)));
  await env.DB.prepare('INSERT INTO attempts (id,session_id,name,token,q_order,started_at) VALUES (?,?,?,?,?,?)')
    .bind(id, s.id, name, token, JSON.stringify(order), now()).run();
  await notify(env, s.id, 'teacher', { type: 'joined', attemptId: id, name });
  return json({ attemptId: id, token });
});

const tokenOf = (req) => new URL(req.url).searchParams.get('t');

route('GET', '/api/attempts/([\\w-]+)', async (req, env, m) => {
  const a = await loadAttempt(env, m[1], tokenOf(req));
  const questions = JSON.parse(a.questions);
  const byId = Object.fromEntries(questions.map((q) => [q.id, q]));
  const order = JSON.parse(a.q_order).filter((id) => byId[id]);
  return json({ ...studentView(a), answers: JSON.parse(a.answers), questions: a.status === 'in_progress' ? order.map((id) => publicQuestion(byId[id])) : [], sessionId: a.session_id });
});

route('PUT', '/api/attempts/([\\w-]+)/answers', async (req, env, m) => {
  const a = await loadAttempt(env, m[1], tokenOf(req));
  if (a.status !== 'in_progress') throw new HttpError(409, 'Already submitted');
  const incoming = (await body(req)).answers || {};
  const answers = JSON.parse(a.answers);
  for (const q of JSON.parse(a.questions)) {
    if (!(q.id in incoming)) continue;
    const v = incoming[q.id];
    if (q.type === 'short') answers[q.id] = clip(v, 500);
    else if (Number.isInteger(v) && v >= 0 && v < q.options.length) answers[q.id] = v;
  }
  await env.DB.prepare('UPDATE attempts SET answers=? WHERE id=?').bind(JSON.stringify(answers), a.id).run();
  await notify(env, a.session_id, 'teacher', { type: 'progress', attemptId: a.id, answered: Object.keys(answers).length });
  return json({ ok: true });
});

route('POST', '/api/attempts/([\\w-]+)/submit', async (req, env, m) => {
  const a = await loadAttempt(env, m[1], tokenOf(req));
  if (a.status === 'in_progress') {
    const r = await finalize(env, a);
    a.status = 'submitted'; a.score = r.score; a.max_score = r.max;
  }
  return json(studentView(a));
});

// Accepts sendBeacon (text/plain body) as well as fetch
route('POST', '/api/attempts/([\\w-]+)/violation', async (req, env, m) => {
  const a = await loadAttempt(env, m[1], tokenOf(req));
  if (a.status !== 'in_progress') return json(studentView(a));
  const b = await body(req);
  const kind = clip(b.kind, 40).replace(/[^\w]/g, '') || 'unknown';
  const r = await logViolation(env, a, kind, b.detail);
  a.strikes = r.strikes;
  if (a.max_strikes > 0 && a.strikes >= a.max_strikes) {
    const f = await finalize(env, a, true);
    a.status = 'submitted'; a.auto_submitted = 1; a.score = f.score; a.max_score = f.max;
  }
  return json(studentView(a));
});

route('GET', '/api/ws/attempt/([\\w-]+)', async (req, env, m) => {
  const a = await loadAttempt(env, m[1], tokenOf(req));
  return forwardWs(req, env, a.session_id, `role=student&attemptId=${a.id}&name=${encodeURIComponent(a.name)}`);
});

async function api(request, env, url) {
  for (const r of routes) {
    if (r.method !== request.method) continue;
    const m = url.pathname.match(r.re);
    if (m) return r.handler(request, env, m);
  }
  throw new HttpError(404, 'Not found');
}

function serveAsset(path) {
  const a = ASSETS[path];
  if (!a) return new Response('Not found', { status: 404 });
  return new Response(a.body, { headers: { 'content-type': a.type, 'cache-control': 'no-cache' } });
}

export default {
  async fetch(request, rawEnv) {
    const env = withDb(rawEnv);
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/s/') || url.pathname === '/s') {
        return serveAsset('/student.html');
      }
      if (url.pathname.startsWith('/api/')) return await api(request, env, url);
      return serveAsset(url.pathname === '/' ? '/index.html' : url.pathname);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Server error' }, 500);
    }
  },
};

/* ---------- Durable Object: one room per live session ---------- */
export class Room extends DurableObject {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/ws') {
      const [client, server] = Object.values(new WebSocketPair());
      const role = url.searchParams.get('role');
      if (role === 'student') {
        const att = { attemptId: url.searchParams.get('attemptId'), name: url.searchParams.get('name') };
        this.ctx.acceptWebSocket(server, ['student']);
        server.serializeAttachment(att);
        this.broadcast('teacher', { type: 'presence', attemptId: att.attemptId, name: att.name, online: true });
      } else {
        this.ctx.acceptWebSocket(server, ['teacher']);
      }
      return new Response(null, { status: 101, webSocket: client });
    }
    if (url.pathname === '/broadcast') {
      const { target, payload } = await request.json();
      this.broadcast(target, payload);
      return new Response('ok');
    }
    if (url.pathname === '/presence') {
      const ids = [...new Set(this.ctx.getWebSockets('student').map((s) => s.deserializeAttachment()?.attemptId).filter(Boolean))];
      return json(ids);
    }
    return new Response('Not found', { status: 404 });
  }

  broadcast(target, payload) {
    const msg = JSON.stringify(payload);
    const sockets = target === 'all' ? this.ctx.getWebSockets() : this.ctx.getWebSockets(target);
    for (const ws of sockets) { try { ws.send(msg); } catch { /* socket gone */ } }
  }

  async webSocketMessage(ws, message) {
    if (message === 'ping') { try { ws.send('pong'); } catch { /* ignore */ } }
  }

  async webSocketClose(ws, code) {
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code, 'bye'); } catch { /* already closed */ }
    await this.handleGone(ws);
  }
  async webSocketError(ws) { await this.handleGone(ws); }

  async handleGone(ws) {
    const att = ws.deserializeAttachment?.();
    if (!att?.attemptId) return;
    const stillHere = this.ctx.getWebSockets('student').some((s) => s !== ws && s.deserializeAttachment()?.attemptId === att.attemptId);
    if (stillHere) return;
    this.broadcast('teacher', { type: 'presence', attemptId: att.attemptId, name: att.name, online: false });
    const env = withDb(this.env);
    const a = await env.DB.prepare('SELECT * FROM attempts WHERE id=?').bind(att.attemptId).first();
    if (a && a.status === 'in_progress') await logViolation(env, a, 'disconnected', 'Connection lost / page closed');
  }
}
