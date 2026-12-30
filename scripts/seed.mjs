// حساب عرض: ولي أمر + طفلين + مهام + تسليمات ومكافآت، عشان التطبيق ما يفتحش فاضي.
import crypto from 'node:crypto';
import { q, one, ensureSchema } from '../lib/db.js';

const EMAIL = 'demo@mahami.app';
const PASSWORD = 'demo1234';
const hash = (p, s) => new Promise((res, rej) => crypto.scrypt(p, s, 64, (e, k) => (e ? rej(e) : res(k.toString('hex')))));

await ensureSchema();
const salt = crypto.randomBytes(16).toString('hex');
const user = await one(
  `INSERT INTO users (email, name, password_hash) VALUES ($1,$2,$3)
   ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name, password_hash = EXCLUDED.password_hash RETURNING id`,
  [EMAIL, 'حساب العرض', `${salt}:${await hash(PASSWORD, salt)}`]);

const kids = [
  { name: 'يوسف', age: 9, avatar: '🦊', tasks: [['نظّف أسنانك', 10, 'daily'], ['رتّب أوضتك', 15, 'daily'], ['ذاكر ٢٠ دقيقة', 20, 'daily'], ['ساعد في البيت', 25, 'weekly']] },
  { name: 'ملك', age: 7, avatar: '🐼', tasks: [['اقرأ صفحتين', 10, 'daily'], ['رتّبي سريرك', 10, 'daily'], ['غسل الأسنان', 5, 'daily']] },
];
for (const k of kids) {
  const child = (await one('SELECT id FROM children WHERE user_id = $1 AND name = $2', [user.id, k.name]))
    || (await one('INSERT INTO children (user_id, name, age, avatar) VALUES ($1,$2,$3,$4) RETURNING id', [user.id, k.name, k.age, k.avatar]));
  for (const [title, points, freq] of k.tasks) {
    const t = (await one('SELECT id FROM tasks WHERE child_id = $1 AND title = $2', [child.id, title]))
      || (await one('INSERT INTO tasks (user_id, child_id, title, points, freq) VALUES ($1,$2,$3,$4,$5) RETURNING id', [user.id, child.id, title, points, freq]));
    // a few approved completions over the last days + one pending today
    for (let d = 1; d <= 3; d++) {
      const day = new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);
      await q(`INSERT INTO completions (task_id, child_id, period_key, status, points, submitted_at, decided_at)
               VALUES ($1,$2,$3,'approved',$4, now() - ($5 || ' days')::interval, now() - ($5 || ' days')::interval)
               ON CONFLICT (task_id, period_key) DO NOTHING`, [t.id, child.id, 'd' + day, points, String(d)]);
    }
  }
  const today = new Date().toISOString().slice(0, 10);
  const first = await one('SELECT id, points FROM tasks WHERE child_id = $1 ORDER BY id LIMIT 1', [child.id]);
  if (first) {
    await q(`INSERT INTO completions (task_id, child_id, period_key, status, points)
             VALUES ($1,$2,$3,'pending',$4) ON CONFLICT (task_id, period_key) DO NOTHING`,
      [first.id, child.id, 'd' + today, first.points]);
  }
}
for (const [title, cost] of [['ساعة بلايستيشن', 100], ['رحلة حديقة', 200], ['فيلم مع العيلة', 60]]) {
  const exists = await one('SELECT id FROM rewards WHERE user_id = $1 AND title = $2', [user.id, title]);
  if (!exists) await q('INSERT INTO rewards (user_id, title, cost) VALUES ($1,$2,$3)', [user.id, title, cost]);
}
console.log('seed ok: demo@mahami.app / demo1234');
process.exit(0);
