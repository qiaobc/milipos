/* ===== 拆分片段：29-finance.js =====
   本段：财务中心：统一账务流水（台账/对账/月结）与单据流转（统一状态机 + 轨迹）
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ==================== 财务中心 · 账务中心（统一账务流水） ====================
    // 一块台账：每个业务动作（销售收款 / 退款 / 充值 / 赠送 / 冲红）都落一条 fin_ledger，
    // 页面只做三件事：看汇总、翻流水、对账与月结。任何金额比较都走后端按「分」算好的结果。
    /** 本地日期串（YYYY-MM-DD）；不能用 toISOString —— 那是 UTC，早上 8 点前会掉到昨天 */
    function finDay(d) {
      const p = (n) => String(n).padStart(2, '0');
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
    }
    const finTo = ref(finDay(new Date()));
    const finFrom = ref(finDay(new Date(Date.now() - 29 * 86400000)));
    const finBusy = ref(false);
    const finPostBusy = ref(false);
    const finSum = ref(null);            // 账户 / 业务类型汇总 + 期间合计
    const finRows = ref([]);             // 流水明细
    const finTotal = ref(0);
    const finPage = ref(1);
    const finSize = 20;
    const finBiz = ref('');              // 业务类型筛选
    const finAcc = ref('');              // 账户筛选
    const finPeriods = ref([]);          // 会计期间（按月）
    const finRecon = ref(null);          // 最近一次对账结果
    const finNote = ref('');             // 月结 / 反月结备注（必填项校验在前端先拦一遍）
    const finAccountOpts = computed(() => (finSum.value?.accounts || []).map((a) => ({ value: a.account, label: a.accountTitle })));
    // 页面直接绑这几个 computed，不在模板里写 finSum?.totals?.x——
    // 收款机浏览器（Chromium 49 级）不支持可选链，模板里出现 ?. 会整页白屏，构建守卫会拦。
    const finTotals = computed(() => (finSum.value && finSum.value.totals) || { inflow: 0, outflow: 0, net: 0, entryCount: 0 });
    const finAccounts = computed(() => (finSum.value && finSum.value.accounts) || []);
    /** 汇总区间文案：汇总没回来时退回筛选框里的日期，避免页头空着 */
    const finRangeText = computed(() => (finSum.value && finSum.value.from) || finFrom.value);
    const finBizOpts = computed(() => {
      const seen = {};
      return (finSum.value?.bizTypes || []).filter((b) => (seen[b.bizType] ? false : (seen[b.bizType] = true)))
        .map((b) => ({ value: b.bizType, label: b.bizTypeTitle }));
    });

    /** 首屏：汇总 + 期间 + 第一页流水，三件事一起拉 */
    async function loadFinanceCenter() {
      if (finBusy.value) return;
      finBusy.value = true;
      try {
        const qs = `from=${finFrom.value}&to=${finTo.value}`;
        const [sum, periods] = await Promise.all([
          request('/fin/summary?' + qs),
          request('/fin/periods'),
        ]);
        finSum.value = sum;
        finPeriods.value = periods.list || [];
        await Promise.all([loadFinLedger(1), loadFinPending()]);
      } catch (e) { showToast(e.message || '读取账务台账失败', 'error'); }
      finally { finBusy.value = false; }
    }

    async function loadFinLedger(p) {
      finPage.value = Math.max(Number(p) || 1, 1);
      const qs = new URLSearchParams({
        from: finFrom.value, to: finTo.value, page: String(finPage.value), size: String(finSize),
      });
      if (finBiz.value) qs.set('bizType', finBiz.value);
      if (finAcc.value) qs.set('account', finAcc.value);
      const d = await request('/fin/ledger?' + qs.toString());
      finRows.value = d.list || [];
      finTotal.value = Number(d.total || 0);
    }

    function finSearch() { loadFinanceCenter(); }
    function finReset() {
      finFrom.value = finDay(new Date(Date.now() - 29 * 86400000));
      finTo.value = finDay(new Date());
      finBiz.value = ''; finAcc.value = ''; finRecon.value = null;
      loadFinanceCenter();
    }
    /** 账户 / 业务类型筛选只影响明细列表（汇总始终按整个区间算，避免看完明细以为钱少了） */
    function finFilter() { loadFinLedger(1); }

    /** 回填台账：把区间内的收款 / 退款 / 充值重新记一遍；已有流水靠唯一键跳过，重跑不翻倍 */
    async function finRebuild() {
      if (finPostBusy.value) return;
      finPostBusy.value = true;
      try {
        const d = await request('/fin/rebuild', {
          method: 'POST', body: JSON.stringify({ from: finFrom.value, to: finTo.value }),
        });
        const blocked = (d.blocked || []).length;
        showToast(`回填完成：新增 ${d.created} 条，已存在跳过 ${d.dup} 条${blocked ? `，${blocked} 个已月结期间被拦下` : ''}`,
          blocked ? 'error' : 'success');
        loadFinanceCenter();
      } catch (e) { showToast(e.message || '回填失败', 'error'); }
      finally { finPostBusy.value = false; }
    }

    /** 对账：源表（支付 / 退款 / 充值）与台账逐账户比，差额与差异单号直接列出来 */
    async function finReconcile() {
      if (finPostBusy.value) return;
      finPostBusy.value = true;
      try {
        const d = await request(`/fin/reconcile?from=${finFrom.value}&to=${finTo.value}`);
        finRecon.value = d;
        showToast(d.balanced ? '对账平：源表和台账没有差额' : `对出 ${d.diffCount} 处差额，合计 ¥${money(d.diffTotal)}`,
          d.balanced ? 'success' : 'error');
        loadFinanceCenter();
      } catch (e) { showToast(e.message || '对账失败', 'error'); }
      finally { finPostBusy.value = false; }
    }

    /** 月结：后端先对账，不平默认拒绝；强结必须写原因（写进期间记录与日志） */
    async function finClose(period, force) {
      if (finPostBusy.value) return;
      if (force && !finNote.value.trim()) { showToast('强结必须写原因：说明为什么不改单直接结账', 'error'); return; }
      finPostBusy.value = true;
      try {
        await request('/fin/period/close', {
          method: 'POST', body: JSON.stringify({ period, force: !!force, note: finNote.value.trim() || null }),
        });
        showToast(`${period} 已${force ? '强制' : ''}月结`, 'success');
        finNote.value = '';
        loadFinanceCenter();
      } catch (e) { showToast(e.message || '月结失败', 'error'); }
      finally { finPostBusy.value = false; }
    }

    /** 反月结：只能反最近一个已结期间，且必须写原因 */
    async function finReopen(period) {
      if (finPostBusy.value) return;
      const reason = finNote.value.trim();
      if (!reason) { showToast('反月结必须写原因（会记进日志）', 'error'); return; }
      finPostBusy.value = true;
      try {
        await request('/fin/period/reopen', { method: 'POST', body: JSON.stringify({ period, reason }) });
        showToast(`${period} 已反月结`, 'success');
        finNote.value = '';
        loadFinanceCenter();
      } catch (e) { showToast(e.message || '反月结失败', 'error'); }
      finally { finPostBusy.value = false; }
    }

    /** 冲红：不改原流水，补一条反向流水 + 原流水标「已冲红」；已月结期间会被后端拒绝 */
    async function finReverse(row) {
      const reason = window.prompt(`冲红「${row.bizNo}」（${row.accountTitle} ¥${money(row.amount)}），请写原因：`, '');
      if (!reason || !reason.trim()) return;
      finPostBusy.value = true;
      try {
        await request('/fin/reverse', {
          method: 'POST', body: JSON.stringify({ bizType: row.bizType, bizNo: row.bizNo, reason: reason.trim() }),
        });
        showToast('已冲红：原流水标记为已冲红，并补了一条反向流水', 'success');
        loadFinanceCenter();
      } catch (e) { showToast(e.message || '冲红失败', 'error'); }
      finally { finPostBusy.value = false; }
    }

    // ==================== 账务中心 · 待补记（1.33.0） ====================
    // 为什么会漏账：记账发生在业务提交之后，如果那一刻撞上月结期间、或者写库失败，
    // 以前只在服务端 log.warn 一句就没了，前台完全看不出来。现在每条失败都留底到
    // fin_post_fail，这里就是「差这一笔」的清单：要么补记，要么写原因忽略。
    const finPend = ref([]);
    const finPendStat = ref({ pending: 0, done: 0, ignored: 0, total: 0 });
    const finPendStatus = ref(0);          // 0 待补 / 1 已补 / 2 已忽略
    const finPendBusy = ref(false);

    async function loadFinPending() {
      try {
        const d = await request(`/fin/pending?status=${finPendStatus.value}`);
        finPend.value = d.list || [];
        finPendStat.value = d.stat || { pending: 0, done: 0, ignored: 0, total: 0 };
      } catch (e) { /* 待补记读不到不影响台账，静默，避免整页报错 */ }
    }

    function finPendFilter(s) { finPendStatus.value = s; loadFinPending(); }

    /** 补记：不传 ids 就是补全部待补；期间还在月结的会再失败一次，原因照旧写回 */
    async function finRetryPending(row) {
      if (finPendBusy.value) return;
      finPendBusy.value = true;
      try {
        const ids = row ? [row.id] : [];
        const d = await request('/fin/pending/retry', { method: 'POST', body: JSON.stringify({ ids }) });
        const fail = (d.failed || []).length;
        showToast(`补记完成：成功 ${d.created} 条${fail ? `，仍失败 ${fail} 条（多为期间已月结，需先反月结）` : ''}`,
          fail ? 'error' : 'success');
        await loadFinPending();
        await loadFinanceCenter();
      } catch (e) { showToast(e.message || '补记失败', 'error'); }
      finally { finPendBusy.value = false; }
    }

    /** 忽略：必须写原因（少于 2 个字后端直接拒），事后仍能在「已忽略」里查到 */
    async function finDiscardPending(row) {
      const reason = window.prompt(`忽略这笔待补记（${row.bizTypeTitle || row.bizType} ${row.bizNo} ¥${money(row.amount)}），请写原因：`, '');
      if (!reason || reason.trim().length < 2) { showToast('忽略必须写原因', 'error'); return; }
      try {
        await request('/fin/pending/discard', { method: 'POST', body: JSON.stringify({ id: row.id, reason: reason.trim() }) });
        showToast('已忽略，记录仍保留在「已忽略」页签里', 'success');
        await loadFinPending();
      } catch (e) { showToast(e.message || '忽略失败', 'error'); }
    }

    // ==================== 财务中心 · 单据流转（统一状态机 + 轨迹） ====================
    // 状态与动作一律从后端字典（doc-flow/meta）拿，前端不再自己排按钮顺序、
    // 也不再各自写「status===1 才能审核」这种判断。
    const dfMeta = ref(null);
    const dfKind = ref('sales_refund');
    const dfNo = ref('');
    const dfCur = ref(null);
    const dfTime = ref([]);
    const dfRecent = ref([]);
    const dfBusy = ref(false);
    const dfBackfillBusy = ref(false);
    const dfKindOpts = computed(() => (dfMeta.value?.kinds || []).map((k) => ({ value: k.key, label: k.label })));

    async function initDocFlow() {
      if (dfBusy.value) return;
      dfBusy.value = true;
      try {
        if (!dfMeta.value) dfMeta.value = await request('/doc-flow/meta');
        await Promise.all([loadDfRecent(), dfQuery(true)]);
      } catch (e) { showToast(e.message || '读取单据流转失败', 'error'); }
      finally { dfBusy.value = false; }
    }

    async function loadDfRecent() {
      dfRecent.value = await request('/doc-flow/recent?limit=30');
    }

    /** 按单号查当前状态 + 轨迹；单号为空就只看最近动态 */
    async function dfQuery(silent) {
      const no = String(dfNo.value || '').trim();
      if (!no) { dfCur.value = null; dfTime.value = []; return; }
      try {
        dfCur.value = await request(`/doc-flow/current?kind=${dfKind.value}&no=${encodeURIComponent(no)}`);
        dfTime.value = await request(`/doc-flow/timeline?kind=${dfKind.value}&no=${encodeURIComponent(no)}`);
      } catch (e) {
        dfCur.value = null; dfTime.value = [];
        if (!silent) showToast(e.message || '没有查到这张单', 'error');
      }
    }

    /** 统一入口推进状态：受管单据才有按钮，权限后端按动作逐个校验 */
    async function dfApply(action) {
      if (!dfCur.value) return;
      const act = (dfCur.value.actions || []).find((a) => a.action === action);
      if (!act) return;
      // 坑：作废类动作不可恢复，确认框换成站内框（原生 confirm 在嵌入式浏览器里会被吞）
      if (act.danger && !await uiConfirm('确认' + act.label + '「' + dfCur.value.docNo + '」？作废后不能恢复。',
        { title: act.label, confirmText: act.label, cancelText: '取消' })) return;
      try {
        await request('/doc-flow/apply', {
          method: 'POST',
          body: JSON.stringify({ kind: dfCur.value.kind, id: dfCur.value.id, action, reason: act.label }),
        });
        showToast(`${act.label}成功`, 'success');
        await dfQuery(true);
        await loadDfRecent();
      } catch (e) { showToast(e.message || `${act.label}失败`, 'error'); }
    }

    /** 历史单补录：升级前的老单据没有轨迹，按当前状态补一条最短路径（幂等，不动业务数据） */
    async function dfBackfill() {
      if (dfBackfillBusy.value) return;
      dfBackfillBusy.value = true;
      try {
        const d = await request('/doc-flow/backfill', { method: 'POST', body: JSON.stringify({}) });
        const parts = (d.result || []).filter((r) => r.logs).map((r) => `${r.label} ${r.docs} 单 / ${r.logs} 条`);
        showToast(parts.length ? `补录完成：${parts.join('，')}` : '没有需要补录的单据（都已有轨迹）', 'success');
        await loadDfRecent();
        if (dfCur.value) await dfQuery(true);
      } catch (e) { showToast(e.message || '补录失败', 'error'); }
      finally { dfBackfillBusy.value = false; }
    }

    // ==================== 零售管理 · 离线单同步（1.33.0） ====================
    // 断网收的单先落在客户端队列，联网后上报到 sync_offline_order 再由服务端落正式单。
    // 以前门店完全看不见这个队列：失败的单一律 status=3 躺着，只能靠顾客回头找才被发现。
    // 这里给三件事：有多少单没成功、为什么失败（原因原文）、能不能强制同步（人工确认后降级入账）。
    const oflqRows = ref([]);
    const oflqTotal = ref(0);
    const oflqPage = ref(1);
    const oflqSize = ref(20);
    // 离线单队列：状态口径跟后端 sync_offline_order.sync_status 一致 —— 0 待处理 / 1 已同步 / 3 失败
    // 1.33.1 修：以前这里按「2 已同步」写，前端卡片与页签统计永远为 0，已同步的单行内还显示成「处理中」
    const oflqStat = ref({ 0: 0, 1: 0, 3: 0 });   // 0 待处理 / 1 已同步 / 3 失败
    const oflqStatus = ref('');                    // '' 全部
    const oflqKeyword = ref('');
    const oflqFrom = ref('');
    const oflqTo = ref('');
    const oflqBusy = ref(false);

    /** 队列列表：status 不传就是全部；分页与筛选都走后端，不在前端过滤（数据可能上万条） */
    async function loadOfflineQueue(p) {
      oflqPage.value = Math.max(Number(p) || oflqPage.value || 1, 1);
      const qs = new URLSearchParams({
        page: String(oflqPage.value), size: String(oflqSize.value),
      });
      if (oflqStatus.value !== '') qs.set('status', String(oflqStatus.value));
      if (oflqKeyword.value.trim()) qs.set('keyword', oflqKeyword.value.trim());
      if (oflqFrom.value) qs.set('start', oflqFrom.value);
      if (oflqTo.value) qs.set('end', oflqTo.value);
      const d = await request('/sync/offline-orders/list?' + qs.toString());
      oflqRows.value = d.list || [];
      oflqTotal.value = Number(d.total || 0);
      oflqStat.value = d.stat || { 0: 0, 1: 0, 3: 0 };
    }

    async function initOfflineQueue() {
      if (oflqBusy.value) return;
      oflqBusy.value = true;
      try { await loadOfflineQueue(1); }
      catch (e) { showToast(e.message || '读取离线单队列失败', 'error'); }
      finally { oflqBusy.value = false; }
    }

    function oflqFilter(s) { oflqStatus.value = s; loadOfflineQueue(1); }
    function oflqReset() {
      oflqStatus.value = ''; oflqKeyword.value = ''; oflqFrom.value = ''; oflqTo.value = '';
      loadOfflineQueue(1);
    }

    /** 重投：把失败单按原报文再跑一遍（商品恢复在售、库存回补后会成功） */
    async function oflqRetry(rows) {
      if (oflqBusy.value) return;
      const nos = (rows ? [rows] : oflqRows.value.filter((r) => r.syncStatus === 3)).map((r) => r.externalNo);
      if (!nos.length) { showToast('没有失败单需要重投', 'error'); return; }
      oflqBusy.value = true;
      try {
        const d = await request('/sync/offline-orders/retry', {
          method: 'POST', body: JSON.stringify({ externalNos: nos }),
        });
        showToast(`重投完成：成功 ${d.ok ?? d.created ?? 0} 单，仍失败 ${(d.failed || []).length} 单`,
          (d.failed || []).length ? 'error' : 'success');
        await loadOfflineQueue();
      } catch (e) { showToast(e.message || '重投失败', 'error'); }
      finally { oflqBusy.value = false; }
    }

    /**
     * 强制同步：顾客已经拿货走了，但这单因为商品停售 / 库存不够 / 积分被花掉而永远传不进去。
     * 强制＝降级入账（放行停售与负库存、积分不足按可用积分扣），账上有这笔销售才对得上。
     * 属于动账操作，必须先人工确认。
     */
    async function oflqForce(rows) {
      if (oflqBusy.value) return;
      const list = rows ? [rows] : oflqRows.value.filter((r) => r.syncStatus === 3);
      if (!list.length) { showToast('没有失败单需要强制同步', 'error'); return; }
      const nos = list.map((r) => r.externalNo);
      // 坑：强制同步是动账动作，确认框必须是站内的；原生 confirm 在嵌入式浏览器会被吞掉，等于跳过了人工确认
      if (!await uiConfirm('强制同步 ' + nos.length + ' 单？\n\n会把停售商品/负库存/积分不足这些硬失败降级入账，'
        + '并按原交易时间记账。请先确认顾客确实已经拿货走了。',
        { title: '强制同步离线单', confirmText: '强制同步', cancelText: '取消' })) return;
      oflqBusy.value = true;
      try {
        const d = await request('/sync/offline-orders/force', {
          method: 'POST', body: JSON.stringify({ externalNos: nos }),
        });
        showToast(`强制同步完成：成功 ${d.ok ?? d.created ?? 0} 单，仍失败 ${(d.failed || []).length} 单`,
          (d.failed || []).length ? 'error' : 'success');
        await loadOfflineQueue();
      } catch (e) { showToast(e.message || '强制同步失败', 'error'); }
      finally { oflqBusy.value = false; }
    }

    /** 队列状态文案：0 待处理、1 已同步、3 同步失败（后端只有这三个值，2 只做兼容兜底） */
    function oflqStatusText(s) {
      return ({ 0: '待处理', 1: '已同步', 2: '处理中', 3: '同步失败' })[Number(s)] || '未知';
    }

