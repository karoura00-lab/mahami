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
    } catch (err) { document.getElementById('err').textContent = err.message; }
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
  return `<nav class="seg" aria-label="التنقّل">${item('home', '#/dashboard', 'لوحتي', '🏠')}${item('board', b, 'المتابعة', '📋')}${item('kid', k, 'شاشة الطفل', '🧒')}</nav>`;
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
    <button class="btn ghost" id="signout">خروج</button>`;

  document.getElementById('childForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('children', { method: 'POST', body: { name: document.getElementById('cname').value, age: document.getElementById('cage').value, avatar: document.getElementById('cav').value } });
      toast('تمت الإضافة');
      await viewDashboard();
    } catch (err) { document.getElementById('err').textContent = err.message; }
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
    toast('اتأكدت');
    viewBoard(kid.id);
  }));
  document.querySelectorAll('[data-reject]').forEach((b) => b.addEventListener('click', async () => {
    await api(`completions/${b.dataset.reject}/decide`, { method: 'POST', body: { action: 'reject' } });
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
    } catch (err) { toast(err.message); }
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
      viewKid(childId);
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
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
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
