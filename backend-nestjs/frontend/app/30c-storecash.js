/* ===== 拆分片段：30c-storecash.js =====
   本段：现金侧单据（1.48.0）——门店存款单、门店收支单、总收对账
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ==================== 现金侧：门店存款单 / 门店收支单 / 总收对账 ====================
    // 后端在 src/modules/storecash：store_deposit（存款单）、store_cash_bill（收支单），
    // 审核落 fin_ledger（账户 CASH / BANK），反审核红冲、重审复活。
    // 单据状态：0 待审核、1 已审核、2 已作废；只有已审核才落账，改金额必须先反审核。
    // 存款单审核 = 现金出 + 银行进两条账；收支单审核 = 收入进、支出出一条账。
    const SC_STATUS_TEXT = { 0: '待审核', 1: '已审核', 2: '已作废' };
    // 状态徽标沿用全站 .badge + .st-N：待审黄、已审蓝、作废灰
    const SC_STATUS_CLASS = { 0: 'st-1', 1: 'st-2', 2: 'st-4' };
    const SC_DEPOSIT_WAY = { 1: '现金存入', 2: '转账存入', 3: '其他' };
    const SC_PAY_WAY = { 1: '现金', 2: '银行', 3: '其他' };
    function scStatusText(s) { return SC_STATUS_TEXT[Number(s)] || '-'; }
    function scStatusClass(s) { return SC_STATUS_CLASS[Number(s)] || 'st-4'; }
    function scDepositWayText(w) { return SC_DEPOSIT_WAY[Number(w)] || '-'; }
    function scPayWayText(w) { return SC_PAY_WAY[Number(w)] || '-'; }
    // 列表上的门店筛选：总部可以切门店看，门店账号只有自己那家（后端还会再兜一层范围）
    // 下拉数据来自 /stores/options，由 resolveStore() 统一装载，别在这里另拉一份
    const scStoreId = ref('');
    async function scInitStores() {
      if ((currentStoreOptions.value || []).length) return;
      try { await resolveStore(); } catch (e) { /* 门店下拉取不到不影响列表，后端仍按账号范围兜底 */ }
    }

    // ---------- 门店存款单 ----------
    const scDeposits = ref([]); const scDepositTotal = ref(0);
    const scDepositPage = ref(1); const scDepositSize = ref(20);
    const scDepositFrom = ref(''); const scDepositTo = ref(''); const scDepositDate = ref('');
    const scDepositStatus = ref(''); const scDepositKeyword = ref('');
    const scDepositModal = ref(false); const scDepositBusy = ref(false);
    const scDepositDraft = reactive({
      id: 0, amount: '', depositDate: '', depositWay: 1,
      bankName: '', bankAccount: '', handler: '', handover: '', remark: '', confirm: true,
    });
    /** 分页取存款单；reset=true 表示条件变了，回到第 1 页 */
    async function loadDeposits(reset) {
      if (reset) scDepositPage.value = 1;
      try {
        const q = new URLSearchParams({ page: scDepositPage.value, size: scDepositSize.value });
        if (scDepositFrom.value) q.set('startDate', scDepositFrom.value);
        if (scDepositTo.value) q.set('endDate', scDepositTo.value);
        if (scDepositDate.value) { q.set('startDate', scDepositDate.value); q.set('endDate', scDepositDate.value); }
        if (scDepositStatus.value !== '' && scDepositStatus.value !== null) q.set('status', scDepositStatus.value);
        if (scDepositKeyword.value) q.set('keyword', scDepositKeyword.value);
        if (scStoreId.value) q.set('storeId', scStoreId.value);
        const d = await request('/storecash/deposits?' + q);
        scDeposits.value = (d && d.list) || [];
        scDepositTotal.value = (d && d.total) || 0;
      } catch (e) { showToast(e.message, 'error'); }
    }
    function resetDepositFilter() {
      scDepositFrom.value = ''; scDepositTo.value = ''; scDepositDate.value = '';
      scDepositStatus.value = ''; scDepositKeyword.value = ''; scStoreId.value = '';
      loadDeposits(1);
    }
    /** 打开新增/编辑存款单；编辑只允许待审核的单据 */
    function openDepositModal(row) {
      scInitStores();
      const today = todayStr();
      if (row) {
        scDepositDraft.id = Number(row.id) || 0;
        scDepositDraft.amount = Number(row.amount) || '';
        scDepositDraft.depositDate = row.depositDate || today;
        scDepositDraft.depositWay = Number(row.depositWay) || 1;
        scDepositDraft.bankName = row.bankName || '';
        scDepositDraft.bankAccount = row.bankAccount || '';
        scDepositDraft.handler = row.handler || '';
        scDepositDraft.handover = row.handover || '';
        scDepositDraft.remark = row.remark || '';
        scDepositDraft.confirm = false;
      } else {
        Object.assign(scDepositDraft, {
          id: 0, amount: '', depositDate: today, depositWay: 1,
          bankName: '', bankAccount: '', handler: '', handover: '', remark: '', confirm: true,
        });
      }
      scDepositModal.value = true;
    }
    /** 保存存款单：勾「保存并审核」时一次过账 */
    async function saveDepositForm() {
      const amount = Number(scDepositDraft.amount);
      if (!(amount > 0)) { showToast('存款金额必须大于 0', 'error'); return; }
      if (!scDepositDraft.depositDate) { showToast('请选择存款日期', 'error'); return; }
      scDepositBusy.value = true;
      try {
        const d = await request('/storecash/deposits', { method: 'POST', body: JSON.stringify({
          id: scDepositDraft.id || undefined,
          amount: amount,
          depositDate: scDepositDraft.depositDate,
          depositWay: Number(scDepositDraft.depositWay) || 1,
          bankName: scDepositDraft.bankName,
          bankAccount: scDepositDraft.bankAccount,
          handler: scDepositDraft.handler,
          handover: scDepositDraft.handover,
          remark: scDepositDraft.remark,
          confirm: scDepositDraft.confirm === true,
        }) });
        scDepositModal.value = false;
        showToast(scDepositDraft.confirm ? '存款单已保存并审核，现金账户已出账' : '存款单已保存，待审核');
        loadDeposits();
        return d;
      } catch (e) { showToast(e.message, 'error'); } finally { scDepositBusy.value = false; }
    }
    /** 审核：现金出、银行进，落两条账 */
    async function auditDepositRow(row) {
      if (!await uiConfirm('审核存款单「' + row.depositNo + '」？审核后现金账户出 ¥' + money(row.amount) + '、银行账户进同额。')) return;
      try {
        await request('/storecash/deposits/' + row.id + '/audit', { method: 'POST' });
        showToast('已审核，现金出账 ' + money(row.amount));
        loadDeposits();
      } catch (e) { showToast(e.message, 'error'); }
    }
    /** 反审核：红冲账务流水，单据退回待审核，之后才能改金额 */
    async function cancelDepositRow(row) {
      if (!await uiConfirm('反审核存款单「' + row.depositNo + '」？')) return;
      try {
        await request('/storecash/deposits/' + row.id + '/cancel', { method: 'POST' });
        showToast('已反审核，账务流水已红冲');
        loadDeposits();
      } catch (e) { showToast(e.message, 'error'); }
    }
    /** 作废：只有待审核的单据能作废，作废后不再参与对账 */
    async function voidDepositRow(row) {
      if (!await uiConfirm('作废存款单「' + row.depositNo + '」？作废后不能再用。')) return;
      try {
        await request('/storecash/deposits/' + row.id + '/void', { method: 'POST' });
        showToast('已作废');
        loadDeposits();
      } catch (e) { showToast(e.message, 'error'); }
    }

    // ---------- 门店收支单 ----------
    const scBills = ref([]); const scBillTotal = ref(0);
    const scBillPage = ref(1); const scBillSize = ref(20);
    // 收支单表尾合计：本页收入、支出各自小计，净额=收入-支出（负数在模板里写成 -¥x.xx）
    const scBillPageSum = computed(() => {
      const out = { income: 0, expense: 0, net: 0 };
      (scBills.value || []).forEach((b) => {
        const n = Number(b.amount || 0);
        if (Number(b.billType) === 1) out.income += n; else out.expense += n;
      });
      out.income = Number(out.income.toFixed(2));
      out.expense = Number(out.expense.toFixed(2));
      out.net = Number((out.income - out.expense).toFixed(2));
      return out;
    });
    const scBillFrom = ref(''); const scBillTo = ref('');
    const scBillType = ref(''); const scBillStatus = ref(''); const scBillKeyword = ref('');
    const scBillModal = ref(false); const scBillBusy = ref(false);
    const scBillDraft = reactive({
      id: 0, billType: 2, amount: '', billDate: '', itemName: '',
      payWay: 1, party: '', handler: '', remark: '', confirm: true,
    });
    async function loadBills(reset) {
      if (reset) scBillPage.value = 1;
      try {
        const q = new URLSearchParams({ page: scBillPage.value, size: scBillSize.value });
        if (scBillFrom.value) q.set('startDate', scBillFrom.value);
        if (scBillTo.value) q.set('endDate', scBillTo.value);
        if (scBillType.value !== '' && scBillType.value !== null) q.set('billType', scBillType.value);
        if (scBillStatus.value !== '' && scBillStatus.value !== null) q.set('status', scBillStatus.value);
        if (scBillKeyword.value) q.set('keyword', scBillKeyword.value);
        if (scStoreId.value) q.set('storeId', scStoreId.value);
        const d = await request('/storecash/bills?' + q);
        scBills.value = (d && d.list) || [];
        scBillTotal.value = (d && d.total) || 0;
      } catch (e) { showToast(e.message, 'error'); }
    }
    function resetBillFilter() {
      scBillFrom.value = ''; scBillTo.value = '';
      scBillType.value = ''; scBillStatus.value = ''; scBillKeyword.value = '';
      loadBills(1);
    }
    function openBillModal(row) {
      scInitStores();
      const today = todayStr();
      if (row) {
        scBillDraft.id = Number(row.id) || 0;
        scBillDraft.billType = Number(row.billType) || 2;
        scBillDraft.amount = Number(row.amount) || '';
        scBillDraft.billDate = row.billDate || today;
        scBillDraft.itemName = row.itemName || '';
        scBillDraft.payWay = Number(row.payWay) || 1;
        scBillDraft.party = row.party || '';
        scBillDraft.handler = row.handler || '';
        scBillDraft.remark = row.remark || '';
        scBillDraft.confirm = false;
      } else {
        Object.assign(scBillDraft, {
          id: 0, billType: 2, amount: '', billDate: today, itemName: '',
          payWay: 1, party: '', handler: '', remark: '', confirm: true,
        });
      }
      scBillModal.value = true;
    }
    async function saveBillForm() {
      const amount = Number(scBillDraft.amount);
      if (!(amount > 0)) { showToast('收支金额必须大于 0', 'error'); return; }
      if (!String(scBillDraft.itemName || '').trim()) { showToast('请填写收支项目', 'error'); return; }
      if (!scBillDraft.billDate) { showToast('请选择业务日期', 'error'); return; }
      scBillBusy.value = true;
      try {
        await request('/storecash/bills', { method: 'POST', body: JSON.stringify({
          id: scBillDraft.id || undefined,
          billType: Number(scBillDraft.billType) || 2,
          amount: amount,
          billDate: scBillDraft.billDate,
          itemName: scBillDraft.itemName,
          payWay: Number(scBillDraft.payWay) || 1,
          party: scBillDraft.party,
          handler: scBillDraft.handler,
          remark: scBillDraft.remark,
          confirm: scBillDraft.confirm === true,
        }) });
        scBillModal.value = false;
        showToast(scBillDraft.confirm
          ? (Number(scBillDraft.billType) === 1 ? '收入单已保存并审核，已入账' : '支出单已保存并审核，已出账')
          : '收支单已保存，待审核');
        loadBills();
      } catch (e) { showToast(e.message, 'error'); } finally { scBillBusy.value = false; }
    }
    async function auditBillRow(row) {
      if (!await uiConfirm('审核收支单「' + row.billNo + '」？')) return;
      try {
        await request('/storecash/bills/' + row.id + '/audit', { method: 'POST' });
        showToast('已审核并落账');
        loadBills();
      } catch (e) { showToast(e.message, 'error'); }
    }
    async function cancelBillRow(row) {
      if (!await uiConfirm('反审核收支单「' + row.billNo + '」？账务流水将红冲。')) return;
      try {
        await request('/storecash/bills/' + row.id + '/cancel', { method: 'POST' });
        showToast('已反审核，账务流水已红冲');
        loadBills();
      } catch (e) { showToast(e.message, 'error'); }
    }
    async function voidBillRow(row) {
      if (!await uiConfirm('作废收支单「' + row.billNo + '」？作废后不能再用。')) return;
      try {
        await request('/storecash/bills/' + row.id + '/void', { method: 'POST' });
        showToast('已作废');
        loadBills();
      } catch (e) { showToast(e.message, 'error'); }
    }

    // ---------- 总收对账 ----------
    // 口径：应存 = 销售现金收 − 退款 + 营业外收入 − 营业外支出；已存 = 存款单里现金账户的流出；
    // 差额 = 应存 − 已存。差额不为 0 的那天，就是收银少交、存款漏登、支出没走单据的地方。
    const scReconRows = ref([]); const scReconSummary = ref({});
    const scReconFrom = ref(todayStr()); const scReconTo = ref(todayStr());
    const scReconBusy = ref(false);
    async function loadReconcile() {
      scReconBusy.value = true;
      try {
        const q = new URLSearchParams({ startDate: scReconFrom.value, endDate: scReconTo.value });
        if (scStoreId.value) q.set('storeId', scStoreId.value);
        const d = await request('/storecash/reconcile?' + q);
        scReconRows.value = (d && d.list) || [];
        scReconSummary.value = (d && d.summary) || {};
      } catch (e) {
        scReconRows.value = []; scReconSummary.value = {};
        showToast(e.message, 'error');
      } finally { scReconBusy.value = false; }
    }
    /** 一键切到「昨天 / 今天 / 本月」，省得每天手点日历 */
    function scReconQuick(range) {
      const d = new Date();
      const ymd = (x) => x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
      if (range === 'yesterday') {
        const y = new Date(d.getTime() - 86400000);
        scReconFrom.value = ymd(y); scReconTo.value = ymd(y);
      } else if (range === 'month') {
        scReconFrom.value = ymd(d).slice(0, 8) + '01'; scReconTo.value = ymd(d);
      } else {
        scReconFrom.value = ymd(d); scReconTo.value = ymd(d);
      }
      loadReconcile();
    }
