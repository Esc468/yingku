/* ================= 播放页真·全屏模块 =================
   走独立文件、不改 play.js：接管 #bFull，把播放器搬到 body 上再加覆盖层，
   避开页面祖先的 transform/filter 让 position:fixed 失效的问题；
   浏览器支持元素全屏时顺手申请，连地址栏一起收掉；
   iOS/iPadOS Safari 不支持时，给出「系统全屏」与「装到桌面」两个出口。
*/
(function () {
  const stage = document.getElementById('stage');
  const v = document.getElementById('v');
  const btn = document.getElementById('bFull');
  if (!stage || !v || !btn) return;

  const FS_IN = 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5';
  const FS_OUT = 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5';
  const FS_CSS = 'position:fixed;left:0;top:0;right:0;bottom:0;width:100%;height:100%;'
    + 'max-width:none;max-height:none;margin:0;padding:0;aspect-ratio:auto;border-radius:0;'
    + 'z-index:2147483000;background:#000;';

  const standalone = () => navigator.standalone === true
    || (matchMedia && (matchMedia('(display-mode:standalone)').matches || matchMedia('(display-mode:fullscreen)').matches));
  const nativeFs = () => !!(document.fullscreenElement || document.webkitFullscreenElement || document.msFullscreenElement);
  const canElFs = () => !!(document.fullscreenEnabled && (document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen));
  const isFs = () => stage.classList.contains('is-fs');

  let home = null;      // 原来的位置，退出时还原
  let barTimer = 0;

  function toast(msg) {
    if (window.CB && CB.toast) CB.toast(msg);
  }
  function paintIcon() {
    const ic = document.getElementById('icFs');
    if (ic) ic.innerHTML = '<path d="' + (isFs() ? FS_OUT : FS_IN) + '"/>';
    btn.title = isFs() ? '退出全屏（F / Esc）' : '全屏（F）';
  }
  function bar(on, autoHide) {
    const el = document.getElementById('fsBar');
    if (!el) return;
    const want = !!on && isFs();
    el.classList.toggle('on', want);
    clearTimeout(barTimer);
    if (want && autoHide !== false) barTimer = setTimeout(() => el.classList.remove('on'), 9000);
  }

  function enter() {
    if (isFs()) return;
    home = { parent: stage.parentNode, next: stage.nextSibling };
    document.body.appendChild(stage);          // 门户：跳出任何带 transform/filter/contain 的祖先
    stage.setAttribute('style', FS_CSS);
    stage.classList.add('is-fs', 'show');
    stage.classList.remove('idle');
    document.body.classList.add('fs-lock');
    paintIcon();
    if (canElFs() && !nativeFs()) {
      const fn = stage.requestFullscreen || stage.webkitRequestFullscreen;
      if (fn) { try { const p = fn.call(stage, { navigationUI: 'hide' }); p && p.catch && p.catch(function () {}); } catch (e) {} }
    }
    setTimeout(function () { if (!nativeFs() && !standalone()) bar(true); }, 650);
  }

  function exit() {
    if (!isFs()) return;
    stage.classList.remove('is-fs', 'idle');
    bar(false);
    if (nativeFs()) {
      const ex = document.exitFullscreen || document.webkitExitFullscreen || document.msExitFullscreen;
      try { ex && ex.call(document); } catch (e) {}
    }
    if (v.webkitDisplayingFullscreen) { try { v.webkitExitFullscreen(); } catch (e) {} }
    const h = home; home = null;
    stage.removeAttribute('style');
    if (h) { try { h.parent.insertBefore(stage, h.next); } catch (e) { (h.parent || document.body).appendChild(stage); } }
    document.body.classList.remove('fs-lock');
    paintIcon();
    stage.classList.add('show');
    setTimeout(function () { if (!isFs()) stage.classList.remove('show'); }, 2200);
  }

  const toggle = () => (isFs() ? exit() : enter());

  // 接管全屏键（play.js 里那套不再触发）
  btn.onclick = function (e) { e.stopPropagation(); toggle(); };

  // 双击画面进全屏；F / Esc 退出（都抢在 play.js 之前）
  window.addEventListener('dblclick', function (e) {
    if (isFs()) return;
    if (e.target.closest && e.target.closest('.pctl')) return;
    if (e.target !== stage && !stage.contains(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    enter();
  }, true);

  window.addEventListener('keydown', function (e) {
    const k = e.key;
    if (k !== 'f' && k !== 'F' && k !== 'Escape') return;
    if (/input|textarea|select/i.test(document.activeElement.tagName)) return;
    if (k === 'Escape') { if (!isFs()) return; e.stopPropagation(); exit(); return; }
    e.preventDefault(); e.stopPropagation(); toggle();
  }, true);

  // 顶部提示条：不让点击冒泡到画面（否则会被当成切换控制条）
  const barEl = document.getElementById('fsBar');
  if (barEl) {
    // 冒泡阶段拦截：先让条上的按钮跑完自己的逻辑，再把点击挡住不冒到画面
    barEl.addEventListener('click', function (e) { e.stopPropagation(); });
    const sys = document.getElementById('bSysFs');
    const homeBtn = document.getElementById('bHome');
    const x = document.getElementById('bFsBarX');
    if (sys) sys.onclick = function () {
      try {
        if (v.webkitEnterFullscreen) v.webkitEnterFullscreen();
        else if (v.requestFullscreen) v.requestFullscreen();
        else toast('这个浏览器不支持系统全屏');
      } catch (err) { toast('系统全屏打不开'); }
    };
    if (homeBtn) homeBtn.onclick = function () {
      const tip = document.getElementById('fsTip');
      if (tip) tip.classList.add('on');
    };
    if (x) x.onclick = function () { bar(false); };
  }

  const tip = document.getElementById('fsTip');
  if (tip) tip.onclick = function (e) {
    if (e.target === tip || e.target.id === 'fsTipClose') tip.classList.remove('on');
  };

  // 系统全屏 / 原生全屏状态变化时同步
  ['fullscreenchange', 'webkitfullscreenchange'].forEach(function (t) {
    document.addEventListener(t, function () { paintIcon(); if (nativeFs()) bar(false); });
  });
  v.addEventListener('webkitbeginfullscreen', function () { bar(false); });
  v.addEventListener('webkitendfullscreen', function () { paintIcon(); bar(false); });
  // 播放器被移走/还原时，进度条位置要重算
  ['play', 'pause', 'resize'].forEach(function (t) {
    window.addEventListener(t, function () { if (isFs()) stage.classList.add('show'); }, { passive: true });
  });
})();
