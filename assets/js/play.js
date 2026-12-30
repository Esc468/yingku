/* ============ 播放页 · 多线路 / 画质 / 自绘控制条 ============ */
(() => {
  const id = CB.qs('id');
  const tabHint = CB.qs('tab') || 'latest';
  const autoPlay = CB.qs('auto') === '1';
  const epParam = CB.qs('ep');

  const $ = s => document.querySelector(s);
  const v = $('#v'), stage = $('#stage');

  const st = {
    item: null, srcs: [], si: 0, ei: 0, hls: null,
    usingProxy: false, triedProxy: false, failedSrc: new Set(),
    dur: 0, resTxt: '', hideTimer: 0, dragging: false,
  };

  CB.chrome(tabHint);

  /* ================= 播放源 ================= */
  const srcs = () => st.srcs;
  const epList = () => (srcs()[st.si] && srcs()[st.si].urls) || [];
  const curEp = () => epList()[st.ei] || null;

  function rebuildSrcs() {
    st.srcs = CB.normSrc(st.item);
    if (st.si >= st.srcs.length) st.si = Math.max(0, st.srcs.length - 1);
  }

  /* ================= 代理 ================= */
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

  /* ================= 播放器内核 ================= */
  function destroyHls() {
    if (st.hls) { try { st.hls.destroy(); } catch (e) {} st.hls = null; }
    try { v.removeAttribute('src'); v.load(); } catch (e) {}
  }

  function showErr(msg, url, tip) {
    destroyHls();
    $('#err').classList.add('on');
    $('#errT').textContent = msg || '播放失败';
    $('#errP').textContent = tip || '该视频源可能已失效，或所在 CDN 未开启跨域（CORS），浏览器不会加载该资源。可以换线路、复制地址到 VLC 打开，或配置代理后重试。';
    $('#errU').textContent = url || '';
    const ir = $('#infoRes');
    if (ir) ir.textContent = st.resTxt ? st.resTxt + '（已断）' : '读取失败';
    $('#qLab').textContent = '—';
  }
  const hideErr = () => $('#err').classList.remove('on');

  function play(url, resumeAt) {
    destroyHls(); hideErr(); st.parsed = false;
    if (!url) { showErr('没有可用的播放地址', ''); return; }
    const target = st.usingProxy ? proxify(url) : url;
    const isM3u8 = /\.m3u8(\?|$)/i.test(url);
    $('#errU').textContent = url;

    if (!isM3u8) {
      v.src = target; v.load(); applyQualityNative();
      if (resumeAt > 3) v.addEventListener('loadedmetadata', () => { v.currentTime = resumeAt; }, { once: true });
      return;
    }

    if (window.Hls && Hls.isSupported()) {
      const cfg = {
        maxBufferLength: 30, maxMaxBufferLength: 90, enableWorker: true,
        manifestLoadingTimeOut: 12000, manifestLoadingMaxRetry: 1,
        fragLoadingTimeOut: 30000,
        capLevelToPlayerSize: false,
        startLevel: -1,
      };
      if (st.usingProxy && getProxy()) cfg.loader = makeLoader(getProxy());
      st.hls = new Hls(cfg);
      st.hls.loadSource(target);
      st.hls.attachMedia(v);
      st.hls.on(Hls.Events.MANIFEST_PARSED, () => {
        st.parsed = true;
        buildQualMenu();
        applyQuality();
        if (resumeAt > 3) v.currentTime = resumeAt;
      });
      st.hls.on(Hls.Events.LEVEL_SWITCHED, () => { syncRes(); markQual(); });
      st.hls.on(Hls.Events.ERROR, (_e, d) => {
        if (!d.fatal) return;
        if (d.type === Hls.ErrorTypes.MEDIA_ERROR) { st.hls.recoverMediaError(); return; }
        onFail(url);
      });
      // 未拿到清单前也先给一个可读的菜单
      buildQualMenu();
    } else if (v.canPlayType('application/vnd.apple.mpegurl')) {
      v.src = target;
      v.addEventListener('loadedmetadata', () => { if (resumeAt > 3) v.currentTime = resumeAt; syncRes(); }, { once: true });
      buildQualMenu();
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
    const cur = (curEp() || {}).u || url;
    const n = srcs().length;
    if (n > 1) {
      st.failedSrc.add(st.si);
      const bad = st.si + 1;
      for (let k = 1; k <= n; k++) {
        const nx = (st.si + k) % n;
        if (st.failedSrc.has(nx)) continue;
        st.si = nx; st.ei = 0;
        renderSrcBar(); renderEps();
        CB.toast(`线路 ${bad} 失败，已自动切到线路 ${st.si + 1}`);
        failing = false;
        go(0, true);
        return;
      }
    }
    if (!st.triedProxy && getProxy()) {
      st.triedProxy = true; st.usingProxy = true;
      CB.toast('尝试通过代理播放…');
      failing = false;
      go(st.ei, true);
      return;
    }
    failing = false;
    showErr('视频源无法直接播放', cur);
  }

  /* ================= 画质 ================= */
  const qPref = () => CB.LS.get('q', 'auto');
  function levels() {
    if (st.hls && st.hls.levels && st.hls.levels.length) {
      return st.hls.levels.map((l, i) => ({ i, height: l.height || 0, bitrate: l.bitrate || 0 }));
    }
    return [];
  }
  function buildQualMenu() {
    const ls = levels();
    const box = $('#mQual');
    if (!ls.length) {
      box.innerHTML = `<span class="hd">${st.parsed ? '该源为单码率，无法切档' : '正在解析清单…'}</span>
        <button data-q="auto" class="on">自动（源分辨率）</button>
        <span class="hd">要更高清晰度 → 点「+ 添加我的源」</span>`;
      box.querySelectorAll('button').forEach(b => b.onclick = () => closeMenus());
      $('#qLab').textContent = st.parsed ? '源' : '自动';
      return;
    }
    box.innerHTML = `<span class="hd">清晰度（本线路可选 ${ls.length} 档）</span>
      <button data-q="auto">自动 <b>按网速</b></button>
      <button data-q="max">最高 <b>${ls[ls.length - 1].height ? ls[ls.length - 1].height + 'P' : ''}</b></button>` +
      ls.slice().reverse().map(l => `<button data-q="${l.height || l.i}">${l.height ? l.height + 'P' : '档 ' + (l.i + 1)}
        <b>${l.bitrate ? (l.bitrate / 1000000).toFixed(1) + 'M' : ''}</b></button>`).join('');
    box.querySelectorAll('button').forEach(b => b.onclick = () => {
      CB.LS.set('q', b.dataset.q);
      applyQuality(); markQual(); closeMenus();
    });
    markQual();
  }
  function applyQuality() {
    if (!st.hls) return;
    const ls = levels();
    if (!ls.length) return;
    const p = qPref();
    if (p === 'auto') st.hls.currentLevel = -1;
    else if (p === 'max') st.hls.currentLevel = ls.length - 1;
    else {
      const h = parseInt(p, 10) || 0;
      let best = 0, diff = 1e9;
      ls.forEach(l => { const d = Math.abs((l.height || 0) - h); if (d < diff) { diff = d; best = l.i; } });
      st.hls.currentLevel = best;
    }
  }
  function applyQualityNative() {}
  function markQual() {
    const p = qPref();
    $('#mQual').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.q === String(p)));
  }
  function syncRes() {
    const h = v.videoHeight || 0, w = v.videoWidth || 0;
    if (h) {
      st.resTxt = `${w}×${h}`;
      $('#qLab').textContent = h >= 1080 ? '1080P' : (h >= 720 ? '720P' : h + 'P');
      const el = $('#infoRes');
      if (el) el.textContent = st.resTxt;
    }
  }
  v.addEventListener('resize', syncRes);
  v.addEventListener('loadedmetadata', syncRes);

  /* ================= 控制条 ================= */
  const pbar = $('#pbar'), pcur = $('#pcur'), pbuf = $('#pbuf'), pknob = $('#pknob'), ptip = $('#ptip');

  function setBar() {
    const d = v.duration || 0;
    const r = d ? v.currentTime / d : 0;
    pcur.style.width = (r * 100).toFixed(2) + '%';
    pknob.style.left = (r * 100).toFixed(2) + '%';
    $('#tCur').textContent = CB.fmt(v.currentTime);
    $('#tDur').textContent = d ? CB.fmt(d) : '0:00';
    try {
      if (v.buffered.length) {
        let b = 0;
        for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= v.currentTime) b = v.buffered.end(i);
        pbuf.style.width = d ? (b / d * 100).toFixed(2) + '%' : '0';
      }
    } catch (e) {}
    // 迷你条
    $('#mbCur').style.width = (r * 100).toFixed(2) + '%';
    $('#mbTime').textContent = CB.fmt(v.currentTime);
  }
  const ratioAt = e => {
    const r = pbar.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  };
  pbar.addEventListener('pointerdown', e => {
    if (!v.duration) return;
    st.dragging = true; pbar.classList.add('drag'); pbar.setPointerCapture(e.pointerId);
    v.currentTime = ratioAt(e) * v.duration; setBar();
  });
  pbar.addEventListener('pointermove', e => {
    const r = pbar.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    ptip.style.left = (x * 100) + '%';
    ptip.textContent = CB.fmt(x * (v.duration || 0));
    if (st.dragging) { v.currentTime = x * v.duration; setBar(); }
  });
  pbar.addEventListener('pointerup', e => {
    st.dragging = false; pbar.classList.remove('drag');
    try { pbar.releasePointerCapture(e.pointerId); } catch (err) {}
  });

  const icPlay = $('#icPlay'), icMb = $('#mbIc');
  const ICON_PLAY = 'M6 3.5v17a1 1 0 0 0 1.53.85l13-8.5a1 1 0 0 0 0-1.7l-13-8.5A1 1 0 0 0 6 3.5z';
  const ICON_PAUSE = 'M7 4h3.4v16H7zM13.6 4H17v16h-3.4z';
  function syncPlayIcon() {
    const path = v.paused ? ICON_PLAY : ICON_PAUSE;
    icPlay.innerHTML = `<path d="${path}"/>`;
    icMb.innerHTML = `<path d="${path}"/>`;
    stage.classList.toggle('paused', v.paused);
  }
  const toggle = () => { if (v.paused) v.play().catch(() => {}); else v.pause(); };
  $('#bPlay').onclick = toggle;
  $('#bigPlay').onclick = toggle;
  $('#mbPlay').onclick = toggle;
  const bPrevEp = $('#bPrevEp');
  if (bPrevEp) bPrevEp.onclick = () => go(st.ei - 1);
  const bNextEp = $('#bNextEp');
  if (bNextEp) bNextEp.onclick = () => go(st.ei + 1);

  // 音量
  const vvol = $('#vvol');
  const volPref = () => { const x = CB.LS.get('vol', 1); return typeof x === 'number' ? x : 1; };
  v.volume = volPref();
  vvol.value = v.volume;
  vvol.oninput = () => { v.volume = +vvol.value; v.muted = v.volume === 0; CB.LS.set('vol', v.volume); syncVolIcon(); };
  $('#bMute').onclick = () => { v.muted = !v.muted; syncVolIcon(); };
  function syncVolIcon() {
    $('#icVol').innerHTML = v.muted || v.volume === 0
      ? '<path d="M4 9h3l4-4v14l-4-4H4z"/><path d="m15 9 5 6M20 9l-5 6" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>'
      : '<path d="M4 9h3l4-4v14l-4-4H4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>';
  }
  syncVolIcon();

  // 倍速
  const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
  const speedPref = () => { const x = CB.LS.get('rate', 1); return SPEEDS.includes(+x) ? +x : 1; };
  $('#mSpeed').innerHTML = `<span class="hd">播放速度</span>` + SPEEDS.map(s =>
    `<button data-s="${s}" class="${s === speedPref() ? 'on' : ''}">${s.toFixed(2).replace(/0$/, '')}× ${s === 1 ? '<b>正常</b>' : ''}</button>`).join('');
  $('#mSpeed').querySelectorAll('button').forEach(b => b.onclick = () => {
    v.playbackRate = +b.dataset.s;
    CB.LS.set('rate', v.playbackRate);
    $('#sLab').textContent = v.playbackRate.toFixed(1);
    $('#mSpeed').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    closeMenus();
  });
  v.playbackRate = speedPref();
  $('#sLab').textContent = v.playbackRate.toFixed(1);

  // 画中画 / 全屏
  $('#bPip').onclick = async () => {
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await v.requestPictureInPicture();
    } catch (e) { CB.toast('该浏览器不支持画中画'); }
  };
  /* ---------- 全屏：统一覆盖层铺满视口 + 顺手请求原生全屏（Android 可隐去浏览器栏） ---------- */
  const FS_IN = 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5';
  const FS_OUT = 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5';
  const nativeFs = () => !!(document.fullscreenElement || document.webkitFullscreenElement || document.msFullscreenElement);
  const isFs = () => stage.classList.contains('is-fs');

  function paintFs() {
    const on = isFs();
    const ic = $('#icFs');
    if (ic) ic.innerHTML = `<path d="${on ? FS_OUT : FS_IN}"/>`;
    const bf = $('#bFull');
    if (bf) bf.title = on ? '退出全屏（F / Esc）' : '全屏（F）';
    document.body.classList.toggle('fs-lock', on);
  }
  // 全屏时控制条 3 秒自动淡出；暂停时保持常显
  function pokeCtl(force) {
    stage.classList.remove('idle');
    if (force) stage.classList.add('show');
    clearTimeout(st.hideTimer);
    st.hideTimer = setTimeout(() => {
      if (isFs() && !v.paused) { stage.classList.add('idle'); }
      stage.classList.remove('show');
    }, 3000);
  }
  function showCtl() { stage.classList.remove('idle'); stage.classList.add('show'); pokeCtl(true); }
  function hideCtl() { if (!isFs()) return; stage.classList.remove('show'); stage.classList.add('idle'); }

  function enterFs() {
    if (isFs()) return;
    stage.classList.add('is-fs');
    stage.classList.remove('idle');
    paintFs();
    showCtl();
    if (!nativeFs()) {
      const fn = stage.requestFullscreen || stage.webkitRequestFullscreen || stage.mozRequestFullScreen || stage.msRequestFullscreen;
      if (fn) {
        try { const r = fn.call(stage, { navigationUI: 'hide' }); if (r && r.catch) r.catch(() => {}); } catch (e) {}
      } else {
        try {
          if (!localStorage.getItem('cb_fs_tip')) {
            localStorage.setItem('cb_fs_tip', '1');
            CB.toast('已铺满屏幕；想连地址栏一起藏掉：Safari 分享 → 添加到主屏幕');
          }
        } catch (e) {}
      }
    }
  }
  function exitFs() {
    stage.classList.remove('is-fs', 'idle', 'show');
    paintFs();
    if (nativeFs()) {
      const ex = document.exitFullscreen || document.webkitExitFullscreen || document.msExitFullscreen;
      try { ex && ex.call(document); } catch (e) {}
    }
    if (v.webkitDisplayingFullscreen) { try { v.webkitExitFullscreen(); } catch (e) {} }
    pokeCtl();
  }
  function toggleFs() { isFs() ? exitFs() : enterFs(); }

  $('#bFull').onclick = toggleFs;
  ['fullscreenchange', 'webkitfullscreenchange'].forEach(t =>
    document.addEventListener(t, () => { paintFs(); pokeCtl(); }));
  v.addEventListener('webkitbeginfullscreen', paintFs);
  v.addEventListener('webkitendfullscreen', () => setTimeout(paintFs, 60));

  stage.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') pokeCtl(); });
  stage.addEventListener('dblclick', e => { if (!isFs() && !e.target.closest('.pctl')) enterFs(); });
  stage.addEventListener('click', e => {
    if (e.target.closest('.pctl') || e.target.closest('#err') || e.target.closest('#bCast') || e.target.closest('#bigPlay')) return;
    if (isFs()) {
      if (stage.classList.contains('show') && !stage.classList.contains('idle')) hideCtl();
      else showCtl();
      return;
    }
    pokeCtl();
    toggle();
  });

  // 菜单开合
  function closeMenus() { document.querySelectorAll('.pmenu').forEach(m => m.classList.remove('on')); }
  $('#bQual').onclick = e => { e.stopPropagation(); const m = $('#mQual'); const on = m.classList.contains('on'); closeMenus(); m.classList.toggle('on', !on); };
  $('#bSpeed').onclick = e => { e.stopPropagation(); const m = $('#mSpeed'); const on = m.classList.contains('on'); closeMenus(); m.classList.toggle('on', !on); };
  document.addEventListener('click', () => closeMenus());

  // 进度 / 事件
  v.addEventListener('timeupdate', () => {
    setBar();
    if (!st.item || !v.duration) return;
    const now = Date.now();
    if (now - (st.saveTick || 0) < 5000) return;
    st.saveTick = now;
    const ep = curEp();
    if (ep) CB.saveProg(st.item.id, ep.n, v.currentTime, v.duration);
    if (v.currentTime > 25) markSeen(ep && ep.n);
  });
  v.addEventListener('progress', setBar);
  v.addEventListener('durationchange', () => { st.dur = v.duration || 0; setBar(); });
  v.addEventListener('play', syncPlayIcon);
  v.addEventListener('pause', syncPlayIcon);
  v.addEventListener('waiting', () => stage.classList.add('show'));
  v.addEventListener('playing', () => {
    st.failedSrc.clear(); syncPlayIcon(); setBar();
    if (st.item) CB.addHistory(st.item, { tab: st.item._tab, ep: (curEp() || {}).n || '' });
  });
  v.addEventListener('ended', () => {
    const ep = curEp();
    if (ep) markSeen(ep.n);
    if (epList().length > st.ei + 1) { go(st.ei + 1); CB.toast('自动播放下一集'); }
  });
  v.addEventListener('error', () => {
    const u = (curEp() || {}).u;
    if (!u) return;
    if (v.error && v.error.code === 4) showErr('视频加载失败（格式不支持）', u);
    else onFail(u);
  });

  /* ================= 已看剧集 ================= */
  const seenKey = () => 'seen_' + (st.item ? st.item.id : '');
  function markSeen(name) {
    if (!name || !st.item) return;
    const l = CB.LS.get(seenKey(), []);
    if (!l.includes(name)) { l.push(name); CB.LS.set(seenKey(), l.slice(-600)); renderEps(); }
  }
  const isSeen = name => CB.LS.get(seenKey(), []).includes(name);

  /* ================= 线路 / 选集渲染 ================= */
  function renderSrcBar() {
    const bar = $('#srcBar'), list = srcs();
    $('#srcCount').textContent = list.length ? `共 ${list.length} 条线路` : '';
    if (list.length <= 1 && !list.length) { bar.innerHTML = ''; return; }
    bar.innerHTML = list.map((s, i) => {
      const q = CB.qualOf(s);
      return `<button data-i="${i}" class="${i === st.si ? 'on' : ''}">
        线路 ${i + 1} · ${CB.esc(s.from)}${q ? `<em>${q}</em>` : ''}
        ${s.custom ? `<em data-del="${i}" title="删除这条我的源" style="cursor:pointer">删</em>` : ''}
      </button>`;
    }).join('');
    bar.querySelectorAll('[data-del]').forEach(x => x.onclick = e => {
      e.stopPropagation();
      const i = +x.dataset.del;
      const cs = CB.LS.get('cs_' + st.item.id, []);
      const ci = i - (srcs().filter(s => !s.custom).length);
      if (ci < 0 || !confirm('删除这条自定义源？')) return;
      cs.splice(ci, 1); CB.LS.set('cs_' + st.item.id, cs);
      rebuildSrcs(); st.si = Math.min(st.si, srcs().length - 1);
      renderSrcBar(); renderEps();
      if (epList().length) go(0);
      CB.toast('已删除');
    });
  }

  function renderEps() {
    const urls = epList(), box = $('#eps');
    const total = urls.length;
    $('#epTitle').textContent = total > 1 ? `选集（第 ${st.ei + 1}/${total} 集）` : '正片';
    $('#epCount').textContent = '';
    if (!total) { box.innerHTML = ''; return; }
    if (total === 1 && /正片|HD|全集|完整/.test(urls[0].n)) {
      box.innerHTML = `<button class="on" style="grid-column:1/-1">正片 · 点击播放</button>`;
      box.firstElementChild.onclick = () => { toggle(); };
      return;
    }
    box.innerHTML = urls.map((x, i) =>
      `<button data-i="${i}" class="${i === st.ei ? 'on' : ''}${isSeen(x.n) && i !== st.ei ? ' seen' : ''}" title="${CB.esc(x.n)}">${CB.esc(x.n)}</button>`).join('');
    box.querySelectorAll('button').forEach(b => b.onclick = () => go(+b.dataset.i));
    const on = box.querySelector('button.on');
    // 只在选集框内部滚动，绝不带着整页跳（避免首屏把播放器顶出视野）
    if (on && box.scrollHeight > box.clientHeight) {
      const br = box.getBoundingClientRect(), or = on.getBoundingClientRect();
      box.scrollTop += (or.top - br.top) - (box.clientHeight - on.offsetHeight) / 2;
    }
  }

  function go(i, keepMode) {
    const urls = epList();
    if (!urls.length) return;
    st.ei = Math.max(0, Math.min(urls.length - 1, i));
    if (!keepMode) { st.triedProxy = false; st.usingProxy = false; }
    const x = urls[st.ei];
    const prog = CB.getProg(st.item.id);
    const resume = prog && prog.ep === x.n && !autoPlay ? prog.t : 0;
    play(x.u, resume);
    renderEps();
    CB.saveProg(st.item.id, x.n, 0, st.dur);
    document.title = `${st.item.name}${urls.length > 1 ? ' ' + x.n : ''} · 映库 CineBase`;
    $('#mbName').textContent = st.item.name;
    $('#mbEp').textContent = urls.length > 1 ? x.n : (st.item.type || '正片');
    if (autoPlay) { v.play().catch(() => {}); }
  }

  /* ================= 详情渲染 ================= */
  function renderItem() {
    document.title = `${st.item.name} · 映库 CineBase`;
    $('#t').textContent = st.item.name;
    const nm = CB.norm(st.item);
    $('#blurb').textContent = nm.blurb || '暂无简介。';
    v.poster = CB.pic(st.item) || '';
    $('#mbName').textContent = st.item.name;

    const meta = [];
    if (st.item.type) meta.push(`<span class="chip">${CB.esc(st.item.type)}</span>`);
    if (nm.year) meta.push(`<span class="chip">${CB.esc(nm.year)}</span>`);
    if (nm.area) meta.push(`<span class="chip">${CB.esc(nm.area)}</span>`);
    if (st.item.remarks) meta.push(`<span class="chip hot">${CB.esc(CB.fixRemarks(st.item.remarks))}</span>`);
    const sv = CB.realScore(st.item.score);
    if (sv) meta.push(`<span class="chip hot">★ ${sv.toFixed(1)}</span>`);
    meta.push(`<span class="chip">${srcs().length} 条线路</span>`);
    $('#meta').innerHTML = meta.join('');

    const kv = (k, val, id2) => val ? `<div class="kv"><span>${k}</span><b${id2 ? ` id="${id2}"` : ''}>${CB.esc(val)}</b></div>` : '';
    $('#info').innerHTML = kv('导演', st.item.director) + kv('主演', st.item.actor) +
      kv('更新', st.item.time) + kv('清晰度', st.resTxt || '读取中…', 'infoRes') +
      kv('线路', srcs().map(s => s.from).join(' / '));

    const updFav = () => {
      const on = CB.isFav(st.item.id);
      $('#btnFav').textContent = on ? '★ 已收藏' : '收藏';
      $('#btnFav').classList.toggle('btn-ghost', on);
      $('#btnFav').classList.toggle('btn-main', !on);
    };
    $('#btnFav').onclick = () => { const on = CB.toggleFav(st.item); updFav(); CB.toast(on ? '已加入收藏' : '已取消收藏'); };
    updFav();

    $('#btnShare').onclick = async () => {
      try { await navigator.clipboard.writeText(location.href); CB.toast('链接已复制'); }
      catch (e) { prompt('手动复制本页链接：', location.href); }
    };
    $('#btnPrev').onclick = () => go(st.ei - 1);
    $('#btnNext').onclick = () => go(st.ei + 1);
    $('#epPrev').onclick = () => go(st.ei - 1);
    $('#epNext').onclick = () => go(st.ei + 1);

    $('#srcBar').onclick = e => {
      const b = e.target.closest('button'); if (!b || b.dataset.del) return;
      st.si = +b.dataset.i; st.ei = 0; st.failedSrc.clear(); st.triedProxy = false; st.usingProxy = false;
      renderSrcBar(); renderEps(); go(0);
    };

    // 错误面板
    $('#errOpen').onclick = () => {
      const u = $('#errU').textContent || (curEp() || {}).u;
      if (u) window.open(u, '_blank');
    };
    $('#errCopy').onclick = async () => {
      const u = $('#errU').textContent || (curEp() || {}).u;
      try { await navigator.clipboard.writeText(u); CB.toast('地址已复制，可粘贴到 VLC / PotPlayer 打开'); } catch (e) {}
    };
    $('#errNext').onclick = () => {
      if (srcs().length > 1) { st.si = (st.si + 1) % srcs().length; st.ei = 0; st.failedSrc.clear(); renderSrcBar(); renderEps(); go(0); }
      else if (epList().length > 1) go(st.ei + 1);
      else CB.toast('该片只有一个线路');
    };
    $('#errProxy').onclick = () => {
      const val = prompt('CORS 代理前缀（拼在视频地址前面，实验性功能）：\n例：https://corsproxy.io/?url=', getProxy());
      if (val === null) return;
      CB.LS.set('proxy', val.trim());
      st.triedProxy = false; st.usingProxy = false;
      CB.toast(val.trim() ? '代理已保存，正在重试…' : '已清空代理');
      go(st.ei);
    };

    // 自定义源
    const modal = $('#modal');
    $('#btnAddSrc').onclick = () => {
      $('#mName').value = '';
      $('#mUrls').value = '';
      modal.classList.add('on');
      setTimeout(() => $('#mName').focus(), 50);
    };
    $('#mCancel').onclick = () => modal.classList.remove('on');
    modal.onclick = e => { if (e.target === modal) modal.classList.remove('on'); };
    $('#mSave').onclick = () => {
      const name = ($('#mName').value || '').trim() || '我的源';
      const lines = ($('#mUrls').value || '').split(/\n+/).map(x => x.trim()).filter(Boolean);
      const urls = [];
      lines.forEach(line => {
        let n = '', u = line;
        if (line.includes('$')) { const p = line.split('$'); n = p[0].trim(); u = p.slice(1).join('$').trim(); }
        if (!/^https?:\/\//i.test(u)) return;
        urls.push({ n: n || (lines.length > 1 ? `第${String(urls.length + 1).padStart(2, '0')}集` : '正片'), u });
      });
      if (!urls.length) { CB.toast('没识别到有效地址（需以 http 开头）'); return; }
      const cs = CB.LS.get('cs_' + st.item.id, []);
      cs.push({ name, urls });
      CB.LS.set('cs_' + st.item.id, cs);
      modal.classList.remove('on');
      rebuildSrcs();
      st.si = srcs().length - 1; st.ei = 0; st.failedSrc.clear();
      renderSrcBar(); renderEps();
      CB.toast('已添加，正在播放你的源');
      go(0);
      v.play().catch(() => {});
    };

    const relMore = $('#relMore');
    relMore.href = `list.html?tab=${st.item._tab}${st.item.type ? '&type=' + encodeURIComponent(st.item.type) : ''}`;
    CB.load(st.item._tab).then(list => {
      const same = list.filter(x => String(x.id) !== String(st.item.id) && x.type === st.item.type).slice(0, 14);
      const fill = same.length ? same : list.filter(x => String(x.id) !== String(st.item.id)).slice(0, 14);
      $('#rel').innerHTML = fill.map(x => CB.card({ ...x, _tab: st.item._tab })).join('');
    }).catch(() => {});
  }

  /* ================= 迷你条（滚动后仍能看进度） ================= */
  const mini = $('#mini');
  function onScroll() {
    const top = stage.getBoundingClientRect().top + scrollY;
    const bottom = top + stage.offsetHeight;
    const show = scrollY > bottom - 90;
    mini.classList.toggle('on', show);
    document.body.classList.toggle('has-mini', show);
  }
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', onScroll);
  $('#mbBack').onclick = () => { $('#stage').scrollIntoView({ block: 'start' }); };
  $('#mbProg').onclick = e => {
    const r = e.currentTarget.getBoundingClientRect();
    if (v.duration) v.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * v.duration;
  };

  /* ================= 快捷键 ================= */
  addEventListener('keydown', e => {
    if (/input|textarea|select/i.test(document.activeElement.tagName)) return;
    switch (e.key) {
      case ' ': case 'k': e.preventDefault(); toggle(); break;
      case 'ArrowRight': e.preventDefault(); e.shiftKey ? go(st.ei + 1) : v.currentTime += 10; break;
      case 'ArrowLeft': e.preventDefault(); e.shiftKey ? go(st.ei - 1) : v.currentTime -= 10; break;
      case 'ArrowUp': e.preventDefault(); v.volume = Math.min(1, v.volume + .1); vvol.value = v.volume; syncVolIcon(); break;
      case 'ArrowDown': e.preventDefault(); v.volume = Math.max(0, v.volume - .1); vvol.value = v.volume; syncVolIcon(); break;
      case 'f': case 'F': toggleFs(); break;
      case 'm': v.muted = !v.muted; syncVolIcon(); break;
      case 'Escape': closeMenus(); if (isFs()) exitFs(); break;
    }
  });

  /* ================= 启动 ================= */
  (async () => {
    if (!id) { $('#t').textContent = '缺少影片参数'; return; }
    try { st.item = await CB.item(id, tabHint); }
    catch (e) { $('#t').textContent = '数据加载失败'; $('#blurb').textContent = e.message; return; }
    if (!st.item) {
      $('#t').textContent = '影片不存在或已下架';
      $('#blurb').textContent = '这条数据可能已从数据源移除，可以去片库看看其它内容。';
      $('#srcWrap').style.display = 'none';
      $('#btnAddSrc').style.display = 'none';
      return;
    }
    st.item._tab = st.item._tab || tabHint;
    rebuildSrcs();
    renderItem();
    renderSrcBar();

    const urls = epList();
    const prog = CB.getProg(st.item.id);
    if (epParam) st.ei = +epParam || 0;
    else if (prog) {
      // 优先恢复上次看的那一集（跨线路按集名匹配）
      for (let i = 0; i < urls.length; i++) if (urls[i].n === prog.ep) { st.ei = i; break; }
    }
    renderEps();

    if (urls.length) {
      const resume = prog && prog.ep === urls[st.ei].n ? prog.t : 0;
      play(urls[st.ei].u, resume);
      document.title = `${st.item.name}${urls.length > 1 ? ' ' + urls[st.ei].n : ''} · 映库 CineBase`;
      $('#mbEp').textContent = urls.length > 1 ? urls[st.ei].n : (st.item.type || '正片');
      if (autoPlay) { try { await v.play(); } catch (e) {} }
    } else {
      showErr('该影片没有可用播放地址', '');
    }
    setBar(); onScroll(); syncPlayIcon();
  })();
})();
