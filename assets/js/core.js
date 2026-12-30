/* ============ 映库 CineBase · 核心库 ============ */
const CB = (() => {
  const BASE = 'data/';
  const TABS = [
    { k: 'latest', n: '首页', h: 'index.html' },
    { k: 'movie',  n: '电影', h: 'list.html?tab=movie' },
    { k: 'tv',     n: '剧集', h: 'list.html?tab=tv' },
    { k: 'anime',  n: '动漫', h: 'list.html?tab=anime' },
    { k: 'show',   n: '综艺', h: 'list.html?tab=show' },
    { k: 'drama',  n: '短剧', h: 'list.html?tab=drama' },
    { k: 'mv',     n: 'MV',   h: 'list.html?tab=mv' },
  ];
  const TNAME = { latest: '最新', movie: '电影', tv: '剧集', anime: '动漫', show: '综艺', drama: '短剧', mv: 'MV' };
  const cache = {};

  /* ---------- utils ---------- */
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const qs = (k, def = '') => new URLSearchParams(location.search).get(k) ?? def;

  const ph = (name, w = 300, h = 450) => {
    const ch = [...(name || '?')].filter(c => /[\u4e00-\u9fa5A-Za-z0-9]/.test(c));
    const t = (ch[0] || '影') + (ch[1] || '');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
      <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#242a38"/><stop offset="1" stop-color="#12151d"/></linearGradient></defs>
      <rect width="100%" height="100%" fill="url(#g)"/>
      <text x="50%" y="50%" fill="#5b6478" font-size="${Math.round(w / 4)}" font-family="sans-serif"
       text-anchor="middle" dominant-baseline="central">${esc(t)}</text></svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  };
  const pic = it => (it && it.pic) || '';

  async function getJSON(p) {
    const r = await fetch(BASE + p, { cache: 'default' });
    if (!r.ok) throw new Error(p + ' ' + r.status);
    return r.json();
  }

  /* ---------- data ---------- */
  async function load(tab) {
    if (cache[tab]) return cache[tab];
    const d = await getJSON(tab + '.json');
    cache[tab] = d.items || [];
    return cache[tab];
  }
  let searchIdx = null;
  async function index() {
    if (searchIdx) return searchIdx;
    const d = await getJSON('search.json');
    searchIdx = d.items || [];
    return searchIdx;
  }
  async function item(id, tab) {
    const order = tab ? [tab, ...TABS.map(t => t.k)] : TABS.map(t => t.k);
    const seen = new Set();
    for (const k of order) {
      if (seen.has(k)) continue;
      seen.add(k);
      try {
        const list = await load(k);
        const hit = list.find(x => String(x.id) === String(id));
        if (hit) { hit._tab = k; return hit; }
      } catch (e) { /* ignore */ }
    }
    return null;
  }

  /* ---------- 播放源（兼容 v1 / v2 数据格式 + 用户自定义源） ---------- */
  // v2: src=[{from,n,urls:[["名称","地址"]]}]  v1: urls:[{n,u}]
  function normSrc(it) {
    const out = [];
    (it && it.src ? it.src : []).forEach(s => {
      const urls = (s.urls || []).map(x => Array.isArray(x)
        ? { n: String(x[0] || ''), u: String(x[1] || '') }
        : { n: String(x.n || ''), u: String(x.u || '') }).filter(x => x.u);
      if (urls.length) out.push({ from: s.from || '线路', urls, n: urls.length, custom: false });
    });
    // 用户自建 / 更新的源
    const cs = LS.get('cs_' + it.id, []);
    cs.forEach((s, i) => {
      const urls = (s.urls || []).filter(x => x && x.u);
      if (urls.length) out.push({ from: s.name || `我的源${i + 1}`, urls, n: urls.length, custom: true });
    });
    return out;
  }
  // 从线路名 / 地址里猜清晰度标签
  function qualOf(s) {
    const t = (s.from || '') + ' ' + (s.urls[0] ? s.urls[0].u : '');
    if (/4k|2160/i.test(t)) return '4K';
    if (/1080|fhd/i.test(t)) return '1080P';
    if (/720|hd/i.test(t)) return '720P';
    if (/480|sd/i.test(t)) return '标清';
    return '';
  }

  /* ---------- 本地存储 ---------- */
  const LS = {
    get(k, d) { try { return JSON.parse(localStorage.getItem('cb_' + k)) ?? d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('cb_' + k, JSON.stringify(v)); } catch (e) {} },
  };
  function addHistory(it, extra = {}) {
    const l = LS.get('his', []).filter(x => String(x.id) !== String(it.id));
    l.unshift({ id: it.id, name: it.name, pic: pic(it), type: it.type, remarks: it.remarks, tab: it._tab || extra.tab, ep: extra.ep || '' });
    LS.set('his', l.slice(0, 40));
  }
  function isFav(id) { return LS.get('fav', []).some(x => String(x.id) === String(id)); }
  function toggleFav(it) {
    let l = LS.get('fav', []);
    if (l.some(x => String(x.id) === String(it.id))) {
      l = l.filter(x => String(x.id) !== String(it.id)); LS.set('fav', l); return false;
    }
    l.unshift({ id: it.id, name: it.name, pic: pic(it), type: it.type, remarks: it.remarks, tab: it._tab });
    LS.set('fav', l.slice(0, 120)); return true;
  }
  const progKey = id => 'prog_' + id;
  function saveProg(id, ep, t, dur) {
    const old = LS.get(progKey(id), {});
    LS.set(progKey(id), { ep, t: Math.floor(t) || 0, d: Math.round(dur || old.d || 0), at: Date.now() });
  }
  function getProg(id) { return LS.get(progKey(id), null); }
  function progPct(id) {
    const p = getProg(id);
    if (!p || !p.d || !p.t) return 0;
    return Math.max(0, Math.min(100, Math.round(p.t / p.d * 100)));
  }

  /* ---------- 渲染辅助 ---------- */
  function norm(it) {
    let year = String(it.year || '').trim();
    if (!/^\d{4}$/.test(year)) year = '';
    let area = String(it.area || '').split(/[,，、/|]/)[0].trim();
    if (area.length > 8) area = '';
    let blurb = (it.blurb || '').trim();
    if (!blurb || blurb === it.name || blurb.length < 4) blurb = it.actor ? `主演：${it.actor}` : '';
    return { year, area, blurb };
  }
  function fixRemarks(rk) {
    rk = String(rk || '').trim();
    if (/(更新(至|到)?\s*第?\s*20\d{5,}\s*期?)/.test(rk)) return '更新中';
    return rk;
  }
  function realScore(s) {
    const n = parseFloat(s);
    return n > 0 && n <= 10 ? n : 0;
  }
  const pad2 = n => String(Math.floor(n)).padStart(2, '0');
  function fmt(t) {
    if (!isFinite(t) || t < 0) t = 0;
    const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = Math.floor(t % 60);
    return h ? `${h}:${pad2(m)}:${pad2(s)}` : `${m}:${pad2(s)}`;
  }

  function badgeOf(it) {
    const rk = fixRemarks(it.remarks);
    if (!rk) return '';
    if (/4K|1080|720|HD|蓝光|高清|杜比|超清|TC|枪版/i.test(rk)) return `<span class="badge hd">${esc(rk)}</span>`;
    return `<span class="badge ep">${esc(rk)}</span>`;
  }

  function card(it, o = {}) {
    const href = `play.html?id=${encodeURIComponent(it.id)}&tab=${encodeURIComponent(it._tab || o.tab || 'latest')}`;
    const sv = realScore(it.score);
    const sc = sv ? `<span class="badge sc">${sv.toFixed(1)}</span>` : '';
    const bd = badgeOf(it);
    const nm = norm(it);
    const sub = [it.type, nm.year, nm.area].filter(Boolean).join(' · ');
    const pct = o.noProg ? 0 : progPct(it.id);
    return `<article class="card" data-id="${esc(it.id)}">
      <a class="card-pv" href="${href}" aria-label="${esc(it.name)}">
        <img src="${esc(pic(it) || ph(it.name))}" alt="${esc(it.name)}" loading="lazy"
             onload="this.classList.add('ok')"
             onerror="this.onerror=null;this.src='${ph(it.name)}';this.classList.add('ok')">
        <div class="card-tp">${bd}${sc}</div>
        <div class="card-bd"><span class="card-play"><svg viewBox="0 0 24 24"><path d="M6 3.5v17a1 1 0 0 0 1.53.85l13-8.5a1 1 0 0 0 0-1.7l-13-8.5A1 1 0 0 0 6 3.5z"/></svg></span></div>
        ${pct ? `<span class="card-seen"><b style="width:${pct}%"></b></span>` : ''}
        ${o.rank ? `<b class="rank">${o.rank}</b>` : ''}
      </a>
      <h3 class="card-tt"><a href="${href}" title="${esc(it.name)}">${esc(it.name)}</a></h3>
      <p class="card-sub">${esc(sub || ' ')}</p>
    </article>`;
  }

  const skeleton = (n = 12) => Array.from({ length: n }, () => '<div class="skel ld"></div>').join('');

  function toast(msg) {
    let t = document.querySelector('.toast');
    if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.appendChild(t); }
    t.textContent = msg; t.classList.add('on');
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 1800);
  }

  /* ---------- 主题 ---------- */
  const THEMES = [
    { k: 'night', n: '影院夜场', c: '#0b0d14' },
    { k: 'black', n: '纯黑 OLED', c: '#000' },
    { k: 'navy',  n: '深蓝夜',   c: '#0b1732' },
    { k: 'green', n: '护眼绿',   c: '#132019' },
    { k: 'light', n: '日间白',   c: '#f2f4f9' },
  ];
  const themeNow = () => document.documentElement.dataset.theme || 'night';
  function setTheme(k) {
    if (!THEMES.some(t => t.k === k)) k = 'night';
    document.documentElement.dataset.theme = k;
    LS.set('theme', k);
    const m = document.querySelector('meta[name=theme-color]');
    const t = THEMES.find(x => x.k === k);
    if (m && t) m.content = t.c;
    document.querySelectorAll('.thm-opt').forEach(b => b.classList.toggle('on', b.dataset.k === k));
  }
  // 供 <head> 里尽早执行，避免闪白
  const themeBoot = `(function(){try{var k=localStorage.getItem('cb_theme');k=k?JSON.parse(k):'night';
    var ok=['night','black','navy','green','light'];if(ok.indexOf(k)<0)k='night';
    document.documentElement.dataset.theme=k;
    var m=document.querySelector('meta[name=theme-color]');
    if(m)m.content={night:'#0b0d14',black:'#000000',navy:'#0b1732',green:'#132019',light:'#f2f4f9'}[k];}catch(e){}})();`;

  /* ---------- 页面骨架 ---------- */
  function chrome(active) {
    const hd = document.createElement('header');
    hd.className = 'hd';
    hd.innerHTML = `<div class="wrap hd-in">
      <a class="logo" href="index.html">
        <span class="logo-mark"><svg viewBox="0 0 24 24"><path d="M4 3h16a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm2 3v12h2V6H6zm10 0v12h2V6h-2zM10 6v12h4V6h-4z"/></svg></span>
        <span class="logo-tx">映库<i>CINEBASE</i></span>
      </a>
      <nav class="nav">${TABS.map(t => `<a href="${t.h}" class="${t.k === active ? 'on' : ''}">${t.n}</a>`).join('')}</nav>
      <div class="thm">
        <button class="thm-btn" aria-label="切换背景色" title="切换背景色">
          <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 3v18"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" stroke="none" opacity=".55"/></svg>
        </button>
        <div class="thm-pop">
          <h6>背景色（自动记忆）</h6>
          ${THEMES.map(t => `<button class="thm-opt" data-k="${t.k}"><i style="background:${t.c}"></i>${t.n}<b>✓</b></button>`).join('')}
        </div>
      </div>
      <form class="sr" action="list.html" method="get">
        <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <input name="q" type="search" placeholder="搜索影片、演员、导演" autocomplete="off" aria-label="搜索">
        <span class="kbd">/</span>
      </form>
    </div>`;
    document.body.prepend(hd);

    // 主题切换交互
    const pop = hd.querySelector('.thm-pop');
    hd.querySelector('.thm-btn').onclick = e => { e.stopPropagation(); pop.classList.toggle('on'); };
    pop.onclick = e => {
      const b = e.target.closest('.thm-opt'); if (!b) return;
      setTheme(b.dataset.k); pop.classList.remove('on');
    };
    document.addEventListener('click', () => pop.classList.remove('on'));
    setTheme(themeNow());
    document.querySelectorAll('.thm-opt').forEach(b => b.classList.toggle('on', b.dataset.k === themeNow()));

    const ft = document.createElement('footer');
    ft.innerHTML = `<div class="wrap">
      <div class="ft">
        <div class="ft-l"><span class="logo-mark" style="width:26px;height:26px;border-radius:9px"><svg viewBox="0 0 24 24" style="width:14px;height:14px;fill:#fff"><path d="M4 3h16a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm2 3v12h2V6H6zm10 0v12h2V6h-2zM10 6v12h4V6h-4z"/></svg></span>
          <b style="color:var(--txt)">映库 CineBase</b></div>
        <div><a href="index.html">首页</a> · <a href="list.html?tab=movie">电影</a> · <a href="list.html?tab=tv">剧集</a> · <a href="list.html?tab=anime">动漫</a> · <a href="list.html">全部</a></div>
      </div>
      <p class="ft-note">
        本站为纯静态前端（部署于 GitHub Pages），自身不存储、不转码、不上传任何视频文件；所有片名、海报与播放地址均来自第三方公开采集接口，
        仅做索引与聚合展示，版权归原权利人所有。若你是权利人且不希望被收录，请联系仓库维护者删除。数据每 6 小时由 GitHub Actions 自动更新。
      </p>
    </div>`;
    document.body.appendChild(ft);

    const st = document.createElement('div');
    st.className = 'scrolltop'; st.innerHTML = '<svg viewBox="0 0 24 24"><path d="m6 15 6-6 6 6"/></svg>';
    st.onclick = () => scrollTo({ top: 0, behavior: 'smooth' });
    document.body.appendChild(st);

    // 页面滚动进度条
    const pg = document.createElement('div');
    pg.className = 'pgbar';
    document.body.appendChild(pg);
    const onScroll = () => {
      const h = document.documentElement;
      const max = h.scrollHeight - innerHeight;
      pg.style.width = max > 40 ? Math.min(100, scrollY / max * 100) + '%' : '0%';
      st.classList.toggle('on', scrollY > 700);
    };
    addEventListener('scroll', onScroll, { passive: true });
    addEventListener('resize', onScroll);
    onScroll();

    addEventListener('keydown', e => {
      if (e.key === '/' && !/input|textarea/i.test(document.activeElement.tagName)) {
        e.preventDefault(); const i = hd.querySelector('.sr input'); i && i.focus();
      }
    });
  }

  function match(it, q) {
    if (!q) return true;
    const s = q.toLowerCase();
    return (it.n || it.name || '').toLowerCase().includes(s)
      || (it.t || it.type || '').toLowerCase().includes(s)
      || (it.a || it.area || '') === q;
  }

  return { TABS, TNAME, esc, qs, ph, pic, load, index, item, card, norm, badgeOf, fixRemarks, realScore, skeleton, toast, chrome,
           LS, addHistory, isFav, toggleFav, saveProg, getProg, progPct, match, fmt,
           normSrc, qualOf, THEMES, themeNow, setTheme, themeBoot };
})();