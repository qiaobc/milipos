/* ===== 拆分片段：05b-pos-taimi.js =====
   本段：收银台「米」按钮：积分通道收款前预检、图形验证码登录、会话 180 秒保活
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 收银台「米」按钮：太米后台登录 + 定时保活 ----------
    async function loadPosTaimiStatus() {
      posTaimi.loading = true;
      try {
        const s = await request('/taimi/pos/status?ch=' + encodeURIComponent(posTaimi.ch));
        posTaimi.loggedIn = !!s.loggedIn;
        posTaimi.shopName = s.shopName || '';
        posTaimi.loginAt = s.loginAt ? fmtTime(s.loginAt).slice(0, 16) : null;
        posTaimi.hasPassword = !!s.hasPassword;
        if (!posTaimi.shopNo && s.shopNo) posTaimi.shopNo = s.shopNo;
        if (!posTaimi.username && s.username) posTaimi.username = s.username;
      } catch (e) { /* 状态取不到不影响收银，静默 */ }
      finally { posTaimi.loading = false; }
    }
    /**
     * 收款前预检：结算弹窗一打开就探一次太米（启用 / 已登录 / 网络可达）。
     * 目的很简单 —— 别让收银员扫完一车商品、顾客掏手机了，才被告知「积分用不了」。
     * 结果由服务端缓存 15 秒，连点几次也不会把太米敲爆。
     */
    // 收款前预检积分通道（太米）是否可用：不可用就拦住，别让收银员以为已收款
    async function precheckPosTaimi() {
      if (posTaimi.prechecking) return;
      posTaimi.prechecking = true;
      try {
        const s = await request('/taimi/pos/precheck?ch=' + encodeURIComponent(posTaimi.ch));
        posTaimi.ready = !!s.ready;
        posTaimi.online = s.online;
        posTaimi.reason = s.reason || '';
        posTaimi.message = s.message || '';
        posTaimi.latencyMs = s.latencyMs;
        if (typeof s.loggedIn === 'boolean') posTaimi.loggedIn = s.loggedIn;
        if (s.shopName) posTaimi.shopName = s.shopName;
      } catch (e) {
        // 预检本身失败：按「不可用」处理，但别把收银台卡住，其它付款方式照常用
        posTaimi.ready = false;
        posTaimi.online = false;
        posTaimi.reason = 'offline';
        posTaimi.message = e?.message || (pointsChName(posPay.channel) + '暂时不可用');
      } finally {
        posTaimi.prechecking = false;
      }
    }
    /** 太米积分这一单到底能不能点：null=还没探过（不拦），false=明确不可用 */
    function taimiBlocked() { return posTaimi.ready === false; }
    /** 点「米」：已登录先看状态（可以重新登录），未登录直接展开表单 */
    function openTaimiLogin() {
      posTaimi.open = true;
      posTaimi.msg = ''; posTaimi.msgType = ''; posTaimi.code = '';
      posTaimi.showForm = !posTaimi.loggedIn;
      loadPosTaimiStatus().then(() => { if (!posTaimi.loggedIn) posTaimi.showForm = true; });
    }
    // 关掉积分通道登录弹窗并清掉验证码、密码与提示
    function closeTaimiLogin() {
      posTaimi.open = false; posTaimi.captcha = ''; posTaimi.code = '';
      posTaimi.password = ''; posTaimi.msg = ''; posTaimi.msgType = '';
    }
    /**
     * 保活：每 3 分钟摸一次太米（服务端会刷新会话有效期）。
     * 真掉线才把「米」按钮变灰并提示，网络抖动不算掉线。
     */
    // 积分通道会话保活：只在收银台页面且已登录时检查，掉了就提示重登
    async function keepalivePosTaimi() {
      if (page.value !== 'pos' || !loggedIn.value || posTaimi.checking) return;
      if (!posTaimi.loggedIn) return;
      posTaimi.checking = true;
      const was = posTaimi.loggedIn;
      try {
        const s = await request('/taimi/pos/keepalive', { method: 'POST', body: JSON.stringify({ ch: posTaimi.ch }) });
        posTaimi.loggedIn = !!s.loggedIn;
        posTaimi.shopName = s.shopName || posTaimi.shopName;
        posTaimi.loginAt = s.loginAt ? fmtTime(s.loginAt).slice(0, 16) : posTaimi.loginAt;
        posTaimi.aliveAt = Date.now();
        if (was && !posTaimi.loggedIn) showToast(pointsChName(posPay.channel) + '登录已过期，请点购物车顶部「太」重新登录', 'error');
      } catch (e) { /* 网络异常保持原状态 */ }
      finally { posTaimi.checking = false; }
    }
    let taimiAliveTimer = null;
    // 起保活定时器（180 秒一次），已经在跑就不重复起
    function startTaimiKeepalive() {
      if (taimiAliveTimer) return;
      taimiAliveTimer = setInterval(() => { keepalivePosTaimi(); }, 180000);
    }
    // 取积分通道图形验证码：先校验已填门店编号与操作员账号
    async function fetchPosTaimiCaptcha() {
      const shopNo = String(posTaimi.shopNo || '').trim();
      const username = String(posTaimi.username || '').trim();
      if (!shopNo || !username) { posTaimi.msg = '请先填门店编号和操作员账号'; posTaimi.msgType = 'error'; return; }
      if (!String(posTaimi.password || '') && !posTaimi.hasPassword) { posTaimi.msg = '请填写' + pointsChName(posPay.channel) + '操作员密码'; posTaimi.msgType = 'error'; return; }
      posTaimi.captchaLoading = true; posTaimi.msg = '正在取验证码…'; posTaimi.msgType = 'info';
      try {
        const d = await request('/taimi/pos/captcha', { method: 'POST', body: JSON.stringify({
          ch: posTaimi.ch, shopNo, username, password: String(posTaimi.password || ''), save: !!posTaimi.save }) });
        posTaimi.captcha = d.image; posTaimi.captchaMime = d.mime || 'image/png';
        posTaimi.code = '';
        posTaimi.showForm = true;
        if (d.status) {
          posTaimi.loggedIn = !!d.status.loggedIn; posTaimi.hasPassword = !!d.status.hasPassword;
          posTaimi.shopName = d.status.shopName || ''; posTaimi.loginAt = d.status.loginAt ? fmtTime(d.status.loginAt).slice(0, 16) : null;
        }
        posTaimi.msg = '验证码已取到，输入图中字符后点「登录」'; posTaimi.msgType = 'info';
      } catch (e) { posTaimi.msg = e.message; posTaimi.msgType = 'error'; }
      finally { posTaimi.captchaLoading = false; }
    }
    // 提交积分通道登录（带图形验证码），成功后收银台才能走积分抵扣
    async function submitPosTaimiLogin() {
      const code = String(posTaimi.code || '').trim();
      if (!code) { posTaimi.msg = '请输入图形验证码'; posTaimi.msgType = 'error'; return; }
      posTaimi.submitting = true; posTaimi.msg = '正在登录' + pointsChName(posPay.channel) + '后台…'; posTaimi.msgType = 'info';
      try {
        const r = await request('/taimi/pos/login', { method: 'POST', body: JSON.stringify({
          ch: posTaimi.ch, verifyCode: code, shopNo: String(posTaimi.shopNo || '').trim(),
          username: String(posTaimi.username || '').trim(), password: String(posTaimi.password || ''),
          save: !!posTaimi.save }) });
        posTaimi.loggedIn = true; posTaimi.captcha = ''; posTaimi.code = '';
        posTaimi.showForm = false;
        posTaimi.shopName = r.shopName || '';
        posTaimi.password = '';
        posTaimi.msg = '登录成功' + (r.shopName ? '：' + r.shopName : '') + '，可以查积分收款了'; posTaimi.msgType = 'ok';
        await loadPosTaimiStatus();
        showToast(pointsChName(posPay.channel) + '登录成功');
      } catch (e) {
        posTaimi.msg = '登录失败：' + e.message; posTaimi.msgType = 'error';
        // 验证码错了自动换一张
        if (/验证码/.test(e.message || '')) {
          try {
            const d = await request('/taimi/pos/captcha', { method: 'POST', body: JSON.stringify({
              ch: posTaimi.ch,
              shopNo: String(posTaimi.shopNo || '').trim(), username: String(posTaimi.username || '').trim(),
              password: String(posTaimi.password || ''), save: !!posTaimi.save }) });
            posTaimi.captcha = d.image; posTaimi.captchaMime = d.mime || 'image/png'; posTaimi.code = '';
          } catch (err) { /* 换图失败保留错误提示 */ }
        }
      } finally { posTaimi.submitting = false; }
    }
