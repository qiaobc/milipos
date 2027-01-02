/* 手机收银台（/m/pos.html）—— 安卓收款机 / 手机端收款用，直连 /api/pos/* 同一套接口 */
(function () {
  'use strict';

  var S = {
    token: localStorage.getItem('m_token') || '',
    me: null,
    storeId: 0,
    storeName: '',
    products: [],
    idx: {},
    cats: [],
    cat: 0,
    kw: '',
    view: [],
    shown: 0,
    cart: [],
    member: null,
    methods: [],
    shift: null,
    quote: null,
    payable: 0,
    payLines: [],
    busy: false,
    holdKey: ''
  };
  try { S.me = JSON.parse(localStorage.getItem('m_me') || 'null'); } catch (e) { S.me = null; }

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var toastEl, maskEl, maskN = 0;

  /* 老安卓 WebView 没有 Element.closest，补一个，避免整页点击失效 */
  if (window.Element && !Element.prototype.closest) {
    Element.prototype.closest = function (sel) {
      var el = this;
      while (el && el.nodeType === 1) {
        if ((el.matches || el.msMatchesSelector || el.webkitMatchesSelector).call(el, sel)) return el;
        el = el.parentElement;
      }
      return null;
    };
  }

  /* ---------------- 基础工具 ---------------- */
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function amt(v) { return num(v).toFixed(2); }
  function r2(v) { return Math.round(num(v) * 100) / 100; }
  function r3(v) { return Math.round(num(v) * 1000) / 1000; }
  function isHQ() { return !!(S.me && S.me.isHeadquarters); }
  function can(perm) {
    var ps = (S.me && S.me.permissions) || [];
    return ps.indexOf('*') >= 0 || ps.indexOf(perm) >= 0;
  }
  function toast(msg, isErr) {
    toastEl.textContent = msg;
    toastEl.className = 'show' + (isErr ? ' err' : '');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { toastEl.className = ''; }, 2200);
  }
  function showMask() { maskN++; maskEl.classList.remove('hide'); }
  function hideMask() { maskN = Math.max(0, maskN - 1); if (!maskN) maskEl.classList.add('hide'); }
  function openSheet(id) { $('#' + id).classList.remove('hide'); }
  function closeSheet(id) { $('#' + id).classList.add('hide'); }
  function closeAllSheets() {
    var all = document.querySelectorAll('.sheet');
    for (var i = 0; i < all.length; i++) all[i].classList.add('hide');
  }
  function askConfirm(msg, okText) {
    return new Promise(function (resolve) {
      var d = document.createElement('div');
      d.className = 'sheet';
      d.style.zIndex = 500;
      d.innerHTML = '<div class="sheet-hd"><b>' + esc(msg) + '</b></div>'
        + '<div class="sheet-ft"><button class="btn" data-no>取消</button>'
        + '<button class="btn btn-primary" data-yes>' + esc(okText || '确认') + '</button></div>';
      document.body.appendChild(d);
      d.addEventListener('click', function (e) {
        var t = e.target;
        if (t.hasAttribute('data-yes')) { d.remove(); resolve(true); }
        else if (t.hasAttribute('data-no')) { d.remove(); resolve(false); }
      });
    });
  }

  /* ---------------- 请求 ---------------- */
  function api(path, opt) {
    var o = opt || {};
    var headers = { 'Content-Type': 'application/json' };
    if (S.token) headers.Authorization = 'Bearer ' + S.token;
    if (S.storeId > 0) headers['X-Store-Id'] = String(S.storeId);
    return fetch('/api' + path, {
      method: o.method || 'GET',
      headers: headers,
      body: o.body === undefined ? undefined : JSON.stringify(o.body)
    }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (body) {
        if (res.status === 401 || (body && (body.code === 401 || body.code === 2001))) {
          logout(true);
          throw new Error('登录已过期，请重新登录');
        }
        if (!res.ok) throw new Error((body && (body.message || body.msg)) || ('请求失败 ' + res.status));
        if (!body) throw new Error('返回数据异常');
        if (typeof body.code === 'number' && body.code !== 0) throw new Error(body.message || body.msg || '操作失败');
        return body.data;
      });
    }, function () { throw new Error('网络连接失败，请检查网络或服务器地址'); });
  }

  /* ---------------- 登录 / 启动 ---------------- */
  function doLogin(user, pass) {
    var btn = $('#lgBtn');
    btn.disabled = true;
    btn.textContent = '登录中…';
    return api('/auth/login', { method: 'POST', body: { username: user, password: pass } }).then(function (d) {
      S.token = d.token;
      S.me = d;
      S.storeId = num(d.storeId);
      localStorage.setItem('m_token', d.token);
      localStorage.setItem('m_me', JSON.stringify({
        userId: d.userId, realName: d.realName, username: d.username || user,
        storeId: d.storeId, storeName: d.storeName, userType: d.userType,
        isHeadquarters: d.isHeadquarters, roles: d.roles, permissions: d.permissions
      }));
      enterApp();
    }).then(function () {
      btn.disabled = false; btn.textContent = '登录并开班';
    }, function (e) {
      btn.disabled = false; btn.textContent = '登录并开班';
      toast(e.message || '登录失败', true);
    });
  }

  function logout(silent) {
    S.token = ''; S.me = null; S.cart = []; S.member = null; S.payLines = [];
    localStorage.removeItem('m_token');
    localStorage.removeItem('m_me');
    $('#app').classList.add('hide');
    $('#login').classList.remove('hide');
    closeAllSheets();
    if (!silent) toast('已退出登录');
  }

  function enterApp() {
    $('#login').classList.add('hide');
    $('#app').classList.remove('hide');
    S.storeId = num(S.me && S.me.storeId);
    S.storeName = (S.me && S.me.storeName) || '总部';
    $('#shopName').textContent = S.storeName;
    S.holdKey = 'm_pos_hold_' + (S.storeId || 0);
    showMask();
    ensureStore()
      .then(loadBase)
      .then(function () {
        hideMask();
        initShift();
        var f = $('#scan');
        if (f && !('ontouchstart' in window)) f.focus();
      }, function (e) {
        hideMask();
        toast(e.message || '加载失败', true);
      });
  }

  /* 总部账号：默认落到第一家门店，避免「未指定门店」 */
  function ensureStore() {
    if (S.storeId > 0 || !isHQ()) return Promise.resolve();
    return api('/stores/options').then(function (d) {
      var list = Array.isArray(d) ? d : ((d && (d.list || d.rows)) || []);
      if (!list.length) throw new Error('没有可用门店，请先在后台建门店');
      S.storeId = num(list[0].id || list[0].value);
      S.storeName = list[0].name || list[0].label || ('门店 ' + S.storeId);
      $('#shopName').textContent = S.storeName + '（总部视角）';
      S.stores = list;
    });
  }

  function loadBase() {
    return Promise.all([
      loadCatalog(),
      api('/pos/categories').catch(function () { return []; }),
      api('/pay-method/list').catch(function () { return []; })
    ]).then(function (rs) {
      S.cats = rs[1] || [];
      S.methods = rs[2] || [];
      renderCats();
      filterView();
    });
  }

  /* 商品档案一次性拉全（门店经营范围已由服务端过滤） */
  function loadCatalog() {
    var all = [];
    function page(p) {
      return api('/pos/products?page=' + p + '&page_size=500').then(function (d) {
        var list = (d && d.list) || [];
        all = all.concat(list);
        if (d && d.has_more && p < 20) return page(p + 1);
        S.products = all;
        S.idx = {};
        for (var i = 0; i < all.length; i++) S.idx[num(all[i].sku_id)] = all[i];
        return all;
      });
    }
    return page(1);
  }

  /* ---------------- 商品区 ---------------- */
  function renderCats() {
    var html = '<button class="cat' + (S.cat === 0 ? ' on' : '') + '" data-cat="0">全部</button>';
    for (var i = 0; i < S.cats.length; i++) {
      var c = S.cats[i];
      if (num(c.parent_id) !== 0) continue;
      html += '<button class="cat' + (S.cat === num(c.id) ? ' on' : '') + '" data-cat="' + num(c.id) + '">' + esc(c.name) + '</button>';
    }
    $('#cats').innerHTML = html;
  }

  function matchKw(p) {
    if (!S.kw) return true;
    var k = S.kw.toLowerCase();
    return String(p.name || '').toLowerCase().indexOf(k) >= 0
      || String(p.py_code || '').toLowerCase().indexOf(k) >= 0
      || String(p.bar_code || '').indexOf(k) >= 0
      || String(p.sku_code || '').toLowerCase().indexOf(k) >= 0;
  }

  function filterView() {
    var out = [];
    for (var i = 0; i < S.products.length; i++) {
      var p = S.products[i];
      if (S.cat && num(p.cat_id) !== S.cat) continue;
      if (!matchKw(p)) continue;
      out.push(p);
    }
    S.view = out;
    S.shown = 0;
    renderGrid(true);
  }

  function renderGrid(reset) {
    var grid = $('#grid');
    if (reset) grid.innerHTML = '';
    if (!S.view.length) {
      grid.innerHTML = '<div class="empty">没有匹配的商品</div>';
      return;
    }
    var step = 60;
    var end = Math.min(S.view.length, S.shown + step);
    var html = '';
    for (var i = S.shown; i < end; i++) {
      var p = S.view[i];
      var price = num(p.sale_price);
      var mem = num(p.member_price);
      var stock = num(p.stock_qty);
      var tags = '';
      if (num(p.manage_type) === 2) tags += '<span class="tag">称重</span>';
      if (num(p.is_prize) === 1) tags += '<span class="tag">兑奖</span>';
      html += '<div class="gcard" data-sku="' + num(p.sku_id) + '">'
        + '<span class="st">' + (num(p.manage_type) === 3 ? '服务' : '库存 ' + r3(stock)) + '</span>'
        + '<div class="n">' + tags + esc(p.name) + '</div>'
        + '<div class="sp">' + esc(p.spec || p.unit || '') + '</div>'
        + '<div class="p">¥' + amt(price)
        + (mem > 0 && mem < price ? '<small>会员 ¥' + amt(mem) + '</small>' : '')
        + '</div></div>';
    }
    if (S.shown === 0) grid.innerHTML = html;
    else grid.insertAdjacentHTML('beforeend', html);
    S.shown = end;
    if (S.shown < S.view.length) {
      grid.insertAdjacentHTML('beforeend', '<div class="empty" id="moreTip">上滑加载更多（共 ' + S.view.length + ' 件）</div>');
    }
  }

  /* ---------------- 购物车 ---------------- */
  function cartLine(skuId) {
    for (var i = 0; i < S.cart.length; i++) if (num(S.cart[i].sku_id) === num(skuId)) return S.cart[i];
    return null;
  }

  function addToCart(p, qty) {
    var sku = num(p.sku_id);
    if (!sku) { toast('商品缺少编码，无法开单', true); return; }
    var line = cartLine(sku);
    if (line) {
      line.qty = r3(line.qty + (qty == null ? 1 : qty));
      line.manual = line.manual; // 保持原改价
    } else {
      S.cart.push({
        sku_id: sku,
        name: p.name || '',
        unit: p.unit || '件',
        qty: qty == null ? 1 : qty,
        sale_price: num(p.sale_price),
        member_price: num(p.member_price),
        allow_edit: num(p.allow_price_edit) === 1,
        price: null,        // null = 用档案价/会员价
        manage_type: num(p.manage_type),
        final_price: num(p.sale_price),
        amount: 0
      });
      line = null;
    }
    renderCartBadge();
    recalc();
  }

  function lineAmount(l) {
    if (num(l.amount) > 0) return num(l.amount);
    var unit = l.manual ? num(l.price) : (S.member && num(l.member_price) > 0 ? num(l.member_price) : num(l.sale_price));
    return r2(unit * num(l.qty));
  }

  function cartTotals() {
    var qty = 0, sum = 0;
    for (var i = 0; i < S.cart.length; i++) {
      qty += num(S.cart[i].qty);
      sum += lineAmount(S.cart[i]);
    }
    return { qty: qty, sum: r2(sum) };
  }

  function renderCartBadge() {
    var t = cartTotals();
    var n = 0;
    for (var i = 0; i < S.cart.length; i++) n++;
    $('#cartCount').textContent = '购物车 ' + n + ' 项 / ' + r3(t.qty) + ' 件';
    $('#cartTotal').textContent = '¥' + amt(S.quote ? S.payable : t.sum);
    $('#btnPay').textContent = S.cart.length ? '结算' : '结算';
  }

  function renderCart() {
    var box = $('#cartList');
    if (!S.cart.length) {
      box.innerHTML = '<div class="empty">购物车是空的</div>';
      return;
    }
    var html = '';
    for (var i = 0; i < S.cart.length; i++) {
      var l = S.cart[i];
      var fp = num(l.final_price || l.sale_price);
      html += '<div class="crow">'
        + '<div class="cn"><b>' + esc(l.name) + '</b>'
        + '<span>¥<i class="pr" data-price="' + i + '">' + amt(fp) + '</i> / ' + esc(l.unit)
        + (l.manual ? ' · 已改价' : '') + '</span></div>'
        + '<div class="qty"><button data-minus="' + i + '">−</button>'
        + '<i data-qty="' + i + '">' + r3(l.qty) + '</i>'
        + '<button data-plus="' + i + '">+</button></div>'
        + '<div class="amt">¥' + amt(l.amount) + '</div>'
        + '</div>';
    }
    box.innerHTML = html;
  }

  /* 促销 / 会员价 / 应收：统一走服务端算价，客户端只展示 */
  function recalc() {
    if (S.timer) clearTimeout(S.timer);
    S.timer = setTimeout(function () {
      if (!S.cart.length) {
        S.quote = null; S.payable = 0;
        renderCartBadge();
        return;
      }
      var items = [];
      for (var i = 0; i < S.cart.length; i++) {
        var l = S.cart[i];
        var it = { sku_id: l.sku_id, qty: l.qty, client_id: i + 1 };
        if (l.manual) it.price = num(l.price);
        items.push(it);
      }
      api('/pos/promotion/calc', {
        method: 'POST',
        body: { member_id: S.member ? num(S.member.id || S.member.member_id) : 0, items: items }
      }).then(function (q) {
        S.quote = q;
        S.payable = r2(q.balance);
        var lines = q.lines || [];
        for (var i = 0; i < lines.length; i++) {
          var ln = lines[i];
          var target = S.cart[Number(ln.client_id || 0) - 1];
          if (!target) continue;
          target.final_price = num(ln.final_price);
          target.amount = num(ln.amount);
          target.stamp = ln.stamp || '';
        }
        renderCartBadge();
        if (!$('#cartSheet').classList.contains('hide')) renderCart();
        if (!$('#paySheet').classList.contains('hide')) renderPay();
      }, function (e) {
        toast(e.message || '算价失败', true);
      });
    }, 300);
  }

  /* ---------------- 扫码 ---------------- */
  function scanSubmit() {
    var raw = String($('#scan').value || '').trim();
    if (!raw) { S.kw = ''; filterView(); return; }
    if (/^\d{8,20}$/.test(raw)) {
      showMask();
      api('/pos/product/by-code?code=' + encodeURIComponent(raw)).then(function (d) {
        hideMask();
        var p = (d && (d.product || d)) || null;
        if (!p || !num(p.sku_id)) { toast('商品不存在：' + raw, true); return; }
        var known = S.idx[num(p.sku_id)];
        if (!known) { S.products.push(p); S.idx[num(p.sku_id)] = p; }
        if (d && d.scale_mode && d.scale_qty) {
          addToCart(p, r3(d.scale_qty));
        } else if (d && d.scale_mode && d.scale_amount) {
          addToCart(p, 1);
          var l = cartLine(num(p.sku_id));
          if (l) { l.manual = true; l.price = r2(num(d.scale_amount)); }
          recalc();
        } else if (num(p.manage_type) === 2) {
          askQty(p.name, function (q) { if (q > 0) addToCart(p, q); });
        } else {
          addToCart(p, 1);
        }
        $('#scan').value = '';
      }, function (e) {
        hideMask();
        toast(e.message || '未找到商品', true);
      });
      return;
    }
    S.kw = raw;
    filterView();
  }

  /* ---------------- 数字键盘 ---------------- */
  var kp = { val: '', dec: 2, cb: null };
  function kpOpen(opt) {
    kp.val = opt.value == null ? '' : String(opt.value);
    kp.dec = opt.dec == null ? 2 : opt.dec;
    kp.cb = opt.onOk;
    $('#kpTitle').textContent = opt.title || '输入';
    $('#kpHint').textContent = opt.hint || '';
    renderKp();
    openSheet('kpSheet');
  }
  function renderKp() {
    $('#kpValue').textContent = kp.val || '0';
    var keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'];
    var html = '';
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (k === 'del') html += '<button class="fn" data-k="del">退格</button>';
      else html += '<button data-k="' + k + '">' + k + '</button>';
    }
    $('#kpKeys').innerHTML = html;
  }
  function kpPress(k) {
    if (k === 'del') { kp.val = kp.val.slice(0, -1); }
    else if (k === '.') { if (kp.dec > 0 && kp.val.indexOf('.') < 0) kp.val = (kp.val || '0') + '.'; }
    else {
      var dot = kp.val.indexOf('.');
      if (dot >= 0 && kp.val.length - dot - 1 >= kp.dec) return;
      if (kp.val === '0') kp.val = k;
      else kp.val += k;
    }
    renderKp();
  }
  function kpOk() {
    var v = num(kp.val);
    closeSheet('kpSheet');
    if (kp.cb) kp.cb(v);
  }

  function askQty(name, cb) {
    kpOpen({
      title: '数量 · ' + name, value: '', dec: 3,
      hint: '称重商品按公斤录入，可三位小数',
      onOk: cb
    });
  }

  /* ---------------- 结算 ---------------- */
  function openPay() {
    if (!S.cart.length) { toast('购物车是空的', true); return; }
    closeAllSheets();
    S.payLines = [];
    openSheet('paySheet');
    if (S.quote) { renderPay(); return; }
    S.payable = cartTotals().sum;
    renderPay();
    recalc();
  }

  function paidSum() {
    var s = 0;
    for (var i = 0; i < S.payLines.length; i++) s += num(S.payLines[i].amount);
    return r2(s);
  }

  function renderPay() {
    var paid = paidSum();
    var rest = r2(S.payable - paid);
    $('#payDue').textContent = amt(S.payable);
    $('#payRest').textContent = amt(rest < 0 ? 0 : rest);
    var html = '';
    for (var i = 0; i < S.payLines.length; i++) {
      var p = S.payLines[i];
      html += '<div class="pay-item"><span>' + esc(p.name)
        + '<em>¥' + amt(p.amount) + '</em></span>'
        + '<button class="del" data-delpay="' + i + '">删除</button></div>';
    }
    $('#payList').innerHTML = html;

    var mh = '';
    for (var j = 0; j < S.methods.length; j++) {
      var m = S.methods[j];
      if (m.channel_ready === false) continue;
      var cls = 'pmethod' + (m.behavior_type === 'CASH' ? ' cash' : '');
      mh += '<button class="' + cls + '" data-method="' + j + '">' + esc(m.name) + '</button>';
    }
    if (!mh) mh = '<div class="empty">没有可用的收款方式，请先到后台配置支付方式</div>';
    $('#payMethods').innerHTML = mh;
    $('#btnConfirmPay').textContent = rest > 0.004 ? '还差 ¥' + amt(rest) : '确认收款';
  }

  function addPay(idx) {
    var m = S.methods[idx];
    if (!m) return;
    var rest = r2(S.payable - paidSum());
    if (rest <= 0.004) { toast('已经收够了'); return; }
    if (m.behavior_type === 'MEMBER_BALANCE') {
      if (!S.member) { toast('请先选择会员', true); return; }
      var bal = num(S.member.balance);
      if (bal <= 0) { toast('会员余额为 0', true); return; }
      var use = Math.min(rest, bal);
      S.payLines.push({ pay_type: m.code, name: m.name, amount: r2(use) });
      renderPay();
      return;
    }
    if (m.behavior_type === 'CASH') {
      kpOpen({
        title: '收现金', value: amt(rest), dec: 2, hint: '实收大于应收会自动算找零',
        onOk: function (v) {
          if (v <= 0) return;
          S.payLines.push({ pay_type: m.code, name: m.name, amount: r2(v) });
          renderPay();
        }
      });
      return;
    }
    S.payLines.push({ pay_type: m.code, name: m.name, amount: r2(rest) });
    renderPay();
  }

  function confirmPay() {
    if (S.busy) return;
    var paid = paidSum();
    if (paid + 0.004 < S.payable) { toast('还差 ¥' + amt(S.payable - paid), true); return; }
    S.busy = true;
    showMask();
    var localNo = 'M' + Date.now();
    var items = [];
    for (var i = 0; i < S.cart.length; i++) {
      var l = S.cart[i];
      var it = { sku_id: l.sku_id, qty: l.qty };
      if (l.manual) it.price = num(l.price);
      items.push(it);
    }
    var pays = [];
    for (var j = 0; j < S.payLines.length; j++) {
      pays.push({ pay_type: S.payLines[j].pay_type, amount: num(S.payLines[j].amount) });
    }
    api('/pos/checkout', {
      method: 'POST',
      body: {
        local_order_no: localNo,
        ticket_no: localNo,
        store_id: S.storeId,
        member_id: S.member ? num(S.member.id || S.member.member_id) : 0,
        items: items,
        payments: pays,
        remark: '手机收银台',
        cashier_name: (S.me && S.me.realName) || ''
      }
    }).then(function (d) {
      hideMask(); S.busy = false;
      closeSheet('paySheet');
      showDone(d, paid);
      S.cart = []; S.quote = null; S.payable = 0; S.payLines = [];
      renderCartBadge();
      loadToday();
    }, function (e) {
      hideMask(); S.busy = false;
      toast(e.message || '收款失败', true);
    });
  }

  function showDone(d, paidIn) {
    var change = r2(paidIn - num(d.payable));
    var html = '<div class="done-big"><b>¥' + amt(d.paid != null ? d.paid : d.payable) + '</b><span>实收</span></div>'
      + '<div class="done-row"><span>单号</span><b>' + esc(d.order_no || '') + '</b></div>'
      + '<div class="done-row"><span>应收</span><b>¥' + amt(d.payable) + '</b></div>'
      + (change > 0.004 ? '<div class="done-row"><span>找零</span><b>¥' + amt(change) + '</b></div>' : '')
      + (d.paid_ok === false ? '<div class="done-row" style="color:#b91c1c"><span>提示</span><b>' + esc(d.message || '收款未完成') + '</b></div>' : '');
    $('#doneBody').innerHTML = html;
    openSheet('doneSheet');
  }

  /* ---------------- 会员 ---------------- */
  function memberSearch() {
    var kw = String($('#mbKw').value || '').trim();
    if (!kw) { toast('请输入手机号 / 卡号 / 姓名', true); return; }
    showMask();
    api('/member/search?kw=' + encodeURIComponent(kw)).then(function (d) {
      hideMask();
      var list = Array.isArray(d) ? d : ((d && (d.list || d.rows)) || []);
      if (!list.length) { $('#mbList').innerHTML = '<div class="empty">没有找到会员</div>'; return; }
      var html = '';
      for (var i = 0; i < list.length; i++) {
        var m = list[i];
        html += '<div class="mrow2" data-mb="' + i + '"><b>' + esc(m.name || m.member_name || '')
          + '</b><span>' + esc(m.mobile || m.phone || '') + '　卡号 ' + esc(m.card_no || m.cardNo || '')
          + '　余额 ¥' + amt(m.balance) + '</span></div>';
      }
      $('#mbList').innerHTML = html;
      S.mbList = list;
    }, function (e) { hideMask(); toast(e.message || '查询失败', true); });
  }

  function chooseMember(m) {
    var id = num(m.id || m.member_id);
    api('/member/lookup?member_id=' + id).then(function (d) {
      S.member = d || m;
      renderMemberCard();
      closeSheet('memberSheet');
      recalc();
      toast('已选会员：' + (S.member.name || S.member.member_name || ''));
    }, function () {
      S.member = m;
      renderMemberCard();
      closeSheet('memberSheet');
      recalc();
    });
  }

  function renderMemberCard() {
    var m = S.member;
    if (!m) {
      $('#mbCard').classList.add('hide');
      $('#mbActions').classList.add('hide');
      return;
    }
    $('#mbCard').classList.remove('hide');
    $('#mbActions').classList.remove('hide');
    $('#mbCard').innerHTML = '<b>' + esc(m.name || m.member_name || '') + '</b>'
      + '<div class="row"><span>余额 <i>¥' + amt(m.balance) + '</i></span>'
      + '<span>积分 <i>' + num(m.points) + '</i></span>'
      + '<span>' + esc(m.level_name || m.category_name || m.card_no || '') + '</span></div>';
  }

  function memberRecharge() {
    if (!S.member) { toast('请先选择会员', true); return; }
    kpOpen({
      title: '会员充值', value: '', dec: 2, hint: '默认现金充值',
      onOk: function (v) {
        if (v <= 0) return;
        showMask();
        api('/member/recharge', {
          method: 'POST',
          body: { member_id: num(S.member.id || S.member.member_id), amount: v, pay_type: 'CASH', remark: '手机收银台充值' }
        }).then(function (d) {
          hideMask();
          toast('充值成功 ¥' + amt(v));
          if (d && d.member) S.member = d.member;
          renderMemberCard();
        }, function (e) { hideMask(); toast(e.message || '充值失败', true); });
      }
    });
  }

  /* ---------------- 班次 ---------------- */
  function initShift() {
    api('/pos/shift/current').then(function (s) {
      S.shift = s || null;
      paintShift();
      if (!S.shift) openShiftDialog(true);
    }, function () {});
    loadToday();
  }

  function paintShift() {
    var t = S.shift
      ? ('班次 ' + (S.shift.shift_no || '') + ' · 备用金 ¥' + amt(S.shift.begin_cash))
      : '未开班';
    $('#shiftInfo').textContent = t;
    $('#mnShiftTxt').textContent = S.shift ? '进行中' : '未开班';
  }

  function openShiftDialog(isOpen) {
    if (isOpen) {
      kpOpen({
        title: '开班备用金', value: '0', dec: 2, hint: '钱箱里的零钱，交班时用于对账',
        onOk: function (v) {
          showMask();
          api('/pos/shift/open', { method: 'POST', body: { begin_cash: v } }).then(function (d) {
            hideMask();
            S.shift = { shift_no: d.shift_no, begin_cash: d.begin_cash };
            paintShift();
            toast('已开班 ' + d.shift_no);
          }, function (e) { hideMask(); toast(e.message || '开班失败', true); });
        }
      });
      return;
    }
    askConfirm('交班后本班次结束，需重新开班才能继续收款', '交班').then(function (ok) {
      if (!ok) return;
      kpOpen({
        title: '交班 · 实缴现金', value: '', dec: 2, hint: '按钱箱实际现金填入',
        onOk: function (v) {
          showMask();
          api('/pos/shift/close', { method: 'POST', body: { actual_cash: v } }).then(function (d) {
            hideMask();
            S.shift = null;
            paintShift();
            var html = '<div class="done-big"><b>' + num(d.order_count) + ' 单</b><span>本班单量</span></div>'
              + '<div class="done-row"><span>营业额（净）</span><b>¥' + amt(d.total_amount) + '</b></div>'
              + '<div class="done-row"><span>实缴现金</span><b>¥' + amt(d.actual_cash) + '</b></div>'
              + (num(d.cap_diff_amount) > 0 ? '<div class="done-row" style="color:#b91c1c"><span>瓶盖差额折款</span><b>¥' + amt(d.cap_diff_amount) + '</b></div>' : '')
              + '<div class="done-row"><span>班次号</span><b>' + esc(d.shift_no) + '</b></div>';
            $('#doneBody').innerHTML = html;
            openSheet('doneSheet');
          }, function (e) { hideMask(); toast(e.message || '交班失败', true); });
        }
      });
    });
  }

  function loadToday() {
    api('/pos/today').then(function (d) {
      if (!d) return;
      $('#mnTodayTxt').textContent = num(d.orders) + ' 单 · ¥' + amt(d.amount);
    }, function () {});
  }

  /* ---------------- 挂单 ---------------- */
  function holds() {
    try { return JSON.parse(localStorage.getItem(S.holdKey) || '[]'); } catch (e) { return []; }
  }
  function saveHolds(list) { localStorage.setItem(S.holdKey, JSON.stringify(list)); paintHold(); }
  function paintHold() {
    var n = holds().length;
    $('#mnHoldTxt').textContent = n + ' 单';
  }
  function holdCurrent() {
    if (!S.cart.length) { toast('购物车是空的', true); return; }
    var list = holds();
    list.unshift({ id: Date.now(), time: new Date().toLocaleString(), cart: S.cart, member: S.member });
    saveHolds(list.slice(0, 30));
    S.cart = []; S.member = null; S.quote = null; S.payable = 0;
    renderMemberCard(); renderCartBadge();
    toast('已挂单');
  }
  function resumeHold() {
    var list = holds();
    if (!list.length) { toast('没有挂单'); return; }
    var html = '';
    for (var i = 0; i < list.length; i++) {
      var h = list[i];
      var n = 0, sum = 0;
      for (var j = 0; j < h.cart.length; j++) { n++; sum += num(h.cart[j].amount); }
      html += '<div class="mrow2" data-hold="' + i + '"><b>' + esc(h.time) + '　' + n + ' 项</b>'
        + '<span>约 ¥' + amt(sum) + (h.member ? '　会员 ' + esc(h.member.name || '') : '') + '</span></div>';
    }
    $('#mbList').innerHTML = html;
    $('#mbCard').classList.add('hide');
    $('#mbActions').classList.add('hide');
    S.resumeMode = true;
    openSheet('memberSheet');
  }

  /* ---------------- 渲染入口 ---------------- */
  function bind() {
    $('#loginForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var u = String($('#lgUser').value || '').trim();
      var p = String($('#lgPass').value || '');
      if (!u || !p) { toast('请输入账号和密码', true); return; }
      doLogin(u, p);
    });
    $('#lgServer').addEventListener('click', function () {
      $('#lgServer').textContent = '服务器：' + location.host;
    });

    $('#scan').addEventListener('keydown', function (e) {
      if (e.keyCode === 13) { e.preventDefault(); scanSubmit(); }
    });
    $('#btnScanClear').addEventListener('click', function () {
      $('#scan').value = ''; S.kw = ''; filterView();
    });

    $('#cats').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('.cat') : null;
      if (!b) return;
      S.cat = num(b.getAttribute('data-cat'));
      renderCats();
      filterView();
    });

    $('#grid').addEventListener('click', function (e) {
      var card = e.target.closest ? e.target.closest('.gcard') : null;
      if (!card) return;
      var p = S.idx[num(card.getAttribute('data-sku'))];
      if (!p) return;
      if (num(p.manage_type) === 2) askQty(p.name, function (q) { if (q > 0) addToCart(p, q); });
      else addToCart(p, 1);
    });
    $('#grid').addEventListener('scroll', function () {
      var g = $('#grid');
      if (g.scrollTop + g.clientHeight >= g.scrollHeight - 120 && S.shown < S.view.length) renderGrid(false);
    });

    $('#btnCartOpen').addEventListener('click', function () { renderCart(); openSheet('cartSheet'); });
    $('#btnPay').addEventListener('click', openPay);
    $('#btnHold').addEventListener('click', holdCurrent);
    $('#btnCartPay').addEventListener('click', function () { closeSheet('cartSheet'); openPay(); });
    $('#btnCartClear').addEventListener('click', function () {
      askConfirm('清空购物车？').then(function (ok) { if (ok) { S.cart = []; S.quote = null; S.payable = 0; renderCart(); renderCartBadge(); } });
    });

    $('#cartList').addEventListener('click', function (e) {
      var t = e.target;
      var i;
      if (t.hasAttribute('data-minus')) {
        i = num(t.getAttribute('data-minus'));
        var l1 = S.cart[i];
        if (l1) {
          l1.qty = r3(l1.qty - (l1.manage_type === 2 ? 0.1 : 1));
          if (l1.qty <= 0) S.cart.splice(i, 1);
          renderCart(); renderCartBadge(); recalc();
        }
      } else if (t.hasAttribute('data-plus')) {
        i = num(t.getAttribute('data-plus'));
        var l2 = S.cart[i];
        if (l2) { l2.qty = r3(l2.qty + (l2.manage_type === 2 ? 0.1 : 1)); renderCart(); renderCartBadge(); recalc(); }
      } else if (t.hasAttribute('data-qty')) {
        i = num(t.getAttribute('data-qty'));
        var l3 = S.cart[i];
        if (l3) askQty(l3.name, function (q) { if (q > 0) { l3.qty = r3(q); renderCart(); renderCartBadge(); recalc(); } });
      } else if (t.hasAttribute('data-price')) {
        i = num(t.getAttribute('data-price'));
        var l4 = S.cart[i];
        if (!l4) return;
        if (!l4.allow_edit) { toast('该商品不允许改价', true); return; }
        kpOpen({
          title: '改单价 · ' + l4.name, value: amt(l4.final_price || l4.sale_price), dec: 2,
          hint: '改价后促销不再覆盖本行',
          onOk: function (v) {
            if (v < 0) return;
            l4.manual = true; l4.price = r2(v);
            renderCart(); recalc();
          }
        });
      }
    });

    $('#payList').addEventListener('click', function (e) {
      var t = e.target;
      if (t.hasAttribute('data-delpay')) {
        S.payLines.splice(num(t.getAttribute('data-delpay')), 1);
        renderPay();
      }
    });
    $('#payMethods').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('.pmethod') : null;
      if (!b) return;
      addPay(num(b.getAttribute('data-method')));
    });
    $('#btnConfirmPay').addEventListener('click', confirmPay);

    $('#kpKeys').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button') : null;
      if (!b) return;
      kpPress(b.getAttribute('data-k'));
    });
    $('#kpOk').addEventListener('click', kpOk);
    $('#kpCancel').addEventListener('click', function () { closeSheet('kpSheet'); });

    $('#btnMember').addEventListener('click', function () {
      S.resumeMode = false;
      $('#mbList').innerHTML = '';
      renderMemberCard();
      openSheet('memberSheet');
    });
    $('#mbSearch').addEventListener('click', function () { S.resumeMode = false; memberSearch(); });
    $('#mbKw').addEventListener('keydown', function (e) {
      if (e.keyCode === 13) { e.preventDefault(); S.resumeMode = false; memberSearch(); }
    });
    $('#mbList').addEventListener('click', function (e) {
      var row = e.target.closest ? e.target.closest('.mrow2') : null;
      if (!row) return;
      if (S.resumeMode) {
        var idx = num(row.getAttribute('data-hold'));
        var list = holds();
        var h = list[idx];
        if (!h) return;
        list.splice(idx, 1);
        saveHolds(list);
        S.cart = h.cart; S.member = h.member || null;
        renderMemberCard(); renderCartBadge(); recalc();
        closeSheet('memberSheet');
        toast('已取单');
        return;
      }
      var i = num(row.getAttribute('data-mb'));
      var m = (S.mbList || [])[i];
      if (m) chooseMember(m);
    });
    $('#mbRecharge').addEventListener('click', memberRecharge);
    $('#mbClear').addEventListener('click', function () {
      S.member = null; renderMemberCard(); recalc(); closeSheet('memberSheet');
    });

    $('#btnMenu').addEventListener('click', function () {
      paintHold(); loadToday(); openSheet('menuSheet');
    });
    $('#mnShift').addEventListener('click', function () {
      closeSheet('menuSheet');
      if (S.shift) openShiftDialog(false);
      else openShiftDialog(true);
    });
    $('#mnHoldList').addEventListener('click', function () { closeSheet('menuSheet'); resumeHold(); });
    $('#mnToday').addEventListener('click', function () { closeSheet('menuSheet'); toast($('#mnTodayTxt').textContent); });
    $('#mnManage').addEventListener('click', function () { location.href = '/m/'; });
    $('#mnServer').addEventListener('click', function () { toast('当前服务器：' + location.host); });
    $('#mnLogout').addEventListener('click', function () {
      askConfirm('退出登录？').then(function (ok) { if (ok) logout(); });
    });

    document.body.addEventListener('click', function (e) {
      var c = e.target.getAttribute && e.target.getAttribute('data-close');
      if (c) closeSheet(c);
    });
  }

  /* ---------------- 启动 ---------------- */
  function boot() {
    toastEl = $('#toast');
    maskEl = $('#mask');
    bind();
    paintHold();
    if (S.token && S.me) enterApp();
    else {
      $('#login').classList.remove('hide');
      $('#app').classList.add('hide');
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
