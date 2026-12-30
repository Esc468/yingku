/* ============ 类目直选：首页「按类目逛」+ 片库页热类目条 ============ */
(() => {
  const P = new URLSearchParams(location.search);
  const Q = (P.get('q') || '').trim();
  const TAB = P.get('tab') || 'all';
  const TYPE = P.get('type') || '';

  const ALL_TABS = ['movie', 'tv', 'anime', 'show', 'drama', 'mv'];
  const $ = s => document.querySelector(s);
  /* core.js 用的是顶层 const CB，不会挂到 window 上，所以这里按裸标识符探测 */
  const hasCB = () => { try { return typeof CB !== 'undefined' && CB && typeof CB.load === 'function'; } catch (e) { return false; } };
  const esc = s => (hasCB() && CB.esc) ? CB.esc(s)
    : String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const tabs = () => (hasCB() && CB.TABS) ? CB.TABS.map(t => t.k).filter(k => k !== 'latest') : ALL_TABS;

  /* 拿到若干频道的数据（CB.load 自带内存缓存，不会重复请求） */
  function listsFor(keys) {
    return Promise.all(keys.map(k => CB.load(k).catch(() => [])));
  }

  function topCats(lists, keys, n) {
    const cnt = new Map(), own = new Map();
    keys.forEach((k, i) => (lists[i] || []).forEach(x => {
      if (!x || !x.type) return;
      cnt.set(x.type, (cnt.get(x.type) || 0) + 1);
      if (!own.has(x.type)) own.set(x.type, k);
    }));
    return [...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([v, c]) => [v, c, own.get(v)]);
  }

  function listUrl(v) {
    const n = new URLSearchParams(location.search);
    n.delete('page');
    v ? n.set('type', v) : n.delete('type');
    return 'list.html?' + n.toString();
  }

  /* ---------- 片库页：顶部热类目条 ---------- */
  async function listBar() {
    const bar = $('#catBar');
    if (!bar) return;
    if (Q || TAB === 'fav') { bar.remove(); return; }
    const keys = (TAB === 'all') ? tabs() : [TAB];
    const lists = await listsFor(keys);
    const top = topCats(lists, keys, 14);
    if (!top.length) { bar.remove(); return; }
    bar.innerHTML =
      `<a class="cchip ${!TYPE ? 'on' : ''}" href="${listUrl('')}">全部类目</a>` +
      top.map(([v, c]) => `<a class="cchip ${TYPE === v ? 'on' : ''}" href="${listUrl(v)}">${esc(v)}<em>${c}</em></a>`).join('');
  }

  /* ---------- 首页：按类目逛 ---------- */
  async function homeBar() {
    const bar = $('#catBarHome');
    if (!bar) return;
    const keys = tabs();
    const lists = await listsFor(keys);
    const top = topCats(lists, keys, 12);
    if (!top.length) {
      const sec = $('#secCat');
      if (sec) sec.hidden = true;
      return;
    }
    bar.innerHTML = top.map(([v, c, tab]) =>
      `<a class="cchip" href="list.html?tab=${encodeURIComponent(tab)}&type=${encodeURIComponent(v)}">${esc(v)}<em>${c}</em></a>`
    ).join('');
  }

  const boot = () => {
    if (!hasCB()) return;
    listBar().catch(() => { });
    homeBar().catch(() => { });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
