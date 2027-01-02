/* 手机工作台 /m —— 看数据、做业务，不依赖电脑后台 */
(function () {
  'use strict';

  var S = {
    // 1.27.0：手机工作台的登录态只放当前标签页（sessionStorage）。
    // 以前存在 localStorage，手机浏览器从历史记录点开、或者从「最近关闭的页面」恢复，
    // 旧令牌会被直接带进来，不弹账号密码就进后台，日志中心也留不下这次登录。
    // 注意：手机收银台 /m/pos.html 是收银通道，仍用自己的本地令牌，这里不去动它。
    token: (function () {
      try { return sessionStorage.getItem('m_token') || ''; } catch (e) { return ''; }
    })(),
    me: null,
    range: 'today',
    stack: [],
    tab: 'home',
    rows: [],
    pick: null,
    /** 作业门店（开单、会员、库存等具体业务） */
    actStore: 0,
    actStoreName: '',
    /** 看板/报表视角：0 = 全部门店（仅总部账号），其余为门店 id */
    scope: 0,
    scopeName: '',
    stores: [],
    trendMode: 'today'
  };
  try { S.me = JSON.parse(sessionStorage.getItem('m_me') || 'null'); } catch (e) { S.me = null; }
  S.scope = Number(localStorage.getItem('m_scope') || 0) || 0;
  S.actStore = Number(localStorage.getItem('m_store') || 0) || 0;

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var screen, barTitle, barSub, btnBack, tabbar, mask, toastEl;
  var maskN = 0;

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function amt(v) { return num(v).toFixed(2); }
  function r2(v) { return Math.round(num(v) * 100) / 100; }
  function ymd(d) {
    var x = d ? new Date(d) : new Date();
    var p = function (n) { return n < 10 ? '0' + n : '' + n; };
    return x.getFullYear() + '-' + p(x.getMonth() + 1) + '-' + p(x.getDate());
  }

  function toast(msg, isErr) {
    toastEl.textContent = msg;
    toastEl.className = 'show' + (isErr ? ' err' : '');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { toastEl.className = ''; }, 2200);
  }
  function showMask() { maskN++; mask.classList.remove('hide'); }
  function hideMask() { maskN = Math.max(0, maskN - 1); if (!maskN) mask.classList.add('hide'); }

  // 站内确认框（不用系统 confirm，手机上更整齐）
  function askConfirm(msg, okText) {
    return new Promise(function (resolve) {
      var d = document.createElement('div');
      d.className = 'confirm-mask';
      d.innerHTML = '<div class="confirm-box"><div class="t">' + esc(msg) + '</div>' +
        '<div class="b"><button class="btn" data-no>取消</button>' +
        '<button class="btn btn-primary" data-yes>' + esc(okText || '确认') + '</button></div></div>';
      document.body.appendChild(d);
      d.addEventListener('click', function (e) {
        if (e.target.closest('[data-yes]')) { d.remove(); resolve(true); }
        else if (e.target.closest('[data-no]') || e.target === d) { d.remove(); resolve(false); }
      });
    });
  }

  var CHANNEL = { cash: '现金', wechat: '微信', alipay: '支付宝', bank: '银行卡', jucai: '巨彩付', other: '其他', member: '会员储值', stored: '储值卡' };
  function channelName(k) { return CHANNEL[k] || k || '其他'; }

  // 门店口径：门店账号固定本店；总部账号可在看板顶部切换「全部门店 / 具体门店」
  function isHQ() { return !!(S.me && S.me.isHeadquarters); }
  function storeLabel() {
    return S.actStoreName || (S.me && S.me.storeName) || '';
  }
  function scopeLabel() {
    if (!isHQ()) return storeLabel();
    if (!num(S.scope)) return '全部门店';
    return S.scopeName || storeLabel();
  }
  async function ensureStore() {
    if (!isHQ()) {
      S.scope = num(S.me && S.me.storeId);
      S.actStore = S.scope;
      S.actStoreName = (S.me && S.me.storeName) || '';
      S.scopeName = S.actStoreName;
      return;
    }
    if (!S.stores.length) {
      try {
        var opts = (await api('/stores/options')) || [];
        // 总部本身不是经营门店，切换器与开单门店里都不列
        S.stores = opts.filter(function (s) { return num(s.type) !== 1; });
      } catch (e) { S.stores = []; }
    }
    var hit = S.stores.filter(function (s) { return num(s.id) === num(S.actStore); })[0];
    if (!hit && S.stores.length) {
      S.actStore = num(S.stores[0].id);
      S.actStoreName = S.stores[0].name;
    } else if (hit) {
      S.actStoreName = hit.name;
    }
    var sh = S.stores.filter(function (s) { return num(s.id) === num(S.scope); })[0];
    S.scopeName = sh ? sh.name : '';
    if (num(S.scope) && !sh) { S.scope = 0; S.scopeName = ''; }
  }

  /* ---------------- 请求 ---------------- */
  async function api(path, opt) {
    var o = opt || {};
    var headers = { 'Content-Type': 'application/json' };
    if (S.token) headers.Authorization = 'Bearer ' + S.token;
    var sid;
    if (isHQ()) sid = o.scope ? num(S.scope) : (num(S.actStore) || 0);
    else sid = num(S.me && S.me.storeId);
    if (isHQ()) headers['X-Store-Id'] = String(sid);
    else if (sid) headers['X-Store-Id'] = String(sid);
    var res, body;
    try {
      res = await fetch('/api' + path, {
        method: o.method || 'GET',
        headers: headers,
        body: o.body === undefined ? undefined : JSON.stringify(o.body)
      });
    } catch (e) {
      throw new Error('网络连接失败，请检查网络');
    }
    try { body = await res.json(); } catch (e) { body = null; }
    if (res.status === 401 || (body && (body.code === 401 || body.code === 2001))) {
      logout(true);
      throw new Error('登录已过期，请重新登录');
    }
    if (!res.ok) {
      throw new Error((body && (body.message || body.msg)) || ('请求失败 ' + res.status));
    }
    if (!body) throw new Error('返回数据异常');
    if (typeof body.code === 'number' && body.code !== 0) {
      throw new Error(body.message || body.msg || '操作失败');
    }
    return body.data;
  }

  /* ---------------- 登录 ---------------- */
  async function doLogin(user, pass) {
    var data = await api('/auth/login', { method: 'POST', body: { username: user, password: pass } });
    S.token = data.token;
    S.me = data;
    S.actStore = num(data.storeId);
    try {
      sessionStorage.setItem('m_token', data.token);
      sessionStorage.setItem('m_me', JSON.stringify({
        userId: data.userId, realName: data.realName, username: data.username || user,
        storeId: data.storeId, storeName: data.storeName, userType: data.userType,
        isHeadquarters: data.isHeadquarters, roles: data.roles, permissions: data.permissions
      }));
      localStorage.removeItem('m_token'); localStorage.removeItem('m_me');
    } catch (e) { /* 存不上不影响本次使用 */ }
    // 空闲多久自动退出：跟设置中心「无操作自动退出」一致（默认 10 分钟）
    var idleMin = num(data && data.config && data.config.idleLogoutMin);
    S.idleMin = idleMin > 0 ? idleMin : 10;
    enterApp();
  }
  function logout(silent) {
    S.token = ''; S.me = null; S.stack = [];
    stopIdle();
    try {
      sessionStorage.removeItem('m_token'); sessionStorage.removeItem('m_me');
      localStorage.removeItem('m_token'); localStorage.removeItem('m_me');
    } catch (e) { }
    $('#app').classList.add('hide');
    $('#login').classList.remove('hide');
    if (!silent) toast('已退出登录');
  }

  /* ---------------- 无操作自动退出（1.27.0） ----------------
     手机上页面切到后台、放到一边，回来时还是登录态，等于把权限留给别人。
     这里按最后一次操作计时，超过设定分钟就退回登录页；服务端同样按会话空闲判定，
     两边都对得上，页面被浏览器恢复也不会漏。 */
  var idleTimer = null;
  var idleLast = Date.now();
  var IDLE_EVENTS = ['touchstart', 'mousedown', 'keydown', 'scroll', 'wheel'];
  function idleTouch() { idleLast = Date.now(); }
  function startIdle() {
    stopIdle();
    idleLast = Date.now();
    IDLE_EVENTS.forEach(function (ev) { window.addEventListener(ev, idleTouch, { passive: true }); });
    idleTimer = setInterval(function () {
      if (!S.token) { stopIdle(); return; }
      var min = num(S.idleMin) > 0 ? num(S.idleMin) : 10;
      if ((Date.now() - idleLast) / 1000 >= min * 60) {
        stopIdle();
        logout(true);
        toast('连续 ' + min + ' 分钟没有操作，已自动退出，请重新登录', true);
      }
    }, 20000);
  }
  function stopIdle() {
    IDLE_EVENTS.forEach(function (ev) { window.removeEventListener(ev, idleTouch); });
    if (idleTimer) { clearInterval(idleTimer); idleTimer = null; }
  }

  function enterApp() {
    $('#login').classList.add('hide');
    $('#app').classList.remove('hide');
    S.stack = [];
    startIdle();
    ensureStore().then(function () { switchTab('home'); });
  }

  /* ---------------- 导航 ---------------- */
  function setBar(title, sub, canBack) {
    barTitle.innerHTML = esc(title) + (sub ? '<span class="sub">' + esc(sub) + '</span>' : '');
    if (canBack) btnBack.classList.remove('hide'); else btnBack.classList.add('hide');
    showTabs(!canBack);
  }
  function showTabs(show) {
    tabbar.style.display = show ? 'flex' : 'none';
    document.body.classList.toggle('has-tabs', !!show);
    document.body.classList.toggle('no-tabs', !show);
    if (show) {
      Array.prototype.forEach.call(tabbar.children, function (b) {
        b.className = b.getAttribute('data-tab') === S.tab ? 'on' : '';
      });
    }
  }

  function go(name, params, opts) {
    var o = opts || {};
    if (!o.replace) S.stack.push({ name: name, params: params || {} });
    return render(name, params || {}, true);
  }
  function back() {
    S.stack.pop();
    var top = S.stack[S.stack.length - 1];
    if (!top) { switchTab(S.tab); return; }
    render(top.name, top.params, false);
  }
  function switchTab(tab) {
    S.tab = tab;
    S.stack = [];
    showTabs(true);
    var map = { home: ['看板', 'home'], biz: ['业务', 'biz'], member: ['会员', 'memberList'], me: ['我的', 'me'] };
    var m = map[tab] || map.home;
    go(m[1], {}, { replace: true });
  }

  var VIEWS = {};
  function render(name, params, reset) {
    var fn = VIEWS[name];
    if (!fn) return;
    if (reset) screen.scrollTop = 0;
    window.scrollTo(0, 0);
    showMask();
    return Promise.resolve(fn(params)).catch(function (e) {
      screen.innerHTML = '<div class="card"><div class="empty">' + esc(e.message || '加载失败') + '</div></div>';
    }).then(function () { hideMask(); });
  }

  /* ---------------- 看板 ---------------- */
  var RANGES = [['today', '今日'], ['yesterday', '昨日'], ['week', '本周'], ['month', '本月']];

  VIEWS.home = async function () {
    setBar('看板', scopeLabel(), false);
    var hq = isHQ();
    screen.innerHTML =
      (hq ? '<div class="store-bar"><span class="k">门店</span><select id="hmStore">' +
        '<option value="0"' + (!num(S.scope) ? ' selected' : '') + '>全部门店（汇总）</option>' +
        (S.stores || []).map(function (s) {
          return '<option value="' + s.id + '"' + (num(s.id) === num(S.scope) ? ' selected' : '') + '>' + esc(s.name) + '</option>';
        }).join('') + '</select></div>' : '') +
      '<div class="chips" id="hmChips">' + RANGES.map(function (r) {
        return '<button data-r="' + r[0] + '" class="' + (S.range === r[0] ? 'on' : '') + '">' + r[1] + '</button>';
      }).join('') + '</div><div id="hmBody"><div class="card empty">加载中…</div></div>';

    var sel = $('#hmStore');
    if (sel) sel.addEventListener('change', function () {
      S.scope = num(this.value);
      S.scopeName = num(S.scope) ? this.options[this.selectedIndex].text : '';
      localStorage.setItem('m_scope', String(S.scope));
      setBar('看板', scopeLabel(), false);
      render('home', {}, false);
    });
    $('#hmChips').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      S.range = b.getAttribute('data-r');
      render('home', {}, false);
    });

    var sc = { scope: true };
    var trendQ = S.trendMode === 'week'
      ? api('/dashboard/trend', sc).catch(function () { return []; })
      : api('/dashboard/trend-hours?range=' + S.trendMode, sc).catch(function () { return null; });

    var res = await Promise.all([
      api('/dashboard/overview?range=' + S.range, sc),
      api('/dashboard/alerts', sc).catch(function () { return {}; }),
      api('/dashboard/top?dim=category&days=1', sc).catch(function () { return []; }),
      api('/dashboard/top?dim=channel&days=1', sc).catch(function () { return []; }),
      api('/dashboard/top?dim=store&days=1', sc).catch(function () { return []; }),
      trendQ
    ]);
    var ov = res[0], alerts = res[1], cats = res[2], chans = res[3], stores = res[4], trend = res[5];

    var s = ov.sales || {}, c = ov.compare || {}, m = ov.member || {};
    var pct = num(c.netAmountPct);
    var arrow = pct > 0 ? '↑' : (pct < 0 ? '↓' : '');

    var html = '';
    html += '<div class="card kpi-main">' +
      '<div class="lbl">' + esc((ov.label || '今日') + '营业额') + '</div>' +
      '<div class="val"><small>¥</small>' + amt(s.netAmount) + '</div>' +
      '<div class="cmp">实收 ¥' + amt(s.paidAmount) + '　退款 ¥' + amt(s.refundAmount) +
      (pct ? '　<span>' + arrow + Math.abs(pct).toFixed(1) + '% 环比</span>' : '') + '</div>' +
      '</div>';

    html += '<div class="kpi-grid">' +
      kpi('客单数', num(s.orderCount) + ' 单') +
      kpi('客单价', '¥' + amt(s.avgTicket)) +
      kpi('毛利额', '¥' + amt(s.grossProfit)) +
      kpi('毛利率', num(s.grossRate).toFixed(1) + '%') +
      '</div>';

    html += '<div class="card"><div class="card-h"><h3>会员</h3><button class="more" id="hmMem">会员管理</button></div>' +
      '<div class="kpi-grid" style="margin:0;grid-template-columns:repeat(2,minmax(0,1fr))">' +
      kpi('会员总数', num(m.totalCount) + ' 人') +
      kpi('本期新增', num(m.newCount) + ' 人') +
      kpi('累计储值', '¥' + amt(m.rechargeTotal)) +
      kpi('储值余额', '¥' + amt(m.balanceTotal)) +
      '</div></div>';

    // 趋势分析
    var tChips = '<div class="chips small" id="hmTrendChips">' +
      [['today', '今日'], ['yesterday', '昨日'], ['week', '近7日']].map(function (x) {
        return '<button data-t="' + x[0] + '" class="' + (S.trendMode === x[0] ? 'on' : '') + '">' + x[1] + '</button>';
      }).join('') + '</div>';
    var chartHtml = '';
    if (S.trendMode === 'week') {
      var pts = (trend || []).map(function (p) { return { label: String(p.date || '').replace(/\//g, '/'), amount: num(p.amount) }; });
      chartHtml = pts.length ? chartBars(pts, { showEvery: 1, tall: true }) : '<div class="empty" style="padding:14px">近 7 天暂无销售</div>';
    } else {
      var tp = (trend && trend.points) || [];
      chartHtml = tp.length ? chartBars(tp.map(function (p) { return { label: p.label, amount: num(p.amount) }; }), { showEvery: 4, tall: true })
        : '<div class="empty" style="padding:14px">暂无数据</div>';
    }
    html += '<div class="card"><div class="card-h"><h3>趋势分析</h3>' +
      '<span class="tag">' + (S.trendMode === 'week' ? '近 7 天' : (S.trendMode === 'yesterday' ? '昨日分时' : '今日分时')) + '</span></div>' +
      tChips + chartHtml +
      (S.trendMode === 'week' || !trend ? '' : '<div class="chart-sum">合计 ¥' + amt(trend.total) + '　共 ' + num((trend.points || []).reduce(function (a, p) { return a + num(p.count); }, 0)) + ' 单</div>') +
      '</div>';

    // 排行（今日）
    if (hq && !num(S.scope)) {
      html += '<div class="card"><div class="card-h"><h3>门店排行</h3><span class="tag">今日</span></div>' + rankBars(stores) + '</div>';
    }
    html += '<div class="card"><div class="card-h"><h3>类别排行</h3><span class="tag">今日</span></div>' + rankBars(cats) + '</div>';
    html += '<div class="card"><div class="card-h"><h3>收款统计</h3><span class="tag">今日</span></div>' +
      ((chans && chans.length) ? rankBars(chans.map(function (x) { return { name: channelName(x.name), amount: x.amount }; })) : '<div class="empty" style="padding:14px">今日暂无收款</div>') +
      '</div>';

    // 常用报表
    html += '<div class="card"><div class="card-h"><h3>常用报表</h3></div>' +
      '<div class="entry-grid">' +
      entry('reportSales', '销售汇总', 'chart') +
      entry('reportAnalysis', '销售分析', 'chart') +
      entry('reportMember', '会员分析', 'user') +
      entry('reportStock', '进销存月报', 'box') +
      '</div></div>';

    html += '<div class="card"><div class="card-h"><h3>经营提醒</h3><span class="tag">' + esc(alerts.scope === 'store' ? '本店' : '全公司') + '</span></div>' +
      '<div class="alert-grid">' +
      alertCell('临期', alerts.expiringSoon, '') +
      alertCell('已过期', alerts.expired, 'warn') +
      alertCell('缺货', alerts.outOfStock, 'danger') +
      alertCell('负库存', alerts.negativeStock, 'danger') +
      alertCell('可促销', alerts.promoActive, '') +
      alertCell('今日生日', alerts.birthdayToday, '') +
      alertCell('待退款', alerts.pendingRefund, 'warn') +
      alertCell('新品', alerts.newProduct, '') +
      '</div></div>';

    html += '<div class="card-h" style="margin:2px 2px 8px"><h3 style="margin:0;font-size:14px">常用业务</h3><button class="more" id="hmBiz">全部</button></div>' +
      '<div class="entry-grid">' +
      entry('posNew', '开单收银', 'cart') +
      entry('wsNew', '批发开单', 'price') +
      entry('receiptNew', '采购收货', 'in') +
      entry('checkNew', '快速盘点', 'check') +
      entry('distNew', '配送调拨', 'truck') +
      entry('prodNew', '商品建档', 'scan') +
      entry('priceNew', '调价', 'tag') +
      entry('stock', '库存查询', 'box') +
      entry('memberList', '会员充值', 'user') +
      '</div>';

    $('#hmBody').innerHTML = html;

    var tc = $('#hmTrendChips');
    if (tc) tc.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      S.trendMode = b.getAttribute('data-t');
      render('home', {}, false);
    });
    $('#hmMem').addEventListener('click', function () { switchTab('member'); });
    $('#hmBiz').addEventListener('click', function () { switchTab('biz'); });
  };

  /** 柱状图（趋势） */
  function chartBars(points, opts) {
    var o = opts || {};
    var max = Math.max.apply(null, points.map(function (p) { return num(p.amount); }).concat([1]));
    return '<div class="chart' + (o.tall ? ' tall' : '') + '">' + points.map(function (p, i) {
      var h = num(p.amount) > 0 ? Math.max(4, Math.round(num(p.amount) / max * 100)) : 0;
      return '<div class="c"><i style="height:' + h + '%"></i>' +
        '<span>' + (i % (o.showEvery || 1) === 0 ? esc(p.label) : '') + '</span></div>';
    }).join('') + '</div>';
  }

  /** 横向排行条 */
  function rankBars(rows) {
    var list = (rows || []).filter(function (r) { return num(r.amount) > 0; });
    if (!list.length) return '<div class="empty" style="padding:14px">暂无数据</div>';
    var max = Math.max.apply(null, list.map(function (r) { return num(r.amount); }).concat([1]));
    return list.slice(0, 8).map(function (r, i) {
      var w = Math.max(2, Math.round(num(r.amount) / max * 100));
      return '<div class="bar-row"><span class="n">' + (i + 1) + '. ' + esc(r.name) + '</span>' +
        '<span class="bar"><i style="width:' + w + '%"></i></span><span class="v">¥' + amt(r.amount) + '</span></div>';
    }).join('');
  }

  function kpi(lbl, val) {
    return '<div class="kpi"><div class="lbl">' + esc(lbl) + '</div><div class="val">' + esc(val) + '</div></div>';
  }
  function alertCell(lbl, v, cls) {
    return '<button class="' + (cls || '') + '"><b>' + num(v) + '</b><span>' + esc(lbl) + '</span></button>';
  }

  var ICONS = {
    cart: '<path d="M4 5h2l2.2 9.4h8.4L19 8H7"/><circle cx="9.6" cy="18" r="1.4"/><circle cx="16.6" cy="18" r="1.4"/>',
    truck: '<path d="M3 7.5h9.5v7.5H3z"/><path d="M12.5 10.5h3.8l2.7 2.6V15h-6.5"/><circle cx="7" cy="17.4" r="1.5"/><circle cx="16.4" cy="17.4" r="1.5"/>',
    check: '<path d="M5 6.8h14M5 12h14M5 17.2h7"/><path d="M15.4 16.2l2 2L21 14" stroke-width="2"/>',
    scan: '<path d="M4 8.2V5.4h3M20 8.2V5.4h-3M4 15.8v2.8h3M20 15.8v2.8h-3"/><path d="M4 12h16"/>',
    in: '<path d="M12 4v10"/><path d="M8 10.5 12 14.5l4-4"/><path d="M5 18.5h14"/>',
    out: '<path d="M12 18.5V8"/><path d="M8 12 12 8l4 4"/><path d="M5 4.8h14"/>',
    tag: '<path d="M11.2 3.7H5.4A1.7 1.7 0 0 0 3.7 5.4v5.8c0 .5.2.9.5 1.2l7.2 7.2a1.7 1.7 0 0 0 2.4 0l5.8-5.8a1.7 1.7 0 0 0 0-2.4L12.4 4.2a1.7 1.7 0 0 0-1.2-.5z"/><circle cx="7.9" cy="7.9" r="1.2"/>',
    box: '<path d="M4 7.6 12 3.8l8 3.8v8.8L12 20.2 4 16.4z"/><path d="M4 7.6 12 11.4l8-3.8M12 11.4v8.8"/>',
    user: '<circle cx="12" cy="8.4" r="3.5"/><path d="M5 19.6c.9-3.4 3.6-5.3 7-5.3s6.1 1.9 7 5.3"/>',
    list: '<path d="M5 6.5h14M5 12h14M5 17.5h9"/>',
    search: '<circle cx="11" cy="11" r="6.2"/><path d="M15.6 15.6 20 20"/>',
    price: '<path d="M6 18V8M6 8h6a3.5 3.5 0 0 1 0 7H6"/><path d="M16 12v6"/>',
    chart: '<path d="M4 20V5M4 20h16"/><path d="M8.5 20v-6M12.5 20V9.5M16.5 20v-4"/>',
    back: '<path d="M15 5l-7 7 7 7"/>'
  };
  function icon(k) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + (ICONS[k] || ICONS.box) + '</svg>'; }
  function entry(view, label, ic) {
    return '<div class="entry" data-go="' + view + '"><i>' + icon(ic) + '</i><span>' + esc(label) + '</span></div>';
  }

  /* ---------------- 业务总览 ---------------- */
  VIEWS.biz = async function () {
    setBar('业务', storeLabel(), false);
    screen.innerHTML =
      '<div class="card"><div class="card-h"><h3>销售</h3></div><div class="entry-grid">' +
      entry('posNew', '开单收银', 'cart') +
      entry('wsNew', '批发开单', 'price') +
      entry('wsList', '批发单', 'list') +
      '</div></div>' +
      '<div class="card"><div class="card-h"><h3>采购</h3></div><div class="entry-grid">' +
      entry('receiptNew', '采购收货', 'in') +
      entry('returnNew', '采购退货', 'out') +
      entry('receiptList', '收货单', 'list') +
      entry('returnList', '退货单', 'list') +
      '</div></div>' +
      '<div class="card"><div class="card-h"><h3>商品与库存</h3></div><div class="entry-grid">' +
      entry('prodNew', '商品建档', 'scan') +
      entry('stock', '库存查询', 'box') +
      entry('priceNew', '调价', 'tag') +
      entry('priceList', '调价单', 'list') +
      entry('checkNew', '快速盘点', 'check') +
      entry('checkList', '盘点单', 'list') +
      '</div></div>' +
      '<div class="card"><div class="card-h"><h3>连锁配送</h3></div><div class="entry-grid">' +
      entry('distNew', '配送调拨', 'truck') +
      entry('distList', '配送单', 'list') +
      entry('reqNew', '要货申请', 'in') +
      entry('reqList', '要货单', 'list') +
      '</div></div>' +
      '<div class="card"><div class="card-h"><h3>最近收货</h3><button class="more" id="bizMore">全部</button></div>' +
      '<div id="bizRecent" class="empty" style="padding:12px">加载中…</div></div>';
    $('#bizMore').addEventListener('click', function () { go('receiptList'); });
    try {
      var r = await api('/purchase-receipts?page=1&size=3');
      var recs = (r && r.records) || [];
      $('#bizRecent').className = recs.length ? 'list' : 'empty';
      $('#bizRecent').innerHTML = recs.length ? recs.map(function (x) {
        return '<div class="li" data-go="receiptList"><div class="body"><div class="t1"><span class="no">' + esc(x.receiptNo) + '</span>' +
          '<span class="tag ' + (num(x.status) === 2 ? 'ok' : 'wait') + '">' + (num(x.status) === 2 ? '已审' : (num(x.status) === 1 ? '待审' : '作废')) + '</span></div>' +
          '<div class="t2">' + esc(x.supplierName || '—') + '　' + esc(x.receiveDate || '') + '</div></div>' +
          '<div class="amt">¥' + amt(x.payable != null ? x.payable : x.totalAmount) + '</div></div>';
      }).join('') : '暂无收货单';
    } catch (e) { $('#bizRecent').innerHTML = esc(e.message); }
  };

  /* ---------------- 单据编辑（收货/退货共用） ---------------- */
  async function docEditor(kind) {
    var isReceipt = kind === 'receipt';
    var title = isReceipt ? '采购收货' : '采购退货';
    var url = isReceipt ? '/purchase-receipts' : '/purchase-returns';
    var dateField = isReceipt ? 'receiveDate' : 'returnDate';

    var isHQ = !!(S.me && S.me.isHeadquarters) && !num(S.me.storeId);
    await ensureStore();
    var stores = isHQ ? (S.stores || []) : [];
    var [sups, whs] = await Promise.all([
      api('/suppliers'),
      api('/warehouses')
    ]);
    var allWh = (whs && whs.records) || [];
    if (isHQ && !num(S.actStore) && stores && stores.length) S.actStore = num(stores[0].id);
    var myStore = num(S.actStore) || num(S.me && S.me.storeId);
    // 门店由账号授权决定：门店账号只列本门店仓库；总部账号在单据内指定门店，不做顶部切换
    function whOf(sid) {
      var list = allWh.filter(function (w) { return num(w.storeId) === sid && num(w.status) === 1; });
      if (!list.length) list = allWh.filter(function (w) { return num(w.storeId) === sid; });
      if (!list.length) list = allWh.filter(function (w) { return num(w.storeId) === 0; });
      return list;
    }
    var whList = whOf(myStore);
    S.rows = [];

    setBar(title + '开单', '', true);
    screen.innerHTML =
      '<div class="form-card">' +
      (isHQ ? '<div class="form-row"><label>开单门店</label><select id="dcStore">' +
        (stores || []).map(function (s) { return '<option value="' + s.id + '"' + (num(s.id) === myStore ? ' selected' : '') + '>' + esc(s.name) + '</option>'; }).join('') +
        '</select></div>' : '') +
      '<div class="form-row"><label>供应商</label><select id="dcSup">' +
      '<option value="">请选择供应商</option>' +
      (sups || []).map(function (x) { return '<option value="' + x.id + '">' + esc(x.name) + '</option>'; }).join('') +
      '</select></div>' +
      '<div class="form-row"><label>' + (isReceipt ? '入库仓' : '出库仓') + '</label><select id="dcWh">' +
      whList.map(function (x) { return '<option value="' + x.id + '">' + esc(x.name) + '</option>'; }).join('') +
      '</select></div>' +
      '<div class="form-row"><label>日期</label><input type="date" id="dcDate" value="' + ymd() + '"></div>' +
      '<div class="form-row"><label>备注</label><input id="dcRemark" placeholder="可不填"></div>' +
      '</div>' +
      '<div class="form-card">' +
      '<div class="search-box"><input id="dcSearch" placeholder="扫码/输入编码、条码或商品名搜索" autocomplete="off"></div>' +
      '<div id="dcPicker"></div>' +
      '<div class="items-head"><span>商品</span><span>数量</span><span>单价</span><span style="text-align:right">金额</span></div>' +
      '<div id="dcItems"><div class="empty" style="padding:18px">还没有商品，先在上面搜索添加</div></div>' +
      '<div class="total-row"><span>合计 <span id="dcQty" style="color:#7b8a93">0</span> 件</span><b id="dcTotal">¥0.00</b></div>' +
      '</div>' +
      '<div class="foot-actions">' +
      '<button class="btn" id="dcSave" style="flex:1">保存待审</button>' +
      '<button class="btn btn-primary" id="dcSaveAudit" style="flex:1.2">保存并审核</button>' +
      '</div>';

    var searchEl = $('#dcSearch'), pickEl = $('#dcPicker'), itemsEl = $('#dcItems');
    var dcStore = $('#dcStore');
    if (dcStore) dcStore.addEventListener('change', function () {
      S.actStore = num(this.value);
      S.actStoreName = this.options[this.selectedIndex] ? this.options[this.selectedIndex].text : S.actStoreName;
      $('#dcWh').innerHTML = whOf(S.actStore).map(function (x) {
        return '<option value="' + x.id + '">' + esc(x.name) + '</option>';
      }).join('');
    });
    var timer = null;
    searchEl.addEventListener('input', function () {
      clearTimeout(timer);
      var kw = searchEl.value.trim();
      if (!kw) { pickEl.innerHTML = ''; return; }
      timer = setTimeout(async function () {
        try {
          var d = await api('/products?keyword=' + encodeURIComponent(kw) + '&page=1&size=20');
          var recs = (d && d.records) || [];
          pickEl.innerHTML = recs.length
            ? '<div class="picker">' + recs.map(function (p, i) {
              return '<div class="p" data-i="' + i + '"><div class="n"><b>' + esc(p.name) + '</b>' +
                '<span>' + esc(p.sku || '') + '　' + esc(p.barcode || '') + '　' + esc(p.unitName || '') + '</span></div>' +
                '<div class="pr">¥' + amt(isReceipt ? p.costPrice : p.costPrice) + '</div></div>';
            }).join('') + '</div>'
            : '<div class="picker"><div class="p"><div class="n"><b>没有匹配的商品</b></div></div></div>';
          pickEl._recs = recs;
        } catch (e) { pickEl.innerHTML = '<div class="picker"><div class="p"><div class="n"><b>' + esc(e.message) + '</b></div></div></div>'; }
      }, 260);
    });

    pickEl.addEventListener('click', function (e) {
      var p = e.target.closest('.p[data-i]'); if (!p) return;
      var item = (pickEl._recs || [])[Number(p.getAttribute('data-i'))];
      if (!item) return;
      var exist = S.rows.filter(function (r) { return r.productId === item.id; })[0];
      if (exist) exist.qty = r2(exist.qty + 1);
      else S.rows.push({ productId: item.id, name: item.name, sku: item.sku, unit: item.unitName || '', qty: 1, price: num(item.costPrice), retailPrice: num(item.salePrice) });
      searchEl.value = ''; pickEl.innerHTML = '';
      renderRows();
      searchEl.focus();
    });

    searchEl.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      // 扫码直接命中条码
      var p = pickEl.querySelector('.p[data-i]');
      if (p) p.click();
    });

    function renderRows() {
      if (!S.rows.length) {
        itemsEl.innerHTML = '<div class="empty" style="padding:18px">还没有商品，先在上面搜索添加</div>';
      } else {
        itemsEl.innerHTML = S.rows.map(function (r, i) {
          return '<div class="item-row" data-i="' + i + '">' +
            '<div class="nm">' + esc(r.name) + '<span>' + esc(r.sku || '') + (r.unit ? '　' + esc(r.unit) : '') + '</span></div>' +
            '<input class="qy" inputmode="decimal" value="' + r.qty + '">' +
            '<input class="px" inputmode="decimal" value="' + num(r.price).toFixed(2) + '">' +
            '<div class="s">' + amt(num(r.qty) * num(r.price)) + '</div>' +
            '<button class="del" aria-label="删除"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 7h12M9.5 7V5.2h5V7M8 7l.7 12h6.6L16 7"/></svg></button>' +
            '</div>';
        }).join('');
      }
      var qty = S.rows.reduce(function (a, r) { return a + num(r.qty); }, 0);
      var total = S.rows.reduce(function (a, r) { return a + num(r.qty) * num(r.price); }, 0);
      $('#dcQty').textContent = r2(qty);
      $('#dcTotal').textContent = '¥' + amt(total);
    }

    itemsEl.addEventListener('input', function (e) {
      var row = e.target.closest('.item-row'); if (!row) return;
      var i = Number(row.getAttribute('data-i'));
      if (e.target.classList.contains('qy')) S.rows[i].qty = r2(num(e.target.value));
      if (e.target.classList.contains('px')) S.rows[i].price = r2(num(e.target.value));
      row.querySelector('.s').textContent = amt(num(S.rows[i].qty) * num(S.rows[i].price));
      var qty = S.rows.reduce(function (a, r) { return a + num(r.qty); }, 0);
      var total = S.rows.reduce(function (a, r) { return a + num(r.qty) * num(r.price); }, 0);
      $('#dcQty').textContent = r2(qty);
      $('#dcTotal').textContent = '¥' + amt(total);
    });
    itemsEl.addEventListener('click', function (e) {
      var d = e.target.closest('.del'); if (!d) return;
      var row = d.closest('.item-row');
      S.rows.splice(Number(row.getAttribute('data-i')), 1);
      renderRows();
    });

    async function submit(autoAudit, btn) {
      var supplierId = num($('#dcSup').value);
      var warehouseId = num($('#dcWh').value);
      if (!supplierId) return toast('请选择供应商', true);
      if (!warehouseId) return toast('请选择入库仓', true);
      if (!S.rows.length) return toast('请先添加商品', true);
      var bad = S.rows.filter(function (r) { return num(r.qty) <= 0; })[0];
      if (bad) return toast('「' + bad.name + '」数量必须大于 0', true);
      var body = {
        supplierId: supplierId,
        warehouseId: warehouseId,
        remark: $('#dcRemark').value.trim(),
        autoAudit: !!autoAudit,
        items: S.rows.map(function (r) {
          return {
            productId: r.productId, qty: num(r.qty), price: num(r.price),
            taxRate: 0, retailPrice: num(r.retailPrice), memberPrice: 0, specialPrice: 0, tareWeight: 0
          };
        })
      };
      body[dateField] = $('#dcDate').value || ymd();

      btn.disabled = true; showMask();
      try {
        await api(url, { method: 'POST', body: body });
        toast((isReceipt ? '收货单' : '退货单') + '已保存' + (autoAudit ? '并审核' : '待审核'));
        S.rows = [];
        S.stack.pop();
        go(isReceipt ? 'receiptList' : 'returnList', {}, { replace: true });
      } catch (e) {
        toast(e.message, true);
      } finally { btn.disabled = false; hideMask(); }
    }

    $('#dcSave').addEventListener('click', function () { submit(false, this); });
    $('#dcSaveAudit').addEventListener('click', function () { submit(true, this); });
    renderRows();
  }
  VIEWS.receiptNew = function () { return docEditor('receipt'); };
  VIEWS.returnNew = function () { return docEditor('return'); };

  /* ---------------- 单据列表 ---------------- */
  function statusTag(st, auditedOk) {
    var n = num(st);
    if (n === 2 || (auditedOk && n === 2)) return '<span class="tag ok">已审核</span>';
    if (n === 1) return '<span class="tag wait">待审核</span>';
    return '<span class="tag">作废</span>';
  }

  async function docList(kind) {
    var isReceipt = kind === 'receipt';
    var title = isReceipt ? '采购收货单' : '采购退货单';
    var url = isReceipt ? '/purchase-receipts' : '/purchase-returns';
    var auditUrl = isReceipt ? '/purchase-receipts/audit' : '/purchase-returns/audit';
    setBar(title, '', true);
    screen.innerHTML =
      '<div class="search-box"><input id="dlKw" placeholder="搜索单号 / 供应商 / 条码"></div>' +
      '<div id="dlList"><div class="card empty">加载中…</div></div>' +
      '<div style="height:10px"></div>' +
      '<button class="btn btn-primary btn-block" id="dlNew">新建' + (isReceipt ? '收货单' : '退货单') + '</button>';

    var page = 1, all = [], total = 0, kw = '';
    async function load(more) {
      var q = '?page=' + page + '&size=20' + (kw ? '&keyword=' + encodeURIComponent(kw) : '');
      var d = await api(url + q);
      var recs = (d.records) || [];
      total = num(d.total);
      all = more ? all.concat(recs) : recs;
      renderList();
    }
    function renderList() {
      var box = $('#dlList');
      if (!all.length) { box.innerHTML = '<div class="card"><div class="empty">暂无单据</div></div>'; return; }
      box.innerHTML = '<div class="list">' + all.map(function (x) {
        return '<div class="li" data-doc="' + x.id + '"><div class="body"><div class="t1"><span class="no">' + esc(x.receiptNo || x.returnNo) + '</span>' + statusTag(x.status) + '</div>' +
          '<div class="t2">' + esc(x.supplierName || '—') + '　' + esc(x.receiveDate || x.returnDate || '') + '　' + esc(x.warehouseName || '') + '</div></div>' +
          '<div style="text-align:right"><div class="amt">¥' + amt(x.payable != null ? x.payable : x.totalAmount) + '</div>' +
          (num(x.status) === 1 ? '<button class="btn btn-sm btn-ghost" data-audit="' + x.id + '" style="margin-top:6px">审核</button>' : '') +
          '</div></div>';
      }).join('') + '</div>' +
        (all.length < total ? '<button class="more-btn" id="dlMore">加载更多（' + all.length + '/' + total + '）</button>' : '');
      var m = $('#dlMore');
      if (m) m.addEventListener('click', function () { page++; load(true); });
    }
    var listBox = $('#dlList');
    listBox.addEventListener('click', async function (e) {
      var a = e.target.closest('[data-audit]');
      if (a) {
        a.disabled = true; showMask();
        try {
          await api(auditUrl, { method: 'POST', body: { ids: [num(a.getAttribute('data-audit'))] } });
          toast('审核成功'); page = 1; await load(false);
        } catch (err) { toast(err.message, true); a.disabled = false; } finally { hideMask(); }
        return;
      }
      var li = e.target.closest('[data-doc]');
      if (li) go('docDetail', { kind: kind, id: num(li.getAttribute('data-doc')) });
    });
    var t = null;
    $('#dlKw').addEventListener('input', function () {
      clearTimeout(t); var v = this.value.trim();
      t = setTimeout(function () { kw = v; page = 1; load(false).catch(function (e) { toast(e.message, true); }); }, 300);
    });
    $('#dlNew').addEventListener('click', function () { go(isReceipt ? 'receiptNew' : 'returnNew'); });
    await load(false);
  }
  VIEWS.receiptList = function () { return docList('receipt'); };
  VIEWS.returnList = function () { return docList('return'); };

  // 单据详情（收货/退货通用，只读）
  VIEWS.docDetail = async function (params) {
    var isReceipt = params.kind !== 'return';
    var url = (isReceipt ? '/purchase-receipts/' : '/purchase-returns/') + num(params.id);
    setBar(isReceipt ? '收货单详情' : '退货单详情', '', true);
    screen.innerHTML = '<div class="card empty">加载中…</div>';
    var d = await api(url);
    var st = num(d.status);
    var items = d.items || [];
    screen.innerHTML =
      '<div class="card">' +
      '<div class="t1" style="font-size:15px;font-weight:600;display:flex;align-items:center;gap:8px">' +
      esc(d.receiptNo || d.returnNo) +
      (st === 2 ? '<span class="tag ok">已审核</span>' : (st === 1 ? '<span class="tag wait">待审核</span>' : '<span class="tag">作废</span>')) +
      '</div>' +
      '<div class="kv" style="margin-top:8px"><span>供应商</span><b>' + esc(d.supplierName || '—') + '</b></div>' +
      '<div class="kv"><span>' + (isReceipt ? '入库仓' : '出库仓') + '</span><b>' + esc(d.warehouseName || '—') + '</b></div>' +
      '<div class="kv"><span>单据日期</span><b>' + esc(d.receiveDate || d.returnDate || '') + '</b></div>' +
      '<div class="kv"><span>经手人</span><b>' + esc(d.operatorName || '—') + '</b></div>' +
      (st === 2 ? '<div class="kv"><span>审核人</span><b>' + esc(d.auditBy || '—') + '</b></div>' : '') +
      (d.remark ? '<div class="kv"><span>备注</span><b>' + esc(d.remark) + '</b></div>' : '') +
      '</div>' +
      '<div class="card"><div class="card-h"><h3>明细（' + items.length + ' 项）</h3></div>' +
      (items.length ? '<div class="items-head"><span>商品</span><span>数量</span><span>单价</span><span style="text-align:right">金额</span></div>' +
        items.map(function (it) {
          return '<div class="item-row"><div class="nm">' + esc(it.productName) +
            '<span>' + esc(it.sku || '') + (it.unitName ? '　' + esc(it.unitName) : '') + '</span></div>' +
            '<div class="s" style="flex:0 0 62px">' + r2(it.qty) + '</div>' +
            '<div class="s" style="flex:0 0 72px">' + amt(it.price) + '</div>' +
            '<div class="s">' + amt(it.amount) + '</div></div>';
        }).join('') +
        '<div class="total-row"><span>合计</span><b>¥' + amt(d.payable != null ? d.payable : d.totalAmount) + '</b></div>'
        : '<div class="empty">没有明细</div>') +
      '</div>' +
      (st === 1 ? '<button class="btn btn-primary btn-block" id="ddAudit">审核通过</button>' : '');
    if (st === 1) {
      $('#ddAudit').addEventListener('click', async function () {
        if (!await askConfirm('确认审核通过 ' + (d.receiptNo || d.returnNo) + '？', '审核通过')) return;
        this.disabled = true; showMask();
        try {
          await api(isReceipt ? '/purchase-receipts/audit' : '/purchase-returns/audit', { method: 'POST', body: { ids: [num(params.id)] } });
          toast('审核成功');
          render('docDetail', params, false);
        } catch (e) { toast(e.message, true); this.disabled = false; } finally { hideMask(); }
      });
    }
  };

  /* ---------------- 调价 ---------------- */
  VIEWS.priceList = async function () {
    setBar('调价单', '', true);
    screen.innerHTML = '<div id="plList"><div class="card empty">加载中…</div></div><div style="height:10px"></div>' +
      '<button class="btn btn-primary btn-block" id="plNew">新建调价单</button>';
    var d = await api('/price-changes?page=1&size=20');
    var recs = (d && d.records) || [];
    var box = $('#plList');
    box.innerHTML = recs.length ? '<div class="list">' + recs.map(function (x) {
      var st = num(x.status); // 0 待审核 / 1 已审核 / 2 已作废
      return '<div class="li"><div class="body"><div class="t1"><span class="no">' + esc(x.billNo) + '</span>' +
        (st === 1 ? '<span class="tag ok">已生效</span>' : (st === 0 ? '<span class="tag wait">待审核</span>' : '<span class="tag">作废</span>')) +
        '</div><div class="t2">' + esc(x.billDate || '') + '　' + num(x.itemCount) + ' 个商品' + (x.remark ? '　' + esc(x.remark) : '') + '</div></div>' +
        (st === 0 ? '<button class="btn btn-sm btn-ghost" data-paudit="' + x.id + '">审核</button>' : '') +
        '</div>';
    }).join('') + '</div>' : '<div class="card"><div class="empty">暂无调价单</div></div>';

    box.addEventListener('click', async function (e) {
      var b = e.target.closest('[data-paudit]'); if (!b) return;
      b.disabled = true; showMask();
      try {
        await api('/price-changes/' + b.getAttribute('data-paudit') + '/audit', { method: 'POST', body: {} });
        toast('调价已生效');
        S.stack.pop(); go('priceList', {}, { replace: true });
      } catch (err) { toast(err.message, true); b.disabled = false; } finally { hideMask(); }
    });
    $('#plNew').addEventListener('click', function () { go('priceNew'); });
  };

  VIEWS.priceNew = async function () {
    var isHQ = !!(S.me && S.me.isHeadquarters) && !num(S.me.storeId);
    await ensureStore();
    var stores = isHQ ? (S.stores || []) : [];
    if (isHQ && !num(S.actStore) && stores.length) S.actStore = num(stores[0].id);
    setBar('新建调价单', '', true);
    screen.innerHTML =
      '<div class="form-card">' +
      (isHQ ? '<div class="form-row"><label>调价门店</label><select id="pcStore">' +
        stores.map(function (s) { return '<option value="' + s.id + '"' + (num(s.id) === num(S.actStore) ? ' selected' : '') + '>' + esc(s.name) + '</option>'; }).join('') +
        '</select></div>' : '') +
      '<div class="form-row"><label>生效日</label><input type="date" id="pcDate" value="' + ymd() + '"></div>' +
      '<div class="form-row"><label>备注</label><input id="pcRemark" placeholder="如：年末促销调价"></div></div>' +
      '<div class="form-card">' +
      '<div class="search-box"><input id="pcSearch" placeholder="扫码/输入编码、条码或商品名" autocomplete="off"></div>' +
      '<div id="pcPicker"></div><div id="pcItems"><div class="empty" style="padding:18px">还没有商品</div></div></div>' +
      '<div class="foot-actions"><button class="btn btn-primary btn-block" id="pcSave">提交调价（生成待审单）</button></div>';

    S.rows = [];
    var searchEl = $('#pcSearch'), pickEl = $('#pcPicker'), itemsEl = $('#pcItems'), timer = null;

    searchEl.addEventListener('input', function () {
      clearTimeout(timer);
      var kw = this.value.trim();
      if (!kw) { pickEl.innerHTML = ''; return; }
      timer = setTimeout(async function () {
        try {
          var d = await api('/products?keyword=' + encodeURIComponent(kw) + '&page=1&size=20');
          var recs = (d && d.records) || [];
          pickEl._recs = recs;
          pickEl.innerHTML = '<div class="picker">' + (recs.length ? recs.map(function (p, i) {
            return '<div class="p" data-i="' + i + '"><div class="n"><b>' + esc(p.name) + '</b><span>' + esc(p.sku || '') + '　现价 ¥' + amt(p.salePrice) + '</span></div></div>';
          }).join('') : '<div class="p"><div class="n"><b>没有匹配的商品</b></div></div>') + '</div>';
        } catch (e) { toast(e.message, true); }
      }, 260);
    });
    pickEl.addEventListener('click', function (e) {
      var p = e.target.closest('.p[data-i]'); if (!p) return;
      var item = pickEl._recs[Number(p.getAttribute('data-i'))]; if (!item) return;
      if (S.rows.some(function (r) { return r.productId === item.id; })) { toast('该商品已在列表'); return; }
      S.rows.push({ productId: item.id, name: item.name, sku: item.sku, old: num(item.salePrice), now: num(item.salePrice) });
      searchEl.value = ''; pickEl.innerHTML = '';
      renderRows();
    });
    function renderRows() {
      itemsEl.innerHTML = S.rows.length ? '<div class="items-head"><span>商品</span><span>现价</span><span>新价</span><span></span></div>' +
        S.rows.map(function (r, i) {
          return '<div class="item-row" data-i="' + i + '"><div class="nm">' + esc(r.name) + '<span>' + esc(r.sku || '') + '</span></div>' +
            '<div class="s" style="flex:0 0 62px;text-align:center">' + amt(r.old) + '</div>' +
            '<input class="px" inputmode="decimal" value="' + amt(r.now) + '">' +
            '<button class="del"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 7h12M9.5 7V5.2h5V7M8 7l.7 12h6.6L16 7"/></svg></button></div>';
        }).join('') : '<div class="empty" style="padding:18px">还没有商品</div>';
    }
    itemsEl.addEventListener('input', function (e) {
      var row = e.target.closest('.item-row'); if (!row || !e.target.classList.contains('px')) return;
      S.rows[Number(row.getAttribute('data-i'))].now = r2(num(e.target.value));
    });
    itemsEl.addEventListener('click', function (e) {
      var d = e.target.closest('.del'); if (!d) return;
      S.rows.splice(Number(d.closest('.item-row').getAttribute('data-i')), 1);
      renderRows();
    });

    var pcStore = $('#pcStore');
    if (pcStore) pcStore.addEventListener('change', function () {
      S.actStore = num(this.value);
      S.actStoreName = this.options[this.selectedIndex] ? this.options[this.selectedIndex].text : S.actStoreName;
    });

    $('#pcSave').addEventListener('click', async function () {
      if (!S.rows.length) return toast('请先添加商品', true);
      var bad = S.rows.filter(function (r) { return r.now <= 0; })[0];
      if (bad) return toast('「' + bad.name + '」新价必须大于 0', true);
      var storeId = num(S.actStore) || num(S.me && S.me.storeId);
      var body = {
        storeIds: [storeId], storeId: storeId, billDate: $('#pcDate').value || ymd(),
        priceFlags: ['retail'], remark: $('#pcRemark').value.trim(),
        items: S.rows.map(function (r) { return { productId: r.productId, prices: { retail: r.now }, remark: '' }; })
      };
      this.disabled = true; showMask();
      try {
        await api('/price-changes', { method: 'POST', body: body });
        toast('调价单已提交，待审核');
        S.rows = [];
        S.stack.pop(); go('priceList', {}, { replace: true });
      } catch (e) { toast(e.message, true); } finally { this.disabled = false; hideMask(); }
    });
    renderRows();
  };

  /* ---------------- 库存查询 ---------------- */
  VIEWS.stock = async function () {
    setBar('库存查询', storeLabel(), true);
    screen.innerHTML = '<div class="search-box"><input id="stKw" placeholder="输入编码、条码或商品名"></div><div id="stList"><div class="card empty">加载中…</div></div>';
    var timer = null, kw = '';
    async function load() {
      var d = await api('/products?page=1&size=30' + (kw ? '&keyword=' + encodeURIComponent(kw) : ''));
      var recs = (d && d.records) || [];
      $('#stList').innerHTML = recs.length ? '<div class="list">' + recs.map(function (p) {
        var q = num(p.stockTotal != null ? p.stockTotal : p.stock);
        return '<div class="li"><div class="body"><div class="t1">' + esc(p.name) + '</div>' +
          '<div class="t2">' + esc(p.sku || '') + '　' + esc(p.barcode || '') + '　' + esc(p.unitName || '') + '　售价 ¥' + amt(p.salePrice) + '</div></div>' +
          '<div class="amt" style="color:' + (q < 0 ? 'var(--danger)' : (q > 0 ? 'var(--ok)' : 'var(--muted)')) + '">' + r2(q) + '<div style="font-size:11px;font-weight:400;color:#7b8a93">' + esc(p.unitName || '') + '</div></div></div>';
      }).join('') + '</div>' + (recs.length >= 30 ? '<div class="card empty" style="padding:12px;font-size:12px">已显示前 30 条，输入关键词继续缩小范围</div>' : '')
        : '<div class="card"><div class="empty">没有匹配的商品</div></div>';
    }
    $('#stKw').addEventListener('input', function () {
      clearTimeout(timer);
      var v = this.value.trim();
      timer = setTimeout(function () { kw = v; load().catch(function (e) { toast(e.message, true); }); }, 300);
    });
    await load();
  };

  /* ---------------- 会员 ---------------- */
  VIEWS.memberList = async function (params) {
    S.tab = 'member'; showTabs(true);
    setBar('会员', storeLabel(), false);
    screen.innerHTML =
      '<div class="card" style="padding:12px 14px 8px">' +
      '<div class="search-box" style="margin:0"><input id="mlKw" placeholder="姓名 / 手机号 / 卡号，回车搜索" autocomplete="off"></div>' +
      '<div class="muted-note">不加载全部会员，输入关键词搜索；搜到即可充值、编辑、查流水</div>' +
      '</div>' +
      '<button class="btn btn-ghost btn-block" id="mlNew" style="margin-bottom:12px">+ 新增会员</button>' +
      '<div id="mlList"><div class="card"><div class="empty">输入姓名、手机号或卡号开始搜索</div></div></div>';

    var kw = params.keyword || '', page = 1, total = 0, all = [];
    if (kw) $('#mlKw').value = kw;

    async function load(more) {
      if (!kw) {
        $('#mlList').innerHTML = '<div class="card"><div class="empty">输入姓名、手机号或卡号开始搜索</div></div>';
        return;
      }
      showMask();
      var box = $('#mlList');
      if (!more) box.innerHTML = '<div class="card empty">搜索中…</div>';
      try {
        var d = await api('/members?page=' + page + '&size=20&keyword=' + encodeURIComponent(kw));
        var recs = (d && d.records) || [];
        total = num(d.total);
        all = more ? all.concat(recs) : recs;
        box.innerHTML = all.length ? '<div class="list">' + all.map(function (m) {
          return '<div class="li" data-mid="' + m.id + '"><div class="body"><div class="t1">' + esc(m.name) +
            (num(m.status) === 1 ? '' : '<span class="tag">停用</span>') + '</div>' +
            '<div class="t2">' + esc(m.phone || '') + '　卡号 ' + esc(m.cardNo || '') + '</div></div>' +
            '<div class="amt" style="font-size:13px;font-weight:500">余额 ¥' + amt(m.balance) + '<div style="font-size:11px;font-weight:400;color:#7b8a93">积分 ' + num(m.points) + '</div></div></div>';
        }).join('') + '</div>' + (all.length < total ? '<button class="more-btn" id="mlMore">加载更多（' + all.length + '/' + total + '）</button>' : '')
          : '<div class="card"><div class="empty">没有找到「' + esc(kw) + '」</div></div>';
        var mb = $('#mlMore');
        if (mb) mb.addEventListener('click', function () { page++; load(true).catch(function (e) { toast(e.message, true); }); });
      } finally { hideMask(); }
    }

    $('#mlList').addEventListener('click', function (e) {
      var li = e.target.closest('[data-mid]'); if (!li) return;
      go('memberDetail', { id: num(li.getAttribute('data-mid')) });
    });
    var t = null;
    $('#mlKw').addEventListener('input', function () {
      clearTimeout(t);
      var v = this.value.trim();
      t = setTimeout(function () {
        kw = v; page = 1;
        load(false).catch(function (e) { toast(e.message, true); });
      }, 320);
    });
    $('#mlKw').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault(); clearTimeout(t);
      kw = this.value.trim(); page = 1;
      load(false).catch(function (err) { toast(err.message, true); });
    });
    $('#mlNew').addEventListener('click', function () { go('memberNew'); });
    if (kw) await load(false);
  };

  VIEWS.memberNew = async function () {
    setBar('新增会员', '', true);
    screen.innerHTML =
      '<div class="form-card">' +
      '<div class="form-row"><label>姓名</label><input id="mnName" placeholder="必填"></div>' +
      '<div class="form-row"><label>手机号</label><input id="mnPhone" inputmode="numeric" placeholder="必填，用于识别会员"></div>' +
      '<div class="form-row"><label>卡号</label><input id="mnCard" placeholder="留空自动生成"></div>' +
      '<div class="form-row"><label>生日</label><input id="mnBirth" type="date"></div>' +
      '<div class="form-row"><label>备注</label><input id="mnRemark" placeholder="可不填"></div>' +
      '</div>' +
      '<div class="foot-actions"><button class="btn btn-primary btn-block" id="mnSave">保存并开卡</button></div>' +
      '<div class="card" style="margin-top:12px"><div class="t2" style="font-size:12px;color:#7b8a93">开卡后可直接充值。会员为全公司共享，其他门店也能识别使用。</div></div>';

    $('#mnSave').addEventListener('click', async function () {
      var name = $('#mnName').value.trim();
      var phone = $('#mnPhone').value.trim();
      if (!name) return toast('请填写姓名', true);
      if (!/^\d{6,15}$/.test(phone)) return toast('请填写正确的手机号', true);
      var body = { name: name, phone: phone, cardNo: $('#mnCard').value.trim(), remark: $('#mnRemark').value.trim(), cardType: 1, status: 1 };
      var b = $('#mnBirth').value;
      if (b) body.birthday = b;
      this.disabled = true; showMask();
      try {
        var d = await api('/members', { method: 'POST', body: body });
        toast('会员已创建');
        if (d && d.id) { S.stack.pop(); go('memberDetail', { id: d.id }, { replace: true }); }
        else { S.stack.pop(); go('memberList', {}, { replace: true }); }
      } catch (e) { toast(e.message, true); } finally { this.disabled = false; hideMask(); }
    });
  };

  VIEWS.memberDetail = async function (params) {
    var id = num(params.id);
    setBar('会员详情', '', true);
    screen.innerHTML = '<div class="card empty">加载中…</div>';
    var rec = await api('/members/' + id);
    var lg = await api('/members/' + id + '/ledger?page=1&size=8').catch(function () { return { records: [] }; });
    var logs = (lg && (lg.records || lg.rows)) || [];

    screen.innerHTML =
      '<div class="mem-hero">' +
      '<div class="n">' + esc(rec.name) + (num(rec.status) === 1 ? '' : '<span class="tag" style="background:rgba(255,255,255,.2);border-color:rgba(255,255,255,.3);color:#fff">停用</span>') + '</div>' +
      '<div class="p">' + esc(rec.phone || '') + '　卡号 ' + esc(rec.cardNo || '') + '</div>' +
      '<div class="nums"><div><span>储值余额</span><b>¥' + amt(rec.balance) + '</b></div>' +
      '<div><span>积分</span><b>' + num(rec.points) + '</b></div>' +
      '<div><span>累计消费</span><b>¥' + amt(rec.totalConsumption) + '</b></div></div>' +
      '</div>' +
      '<div class="card"><div class="card-h"><h3>充值</h3></div>' +
      '<div class="chips" id="mdAmtChips">' +
      [50, 100, 200, 500, 1000].map(function (v) { return '<button data-v="' + v + '">' + v + '</button>'; }).join('') +
      '</div>' +
      '<div class="fld"><input id="mdAmt" inputmode="decimal" placeholder="输入充值金额"></div>' +
      '<div class="channel-row" id="mdCh">' +
      '<button data-c="cash" class="on">现金</button><button data-c="wechat">微信</button><button data-c="alipay">支付宝</button><button data-c="bank">银行卡</button>' +
      '</div>' +
      '<button class="btn btn-primary btn-block" id="mdPay" style="margin-top:12px">确认充值</button>' +
      '</div>' +
      '<div class="card"><div class="card-h"><h3>会员信息</h3><button class="more" id="mdEdit">编辑资料</button></div>' +
      '<div class="kv"><span>会员号</span><b>' + esc(rec.memberNo || '') + '</b></div>' +
      '<div class="kv"><span>累计充值</span><b>¥' + amt(rec.totalRecharge) + '</b></div>' +
      '<div class="kv"><span>消费次数</span><b>' + num(rec.consumptionCount) + '</b></div>' +
      '<div class="kv"><span>生日</span><b>' + esc(rec.birthday || '—') + '</b></div>' +
      '<div class="kv"><span>开卡时间</span><b>' + esc(rec.createdAt || '') + '</b></div>' +
      '</div>' +
      (logs.length ? '<div class="card"><div class="card-h"><h3>最近流水</h3><button class="more" id="mdLedger">全部流水</button></div>' + logs.slice(0, 8).map(function (l) {
        var at = l.createdAt || l.created_at || '';
        var type = num(l.changeType != null ? l.changeType : l.change_type);
        return '<div class="kv"><span>' + esc(l.remark || (type === 1 ? '充值' : '消费')) + '<br><span style="font-size:11px">' + esc(at) + '</span></span>' +
          '<b style="color:' + (num(l.amount) < 0 ? 'var(--danger)' : 'var(--ok)') + '">' + (num(l.amount) > 0 ? '+' : '') + amt(l.amount) + '</b></div>';
      }).join('') + '</div>' : '');

    $('#mdEdit').addEventListener('click', function () { go('memberEdit', { id: id }); });
    var mlg = $('#mdLedger');
    if (mlg) mlg.addEventListener('click', function () { go('memberLedger', { id: id, name: rec.name }); });

    var ch = 'cash';
    $('#mdAmtChips').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      Array.prototype.forEach.call(this.children, function (x) { x.className = ''; });
      b.className = 'on';
      $('#mdAmt').value = b.getAttribute('data-v');
    });
    $('#mdCh').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      Array.prototype.forEach.call(this.children, function (x) { x.className = ''; });
      b.className = 'on'; ch = b.getAttribute('data-c');
    });

    $('#mdPay').addEventListener('click', async function () {
      var v = r2(num($('#mdAmt').value));
      if (!(v > 0)) return toast('请输入充值金额', true);
      if (v > 50000) return toast('单笔充值金额过大', true);
      if (!await askConfirm('确认给「' + rec.name + '」充值 ¥' + amt(v) + '（' + channelName(ch) + '）？', '确认充值')) return;
      this.disabled = true; showMask();
      try {
        await api('/members/' + id + '/recharge', { method: 'POST', body: { amount: v, remark: '手机端充值', channel: ch } });
        toast('充值成功 ¥' + amt(v));
        render('memberDetail', { id: id }, false);
      } catch (e) { toast(e.message, true); } finally { this.disabled = false; hideMask(); }
    });
  };

  /* ---------------- 会员编辑 ---------------- */
  VIEWS.memberEdit = async function (params) {
    var id = num(params.id);
    setBar('编辑会员', '', true);
    screen.innerHTML = '<div class="card empty">加载中…</div>';
    var rec = await api('/members/' + id);
    var g = num(rec.gender);
    screen.innerHTML =
      '<div class="form-card">' +
      '<div class="form-row"><label>姓名</label><input id="meName" value="' + esc(rec.name || '') + '"></div>' +
      '<div class="form-row"><label>手机号</label><input id="mePhone" inputmode="numeric" value="' + esc(rec.phone || '') + '"></div>' +
      '<div class="form-row"><label>生日</label><input id="meBirth" type="date" value="' + esc(rec.birthday || '') + '"></div>' +
      '<div class="form-row"><label>性别</label><select id="meGender">' +
      '<option value=""' + (!g ? ' selected' : '') + '>未填</option>' +
      '<option value="1"' + (g === 1 ? ' selected' : '') + '>男</option>' +
      '<option value="2"' + (g === 2 ? ' selected' : '') + '>女</option>' +
      '</select></div>' +
      '<div class="form-row"><label>卡号</label><input id="meCard" value="' + esc(rec.cardNo || '') + '"></div>' +
      '<div class="form-row"><label>备注</label><input id="meRemark" value="' + esc(rec.remark || '') + '" placeholder="可不填"></div>' +
      '</div>' +
      '<div class="foot-actions"><button class="btn btn-primary btn-block" id="meSave">保存资料</button></div>' +
      '<div class="card" style="margin-top:12px"><div class="muted-note">余额、积分、累计消费由充值与消费流水产生，这里不能改。</div></div>';

    $('#meSave').addEventListener('click', async function () {
      var name = $('#meName').value.trim();
      var phone = $('#mePhone').value.trim();
      if (!name) return toast('请填写姓名', true);
      if (phone && !/^\d{6,15}$/.test(phone)) return toast('请填写正确的手机号', true);
      var body = {
        name: name,
        phone: phone,
        birthday: $('#meBirth').value || '',
        remark: $('#meRemark').value.trim(),
        cardNo: $('#meCard').value.trim()
      };
      var gv = $('#meGender').value;
      body.gender = gv === '' ? '' : num(gv);
      this.disabled = true; showMask();
      try {
        await api('/members/' + id, { method: 'PUT', body: body });
        toast('会员资料已保存');
        S.stack.pop();
        render('memberDetail', { id: id }, false);
      } catch (e) { toast(e.message, true); } finally { this.disabled = false; hideMask(); }
    });
  };

  /* ---------------- 会员流水 ---------------- */
  VIEWS.memberLedger = async function (params) {
    var id = num(params.id);
    setBar('会员流水', params.name || '', true);
    screen.innerHTML = '<div id="lgList"><div class="card empty">加载中…</div></div>';
    var page = 1, all = [], total = 0;

    async function load(more) {
      var d = await api('/members/' + id + '/ledger?page=' + page + '&size=20');
      var recs = (d && d.records) || [];
      total = num(d.total);
      all = more ? all.concat(recs) : recs;
      var box = $('#lgList');
      box.innerHTML = all.length ? '<div class="list">' + all.map(function (l) {
        var amtV = num(l.amount);
        var bal = l.balanceAfter != null ? l.balanceAfter : l.balance_after;
        var at = l.createdAt || l.created_at || '';
        var type = num(l.changeType != null ? l.changeType : l.change_type);
        return '<div class="li"><div class="body"><div class="t1">' + esc(l.remark || (type === 1 ? '充值' : '消费')) + '</div>' +
          '<div class="t2">' + esc(at) + (bal != null ? '　余额 ¥' + amt(bal) : '') + '</div></div>' +
          '<div class="amt" style="color:' + (amtV < 0 ? 'var(--danger)' : 'var(--ok)') + '">' + (amtV > 0 ? '+' : '') + amt(amtV) + '</div></div>';
      }).join('') + '</div>' + (all.length < total ? '<button class="more-btn" id="lgMore">加载更多（' + all.length + '/' + total + '）</button>' : '')
        : '<div class="card"><div class="empty">暂无流水</div></div>';
      var mb = $('#lgMore');
      if (mb) mb.addEventListener('click', function () { page++; load(true).catch(function (e) { toast(e.message, true); }); });
    }
    await load(false);
  };

  /* ================= 通用：搜索选择器 ================= */
  function bindPicker(input, box, fetchFn, onPick) {
    var timer = null;
    input.addEventListener('input', function () {
      clearTimeout(timer);
      var kw = input.value.trim();
      if (!kw) { box.innerHTML = ''; return; }
      timer = setTimeout(async function () {
        try {
          var list = await fetchFn(kw);
          box._list = list;
          box.innerHTML = list.length ? '<div class="picker">' + list.map(function (p, i) {
            return '<div class="p" data-i="' + i + '"><div class="n"><b>' + esc(p.name) + '</b><span>' + esc(p.sub || '') + '</span></div>' +
              (p.price != null ? '<div class="pr">¥' + amt(p.price) + '</div>' : '') + '</div>';
          }).join('') + '</div>'
            : '<div class="picker"><div class="p"><div class="n"><b>没有匹配的记录</b></div></div></div>';
        } catch (e) {
          box.innerHTML = '<div class="picker"><div class="p"><div class="n"><b>' + esc(e.message) + '</b></div></div></div>';
        }
      }, 260);
    });
    input.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      var p = box.querySelector('.p[data-i]');
      if (p) p.click();
    });
    box.addEventListener('click', function (e) {
      var p = e.target.closest('.p[data-i]'); if (!p) return;
      var item = (box._list || [])[Number(p.getAttribute('data-i'))];
      if (!item) return;
      box.innerHTML = ''; input.value = '';
      onPick(item);
    });
  }
  async function findProducts(kw) {
    var d = await api('/products?keyword=' + encodeURIComponent(kw) + '&page=1&size=20');
    return ((d && d.records) || []).map(function (p) {
      return {
        id: p.id, name: p.name, sku: p.sku, barcode: p.barcode,
        salePrice: num(p.salePrice), costPrice: num(p.costPrice), unit: p.unitName || '',
        sub: [p.sku || '', p.barcode || '', p.unitName || '', '售价 ¥' + amt(p.salePrice)].filter(Boolean).join('　'),
        price: p.salePrice
      };
    });
  }
  async function findPosProducts(kw) {
    var d = await api('/pos/products?keyword=' + encodeURIComponent(kw) + '&size=20');
    return ((d && d.list) || []).map(function (p) {
      return {
        id: p.sku_id, name: p.name, sku: p.sku_code, barcode: p.bar_code, unit: p.unit || '',
        salePrice: num(p.sale_price), costPrice: num(p.purchase_price),
        sub: [p.sku_code || '', p.bar_code || '', p.unit || '', '库存 ' + r2(p.stock_qty)].filter(Boolean).join('　'),
        price: p.sale_price
      };
    });
  }
  function delBtn() {
    return '<button class="del" aria-label="删除"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 7h12M9.5 7V5.2h5V7M8 7l.7 12h6.6L16 7"/></svg></button>';
  }

  /* ================= 商品建档 ================= */
  VIEWS.prodNew = async function () {
    setBar('商品建档', storeLabel(), true);
    var res = await Promise.all([
      api('/product-categories/options').catch(function () { return []; }),
      api('/product-units').catch(function () { return []; })
    ]);
    var cats = res[0] || [], units = res[1] || [];
    screen.innerHTML =
      '<div class="form-card">' +
      '<div class="form-row"><label>名称</label><input id="pnName" placeholder="必填，如 本地土豆"></div>' +
      '<div class="form-row"><label>条码</label><input id="pnBarcode" placeholder="必填，点右侧生成"><button class="btn btn-sm btn-ghost" id="pnGen" style="flex:0 0 auto">生成</button></div>' +
      '<div class="form-row"><label>编码</label><input id="pnSku" placeholder="留空按建码规则自动生成"></div>' +
      '<div class="form-row"><label>分类</label><select id="pnCat">' + cats.map(function (c) {
        return '<option value="' + c.id + '">' + esc(c.path || c.name) + '</option>';
      }).join('') + '</select></div>' +
      '<div class="form-row"><label>单位</label><select id="pnUnit">' + units.map(function (u) {
        return '<option value="' + u.id + '">' + esc(u.name) + '</option>';
      }).join('') + '</select></div>' +
      '<div class="form-row"><label>类型</label><select id="pnType">' +
      '<option value="1">标品（按件卖）</option><option value="2">称重（按重量）</option><option value="3">计件（按个数称）</option>' +
      '</select></div>' +
      '<div class="form-row"><label>生鲜</label><select id="pnFresh"><option value="0">否</option><option value="1">是（发 5 位生鲜码）</option></select></div>' +
      '<div class="form-row"><label>规格</label><input id="pnSpec" placeholder="如 500g/袋，可不填"></div>' +
      '<div class="form-row"><label>进价</label><input id="pnCost" inputmode="decimal" placeholder="0.00"></div>' +
      '<div class="form-row"><label>售价</label><input id="pnSale" inputmode="decimal" placeholder="必填"></div>' +
      '<div class="form-row"><label>会员价</label><input id="pnMember" inputmode="decimal" placeholder="可不填"></div>' +
      '</div>' +
      '<div class="foot-actions"><button class="btn btn-primary btn-block" id="pnSave">保存并上架</button></div>' +
      '<div class="card" style="margin-top:12px"><div class="muted-note">条码规则：生鲜发 5 位码，普通无码商品发 20 段店内码，不占用 69 开头国际条码；编码留空按建码规则生成。</div></div>';

    $('#pnGen').addEventListener('click', async function () {
      var fresh = $('#pnFresh').value === '1';
      this.disabled = true;
      try {
        var d = await api('/products/gen-barcode?fresh=' + (fresh ? '1' : '0'));
        var code = typeof d === 'string' ? d : ((d && (d.barcode || d.code)) || '');
        if (code) { $('#pnBarcode').value = code; toast('已生成条码 ' + code); }
        else toast('生成失败，请手动填写', true);
      } catch (e) { toast(e.message, true); } finally { this.disabled = false; }
    });
    $('#pnFresh').addEventListener('change', function () {
      if (this.value === '1' && $('#pnType').value === '1') $('#pnType').value = '2';
      // 生鲜号段与国际条码不同：切了生鲜就按新规则重新生成，避免 20 段码占着生鲜位
      if ($('#pnBarcode').value.trim()) $('#pnGen').click();
    });

    $('#pnSave').addEventListener('click', async function () {
      var name = $('#pnName').value.trim();
      var sale = r2(num($('#pnSale').value));
      if (!name) return toast('请填写商品名称', true);
      if (!(sale > 0)) return toast('请填写售价', true);
      var body = {
        name: name,
        barcode: $('#pnBarcode').value.trim(),
        sku: $('#pnSku').value.trim(),
        categoryId: num($('#pnCat').value),
        unitId: num($('#pnUnit').value),
        priceType: num($('#pnType').value),
        attrFresh: $('#pnFresh').value === '1' ? 1 : 0,
        spec: $('#pnSpec').value.trim(),
        costPrice: r2(num($('#pnCost').value)),
        salePrice: sale,
        memberPrice: $('#pnMember').value.trim() === '' ? null : r2(num($('#pnMember').value)),
        status: 2
      };
      this.disabled = true; showMask();
      try {
        var d = await api('/products', { method: 'POST', body: body });
        toast('已建档' + (d && d.barcode ? '，条码 ' + d.barcode : ''));
        S.stack.pop();
        go('stock', {}, { replace: true });
      } catch (e) { toast(e.message, true); } finally { this.disabled = false; hideMask(); }
    });
  };

  /* ================= 开单收银 ================= */
  VIEWS.posNew = async function () {
    setBar('开单收银', storeLabel(), true);
    var rows = [], member = null, ch = 'cash';
    screen.innerHTML =
      '<div class="card" style="padding:12px 14px 8px">' +
      '<div class="search-box" style="margin:0"><input id="poKw" placeholder="扫码 / 输条码、编码或品名" autocomplete="off"></div>' +
      '<div id="poPick"></div></div>' +
      '<div class="card"><div class="card-h"><h3>购物车</h3><span class="tag" id="poCount">0 项</span></div>' +
      '<div id="poItems"><div class="empty" style="padding:18px">购物车是空的</div></div>' +
      '<div class="total-row"><span>合计 <span id="poQty" style="color:#7b8a93">0</span> 件</span><b id="poTotal">¥0.00</b></div></div>' +
      '<div class="card"><div class="card-h"><h3>会员</h3><span class="tag" id="poMemTag">散客</span></div>' +
      '<div class="search-box" style="margin:0"><input id="poMemKw" placeholder="手机号 / 卡号挂会员，可不挂" autocomplete="off"></div>' +
      '<div id="poMemPick"></div></div>' +
      '<div class="card"><div class="card-h"><h3>收款方式</h3></div>' +
      '<div class="channel-row" id="poCh"><button data-c="cash" class="on">现金</button><button data-c="wechat">微信</button>' +
      '<button data-c="alipay">支付宝</button><button data-c="bank">银行卡</button></div></div>' +
      '<div class="foot-actions"><button class="btn btn-primary btn-block" id="poPay">收款 ¥0.00</button></div>';

    var itemsEl = $('#poItems');
    function total() { return rows.reduce(function (a, r) { return a + num(r.qty) * num(r.price); }, 0); }
    function sumQty() { return rows.reduce(function (a, r) { return a + num(r.qty); }, 0); }
    function paintTotal() {
      $('#poQty').textContent = r2(sumQty());
      $('#poTotal').textContent = '¥' + amt(total());
      $('#poPay').textContent = '收款 ¥' + amt(total());
      $('#poCount').textContent = rows.length + ' 项';
    }
    function renderRows() {
      itemsEl.innerHTML = rows.length ? '<div class="items-head"><span>商品</span><span>数量</span><span>单价</span><span style="text-align:right">金额</span></div>' +
        rows.map(function (r, i) {
          return '<div class="item-row" data-i="' + i + '"><div class="nm">' + esc(r.name) + '<span>' + esc(r.sub || '') + '</span></div>' +
            '<input class="qy" inputmode="decimal" value="' + r2(r.qty) + '">' +
            '<input class="px" inputmode="decimal" value="' + amt(r.price) + '">' +
            '<div class="s">' + amt(num(r.qty) * num(r.price)) + '</div>' + delBtn() + '</div>';
        }).join('') : '<div class="empty" style="padding:18px">购物车是空的</div>';
      paintTotal();
    }
    bindPicker($('#poKw'), $('#poPick'), findPosProducts, function (p) {
      var hit = rows.filter(function (r) { return r.id === p.id; })[0];
      if (hit) hit.qty = r2(hit.qty + 1);
      else rows.push({ id: p.id, name: p.name, sub: (p.sku || '') + '　' + (p.unit || ''), qty: 1, price: p.salePrice });
      renderRows();
    });
    itemsEl.addEventListener('input', function (e) {
      var row = e.target.closest('.item-row'); if (!row) return;
      var i = Number(row.getAttribute('data-i'));
      if (e.target.classList.contains('qy')) rows[i].qty = r2(num(e.target.value));
      if (e.target.classList.contains('px')) rows[i].price = r2(num(e.target.value));
      row.querySelector('.s').textContent = amt(num(rows[i].qty) * num(rows[i].price));
      paintTotal();
    });
    itemsEl.addEventListener('click', function (e) {
      var d = e.target.closest('.del'); if (!d) return;
      rows.splice(Number(d.closest('.item-row').getAttribute('data-i')), 1);
      renderRows();
    });

    bindPicker($('#poMemKw'), $('#poMemPick'), async function (kw) {
      var d = await api('/members?page=1&size=10&keyword=' + encodeURIComponent(kw));
      return ((d && d.records) || []).map(function (m) {
        return { id: m.id, name: m.name, phone: m.phone, balance: m.balance, sub: (m.phone || '') + '　余额 ¥' + amt(m.balance) };
      });
    }, function (m) {
      member = m;
      $('#poMemTag').textContent = m.name + '（余额 ¥' + amt(m.balance) + '）';
      $('#poMemTag').className = 'tag ok';
    });
    $('#poMemTag').addEventListener('click', function () {
      member = null; this.textContent = '散客'; this.className = 'tag';
    });
    $('#poCh').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      Array.prototype.forEach.call(this.children, function (x) { x.className = ''; });
      b.className = 'on'; ch = b.getAttribute('data-c');
    });

    $('#poPay').addEventListener('click', async function () {
      if (!rows.length) return toast('购物车是空的', true);
      if (rows.some(function (r) { return !(num(r.qty) > 0); })) return toast('数量必须大于 0', true);
      var t = r2(total());
      if (!(t > 0)) return toast('金额必须大于 0', true);
      if (!await askConfirm('收款 ¥' + amt(t) + '（' + channelName(ch) + '）？', '确认收款')) return;
      this.disabled = true; showMask();
      try {
        var externalNo = 'M' + Date.now() + String(Math.floor(Math.random() * 900) + 100);
        var o = await api('/orders', {
          method: 'POST',
          body: {
            externalNo: externalNo,
            source: 'MOBILE',
            memberId: member ? member.id : undefined,
            items: rows.map(function (r) { return { productId: r.id, qty: num(r.qty), unitPrice: num(r.price) }; })
          }
        });
        var orderId = num(o && o.id);
        // 以服务端算出的应收为准：逐行/折扣四舍五入后可能与手机端连乘结果差一分，
        // 差一分就会被判「支付金额不足」。
        var due = num(o && (o.payableAmount != null ? o.payableAmount : o.payable));
        if (!(due > 0)) due = t;
        await api('/orders/pay', { method: 'POST', body: { orderId: orderId, channel: ch, paidAmount: due } });
        var no = (o && (o.orderNo || o.order_no)) || '';
        screen.innerHTML =
          '<div class="card" style="text-align:center;padding:26px 16px">' +
          '<div style="font-size:15px;color:#55636c">收款成功</div>' +
          '<div style="font-size:30px;font-weight:700;color:var(--primary-ink);margin:10px 0">¥' + amt(due) + '</div>' +
          '<div class="muted-note">' + esc(channelName(ch)) + (no ? '　单号 ' + esc(no) : '') + '</div>' +
          '</div>' +
          '<div class="foot-actions"><button class="btn" id="poBack" style="flex:1">返回业务</button>' +
          '<button class="btn btn-primary" id="poAgain" style="flex:1">继续开单</button></div>';
        rows = []; member = null;
        $('#poBack').addEventListener('click', function () { S.stack.pop(); go('biz', {}, { replace: true }); });
        $('#poAgain').addEventListener('click', function () { render('posNew', {}, false); });
      } catch (e) { toast(e.message, true); this.disabled = false; } finally { hideMask(); }
    });
    renderRows();
  };

  /* ================= 批发销售 ================= */
  var WS_STATUS = { 1: '待出库', 2: '已出库', 3: '作废' };
  VIEWS.wsList = async function () {
    setBar('批发单', storeLabel(), true);
    screen.innerHTML =
      '<div class="search-box"><input id="wsKw" placeholder="单号 / 客户名称"></div>' +
      '<div id="wsBox"><div class="card empty">加载中…</div></div>' +
      '<div style="height:10px"></div><button class="btn btn-primary btn-block" id="wsNew">+ 开批发单</button>';
    var page = 1, all = [], total = 0, kw = '';
    async function load(more) {
      var d = await api('/wholesale/orders?page=' + page + '&size=20' + (kw ? '&keyword=' + encodeURIComponent(kw) : ''));
      var recs = (d && d.list) || [];
      total = num(d && d.total);
      all = more ? all.concat(recs) : recs;
      var box = $('#wsBox');
      box.innerHTML = all.length ? '<div class="list">' + all.map(function (x) {
        var st = num(x.status);
        return '<div class="li"><div class="body"><div class="t1"><span class="no">' + esc(x.orderNo) + '</span>' +
          '<span class="tag ' + (st === 1 ? 'wait' : (st === 2 ? 'ok' : '')) + '">' + esc(WS_STATUS[st] || '未知') + '</span></div>' +
          '<div class="t2">' + esc(x.customerName || '—') + '　' + esc(x.createdAt || '') + '　' + r2(x.totalQty) + ' 件</div></div>' +
          '<div style="text-align:right"><div class="amt">¥' + amt(x.totalAmount) + '</div>' +
          (st === 1 ? '<button class="btn btn-sm btn-ghost" data-ship="' + x.id + '" style="margin-top:6px">发货</button>' : '') +
          '</div></div>';
      }).join('') + '</div>' + (all.length < total ? '<button class="more-btn" id="wsMore">加载更多（' + all.length + '/' + total + '）</button>' : '')
        : '<div class="card"><div class="empty">还没有批发单</div></div>';
      var mb = $('#wsMore');
      if (mb) mb.addEventListener('click', function () { page++; load(true).catch(function (e) { toast(e.message, true); }); });
    }
    $('#wsBox').addEventListener('click', async function (e) {
      var b = e.target.closest('[data-ship]'); if (!b) return;
      if (!await askConfirm('确认发货出库？库存会被扣减', '确认发货')) return;
      b.disabled = true; showMask();
      try {
        await api('/wholesale/orders/' + b.getAttribute('data-ship') + '/ship', { method: 'POST', body: {} });
        toast('已发货出库');
        page = 1; await load(false);
      } catch (err) { toast(err.message, true); b.disabled = false; } finally { hideMask(); }
    });
    var t = null;
    $('#wsKw').addEventListener('input', function () {
      clearTimeout(t); var v = this.value.trim();
      t = setTimeout(function () { kw = v; page = 1; load(false).catch(function (e) { toast(e.message, true); }); }, 300);
    });
    $('#wsNew').addEventListener('click', function () { go('wsNew'); });
    await load(false);
  };

  VIEWS.wsNew = async function () {
    setBar('开批发单', storeLabel(), true);
    var rows = [], customer = null;
    screen.innerHTML =
      '<div class="card" style="padding:12px 14px 8px">' +
      '<div class="card-h"><h3>批发客户</h3><span class="tag" id="wnTag">未选择</span></div>' +
      '<div class="search-box" style="margin:0"><input id="wnCust" placeholder="客户名称 / 编码 / 电话" autocomplete="off"></div>' +
      '<div id="wnPick"></div>' +
      '<button class="btn btn-sm btn-ghost" id="wnAdd" style="margin-top:8px">+ 新客户</button>' +
      '<div id="wnAddBox"></div>' +
      '</div>' +
      '<div class="form-card"><div class="form-row"><label>备注</label><input id="wnRemark" placeholder="可不填"></div></div>' +
      '<div class="card"><div class="search-box"><input id="wnKw" placeholder="扫码 / 输条码、编码、品名选货"></div>' +
      '<div id="wnProdPick"></div>' +
      '<div id="wnItems"><div class="empty" style="padding:18px">还没有商品</div></div>' +
      '<div class="total-row"><span>合计 <span id="wnQty" style="color:#7b8a93">0</span> 件</span><b id="wnTotal">¥0.00</b></div></div>' +
      '<div class="foot-actions"><button class="btn btn-primary btn-block" id="wnSave">保存批发单（待出库）</button></div>';

    var itemsEl = $('#wnItems');
    function total() { return rows.reduce(function (a, r) { return a + num(r.qty) * num(r.price); }, 0); }
    function paint() {
      $('#wnQty').textContent = r2(rows.reduce(function (a, r) { return a + num(r.qty); }, 0));
      $('#wnTotal').textContent = '¥' + amt(total());
    }
    function renderRows() {
      itemsEl.innerHTML = rows.length ? '<div class="items-head"><span>商品</span><span>数量</span><span>单价</span><span style="text-align:right">金额</span></div>' +
        rows.map(function (r, i) {
          return '<div class="item-row" data-i="' + i + '"><div class="nm">' + esc(r.name) + '<span>' + esc(r.sub || '') + '</span></div>' +
            '<input class="qy" inputmode="decimal" value="' + r2(r.qty) + '">' +
            '<input class="px" inputmode="decimal" value="' + amt(r.price) + '">' +
            '<div class="s">' + amt(num(r.qty) * num(r.price)) + '</div>' + delBtn() + '</div>';
        }).join('') : '<div class="empty" style="padding:18px">还没有商品</div>';
      paint();
    }

    bindPicker($('#wnCust'), $('#wnPick'), async function (kw) {
      var d = await api('/wholesale/customers?page=1&size=10&keyword=' + encodeURIComponent(kw));
      return ((d && d.list) || []).map(function (c) {
        return { id: c.id, name: c.name, levelId: c.levelId, rate: c.rate, sub: (c.code || '') + '　' + (c.phone || '') + '　' + (c.levelName || '') + '　折扣 ' + num(c.rate) / 10 + '折' };
      });
    }, function (c) {
      customer = c;
      $('#wnTag').textContent = c.name;
      $('#wnTag').className = 'tag ok';
      rows = [];
      renderRows();
    });

    $('#wnAdd').addEventListener('click', function () {
      var box = $('#wnAddBox');
      if (box.innerHTML) { box.innerHTML = ''; return; }
      box.innerHTML = '<div class="form-card" style="margin:8px 0 0">' +
        '<div class="form-row"><label>名称</label><input id="wcName" placeholder="必填"></div>' +
        '<div class="form-row"><label>联系人</label><input id="wcContact" placeholder="可不填"></div>' +
        '<div class="form-row"><label>电话</label><input id="wcPhone" inputmode="numeric" placeholder="可不填"></div>' +
        '<div class="form-row"><label>地址</label><input id="wcAddr" placeholder="可不填"></div>' +
        '<div class="foot-actions"><button class="btn btn-primary btn-block" id="wcSave">保存客户</button></div></div>';
      $('#wcSave').addEventListener('click', async function () {
        var name = $('#wcName').value.trim();
        if (!name) return toast('请填写客户名称', true);
        this.disabled = true; showMask();
        try {
          var d = await api('/wholesale/customers', {
            method: 'POST',
            body: { name: name, contact: $('#wcContact').value.trim(), phone: $('#wcPhone').value.trim(), address: $('#wcAddr').value.trim() }
          });
          customer = { id: (d && d.id) || (d && d.data && d.data.id), name: name };
          $('#wnTag').textContent = name; $('#wnTag').className = 'tag ok';
          box.innerHTML = '';
          toast('客户已创建');
        } catch (e) { toast(e.message, true); this.disabled = false; } finally { hideMask(); }
      });
    });

    bindPicker($('#wnKw'), $('#wnProdPick'), async function (kw) {
      var d = await api('/wholesale/products?keyword=' + encodeURIComponent(kw) + '&limit=20' + (customer && customer.levelId ? '&levelId=' + customer.levelId : ''));
      return (d || []).map(function (p) {
        return {
          id: p.productId, name: p.name, price: p.price,
          sub: [p.sku || '', p.barcode || '', p.unit || ''].filter(Boolean).join('　')
        };
      });
    }, function (p) {
      var hit = rows.filter(function (r) { return r.id === p.id; })[0];
      if (hit) hit.qty = r2(hit.qty + 1);
      else rows.push({ id: p.id, name: p.name, sub: p.sub, qty: 1, price: p.price });
      renderRows();
    });
    itemsEl.addEventListener('input', function (e) {
      var row = e.target.closest('.item-row'); if (!row) return;
      var i = Number(row.getAttribute('data-i'));
      if (e.target.classList.contains('qy')) rows[i].qty = r2(num(e.target.value));
      if (e.target.classList.contains('px')) rows[i].price = r2(num(e.target.value));
      row.querySelector('.s').textContent = amt(num(rows[i].qty) * num(rows[i].price));
      paint();
    });
    itemsEl.addEventListener('click', function (e) {
      var d = e.target.closest('.del'); if (!d) return;
      rows.splice(Number(d.closest('.item-row').getAttribute('data-i')), 1);
      renderRows();
    });

    $('#wnSave').addEventListener('click', async function () {
      if (!customer || !customer.id) return toast('请先选择批发客户', true);
      if (!rows.length) return toast('请先添加商品', true);
      this.disabled = true; showMask();
      try {
        var d = await api('/wholesale/orders', {
          method: 'POST',
          body: {
            customerId: customer.id,
            remark: $('#wnRemark').value.trim(),
            items: rows.map(function (r) { return { productId: r.id, qty: num(r.qty), price: num(r.price) }; })
          }
        });
        toast('批发单已保存' + (d && d.orderNo ? '：' + d.orderNo : ''));
        S.stack.pop(); go('wsList', {}, { replace: true });
      } catch (e) { toast(e.message, true); } finally { this.disabled = false; hideMask(); }
    });
    renderRows();
  };

  /* ================= 快速盘点 ================= */
  VIEWS.checkList = async function () {
    setBar('盘点单', storeLabel(), true);
    screen.innerHTML = '<div id="ckBox"><div class="card empty">加载中…</div></div>' +
      '<div style="height:10px"></div><button class="btn btn-primary btn-block" id="ckNew">+ 快速盘点</button>';
    var page = 1, all = [], total = 0;
    async function load(more) {
      var d = await api('/stock-checks?page=' + page + '&size=20');
      var recs = (d && d.records) || [];
      total = num(d && d.total);
      all = more ? all.concat(recs) : recs;
      $('#ckBox').innerHTML = all.length ? '<div class="list">' + all.map(function (x) {
        var st = num(x.status);
        var diff = num(x.diffQty);
        return '<div class="li"><div class="body"><div class="t1"><span class="no">' + esc(x.checkNo) + '</span>' +
          '<span class="tag ' + (st === 2 ? 'ok' : 'wait') + '">' + esc(x.statusText || (st === 2 ? '已审核' : '待审核')) + '</span></div>' +
          '<div class="t2">' + esc(x.warehouseName || '') + '　' + esc(x.checkDate || '') + '　' + num(x.itemCount) + ' 项</div></div>' +
          '<div class="amt" style="color:' + (diff < 0 ? 'var(--danger)' : (diff > 0 ? 'var(--ok)' : 'var(--muted)')) + '">' + (diff > 0 ? '+' : '') + r2(diff) +
          '<div style="font-size:11px;font-weight:400;color:#7b8a93">差异</div></div></div>';
      }).join('') + '</div>' + (all.length < total ? '<button class="more-btn" id="ckMore">加载更多（' + all.length + '/' + total + '）</button>' : '')
        : '<div class="card"><div class="empty">还没有盘点单</div></div>';
      var mb = $('#ckMore');
      if (mb) mb.addEventListener('click', function () { page++; load(true).catch(function (e) { toast(e.message, true); }); });
    }
    $('#ckNew').addEventListener('click', function () { go('checkNew'); });
    await load(false);
  };

  VIEWS.checkNew = async function () {
    await ensureStore();
    setBar('快速盘点', storeLabel(), true);
    var whs = [];
    try {
      var d = await api('/warehouses');
      var sid = num(S.actStore) || num(S.me && S.me.storeId);
      whs = ((d && d.records) || []).filter(function (w) { return num(w.storeId) === sid; });
    } catch (e) { whs = []; }
    var rows = [], whId = num(whs[0] && whs[0].id);
    screen.innerHTML =
      '<div class="form-card">' +
      '<div class="form-row"><label>仓库</label><select id="ckWh">' + (whs.length ? whs.map(function (w) {
        return '<option value="' + w.id + '">' + esc(w.name) + '</option>';
      }).join('') : '<option value="0">未配置仓库</option>') + '</select></div>' +
      '<div class="form-row"><label>备注</label><input id="ckRemark" placeholder="可不填"></div>' +
      '</div>' +
      '<div class="card"><div class="search-box"><input id="ckKw" placeholder="扫码 / 输条码、编码、品名"></div>' +
      '<div id="ckPick"></div>' +
      '<div id="ckItems"><div class="empty" style="padding:18px">还没有商品，先搜索添加</div></div>' +
      '<div class="total-row"><span>共 <span id="ckCnt" style="color:#7b8a93">0</span> 项，差异 <span id="ckDiff" style="color:#7b8a93">0</span></span>' +
      '<b id="ckDiffAmt" style="font-size:15px">¥0.00</b></div></div>' +
      '<div class="foot-actions"><button class="btn" id="ckSave" style="flex:1">保存待审</button>' +
      '<button class="btn btn-primary" id="ckAudit" style="flex:1.2">保存并审核</button></div>';

    var itemsEl = $('#ckItems');
    function paint() {
      var diffQty = rows.reduce(function (a, r) { return a + (num(r.actual) - num(r.book)); }, 0);
      var diffAmt = rows.reduce(function (a, r) { return a + (num(r.actual) - num(r.book)) * num(r.cost); }, 0);
      $('#ckCnt').textContent = rows.length;
      $('#ckDiff').textContent = (diffQty > 0 ? '+' : '') + r2(diffQty);
      $('#ckDiffAmt').textContent = (diffAmt > 0 ? '+' : '') + '¥' + amt(diffAmt);
    }
    function renderRows() {
      itemsEl.innerHTML = rows.length ? '<div class="items-head"><span>商品</span><span>实盘</span><span>账面</span><span style="text-align:right">差异</span></div>' +
        rows.map(function (r, i) {
          var diff = num(r.actual) - num(r.book);
          return '<div class="item-row" data-i="' + i + '"><div class="nm">' + esc(r.name) + '<span>' + esc(r.sub || '') + '</span></div>' +
            '<input class="ac" inputmode="decimal" value="' + r2(r.actual) + '">' +
            '<div class="s" style="flex:0 0 72px;text-align:center;color:#7b8a93">' + r2(r.book) + '</div>' +
            '<div class="s" style="color:' + (diff < 0 ? 'var(--danger)' : (diff > 0 ? 'var(--ok)' : 'var(--muted)')) + '">' + (diff > 0 ? '+' : '') + r2(diff) + '</div>' +
            delBtn() + '</div>';
        }).join('') : '<div class="empty" style="padding:18px">还没有商品，先搜索添加</div>';
      paint();
    }
    bindPicker($('#ckKw'), $('#ckPick'), async function (kw) {
      var d2 = await api('/stock-checks/quick-products?keyword=' + encodeURIComponent(kw) + '&warehouseId=' + whId + '&size=20');
      return ((d2 && d2.records) || []).map(function (p) {
        return {
          id: p.productId, name: p.productName, book: num(p.bookQty), cost: num(p.costPrice),
          sub: [p.productCode || '', p.barcode || '', p.unitName || '', '账面 ' + r2(p.bookQty)].filter(Boolean).join('　')
        };
      });
    }, function (p) {
      if (rows.some(function (r) { return r.id === p.id; })) { toast('该商品已在盘点明细里'); return; }
      rows.push({ id: p.id, name: p.name, sub: p.sub, book: p.book, cost: p.cost, actual: p.book });
      renderRows();
    });
    $('#ckWh').addEventListener('change', function () {
      whId = num(this.value);
      rows = []; renderRows();
    });
    itemsEl.addEventListener('input', function (e) {
      var row = e.target.closest('.item-row'); if (!row || !e.target.classList.contains('ac')) return;
      var i = Number(row.getAttribute('data-i'));
      rows[i].actual = r2(num(e.target.value));
      var diff = num(rows[i].actual) - num(rows[i].book);
      var last = row.querySelectorAll('.s')[1];
      if (last) {
        last.textContent = (diff > 0 ? '+' : '') + r2(diff);
        last.style.color = diff < 0 ? 'var(--danger)' : (diff > 0 ? 'var(--ok)' : 'var(--muted)');
      }
      paint();
    });
    itemsEl.addEventListener('click', function (e) {
      var dl = e.target.closest('.del'); if (!dl) return;
      rows.splice(Number(dl.closest('.item-row').getAttribute('data-i')), 1);
      renderRows();
    });

    async function submit(audit, btn) {
      if (!whId) return toast('请选择盘点仓库', true);
      if (!rows.length) return toast('请先添加盘点商品', true);
      btn.disabled = true; showMask();
      try {
        var r = await api('/stock-checks/quick', {
          method: 'POST',
          body: {
            warehouseId: whId, autoAudit: audit ? 1 : 0, remark: $('#ckRemark').value.trim(),
            items: rows.map(function (x) { return { productId: x.id, actualQty: num(x.actual) }; })
          }
        });
        toast('盘点单已保存' + (audit ? '并审核' : '待审核') + (r && r.checkNo ? '：' + r.checkNo : ''));
        S.stack.pop(); go('checkList', {}, { replace: true });
      } catch (e) { toast(e.message, true); } finally { btn.disabled = false; hideMask(); }
    }
    $('#ckSave').addEventListener('click', function () { submit(false, this); });
    $('#ckAudit').addEventListener('click', function () { submit(true, this); });
    renderRows();
  };

  /* ================= 配送 / 调拨 ================= */
  VIEWS.distList = async function () {
    setBar('配送单', storeLabel(), true);
    screen.innerHTML = '<div id="dsBox"><div class="card empty">加载中…</div></div>' +
      '<div style="height:10px"></div><button class="btn btn-primary btn-block" id="dsNew">+ 新建配送 / 调拨</button>';
    var page = 1, all = [], total = 0;
    async function load(more) {
      var d = await api('/distributions?page=' + page + '&size=20');
      var recs = (d && d.records) || [];
      total = num(d && d.total);
      all = more ? all.concat(recs) : recs;
      $('#dsBox').innerHTML = all.length ? '<div class="list">' + all.map(function (x) {
        var st = num(x.status);
        return '<div class="li"><div class="body"><div class="t1"><span class="no">' + esc(x.distributionNo) + '</span>' +
          '<span class="tag ' + (st === 2 ? 'wait' : (st === 5 || st === 3 ? 'ok' : '')) + '">' + esc(x.statusText || '') + '</span></div>' +
          '<div class="t2">' + esc(x.typeText || '') + '　' + esc(x.fromStoreName || '') + ' → ' + esc(x.toStoreName || '') + '　' + num(x.totalQty) + ' 件</div>' +
          '<div class="t2">' + esc(x.createdAt || '') + '</div></div>' +
          '<div style="text-align:right">' +
          (st === 1 ? '<button class="btn btn-sm btn-ghost" data-ship="' + x.id + '">发货</button>' : '') +
          (st === 2 ? '<button class="btn btn-sm btn-ghost" data-recv="' + x.id + '">收货</button>' : '') +
          '</div></div>';
      }).join('') + '</div>' + (all.length < total ? '<button class="more-btn" id="dsMore">加载更多（' + all.length + '/' + total + '）</button>' : '')
        : '<div class="card"><div class="empty">还没有配送单</div></div>';
      var mb = $('#dsMore');
      if (mb) mb.addEventListener('click', function () { page++; load(true).catch(function (e) { toast(e.message, true); }); });
    }
    $('#dsBox').addEventListener('click', async function (e) {
      var ship = e.target.closest('[data-ship]');
      var recv = e.target.closest('[data-recv]');
      if (!ship && !recv) return;
      var id = num((ship || recv).getAttribute(ship ? 'data-ship' : 'data-recv'));
      if (ship && !await askConfirm('确认发货？调出仓库存会扣减', '确认发货')) return;
      if (recv && !await askConfirm('确认按发货数量全数收货？', '确认收货')) return;
      (ship || recv).disabled = true; showMask();
      try {
        if (ship) await api('/distributions/' + id + '/ship', { method: 'POST', body: {} });
        else await api('/distributions/' + id + '/receive', { method: 'POST', body: {} });
        toast(ship ? '已发货，货在途' : '已收货入库');
        page = 1; await load(false);
      } catch (err) { toast(err.message, true); (ship || recv).disabled = false; } finally { hideMask(); }
    });
    $('#dsNew').addEventListener('click', function () { go('distNew'); });
    await load(false);
  };

  VIEWS.distNew = async function () {
    await ensureStore();
    setBar('新建配送 / 调拨', storeLabel(), true);
    var stores = (S.stores || []).slice();
    var curStore = num(S.actStore) || num(S.me && S.me.storeId);
    if (!isHQ()) {
      stores = [{ id: curStore, name: storeLabel() }];
    }
    var toStores = stores.filter(function (s) { return num(s.id) !== curStore; });
    var allWh = [];
    try { var d = await api('/warehouses'); allWh = (d && d.records) || []; } catch (e) { allWh = []; }
    function whOf(sid) {
      var list = allWh.filter(function (w) { return num(w.storeId) === num(sid); });
      return list.length ? list.map(function (w) { return '<option value="' + w.id + '">' + esc(w.name) + '</option>'; }).join('') : '<option value="0">未配置仓库</option>';
    }
    var rows = [], type = 1;
    screen.innerHTML =
      '<div class="chips" id="dnType"><button data-t="1" class="on">配送（总部/大仓发给门店）</button><button data-t="2">调拨（门店之间）</button></div>' +
      '<div class="form-card">' +
      '<div class="form-row"><label>调出门店</label><select id="dnFrom">' + stores.map(function (s) {
        return '<option value="' + s.id + '"' + (num(s.id) === curStore ? ' selected' : '') + '>' + esc(s.name) + '</option>';
      }).join('') + '</select></div>' +
      '<div class="form-row"><label>调出仓</label><select id="dnFromWh">' + whOf(curStore) + '</select></div>' +
      '<div class="form-row"><label>调入门店</label><select id="dnTo">' + (toStores.length ? toStores.map(function (s) {
        return '<option value="' + s.id + '">' + esc(s.name) + '</option>';
      }).join('') : '<option value="0">无其他门店</option>') + '</select></div>' +
      '<div class="form-row"><label>调入仓</label><select id="dnToWh">' + whOf(toStores[0] ? toStores[0].id : 0) + '</select></div>' +
      '<div class="form-row"><label>备注</label><input id="dnRemark" placeholder="可不填"></div>' +
      '</div>' +
      '<div class="card"><div class="search-box"><input id="dnKw" placeholder="扫码 / 输条码、编码、品名"></div>' +
      '<div id="dnPick"></div>' +
      '<div id="dnItems"><div class="empty" style="padding:18px">还没有商品</div></div>' +
      '<div class="total-row"><span>合计 <span id="dnQty" style="color:#7b8a93">0</span> 件</span><b id="dnCnt" style="font-size:15px">0 项</b></div></div>' +
      '<div class="foot-actions"><button class="btn btn-primary btn-block" id="dnSave">生成单据</button></div>';

    $('#dnType').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      Array.prototype.forEach.call(this.children, function (x) { x.className = ''; });
      b.className = 'on'; type = num(b.getAttribute('data-t'));
    });
    $('#dnFrom').addEventListener('change', function () {
      $('#dnFromWh').innerHTML = whOf(num(this.value));
    });
    $('#dnTo').addEventListener('change', function () {
      $('#dnToWh').innerHTML = whOf(num(this.value));
    });

    var itemsEl = $('#dnItems');
    function paint() {
      $('#dnQty').textContent = r2(rows.reduce(function (a, r) { return a + num(r.qty); }, 0));
      $('#dnCnt').textContent = rows.length + ' 项';
    }
    function renderRows() {
      itemsEl.innerHTML = rows.length ? '<div class="items-head"><span>商品</span><span>数量</span><span>单位</span><span></span></div>' +
        rows.map(function (r, i) {
          return '<div class="item-row" data-i="' + i + '"><div class="nm">' + esc(r.name) + '<span>' + esc(r.sub || '') + '</span></div>' +
            '<input class="qy" inputmode="decimal" value="' + r2(r.qty) + '">' +
            '<div class="s" style="flex:0 0 48px;text-align:center;color:#7b8a93">' + esc(r.unit || '') + '</div>' + delBtn() + '</div>';
        }).join('') : '<div class="empty" style="padding:18px">还没有商品</div>';
      paint();
    }
    bindPicker($('#dnKw'), $('#dnPick'), findProducts, function (p) {
      var hit = rows.filter(function (r) { return r.id === p.id; })[0];
      if (hit) hit.qty = r2(hit.qty + 1);
      else rows.push({ id: p.id, name: p.name, sub: p.sub, unit: p.unit, qty: 1 });
      renderRows();
    });
    itemsEl.addEventListener('input', function (e) {
      var row = e.target.closest('.item-row'); if (!row || !e.target.classList.contains('qy')) return;
      rows[Number(row.getAttribute('data-i'))].qty = r2(num(e.target.value));
      paint();
    });
    itemsEl.addEventListener('click', function (e) {
      var dl = e.target.closest('.del'); if (!dl) return;
      rows.splice(Number(dl.closest('.item-row').getAttribute('data-i')), 1);
      renderRows();
    });

    $('#dnSave').addEventListener('click', async function () {
      var toStoreId = num($('#dnTo').value);
      if (!toStoreId) return toast('请选择调入门店', true);
      if (!rows.length) return toast('请先添加商品', true);
      var body = {
        type: type,
        fromStoreId: num($('#dnFrom').value),
        toStoreId: toStoreId,
        fromWarehouseId: num($('#dnFromWh').value),
        toWarehouseId: num($('#dnToWh').value),
        remark: $('#dnRemark').value.trim(),
        items: rows.map(function (r) { return { productId: r.id, qty: num(r.qty) }; })
      };
      this.disabled = true; showMask();
      try {
        var d = await api('/distributions', { method: 'POST', body: body });
        toast('单据已生成' + (d && d.distributionNo ? '：' + d.distributionNo : ''));
        S.stack.pop(); go('distList', {}, { replace: true });
      } catch (e) { toast(e.message, true); } finally { this.disabled = false; hideMask(); }
    });
    renderRows();
  };

  /* ================= 要货申请 ================= */
  VIEWS.reqList = async function () {
    setBar('要货单', storeLabel(), true);
    screen.innerHTML = '<div id="rqBox"><div class="card empty">加载中…</div></div>' +
      '<div style="height:10px"></div><button class="btn btn-primary btn-block" id="rqNew">+ 要货申请</button>';
    var page = 1, all = [], total = 0;
    async function load(more) {
      var d = await api('/distribution-requests?page=' + page + '&size=20');
      var recs = (d && d.records) || (d && d.list) || [];
      total = num(d && d.total);
      all = more ? all.concat(recs) : recs;
      $('#rqBox').innerHTML = all.length ? '<div class="list">' + all.map(function (x) {
        var st = num(x.status);
        return '<div class="li"><div class="body"><div class="t1"><span class="no">' + esc(x.requestNo) + '</span>' +
          '<span class="tag ' + (st === 1 ? 'wait' : (st === 4 ? '' : 'ok')) + '">' + esc(x.statusText || '') + '</span></div>' +
          '<div class="t2">' + esc(x.storeName || '') + '　' + num(x.totalQty) + ' 件　' + esc(String(x.createdAt || '').slice(0, 16)) + '</div></div></div>';
      }).join('') + '</div>' + (all.length < total ? '<button class="more-btn" id="rqMore">加载更多（' + all.length + '/' + total + '）</button>' : '')
        : '<div class="card"><div class="empty">还没有要货单</div></div>';
      var mb = $('#rqMore');
      if (mb) mb.addEventListener('click', function () { page++; load(true).catch(function (e) { toast(e.message, true); }); });
    }
    $('#rqNew').addEventListener('click', function () { go('reqNew'); });
    await load(false);
  };

  VIEWS.reqNew = async function () {
    await ensureStore();
    setBar('要货申请', storeLabel(), true);
    var rows = [];
    screen.innerHTML =
      '<div class="form-card">' +
      '<div class="form-row"><label>要货门店</label><input value="' + esc(storeLabel()) + '" disabled></div>' +
      '<div class="form-row"><label>期望到货</label><input type="date" id="rqDate" value="' + ymd(new Date(Date.now() + 86400000)) + '"></div>' +
      '<div class="form-row"><label>备注</label><input id="rqRemark" placeholder="可不填"></div>' +
      '</div>' +
      '<div class="card"><div class="search-box"><input id="rqKw" placeholder="扫码 / 输条码、编码、品名"></div>' +
      '<div id="rqPick"></div>' +
      '<div id="rqItems"><div class="empty" style="padding:18px">还没有商品</div></div>' +
      '<div class="total-row"><span>合计 <span id="rqQty" style="color:#7b8a93">0</span> 件</span><b id="rqCnt" style="font-size:15px">0 项</b></div></div>' +
      '<div class="foot-actions"><button class="btn btn-primary btn-block" id="rqSave">提交要货</button></div>';

    var itemsEl = $('#rqItems');
    function paint() {
      $('#rqQty').textContent = r2(rows.reduce(function (a, r) { return a + num(r.qty); }, 0));
      $('#rqCnt').textContent = rows.length + ' 项';
    }
    function renderRows() {
      itemsEl.innerHTML = rows.length ? '<div class="items-head"><span>商品</span><span>数量</span><span>单位</span><span></span></div>' +
        rows.map(function (r, i) {
          return '<div class="item-row" data-i="' + i + '"><div class="nm">' + esc(r.name) + '<span>' + esc(r.sub || '') + '</span></div>' +
            '<input class="qy" inputmode="decimal" value="' + r2(r.qty) + '">' +
            '<div class="s" style="flex:0 0 48px;text-align:center;color:#7b8a93">' + esc(r.unit || '') + '</div>' + delBtn() + '</div>';
        }).join('') : '<div class="empty" style="padding:18px">还没有商品</div>';
      paint();
    }
    bindPicker($('#rqKw'), $('#rqPick'), findProducts, function (p) {
      var hit = rows.filter(function (r) { return r.id === p.id; })[0];
      if (hit) hit.qty = r2(hit.qty + 1);
      else rows.push({ id: p.id, name: p.name, sub: p.sub, unit: p.unit, qty: 1 });
      renderRows();
    });
    itemsEl.addEventListener('input', function (e) {
      var row = e.target.closest('.item-row'); if (!row || !e.target.classList.contains('qy')) return;
      rows[Number(row.getAttribute('data-i'))].qty = r2(num(e.target.value));
      paint();
    });
    itemsEl.addEventListener('click', function (e) {
      var dl = e.target.closest('.del'); if (!dl) return;
      rows.splice(Number(dl.closest('.item-row').getAttribute('data-i')), 1);
      renderRows();
    });

    $('#rqSave').addEventListener('click', async function () {
      if (!rows.length) return toast('请先添加商品', true);
      this.disabled = true; showMask();
      try {
        var d = await api('/distribution-requests', {
          method: 'POST',
          body: {
            storeId: num(S.actStore) || num(S.me && S.me.storeId),
            expectDate: $('#rqDate').value || '',
            remark: $('#rqRemark').value.trim(),
            items: rows.map(function (r) { return { productId: r.id, qty: num(r.qty) }; })
          }
        });
        toast('要货申请已提交' + (d && d.requestNo ? '：' + d.requestNo : ''));
        S.stack.pop(); go('reqList', {}, { replace: true });
      } catch (e) { toast(e.message, true); } finally { this.disabled = false; hideMask(); }
    });
    renderRows();
  };

  /* ---------------- 常用报表 ---------------- */
  var REPORT_RANGES = [['today', '今日'], ['week', '本周'], ['month', '本月']];

  function rangeDates(key) {
    var now = new Date();
    var t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var from = new Date(t0);
    if (key === 'week') from.setDate(from.getDate() - ((t0.getDay() + 6) % 7));
    if (key === 'month') from = new Date(now.getFullYear(), now.getMonth(), 1);
    return { start: ymd(from), end: ymd(t0) };
  }
  function rangeChips(id, cur) {
    return '<div class="chips" id="' + id + '">' + REPORT_RANGES.map(function (r) {
      return '<button data-r="' + r[0] + '" class="' + (cur === r[0] ? 'on' : '') + '">' + r[1] + '</button>';
    }).join('') + '</div>';
  }

  VIEWS.reportSales = async function (params) {
    var key = params.range || 'today';
    setBar('销售汇总', storeLabel(), true);
    screen.innerHTML = rangeChips('rsChips', key) + '<div id="rsBody"><div class="card empty">加载中…</div></div>';
    $('#rsChips').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      go('reportSales', { range: b.getAttribute('data-r') }, { replace: true });
    });

    var rg = rangeDates(key);
    var d = await api('/report/sales-summary?start=' + rg.start + '&end=' + rg.end);
    var t = d.totals || {};
    var daily = (d.daily || []).filter(function (x) { return num(x.orderCount) > 0 || num(x.paid) > 0; });

    var html = '<div class="card"><div class="card-h"><h3>汇总</h3><span class="tag">' + esc(rg.start + ' ~ ' + rg.end) + '</span></div>' +
      '<div class="kpi-grid" style="margin:0">' +
      kpi('营业额', '¥' + amt(num(t.paid) - num(t.refund))) +
      kpi('订单数', num(t.orderCount) + ' 单') +
      kpi('客单价', '¥' + amt(t.avgTicket)) +
      kpi('会员消费', '¥' + amt(t.memberPaid)) +
      '</div>' +
      '<div class="kv" style="margin-top:10px"><span>实收 / 退款</span><b>¥' + amt(t.paid) + ' / ¥' + amt(t.refund) + '</b></div>' +
      '<div class="kv"><span>原价 / 优惠</span><b>¥' + amt(t.original) + ' / ¥' + amt(num(t.discount) + num(t.promotion)) + '</b></div>' +
      '<div class="kv"><span>销售数量</span><b>' + r2(t.qty) + '</b></div>' +
      '</div>';

    html += '<div class="card"><div class="card-h"><h3>按日</h3></div>' +
      (daily.length ? daily.map(function (x) {
        return '<div class="kv"><span>' + esc(String(x.date).slice(5)) + '　' + num(x.orderCount) + ' 单</span>' +
          '<b>¥' + amt(num(x.paid) - num(x.refund)) + '</b></div>';
      }).join('') : '<div class="empty" style="padding:14px">这段时间没有销售</div>') + '</div>';
    $('#rsBody').innerHTML = html;
  };

  var AN_BY = [['product', '商品'], ['category', '分类'], ['hour', '时段']];
  VIEWS.reportAnalysis = async function (params) {
    var key = params.range || 'today';
    var by = params.by || 'product';
    setBar('销售分析', storeLabel(), true);
    screen.innerHTML = rangeChips('raChips', key) +
      '<div class="chips small" id="raBy">' + AN_BY.map(function (x) {
        return '<button data-b="' + x[0] + '" class="' + (by === x[0] ? 'on' : '') + '">' + x[1] + '</button>';
      }).join('') + '</div><div id="raBody"><div class="card empty">加载中…</div></div>';
    $('#raChips').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      go('reportAnalysis', { range: b.getAttribute('data-r'), by: by }, { replace: true });
    });
    $('#raBy').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      go('reportAnalysis', { range: key, by: b.getAttribute('data-b') }, { replace: true });
    });

    var rg = rangeDates(key);
    var d = await api('/report/sales-analysis?start=' + rg.start + '&end=' + rg.end + '&by=' + by + '&limit=20');
    var rows = d.rows || [];
    var html = '<div class="card"><div class="card-h"><h3>合计</h3><span class="tag">' + esc(rg.start + ' ~ ' + rg.end) + '</span></div>' +
      '<div class="kpi-grid" style="margin:0;grid-template-columns:repeat(2,minmax(0,1fr))">' +
      kpi('销售额', '¥' + amt(d.totalAmount)) +
      kpi('毛利额', d.totalProfit != null ? '¥' + amt(d.totalProfit) : '—') +
      '</div></div>';
    html += '<div class="card"><div class="card-h"><h3>' + esc(by === 'hour' ? '分时' : (by === 'category' ? '分类排行' : '商品排行')) + '</h3></div>' +
      (rows.length ? '<div class="items-head" style="grid-template-columns:1fr 62px 78px"><span>名称</span><span style="text-align:center">数量</span><span style="text-align:right">金额</span></div>' +
        rows.map(function (r) {
          return '<div class="item-row" style="grid-template-columns:1fr 62px 78px"><div class="nm">' + esc(r.name) +
            (r.profit != null ? '<span>毛利 ¥' + amt(r.profit) + (r.margin != null ? '　毛利率 ' + num(r.margin).toFixed(1) + '%' : '') + '</span>' : '') +
            '</div><div class="s" style="text-align:center">' + r2(r.qty != null ? r.qty : r.orderCount) + '</div>' +
            '<div class="s">' + amt(r.amount) + '</div></div>';
        }).join('')
        : '<div class="empty" style="padding:14px">暂无数据</div>') + '</div>';
    $('#raBody').innerHTML = html;
  };

  VIEWS.reportMember = async function (params) {
    var key = params.range || 'month';
    setBar('会员分析', storeLabel(), true);
    screen.innerHTML = rangeChips('rmChips', key) + '<div id="rmBody"><div class="card empty">加载中…</div></div>';
    $('#rmChips').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      go('reportMember', { range: b.getAttribute('data-r') }, { replace: true });
    });
    var rg = rangeDates(key);
    var d = await api('/report/member-analysis?start=' + rg.start + '&end=' + rg.end);
    var html = '<div class="card"><div class="card-h"><h3>概览</h3><span class="tag">' + esc(rg.start + ' ~ ' + rg.end) + '</span></div>' +
      '<div class="kpi-grid" style="margin:0;grid-template-columns:repeat(2,minmax(0,1fr))">' +
      kpi('会员总数', num(d.memberTotal) + ' 人') +
      kpi('新增会员', num(d.newMembers) + ' 人') +
      kpi('储值余额', '¥' + amt(d.memberBalance)) +
      kpi('本期充值', '¥' + amt(d.rechargeAmount)) +
      '</div>' +
      '<div class="kv" style="margin-top:10px"><span>会员消费 / 散客消费</span><b>¥' + amt(d.memberPaid) + ' / ¥' + amt(d.guestPaid) + '</b></div>' +
      '<div class="kv"><span>会员消费占比</span><b>' + num(d.memberRatio).toFixed(1) + '%</b></div>' +
      '<div class="kv"><span>活跃会员</span><b>' + num(d.activeMembers) + ' 人</b></div>' +
      '</div>';
    html += '<div class="card"><div class="card-h"><h3>消费 TOP</h3></div>' +
      ((d.topMembers || []).length ? (d.topMembers || []).map(function (m) {
        return '<div class="kv"><span>' + esc(m.name || '') + '　' + esc(m.phone || m.cardNo || '') +
          '<br><span style="font-size:11px">' + num(m.orders) + ' 单</span></span><b>¥' + amt(m.paid) + '</b></div>';
      }).join('') : '<div class="empty" style="padding:14px">本期没有会员消费</div>') + '</div>';
    $('#rmBody').innerHTML = html;
  };

  VIEWS.reportStock = async function (params) {
    var now = new Date();
    var m = params.month || (now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0'));
    setBar('进销存月报', storeLabel(), true);
    var prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    var prevKey = prev.getFullYear() + '-' + String(prev.getMonth() + 1).padStart(2, '0');
    screen.innerHTML = '<div class="chips" id="rsmChips">' +
      '<button data-m="' + prevKey + '" class="' + (m === prevKey ? 'on' : '') + '">' + esc(prevKey) + '</button>' +
      '<button data-m="' + (now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0')) + '">本月</button>' +
      '</div><div id="rsmBody"><div class="card empty">加载中…</div></div>';
    $('#rsmChips').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      go('reportStock', { month: b.getAttribute('data-m') }, { replace: true });
    });
    var d = await api('/report/inventory-monthly?month=' + m);
    var rows = d.rows || [];
    var t = d.totals || {};
    var html = '<div class="card"><div class="card-h"><h3>合计</h3><span class="tag">' + esc(d.start + ' ~ ' + d.end) + '</span></div>' +
      '<div class="kpi-grid" style="margin:0;grid-template-columns:repeat(2,minmax(0,1fr))">' +
      kpi('入库数量', r2(t.inQty)) + kpi('出库数量', r2(t.outQty)) +
      kpi('入库金额', '¥' + amt(t.inAmount)) + kpi('出库金额', '¥' + amt(t.outAmount)) +
      '</div></div>';
    html += '<div class="card"><div class="card-h"><h3>按商品</h3></div>' +
      (rows.length ? rows.map(function (r) {
        return '<div class="kv"><span>' + esc(r.name) + '　' + esc(r.sku || '') +
          '<br><span style="font-size:11px">期初 ' + r2(r.beginQty) + '　入库 ' + r2(r.inQty) + '　出库 ' + r2(r.outQty) + '</span></span>' +
          '<b' + (num(r.endQty) < 0 ? ' style="color:var(--danger)"' : '') + '>' + r2(r.endQty) + '</b></div>';
      }).join('') : '<div class="empty" style="padding:14px">本月没有出入库记录</div>') + '</div>';
    $('#rsmBody').innerHTML = html;
  };

  /* ---------------- 我的 ---------------- */
  VIEWS.me = async function () {
    setBar('我的', '', false);
    var me = S.me || {};
    var roles = (me.roles || []).map(function (r) { return r.name || r.roleName || r; }).join('、');
    screen.innerHTML =
      '<div class="card me-card"><div class="me-avatar">' + esc((me.realName || '?').slice(0, 1)) + '</div>' +
      '<div><div class="nm">' + esc(me.realName || '未命名') + '</div><div class="sub">' + esc(roles || (me.userType === 1 ? '系统管理员' : '操作员')) + '</div></div></div>' +
      '<div class="card">' +
      '<div class="kv"><span>作业门店</span><b>' + esc(storeLabel() || '—') + '</b></div>' +
      (isHQ() ? '<div class="kv"><span>看板视角</span><b>' + esc(scopeLabel()) + '</b></div>' : '') +
      '<div class="kv"><span>账号</span><b>' + esc(me.username || '') + '</b></div>' +
      '<div class="kv"><span>登录方式</span><b>手机工作台</b></div>' +
      '</div>' +
      '<button class="btn btn-block btn-danger" id="meOut">退出登录</button>' +
      '<div class="card" style="margin-top:12px"><div class="muted-note">' +
      (isHQ()
        ? '门店切换只在看板顶部提供，可选授权范围内的门店或全部门店汇总；开单、会员等具体业务落在「作业门店」。'
        : '门店由账号授权决定，操作员账号固定本店；如需变更门店归属，请在后台调整账号授权。') +
      '</div></div>';
    $('#meOut').addEventListener('click', async function () {
      if (!await askConfirm('确认退出登录？', '退出')) return;
      logout();
    });
  };

  /* ---------------- 启动 ---------------- */
  function boot() {
    screen = $('#screen'); barTitle = $('#barTitle'); barSub = $('#barSub');
    btnBack = $('#btnBack'); tabbar = $('#tabbar'); mask = $('#mask'); toastEl = $('#toast');

    btnBack.addEventListener('click', back);
    $('#btnRefresh').addEventListener('click', function () {
      var top = S.stack[S.stack.length - 1];
      if (top) render(top.name, top.params, false);
    });
    tabbar.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-tab]'); if (!b) return;
      switchTab(b.getAttribute('data-tab'));
    });
    screen.addEventListener('click', function (e) {
      var t = e.target.closest('[data-go]');
      if (t) go(t.getAttribute('data-go'));
    });

    $('#loginForm').addEventListener('submit', async function (e) {
      e.preventDefault();
      var u = $('#lgUser').value.trim(), p = $('#lgPass').value;
      if (!u || !p) return toast('请输入账号和密码', true);
      var btn = $('#lgBtn'); btn.disabled = true; showMask();
      try { await doLogin(u, p); } catch (err) { toast(err.message, true); }
      finally { btn.disabled = false; hideMask(); }
    });

    if (S.token && S.me) {
      S.actStore = num(S.me.storeId);
      enterApp();
      api('/auth/me').then(function (me) {
        if (me && me.config && num(me.config.idleLogoutMin) > 0) S.idleMin = num(me.config.idleLogoutMin);
      }).catch(function () { /* 401 已在 api 内登出 */ });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
