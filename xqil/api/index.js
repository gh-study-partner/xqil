// XQIL API — one Vercel serverless function. Storage: Upstash Redis (REST). Payments: Paystack.
const crypto = require('crypto');
const { UPSTASH_REDIS_REST_URL: U1, UPSTASH_REDIS_REST_TOKEN: T1, KV_REST_API_URL: U2, KV_REST_API_TOKEN: T2, JWT_SECRET: JS, PAYSTACK_SECRET_KEY: PK, ADMIN_EMAIL, ADMIN_PASSWORD, GOOGLE_CLIENT_ID, RESEND_API_KEY, APP_URL = '', VAPID_PUBLIC_KEY: VP, VAPID_PRIVATE_KEY: VK, VAPID_SUBJECT = 'mailto:learaxqil@gmail.com' } = process.env;
const RU = U1 || U2, RT = T1 || T2;
let webpush = null; try { webpush = require('web-push'); if (VP && VK) webpush.setVapidDetails(VAPID_SUBJECT, VP, VK); else webpush = null; } catch { webpush = null; }
const r = async (...c) => (await (await fetch(RU, { method: 'POST', headers: { Authorization: 'Bearer ' + RT }, body: JSON.stringify(c) })).json()).result;
const get = async k => { const v = await r('GET', k); return v ? JSON.parse(v) : null; };
const set = (k, v) => r('SET', k, JSON.stringify(v));
const list = async s => { const ids = await r('SMEMBERS', s); return (await Promise.all(ids.map(i => get(s + ':' + i)))).filter(Boolean); };
const put = async (s, o) => { await set(s + ':' + o.id, o); await r('SADD', s, o.id); return o; };
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const sign = u => { const p = b64({ id: u.id, exp: Date.now() + 30 * 864e5 }); return p + '.' + crypto.createHmac('sha256', JS).update(p).digest('base64url'); };
const verify = t => { try { const [p, s] = t.split('.'); if (s !== crypto.createHmac('sha256', JS).update(p).digest('base64url')) return null; const d = JSON.parse(Buffer.from(p, 'base64url')); return d.exp > Date.now() ? d : null; } catch { return null; } };
const hash = (p, salt = crypto.randomBytes(16).toString('hex')) => salt + ':' + crypto.scryptSync(p, salt, 64).toString('hex');
const check = (p, h) => { try { return !!h && crypto.timingSafeEqual(Buffer.from(hash(p, h.split(':')[0])), Buffer.from(h)); } catch { return false; } };
const pub = u => ({ id: u.id, name: u.name, email: u.email, role: u.role, status: u.status, avatar: u.avatar || null });
const id = () => crypto.randomBytes(8).toString('hex');
const E = (c, m) => Object.assign(new Error(m), { c });
const cap = (v, n) => { v = String(v || ''); if (v.length > n) throw E(413, 'File too large'); return v; };
const getSettings = async () => (await get('settings')) || { commission: 15, certFee: 10, payoutHours: 2 };
const getState = async uid => ({ done: {}, read: 0, tour: 0, certs: [], passed: {}, ...(await get('us:' + uid)) });
const ROLES = ['learner', 'seller', 'admin'];

async function ensureAdmin() {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD || await r('GET', 'ue:' + ADMIN_EMAIL.toLowerCase())) return;
  const u = { id: id(), name: 'CEO', email: ADMIN_EMAIL.toLowerCase(), pw: hash(ADMIN_PASSWORD), role: 'admin', status: 'active', at: Date.now() };
  await put('users', u); await r('SET', 'ue:' + u.email, u.id); await set('us:' + u.id, { done: {}, read: 0, tour: 1, certs: [], passed: {} });
}
async function newUser(o) {
  const e = String(o.email || '').toLowerCase().trim(); if (!/^\S+@\S+\.\S+$/.test(e)) throw E(400, 'Enter a valid email');
  if (await r('GET', 'ue:' + e)) throw E(409, 'Email already registered');
  const u = { id: id(), name: String(o.name || e.split('@')[0]).slice(0, 80), email: e, pw: o.password ? hash(o.password) : null, role: o.role || 'learner', status: 'active', avatar: o.avatar || null, at: Date.now() };
  await put('users', u); await r('SET', 'ue:' + e, u.id); if (u.role === 'admin') await set('us:' + u.id, { done: {}, read: 0, tour: 1, certs: [], passed: {} }); return u;
}
const session = u => { if (u.status === 'suspended') throw E(403, 'Account suspended. Contact learaxqil@gmail.com'); return { user: pub(u), token: sign(u) }; };
const strip = c => ({ ...c, payout: undefined, qs: (c.qs || []).map(q => ({ q: q.q, o: q.o })) });
const cleanCourse = b => ({ title: String(b.title || '').slice(0, 120), cat: b.cat, price: Math.max(0, +b.price || 0), sponsored: !!b.sponsored, desc: String(b.desc || '').slice(0, 2000), cover: cap(b.cover, 400000) || undefined, lessons: (b.lessons || []).slice(0, 80).map(l => ({ t: String(l.t || '').slice(0, 140), v: String(l.v || '').slice(0, 400) })), notes: (b.notes || []).slice(0, 80).map(n => String(n).slice(0, 500)), qs: (b.qs || []).slice(0, 60) });
async function notify(t, ref) {
  await put('notes', { id: id(), t, ref, at: Date.now() });
  if (!webpush) return;
  for (const s of await list('push')) { try { await webpush.sendNotification(s.sub, JSON.stringify({ title: 'XQIL', body: t, url: '/' }), { TTL: 3600 }); } catch (e) { if (e.statusCode === 404 || e.statusCode === 410) { await r('SREM', 'push', s.id); await r('DEL', 'push:' + s.id); } } }
}
async function owns(u, c) { if (u.role === 'admin' || !c.price) return true; return (await list('sales')).some(s => s.userId === u.id && s.courseId === c.id && s.type === 'course'); }
async function pay(u, b, S) {
  const c = await get('courses:' + b.courseId); if (!c || c.status !== 'live') throw E(404, 'Course not found');
  let amount, extra = {}; if (b.type === 'cert') amount = S.certFee; else { amount = c.price; const seller = c.ownerId && await get('users:' + c.ownerId); if (seller?.subaccount) extra = { subaccount: seller.subaccount, transaction_charge: Math.round(amount * S.commission) }; }
  if (!amount) throw E(400, 'Nothing to pay');
  const res = await (await fetch('https://api.paystack.co/transaction/initialize', { method: 'POST', headers: { Authorization: 'Bearer ' + PK, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: u.email, amount: amount * 100, currency: 'GHS', callback_url: APP_URL + '/?paid=1', metadata: { userId: u.id, type: b.type, courseId: b.courseId }, ...extra }) })).json();
  if (!res.status) throw E(502, res.message); return { url: res.data.authorization_url };
}
async function payout(s) {
  const c = await get('courses:' + s.courseId), sel = c?.ownerId && await get('users:' + c.ownerId); if (!sel?.recipient) return false;
  const t = await (await fetch('https://api.paystack.co/transfer', { method: 'POST', headers: { Authorization: 'Bearer ' + PK, 'Content-Type': 'application/json' }, body: JSON.stringify({ source: 'balance', amount: Math.round(s.payout * 100), recipient: sel.recipient, reason: 'XQIL course payout', reference: s.id.replace(/[^a-z0-9]/gi, '') + 'po' }) })).json();
  if (t.status) { s.status = 'paid'; await set('sales:' + s.id, s); return true; } return false;
}
async function webhook(req, raw) {
  if (crypto.createHmac('sha512', PK).update(raw).digest('hex') !== req.headers['x-paystack-signature']) throw E(401, 'bad signature');
  const ev = JSON.parse(raw); if (ev.event !== 'charge.success') return { ok: 1 };
  const S = await getSettings(), d = ev.data, m = d.metadata || {}, amt = d.amount / 100, fee = m.type === 'cert' ? amt : +(amt * S.commission / 100).toFixed(2);
  const sale = await put('sales', { id: d.reference, ...m, amt, fee, payout: +(amt - fee).toFixed(2), status: m.type === 'cert' ? 'n/a' : 'due', at: Date.now() });
  if (m.type !== 'cert') { try { await payout(sale); } catch (e) { /* retried by daily cron */ } }
  return { ok: 1 };
}
async function handle(req, path, body, raw) {
  if (path === 'pay/webhook') return webhook(req, raw);
  if (path === 'health') return { ok: true, db: !!(RU && RT), jwt: !!JS, admin: !!(ADMIN_EMAIL && ADMIN_PASSWORD), paystack: !!PK, google: !!GOOGLE_CLIENT_ID, push: !!webpush };
  if (!RU || !RT || !JS) throw E(500, 'Server is not configured yet (missing environment variables)');
  const S = await getSettings(); await ensureAdmin();
  const me = verify((req.headers.authorization || '').slice(7)), cu = me && await get('users:' + me.id);
  const need = role => { if (!cu || cu.status !== 'active') throw E(401, 'Please log in again'); if (role && cu.role !== role) throw E(403, 'Not allowed'); };
  switch (path) {
    case 'config': return { googleClientId: GOOGLE_CLIENT_ID || null, vapidPublicKey: webpush ? VP : null, ...S };
    case 'auth/signup': { if (String(body.password || '').length < 6) throw E(400, 'Password must be at least 6 characters'); return session(await newUser({ name: body.name, email: body.email, password: body.password })); }
    case 'auth/login': { const e = String(body.email || '').toLowerCase().trim(), n = await r('INCR', 'rl:' + e); if (n === 1) await r('EXPIRE', 'rl:' + e, 900); if (n > 10) throw E(429, 'Too many attempts. Try again in 15 minutes.');
      const i = await r('GET', 'ue:' + e), u = i && await get('users:' + i); if (!u || !check(body.password || '', u.pw)) throw E(401, 'Wrong email or password'); await r('DEL', 'rl:' + e); return session(u); }
    case 'auth/google': { const t = String(body.access_token || ''); const ti = await (await fetch('https://oauth2.googleapis.com/tokeninfo?access_token=' + encodeURIComponent(t))).json();
      if (!GOOGLE_CLIENT_ID || (ti.aud !== GOOGLE_CLIENT_ID && ti.azp !== GOOGLE_CLIENT_ID)) throw E(401, 'Google sign-in failed');
      const g = await (await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: 'Bearer ' + t } })).json(); if (!g.email || g.email_verified === false) throw E(401, 'Google email not verified');
      const e = g.email.toLowerCase(), i = await r('GET', 'ue:' + e); let u = i && await get('users:' + i); if (!u) u = await newUser({ name: g.name, email: e, avatar: g.picture }); return session(u); }
    case 'auth/forgot': { const i = await r('GET', 'ue:' + String(body.email || '').toLowerCase()); if (i) { const t = crypto.randomBytes(24).toString('hex'); await r('SET', 'rs:' + t, i, 'EX', 3600); if (RESEND_API_KEY) await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: 'Bearer ' + RESEND_API_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ from: 'XQIL <onboarding@resend.dev>', to: body.email, subject: 'Reset your XQIL password', html: `<p>Reset your password (link valid for 1 hour): <a href="${APP_URL}/?reset=${t}">Reset password</a></p>` }) }); } return { ok: 1 }; }
    case 'auth/reset': { const i = await r('GET', 'rs:' + body.token); if (!i || String(body.password || '').length < 6) throw E(400, 'Invalid or expired link'); const u = await get('users:' + i); u.pw = hash(body.password); await set('users:' + i, u); await r('DEL', 'rs:' + body.token); return { ok: 1 }; }
    case 'auth/me': need(); return { user: pub(cu) };
    case 'auth/password': { need(); if (String(body.password || '').length < 6) throw E(400, 'Password must be at least 6 characters'); if (cu.pw && !check(body.current || '', cu.pw)) throw E(401, 'Current password is wrong'); cu.pw = hash(body.password); await set('users:' + cu.id, cu); return { ok: 1 }; }
    case 'profile': { need(); if (body.name) cu.name = String(body.name).slice(0, 80); if (body.avatar) cu.avatar = cap(body.avatar, 90000); await set('users:' + cu.id, cu); return { user: pub(cu) }; }
    case 'state': { need(); const st = await getState(cu.id); if (req.method === 'POST') { if (body.done && typeof body.done === 'object') st.done = body.done; if (body.read >= 0) st.read = +body.read; if (body.tour) st.tour = 1; await set('us:' + cu.id, st); } return { done: st.done, read: st.read, tour: st.tour, certs: st.certs }; }
    case 'courses': { need(); if (req.method === 'POST') { const c = cleanCourse(body); await put('courses', { id: id(), ...c, owner: cu.name, ownerId: cu.id, payout: body.payout, status: 'pending' }); return { ok: 1 }; } return (await list('courses')).filter(c => c.status === 'live').map(strip); }
    case 'exam': { need(); const c = await get('courses:' + body.courseId); if (!c || !(c.qs || []).length) throw E(404, 'Exam not found'); if (!await owns(cu, c)) throw E(402, 'Enroll to take the exam');
      const ans = body.answers || [], s = c.qs.filter((q, i) => ans[i] === q.a).length, p = Math.round(s / c.qs.length * 100), pass = p >= 60;
      if (pass) { const st = await getState(cu.id); st.passed[c.id] = Date.now(); await set('us:' + cu.id, st); } return { p, pass }; }
    case 'cert': { need(); const c = await get('courses:' + body.courseId), st = await getState(cu.id); if (!c || !st.passed[c.id]) throw E(403, 'Pass the exam first');
      let ct = st.certs.find(x => x.cid === c.id); if (ct) return { cert: ct };
      const free = !c.price && !c.sponsored; if (free && !(await list('sales')).some(s => s.userId === cu.id && s.courseId === c.id && s.type === 'cert')) throw E(402, 'Certificate fee required');
      ct = { id: 'XQIL-' + crypto.randomBytes(3).toString('hex').toUpperCase(), cid: c.id, name: cu.name, date: Date.now() }; st.certs.push(ct); await set('us:' + cu.id, st); return { cert: ct }; }
    case 'my': need(); return (await list('sales')).filter(x => x.userId === cu.id);
    case 'notes': need(); return (await list('notes')).sort((a, b) => a.at - b.at);
    case 'push/subscribe': { need(); if (!body.sub?.endpoint) throw E(400, 'Bad subscription'); const pid = crypto.createHash('sha1').update(body.sub.endpoint).digest('hex').slice(0, 16); await put('push', { id: pid, sub: body.sub, userId: cu.id }); return { ok: 1 }; }
    case 'dreams': { need(); const L = (await list('dreams')).sort((a, b) => b.at - a.at).slice(0, 40), um = {};
      await Promise.all(L.map(async d => { d.likes = await r('SCARD', 'dl:' + d.id); d.liked = !!(await r('SISMEMBER', 'dl:' + d.id, cu.id)); d.cm = (await r('LRANGE', 'dc:' + d.id, 0, -1)).map(x => JSON.parse(x));
        for (const c of d.cm) { if (!(c.byId in um)) um[c.byId] = (await get('users:' + c.byId))?.avatar || null; c.av = um[c.byId]; } })); return L; }
    case 'dreams/like': { need(); const k = 'dl:' + body.id; if (await r('SISMEMBER', k, cu.id)) await r('SREM', k, cu.id); else await r('SADD', k, cu.id); return { likes: await r('SCARD', k), liked: !!(await r('SISMEMBER', k, cu.id)) }; }
    case 'dreams/comment': { need(); const t = String(body.t || '').trim().slice(0, 500); if (!t) throw E(400, 'Write a comment'); const c = { id: id(), byId: cu.id, by: cu.name, t, at: Date.now() }; await r('RPUSH', 'dc:' + body.postId, JSON.stringify(c)); return { ...c, av: cu.avatar || null }; }
    case 'dreams/comment/delete': { need(); const k = 'dc:' + body.postId; for (const x of await r('LRANGE', k, 0, -1)) { const c = JSON.parse(x); if (c.id === body.id) { if (c.byId !== cu.id && cu.role !== 'admin') throw E(403, 'Not allowed'); await r('LREM', k, 1, x); break; } } return { ok: 1 }; }
    case 'community': { need(); if (req.method === 'POST') return put('community', { id: id(), by: cu.name, txt: String(body.txt || '').slice(0, 1000), at: Date.now() }); return (await list('community')).sort((a, b) => b.at - a.at).slice(0, 100); }
    case 'requests': need(); return put('requests', { id: id(), at: Date.now(), type: body.type, extra: body.extra, name: cu.name, email: cu.email, phone: String(body.phone || '').slice(0, 30), msg: String(body.msg || '').slice(0, 2000) });
    case 'pay/init': need(); return pay(cu, body, S);
    // ---------- admin ----------
    case 'admin/users': { need('admin'); if (req.method === 'GET') return (await list('users')).map(pub); const a = body.action;
      if (a === 'create') { if (String(body.password || '').length < 6) throw E(400, 'Password must be at least 6 characters'); return { user: pub(await newUser({ name: body.name, email: body.email, password: body.password, role: ROLES.includes(body.role) ? body.role : 'learner' })) }; }
      const u = await get('users:' + body.id); if (!u) throw E(404, 'User not found'); const self = u.id === cu.id;
      if (a === 'dissolve') { if (self) throw E(400, 'You cannot dissolve your own account'); await r('SREM', 'users', u.id); await r('DEL', 'users:' + u.id, 'ue:' + u.email, 'us:' + u.id); }
      else if (a === 'reset') { if (String(body.password || '').length < 6) throw E(400, 'Password must be at least 6 characters'); u.pw = hash(body.password); await set('users:' + u.id, u); }
      else if (a === 'role') { if (self || !ROLES.includes(body.role)) throw E(400, 'Not allowed'); u.role = body.role; await set('users:' + u.id, u); }
      else if (a === 'suspended' || a === 'active') { if (self) throw E(400, 'You cannot suspend yourself'); u.status = a; await set('users:' + u.id, u); } else throw E(400, 'Unknown action'); return { ok: 1 }; }
    case 'admin/review': { need('admin'); const c = await get('courses:' + body.id); if (!c) throw E(404, 'Not found'); c.status = body.status; await set('courses:' + c.id, c);
      if (body.status === 'live') { if (c.ownerId) { const o = await get('users:' + c.ownerId); if (o?.role === 'learner') { o.role = 'seller'; await set('users:' + o.id, o); } } await notify('New course: ' + c.title, 'course'); } return { ok: 1 }; }
    case 'admin/all-courses': need('admin'); return list('courses');
    case 'admin/courses': { need('admin'); const b = cleanCourse(body); if (body.id) { const c = await get('courses:' + body.id); if (!c) throw E(404, 'Not found'); Object.assign(c, b); if (!b.cover) delete c.cover; await set('courses:' + c.id, c); return c; }
      const c = await put('courses', { id: id(), owner: 'XQIL', status: 'live', ...b }); await notify('New course: ' + c.title, 'course'); return c; }
    case 'admin/dreams': { need('admin'); const d = await put('dreams', { id: id(), by: 'XQIL Team', txt: String(body.txt || '').slice(0, 2000), media: cap(body.media, 450000) || null, video: String(body.video || '').slice(0, 400) || null, at: Date.now() }); await notify('New post on My Dreams', 'dream'); return { ...d, likes: 0, liked: false, cm: [] }; }
    case 'admin/dreams/delete': { need('admin'); await r('SREM', 'dreams', body.id); await r('DEL', 'dreams:' + body.id, 'dc:' + body.id, 'dl:' + body.id); return { ok: 1 }; }
    case 'admin/notes': { need('admin'); const t = String(body.t || '').slice(0, 300); if (!t) throw E(400, 'Write a message'); await notify(t, 'admin'); return { ok: 1 }; }
    case 'admin/sales': need('admin'); return list('sales');
    case 'admin/requests': need('admin'); return (await list('requests')).sort((a, b) => b.at - a.at);
    case 'admin/partners': { need('admin'); if (req.method === 'POST') { await set('partners', body); return { ok: 1 }; } return (await get('partners')) || []; }
    case 'admin/settings': { need('admin'); await set('settings', { commission: Math.min(90, Math.max(0, +body.commission || 0)), certFee: Math.max(0, +body.certFee || 0), payoutHours: Math.max(1, +body.payoutHours || 2) }); return { ok: 1 }; }
    case 'cron/payouts': { if (!process.env.CRON_SECRET || req.headers.authorization !== 'Bearer ' + process.env.CRON_SECRET) throw E(401, 'Unauthorized'); let n = 0; for (const x of (await list('sales')).filter(x => x.status === 'due')) { try { if (await payout(x)) n++; } catch (e) { } } return { paid: n }; }
  }
  throw E(404, 'Not found');
}
const readRaw = req => new Promise(ok => { if (req.readableEnded) return ok(''); let d = ''; const t = setTimeout(() => ok(d), 4000); req.on('data', c => d += c); req.on('end', () => { clearTimeout(t); ok(d); }); req.on('error', () => ok(d)); });
module.exports = async (req, res) => {
  try {
    const path = [].concat(req.query.path || []).join('/');
    const raw = await readRaw(req);
    let body = {}; if (path !== 'pay/webhook') { if (raw) { try { body = JSON.parse(raw); } catch { throw E(400, 'Bad request'); } } else if (req.body && typeof req.body === 'object') body = req.body; }
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(await handle(req, path, body, raw));
  } catch (e) { res.status(e.c || 500).json({ error: e.c ? e.message : 'Server error' }); }
};
module.exports.config = { api: { bodyParser: false } };
