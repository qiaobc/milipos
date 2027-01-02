/* ===== 拆分片段：02-login-theme-store.js =====
   本段：登录态、白天夜间与主题色、权限判断、门店上下文、品牌名与商户名、通用格式化（金额/时间/数字）、首页数据遮罩
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 登录态 ----------
    // 1.27.0：后台令牌只放当前标签页（sessionStorage），不再落到 localStorage。
    // 以前存在 localStorage，手机浏览器从历史记录点开、或者新开一个标签页，旧令牌会被直接带进来，
    // 于是「不弹账号密码就进后台」、日志中心也留不下这次登录。现在换标签页 / 重开浏览器都要重新登录。
    const TK = 'retail_pos_token';
    function readToken() {
      try {
        const s = sessionStorage.getItem(TK);
        if (s) return s;
        // 老版本留在 localStorage 的令牌一律清掉，逼一次重新输入账号密码（不静默续用）
        if (localStorage.getItem(TK) || localStorage.getItem('jsh_token')) {
          localStorage.removeItem(TK); localStorage.removeItem('jsh_token');
        }
        return '';
      } catch (e) { return ''; }
    }
    // 存后台令牌：优先 sessionStorage，顺手清掉老版本留在 localStorage 的同名令牌
    function saveToken(v) {
      try {
        if (v) sessionStorage.setItem(TK, v); else sessionStorage.removeItem(TK);
        localStorage.removeItem(TK); localStorage.removeItem('jsh_token');
      } catch (e) { /* 存不上不影响本次使用 */ }
    }
    const token = ref(readToken());
    const loggedIn = ref(false);
    const userInfo = reactive({});
    const loginForm = reactive({ username: '', password: '' });
    const loginLoading = ref(false);
    const loginError = ref('');
    // 登录页顶部提示（1.24.0）：会话过期 / 主动退出 / 被改密作废时说明原因，
    // 不让操作员点开历史记录后被静悄悄丢回登录页还不知道为什么
    const loginNotice = ref('');

    // ---------- 登录页公告位（1.53.4 改成读设置） ----------
    // 以前这段致辞写死在这里，元旦换春节版、或者节日过完要撤掉，都得改代码 + 发版 +
    // 客户逐台点升级。现在内容放在「设置中心 → 系统设置 → 基础设置 → 登录页公告」，
    // 登录页打开时向 /auth/login-notice 读一次：标题为空就不显示整块公告。
    // paras 是一段一段的正文（后端正文按空行分段），模板里 v-for 出来；sign 单独右对齐落款。
    const loginAnno = ref(null);
    // 展开状态：false = 摘要（150px 高，登录框和公告都在第一屏内），true = 展开看全文（240px，超出靠页面滚动）
    const loginAnnoOpen = ref(false);
    /** 拉登录页公告：失败就当没有公告，绝不让登录页因为一个公告接口打不开 */
    async function loadLoginNotice() {
      try {
        const res = await fetch(API + '/auth/login-notice', { headers: { 'Content-Type': 'application/json' } });
        const json = await res.json();
        const d = json && json.data;
        if (!d || !d.enabled || !d.title) { loginAnno.value = null; return; }
        // 空行分段：运营在设置里用空行隔开就是一段，单换行并进上一段，避免把一句话拆散
        const paras = String(d.text || '')
          .split(/\n\s*\n/)
          .map((s) => s.replace(/\s*\n\s*/g, ' ').trim())
          .filter(Boolean);
        loginAnno.value = {
          title: d.title,
          paras,
          sign: d.sign || '',
        };
      } catch (e) {
        loginAnno.value = null;
      }
    }

    // ---------- 外观：白天 / 夜间模式 + 主题色（马卡龙色系） ----------
    const readUiTheme = () => (typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
    const readUiAccent = () => {
      const a = (typeof document !== 'undefined' && document.documentElement.getAttribute('data-accent')) || 'mint';
      return THEME_ACCENTS.some((x) => x.key === a) ? a : 'mint';
    };
    const uiTheme = ref(readUiTheme());
    const uiAccent = ref(readUiAccent());
    const themePanelOpen = ref(false);
    // 把主题与主色写到 <html> 的 data 属性上，persist 为真才落本地存储
    function applyUiTheme(persist) {
      if (typeof document === 'undefined') return;
      const root = document.documentElement;
      root.setAttribute('data-theme', uiTheme.value);
      root.setAttribute('data-accent', uiAccent.value);
      root.style.colorScheme = uiTheme.value === 'dark' ? 'dark' : 'light';
      const acc = THEME_ACCENTS.find((x) => x.key === uiAccent.value);
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta && acc) meta.setAttribute('content', acc.color);
      if (persist) {
        try {
          localStorage.setItem('retail_ui_theme', uiTheme.value);
          localStorage.setItem('retail_ui_accent', uiAccent.value);
        } catch (e) { /* 隐私模式下忽略 */ }
      }
    }
    // 切深色/浅色主题，只认 light 与 dark 两个值
    function setUiTheme(t) { uiTheme.value = t === 'dark' ? 'dark' : 'light'; applyUiTheme(true); }
    // 切主色：必须是预设色之一，改完立即生效并存档
    function setUiAccent(k) {
      if (!THEME_ACCENTS.some((x) => x.key === k)) return;
      uiAccent.value = k;
      applyUiTheme(true);
    }
    // 开合主题设置面板
    function toggleThemePanel() { themePanelOpen.value = !themePanelOpen.value; }
    // 收起主题面板（只是关闭，不改已保存的主题）
    function closeThemePanel() { themePanelOpen.value = false; }
    applyUiTheme(false);

    // ---------- 权限 ----------
    function can(code) {
      if (!code) return true;
      if (userInfo.isSuper) return true;
      return (userInfo.permissions || []).includes(code);
    }
    // 多个权限码命中任意一个即算有权限，侧栏与按钮共用
    function canAny(codes) { return (codes || []).some((c) => can(c)); }
    // 侧边栏：只显示当前角色有权限的菜单项（超级管理员全部可见）
    const visibleMenu = computed(() => MENU_GROUPS
      .map((g) => ({ ...g, items: g.items.filter((i) => !i.hidden && can(i.perm)) }))
      .filter((g) => g.items.length));
    const roleNames = computed(() => (userInfo.roles || []).map((r) => r.name).join(' / ') || '—');
    const limitText = computed(() => {
      const l = userInfo.limits || {};
      const d = l.maxDiscountRate >= 100 ? '不可打折'
        : (l.maxDiscountRate > 0 ? `最低 ${Number(l.maxDiscountRate) / 10} 折` : '不限折扣');
      const p = l.maxPriceChangeRate > 0 ? `改价 ±${l.maxPriceChangeRate}%` : '不可改价';
      return `${d} · ${p}`;
    });

    // ---------- 门店 ----------
    // 能操作哪些门店由账号权限决定，界面不提供任何切店入口。
    // 收银台只显示账号绑定的门店（只读）；总部账号没有绑定门店，不能收款。
    const currentStoreId = ref(0);
    // 收银台专用门店：进收银台前必须选一家（单选），收银开单、库存扣减、交班都按它。
    // 总部账号默认落在「总部 000」，门店账号默认落自己那家，但都可以改成别的门店。
    const posStoreId = ref(0);
    const currentStoreOptions = ref([]);
    const posPick = reactive({ open: false, list: [], id: 0, error: '' });
    // 独立收银窗口（?page=pos&win=1）：隐藏侧栏与顶栏，只留收银界面
    // 独立收银页 /pos：整页只有收银台，登录、退出重登都停在这个地址
    const posStandalone = ref(/^\/pos(\/|$)/.test(location.pathname));
    // 独立收银窗口：?win=1（弹窗）或 /pos 地址（独立收银页），都只留收银界面
    // ---------- 品牌名与商户名（V1.26.1）----------
    // 品牌名固定：软件叫「米粒零售管理系统」，版权归米粒，任何客户都不许改，界面上直接写死。
    // 商户名是客户自己的：初始化向导里填（之后可在设置中心改），用在小票抬头与页面标题前段。
    const BRAND_NAME = '米粒零售管理系统';
    const merchantName = ref('');
    // 应用商户名：落到界面和浏览器标题（品牌名不在这里改）
    function applyMerchantName(name) {
      merchantName.value = String(name || '').trim();
      refreshDocTitle();
    }
    const posWin = ref(new URLSearchParams(location.search).get('win') === '1' || posStandalone.value);
    // 标签页标题：有商户名就把商户名放前面，后面跟固定品牌名；没有商户名只显示品牌
    function refreshDocTitle() {
      try {
        const m = String(merchantName.value || '').trim();
        if (posWin.value) {
          // 收银窗口用产品名（与 Windows 客户端同一个名字）
          document.title = (m ? m + ' · ' : '') + '米粒掌柜收银台';
        } else {
          document.title = m ? m + ' · ' + BRAND_NAME : BRAND_NAME + ' · 管理后台';
        }
      } catch (e) { /* 标题设置失败可忽略 */ }
    }
    if (posWin.value) { try { document.body.classList.add('pos-window'); } catch (e) { /* 忽略 */ } }
    refreshDocTitle();
    // ---------- 收银台屏幕方向：竖屏 / 横屏 ----------
    // 管什么：手机竖着拿、一体机/平板横着放都能收银。竖屏排版是「商品区占主位 + 操作条改横排 + 购物车与结算压到下方」。
    // 关键点：点过工具栏按钮就记住本机选择（localStorage: mili_pos_vertical），没点过就跟着屏幕方向自动切。
    const POS_VERT_KEY = 'mili_pos_vertical';
    const posVerticalFixed = ref((() => {
      try {
        const v = localStorage.getItem(POS_VERT_KEY);
        return v === '1' ? true : (v === '0' ? false : null);
      } catch (e) { return null; }
    })());
    // 首次进入：手动选过按选择，没选过按当前窗口高宽比（高 > 宽 就是竖屏）
    const posVertical = ref(posVerticalFixed.value === null
      ? (window.innerHeight > window.innerWidth)
      : posVerticalFixed.value);
    // 没手动选过时，转屏或拖窗口大小自动跟随；手动选过就不再自动改，免得收银员被强行翻转
    function applyPosVerticalAuto() {
      if (posVerticalFixed.value !== null) return;
      posVertical.value = window.innerHeight > window.innerWidth;
    }
    // 工具栏按钮：横竖屏来回切，并把选择记到本机
    function togglePosVertical() {
      posVertical.value = !posVertical.value;
      posVerticalFixed.value = posVertical.value;
      // 切回横屏时把竖屏的购物车抽屉收起来，免得横屏还挂着一层遮罩
      if (!posVertical.value) posCartOpen.value = false;
      try { localStorage.setItem(POS_VERT_KEY, posVertical.value ? '1' : '0'); } catch (e) { /* 本机存储不可用时只丢记忆，本次排版照旧 */ }
    }
    // 竖屏的购物车抽屉：手机上一屏放不下「商品 + 购物车 + 结算」，商品占主位，
    // 购物车做成底部抽屉（默认收起，只留一条「件数 / 金额 / 明细 / 结算」常驻条），
    // 点「明细」上滑看清单和会员、改价、支付方式。参照手机收银的通用做法。
    const posCartOpen = ref(false);
    function togglePosCart() {
      posCartOpen.value = !posCartOpen.value;
    }
    try { window.addEventListener('resize', applyPosVerticalAuto); } catch (e) { /* 忽略 */ }
    try { window.addEventListener('orientationchange', applyPosVerticalAuto); } catch (e) { /* 忽略 */ }
    const posStoreName = computed(() => {
      const id = Number(posStoreId.value) || 0;
      if (!id) return '未选择门店';
      const hit = currentStoreOptions.value.find((s) => Number(s.id) === id);
      return hit ? hit.name : `门店${id}`;
    });
    // 按门店 ID 取门店名（商品档案库存列等地方用）
    function storeNameById(id) {
      const hit = currentStoreOptions.value.find((s) => Number(s.id) === Number(id));
      return hit ? hit.name : `门店${id}`;
    }
    // 取某商品在指定门店的库存（商品档案「库存门店」选具体门店时用）
    function storeQtyOf(p, storeId) {
      const hit = (p && p.stocks || []).find((s) => Number(s.storeId) === Number(storeId));
      return hit ? hit.qty : 0;
    }
    // 登录后确定门店：门店账号恒为自己那家；总部账号无门店（后台看全部，不能直接收银）
    async function resolveStore() {
      try {
        const list = await request('/stores/options');
        currentStoreOptions.value = list || [];
      } catch { currentStoreOptions.value = []; }
      currentStoreId.value = userInfo.storeId ? Number(userInfo.storeId) : 0;
      // 记住上次在个人中心选的门店（仅总部账号可全局切换）
      let savedStoreId = 0;
      try { savedStoreId = Number(localStorage.getItem('retail_store_id') || 0); } catch (e) { savedStoreId = 0; }
      if (userInfo.isHeadquarters && savedStoreId && currentStoreOptions.value.some((s) => Number(s.id) === savedStoreId)) {
        currentStoreId.value = savedStoreId;
      }
      userInfo.storeName = currentStoreId.value ? storeNameById(currentStoreId.value) : '总部';
      // 收银门店默认值：门店账号落自己家；总部账号落「总部 000」
      posStoreId.value = currentStoreId.value || (currentStoreOptions.value.find((s) => Number(s.type) === 1 || String(s.code) === '000')?.id ?? 0);
      localStorage.removeItem('retail_pos_store_id');
    }
    // 个人中心切换门店：记住选择并整页重载，商品、库存、订单、报表都按新门店取数
    function setStore(id) {
      const sid = Number(id) || 0;
      if (sid === Number(currentStoreId.value)) return;
      if (!userInfo.isHeadquarters) return;
      if (sid && !currentStoreOptions.value.some((s) => Number(s.id) === sid)) return;
      try { localStorage.setItem('retail_store_id', String(sid)); } catch (e) { /* 存不上也不影响本次切换 */ }
      currentStoreId.value = sid;
      userInfo.storeName = sid ? storeNameById(sid) : '总部';
      location.reload();
    }

    // ---------- 通用 ----------
    // 组件实例：closePageModals 要靠它反射 setupState，一次性收掉所有 *Modal 弹窗
    const _vmInst = getCurrentInstance();
    const page = ref('dashboard');
    const toast = ref('');
    const toastType = ref('success');
    let toastTimer = null;
    // 轻提示；type 先归一成 success / error 再套样式
    function showToast(msg, type = 'success') {
      // 类型归一：早期代码里传过 'ok' / 'warning' 这类，样式表只认 success / error，
      // 不归一就会出现白字白底（提示看不见）的情况
      const t = (type === 'ok' || type === 'info' || type === 'done') ? 'success'
        : ((type === 'warning' || type === 'warn') ? 'error' : type);
      // 1.36.0：锁屏遮罩盖着时不弹红色报错条。会话过期那一下会连发多个 401，
      // 每条都弹一次会把屏幕糊满，而原因（登录过期 / 空闲锁屏）已经写在锁屏卡片上。
      // try 包一层：showToast 可能在 03 片段执行前被调用，那时 lockState 还没初始化。
      if (t === 'error') {
        try { if (lockState && lockState.on) return; } catch (e) { /* 锁屏状态未就绪，照常提示 */ }
      }
      toast.value = msg; toastType.value = t;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => (toast.value = ''), 2600);
    }
    // 全局确认弹窗：替代浏览器原生 confirm（原生气泡框样式不统一且会被浏览器拦截）
    const confirmState = reactive({
      open: false, title: '请确认', message: '', confirmText: '确定', cancelText: '取消', resolver: null,
      // 需要二次输入密码的确认（回滚这类破坏性操作）：密码为空不让点，带 SQL 风险的还要勾选
      needPassword: false, password: '', sqlRisk: false, ackSql: false,
    });
    const confirmEnabled = computed(() => {
      if (confirmState.needPassword && !String(confirmState.password || '').trim()) return false;
      if (confirmState.sqlRisk && !confirmState.ackSql) return false;
      return true;
    });
    // 通用二次确认，返回 Promise；上一条还开着会先按取消收尾
    function uiConfirm(message, opts = {}) {
      return new Promise((resolve) => {
        if (confirmState.open && confirmState.resolver) { const prev = confirmState.resolver; confirmState.resolver = null; prev(false); }
        Object.assign(confirmState, {
          open: true, title: opts.title || '请确认', message: String(message == null ? '' : message),
          confirmText: opts.confirmText || '确定', cancelText: opts.cancelText || '取消', resolver: resolve,
          needPassword: !!opts.needPassword, password: '', sqlRisk: !!opts.sqlRisk, ackSql: false,
        });
      });
    }
    // 结束确认框：需要密码时返回 {ok,password,ackSql}，否则返回布尔
    function resolveConfirm(ok) {
      const r = confirmState.resolver;
      // 需要密码时返回对象（带输入的密码与 SQL 风险勾选），其余保持原来的布尔语义
      const payload = confirmState.needPassword
        ? { ok: !!ok, password: confirmState.password, ackSql: confirmState.ackSql }
        : !!ok;
      confirmState.open = false; confirmState.resolver = null;
      confirmState.password = ''; confirmState.ackSql = false; confirmState.needPassword = false; confirmState.sqlRisk = false;
      if (r) r(payload);
    }
    const pageTitle = computed(() => (page.value === 'reportCenter' ? rcName.value : (PAGE_TITLES[page.value] || merchantName.value || BRAND_NAME)));
    const isTodoPage = computed(() => page.value.startsWith('todo:'));
    const todoTitle = computed(() => page.value.replace('todo:', ''));
    const openGroups = reactive(MENU_GROUPS.reduce((m, g) => { m[g.key] = false; return m; }, {}));
    const sidebarCollapsed = ref(false);
    // 侧边栏底部的版本号：优先地址栏 ?v=；没带 ?v= 时回落到 app.js 自己被加载时的版本（照抄脚本标签，永不脱节）
    const appVersion = (() => {
      const fromUrl = (new URLSearchParams(location.search).get('v') || '').trim();
      if (fromUrl) return fromUrl.replace(/^v/i, '');
      const el = [...document.querySelectorAll('script[src*="app.js"]')].pop();
      const m = el && /[?&]v=([^&]+)/.exec(el.getAttribute('src') || '');
      return m ? decodeURIComponent(m[1]).replace(/^v/i, '') : '';
    })();
    // 版本号展示拆两段（2026-12-29）：缓存串是「产品版本.构建号」，如 1.44.14.20261229.14，
    // 一整串摆在侧栏太长，拆成「1.44.14」+「20261229.14」两行；缓存串本身一律不动，
    // 只影响给人看的地方，避免把 ?v= 的规则搅乱。
    const appVerParts = (appVersion || '').split('.');
    const appVerMain = appVerParts.length >= 5 ? appVerParts.slice(0, 3).join('.') : (appVersion || '');
    const appVerBuild = appVerParts.length >= 5 ? appVerParts.slice(3).join('.') : '';
    // 手机端：侧边栏改为抽屉式浮层，默认隐藏，点汉堡按钮滑出
    const mobileNavOpen = ref(false);
    function toggleSidebar() { sidebarCollapsed.value = !sidebarCollapsed.value; }
    // 手机端侧栏抽屉开合；打开时强制退出桌面的窄条状态
    function toggleMobileNav() {
      mobileNavOpen.value = !mobileNavOpen.value;
      // 抽屉里必须能看到子菜单，强制退出桌面端的“窄条”状态
      if (mobileNavOpen.value && sidebarCollapsed.value) sidebarCollapsed.value = false;
    }
    // 关闭手机端侧栏抽屉
    function closeMobileNav() { mobileNavOpen.value = false; }
    // 视口判断：手机/竖屏平板下侧栏走抽屉，宽屏回到常规布局
    const isMobile = ref(false);
    function syncViewport() {
      isMobile.value = typeof window !== 'undefined' && window.innerWidth <= 900;
      if (!isMobile.value) mobileNavOpen.value = false;
    }
    // 底部按钮：手机上关闭抽屉，桌面上收窄侧栏
    function onSidebarToggle() { if (isMobile.value) closeMobileNav(); else toggleSidebar(); }
    onMounted(() => {
      syncViewport();
      window.addEventListener('resize', syncViewport);
      // 登录页公告：内容在设置中心维护，页面打开时读一次
      loadLoginNotice();
    });
    // 一级菜单展开/收起：手机端就地展开，桌面端走右侧浮层
    function toggleGroup(key, ev) {
      // 手机端：抽屉里没有浮层的位置，仍就地展开
      if (isMobile.value) { openGroups[key] = !openGroups[key]; return; }
      // 桌面端：二级走右侧浮层。收起状态点图标也照样弹（图标本身就是入口）
      if (flyoutGroup.value === key) { closeFlyout(); return; }
      const group = MENU_GROUPS.find((g) => g.key === key);
      const el = ev && ev.currentTarget;
      const rect = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
      const sidebarEl = typeof document !== 'undefined' ? document.querySelector('.sidebar') : null;
      const left = sidebarEl ? sidebarEl.getBoundingClientRect().right + 6 : 232;
      let top = rect ? rect.top : 120;
      // 估算浮层高度，贴底时往上收，避免超出视口被切掉（报表中心 50 多项，必须封顶）
      const rows = (group && group.items) || [];
      const itemH = rows.filter((i) => !i.isGroup).length * 36 + rows.filter((i) => i.isGroup).length * 34;
      const maxH = (typeof window !== 'undefined' ? window.innerHeight : 800) * 0.78;
      const estH = Math.min(44 + itemH, maxH);
      if (typeof window !== 'undefined' && top + estH > window.innerHeight - 12) {
        top = Math.max(12, window.innerHeight - 12 - estH);
      }
      flyoutStyle.value = { left: left + 'px', top: top + 'px' };
      flyoutGroup.value = key;
      openSubGroup.value = '';
      openGroups[key] = true;
    }
    const flyoutGroup = ref('');
    const flyoutStyle = ref({});
    // 浮层内当前展开的二级分组（一次只展开一个，避免又拉成一长条）
    const openSubGroup = ref('');
    function toggleSubGroup(name) {
      openSubGroup.value = openSubGroup.value === name ? '' : name;
    }
    const flyoutName = computed(() => {
      const g = MENU_GROUPS.find((x) => x.key === flyoutGroup.value);
      return g ? g.name : '';
    });
    /** 浮层里只列当前角色有权限、且没被收进设置中心的项 */
    const flyoutItems = computed(() => {
      const g = visibleMenu.value.find((x) => x.key === flyoutGroup.value);
      return g ? g.items : [];
    });
    // 不属于任何分组的直属项（如首页类入口）
    const flyoutLoose = computed(() => flyoutItems.value.filter((i) => !i.isGroup && !i.sub));
    // 分组列表：[{name, items}]
    const flyoutGroups = computed(() => {
      const out = [];
      flyoutItems.value.forEach((i) => {
        if (!i.isGroup) return;
        out.push({ name: i.name, items: flyoutItems.value.filter((x) => !x.isGroup && x.sub === i.name) });
      });
      return out;
    });
    const activeGroupItems = computed(() => {
      const grp = flyoutGroups.value.find((g) => g.name === openSubGroup.value);
      return grp ? grp.items : [];
    });
    // 收起二级菜单浮层
    function closeFlyout() { flyoutGroup.value = ''; openSubGroup.value = ''; }
    // 点浮层以外的地方关掉（点一级菜单本身由 toggleGroup 处理，不在这里抢）
    function onDocMouseDown(e) {
      if (!flyoutGroup.value) return;
      const t = e.target;
      if (t && t.closest && (t.closest('.nav-flyout') || t.closest('.nav-group-title'))) return;
      closeFlyout();
    }
    if (typeof document !== 'undefined') document.addEventListener('mousedown', onDocMouseDown);
    // ESC 关个人中心抽屉
    function onDocKeydown(e) {
      if (e.key === 'Escape' && rowSearch.open) { closeRowSearch(); return; }
      if (e.key === 'Escape' && confirmState.open) { resolveConfirm(false); return; }
      if (e.key === 'Escape' && profileOpen.value) closeProfile();
    }
    if (typeof document !== 'undefined') document.addEventListener('keydown', onDocKeydown);
    onUnmounted(() => {
      if (typeof document === 'undefined') return;
      document.removeEventListener('mousedown', onDocMouseDown);
      document.removeEventListener('keydown', onDocKeydown);
    });

    // ---------- 在途请求计数：列表空态「正在加载…」占位的数据源（1.54.16） ----------
    // 起因：接口慢的时候列表先渲染成「暂无商品 / 共 0 条」，用户第一反应是数据丢了
    // （供应商档案接口 1.3 秒那次就是这么被当成缺陷报上来的，实际是缺索引）。
    // 记法：key = 去掉查询串的接口路径，value = 这条路径当前在途的请求数。
    // 为什么不是一个全局布尔：升级页有 1.5 秒轮询、收银台有保活请求一直在跑，
    // 全局布尔会让「确实没有数据」的列表永远停在「正在加载…」上，比空态更误导。
    const pendingPaths = reactive({});
    /** 某接口（可传路径前缀）此刻是否还有请求在途；列表空态据此区分「加载中」与「确实没数据」 */
    function reqBusy(prefix) {
      const p = String(prefix || '/');
      for (const k in pendingPaths) {
        if (pendingPaths[k] > 0 && k.indexOf(p) === 0) return true;
      }
      return false;
    }
    // 统一 fetch 封装：带令牌、统一处理 401、错误抛成可读 message
    async function requestCore(path, options = {}) {
      // 发请求时用的是哪张令牌：响应回来时如果令牌已经换过（锁屏重新登录 / 滑动续期），
      // 这条 401 属于「旧令牌的残留请求」，绝不能再拿它去锁屏（1.51.2 的重复锁屏循环就是这么来的）
      const usedToken = token.value;
      const headers = {
        'Content-Type': 'application/json',
        // 后台网页标记：后端据此把「未登录」返回成真 HTTP 401（网关/监控可统计），
        // 收银台与手机端不带这个头，仍走 HTTP 200 + code 2001，行为不变
        'X-Client': 'web-admin',
        ...(token.value ? { Authorization: 'Bearer ' + token.value } : {}),
        ...(options.headers || {}),
      };
      // 总部用户需带上当前操作门店，后端据此归属订单与库存；
      // 收银台用「收银门店」posStoreId，其它页面仍用账号绑定门店（总部不带）。
      const posSid = page.value === 'pos' ? Number(posStoreId.value || 0) : 0;
      const sid = posSid || Number(currentStoreId.value || 0);
      if (sid) headers['X-Store-Id'] = String(sid);
      // 统一 30 秒超时：接口卡住时给明确提示，不让收银台一直转圈干等。
      // 1.36.9 老内核兜底：安卓收款机、Chromium<66 的旧 WebView 没有 AbortController，
      // 老代码直接 new 会抛 ReferenceError（登录能进但所有接口全废：首页全 0、
      // 个人中心安装包全显示“未放置”），所以改成能力探测：
      //   有 AbortController → 到点真中断；没有 → Promise.race 到点抛超时（只是不真取消请求）。
      const canAbort = typeof AbortController === 'function';
      const ctrl = canAbort ? new AbortController() : null;
      let timedOut = false;
      let timer = null;
      // 超时兜底：默认 30 秒还没响应就抛超时错误；有 AbortController 时顺手把请求掐掉。
      // 单个请求可传 options.timeoutMs 覆盖默认值（如会员列表 100 万行冷读首屏要 90 秒），
      // 不传仍是 30 秒，其余页面行为不变。
      const tmoMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 30000;
      const tmoSec = Math.round(tmoMs / 1000);
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          if (ctrl) ctrl.abort();
          reject(new Error('请求超时（' + tmoSec + ' 秒无响应），请检查网络或稍后重试'));
        }, tmoMs);
      });
      // 发请求：老内核绝不能带 signal（不认这个字段，也没有 AbortController 可造）
      const send = () => {
        const opt = { ...options, headers };
        // timeoutMs 只是本地超时开关，不塞给 fetch（fetch 不认识这个键）
        delete opt.timeoutMs;
        if (ctrl) opt.signal = ctrl.signal;
        return fetch(API + path, opt);
      };
      let res;
      try {
        const work = send();
        // 现代内核等着真中断；老内核靠 timeoutPromise 兜底
        res = canAbort ? await work : await Promise.race([work, timeoutPromise]);
        const method = String(options.method || 'GET').toUpperCase();
        // 502/504 多是服务端刚重启或瞬时超时：只重试读请求，写请求绝不重放（避免重复扣款/重复删除）
        if ((res.status === 502 || res.status === 504) && method === 'GET') {
          await new Promise((r) => setTimeout(r, 800));
          const work2 = send();
          res = canAbort ? await work2 : await Promise.race([work2, timeoutPromise]);
        }
      } catch (e) {
        // timedOut 是老内核兜底那条路，AbortError 是现代内核真中断那条路，提示语保持一致
        if (timedOut || (e && e.name === 'AbortError')) throw new Error('请求超时（' + tmoSec + ' 秒无响应），请检查网络或稍后重试');
        // 1.44.6：浏览器原生只会抛英文「Failed to fetch」，直接显示会让客户看不懂，
        // 这里换成能照着做的中文提示（后台没起来、网络断了都是这一条）
        if (e && (e.name === 'TypeError' || /Failed to fetch|NetworkError|Load failed|Network request failed/i.test(String(e.message || '')))) {
          throw new Error('连接不上后台服务：请检查网络，或确认后台服务是否在运行');
        }
        throw e;
      } finally {
        clearTimeout(timer);
      }
      // 后台会话滑动续期：服务端在令牌快到期时通过响应头下发新令牌，这里自动替换并落盘
      const freshToken = res.headers.get('X-Refresh-Token');
      if (freshToken) {
        token.value = freshToken;
        saveToken(freshToken);
      }
      // 网关/静态兜底会把错误页当 HTML 返回，直接 res.json() 只会抛出
      // 「Unexpected token '<'」这种看不懂的错；这里换成能直接照着排查的提示
      const ctype = String(res.headers.get('content-type') || '').toLowerCase();
      if (!ctype.includes('json')) {
        // 1.36.0：已登录时不再直接踢回登录页，先锁屏（页面与未提交的数据都还在），重登即回原处
        if (res.status === 401 || res.status === 403) {
          // 令牌已经换新：这是旧请求的残留 401，锁屏会把人刚解锁的界面又盖回去，直接作废这条
          if (usedToken && token.value && usedToken !== token.value) throw new Error('登录已刷新，这条请求作废，请再操作一次');
          sessionExpired('登录已过期，请重新登录'); throw new Error('登录已过期，请重新登录');
        }
        const hint = res.status === 502 || res.status === 504
          ? '后台服务暂时不可用（网关超时），请等几秒再试'
          : `接口 ${API + path} 返回了非预期内容（HTTP ${res.status}）`;
        throw new Error(hint + '，如持续出现请检查后台服务是否正常运行');
      }
      const data = await res.json();
      if (data.code === 0) return data.data;
      // 401/业务码 2001 都是「登录失效」：1.36.0 起已登录时改成锁屏要求就地重登，
      // 不再清令牌回登录页（正在填的单据会全丢）；只有本来就没登录才回登录页
      if (data.code === 401 || data.code === 2001) {
        // 同上：旧令牌的残留请求不能把刚解锁的界面重新锁上
        if (usedToken && token.value && usedToken !== token.value) throw new Error('登录已刷新，这条请求作废，请再操作一次');
        sessionExpired(res.headers.get('X-Session-End') === 'idle' ? '长时间没有操作，会话已结束，请重新登录' : '登录已过期，请重新登录');
        throw new Error('登录已过期，请重新登录');
      }
      throw new Error(data.message || '请求失败');
    }

    // 统一请求入口：只做在途计数，真正的收发仍由 requestCore 负责。
    // 计数一定在 finally 里回退，接口报错 / 超时 / 401 都不会把「正在加载…」永久挂在页面上。
    async function request(path, options = {}) {
      const pkey = String(path).split('?')[0];
      pendingPaths[pkey] = (pendingPaths[pkey] || 0) + 1;
      try {
        return await requestCore(path, options);
      } finally {
        const left = (pendingPaths[pkey] || 1) - 1;
        if (left > 0) pendingPaths[pkey] = left; else delete pendingPaths[pkey];
      }
    }

    // 金额显示：转两位小数字符串
    function money(v) { return Number(v || 0).toFixed(2); }

    // ---------- 首页数据遮罩：截图分享前点一下小眼睛，首页数字全部变 *** ----------
    const hideHome = ref(localStorage.getItem('retail_hide_home') === '1');
    function toggleHideHome() {
      hideHome.value = !hideHome.value;
      localStorage.setItem('retail_hide_home', hideHome.value ? '1' : '0');
    }
    // 金额 + 首页遮罩：遮罩开着就显示 ***
    function hmMoney(v) { return hideHome.value ? '***' : money(v); }
    // 数量类数字 + 首页遮罩；0 不遮，因为 0 本身不含经营信息
    function hmNum(v, max) {
      const n = Number(v || 0);
      // 0 本身不含经营信息，保持 0 更自然；有值才遮罩
      if (!n) return '0';
      if (hideHome.value) return '***';
      return max && n > max ? max + '+' : String(n);
    }
    /** 首页涨跌标签：显示为 ↑3.2% / ↓5.8pt，遮罩时整段变 *** */
    function hmDelta(pct, unit) {
      if (hideHome.value) return '***';
      const n = Number(pct || 0);
      const v = Math.abs(n);
      return (n >= 0 ? '↑' : '↓') + (Number.isInteger(v) ? v : v.toFixed(2)) + unit;
    }
    /** 首页名称打码：隐藏数据时指标名、商品名、渠道名一起遮掉，避免从名称反推是哪项数据 */
    function hmLabel(s) { return hideHome.value ? '••••' : (s == null ? '' : s); }
    /** 首页笔数：隐藏时连笔数一起遮 */
    function hmQty(v) { return hideHome.value ? '***' : Number(v || 0) + ' 笔'; }
    /**
     * 数量/重量统一格式化：最多 3 位小数，整数不带小数点（生鲜按斤两称重，数量不是整数）。
     * 1.37.0：原来 num3 与 money2 是两份一模一样的实现（只差一句 isFinite 兜底），
     * 现在合成 qty3 一份，num3 / money2 作为别名保留，调用点不用改也不会再漂。
     */
    function qty3(v) {
      const n = Number(v || 0);
      if (!Number.isFinite(n)) return '0';
      return Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
    }
    // 重量展示（毛重/皮重/净重）别名
    const num3 = qty3;
    // 数量展示（打印小票、库存流水）别名
    const money2 = qty3;

    // 后端时间串 → YYYY-MM-DD HH:mm:ss，非法值原样截断显示
    function fmtTime(s) {
  if (!s) return '-';
  const d = new Date(s);
  if (isNaN(d.getTime())) return String(s).replace('T', ' ').slice(0, 19);
  // 补零成两位（本函数内的小工具，供上面的时间格式化用）
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
    // 列表里把订单明细压成「商品×数量」的短文本
    function orderItems(o) { return (o.items || []).map(i => i.productName + '×' + i.qty).join('，') || '-'; }
    // 列表里用的短时间：今年的省略年份，其余一律 MM-DD HH:mm
    function fmtShortTime(s) {
      if (!s) return '-';
      const d = new Date(s);
      if (isNaN(d.getTime())) return String(s).replace('T', ' ').slice(5, 16);
      const p = (n) => String(n).padStart(2, '0');
      return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    }
    // 只显示时分秒：后端步骤时间是 ISO(UTC) 串，必须按本地时区换算，直接截取会差 8 小时
    function fmtClock(s) {
      if (!s) return '-';
      const d = new Date(s);
      if (isNaN(d.getTime())) return String(s).replace('T', ' ').slice(11, 19);
      const p = (n) => String(n).padStart(2, '0');
      return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    }
    // 收付方式 code → 显示名；后台自定义方式回落到档案下发的名称，不显示 code
    // 1.33.1：离线单里可能存着客户端上报的大写通道（CASH/BALANCE），这里大小写兜一次，
    //          免得表格里直接冒出个「CASH」跟别处的「现金」并存
    function channelName(key) {
      const k = String(key || '');
      const std = CHANNELS.find(c => c.key === k) || CHANNELS.find(c => c.key === k.toLowerCase());
      if (std) return std.name;
      // 后台自定义的收付款方式（美元、随行付…）名称从档案下发里取，不显示 code
      const custom = posPayChannels.value
        ? (posPayChannels.value.find(c => c.key === k) || posPayChannels.value.find(c => c.key === k.toLowerCase()))
        : null;
      return (custom && custom.name) || k || '现金';
    }
    // 出入库类型 value → 中文名
    function flowTypeName(type) { return FLOW_TYPES.find(t => t.value === type)?.text || '其他'; }
