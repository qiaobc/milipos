/* ===== 拆分片段：03-shell-routing.js =====
   本段：页面多标签、收银门店与收银窗口、无操作退出、首次初始化、登录、登录页轮播、重复登录提示、个人中心、软件下载、页面加载分发
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ==================== 页面多标签（点二级菜单就是一个标签） ====================
    /** 首页固定，不能关 */
    const PAGE_TAB_HOME = 'dashboard';
    const pageTabs = ref([{ key: 'dashboard', page: 'dashboard', title: PAGE_TITLES.dashboard || '首页', fixed: true }]);
    const pageActiveKey = ref('dashboard');
    const pageTabMenuOpen = ref(false);
    /** 打开过的页面：只有打开过才渲染，之后一直保留 DOM，切回来查询条件、滚动位置都在 */
    const pageTabsOn = reactive({ dashboard: true });
    let pageTabSeq = 0;
    /** 标签上限：到顶就拒绝打开（不替用户关，业务录了一半不能擅自关）；快到顶先提示 */
    const PAGE_TAB_MAX = 20;
    const PAGE_TAB_WARN = 18;

    /** 打开（或激活）一个页面标签；返回 null 表示已到上限、这次不打开 */
    function openPageTab(key, title, extra) {
      const exist = pageTabs.value.find((t) => t.key === key);
      if (exist) {
        pageTabsOn[key] = true;
        if (title) exist.title = title;
        if (extra && extra.rcKey) exist.rcKey = extra.rcKey;
        exist.used = ++pageTabSeq;
        pageActiveKey.value = key;
        return exist;
      }
      if (pageTabs.value.length >= PAGE_TAB_MAX) {
        showToast('标签已满 ' + PAGE_TAB_MAX + ' 个，请先点标签上的 × 关掉不用的，再打开新页面', 'error');
        return null;
      }
      pageTabsOn[key] = true;
      const tab = Object.assign({ key, page: key, title: title || key, seq: ++pageTabSeq, used: pageTabSeq }, extra || {});
      pageTabs.value.push(tab);
      pageActiveKey.value = key;
      if (pageTabs.value.length >= PAGE_TAB_WARN) {
        showToast('已打开 ' + pageTabs.value.length + ' 个标签，最多 ' + PAGE_TAB_MAX + ' 个，快满了', 'error');
      }
      return tab;
    }
    /** 点标签切页面 */
    function activatePageTab(key) {
      const t = pageTabs.value.find((x) => x.key === key);
      if (!t) return;
      const switching = key !== pageActiveKey.value;
      pageTabMenuOpen.value = false;
      pageActiveKey.value = key;
      pageTabsOn[key] = true;
      t.used = ++pageTabSeq;
      // 切到别的标签时先收掉当前页面的弹窗，否则「新增单据」会浮在切换后的页面上，看着像切不动
      if (switching && closePageModals()) showToast('已收起上一页面的单据窗口');
      closeAllDocWs();
      if (t.page === 'reportCenter') {
        rcKey.value = t.rcKey || rcKey.value;
        rcName.value = t.title || '报表中心';
        page.value = 'reportCenter';
        mobileNavOpen.value = false;
        loadReportCenter();
        return;
      }
      page.value = t.page;
      mobileNavOpen.value = false;
      if (!String(t.page).startsWith('todo:')) loadPage(t.page);
    }
    /** 关标签 / 切标签时把页面里的弹窗一并收掉，否则弹窗会盖在切换后的页面上；返回是否真的收了东西 */
    function closePageModals() {
      let closed = false;
      // 通用收口：setup 里所有 *Modal 状态直接复位。新增弹窗不必再回来登记，
      // 杜绝「加了弹窗忘了进名单 → 切页面后弹窗盖住新页面」这一类漏（如经营范围模板）。
      const st = (_vmInst && _vmInst.setupState) || null;
      if (st) {
        Object.keys(st).forEach((k) => {
          if (!/Modal$/.test(k)) return;
          try { if (st[k] === true) { st[k] = false; closed = true; } } catch (e) {}
        });
      }
      // 少数不叫 *Modal 的浮层单独点名
      ['ioOpen', 'paySuccess', 'pcStoreOpen', 'processDetail', 'promoBatchOpen',
        'promoPickerOpen', 'rrReplyShow', 'supplierBizDialog'].forEach((k) => {
        if (st && st[k] === true) { st[k] = false; closed = true; }
      });
      // 老名单兜底（万一某个标志没进 setupState）
      [
        auditReqModal, brandModal, categoryModal, channelConfigModal, checkModal, checkNewModal,
        discountModal, distModal, lookupModal, lookupQuickModal, memberModal, mcModal, cpModal, cpIssueModal, cpInsModal,
        cpPickerModal, cpCodeModal, otherModal, ppModal, ppDeductModal,
        paymentModal, priceModal, pcModal, productModal, promoModal, purchaseDraftModal, pwdModal,
        receiptModal, receiptViewModal, rechargeModal, recvDistModal, refundModal, reqModal,
        retModal, retPickModal, roleModal, stmtModal, storeModal, storeTypeModal, supplierModal,
        unitModal, userModal, warehouseModal, wlCustModal, wlDetailModal, wlLevelModal,
        wlOrderModal, wlReturnModal, bizScopeModal,
      ].forEach((m) => { if (m && m.value) { m.value = false; closed = true; } });
      return closed;
    }
    // 关掉一个页面标签，固定标签（首页）不响应
    /* 坑：顶栏标签上的 × 走的是这里，不是单据工作区的关页签。
       单据录了一半就点 × 会把没保存的内容直接丢掉，所以先问一句；
       守卫函数在 30e-doc-hotkeys.js 里定义，这里只调用，避免两处各写一套判断。 */
    let pageTabGuardBusy = false;
    function closePageTab(key) {
      if (pageTabGuardBusy) return;
      if (typeof docPageConfirmClose === 'function' && docPageConfirmClose(key)) return;
      const idx = pageTabs.value.findIndex((x) => x.key === key);
      if (idx < 0) return;
      if (pageTabs.value[idx].fixed) return;      // 首页不准关
      if (pageActiveKey.value === key) closePageModals();
      pageTabs.value.splice(idx, 1);
      delete pageTabsOn[key];
      pageTabMenuOpen.value = false;
      if (pageActiveKey.value !== key) return;
      const next = pageTabs.value[Math.min(idx, pageTabs.value.length - 1)] || pageTabs.value[0];
      if (next) activatePageTab(next.key);
    }
    // 只留当前标签和固定标签，其余全关
    function closeOtherPageTabs() {
      if (pageTabGuardBusy) return;
      if (typeof docPageConfirmCloseAll === 'function' && docPageConfirmCloseAll(closeOtherPageTabs)) return;
      const keep = pageActiveKey.value;
      pageTabs.value.forEach((t) => { if (!t.fixed && t.key !== keep) delete pageTabsOn[t.key]; });
      pageTabs.value = pageTabs.value.filter((t) => t.fixed || t.key === keep);
      pageTabMenuOpen.value = false;
      if (keep) activatePageTab(keep);
    }
    // 关掉所有可关标签，回到首页
    function closeAllPageTabs() {
      if (pageTabGuardBusy) return;
      if (typeof docPageConfirmCloseAll === 'function' && docPageConfirmCloseAll(closeAllPageTabs)) return;
      closePageModals();
      pageTabs.value.forEach((t) => { if (!t.fixed) delete pageTabsOn[t.key]; });
      pageTabs.value = pageTabs.value.filter((t) => t.fixed);
      pageTabMenuOpen.value = false;
      activatePageTab(PAGE_TAB_HOME);
    }

    /** 切换页面时先收起所有单据工作区，否则旧单据会盖在新页面上，菜单点了像没反应 */
    function closeAllDocWs() {
      docHideAll();
    }
    // 刷新后回到刷新前那一页：只认当前浏览器标签（sessionStorage），新开标签仍落首页
    const LAST_PAGE_KEY = 'retail_last_page';
    let bootRestoring = false;      // 正在按刷新前状态恢复：此时不把子标签重置成默认值
    function rememberPage(p) {
      if (!p || p === 'pos' || p.startsWith('todo:') || p.startsWith('rc:')) return;
      try { sessionStorage.setItem(LAST_PAGE_KEY, p); } catch (e) { /* 隐私模式忽略 */ }
    }
    // 切换后台页面，同时记下位置供刷新后回来
    /**
     * 切页签的公共收尾（1.37.0 抽出）：报表中心分支和普通页面分支原先各写一遍同样的三行，
     * 顺序不能反 —— 先收掉上一页面开着的单据弹窗（避免在新页面上误点提交），
     * 再关掉文档工作区；只有真的换了页面才提示，同一页重复点不打扰用户。
     */
    function activateTab(prevKey) {
      if (pageActiveKey.value !== prevKey && closePageModals()) showToast('已收起上一页面的单据窗口');
      closeAllDocWs();
    }

    function go(p) {
      const prevKey = pageActiveKey.value;
      // 决策分析下的几十张报表统一进「报表中心」，用 rc:<key> 区分
      if (typeof p === 'string' && p.startsWith('rc:')) {
        if (!can('report:analysis')) { showToast('无访问权限：报表中心', 'error'); return; }
        const found = rcFlat.find((r) => r.key === p.slice(3));
        const tab = openPageTab('reportCenter', found ? found.name : '报表中心', { rcKey: p.slice(3) });
        if (!tab) return;                        // 标签已满，这次不打开，也不动正在录的单据
        activateTab(prevKey);
        rcKey.value = p.slice(3);
        rcName.value = found ? found.name : '报表中心';
        // 1.36.8：按天看的报表（如每日毛利表）进来就把日期收成今天，不再默认一个月
        rcResetRangeFor(rcKey.value);
        page.value = 'reportCenter'; mobileNavOpen.value = false;
        loadReportCenter();
        return;
      }
      const wasOpen = !!pageTabsOn[p];
      const need = PAGE_PERMS[p];
      if (need && !can(need)) {
        showToast('无访问权限：' + (PAGE_TITLES[p] || p), 'error');
        return;
      }
      const opened = openPageTab(p, p.startsWith('todo:') ? p.slice(5) : (PAGE_TITLES[p] || p));
      if (!opened) return;                       // 标签已满，这次不打开，也不动正在录的单据
      activateTab(prevKey);
      page.value = p; mobileNavOpen.value = false;
      // 卡充值：从菜单新开页签一律落「充值」；刷新恢复时不重置，保留刷新前的子标签
      if (p === 'memberRecharge' && !wasOpen && !bootRestoring) mrTabSet(1);
      rememberPage(p);
      if (!p.startsWith('todo:')) loadPage(p);
    }

    // ---------- 收银门店：门店账号只读自己的档案门店，只有总部（000）账号能选 ----------
    function defaultPosStoreId() {
      const bound = Number(userInfo.storeId || 0);
      if (bound) return bound;
      const hq = currentStoreOptions.value.find((s) => Number(s.type) === 1 || String(s.code) === '000');
      return hq ? Number(hq.id) : 0;
    }
    // 打开「选择收银门店」：仅总部账号可挑，非总部直接用自己所属门店
    async function openPosPick() {
      // 非总部账号不允许挑门店：门店在「用户管理 → 所属机构」里由管理员指定
      if (!userInfo.isHeadquarters) return;
      if (!can('pos:cashier')) { showToast('无「收银界面」权限，请联系店长授权', 'error'); return; }
      if (!currentStoreOptions.value.length) await resolveStore();
      if (!currentStoreOptions.value.length) { showToast('没有可用门店，请先在门店档案里启用门店', 'error'); return; }
      posPick.list = currentStoreOptions.value.slice();
      posPick.id = Number(posStoreId.value) || defaultPosStoreId();
      posPick.error = '';
      posPick.open = true;
    }
    // 关闭选店弹窗并清掉上一次的报错
    function closePosPick() { posPick.open = false; posPick.error = ''; }
    // 确认选的收银门店，通过后新开独立收银窗口
    function confirmPosPick() {
      if (!userInfo.isHeadquarters) { posPick.open = false; return; }
      const id = Number(posPick.id || 0);
      if (!id) { posPick.error = '请选择一家收银门店'; return; }
      const hit = currentStoreOptions.value.find((s) => Number(s.id) === id);
      if (!hit) { posPick.error = '该门店不可用，请重新选择'; return; }
      posStoreId.value = id;
      posPick.open = false;
      if (posWin.value) { showToast('已切换到「' + hit.name + '」收银'); loadPage('pos'); return; }
      openPosWindow(id);
    }
    // ---------- 收银台在新窗口打开：独立窗口只显示收银界面，不再挤在后台标签里 ----------
    function posWindowUrl(storeId) {
      const q = new URLSearchParams({ page: 'pos', win: '1' });
      const v = (new URLSearchParams(location.search).get('v') || appVersion || '').trim();
      if (v) q.set('v', v);
      if (Number(storeId) > 0) q.set('store', String(storeId));
      return location.origin + '/?' + q.toString();
    }
    // 新开收银窗口（固定名字复用同一窗口）；被浏览器拦截时给明确提示
    function openPosWindow(storeId) {
      const url = posWindowUrl(storeId);
      const w = window.open(url, 'retail_pos_win', 'popup=yes,width=1366,height=860,left=40,top=40');
      if (!w) { showToast('浏览器拦截了新窗口，请允许本网站弹出窗口后重试', 'error'); return; }
      try { w.focus(); } catch (e) { /* 跨窗口聚焦失败可忽略 */ }
    }
    // 关闭独立收银窗口
    function closePosWindow() { window.close(); }
    // 独立收银页里没有弹窗可关，给一个回后台的口子（整页跳转，退出/重登都还是 /pos）
    function backToAdmin() { location.href = '/'; }
    // ---------- 顶部购物车入口：在新窗口打开收银台；总部账号先选门店 ----------
    async function enterPos() {
      if (!can('pos:cashier')) { showToast('无「收银界面」权限，请联系店长授权', 'error'); return; }
      if (!userInfo.isHeadquarters) {
        // 门店以个人档案（所属机构）为准，账号自己改不了
        const sid = Number(userInfo.storeId || 0);
        if (!sid) { showToast('账号未分配门店，请联系管理员在用户管理里设置所属机构', 'error'); return; }
        openPosWindow(sid);
        return;
      }
      await openPosPick();
    }

    // ---------- 无操作自动锁屏（后台网页 / 收银台窗口共用） ----------
    // 时长取设置中心「系统设置 → 无操作自动锁屏」（idle_logout_min，0 = 不锁）。
    // 1.36.0 改口径：到点不再把人踢回登录页（正在录的单据会全丢），而是压一层锁屏遮罩，
    // 数据看不见也点不动，本人输一次密码就回到原处；超时太久或会话已过期才要求重新登录。
    const idleLogoutMin = computed(() => {
      const cfg = userInfo.config || {};
      const raw = cfg.idleLogoutMin;
      // 后端没下发这个值时按设置中心的默认 10 分钟算：否则页面不锁、服务端却已把会话作废，
      // 人回来一点就报「登录已过期」，看着像页面卡死。显式配 0 才表示「不自动锁」。
      if (raw === undefined || raw === null || raw === '') return 10;
      const n = Number(raw);
      return Number.isFinite(n) && n > 0 ? n : 0;
    });
    let idleTimer = null;
    let idleLastAt = Date.now();
    let idleWarned = false;
    // 令牌到期兜底用的两个状态：定时器句柄、已经提醒过的那一次到期时间（同一次到期只提示一次）
    let expTimer = null;
    let expWarnedFor = 0;
    const IDLE_EVENTS = ['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart'];
    // 记录一次用户活动：刷新计时并清掉已弹出的提醒状态
    function idleTouch() { idleLastAt = Date.now(); idleWarned = false; }
    // 开始空闲监控：绑一组活动事件，定时检查是否超时
    function startIdleWatch() {
      stopIdleWatch();
      idleLastAt = Date.now(); idleWarned = false;
      IDLE_EVENTS.forEach((ev) => window.addEventListener(ev, idleTouch, { passive: true }));
      idleTimer = setInterval(idleCheck, 20000);
      // 令牌到期兜底：即使「无操作自动锁屏」被设成 0（关闭），挂着的页面也要在令牌失效那一刻
      // 提示并锁屏要求重登，而不是等人点一下才冒一句「登录已过期」。
      expWarnedFor = 0;
      if (!expTimer) expTimer = setInterval(expCheck, 30000);
    }
    // 停止空闲监控，解绑事件并清掉定时器
    function stopIdleWatch() {
      IDLE_EVENTS.forEach((ev) => window.removeEventListener(ev, idleTouch));
      if (idleTimer) { clearInterval(idleTimer); idleTimer = null; }
      if (expTimer) { clearInterval(expTimer); expTimer = null; }
    }
    // 定时判断空闲时长：到阈值先提示，再不操作就锁屏（锁屏逻辑在 03a，锁住后由那边接管计时）
    function idleCheck() {
      if (!loggedIn.value) { stopIdleWatch(); return; }
      const min = idleLogoutMin.value;
      if (!min) return;
      const limit = min * 60;
      const idleSec = (Date.now() - idleLastAt) / 1000;
      if (idleSec >= limit) {
        lockScreen('idle');
        return;
      }
      if (!idleWarned && limit - idleSec <= 60) {
        idleWarned = true;
        showToast('还有 1 分钟没有操作将自动锁屏，输一次密码即可继续', 'error');
      }
    }
    /**
     * 读本地令牌里的到期时间（毫秒）。解不出来返回 0，调用方按「判断不了」放行。
     * JWT 的 payload 是 base64url 的 JSON，这里只取 exp，不验签（验签在服务端）。
     */
    function tokenExpMs() {
      const parts = String(token.value || '').split('.');
      if (parts.length < 2) return 0;
      try {
        let b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        // base64 长度补齐，否则 atob 直接抛
        while (b64.length % 4) b64 += '=';
        const p = JSON.parse(decodeURIComponent(escape(atob(b64))));
        return Number(p && p.exp ? p.exp : 0) * 1000;
      } catch (e) { return 0; }
    }
    /**
     * 令牌到期兜底检查（每 30 秒一次）。
     * 坑：后台会话是滑动续期的，每个响应都可能换一个新令牌，所以到期时间不能缓存，每次现算。
     * 到期前 3 分钟提示一次，到期那一刻直接锁屏要求重登，不再等用户点了才发现失效。
     */
    function expCheck() {
      if (!loggedIn.value || lockState.on) return;
      const exp = tokenExpMs();
      if (!exp) return;
      const left = exp - Date.now();
      if (left <= 0) {
        expWarnedFor = 0;
        sessionExpired('登录已过期，请重新登录');
        return;
      }
      if (left <= 3 * 60 * 1000 && expWarnedFor !== exp) {
        expWarnedFor = exp;
        const m = Math.max(1, Math.ceil(left / 60000));
        showToast(`登录将在约 ${m} 分钟后失效，请先保存正在录入的内容`, 'error');
      }
    }
    onUnmounted(stopIdleWatch);

    // ---------- 首次使用初始化（V1.26.0）----------
    // 库里没有「初始化完成」标记时，后台第一屏是初始化向导：客户自己填软件名称、账号、密码。
    // 老库升上来（已经有人在用）后端会自动补标记，这里就不会弹，不打扰已经在用的客户。
    const setupNeed = ref(false);
    const setupSaving = ref(false);
    const setupError = ref('');
    const setupForm = reactive({ merchantName: '', username: '', password: '', confirmPassword: '', storeName: '' });
    // 查初始化状态：没初始化就跳初始化向导，不让先登录
    async function probeSetup() {
      try {
        const res = await fetch(API + '/setup/status', { headers: { 'Content-Type': 'application/json' } });
        const data = await res.json();
        if (!data || data.code !== 0 || !data.data) return;
        applyMerchantName(data.data.merchantName || data.data.systemName);
        if (data.data.dbReady === false) {
          // 库没导进来：留在登录页把原因说清楚，别让人对着一个点了没反应的向导猜
          loginNotice.value = '数据库还没导入，请先导入 database/install-full.sql 再刷新本页';
          return;
        }
        setupNeed.value = !data.data.initialized;
      } catch (e) { /* 探测失败按普通登录页处理，不挡人 */ }
    }
    // 提交首次初始化：写门店/账号后直接进后台
    async function doSetup() {
      if (setupSaving.value) return;
      setupSaving.value = true; setupError.value = '';
      try {
        const res = await fetch(API + '/setup/init', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            merchantName: setupForm.merchantName,
            username: setupForm.username,
            password: setupForm.password,
            confirmPassword: setupForm.confirmPassword,
            storeName: setupForm.storeName,
          }),
        });
        const data = await res.json();
        if (!data || data.code !== 0) {
          setupError.value = (data && (data.message || data.msg)) || '初始化失败，请稍后重试';
          return;
        }
        applyMerchantName(data.data && (data.data.merchantName || data.data.systemName));
        setupNeed.value = false;
        // 拿刚设好的账号密码直接登进去，不用再手输一遍
        loginForm.username = (data.data && data.data.username) || setupForm.username;
        loginForm.password = setupForm.password;
        setupForm.password = ''; setupForm.confirmPassword = '';
        await doLogin();
      } catch (e) {
        setupError.value = '连不上服务器，请确认后台已启动（' + (e && e.message ? e.message : '网络异常') + '）';
      } finally {
        setupSaving.value = false;
      }
    }
    // 标签页标题由 applyMerchantName → refreshDocTitle 统一维护，这里不再单独 watch，
    // 避免两处抢着写 document.title（独立收银窗 posWin 的标题规则在 refreshDocTitle 里）。

    // ---------- 登录 ----------
    // confirmLogin 只认严格 true：模板里 @click="doLogin" 传进来的是鼠标事件，不能当确认
    async function doLogin(confirmLogin) {
      const isConfirm = confirmLogin === true;
      loginLoading.value = true; loginError.value = '';
      try {
        const body = isConfirm ? Object.assign({}, loginForm, { confirm: true }) : Object.assign({}, loginForm);
        const res = await fetch(API + '/auth/login', {
          method: 'POST',
          // X-Client: web-admin —— 后端据此认定「这是后台网页登录」，
          // 发 24 小时会话令牌并生成会话号；收银台不带这个头，仍是 30 天长效令牌
          headers: { 'Content-Type': 'application/json', 'X-Client': 'web-admin' },
          body: JSON.stringify(body),
        });
        const data = await res.json();
        if (data.code !== 0) { loginError.value = data.message || '登录失败'; return; }
        // 账号还在别处登录着：这次先不发令牌、不进后台，留在登录界面让操作员确认
        if (data.data && data.data.needConfirm) {
          dupSessions.value = data.data.otherSessions || [];
          dupOpen.value = true;
          return;
        }
        token.value = data.data.token;
        saveToken(token.value);
        Object.assign(userInfo, data.data);
        // 登录下发的配置里带着商户名，进后台后标题立刻用上（品牌名固定，不经这里）
        if (data.data.config && data.data.config.merchantName) applyMerchantName(data.data.config.merchantName);
        loginNotice.value = '';
        loggedIn.value = true;
        startIdleWatch();
        resetPosSession();
        await resolveStore();
        openInitialPage();
        // 刚才在提示里点的是「登录并改密码」：进后台直接把改密表单打开，并滚到改密区
        // 1.36.7：抽屉是异步渲染的，等一帧再滚，否则拿不到 #pc-pwd-sec
        if (dupAfterPwd.value) {
          dupAfterPwd.value = false; profileOpen.value = true; pwdOpen.value = true;
          setTimeout(function () {
            const el = document.getElementById('pc-pwd-sec');
            if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
          }, 260);
        }
      } catch (e) { loginError.value = '无法连接服务器'; }
      finally { loginLoading.value = false; }
    }
    /** 切换账号时清掉上一班的收银现场，避免残留别人的购物车/优惠 */
    function resetPosSession() {
      cart.value = []; posMember.value = null; posMemberKey.value = ''; authCode.value = '';
      orderDiscountRate.value = 100; roundingAmount.value = 0; pointsUsed.value = 0;
      usersTab.value = 'users'; userRows.value = []; roleRows.value = []; logRows.value = [];
    }
    /**
     * 退出登录。
     * @param reason 'manual' 自己点的退出 / 'expired' 会话过期 / 'idle' 长时间无操作（1.36.0 起不再用到，
     *               空闲改成锁屏，只有会话真过期才走这里）/ 'revoked' 被改密或停用作废；都会在登录页写清原因
     */
    // 退出登录：主动退出先写日志中心，过期令牌只清本地
    function doLogout(reason) {
      const why = String(reason || '');
      // 主动退出先通知后端：写一条「退出登录」进日志中心，并把本次 Web 会话结算掉。
      // 过期/作废的令牌已经不能用了，再调没意义，直接清本地。
      if (why === 'manual' && token.value) {
        try {
          fetch(API + '/auth/logout', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Client': 'web-admin', Authorization: 'Bearer ' + token.value },
            keepalive: true,
          }).catch(() => {});
        } catch (e) { /* 网络不通不挡本地退出 */ }
      }
      // 退出时把锁屏层一起收掉（可能正锁着点「换人登录」），否则登录页上还压着一层遮罩
      resetLock();
      stopIdleWatch();
      token.value = ''; loggedIn.value = false;
      saveToken('');
      Object.keys(userInfo).forEach(k => delete userInfo[k]);
      resetPosSession();
      loginNotice.value = why === 'manual'
        ? '你已退出登录，需要重新输入账号密码'
        : why === 'idle'
          ? '超过设定时间没有操作，已自动退出登录'
          : why === 'revoked'
            ? '登录已失效（账号在别处改了密码或被停用），请重新登录'
            : why === 'expired'
              ? '后台会话已过期（有效期 24 小时），请重新登录'
              : '';
    }
    // ---------- 登录页左侧三图轮播 ----------
    const loginSlides = [
      { img: 'img/login-1.jpg?v=1', title: '一站式门店经营', desc: '商品、库存、采购、会员、收银全流程打通' },
      { img: 'img/login-2.jpg?v=1', title: '收银结算快而准', desc: '扫码即出价，现金、扫码、储值多种支付一次结清' },
      { img: 'img/login-3.jpg?v=1', title: '生鲜称重不费劲', desc: '称重、计件、多包装换算，效期与损耗全程可查' },
    ];
    const loginSlide = ref(0);
    let loginSlideTimer = null;
    onMounted(() => {
      loginSlideTimer = setInterval(() => {
        loginSlide.value = (loginSlide.value + 1) % loginSlides.length;
      }, 5000);
    });
    onUnmounted(() => { if (loginSlideTimer) { clearInterval(loginSlideTimer); loginSlideTimer = null; } });
    // 用 /auth/me 校验令牌并恢复真实身份、角色与权限
    async function validateToken() {
      if (!token.value) return;
      try {
        // 刷新页面后用 /auth/me 恢复真实身份、角色与权限（不再显示成默认收银员）
        const me = await request('/auth/me');
        Object.assign(userInfo, me);
        if (me && me.config && me.config.merchantName) applyMerchantName(me.config.merchantName);
        loggedIn.value = true;
        startIdleWatch();
        await resolveStore();
        openInitialPage();
      } catch (e) {
        // 令牌过期 / 旧版永久令牌被作废 / 账号被停用：本次请求已经按原因写好登录页提示，
        // 这里只兜底，避免「点开历史记录直接被丢回登录页、却什么都没说」
        if (loggedIn.value || !loginNotice.value) doLogout('expired');
      }
    }

    // ---------- 重复登录提示（V1.10.0，只针对后台网页） ----------
    // 同一账号在别处还登录着时，登录成功后弹一次：只提示，不拦登录、也不踢对方。
    // 操作员若发现不是自己，可点「修改密码」当场改掉，对方那次后台登录立即失效。
    // 收银台（Windows / 安卓）是直接登录，不参与这套判断，也不会被打断。
    const dupOpen = ref(false);
    const dupSessions = ref([]);
    const dupAfterPwd = ref(false);
    // 关掉「重复登录」提示，保留已填的账号密码
    function closeDupSessions() { dupOpen.value = false; dupSessions.value = []; dupAfterPwd.value = false; }
    /** 确认知道情况，继续登录 */
    function dupContinueLogin() { dupOpen.value = false; dupAfterPwd.value = false; doLogin(true); }
    /** 不是我本人时走这条路：照样登录，但进后台直接落在改密界面（1.36.7 由「去改密码」改名） */
    function dupGoChangePwd() { dupOpen.value = false; dupAfterPwd.value = true; doLogin(true); }
    // ---------- 个人中心（右上角入口 → 右侧抽屉） ----------
    const profileOpen = ref(false);
    const profileEditing = ref(false);
    const pwdOpen = ref(false);
    const profileForm = reactive({ realName: '', phone: '' });
    const profileSaving = ref(false);
    const profileHint = ref('');
    const pwdForm = reactive({ oldPassword: '', newPassword: '', confirmPassword: '' });
    const pwdSaving = ref(false);
    const pwdError = ref('');
    const clientPkg = ref(null);
    const androidPkg = ref(null);
    // 安卓自主大屏（自助大屏机 / 立式一体机）与安卓竖屏版（竖屏收款机）的安装包
    const androidBigPkg = ref(null);
    const androidPortraitPkg = ref(null);
    const remotePkg = ref(null);
    const zipToolPkg = ref(null);
    const labelToolPkg = ref(null);
    const sysInfoOpen = ref(false);
    // ---------- 系统管理 · 常用软件下载（安卓端没有个人中心，安装包统一从这里下） ----------
    const swLoading = ref(false);
    const swServerAddr = computed(() => (typeof location !== 'undefined' ? location.origin : ''));
    // 下载分组（1.44.4）：销售端（收银台三端）/ 系统工具 / 外部工具；某组一个包都没有时整组不显示，
    // 但组内单个包带 alwaysShow 的仍按「待上传」占位，避免缺包就整块消失
    const SW_GROUPS = [
      { key: 'pos', name: '销售端下载', note: '收银台三端：Windows 收银台、安卓收银台、安卓自助大屏' },
      { key: 'tool', name: '系统工具下载', note: '价签打印、传秤等设备与打印工具' },
      { key: 'ext', name: '外部工具下载', note: '远程协助、解压等第三方软件' },
    ];
    const swList = computed(() => ([
      // 销售端三端按 Windows → 安卓 → 自助 排，客户找收银台从最常用的桌面端起
      { key: 'client', group: 'pos', icon: 'win', name: 'Windows 收银台', note: '台式机 / 收银一体机',
        desc: '双击安装包按提示安装，装完用后台账号登录，服务器地址填上面的地址。', pkg: clientPkg.value },
      // v2.3.0 起安卓收银台是「一个包横竖屏自适应」（AppOrientation 四方向 + 收银台内一键切换并记住），
      // 不再分横屏版 / 竖屏版两个包，手机和平板都下这一个；包名不带「竖屏/横屏」，否则会被后端认包规则排除掉。
      { key: 'android', group: 'pos', icon: 'android', name: '安卓收银台', note: '手机 / 平板 · 横竖屏自适应',
        desc: '一个包自适应横竖屏：手机上竖屏用、平板和横屏收银机横屏用，收银台里还能一键切横竖屏并记住。首次安装需允许「安装未知应用」。', pkg: androidPkg.value },
      // 自助机是竖屏的独立应用（包名不同），和收银台可以装在同一台机器上；缺包时也要占位，别整块消失
      { key: 'androidBig', group: 'pos', icon: 'android', name: '安卓自助大屏', note: '自助机（竖屏）· 独立应用', alwaysShow: true,
        desc: '竖屏自助机专用，顾客自己扫码加购、扫码付款；和零售收银台是两个独立应用（包名不同），可同机安装。', pkg: androidBigPkg.value },
      { key: 'label', group: 'tool', icon: 'scale', name: '传秤价签打印工具', note: '电子秤传价 / 打价签',
        desc: '解压到任意目录后双击「米粒传秤价签打印.exe」，在系统设置里填后台地址并同步商品。', pkg: labelToolPkg.value },
      { key: 'remote', group: 'ext', icon: 'remote', name: '向日葵远程协助', note: '售后远程排查',
        desc: '装好后把「本机识别码」和「验证码」发给客服，技术人员即可远程协助处理问题。', pkg: remotePkg.value },
      { key: 'zip', group: 'ext', icon: 'zip', name: '360压缩', note: '解压工具',
        desc: '电脑没有解压软件时先装这个，装好后右键 zip 包选「解压到当前文件夹」。', pkg: zipToolPkg.value },
    ]).filter((x) => !!x.pkg || x.alwaysShow));
    /** 按 SW_GROUPS 归集成三组，空组直接过滤掉（模板只渲染有内容的组） */
    const swGroups = computed(() => SW_GROUPS.map((g) => ({
      key: g.key, name: g.name, note: g.note,
      items: swList.value.filter((x) => (x.group || 'ext') === g.key),
    })).filter((g) => g.items.length));
    /** 下载页与个人中心共用一套安装包信息（后端实时扫 public/download 目录，发新包自动更新） */
    async function loadSoftwareCenter() {
      if (swLoading.value) return;
      swLoading.value = true;
      try { await loadProfileTools(); } finally { swLoading.value = false; }
    }
    const sysInfo = reactive({});

    const userInitial = computed(() => {
      const n = String(userInfo.realName || userInfo.username || 'U').trim();
      return n ? n.slice(0, 1).toUpperCase() : 'U';
    });
    const userRoleText = computed(() => {
      const names = (userInfo.roles || []).map((r) => r.name).filter(Boolean).join(' / ');
      if (names) return names;
      return userInfo.userType === 3 ? '管理员' : userInfo.userType === 1 ? '老板' : '收银员';
    });

    // 清空改密表单与错误提示
    function resetPwdForm() {
      pwdForm.oldPassword = ''; pwdForm.newPassword = ''; pwdForm.confirmPassword = '';
      pwdError.value = '';
    }
    // 开合个人中心面板，打开时把当前资料填进表单
    function toggleProfile() {
      if (profileOpen.value) { closeProfile(); return; }
      profileForm.realName = userInfo.realName || userInfo.username || '';
      profileForm.phone = userInfo.phone || '';
      profileHint.value = '';
      resetPwdForm();
      sysInfoOpen.value = false;
      profileEditing.value = false;
      pwdOpen.value = false;
      profileOpen.value = true;
      loadProfileTools();
    }
    // 关闭个人中心，同时退出编辑态
    function closeProfile() { profileOpen.value = false; profileEditing.value = false; pwdOpen.value = false; }
    /** 名称只读展示，点「修改」才进编辑 */
    function startProfileEdit() {
      profileForm.realName = userInfo.realName || userInfo.username || '';
      profileForm.phone = userInfo.phone || '';
      profileHint.value = '';
      profileEditing.value = true;
    }
    // 放弃编辑资料，回到只读展示
    function cancelProfileEdit() {
      profileEditing.value = false;
      profileHint.value = '';
    }

    /** 收银台安装包信息 + 系统版本（拿不到也不影响抽屉其它功能） */
    async function loadProfileTools() {
      try {
        const d = await request('/auth/profile-tools');
        clientPkg.value = d?.clientPackage || null;
        androidPkg.value = d?.androidPackage || null;
        androidBigPkg.value = d?.androidBigPackage || null;
        androidPortraitPkg.value = d?.androidPortraitPackage || null;
        remotePkg.value = d?.remotePackage || null;
        zipToolPkg.value = d?.zipToolPackage || null;
        labelToolPkg.value = d?.labelToolPackage || null;
        const sys = d?.system || {};
        Object.keys(sysInfo).forEach((k) => delete sysInfo[k]);
        Object.assign(sysInfo, sys);
        sysInfo.api = (typeof location !== 'undefined' ? location.origin : '') + API;
        sysInfo.browser = describeBrowser();
      } catch (e) { clientPkg.value = null; androidPkg.value = null; androidBigPkg.value = null; androidPortraitPkg.value = null; remotePkg.value = null; zipToolPkg.value = null; labelToolPkg.value = null; }
    }
    // 从 UA 里认出浏览器与版本，用于系统信息里展示
    function describeBrowser() {
      const ua = navigator.userAgent || '';
      const m = ua.match(/(Edg|Chrome|Firefox)\/([\d.]+)/);
      if (m) return (m[1] === 'Edg' ? 'Edge ' : m[1] + ' ') + m[2].split('.')[0];
      return ua.slice(0, 40);
    }
    // 服务运行时长（秒）转「x天x小时x分」
    function fmtUptime(sec) {
      if (sec == null || isNaN(Number(sec))) return '-';
      const t = Math.max(0, Math.floor(Number(sec)));
      const d = Math.floor(t / 86400);
      const h = Math.floor((t % 86400) / 3600);
      const m = Math.floor((t % 3600) / 60);
      if (d > 0) return `${d} 天 ${h} 小时`;
      if (h > 0) return `${h} 小时 ${m} 分`;
      if (m > 0) return `${m} 分钟`;
      return `${t} 秒`;
    }
    // 开合系统信息面板
    function toggleSysInfo() { sysInfoOpen.value = !sysInfoOpen.value; }

    // 保存显示名称与手机号，只改自己的资料
    async function saveProfileName() {
      const realName = String(profileForm.realName || '').trim();
      if (!realName) { showToast('显示名称不能为空', 'error'); return; }
      const phone = String(profileForm.phone || '').trim();
      if (realName === (userInfo.realName || '') && phone === (userInfo.phone || '')) {
        profileHint.value = '内容没有变化'; return;
      }
      profileSaving.value = true; profileHint.value = '';
      try {
        const d = await request('/auth/profile', { method: 'PUT', body: JSON.stringify({ realName, phone }) });
        userInfo.realName = d.realName;
        userInfo.phone = d.phone || '';
        profileForm.realName = d.realName;
        profileHint.value = '已保存';
        profileEditing.value = false;
        showToast('名称已更新');
      } catch (e) { showToast(e.message || '保存失败', 'error'); }
      finally { profileSaving.value = false; }
    }

    // 改自己的登录密码：先验旧密码，成功后后端让旧令牌失效
    async function changeMyPassword() {
      pwdError.value = '';
      const oldPassword = pwdForm.oldPassword || '';
      const newPassword = pwdForm.newPassword || '';
      if (!oldPassword) { pwdError.value = '请输入原密码'; return; }
      if (newPassword.length < 8 || newPassword.length > 20) { pwdError.value = '新密码长度需为 8-20 位'; return; }
      if (!/[a-zA-Z]/.test(newPassword) || !/[0-9]/.test(newPassword)) { pwdError.value = '新密码需同时包含字母和数字'; return; }
      if (newPassword !== pwdForm.confirmPassword) { pwdError.value = '两次输入的新密码不一致'; return; }
      if (newPassword === oldPassword) { pwdError.value = '新密码不能与原密码相同'; return; }
      pwdSaving.value = true;
      try {
        await request('/auth/password', { method: 'PUT', body: JSON.stringify({ oldPassword, newPassword }) });
        resetPwdForm();
        pwdOpen.value = false;
        showToast('密码已修改，下次登录请用新密码');
      } catch (e) { pwdError.value = e.message || '修改失败'; }
      finally { pwdSaving.value = false; }
    }

    // 点下载 Windows 收银台：只是提示，真实下载走后台下载页链接
    function onDownloadClient() { showToast('开始下载 Windows 收银台安装包'); }
    // 点下载安卓收银台：只是提示，真实下载走后台下载页链接
    function onDownloadAndroid() { showToast('开始下载安卓收银台安装包'); }

    /** 只清业务缓存，登录 token 保留，不用重新登录 */
    function clearLocalCache() {
      try {
        Object.keys(localStorage).forEach((k) => {
          if (k !== 'retail_pos_token' && k !== 'retail_ui_theme' && k !== 'retail_ui_accent') localStorage.removeItem(k);
        });
        sessionStorage.clear();
        showToast('本地缓存已清理，登录状态保留');
      } catch (e) { showToast('清理失败：' + (e.message || '浏览器限制'), 'error'); }
    }

    /** 打印测试小票：验证小票机与 80mm 纸宽 */
    function printTestReceipt() {
      const now = new Date();
      const p = (n) => String(n).padStart(2, '0');
      const ts = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}:${p(now.getMinutes())}:${p(now.getSeconds())}`;
      const dash = '<div style="border-top:1px dashed #333;margin:6px 0"></div>';
      const row = (a, b, c) => `<div style="display:flex"><span style="flex:1">${a}</span><span style="width:44px;text-align:right">${b}</span><span style="width:70px;text-align:right">${c}</span></div>`;
      openPrintWindow('打印测试小票', `
        <div style="width:100%;font-family:Consolas,'Microsoft YaHei',monospace;font-size:12px;line-height:1.75;color:#000">
          <div style="text-align:center;font-size:15px;font-weight:700">${printEsc(userInfo.storeName || '零售系统')}</div>
          <div style="text-align:center;font-size:11px">打印测试小票 / TEST RECEIPT</div>
          ${dash}
          <div>时间：${ts}</div>
          <div>操作员：${printEsc(userInfo.realName || userInfo.username || '-')}</div>
          <div>终端：后台打印测试</div>
          ${dash}
          ${row('测试商品 A', 'x2', '￥20.00')}
          ${row('测试商品 B', 'x1', '￥5.50')}
          ${dash}
          <div style="display:flex;font-weight:700"><span style="flex:1">合计</span><span style="width:114px;text-align:right">￥25.50</span></div>
          <div style="display:flex"><span style="flex:1">实收</span><span style="width:114px;text-align:right">￥30.00</span></div>
          <div style="display:flex"><span style="flex:1">找零</span><span style="width:114px;text-align:right">￥4.50</span></div>
          ${dash}
          <div style="text-align:center">打印正常，纸宽 80mm 一屏内</div>
          <div style="text-align:center;font-size:11px;letter-spacing:1px">1234567890123</div>
        </div>`, true);
    }

    // 个人中心里退出登录，二次确认后调 doLogout
    function logoutFromProfile() {
      closeProfile();
      uiConfirm('确定退出登录吗？退出后需要重新输入账号密码。', { title: '退出登录', confirmText: '退出登录', cancelText: '取消' })
        .then((ok) => { if (ok) doLogout('manual'); });
    }

    /**
     * 登录后落地页：默认仪表盘；
     * 支持 ?page=xxx 深链（便于从别处直接打开某个功能页、也方便演示与排查）。
     */
    // 按链接参数决定进哪个页面：独立收银页 /pos 默认落在收银台
    function openInitialPage() {
      const qs = new URLSearchParams(location.search);
      const want = qs.get('page');
      // 独立收银页 /pos：没带 page 参数时就直接落在收银台，退出重登也停在这里
      if (!want && posStandalone.value) {
        if (can('pos:cashier')) { go('pos'); return; }
        showToast('账号没有「收银界面」权限，请联系店长授权', 'error');
        return;
      }
      // 收银台已从侧栏移走（不在 PAGE_TITLES 里），深链单独放行
      const known = want === 'pos' || !!PAGE_TITLES[want];
      const needPerm = want === 'pos' ? 'pos:cashier' : PAGE_PERMS[want];
      if (want && known && (!needPerm || can(needPerm))) {
        // 独立收银窗口：只允许总部账号按地址里的 store 指定门店，门店账号忽略该参数
        if (want === 'pos' && userInfo.isHeadquarters) {
          const sid = Number(qs.get('store') || 0);
          if (sid > 0 && currentStoreOptions.value.some((s) => Number(s.id) === sid)) posStoreId.value = sid;
        }
        go(want);
        return;
      }
      // 刷新页面（同一浏览器标签）后回到刷新前那一页，页内子标签也保持原样
      let last = '';
      try { last = sessionStorage.getItem(LAST_PAGE_KEY) || ''; } catch (e) { last = ''; }
      if (last && last !== 'dashboard' && PAGE_TITLES[last] && (!PAGE_PERMS[last] || can(PAGE_PERMS[last]))) {
        bootRestoring = true;
        try { go(last); } finally { bootRestoring = false; }
        return;
      }
      // 后台是业务系统，登录后统一落地首页经营看板；收银台是收银端 exe 的事，
      // 后台的「收银界面」只作为备用入口，不再默认打开
      go('dashboard');
    }

    // ---------- 页面加载分发 ----------
    function loadPage(p) {
      if (p === 'dashboard') loadDashboard();
      else if (p === 'pos') { loadPos(); loadPosTicketTpls(); }
      else if (p === 'orders') initOrdersPage();
      else if (p === 'refunds') loadRefunds();
      else if (p === 'promotion') { loadPromotionModes(); loadPromotions(1); }
      else if (p === 'products') { loadArchiveOptions().then(loadSideData); loadProducts(); loadColSetting(); if (!initCfg.value) loadInitSetting(); }
      else if (p === 'productSettings') loadProductSettings();
      else if (p === 'initSetting') loadInitSetting();
      else if (p === 'productStatusSetting') { loadStatusSetting(); loadStatusPending(1); }
      else if (p === 'processOrders') { loadWarehouseOptions(); loadProcessOrders(); }
      else if (p === 'categories') { loadCategoryTree(); if (!initCfg.value) loadInitSetting(); }
      else if (p === 'stores') loadStores();
      else if (p === 'warehouses') { loadWarehouses(); loadWarehouseMeta(); }
      else if (p === 'paymentMethods') loadPaymentMethods();
      else if (p === 'posManagement') loadPosManagement();
      else if (p === 'brands') loadBrands();
      else if (p === 'bizScopes') { loadBizScopeOptions(); loadBizScopes(); }
      else if (p === 'units') loadUnits();
      else if (p === 'members') { loadMembers(); if (!mcRows.value.length) loadMemberCategories(); }
      else if (p === 'memberRecharge') { loadMrRules(); loadMrRecords(); }
      else if (p === 'productTransfers') {
        if (!suppliers.value.length) loadSuppliers();
        // 从供应商「经营方式核验」跳过来：默认筛出这家供应商的商品，并直接开新增单
        let sid = 0, sname = '';
        try {
          sid = Number(sessionStorage.getItem('retail_tsf_from_supplier') || 0);
          sname = sessionStorage.getItem('retail_tsf_from_supplier_name') || '';
          sessionStorage.removeItem('retail_tsf_from_supplier');
          sessionStorage.removeItem('retail_tsf_from_supplier_name');
        } catch (e) { /* 忽略 */ }
        if (sid) { tsfPickSupplierId.value = sid; tsfPickSupplierName.value = sname; }
        loadTsfRows();
        // 没勾商品前「原供应商」就能显示出来（从核验带过来的那家）
        if (sid) showTsfModal(null).then(() => { tsfFromLabel.value = sname || ''; });
      }
      else if (p === 'giftCards') loadGiftCards();
      else if (p === 'memberCategories') loadMemberCategories();
      else if (p === 'timesCardTemplates') { loadTcTemplates(); loadTcConfigs(); loadMcStores(); }
      else if (p === 'timesCards') { loadTcCards(); loadTcConfigs(); loadMcStores(); }
      else if (p === 'memberSettings') loadMemberSettings();
    else if (p === 'coupons') loadCoupons();
      else if (p === 'points') { loadPointRules(); loadDeductRules(); }
      else if (p === 'suppliers') { loadSuppliers(); loadSupplierPage(); }
      else if (p === 'purchaseOrders') loadPurchaseOrders();
      else if (p === 'purchaseReceive') loadPurchaseReceive();
      else if (p === 'purchaseReturns') loadPurchaseReturns();
      else if (p === 'inventory') { invModeInit(); loadArchiveOptions(); loadWarehouseOptions(); }
      else if (p === 'stockQuery') loadStockQueryPage();
      else if (p === 'stockFlows') { loadStockFlows(); loadArchiveOptions(); loadWarehouseOptions(); }
      else if (p === 'stockAlerts') { loadStockAlerts(); loadArchiveOptions(); loadWarehouseOptions(); }
      else if (p === 'stockChecks') { loadCkMeta(); loadStockChecks(); }
      else if (p === 'stockCheckDiff') { loadCkMeta().then(() => loadCheckDiffPage()); }
      else if (p === 'stockQuickCheck') { loadCkMeta(); reloadQuickCheck(); }
      else if (p === 'otherIn') { loadOtherStocks(5); loadWarehouseOptions(); }
      else if (p === 'otherOut') { loadOtherStocks(6); loadWarehouseOptions(); }
      else if (p === 'inventorySummary') { loadInventorySummary(); loadArchiveOptions(); }
      else if (p === 'distributionRequests') { loadRequests(); loadWarehouseOptions(); loadReqHoliday(); }
      else if (p === 'holidays') loadHolidays();
      else if (p === 'distributions') { loadDistributions(); loadWarehouseOptions(); }
      else if (p === 'transfers') { loadTransfers(); loadWarehouseOptions(); }
      else if (p === 'distributionDiffs') loadDiffList();
      else if (p === 'supplierStatements') loadStatements(1);
      else if (p === 'storeStatements') loadStatements(2);
      else if (p === 'settleLedger') { loadSettleLedger(); loadWarehouseOptions(); }
      else if (p === 'users') { loadUsers(1); loadRoles(); loadPermTree(); loadLogs(1); }
      else if (p === 'printTemplates') loadPrintTemplates();
      else if (p === 'receiptTemplates') { loadReceiptTemplates(); loadQrConfig(); loadStoreConfig(); }
      else if (p === 'receiptReviews') loadReceiptReviews(1);
      else if (p === 'prizeRecords') { loadPrizeRecords(1); loadPrizeSummary(); }
      else if (p === 'staffDeductions') loadStaffDeductions(1);
      else if (p === 'settingsCenter') loadConfigCenter();
      else if (p === 'customField') loadCustomFields();
      else if (p === 'softwareDownload') loadSoftwareCenter();
      else if (p === 'financeCenter') loadFinanceCenter();
 else if (p === 'storeDeposits') { scInitStores(); loadDeposits(1); }
 else if (p === 'storeCashBills') { scInitStores(); loadBills(1); }
 else if (p === 'storeReconcile') { scInitStores(); loadReconcile(); }
      else if (p === 'docFlow') initDocFlow();
      // 1.33.0：离线单队列（断网单有没有补进来、失败原因、强制同步）
      else if (p === 'offlineQueue') initOfflineQueue();
      else if (p === 'upgradeCenter') initUpgradeCenter();
      // 1.42.0：开放接口（第三方应用登记 + 调用日志）
      else if (p === 'openApi') initOpenApi();
      else if (p === 'logCenter') initLogCenter();
      else if (p === 'cashierLog') initCashierLog();
      else if (p === 'payPending') initPayPending();
      else if (p === 'taimiLog') initTaimiLog();
      else if (p === 'salesSummary') loadSalesSummary();
      else if (p === 'priceChange') loadPriceChanges(1);
      else if (p === 'salesAnalysis') loadSalesAnalysis();
      else if (p === 'memberAnalysis') loadMemberAnalysis();
      else if (p === 'inventoryMonthly') loadInventoryMonthly();
      else if (p === 'shiftList') { loadShiftCashiers(); loadShift(); }
      else if (p === 'reportCenter') loadReportCenter();
      else if (p === 'wholesaleCustomers') { loadWlLevels(); loadWlCustomers(); }
      else if (p === 'wholesaleLevels') loadWlLevels();
      else if (p === 'wholesaleOrders') { loadWlLevels(); loadWlCustomers(); loadWlOrders(); }
      else if (p === 'wholesaleShipping') loadWlShipping();
      else if (p === 'wholesaleReturns') loadWlReturns();
      else if (p === 'wholesaleCredit') loadWcList();   // 客户赊账（1.34.0）
    }

    // ---------- 锁屏状态 ----------
    // 临时离开超过这么多分钟没解锁，就升级成「必须重新登录」（人真走了，安全门槛要提高）
    const LOCK_TEMP_MIN = 5;
    const lockState = reactive({
      on: false,          // 是否正在锁屏
      mode: '',           // manual / idle / expired
      at: 0,              // 锁屏时刻（毫秒）
      now: 0,             // 每秒钟刷新的当前时刻，用来算「已锁多久 / 还能直接解锁吗」
      user: { id: 0, username: '', name: '', role: '', store: '' },
      password: '',
      showPwd: false,
      busy: false,
      err: '',
      notice: '',         // 进锁屏时的说明（会话过期原因等）
      relogin: false,     // true = 必须重新登录（过期，或临时离开超时）
    });
    let lockClock = null;
    let lockFocusDone = false;
    // 已锁时长（分钟，向上取整用得着时就向下算，这里给展示用）
    const lockIdleMin = computed(() => Math.max(0, Math.floor((lockState.now - lockState.at) / 60000)));
    // 还能不能直接解锁的剩余时间文案：超过阈值就变成「需重新登录」
    const lockHoldText = computed(() => {
      if (!lockState.on) return '';
      if (lockState.relogin) return '需重新登录';
      const left = LOCK_TEMP_MIN * 60 - Math.floor((lockState.now - lockState.at) / 1000);
      if (left <= 0) return '需重新登录';
      return left > 60 ? `还可直接解锁 · 剩 ${Math.ceil(left / 60)} 分钟` : `还可直接解锁 · 剩 ${left} 秒`;
    });
    // 右上角小标签：锁屏时刻 + 已锁多久
    const lockStampText = computed(() => {
      if (!lockState.at) return '';
      const d = new Date(lockState.at);
      const p = (n) => String(n).padStart(2, '0');
      const hhmm = `${p(d.getHours())}:${p(d.getMinutes())}`;
      return lockIdleMin.value > 0 ? `${hhmm} · 已锁 ${lockIdleMin.value} 分钟` : `${hhmm} · 刚锁`;
    });
    // 锁屏卡片标题与说明：三种来源三套文案，别让人以为是同一个原因
    const lockTitle = computed(() => {
      if (lockState.relogin) return lockState.mode === 'idle' ? '离开太久，请重新登录' : '登录已过期，请重新登录';
      return lockState.mode === 'manual' ? '已临时离开' : '已自动锁屏';
    });
    const lockSubText = computed(() => {
      const who = [lockState.user.name, lockState.user.store, lockState.user.role].filter(Boolean).join(' · ');
      if (lockState.relogin) return '为了不让别人看到后台数据，页面已自动遮住。重新登录后回到刚才那一页，已填好的内容不会丢。';
      return `${who || '当前账号'} 锁定了这台电脑；回来输密码就能接着干，单据和页面都在这儿等你。`;
    });
    // 留痕接口：锁屏是「辅助记录」，网络不通也不能拦住锁屏本身，所以自成一套、失败就算了
    function lockAuthPost(path, body) {
      if (!token.value) return;
      try {
        fetch(API + path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Client': 'web-admin', Authorization: 'Bearer ' + token.value },
          body: JSON.stringify(body || {}),
          keepalive: true,
        }).catch(() => {});
      } catch (e) { /* 忽略 */ }
    }
    // 会话失效统一入口：已登录就锁屏要求重登，未登录才回登录页（供 02 的 request 调用）
    function sessionExpired(msg) {
      if (loggedIn.value) { lockScreen('expired', msg); return; }
      doLogout('expired');
    }
    /**
     * 进入锁屏。
     * @param mode 'manual' 本人点临时离开 / 'idle' 空闲自动 / 'expired' 会话过期必须重登
     * @param msg  可选说明，显示在卡片顶部（会话过期原因等）
     */
    function lockScreen(mode, msg) {
      if (!loggedIn.value) return;
      const why = mode === 'expired' ? 'expired' : (mode === 'idle' ? 'idle' : 'manual');
      // 已经锁着时，只有「过期」能升级，其余重复触发直接忽略，避免层层叠
      if (lockState.on) {
        // 坑（1.51.2）：原来「过期」会重跑一遍下面的初始化，把收银员/管理员刚敲进去的密码
        // 清成空串。会话过期那一下往往连着来好几次（后台残留请求 401、令牌到期兜底检查），
        // 人每输一次就被清一次，点「解锁」收到空密码，只回一句「请输入登录密码」——
        // 于是反复重输都进不去。这里只升级模式与提示，password / err / user / at 一律不碰。
        if (why !== 'expired') return;
        lockState.relogin = true;
        const _n2 = String(msg || '');
        if (_n2 && _n2 !== '登录已过期，请重新登录') lockState.notice = _n2;
        return;
      }
      lockState.on = true;
      lockState.mode = why;
      lockState.at = Date.now();
      lockState.now = lockState.at;
      lockState.password = '';
      lockState.showPwd = false;
      lockState.busy = false;
      lockState.err = '';
      const _notice = String(msg || '');
      lockState.notice = (_notice === '登录已过期，请重新登录') ? '' : _notice;
      lockState.relogin = why === 'expired';
      lockState.user = {
        id: Number(userInfo.userId || 0),
        username: userInfo.username || '',
        name: userInfo.realName || userInfo.username || '',
        role: userRoleText.value || '',
        store: userInfo.storeName || '',
      };
      lockFocusDone = false;
      // 锁屏期间停掉空闲监控，否则会自己再锁一次；同时每秒刷新一个「现在」，用来算剩余时间
      stopIdleWatch();
      if (lockClock) clearInterval(lockClock);
      lockClock = setInterval(() => {
        lockState.now = Date.now();
        // 临时离开超时：不清令牌，只把入口切成「必须重新登录」，人回来一看就知道要重登
        if (!lockState.relogin && (lockState.now - lockState.at) / 1000 >= LOCK_TEMP_MIN * 60) {
          lockState.relogin = true;
          lockState.notice = `离开超过 ${LOCK_TEMP_MIN} 分钟，请输入密码重新登录`;
        }
      }, 1000);
      // 只给手动锁与空闲锁留痕；过期锁屏的令牌已经废了，写了也会被拦
      if (why !== 'expired') lockAuthPost('/auth/lock', { reason: why === 'idle' ? 'idle' : 'manual' });
      // 密码框自动聚焦：锁屏后直接输密码回车就能开，不用再点一下
      nextTick(() => {
        const el = document.getElementById('lockPwdInput');
        if (el && !lockFocusDone) { lockFocusDone = true; el.focus(); }
      });
    }
    // 退出锁屏：清状态、重启空闲计时；msg 有值就弹一条轻提示
    function closeLock(msg) {
      lockState.on = false;
      lockState.password = '';
      lockState.err = '';
      lockState.notice = '';
      lockState.relogin = false;
      if (lockClock) { clearInterval(lockClock); lockClock = null; }
      startIdleWatch();
      if (msg) showToast(msg, 'success');
    }
    // 会话被彻底结束（主动退出 / 换人）时把锁屏状态一起清掉，避免登录页上还压着一层遮罩
    function resetLock() {
      lockState.on = false;
      lockState.busy = false;
      lockState.password = '';
      lockState.err = '';
      lockState.notice = '';
      lockState.relogin = false;
      if (lockClock) { clearInterval(lockClock); lockClock = null; }
    }
    // 密码框聚焦（锁屏刚出现、或空密码被退回时都走这里）
    function lockFocusPwd() {
      nextTick(() => {
        const el = document.getElementById('lockPwdInput');
        if (el) { try { el.focus(); } catch (e) { /* 老内核忽略 */ } }
      });
    }
    /**
     * 锁屏解锁（卡片表单提交）。
     * 两种走法：
     *   · 会话还有效（临时离开 / 空闲锁）→ /auth/unlock 只校验本人密码，不换令牌；
     *   · 必须重登录（会话过期 / 临时离开超时）→ 走 /auth/login 拿新令牌，
     *     同账号原地恢复，换账号整页重载。
     */
    async function unlockScreen() {
      if (lockState.busy) return;
      // 坑（1.53.2）：手机浏览器（安卓 Chrome / 微信内置）会接管密码框做凭据填充，
      // 有时把刚敲进去的值刷回空串 —— 于是提交时 lockState.password 是空，
      // 界面看着像"输完自己清空"，然后只回一句「请输入登录密码」，怎么输都进不去。
      // 这里以输入框里的真实值为准兜底一次，再判空。
      const pwdEl = document.getElementById('lockPwdInput');
      const pwdDom = pwdEl && typeof pwdEl.value === 'string' ? pwdEl.value : '';
      if (pwdDom && pwdDom !== lockState.password) lockState.password = pwdDom;
      const pwd = String(lockState.password || '');
      // 空密码提示后把焦点送回输入框：手/鼠标点到「解锁」时输入框会失焦，回焦才能直接接着敲
      if (!pwd) { lockState.err = '请输入登录密码'; lockFocusPwd(); return; }
      lockState.busy = true;
      lockState.err = '';
      try {
        if (lockState.relogin) { await lockRelogin(pwd); return; }
        const res = await fetch(API + '/auth/unlock', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Client': 'web-admin', Authorization: 'Bearer ' + token.value },
          body: JSON.stringify({ password: pwd }),
        });
        const data = await res.json().catch(() => null);
        if (!data) { lockState.err = '服务器没有响应，请稍后再试'; return; }
        if (data.code === 0) { closeLock('已解锁，继续刚才的操作'); return; }
        // 令牌过期/被作废：这条路的令牌已经不能用了，切成必须重新登录。
        // 1.36.5：手里这串密码就是本人刚敲的，直接拿去走登录，别让用户再点第二次
        // （旧版在这里只提示「请重新登录」，用户要点两遍登录才进得去）。
        if (data.code === 401 || data.code === 2001) {
          lockState.relogin = true;
          lockState.notice = '会话已过期，请重新登录';
          lockState.err = '';
          try {
            await lockRelogin(pwd);
          } catch (e) {
            lockState.err = '连不上服务器，请检查网络后再试';
          }
          return;
        }
        lockState.err = data.message || '解锁失败';
      } catch (e) {
        lockState.err = '连不上服务器，请检查网络后再试';
      } finally {
        lockState.busy = false;
      }
    }
    /**
     * 锁屏里重新登录（会话过期 / 临时离开超时）。
     * confirm 传 true：人就在同一台机器前，别处登录提示在最初登录时已经提示过一次，
     * 这里再拦一次只会让人以为锁死了、反而去重启服务。
     */
    async function lockRelogin(password) {
      const body = { username: lockState.user.username, password, confirm: true };
      const res = await fetch(API + '/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Client': 'web-admin' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if (!data || data.code !== 0) {
        lockState.err = (data && data.message) || '账号或密码不正确';
        return;
      }
      const d = data.data || {};
      if (!d.token) { lockState.err = '登录返回异常，请再到登录页试一次'; return; }
      token.value = d.token;
      saveToken(d.token);
      // 换了人：权限、可见门店、列表数据全都不一样，绝不能沿用上一个人的页面与草稿 → 整页重载
      if (Number(d.userId) !== Number(lockState.user.id)) {
        location.reload();
        return;
      }
      Object.assign(userInfo, d);
      closeLock('已重新登录，继续刚才的操作');
    }
    // 换人登录：结算本次会话后回登录页（原会话立即失效，日志中心留痕）
    function lockSwitchUser() {
      resetLock();
      doLogout('manual');
      loginNotice.value = '已锁定并退出当前账号，请用你的账号登录';
    }
    // 锁屏里点「退出」：和换人一样，只是文案不同（不宣称「已锁定」）
    function lockLogout() {
      resetLock();
      doLogout('manual');
      loginNotice.value = '你已退出登录，需要重新输入账号密码';
    }
    // 临时离开快捷键：Ctrl+Shift+L（Mac 上 Cmd+Shift+L），与浏览器自带快捷键不冲突
    function onLockShortcut(e) {
      const key = String(e.key || '').toLowerCase();
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && key === 'l') {
        if (!loggedIn.value) return;
        e.preventDefault();
        if (!lockState.on) lockScreen('manual');
      }
    }
    if (typeof window !== 'undefined') window.addEventListener('keydown', onLockShortcut);
    onUnmounted(() => {
      if (typeof window !== 'undefined') window.removeEventListener('keydown', onLockShortcut);
      if (lockClock) { clearInterval(lockClock); lockClock = null; }
    });
