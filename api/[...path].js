// مهامي API — one serverless router. Signup/signin are public; everything else
// needs a session, and every child, task, completion and reward is filtered by
// the signed-in parent's id. Points are computed from approved rows only.
import crypto from 'node:crypto';
import { q, one, ensureSchema } from '../lib/db.js';
import { googleConfigured, authUrl, exchangeCode, redirectUri, GOOGLE_STATE_COOKIE } from '../lib/google.js';
import { adminConfigured, checkPassword, isAdmin, adminCookieValue, ADMIN_COOKIE, COOKIE_ATTRS } from '../lib/admin.js';
import { PLUS_DEFAULTS, PLUS_FEATURES, DURATIONS, premiumActive, plusConfig } from '../lib/plus.js';

const COOKIE = 'mhm_session';
const MAX_AGE = 60 * 60 * 24 * 30;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/;

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}
const fail = (res, status, message, field) => json(res, status, { error: message, field: field || null });

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 20000) reject(new Error('too large')); });
    req.on('end', () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('bad json')); }
    });
    req.on('error', reject);
  });
}

function parseCookies(header) {
  const out = {};
  (header || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');

function hashPassword(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, key) => (err ? reject(err) : resolve(key.toString('hex'))));
  });
}

function safeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

function setSession(res, token) {
  res.setHeader('Set-Cookie',
    `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
}

async function currentUser(req) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (!token) return null;
  return one(
    `SELECT u.id, u.email, u.name, u.premium, u.premium_until FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now()`, [hashToken(token)]);
}

async function ownedChild(userId, childId) {
  const id = Number(childId);
  if (!Number.isInteger(id) || id <= 0) return null;
  return one('SELECT id, name, age, avatar FROM children WHERE id = $1 AND user_id = $2', [id, userId]);
}

// The period a completion belongs to: the day for daily tasks, the Monday of
// the current week for weekly ones. That keeps one completion per period.
function periodKey(freq, now = new Date()) {
  const d = new Date(now.getTime() + 3 * 3600 * 1000); // Cairo-ish offset keeps the day stable
  const day = d.toISOString().slice(0, 10);
  if (freq === 'weekly') {
    const dt = new Date(day + 'T00:00:00Z');
    const shift = (dt.getUTCDay() + 6) % 7;
    dt.setUTCDate(dt.getUTCDate() - shift);
    return 'w' + dt.toISOString().slice(0, 10);
  }
  return 'd' + day;
}

async function pointsOf(childId) {
  const row = await one(
    `SELECT
       COALESCE((SELECT SUM(points) FROM completions WHERE child_id = $1 AND status = 'approved'), 0)::int AS earned,
       COALESCE((SELECT SUM(cost) FROM redemptions WHERE child_id = $1 AND status = 'approved'), 0)::int AS spent`,
    [childId]);
  const points = Math.max(0, (row.earned || 0) - (row.spent || 0));
  return { earned: row.earned || 0, spent: row.spent || 0, points, stars: Math.floor(points / 50) };
}

export default async function handler(req, res) {
  const route = String(req.url || '').split('?')[0].replace(/^\/api\/?/, '').replace(/\/$/, '');
  const method = req.method || 'GET';
  const url = new URL(req.url || '/', 'http://localhost');

  try {
    await ensureSchema();

    // ------------------------------------------------- دخول موحّد من الـhub
    if (route === 'auth/sso' && method === 'GET') {
      const ssoToken = String(url.searchParams.get('t') || '');
      const nextPath = String(url.searchParams.get('next') || '/');
      if (!ssoToken) return fail(res, 400, 'التوكن ناقص');
      const hub = process.env.HUB_URL || 'https://karoura-apps.vercel.app';
      let info = null;
      try {
        const r = await fetch(`${hub}/api/sso/consume`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ t: ssoToken }),
        });
        if (r.ok) info = await r.json();
      } catch (e) {}
      if (!info || !info.email) return fail(res, 401, 'اللينك ده مش صالح — ادخل من صفحة الحساب تاني');
      const ssoEmail = String(info.email).toLowerCase();
      let ssoUser = await one('SELECT id, email, name FROM users WHERE lower(email) = $1', [ssoEmail]);
      if (!ssoUser) {
        ssoUser = await one(
          `INSERT INTO users (email, name, password_hash) VALUES ($1,$2,NULL)
           ON CONFLICT (email) DO UPDATE SET name = users.name
           RETURNING id, email, name`,
          [ssoEmail, String(info.name || ssoEmail.split('@')[0]).slice(0, 80)]
        );
      }
      const ssoSession = crypto.randomBytes(32).toString('hex');
      const ssoExpires = new Date(Date.now() + MAX_AGE * 1000);
      await q('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
        [hashToken(ssoSession), ssoUser.id, ssoExpires]);
      res.setHeader('Set-Cookie',
        `${COOKIE}=${ssoSession}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
      const safeNext = nextPath.startsWith('/') && !nextPath.startsWith('//') ? nextPath : '/';
      res.statusCode = 302;
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Location', safeNext);
      return res.end();
    }


    // ------------------------------------------------- الدخول بحساب جوجل
    if (route === 'auth/google/start' && method === 'GET') {
      if (!googleConfigured()) return fail(res, 503, 'الدخول بجوجل مش مظبوط');
      const state = crypto.randomBytes(16).toString('hex');
      const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
      res.setHeader('Set-Cookie', `${GOOGLE_STATE_COOKIE}=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secure}`);
      res.statusCode = 302;
      res.setHeader('Location', authUrl(redirectUri(req), state));
      return res.end();
    }

    if (route === 'auth/google/callback' && method === 'GET') {
      if (!googleConfigured()) return fail(res, 503, 'الدخول بجوجل مش مظبوط');
      if (url.searchParams.get('error')) {
        res.statusCode = 302;
        res.setHeader('Location', '/?google=cancelled');
        return res.end();
      }
      const state = String(url.searchParams.get('state') || '');
      const saved = parseCookies(req.headers.cookie)[GOOGLE_STATE_COOKIE] || '';
      if (!state || state !== saved) return fail(res, 400, 'الطلب ده انتهت صلاحيته، جرّب تدخل تاني');
      const code = String(url.searchParams.get('code') || '');
      if (!code) return fail(res, 400, 'جوجل مارجّعش كود');
      let info;
      try {
        info = await exchangeCode(code, redirectUri(req));
      } catch {
        return fail(res, 502, 'جوجل مردّش، جرّب تاني');
      }
      if (!info.sub || !info.email || !info.emailVerified) return fail(res, 400, 'الإيميل ده مش متأكد عند جوجل');
      let user = await one('SELECT id, email, name FROM users WHERE google_sub = $1', [info.sub]);
      if (!user) {
        const byEmail = await one('SELECT id, email, name FROM users WHERE lower(email) = $1', [info.email]);
        if (byEmail) {
          await q('UPDATE users SET google_sub = $1 WHERE id = $2', [info.sub, byEmail.id]);
          user = byEmail;
        } else {
          user = await one(
            `INSERT INTO users (email, name, password_hash, google_sub) VALUES ($1,$2,NULL,$3)
             ON CONFLICT (email) DO UPDATE SET google_sub = EXCLUDED.google_sub
             RETURNING id, email, name`,
            [info.email, info.name || info.email.split('@')[0], info.sub]
          );
        }
      }
      const token = crypto.randomBytes(32).toString('hex');
      const expires = new Date(Date.now() + MAX_AGE * 1000);
      await q('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
        [hashToken(token), user.id, expires]);
      const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
      res.setHeader('Set-Cookie', [
        `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${secure}`,
        `${GOOGLE_STATE_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
      ]);
      res.statusCode = 302;
      res.setHeader('Location', '/#/dashboard');
      return res.end();
    }


    // ------------------------------------------------------------------ admin
    if (route === 'admin/login' && method === 'POST') {
      const body = await readBody(req);
      if (!adminConfigured()) return fail(res, 503, 'صفحة الأدمن مش مظبوطة');
      if (!checkPassword(body.password)) return fail(res, 401, 'الباسورد غلط');
      res.setHeader('Set-Cookie', `${ADMIN_COOKIE}=${adminCookieValue()}; ${COOKIE_ATTRS}`);
      return json(res, 200, { ok: true });
    }
    if (route === 'admin/logout' && method === 'POST') {
      res.setHeader('Set-Cookie', `${ADMIN_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
      return json(res, 200, { ok: true });
    }
    if (route === 'admin/users' && method === 'GET') {
      if (!isAdmin(req.headers.cookie)) return fail(res, 401, 'محتاج تسجيل دخول الأدمن');
      const totals = await one(`
        SELECT (SELECT COUNT(*)::int FROM users) AS users,
               (SELECT COUNT(*)::int FROM users WHERE created_at > now() - interval '7 days') AS new7,
               (SELECT COUNT(*)::int FROM sessions WHERE last_seen > now() - interval '7 days') AS active7,
               (SELECT COUNT(*)::int FROM children) AS children,
               (SELECT COUNT(*)::int FROM tasks WHERE active) AS tasks,
               (SELECT COUNT(*)::int FROM completions) AS completions,
               (SELECT COUNT(*)::int FROM completions WHERE status = 'pending') AS pending,
               (SELECT COUNT(*)::int FROM completions WHERE status = 'approved') AS approved,
               (SELECT COUNT(*)::int FROM redemptions WHERE status = 'approved') AS redemptions`);
      const users = await q(`
        SELECT u.id, u.email, u.name, u.created_at,
               (SELECT MAX(s.last_seen) FROM sessions s WHERE s.user_id = u.id) AS last_seen,
               (SELECT COUNT(*)::int FROM children c WHERE c.user_id = u.id) AS children,
               (SELECT COUNT(*)::int FROM tasks t WHERE t.user_id = u.id AND t.active) AS tasks,
               (SELECT COUNT(*)::int FROM completions c JOIN tasks t ON t.id = c.task_id
                 WHERE t.user_id = u.id AND c.status = 'approved') AS approved,
               (SELECT MAX(c.submitted_at) FROM completions c JOIN tasks t ON t.id = c.task_id
                 WHERE t.user_id = u.id) AS last_activity
          FROM users u ORDER BY u.created_at DESC LIMIT 200`);
      return json(res, 200, {
        totals,
        users: users.map((u) => ({
          id: Number(u.id), email: u.email, name: u.name, created_at: u.created_at,
          last_seen: u.last_seen, last_activity: u.last_activity,
          children: u.children, tasks: u.tasks, approved: u.approved,
        })),
      });
    }

    // ------------------------------------------------------------------- auth
    // ------------------------------------------------------------ أدمن: بلس
    if (route === 'admin/plus' && method === 'GET') {
      if (!isAdmin(req.headers.cookie)) return fail(res, 401, 'ادخل بكلمة السر الأول');
      const status = ['pending', 'active', 'rejected', 'all'].includes(String(url.searchParams.get('status')))
        ? String(url.searchParams.get('status')) : 'pending';
      const rows = await q(
        `SELECT p.id, p.email, p.amount, p.reference, p.receipt IS NOT NULL AS has_receipt, p.status,
                p.sender_name, p.sender_phone,
                p.duration, p.created_at, p.decided_at, u.premium, u.premium_until
           FROM plus_requests p JOIN users u ON u.id = p.user_id
          ${status === 'all' ? '' : 'WHERE p.status = $1'}
          ORDER BY p.created_at DESC LIMIT 200`, status === 'all' ? [] : [status]);
      const counts = await q(`SELECT status, COUNT(*)::int AS n FROM plus_requests GROUP BY status`);
      return json(res, 200, {
        status,
        counts: counts.reduce((a, r) => ({ ...a, [r.status]: r.n }), {}),
        requests: rows.map((r) => ({
          id: Number(r.id), email: r.email, amount: Number(r.amount),
          reference: r.reference, hasReceipt: !!r.has_receipt, status: r.status,
          senderName: r.sender_name, senderPhone: r.sender_phone,
          duration: r.duration, createdAt: r.created_at, decidedAt: r.decided_at,
          premium: premiumActive(r), premiumUntil: r.premium_until,
        })),
      });
    }

    if (route === 'admin/plus/receipt' && method === 'GET') {
      if (!isAdmin(req.headers.cookie)) return fail(res, 401, 'ادخل بكلمة السر الأول');
      const id = Number(url.searchParams.get('id'));
      const row = await one('SELECT receipt FROM plus_requests WHERE id = $1', [id]);
      if (!row || !row.receipt) return fail(res, 404, 'مفيش صورة');
      const m = /^data:(image\/[a-z]+);base64,(.*)$/.exec(row.receipt);
      if (!m) return fail(res, 404, 'صورة غير صالحة');
      res.statusCode = 200;
      res.setHeader('Content-Type', m[1]);
      res.setHeader('Cache-Control', 'no-store');
      return res.end(Buffer.from(m[2], 'base64'));
    }

    if (route === 'admin/plus/decide' && method === 'POST') {
      if (!isAdmin(req.headers.cookie)) return fail(res, 401, 'ادخل بكلمة السر الأول');
      const b = await readBody(req);
      const id = Number(b.id);
      const action = b.action === 'activate' ? 'activate' : b.action === 'reject' ? 'reject' : null;
      if (!id || !action) return fail(res, 400, 'طلب غير مكتمل');
      const duration = Object.prototype.hasOwnProperty.call(DURATIONS, String(b.duration)) ? String(b.duration) : 'month';
      const row = await one('SELECT id, user_id, status FROM plus_requests WHERE id = $1', [id]);
      if (!row) return fail(res, 404, 'الطلب مش موجود');
      if (action === 'activate') {
        const interval = DURATIONS[duration];
        if (interval) {
          await q(
            `UPDATE users SET premium = true,
                    premium_since = COALESCE(premium_since, now()),
                    premium_until = GREATEST(COALESCE(premium_until, now()), now()) + interval '${interval}'
              WHERE id = $1`, [row.user_id]);
        } else {
          await q(`UPDATE users SET premium = true, premium_since = COALESCE(premium_since, now()), premium_until = NULL WHERE id = $1`, [row.user_id]);
        }
        await q(`UPDATE plus_requests SET status = 'active', duration = $2, decided_at = now() WHERE id = $1`, [id, duration]);
      } else {
        await q(`UPDATE plus_requests SET status = 'rejected', decided_at = now() WHERE id = $1`, [id]);
      }
      const u2 = await one('SELECT premium, premium_until FROM users WHERE id = $1', [row.user_id]);
      return json(res, 200, { ok: true, id, status: action === 'activate' ? 'active' : 'rejected', premium: premiumActive(u2), premiumUntil: u2.premium_until });
    }

    if (route === 'admin/settings' && method === 'GET') {
      if (!isAdmin(req.headers.cookie)) return fail(res, 401, 'ادخل بكلمة السر الأول');
      return json(res, 200, { plus: await plusConfig(q) });
    }

    if (route === 'admin/settings' && method === 'POST') {
      if (!isAdmin(req.headers.cookie)) return fail(res, 401, 'ادخل بكلمة السر الأول');
      const b = await readBody(req);
      const price = Number(b.price);
      if (!Number.isFinite(price) || price < 0 || price > 100000) return fail(res, 400, 'السعر مش منطقي');
      const payUrl = String(b.payUrl || '').trim();
      if (payUrl && !/^https?:\/\//.test(payUrl)) return fail(res, 400, 'لينك الدفع لازم يبدأ بـ http');
      await q(`INSERT INTO app_settings (key, value) VALUES ('plus_price', $1)
               ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [String(Math.round(price))]);
      if (payUrl) {
        await q(`INSERT INTO app_settings (key, value) VALUES ('plus_pay_url', $1)
                 ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [payUrl]);
      }
      return json(res, 200, { ok: true, plus: await plusConfig(q) });
    }

    if (route === 'signup' && method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const name = String(body.name || '').trim();
      const password = String(body.password || '');
      if (!EMAIL_RE.test(email)) return fail(res, 400, 'اكتب إيميل صحيح', 'email');
      if (name.length < 2) return fail(res, 400, 'اكتب اسمك', 'name');
      if (password.length < 8) return fail(res, 400, 'الباسورد لازم ٨ حروف على الأقل', 'password');
      if (await one('SELECT id FROM users WHERE email = $1', [email])) return fail(res, 409, 'الإيميل ده متسجل قبل كده', 'email');
      const salt = crypto.randomBytes(16).toString('hex');
      const user = await one('INSERT INTO users (email, name, password_hash) VALUES ($1,$2,$3) RETURNING id, email, name',
        [email, name, `${salt}:${await hashPassword(password, salt)}`]);
      const token = crypto.randomBytes(32).toString('hex');
      await q('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
        [hashToken(token), user.id, new Date(Date.now() + MAX_AGE * 1000)]);
      setSession(res, token);
      return json(res, 201, { user: { id: Number(user.id), email: user.email, name: user.name } });
    }

    if (route === 'signin' && method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const user = await one('SELECT id, email, name, password_hash FROM users WHERE email = $1', [email]);
      if (!user) return fail(res, 401, 'الإيميل أو الباسورد غلط');
      if (!user.password_hash) return fail(res, 401, 'الإيميل ده متسجل بجوجل — ادخل بجوجل');
      const [salt, stored] = String(user.password_hash).split(':');
      if (!safeEqual(await hashPassword(String(body.password || ''), salt), stored)) return fail(res, 401, 'الإيميل أو الباسورد غلط');
      const token = crypto.randomBytes(32).toString('hex');
      await q('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
        [hashToken(token), user.id, new Date(Date.now() + MAX_AGE * 1000)]);
      setSession(res, token);
      return json(res, 200, { user: { id: Number(user.id), email: user.email, name: user.name } });
    }

    const user = await currentUser(req);

    if (route === 'signout' && method === 'POST') {
      const token = parseCookies(req.headers.cookie)[COOKIE];
      if (token) await q('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
      res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
      return json(res, 200, { ok: true });
    }
    if (!user) return fail(res, 401, 'لازم تسجل الدخول الأول');
    if (route === 'me' && method === 'GET') {
      await q('UPDATE sessions SET last_seen = now() WHERE token_hash = $1',
        [hashToken(parseCookies(req.headers.cookie)[COOKIE] || '')]);
      return json(res, 200, { user: { id: Number(user.id), email: user.email, name: user.name, premium: premiumActive(user), premiumUntil: user.premium_until } });
    }

    // --------------------------------------------------------------- بلس
    if (route === 'plus/state' && method === 'GET') {
      const cfg = await plusConfig(q);
      const last = await one(`SELECT status, created_at FROM plus_requests WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, [user.id]);
      return json(res, 200, {
        plus: premiumActive(user), until: user.premium_until, config: cfg,
        features: PLUS_FEATURES,
        lastRequest: last ? { status: last.status, createdAt: last.created_at } : null,
      });
    }

    if (route === 'plus/request' && method === 'POST') {
      const b = await readBody(req);
      if (premiumActive(user)) return fail(res, 409, 'حسابك بلس بالفعل');
      const reference = String(b.reference || '').trim().slice(0, 60) || null;
      const senderName = String(b.senderName || '').trim().slice(0, 80);
      const senderPhone = String(b.senderPhone || '').replace(/[^0-9+]/g, '').slice(0, 20);
      if (senderName.length < 3) return fail(res, 400, 'اكتب الاسم اللي حوّلت بيه', 'senderName');
      if (senderPhone.replace(/\D/g, '').length < 8) return fail(res, 400, 'اكتب رقم الموبايل اللي حوّلت منه', 'senderPhone');

      const receipt = typeof b.receipt === 'string' && /^data:image\/(png|jpe?g|webp);base64,/.test(b.receipt) && b.receipt.length < 1500000 ? b.receipt : null;
      if (!reference && !receipt) return fail(res, 400, 'اكتب رقم عملية التحويل أو ارفع صورة الإيصال');
      const cfg = await plusConfig(q);
      const open = await one(`SELECT id FROM plus_requests WHERE user_id = $1 AND status = 'pending'`, [user.id]);
      if (open) return fail(res, 409, 'عندك طلب مستني المراجعة، مش محتاج تبعت تاني');
      const row = await one(
        `INSERT INTO plus_requests (user_id, email, amount, reference, receipt, sender_name, sender_phone)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         RETURNING id, status, created_at`, [user.id, user.email, cfg.price, reference, receipt, senderName, senderPhone]);
      return json(res, 201, { request: { id: Number(row.id), status: row.status, createdAt: row.created_at } });
    }

    // تقرير الأسبوع لكل طفل — من مميزات بلس
    const reportRoute = route.match(/^report\/(\d+)$/);
    if (reportRoute && method === 'GET') {
      const child = await ownedChild(user.id, reportRoute[1]);
      if (!child) return fail(res, 404, 'الطفل ده مش موجود');
      if (!premiumActive(user)) return json(res, 402, { error: 'تقرير الأسبوع من مميزات بلس', field: null, plus: true });
      const p = await pointsOf(child.id);
      const week = await one(
        `SELECT COUNT(*)::int AS approved, COALESCE(SUM(points),0)::int AS points
           FROM completions WHERE child_id = $1 AND status = 'approved' AND decided_at > now() - interval '7 days'`, [child.id]);
      const pending = await one(`SELECT COUNT(*)::int AS n FROM completions WHERE child_id = $1 AND status = 'pending'`, [child.id]);
      const rewards = await one(
        `SELECT COUNT(*)::int AS n FROM redemptions WHERE child_id = $1 AND status = 'approved' AND decided_at > now() - interval '7 days'`, [child.id]);
      const tasks = await one(`SELECT COUNT(*)::int AS n FROM tasks WHERE child_id = $1 AND active`, [child.id]);
      return json(res, 200, {
        child: { id: Number(child.id), name: child.name, avatar: child.avatar },
        points: p.points, stars: p.stars, earned: p.earned, spent: p.spent,
        week: { approved: week.approved, points: week.points, rewards: rewards.n },
        pending: pending.n, tasks: tasks.n,
      });
    }

    // --------------------------------------------------------------- children
    if (route === 'children' && method === 'GET') {
      const rows = await q('SELECT id, name, age, avatar FROM children WHERE user_id = $1 ORDER BY created_at ASC', [user.id]);
      const out = [];
      for (const c of rows) {
        const p = await pointsOf(c.id);
        const pending = await one(
          `SELECT COUNT(*)::int AS n FROM completions WHERE child_id = $1 AND status = 'pending'`, [c.id]);
        const todayTasks = await one(
          `SELECT COUNT(*)::int AS n FROM tasks WHERE child_id = $1 AND active`, [c.id]);
        out.push({
          id: Number(c.id), name: c.name, age: c.age, avatar: c.avatar,
          points: p.points, stars: p.stars, earned: p.earned, spent: p.spent,
          pending: pending.n, tasks: todayTasks.n,
        });
      }
      return json(res, 200, { children: out });
    }

    if (route === 'children' && method === 'POST') {
      const body = await readBody(req);
      const name = String(body.name || '').trim();
      const age = body.age === '' || body.age == null ? null : Number(body.age);
      const avatar = String(body.avatar || '🐣').slice(0, 4);
      if (name.length < 2) return fail(res, 400, 'اكتب اسم الطفل', 'name');
      if (age !== null && (!Number.isInteger(age) || age < 3 || age > 16)) return fail(res, 400, 'السن لازم يكون بين ٣ و١٦', 'age');
      const cfg = await plusConfig(q);
      const cnt = await one('SELECT COUNT(*)::int AS n FROM children WHERE user_id = $1', [user.id]);
      if (!premiumActive(user) && cnt.n >= cfg.freeChildren) {
        return json(res, 402, { error: `الحساب المجاني لحد ${cfg.freeChildren} أطفال — بلس يفتحلك بلا حد`, field: null, plus: true });
      }
      const row = await one('INSERT INTO children (user_id, name, age, avatar) VALUES ($1,$2,$3,$4) RETURNING id, name, age, avatar',
        [user.id, name, age, avatar]);
      return json(res, 201, { child: { id: Number(row.id), name: row.name, age: row.age, avatar: row.avatar } });
    }

    // ------------------------------------------------------------------ tasks
    if (route === 'tasks' && method === 'POST') {
      const body = await readBody(req);
      const child = await ownedChild(user.id, body.childId);
      if (!child) return fail(res, 404, 'الطفل ده مش موجود');
      const title = String(body.title || '').trim();
      const note = String(body.note || '').trim().slice(0, 120) || null;
      const points = Number(body.points);
      const freq = body.freq === 'weekly' ? 'weekly' : 'daily';
      if (title.length < 2) return fail(res, 400, 'اكتب اسم المهمة', 'title');
      if (!Number.isInteger(points) || points < 1 || points > 200) return fail(res, 400, 'النقاط من ١ لـ ٢٠٠', 'points');
      const cfgT = await plusConfig(q);
      const cntT = await one('SELECT COUNT(*)::int AS n FROM tasks WHERE child_id = $1 AND active', [child.id]);
      if (!premiumActive(user) && cntT.n >= cfgT.freeTasksPerChild) {
        return json(res, 402, { error: `الحساب المجاني لحد ${cfgT.freeTasksPerChild} مهام لكل طفل — بلس يفتحلك بلا حد`, field: null, plus: true });
      }
      const row = await one(
        'INSERT INTO tasks (user_id, child_id, title, note, points, freq) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, title, note, points, freq, active',
        [user.id, child.id, title, note, points, freq]);
      return json(res, 201, { task: { id: Number(row.id), title: row.title, note: row.note, points: row.points, freq: row.freq, active: row.active } });
    }

    const taskToggle = route.match(/^tasks\/(\d+)$/);
    if (taskToggle && method === 'POST') {
      const body = await readBody(req);
      const task = await one('SELECT id, user_id, active FROM tasks WHERE id = $1 AND user_id = $2', [Number(taskToggle[1]), user.id]);
      if (!task) return fail(res, 404, 'المهمة دي مش موجودة');
      if (body.action === 'delete') {
        await q('DELETE FROM tasks WHERE id = $1', [task.id]);
        return json(res, 200, { deleted: true });
      }
      const row = await one('UPDATE tasks SET active = NOT active WHERE id = $1 RETURNING active', [task.id]);
      return json(res, 200, { active: row.active });
    }

    // ------------------------------------------------------- child day screen
    const today = route.match(/^child\/(\d+)\/today$/);
    if (today && method === 'GET') {
      const child = await ownedChild(user.id, today[1]);
      if (!child) return fail(res, 404, 'الطفل ده مش موجود');
      const tasks = await q(
        `SELECT id, title, note, points, freq, active FROM tasks
          WHERE child_id = $1 AND active ORDER BY freq DESC, created_at ASC`, [child.id]);
      const rows = [];
      for (const t of tasks) {
        const key = periodKey(t.freq);
        const done = await one('SELECT status, points FROM completions WHERE task_id = $1 AND period_key = $2', [t.id, key]);
        rows.push({
          id: Number(t.id), title: t.title, note: t.note, points: t.points, freq: t.freq,
          status: done ? done.status : 'todo',
        });
      }
      const p = await pointsOf(child.id);
      const rewards = await q('SELECT id, title, cost FROM rewards WHERE user_id = $1 AND active ORDER BY cost ASC', [user.id]);
      const pendingRewards = await q(
        `SELECT r.id, r.cost, w.title FROM redemptions r JOIN rewards w ON w.id = r.reward_id
          WHERE r.child_id = $1 AND r.status = 'pending' ORDER BY r.created_at DESC`, [child.id]);
      return json(res, 200, {
        child: { id: Number(child.id), name: child.name, avatar: child.avatar, age: child.age },
        tasks: rows,
        points: p.points, stars: p.stars, earned: p.earned, spent: p.spent,
        rewards: rewards.map((r) => ({ id: Number(r.id), title: r.title, cost: r.cost, affordable: p.points >= r.cost })),
        pendingRewards: pendingRewards.map((r) => ({ id: Number(r.id), title: r.title, cost: r.cost })),
      });
    }

    const submit = route.match(/^tasks\/(\d+)\/submit$/);
    if (submit && method === 'POST') {
      const task = await one(
        `SELECT t.id, t.child_id, t.points, t.freq FROM tasks t
          WHERE t.id = $1 AND t.user_id = $2 AND t.active`, [Number(submit[1]), user.id]);
      if (!task) return fail(res, 404, 'المهمة دي مش موجودة');
      const key = periodKey(task.freq);
      const row = await one(
        `INSERT INTO completions (task_id, child_id, period_key, status, points)
         VALUES ($1,$2,$3,'pending',$4)
         ON CONFLICT (task_id, period_key) DO UPDATE SET status = 'pending', submitted_at = now()
         RETURNING id, status`, [task.id, task.child_id, key, task.points]);
      return json(res, 200, { completion: { id: Number(row.id), status: row.status } });
    }

    // ------------------------------------------------------------ parent board
    if (route === 'board' && method === 'GET') {
      const kids = await q('SELECT id, name, avatar FROM children WHERE user_id = $1 ORDER BY created_at ASC', [user.id]);
      const out = [];
      for (const k of kids) {
        const p = await pointsOf(k.id);
        const pending = await q(
          `SELECT c.id, c.submitted_at, c.points, t.title, t.freq FROM completions c
             JOIN tasks t ON t.id = c.task_id
            WHERE c.child_id = $1 AND c.status = 'pending' ORDER BY c.submitted_at ASC`, [k.id]);
        const tasks = await q(
          `SELECT id, title, note, points, freq, active FROM tasks WHERE child_id = $1 ORDER BY active DESC, created_at ASC`, [k.id]);
        const recent = await q(
          `SELECT c.id, c.decided_at, c.status, c.points, t.title FROM completions c
             JOIN tasks t ON t.id = c.task_id
            WHERE c.child_id = $1 AND c.status <> 'pending' ORDER BY c.decided_at DESC LIMIT 6`, [k.id]);
        const pendingRewards = await q(
          `SELECT r.id, r.cost, w.title FROM redemptions r JOIN rewards w ON w.id = r.reward_id
            WHERE r.child_id = $1 AND r.status = 'pending' ORDER BY r.created_at ASC`, [k.id]);
        out.push({
          id: Number(k.id), name: k.name, avatar: k.avatar, points: p.points, stars: p.stars,
          pending: pending.map((x) => ({ id: Number(x.id), title: x.title, points: x.points, freq: x.freq, submittedAt: x.submitted_at })),
          tasks: tasks.map((t) => ({ id: Number(t.id), title: t.title, note: t.note, points: t.points, freq: t.freq, active: t.active })),
          recent: recent.map((r) => ({ id: Number(r.id), title: r.title, status: r.status, points: r.points, at: r.decided_at })),
          pendingRewards: pendingRewards.map((r) => ({ id: Number(r.id), title: r.title, cost: r.cost })),
        });
      }
      return json(res, 200, { children: out });
    }

    const decide = route.match(/^completions\/(\d+)\/decide$/);
    if (decide && method === 'POST') {
      const body = await readBody(req);
      const action = body.action === 'approve' ? 'approved' : body.action === 'reject' ? 'rejected' : null;
      if (!action) return fail(res, 400, 'قرار غير معروف');
      const row = await one(
        `SELECT c.id, c.status, c.points, c.child_id FROM completions c
           JOIN tasks t ON t.id = c.task_id
          WHERE c.id = $1 AND t.user_id = $2`, [Number(decide[1]), user.id]);
      if (!row) return fail(res, 404, 'الطلب ده مش موجود');
      await q(`UPDATE completions SET status = $2, decided_at = now(), points = $3 WHERE id = $1`,
        [row.id, action, action === 'approved' ? row.points : 0]);
      return json(res, 200, { status: action });
    }

    // ---------------------------------------------------------------- rewards
    if (route === 'rewards' && method === 'GET') {
      const rows = await q('SELECT id, title, cost, active FROM rewards WHERE user_id = $1 ORDER BY cost ASC', [user.id]);
      return json(res, 200, { rewards: rows.map((r) => ({ id: Number(r.id), title: r.title, cost: r.cost, active: r.active })) });
    }

    if (route === 'rewards' && method === 'POST') {
      const body = await readBody(req);
      const title = String(body.title || '').trim();
      const cost = Number(body.cost);
      if (title.length < 2) return fail(res, 400, 'اكتب اسم المكافأة', 'title');
      if (!Number.isInteger(cost) || cost < 5 || cost > 5000) return fail(res, 400, 'التكلفة من ٥ لـ ٥٠٠٠ نقطة', 'cost');
      const row = await one('INSERT INTO rewards (user_id, title, cost) VALUES ($1,$2,$3) RETURNING id, title, cost, active',
        [user.id, title, cost]);
      return json(res, 201, { reward: { id: Number(row.id), title: row.title, cost: row.cost, active: row.active } });
    }

    const rewardRedeem = route.match(/^rewards\/(\d+)\/redeem$/);
    if (rewardRedeem && method === 'POST') {
      const body = await readBody(req);
      const child = await ownedChild(user.id, body.childId);
      if (!child) return fail(res, 404, 'الطفل ده مش موجود');
      const reward = await one('SELECT id, cost, active FROM rewards WHERE id = $1 AND user_id = $2', [Number(rewardRedeem[1]), user.id]);
      if (!reward || !reward.active) return fail(res, 404, 'المكافأة دي مش موجودة');
      const p = await pointsOf(child.id);
      if (p.points < reward.cost) return fail(res, 400, 'النقاط مش كفاية لسه');
      const row = await one('INSERT INTO redemptions (reward_id, child_id, cost) VALUES ($1,$2,$3) RETURNING id',
        [reward.id, child.id, reward.cost]);
      return json(res, 200, { redemption: { id: Number(row.id), status: 'pending' } });
    }

    const rewardDecide = route.match(/^redemptions\/(\d+)\/decide$/);
    if (rewardDecide && method === 'POST') {
      const body = await readBody(req);
      const action = body.action === 'approve' ? 'approved' : body.action === 'reject' ? 'rejected' : null;
      if (!action) return fail(res, 400, 'قرار غير معروف');
      const row = await one(
        `SELECT r.id FROM redemptions r JOIN rewards w ON w.id = r.reward_id
          WHERE r.id = $1 AND w.user_id = $2`, [Number(rewardDecide[1]), user.id]);
      if (!row) return fail(res, 404, 'الطلب ده مش موجود');
      await q('UPDATE redemptions SET status = $2, decided_at = now() WHERE id = $1', [row.id, action]);
      return json(res, 200, { status: action });
    }

    return fail(res, 404, 'المسار ده مش موجود');
  } catch (err) {
    const message = err && err.message ? err.message : 'خطأ غير متوقع';
    if (message === 'bad json') return fail(res, 400, 'البيانات مش مقروءة');
    console.error('api error', route, message);
    return fail(res, 500, 'حصل خطأ في السيرفر');
  }
}
