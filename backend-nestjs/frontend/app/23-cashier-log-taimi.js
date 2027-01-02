/* ===== 拆分片段：23-cashier-log-taimi.js =====
   本段：收银操作日志（挂单/改价/折扣/授权放行）、太米积分台账
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 收银操作日志（挂单 / 取单 / 丢弃挂单 / 删行 / 改价 / 折扣 / 授权放行 单独一个菜单） ----------
    const clType = ref('all');
    const clRisk = ref('');
    const clStore = ref('');
    const clCashier = ref('');
    const clKw = ref('');
    const clFrom = ref('');
    const clTo = ref('');
    const clRows = ref([]);
    const clTotal = ref(0); const clPage = ref(1); const clSize = ref(20);
    // 收银流水表尾合计：本页影响金额净额（正负相抵后的数），交给 clDiff 统一出「+/-」号
    const clPageSum = computed(() => {
      let sum = 0;
      (clRows.value || []).forEach((r) => { sum += Number((r && r.diff) || 0); });
      return { diff: Number(sum.toFixed(2)) };
    });
    const clSum = reactive({
      total: 0, high: 0, priceTimes: 0, discountTimes: 0, holdTimes: 0,
      holdDropTimes: 0, authTimes: 0, diff: 0, today: 0, todayHigh: 0,
    });
    const clDetail = ref(null);
    const CL_TYPES = [
      { key: 'all', name: '全部类型' },
      { key: 'bill', name: '单内操作（改价/折扣/删行）' },
      { key: 'hold', name: '挂单取单' },
      { key: 'auth', name: '授权放行' },
      { key: 'pay', name: '收付款' },
      { key: 'member', name: '会员' },
      { key: 'user', name: '登录退出' },
      { key: 'shift', name: '交班' },
    ];
    // 拼收银操作日志查询串
    function clQuery() {
      const q = new URLSearchParams({ page: clPage.value, size: clSize.value, type: clType.value });
      if (clFrom.value) q.set('start', clFrom.value);
      if (clTo.value) q.set('end', clTo.value);
      if (clRisk.value) q.set('risk', clRisk.value);
      if (clStore.value) q.set('storeId', clStore.value);
      if (clCashier.value) q.set('cashier', clCashier.value);
      if (clKw.value) q.set('kw', clKw.value);
      return q;
    }
    // 分页取收银操作日志
    async function loadCashierLog(p) {
      if (p) clPage.value = p;
      try {
        const d = await request('/cashier-logs?' + clQuery());
        clRows.value = d.list || [];
        clTotal.value = d.total || 0;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 取收银操作日志汇总（条数、风险数、影响金额）
    async function loadCashierLogSum() {
      try {
        const d = await request('/cashier-logs/summary?' + clQuery());
        Object.assign(clSum, d || {});
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 首次进收银日志：默认近 7 天并加载门店
    function initCashierLog() {
      if (!clFrom.value && !clTo.value) { clFrom.value = dayOffset(-6); clTo.value = dayOffset(0); }
      if (!storeOptions.value.length) loadStoreMeta();
      loadCashierLog(1);
      loadCashierLogSum();
    }
    // 收银日志按条件查询：列表与汇总一起刷
    function cashierLogSearch() { loadCashierLog(1); loadCashierLogSum(); }
    // 重置收银日志筛选（回到近 7 天）
    function resetCashierLog() {
      clType.value = 'all'; clRisk.value = ''; clStore.value = ''; clCashier.value = ''; clKw.value = '';
      clFrom.value = dayOffset(-6); clTo.value = dayOffset(0);
      cashierLogSearch();
    }
    // 切收银日志动作类型并重查
    function switchCashierLogType(k) { clType.value = k; cashierLogSearch(); }
    // 打开一条收银日志的详情
    function openCashierLog(r) { clDetail.value = r; }
    // 关闭收银日志详情
    function closeCashierLog() { clDetail.value = null; }
    // 收银日志风险等级样式
    function clRiskClass(r) {
      const n = Number(r && r.risk) || 0;
      return n >= 2 ? 'st-3' : (n === 1 ? 'st-1' : 'st-4');
    }
    // 收银日志的收银员显示名（姓名/编号兜底）
    function clCashierText(r) {
      if (!r) return '';
      return r.cashierName || r.cashierCode || '—';
    }
    /** 门店：没有名称时按门店号兜底，store_id=0 视为总部 */
    function clStoreText(r) {
      if (!r) return '—';
      if (r.storeName) return r.storeName;
      const id = Number(r.storeId) || 0;
      return id > 0 ? '未命名门店 ' + id : '总部';
    }
    /** 「变更」列：改前 → 改后（改价/改数量/折扣/本单合计） */
    function clDelta(r) {
      if (!r) return '—';
      const parts = [];
      if (r.action === 'line.price') parts.push('单价 ' + money(r.priceBefore) + ' → ' + money(r.priceAfter));
      else if (r.action === 'line.qty' || r.action === 'goods.add') parts.push('数量 ' + r.qtyBefore + ' → ' + r.qtyAfter);
      else if (r.action === 'line.discount' || r.action === 'bill.discount') parts.push('折扣 ' + r.qtyBefore + '% → ' + r.qtyAfter + '%');
      // 单价/折扣这类行级改动只说改了什么，金额影响交给「影响金额」列；整单合计变化在删行、挂单、赠送时才有意义
      const unitLevel = ['line.price', 'line.qty', 'line.discount', 'bill.discount'].includes(r.action);
      const tb = Number(r.totalBefore) || 0, ta = Number(r.totalAfter) || 0;
      if (!unitLevel && (tb || ta) && tb !== ta) {
        parts.push('本单 ' + money(tb) + ' → ' + money(ta));
      }
      return parts.join('　') || '—';
    }
    /** 影响金额：正数=少收/让利（红色带 -），负数=多收（带 +） */
    function clDiff(r) {
      const v = Number(r && r.diff) || 0;
      if (!v) return '—';
      return (v > 0 ? '-' : '+') + money(Math.abs(v));
    }
    // 把当前收银日志导出成 CSV
    function exportCashierLog() {
      if (!clRows.value.length) { showToast('当前没有可导出的记录', 'error'); return; }
      const head = ['时间', '门店', '收银员', '类型', '动作', '风险', '商品', '变更', '影响金额', '单号', '明细'];
      const lines = [head.join(',')];
      const typeName = (k) => (CL_TYPES.find((t) => t.key === k) || {}).name || k;
      clRows.value.forEach((r) => {
        const cols = [
          r.logAt, r.storeName, clCashierText(r), typeName(r.type), r.actionName, r.riskText,
          r.goodsName, clDelta(r), clDiff(r), r.orderNo || r.ticketNo, r.detail,
        ].map((v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"');
        lines.push(cols.join(','));
      });
      const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `收银操作日志-${clFrom.value}_${clTo.value}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
      showToast('已导出 ' + clRows.value.length + ' 条');
    }

    // ---------- 太米积分台账（外部积分抵扣，唯一的安全网：没有这个页，出事只能手写 SQL） ----------
    const tlFrom = ref('');
    const tlTo = ref('');
    const tlStatus = ref('');
    const tlDirection = ref('');
    const tlStore = ref('');
    const tlKw = ref('');
    // 台账按通道隔离：太米 / 鲸有米各看各的（老数据 payment_id=0 归太米）
    const tlCh = ref('TAIMI');
    const tlChannelName = computed(() => (POINTS_CHANNELS.find((x) => x.code === tlCh.value) || {}).name || '积分');
    const tlRows = ref([]);
    const tlTotal = ref(0); const tlPage = ref(1); const tlSize = ref(20);
    const tlBusy = ref(false);
    const tlRecon = ref(null);
    const tlReconBusy = ref(false);
    const TL_STATUS = [
      { key: '', name: '全部状态' },
      { key: 'success', name: '成功' },
      { key: 'unknown', name: '结果未知（待核对）' },
      { key: 'not_charged', name: '核对为未扣' },
      { key: 'failed', name: '失败' },
      { key: 'pending', name: '处理中' },
      { key: 'skipped', name: '跳过' },
    ];
    // 积分通道流水状态 → 中文（成功/结果未知/未扣/失败）
    function tlStatusText(s) {
      return ({ success: '成功', unknown: '结果未知', not_charged: '未扣', failed: '失败', pending: '处理中', skipped: '跳过' })[s] || s || '—';
    }
    // 积分通道流水状态样式
    function tlStatusClass(s) {
      if (s === 'success') return 'st-4';
      if (s === 'unknown' || s === 'pending') return 'st-1';
      if (s === 'failed') return 'st-3';
      return 'st-5';
    }
    // 积分通道流水方向 → 中文（退回/扣减）
    function tlDirectionText(d) { return d === 'add' ? '退回' : (d === 'reduce' ? '扣减' : d || '—'); }
    // 拼积分通道台账查询串
    function tlQuery() {
      const q = new URLSearchParams({ page: tlPage.value, size: tlSize.value, ch: tlCh.value });
      if (tlFrom.value) q.set('dateFrom', tlFrom.value);
      if (tlTo.value) q.set('dateTo', tlTo.value);
      if (tlStatus.value) q.set('status', tlStatus.value);
      if (tlDirection.value) q.set('direction', tlDirection.value);
      if (tlStore.value) q.set('storeId', tlStore.value);
      if (tlKw.value) q.set('orderNo', tlKw.value);
      return q;
    }
    // 分页取积分通道台账
    async function loadTaimiLog(p) {
      if (p) tlPage.value = p;
      tlBusy.value = true;
      try {
        const d = await request('/taimi/logs?' + tlQuery());
        tlRows.value = (d && d.records) || [];
        tlTotal.value = (d && d.total) || 0;
      } catch (e) { showToast(e.message, 'error'); }
      finally { tlBusy.value = false; }
    }
    // 首次进积分台账：默认近 7 天并加载通道
    function initTaimiLog() {
      if (!tlFrom.value && !tlTo.value) { tlFrom.value = dayOffset(-6); tlTo.value = dayOffset(0); }
      if (!storeOptions.value.length) loadStoreMeta();
      loadPointsChannels();
      loadTaimiAlerts();
      loadTaimiLog(1);
    }
    // 积分台账按条件重查
    function taimiLogSearch() { loadTaimiLog(1); }
    /** 切通道：明细、告警、核对面板全部换到这一家，别把两家的账混一起看 */
    function switchTaimiCh(code) {
      // v-model 会先把 tlCh 改掉，这里不能再按「值没变就退出」判断，否则切了通道不刷新
      if (code && code !== tlCh.value) tlCh.value = code;
      tlRecon.value = null;
      loadTaimiLog(1);
      loadTaimiAlerts();
    }
    // 重置积分台账筛选（近 7 天）
    function resetTaimiLog() {
      tlStatus.value = ''; tlDirection.value = ''; tlStore.value = ''; tlKw.value = '';
      tlFrom.value = dayOffset(-6); tlTo.value = dayOffset(0);
      taimiLogSearch();
    }
    // 核对一条「结果未知」的积分流水（向通道补查真实结果）
    async function verifyTaimiLog(r) {
      if (!r || r.status !== 'unknown') { showToast('只有「结果未知」的记录需要核对', 'error'); return; }
      try {
        const d = await request('/taimi/logs/' + r.id + '/verify', { method: 'POST' });
        if (d && d.needManual) {
          // 历史单没有扣前锚点，系统不给结论：直接拉人工处置，别让收银员以为「核对失败」
          showToast(d.message, 'error');
          openTaimiDispose(r);
          return;
        }
        showToast(d.message || '核对完成', d.status === 'unknown' ? 'error' : 'success');
        loadTaimiLog();
        // 静默刷新核对面板，别让「今日核对通过」把这一单的核对结论盖掉
        if (tlRecon.value) runTaimiReconcile(true);
        loadTaimiAlerts();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 人工处置：系统判断不了的单子必须有人收口（确认已生效/未生效/作废），原因必填
    const tlDisposeOpen = ref(false);
    const tlDisposeRow = ref(null);
    const tlDisposeAction = ref('confirm_charged');
    const tlDisposeNote = ref('');
    const tlDisposeBusy = ref(false);
    // 打开「结果未知」流水的人工处置弹窗
    function openTaimiDispose(r) {
      tlDisposeRow.value = r || null;
      tlDisposeAction.value = 'confirm_charged';
      tlDisposeNote.value = '';
      tlDisposeOpen.value = true;
    }
    // 关闭人工处置弹窗
    function closeTaimiDispose() { tlDisposeOpen.value = false; tlDisposeRow.value = null; tlDisposeBusy.value = false; }
    // 提交人工处置：原因至少 4 个字，全程留痕
    async function submitTaimiDispose() {
      const r = tlDisposeRow.value; if (!r) return;
      const note = String(tlDisposeNote.value || '').trim();
      if (note.length < 4) { showToast('请填写处置原因（至少 4 个字）', 'error'); return; }
      // 坑：这一步会放开「重新收款」，属于动钱的判断，确认框必须挡住误触；原生 confirm 在嵌入式浏览器里会被吞，换站内框
      if (tlDisposeAction.value === 'confirm_not_charged'
        && !await uiConfirm('确认「' + tlChannelName.value + '侧没扣」？确认后这单可以重新收款，操作会记录你的名字。',
          { title: '确认未扣款', confirmText: '确认没扣', cancelText: '取消' })) return;
      tlDisposeBusy.value = true;
      try {
        const d = await request('/taimi/logs/' + r.id + '/dispose', {
          method: 'POST', body: JSON.stringify({ action: tlDisposeAction.value, note }),
        });
        showToast(d.message || '已处置');
        closeTaimiDispose();
        loadTaimiLog();
        loadTaimiAlerts();
        if (tlRecon.value) runTaimiReconcile(true);
      } catch (e) { showToast(e.message, 'error'); }
      finally { tlDisposeBusy.value = false; }
    }
    // 无归属台账补建会员卡（扣了分但本地没卡：退款、客诉、回冲找不到人）
    async function linkTaimiMember(r) {
      if (!r) return;
      try {
        const d = await request('/taimi/logs/' + r.id + '/link-member', { method: 'POST' });
        showToast(d.message || '已补建会员卡');
        loadTaimiLog(); loadTaimiAlerts();
      } catch (e) { showToast(e.message, 'error'); }
    }
    const tlAlerts = ref(null);
    // 取该通道的告警（对账差异、连续失败等）
    async function loadTaimiAlerts() {
      try { tlAlerts.value = await request('/taimi/alerts?ch=' + encodeURIComponent(tlCh.value)); }
      catch (e) { tlAlerts.value = null; }
    }
    /** 台账里的本地会员卡 → 直接跳会员资料按手机号查，省得手打 */
    function goTaimiMember(r) {
      if (!r || !r.phone) return;
      memberKeyword.value = String(r.phone);
      memberPage.value = 1;
      go('members');
    }
    // 跑一次通道对账（silent 时不弹提示）
    async function runTaimiReconcile(silent) {
      tlReconBusy.value = true;
      try {
        const d = await request('/taimi/reconcile?ch=' + encodeURIComponent(tlCh.value));
        tlRecon.value = d || null;
        if (!silent) {
          showToast(d && d.ok ? '今日核对通过：账实一致' : '今日核对发现需要处理的项，见下方清单', d && d.ok ? 'success' : 'error');
        }
        loadTaimiAlerts();
      } catch (e) { if (!silent) showToast(e.message, 'error'); }
      finally { tlReconBusy.value = false; }
    }
    /**
     * 导出：按当前筛选条件把全部记录拉下来（以前只导当前页 20 条，等于白导）。
     * 后端单页上限 1000，这里翻页累加，最多 2 万条，够一家店几年的量。
     */
    // 导出积分台账（一次取 1000 条）
    async function exportTaimiLog() {
      if (!tlRows.value.length) { showToast('当前没有可导出的记录', 'error'); return; }
      const q = tlQuery();
      q.set('size', '1000');
      const all = [];
      try {
        for (let p = 1; p <= 20; p += 1) {
          q.set('page', String(p));
          const d = await request('/taimi/logs?' + q);
          const rows = (d && d.records) || [];
          all.push(...rows);
          if (rows.length < 1000 || all.length >= Number((d && d.total) || 0)) break;
        }
      } catch (e) { showToast(e.message, 'error'); return; }
      const head = ['时间', '订单号', '手机号', tlChannelName.value + '会员', '本地会员卡', '方向', '积分', '抵现金额', '比例',
        '扣前已用积分', '业务号', '状态', '通道返回', '核对时间', '核对/处置人', '操作员'];
      const lines = [head.join(',')];
      all.forEach((r) => {
        lines.push([
          r.createdAt, r.orderNo, r.phone, r.memberName, r.memberCardNo || (r.memberCardId ? '#' + r.memberCardId : '未建档'),
          tlDirectionText(r.direction), r.points, r.amount,
          r.ratio, r.usedBefore == null ? '' : r.usedBefore, r.bizNo, tlStatusText(r.status),
          r.respMsg, r.checkedAt || '', r.checkedByName || '', r.operatorName,
        ].map((v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"').join(','));
      });
      const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${tlChannelName.value}台账-${tlFrom.value}_${tlTo.value}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
      showToast('已导出 ' + all.length + ' 条（筛选范围内全量）');
    }
    // 台账点订单号 → 交易详情（只读，复用订单详情的字段与样式；不跳页，核对时不用来回切）
    const tlOrderOpen = ref(false);
    const tlOrderLoading = ref(false);
    const tlOrder = ref(null);
    const tlOrderNo = ref('');
    // 按单号打开关联订单详情
    async function openTaimiOrderDetail(r) {
      const no = String((r && r.orderNo) || tlOrderNo.value || '').trim();
      if (!no) { showToast('这条记录没有关联订单号', 'error'); return; }
      tlOrderNo.value = no;
      tlOrder.value = null;
      tlOrderOpen.value = true;
      tlOrderLoading.value = true;
      try {
        tlOrder.value = await request('/orders/no/' + encodeURIComponent(no));
      } catch (e) {
        tlOrder.value = null;
        showToast(e.message || '没取到这笔交易的详情', 'error');
      } finally { tlOrderLoading.value = false; }
    }
    // 关闭积分台账里的订单详情
    function closeTaimiOrder() {
      tlOrderOpen.value = false; tlOrder.value = null; tlOrderLoading.value = false;
    }

