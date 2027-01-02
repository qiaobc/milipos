/* ===== 拆分片段：18-stocktake.js =====
   本段：库存盘点单、新建盘点、盘点工作区、盘点差异单、快速盘点
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 库存盘点单（全店 / 类别 / 品牌 / 供应商）+ 快速盘点 ----------
    const CHECK_COLUMNS = [
      { key: 'checkNo', label: '盘点单号' }, { key: 'scopeText', label: '盘点类型' },
      { key: 'scopeName', label: '盘点范围' }, { key: 'storeName', label: '盘点机构' },
      { key: 'warehouseName', label: '盘点仓库' }, { key: 'checkDate', label: '盘点日期' },
      { key: 'itemCount', label: '明细数' }, { key: 'totalBookQty', label: '账面数量' },
      { key: 'totalActualQty', label: '实盘数量' }, { key: 'diffQty', label: '差异数量' },
      { key: 'diffAmount', label: '盈亏金额' }, { key: 'status', label: '状态' },
      { key: 'operatorName', label: '制单人' }, { key: 'auditBy', label: '审核人' },
      { key: 'auditAt', label: '审核日期' }, { key: 'remark', label: '备注' },
    ];
    const CHECK_SCOPES = [
      { value: 1, label: '全店盘点' }, { value: 2, label: '类别盘点' },
      { value: 3, label: '品牌盘点' }, { value: 4, label: '供应商盘点' },
    ];
    const ckColShow = reactive(Object.assign(
      Object.fromEntries(CHECK_COLUMNS.map((c) => [c.key, false])),
      {
        checkNo: true, scopeName: true, checkDate: true,
        diffQty: true, diffAmount: true, status: true,
      },
    ));
    const ckColOpen = ref(false);
    const ckFilterOpen = ref(true);

    const stockChecks = ref([]); const stockCheckTotal = ref(0);
    const ckSummary = reactive({ amount: 0, qty: 0 });
    const ckChecked = ref([]);
    const checkPage = ref(1); const checkSize = ref(20);
    const ckNo = ref(''); const ckWarehouseId = ref(''); const ckScope = ref('');
    const ckAuditStatus = ref(0); const ckOperator = ref(''); const ckAuditBy = ref('');
    const ckScopeName = ref(''); const ckRemark = ref('');
    const ckMinAmount = ref(null); const ckMaxAmount = ref(null);
    const ckDateFrom = ref(monthStartStr()); const ckDateTo = ref(todayStr());
    const ckStores = ref([]); const ckScopeOptions = ref([]);
    const isHqUser = computed(() => !!userInfo.isHeadquarters || !!userInfo.isSuper);

    // 数量显示统一保留两位
    function qtyText(v) { return money2(v); }
    const ckWarehouses = computed(() => whOptions.value || []);

    // 加载盘点页要用的仓库与门店下拉
    async function loadCkMeta() {
      try { if (!whOptions.value.length) await loadWarehouseOptions(); } catch (e) { /* 忽略 */ }
      try { ckStores.value = await request('/stores/options'); } catch (e) { ckStores.value = []; }
    }

    // 拼盘点单查询串
    function checkQuery() {
      const q = new URLSearchParams({ page: checkPage.value, size: checkSize.value });
      if (ckNo.value) q.set('checkNo', ckNo.value);
      if (ckWarehouseId.value) q.set('warehouseId', ckWarehouseId.value);
      if (ckScope.value) q.set('scope', ckScope.value);
      if (Number(ckAuditStatus.value) > 0) q.set('auditStatus', ckAuditStatus.value);
      if (ckOperator.value) q.set('operator', ckOperator.value);
      if (ckAuditBy.value) q.set('auditBy', ckAuditBy.value);
      if (ckScopeName.value) q.set('keyword', ckScopeName.value);
      if (ckRemark.value) q.set('remark', ckRemark.value);
      if (ckMinAmount.value !== null && ckMinAmount.value !== '') q.set('minAmount', ckMinAmount.value);
      if (ckMaxAmount.value !== null && ckMaxAmount.value !== '') q.set('maxAmount', ckMaxAmount.value);
      if (ckDateFrom.value) q.set('dateFrom', ckDateFrom.value);
      if (ckDateTo.value) q.set('dateTo', ckDateTo.value);
      return q;
    }

    // 取盘点单分页列表
    async function loadStockChecks() {
      try {
        const d = await request('/stock-checks?' + checkQuery());
        stockChecks.value = d.records || [];
        stockCheckTotal.value = d.total || 0;
        ckSummary.amount = Number(d.summary?.amount || 0);
        ckSummary.qty = Number(d.summary?.qty || 0);
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 盘点列表回到第 1 页重查
    function reloadStockChecks() { checkPage.value = 1; loadStockChecks(); }
    // 重置盘点单筛选条件
    function resetCheckFilter() {
      ckNo.value = ''; ckWarehouseId.value = ''; ckScope.value = '';
      ckAuditStatus.value = 0; ckOperator.value = ''; ckAuditBy.value = '';
      ckScopeName.value = ''; ckRemark.value = ''; ckMinAmount.value = null; ckMaxAmount.value = null;
      ckDateFrom.value = monthStartStr(); ckDateTo.value = todayStr();
      reloadStockChecks();
    }
    // 勾选/取消一张盘点单
    function toggleCheckCheck(id) {
      const i = ckChecked.value.indexOf(id);
      if (i >= 0) ckChecked.value.splice(i, 1); else ckChecked.value.push(id);
    }
    const ckAllChecked = computed(() => stockChecks.value.length > 0 && ckChecked.value.length === stockChecks.value.length);
    // 盘点单全选/全不选
    function toggleAllChecks() {
      ckChecked.value = ckAllChecked.value ? [] : stockChecks.value.map((r) => r.id);
    }
    // 批量审核勾选的盘点单（按盘盈盘亏调库存）
    async function auditSelectedChecks() {
      const rows = stockChecks.value.filter((r) => ckChecked.value.includes(r.id) && Number(r.status) !== 2);
      if (!rows.length) { showToast('请先勾选要审核的盘点单', 'error'); return; }
      if (!await uiConfirm(`审核选中的 ${rows.length} 张盘点单？将按盘盈盘亏调整库存。`)) return;
      try {
        for (const r of rows) await request('/stock-checks/' + r.id + '/audit', { method: 'POST' });
        showToast(`已审核 ${rows.length} 张盘点单，库存已调整`);
        ckChecked.value = []; loadStockChecks(); loadInventory();
      } catch (e) { showToast(e.message, 'error'); loadStockChecks(); }
    }
    // 审核单张盘点单
    async function auditCheckRow(row) {
      if (!row || Number(row.status) === 2) return;
      if (!await uiConfirm(`审核盘点单「${row.checkNo}」？将按盘盈盘亏调整库存。`)) return;
      try {
        await request('/stock-checks/' + row.id + '/audit', { method: 'POST' });
        showToast('盘点单已审核，库存已按实盘调整');
        loadStockChecks(); loadInventory();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除盘点单（二次确认）
    async function deleteCheckRow(row) {
      if (!row) return;
      if (!await uiConfirm(`确定删除盘点单「${row.checkNo}」吗？`)) return;
      try {
        await request('/stock-checks/' + row.id, { method: 'DELETE' });
        showToast('盘点单已删除');
        loadStockChecks();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 按筛选导出盘点单 CSV
    async function exportStockChecks() {
      try {
        await downloadBlob('/stock-checks/export/list?' + checkQuery(), '库存盘点单.csv');
        showToast('已导出 CSV，可用 Excel 打开');
      } catch (e) { showToast(e.message, 'error'); }
    }

    // ---- 新建盘点单弹窗 ----
    const checkNewModal = ref(false);
    const ckNew = reactive({
      mode: 'blank', storeId: 0, warehouseId: 0, checkScope: 1, scopeId: 0,
      bizMode: 2, lockStock: false, actualAsBook: false, checkDate: todayStr(), remark: '',
    });
    const ckNewWarehouses = computed(() => (whOptions.value || []).filter(
      (w) => Number(w.storeId) === Number(ckNew.storeId) || Number(w.storeId) === 0,
    ));
    const checkScopeLabel = computed(() => ({ 2: '盘点类别', 3: '盘点品牌', 4: '盘点供应商' }[ckNew.checkScope] || '范围'));
    // 打开新建盘点单，默认取当前门店
    async function openCheckNew() {
      await loadCkMeta();
      ckNew.storeId = Number(currentStoreId.value) || (ckStores.value[0]?.id ?? 0);
      const whs = (whOptions.value || []).filter((w) => Number(w.storeId) === Number(ckNew.storeId));
      ckNew.warehouseId = whs[0]?.id ?? (whOptions.value[0]?.id ?? 0);
      ckNew.checkScope = 1; ckNew.scopeId = 0;
      ckNew.mode = 'blank';
      ckNew.bizMode = 2; ckNew.lockStock = false; ckNew.actualAsBook = false;
      ckNew.checkDate = todayStr(); ckNew.remark = '';
      ckScopeOptions.value = [];
      checkNewModal.value = true;
    }
    watch(() => ckNew.checkScope, async (v) => {
      ckNew.scopeId = 0; ckScopeOptions.value = [];
      if (v === 2) ckScopeOptions.value = await request('/product-categories/options').catch(() => []);
      else if (v === 3) ckScopeOptions.value = await request('/brands').catch(() => []);
      else if (v === 4) ckScopeOptions.value = await request('/suppliers').catch(() => []);
    });
    watch(() => ckNew.storeId, () => {
      const whs = ckNewWarehouses.value;
      if (!whs.some((w) => Number(w.id) === Number(ckNew.warehouseId))) ckNew.warehouseId = whs[0]?.id ?? 0;
    });
    // 按「新建盘点」的设置生成盘点单（可空白或按范围带出商品）
    async function createCheckFromNew() {
      if (!ckNew.warehouseId) { showToast('请选择盘点仓库', 'error'); return; }
      const blank = ckNew.mode === 'blank';
      if (!blank && ckNew.checkScope > 1 && ckNew.checkScope < 5 && !ckNew.scopeId) {
        showToast('请选择' + checkScopeLabel.value, 'error'); return;
      }
      try {
        const d = await request('/stock-checks', { method: 'POST', body: JSON.stringify({
          mode: blank ? 'blank' : 'scope',
          storeId: ckNew.storeId, warehouseId: ckNew.warehouseId,
          checkScope: blank ? 1 : ckNew.checkScope, scopeId: blank ? 0 : ckNew.scopeId,
          bizMode: ckNew.bizMode, lockStock: ckNew.lockStock ? 1 : 0,
          actualAsBook: blank ? 0 : (ckNew.actualAsBook ? 1 : 0),
          checkDate: ckNew.checkDate, remark: ckNew.remark,
        }) });
        checkNewModal.value = false;
        showToast(blank
          ? `盘点单 ${d.checkNo} 已建（空白），请扫码或检索逐个录入商品与实盘数量`
          : `盘点单 ${d.checkNo} 已生成，共 ${d.itemCount} 个商品，请录入实盘数量`);
        await loadStockChecks();
        await openCheckDetail({ id: d.id });
      } catch (e) { showToast(e.message, 'error'); }
    }

    // ---- 盘点单工作区 ----
    const checkModal = ref(false);
    const checkScanBarcode = ref('');
    const checkItemKeyword = ref('');
    const checkOnlyDiff = ref(false);
    const checkSaving = ref(false);
    const checkProductSearch = ref('');
    const checkSearchHits = ref([]);
    // 盘点单的空单据结构
    const emptyCheckForm = () => ({
      id: null, checkNo: '', checkType: 2, scope: 1, scopeText: '', scopeName: '',
      storeName: '', warehouseId: 0, warehouseName: '', checkDate: '', bizText: '', lockText: '',
      status: 1, statusText: '盘点中', operatorName: '', auditBy: '', auditAt: '', remark: '', items: [],
    });
    const checkForm = reactive(emptyCheckForm());
    const checkFilteredItems = computed(() => {
      const kw = (checkItemKeyword.value || '').trim().toLowerCase();
      let list = checkForm.items || [];
      if (checkOnlyDiff.value) list = list.filter((it) => Number(it.actualQty || 0) !== Number(it.bookQty || 0));
      if (!kw) return list;
      return list.filter((it) => [it.productName, it.productCode, it.barcode]
        .some((v) => String(v || '').toLowerCase().includes(kw)));
    });
    const checkItemPage = ref(1);
    const checkItemPageSize = ref(50);
    const checkItemPageCount = computed(() => Math.max(1, Math.ceil(checkFilteredItems.value.length / checkItemPageSize.value)));
    const checkPagedItems = computed(() => {
      const start = (checkItemPage.value - 1) * checkItemPageSize.value;
      return checkFilteredItems.value.slice(start, start + checkItemPageSize.value);
    });
    watch(checkFilteredItems, () => {
      if (checkItemPage.value > checkItemPageCount.value) checkItemPage.value = 1;
    });
    const checkBookTotal = computed(() => checkForm.items.reduce((s, it) => s + Number(it.bookQty || 0), 0));
    const checkActualTotal = computed(() => checkForm.items.reduce((s, it) => s + Number(it.actualQty || 0), 0));
    const checkDiffTotal = computed(() => checkActualTotal.value - checkBookTotal.value);
    const checkAmountTotal = computed(() => checkForm.items.reduce(
      (s, it) => s + (Number(it.actualQty || 0) - Number(it.bookQty || 0)) * Number(it.costPrice || 0), 0,
    ));

    // 打开盘点单详情（进入盘点作业界面）
    async function openCheckDetail(row) {
      try {
      docCapture();
        const d = await request('/stock-checks/' + row.id);
        Object.assign(checkForm, emptyCheckForm(), d, { items: d.items || [] });
        checkScanBarcode.value = ''; checkItemKeyword.value = '';
        checkOnlyDiff.value = false; checkProductSearch.value = ''; checkSearchHits.value = []; checkItemPage.value = 1; checkSaving.value = false;
        openDocTab('check');
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 重新拉当前盘点单（别人同时改动时用）
    async function refreshCurrentCheck() {
      if (!checkForm.id) return;
      try {
        const d = await request('/stock-checks/' + checkForm.id);
        Object.assign(checkForm, emptyCheckForm(), d, { items: d.items || [] });
        await loadStockChecks();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 组装盘点明细提交体（只取商品与实际数量）
    function checkPayloadItems() {
      return checkForm.items.map((it) => ({ productId: Number(it.productId), actualQty: Number(it.actualQty || 0) }));
    }
    // 保存当前盘点单；已审核的不能改，保存中不重复提交
    async function saveCurrentCheck(silent) {
      if (!checkForm.id) { showToast('盘点单尚未生成', 'error'); return false; }
      if (Number(checkForm.status) === 2) { showToast('已审核的盘点单不能修改，请先反审核', 'error'); return false; }
      if (checkSaving.value) return false;
      checkSaving.value = true;
      try {
        const d = await request('/stock-checks/' + checkForm.id, { method: 'PUT', body: JSON.stringify({ items: checkPayloadItems() }) });
        if (!silent) showToast(`盘点单已保存，共 ${d.itemCount} 项，盈亏金额 ${money(d.diffAmount)}`);
        await refreshCurrentCheck();
        return true;
      } catch (e) { showToast(e.message, 'error'); return false; }
      finally { checkSaving.value = false; }
    }
    // 审核当前盘点单：先静默保存再审核，按盘盈盘亏调库存
    async function auditCurrentCheck() {
      if (!checkForm.id) return;
      if (!await uiConfirm(`审核盘点单「${checkForm.checkNo}」？将按盘盈盘亏调整库存，共 ${checkForm.items.length} 项。`)) return;
      const ok = await saveCurrentCheck(true);
      if (!ok) return;
      try {
        await request('/stock-checks/' + checkForm.id + '/audit', { method: 'POST' });
        showToast('盘点单已审核，库存已按实盘调整');
        await refreshCurrentCheck(); loadInventory();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 反审核盘点单：库存差异全部回滚
    async function unauditCurrentCheck() {
      if (!checkForm.id) return;
      if (!await uiConfirm(`反审核盘点单「${checkForm.checkNo}」？库存差异将全部回滚。`)) return;
      try {
        await request('/stock-checks/' + checkForm.id + '/unaudit', { method: 'POST' });
        showToast('已反审核，库存差异已回滚');
        await refreshCurrentCheck(); loadInventory();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除当前盘点单：已审核的要先反审核
    async function deleteCurrentCheck() {
      if (!checkForm.id) { checkModal.value = false; return; }
      if (Number(checkForm.status) === 2) { showToast('已审核单据不能删除，需先反审核', 'error'); return; }
      if (!await uiConfirm(`确定删除盘点单「${checkForm.checkNo}」吗？`)) return;
      try {
        await request('/stock-checks/' + checkForm.id, { method: 'DELETE' });
        showToast('盘点单已删除');
        checkModal.value = false; loadStockChecks();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 在盘点单之间按列表顺序切上/下一张
    function navigateCheck(step) {
      const list = stockChecks.value;
      if (!list.length) return;
      const idx = list.findIndex((r) => Number(r.id) === Number(checkForm.id));
      const next = list[idx + step];
      if (!next) { showToast(step < 0 ? '已经是第一条' : '已经是最后一条'); return; }
      openCheckDetail(next);
    }
    // 把当前盘点明细导成 CSV
    async function exportCurrentCheck() {
      if (!checkForm.items.length) { showToast('没有可导出的盘点明细', 'error'); return; }
      const head = ['商品编码', '条码', '商品名称', '规格', '单位', '账面数量', '实盘数量', '差异数量', '成本价', '盈亏金额'];
      const lines = [head.join(',')];
      for (const it of checkForm.items) {
        const diff = Number(it.actualQty || 0) - Number(it.bookQty || 0);
        lines.push([
          it.productCode, it.barcode || '', String(it.productName || '').replace(/[,\r\n]/g, ' '),
          it.spec || '', it.unitName || '', it.bookQty, it.actualQty, diff,
          Number(it.costPrice || 0).toFixed(2), (diff * Number(it.costPrice || 0)).toFixed(2),
        ].join(','));
      }
      const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `盘点单-${checkForm.checkNo || 'new'}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
      showToast('已导出盘点明细');
    }
    // 一键把全部实盘数量填成账面数量（没差异）
    function fillAllCheckBook() {
      checkForm.items.forEach((it) => { it.actualQty = Number(it.bookQty || 0); });
      showToast('已把全部实盘数量填成账面数量');
    }
    // 一键把全部实盘数量清零（全盘亏）
    function fillAllCheckZero() {
      checkForm.items.forEach((it) => { it.actualQty = 0; });
      showToast('已把全部实盘数量清零');
    }
    // 从盘点明细里去掉一个商品
    function removeCheckItem(it) {
      const i = checkForm.items.findIndex((x) => Number(x.productId) === Number(it.productId));
      if (i >= 0) checkForm.items.splice(i, 1);
    }
    // 把搜索结果加进盘点明细；已存在就提示不重复加
    function pushCheckItemFromHit(hit) {
      if (checkForm.items.some((x) => Number(x.productId) === Number(hit.productId))) {
        showToast(`「${hit.productName}」已在盘点明细里`);
        return false;
      }
      checkForm.items.push({
        productId: hit.productId, productCode: hit.productCode, barcode: hit.barcode,
        productName: hit.productName, spec: hit.spec, unitName: hit.unitName,
        bookQty: hit.bookQty, actualQty: 0, costPrice: hit.costPrice,
      });
      return true;
    }
    // 从搜索结果加盘点行并清空搜索框
    function addCheckItemFromSearch(hit) {
      if (pushCheckItemFromHit(hit)) {
        showToast(`已加入「${hit.productName}」，账面 ${qtyText(hit.bookQty)}`);
        checkProductSearch.value = '';
        checkSearchHits.value = [];
      }
    }
    // 按关键词搜可盘点的商品（带账面数量）
    async function searchCheckProducts() {
      const kw = String(checkProductSearch.value || '').trim();
      if (!kw) { checkSearchHits.value = []; return; }
      try {
        const d = await request('/stock-checks/quick-products?' + new URLSearchParams({
          warehouseId: checkForm.warehouseId, keyword: kw, size: 8,
        }));
        checkSearchHits.value = d.records || [];
        if (!checkSearchHits.value.length) showToast('没有匹配的商品', 'error');
      } catch (e) { showToast(e.message, 'error'); }
    }
    /** 盘点：统一商品选择器多选加入（按商品 id 取本仓账面数） */
    async function openCheckProdPicker() {
      return openProdPicker('check', '', {
        title: '加入盘点单',
        onPick: async (list) => {
          let added = 0;
          for (const p of list) {
            if (checkForm.items.some((x) => Number(x.productId) === Number(p.id))) {
              showToast(`「${p.name}」已在盘点明细里`);
              continue;
            }
            let hit = null;
            try {
              const d = await request('/stock-checks/quick-products?' + new URLSearchParams({
                warehouseId: checkForm.warehouseId, keyword: p.barcode || p.sku || p.name, size: 20,
              }));
              hit = (d.records || []).find((r) => Number(r.productId) === Number(p.id)) || null;
            } catch (e) { hit = null; }
            const ok = pushCheckItemFromHit(hit || {
              productId: p.id, productCode: p.sku, barcode: p.barcode, productName: p.name,
              spec: p.spec, unitName: p.unitName, bookQty: 0, costPrice: p.costPrice,
            });
            if (ok) added += 1;
          }
          if (added > 0) showToast(added > 1 ? `已加入 ${added} 个商品，填实盘数量即可` : '已加入商品，填实盘数量即可');
        },
      });
    }
    // 扫码加盘点行：扫到就加入并带出账面数量
    async function scanAddCheckItem() {
      const code = (checkScanBarcode.value || '').trim();
      if (!code) return;
      try {
        const d = await request('/stock-checks/quick-products?' + new URLSearchParams({
          warehouseId: checkForm.warehouseId, keyword: code, size: 5,
        }));
        const hit = (d.records || []).find((r) => r.barcode === code || r.productCode === code) || (d.records || [])[0];
        if (!hit) { showToast('没有找到条码/编码为「' + code + '」的商品', 'error'); return; }
        if (pushCheckItemFromHit(hit)) showToast(`已加入「${hit.productName}」，账面 ${qtyText(hit.bookQty)}`);
        checkScanBarcode.value = '';
      } catch (e) { showToast(e.message, 'error'); }
    }

    // ---- 盘点差异单（已审核盘点单的账面 / 实盘 / 差异明细） ----
    const ckdDateFrom = ref(monthStartStr()); const ckdDateTo = ref(todayStr());
    const ckdWarehouseId = ref(''); const ckdKeyword = ref('');
    const ckdOnlyDiff = ref(true); const ckdFilterOpen = ref(true);
    const ckdRows = ref([]); const ckdTotal = ref(0);
    const ckdPage = ref(1); const ckdSize = ref(50);
    const ckdSummary = reactive({ checkCount: 0, gainQty: 0, gainAmount: 0, lossQty: 0, lossAmount: 0, netQty: 0, netAmount: 0 });
    // 拼盘点差异报表查询串
    function ckdQuery() {
      const q = new URLSearchParams({ page: ckdPage.value, size: ckdSize.value, onlyDiff: ckdOnlyDiff.value ? 1 : 0 });
      if (ckdDateFrom.value) q.set('from', ckdDateFrom.value);
      if (ckdDateTo.value) q.set('to', ckdDateTo.value);
      if (ckdWarehouseId.value) q.set('warehouseId', ckdWarehouseId.value);
      if (ckdKeyword.value) q.set('keyword', ckdKeyword.value);
      return q;
    }
    // 取盘点差异报表
    async function loadCheckDiff() {
      try {
        const d = await request('/stock-checks/diff-report?' + ckdQuery());
        ckdRows.value = d.records || []; ckdTotal.value = Number(d.total || 0);
        Object.assign(ckdSummary, d.totals || {});
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 差异报表按当前条件重查（分页组件调用）
    function loadCheckDiffPage() { loadCheckDiff(); }
    // 差异报表回到第 1 页重查
    function reloadCheckDiff() { ckdPage.value = 1; loadCheckDiff(); }
    // 重置差异报表筛选（默认本月至今、只看有差异）
    function resetCheckDiffFilter() {
      ckdDateFrom.value = monthStartStr(); ckdDateTo.value = todayStr();
      ckdWarehouseId.value = ''; ckdKeyword.value = ''; ckdOnlyDiff.value = true;
      reloadCheckDiff();
    }
    // 差异报表的区间文案
    function ckdRangeText() {
      const from = ckdDateFrom.value || '最早'; const to = ckdDateTo.value || '至今';
      return `${from} ~ ${to}`;
    }
    // 打印盘点差异报表（一次取 1000 行）
    async function printCheckDiff() {
      try {
        const q = ckdQuery(); q.set('page', 1); q.set('size', 1000);
        const d = await request('/stock-checks/diff-report?' + q);
        const rows = d.records || [];
        if (!rows.length) { showToast('当前条件下没有差异明细，无法打印', 'error'); return; }
        const t = d.totals || {};
        const body = rows.map((r, i) => `
          <tr>
            <td class="num">${i + 1}</td>
            <td>${printEsc(r.checkNo)}</td>
            <td>${printEsc(r.checkDate)}</td>
            <td>${printEsc(r.warehouseName || '-')}</td>
            <td>${printEsc(r.barcode || '-')}</td>
            <td>${printEsc(r.productName)}</td>
            <td>${printEsc([r.spec, r.unitName].filter(Boolean).join('/') || '-')}</td>
            <td class="num">${qtyText(r.bookQty)}</td>
            <td class="num">${qtyText(r.actualQty)}</td>
            <td class="num">${Number(r.diffQty) > 0 ? '+' : ''}${qtyText(r.diffQty)}</td>
            <td class="num">${money(r.costPrice)}</td>
            <td class="num">${money(r.diffAmount)}</td>
          </tr>`).join('');
        const storeText = (ckStores.value.find((s) => Number(s.id) === Number(currentStoreId.value)) || {}).name || '零售系统';
        const html = `<h1>盘 点 差 异 单</h1>
          <div class="sub">${printEsc(storeText)} · 盘点差异统计（仅统计已审核盘点单）</div>
          <div class="meta">
            <div>统计区间：${printEsc(ckdRangeText())}</div>
            <div>盘点仓库：${printEsc(ckdWarehouseId.value ? ((ckWarehouses.value.find((w) => Number(w.id) === Number(ckdWarehouseId.value)) || {}).name || '-') : '全部')}</div>
            <div>差异单据：${Number(t.checkCount || 0)} 张</div>
            <div>差异明细：${rows.length} 行</div>
            <div>打印时间：${printEsc(fmtTime(new Date()))}</div>
          </div>
          <table>
            <thead><tr>
              <th class="num" style="width:30px">序号</th><th style="width:112px">盘点单号</th><th style="width:68px">盘点日期</th>
              <th style="width:60px">仓库</th><th style="width:76px">条码</th><th>商品名称</th>
              <th style="width:64px">规格/单位</th>
              <th class="num" style="width:44px">账面</th><th class="num" style="width:44px">实盘</th>
              <th class="num" style="width:44px">差异</th><th class="num" style="width:50px">进价</th>
              <th class="num" style="width:64px">盈亏金额</th>
            </tr></thead>
            <tbody>${body}</tbody>
          </table>
          <div class="sum">
            <span>盘盈：${qtyText(t.gainQty)} 件 / ¥${money(t.gainAmount)}</span>
            <span>盘亏：${qtyText(Math.abs(Number(t.lossQty || 0)))} 件 / ¥${money(Math.abs(Number(t.lossAmount || 0)))}</span>
            <span>净差异：${qtyText(t.netQty)} 件 / ¥${money(t.netAmount)}</span>
          </div>
          ${docSignFoot([
            { who: '', label: '制表人' },
            { who: '', label: '仓库主管' },
            { who: '', label: '财务复核' },
            { who: '', label: '门店负责人' },
          ], '')}`;
        openPrintWindow('盘点差异单', html);
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 导出盘点差异报表 CSV（一次取 1000 行）
    async function exportCheckDiff() {
      try {
        const q = ckdQuery(); q.set('page', 1); q.set('size', 1000);
        const d = await request('/stock-checks/diff-report?' + q);
        const rows = d.records || [];
        if (!rows.length) { showToast('当前条件下没有差异明细', 'error'); return; }
        const head = ['盘点单号', '盘点日期', '仓库', '条码', '商品编码', '商品名称', '规格', '单位',
          '账面数量', '实盘数量', '差异数量', '进价', '盈亏金额', '审核时间'];
        const lines = [head.join(',')];
        for (const r of rows) {
          lines.push([r.checkNo, r.checkDate, r.warehouseName, r.barcode,
            r.productCode, String(r.productName || '').replace(/[,\r\n]/g, ' '), String(r.spec || '').replace(/[,\r\n]/g, ' '),
            r.unitName, r.bookQty, r.actualQty, r.diffQty, r.costPrice, r.diffAmount, r.auditTime || ''].join(','));
        }
        const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `盘点差异单_${ckdDateFrom.value || '全部'}_${ckdDateTo.value || '至今'}.csv`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 3000);
        showToast('已导出 CSV');
      } catch (e) { showToast(e.message, 'error'); }
    }

    // ---- 快速盘点 ----
    const qcRows = ref([]); const qcTotal = ref(0);
    const qcPage = ref(1); const qcSize = ref(50);
    const qcChecked = ref([]); const qcActual = reactive({});
    const qcWarehouseId = ref(''); const qcBarcode = ref(''); const qcCode = ref('');
    const qcProductName = ref(''); const qcCategoryId = ref('');
    const qcOnlyStock = ref(1); const qcBizMode = ref(2); const qcRemark = ref('');
    const qcFilterOpen = ref(true);
    const qcCategories = computed(() => (categoryOptions.value || []));

    // 确保快速盘点有默认作业仓（没选就取本门店默认仓）
    async function ensureQcWarehouse() {
      if (!whOptions.value.length) await loadWarehouseOptions();
      if (!qcWarehouseId.value) {
        const own = (whOptions.value || []).filter((w) => Number(w.storeId) === Number(currentStoreId.value));
        qcWarehouseId.value = own[0]?.id ?? (whOptions.value[0]?.id ?? '');
      }
    }
    // 加载快速盘点列表（按仓库与类别，可选只看有库存的）
    async function loadQuickCheck() {
      try {
        await ensureQcWarehouse();
        if (!qcCategories.value.length) {
          categoryOptions.value = await request('/product-categories/options').catch(() => []);
        }
        const q = new URLSearchParams({ page: qcPage.value, size: qcSize.value, warehouseId: qcWarehouseId.value || '', onlyStock: qcOnlyStock.value });
        if (qcBarcode.value) q.set('barcode', qcBarcode.value);
        if (qcCode.value) q.set('code', qcCode.value);
        if (qcProductName.value) q.set('productName', qcProductName.value);
        if (qcCategoryId.value) q.set('categoryId', qcCategoryId.value);
        const d = await request('/stock-checks/quick-products?' + q);
        qcRows.value = d.records || [];
        qcTotal.value = d.total || 0;
        if (d.warehouseId) qcWarehouseId.value = d.warehouseId;
        const ids = qcRows.value.map((r) => r.productId);
        Object.keys(qcActual).forEach((k) => { if (!ids.includes(Number(k))) delete qcActual[k]; });
        qcRows.value.forEach((r) => { if (qcActual[r.productId] === undefined) qcActual[r.productId] = r.bookQty; });
        qcChecked.value = qcChecked.value.filter((id) => ids.includes(id));
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 快速盘点回到第 1 页并清掉勾选重查
    function reloadQuickCheck() { qcPage.value = 1; qcChecked.value = []; loadQuickCheck(); }
    // 重置快速盘点的筛选条件
    function resetQuickCheck() {
      qcBarcode.value = ''; qcCode.value = ''; qcProductName.value = '';
      qcCategoryId.value = ''; qcOnlyStock.value = 1; qcRemark.value = ''; qcBizMode.value = 2;
      reloadQuickCheck();
    }
    // 勾选/取消一行；勾上时把实盘数默认填成账面数
    function toggleQuickRow(r) {
      const i = qcChecked.value.indexOf(r.productId);
      if (i >= 0) qcChecked.value.splice(i, 1);
      else {
        if (qcActual[r.productId] === undefined) qcActual[r.productId] = r.bookQty;
        qcChecked.value.push(r.productId);
      }
    }
    // 确保某行被勾选（扫码命中时用）
    function ensureQuickRow(r) {
      if (!qcChecked.value.includes(r.productId)) qcChecked.value.push(r.productId);
    }
    const qcAllChecked = computed(() => qcRows.value.length > 0 && qcChecked.value.length === qcRows.value.length);
    // 快速盘点全选/全不选，全选时补上默认实盘数
    function toggleAllQuickRows() {
      if (qcAllChecked.value) { qcChecked.value = []; return; }
      qcChecked.value = qcRows.value.map((r) => {
        if (qcActual[r.productId] === undefined) qcActual[r.productId] = r.bookQty;
        return r.productId;
      });
    }
    // 把勾选行的实盘数都填成账面数
    function fillQuickCheckBook() {
      qcChecked.value.forEach((id) => {
        const row = qcRows.value.find((r) => r.productId === id);
        if (row) qcActual[id] = row.bookQty;
      });
      showToast('已把勾选行的实盘数量填成账面数量');
    }
    // 按商品 id 取快速盘点的行数据
    function qcRowOf(id) { return qcRows.value.find((r) => r.productId === id); }
    // 快速盘点差异：实盘减账面（没填按账面算）
    function qcDiff(r) { return Number(qcActual[r.productId] ?? r.bookQty) - Number(r.bookQty || 0); }
    // 差异金额：差异数量 × 成本价
    function qcDiffAmount(r) { return qcDiff(r) * Number(r.costPrice || 0); }
    // 差异的样式：盘盈绿、盘亏红
    function qcDiffClass(r) { const d = qcDiff(r); return d > 0 ? 'txt-ok' : (d < 0 ? 'txt-bad' : ''); }
    const qcGainQty = computed(() => qcChecked.value.reduce((s, id) => {
      const r = qcRowOf(id); if (!r) return s; const d = qcDiff(r); return d > 0 ? s + d : s;
    }, 0));
    const qcLossQty = computed(() => qcChecked.value.reduce((s, id) => {
      const r = qcRowOf(id); if (!r) return s; const d = qcDiff(r); return d < 0 ? s + d : s;
    }, 0));
    const qcTotalAmount = computed(() => qcChecked.value.reduce((s, id) => {
      const r = qcRowOf(id); return r ? s + qcDiffAmount(r) : s;
    }, 0));

    // 提交快速盘点：勾选行必填实盘数，可带自动审核
    async function submitQuickCheck(autoAudit) {
      if (!qcChecked.value.length) { showToast('请先勾选要盘点的商品', 'error'); return; }
      const items = qcChecked.value.map((id) => ({ productId: Number(id), actualQty: Number(qcActual[id] ?? 0) }));
      const bad = items.find((i) => !(i.actualQty >= 0));
      if (bad) { showToast('实盘数量不能为负数', 'error'); return; }
      if (!await uiConfirm(autoAudit
        ? `保存并直接审核 ${items.length} 项？库存会立即按实盘数量调整。`
        : `保存 ${items.length} 项为盘点单？保存后需审核才调整库存。`)) return;
      try {
        const d = await request('/stock-checks/quick', { method: 'POST', body: JSON.stringify({
          warehouseId: qcWarehouseId.value, items, remark: qcRemark.value,
          bizMode: qcBizMode.value, autoAudit: autoAudit ? 1 : 0,
        }) });
        showToast(autoAudit
          ? `盘点单 ${d.checkNo} 已保存并审核，库存已调整`
          : `盘点单 ${d.checkNo} 已保存，请到「库存盘点单」审核`);
        qcChecked.value = [];
        await loadQuickCheck();
        if (autoAudit) loadInventory();
      } catch (e) { showToast(e.message, 'error'); }
    }

