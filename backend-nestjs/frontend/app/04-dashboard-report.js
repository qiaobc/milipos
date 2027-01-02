/* ===== 拆分片段：04-dashboard-report.js =====
   本段：决策分析入口、仪表盘、首页经营看板、付款方式饼图、首页提醒、报表分析（销售汇总/销售分析/会员分析/进销存月报）
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 决策分析 / 报表中心 ----------
    // 50 多张报表共用一个页面：后端给列定义 + 数据，这里只负责渲染与导出。
    const rcFlat = ANALYSIS_REPORTS.reduce((a, [g, list]) => a.concat(list.map(([key, name]) => ({ key, name, group: g }))), []);
    const rcGroups = ANALYSIS_REPORTS.map(([g, list]) => ({ group: g, items: list.map(([key, name]) => ({ key, name })) }));
    const rcKey = ref(rcFlat[0].key);
    const rcName = ref(rcFlat[0].name);
    const rcDesc = ref('');
    const rcCols = ref([]);
    const rcRows = ref([]);
    const rcTotals = ref([]);
    // 1.38.6：报表加载失败要单独留个状态。以前接口报错（会话过期 401 等）
    // 只弹一个一闪而过的 toast，表格保持空数组，页面就写「这个条件下没有数据」，
    // 看着像报表坏了、其实是没登录——这是「很多报表都没数据」的主要来源之一。
    const rcErr = ref('');
    const rcLoading = ref(false);
    const rcKeyword = ref('');
    const rcLimit = ref(200);
    const rcDays = ref(30);
    const rcUseDays = ref(false); // 异常报表用「天数」参数，普通报表用日期区间
    /**
     * 超储、断货这两张表完全靠商品档案里的阈值判定：库存上限、安全库存默认就是 0，
     * 客户没填的话表里天生理不出一行，看的人只会以为报表坏了。
     * 所以把「还差多少个品项没填、具体去哪填」直接写在报表页上，不用他自己去翻商品档案。
     * 判定依据是后端 totals 里回的「未设库存上限 / 未设安全库存」卡，口径与表格同源。
     */
    const RC_LIMIT_TIP = {
      abnOverStock: { label: '未设库存上限', field: '库存上限', where: '商品档案 → 编辑商品 → 扩展信息 → 库存预警' },
      abnOutOfStock: { label: '未设安全库存', field: '安全库存', where: '商品档案 → 编辑商品 → 扩展信息 → 库存预警' },
    };
    const rcLimitTip = computed(() => {
      const def = RC_LIMIT_TIP[rcKey.value];
      if (!def) return null;
      const card = (rcTotals.value || []).find((t) => t && t.label === def.label);
      const cnt = card ? Number(card.value || 0) : 0;
      if (!cnt) return null;                    // 都填了，不用提示
      const empty = !rcRows.value.length;
      return {
        cnt,
        empty,
        text: empty
          ? `这张表要先填「${def.field}」才会有内容：本店还有 ${cnt} 个品项没填。去「${def.where}」填好，再点「查询」。`
          : `还有 ${cnt} 个品项没填「${def.field}」，它们不会进这张表；要一起看就先去「${def.where}」补上。`,
      };
    });
    const rcDayKeys = ['abnSlowMoving', 'abnExpiring'];
    const pad2 = (x) => String(x).padStart(2, '0');
    // Date → YYYY-MM-DD，报表中心统一用它拼日期参数
    const dstr = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    // 取相对今天偏移 delta 天的日期串（-29 就是 30 天前）
    const dateAgo = (delta) => { const d = new Date(); d.setDate(d.getDate() + delta); return dstr(d); };
    const rcStart = ref(dateAgo(-29));
    const rcEnd = ref(dateAgo(0));
    /** 报表口径：总部未切店时是全部门店汇总 */
    const rcScopeText = ref('');
    /**
     * 1.36.8：这几张报表是「按天看」的，一进来就把区间收成今天，
     * 不再默认铺开一个月（每日毛利表、每日销售汇总这类看当天数字最常用）。
     */
    const RC_TODAY_KEYS = ['profitDaily'];
    /**
     * 用户是否自己动过日期（点快捷按钮、或手改日期框）。
     * 一旦动过就不再被「切报表自动改区间」覆盖，避免把用户选的区间偷偷改回去。
     */
    const rcUserPicked = ref(false);
    /**
     * 切报表时调整默认区间：
     * 1) 按天看的报表（每日毛利表）→ 区间收成今天；
     * 2) 从按天报表切到其他报表 → 如果还停在今天单日、且用户没手动改过，恢复近 30 天。
     *    原因：采购入库、批发、库存周转这类业务不是天天有，默认今天基本查不到东西，
     *    用户会以为「报表没数据」，这条是 1.39.0 补的。
     */
    function rcResetRangeFor(k) {
      const key = rcNormKey(k);
      const today = dateAgo(0);
      if (RC_TODAY_KEYS.indexOf(key) >= 0) {
        if (rcUserPicked.value) return;
        rcStart.value = today; rcEnd.value = today; rcUseDays.value = false;
        return;
      }
      if (!rcUserPicked.value && rcStart.value === today && rcEnd.value === today) {
        rcStart.value = dateAgo(-29); rcEnd.value = today; rcUseDays.value = false;
      }
    }
    /** 1.36.8：英文日期兜底——DATE 列老数据可能是 "Mon Dec 28 2026 …"，统一成 2026-12-28 */
    function cnDate(v) {
      if (v === null || v === undefined || v === '') return '-';
      const p = (x) => String(x).padStart(2, '0');
      if (v instanceof Date) return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
      const s = String(v);
      const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (m) return `${m[1]}-${m[2]}-${m[3]}`;
      const d = new Date(s);
      if (Number.isNaN(d.getTime())) return s;
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    }
    function rcQuick(days) {
      rcUserPicked.value = true; // 用户主动选了区间，之后切报表不再覆盖
      rcEnd.value = dateAgo(0);
      rcStart.value = dateAgo(-(days - 1));
      rcUseDays.value = false;
      loadReportCenter();
    }
    // 报表中心切到「本月」：本月 1 号到今天
    function rcMonth() {
      rcUserPicked.value = true; // 同上，手动选区间后不再被切报表覆盖
      const d = new Date();
      rcStart.value = dstr(new Date(d.getFullYear(), d.getMonth(), 1));
      rcEnd.value = dstr(d);
      rcUseDays.value = false;
      loadReportCenter();
    }
    /** 报表下拉：选项值是 'rc:<key>'，切页前统一剥掉前缀，避免拼成 rc:rc:<key>（后端会报「报表不存在」） */
    function switchReport(key) {
      if (!key) return;
      let k = String(key);
      while (k.startsWith('rc:')) k = k.slice(3);
      if (!k) return;
      go('rc:' + k);
    }
    /** 报表 key 归一：任何入口带进来的 'rc:' 前缀都在这里去掉 */
    function rcNormKey(v) {
      let k = String(v == null ? '' : v);
      while (k.startsWith('rc:')) k = k.slice(3);
      return k;
    }
    // 按当前报表与日期区间取数，列定义随接口一起下发
    async function loadReportCenter() {
      rcLoading.value = true;
      rcErr.value = '';
      try {
        const qs = new URLSearchParams({
          start: rcStart.value, end: rcEnd.value, keyword: rcKeyword.value || '',
          limit: String(rcLimit.value), days: String(rcDays.value),
        });
        rcKey.value = rcNormKey(rcKey.value);
        const d = await request(`/analysis/${rcKey.value}?${qs.toString()}`);
        rcName.value = d.name || rcName.value;
        rcDesc.value = d.desc || '';
        rcScopeText.value = d.allStores ? '全部门店汇总' : ('门店：' + storeNameById(d.storeId));
        rcCols.value = d.cols || [];
        rcRows.value = d.rows || [];
        rcTotals.value = d.totals || [];
        rcUseDays.value = rcDayKeys.includes(rcKey.value);
      } catch (e) {
        // 接口挂了就把旧数据清掉，否则会出现「旧表的数字配新表的标题」这种更糟的错
        rcCols.value = [];
        rcRows.value = [];
        rcTotals.value = [];
        const msg = (e && e.message) ? e.message : '报表加载失败';
        rcErr.value = msg;
        // 登录失效的提示语里已经说明了原因（锁屏也会弹出来），这里就不再重复弹 toast
        if (msg.indexOf('登录') < 0) showToast(msg, 'error');
      } finally { rcLoading.value = false; }
    }
    // ---------- 报表一键体检 ----------
    // 客户说「好多报表没数据」时，不用一张张点：这里一次把全部报表跑完，
    // 弹窗里只列「有数据 / 空表 / 报错 + 耗时 + 缺配置提示」，点一行直接跳到那张表。
    const rcHealthOpen = ref(false);
    const rcHealthLoading = ref(false);
    const rcHealth = ref(null);          // 接口返回的体检结果，null = 还没体检过
    const rcHealthOnlyBad = ref(false);  // 只看有问题的（空表 + 报错）
    /** 体检结果按开关过滤：默认按后端给的分组顺序原样展示 */
    const rcHealthItems = computed(() => {
      const all = (rcHealth.value && rcHealth.value.items) || [];
      return rcHealthOnlyBad.value ? all.filter((i) => i.status !== 'ok') : all;
    });
    /**
     * 体检：固定按近 30 天跑，不跟着页面上的日期走。
     * 页面上的「每日毛利表」这类按天报表默认只选今天，拿这个区间去体检，
     * 其它 51 张都会大面积空表，看着像报表坏了；体检要看的是系统整体健不健康。
     */
    async function rcRunHealth() {
      rcHealthOpen.value = true;
      rcHealthLoading.value = true;
      try {
        rcHealth.value = await request('/analysis/health?days=30');
      } catch (e) {
        // 体检失败就把弹窗收掉，别留一个空壳让人以为报表全挂了
        rcHealth.value = null;
        rcHealthOpen.value = false;
        const msg = (e && e.message) ? e.message : '体检失败';
        if (msg.indexOf('登录') < 0) showToast(msg, 'error');
      } finally { rcHealthLoading.value = false; }
    }
    /** 体检表里点某行：关弹窗，直接切到那张报表 */
    function rcHealthGo(key) {
      rcHealthOpen.value = false;
      switchReport('rc:' + key);
    }
    /** 状态文案（徽标颜色靠 rc-hs-<status> 这个类走样式） */
    function rcHealthText(s) {
      return s === 'ok' ? '有数据' : (s === 'empty' ? '空表' : '报错');
    }
    /** 金额加千分位（报表页专用，大额一眼看得清；其他页沿用 money） */    function rcMoney(v) {
      const num = Number(v || 0);
      return num.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    /** 数量：生鲜按斤两带小数，大数加千分位 */
    function rcQty(v) {
      const num = Number(v || 0);
      return num.toLocaleString('zh-CN', { maximumFractionDigits: 3 });
    }
    /** 金额/数量/比率统一在这里格式化，表格与导出共用同一套 */
    function rcCell(row, col) {
      const v = row ? row[col.k] : null;
      if (v === null || v === undefined || v === '') return '-';
      // 1.36.8：日期列一律中文格式；文本列里混进来的英文日期串也顺手纠正
      if (col.type === 'date') return cnDate(v);
      if (typeof v === 'string' && /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)[ ,]/.test(v)) return cnDate(v);
      if (col.type === 'money') return '¥' + rcMoney(v);
      if (col.type === 'rate') return Number(v).toFixed(2) + '%';
      if (col.type === 'qty') return rcQty(v);
      if (col.type === 'int') {
        const num = Number(v);
        return Number.isFinite(num) ? String(Math.round(num)) : String(v);
      }
      return String(v);
    }
    const RC_DANGER = ['已过期', '紧急', '负库存', '超储', '低于安全库存', '已作废', '失败'];
    // 报表单元格样式：负数标红，比率类走各自格式
    function rcCellClass(row, col) {
      const v = row ? row[col.k] : null;
      if (v === null || v === undefined) return '';
      if (col.type === 'money' && Number(v) < 0) return 'text-danger';
      if (col.type === 'rate' && Number(v) < 0) return 'text-danger';
      if (RC_DANGER.includes(String(v))) return 'text-danger';
      if (col.k === 'cls') return 'rc-abc rc-abc-' + String(v);
      return '';
    }
    // 把当前报表导成 CSV（金额等原样导出，不再格式化）
    function exportReportCsv() {
      if (!rcRows.value.length) { showToast('没有数据可导出', 'error'); return; }
      const head = rcCols.value.map((c) => c.label);
      const lines = [head.join(',')];
      for (const row of rcRows.value) {
        lines.push(rcCols.value.map((c) => {
          let t;
          if (c.type === 'money' || c.type === 'rate') t = Number(row[c.k] || 0).toFixed(2);
          else t = rcCell(row, c);
          return '"' + String(t).replace(/"/g, '""') + '"';
        }).join(','));
      }
      const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${rcName.value}-${rcStart.value}_${rcEnd.value}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
      showToast('已导出 ' + rcRows.value.length + ' 行');
    }

    // ---------- 决策分析 / 仪表盘 ----------
    const dash = reactive({ todayOrderCount: 0, todaySalesAmount: 0, memberCount: 0, stockAlertCount: 0 });
    const trend = ref([]);
    const paymentMix = ref([]);

    // ---- 首页经营看板：按竞品口径做「今日 / 昨日 / 本周 / 本月 / 自定义 + 环比」 ----
    const HOME_RANGES = [
      { key: 'today', name: '今日' }, { key: 'yesterday', name: '昨日' },
      { key: 'week', name: '本周' }, { key: 'month', name: '本月' }, { key: 'custom', name: '自定义' },
    ];
    const HOME_TOP_DIMS = [
      { key: 'category', name: '类别' }, { key: 'product', name: '商品' },
      { key: 'store', name: '门店' }, { key: 'channel', name: '付款方式' },
    ];
    const homeRange = ref('today');
    const homeStart = ref('');
    const homeEnd = ref('');
    const home = reactive({
      label: '今日', from: '', to: '',
      sales: { orderCount: 0, originalAmount: 0, discountAmount: 0, payableAmount: 0, paidAmount: 0, refundAmount: 0, netAmount: 0, memberAmount: 0, offlineAmount: 0, onlineAmount: 0, avgTicket: 0, grossProfit: 0, grossRate: 0 },
      compare: { netAmountPct: 0, orderCountPct: 0, avgTicketPct: 0, grossRatePct: 0, prevNetAmount: 0 },
      member: { totalCount: 0, newCount: 0, consumeAmount: 0, balanceTotal: 0, rechargeAmount: 0 },
      wholesale: { orderCount: 0, amount: 0, grossProfit: 0, grossRate: 0 },
      pending: { purchaseOrder: 0, purchaseReceipt: 0, purchaseReturn: 0, distributionRequest: 0, distributionOrder: 0, wholesaleOrder: 0, refund: 0, total: 0 },
    });
    const homeAlerts = ref({});
    const homeTop = ref([]);
    const homeTopDim = ref('product');
    const homeTopDays = ref(7);
    const homeAlertItems = computed(() => {
      const a = homeAlerts.value || {};
      return [
        { key: 'expiringSoon', name: '保质期预警', count: a.expiringSoon || 0, tone: 'red', page: '__expiring' },
        { key: 'expired', name: '已过期商品', count: a.expired || 0, tone: 'red', page: '__expiring' },
        { key: 'lowStock', name: '库存下限', count: a.lowStock || 0, tone: 'red', page: 'stockAlerts' },
        { key: 'outOfStock', name: '缺货商品', count: a.outOfStock || 0, tone: 'red', page: 'stockQuery' },
        { key: 'negativeStock', name: '负库存', count: a.negativeStock || 0, tone: 'amber', page: 'inventory' },
        { key: 'newProduct', name: '新引进商品', count: a.newProduct || 0, tone: 'blue', page: 'products' },
        { key: 'offShelf', name: '停售淘汰', count: a.offShelf || 0, tone: 'amber', page: 'products' },
        { key: 'promoActive', name: '生效中促销', count: a.promoActive || 0, tone: 'blue', page: 'promotion' },
        { key: 'birthdayToday', name: '今日生日', count: a.birthdayToday || 0, tone: 'blue', page: '__birthday' },
        { key: 'birthdaySoon', name: '7 天内生日', count: a.birthdaySoon || 0, tone: 'blue', page: '__birthday' },
        { key: 'pendingRefund', name: '退款待审', count: a.pendingRefund || 0, tone: 'red', page: 'refunds' },
      ];
    });
    const homePendingItems = computed(() => {
      const p = home.pending || {};
      return [
        { key: 'purchaseOrder', name: '采购订单', count: p.purchaseOrder || 0, page: 'purchaseOrders' },
        { key: 'purchaseReceipt', name: '采购入库单', count: p.purchaseReceipt || 0, page: 'purchaseReceive' },
        { key: 'purchaseReturn', name: '采购退货单', count: p.purchaseReturn || 0, page: 'purchaseReturns' },
        { key: 'distributionRequest', name: '要货申请单', count: p.distributionRequest || 0, page: 'distributionRequests' },
        { key: 'distributionOrder', name: '配送待发货', count: p.distributionOrder || 0, page: 'distributions' },
        { key: 'wholesaleOrder', name: '批发订单', count: p.wholesaleOrder || 0, page: 'wholesaleOrders' },
        { key: 'refund', name: '退款申请', count: p.refund || 0, page: 'refunds' },
      ];
    });
    // Date → YYYY-MM-DD（首页日期区间用）
    function hmYmd(d) {
      const p = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    }
    // 切首页统计区间（今日/本周/本月/自定义），自定义没填就默认近 30 天
    function setHomeRange(k) {
      homeRange.value = k;
      if (k === 'custom' && (!homeStart.value || !homeEnd.value)) {
        const today = new Date();
        homeStart.value = hmYmd(new Date(today.getFullYear(), today.getMonth(), 1));
        homeEnd.value = hmYmd(today);
      }
      loadHome();
    }
    // 拉首页概况数据，自定义区间要把起止日期一起带上
    async function loadHome() {
      try {
        let qs = '?range=' + homeRange.value;
        if (homeRange.value === 'custom') qs += '&start=' + (homeStart.value || '') + '&end=' + (homeEnd.value || '');
        const [ov, al, pd] = await Promise.all([
          request('/dashboard/overview' + qs), request('/dashboard/alerts'), request('/dashboard/pending'),
        ]);
        Object.assign(home.sales, ov.sales || {});
        Object.assign(home.compare, ov.compare || {});
        Object.assign(home.member, ov.member || {});
        Object.assign(home.wholesale, ov.wholesale || {});
        home.label = ov.label; home.from = ov.from; home.to = ov.to;
        homeAlerts.value = al || {};
        Object.assign(home.pending, pd || {});
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 拉首页排行榜（按商品/门店/收银员/通道等维度）
    async function loadHomeTop() {
      try { homeTop.value = await request('/dashboard/top?dim=' + homeTopDim.value + '&days=' + homeTopDays.value); }
      catch (e) { homeTop.value = []; }
    }
    // 切排行榜维度，非通道维度要清掉通道筛选
    function setHomeTopDim(k) { homeTopDim.value = k; if (k !== 'channel') homePayPick.value = ''; loadHomeTop(); }
    // 排行榜条形宽度：按最大值折算百分比，最小 2% 保证看得见
    function homeTopWidth(a) {
      const max = Math.max(...(homeTop.value || []).map((x) => Number(x.amount) || 0), 1);
      return Math.max(2, Math.round(((Number(a) || 0) / max) * 100)) + '%';
    }
    // 收款构成条形宽度：同上按最大值折算，最小 2%
    function payWidth(a) {
      const max = Math.max(...(paymentMix.value || []).map((x) => Number(x.amount) || 0), 1);
      return Math.max(2, Math.round(((Number(a) || 0) / max) * 100)) + '%';
    }

    // ---------- 首页 付款方式：环形饼图（点扇区/图例看占比） ----------
    const homePayPick = ref('');
    /** 极坐标取点：0° 在 12 点方向，顺时针 */
    function piePoint(deg, r) {
      const a = ((deg - 90) * Math.PI) / 180;
      return [90 + r * Math.cos(a), 90 + r * Math.sin(a)];
    }
    /** 环形扇区路径（外半径 r2、内半径 r1） */
    function pieSlicePath(start, end, r1, r2) {
      const [x1, y1] = piePoint(start, r2);
      const [x2, y2] = piePoint(end, r2);
      const [x3, y3] = piePoint(end, r1);
      const [x4, y4] = piePoint(start, r1);
      const big = end - start > 180 ? 1 : 0;
      return `M${x1.toFixed(2)} ${y1.toFixed(2)} A${r2} ${r2} 0 ${big} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}` +
        ` L${x3.toFixed(2)} ${y3.toFixed(2)} A${r1} ${r1} 0 ${big} 0 ${x4.toFixed(2)} ${y4.toFixed(2)} Z`;
    }
    const homePayPie = computed(() => {
      const rows = (homeTop.value || []).filter((x) => (Number(x.amount) || 0) > 0);
      const total = rows.reduce((s, x) => s + (Number(x.amount) || 0), 0);
      let acc = 0;
      return rows.map((x) => {
        const amt = Number(x.amount) || 0;
        const ratio = total > 0 ? amt / total : 0;
        const start = acc * 360;
        acc += ratio;
        const end = acc * 360;
        const code = x.code || x.name || '';
        return {
          key: code || String(x.name || ''),
          code,
          name: channelName(code) || x.name || '其他',
          amount: amt,
          qty: Number(x.qty) || 0,
          pct: ratio * 100,
          color: channelColor(code),
          path: pieSlicePath(start, Math.max(end, start + 0.01), 46, 74),
        };
      });
    });
    const homePayTotal = computed(() => homePayPie.value.reduce((s, x) => s + x.amount, 0));
    const homePayPicked = computed(() => homePayPie.value.find((x) => x.key === homePayPick.value) || null);
    // 点收款构成里的一段：同段再点一次取消筛选
    function pickPaySlice(k) { homePayPick.value = homePayPick.value === k ? '' : k; }
    // 把提醒面板滚进视野（点首页卡片后用）
    function scrollToReminders() {
      const el = document.querySelector('.rem-panel');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    // 点首页库存类提醒：切到库存预警并带上对应类型，卡片数字与列表对齐
    function goHomeAlert(a) {
      if (a.page === '__expiring') { reminderTab.value = 'expiring'; scrollToReminders(); return; }
      if (a.page === '__birthday') { reminderTab.value = 'birthday'; scrollToReminders(); return; }
      // 库存类提醒统一落到「库存预警」，并按对应类型过滤，保证卡片数字与列表条数一一对应
      if (a.key === 'lowStock') { alertType.value = 1; alertStoreId.value = ''; alertWarehouseId.value = ''; alertCategoryId.value = ''; alertBrandId.value = ''; alertKeyword.value = ''; go('stockAlerts'); return; }
      if (a.key === 'outOfStock') { alertType.value = 2; alertStoreId.value = ''; alertWarehouseId.value = ''; alertCategoryId.value = ''; alertBrandId.value = ''; alertKeyword.value = ''; go('stockAlerts'); return; }
      if (a.key === 'negativeStock') { alertType.value = 3; alertStoreId.value = ''; alertWarehouseId.value = ''; alertCategoryId.value = ''; alertBrandId.value = ''; alertKeyword.value = ''; go('stockAlerts'); return; }
      // 新品 / 生效中促销：进去就带上对应筛选，条数和卡片对得上
      if (a.key === 'newProduct') { Object.keys(pf).forEach((k) => { pf[k] = ''; }); pf.status = '1'; go('products'); loadProducts(1); return; }
      // 停售淘汰：卡片统计的是 4 停售 + 5 淘汰，进列表要把状态带上，否则数字对不上
      if (a.key === 'offShelf') { Object.keys(pf).forEach((k) => { pf[k] = ''; }); pf.status = '4,5'; go('products'); loadProducts(1); return; }
      if (a.key === 'promoActive') { promoFilter.effective = 'active'; go('promotion'); loadPromotions(1); return; }
      if (a.page) go(a.page);
    }
    // 点首页待办卡片：落到对应页签并带上状态筛选，避免数字与明细对不上
    function goHomePending(p) {
      // 待审核卡片点进来，直接落到「待审核」筛选，卡片数字和列表条数对得上
      // 2026-12-22：补齐其余 6 张卡片（以前只有采购退货会带筛选，点别的卡片看到的是全量列表，
      // 用户会以为「数字和明细对不上」）
      if (p.key === 'purchaseReturn') { retAuditStatus.value = 1; go('purchaseReturns'); return; }
      if (p.key === 'purchaseOrder') {
        purchaseOrderStatus.value = undefined; purchaseOrderAudited.value = undefined;
        purchaseOrderPending.value = true; go('purchaseOrders'); return;
      }
      if (p.key === 'purchaseReceipt') { receiptAuditStatus.value = 1; go('purchaseReceipts'); return; }
      if (p.key === 'distributionRequest') { reqStatus.value = '1'; go('distributionRequests'); return; }
      if (p.key === 'distributionOrder') { distStatus.value = '1'; go('distributions'); return; }
      if (p.key === 'wholesaleOrder') { wlOrderStatus.value = '1'; go('wholesaleOrders'); return; }
      if (p.key === 'refund') { refundStatus.value = 1; go('refunds'); return; }
      if (p.page) go(p.page);
    }
    // 首页三块基础数据并行取：趋势、收款构成、提醒
    async function loadDashboard() {
      try {
        const [t, m, r] = await Promise.all([
          request('/dashboard/trend'), request('/dashboard/payment-mix'),
          request('/dashboard/reminders?days=' + reminderDays.value).catch(() => ({})),
        ]);
        trend.value = t; paymentMix.value = m;
        if (r) reminders.value = r;
        await Promise.all([loadHome(), loadHomeTop()]);
      } catch (e) { showToast(e.message, 'error'); }
    }
    // ---------- 首页提醒：临期商品 / 会员生日 ----------
    const reminderDays = ref(30);
    const reminders = ref({ expiring: [], birthdays: [], expiringCount: 0, birthdayCount: 0, expiringSoonCount: 0, birthdayTodayCount: 0, expiredCount: 0 });
    const reminderTab = ref('expiring');
    // 重新拉整套首页数据（提醒、趋势一起刷新）
    function reloadReminders() { loadDashboard(); }
    // 效期提醒的剩余天数文案：负数=已过期，0=今天
    function reminderBadge(days) {
      if (days < 0) return '已过期';
      if (days === 0) return '今天';
      return days + ' 天后';
    }
    // 效期提醒的紧急度样式：过期最重，7 天内次之
    function reminderClass(days) {
      if (days < 0) return 'st-4';
      if (days <= 7) return 'st-3';
      return 'st-1';
    }
    // 趋势柱高度：按当期最大值折算到 150px，最小 2px 保证可见
    const barHeight = (amount) => {
      const max = Math.max(...trend.value.map(d => d.amount), 1);
      return Math.max(2, (amount / max) * 150) + 'px';
    };
    // 支付方式图例名与颜色（1.35.0）：扫码收款按「通道 + 钱包」拆开后，
    // 「微信巨彩付 / 支付宝巨彩付 / 云闪付巨彩付」共用同一个 channel，颜色必须按钱包区分，
    // 否则环形图和进度条会变成三段同色，看不出谁多谁少。
    // 钱包档位：微信 / 支付宝 / 云闪付在同一通道里靠明暗区分（1.54.11 起跟主题色族，不再用品牌色）
    const WALLET_TONE = { WECHAT: 30, ALIPAY: -30, UNIONPAY: 66 };
    /** 图例名：钱包名 + 通道名（微信 + 巨彩付 = 微信巨彩付）；没有钱包就是通道名 */
    function payMixName(p) {
      if (!p) return '';
      // 后端已拼好 label（码值），这里优先用中文通道名重拼
      return (walletLabel(p.wallet) || '') + channelName(p.channel);
    }
    /** 图例颜色：有钱包按钱包档位取主题色，没有就按通道档位 */
    function payMixColor(p) {
      const w = normWallet(p && p.wallet);
      if (w && typeof WALLET_TONE[w] === 'number') return themeShade(WALLET_TONE[w]);
      return channelColor(p && p.channel);
    }
    const donutStyle = computed(() => {
      const total = paymentMix.value.reduce((s, p) => s + p.amount, 0) || 1;
      let acc = 0;
      const stops = paymentMix.value.map(p => {
        const from = (acc / total) * 100; acc += p.amount;
        const to = (acc / total) * 100;
        return `${payMixColor(p)} ${from}% ${to}%`;
      });
      return { background: `conic-gradient(${stops.join(',')})` };
    });

    // ---------- 报表分析（销售汇总 / 销售分析 / 会员分析 / 进销存月报） ----------
    /** 报表日期区间：默认本月 1 日 ~ 今天 */
    function defaultRange() {
      const d = new Date();
      const p = (n) => String(n).padStart(2, '0');
      const today = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
      return { from: today.slice(0, 8) + '01', to: today };
    }
    const reportRange = reactive(defaultRange());
    const reportRangeText = computed(() => {
      const { from, to } = reportRange;
      if (from === to) return from;
      return from.slice(5) + ' ~ ' + to.slice(5);
    });
    const reportLoading = ref(false);
    /** 快捷区间：今天 / 近 7 天 / 本月 / 上月 */
    function setQuickRange(kind) {
      const d = new Date();
      const p = (n) => String(n).padStart(2, '0');
      const fmt = (x) => `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
      if (kind === 'today') {
        reportRange.from = fmt(d); reportRange.to = fmt(d);
      } else if (kind === 'week') {
        const s = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 6);
        reportRange.from = fmt(s); reportRange.to = fmt(d);
      } else if (kind === 'month') {
        reportRange.from = fmt(new Date(d.getFullYear(), d.getMonth(), 1)); reportRange.to = fmt(d);
      } else if (kind === 'lastMonth') {
        reportRange.from = fmt(new Date(d.getFullYear(), d.getMonth() - 1, 1));
        reportRange.to = fmt(new Date(d.getFullYear(), d.getMonth(), 0));
      }
    }

    // ① 销售汇总
    const salesSum = reactive({ from: '', to: '', totals: {}, daily: [], payment: [] });
    async function loadSalesSummary() {
      reportLoading.value = true;
      try {
        const r = await request(`/report/sales-summary?from=${reportRange.from}&to=${reportRange.to}`);
        Object.assign(salesSum, r);
      } catch (e) { showToast(e.message, 'error'); }
      finally { reportLoading.value = false; }
    }
    /** 日趋势柱高（按区间内最大值缩放） */
    const dailyBarHeight = (v) => {
      const max = Math.max(...salesSum.daily.map((d) => d.paid), 1);
      return Math.max(2, (v / max) * 150) + 'px';
    };

    // ② 销售分析
    const analysisBy = ref('product');
    const analysisLimit = ref(20);
    const analysis = reactive({ from: '', to: '', rows: [], totalAmount: 0, totalProfit: 0 });
    // 取销售分析（按当前区间，走门店口径）
    async function loadSalesAnalysis() {
      reportLoading.value = true;
      try {
        const r = await request(`/report/sales-analysis?from=${reportRange.from}&to=${reportRange.to}`
          + `&by=${analysisBy.value}&limit=${analysisLimit.value}`);
        Object.assign(analysis, r);
      } catch (e) { showToast(e.message, 'error'); }
      finally { reportLoading.value = false; }
    }
    /** 分析表格里的占比条：按当前列表最大金额算 */
    const analysisMax = computed(() => Math.max(...analysis.rows.map((r) => r.amount), 1));
    const analysisWidth = (v) => Math.round((v / analysisMax.value) * 100) + '%';

    // ③ 会员分析
    const memberRpt = reactive({
      memberTotal: 0, memberBalance: 0, memberPoints: 0, newMembers: 0, activeMembers: 0,
      memberPaid: 0, guestPaid: 0, memberOrders: 0, guestOrders: 0, memberRatio: 0,
      rechargeAmount: 0, rechargeCount: 0, balancePayAmount: 0, balancePayCount: 0, topMembers: [],
    });
    // 取会员分析（新增、消费、储值等按区间汇总）
    async function loadMemberAnalysis() {
      reportLoading.value = true;
      try {
        const r = await request(`/report/member-analysis?from=${reportRange.from}&to=${reportRange.to}`);
        Object.assign(memberRpt, r);
      } catch (e) { showToast(e.message, 'error'); }
      finally { reportLoading.value = false; }
    }

    // ④ 进销存月报
    const stockMonth = ref(defaultRange().to.slice(0, 7));
    const stockRpt = reactive({ month: '', rows: [], totals: {}, activeRows: 0 });
    const stockKeyword = ref('');
    const stockOnlyMoved = ref(false);
    // 取库存月度报表，按月份取
    async function loadInventoryMonthly() {
      reportLoading.value = true;
      try {
        const r = await request(`/report/inventory-monthly?month=${stockMonth.value}`);
        Object.assign(stockRpt, r);
      } catch (e) { showToast(e.message, 'error'); }
      finally { reportLoading.value = false; }
    }
    /** 月报是整库快照（上千行），页面里再按关键字/有没有进出过滤，别让人滚动着找 */
    const stockRows = computed(() => {
      const kw = stockKeyword.value.trim().toLowerCase();
      return stockRpt.rows.filter((r) => {
        if (stockOnlyMoved.value && !(r.inQty || r.outQty)) return false;
        if (!kw) return true;
        return (r.name || '').toLowerCase().includes(kw)
          || (r.barcode || '').includes(kw)
          || (r.sku || '').toLowerCase().includes(kw);
      });
    });
    /** 月报月份前后翻页 */
    function shiftStockMonth(delta) {
      const [y, m] = stockMonth.value.split('-').map(Number);
      const d = new Date(y, m - 1 + delta, 1);
      stockMonth.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      loadInventoryMonthly();
    }

