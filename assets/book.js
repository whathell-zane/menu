/* ============================================================
   book.js — 翻页引擎（顾客端）
   数据来自 data/menu.json，经 render.js 渲染成「面」的序列后在此翻动
   横屏：双页摊开，每张「叶」有正反两面
   竖屏：单页，每张「叶」只有正面内容，背面为素纸，最后一面沉在书壳上
   ============================================================ */
(function () {
  'use strict';
  var R = window.MenuRender;
  var root = document.documentElement;
  var body = document.body;
  var stageEl = document.getElementById('stage');
  var wrapEl = document.getElementById('bookWrap');
  var bookEl = document.getElementById('book');
  var underEl = document.getElementById('underface');
  var btnPrev = document.getElementById('btnPrev');
  var btnNext = document.getElementById('btnNext');
  var dotsEl = document.getElementById('dots');
  var bootEl = document.getElementById('boot');
  var bootMsg = document.getElementById('bootMsg');
  var btnRetry = document.getElementById('btnRetry');

  var DW = 430, DH = 600, ASP = DH / DW;   // 设计稿尺寸与页面长宽比
  var mode = '', leaves = [], N = 0, current = 0, pos = 0;
  var T = 0, FACES = [];                   // 总面数 / 每个面的 HTML
  var pwPx = 300, animating = false, rafId = 0, pend = null, drag = null;

  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
  function easeQ(t) { return t < .5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2; }

  /* ================= 载入数据 ================= */
  function syncPos() { pos = mode === 'portrait' ? current : Math.min(current * 2, T - 1); }

  function load() {
    bootEl.classList.remove('hide', 'boot-err');
    bootMsg.textContent = '正在翻开菜单…';
    fetch('data/menu.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('菜单数据读取失败（HTTP ' + res.status + '）');
        return res.json();
      })
      .then(function (json) {
        var data = R.normalize(json);
        FACES = R.buildFaces(data).map(function (f) { return R.faceHTML(f, data, { assetBase: './' }); });
        T = FACES.length;
        underEl.innerHTML = FACES[T - 1];      // 竖屏封底沉页
        document.title = (data.cover.name || '菜单') + (data.cover.menuCn ? ' · ' + data.cover.menuCn.replace(/\s+/g, '') : '');
        buildDots();
        build();
        bootEl.classList.add('hide');
        body.classList.remove('loading');
        openDeepLink();
        setTimeout(function () { body.classList.add('flipped-once'); }, 8000); // 提示最终自动淡出
      })
      .catch(function (err) {
        bootEl.classList.remove('hide');
        bootEl.classList.add('boot-err');
        bootMsg.textContent = (err && err.message) ? err.message : '菜单加载失败，请检查网络';
      });
  }
  btnRetry.addEventListener('click', load);

  /* 支持带页码的链接，如 menu/#p=5：打开后自动翻到第 6 面（从 0 计） */
  function openDeepLink() {
    var m = location.hash.match(/p=(\d+)/);
    if (!m) return;
    var target = clamp(+m[1], 0, T - 1);
    if (target > 0) setTimeout(function () { jumpTo(target); }, 500);
  }

  /* ================= 构建 ================= */
  function faceEl(html, cls) {
    var f = document.createElement('div');
    f.className = 'face ' + cls;
    f.innerHTML = cls.indexOf('verso') >= 0 ? '<div class="wm">L</div>' : html;
    return f;
  }

  function detect() { return innerWidth < innerHeight * 0.85 ? 'portrait' : 'landscape'; }

  function layout() {
    var vw = innerWidth, vh = innerHeight;
    var pw, ph;
    if (mode === 'landscape') {
      var aw = vw * 0.94, ah = vh * 0.92;
      ph = ah; pw = ph / ASP;
      if (pw * 2 > aw) { pw = aw / 2; ph = pw * ASP; }
    } else {
      var aw2 = vw * 0.92, ah2 = vh * 0.88;
      pw = aw2; ph = pw * ASP;
      if (ph > ah2) { ph = ah2; pw = ph / ASP; }
    }
    var fit = Math.min(pw / DW, ph / DH);
    pwPx = pw;
    root.style.setProperty('--pw', pw + 'px');
    root.style.setProperty('--ph', ph + 'px');
    root.style.setProperty('--fit', fit);
  }

  function build() {
    var want = detect();
    if (want === mode && leaves.length) { layout(); paintStatic(); updateHUD(); return; }
    if (animating) forceFinish();
    mode = want;
    body.classList.toggle('portrait', mode === 'portrait');
    leaves.forEach(function (l) { l.remove(); });
    leaves = [];
    N = mode === 'landscape' ? T / 2 : T - 1;
    for (var i = 0; i < N; i++) {
      var leaf = document.createElement('div');
      leaf.className = 'leaf'; leaf.dataset.j = i;
      if (mode === 'landscape') {
        leaf.append(faceEl(FACES[2 * i], i === 0 ? 'front is-cover' : 'front'), faceEl(FACES[2 * i + 1], 'back'));
      } else {
        leaf.append(faceEl(FACES[i], i === 0 ? 'front is-cover' : 'front'), faceEl('', 'back verso'));
      }
      bookEl.appendChild(leaf);
      leaves.push(leaf);
    }
    current = mode === 'portrait' ? Math.min(pos, T - 1) : Math.min(Math.ceil(pos / 2), N);
    layout(); paintStatic(); updateHUD();
    watchImages();
  }

  /* 已缓存图片兜底：onload 可能早于监听触发 */
  function polishImages() {
    document.querySelectorAll('.dish-img img,.fb-img').forEach(function (img) {
      if (img.complete && img.naturalWidth > 0) {
        img.classList.add('ld');
        var ph = img.previousElementSibling;
        if (ph && ph.classList.contains('ph')) ph.style.display = 'none';
      }
    });
  }
  /* 持续兜底：直到所有图片呈现完毕 */
  var polishTimer;
  function watchImages() {
    clearInterval(polishTimer);
    polishTimer = setInterval(function () {
      polishImages();
      var all = Array.prototype.slice.call(document.querySelectorAll('img'));
      if (all.length && all.every(function (i) { return i.complete; })) clearInterval(polishTimer);
    }, 600);
    setTimeout(function () { clearInterval(polishTimer); }, 60000);
  }

  function paintStatic() {
    leaves.forEach(function (lf, j) {
      var flipped = j < current;
      var z = flipped ? (j + 1) * 0.3 : (N - j) * 0.3;
      lf.style.transform = 'translateZ(' + z + 'px) rotateY(' + (flipped ? -180 : 0) + 'deg)';
    });
    bookShift(null, null);
  }

  /* 横屏合书/读毕时书体平移，令封面（或末页）单独居中 */
  function bookShift(th, dir) {
    if (mode !== 'landscape') { wrapEl.style.transform = ''; return; }
    var shift = null;
    if (th === null) {                       /* 静态位置 */
      if (current === 0) shift = -pwPx / 2;
      else if (current === N) shift = pwPx / 2;
    } else {                                 /* 翻动中的插值 */
      var t = th / 180;
      if (dir === 'F') {
        if (current === 0) shift = -(pwPx / 2) * (1 - t);
        else if (current === N - 1) shift = (pwPx / 2) * t;
      } else {
        if (current === 1) shift = -(pwPx / 2) * (1 - t);
        else if (current === N) shift = (pwPx / 2) * t;
      }
    }
    wrapEl.style.transform = shift ? 'translateX(' + shift.toFixed(1) + 'px)' : '';
  }

  function renderLeaf(leaf, th, moving, dir) {
    var s = Math.sin(th * Math.PI / 180);
    var z = (moving ? 6 : 0) + (+leaf.dataset.j + 1) * 0.3;
    leaf.style.transform = 'translateZ(' + z.toFixed(2) + 'px) rotateY(' + (-th).toFixed(2) + 'deg) rotateX(' + (s * 2.4).toFixed(2) + 'deg)';
    leaf.style.setProperty('--sf', (s * 0.5).toFixed(3));
    leaf.style.setProperty('--hl', (s * 0.30).toFixed(3));
    bookEl.style.setProperty('--lift', s.toFixed(3));
    bookShift(th, dir);
  }

  function animate(leaf, from, to, dir, durOv, cb) {
    animating = true; pend = { dir: dir, to: to };
    if (dir === 'F' && current === 0) bookEl.classList.remove('closed'); /* 开卷：书壳淡入 */
    if (dir === 'B' && current === N) bookEl.classList.remove('ended');  /* 回读：书壳淡入 */
    var dist = Math.abs(to - from);
    var dur = durOv || (320 + dist / 180 * 560);
    var t0 = performance.now();
    cancelAnimationFrame(rafId);
    var step = function (now) {
      var t = Math.min((now - t0) / dur, 1);
      renderLeaf(leaf, from + (to - from) * easeQ(t), true, dir);
      if (t < 1) { rafId = requestAnimationFrame(step); }
      else {
        renderLeaf(leaf, to, false, dir);
        if (dir === 'F' && to === 180) current++;
        else if (dir === 'B' && to === 0) current--;
        animating = false; pend = null;
        syncPos();
        paintStatic(); updateHUD(); markFlipped();
        cb && cb();
      }
    };
    rafId = requestAnimationFrame(step);
  }

  function forceFinish() {
    if (!animating) return;
    cancelAnimationFrame(rafId);
    if (pend) {
      if (pend.dir === 'F' && pend.to === 180) current++;
      else if (pend.dir === 'B' && pend.to === 0) current--;
    }
    animating = false; pend = null;
    syncPos();
    paintStatic(); updateHUD();
  }

  function flipTo(dir, cb, dur) {
    if (animating) return false;
    if (dir === 'F' && current >= N) return false;
    if (dir === 'B' && current <= 0) return false;
    var leaf = dir === 'F' ? leaves[current] : leaves[current - 1];
    animate(leaf, dir === 'F' ? 0 : 180, dir === 'F' ? 180 : 0, dir, dur, cb);
    return true;
  }

  function markFlipped() { body.classList.add('flipped-once'); }

  /* ================= HUD ================= */
  var dotEls = [];
  function buildDots() {
    dotsEl.innerHTML = ''; dotEls = [];
    for (var i = 0; i < T; i++) {
      (function (f) {
        var d = document.createElement('button');
        d.className = 'dot'; d.dataset.f = f; d.setAttribute('aria-label', '跳至第 ' + (f + 1) + ' 面');
        d.addEventListener('click', function () { jumpTo(f); });
        dotsEl.appendChild(d); dotEls.push(d);
      })(i);
    }
  }
  function activeFaces() {
    if (mode === 'portrait') return [Math.min(current, T - 1)];
    if (current === 0) return [0];
    if (current >= N) return [T - 1];
    return [2 * current - 1, 2 * current];
  }
  function updateHUD() {
    var acts = activeFaces();
    dotEls.forEach(function (d, i) { d.classList.toggle('on', acts.indexOf(i) >= 0); });
    btnPrev.classList.toggle('off', current === 0);
    btnNext.classList.toggle('off', current === N);
    bookEl.classList.toggle('closed', mode === 'landscape' && current === 0);
    bookEl.classList.toggle('ended', mode === 'landscape' && current === N);
  }
  function jumpTo(f) {
    if (animating) return;
    var target = mode === 'portrait' ? f : (f === 0 ? 0 : Math.ceil(f / 2));
    var q = [], steps = target - current;
    while (steps > 0) { q.push('F'); steps--; }
    while (steps < 0) { q.push('B'); steps++; }
    runQueue(q);
  }
  function runQueue(q) {
    if (!q.length) return;
    var d = q.shift();
    flipTo(d, function () { setTimeout(function () { runQueue(q); }, 30); }, 300);
  }

  btnPrev.addEventListener('click', function () { flipTo('B'); });
  btnNext.addEventListener('click', function () { flipTo('F'); });
  addEventListener('keydown', function (e) {
    if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { flipTo('F'); e.preventDefault(); }
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') flipTo('B');
    else if (e.key === 'Home') jumpTo(0);
    else if (e.key === 'End') jumpTo(T - 1);
  });

  /* ================= 指针 / 触摸拖拽 ================= */
  stageEl.addEventListener('pointerdown', function (e) {
    if (animating || drag) return;
    if (e.button !== undefined && e.button !== 0) return;
    var rect = wrapEl.getBoundingClientRect();
    var split = mode === 'landscape' ? rect.left + rect.width / 2 : rect.left + rect.width * 0.3;
    var forward = e.clientX > split;
    if (forward && current >= N) return;
    if (!forward && current <= 0) return;
    drag = {
      leaf: forward ? leaves[current] : leaves[current - 1],
      dir: forward ? 'F' : 'B',
      x0: e.clientX, y0: e.clientY,
      th: forward ? 0 : 180,
      moved: false, vx: 0, lastX: e.clientX, lastT: performance.now()
    };
    body.classList.add('dragging');
    if (drag.dir === 'F' && current === 0) bookEl.classList.remove('closed');
    if (drag.dir === 'B' && current === N) bookEl.classList.remove('ended');
    try { stageEl.setPointerCapture(e.pointerId); } catch (_) {}
    e.preventDefault();
  });

  stageEl.addEventListener('pointermove', function (e) {
    if (!drag) return;
    var dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
    if (!drag.moved && (Math.abs(dx) > 8 || Math.abs(dy) > 10)) drag.moved = true;
    /* 尚未真正翻动时，允许按拖动方向切换正/反向 */
    if (drag.moved) {
      if (drag.dir === 'F' && dx > 12 && drag.th < 8 && current > 0) {
        drag = { leaf: leaves[current - 1], dir: 'B', x0: e.clientX, y0: e.clientY, th: 180, moved: true, vx: drag.vx, lastX: e.clientX, lastT: performance.now() };
      } else if (drag.dir === 'B' && dx < -12 && drag.th > 172 && current < N) {
        drag = { leaf: leaves[current], dir: 'F', x0: e.clientX, y0: e.clientY, th: 0, moved: true, vx: drag.vx, lastX: e.clientX, lastT: performance.now() };
      }
    }
    var span = Math.max(pwPx * 0.8, 170);
    drag.th = drag.dir === 'F'
      ? clamp((drag.x0 - e.clientX) / span * 180, 0, 180)
      : clamp(180 - (e.clientX - drag.x0) / span * 180, 0, 180);
    var now = performance.now(), dt = Math.max(now - drag.lastT, 1);
    drag.vx = (e.clientX - drag.lastX) / dt;
    drag.lastX = e.clientX; drag.lastT = now;
    renderLeaf(drag.leaf, drag.th, true, drag.dir);
  });

  function endDrag() {
    if (!drag) return;
    var d = drag; drag = null;
    body.classList.remove('dragging');
    if (!d.moved) { flipTo(d.dir); return; }
    var fast = d.dir === 'F' ? d.vx < -0.55 : d.vx > 0.55;
    var to;
    if (d.dir === 'F') to = (d.th > 96 || (d.th > 16 && fast)) ? 180 : 0;
    else to = (d.th < 84 || (d.th < 164 && fast)) ? 0 : 180;
    animate(d.leaf, d.th, to, d.dir);
  }
  stageEl.addEventListener('pointerup', endDrag);
  stageEl.addEventListener('pointercancel', endDrag);

  /* ================= 自适应 ================= */
  var rt;
  addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(build, 150); });
  addEventListener('orientationchange', function () { clearTimeout(rt); rt = setTimeout(build, 250); });

  /* ================= 启动 ================= */
  load();
})();
