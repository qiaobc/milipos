/* ===== 拆分片段：16-purchase-return.js =====
   本段：采购退货单浏览与详情、退货工作区、退货机构检索、引用入库单
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 采购退货单（默认浏览，支持多条件检索、详情、打印） ----------
    // ---------- 采购退货单（与验收入库单同一套版式，方向相反：退库出库） ----------
    const RETURN_COLUMNS = [
      { key: 'returnNo', label: '单据编号' },
      { key: 'auditStatus', label: '审核状态' },
      // 1.33.5：退货改成「审核后才冲减」，列表要能看出这张单到底动没动库存和应付
      { key: 'stockPosted', label: '库存/应付' },
      { key: 'supplierCode', label: '供应商编码' },
      { key: 'supplierName', label: '供应商' },
      { key: 'warehouseName', label: '退货仓' },
      { key: 'operatorName', label: '制单人' },
      { key: 'createdAt', label: '制单日期' },
      { key: 'returnDate', label: '退货日期' },
      { key: 'totalAmount', label: '单据金额' },
      { key: 'auditBy', label: '审核人' },
      { key: 'auditAt', label: '审核日期' },
      { key: 'relatedNo', label: '关联单号' },
      { key: 'remark', label: '备注' },
    ];
    const retColShow = reactive(RETURN_COLUMNS.reduce((o, c) => { o[c.key] = true; return o; }, {}));
    const retColOpen = ref(false);
    const retFilterOpen = ref(true);

    const retRows = ref([]); const retTotal = ref(0);
    const retPage = ref(1); const retSize = ref(20);
    const retChecked = ref([]); const retBusy = ref(false);
    const retNo = ref('');
    const retSupplierId = ref('');
    const retWarehouseId = ref('');
    const retOperator = ref('');
    const retAuditBy = ref('');
    const retAuditStatus = ref(0);        // 0 全部 / 1 待审核 / 2 已生效
    const retDateMode = ref('return');    // create 制单 / audit 审核 / return 退货
    const retProductName = ref('');
    const retRelatedNo = ref('');
    const retRemarkFilter = ref('');
    const retDateFrom = ref(monthStartStr()); const retDateTo = ref(todayStr());
    const retSummary = ref({ amountSum: 0, qtySum: 0 });

    /** 本门店可退货的仓库（本门店仓 + 总部仓） */
    const retWarehouses = computed(() => (whOptions.value || []).filter(
      (w) => Number(w.storeId) === Number(currentStoreId.value) || Number(w.storeId) === 0));

    // 拼采购退货单查询串
    function retQuery() {
      const q = new URLSearchParams({ page: retPage.value, size: retSize.value });
      if (retNo.value) q.set('returnNo', retNo.value);
      if (retSupplierId.value) q.set('supplierId', retSupplierId.value);
      if (retWarehouseId.value) q.set('warehouseId', retWarehouseId.value);
      if (retOperator.value) q.set('operator', retOperator.value);
      if (retAuditBy.value) q.set('auditBy', retAuditBy.value);
      if (Number(retAuditStatus.value)) q.set('auditStatus', retAuditStatus.value);
      if (retDateMode.value) q.set('dateMode', retDateMode.value);
      if (retProductName.value) q.set('productName', retProductName.value);
      if (retRelatedNo.value) q.set('relatedNo', retRelatedNo.value);
      if (retRemarkFilter.value) q.set('remark', retRemarkFilter.value);
      if (retDateFrom.value) q.set('dateFrom', retDateFrom.value);
      if (retDateTo.value) q.set('dateTo', retDateTo.value);
      return q.toString();
    }

    // 取采购退货单列表
    async function loadPurchaseReturns() {
      try {
        const d = await request('/purchase-returns?' + retQuery());
        retRows.value = d.records || []; retTotal.value = Number(d.total || 0);
        retSummary.value = d.summary || { amountSum: 0, qtySum: 0 };
        retChecked.value = retChecked.value.filter((id) => retRows.value.some((r) => Number(r.id) === Number(id)));
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 退货单列表回到第 1 页重查
    function reloadPurchaseReturns() { retPage.value = 1; loadPurchaseReturns(); }
    // 重置退货单的全部筛选条件
    function resetReturnFilter() {
      retNo.value = ''; retSupplierId.value = ''; retWarehouseId.value = ''; retOperator.value = '';
      retAuditBy.value = ''; retAuditStatus.value = 0; retDateMode.value = 'return';
      retProductName.value = ''; retRelatedNo.value = ''; retRemarkFilter.value = '';
      retDateFrom.value = monthStartStr(); retDateTo.value = todayStr();
      reloadPurchaseReturns();
    }
    // 勾选/取消勾选一张退货单
    function toggleReturnCheck(id) {
      const i = retChecked.value.findIndex((x) => Number(x) === Number(id));
      if (i >= 0) retChecked.value.splice(i, 1); else retChecked.value.push(id);
    }
    const retAllChecked = computed(() => !!retRows.value.length && retRows.value.every((r) => retChecked.value.includes(r.id)));
    // 退货单全选/全不选
    function toggleAllReturns(e) {
      retChecked.value = e.target.checked ? retRows.value.map((r) => r.id) : [];
    }

    // ---- 退货单据（工作区弹窗）----
    const retModal = ref(false);
    const retEditing = ref(true);
    const retProducts = ref([]);
    const retProductKeyword = ref('');
    const retForm = reactive({
      id: null, returnNo: '', supplierId: null, warehouseId: '', storeId: null, storeKeyword: '',
      returnDate: '', relatedNo: '',
      remark: '', buyer: '', validityNo: '', grossWeight: 0, tareWeight: 0,
      auditBy: '', auditAt: '', printCount: 0, status: 1,
      supplierPhone: '', supplierAddress: '', createdAt: '', operatorName: '', items: [],
    });
    // 退货明细分页：与入库单同一套规则
    const rtItemPage = ref(1);
    const rtItemSize = ref(10);
    const rtPagedItems = computed(() => {
      const list = retForm.items || [];
      const size = Math.max(1, Number(rtItemSize.value) || 20);
      const pages = Math.max(1, Math.ceil(list.length / size));
      const p = Math.min(Math.max(1, Number(rtItemPage.value) || 1), pages);
      return list.slice((p - 1) * size, p * size);
    });
    // 退货明细翻页：限制在 1~总页数
    function setRtItemPage(p) {
      const list = retForm.items || [];
      const pages = Math.max(1, Math.ceil(list.length / Math.max(1, Number(rtItemSize.value) || 20)));
      rtItemPage.value = Math.min(Math.max(1, Number(p) || 1), pages);
    }
    // 改退货明细每页条数，回到第 1 页
    function setRtItemSize(s) {
      rtItemSize.value = Math.max(1, Number(s) || 20);
      rtItemPage.value = 1;
    }
    // 聚焦某行时翻到它所在页
    function focusRtItemRow(idx) {
      const size = Math.max(1, Number(rtItemSize.value) || 20);
      rtItemPage.value = Math.max(1, Math.ceil((Number(idx) + 1) / size));
    }

    // ---------- 退货机构（门店）检索：与验收机构同一套规则 ----------
    const retStoreSuggestOpen = ref(false);
    let retStoreBlurTimer = null;
    /** 已选门店的仓库范围；未选门店时回退到「本门店仓 + 总部仓」 */
    const retWarehouseOptions = computed(() => {
      const all = whOptions.value || [];
      const sid = Number(retForm.storeId);
      if (sid) {
        const own = all.filter((w) => Number(w.storeId) === sid);
        if (own.length) return own;
      }
      return retWarehouses.value;
    });
    const retStoreMatches = computed(() => findStoresByKeyword(retForm.storeKeyword));
    // 退货单门店框输入：编辑态才展开候选
    function onRetStoreInput() { if (retEditing.value) retStoreSuggestOpen.value = true; }
    // 退货单门店框获得焦点：编辑态才展开候选
    function onRetStoreFocus() { if (retEditing.value) retStoreSuggestOpen.value = true; }
    // 选定退货门店：同步门店与仓库并刷新每行可用库存
    function applyRetStore(store, silent) {
      if (!store) return false;
      const sid = Number(store.id);
      retForm.storeId = sid;
      retForm.storeKeyword = store.name;
      retStoreSuggestOpen.value = false;
      const whs = (whOptions.value || []).filter((w) => Number(w.storeId) === sid);
      if (!whs.length) {
        showToast('门店「' + store.name + '」尚未配置仓库', 'error');
        return true;
      }
      if (!whs.some((w) => Number(w.id) === Number(retForm.warehouseId))) {
        const main = whs.find((w) => w.isDefault) || whs[0];
        retForm.warehouseId = main.id;
        if (!silent) onRetWarehouseChange();
      }
      return true;
    }
    // 把门店输入框的文字解析成门店（唯一命中才落，重名要提示）
    function resolveRetStore(silent) {
      const kw = String(retForm.storeKeyword || '').trim();
      if (!kw) {
        if (!silent) showToast('请输入退货机构（门店）名称或编码', 'error');
        return false;
      }
      const matches = findStoresByKeyword(kw);
      if (!matches.length) {
        if (!silent) showToast('门店不存在', 'error');
        return false;
      }
      const exact = matches.find((s) => normStoreKey(s.name) === normStoreKey(kw) || normStoreKey(s.code) === normStoreKey(kw));
      if (exact) return applyRetStore(exact, silent);
      if (matches.length === 1) return applyRetStore(matches[0], silent);
      retStoreSuggestOpen.value = true;
      if (!silent) showToast('匹配到多个门店，请从下拉列表中选择', 'error');
      return false;
    }
    // 退货单门店框失焦后延迟解析并收起候选
    function onRetStoreBlur() {
      if (retStoreBlurTimer) clearTimeout(retStoreBlurTimer);
      retStoreBlurTimer = setTimeout(() => {
        if (!retEditing.value) return;
        retStoreSuggestOpen.value = false;
        const kw = String(retForm.storeKeyword || '').trim();
        if (!kw) return;
        if (resolveRetStore(true)) return;
        const hit = findStoresByKeyword(kw);
        if (!hit.length) {
          showToast('门店不存在', 'error');
          retForm.storeKeyword = receiptStoreNameOf(retForm.storeId);
        } else if (hit.length > 1) {
          showToast('匹配到多个门店，请从下拉列表中选择', 'error');
          retStoreSuggestOpen.value = true;
        }
      }, 160);
    }

    // 退货行的包装下拉：没有多包装时按「份」
    function retPkgList(item) {
      const list = (item && item.packages) || [];
      return list.length ? list : [{ id: null, name: '份', factor: 1, isBase: true }];
    }
    // 退货行包装的换算系数
    function retFactor(item) {
      const pk = (item.packages || []).find((p) => p.id === item.packageId);
      return pk ? Number(pk.factor) || 1 : 1;
    }
    // 取退货行对应的商品档案
    function rprodRet(item) {
      if (!item) return {};
      return retProducts.value.find((x) => Number(x.id) === Number(item.productId)) || {};
    }
    // 退货行包装名
    function retPkgName(item) {
      const pk = (item.packages || []).find((p) => p.id === item.packageId);
      return pk ? pk.name : '份';
    }
    // 退货行折算成库存单位的数量，保留三位
    function retBaseQty(item) {
      return Number(((Number(item.qty) || 0) * retFactor(item)).toFixed(3));
    }
    /** 退货行净重：库存单位数量 - 皮重，不小于 0；非生鲜行不算 */
    function retLineNet(item) {
      if (!item || !(item.isFresh || Number(item.attrFresh) === 1)) return 0;
      return Math.max(0, Number((retBaseQty(item) - (Number(item.tareWeight) || 0)).toFixed(3)));
    }
    /** 实际出库数量：生鲜按净重退货，非生鲜按折算后的库存单位数量 */
    function retStockQty(item) {
      if (item && (item.isFresh || Number(item.attrFresh) === 1)) return retLineNet(item);
      return retBaseQty(item);
    }
    // 退货行金额：生鲜按净重算，其余按数量×单价
    function retLineAmount(item) {
      const f = retFactor(item) || 1;
      const q = (item && (item.isFresh || Number(item.attrFresh) === 1))
        ? retLineNet(item) / f
        : (Number(item.qty) || 0);
      return Number((q * (Number(item.price) || 0)).toFixed(2));
    }
    /** 进价（最小单位）= 行金额 / 实际出库数量 */
    function retCostPrice(item) {
      const base = retStockQty(item);
      if (base <= 0) return 0;
      return Number((retLineAmount(item) / base).toFixed(4));
    }
    // 退货行按零售价折算的金额
    function retRetailAmount(item) {
      return Number((retStockQty(item) * (Number(item.retailPrice) || 0)).toFixed(2));
    }
    // 退货行不含税金额（按税率反算）
    function retNetAmount(item) {
      const rate = Number(item.taxRate) || 0;
      return Number((retLineAmount(item) / (1 + rate / 100)).toFixed(2));
    }
    const retTotalAmount = computed(() => retForm.items.reduce((s, i) => s + retLineAmount(i), 0));
    const retTotalQty = computed(() => Number(filledRows(retForm.items).reduce((s, i) => s + retStockQty(i), 0).toFixed(3)));
    const retNetWeight = computed(() =>
      Math.max(0, Number((Number(retForm.grossWeight || 0) - Number(retForm.tareWeight || 0)).toFixed(3))));
    /** 退货单同上：明细没有生鲜就不显示毛重/皮重/净重 */
    const retHasFresh = computed(() =>
      (retForm.items || []).some((i) => i.isFresh || Number(i.attrFresh) === 1));

    /** 把商品加入采购退货单明细（唯一命中直接录入 / 选择器点选 / 空行检索都走这里：优先填进空行，空行不够再追加） */
    async function pickRetProduct(p, target) {
      if (!p) return false;
      if (!retEditing.value) { showToast('单据为查看状态，点「复制」另开新单后再添加商品', 'error'); return false; }
      if (!retProducts.value.some((x) => Number(x.id) === Number(p.id))) retProducts.value.push(p);
      const list = retForm.items;
      let item = null;
      if (target) item = list.find((x) => x === target || (x._rowKey && x._rowKey === target._rowKey));
      if (item && Number(item.productId) > 0) item = null;
      if (!item) item = list.find((x) => !(Number(x.productId) > 0));
      let appended = false;
      if (!item) { item = newBlankRow(); list.push(item); item = list[list.length - 1]; appended = true; }
      Object.assign(item, {
        productId: p.id, productName: p.name, qty: 1, price: Number(p.costPrice) || 0, packages: [], packageId: null,
        taxRate: Number(p.purchaseTaxRate) || 0, retailPrice: Number(p.salePrice) || 0,
        memberPrice: Number(p.memberPrice) || 0, specialPrice: 0, stockQty: 0, tareWeight: 0,
        isFresh: false, productionDate: '', expireDate: '', batchNo: '',
      });
      if (!item._rowKey) item._rowKey = newRowKey();
      if (appended) focusRtItemRow(list.length - 1);
      await onRetProductChange(item);
      return true;
    }
    /** 商品检索：0 条提示商品不存在；1 条直接录入；多条弹出商品选择器 */
    async function searchRetProducts() {
      try {
        if (!retEditing.value) { showToast('单据为查看状态，点「复制」另开新单后再添加商品', 'error'); return; }
        const kw = String(retProductKeyword.value || '').trim();
        const d = await queryDocProducts(kw, 1, 50);
        const rows = d.rows || [];
        if (!rows.length) { showToast('商品不存在', 'error'); return; }
        if (rows.length === 1) {
          const ok = await pickRetProduct(rows[0]);
          if (ok) retProductKeyword.value = '';
          return;
        }
        await openProdPicker('ret', kw);
      } catch (e) { showToast(e.message || '商品检索失败', 'error'); }
    }
    // 刷新退货行在该仓库的可用库存，缺条件按 0
    async function refreshRetStock(item) {
      if (!retForm.warehouseId || !item.productId) { item.stockQty = 0; return; }
      try {
        const d = await request('/purchase-receipts/inventory-qty/' + retForm.warehouseId + '/' + item.productId);
        item.stockQty = Number(d.qty) || 0;
      } catch (e) { item.stockQty = 0; }
    }
    // 退货行换商品：带出包装并刷新库存
    async function onRetProductChange(item) {
      const p = retProducts.value.find((x) => Number(x.id) === Number(item.productId));
      if (!p) return;
      try { item.packages = (await request('/products/' + p.id + '/packages')) || []; }
      catch (e) { item.packages = []; }
      const base = (item.packages || []).find((x) => x.isBase);
      item.packageId = base ? base.id : null;
      item.price = Number(p.costPrice) || 0;
      item.retailPrice = Number(p.salePrice) || 0;
      item.memberPrice = Number(p.memberPrice) || 0;
      if (item.taxRate == null || item.taxRate === '') item.taxRate = Number(p.purchaseTaxRate) || 0;
      item.sku = p.sku || item.sku; item.barcode = p.barcode || item.barcode; item.spec = p.spec || item.spec;
      // 生鲜 / 称重 / 计件才显示毛重、皮重、净重（与入库单同一判定口径）
      item.isFresh = Number(p.attrFresh) === 1 || Number(p.isWeigh) === 1 || [2, 3].includes(Number(p.priceType));
      await refreshRetStock(item);
    }
    // 换仓库后逐行刷新可用库存
    async function onRetWarehouseChange() {
      for (const it of retForm.items) await refreshRetStock(it);
    }
    // 换包装后按成本价乘系数重算单价
    function onRetUnitChange(item) {
      const f = retFactor(item);
      const p = retProducts.value.find((x) => Number(x.id) === Number(item.productId));
      if (p) item.price = Number(((Number(p.costPrice) || 0) * f).toFixed(2));
    }
    // 退货单加一行明细（默认取第一个商品）
    async function addRetItem() {
      const p = retProducts.value[0];
      if (!p) { showToast('请先建立商品档案', 'error'); return; }
      await pickRetProduct(p);
    }
    // 兼容「传行对象」与「传下标」两种调用
    function retItemIndex(itemOrIdx) {
      if (typeof itemOrIdx === 'number') return itemOrIdx;
      return retForm.items.indexOf(itemOrIdx);
    }
    // 复制一行退货明细到下一行
    function copyRetItem(itemOrIdx) {
      const idx = retItemIndex(itemOrIdx);
      const src = retForm.items[idx];
      if (!src) return;
      const copy = JSON.parse(JSON.stringify(src));
      copy._rowKey = newRowKey();
      retForm.items.splice(idx + 1, 0, copy);
      focusRtItemRow(idx + 1);
    }
    // 删掉一行退货明细
    function removeRetItem(itemOrIdx) {
      const idx = retItemIndex(itemOrIdx);
      if (idx < 0) return;
      retForm.items.splice(idx, 1);
      const pages = Math.max(1, Math.ceil(retForm.items.length / Math.max(1, Number(rtItemSize.value) || 20)));
      if (rtItemPage.value > pages) rtItemPage.value = pages;
    }

    // 新开一张采购退货单（默认带当前门店与仓库）
    async function openReturnModal() {
      docCapture();
      try {
        if (!suppliers.value.length) await loadSuppliers();
        if (!whOptions.value.length) await loadWarehouseOptions();
        if (!storeOptions.value.length) await loadStoreMeta();
        if (!retProducts.value.length) {
          const d = await request('/products?size=200');
          retProducts.value = d.records || [];
        }
        const sid = Number(currentStoreId.value) || null;
        const ownWhs = (whOptions.value || []).filter((w) => Number(w.storeId) === Number(sid));
        const defWh = ownWhs.find((w) => w.isDefault) || ownWhs[0];
        Object.assign(retForm, {
          id: null, returnNo: '', supplierId: suppliers.value[0]?.id ?? null,
          storeId: sid, storeKeyword: sid ? receiptStoreNameOf(sid) : '',
          warehouseId: defWh ? defWh.id : (retWarehouses.value[0]?.id ?? ''),
          returnDate: todayStr(), relatedNo: '',
          remark: '', buyer: '', validityNo: '', grossWeight: 0, tareWeight: 0,
          auditBy: '', auditAt: '', printCount: 0, status: 1,
          supplierPhone: '', supplierAddress: '', createdAt: '', operatorName: '', items: [newBlankRow()],
        });
        retStoreSuggestOpen.value = false;
        retEditing.value = true;
        retProductKeyword.value = '';
        rtItemPage.value = 1;
        openDocTab('ret');
      } catch (e) { showToast(e.message, 'error'); }
    }

    // 打开已有退货单（查看/复制用）
    async function openReturnDetail(row) {
      docCapture();
      try {
        if (!suppliers.value.length) await loadSuppliers();
        if (!whOptions.value.length) await loadWarehouseOptions();
        if (!storeOptions.value.length) await loadStoreMeta();
        if (!retProducts.value.length) {
          const d = await request('/products?size=200');
          retProducts.value = d.records || [];
        }
        const d = await request('/purchase-returns/' + row.id);
        const items = [];
        for (const i of (d.items || [])) {
          let pkgs = [];
          try { pkgs = (await request('/products/' + i.productId + '/packages')) || []; } catch (e) { pkgs = []; }
          if (!retProducts.value.some((p) => Number(p.id) === Number(i.productId))) {
            retProducts.value.push({
              id: i.productId, name: i.productName, barcode: i.barcode || '', sku: i.sku || '',
              spec: i.spec || '', packages: pkgs, salePrice: i.retailPrice || 0,
              costPrice: i.price || 0, memberPrice: i.memberPrice || 0,
            });
          }
          const f = Number(i.packageFactor) || 1;
          items.push({
            productId: i.productId, productName: i.productName, sku: i.sku, barcode: i.barcode,
            spec: i.spec, packages: pkgs, packageId: i.packageId || null,
            qty: f > 1 && i.qtyPkg != null ? Number(i.qtyPkg) : Number(i.grossQty ?? i.qty),
            price: f > 1 ? Number((Number(i.price) * f).toFixed(2)) : Number(i.price),
            taxRate: Number(i.taxRate) || 0, retailPrice: Number(i.retailPrice) || 0,
            memberPrice: Number(i.memberPrice) || 0, specialPrice: Number(i.specialPrice) || 0,
            stockQty: Number(i.stockQty) || 0,
            // 回填明细时按同一口径判定：生鲜 / 称重 / 计件都保留皮重列与净重显示
            isFresh: Number(i.attrFresh) === 1 || Number(i.isWeigh) === 1 || [2, 3].includes(Number(i.priceType)),
            tareWeight: Number(i.tareWeight) || 0,
          });
        }
        const wh = (whOptions.value || []).find((w) => Number(w.id) === Number(d.warehouseId));
        const sid = Number(d.storeId || (wh && wh.storeId)) || null;
        Object.assign(retForm, {
          id: d.id, returnNo: d.returnNo || '', supplierId: d.supplierId || null,
          storeId: sid, storeKeyword: receiptStoreNameOf(sid),
          warehouseId: d.warehouseId || '', returnDate: d.returnDate || '',
          relatedNo: d.relatedNo || '', remark: d.remark || '',
          buyer: d.buyer || '', validityNo: d.validityNo || '',
          grossWeight: Number(d.grossWeight) || 0, tareWeight: Number(d.tareWeight) || 0,
          auditBy: d.auditBy || '', auditAt: d.auditAt || null, printCount: Number(d.printCount) || 0,
          status: Number(d.status) || 1, supplierPhone: d.supplierPhone || '',
          supplierAddress: d.supplierAddress || '', createdAt: d.createdAt || '',
          operatorName: d.operatorName || '', items: items.concat([newBlankRow()]),
        });
        retEditing.value = false;
        retProductKeyword.value = '';
        rtItemPage.value = 1;
        openDocTab('ret');
      } catch (e) { showToast(e.message, 'error'); }
    }

    // 复制当前退货单成一张新单（清掉单号与审核信息）
    function copyCurrentReturn() {
      retForm.id = null; retForm.returnNo = ''; retForm.status = 1;
      retForm.auditBy = ''; retForm.auditAt = null; retForm.printCount = 0;
      retForm.createdAt = ''; retForm.operatorName = '';
      retEditing.value = true;
      rtItemPage.value = 1;
      if (!retForm.items.some((x) => !(Number(x.productId) > 0))) retForm.items.push(newBlankRow());
      showToast('已复制为新单据，保存后生成新单号');
    }
    // 按列表顺序切上/下一张退货单
    function navigateReturn(dir) {
      if (!retForm.id) { showToast('当前是新单据', 'error'); return; }
      const idx = retRows.value.findIndex((r) => Number(r.id) === Number(retForm.id));
      const next = idx >= 0 ? retRows.value[idx + dir] : null;
      if (!next) { showToast(dir > 0 ? '已经是最后一张' : '已经是第一张', 'error'); return; }
      openReturnDetail(next);
    }
    // 审核退货单使其生效
    async function auditCurrentReturn() {
      if (!retForm.id) { showToast('请先保存单据再审核', 'error'); return; }
      if (Number(retForm.status) === 2) { showToast('该单据已生效', 'error'); return; }
      try {
        await request('/purchase-returns/' + retForm.id + '/audit', { method: 'POST' });
        showToast('退货单已审核生效');
        await openReturnDetail({ id: retForm.id });
        loadPurchaseReturns();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 反审核退货单：回到待审核才能删除；1.33.5 起已冲减的库存与应付会真实回退
    async function unauditCurrentReturn() {
      if (!retForm.id) return;
      if (Number(retForm.status) !== 2) { showToast('单据待审核，无需反审核', 'error'); return; }
      if (!await uiConfirm('反审核后单据回到「待审核」，可以删除或重录。已冲减的库存会加回、应付会回增。确定反审核？')) return;
      try {
        await request('/purchase-returns/' + retForm.id + '/unaudit', { method: 'POST' });
        showToast('已反审核，库存与应付已回退，单据现在可以删除');
        await openReturnDetail({ id: retForm.id });
        loadPurchaseReturns();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 打印当前退货单
    async function printCurrentReturn() {
      if (!retForm.id) { showToast('请先保存单据再打印', 'error'); return; }
      try {
        const d = await request('/purchase-returns/' + retForm.id);
        const html = await docPrintHtml('return', d);
        openPrintWindow(d.returnNo, html);
        request('/purchase-returns/' + retForm.id + '/print', { method: 'POST' }).catch(() => {});
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除当前退货单：已生效的要先反审核
    async function deleteCurrentReturn() {
      if (!retForm.id) { retModal.value = false; return; }
      if (Number(retForm.status) === 2) {
        showToast('退货单已生效，不能删除；如需删除请先反审核', 'error');
        return;
      }
      // 未审核单没冲减过库存，直接删；碰过账的才需要回滚（后端按 stock_posted 判断）
      if (!await uiConfirm('确定删除退货单「' + retForm.returnNo + '」吗？若该单已冲减过库存与应付，删除会一并回滚')) return;
      try {
        await request('/purchase-returns/' + retForm.id, { method: 'DELETE' });
        showToast('退货单已删除释放');
        retModal.value = false; loadPurchaseReturns(); loadInventory(); loadDashboard();
      } catch (e) { showToast(e.message, 'error'); loadPurchaseReturns(); }
    }

    /** 作废退货单：库存回补、应付回增写红冲流水，单据保留；只对未审核单据开放 */
    async function voidCurrentReturn() {
      if (!retForm.id) return;
      if (Number(retForm.status) === 2) { showToast('已生效单据不能作废，请先反审核', 'error'); return; }
      if (!await uiConfirm('作废退货单「' + (retForm.returnNo || '') + '」？\n库存会回补、应付会写一条红冲流水，单据本身保留。')) return;
      try {
        await request('/purchase-returns/' + retForm.id + '/void', {
          method: 'POST', body: JSON.stringify({ reason: '后台作废' }),
        });
        // 作废只开放给未生效单：新流程的单没冲减过，老数据（stock_posted=1）会自动红冲，文案不写死方向
        showToast('退货单已作废');
        await openReturnDetail({ id: retForm.id });
        loadPurchaseReturns(); loadInventory();
      } catch (e) { showToast(e.message, 'error'); }
    }

    // 保存退货单：已保存的单据不支持改单，只能复制新单
    async function submitReturn(autoAudit) {
      if (!retEditing.value) { showToast('单据为查看状态，请点「复制」另开新单', 'error'); return; }
      if (retForm.id) { showToast('已保存的单据不支持改单；要改请复制为新单，或先反审核后删除重建', 'error'); return; }
      const rows = filledRows(retForm.items);   // 空行自动清理，只保存有数据的行
      if (!rows.length) { showToast('请至少添加一条退货明细', 'error'); return; }
      const bad = rows.find((i) => !(Number(i.qty) > 0));
      if (bad) { showToast('退货数量必须大于 0', 'error'); return; }
      const over = rows.find((i) => Number(i.qty) > Number(i.stockQty || 0) && Number(i.stockQty) >= 0);
      if (over) {
        const p = rprodRet(over);
        if (p && p.name) { showToast(p.name + ' 退货数量超过库存（库存 ' + over.stockQty + '）', 'error'); return; }
      }
      if (Number(retForm.tareWeight || 0) > Number(retForm.grossWeight || 0)) {
        showToast('皮重不能大于毛重', 'error'); return;
      }
      try {
        const d = await request('/purchase-returns', {
          method: 'POST', body: JSON.stringify({
            supplierId: retForm.supplierId || null,
            warehouseId: retForm.warehouseId || null,
            returnDate: retForm.returnDate || todayStr(),
            relatedNo: retForm.relatedNo || '',
            remark: retForm.remark,
            buyer: retForm.buyer || undefined,
            validityNo: retForm.validityNo || undefined,
            grossWeight: Number(retForm.grossWeight || 0),
            tareWeight: Number(retForm.tareWeight || 0),
            autoAudit: !!autoAudit,
            items: rows.map((i) => ({
              productId: Number(i.productId),
              packageId: retFactor(i) > 1 ? i.packageId : null,
              qty: Number(i.qty), price: Number(i.price),
              taxRate: Number(i.taxRate) || 0,
              retailPrice: Number(i.retailPrice) || 0,
              memberPrice: Number(i.memberPrice) || 0,
              specialPrice: Number(i.specialPrice) || 0,
              tareWeight: i.isFresh ? Number(i.tareWeight) || 0 : 0,
            })),
          }),
        });
        retModal.value = false;
        // 1.33.5 起与入库单同口径：不勾「同时审核」时库存和应付不动，等审核那一刻才冲减
        showToast('退货单已生成：' + d.returnNo
          + (autoAudit ? '，已审核并冲减库存与应付' : '，待审核；审核后才冲减库存与应付'));
        loadPurchaseReturns(); loadInventory(); loadDashboard();
      } catch (e) { showToast(e.message, 'error'); }
    }

    // 批量审核勾选的退货单
    async function auditSelectedReturns() {
      if (!retChecked.value.length) { showToast('请先勾选要审核的退货单', 'error'); return; }
      if (!await uiConfirm('确定审核选中的 ' + retChecked.value.length + ' 张退货单？审核后不能删除。')) return;
      try {
        const d = await request('/purchase-returns/audit', {
          method: 'POST', body: JSON.stringify({ ids: retChecked.value }),
        });
        const skips = d.skips || [];
        let msg = '已审核 ' + (d.count || 0) + ' 张';
        if (skips.length) {
          // 按原因归并：让用户直接看清是「别家的单」「已审过」还是「已作废」，不用自己去猜
          const tally = {};
          skips.forEach((s) => { tally[s.reason] = (tally[s.reason] || 0) + 1; });
          msg += '，跳过 ' + skips.length + ' 张：' +
            Object.keys(tally).map((k) => k + ' ' + tally[k] + ' 张').join('、');
        }
        // 有审核成功的就当正常结果提示（绿色）；一张都没成功才用报错样式
        showToast(msg, (d.count || 0) > 0 ? 'success' : 'error');
        retChecked.value = [];
        loadPurchaseReturns();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 打印勾选的退货单（没勾就用当前行）
    async function printSelectedReturns() {
      let ids = retChecked.value.slice();
      if (!ids.length) {
        if (!retRows.value.length) { showToast('当前没有可打印的单据', 'error'); return; }
        ids = [retRows.value[0].id];
      }
      try {
        const parts = [];
        for (let i = 0; i < ids.length; i++) {
          const one = await request('/purchase-returns/' + ids[i]);
          const html = await docPrintHtml('return', one);
          parts.push(html + (i < ids.length - 1 ? '<div style="page-break-after:always"></div>' : ''));
        }
        openPrintWindow('采购退货单', parts.join(''));
        for (const id of ids) request('/purchase-returns/' + id + '/print', { method: 'POST' }).catch(() => {});
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 按筛选条件导出退货单 CSV
    async function exportPurchaseReturns() {
      try {
        await downloadBlob('/purchase-returns/export/list?' + retQuery(), '采购退货单.csv');
        showToast('已导出 CSV，可用 Excel 打开');
      } catch (e) { showToast(e.message, 'error'); }
    }

    // ---- 引用入库单：带出供应商 / 仓库 / 明细 ----
    const retPickModal = ref(false);
    const retPickRows = ref([]);
    const retPickKeyword = ref('');
    // 打开「从入库单退货」的选单界面
    async function openReturnPick() {
      docCapture(); retPickKeyword.value = ''; openDocTab('retPick');
      await loadRetPick();
    }
    // 取可退货的已审核入库单
    async function loadRetPick() {
      try {
        const q = new URLSearchParams({ page: '1', size: '20', auditStatus: '2', dateMode: 'receive' });
        if (retPickKeyword.value) q.set('keyword', retPickKeyword.value);
        const d = await request('/purchase-receipts?' + q);
        retPickRows.value = d.records || [];
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 把选中入库单的明细带进退货单
    async function applyRetPick(row) {
      try {
        const d = await request('/purchase-receipts/' + row.id);
        const items = [];
        for (const i of (d.items || [])) {
          let pkgs = [];
          try { pkgs = (await request('/products/' + i.productId + '/packages')) || []; } catch (e) { pkgs = []; }
          if (!retProducts.value.some((p) => Number(p.id) === Number(i.productId))) {
            retProducts.value.push({
              id: i.productId, name: i.productName, barcode: i.barcode || '', sku: i.sku || '',
              spec: i.spec || '', packages: pkgs, salePrice: i.retailPrice || 0,
              costPrice: i.price || 0, memberPrice: i.memberPrice || 0,
            });
          }
          const f = Number(i.packageFactor) || 1;
          items.push({
            productId: i.productId, productName: i.productName, sku: i.sku, barcode: i.barcode,
            spec: i.spec, packages: pkgs, packageId: i.packageId || null,
            qty: f > 1 && i.qtyPkg != null ? Number(i.qtyPkg) : Number(i.grossQty ?? i.qty),
            price: f > 1 ? Number((Number(i.price) * f).toFixed(2)) : Number(i.price),
            taxRate: Number(i.taxRate) || 0, retailPrice: Number(i.retailPrice) || 0,
            memberPrice: Number(i.memberPrice) || 0, specialPrice: Number(i.specialPrice) || 0,
            stockQty: Number(i.stockQty) || 0,
          });
        }
        if (!items.length) { showToast('该入库单没有可退明细', 'error'); return; }
        items.push(newBlankRow());   // 末尾留一行空行，方便继续扫码补录其他商品
        if (!retModal.value) await openReturnModal();
        const wh = (whOptions.value || []).find((w) => Number(w.id) === Number(d.warehouseId));
        const sid = Number(d.storeId || (wh && wh.storeId)) || Number(retForm.storeId) || null;
        Object.assign(retForm, {
          relatedNo: d.receiptNo, supplierId: d.supplierId,
          storeId: sid, storeKeyword: receiptStoreNameOf(sid),
          warehouseId: d.warehouseId || retWarehouseOptions.value[0]?.id || retWarehouses.value[0]?.id || '',
          returnDate: todayStr(),
          remark: retForm.remark || ('由入库单 ' + d.receiptNo + ' 退回'),
          supplierPhone: d.supplierPhone || '', supplierAddress: d.supplierAddress || '',
          items,
        });
        retEditing.value = true;
        rtItemPage.value = 1;
        retPickModal.value = false;
        showToast('已带入 ' + items.length + ' 条明细，请核对退货数量');
      } catch (e) { showToast(e.message, 'error'); }
    }

