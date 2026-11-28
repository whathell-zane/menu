/* ============================================================
   render.js — 菜单页面渲染（顾客端与管理后台预览共用）
   约定：每个菜品页固定 ROWS_PER_PAGE 行，每行固定 1 张图
   ============================================================ */
(function (global) {
  'use strict';

  var ROWS_PER_PAGE = 5;
  var ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X',
    'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX'];
  var ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return ESC[c]; }); }
  function escMulti(v) { return esc(v).replace(/\r?\n/g, '<br>'); }
  function uid() { return 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

  function blankRow() { return { n: '', fr: '', d: '', p: '', img: '' }; }
  function blankPage() {
    return { id: uid(), cat: '', title: '', rows: Array.from({ length: ROWS_PER_PAGE }, blankRow) };
  }

  /* 把任意输入整理成完整结构：缺字段补默认值，行数固定为 5 */
  function normalize(raw) {
    var d = (raw && typeof raw === 'object') ? raw : {};
    var cover = Object.assign({
      image: '', est: '', stars: '★★★', name: '', sub: '',
      menu: 'MENU', menuCn: '', edition: '', season: '', bottom: ''
    }, d.cover || {});
    var closing = Object.assign({
      image: '', stars: '★★★', merci: 'MERCI', cn: '', info: '',
      chefLabel: '', sign: '', bottom: ''
    }, d.closing || {});
    var pages = (Array.isArray(d.pages) ? d.pages : []).map(function (p) {
      var q = Object.assign(blankPage(), p || {});
      var rows = Array.isArray(q.rows) ? q.rows : [];
      while (rows.length < ROWS_PER_PAGE) rows.push(blankRow());
      q.rows = rows.slice(0, ROWS_PER_PAGE).map(function (r) { return Object.assign(blankRow(), r || {}); });
      return q;
    });
    return {
      schema: 1,
      updatedAt: d.updatedAt || '',
      house: d.house || '',
      cover: cover,
      pages: pages,
      closing: closing
    };
  }

  /* 生成「面」的序列：封面 + 菜品页 + （必要时补一张空白页）+ 封底
     横屏是双页摊开，总面数必须是偶数，否则封底会落错位置 */
  function buildFaces(data) {
    var faces = [{ type: 'cover' }];
    data.pages.forEach(function (p, i) { faces.push({ type: 'page', page: p, num: i + 1 }); });
    if (((faces.length + 1) & 1) === 1) faces.push({ type: 'blank' });
    faces.push({ type: 'closing' });
    return faces;
  }

  /* opts.assetBase  图片相对路径的前缀（顾客端 './'，后台预览 '../'）
     opts.resolveImg 自定义图片地址解析（后台用于显示尚未上传的本地图片）
     opts.lazy       是否懒加载（默认 true） */
  function faceHTML(face, data, opts) {
    opts = opts || {};
    var base = opts.assetBase || './';
    var resolve = opts.resolveImg || function (src) {
      return /^(https?:)?\/\//i.test(src) ? src : base + src;
    };
    var lazy = opts.lazy === false ? '' : ' loading="lazy" decoding="async"';

    function fullImg(src) {
      if (!src) return '';
      return '<img class="fb-img' + (opts.lazy === false ? ' ld' : '') + '" src="' + esc(resolve(src)) + '" alt=""' + lazy +
        ' onload="this.classList.add(\'ld\')">' + '<div class="fb-veil"></div>';
    }
    function rowImg(src, alt) {
      if (!src) return '';
      return '<img src="' + esc(resolve(src)) + '" alt="' + esc(alt) + '"' + lazy +
        ' onload="this.classList.add(\'ld\');var p=this.previousElementSibling;if(p&&p.classList.contains(\'ph\'))p.style.display=\'none\'"' +
        ' onerror="this.remove()">';
    }

    if (face.type === 'cover') {
      var c = data.cover;
      return '<div class="pg cover' + (c.image ? ' has-img' : '') + '">' +
        fullImg(c.image) +
        '<div class="cv-sec"><div class="cv-est">' + esc(c.est) + '</div><div class="cv-stars">' + esc(c.stars) + '</div></div>' +
        '<div class="cv-sec"><h1 class="cv-name">' + esc(c.name) + '</h1>' +
        '<div class="cv-sub">' + esc(c.sub) + '</div>' +
        '<div class="cv-rule"><i></i><b></b><i></i></div>' +
        '<div class="cv-menu">' + esc(c.menu) + '</div>' +
        '<div class="cv-menu-cn">' + esc(c.menuCn) + '</div>' +
        '<div class="cv-edition">' + esc(c.edition) + '</div>' +
        '<div class="cv-season">' + esc(c.season) + '</div></div>' +
        '<div class="cv-sec"><div class="cv-bottom">' + esc(c.bottom) + '</div></div>' +
        '</div>';
    }

    if (face.type === 'page') {
      var p = face.page;
      var rows = p.rows.map(function (r) {
        var empty = !r.n && !r.fr && !r.d && !r.p && !r.img;
        if (empty) return '<div class="dish empty"></div>';
        return '<div class="dish">' +
          '<div class="dish-img"><div class="ph"><i></i></div>' + rowImg(r.img, r.n) + '</div>' +
          '<div class="d-body">' +
          '<div class="d-head"><span class="d-name">' + esc(r.n) + '</span><span class="d-lead"></span><span class="d-price">' + esc(r.p) + '</span></div>' +
          '<div class="d-fr">' + esc(r.fr) + '</div>' +
          '<div class="d-desc">' + esc(r.d) + '</div>' +
          '</div></div>';
      }).join('');
      return '<div class="pg">' +
        '<header><div class="ph-cat">' + esc(p.cat) + '</div>' +
        '<div class="ph-title">' + esc(p.title) + '</div>' +
        '<div class="orn"><i></i><b></b><i></i></div></header>' +
        '<div class="dishes">' + rows + '</div>' +
        '<footer><div class="pf"><i></i><b>' + (ROMAN[face.num - 1] || face.num) + '</b><i></i></div>' +
        '<div class="pf-house">' + esc(data.house) + '</div></footer>' +
        '</div>';
    }

    if (face.type === 'blank') return '<div class="pg blank"></div>';

    var cl = data.closing;
    return '<div class="pg closing closing-c' + (cl.image ? ' has-img' : '') + '">' +
      fullImg(cl.image) +
      '<div class="cv-sec"><div class="cl-stars">' + esc(cl.stars) + '</div></div>' +
      '<div class="cv-sec"><div class="cl-merci">' + esc(cl.merci) + '</div>' +
      '<div class="cl-cn">' + esc(cl.cn) + '</div>' +
      '<div class="orn" style="width:200px;margin:16px auto"><i></i><b></b><i></i></div>' +
      '<div class="cl-info">' + escMulti(cl.info) + '</div></div>' +
      '<div class="cv-sec"><div class="cl-chef">' + esc(cl.chefLabel) + '</div>' +
      '<div class="cl-sign">' + esc(cl.sign) + '</div>' +
      '<div style="height:10px"></div>' +
      '<div class="cl-bottom">' + esc(cl.bottom) + '</div></div>' +
      '</div>';
  }

  global.MenuRender = {
    ROWS_PER_PAGE: ROWS_PER_PAGE,
    esc: esc,
    uid: uid,
    blankRow: blankRow,
    blankPage: blankPage,
    normalize: normalize,
    buildFaces: buildFaces,
    faceHTML: faceHTML
  };
})(window);
