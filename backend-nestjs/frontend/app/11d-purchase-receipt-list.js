/* ===== 拆分片段：11d-purchase-receipt-list.js =====
   本段：采购入库单列表：多条件查询、汇总、勾选批量审核、导出、打印、关联单据
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 采购管理：验收入库单（单据式界面：工具条 + 多条件查询 + 明细列表） ----------
    const receiptRows = ref([]); const receiptTotal = ref(0);
    const receiptPage = ref(1); const receiptSize = ref(20);
    const receiptKeyword = ref(''); const receiptNo = ref(''); const receiptOrderNo = ref('');
    const receiptProductName = ref(''); const receiptBarcode = ref('');
    const receiptSupplierId = ref(''); const receiptWarehouseId = ref('');
    const receiptOperator = ref(''); const receiptAuditBy = ref('');
    const receiptAuditStatus = ref(0);      // 0 全部 / 1 未审核 / 2 已审核
    const receiptVoidStatus = ref(0);       // 0 未作废 / 1 已作废 / 2 全部
    const receiptDateMode = ref('receive'); // create 制单 / audit 审核 / receive 收货
    const receiptRemarkFilter = ref('');
    const receiptDateFrom = ref(monthStartStr()); const receiptDateTo = ref(todayStr());
    const receiptMinAmount = ref(''); const receiptMaxAmount = ref('');
    const receiptSummary = ref({ amountSum: 0, qtySum: 0 });
    const receiptFilterOpen = ref(true);
    const receiptChecked = ref([]);
    const receiptColOpen = ref(false);
    const receiptBusy = ref(false);

    const RECEIPT_COLUMNS = [
      { key: 'receiptNo', label: '单据编号' },
      { key: 'auditStatus', label: '审核状态' },
      { key: 'supplierCode', label: '供应商编码' },
      { key: 'supplierName', label: '供应商' },
      { key: 'warehouseName', label: '收货仓' },
      { key: 'operatorName', label: '制单人' },
      { key: 'createdAt', label: '制单日期' },
      { key: 'receiveDate', label: '收货日期' },
      { key: 'totalAmount', label: '单据金额' },
      { key: 'reconcileStatus', label: '对账状态' },
      { key: 'actualAmount', label: '实际金额' },
      { key: 'auditBy', label: '审核人' },
      { key: 'auditAt', label: '审核日期' },
      { key: 'settleStatus', label: '结算状态' },
      { key: 'remark', label: '备注' },
    ];
    const receiptColShow = reactive({});
    RECEIPT_COLUMNS.forEach((c) => { receiptColShow[c.key] = true; });

    // 拼入库单列表的查询串（含各筛选项）
    function receiptQuery() {
      const q = new URLSearchParams({ page: receiptPage.value, size: receiptSize.value });
      if (receiptKeyword.value) q.set('keyword', receiptKeyword.value);
      if (receiptNo.value) q.set('receiptNo', receiptNo.value);
      if (receiptOrderNo.value) q.set('orderNo', receiptOrderNo.value);
      if (receiptProductName.value) q.set('productName', receiptProductName.value);
      if (receiptBarcode.value) q.set('barcode', receiptBarcode.value);
      if (receiptSupplierId.value) q.set('supplierId', receiptSupplierId.value);
      if (receiptWarehouseId.value) q.set('warehouseId', receiptWarehouseId.value);
      if (receiptOperator.value) q.set('operator', receiptOperator.value);
      if (receiptAuditBy.value) q.set('auditBy', receiptAuditBy.value);
      if (Number(receiptAuditStatus.value)) q.set('auditStatus', receiptAuditStatus.value);
      if (Number(receiptVoidStatus.value)) q.set('voidStatus', receiptVoidStatus.value);
      if (receiptDateMode.value) q.set('dateMode', receiptDateMode.value);
      if (receiptRemarkFilter.value) q.set('remark', receiptRemarkFilter.value);
      if (receiptDateFrom.value) q.set('dateFrom', receiptDateFrom.value);
      if (receiptDateTo.value) q.set('dateTo', receiptDateTo.value);
      if (receiptMinAmount.value !== '') q.set('minAmount', receiptMinAmount.value);
      if (receiptMaxAmount.value !== '') q.set('maxAmount', receiptMaxAmount.value);
      return q.toString();
    }

    // 取入库单列表：仓库与供应商下拉没加载就先加载
    async function loadPurchaseReceipts() {
      try {
        if (!whOptions.value.length) await loadWarehouseOptions();
        if (!suppliers.value.length) await loadSuppliers();
        const d = await request('/purchase-receipts?' + receiptQuery());
        receiptRows.value = d.records || []; receiptTotal.value = d.total;
        receiptSummary.value = d.summary || { amountSum: 0, qtySum: 0 };
        receiptChecked.value = [];
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 入库单列表回到第 1 页重查
    function reloadPurchaseReceipts() { receiptPage.value = 1; loadPurchaseReceipts(); }
    // 重置入库单的全部筛选条件
    function resetReceiptFilter() {
      receiptKeyword.value = ''; receiptNo.value = ''; receiptOrderNo.value = '';
      receiptProductName.value = ''; receiptBarcode.value = ''; receiptSupplierId.value = '';
      receiptWarehouseId.value = ''; receiptOperator.value = ''; receiptAuditBy.value = '';
      receiptAuditStatus.value = 0; receiptVoidStatus.value = 0; receiptDateMode.value = 'receive';
      receiptRemarkFilter.value = '';
      receiptDateFrom.value = monthStartStr(); receiptDateTo.value = todayStr();
      receiptMinAmount.value = ''; receiptMaxAmount.value = '';
      reloadPurchaseReceipts();
    }
    // 菜单分发用的别名，等价于加载入库单列表
    const loadPurchaseReceive = () => loadPurchaseReceipts();   // 兼容菜单分发

    const receiptAllChecked = computed(() =>
      receiptRows.value.length > 0 && receiptChecked.value.length === receiptRows.value.length);
    // 入库单全选/全不选
    function toggleAllReceipts(e) {
      receiptChecked.value = e.target.checked ? receiptRows.value.map((r) => r.id) : [];
    }
    // 勾选或取消勾选一张入库单
    function toggleReceiptCheck(id) {
      const i = receiptChecked.value.indexOf(id);
      if (i >= 0) receiptChecked.value.splice(i, 1); else receiptChecked.value.push(id);
    }
    // 入库单实际应付：优先用后端算的 payable，否则总额加费用再减优惠
    function receiptActualAmount(r) {
      if (r && r.payable != null) return Number(r.payable);
      return Number((Number(r.totalAmount || 0) + Number(r.purchaseFee || 0) - Number(r.roundOff || 0)).toFixed(2));
    }
    // 入库单审核状态文案
    function receiptAuditText(r) { return Number(r.status) === 2 ? '已审核' : '未审核'; }
    // 入库单结算状态文案（已结算/部分结算/未结算）
    function receiptSettleText(r) {
      const s = Number(r.settleStatus);
      return s === 1 ? '已结算' : (s === 2 ? '部分结算' : '未结算');
    }
    // 入库单对账状态文案
    function receiptReconcileText(r) { return Number(r.reconcileStatus) === 1 ? '已对账' : '未对账'; }

    // 入库单列表表尾合计：只算「当前页」这两个金额列
    // 口径说明：后端 receiptSummary 是全条件下所有单据的合计（列表上方那行文字用），
    // 表尾合计行贴在当前页表格下面，必须跟着这一页走，两者不要混用
    const receiptPageSum = computed(() => {
      const out = { total: 0, actual: 0 };
      (receiptRows.value || []).forEach((r) => {
        out.total += Number(r.totalAmount || 0);
        out.actual += Number(receiptActualAmount(r) || 0);
      });
      out.total = Number(out.total.toFixed(2));
      out.actual = Number(out.actual.toFixed(2));
      return out;
    });

    // 批量审核勾选的入库单
    async function auditSelectedReceipts() {
      if (!receiptChecked.value.length) { showToast('请先勾选要审核的单据', 'error'); return; }
      if (!await uiConfirm('确定审核选中的 ' + receiptChecked.value.length + ' 张入库单？')) return;
      try {
        const d = await request('/purchase-receipts/audit', {
          method: 'POST', body: JSON.stringify({ ids: receiptChecked.value }),
        });
        // 回包带跳过原因（skips），按原因归并成一句话：别家的单 / 已审核 / 已作废，一眼能分清
        const skips = d.skips || [];
        let msg = '已审核 ' + (d.audited || 0) + ' 张';
        if (skips.length) {
          const tally = {};
          skips.forEach((s) => { tally[s.reason] = (tally[s.reason] || 0) + 1; });
          msg += '，跳过 ' + skips.length + ' 张：' +
            Object.keys(tally).map((k) => k + ' ' + tally[k] + ' 张').join('、');
        }
        showToast(msg, (d.audited || 0) > 0 ? 'success' : 'error');
        loadPurchaseReceipts();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 按当前筛选导出入库单 CSV
    async function exportPurchaseReceipts() {
      try {
        await downloadBlob('/purchase-receipts/export/list?' + receiptQuery(), '采购入库单.csv');
        showToast('已导出 CSV，可用 Excel 打开');
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 打印勾选的入库单（没勾就用当前行）
    async function printSelectedReceipts() {
      let ids = receiptChecked.value.slice();
      if (!ids.length) {
        if (!receiptRows.value.length) { showToast('当前没有可打印的单据', 'error'); return; }
        ids = [receiptRows.value[0].id];
      }
      try {
        const docs = [];
        for (const id of ids) docs.push(await request('/purchase-receipts/' + id));
        const parts = [];
        for (let i = 0; i < docs.length; i++) {
          const one = await docPrintHtml('receipt', docs[i]);
          parts.push(one + (i < docs.length - 1 ? '<div style="page-break-after:always"></div>' : ''));
        }
        openPrintWindow(receiptRows.value[0]?.receiptNo || '采购入库单', parts.join(''));
        for (const id of ids) request('/purchase-receipts/' + id + '/print', { method: 'POST' }).catch(() => {});
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 查看选中入库单的关联单据（采购单、结算单等）
    function showReceiptRelated() {
      const id = receiptChecked.value.length ? receiptChecked.value[0] : receiptRows.value[0]?.id;
      const row = receiptRows.value.find((r) => Number(r.id) === Number(id));
      if (!row) { showToast('请先勾选或选择一张单据', 'error'); return; }
      showToast(row.orderNo
        ? '单据 ' + row.receiptNo + ' 来源采购订单：' + row.orderNo
        : '单据 ' + row.receiptNo + ' 为直接入库，无关联订单');
    }

