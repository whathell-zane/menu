/* ============================================================
   admin.js — 菜单管理后台
   原理：本页是静态页面，靠 GitHub 官方接口读写仓库里的
         data/menu.json（菜单文字）和 images/（图片）。
         每次发布只产生一次提交，GitHub Pages 随之自动重新发布。
   ============================================================ */
(function () {
  'use strict';
  var R = window.MenuRender;
  var CFG = {
    owner: 'whathell-zane',
    repo: 'menu',
    branch: 'main',
    dataPath: 'data/menu.json',
    imageDir: 'images'
  };
  var API = 'https://api.github.com';
  var LS_TOKEN = 'menuAdmin.token';
  var LS_DRAFT = 'menuAdmin.draft';
  var MAX_SIDE = 1000;      // 上传图片最长边像素
  var JPEG_Q = 0.85;        // 上传图片压缩质量

  var token = localStorage.getItem(LS_TOKEN) || '';
  var data = null;          // 正在编辑的数据
  var repoData = null;      // 仓库里当前的版本（用于判断是否有修改）
  var faces = [];
  var sel = 0;
  var pending = {};         // 尚未上传的图片：路径 -> { dataUrl, url }
  var busy = false;
  var pickTarget = '';
  var draftTimer = 0;

  var $ = function (s) { return document.querySelector(s); };
  var viewLogin = $('#viewLogin'), viewApp = $('#viewApp');
  var tokenInput = $('#tokenInput'), btnConnect = $('#btnConnect'), loginMsg = $('#loginMsg');
  var repoMeta = $('#repoMeta'), dirtyFlag = $('#dirtyFlag'), pageList = $('#pageList'), editor = $('#editor');
  var btnPublish = $('#btnPublish'), logbar = $('#logbar'), logText = $('#logText');
  var modal = $('#modal'), modalBody = $('#modalBody'), modalTitle = $('#modalTitle');
  var fileInput = $('#fileInput');

  /* ================= 工具 ================= */
  var REPO = function () { return '/repos/' + CFG.owner + '/' + CFG.repo; };
  function log(s) { logText.textContent = s; }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function fmtTime(iso) {
    if (!iso) return '-';
    var d = new Date(iso);
    if (isNaN(d)) return iso;
    return d.getFullYear() + '/' + pad(d.getMonth() + 1) + '/' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function stamp() {
    var d = new Date();
    return '' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function getPath(o, p) { return p.split('.').reduce(function (a, k) { return a == null ? a : a[k]; }, o); }
  function setPath(o, p, v) { var ks = p.split('.'), k; while (ks.length > 1) { k = ks.shift(); o = o[k]; } o[ks[0]] = v; }

  function b64(bytes) {
    var s = '', CH = 0x8000;
    for (var i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return btoa(s);
  }
  function strB64(s) { return b64(new TextEncoder().encode(s)); }
  function b64ToStr(s) { return new TextDecoder().decode(Uint8Array.from(atob(String(s).replace(/\s+/g, '')), function (c) { return c.charCodeAt(0); })); }
  function dataUrlBlob(u) {
    var b = atob(u.split(',')[1]), a = new Uint8Array(b.length);
    for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i);
    return new Blob([a], { type: 'image/jpeg' });
  }
  /* 把压缩后的图片（data: 地址）转成 GitHub 接口需要的 base64 */
  function dataUrlB64(u) {
    var b = atob(u.split(',')[1]), a = new Uint8Array(b.length);
    for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i);
    return b64(a);
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  /* 把 GitHub 的报错翻译成能照着做的提示 */
  function friendly(e) {
    var m = (e && e.message) || String(e);
    if (e && e.status === 401) return '密钥无效或已过期，请到 GitHub 重新生成后再试';
    if (e && (e.status === 403 || e.status === 404)) return '没有权限访问仓库。请确认密钥的 Repository access 里勾选了 menu，且 Permissions → Contents 为 Read and write';
    if (/Failed to fetch|NetworkError|load failed/i.test(m)) return '无法连接 GitHub 接口，请检查网络后重试';
    return m;
  }

  function api(path, opts) {
    opts = opts || {};
    return fetch(API + path, {
      method: opts.method || 'GET',
      headers: {
        'Authorization': 'Bearer ' + token,
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json'
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined
    }).then(function (res) {
      if (res.status === 204) return null;
      return res.json().catch(function () { return {}; }).then(function (j) {
        if (!res.ok) { var e = new Error(j.message || ('GitHub 接口错误 HTTP ' + res.status)); e.status = res.status; throw e; }
        return j;
      });
    });
  }

  /* ================= 连接 ================= */
  function connect() {
    token = tokenInput.value.trim();
    loginMsg.className = 'msg';
    if (!token) { loginMsg.textContent = '请先粘贴密钥'; return; }
    loginMsg.textContent = '正在验证密钥…';
    btnConnect.disabled = true;
    api(REPO()).then(function (repo) {
      if (!repo.permissions || !repo.permissions.push) {
        throw new Error('密钥没有这个仓库的写入权限。请确认 Permissions → Contents 为 Read and write');
      }
      localStorage.setItem(LS_TOKEN, token);
      return loadData();
    }).then(function () {
      showApp();
    }).catch(function (e) {
      loginMsg.className = 'msg err';
      loginMsg.textContent = friendly(e);
    }).finally(function () { btnConnect.disabled = false; });
  }

  function showApp() {
    viewLogin.classList.add('hidden');
    viewApp.classList.remove('hidden');
    repoMeta.textContent = CFG.owner + '/' + CFG.repo + ' · 已连接';
  }

  function loadData() {
    log('正在读取菜单数据…');
    return api(REPO() + '/contents/' + CFG.dataPath + '?ref=' + CFG.branch).then(function (j) {
      data = R.normalize(JSON.parse(b64ToStr(j.content)));
      repoData = clone(data);
      faces = R.buildFaces(data);
      sel = 0;
      restoreDraft();
      renderList(); renderForm(); updateDirty();
      log('已读取：' + data.pages.length + ' 个菜品页 · 数据更新于 ' + fmtTime(data.updatedAt));
    });
  }

  /* ================= 草稿（只存本机浏览器） ================= */
  function isDirty() { return !!data && JSON.stringify(data) !== JSON.stringify(repoData); }
  function updateDirty() { dirtyFlag.textContent = isDirty() || Object.keys(pending).length ? '● 有未发布的修改' : ''; }

  function saveDraft() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(function () {
      if (!data) return;
      try {
        if (isDirty() || Object.keys(pending).length) {
          var p = {};
          Object.keys(pending).forEach(function (k) { p[k] = pending[k].dataUrl; });
          localStorage.setItem(LS_DRAFT, JSON.stringify({ data: data, pending: p, at: Date.now() }));
        } else {
          localStorage.removeItem(LS_DRAFT);
        }
      } catch (e) { log('提示：浏览器草稿保存失败（存储空间不足），请及时发布'); }
    }, 600);
  }

  function restoreDraft() {
    var raw = localStorage.getItem(LS_DRAFT);
    if (!raw) return;
    try {
      var d = JSON.parse(raw);
      if (!d || !d.data) return;
      if (!confirm('检测到上次未发布的草稿（保存于 ' + fmtTime(d.at) + '）。\n点「确定」恢复草稿，点「取消」丢弃并使用网站上的版本。')) {
        localStorage.removeItem(LS_DRAFT);
        return;
      }
      data = R.normalize(d.data);
      Object.keys(d.pending || {}).forEach(function (k) {
        pending[k] = { dataUrl: d.pending[k], url: URL.createObjectURL(dataUrlBlob(d.pending[k])) };
      });
      faces = R.buildFaces(data);
      log('已恢复草稿');
    } catch (e) { localStorage.removeItem(LS_DRAFT); }
  }

  /* 数据里已经不再引用的待上传图片，连同本地副本一起清掉 */
  function prunePending() {
    var used = collectImages(data);
    Object.keys(pending).forEach(function (k) {
      if (used.indexOf(k) < 0) { URL.revokeObjectURL(pending[k].url); delete pending[k]; }
    });
  }

  function afterChange() { prunePending(); faces = R.buildFaces(data); renderList(); updateDirty(); saveDraft(); }

  /* ================= 左侧页面列表 ================= */
  function renderList() {
    var html = '';
    faces.forEach(function (f, i) {
      var label, sub;
      if (f.type === 'cover') { label = '封面'; sub = data.cover.name || '未命名'; }
      else if (f.type === 'closing') { label = '封底'; sub = data.closing.merci || ''; }
      else if (f.type === 'blank') { label = '空白页'; sub = '为横屏双页对齐自动补充'; }
      else { label = '第 ' + f.num + ' 页'; sub = (f.page.cat ? f.page.cat + ' · ' : '') + (f.page.title || '未命名'); }
      var btns = f.type === 'page'
        ? '<span class="pg-btns"><button type="button" data-act="up" data-i="' + i + '" title="上移">↑</button>' +
          '<button type="button" data-act="down" data-i="' + i + '" title="下移">↓</button>' +
          '<button type="button" class="danger" data-act="del" data-i="' + i + '" title="删除此页">×</button></span>'
        : '';
      html += '<li class="' + (i === sel ? 'on ' : '') + (f.type === 'blank' ? 'blank' : '') + '">' +
        '<button type="button" class="pg-sel" data-act="sel" data-i="' + i + '">' +
        '<span class="pg-label">' + R.esc(label) + '</span><span class="pg-sub">' + R.esc(sub) + '</span></button>' + btns + '</li>';
    });
    pageList.innerHTML = html;
    var cur = pageList.querySelector('li.on');
    if (cur) cur.scrollIntoView({ block: 'nearest' });
  }

  /* ================= 右侧编辑表单 ================= */
  function displayUrl(src) {
    if (!src) return '';
    if (pending[src]) return pending[src].url;
    return /^(https?:)?\/\//i.test(src) ? src : '../' + src;
  }
  function field(label, bind, value, opt) {
    opt = opt || {};
    return '<label class="' + (opt.span ? 'span2' : '') + '">' + R.esc(label) +
      '<input type="text" data-bind="' + bind + '" value="' + R.esc(value == null ? '' : value) + '"' +
      (opt.max ? ' maxlength="' + opt.max + '"' : '') + ' placeholder="' + R.esc(opt.ph || '') + '">' +
      (opt.hint ? '<span class="hint">' + R.esc(opt.hint) + '</span>' : '') + '</label>';
  }
  function thumbHTML(bind, src, big) {
    var url = displayUrl(src);
    return '<div class="thumb' + (big ? ' big' : '') + '">' +
      (url ? '<img src="' + R.esc(url) + '" alt="">' : '<span class="noimg">未设置图片</span>') +
      '<div class="thumb-btns"><button type="button" data-act="pick" data-target="' + bind + '">上传图片</button>' +
      (src ? '<button type="button" data-act="clearimg" data-target="' + bind + '">移除</button>' : '') +
      '</div></div>';
  }

  function renderForm() {
    if (!data) return;
    var f = faces[sel];
    if (!f) { editor.innerHTML = ''; return; }
    var h = '';

    if (f.type === 'cover') {
      var c = data.cover;
      h += '<div class="card"><div class="card-h">封面图（可选）</div><div class="cover-img-row">' +
        thumbHTML('image', c.image, true) +
        '<div class="tip">图片会铺满整页，文字压在图片上方并自动加一层浅色保护。<br>建议竖版照片，上传时自动压缩到最长边 ' + MAX_SIDE + ' 像素。</div></div></div>';
      h += '<div class="card"><div class="card-h">封面文字</div><div class="grid2">' +
        field('顶部一行（如创立年份）', 'cover.est', c.est, { max: 40 }) +
        field('星标（如 ★★★）', 'cover.stars', c.stars, { max: 6 }) +
        field('店名（大标题）', 'cover.name', c.name, { span: true, max: 16 }) +
        field('副标题（外文）', 'cover.sub', c.sub, { span: true, max: 40 }) +
        field('「MENU」字样', 'cover.menu', c.menu, { max: 12 }) +
        field('菜单中文名', 'cover.menuCn', c.menuCn, { max: 12 }) +
        field('版本说明', 'cover.edition', c.edition, { max: 48 }) +
        field('季节 / 年份', 'cover.season', c.season, { max: 32 }) +
        field('底部一行', 'cover.bottom', c.bottom, { span: true, max: 48 }) +
        '</div></div>';
      h += '<div class="card"><div class="card-h">全局</div><div class="grid2">' +
        field('每个菜品页页脚的店名', 'house', data.house, { max: 30 }) +
        '</div></div>';
    }

    else if (f.type === 'closing') {
      var cl = data.closing;
      h += '<div class="card"><div class="card-h">封底图（可选）</div><div class="cover-img-row">' +
        thumbHTML('image', cl.image, true) + '<div class="tip">同封面图，铺满整页。</div></div></div>';
      h += '<div class="card"><div class="card-h">封底文字</div><div class="grid2">' +
        field('星标', 'closing.stars', cl.stars, { max: 6 }) +
        field('主标题（外文，如 MERCI）', 'closing.merci', cl.merci, { max: 16 }) +
        field('中文标题', 'closing.cn', cl.cn, { span: true, max: 16 }) +
        '<label class="span2">地址 / 电话 / 营业时间（每行一条）<textarea data-bind="closing.info" rows="4">' + R.esc(cl.info) + '</textarea></label>' +
        field('署名头衔', 'closing.chefLabel', cl.chefLabel, { max: 40 }) +
        field('署名', 'closing.sign', cl.sign, { max: 20 }) +
        field('底部一行', 'closing.bottom', cl.bottom, { span: true, max: 48 }) +
        '</div></div>';
    }

    else if (f.type === 'blank') {
      h += '<div class="card"><div class="empty-note">这是自动补充的空白页：横屏时书本按两页摊开，总页数需要是偶数，封底才能落在正确的一侧。<br>不需要编辑；把菜品页数量改成奇数，它就会自动消失。</div></div>';
    }

    else {
      var p = f.page;
      h += '<div class="card"><div class="card-h">页眉 · 第 ' + f.num + ' 页</div><div class="grid2">' +
        field('页眉外文（分类名）', 'cat', p.cat, { max: 24 }) +
        field('页眉中文（标题）', 'title', p.title, { max: 12 }) +
        '</div></div>';
      h += '<div class="card"><div class="card-h">菜品 · 固定 ' + R.ROWS_PER_PAGE + ' 行，每行 1 张图</div>';
      p.rows.forEach(function (r, k) {
        h += '<div class="rowp"><div class="row-no">' + (k + 1) + '</div>' +
          thumbHTML('rows.' + k + '.img', r.img, false) +
          '<div class="fields"><div class="grid3">' +
          field('菜名', 'rows.' + k + '.n', r.n, { max: 12, hint: '过长会显示不全' }) +
          field('价格（含货币符号）', 'rows.' + k + '.p', r.p, { max: 10 }) +
          field('外文名', 'rows.' + k + '.fr', r.fr, { max: 40 }) +
          '</div>' +
          field('描述', 'rows.' + k + '.d', r.d, { max: 24, hint: '过长会显示不全' }) +
           '<label>烹饪步骤（纯文字，每行一步，空行分段）<textarea data-bind="rows.' + k + '.steps" rows="6" placeholder="【食材】&#10;主料……&#10;&#10;1. 第一步……&#10;2. 第二步……">' + R.esc(r.steps || '') + '</textarea></label>' +
          '</div></div>';
      });
      h += '<p class="hint">整行留空的行在菜单上不显示，但会保留占位，其他行的位置不变。</p></div>';
    }

    editor.innerHTML = h;
    editor.scrollTop = 0;
  }

  /* 当前选中的面对应的数据对象：封面 / 菜品页 / 封底 */
  function currentObj() {
    var f = faces[sel];
    if (!f) return null;
    if (f.type === 'cover') return data.cover;
    if (f.type === 'closing') return data.closing;
    return f.page || null;
  }
  function writeField(key, value) {
    var f = faces[sel];
    if (key === 'house') { data.house = value; return; }
    if (f.type === 'cover') setPath(data.cover, key.replace(/^cover\./, ''), value);
    else if (f.type === 'closing') setPath(data.closing, key.replace(/^closing\./, ''), value);
    else setPath(currentObj(), key, value);
  }

  /* ================= 事件 ================= */
  editor.addEventListener('input', function (e) {
    var el = e.target.closest('[data-bind]');
    if (!el || !data) return;
    var key = el.dataset.bind;
    writeField(key, el.value);
    if (key === 'title' || key === 'cat' || key === 'cover.name' || key === 'closing.merci') renderList();
    updateDirty(); saveDraft();
  });

  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-act]');
    if (!b || !data) return;
    var act = b.dataset.act, i = +b.dataset.i;
    if (act === 'sel') { sel = i; renderList(); renderForm(); }
    else if (act === 'up' && i > 1) { movePage(i, -1); }
    else if (act === 'down' && faces[i + 1] && faces[i + 1].type === 'page') { movePage(i, 1); }
    else if (act === 'del') {
      var pg = faces[i].page, idx = data.pages.indexOf(pg);
      if (confirm('删除「' + (pg.title || '第 ' + faces[i].num + ' 页') + '」？此页的 5 行内容会一并删除，发布后生效。')) {
        data.pages.splice(idx, 1);
        afterChange();
        sel = Math.min(sel, faces.length - 1);
        renderList(); renderForm();
      }
    }
    else if (act === 'pick') { pickTarget = b.dataset.target; fileInput.value = ''; fileInput.click(); }
    else if (act === 'clearimg') {
      var old = getPath(currentObj(), b.dataset.target);
      if (old && pending[old]) { URL.revokeObjectURL(pending[old].url); delete pending[old]; }
      writeField(b.dataset.target, '');
      afterChange(); renderForm();
    }
  });

  function movePage(faceIdx, dir) {
    var pg = faces[faceIdx].page, idx = data.pages.indexOf(pg);
    var j = idx + dir;
    if (j < 0 || j >= data.pages.length) return;
    data.pages.splice(idx, 1); data.pages.splice(j, 0, pg);
    afterChange();
    sel = 1 + j; renderList(); renderForm();
  }

  $('#btnAdd').addEventListener('click', function () {
    if (!data) return;
    data.pages.push(R.blankPage());
    afterChange();
    sel = data.pages.length;      // 新页在 faces 中的位置：封面之后第 n 个
    renderList(); renderForm();
    log('已新增一个菜品页（尚未发布）');
  });

  $('#btnDiscard').addEventListener('click', function () {
    if (busy) return;
    if (!isDirty() && !Object.keys(pending).length) return log('没有未发布的修改');
    if (!confirm('放弃所有未发布的修改，恢复为网站上的版本？')) return;
    Object.keys(pending).forEach(function (k) { URL.revokeObjectURL(pending[k].url); });
    pending = {};
    localStorage.removeItem(LS_DRAFT);
    data = clone(repoData);
    faces = R.buildFaces(data);
    sel = Math.min(sel, faces.length - 1);
    renderList(); renderForm(); updateDirty();
    log('已恢复为网站上的版本');
  });

  $('#btnDisconnect').addEventListener('click', function () {
    if (!confirm('清除保存在本机浏览器里的密钥？下次使用需要重新粘贴。')) return;
    localStorage.removeItem(LS_TOKEN);
    location.reload();
  });

  /* ---- 图片：选择后在浏览器里压缩，发布时才上传 ---- */
  function compressImage(file) {
    return new Promise(function (ok, no) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        try {
          var w = img.naturalWidth, h = img.naturalHeight;
          var k = Math.min(1, MAX_SIDE / Math.max(w, h));
          w = Math.max(1, Math.round(w * k)); h = Math.max(1, Math.round(h * k));
          var c = document.createElement('canvas'); c.width = w; c.height = h;
          c.getContext('2d').drawImage(img, 0, 0, w, h);
          var dataUrl = c.toDataURL('image/jpeg', JPEG_Q);
          ok({ dataUrl: dataUrl, w: w, h: h, size: Math.round(dataUrl.length * 0.75) });
        } catch (err) { no(new Error('图片处理失败，请换一张试试')); }
        URL.revokeObjectURL(url);
      };
      img.onerror = function () { URL.revokeObjectURL(url); no(new Error('这张图片无法读取')); };
      img.src = url;
    });
  }

  fileInput.addEventListener('change', function () {
    var file = fileInput.files && fileInput.files[0];
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { alert('只支持 JPG、PNG、WebP 格式的图片'); return; }
    if (file.size > 20 * 1024 * 1024) { alert('图片超过 20MB，请换一张小一点的'); return; }
    log('正在处理图片…');
    compressImage(file).then(function (out) {
      var name = CFG.imageDir + '/' + stamp() + '-' + Math.random().toString(36).slice(2, 6) + '.jpg';
      pending[name] = { dataUrl: out.dataUrl, url: URL.createObjectURL(dataUrlBlob(out.dataUrl)) };
      writeField(pickTarget, name);
      afterChange(); renderForm();
      log('图片已加入（发布时才会上传）：' + out.w + '×' + out.h + '，约 ' + Math.round(out.size / 1024) + ' KB');
    }).catch(function (e) { alert(e.message); log(e.message); });
  });

  /* ---- 预览 ---- */
  $('#btnPreview').addEventListener('click', function () {
    if (!data) return;
    var f = faces[sel];
    modalTitle.textContent = '预览 · 与网站页面 1:1（第 ' + (sel + 1) + ' 面）';
    modalBody.innerHTML = '<div class="pv-scale"><div class="pv-page"><div class="face">' +
      R.faceHTML(f, data, { assetBase: '../', resolveImg: displayUrl, lazy: false }) +
      '</div></div></div>';
    modal.classList.remove('hidden');
    var s = Math.min(1, (innerHeight - 110) / 600);
    modalBody.querySelector('.pv-scale').style.transform = 'scale(' + s + ')';
  });
  function closeModal() { modal.classList.add('hidden'); modalBody.innerHTML = ''; }
  $('#modalClose').addEventListener('click', closeModal);
  modal.addEventListener('click', function (e) { if (e.target === modal) closeModal(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeModal(); });

  /* ================= 发布 ================= */
  function collectImages(d) {
    var out = [];
    if (d.cover.image) out.push(d.cover.image);
    if (d.closing.image) out.push(d.closing.image);
    d.pages.forEach(function (p) { p.rows.forEach(function (r) { if (r.img) out.push(r.img); }); });
    return out;
  }

  /* 用 Git Data API 把多个文件合成一次提交（只触发一次网站重新发布） */
  async function commitFiles(files, message) {
    var tree = [];
    for (var i = 0; i < files.length; i++) {
      log('正在上传 ' + (i + 1) + ' / ' + files.length + '…');
      var blob = await api(REPO() + '/git/blobs', { method: 'POST', body: { content: files[i].content, encoding: 'base64' } });
      tree.push({ path: files[i].path, mode: '100644', type: 'blob', sha: blob.sha });
    }
    var ref = await api(REPO() + '/git/ref/heads/' + CFG.branch);
    var commit = await api(REPO() + '/git/commits/' + ref.object.sha);
    var newTree = await api(REPO() + '/git/trees', { method: 'POST', body: { base_tree: commit.tree.sha, tree: tree } });
    var newCommit = await api(REPO() + '/git/commits', { method: 'POST', body: { message: message, tree: newTree.sha, parents: [ref.object.sha] } });
    await api(REPO() + '/git/refs/heads/' + CFG.branch, { method: 'PATCH', body: { sha: newCommit.sha } });
    return newCommit.sha;
  }

  /* 轮询线上数据，确认网站已经更新 */
  async function waitLive(updatedAt) {
    var t0 = Date.now();
    while (Date.now() - t0 < 8 * 60 * 1000) {
      await sleep(10000);
      try {
        var res = await fetch('../data/menu.json?t=' + Date.now(), { cache: 'no-store' });
        if (res.ok && (await res.json()).updatedAt === updatedAt) return true;
      } catch (e) { /* 网站尚未更新，继续等 */ }
      log('已提交，等待网站更新… 已等待 ' + Math.round((Date.now() - t0) / 1000) + ' 秒');
    }
    return false;
  }

  function setBusy(v) {
    busy = v;
    btnPublish.disabled = v;
    $('#btnDiscard').disabled = v;
    logbar.classList.toggle('busy', v);
  }

  $('#btnPublish').addEventListener('click', function () {
    if (busy || !data) return;
    var used = collectImages(data);
    var upload = Object.keys(pending).filter(function (p) { return used.indexOf(p) >= 0; });
    if (!isDirty() && !upload.length) return log('没有需要发布的修改');
    if (!confirm('即将发布到网站：' + (upload.length ? '上传 ' + upload.length + ' 张图片，' : '') + '更新菜单数据。\n确认发布？')) return;

    setBusy(true);
    var publishedAt = new Date().toISOString();
    (async function () {
      var files = [];
      for (var i = 0; i < upload.length; i++) {
        var p = upload[i];
        files.push({ path: p, content: await dataUrlB64(pending[p].dataUrl) });
      }
      data.updatedAt = publishedAt;
      files.push({ path: CFG.dataPath, content: strB64(JSON.stringify(data, null, 2) + '\n') });
      await commitFiles(files, 'Update menu via admin (' + fmtTime(publishedAt) + ')');
      repoData = clone(data);
      updateDirty();
      log('已提交到仓库，等待网站更新（通常 30 秒到 1 分钟）…');
      var live = await waitLive(publishedAt);
      /* 等待期间如果没有新的修改，就清掉已上传图片的本地副本并重绘表单；
         有新修改则原样保留，避免打断正在编辑的内容 */
      if (!isDirty()) {
        used.forEach(function (k) { if (pending[k]) { URL.revokeObjectURL(pending[k].url); delete pending[k]; } });
        localStorage.removeItem(LS_DRAFT);
        renderForm();
      }
      updateDirty();
      log(live ? '✓ 网站已更新，可以点「打开网站」查看' : '已提交，但网站更新较慢，请稍后打开网站确认');
    })().catch(function (e) {
      log('发布失败：' + friendly(e));
      alert('发布失败：' + friendly(e) + '\n\n你的修改仍保留在页面上，可以稍后重试。');
    }).finally(function () { setBusy(false); });
  });

  /* 离开页面前提醒（草稿已自动保存在本机） */
  addEventListener('beforeunload', function (e) {
    if (isDirty() || Object.keys(pending).length) { e.preventDefault(); e.returnValue = ''; }
  });

  /* ================= 启动 ================= */
  btnConnect.addEventListener('click', connect);
  tokenInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') connect(); });
  if (token) { tokenInput.value = token; connect(); }
})();
