/* ============ 播放页 ============ */
(() => {
  const id = CB.qs('id');
  const tabHint = CB.qs('tab') || 'latest';
  const auto = CB.qs('auto') === '1';
  const epParam = CB.qs('ep');

  const $ = s => document.querySelector(s);
  const v = $('#v');
  let item = null, si = 0, ei = 0, hls = null, saveTick = 0;
  let usingProxy = false, triedProxy = false, failedSrc = new Set();

  CB.chrome(tabHint);

  /* ---------- 代理（实验）：把每次请求转发到自配的 CORS 代理 ---------- */
  const getProxy = () => (CB.LS.get('proxy', '') || '').trim();
  const proxify = u => { const p = getProxy(); return p ? p + encodeURIComponent(u) : u; };

  function makeLoader(proxy) {
    const Base = Hls.DefaultConfig.loader;
    return class extends Base {
      load(ctx, cfg, cb) {
        if (/^https?:\/\//.test(ctx.url) && !ctx.url.startsWith(proxy)) {
          ctx.url = proxy + encodeURIComponent(ctx.url);
        }
        super.load(ctx, cfg, cb);
      }
    };
  }

  /* ---------- 播放器 ---------- */
  function destroy() {
    if (hls) { try { hls.destroy(); } catch (e) {} hls = null; }
    v.removeAttribute('src');
    try { v.load(); } catch (e) {}
  }

  function showErr(msg, url, tip) {
    destroy();
    $('#err').classList.add('on');
    $('#errT').textContent = msg || '播放失败';
    $('#errP').textContent = tip || '该视频源可能已失效，或所在 CDN 未开启跨域（CORS），浏览器不会加载该资源。可以换线路、复制地址到 VLC 打开，或配置代理后重试。';
    $('#errU').textContent = url || '';
  }
  const hideErr = () => $('#err').classList.remove('on');

  function play(url, resumeAt) {
    destroy(); hideErr();
    if (!url) { showErr('没有可用的播放地址', ''); return; }
    const target = usingProxy ? proxify(url) : url;
    const isM3u8 = /\.m3u8(\?|$)/i.test(url);

    if (!isM3u8) {
      v.src = target; v.load();
      if (resumeAt > 3) v.addEventListener('loadedmetadata', () => { v.currentTime = resumeAt; }, { once: true });
      return;
    }

    if (window.Hls && Hls.isSupported()) {
      const cfg = {
        maxBufferLength: 30, maxMaxBufferLength: 90, enableWorker: true,
        manifestLoadingTimeOut: 12000, manifestLoadingMaxRetry: 1,
        fragLoadingTimeOut: 30000,
      };
      if (usingProxy && getProxy()) cfg.loader = makeLoader(getProxy());
      hls = new Hls(cfg);
      hls.loadSource(target);
      hls.attachMedia(v);
      hls.on(Hls.Events.MANIFEST_PARSED, () => { if (resumeAt > 3) v.currentTime = resumeAt; });
      hls.on(Hls.Events.ERROR, (_e, d) => {
        if (!d.fatal) return;
        if (d.type === Hls.ErrorTypes.MEDIA_ERROR) { hls.recoverMediaError(); return; }
        onFail(url);
      });
    } else if (v.canPlayType('application/vnd.apple.mpegurl')) {
      v.src = target;
      v.addEventListener('loadedmetadata', () => { if (resumeAt > 3) v.currentTime = resumeAt; }, { once: true });
    } else {
      showErr('当前浏览器不支持播放 HLS 视频', url,
        '可以点「新窗口打开」用系统播放器（VLC / PotPlayer）直接播放，或换用最新版 Chrome / Edge / Safari。');
    }
  }

  /* ---------- 失败链路：换线路 → 试代理 → 报错 ---------- */
  let failing = false;
  function onFail(url) {
    if (failing) return;
    failing = true;
    const urls = epList();
    const cur = (urls[ei] || {}).u || url;

    if (item && item.src.length > 1) {
      for (let k = 1; k <= item.src.length; k++) {
        const n = (si + k) % item.src.length;
        if (failedSrc.has(n)) continue;
        failedSrc.add(si);
        si = n; ei = 0;
        renderEps();
        CB.toast(`线路 ${n + 1} 失败，已自动切换`);
        failing = false;
        go(0, false, true);
        return;
      }
    }
    if (!triedProxy && getProxy()) {
      triedProxy = true; usingProxy = true;
      CB.toast('尝试通过代理播放…');
      failing = false;
      go(ei, false, true);
      return;
    }
    failing = false;
    showErr('视频源无法直接播放', cur);
  }

  /* ---------- 剧集 ---------- */
  function epList() { return (item.src[si] && item.src[si].urls) || []; }

  function renderEps() {
    const urls = epList();
    const bar = $('#srcBar'), eps = $('#eps');
    if (item.src.length > 1) {
      bar.innerHTML = item.src.map((s, i) => {
        const lab = (s.from_ ? '备用·' : '') + s.from;
        return `<button data-i="${i}" class="${i === si ? 'on' : ''}">线路 ${i + 1}（${CB.esc(lab)}）</button>`;
      }).join('');
      bar.style.display = '';
    } else { bar.innerHTML = ''; bar.style.display = 'none'; }

    if (urls.length <= 1) {
      eps.innerHTML = urls.length === 1
        ? '<p class="card-sub" style="grid-column:1/-1">单片正片，点击播放器开始观看</p>' : '';
      return;
    }
    eps.innerHTML = urls.map((x, i) =>
      `<button data-i="${i}" class="${i === ei ? 'on' : ''}" title="${CB.esc(x.n)}">${CB.esc(x.n)}</button>`).join('');
    eps.querySelectorAll('button').forEach(b => b.onclick = () => go(+b.dataset.i));
  }

  function go(i, _k, keepMode) {
    const urls = epList();
    if (!urls.length) return;
    ei = Math.max(0, Math.min(urls.length - 1, i));
    if (!keepMode) { triedProxy = false; usingProxy = false; }
    const x = urls[ei];
    const prog = CB.getProg(item.id);
    const resume = prog && prog.ep === x.n ? prog.t : 0;
    play(x.u, resume);
    renderEps();
    $('#errU').textContent = x.u;
    CB.saveProg(item.id, x.n, 0);
    document.title = `${item.name}${urls.length > 1 ? ' ' + x.n : ''} · 映库 CineBase`;
    if (auto) { try { v.play().catch(() => {}); } catch (e) {} }
  }

  /* ---------- 详情渲染 ---------- */
  function renderItem() {
    document.title = `${item.name} · 映库 CineBase`;
    $('#t').textContent = item.name;
    const nm = CB.norm(item);
    $('#blurb').textContent = nm.blurb || '暂无简介。';
    v.poster = CB.pic(item) || '';

    const meta = [];
    if (item.type) meta.push(`<span class="chip">${CB.esc(item.type)}</span>`);
    if (nm.year) meta.push(`<span class="chip">${CB.esc(nm.year)}</span>`);
    if (nm.area) meta.push(`<span class="chip">${CB.esc(nm.area)}</span>`);
    if (item.lang) meta.push(`<span class="chip">${CB.esc(item.lang)}</span>`);
    if (item.remarks) meta.push(`<span class="chip hot">${CB.esc(item.remarks)}</span>`);
    const sv = CB.realScore(item.score);
    if (sv) meta.push(`<span class="chip hot">★ ${sv.toFixed(1)}</span>`);
    $('#meta').innerHTML = meta.join('');

    const kv = (k, val) => val ? `<div class="kv"><span>${k}</span><b>${CB.esc(val)}</b></div>` : '';
    $('#info').innerHTML = kv('导演', item.director) + kv('主演', item.actor) +
      kv('更新', item.time) + kv('线路', item.src.map(s => s.from).join(' / '));

    const updFav = () => {
      const on = CB.isFav(item.id);
      $('#btnFav').textContent = on ? '★ 已收藏' : '收藏';
      $('#btnFav').classList.toggle('btn-ghost', on);
      $('#btnFav').classList.toggle('btn-main', !on);
    };
    $('#btnFav').onclick = () => { const on = CB.toggleFav(item); updFav(); CB.toast(on ? '已加入收藏' : '已取消收藏'); };
    updFav();

    $('#btnShare').onclick = async () => {
      try { await navigator.clipboard.writeText(location.href); CB.toast('链接已复制'); }
      catch (e) { prompt('手动复制本页链接：', location.href); }
    };
    $('#btnPrev').onclick = () => go(ei - 1);
    $('#btnNext').onclick = () => go(ei + 1);

    $('#srcBar').onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      si = +b.dataset.i; ei = 0; failedSrc.clear(); triedProxy = false; usingProxy = false;
      renderEps(); go(0);
    };

    $('#errOpen').onclick = () => {
      const u = $('#errU').textContent || (epList()[ei] || {}).u;
      if (u) window.open(u, '_blank');
    };
    $('#errCopy').onclick = async () => {
      const u = $('#errU').textContent || (epList()[ei] || {}).u;
      try { await navigator.clipboard.writeText(u); CB.toast('地址已复制，可粘贴到 VLC / PotPlayer 打开'); } catch (e) {}
    };
    $('#errNext').onclick = () => {
      if (item.src.length > 1) {
        si = (si + 1) % item.src.length; ei = 0; failedSrc.clear(); triedProxy = false; usingProxy = false;
        renderEps(); go(0);
      } else if (epList().length > 1) go(ei + 1);
      else CB.toast('该片只有一个线路');
    };
    $('#errProxy').onclick = () => {
      const val = prompt('CORS 代理前缀（拼在视频地址前面，实验性功能）：\n例：https://corsproxy.io/?url= ', getProxy());
      if (val === null) return;
      CB.LS.set('proxy', val.trim());
      triedProxy = false; usingProxy = false;
      CB.toast(val.trim() ? '代理已保存，正在重试…' : '已清空代理');
      go(ei);
    };

    const relMore = $('#relMore');
    relMore.href = `list.html?tab=${item._tab}${item.type ? '&type=' + encodeURIComponent(item.type) : ''}`;
    CB.load(item._tab).then(list => {
      const same = list.filter(x => String(x.id) !== String(item.id) && x.type === item.type).slice(0, 14);
      const fill = same.length ? same : list.filter(x => String(x.id) !== String(item.id)).slice(0, 14);
      $('#rel').innerHTML = fill.map(x => CB.card({ ...x, _tab: item._tab })).join('');
    }).catch(() => {});
  }

  /* ---------- 进度 / 自动连播 ---------- */
  v.addEventListener('timeupdate', () => {
    if (!item || !v.duration || !isFinite(v.duration)) return;
    const now = Date.now();
    if (now - saveTick < 5000) return;
    saveTick = now;
    const urls = epList();
    if (urls[ei]) CB.saveProg(item.id, urls[ei].n, Math.floor(v.currentTime));
  });
  v.addEventListener('ended', () => {
    if (epList().length > ei + 1) { go(ei + 1); CB.toast('自动播放下一集'); }
  });
  v.addEventListener('playing', () => {
    failedSrc.clear();
    if (item) CB.addHistory(item, { tab: item._tab, ep: (epList()[ei] || {}).n || '' });
  });
  v.addEventListener('error', () => {
    const u = (epList()[ei] || {}).u;
    if (!u) return;
    if (v.error && v.error.code === 4) showErr('视频加载失败（格式不支持）', u);
    else onFail(u);
  });

  addEventListener('keydown', e => {
    if (/input|textarea/i.test(document.activeElement.tagName)) return;
    if (e.code === 'Space' && e.target !== v) { e.preventDefault(); v.paused ? v.play() : v.pause(); }
    if (e.key === 'f') { document.fullscreenElement ? document.exitFullscreen() : v.requestFullscreen?.(); }
    if (e.key === 'ArrowRight' && e.shiftKey) go(ei + 1);
    if (e.key === 'ArrowLeft' && e.shiftKey) go(ei - 1);
  });

  /* ---------- 启动 ---------- */
  (async () => {
    if (!id) { $('#t').textContent = '缺少影片参数'; return; }
    try {
      item = await CB.item(id, tabHint);
    } catch (e) {
      $('#t').textContent = '数据加载失败'; $('#blurb').textContent = e.message; return;
    }
    if (!item) {
      $('#t').textContent = '影片不存在或已下架';
      $('#blurb').textContent = '这条数据可能已从数据源移除，可以去片库看看其它内容。';
      $('#srcWrap').style.display = 'none';
      return;
    }
    item._tab = item._tab || tabHint;
    renderItem();

    const urls = epList();
    const prog = CB.getProg(item.id);
    if (epParam) ei = +epParam || 0;
    else if (prog) { const k = urls.findIndex(x => x.n === prog.ep); if (k > -1) ei = k; }
    renderEps();

    if (urls.length) {
      play(urls[ei].u, auto && prog ? prog.t : 0);
      $('#errU').textContent = urls[ei].u;
      if (urls.length > 1) document.title = `${item.name} ${urls[ei].n} · 映库 CineBase`;
      if (auto) { try { await v.play(); } catch (e) {} }
    } else {
      showErr('该影片没有可用播放地址', '');
    }
  })();
})();
