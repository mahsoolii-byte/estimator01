'use strict';
/* ---------- ابزارها ---------- */
const $ = (s, r = document) => r.querySelector(s);
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'html') e.innerHTML = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
}
const fmt = (n, d = 0) => (n == null || isNaN(n)) ? '' : Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const mil = n => fmt(n / 1e6, 1);
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function api(method, url, body, opts = {}) {
  for (let attempt = 0; ; attempt++) {
    let r;
    try {
      r = await fetch(url, { method, keepalive: !!opts.keepalive, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    } catch (e) {   // قطع ارتباط شبکه: چند بار دوباره تلاش می‌کنیم (مثلاً اتصال قدیمی بسته‌شده)
      if (attempt < (opts.retries ?? 3)) { await sleep(300 * (attempt + 1)); continue; }
      setConn(false);
      throw new Error('ارتباط با برنامه قطع شد. اگر پنجره برنامه را بسته‌اید، Estimator را دوباره اجرا کنید.');
    }
    const data = await r.json().catch(() => ({}));
    if (r.status === 401 && url !== '/api/login') showLogin();
    if (!r.ok) throw new Error(data.error || 'خطا در ارتباط با برنامه');
    return data;
  }
}
/* اعداد فارسی/عربی و جداکننده‌ها را به عدد معمولی تبدیل می‌کند؛ نامعتبر = NaN، خالی = null */
function parseNum(str) {
  let t = String(str ?? '').trim();
  if (t === '') return null;
  t = t.replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
       .replace(/[٬،,\s]/g, '').replace(/[٫\/]/g, '.').replace(/[−–]/g, '-');
  return /^-?\d*\.?\d+$|^-?\d+\.$/.test(t) ? parseFloat(t) : NaN;
}
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2600); }
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

/* ---------- وضعیت ---------- */
let META = null, projectId = null, project = null, calc = null, sel = 'summary', tab = 'form', seq = 0;
const openGroups = new Set();

/* ---------- شروع ---------- */
let connected = true;
function setConn(ok) {
  if (ok === connected) return;
  connected = ok;
  let bar = $('#connbar');
  if (!ok) {
    if (!bar) { bar = h('div', { id: 'connbar' }, 'ارتباط با برنامه قطع شده است و دوباره تلاش می‌کنم… تغییرات شما در همین صفحه حفظ می‌شود. اگر پنجره برنامه را بسته‌اید، Estimator را دوباره اجرا کنید.'); document.body.prepend(bar); }
  } else {
    bar && bar.remove(); toast('ارتباط برقرار شد');
    if (projectId && dirty) flushSave();
    if (project) recalc();
  }
}
function startLink() {
  // ارتباط زنده با برنامه: تا وقتی صفحه باز است برنامه خاموش نمی‌شود، حتی اگر پنجره کوچک شده یا کامپیوتر خوابیده باشد
  try {
    const es = new EventSource('/api/events');
    es.onopen = () => setConn(true);
    es.onerror = () => { setTimeout(async () => { try { await fetch('/api/ping'); setConn(true); } catch (e) { setConn(false); } }, 1500); };
  } catch (e) { /* مرورگر قدیمی: فقط ping */ }
  setInterval(() => fetch('/api/ping').then(() => setConn(true)).catch(() => setConn(false)), 5000);
}
async function init() {
  startLink();
  const r = await fetch('/api/meta');
  if (r.status === 401) return showLogin();
  META = await r.json();
  showSections();
}
function openAccount() {
  const inp = type => h('input', { type, dir: 'ltr', autocomplete: 'off' });
  const cur = inp('password'), user = inp('text'), p1 = inp('password'), p2 = inp('password');
  const field = (label, el) => h('div', { class: 'field' }, h('label', {}, label), el);
  let closer;
  const save = async () => {
    if (p1.value !== p2.value) return toast('تکرار رمز جدید یکی نیست');
    try {
      await api('POST', '/api/account', { password: cur.value, new_user: user.value, new_password: p1.value });
      closer.close(); toast('ذخیره شد');
    } catch (e) { toast(e.message); }
  };
  closer = modal('تغییر نام کاربری / رمز', h('div', {}, field('رمز فعلی', cur), field('نام کاربری جدید (خالی = بدون تغییر)', user),
    field('رمز جدید (خالی = بدون تغییر)', p1), field('تکرار رمز جدید', p2)),
    [h('button', { class: 'btn primary', onclick: save }, 'ذخیره'), h('button', { class: 'btn', onclick: () => closer.close() }, 'انصراف')]);
}
function showLogin() {
  if ($('#login')) return;
  $('#modal-root').replaceChildren();
  const user = h('input', { type: 'text', autocomplete: 'username', dir: 'ltr' });
  const pass = h('input', { type: 'password', autocomplete: 'current-password', dir: 'ltr' });
  const err = h('div', { class: 'hint', style: 'color:#c0392b' });
  const go = async () => {
    try {
      await api('POST', '/api/login', { user: user.value, password: pass.value });
      META = await api('GET', '/api/meta');
      if (project) { box.remove(); await flushSave(); await recalc(); } else showSections();
    } catch (e) { err.textContent = e.message; }
  };
  const onEnter = e => e.key === 'Enter' && go();
  user.addEventListener('keydown', onEnter); pass.addEventListener('keydown', onEnter);
  const box = h('div', { id: 'login', class: 'start', style: 'max-width:340px;margin:12vh auto' },
    h('h1', {}, 'ورود'), h('div', { class: 'field' }, h('label', {}, 'نام کاربری'), user),
    h('div', { class: 'field' }, h('label', {}, 'رمز عبور'), pass), err, h('button', { class: 'btn primary', onclick: go }, 'ورود'));
  if (project) { box.style.cssText = 'position:fixed;inset:0;z-index:999;background:var(--bg,#fff);padding-top:15vh;margin:0;max-width:none;text-align:center'; document.body.append(box); }
  else $('#app').replaceChildren(box);
  user.focus();
}

/* ---------- انتخاب بخش ---------- */
const SECTIONS = {
  wwtp: { title: 'تصفیه‌خانه', brand: 'برآورد فاز یک تصفیه‌خانه', example: 'تصفیه‌خانه شهر ...' },
  road: { title: 'راه و باند', brand: 'برآورد فاز یک راه و باند', example: 'محور ... / باند فرودگاه ...' },
};
let section = 'wwtp';
// اگر img/<بخش>.jpg گذاشته شود همان نمایش داده می‌شود، وگرنه تصویر پیش‌فرض
function sectionPic(k) {
  const img = h('img', { src: `img/${k}.jpg`, alt: '' });
  img.onerror = () => { img.onerror = null; img.src = `img/${k}.svg`; };
  return img;
}
function showSections() {
  projectId = project = calc = null;
  $('#app').replaceChildren(
    h('div', { class: 'topbar' }, h('span', { class: 'brand' }, 'برآورد فاز یک'), h('span', { class: 'status' }, ''),
      h('button', { class: 'btn', onclick: openAccount }, 'تغییر نام کاربری / رمز'),
      h('button', { class: 'btn', onclick: async () => { await api('POST', '/api/logout'); showLogin(); } }, 'خروج از حساب')),
    h('div', { class: 'start' }, h('h1', {}, 'انتخاب بخش'),
      h('div', { class: 'sections' }, Object.entries(SECTIONS).map(([k, s]) =>
        h('button', { class: 'section', onclick: () => { section = k; showProjects(); } }, sectionPic(k), h('span', {}, s.title))))));
}

/* ---------- لیست پروژه‌ها ---------- */
async function showProjects() {
  projectId = project = calc = null;
  const list = (await api('GET', '/api/projects')).filter(p => p.section === section);
  const S = SECTIONS[section];
  const inp = h('input', { type: 'text', placeholder: `نام پروژه جدید، مثلاً «${S.example}»` });
  const create = async () => { const r = await api('POST', '/api/projects', { name: inp.value, section }); await openProject(r.id); };
  inp.addEventListener('keydown', e => e.key === 'Enter' && create());
  const pl = h('div', { class: 'plist' }, list.length ? list.map(p => h('div', { class: 'pi' },
    h('div', { class: 'nm', onclick: () => openProject(p.id) }, p.name),
    h('div', { class: 'meta' }, `${p.units} واحد · ${new Date(p.modified * 1000).toLocaleDateString('fa-IR')}`),
    h('button', { class: 'btn small danger', onclick: async () => { if (confirm(`پروژه «${p.name}» حذف شود؟ این کار قابل بازگشت نیست.`)) { await api('DELETE', '/api/projects/' + p.id); showProjects(); } } }, 'حذف'),
    h('button', { class: 'btn small', onclick: () => saveBackup(p.id, p.name) }, 'خروجی')))
    : h('div', { class: 'empty' }, 'هنوز پروژه‌ای نساخته‌اید.'));
  $('#app').replaceChildren(
    h('div', { class: 'topbar' }, h('button', { class: 'btn', onclick: showSections }, '◂ بخش‌ها'),
      h('span', { class: 'brand' }, S.brand),
      h('span', { class: 'status' }, ''),
      h('button', { class: 'btn', onclick: openPricelist }, 'فهرست بها')),
    h('div', { class: 'start' }, h('h1', {}, 'پروژه‌ها'), h('div', { class: 'hint' }, 'هر پروژه جداگانه ذخیره می‌شود و تغییرات خودکار ذخیره می‌شوند.'),
      h('div', { class: 'newp' }, inp, h('button', { class: 'btn primary', onclick: create }, 'ساخت پروژه جدید')),
      h('div', { class: 'newp' }, h('button', { class: 'btn', onclick: () => saveBackup() }, 'خروجی همه پروژه‌ها'),
        h('button', { class: 'btn', onclick: loadBackup }, 'ورود پروژه از فایل')), pl));
  inp.focus();
}

// خروجی همه پروژه‌ها (هر دو بخش) یا یک پروژه، برای وارد کردن در دستگاه دیگر
async function saveBackup(id, name) {
  try {
    const data = await api('GET', '/api/backup' + (id ? '?id=' + encodeURIComponent(id) : ''));
    const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' })),
      download: (name || 'همه پروژه‌ها') + '.estimator.json' });
    document.body.append(a); a.click(); a.remove(); toast('فایل خروجی ساخته شد');
  } catch (e) { alert(e.message); }
}
function loadBackup() {
  const file = h('input', { type: 'file', accept: '.json,application/json' });
  file.onchange = async () => {
    try {
      let data;
      try { data = JSON.parse(await file.files[0].text()); } catch (e) { throw new Error('فایل خوانده نشد.'); }
      const d = await api('POST', '/api/restore', data);
      alert(`${d.added} پروژه اضافه شد (${d.copies} مورد به صورت نسخه جدا). ${d.same} پروژه تکراری بود.`);
      showProjects();
    } catch (e) { alert(e.message); }
  };
  file.click();
}

async function openProject(id) {
  projectId = id; project = await api('GET', '/api/projects/' + id);
  sel = 'summary'; tab = 'form';
  section = project.section || 'wwtp';
  buildShell(); await recalc();
}

/* ---------- ذخیره و محاسبه ---------- */
let dirty = false;
const flushSave = async (keepalive = false) => {
  if (!projectId) return;
  try { await api('PUT', '/api/projects/' + projectId, project, { keepalive }); dirty = false; setStatus('ذخیره شد ✓'); }
  catch (e) { setStatus('ذخیره نشد؛ دوباره تلاش می‌کنم…', true); }
};
setInterval(() => { if (dirty && projectId) flushSave(); }, 4000);          // تلاش مجدد برای ذخیره
document.addEventListener('visibilitychange', () => { if (document.hidden && dirty) flushSave(true); });
window.addEventListener('pagehide', () => { if (dirty) flushSave(true); });
const saveSoon = debounce(flushSave, 600);
function setStatus(t, bad) { const s = $('.status'); if (s) { s.textContent = t; s.classList.toggle('saving', !!bad || t.startsWith('در حال')); } }
function changed() { dirty = true; setStatus('در حال ذخیره...'); saveSoon(); recalcSoon(); }
async function recalc() {
  const my = ++seq;
  try { const c = await api('POST', '/api/calc', { project }); if (my !== seq) return; calc = c; refresh(); }
  catch (e) { toast(e.message); }
}
const recalcSoon = debounce(recalc, 180);

/* ---------- قالب اصلی صفحه ---------- */
function buildShell() {
  const pn = h('input', { class: 'pname', value: project.name, 'aria-label': 'نام پروژه' });
  pn.addEventListener('input', () => { project.name = pn.value; changed(); });
  $('#app').replaceChildren(
    h('div', { class: 'topbar' },
      h('button', { class: 'btn', onclick: async () => { await flushSave(); showProjects(); } }, '◂ پروژه‌ها'),
      pn, META.edition === 'owner' ? h('span', { class: 'badge', title: 'امکانات مدیر فعال است' }, 'نسخه مدیر') : null, h('span', { class: 'status' }, 'ذخیره شد ✓'),
      h('button', { class: 'btn', onclick: openSettings }, 'تنظیمات پروژه'),
      h('button', { class: 'btn', onclick: openPricelist }, 'فهرست بها'),
      h('button', { class: 'btn primary', onclick: exportXlsx }, 'خروجی اکسل')),
    h('div', { class: 'layout' },
      h('aside', { class: 'sidebar' }, h('div', { id: 'side-list', style: 'display:flex;flex-direction:column;min-height:0;flex:1' }),
        h('button', { class: 'btn primary add', onclick: section === 'road' ? () => addRoad() : openAddUnit }, section === 'road' ? '＋ افزودن جاده' : '＋ افزودن واحد'),
        section === 'road' ? h('button', { class: 'btn add', onclick: () => addRoad('road_ring') }, '＋ افزودن میدان') : null,
        section === 'road' ? h('button', { class: 'btn add', onclick: importRoads }, 'افزودن از اکسل') : null,
        section === 'road' ? null : h('a', { class: 'btn add', style: 'text-align:center;text-decoration:none', href: '/api/template.xlsx', download: 'فرمت ورود واحدها.xlsx' }, 'دریافت فرمت اکسل'),
        section === 'road' ? null : h('button', { class: 'btn add', onclick: importUnits }, 'ورود از اکسل')),
      h('main', { class: 'main', id: 'main' })));
}
async function exportXlsx() {
  await flushSave();
  try {
    const r = await fetch(`/api/projects/${projectId}/export.xlsx`);
    if (!r.ok) throw new Error((await r.json()).error);
    const blob = await r.blob(), a = h('a', { href: URL.createObjectURL(blob), download: project.name + '.xlsx' });
    document.body.append(a); a.click(); a.remove(); toast('فایل اکسل ساخته شد');
  } catch (e) { alert(e.message); }
}

function importUnits() {
  const file = h('input', { type: 'file', accept: '.xlsx' });
  file.onchange = async () => {
    try {
      await flushSave();
      const r = await fetch(`/api/projects/${projectId}/import`, { method: 'POST', body: file.files[0] });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      project = d.project; sel = 'summary'; await recalc(); refresh();
      alert([`${d.added} واحد اضافه و ${d.updated} واحد به‌روز شد.`, ...d.warnings].join('\n'));
    } catch (e) { alert(e.message); }
  };
  file.click();
}

function refresh() { renderSidebar(); renderMain(); }

function renderSidebar() {
  const total = calc ? calc.summary.total : 0;
  const box = $('#side-list'); if (!box) return;
  box.replaceChildren(
    h('h3', {}, 'پروژه'),
    h('div', { class: 'units', style: 'flex:none;padding-bottom:6px' },
      h('button', { class: 'uitem' + (sel === 'summary' ? ' sel' : ''), onclick: () => { sel = 'summary'; refresh(); } },
        h('span', { class: 'n' }, 'خلاصه پروژه'), h('span', { class: 't' }, `جمع کل: ${mil(total)} میلیون ریال`))),
    h('h3', {}, `واحدها (${project.units.length})`),
    h('div', { class: 'units' }, project.units.length ? project.units.map(u => {
      const r = calc && calc.units[u.id];
      return h('button', { class: 'uitem' + (sel === u.id ? ' sel' : ''), onclick: () => { sel = u.id; tab = 'form'; refresh(); } },
        h('span', { class: 'n' }, u.name || '(بدون نام)'),
        h('span', { class: 't' }, `${META.unit_types[u.type]?.label || ''} · ${r ? mil(r.total) : '…'} میلیون`));
    }) : h('div', { class: 'empty', style: 'padding:20px 6px' }, 'با دکمه «افزودن واحد» شروع کنید.')));
}

function renderMain() {
  const main = $('#main'); if (!main) return;
  if (sel === 'summary') { main.replaceChildren(summaryView()); return; }
  const u = project.units.find(x => x.id === sel);
  if (!u) { sel = 'summary'; return renderMain(); }
  const r = calc && calc.units[u.id];
  // فرم را فقط یک بار برای هر واحد می‌سازیم تا فوکوس کاربر نپرد
  if (main.dataset.unit !== u.id || !main.querySelector('.tabs')) { main.dataset.unit = u.id; main.replaceChildren(unitShell(u)); }
  updateUnit(u, r);
}

/* ---------- خلاصه پروژه ---------- */
function summaryView() {
  const s = calc ? calc.summary : { units: [], chapters: [], total: 0 };
  const max = Math.max(1, ...s.units.map(u => u.total));
  return h('div', {},
    h('div', { class: 'cards' },
      h('div', { class: 'stat' }, h('div', { class: 'l' }, 'جمع کل برآورد (میلیون ریال)'), h('div', { class: 'v' }, fmt(s.total / 1e6, 1))),
      h('div', { class: 'stat' }, h('div', { class: 'l' }, 'ابنیه (میلیون ریال)'), h('div', { class: 'v' }, fmt((s.building ?? s.total) / 1e6, 1))),
      h('div', { class: 'stat' }, h('div', { class: 'l' }, META.equipment.title + ' (میلیون ریال)'), h('div', { class: 'v' }, fmt((s.equipment ?? 0) / 1e6, 1))),
      h('div', { class: 'stat' }, h('div', { class: 'l' }, 'تعداد واحدها'), h('div', { class: 'v' }, String(s.units.length)))),
    s.final ? h('div', { class: 'card' }, h('h2', {}, 'برآورد با ضرایب (ضرایب در «تنظیمات پروژه»)'), h('table', {}, h('tbody', {},
      [['جمع ردیف‌ها (میلیون ریال)', mil(s.final.items)], ['ضریب بالاسری', fmt(s.final.overhead, 2)], ['ضریب منطقه‌ای', fmt(s.final.region, 2)],
       ['سایر ضرایب', fmt(s.final.other, 2)], ['تجهیز و برچیدن کارگاه (میلیون ریال)', mil(s.final.site)], ['برآورد نهایی (میلیون ریال)', mil(s.final.total)]]
        .map(([k, v]) => h('tr', {}, h('td', {}, k), h('td', { class: 'num' }, v)))))) : null,
    h('div', { class: 'card' }, h('h2', {}, 'هزینه به تفکیک واحد'),
      s.units.length ? h('div', { class: 'tablewrap' }, h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, 'واحد'), h('th', {}, 'نوع'), h('th', { class: 'num' }, 'تعداد'), h('th', { class: 'num' }, 'هزینه (میلیون ریال)'), h('th', { class: 'num' }, 'سهم'), h('th', {}, ''))),
        h('tbody', {}, s.units.map(u => h('tr', { style: 'cursor:pointer', onclick: () => { sel = u.id; tab = 'form'; refresh(); } },
          h('td', {}, u.name), h('td', {}, u.type), h('td', { class: 'num' }, u.count), h('td', { class: 'num' }, mil(u.total)),
          h('td', { class: 'num' }, s.total ? fmt(u.total / s.total * 100, 1) + '٪' : ''),
          h('td', {}, h('div', { class: 'bar' }, h('i', { style: `width:${u.total / max * 100}%` })))))),
        h('tfoot', {}, h('tr', { class: 'tot' }, h('td', { colspan: 3 }, 'جمع کل'), h('td', { class: 'num' }, mil(s.total)), h('td', {}, ''), h('td', {}, ''))))) :
        h('div', { class: 'empty' }, 'هنوز واحدی اضافه نشده است.')),
    s.chapters.length ? h('div', { class: 'card' }, h('h2', {}, 'هزینه به تفکیک فصل فهرست بها'), h('div', { class: 'tablewrap' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'فصل'), h('th', { class: 'num' }, 'هزینه (میلیون ریال)'), h('th', { class: 'num' }, 'سهم'))),
      h('tbody', {}, s.chapters.map(c => h('tr', {}, h('td', {}, c.name), h('td', { class: 'num' }, mil(c.amount)), h('td', { class: 'num' }, s.total ? fmt(c.amount / s.total * 100, 1) + '٪' : ''))))))) : null);
}

/* ---------- صفحه واحد ---------- */
let formRefs = {};
function unitShell(u) {
  const type = META.unit_types[u.type];
  const nameIn = h('input', { class: 'uname', value: u.name, 'aria-label': 'نام واحد' });
  nameIn.addEventListener('input', () => { u.name = nameIn.value; changed(); });
  const tabs = [['form', 'مشخصات واحد'], ['equip', META.equipment.title], ['boq', 'ریز متره'], ['parts', 'ریز اجزا و خاکبرداری']].filter(([k]) => section !== 'road' || k !== 'equip');
  const tabBar = h('div', { class: 'tabs' }, tabs.map(([k, t]) => h('button', { class: 'tab' + (tab === k ? ' sel' : ''), 'data-tab': k, onclick: () => { tab = k; renderMain(); } }, t)));
  formRefs = {};
  const basic = type.fields.filter(f => !f.advanced), adv = type.fields.filter(f => f.advanced);
  const groups = {}; adv.forEach(f => (groups[f.group] ||= []).push(f));
  const formView = h('div', { id: 'pane-form' },
    h('div', { class: 'card' }, h('h2', { class: 'h2flex' }, 'اطلاعات اصلی', guideBtn(u.type)), h('div', { class: 'hint' }, 'فقط همین چند مقدار را وارد کنید؛ بقیه جزئیات خودکار پر می‌شود.'),
      h('div', { class: 'grid' }, basic.map(f => fieldEl(u, f)))),
    h('div', { class: 'card' }, h('h2', {}, 'جزئیات (مقدارهای پیش‌فرض – در صورت نیاز تغییر دهید)'),
      h('div', { class: 'hint' }, 'مقدارهای تغییر‌یافته با رنگ نارنجی نشان داده می‌شوند و با ↺ به پیش‌فرض برمی‌گردند. «خودکار» یعنی مقدار از روی ورودی‌های دیگر محاسبه می‌شود.'),
      Object.entries(groups).map(([g, fs]) => h('details', { class: 'grp', 'data-g': g, ...(openGroups.has(g) ? { open: true } : {}), ontoggle: ev => ev.target.open ? openGroups.add(g) : openGroups.delete(g) },
        h('summary', {}, g, h('span', { class: 'cnt' })), h('div', { class: 'grid' }, fs.map(f => fieldEl(u, f)))))),
    customCard(u));
  if (section === 'road') {   // هر عملیات یک کادر جدا
    const parts = {}; // میدان داخل جاده فقط برای پروژه‌های قدیمی که قبلاً آن را تیک زده‌اند
    type.fields.filter(f => !(u.type === 'road_asphalt' && f.group === 'میدان' && !u.inputs.has_roundabout))
      .forEach(f => (parts[f.group] ||= []).push(f));
    formRefs = {};
    formView.replaceChildren(...Object.entries(parts).map(([g, fs]) => h('div', { class: 'card', 'data-ch': (fs[0].key.match(/^ch(\d+)_on$/) || [])[1] }, h('h2', {}, g), h('div', { class: 'grid' }, fs.map(f => fieldEl(u, f))))), customCard(u));
  }
  return h('div', {},
    h('div', { class: 'uhead' }, nameIn, h('span', { class: 'hint', style: 'margin:0' }, type.label), h('span', { class: 'sp' }),
      h('span', { class: 'total-pill', id: 'utotal' }, ''),
      h('button', { class: 'btn', onclick: () => dupUnit(u) }, 'کپی واحد'),
      h('button', { class: 'btn danger', onclick: () => delUnit(u) }, 'حذف')),
    h('div', { id: 'warnbox' }), tabBar, h('div', { id: 'pane' }, formView));
}
/* ---------- تصویر راهنمای ابعاد (؟) ---------- */
const isOwner = () => META.edition === 'owner';
function guideBtn(typeKey) {
  if (!META.guides[typeKey] && !isOwner()) return null;      // کاربر: فقط اگر تصویری ثبت شده باشد
  return h('button', { class: 'qmark', type: 'button', title: 'راهنمای ابعاد (تصویر)', onclick: ev => { ev.preventDefault(); openGuide(typeKey); } }, '؟');
}
function openGuide(typeKey) {
  const title = META.unit_types[typeKey].label;
  const stacked = $('#modal-root').children.length > 0;     // از داخل پنجره «افزودن واحد» باز شده؟ آن را نبند
  let closer = { close: () => {} };
  const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', style: 'display:none' });
  const body = h('div', { class: 'guide' });
  const draw = () => {
    const ver = META.guides[typeKey];
    if (ver) {
      const img = h('img', { src: `/api/guide/${typeKey}?v=${ver}`, alt: 'تصویر راهنمای ابعاد', title: 'برای بزرگ‌نمایی کلیک کنید' });
      img.addEventListener('click', () => img.classList.toggle('zoom'));
      body.replaceChildren(h('div', { class: 'hint' }, 'ابعاد را مطابق این تصویر وارد کنید. (کلیک روی تصویر = بزرگ‌نمایی)'), img);
    } else body.replaceChildren(h('div', { class: 'empty' }, isOwner() ? 'هنوز تصویری برای این واحد بارگذاری نشده است.' : 'تصویری ثبت نشده است.'));
  };
  file.addEventListener('change', async () => {
    const f = file.files[0]; if (!f) return;
    try {
      const r = await fetch(`/api/guide/${typeKey}`, { method: 'POST', headers: { 'X-Filename': encodeURIComponent(f.name) }, body: await f.arrayBuffer() });
      const d = await r.json(); if (!r.ok) throw new Error(d.error);
      META = await api('GET', '/api/meta'); toast('تصویر ذخیره شد'); draw(); refresh();
      if (sel !== 'summary') { const m = $('#main'); if (m) m.dataset.unit = ''; renderMain(); }
    } catch (e) { alert(e.message); }
    file.value = '';
  });
  draw();
  const footer = isOwner() ? [h('button', { class: 'btn primary', onclick: () => file.click() }, 'بارگذاری / تغییر تصویر…'),
    h('button', { class: 'btn danger', onclick: async () => {
      if (!META.guides[typeKey] || !confirm('تصویر این واحد حذف شود؟')) return;
      await api('DELETE', `/api/guide/${typeKey}`); META = await api('GET', '/api/meta'); draw(); toast('تصویر حذف شد');
      if (sel !== 'summary') { const m = $('#main'); if (m) m.dataset.unit = ''; renderMain(); }
    } }, 'حذف تصویر'), h('button', { class: 'btn', onclick: () => closer.close() }, 'بستن')] : [h('button', { class: 'btn', onclick: () => closer.close() }, 'بستن')];
  closer = modal(`راهنمای ابعاد – ${title}`, h('div', {}, body, isOwner() ? file : null), footer, true, stacked);
}

/* ---------- سایر ردیف‌ها: آیتم و مقدار دلخواه ---------- */
const itemCache = new Map();
async function lookupItem(code, list = '') {
  code = String(code || '').trim();
  if (!code) return null;
  if (!list && section === 'road') list = 'road';
  const key = list + ':' + code;
  if (itemCache.has(key)) return itemCache.get(key);
  let it = null;
  try { const r = await api('GET', '/api/pricelist/item?code=' + encodeURIComponent(code) + (list ? '&list=' + list : '')); it = r.found ? r : null; } catch (e) { it = null; }
  itemCache.set(key, it);
  return it;
}
function customCard(u) {
  u.custom ||= [];
  const list = h('div', { class: 'crows' });
  const render = () => {
    list.replaceChildren(...u.custom.map((row, i) => {
      const info = h('div', { class: 'cinfo' }, '');
      const showInfo = async () => {
        const it = await lookupItem(row.code);
        info.textContent = !row.code ? '' : it ? `${it.desc}  —  ${it.unit}  —  ${fmt(it.price)} ریال` : 'آیتم در فهرست بها پیدا نشد';
        info.classList.toggle('bad', !!row.code && !it);
      };
      const code = h('input', { type: 'text', value: row.code || '', placeholder: 'شماره آیتم', dir: 'ltr', inputmode: 'numeric', autocomplete: 'off' });
      code.addEventListener('input', () => { row.code = code.value.replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).trim(); showInfo(); changed(); });
      const qty = h('input', { type: 'text', value: row.qty ?? '', placeholder: 'مقدار', dir: 'ltr', inputmode: 'decimal', autocomplete: 'off' });
      qty.addEventListener('input', () => {
        const v = parseNum(qty.value); qty.classList.toggle('bad', Number.isNaN(v));
        if (Number.isNaN(v)) return; row.qty = v ?? ''; changed();
      });
      const note = h('input', { type: 'text', value: row.note || '', placeholder: 'توضیح (اختیاری)' });
      note.addEventListener('input', () => { row.note = note.value; changed(); });
      showInfo();
      return h('div', { class: 'crow' }, h('div', { class: 'cline' }, code, qty, note,
        h('button', { class: 'btn small danger', onclick: () => { u.custom.splice(i, 1); render(); changed(); } }, 'حذف')), info);
    }));
    if (!u.custom.length) list.append(h('div', { class: 'hint' }, 'ردیفی اضافه نشده است.'));
  };
  render();
  return h('div', { class: 'card' }, h('h2', {}, 'سایر ردیف‌ها (آیتم دلخواه)'),
    h('div', { class: 'hint' }, 'شماره آیتم و مقدار را بزنید؛ شرح، واحد و قیمت از فهرست بها می‌آید و ردیف به ریز متره همین واحد اضافه می‌شود. مقدار را برای کل واحد (با احتساب تعداد) وارد کنید.'),
    list, h('button', { class: 'btn', onclick: () => { u.custom.push({ code: '', qty: '', note: '' }); render(); } }, '＋ افزودن ردیف'));
}

function fieldEl(u, f, reg) {
  reg = reg || formRefs;      // فرم‌های داخل پنجره‌های باز (مثل «افزودن واحد») رجیستری جدا دارند تا فرم اصلی خراب نشود
  let input;
  if (f.kind === 'choice') input = h('select', {}, f.choices.map(([v, l]) => h('option', { value: v }, l)));
  else if (f.kind === 'bool') input = h('input', { type: 'checkbox', style: 'width:auto' });
  else input = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', spellcheck: 'false' });
  const reset = h('button', { class: 'reset', title: 'بازگشت به مقدار پیش‌فرض', onclick: ev => { ev.preventDefault(); delete u.inputs[f.key]; changed(); } }, '↺');
  const ev = f.kind === 'bool' ? 'change' : 'input';
  input.addEventListener(ev, () => {
    if (f.kind === 'bool') u.inputs[f.key] = input.checked;
    else if (f.kind === 'choice') u.inputs[f.key] = input.value;
    else {
      const v = parseNum(input.value);
      input.classList.toggle('bad', Number.isNaN(v));
      if (Number.isNaN(v)) return;                       // عدد نامعتبر: نادیده می‌گیریم تا کاربر تصحیح کند
      if (v === null) delete u.inputs[f.key]; else u.inputs[f.key] = v;
    }
    changed();
  });
  if (f.kind !== 'choice' && f.kind !== 'bool') {
    input.addEventListener('blur', () => { input.classList.remove('bad'); if (calc) refresh(); });   // نمایش را به مقدار نهایی برمی‌گرداند
    input.addEventListener('keydown', e => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const cur = parseNum(input.value), step = f.step || 1, d = e.key === 'ArrowUp' ? 1 : -1;
      if (Number.isNaN(cur)) return;
      let v = Math.round(((cur ?? f.default ?? 0) + d * step) * 1e6) / 1e6;
      if (f.min != null) v = Math.max(f.min, v);
      if (f.max != null) v = Math.min(f.max, v);
      input.value = String(v); input.dispatchEvent(new Event('input'));
    });
  }
  const wrap = h('div', { class: 'field' + (f.has_auto ? ' auto' : '') },
    h('label', {}, f.label, f.has_auto ? h('span', { class: 'tag' }, 'خودکار') : null),
    h('div', { class: 'row' }, input, h('span', { class: 'u' }, f.unit || ''), f.advanced ? reset : null),
    f.help ? h('div', { class: 'help' }, f.help) : null);
  reg[f.key] = { input, wrap, f };
  return wrap;
}
function setInput(ref, val) {
  const { input, f } = ref;
  if (document.activeElement === input) return;
  if (f.kind === 'bool') input.checked = !!val;
  else if (f.kind === 'choice') input.value = val;
  else input.value = Math.round(val * 10000) / 10000;
}
function updateUnit(u, r) {
  $('#utotal').textContent = r ? `${mil(r.total)} میلیون ریال` : '…';
  const wb = $('#warnbox');
  const ws = r ? [...(r.warnings || []), ...(r.error ? [r.error] : [])] : [];
  wb.replaceChildren(...(ws.length ? [h('div', { class: 'warn' }, ws.map(w => h('div', {}, '⚠ ' + w)))] : []));
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('sel', t.dataset.tab === tab));
  const pane = $('#pane');
  if (tab === 'form') {
    if (!pane.querySelector('#pane-form')) { main_rebuild(); return; }
    if (r && r.params) {
      for (const [k, ref] of Object.entries(formRefs)) {
        setInput(ref, r.params[k]);
        const ov = ref.f.advanced && r.overridden.includes(k);
        ref.wrap.classList.toggle('ov', ov);
        const f = ref.f;
        if (f.enabled_by) {   // فیلدهای وابسته (مثلاً ابعاد حوضچه) تا وقتی تیک نخورده غیرفعال‌اند
          const cur = r.params[f.enabled_by];
          let on = f.enabled_value === true ? !!cur : String(f.enabled_value).startsWith('!') ? cur !== f.enabled_value.slice(1) : cur === f.enabled_value;
          if (on && f.enabled_min_key) on = (r.params[f.enabled_min_key] ?? 0) >= f.enabled_min;   // مثلاً عرض کانال شماره k فقط وقتی تعداد کانال‌ها ≥ k
          ref.input.disabled = !on; ref.wrap.classList.toggle('off', !on);
        }
      }
      document.querySelectorAll('[data-ch]').forEach(c => { c.style.display = Number(c.dataset.ch) <= (r.params.ch_count || 0) ? '' : 'none'; });
      document.querySelectorAll('details.grp').forEach(d => {
        const n = d.querySelectorAll('.field.ov').length;
        const en = Object.values(formRefs).find(x => x.f.group === d.dataset.g && x.f.key.endsWith('_enabled'));
        const on = en && r.params[en.f.key];
        d.querySelector('.cnt').textContent = (on ? '✓ فعال ' : '') + (n ? `(${n} مورد تغییر یافته)` : '');
      });
    }
  } else if (tab === 'equip') {
    if (!pane.querySelector('#pane-equip')) pane.replaceChildren(equipShell(u));
    updateEquip(u, r);
  } else if (tab === 'boq') pane.replaceChildren(boqView(r));
  else pane.replaceChildren(partsView(r));
}
function main_rebuild() { $('#main').dataset.unit = ''; renderMain(); }

function boqTable(lines, chName, total, totalLabel) {
  const rows = []; let cur = null, n = 0;
  lines.forEach(l => {
    if (l.chapter !== cur) { cur = l.chapter; rows.push(h('tr', { class: 'ch' }, h('td', { colspan: 8 }, chName(cur)))); }
    n++; rows.push(h('tr', {}, h('td', {}, n), h('td', {}, l.code), h('td', { class: 'desc' }, l.desc), h('td', {}, l.unit),
      h('td', { class: 'num' }, fmt(l.qty, 2)), h('td', { class: 'num' }, fmt(l.price)), h('td', { class: 'num' }, fmt(l.amount)), h('td', { class: 'note' }, l.note)));
  });
  return h('div', { class: 'tablewrap' }, h('table', {},
    h('thead', {}, h('tr', {}, ['ردیف', 'شماره آیتم', 'شرح', 'واحد'].map(t => h('th', {}, t)), ['مقدار', 'بهای واحد (ریال)', 'مبلغ (ریال)'].map(t => h('th', { class: 'num' }, t)), h('th', {}, 'توضیح'))),
    h('tbody', {}, rows),
    h('tfoot', {}, h('tr', { class: 'tot' }, h('td', { colspan: 6 }, totalLabel), h('td', { class: 'num' }, fmt(total)), h('td', {}, '')))));
}
function boqView(r) {
  const eq = r && r.equipment && r.equipment.lines.length ? r.equipment : null;
  if (!r || (!r.lines.length && !eq)) return h('div', { class: 'empty' }, 'ریز متره‌ای وجود ندارد.');
  const chName = c => c === 99 ? 'سایر' : (calc.summary.chapters.find(x => x.chapter === c)?.name || 'فصل ' + c);
  const parts = [];
  if (r.lines.length) parts.push(h('h3', { class: 'sect' }, (section === 'road' ? 'فهرست بهای راه و باند' : 'فهرست بهای ابنیه')), boqTable(r.lines, chName, r.building_total, `جمع ابنیه (تعداد: ${r.count})`));
  if (eq) parts.push(h('h3', { class: 'sect' }, META.equipment.title + ' – فهرست بهای تجهیزات'), boqTable(eq.lines, c => 'فصل ' + c, eq.total, 'جمع ' + META.equipment.title));
  if (eq) parts.push(h('div', { class: 'grandline' }, `جمع کل واحد: ${fmt(r.total)} ریال  (ابنیه ${fmt(r.building_total)} + تجهیزات ${fmt(eq.total)})`));
  return h('div', {}, parts);
}
/* ---------- تجهیزات مکانیکال ---------- */
function equipShell(u) {
  u.equipment ||= { overrides: {}, custom: [] };
  u.equipment.overrides ||= {}; u.equipment.custom ||= [];
  const defs = META.equipment.defaults[u.type] || [];
  const fieldList = META.unit_types[u.type].fields.filter(f => ['float', 'int', 'bool'].includes(f.kind));
  const rows = defs.map(d => {
    const on = h('input', { type: 'checkbox', 'data-k': d.key });
    on.addEventListener('change', () => { (u.equipment.overrides[d.key] ||= {}).on = on.checked; changed(); });
    const qty = h('input', { type: 'text', dir: 'ltr', inputmode: 'decimal', 'data-q': d.key, autocomplete: 'off' });
    qty.addEventListener('input', () => {
      const v = parseNum(qty.value); qty.classList.toggle('bad', Number.isNaN(v)); if (Number.isNaN(v)) return;
      const o = (u.equipment.overrides[d.key] ||= {}); if (v === null) delete o.qty; else o.qty = v; changed();
    });
    const reset = h('button', { class: 'reset', type: 'button', title: 'بازگشت به مقدار فرمول', 'data-r': d.key, onclick: () => { const o = u.equipment.overrides[d.key]; if (o) delete o.qty; changed(); } }, '↺');
    return h('tr', { 'data-row': d.key }, h('td', {}, on), h('td', {}, d.label || d.key), h('td', {}, d.code),
      h('td', { class: 'desc', 'data-d': d.key }, ''), h('td', {}, h('span', { 'data-u': d.key })),
      h('td', {}, h('div', { class: 'row' }, qty, reset)), h('td', { class: 'num', 'data-a': d.key }, ''));
  });
  const defCard = h('div', { class: 'card' }, h('h2', {}, `${META.equipment.title} پیش‌فرض این نوع واحد`),
    defs.length ? h('div', { class: 'hint' }, 'با تیک هر تجهیز وارد برآورد می‌شود. مقدار از فرمول تعریف‌شده می‌آید و با تغییر دستی نارنجی می‌شود (↺ = بازگشت به فرمول).') :
      h('div', { class: 'hint' }, 'برای این نوع واحد هنوز تجهیز پیش‌فرضی تعریف نشده است. می‌توانید پایین‌تر ردیف دلخواه اضافه کنید.'),
    defs.length ? h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['', 'تجهیز', 'شماره آیتم', 'شرح در فهرست', 'واحد', 'مقدار', 'مبلغ (ریال)'].map(t => h('th', {}, t)))), h('tbody', {}, rows))) : null);
  // ردیف‌های دلخواه تجهیزات
  const list = h('div', { class: 'crows' });
  const renderCustom = () => {
    list.replaceChildren(...u.equipment.custom.map((row, i) => {
      const info = h('div', { class: 'cinfo' }, '');
      const showInfo = async () => { const it = await lookupItem(row.code, 'eq'); info.textContent = !row.code ? '' : it ? `${it.desc}  —  ${it.unit}  —  ${fmt(it.price)} ریال${it.price ? '' : '  (بها صفر)'}` : 'آیتم در فهرست بهای تجهیزات پیدا نشد'; info.classList.toggle('bad', !!row.code && !it); };
      const on = h('input', { type: 'checkbox', ...(row.on === false ? {} : { checked: true }), title: 'تیک = وارد برآورد شود' });
      on.addEventListener('change', () => { row.on = on.checked; changed(); });
      const code = h('input', { type: 'text', value: row.code || '', placeholder: 'شماره آیتم تجهیزات', dir: 'ltr', inputmode: 'numeric', autocomplete: 'off' });
      code.addEventListener('input', () => { row.code = code.value.replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).trim(); showInfo(); changed(); });
      const qty = h('input', { type: 'text', value: row.qty ?? '', placeholder: 'مقدار', dir: 'ltr', inputmode: 'decimal', autocomplete: 'off' });
      qty.addEventListener('input', () => { const v = parseNum(qty.value); qty.classList.toggle('bad', Number.isNaN(v)); if (Number.isNaN(v)) return; row.qty = v ?? ''; changed(); });
      const note = h('input', { type: 'text', value: row.note || '', placeholder: 'توضیح (اختیاری)' });
      note.addEventListener('input', () => { row.note = note.value; changed(); });
      showInfo();
      return h('div', { class: 'crow' }, h('div', { class: 'cline eq' }, on, code, qty, note, h('button', { class: 'btn small danger', onclick: () => { u.equipment.custom.splice(i, 1); renderCustom(); changed(); } }, 'حذف')), info);
    }));
    if (!u.equipment.custom.length) list.append(h('div', { class: 'hint' }, 'ردیفی اضافه نشده است.'));
  };
  renderCustom();
  const customCard = h('div', { class: 'card' }, h('h2', {}, 'سایر تجهیزات (آیتم دلخواه)'),
    h('div', { class: 'hint' }, 'شماره آیتم از فهرست بهای تجهیزات و مقدار را بزنید؛ شرح، واحد و قیمت خودکار می‌آید. مقدار برای کل واحد (با احتساب تعداد) است.'),
    list, h('button', { class: 'btn', onclick: () => { u.equipment.custom.push({ code: '', qty: '', note: '', on: true }); renderCustom(); } }, '＋ افزودن ردیف'));
  const vars = h('details', { class: 'grp' }, h('summary', {}, 'متغیرهای قابل استفاده در فرمول مقدار (برای تعریف تجهیزات پیش‌فرض)'),
    h('div', { class: 'hint', style: 'padding:6px 14px' }, 'کلیدها را با + − × ÷ و پرانتز و pi, min, max, ceil ترکیب کنید؛ مثلاً width*count'),
    h('div', { class: 'tablewrap', style: 'padding:0 14px 12px' }, h('table', {}, h('tbody', {}, fieldList.map(f => h('tr', {}, h('td', { dir: 'ltr' }, f.key), h('td', {}, f.label), h('td', {}, f.unit || '')))))));
  return h('div', { id: 'pane-equip' }, defCard, customCard, vars);
}
function updateEquip(u, r) {
  const pane = $('#pane-equip'); if (!pane) return;
  const ds = r && r.equipment ? r.equipment.defaults : [];
  ds.forEach(d => {
    const on = pane.querySelector(`input[data-k="${d.key}"]`); if (!on) return;
    if (document.activeElement !== on) on.checked = d.on;
    const q = pane.querySelector(`input[data-q="${d.key}"]`);
    if (document.activeElement !== q) q.value = Math.round(d.qty * 10000) / 10000;
    q.classList.toggle('ov', d.qty_overridden);
    pane.querySelector(`button[data-r="${d.key}"]`).style.visibility = d.qty_overridden ? 'visible' : 'hidden';
    pane.querySelector(`[data-d="${d.key}"]`).textContent = d.desc || 'آیتم در فهرست بهای تجهیزات پیدا نشد';
    pane.querySelector(`[data-u="${d.key}"]`).textContent = d.unit;
    pane.querySelector(`[data-a="${d.key}"]`).textContent = d.on ? fmt(d.qty * d.price) : '—';
    pane.querySelector(`tr[data-row="${d.key}"]`).classList.toggle('offrow', !d.on);
  });
}

function kv(obj, d = 2) { return h('table', {}, h('tbody', {}, Object.entries(obj).map(([k, v]) => h('tr', {}, h('td', {}, k), h('td', { class: 'num' }, fmt(v, d)))))); }
function partsView(r) {
  if (r && section === 'road') return h('div', { class: 'card' }, h('h2', {}, 'تراز خاک'), kv(r.excavation));
  if (!r || !r.components.length) return h('div', { class: 'empty' }, 'اطلاعاتی نیست.');
  const t = r.components.reduce((a, c) => ({ c: a.c + c.concrete, f: a.f + c.formwork, r: a.r + c.rebar }), { c: 0, f: 0, r: 0 });
  const struct = r.components.filter(c => c.name !== 'بتن مگر').reduce((a, c) => a + c.concrete, 0);
  return h('div', {},
    h('div', { class: 'card' }, h('h2', {}, 'اجزای سازه (برای یک واحد)'), h('div', { class: 'hint' }, 'این جدول برای مقایسه با پروژه‌های انجام‌شده و کالیبراسیون مفید است.'),
      h('div', { class: 'tablewrap' }, h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, 'جزء'), h('th', { class: 'num' }, 'بتن (m³)'), h('th', { class: 'num' }, 'قالب (m²)'), h('th', { class: 'num' }, 'آرماتور (kg)'), h('th', { class: 'num' }, 'قالب/بتن'), h('th', { class: 'num' }, 'آرماتور/بتن'))),
        h('tbody', {}, r.components.map(c => h('tr', {}, h('td', {}, c.name), h('td', { class: 'num' }, fmt(c.concrete, 1)), h('td', { class: 'num' }, fmt(c.formwork, 1)), h('td', { class: 'num' }, fmt(c.rebar)),
          h('td', { class: 'num' }, c.concrete ? fmt(c.formwork / c.concrete, 2) : ''), h('td', { class: 'num' }, c.concrete && c.rebar ? fmt(c.rebar / c.concrete) : '')))),
        h('tfoot', {}, h('tr', { class: 'tot' }, h('td', {}, 'جمع'), h('td', { class: 'num' }, fmt(t.c, 1)), h('td', { class: 'num' }, fmt(t.f, 1)), h('td', { class: 'num' }, fmt(t.r)),
          h('td', { class: 'num' }, struct ? fmt(t.f / struct, 2) : ''), h('td', { class: 'num' }, struct ? fmt(t.r / struct) : '')))))),
    h('div', { class: 'grid' },
      h('div', { class: 'card' }, h('h2', {}, 'خاکبرداری و خاکریزی (یک واحد)'), kv(r.excavation)),
      h('div', { class: 'card' }, h('h2', {}, 'ابعاد محاسبه‌شده'), kv(r.geometry)),
      r.haul && Object.keys(r.haul).length ? h('div', { class: 'card' }, h('h2', {}, 'مصالح قابل‌حمل (کل واحد، با احتساب تعداد)'),
        h('div', { class: 'hint' }, 'فاصله‌ها و شماره آیتم‌های حمل در «تنظیمات پروژه» وارد می‌شوند.'), kv(r.haul, 1)) : null));
}

/* ---------- افزودن/کپی/حذف واحد ---------- */
function addRoad(type = 'road_asphalt') {
  const base = type === 'road_ring' ? 'میدان ' : 'جاده ';
  let n = 1; while (project.units.some(u => u.name === base + n)) n++;
  const u = { id: Math.random().toString(16).slice(2, 10), type, name: base + n, inputs: {} };
  project.units.push(u); sel = u.id; tab = 'form'; changed(); recalc();
}
function importRoads() {
  const file = h('input', { type: 'file', accept: '.xlsx', multiple: true });
  file.onchange = async () => {
    await flushSave();
    let added = 0, updated = 0; const errors = [];
    for (const f of file.files) {       // پشت سر هم، تا ذخیره پروژه تداخل نکند
      try {
        const r = await fetch(`/api/projects/${projectId}/import_road`, { method: 'POST', headers: { 'X-Filename': encodeURIComponent(f.name) }, body: f });
        const d = await r.json();
        if (!r.ok) throw new Error(d.error);
        project = d.project; d.updated ? updated++ : added++;
      } catch (e) { errors.push(`${f.name}: ${e.message}`); }
    }
    sel = 'summary'; await recalc();
    alert([`${added} جاده اضافه و ${updated} جاده به‌روز شد.`, ...errors].join('\n'));
  };
  file.click();
}
function openAddUnit() {
  const keys = Object.keys(META.unit_types).filter(k => META.unit_types[k].section === section);
  // نوع‌هایی که «دسته» دارند (مثل دانه‌گیر با چند مدل) یک ردیف در فهرست اول دارند و مدل در فهرست دوم انتخاب می‌شود
  const entries = [];
  keys.forEach(k => {
    const t = META.unit_types[k];
    if (t.category) { let e = entries.find(x => x.cat === t.category); if (!e) { e = { cat: t.category, keys: [] }; entries.push(e); } e.keys.push(k); }
    else entries.push({ keys: [k] });
  });
  const entryVal = e => e.cat ? 'cat:' + e.cat : e.keys[0];
  const entryLabel = e => e.cat || META.unit_types[e.keys[0]].label;
  let entry = entries[0], typeKey = entry.keys[0];
  const selStyle = 'width:100%;padding:7px 10px;border:1px solid var(--line);border-radius:7px';
  const sel_ = h('select', { style: selStyle }, entries.map(e => h('option', { value: entryVal(e) }, entryLabel(e))));
  const varSel = h('select', { style: selStyle });
  const varField = h('div', { class: 'field', style: 'display:none' }, h('label', {}, 'مدل'), varSel);
  const nm = h('input', { type: 'text', style: selStyle });
  const fieldsBox = h('div', {});
  const guideSlot = h('span', {});
  let refs = [];
  const modalRefs = {};
  const defName = () => { const t = META.unit_types[typeKey]; return `${t.default_name} ${project.units.filter(u => u.type === typeKey).length + 1}`; };
  const build = () => {
    const type = META.unit_types[typeKey], fake = { inputs: {} };
    nm.value = defName();
    guideSlot.replaceChildren(...[guideBtn(typeKey)].filter(Boolean));
    for (const k of Object.keys(modalRefs)) delete modalRefs[k];
    refs = type.fields.filter(f => !f.advanced).map(f => {
      const w = fieldEl(fake, f, modalRefs), ref = modalRefs[f.key];
      if (f.kind === 'bool') ref.input.checked = !!f.default; else ref.input.value = f.default;
      return { f, ref, w };
    });
    fieldsBox.replaceChildren(h('div', { class: 'grid' }, refs.map(x => x.w)),
      h('div', { class: 'hint', style: 'margin-top:12px' }, 'بقیه جزئیات با مقدار پیش‌فرض پر می‌شوند و بعداً قابل تغییرند.'));
  };
  const setEntry = () => {
    entry = entries.find(e => entryVal(e) === sel_.value);
    if (entry.cat) {
      varSel.replaceChildren(...entry.keys.map(k => h('option', { value: k }, META.unit_types[k].variant || META.unit_types[k].label)));
      varField.style.display = ''; typeKey = varSel.value = entry.keys[0];
    } else { varField.style.display = 'none'; typeKey = entry.keys[0]; }
    build();
  };
  sel_.addEventListener('change', setEntry);
  varSel.addEventListener('change', () => { typeKey = varSel.value; build(); });
  build();
  const body = h('div', {}, h('div', { class: 'grid', style: 'margin-bottom:14px' },
    h('div', { class: 'field' }, h('label', {}, 'نوع واحد'), h('div', { class: 'row' }, sel_, guideSlot)), varField,
    h('div', { class: 'field' }, h('label', {}, 'نام واحد'), nm)), fieldsBox);
  modal('افزودن واحد جدید', body, [h('button', { class: 'btn primary', onclick: async () => {
    const inputs = {};
    refs.forEach(({ f, ref }) => {
      if (f.kind === 'bool') { if (ref.input.checked !== !!f.default) inputs[f.key] = ref.input.checked; return; }
      if (f.kind === 'choice') { if (ref.input.value !== f.default) inputs[f.key] = ref.input.value; return; }
      const v = parseNum(ref.input.value); if (v != null && !Number.isNaN(v)) inputs[f.key] = v;
    });
    const u = { id: Math.random().toString(16).slice(2, 10), type: typeKey, name: nm.value || META.unit_types[typeKey].default_name, inputs };
    project.units.push(u); sel = u.id; tab = 'form'; closeModal(); changed(); await recalc();
  } }, 'افزودن'), h('button', { class: 'btn', onclick: closeModal }, 'انصراف')]);
}

function dupUnit(u) { const c = JSON.parse(JSON.stringify(u)); c.id = Math.random().toString(16).slice(2, 10); c.name += ' (کپی)'; project.units.push(c); sel = c.id; changed(); toast('واحد کپی شد'); }
function delUnit(u) { if (!confirm(`واحد «${u.name}» حذف شود؟`)) return; project.units = project.units.filter(x => x.id !== u.id); sel = 'summary'; changed(); }

/* ---------- مودال‌ها ---------- */
function modal(title, body, footer, wide, stack) {
  if (!stack) closeModal();
  const close = () => { if (stack) ov.remove(); else closeModal(); };
  const ov = h('div', { class: 'overlay' + (stack ? ' top' : ''), onmousedown: e => e.target === ov && close() },
    h('div', { class: 'modal' + (wide ? ' wide' : '') }, h('header', {}, h('h2', {}, title), h('button', { class: 'x', onclick: close }, '×')),
      h('div', { class: 'body' }, body), footer ? h('footer', {}, footer) : null));
  $('#modal-root').append(ov);
  return { close };
}

function closeModal() { $('#modal-root').replaceChildren(); }

function openSettings() {
  const groups = {}; META.settings_fields.filter(f => section === 'road' ? f.key.startsWith('road_') : !f.key.startsWith('road_')).forEach(f => (groups[f.group] ||= []).push(f));
  const dl = h('datalist', { id: 'labels' }, META.labels.map(l => h('option', { value: l })));
  const body = h('div', {}, dl, h('div', { class: 'hint' }, 'این تنظیمات برای همه واحدهای پروژه اعمال می‌شود. مقدارهای تغییر‌یافته با رنگ نارنجی دیده می‌شوند.'),
    Object.entries(groups).map(([g, fs]) => h('details', { class: 'grp', open: !fs[0].advanced }, h('summary', {}, g), h('div', { class: 'grid' }, fs.map(f => {
      const cur = project.settings[f.key];
      const numeric = f.kind !== 'text' && f.kind !== 'choice';
      const input = f.kind === 'choice'
        ? h('select', {}, f.choices.map(([v, l]) => h('option', { value: v, ...((cur ?? f.default) === v ? { selected: true } : {}) }, l)))
        : h('input', { type: 'text', inputmode: numeric ? 'decimal' : undefined, value: cur ?? f.default, list: f.key === 'concrete_label' || f.key === 'lean_label' ? 'labels' : undefined });
      const wrap = h('div', { class: 'field' + (cur != null ? ' ov' : '') }, h('label', {}, f.label), h('div', { class: 'row' }, input, h('span', { class: 'u' }, f.unit || ''),
        h('button', { class: 'reset', onclick: e => { e.preventDefault(); delete project.settings[f.key]; input.value = f.default; wrap.classList.remove('ov'); changed(); } }, '↺')), f.help ? h('div', { class: 'help' }, f.help) : null);
      input.addEventListener(f.kind === 'choice' ? 'change' : 'input', () => {
        const v = numeric ? parseNum(input.value) : input.value.trim();
        input.classList.toggle('bad', numeric && Number.isNaN(v));
        if (v === '' || v === null || (numeric && Number.isNaN(v)) || v === f.default) { delete project.settings[f.key]; wrap.classList.remove('ov'); } else { project.settings[f.key] = v; wrap.classList.add('ov'); }
        changed();
      });
      return wrap;
    })))));
  modal('تنظیمات پروژه', body, [h('button', { class: 'btn primary', onclick: closeModal }, 'بستن')]);
}

function openPricelist() {
  const road = section === 'road';
  let list = road ? 'road' : '';                            // '' = ابنیه ، 'eq' = تجهیزات ، 'road' = راه و باند
  const lists = road ? { road: ['فهرست بهای راه و باند', () => META.road_pricelist] }
    : { '': ['فهرست بهای ابنیه', () => META.pricelist], eq: ['فهرست بهای تجهیزات', () => META.equipment] };
  const info = h('div', { class: 'hint' });
  const res = h('div', { style: 'margin-top:10px' });
  const which = h('select', { style: 'padding:6px 10px;border:1px solid var(--line);border-radius:7px;margin-bottom:8px' },
    Object.entries(lists).map(([k, v]) => h('option', { value: k }, v[0])));
  const q = h('input', { type: 'text', placeholder: 'جستجو بر اساس شماره یا بخشی از شرح آیتم...', style: 'width:100%;padding:7px 10px;border:1px solid var(--line);border-radius:7px' });
  const showInfo = () => { const m = lists[list][1](); info.textContent = `${lists[list][0]} فعلی: ${m.name} — ${fmt(m.count)} ردیف`; };
  const search = debounce(async () => {
    if (q.value.trim().length < 2) { res.replaceChildren(); return; }
    const items = await api('GET', '/api/pricelist/search?q=' + encodeURIComponent(q.value) + (list ? '&list=' + list : ''));
    res.replaceChildren(h('div', { class: 'tablewrap' }, h('table', {}, h('tbody', {}, items.map(i => h('tr', {}, h('td', {}, i.code), h('td', { class: 'desc' }, i.desc), h('td', {}, i.unit), h('td', { class: 'num' }, fmt(i.price))))))));
  }, 250);
  q.addEventListener('input', search);
  which.addEventListener('change', () => { list = which.value; showInfo(); search(); });
  showInfo();
  const file = h('input', { type: 'file', accept: '.xlsx', style: 'display:none' });
  file.addEventListener('change', async () => {
    const f = file.files[0]; if (!f) return;
    if (!confirm(`${lists[list][0]} با فایل انتخابی جایگزین می‌شود (از فایل قبلی نسخه پشتیبان نگه داشته می‌شود). ادامه؟`)) return;
    try {
      const r = await fetch('/api/pricelist/import' + (list ? '?list=' + list : ''), { method: 'POST', headers: { 'X-Filename': encodeURIComponent(f.name) }, body: await f.arrayBuffer() });
      const d = await r.json(); if (!r.ok) throw new Error(d.error);
      itemCache.clear(); META = await api('GET', '/api/meta'); toast(`${fmt(d.count)} ردیف وارد شد`); closeModal(); if (project) recalc();
    } catch (e) { alert(e.message); }
    file.value = '';
  });
  modal('فهرست بها', h('div', {}, which, info, q, res, META.edition === 'owner' ? h('div', { class: 'hint', style: 'margin-top:14px' }, 'برای به‌روزرسانی، فایل اکسلی با ستون‌های «شماره آیتم، شرح، واحد، بهای واحد» (و برای ابنیه ستون اختیاری «توضیحات» برای برچسب‌هایی مثل C30) انتخاب کنید؛ فهرستِ انتخاب‌شده در بالای همین پنجره جایگزین می‌شود.') : h('div', { class: 'hint', style: 'margin-top:14px' }, 'فهرست بها توسط مدیر برنامه به‌روزرسانی می‌شود.'), file),
    [META.edition === 'owner' ? h('button', { class: 'btn', onclick: () => file.click() }, 'وارد کردن فهرست انتخاب‌شده از اکسل...') : null, h('button', { class: 'btn', onclick: closeModal }, 'بستن')]);
}

init().catch(e => { document.body.textContent = 'خطا در راه‌اندازی: ' + e.message; });
