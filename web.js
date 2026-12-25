/* نسخه وب: درخواست‌های /api/ به جای سرور، به پایتونِ داخل مرورگر داده می‌شود */
(() => {
  const realFetch = window.fetch.bind(window);
  window.EventSource = class { close() {} };

  const cover = document.createElement('div');
  cover.style.cssText = 'position:fixed;inset:0;z-index:2000;background:#f4f6fa;display:flex;align-items:center;justify-content:center;text-align:center;padding:24px;font-size:16px';
  const say = t => { cover.textContent = t; };
  say('در حال آماده‌سازی برنامه… بار اول ممکن است کمی طول بکشد.');
  document.body.append(cover);

  let py, handle;
  const sync = load => new Promise((ok, bad) => py.FS.syncfs(load, e => e ? bad(e) : ok()));

  // فقط یک زبانه: دو زبانه هم‌زمان می‌توانند ذخیره‌های هم را از بین ببرند
  const single = () => new Promise((ok, bad) => {
    if (!navigator.locks) return ok();
    navigator.locks.request('estimator', { ifAvailable: true }, lock => {
      if (!lock) { bad(new Error('برنامه در زبانه دیگری باز است. آن را ببندید و این صفحه را دوباره بارگذاری کنید.')); return; }
      ok(); return new Promise(() => {});
    });
  });

  const ready = (async () => {
    await single();
    py = await loadPyodide({ indexURL: 'pyodide/' });
    py.FS.mkdir('/data');
    py.FS.mount(py.FS.filesystems.IDBFS, {}, '/data');
    await sync(true);
    const zip = await realFetch('core.zip', { cache: 'no-cache' });
    if (!zip.ok) throw new Error('فایل core.zip پیدا نشد.');
    py.unpackArchive(await zip.arrayBuffer(), 'zip', { extractDir: '/app' });
    py.runPython("import sys; sys.path.insert(0, '/app')");
    handle = py.pyimport('shim').handle;
    navigator.storage && navigator.storage.persist && navigator.storage.persist();
    cover.remove();
  })();
  ready.catch(e => say('برنامه باز نشد: ' + e.message));

  window.fetch = async (url, opts = {}) => {
    if (typeof url !== 'string' || !url.startsWith('/api/')) return realFetch(url, opts);
    await ready;
    const method = opts.method || 'GET';
    const body = opts.body ? new Uint8Array(await new Response(opts.body).arrayBuffer()) : new Uint8Array(0);
    const proxy = handle(method, url, (opts.headers || {})['X-Filename'] || '', body);
    const [status, type, bytes] = proxy.toJs();
    proxy.destroy();
    if (method !== 'GET' && url !== '/api/calc') {
      try { await sync(false); }
      catch (e) { alert('ذخیره روی این دستگاه انجام نشد (حافظه پر یا حالت مخفی مرورگر). از پروژه‌ها خروجی بگیرید.'); }
    }
    return new Response(bytes, { status, headers: { 'Content-Type': type } });
  };

  // لینک‌ها و تصویرهایی که مستقیم به /api/ اشاره می‌کنند
  const fix = el => ['href', 'src'].forEach(async a => {
    const v = el.getAttribute && el.getAttribute(a);
    if (!v || !v.startsWith('/api/')) return;
    el.removeAttribute(a);
    const r = await window.fetch(v);
    if (r.ok) el.setAttribute(a, URL.createObjectURL(await r.blob()));
  });
  new MutationObserver(list => list.forEach(m => m.addedNodes.forEach(n => {
    if (n.nodeType === 1) { fix(n); n.querySelectorAll('[href],[src]').forEach(fix); }
  }))).observe(document.body, { childList: true, subtree: true });
})();
