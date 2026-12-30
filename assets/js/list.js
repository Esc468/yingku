/* ============ 片库 / 搜索 / 筛选（翻页不迷路版） ============ */
(() => {
  const P = new URLSearchParams(location.search);
  const S = {
    tab: P.get('tab') || 'all',
    q: P.get('q') || '',
    type: P.get('type') || '',
    year: P.get('year') || '',
    area: P.get('area') || '',
    sort: P.get('sort') || 'new',
    page: Math.max(1, parseInt(P.get('page') || '1', 10) || 1),
  };
  const PER = 30;
  let raw = [], pagesTotal = 1;

  CB.chrome(S.tab === 'all' ? 'latest' : S.tab);

  const $ = s => document.querySelector(s);
  const tabName = k => (CB.TNAME[k] || '全部');

  /* ---------- 顶部 tab ---------- */
  const tabDefs = [{ k: 'all', n: '全部' }, ...CB.TABS.filter(t => t.k !== 'latest').map(t => ({ k: t.k, n: t.n })),
                   { k: 'fav', n: '我的收藏' }];
  $('#tabs').innerHTML = tabDefs.map(t =>
    `<a href="list.html?tab=${t.k}" class="${t.k === S.tab ? 'on' : ''}">${t.n}</a>`).join('');

  /* ---------- 数据 ---------- */
  async function loadData() {
    if (S.q) {
      const idx = await CB.index();
      raw = idx.map(x => ({ id: x.i, name: x.n, type: x.t, year: x.y, area: x.a, remarks: x.r, pic: x.p, _tab: x.k, score: '' }));
      const q = S.q.trim().toLowerCase();
      raw = raw.filter(x => `${x.name} ${x.type} ${x.area} ${x.year}`.toLowerCase().includes(q));
      raw.sort((a, b) => (b.name.toLowerCase() === q) - (a.name.toLowerCase() === q));
      return;
    }
    if (S.tab === 'fav') {
      raw = CB.LS.get('fav', []).map(x => ({ ...x, _tab: x.tab }));
      return;
    }
    if (S.tab === 'all') {
      const all = await Promise.all(CB.TABS.map(t => CB.load(t.k).then(l => l.map(x => ({ ...x, _tab: t.k }))).catch(() => [])));
      const map = new Map();
      all.flat().forEach(x => { if (!map.has(x.id)) map.set(x.id, x); });
      raw = [...map.values()];
      return;
    }
    raw = (await CB.load(S.tab)).map(x => ({ ...x, _tab: S.tab }));
  }

  /* ---------- 筛选项 ---------- */
  function counts(field) {
    const m = new Map();
    raw.forEach(x => {
      let v = x[field];
      if (!v) return;
      if (field === 'year') { if (!/^\d{4}$/.test(String(v).trim())) return; v = String(v).trim(); }
      if (field === 'area') { v = String(v).split(/[,，、/|]/)[0].trim(); if (!v || v.length > 8) return; }
      m.set(v, (m.get(v) || 0) + 1);
    });
    return m;
  }

  function buildFilters() {
    if (S.q || S.tab === 'fav') {
      $('#filters').hidden = true; $('#foldBtn').style.display = 'none'; $('#sorts').style.display = 'none'; return;
    }
    const t = counts('type'), y = counts('year'), a = counts('area');
    const mk = (m, cur, key, limit) => {
      const arr = [...m.entries()].sort((p, q) => q[1] - p[1]).slice(0, limit).map(e => e[0]);
      if (cur && !arr.includes(cur)) arr.unshift(cur);
      const url = v => {
        const n = new URLSearchParams(location.search);
        n.delete('page');
        v ? n.set(key, v) : n.delete(key);
        return 'list.html?' + n.toString();
      };
      return `<a href="${url('')}" class="${!cur ? 'on' : ''}">全部</a>` +
        arr.map(v => `<a href="${url(v)}" class="${cur === v ? 'on' : ''}">${CB.esc(v)}</a>`).join('');
    };
    $('#fType').querySelector('.opts').innerHTML = mk(t, S.type, 'type', 18);
    $('#fYear').querySelector('.opts').innerHTML = mk(y, S.year, 'year', 12);
    $('#fArea').querySelector('.opts').innerHTML = mk(a, S.area, 'area', 14);
    $('#filters').hidden = false;
    // 手机端默认收起（已有筛选条件时自动展开）
    if (innerWidth <= 760) {
      $('#filters').classList.toggle('open', !!(S.type || S.year || S.area));
      $('#foldBtn').textContent = $('#filters').classList.contains('open') ? '收起筛选 ▴' : '筛选条件 ▾';
    }
    $('#foldBtn').onclick = () => {
      const open = $('#filters').classList.toggle('open');
      $('#foldBtn').textContent = open ? '收起筛选 ▴' : '筛选条件 ▾';
    };
    $('#sorts').querySelectorAll('a').forEach(a => {
      const n = new URLSearchParams(location.search); n.set('sort', a.dataset.sort); n.delete('page');
      a.href = 'list.html?' + n.toString();
      a.classList.toggle('on', S.sort === a.dataset.sort);
    });
  }

  /* ---------- 过滤 / 排序 / 分页 ---------- */
  function apply() {
    let list = raw.slice();
    if (S.type) list = list.filter(x => x.type === S.type);
    if (S.year) list = list.filter(x => String(x.year || '').trim() === S.year);
    if (S.area) list = list.filter(x => String(x.area || '').split(/[,，、/|]/)[0].trim() === S.area);
    if (S.sort === 'score') list.sort((a, b) => (parseFloat(b.score) || 0) - (parseFloat(a.score) || 0));
    else if (S.sort === 'name') list.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'zh'));
    else list.sort((a, b) => String(b.time || b.id || '').localeCompare(String(a.time || a.id || '')));
    return list;
  }

  function render() {
    const list = apply();
    const total = list.length;
    const pages = Math.max(1, Math.ceil(total / PER));
    pagesTotal = pages;
    S.page = Math.min(S.page, pages);
    const slice = list.slice((S.page - 1) * PER, S.page * PER);

    $('#pageT').innerHTML = S.q
      ? `「<em>${CB.esc(S.q)}</em>」的搜索结果`
      : (S.tab === 'fav' ? '我的<em>收藏</em>' : (S.tab === 'all' ? '全部<em>片库</em>' : `${tabName(S.tab)}<em>片库</em>`));
    $('#pageCount').textContent = `${total} 部`;

    if (!slice.length) {
      $('#grid').innerHTML = `<div class="empty" style="grid-column:1/-1">
        <h3>${S.q ? '没有找到相关影片' : (S.tab === 'fav' ? '还没有收藏' : '这个筛选下暂无内容')}</h3>
        <p>${S.q ? '换个关键词试试，比如片名的一部分、演员名字或「动作」' : '点开任意影片，在播放页点「收藏」即可加入'}</p>
        <p style="margin-top:16px"><a class="btn btn-ghost" href="list.html?tab=latest">去逛逛最新上线</a></p></div>`;
      $('#pager').innerHTML = '';
      $('#floatPager').classList.remove('on');
      return;
    }

    $('#grid').innerHTML = slice.map(it => CB.card(it)).join('');
    renderPager(pages, total);
    renderFloatPager();
  }

  const pageUrl = p => {
    const n = new URLSearchParams(location.search); n.set('page', p);
    return 'list.html?' + n.toString();
  };

  function renderPager(pages, total) {
    if (pages <= 1) { $('#pager').innerHTML = ''; return; }
    const cur = S.page, out = [];
    out.push(`<a class="${cur === 1 ? 'dis' : ''}" href="${pageUrl(Math.max(1, cur - 1))}">上一页</a>`);
    const set = new Set([1, pages, cur, cur - 1, cur + 1, cur - 2, cur + 2]);
    const arr = [...set].filter(p => p >= 1 && p <= pages).sort((a, b) => a - b);
    let prev = 0;
    for (const p of arr) {
      if (p - prev > 1) out.push('<span style="color:var(--txt-3)">…</span>');
      out.push(p === cur ? `<b>${p}</b>` : `<a href="${pageUrl(p)}">${p}</a>`);
      prev = p;
    }
    out.push(`<a class="${cur === pages ? 'dis' : ''}" href="${pageUrl(Math.min(pages, cur + 1))}">下一页</a>`);
    out.push(`<span class="jump">共 ${pages} 页 · 跳至 <input id="pgJump" type="number" min="1" max="${pages}" value="${cur}"> 页</span>`);
    $('#pager').innerHTML = out.join('');
    const j = $('#pgJump');
    j.onkeydown = e => {
      if (e.key !== 'Enter') return;
      const p = Math.max(1, Math.min(pages, parseInt(j.value, 10) || 1));
      location.href = pageUrl(p);
    };
  }

  /* ---------- 底部悬浮翻页：不用先滚到底 ---------- */
  function renderFloatPager() {
    const fp = $('#floatPager');
    if (pagesTotal <= 1) { fp.classList.remove('on'); return; }
    const cur = S.page, pages = pagesTotal;
    fp.innerHTML = `
      <a class="${cur === 1 ? 'dis' : ''}" href="${pageUrl(Math.max(1, cur - 1))}">上一页</a>
      <span class="fp-cur">${cur} / ${pages}</span>
      <a class="${cur === pages ? 'dis' : ''}" href="${pageUrl(Math.min(pages, cur + 1))}">下一页</a>`;
  }

  addEventListener('scroll', () => {
    const fp = $('#floatPager');
    if (pagesTotal <= 1) return;
    const pagerTop = $('#pager').getBoundingClientRect().top + scrollY;
    const show = scrollY > 700 && scrollY + innerHeight < pagerTop + 60;
    fp.classList.toggle('on', show);
  }, { passive: true });

  /* ---------- 启动 ---------- */
  (async () => {
    $('#grid').innerHTML = CB.skeleton(18);
    try {
      await loadData();
    } catch (e) {
      $('#grid').innerHTML = `<div class="empty" style="grid-column:1/-1"><h3>数据未就绪</h3><p>${CB.esc(e.message)}</p></div>`;
      return;
    }
    buildFilters();
    render();
    // 翻到第 2 页以后，把视线拉回列表开头（不是整页最顶）
    if (S.page > 1) {
      requestAnimationFrame(() => {
        const y = $('#listTop').getBoundingClientRect().top + scrollY - 74;
        scrollTo({ top: Math.max(0, y), behavior: 'auto' });
      });
    }
  })();
})();