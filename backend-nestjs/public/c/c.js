/* 顾客手机端（/c）—— 会员登录、会员中心、券包、积分兑券、签到
 * 纯原生实现，不依赖框架：门店网络差、手机杂，少一个包就少一次白屏。
 */
(function () {
  'use strict';
  var API = '/api/customer';
  var TK = 'c_token';
  var app = document.getElementById('app');

  // 密码类输入框一律只让输入数字（柜台/手机都是数字键盘；防止个别输入法带出字母）
  document.addEventListener('input', function (e) {
    var t = e.target;
    if (!t || !t.getAttribute || t.getAttribute('inputmode') !== 'numeric') return;
    var v = String(t.value || '').replace(/[^0-9]/g, '');
    if (v !== t.value) t.value = v;
  });
  var state = { token: localStorage.getItem(TK) || '', me: null, tab: 'member', couponTab: 1, page: 1, mallSeg: 'points' };

  // ---------- 工具 ----------
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(v) {
    var n = Number(v || 0);
    var s = n.toFixed(2).split('.');
    return s[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + s[1];
  }
  function toast(msg, ms) {
    var t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, ms || 2000);
  }
  function dialog(title, text, actions) {
    var mask = document.createElement('div');
    mask.className = 'mask';
    mask.innerHTML = '<div class="dlg"><h3>' + esc(title) + '</h3><p>' + text + '</p><div class="acts"></div></div>';
    var acts = mask.querySelector('.acts');
    (actions || []).forEach(function (a) {
      var b = document.createElement('button');
      b.className = 'btn ' + (a.primary ? '' : 'ghost');
      b.textContent = a.label;
      b.onclick = function () { mask.remove(); if (a.fn) a.fn(); };
      acts.appendChild(b);
    });
    document.body.appendChild(mask);
    return mask;
  }

  /* 需要登录态的图片（券码二维码/条形码）：<img> 带不了 Authorization 头，
     只能先 fetch 成 blob 再挂上去，失败时降级成文字提示。 */
  function authedImg(img, path, failText) {
    fetch(API + path, { headers: state.token ? { Authorization: 'Bearer ' + state.token } : {} })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.blob();
      })
      .then(function (b) { img.src = URL.createObjectURL(b); })
      .catch(function () {
        img.replaceWith(Object.assign(document.createElement('div'),
          { className: 'cc-err', textContent: failText || '码图加载失败，请点「重试」' }));
      });
  }

  /* 券号分组：EX79852087444443 → EX 7985 2087 4444 43，肉眼核对时不容易串位 */
  function groupCode(code) {
    var s = String(code || '');
    var m = s.match(/^([A-Z]*)(\d*)$/);
    if (!m) return esc(s);
    var head = m[1], digits = m[2].replace(/(\d{4})(?=\d)/g, '$1 ');
    return esc(head ? head + ' ' : '') + esc(digits);
  }

  /* 券码卡片：二维码 + Code128 条形码 + 分组券号。收银台「用优惠券」里扫码即可，不用手抄 */
  function showCouponCode(code, info) {
    info = info || {};
    var mask = document.createElement('div');
    mask.className = 'mask';
    mask.innerHTML = '<div class="dlg">' +
      '<h3>' + esc(info.name || '优惠券') + '</h3>' +
      (info.value ? '<p class="cc-val">' + esc(info.value) + '</p>' : '') +
      '<img class="cc-qr" alt="券码二维码">' +
      '<div class="cc-bc"><img alt="券码条形码"></div>' +
      '<div class="cc-num">' + groupCode(code) + '</div>' +
      '<div class="cc-tip">屏幕调到最亮，递给收银员用扫码枪扫<br>' +
      '扫不出来就让收银员在「用优惠券」里输入上面的券号' +
      (info.expireAt ? '<br>有效期至 ' + esc(info.expireAt) : '') + '</div>' +
      (info.note || '') +
      '<div class="acts"><button class="btn" id="ccOk">知道了</button></div>' +
      '</div>';
    var qr = mask.querySelector('.cc-qr');
    var bc = mask.querySelector('.cc-bc img');
    authedImg(qr, '/coupon-qr.png?size=440&code=' + encodeURIComponent(code), '二维码加载失败');
    authedImg(bc, '/coupon-barcode.png?scale=2&code=' + encodeURIComponent(code), '条形码加载失败');
    document.body.appendChild(mask);
    mask.querySelector('#ccOk').onclick = function () {
      mask.remove();
      if (info.onClose) info.onClose();
    };
    return mask;
  }

  function setToken(t) {    state.token = t || '';
    if (t) localStorage.setItem(TK, t); else localStorage.removeItem(TK);
  }
  function api(path, opts) {
    opts = opts || {};
    var headers = { 'Content-Type': 'application/json' };
    if (state.token) headers.Authorization = 'Bearer ' + state.token;
    return fetch(API + path, {
      method: opts.method || 'GET',
      headers: headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    }).then(function (r) { return r.json(); }).then(function (res) {
      if (!res || res.code !== 0) {
        if (res && res.code === 2001) {
          setToken('');
          renderLogin('登录已过期，请重新登录');
        }
        throw new Error((res && res.message) || '网络异常，请重试');
      }
      return res.data;
    });
  }

  // ---------- 登录 ----------
  function renderLogin(tip) {
    app.innerHTML =
      '<div class="main" style="padding-bottom:0">' +
      '  <div class="login-hero"><div class="logo">米</div><h1>会员中心</h1><p>MEMBER CENTER</p></div>' +
      '  <div class="login-box">' +
      '    <div class="fld"><label>账号</label><input id="acc" placeholder="会员号 / 手机号 / 卡号" autocomplete="username"></div>' +
      '    <div class="fld"><label>密码</label><input id="pwd" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" placeholder="6 位数字密码" autocomplete="current-password">' +
      '      <span class="eye" id="eye">显示</span></div>' +
      '    <button class="btn" id="doLogin">登录</button>' +
      '  </div>' +
      '  <div class="tip">' + (tip ? '<span style="color:#c0392b">' + esc(tip) + '</span><br>' : '') +
      '    密码为 6 位数字，首次登录初始密码 123456，登录后请立即修改<br>忘记密码到门店收银台或网页后台重置；没有账号？到门店收银台开卡即可</div>' +
      '</div>';
    document.getElementById('eye').onclick = function () {
      var p = document.getElementById('pwd');
      if (p.type === 'password') { p.type = 'text'; this.textContent = '隐藏'; }
      else { p.type = 'password'; this.textContent = '显示'; }
    };
    var btn = document.getElementById('doLogin');
    btn.onclick = function () {
      var acc = document.getElementById('acc').value.trim();
      var pwd = document.getElementById('pwd').value.trim();
      if (!acc) return toast('请输入会员号或手机号');
      if (!pwd) return toast('请输入密码');
      btn.disabled = true; btn.textContent = '登录中...';
      api('/login', { method: 'POST', body: { account: acc, password: pwd } }).then(function (d) {
        setToken(d.token);
        state.me = d.member;
        if (d.mustChange) renderForceChange();
        else boot(true);
      }).catch(function (e) {
        toast(e.message);
      }).then(function () { btn.disabled = false; btn.textContent = '登录'; });
    };
    document.getElementById('pwd').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') btn.click();
    });
  }

  // ---------- 首次改密 ----------
  function renderForceChange() {
    app.innerHTML =
      '<div class="nav"><b>设置登录密码</b></div>' +
      '<div class="main">' +
      '  <div class="pad"><div class="card">' +
      '    <div style="font-size:14px;font-weight:600;margin-bottom:4px">首次登录请修改密码</div>' +
      '    <div style="font-size:12px;color:#8a9aa2;line-height:1.7;margin-bottom:12px">' +
      '      初始密码为 123456，为保障账户安全，改完才能进入会员中心。</div>' +
      '    <div class="fld"><label>原密码</label><input id="op" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" value="123456"></div>' +
      '    <div class="fld"><label>新密码</label><input id="np" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" placeholder="6 位数字，如 258369"></div>' +
      '    <div class="fld"><label>确认</label><input id="cp" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" placeholder="再输一次新密码"></div>' +
      '    <button class="btn" id="doChange">确认修改</button>' +
      '    <div class="tip" style="text-align:left;padding:10px 0 0">密码为 6 位数字（收银台数字键盘、手机数字键盘都能直接输入）；不能是 123456，也不能 6 位全相同。</div>' +
      '  </div></div>' +
      '</div>';
    var btn = document.getElementById('doChange');
    btn.onclick = function () {
      var op = document.getElementById('op').value.trim();
      var np = document.getElementById('np').value.trim();
      var cp = document.getElementById('cp').value.trim();
      if (!/^\d{6}$/.test(np)) return toast('密码为 6 位数字');
      if (np === '123456') return toast('不能继续使用初始密码 123456');
      if (np !== cp) return toast('两次输入的新密码不一致');
      btn.disabled = true; btn.textContent = '提交中...';
      api('/change-password', { method: 'POST', body: { oldPassword: op, newPassword: np, confirmPassword: cp } })
        .then(function () { toast('密码已修改'); boot(true); })
        .catch(function (e) { toast(e.message); })
        .then(function () { btn.disabled = false; btn.textContent = '确认修改'; });
    };
  }

  // ---------- 会员中心 ----------
  function tabbar(active) {
    var items = [['member', '会员'], ['coupons', '券包'], ['mall', '兑券'], ['me', '我的']];
    return '<div class="tabbar">' + items.map(function (it) {
      return '<div class="' + (active === it[0] ? 'on' : '') + '" data-tab="' + it[0] + '">' + it[1] + '</div>';
    }).join('') + '</div>';
  }
  function bindTabs() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-tab]'), function (d) {
      d.onclick = function () {
        var t = d.getAttribute('data-tab');
        if (t === 'coupons' || t === 'mall' || t === 'me') state.tab = t; else state.tab = 'member';
        if (state.tab === 'member') renderHome();
        if (state.tab === 'coupons') renderCoupons(1);
        if (state.tab === 'mall') renderMall();
        if (state.tab === 'me') renderMe();
      };
    });
  }

  function renderHome() {
    if (!state.me) return boot();
    var m = state.me;
    app.innerHTML =
      '<div class="main">' +
      '  <div class="mhead"><div class="row">' +
      '    <div class="ava">' + esc((m.name || '会').slice(0, 1)) + '</div>' +
      '    <div><div class="nm">' + esc(m.name) + '</div>' +
      '      <div class="no">会员号 ' + esc(m.memberNo || '-') + '　卡号 ' + esc(m.cardNo || '-') + '</div></div>' +
      '    <div class="lvl">' + esc(m.categoryName || '会员') + '</div>' +
      '  </div></div>' +
      '  <div class="stats">' +
      '    <div><b>' + money(m.balance) + '</b><span>储值余额（元）</span></div>' +
      '    <div><b>' + Number(m.points || 0) + '</b><span>可用积分</span></div>' +
      '    <div><b>' + Number(m.couponCount || 0) + '</b><span>优惠券（张）</span></div>' +
      '  </div>' +
      '  <div class="sign ' + (m.signedToday ? 'done' : '') + '">' +
      '    <div class="d">' + (m.signedToday
        ? '今天已签到，已连续 <b>' + Number(m.signStreak || 0) + '</b> 天<br>明天再来可以继续领积分'
        : '已连续签到 <b>' + Number(m.signStreak || 0) + '</b> 天，今天签到可得 <b>' + Number(m.signPoints || 5) + '</b> 积分') +
      '    </div>' +
      '    <button class="go" id="doSign"' + (m.signedToday ? ' disabled' : '') + '>' +
      (m.signedToday ? '已签到' : '签到') + '</button>' +
      '  </div>' +
      '  <div class="grid">' +
      '    <div class="cell" data-go="orders"><i>单</i><b>消费记录</b><span>' + Number(m.consumptionCount || 0) + ' 笔</span></div>' +
      '    <div class="cell" data-go="points"><i>分</i><b>积分明细</b><span>收支可查</span></div>' +
      '    <div class="cell" data-go="coupons"><i>包</i><b>我的券包</b><span>' + Number(m.couponCount || 0) + ' 张可用</span></div>' +
      '    <div class="cell" data-go="mall"><i>兑</i><b>积分兑券</b><span>去兑换</span></div>' +
      '  </div>' +
      '  <div class="sect">我的资料</div>' +
      '  <div class="rows">' +
      '    <div class="r"><span>手机号</span><span class="v">' + esc(m.phone || '未登记') + '</span></div>' +
      '    <div class="r"><span>开卡门店</span><span class="v">' + esc(m.storeName || '总部') + '</span></div>' +
      '    <div class="r"><span>累计消费</span><span class="v">¥ ' + money(m.totalConsumption) + '</span></div>' +
      '    <div class="r"><span>累计充值</span><span class="v">¥ ' + money(m.totalRecharge) + '</span></div>' +
      '  </div>' +
      '  <div class="tip">余额与积分只能通过收银台消费、充值、签到获得，页面仅作查询。</div>' +
      '</div>' + tabbar('member');
    bindTabs();
    document.querySelectorAll('[data-go]').forEach(function (d) {
      d.onclick = function () {
        var g = d.getAttribute('data-go');
        if (g === 'orders') renderOrders(1);
        if (g === 'points') renderPoints(1);
        if (g === 'coupons') renderCoupons(1);
        if (g === 'mall') renderMall();
      };
    });
    var s = document.getElementById('doSign');
    if (s && !m.signedToday) {
      s.onclick = function () {
        s.disabled = true; s.textContent = '签到中';
        api('/sign-in', { method: 'POST' }).then(function (d) {
          toast('签到成功，积分 +' + d.points);
          boot(true);
        }).catch(function (e) {
          toast(e.message);
          s.disabled = false; s.textContent = '签到';
        });
      };
    }
  }

  // ---------- 消费记录 ----------
  function renderOrders(page) {
    app.innerHTML = '<div class="nav"><span class="back">‹</span><b>消费记录</b></div><div class="main"><div class="empty">加载中...</div></div>';
    document.querySelector('.nav .back').onclick = function () { renderHome(); };
    api('/orders?page=' + page + '&size=20').then(function (d) {
      var list = d.records || [];
      var html = '<div class="nav"><span class="back">‹</span><b>消费记录</b><span class="right">共 ' + d.total + ' 笔</span></div><div class="main">';
      if (!list.length) {
        html += '<div class="empty"><b>还没有消费记录</b>到店消费结算时报手机号，就能自动记到这张卡上</div>';
      } else {
        html += '<div style="height:10px"></div>';
        list.forEach(function (o) {
          html += '<div class="ord">' +
            '<div class="st">' + esc((o.storeName || '门店').slice(0, 2)) + '</div>' +
            '<div class="b1"><b>' + esc(o.storeName || '门店') + '</b>' +
            '<p>' + esc(o.time || '') + '　单号 ' + esc(o.orderNo) + '</p></div>' +
            '<div class="amt"><b>¥ ' + money(o.amount) + '</b><i>' + esc(o.statusText) + '</i></div>' +
            '</div>';
        });
      }
      html += '<div class="tip">跨店消费统一汇总；退货会显示「部分退货 / 已退货」并冲减金额。</div></div>';
      app.innerHTML = html;
      document.querySelector('.nav .back').onclick = function () { renderHome(); };
    }).catch(function (e) {
      app.innerHTML = '<div class="nav"><span class="back">‹</span><b>消费记录</b></div><div class="main"><div class="empty"><b>加载失败</b>' + esc(e.message) + '</div></div>';
      document.querySelector('.nav .back').onclick = function () { renderHome(); };
    });
  }

  // ---------- 积分明细 ----------
  function renderPoints(page) {
    app.innerHTML = '<div class="nav"><span class="back">‹</span><b>积分明细</b></div><div class="main"><div class="empty">加载中...</div></div>';
    api('/points-log?page=' + page + '&size=20').then(function (d) {
      var list = d.records || [];
      var html = '<div class="nav"><span class="back">‹</span><b>积分明细</b><span class="right">共 ' + d.total + ' 条</span></div><div class="main">';
      if (!list.length) html += '<div class="empty"><b>暂无积分流水</b>消费、签到都会产生积分记录</div>';
      else {
        html += '<div style="height:10px"></div>';
        list.forEach(function (r) {
          var plus = Number(r.points || 0) > 0;
          html += '<div class="ord"><div class="st">' + esc(r.changeTypeText.slice(0, 2)) + '</div>' +
            '<div class="b1"><b>' + esc(r.changeTypeText) + '</b>' +
            '<p>' + esc(r.time || '') + (r.remark ? '　' + esc(r.remark) : '') + '</p></div>' +
            '<div class="amt"><b style="color:' + (plus ? '#0f9d76' : '#c0392b') + '">' +
            (plus ? '+' : '') + Number(r.points || 0) + '</b><i>余 ' + Number(r.pointsAfter || 0) + '</i></div></div>';
        });
      }
      html += '</div>';
      app.innerHTML = html;
      document.querySelector('.nav .back').onclick = function () { renderHome(); };
    }).catch(function (e) {
      app.innerHTML = '<div class="nav"><span class="back">‹</span><b>积分明细</b></div><div class="main"><div class="empty"><b>加载失败</b>' + esc(e.message) + '</div></div>';
      document.querySelector('.nav .back').onclick = function () { renderHome(); };
    });
  }

  // ---------- 券包 ----------
  function renderCoupons(status) {
    state.tab = 'coupons';
    app.innerHTML = '<div class="main"><div class="empty">加载中...</div></div>' + tabbar('coupons');
    bindTabs();
    api('/coupons?status=' + status).then(function (d) {
      var list = d.records || [];
      var html = '<div class="main">' +
        '<div class="segs">' +
        '  <span class="' + (status === 1 ? 'on' : '') + '" data-st="1">未使用 ' + d.counts.unused + '</span>' +
        '  <span class="' + (status === 2 ? 'on' : '') + '" data-st="2">已使用 ' + d.counts.used + '</span>' +
        '  <span class="' + (status === 3 ? 'on' : '') + '" data-st="3">已过期 ' + d.counts.expired + '</span>' +
        '</div>';
      if (!list.length) {
        html += '<div class="empty"><b>' + (status === 1 ? '没有可用的券' : '这里还是空的') + '</b>' +
          (status === 1 ? '积分可以兑券，收银台也会不定期发券' : '') + '</div>';
      } else {
        html += '<div style="height:8px"></div>';
        list.forEach(function (c) {
          var big = String(c.label || '').replace(/\s*元.*$/, '');
          html += '<div class="cp ' + (status !== 1 ? 'old' : '') + '">' +
            '<div class="l"><b>' + esc(big.length > 5 ? '券' : big) + '</b><span>' + esc(c.sub || '') + '</span></div>' +
            '<div class="r"><b>' + esc(c.label) + '</b>' +
            '<p>' + esc(c.sub) + '　' + (status === 1 ? '有效期至 ' + esc(c.expireAt || '长期') : esc(c.usedAt || c.expireAt || '')) + '</p>' +
            (status === 1 ? '<span class="use" data-code="' + esc(c.code) + '">出示券码</span>' : '') +
            '</div></div>';
        });
      }
      html += '<div class="tip">结账时向收银员报手机号，系统会自动带出可用券；也可以点「出示券码」给收银台扫。</div></div>' + tabbar('coupons');
      app.innerHTML = html;
      bindTabs();
      document.querySelectorAll('.segs span').forEach(function (s) {
        s.onclick = function () { renderCoupons(Number(s.getAttribute('data-st'))); };
      });
      document.querySelectorAll('[data-code]').forEach(function (s) {
        s.onclick = function () {
          var code = s.getAttribute('data-code');
          var card = s.closest ? s.closest('.cp') : null;
          var label = card && card.querySelector('.r b') ? card.querySelector('.r b').textContent : '';
          showCouponCode(code, { name: '出示券码', value: label });
        };
      });
    }).catch(function (e) {
      app.innerHTML = '<div class="main"><div class="empty"><b>加载失败</b>' + esc(e.message) + '</div></div>' + tabbar('coupons');
      bindTabs();
    });
  }

  // ---------- 兑券 / 券集市 ----------
  function renderMall(seg) {
    state.tab = 'mall';
    if (seg) state.mallSeg = seg;
    var cur = state.mallSeg || 'points';
    app.innerHTML = '<div class="main"><div class="empty">加载中...</div></div>' + tabbar('mall');
    bindTabs();
    Promise.all([
      api('/coupon-mall').catch(function (e) { return { err: e.message }; }),
      api('/sale-mall').catch(function (e) { return { err: e.message }; }),
    ]).then(function (r) {
      var pts = r[0] || {}, cash = r[1] || {};
      var html = '<div class="main"><div class="pad">' +
        '<div class="seg">' +
        '  <div class="' + (cur === 'points' ? 'on' : '') + '" data-seg="points">积分兑券</div>' +
        '  <div class="' + (cur === 'cash' ? 'on' : '') + '" data-seg="cash">现金买券</div>' +
        '</div>' +
        (cur === 'points' ? mallPointsHtml(pts) : mallCashHtml(cash)) +
        '</div></div>' + tabbar('mall');
      app.innerHTML = html;
      bindTabs();
      document.querySelectorAll('[data-seg]').forEach(function (d) {
        d.onclick = function () {
          var s = d.getAttribute('data-seg');
          if (s !== cur) renderMall(s);
        };
      });
      if (cur === 'points') bindExchange();
      else bindBuy();
    });
  }

  function mallPointsHtml(d) {
    if (d.err) return '<div class="empty"><b>加载失败</b>' + esc(d.err) + '</div>';
    var list = d.records || [];
    var html = '<div class="card" style="display:flex;align-items:center;margin-top:10px">' +
      '  <div><div style="font-size:12px;color:#8a9aa2">我的可用积分</div>' +
      '  <div style="font-size:22px;font-weight:600;margin-top:2px">' + Number(d.points || 0) + '</div></div>' +
      '  <div style="margin-left:auto;font-size:11.5px;color:#8a9aa2;line-height:1.7;text-align:right">' +
      '    消费 1 元 1 分<br>每日签到 +5 分</div>' +
      '</div>';
    if (!list.length) return html + '<div class="empty" style="margin-top:10px"><b>暂无可兑换的券</b>门店上架「支持积分兑换」的券后会显示在这里</div>';
    list.forEach(function (c) {
      var big = String(c.label || '').replace(/\s*元.*$/, '');
      var label = c.soldOut ? '已兑完' : (c.limitReached ? '已兑过' : '兑换');
      html += '<div style="height:10px"></div><div class="mall">' +
        '<div class="l"><b>' + esc(big.length > 5 ? '券' : big) + '</b><span>' + esc(c.sub) + '</span></div>' +
        '<div class="mid"><b>' + esc(c.label) + '</b><p>' + esc(c.validText) + '</p>' +
        '<p>' + (c.stock == null ? '不限量' : '剩余 ' + c.stock + ' 张') + (c.limit > 0 ? '　每人限 ' + c.limit + ' 张' : '') + '</p></div>' +
        '<div class="act"><b>' + c.points + ' 积分</b>' +
        '<button data-cid="' + c.id + '" data-name="' + esc(c.label) + '"' + (c.canExchange ? '' : ' disabled') + '>' + label + '</button></div>' +
        '</div>';
    });
    return html + '<div class="tip">兑换成功后券直接进券包，积分实时扣减；兑换记录可在「积分明细」查看。</div>';
  }

  function mallCashHtml(d) {
    if (d.err) return '<div class="empty" style="margin-top:10px"><b>加载失败</b>' + esc(d.err) + '</div>';
    var list = d.records || [];
    var html = '<div class="card" style="display:flex;align-items:center;margin-top:10px">' +
      '  <div><div style="font-size:12px;color:#8a9aa2">我的储值余额</div>' +
      '  <div style="font-size:22px;font-weight:600;margin-top:2px">￥' + money(d.balance) + '</div></div>' +
      '  <div style="margin-left:auto;font-size:11.5px;color:#8a9aa2;line-height:1.7;text-align:right">' +
      '    可用余额直接买券<br>充值请到门店收银台</div>' +
      '</div>';
    if (!list.length) return html + '<div class="empty" style="margin-top:10px"><b>暂时没有在售的券</b>门店上架可售券后会显示在这里</div>';
    list.forEach(function (c) {
      var big = String(c.label || '').replace(/\s*元.*$/, '');
      var label = c.soldOut ? '已售完' : (c.limitReached ? '已达限购' : '立即购买');
      html += '<div style="height:10px"></div><div class="mall">' +
        '<div class="l"><b>' + esc(big.length > 5 ? '券' : big) + '</b><span>' + esc(c.sub) + '</span></div>' +
        '<div class="mid"><b>' + esc(c.label) + '</b><p>' + esc(c.validText) + '</p>' +
        '<p>' + (c.stock == null ? '不限量' : '剩余 ' + c.stock + ' 张') + (c.limit > 0 ? '　每人限 ' + c.limit + ' 张' : '') +
        (c.mine > 0 ? '　已购 ' + c.mine + ' 张' : '') + '</p></div>' +
        '<div class="act"><b>￥' + money(c.price) + '</b>' +
        '<button data-buy="' + c.id + '" data-name="' + esc(c.label) + '" data-price="' + Number(c.price || 0) + '"' +
        (c.canBuy ? '' : ' disabled') + '>' + label + '</button></div>' +
        '</div>';
    });
    return html + '<div class="tip">付款成功后券立即进券包，可在「券包」出示券码使用；下单后 15 分钟未支付会自动关闭。</div>';
  }

  function bindExchange() {
    document.querySelectorAll('[data-cid]').forEach(function (b) {
      b.onclick = function () {
        var cid = Number(b.getAttribute('data-cid'));
        var name = b.getAttribute('data-name');
        dialog('确认兑换', '用积分兑换「' + esc(name) + '」？<br>兑换后积分立即扣减，券不可退。', [
          { label: '再想想' },
          {
            label: '确认兑换', primary: true, fn: function () {
              b.disabled = true;
              api('/coupon-exchange', { method: 'POST', body: { couponId: cid } }).then(function (d) {
                dialog('兑换成功', '券已放入券包<br>剩余积分 ' + Number(d.totalPoints || 0) +
                  (d.expireAt ? '<br>有效期至 ' + esc(String(d.expireAt).slice(0, 10)) : ''),
                  [{ label: '去券包看看', primary: true, fn: function () { renderCoupons(1); } }]);
              }).catch(function (e) {
                toast(e.message);
                b.disabled = false;
              });
            },
          },
        ]);
      };
    });
  }

  function bindBuy() {
    document.querySelectorAll('[data-buy]').forEach(function (b) {
      b.onclick = function () {
        var cid = Number(b.getAttribute('data-buy'));
        var name = b.getAttribute('data-name');
        var price = Number(b.getAttribute('data-price'));
        api('/sale-mall').then(function (d) {
          var bal = Number(d.balance || 0);
          var acts = [{ label: '取消' }];
          if (bal >= price) acts.push({ label: '余额支付', fn: function () { doBuy(cid, 'balance'); } });
          acts.push({ label: '微信/支付宝', primary: true, fn: function () { doBuy(cid, 'jucai'); } });
          dialog('购买「' + esc(name) + '」',
            '应付 <b style="color:#c0392b;font-size:16px">￥' + money(price) + '</b><br>' +
            '储值余额 ￥' + money(bal) + (bal >= price ? '' : '<br><span style="color:#8a9aa2;font-size:12px">余额不足，可改用微信/支付宝支付</span>'),
            acts);
        }).catch(function (e) { toast(e.message); });
      };
    });
  }

  function doBuy(cid, mode) {
    toast('下单中...');
    api('/sale-buy', { method: 'POST', body: { couponId: cid, payMode: mode } }).then(function (d) {
      if (d.paid) { buyDone(d); return; }
      showPayQr(d);
    }).catch(function (e) { toast(e.message); });
  }

  function buyDone(d) {
    // 买完直接把券码亮出来（二维码 + 条形码），别让顾客再去券包里翻一遍、也别让收银员手抄
    if (d.code) {
      showCouponCode(d.code, {
        name: '购买成功 · ' + (d.name || '优惠券'),
        expireAt: d.expireAt ? String(d.expireAt).slice(0, 10) : '',
        note: (d.balance != null ? '<div class="cc-tip">剩余余额 ￥' + money(d.balance) + '</div>' : '') +
          (d.demo ? '<div class="cc-tip" style="color:#c0392b">当前为演示支付，未实际扣款</div>' : ''),
        onClose: function () { renderCoupons(1); },
      });
      return;
    }
    dialog('购买成功',
      '券已放入券包' +
      (d.name ? '<br>' + esc(d.name) : '') +
      (d.expireAt ? '<br>有效期至 ' + esc(String(d.expireAt).slice(0, 10)) : '') +
      (d.balance != null ? '<br>剩余余额 ￥' + money(d.balance) : '') +
      (d.demo ? '<br><span style="color:#c0392b;font-size:12px">当前为演示支付，未实际扣款</span>' : ''),
      [{ label: '去券包看看', primary: true, fn: function () { renderCoupons(1); } }]);
  }

  function showPayQr(d) {
    var mask = document.createElement('div');
    mask.className = 'mask';
    mask.innerHTML = '<div class="dlg"><h3>扫码支付</h3>' +
      '<p style="text-align:center">' +
      '<img class="payqr" src="/api/customer/qr.png?size=420&t=' + encodeURIComponent(d.qrCode) + '" alt="支付码">' +
      '<br><b style="font-size:20px;color:#c0392b">￥' + money(d.price) + '</b>' +
      '<br><span style="font-size:12px;color:#8a9aa2">订单号 ' + esc(d.orderNo) + '</span>' +
      '<br><span id="paySt" style="font-size:12px;color:#8a9aa2">请用微信或支付宝扫码付款，付完自动到账</span>' +
      '</p><div class="acts"><button class="btn ghost" id="payClose">关闭</button></div></div>';
    document.body.appendChild(mask);
    var stop = false;
    var st = mask.querySelector('#paySt');
    mask.querySelector('#payClose').onclick = function () { stop = true; mask.remove(); };
    function poll() {
      if (stop) return;
      api('/sale-order/' + encodeURIComponent(d.orderNo)).then(function (s) {
        if (s.paid) { stop = true; mask.remove(); buyDone(s); return; }
        if (Number(s.status) === 2) {
          stop = true; mask.remove();
          dialog('订单已关闭', esc(s.message || '超时未支付，请重新购买'));
          return;
        }
        if (st) st.textContent = '等待支付中...';
        setTimeout(poll, 2500);
      }).catch(function () { setTimeout(poll, 4000); });
    }
    setTimeout(poll, 2000);
  }

  // ---------- 我的 ----------
  function renderMe() {
    state.tab = 'me';
    var m = state.me || {};
    app.innerHTML = '<div class="main">' +
      '<div class="pad"><div class="card" style="display:flex;align-items:center;gap:12px">' +
      '  <div class="ava" style="background:#eaf4f2;color:#0f766e;border-color:#d6e8e5">' + esc((m.name || '会').slice(0, 1)) + '</div>' +
      '  <div><div style="font-size:15px;font-weight:600">' + esc(m.name) + '</div>' +
      '  <div style="font-size:11px;color:#8a9aa2;margin-top:3px">会员号 ' + esc(m.memberNo || '-') + '</div></div>' +
      '</div></div>' +
      '<div class="sect">账户</div>' +
      '<div class="rows">' +
      '  <div class="r"><span>手机号</span><span class="v">' + esc(m.phone || '未登记') + '</span></div>' +
      '  <div class="r"><span>会员卡号</span><span class="v">' + esc(m.cardNo || '-') + '</span></div>' +
      '  <div class="r"><span>开卡门店</span><span class="v">' + esc(m.storeName || '总部') + '</span></div>' +
      '  <div class="r"><span>会员等级</span><span class="v">' + esc(m.categoryName || '普通会员') + '</span></div>' +
      '</div>' +
      '<div class="sect">安全</div>' +
      '<div class="rows">' +
      '  <div class="r" id="chpwd"><span>修改登录密码</span><span class="v">›</span></div>' +
      '  <div class="r" id="logout"><span style="color:#c0392b">退出登录</span><span class="v"></span></div>' +
      '</div>' +
      '<div class="tip">余额、积分、会员资料如需变更，请持卡到门店收银台办理。</div>' +
      '</div>' + tabbar('me');
    bindTabs();
    document.getElementById('chpwd').onclick = function () { renderChangePwd(); };
    document.getElementById('logout').onclick = function () {
      dialog('退出登录', '退出后需要重新输入账号密码。', [
        { label: '取消' },
        { label: '退出', primary: true, fn: function () { setToken(''); state.me = null; renderLogin(); } },
      ]);
    };
  }

  function renderChangePwd() {
    app.innerHTML = '<div class="nav"><span class="back">‹</span><b>修改密码</b></div>' +
      '<div class="main"><div class="pad"><div class="card">' +
      '  <div class="fld"><label>原密码</label><input id="op" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" placeholder="当前登录密码"></div>' +
      '  <div class="fld"><label>新密码</label><input id="np" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" placeholder="6 位数字"></div>' +
      '  <div class="fld"><label>确认</label><input id="cp" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="6" placeholder="再输一次"></div>' +
      '  <button class="btn" id="ok">确认修改</button>' +
      '</div></div></div>';
    document.querySelector('.nav .back').onclick = function () { renderMe(); };
    var b = document.getElementById('ok');
    b.onclick = function () {
      var op = document.getElementById('op').value.trim();
      var np = document.getElementById('np').value.trim();
      var cp = document.getElementById('cp').value.trim();
      if (!/^\d{6}$/.test(np)) return toast('密码为 6 位数字');
      if (np !== cp) return toast('两次输入的新密码不一致');
      b.disabled = true;
      api('/change-password', { method: 'POST', body: { oldPassword: op, newPassword: np, confirmPassword: cp } })
        .then(function () { toast('密码已修改'); renderMe(); })
        .catch(function (e) { toast(e.message); b.disabled = false; });
    };
  }

  // ---------- 启动 ----------
  function boot(silent) {
    if (!state.token) return renderLogin();
    app.innerHTML = '<div class="main"><div class="empty">加载中...</div></div>';
    api('/me').then(function (d) {
      state.me = d;
      if (d.mustChange) return renderForceChange();
      renderHome();
    }).catch(function (e) {
      if (!silent) renderLogin(e.message);
    });
  }

  boot();
})();
