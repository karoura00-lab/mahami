// مهامي frontend: hash router + views, no framework, no build step.
const view = document.getElementById('view');
const toastEl = document.getElementById('toast');
const state = { user: null, children: [], board: null, kid: null };

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n) => String(n == null ? 0 : n).replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);

function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => toastEl.classList.remove('show'), 2600);
}

// ------------------------------------------------ لمسات بلس: ناعمة ومحدودة
// المشترك ميشوفش حاجة. رسالة واحدة بالكتير في الجلسة، و«مش دلوقتي» بيسجّل اليوم.
const plusMoment = { info: null, shownThisSession: false };
let pendingPlusLine = false;
const dayKey = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
const readFlag = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const writeFlag = (k, v) => { try { localStorage.setItem(k, v); } catch { /* وضع خاص */ } };
const arNum = (v) => String(v == null ? '' : v).replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]);
const plusDismissedToday = () => readFlag('mhm_plus_off') === dayKey();
function dismissPlusToday() { writeFlag('mhm_plus_off', dayKey()); plusMoment.shownThisSession = true; }
async function plusInfo() {
  if (!plusMoment.info) {
    try { plusMoment.info = await api('plus/state'); } catch { plusMoment.info = { plus: true }; }
  }
  return plusMoment.info;
}
function plusOfferLine(p) {
  const c = p.config || {};
  return `أطفال بلا حد بدل ${num(c.freeChildren || 2)}، ومهام بلا حد لكل طفل بدل ${num(c.freeTasksPerChild || 5)}، وتقرير الأسبوع`;
}
function upsellSheet({ title, body, note }) {
  if (document.getElementById('upsell')) return;
  plusMoment.shownThisSession = true;
  const el = document.createElement('div');
  el.id = 'upsell';
  el.className = 'upsell';
  el.innerHTML = `<div class="upsellCard" role="dialog" aria-modal="true" aria-label="مهامي بلس">
      <h2>${esc(title)}</h2>
      <p>${esc(body)}</p>
      ${note ? `<p class="small muted">${esc(note)}</p>` : ''}
      <div class="upsellBtns">
        <a class="btn gold" href="#/plus" id="upsellGo">اعرف عن Plus</a>
        <button class="btn ghost" id="upsellNo" type="button">مش دلوقتي</button>
      </div>
    </div>`;
  document.body.appendChild(el);
  el.querySelector('#upsellNo').addEventListener('click', () => { dismissPlusToday(); el.remove(); });
  el.querySelector('#upsellGo').addEventListener('click', () => el.remove());
}
async function plusLineUnder(where) {
  const p = await plusInfo();
  if (p.plus || plusDismissedToday() || plusMoment.shownThisSession) return;
  plusMoment.shownThisSession = true;
  const firstTime = readFlag('mhm_plus_first') !== '1';
  if (firstTime) writeFlag('mhm_plus_first', '1');
  const line = document.createElement('p');
  line.className = 'plusLine';
  line.innerHTML = `${firstTime ? 'عايز المزيد؟' : 'عايز تكمل؟'} بلس بيفتح ${plusOfferLine(p)}.
    <a href="#/plus">اعرف عن Plus</a>
    <button type="button" class="linklike" id="plusNo">مش دلوقتي</button>`;
  const host = document.querySelector(where);
  if (host) host.appendChild(line);
  const no = line.querySelector('#plusNo');
  if (no) no.addEventListener('click', () => { dismissPlusToday(); line.remove(); });
}

// ---------------------------------------------------------------- أصوات
// ملفات جوه التطبيق (تشتغل أوفلاين). عناصر Audio عادية عشان الوضع الصامت يفضل صامت.
const SFX = { approve: '/sfx/approve.mp3', reject: '/sfx/reject.mp3' };
const sfxOn = () => { try { return localStorage.getItem('mhm_sfx') !== '0'; } catch { return true; } };
const sfxCache = {};
function playSfx(name) {
  if (!sfxOn()) return;
  try {
    const a = sfxCache[name] || (sfxCache[name] = new Audio(SFX[name]));
    a.currentTime = 0;
    a.volume = 0.9;
    const pr = a.play();
    if (pr && pr.catch) pr.catch(() => { /* صامت أو ممنوع */ });
  } catch { /* مفيش صوت؟ مش مشكلة */ }
}
function setSfx(on) {
  try { localStorage.setItem('mhm_sfx', on ? '1' : '0'); } catch { /* وضع خاص */ }
  document.querySelectorAll('[data-sfx]').forEach((b) => {
    b.textContent = on ? '🔊' : '🔇';
    b.setAttribute('aria-label', on ? 'الصوت شغال — اضغط للكتم' : 'الصوت مكتوم — اضغط للتشغيل');
    b.setAttribute('aria-pressed', on ? 'false' : 'true');
  });
}
function wireSfxButtons() {
  document.querySelectorAll('[data-sfx]').forEach((b) => {
    if (b.dataset.wired) return;
    b.dataset.wired = '1';
    b.addEventListener('click', () => setSfx(!sfxOn()));
  });
  setSfx(sfxOn());
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-sfx]');
  if (!b) return;
  e.preventDefault();
  setSfx(!sfxOn());
});

async function api(path, opts = {}) {
  const res = await fetch('/api/' + path, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok) {
    const err = new Error((data && data.error) || 'حصل خطأ');
    err.field = data && data.field;
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

// --------------------------------------------------------------- auth views
function viewLanding() {
  view.innerHTML = `
    <h1>مهام يومية، ومكافآت بيحددها الأهل</h1>
    <p class="lede">إنت بتضيف المهام (نظّف أسنانك، رتّب أوضتك، ذاكر ٢٠ دقيقة)، وطفلك بيعلّم إنه خلّصها،
      وإنت بتأكد. النقاط بتتجمع، والمكافأة بتتستنى موافقتك.</p>
    <div class="card">
      <h2>دخول ولي الأمر</h2>
      <form id="signinForm">
        <div class="field"><label for="email">الإيميل</label>
          <input id="email" type="email" autocomplete="username" required placeholder="name@example.com"></div>
        <div class="field"><label for="password">الباسورد</label>
          <input id="password" type="password" autocomplete="current-password" required></div>
        <p class="err" id="err"></p>
        <button class="btn" type="submit">ادخل</button>
      </form>
      <hr class="sep">
            <a class="btn ghost" href="/api/auth/google/start" style="display:block;text-align:center;margin:10px 0">الدخول بحساب جوجل</a>
            <a class="btn ghost" href="https://karoura-apps.vercel.app/?app=mahami" style="display:block;text-align:center;margin:10px 0">دخول بحساب واحد لكل التطبيقات</a>
<p class="muted">ما عندكش حساب؟ <a href="#/signup">اعمل حساب جديد</a></p>
      <p class="muted">حساب العرض: <bdi><b>demo@mahami.app</b></bdi> وكلمة السر <bdi><b>demo1234</b></bdi></p>
    </div>`;

  document.getElementById('signinForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    try {
      const d = await api('signin', { method: 'POST', body: { email: e.target.email.value, password: e.target.password.value } });
      state.user = d.user;
      location.hash = '#/dashboard';
    } catch (err) {
      if (err.status === 402 && err.data && err.data.plus) {
        const p = await plusInfo();
        upsellSheet({
          title: 'وصلت لحد الأطفال في الخطة المجانية',
          body: `${arNum(err.message)}. بلس بيفتحلك ${plusOfferLine(p)}.`,
          note: `الاشتراك ${num(p.config ? p.config.price : 0)} جنيه — دفعة واحدة على إنستاباي، والتفعيل بإيد.`,
        });
        document.getElementById('err').textContent = '';
        return;
      }
      document.getElementById('err').textContent = err.message;
    }
    finally { btn.disabled = false; }
  });
}

function viewSignup() {
  view.innerHTML = `
    <h1>حساب جديد</h1>
    <p class="lede">حساب واحد ليك، وكل طفل ليه مهامه ونقاطه.</p>
    <div class="card">
      <form id="signupForm">
        <div class="field"><label for="name">اسمك</label><input id="name" required autocomplete="name"></div>
        <div class="field"><label for="email">الإيميل</label><input id="email" type="email" required autocomplete="username"></div>
        <div class="field"><label for="password">الباسورد (٨ حروف على الأقل)</label>
          <input id="password" type="password" required minlength="8" autocomplete="new-password"></div>
        <p class="err" id="err"></p>
        <button class="btn" type="submit">اعمل الحساب</button>
      </form>
      <hr class="sep">
      <p class="muted">عندك حساب؟ <a href="#/">ادخل من هنا</a></p>
    </div>`;
  document.getElementById('signupForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    try {
      const d = await api('signup', { method: 'POST', body: { name: e.target.name.value, email: e.target.email.value, password: e.target.password.value } });
      state.user = d.user;
      location.hash = '#/dashboard';
    } catch (err) { document.getElementById('err').textContent = err.message; }
    finally { btn.disabled = false; }
  });
}

// -------------------------------------------------------------- parent views
// تنقّل من فوق: سِجمنتيد (مش شريط تحت) — لوحة العيلة / متابعة الطفل / شاشة الطفل
function segNav(active, kidId) {
  const b = kidId ? `#/board/${kidId}` : '#/dashboard';
  const k = kidId ? `#/kid/${kidId}` : '#/dashboard';
  const item = (key, href, label, icon) =>
    `<a href="${href}" ${active === key ? 'aria-current="page"' : ''}>${icon} ${label}</a>`;
  return `<nav class="seg" aria-label="التنقّل">${item('home', '#/dashboard', 'لوحتي', '🏠')}${item('board', b, 'المتابعة', '📋')}${item('kid', k, 'شاشة الطفل', '🧒')}${item('plus', '#/plus', 'بلس', '⭐')}</nav>
  <button class="sfxBtn" type="button" data-sfx aria-pressed="${sfxOn() ? 'false' : 'true'}" aria-label="${sfxOn() ? 'الصوت شغال — اضغط للكتم' : 'الصوت مكتوم — اضغط للتشغيل'}">${sfxOn() ? '🔊' : '🔇'}</button>`;
}

function kidCard(c) {
  return `
    <div class="kid">
      <div class="av">${esc(c.avatar || '🐣')}</div>
      <div class="who">
        <b>${esc(c.name)}</b>
        <span class="muted">${num(c.points)} نقطة · ${num(c.stars)} نجمة · ${num(c.tasks)} مهمة</span>
        ${c.pending ? `<span class="badge wait">${num(c.pending)} مستنية تأكيدك</span>` : ''}
      </div>
      <div class="kidBtns">
        <a class="btn gold small" href="#/kid/${c.id}">شاشة الطفل</a>
        <a class="btn ghost small" href="#/board/${c.id}">المتابعة</a>
        <a class="btn ghost small" href="#/report/${c.id}">تقرير الأسبوع</a>
      </div>
    </div>`;
}

async function viewDashboard() {
  view.innerHTML = `<div class="loading">بنجهّز لوحتك…</div>`;
  const d = await api('children');
  state.children = d.children;
  const pendingTotal = d.children.reduce((s, c) => s + c.pending, 0);
  view.innerHTML = `
    <h1>أهلاً ${esc(state.user.name)}</h1>
    <p class="lede">${pendingTotal ? `عندك ${num(pendingTotal)} مهمة مستنية تأكيد.` : 'كل حاجة متأكدة، يوم سعيد.'}</p>
    ${segNav('home', d.children[0] ? d.children[0].id : null)}
    <div class="card">
      <h2>عيالك</h2>
      ${d.children.length ? d.children.map(kidCard).join('') : `<div class="empty"><span class="big">🐣</span>لسه مفيش أطفال. أضف طفل وابدأ مهامه.</div>`}
    </div>
    <div class="card">
      <h2>أضف طفل</h2>
      <form id="childForm">
        <div class="field"><label for="cname">الاسم</label><input id="cname" required placeholder="اسم الطفل"></div>
        <div class="row">
          <div class="field"><label for="cage">السن</label>
            <select id="cage"><option>4</option><option>5</option><option>6</option><option selected>7</option><option>8</option><option>9</option><option>10</option><option>11</option><option>12</option></select></div>
          <div class="field"><label for="cav">الشكل</label>
            <select id="cav"><option value="🐣">🐣 كتكوت</option><option value="🐼">🐼 باندا</option><option value="🦊">🦊 تعلب</option><option value="🐯">🐯 نمر</option><option value="🦁">🦁 أسد</option><option value="🐨">🐨 كوالا</option></select></div>
        </div>
        <p class="err" id="err"></p>
        <button class="btn gold" type="submit">أضف</button>
      </form>
    </div>
    <div class="card">
      <h2>المكافآت</h2>
      <div id="rewardList"><span class="muted">بتحميل…</span></div>
      <hr class="sep">
      <form id="rewardForm">
        <div class="row">
          <div class="field" style="flex:2"><label for="rtitle">مكافأة جديدة</label><input id="rtitle" placeholder="مثلاً: ساعة بلايستيشن"></div>
          <div class="field"><label for="rcost">بالنقاط</label><input id="rcost" type="number" min="5" value="50"></div>
        </div>
        <button class="btn ghost" type="submit">أضف مكافأة</button>
      </form>
    </div>
    <div class="card" id="plusCard">
      <h2>مهامي بلس</h2>
      <p class="muted" id="plusLine">أطفال بلا حد، ومهام بلا حد لكل طفل، وتقرير الأسبوع.</p>
      <a class="btn ghost" href="#/plus" id="plusBtn">اعرف بلس</a>
    </div>
    <button class="btn ghost" id="signout">خروج</button>`;

  document.getElementById('childForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('children', { method: 'POST', body: { name: document.getElementById('cname').value, age: document.getElementById('cage').value, avatar: document.getElementById('cav').value } });
      toast('تمت الإضافة');
      await viewDashboard();
    } catch (err) {
      if (err.status === 402 && err.data && err.data.plus) {
        const p = await plusInfo();
        upsellSheet({
          title: 'وصلت لحد الأطفال في الخطة المجانية',
          body: `${arNum(err.message)}. بلس بيفتحلك ${plusOfferLine(p)}.`,
          note: `الاشتراك ${num(p.config ? p.config.price : 0)} جنيه — دفعة واحدة على إنستاباي، والتفعيل بإيد.`,
        });
        document.getElementById('err').textContent = '';
        return;
      }
      document.getElementById('err').textContent = err.message;
    }
  });

  document.getElementById('rewardForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('rewards', { method: 'POST', body: { title: document.getElementById('rtitle').value, cost: Number(document.getElementById('rcost').value) } });
      toast('تمت إضافة المكافأة');
      await loadRewards();
      e.target.reset();
    } catch (err) { toast(err.message); }
  });

  document.getElementById('signout').addEventListener('click', async () => {
    await api('signout', { method: 'POST' });
    state.user = null;
    location.hash = '#/';
  });

  await loadRewards();

  api('plus/state').then((p) => {
    const card = document.getElementById('plusCard');
    if (!card) return;
    if (p.plus) { card.remove(); return; }
    const c = p.config || {};
    document.getElementById('plusLine').textContent = p.lastRequest && p.lastRequest.status === 'pending'
      ? 'طلبك مستني التفعيل — أول ما نتأكد من التحويل هيشتغل على طول.'
      : `أطفال بلا حد بدل ${num(c.freeChildren || 2)}، ومهام بلا حد لكل طفل بدل ${num(c.freeTasksPerChild || 5)}، وتقرير الأسبوع — ${num(c.price || 0)} جنيه مرة واحدة.`;
  }).catch(() => {});
}

async function loadRewards() {
  const box = document.getElementById('rewardList');
  if (!box) return;
  const d = await api('rewards');
  box.innerHTML = d.rewards.length
    ? d.rewards.map((r) => `<div class="sess"><span>${esc(r.title)}</span><span class="pill">${num(r.cost)} نقطة</span></div>`).join('')
    : '<p class="muted">لسه مفيش مكافآت. أضف واحدة تحت عشان الطفل يشتغل عليها.</p>';
}

// --------------------------------------------------------------- board view
async function viewBoard(childId) {
  view.innerHTML = `<div class="loading">بنجيب المهام…</div>`;
  const d = await api('board');
  const kid = d.children.find((c) => String(c.id) === String(childId)) || d.children[0];
  if (!kid) { location.hash = '#/dashboard'; return; }

  view.innerHTML = `
    ${segNav('board', kid.id)}
    <h1>${esc(kid.avatar)} ${esc(kid.name)}</h1>
    <p class="lede">${num(kid.points)} نقطة · ${num(kid.stars)} نجمة</p>

    <div class="card">
      <h2>مستنية تأكيدك</h2>
      ${kid.pending.length ? kid.pending.map((p) => `
        <div class="approve">
          <div class="who"><b>${esc(p.title)}</b><span class="muted">${num(p.points)} نقطة · ${p.freq === 'weekly' ? 'أسبوعية' : 'يومية'}</span></div>
          <button class="btn small" data-approve="${p.id}">أكد</button>
          <button class="btn ghost small" data-reject="${p.id}">لأ</button>
        </div>`).join('') : '<p class="muted">مفيش حاجة مستنية.</p>'}
    </div>

    ${kid.pendingRewards.length ? `<div class="card">
      <h2>طلبات مكافآت</h2>
      ${kid.pendingRewards.map((r) => `
        <div class="approve">
          <div class="who"><b>${esc(r.title)}</b><span class="muted">${num(r.cost)} نقطة</span></div>
          <button class="btn small" data-rew-approve="${r.id}">وافق</button>
          <button class="btn ghost small" data-rew-reject="${r.id}">لأ</button>
        </div>`).join('')}
    </div>` : ''}

    <div class="card">
      <h2>مهام ${esc(kid.name)}</h2>
      ${kid.tasks.length ? kid.tasks.map((t) => `
        <div class="taskRow">
          <div class="who">
            <b>${esc(t.title)}</b>
            <span class="muted">${t.freq === 'weekly' ? 'كل أسبوع' : 'كل يوم'} · ${num(t.points)} نقطة</span>
          </div>
          <button class="btn ghost small" data-toggle="${t.id}">${t.active ? 'وقّف' : 'شغّل'}</button>
        </div>`).join('') : '<p class="muted">لسه مفيش مهام. أضف أول مهمة تحت.</p>'}
      <hr class="sep">
      <form id="taskForm">
        <div class="field"><label for="ttitle">مهمة جديدة</label><input id="ttitle" placeholder="نظّف أسنانك" required></div>
        <div class="row">
          <div class="field"><label for="tpoints">نقاط</label><input id="tpoints" type="number" min="1" max="200" value="10"></div>
          <div class="field"><label for="tfreq">التكرار</label>
            <select id="tfreq"><option value="daily">كل يوم</option><option value="weekly">كل أسبوع</option></select></div>
        </div>
        <button class="btn gold" type="submit">أضف المهمة</button>
      </form>
    </div>

    <div class="card">
      <h2>آخر القرارات</h2>
      ${kid.recent.length ? kid.recent.map((r) => `<div class="sess"><span>${esc(r.title)}</span>
        <span class="badge ${r.status === 'approved' ? 'ok' : 'bad'}">${r.status === 'approved' ? 'اتأكدت' : 'مرفوضة'}</span></div>`).join('') : '<p class="muted">لسه مفيش قرارات.</p>'}
    </div>`;

  document.querySelectorAll('[data-approve]').forEach((b) => b.addEventListener('click', async () => {
    await api(`completions/${b.dataset.approve}/decide`, { method: 'POST', body: { action: 'approve' } });
    playSfx('approve');
    toast('اتأكدت');
    viewBoard(kid.id);
  }));
  document.querySelectorAll('[data-reject]').forEach((b) => b.addEventListener('click', async () => {
    await api(`completions/${b.dataset.reject}/decide`, { method: 'POST', body: { action: 'reject' } });
    playSfx('reject');
    toast('اترفضت');
    viewBoard(kid.id);
  }));
  document.querySelectorAll('[data-rew-approve]').forEach((b) => b.addEventListener('click', async () => {
    await api(`redemptions/${b.dataset.rewApprove}/decide`, { method: 'POST', body: { action: 'approve' } });
    toast('المكافأة اتفعلت');
    viewBoard(kid.id);
  }));
  document.querySelectorAll('[data-rew-reject]').forEach((b) => b.addEventListener('click', async () => {
    await api(`redemptions/${b.dataset.rewReject}/decide`, { method: 'POST', body: { action: 'reject' } });
    toast('اترفضت');
    viewBoard(kid.id);
  }));
  document.querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', async () => {
    await api(`tasks/${b.dataset.toggle}`, { method: 'POST', body: { action: 'toggle' } });
    viewBoard(kid.id);
  }));
  document.getElementById('taskForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('tasks', { method: 'POST', body: { childId: kid.id, title: document.getElementById('ttitle').value, points: Number(document.getElementById('tpoints').value), freq: document.getElementById('tfreq').value } });
      toast('تمت الإضافة');
      viewBoard(kid.id);
    } catch (err) {
      if (err.status === 402 && err.data && err.data.plus) {
        const p = await plusInfo();
        upsellSheet({
          title: 'وصلت لحد المهام في الخطة المجانية',
          body: `${arNum(err.message)}. بلس بيفتحلك ${plusOfferLine(p)}.`,
          note: `الاشتراك ${num(p.config ? p.config.price : 0)} جنيه — دفعة واحدة على إنستاباي، والتفعيل بإيد.`,
        });
        return;
      }
      toast(err.message);
    }
  });
}

// ----------------------------------------------------------------- kid view
async function viewKid(childId) {
  view.innerHTML = `<div class="loading">لحظة…</div>`;
  const d = await api(`child/${childId}/today`);
  state.kid = d;
  const done = d.tasks.filter((t) => t.status === 'approved').length;
  const pct = d.tasks.length ? Math.round((done / d.tasks.length) * 100) : 0;

  view.innerHTML = `
    ${segNav('kid', d.child.id)}
    <div class="stat">
      <div><b>${num(d.points)}</b><span>نقطة</span></div>
      <div><b>${num(d.stars)}</b><span>نجمة</span></div>
      <div><b>${num(done)}/${num(d.tasks.length)}</b><span>مهمة خلصت</span></div>
    </div>
    <h1>${esc(d.child.avatar)} مهام ${esc(d.child.name)} النهاردة</h1>
    <div class="bar"><i style="width:${pct}%"></i></div>
    <p class="muted">خلصت ${num(done)} من ${num(d.tasks.length)} مهمة.</p>

    <div class="card">
      ${d.tasks.length ? d.tasks.map((t) => {
        const st = t.status;
        const label = st === 'approved' ? 'خلصتها ✓' : st === 'pending' ? 'مستنية تأكيد بابا/ماما' : st === 'rejected' ? 'جرّب تاني' : 'علّم إنك خلصت';
        return `<button class="kidTask ${st}" data-task="${t.id}" ${st !== 'todo' && st !== 'rejected' ? 'disabled' : ''}>
          <span class="tick">${st === 'approved' ? '✓' : st === 'pending' ? '⏳' : '○'}</span>
          <span class="ttext"><b>${esc(t.title)}</b>
            <span class="muted">${t.freq === 'weekly' ? 'كل أسبوع' : 'كل يوم'} · ${num(t.points)} نقطة</span></span>
          <span class="tlabel">${label}</span>
        </button>`;
      }).join('') : '<div class="empty"><span class="big">📝</span>لسه مفيش مهام. اطلب من بابا/ماما يضيفوا مهامك.</div>'}
    </div>

    <div class="card">
      <h2>مكافآت ممكن توصلها</h2>
      ${d.rewards.length ? d.rewards.map((r) => `
        <div class="taskRow">
          <div class="who"><b>${esc(r.title)}</b><span class="muted">${num(r.cost)} نقطة</span></div>
          <button class="btn small ${r.affordable ? '' : 'ghost'}" data-redeem="${r.id}" ${r.affordable ? '' : 'disabled'}>
            ${r.affordable ? 'اطلبها' : 'لسه'}</button>
        </div>`).join('') : '<p class="muted">لسه مفيش مكافآت.</p>'}
      ${d.pendingRewards.length ? `<hr class="sep"><p class="muted">طلبت: ${d.pendingRewards.map((r) => esc(r.title)).join(' · ')} — مستنية موافقة.</p>` : ''}
    </div>`;

  document.querySelectorAll('[data-task]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      await api(`tasks/${b.dataset.task}/submit`, { method: 'POST', body: {} });
      toast('تمام! مستنية تأكيد بابا/ماما');
      pendingPlusLine = true;
      await viewKid(childId);
      if (pendingPlusLine) { pendingPlusLine = false; await plusLineUnder('#view'); }
    } catch (err) { toast(err.message); b.disabled = false; }
  }));
  document.querySelectorAll('[data-redeem]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      await api(`rewards/${b.dataset.redeem}/redeem`, { method: 'POST', body: { childId } });
      toast('طلبت المكافأة، مستنية موافقة');
      viewKid(childId);
    } catch (err) { toast(err.message); b.disabled = false; }
  }));
}

// ---------------------------------------------------------------- بلس وتقرير
async function viewPlus() {
  view.innerHTML = `<div class="loading">بنجهّز صفحة بلس…</div>`;
  const d = await api('plus/state');
  const cfg = d.config;
  const st = d.plus
    ? `<div class="card okcard"><b>حسابك بلس شغّال ✓</b><p class="muted">${d.until ? 'لحد ' + new Date(d.until).toLocaleDateString('ar-EG') : 'مدى الحياة'}</p></div>`
    : d.lastRequest && d.lastRequest.status === 'pending'
      ? `<div class="card waitcard"><b>طلبك وصل ومستني المراجعة</b><p class="muted">هنفعّلهولك أول ما نتأكد من التحويل.</p></div>`
      : '';
  view.innerHTML = `
    <h1>مهامي بلس</h1>
    <p class="lede">دفعة واحدة على إنستاباي، والتفعيل بإيد — من غير كروت ولا اشتراك تلقائي.</p>
    ${segNav('plus', state.children[0] ? state.children[0].id : null)}
    ${st}
    <div class="card">
      <h2>اللي بياخده المشترك</h2>
      <div class="ptable">
        ${d.features.map((f) => `<div class="prow"><span>${esc(f.title)}</span><b class="pf">${esc(f.free)}</b><b class="pp">${esc(f.plus)}</b></div>`).join('')}
        <div class="phead"><span></span><b class="pf">مجانًا</b><b class="pp">بلس</b></div>
      </div>
    </div>
    <div class="card">
      <h2>السعر</h2>
      <div class="price">${num(cfg.price)} <small>جنيه</small></div>
      <p class="muted">دفعة واحدة. مدة الاشتراك بتتحدد وقت التفعيل (شهر / سنة / مدى الحياة).</p>
      <a class="btn gold big" href="${esc(cfg.payUrl)}" target="_blank" rel="noopener">افتح لينك الدفع على إنستاباي</a>
      <p class="muted small">أو حوّل على: <b dir="ltr">${esc(cfg.payHandle)}</b></p>
    </div>
    <div class="card">
      <h2>بعد ما تحوّل</h2>
      <form id="payForm">
        <div class="field"><label for="psname">الاسم اللي حوّلت بيه</label><input id="psname" autocomplete="name" required></div>
        <div class="field"><label for="psphone">رقم الموبايل اللي حوّلت منه</label><input id="psphone" type="tel" inputmode="tel" dir="ltr" required></div>
        <div class="field"><label for="pref">رقم عملية التحويل (اختياري لو رفعت صورة)</label>
          <input id="pref" placeholder="مثال: 123456789" dir="ltr"></div>
        <div class="field"><label for="prec">أو صورة الإيصال</label>
          <input id="prec" type="file" accept="image/*"></div>
        <p class="err" id="perr"></p>
        <button class="btn gold" type="submit">دفعت ✓</button>
      </form>
    </div>`;

  document.getElementById('payForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = document.getElementById('perr');
    err.textContent = '';
    const file = document.getElementById('prec').files[0];
    let receipt = null;
    if (file) {
      if (file.size > 900000) { err.textContent = 'الصورة كبيرة — صوّرها بجودة أقل'; return; }
      receipt = await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(file); });
    }
    try {
      await api('plus/request', { method: 'POST', body: { reference: document.getElementById('pref').value, receipt,
        senderName: document.getElementById('psname').value, senderPhone: document.getElementById('psphone').value } });
      toast('وصلنا طلبك ✓');
      await viewPlus();
    } catch (ex) { err.textContent = ex.message; }
  });
}

async function viewReport(childId) {
  view.innerHTML = `<div class="loading">بنجهّز التقرير…</div>`;
  let d;
  try {
    d = await api('report/' + childId);
  } catch (err) {
    if (err.status === 402 && err.data && err.data.plus) {
      const p = await plusInfo();
      upsellSheet({
        title: 'تقرير الأسبوع في بلس',
        body: `تقرير كل طفل (مهام اتأكدت، نقاط الأسبوع، مكافآت، والرصيد) بيفتح مع بلس — ومعاه ${plusOfferLine(p)}.`,
        note: `الاشتراك ${num(p.config ? p.config.price : 0)} جنيه — دفعة واحدة على إنستاباي، والتفعيل بإيد.`,
      });
      return;
    }
    throw err;
  }
  view.innerHTML = `
    <h1>تقرير ${esc(d.child.name)} ${esc(d.child.avatar || '')}</h1>
    <p class="lede">آخر ٧ أيام.</p>
    ${segNav('home', childId)}
    <div class="card">
      <div class="sess"><span>مهام خلصت واتأكدت</span><span class="pill">${num(d.week.approved)}</span></div>
      <div class="sess"><span>نقاط كسبها</span><span class="pill">${num(d.week.points)}</span></div>
      <div class="sess"><span>مكافآت استلمها</span><span class="pill">${num(d.week.rewards)}</span></div>
      <div class="sess"><span>مستني تأكيدك</span><span class="pill">${num(d.pending)}</span></div>
      <div class="sess"><span>الرصيد الحالي</span><span class="pill">${num(d.points)} نقطة · ${num(d.stars)} نجمة</span></div>
      <div class="sess"><span>مهام مفعّلة</span><span class="pill">${num(d.tasks)}</span></div>
    </div>
    <a class="btn ghost" href="#/dashboard">رجوع للوحة</a>`;
}

// -------------------------------------------------------------------- router
async function route() {
  const hash = location.hash || '#/';
  try {
    if (!state.user) {
      const me = await fetch('/api/me', { credentials: 'same-origin' });
      if (me.ok) state.user = (await me.json()).user;
    }
    if (hash === '#/' || hash === '') return viewLanding();
    if (hash === '#/signup') return viewSignup();
    if (!state.user) { location.hash = '#/'; return; }
    if (hash === '#/dashboard') return viewDashboard();
    const board = hash.match(/^#\/board\/(\d+)$/);
    if (board) return viewBoard(board[1]);
    const kid = hash.match(/^#\/kid\/(\d+)$/);
    if (kid) return viewKid(kid[1]);
    if (hash === '#/plus') return viewPlus();
    const rep = hash.match(/^#\/report\/(\d+)$/);
    if (rep) return viewReport(rep[1]);
    return viewLanding();
  } catch (err) {
    if (err.status === 401) { state.user = null; location.hash = '#/'; return; }
    view.innerHTML = `<div class="card"><h2>حصل خطأ</h2><p class="muted">${esc(err.message)}</p>
      <a class="btn ghost" href="#/dashboard">جرّب تاني</a></div>`;
  }
}
window.addEventListener('hashchange', route);
route();

// PWA
let INSTALL_PROMPT = null;
if ('serviceWorker' in navigator) {
  // لو النسخة الجديدة من الـservice worker خدت مكان القديمة، نعمل تحديث مرة واحدة
  // عشان الصفحة تفتح على الكود الجديد من غير ما المستخدم يعمل حاجة.
  let swReloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (swReloaded) return;
    swReloaded = true;
    location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').then((reg) => reg.update()).catch(() => {});
  });
}
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  INSTALL_PROMPT = e;
  const host = document.querySelector('.top') || document.body;
  if (!document.querySelector('#pwaInstall')) {
    const b = document.createElement('button');
    b.id = 'pwaInstall';
    b.type = 'button';
    b.textContent = 'تثبيت';
    b.style.cssText = 'margin-inline-start:8px;min-height:36px;padding:6px 12px;border-radius:10px;border:1px solid #ece4d9;background:#fff;color:#2f6b5e;font-weight:700;font:inherit;font-size:14px;cursor:pointer';
    b.addEventListener('click', async () => {
      if (!INSTALL_PROMPT) return;
      INSTALL_PROMPT.prompt();
      await INSTALL_PROMPT.userChoice.catch(() => null);
      INSTALL_PROMPT = null;
      b.remove();
    });
    host.appendChild(b);
  }
});
window.addEventListener('appinstalled', () => {
  INSTALL_PROMPT = null;
  const b = document.querySelector('#pwaInstall');
  if (b) b.remove();
});
window.addEventListener('offline', () => {
  if (document.querySelector('#offlineBar')) return;
  const bar = document.createElement('div');
  bar.id = 'offlineBar';
  bar.textContent = 'إنت مش متصل — الصفحات اللي فتحتها قبل كده شغالة، والتأكيد محتاج نت.';
  bar.style.cssText = 'position:sticky;top:0;z-index:50;background:#fbf3e0;color:#6d5423;border-bottom:1px solid #e2cfa7;padding:8px 14px;font-size:14px;text-align:center';
  document.body.prepend(bar);
});
window.addEventListener('online', () => {
  const bar = document.querySelector('#offlineBar');
  if (bar) bar.remove();
});
