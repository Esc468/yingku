/* ============ 首页 ============ */
(() => {
  CB.chrome('latest');

  const railCfg = [
    ['railLatest', 'latest', 14],
    ['railMovie', 'movie', 16],
    ['railTv', 'tv', 16],
    ['railAnime', 'anime', 16],
    ['railShow', 'show', 14],
    ['railDrama', 'drama', 14],
    ['railMv', 'mv', 14],
  ];

  // 同类型最多连出 cap 部，避免首页被单一题材（如短剧）洗版
  function mix(list, cap = 3) {
    const cnt = {}, out = [];
    for (const x of list) {
      const t = x.type || '-';
      if ((cnt[t] || 0) >= cap) continue;
      cnt[t] = (cnt[t] || 0) + 1;
      out.push(x);
    }
    return out;
  }

  const fill = (el, list, tab, n) => {
    if (!el) return;
    el.innerHTML = list.slice(0, n).map(it => CB.card({ ...it, _tab: tab })).join('')
      || '<p class="card-sub" style="padding:16px 0">暂无内容</p>';
  };

  /* ---------- Hero 轮播 ---------- */
  let heroItems = [], hi = 0, timer = null;

  function pickHero(list) {
    // 有简介 + 有海报的优先，并且类型混搭，取前 6
    const good = mix(list.filter(x => x.blurb && x.pic), 2).slice(0, 6);
    return good.length ? good : list.slice(0, 6);
  }

  function showHero(i) {
    const it = heroItems[i];
    if (!it) return;
    hi = i;
    const href = `play.html?id=${encodeURIComponent(it.id)}&tab=${it._tab}`;
    document.getElementById('heroImg').src = CB.pic(it) || CB.ph(it.name, 400, 600);
    document.getElementById('heroImg').alt = it.name;
    document.getElementById('heroPoster').href = href;
    document.getElementById('heroPlay').href = href;
    document.getElementById('heroTitle').textContent = it.name;
    document.getElementById('heroMore').href = `list.html?tab=${it._tab}&type=${encodeURIComponent(it.type || '')}`;

    const nm = CB.norm(it);
    const meta = [];
    if (it.type) meta.push(`<span class="chip">${CB.esc(it.type)}</span>`);
    if (nm.year) meta.push(`<span class="chip">${CB.esc(nm.year)}</span>`);
    if (nm.area) meta.push(`<span class="chip">${CB.esc(nm.area)}</span>`);
    if (it.remarks) meta.push(`<span class="chip hot">${CB.esc(it.remarks)}</span>`);
    if (parseFloat(it.score) > 0) meta.push(`<span class="chip hot">★ ${parseFloat(it.score).toFixed(1)}</span>`);
    if (it.director) meta.push(`<span class="chip">导演 ${CB.esc(it.director)}</span>`);
    document.getElementById('heroMeta').innerHTML = meta.join('');
    document.getElementById('heroBlurb').textContent = nm.blurb || '暂无简介';

    // 背景大图
    const bd = document.getElementById('heroBd');
    bd.innerHTML = `<div class="bg" style="background-image:url('${(CB.pic(it) || '').replace(/'/g, '%27')}')"></div>
                    <div class="bg on" style="background-image:url('${(CB.pic(it) || '').replace(/'/g, '%27')}')"></div>`;
    requestAnimationFrame(() => {
      const first = bd.firstElementChild;
      if (first) setTimeout(() => first.classList.add('on'), 30);
    });

    const dots = document.getElementById('heroDots');
    dots.innerHTML = heroItems.map((_, k) => `<b class="${k === i ? 'on' : ''}" data-i="${k}"></b>`).join('');
  }

  function loop() {
    clearInterval(timer);
    timer = setInterval(() => showHero((hi + 1) % heroItems.length), 7000);
  }

  document.getElementById('heroDots').addEventListener('click', e => {
    const b = e.target.closest('b');
    if (!b) return;
    showHero(+b.dataset.i); loop();
  });
  document.getElementById('hero').addEventListener('mouseenter', () => clearInterval(timer));
  document.getElementById('hero').addEventListener('mouseleave', loop);

  /* ---------- 继续观看 ---------- */
  function renderHis() {
    const his = CB.LS.get('his', []);
    const sec = document.getElementById('secHis');
    const rail = document.getElementById('railHis');
    if (!his.length) { sec.hidden = true; return; }
    sec.hidden = false;
    rail.innerHTML = his.slice(0, 12).map(h => {
      const ep = h.ep ? `<span class="badge" style="top:8px;right:8px;position:absolute">看到 ${CB.esc(h.ep)}</span>` : '';
      const href = `play.html?id=${encodeURIComponent(h.id)}&tab=${encodeURIComponent(h.tab || 'latest')}${h.ep ? '&auto=1' : ''}`;
      return `<article class="card" style="width:158px">
        <a class="card-pv" href="${href}">
          <img src="${CB.esc(h.pic || CB.ph(h.name))}" alt="${CB.esc(h.name)}" loading="lazy"
               onload="this.classList.add('ok')" onerror="this.onerror=null;this.src='${CB.ph(h.name)}';this.classList.add('ok')">
          ${ep}
          <div class="card-bd"><span class="card-play"><svg viewBox="0 0 24 24"><path d="M6 3.5v17a1 1 0 0 0 1.53.85l13-8.5a1 1 0 0 0 0-1.7l-13-8.5A1 1 0 0 0 6 3.5z"/></svg></span></div>
        </a>
        <h3 class="card-tt"><a href="${href}">${CB.esc(h.name)}</a></h3>
        <p class="card-sub">${CB.esc(h.type || '')}</p>
      </article>`;
    }).join('');
  }
  document.getElementById('clearHis').onclick = () => {
    if (!confirm('清空全部观看记录？')) return;
    CB.LS.set('his', []); renderHis(); CB.toast('已清空');
  };

  /* ---------- 加载 ---------- */
  (async () => {
    renderHis();
    try {
      const latest = await CB.load('latest');
      heroItems = pickHero(latest).map(it => ({ ...it, _tab: 'latest' }));
      if (heroItems.length) { showHero(0); loop(); }
      fill(document.getElementById('railLatest'), mix(latest, 3), 'latest', 16);

      const rank = latest.filter(x => x.pic).slice(0, 5);
      document.getElementById('heroRank').innerHTML = rank.map((x, i) => {
        const nm = CB.norm(x);
        const href = `play.html?id=${encodeURIComponent(x.id)}&tab=latest`;
        const sub = [x.type, nm.year, x.remarks].filter(Boolean).join(' · ');
        return `<a class="hr-i" href="${href}">
          <b class="hr-n">${i + 1}</b>
          <img src="${CB.esc(x.pic)}" alt="" loading="lazy" onerror="this.onerror=null;this.src='${CB.ph(x.name, 60, 90)}'">
          <span class="hr-t"><b>${CB.esc(x.name)}</b><span>${CB.esc(sub)}</span></span>
        </a>`;
      }).join('');
    } catch (e) {
      document.getElementById('heroTitle').textContent = '数据加载失败';
      document.getElementById('heroBlurb').textContent = '请检查 data/latest.json 是否已生成（本地可运行 python3 scripts/crawl.py）。';
    }

    for (const [id, tab, n] of railCfg.slice(1)) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.innerHTML = Array.from({ length: 6 }, () => '<div class="skel ld" style="width:158px"></div>').join('');
      CB.load(tab).then(list => fill(el, list, tab, n)).catch(() => { el.innerHTML = ''; });
    }
  })();
})();
