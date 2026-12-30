/* ============ 投屏：Chromecast / AirPlay / 系统控件 / 复制地址 ============ */
(() => {
  const $ = s => document.querySelector(s);
  const v = $('#v'), stage = $('#stage'), chip = $('#bCast'), modal = $('#castModal');
  if (!v || !stage || !chip || !modal) return;
  const list = $('#castList'), nowTx = $('#castNow');

  const CAST_APP = 'CC1AD845'; // 默认媒体接收器（支持 HLS/mp4）
  const ua = navigator.userAgent;
  const isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua));
  const hasAirPlay = typeof v.webkitShowPlaybackTargetPicker === 'function';
  const ICON_PLAY = 'M6 3.5v17a1 1 0 0 0 1.53.85l13-8.5a1 1 0 0 0 0-1.7l-13-8.5A1 1 0 0 0 6 3.5z';
  const ICON_PAUSE = 'M7 4h3.4v16H7zM13.6 4H17v16h-3.4z';

  let cast = null, session = null, remote = null, sdkState = 'idle'; // idle | loading | ready | fail
  let nativeCtl = false;

  const isMse = () => (v.src || '').startsWith('blob:');
  const act = (name, ...a) => { try { return cast[name](...a); } catch (e) {} };
  const errTx = e => (e && (e.description || e.code)) || '未知原因';

  /* ---------- 当前集地址：从线路条 / 选集条推出 ---------- */
  function curInfo() {
    const id = CB.qs('id'), tab = CB.qs('tab') || 'latest';
    const bar = $('#srcBar button.on'), ep = $('#eps button.on');
    const si = bar ? +bar.dataset.i : 0, ei = ep ? +ep.dataset.i : 0;
    return Promise.resolve(CB.item(id, tab)).then(it => {
      const srcs = CB.normSrc(it || {}) || [];
      const s = srcs[si] || srcs[0] || { urls: [] };
      const e = (s.urls || [])[ei] || (s.urls || [])[0] || {};
      return { name: (it && it.name) || document.title, ep: e.n || '', url: e.u || '', from: s.from || '' };
    }).catch(() => ({ name: document.title, ep: '', url: '', from: '' }));
  }

  /* ---------- 状态 ---------- */
  function paintChip() {
    chip.classList.toggle('on', !!remote);
    chip.querySelector('span').textContent = remote ? '投屏中' : (nativeCtl ? '系统控件' : '投屏');
    chip.title = remote ? '已投屏到电视，点按管理' : (nativeCtl ? '恢复自绘控制条' : '投屏到电视');
  }
  function setNative(on) {
    nativeCtl = on;
    v.controls = on;
    stage.classList.toggle('native-ctl', on);
    paintChip();
  }
  function stopLocalForCast() {
    if (!v.paused) v.pause();
  }

  /* ---------- Chromecast ---------- */
  window.__onGCastApiAvailable = ok => {
    if (!ok) { sdkState = 'fail'; if (modal.classList.contains('on')) render(); return; }
    cast = window.chrome.cast;
    sdkState = 'ready';
    try { cast.initialize(new cast.SessionRequest(CAST_APP), () => {}, () => { sdkState = 'fail'; render(); }); }
    catch (e) { sdkState = 'fail'; }
    if (modal.classList.contains('on')) render();
  };
  function loadSdk() {
    if (sdkState === 'ready' || sdkState === 'loading') return;
    if (window.chrome && window.chrome.cast) { cast = window.chrome.cast; sdkState = 'ready'; return; }
    sdkState = 'loading';
    if (modal.classList.contains('on')) render();
    const s = document.createElement('script');
    s.src = 'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';
    s.onerror = () => { sdkState = 'fail'; if (modal.classList.contains('on')) render(); };
    document.head.appendChild(s);
    setTimeout(() => { if (sdkState === 'loading') { sdkState = 'fail'; if (modal.classList.contains('on')) render(); } }, 8000);
  }
  function startCast() {
    if (!cast) { loadSdk(); CB.toast('正在准备投屏组件，稍等再点一次'); return; }
    cast.requestSession(onSession, e => CB.toast('没找到可投屏的电视：' + errTx(e)));
  }
  function onSession(s) {
    session = s;
    s.addUpdateListener(alive => { if (!alive) stopCast(true); });
    s.addMediaListener(m => { remote = m; bindRemote(); });
    pushMedia();
    stopLocalForCast();
    paintChip();
    closeModal();
    render();
  }
  function pushMedia() {
    if (!session) return;
    curInfo().then(info => {
      if (!info.url) { CB.toast('先选一集开始播放，再投屏'); return; }
      const isHls = /\.m3u8(\?|$)/i.test(info.url);
      const mi = new cast.media.MediaInfo(info.url, isHls ? 'application/x-mpegURL' : 'video/mp4');
      mi.streamType = cast.media.StreamType.BUFFERED;
      try {
        const md = new cast.media.GenericMediaMetadata();
        md.title = info.name + (info.ep && info.ep !== '正片' ? ' · ' + info.ep : '');
        md.subtitle = '映库 CineBase' + (info.from ? ' · ' + info.from : '');
        mi.metadata = md;
      } catch (e) {}
      const req = new cast.media.LoadRequest(mi);
      req.autoplay = true;
      req.currentTime = v.currentTime > 5 ? v.currentTime : 0;
      session.loadMedia(req, m => { remote = m; bindRemote(); stopLocalForCast(); paintChip(); }, e => {
        CB.toast('电视加载失败：' + errTx(e) + '（该源可能不允许电视端直连）');
      });
    });
  }
  function stopCast(silent) {
    if (session) { try { session.stop(() => {}, () => {}); } catch (e) {} }
    session = null; remote = null;
    paintChip();
    if (!silent) CB.toast('已停止投屏');
    if (modal.classList.contains('on')) render();
  }
  function bindRemote() {
    if (!remote) return;
    remote.addUpdateListener(syncRemoteUI);
    syncRemoteUI();
  }
  function syncRemoteUI() {
    if (!remote) return;
    const t = remote.currentTime || 0;
    const d = (remote.media && remote.media.duration) || 0;
    $('#tCur').textContent = CB.fmt(t);
    $('#tDur').textContent = d ? CB.fmt(d) : '0:00';
    const p = d ? (t / d * 100).toFixed(2) + '%' : '0%';
    $('#pcur').style.width = p;
    $('#pknob').style.left = p;
    const playing = remote.playerState === 'PLAYING';
    $('#icPlay').innerHTML = `<path d="${playing ? ICON_PAUSE : ICON_PLAY}"/>`;
    stage.classList.toggle('paused', !playing);
  }

  /* ---------- 投屏时：页面控制条遥控电视 ---------- */
  ['#bPlay', '#bigPlay'].forEach(sel => {
    const el = $(sel);
    if (!el) return;
    el.addEventListener('click', e => {
      if (!remote) return;
      e.stopPropagation(); e.preventDefault();
      if (remote.playerState === 'PLAYING') remote.pause(null, () => {});
      else remote.play(null, () => {});
    }, true);
  });
  const pbar = $('#pbar');
  if (pbar) pbar.addEventListener('pointerup', e => {
    if (!remote) return;
    e.stopPropagation();
    const r = pbar.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    const d = (remote.media && remote.media.duration) || 0;
    if (d) remote.seek(x * d, null, () => {});
  }, true);

  // 换集 / 换线路后，把新地址重新推给电视
  ['#eps', '#srcBar'].forEach(sel => {
    const el = $(sel);
    if (!el) return;
    el.addEventListener('click', e => {
      if (!remote || !e.target.closest('button')) return;
      setTimeout(() => { v.pause(); pushMedia(); }, 350);
    });
  });

  /* ---------- 弹窗 ---------- */
  function opt(icon, title, desc, act2, cur) {
    return `<button class="cast-opt${cur ? ' on' : ''}" data-act="${act2}">
      <i><svg viewBox="0 0 24 24">${icon}</svg></i>
      <div><b>${title}</b><span>${desc}</span></div>
    </button>`;
  }
  const IC = {
    cast: '<rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M2.5 20.5h2M2.5 17.5a3 3 0 0 1 3 3M2.5 14a6.5 6.5 0 0 1 6.5 6.5"/>',
    air: '<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M12 19.5 8 21m8-1.5L12 21"/><path d="M12 13.5l-1.5-2.2a2.8 2.8 0 1 1 3 0z"/>',
    phone: '<rect x="6" y="2.5" width="12" height="19" rx="2.4"/><path d="M10.5 18.5h3"/>',
    copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 5.5V4.5a2 2 0 0 0-2-2H5.5a2 2 0 0 0-2 2V15a2 2 0 0 0 2 2h1"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>'
  };
  function render() {
    if (!list) return;
    const rows = [];
    if (remote) {
      rows.push(opt(IC.stop, '停止投屏', '断开电视，回到本机播放', 'stop', true));
    } else {
      const csDesc = sdkState === 'ready' ? '点按后选电视，电视需支持 Cast'
        : sdkState === 'loading' ? '正在加载组件…' : sdkState === 'fail' ? '组件加载失败，点按重试；网络受限时会不可用'
        : '点按后搜索附近的电视（Chrome / 安卓）';
      rows.push(opt(IC.cast, 'Chromecast 投屏（安卓电视 / 盒子）', csDesc, 'cast'));
    }
    if (hasAirPlay) rows.push(opt(IC.air, 'AirPlay（Apple TV / 支持 AirPlay 的电视）', '调起系统设备选择器，选电视即可', 'airplay'));
    if (isIOS && !hasAirPlay) {
      rows.push(opt(IC.phone, '用系统控件投屏（iPhone / iPad）',
        isMse() ? '先切到系统控件，视频上会出现 AirPlay 图标' : '点按后显示视频原生控件，点其中的 AirPlay 图标选电视', 'native'));
    }
    if (nativeCtl) rows.push(opt(IC.phone, '恢复自绘控制条', '关掉系统原生控件，回到本站控制条', 'unnative'));
    rows.push(opt(IC.copy, '复制播放地址', '粘贴到电视上的播放器（VLC / 电视浏览器）直接播放', 'copy'));
    list.innerHTML = rows.join('');
    list.querySelectorAll('[data-act]').forEach(b => b.onclick = () => doAct(b.dataset.act));
    curInfo().then(i => { if (nowTx) nowTx.textContent = '当前：' + i.name + (i.ep ? ' · ' + i.ep : '') + (i.from ? '（' + i.from + '）' : ''); });
  }
  function doAct(a) {
    if (a === 'cast') startCast();
    else if (a === 'stop') { stopCast(); closeModal(); }
    else if (a === 'airplay') {
      closeModal();
      try { v.webkitShowPlaybackTargetPicker(); } catch (e) { CB.toast('AirPlay 选择器打不开'); }
    }
    else if (a === 'native') { setNative(true); closeModal(); CB.toast('已显示系统控件，点视频里的 AirPlay 图标选电视'); }
    else if (a === 'unnative') { setNative(false); closeModal(); }
    else if (a === 'copy') {
      curInfo().then(i => {
        if (!i.url) { CB.toast('先选一集开始播放'); return; }
        navigator.clipboard.writeText(i.url).then(() => {
          CB.toast('播放地址已复制，可粘贴到电视上的 VLC / 浏览器');
          closeModal();
        }).catch(() => prompt('手动复制播放地址：', i.url));
      });
    }
  }
  function openModal() {
    modal.classList.add('on');
    render();
    loadSdk();
  }
  function closeModal() { modal.classList.remove('on'); }
  chip.onclick = e => {
    e.stopPropagation();
    if (nativeCtl) { setNative(false); return; }
    openModal();
  };
  $('#castClose').onclick = closeModal;
  modal.onclick = e => { if (e.target === modal) closeModal(); };

  // AirPlay 设备可用性变化：有可用设备时给个提示
  v.addEventListener('webkitplaybacktargetavailabilitychanged', e => {
    if (e.availability === 'available' && !remote) CB.toast('发现可用的 AirPlay 设备，点「投屏」可切换');
  });
  paintChip();
})();
