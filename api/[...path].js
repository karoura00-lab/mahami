// مهامي API — one serverless router. Signup/signin are public; everything else
// needs a session, and every child, task, completion and reward is filtered by
// the signed-in parent's id. Points are computed from approved rows only.
import crypto from 'node:crypto';
import { q, one, ensureSchema } from '../lib/db.js';
import { adminConfigured, checkPassword, isAdmin, adminCookieValue, ADMIN_COOKIE, COOKIE_ATTRS } from '../lib/admin.js';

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
    `SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id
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

  try {
    await ensureSchema();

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
      return json(res, 200, { user: { id: Number(user.id), email: user.email, name: user.name } });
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
