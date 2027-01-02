/* ===== 拆分片段：11e-purchase-receipt-form.js =====
   本段：入库单表单：明细行、包装折算、生鲜净重、采购费用分摊、效期、门店与收货仓选择
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    const receiptModal = ref(false);
    const receiptViewModal = ref(false);
    const receiptView = ref(null);
    const receiptProducts = ref([]);
    const receiptProductKeyword = ref('');
    const receiptEditing = ref(true);          // false = 只读查看态
    const receiptFeePanel = ref(false);
    const receiptFeeItems = ref([]);
    const receiptForm = reactive({
      id: null, receiptNo: '', supplierId: null, warehouseId: '', storeId: null, storeKeyword: '',
      receiveDate: '', payDate: '',
      validityNo: '', buyer: '', orderNo: '', remark: '', grossWeight: 0, tareWeight: 0,
      feeShareMode: 0, purchaseFee: 0, roundOff: 0, auditBy: '', auditAt: '', printCount: 0,
      status: 1, supplierPhone: '', supplierAddress: '', createdAt: '', operatorName: '',
      items: [],
    });
    // 明细分页：屏幕放不下时按页显示，页头 / 页脚固定，明细区内部滚动
    const rcItemPage = ref(1);
    const rcItemSize = ref(10);
    const rcPagedItems = computed(() => {
      const list = receiptForm.items || [];
      const size = Math.max(1, Number(rcItemSize.value) || 20);
      const pages = Math.max(1, Math.ceil(list.length / size));
      const p = Math.min(Math.max(1, Number(rcItemPage.value) || 1), pages);
      return list.slice((p - 1) * size, p * size);
    });
    // 入库明细翻页：限制在 1~总页数之间
    function setRcItemPage(p) {
      const list = receiptForm.items || [];
      const pages = Math.max(1, Math.ceil(list.length / Math.max(1, Number(rcItemSize.value) || 20)));
      rcItemPage.value = Math.min(Math.max(1, Number(p) || 1), pages);
    }
    // 改入库明细每页条数，回到第 1 页
    function setRcItemSize(s) {
      rcItemSize.value = Math.max(1, Number(s) || 20);
      rcItemPage.value = 1;
    }
    // 聚焦某一行时自动翻到它所在的那一页
    function focusRcItemRow(idx) {
      const size = Math.max(1, Number(rcItemSize.value) || 20);
      rcItemPage.value = Math.max(1, Math.ceil((Number(idx) + 1) / size));
    }
    // 生成行内唯一 key（时间戳+随机），Vue 列表复用不会串行
    function newRowKey() { return 'r' + Date.now() + '_' + Math.random().toString(36).slice(2, 8); }
    /** 包装下拉数据：没有多包装的商品按「份」处理，避免出现空白选项 */
    function receiptPkgList(item) {
      const list = (item && item.packages) || [];
      return list.length ? list : [{ id: null, name: '份', factor: 1, isBase: true }];
    }
    // 该行包装的换算系数（无包装按 1）
    function receiptFactor(item) {
      const pk = (item.packages || []).find((p) => p.id === item.packageId);
      return pk ? Number(pk.factor) || 1 : 1;
    }
    /** 明细行对应的商品档案（编码/条码/规格等只读列展示用） */
    function rprod(item) {
      if (!item) return {};
      return receiptProducts.value.find((x) => Number(x.id) === Number(item.productId)) || {};
    }
    // 该行包装名（无包装按「份」显示）
    function receiptPkgName(item) {
      const pk = (item.packages || []).find((p) => p.id === item.packageId);
      return pk ? pk.name : '份';
    }
    // 该行折算成库存单位（基准单位）的数量，保留三位
    function receiptBaseQty(item) {
      return Number(((Number(item.qty) || 0) * receiptFactor(item)).toFixed(3));
    }
    /** 生鲜行的净重：本行库存单位数量 - 皮重（筐/袋重），不小于 0；非生鲜行不算 */
    function receiptLineNet(item) {
      if (!item || !(item.isFresh || Number(item.attrFresh) === 1)) return 0;
      return Math.max(0, Number((receiptBaseQty(item) - (Number(item.tareWeight) || 0)).toFixed(3)));
    }
    /** 实际入库存的数量：生鲜按净重入库，非生鲜按折算后的库存单位数量 */
    function receiptStockQty(item) {
      if (item && (item.isFresh || Number(item.attrFresh) === 1)) return receiptLineNet(item);
      return receiptBaseQty(item);
    }
    // 入库行「= 若干基准单位」的提示文案，系数为 1 时不显示
    function receiptBaseText(item) {
      const f = receiptFactor(item);
      if (f <= 1) return '';
      const base = (item.packages || []).find((p) => p.isBase);
      return `= ${receiptBaseQty(item)}${base ? base.name : ''}`;
    }
    // 入库行金额：生鲜行按净重算，普通行按数量×单价
    function receiptLineAmount(item) {
      const f = receiptFactor(item) || 1;
      const q = (item && (item.isFresh || Number(item.attrFresh) === 1))
        ? receiptLineNet(item) / f
        : (Number(item.qty) || 0);
      return Number((q * (Number(item.price) || 0)).toFixed(2));
    }
    /** 明细行分摊到的采购费用（与后端同一套算法，仅用于界面预览） */
    function receiptLineFee(item) {
      const mode = Number(receiptForm.feeShareMode) || 0;
      const fee = Number(receiptForm.purchaseFee) || 0;
      if (mode === 0 || fee <= 0) return 0;
      const list = filledRows(receiptForm.items);   // 空行不参与费用分摊
      if (mode === 1) {
        const total = list.reduce((s, x) => s + receiptLineAmount(x), 0);
        if (total <= 0) return 0;
        return Number((fee * receiptLineAmount(item) / total).toFixed(2));
      }
      const totalQty = list.reduce((s, x) => s + receiptBaseQty(x), 0);
      if (totalQty <= 0) return 0;
      return Number((fee * receiptBaseQty(item) / totalQty).toFixed(2));
    }
    /** 含费单价（进价）=（行金额 + 分摊费用）/ 最小单位数量 */
    function receiptCostPrice(item) {
      const base = receiptStockQty(item);
      if (base <= 0) return 0;
      return Number(((receiptLineAmount(item) + receiptLineFee(item)) / base).toFixed(4));
    }
    /** 零售金额 = 实际入库数量（生鲜为净重）× 零售价 */
    function receiptRetailAmount(item) {
      return Number((receiptStockQty(item) * (Number(item.retailPrice) || 0)).toFixed(2));
    }
    /** 未税金额 = 金额 / (1 + 税率%) */
    function receiptNetAmount(item) {
      const rate = Number(item.taxRate) || 0;
      return Number((receiptLineAmount(item) / (1 + rate / 100)).toFixed(2));
    }
    const receiptTotalAmount = computed(() => receiptForm.items.reduce((s, i) => s + receiptLineAmount(i), 0));
    const receiptTotalWithFee = computed(() =>
      Number((receiptTotalAmount.value + (Number(receiptForm.purchaseFee) || 0)).toFixed(2)));
    /** 应付实付 = 商品金额 + 采购费用 - 抹零（与供应商实际结算金额） */
    const receiptPayable = computed(() =>
      Math.max(0, Number((receiptTotalWithFee.value - (Number(receiptForm.roundOff) || 0)).toFixed(2))));
    const receiptFeeSum = computed(() =>
      Number(receiptFeeItems.value.reduce((s, i) => s + (Number(i.amount) || 0), 0).toFixed(2)));
    const receiptNetWeight = computed(() =>
      Math.max(0, Number((Number(receiptForm.grossWeight || 0) - Number(receiptForm.tareWeight || 0)).toFixed(3))));
    /** 毛重/皮重/净重只在验收生鲜（称重）商品时才有意义：明细里没有生鲜就整块不显示 */
    const receiptHasFresh = computed(() =>
      (receiptForm.items || []).some((i) => i.isFresh || Number(i.attrFresh) === 1));

    // 打开费用面板：首次打开补上默认运费/装卸费/其他
    function openFeePanel() {
      if (!receiptFeeItems.value.length) {
        receiptFeeItems.value = [{ name: '运费', amount: 0 }, { name: '装卸费', amount: 0 }];
      }
      if (Number(receiptForm.purchaseFee) > 0) {
        receiptFeeItems.value = [{ name: '运费', amount: Number(receiptForm.purchaseFee) }];
      }
      receiptFeePanel.value = true;
    }
    // 加一行费用
    function addFeeItem() { receiptFeeItems.value.push({ name: '', amount: 0 }); }
    // 删一行费用
    function removeFeeItem(idx) { receiptFeeItems.value.splice(idx, 1); }
    // 把费用合计写回单据；有费用但没选分摊方式时默认按金额分摊
    function applyFeePanel() {
      receiptForm.purchaseFee = receiptFeeSum.value;
      if (receiptForm.purchaseFee > 0 && !Number(receiptForm.feeShareMode)) receiptForm.feeShareMode = 1;
      receiptFeePanel.value = false;
    }

    /** 把商品加入验收入库单明细（唯一命中直接录入 / 选择器点选 / 空行检索都走这里：优先填进空行，空行不够再追加） */
    async function pickReceiptProduct(p, target) {
      if (!p) return false;
      if (!receiptEditing.value) { showToast('单据为查看状态，点「修改」后再添加商品', 'error'); return false; }
      if (!receiptProducts.value.some((x) => Number(x.id) === Number(p.id))) receiptProducts.value.push(p);
      const list = receiptForm.items;
      let item = null;
      if (target) item = list.find((x) => x === target || (x._rowKey && x._rowKey === target._rowKey));
      if (item && Number(item.productId) > 0) item = null;
      if (!item) item = list.find((x) => !(Number(x.productId) > 0));
      let appended = false;
      if (!item) { item = newBlankRow(); list.push(item); item = list[list.length - 1]; appended = true; }
      Object.assign(item, {
        productId: p.id, productName: p.name, qty: 1, price: Number(p.costPrice) || 0, packages: [],
        packageId: null, productionDate: '', expireDate: '', batchNo: '',
        taxRate: Number(p.purchaseTaxRate) || 0, retailPrice: Number(p.salePrice) || 0,
        memberPrice: Number(p.memberPrice) || 0, specialPrice: 0, stockQty: 0, tareWeight: 0, isFresh: false,
      });
      if (!item._rowKey) item._rowKey = newRowKey();
      if (appended) focusRcItemRow(list.length - 1);
      await onReceiptProductChange(item);
      return true;
    }
    /** 商品检索：0 条提示商品不存在；1 条直接录入；多条弹出商品选择器 */
    async function searchReceiptProducts() {
      try {
        if (!receiptEditing.value) { showToast('单据为查看状态，点「修改」后再添加商品', 'error'); return; }
        const kw = String(receiptProductKeyword.value || '').trim();
        const d = await queryDocProducts(kw, 1, 50);
        const rows = d.rows || [];
        if (!rows.length) { showToast('商品不存在', 'error'); return; }
        if (rows.length === 1) {
          const ok = await pickReceiptProduct(rows[0]);
          if (ok) receiptProductKeyword.value = '';
          return;
        }
        await openProdPicker('receipt', kw);
      } catch (e) { showToast(e.message || '商品检索失败', 'error'); }
    }
    // 入库行换商品：带出包装规格并刷新库存
    async function onReceiptProductChange(item) {
      const p = receiptProducts.value.find((x) => Number(x.id) === Number(item.productId));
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
      // 生鲜 / 称重 / 计件才显示毛重、皮重、净重（与商品档案「允许小数销售」同一判定口径）
      item.isFresh = Number(p.attrFresh) === 1 || Number(p.isWeigh) === 1 || [2, 3].includes(Number(p.priceType));
      // 有效期：优先按「生产日期 + 商品保质期」自动算；没录生产日期的行按收货日期兜底
      item.expireDate = receiptAutoExpire(item) || item.expireDate || '';
      await refreshReceiptStock(item);
    }
    /** 收货机构库存数：按当前收货仓实时查询 */
    async function refreshReceiptStock(item) {
      if (!receiptForm.warehouseId || !item.productId) { item.stockQty = 0; return; }
      try {
        const d = await request('/purchase-receipts/inventory-qty/' +
          receiptForm.warehouseId + '/' + item.productId);
        item.stockQty = Number(d.qty) || 0;
      } catch (e) { item.stockQty = 0; }
    }
    // 换仓库后逐行刷新可用库存
    async function onReceiptWarehouseChange() {
      for (const it of receiptForm.items) await refreshReceiptStock(it);
    }
    // 换包装单位后按成本价乘系数重算这一行单价
    function onReceiptUnitChange(item) {
      const f = receiptFactor(item);
      const p = receiptProducts.value.find((x) => Number(x.id) === Number(item.productId));
      if (p) item.price = Number(((Number(p.costPrice) || 0) * f).toFixed(2));
    }
    // 入库单加一行明细（默认取第一个商品）
    async function addReceiptItem() {
      const p = receiptProducts.value[0];
      if (!p) { showToast('请先建立商品档案', 'error'); return; }
      await pickReceiptProduct(p);
    }
    // 兼容「传行对象」和「传行下标」两种调用
    function receiptItemIndex(itemOrIdx) {
      if (typeof itemOrIdx === 'number') return itemOrIdx;
      return receiptForm.items.indexOf(itemOrIdx);
    }
    // 复制一行入库明细到下一行
    function copyReceiptItem(itemOrIdx) {
      const idx = receiptItemIndex(itemOrIdx);
      const src = receiptForm.items[idx];
      if (!src) return;
      const copy = JSON.parse(JSON.stringify(src));
      copy._rowKey = newRowKey();
      receiptForm.items.splice(idx + 1, 0, copy);
      focusRcItemRow(idx + 1);
    }
    // 删掉一行入库明细
    function removeReceiptItem(itemOrIdx) {
      const idx = receiptItemIndex(itemOrIdx);
      if (idx < 0) return;
      receiptForm.items.splice(idx, 1);
      const pages = Math.max(1, Math.ceil(receiptForm.items.length / Math.max(1, Number(rcItemSize.value) || 20)));
      if (rcItemPage.value > pages) rcItemPage.value = pages;
    }

    // 在生产日期上加天数算有效期至，非法日期返回空
    function addDays(base, days) {
      const d = base ? new Date(base) : new Date();
      if (isNaN(d.getTime())) return '';
      d.setDate(d.getDate() + Number(days || 0));
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }

    /** 商品保质期天数（商品档案里的保质期，0/空表示不按天算） */
    function receiptShelfLife(item) {
      if (!item || !item.productId) return 0;
      const p = receiptProducts.value.find((x) => Number(x.id) === Number(item.productId));
      const d = Number(p && p.shelfLifeDays);
      return Number.isFinite(d) && d > 0 ? d : 0;
    }
    /** 到期日 = 生产日期 + 商品保质期；没录生产日期时按收货日期兜底 */
    function receiptAutoExpire(item) {
      if (!item || !item.productId) return '';
      const days = receiptShelfLife(item);
      if (!days) return '';
      const base = item.productionDate || receiptForm.receiveDate || '';
      if (!base) return '';
      return addDays(base, days);
    }
    /** 录入/修改生产日期：读商品保质期自动算出有效期至 */
    function setReceiptProduction(item, v) {
      if (!item) return;
      item.productionDate = v || '';
      onReceiptProductionChange(item);
    }
    /** 录入/修改生产日期：读商品保质期自动算出有效期至 */
    function onReceiptProductionChange(item) {
      if (!item) return;
      const auto = receiptAutoExpire(item);
      if (auto) item.expireDate = auto;
      else if (!receiptShelfLife(item)) item.expireDate = item.expireDate || '';
    }
    /** 收货日期变了：没录生产日期的行按收货日期重算到期日 */
    function onReceiptReceiveDateChange() {
      for (const it of receiptForm.items) {
        if (!it.productId || it.productionDate) continue;
        const auto = receiptAutoExpire(it);
        if (auto) it.expireDate = auto;
      }
    }
    /** 该行商品是否要做效期管理（商品档案勾了有效期管理，或填了保质期天数） */
    function receiptNeedExpiry(item) {
      if (!item || !item.productId) return false;
      const p = receiptProducts.value.find((x) => Number(x.id) === Number(item.productId));
      if (!p) return false;
      return Number(p.enableExpiry) === 1 || receiptShelfLife(item) > 0;
    }

    /** 本门店可入库的仓库（本门店仓 + 总部仓） */
    const receiptWarehouses = computed(() => (whOptions.value || []).filter(
      (w) => Number(w.storeId) === Number(currentStoreId.value) || Number(w.storeId) === 0));

    // ---------- 验收机构（门店）检索：输入名称/编码 → 命中直接带出门店与收货仓 ----------
    const receiptStoreSuggestOpen = ref(false);
    let receiptStoreBlurTimer = null;
    // 门店关键词归一（去空格、转小写）便于模糊匹配
    function normStoreKey(v) { return String(v == null ? '' : v).trim().toLowerCase(); }
    // 按关键词在门店下拉里找候选（编码/名称/助记码都匹配）
    function findStoresByKeyword(kw) {
      const k = normStoreKey(kw);
      if (!k) return [];
      return (storeOptions.value || []).filter((s) =>
        normStoreKey(s.name).includes(k) || normStoreKey(s.code).includes(k) || String(s.id) === k);
    }
    // 门店 id → 名称，门店没匹配到就借仓库上的门店名兜底
    function receiptStoreNameOf(storeId) {
      const s = (storeOptions.value || []).find((x) => Number(x.id) === Number(storeId));
      if (s) return s.name;
      const w = (whOptions.value || []).find((x) => Number(x.storeId) === Number(storeId));
      return w ? (w.storeName || '') : '';
    }
    /** 已选门店的仓库范围；未选门店时回退到「本门店仓 + 总部仓」 */
    const receiptWarehouseOptions = computed(() => {
      const all = whOptions.value || [];
      const sid = Number(receiptForm.storeId);
      if (sid) {
        const own = all.filter((w) => Number(w.storeId) === sid);
        if (own.length) return own;
      }
      return receiptWarehouses.value;
    });
    const receiptStoreMatches = computed(() => findStoresByKeyword(receiptForm.storeKeyword));
    // 入库单门店框输入：编辑态才展开联动下拉
    function onReceiptStoreInput() { if (receiptEditing.value) receiptStoreSuggestOpen.value = true; }
    // 入库单门店框获得焦点：编辑态才展开候选项
    function onReceiptStoreFocus() { if (receiptEditing.value) receiptStoreSuggestOpen.value = true; }
    // 选定入库门店：同步门店、仓库，并重刷每行可用库存
    function applyReceiptStore(store, silent) {
      if (!store) return false;
      const sid = Number(store.id);
      receiptForm.storeId = sid;
      receiptForm.storeKeyword = store.name;
      receiptStoreSuggestOpen.value = false;
      const whs = (whOptions.value || []).filter((w) => Number(w.storeId) === sid);
      if (!whs.length) {
        showToast('门店「' + store.name + '」尚未配置收货仓', 'error');
        return true;
      }
      if (!whs.some((w) => Number(w.id) === Number(receiptForm.warehouseId))) {
        const main = whs.find((w) => w.isDefault) || whs[0];
        receiptForm.warehouseId = main.id;
        if (!silent) onReceiptWarehouseChange();
      }
      // 换了门店：供应商列表按新门店重取（总部供应商 + 该门店专属），当前选择不在新列表里就回落到总部第一家
      loadSuppliers(sid).then(() => {
        const cur = (suppliers.value || []).find((s) => Number(s.id) === Number(receiptForm.supplierId));
        if (cur) return;
        receiptForm.supplierId = hqSuppliers.value[0]?.id ?? (suppliers.value || [])[0]?.id ?? null;
        if (!silent) showToast('已按「' + store.name + '」可选供应商重新选择');
      });
      return true;
    }
    /** 回车 / 失焦校验：存在直接录入，不存在提示「门店不存在」，多个匹配展开下拉 */
    function resolveReceiptStore(silent) {
      const kw = String(receiptForm.storeKeyword || '').trim();
      if (!kw) {
        if (!silent) showToast('请输入验收机构（门店）名称或编码', 'error');
        return false;
      }
      const matches = findStoresByKeyword(kw);
      if (!matches.length) {
        if (!silent) showToast('门店不存在', 'error');
        return false;
      }
      const exact = matches.find((s) => normStoreKey(s.name) === normStoreKey(kw) || normStoreKey(s.code) === normStoreKey(kw));
      if (exact) return applyReceiptStore(exact, silent);
      if (matches.length === 1) return applyReceiptStore(matches[0], silent);
      receiptStoreSuggestOpen.value = true;
      if (!silent) showToast('匹配到多个门店，请从下拉列表中选择', 'error');
      return false;
    }
    // 门店框失焦后延迟收起候选，留时间给点击选中
    function onReceiptStoreBlur() {
      if (receiptStoreBlurTimer) clearTimeout(receiptStoreBlurTimer);
      receiptStoreBlurTimer = setTimeout(() => {
        if (!receiptEditing.value) return;
        receiptStoreSuggestOpen.value = false;
        const kw = String(receiptForm.storeKeyword || '').trim();
        if (!kw) return;
        if (resolveReceiptStore(true)) return;
        const hit = findStoresByKeyword(kw);
        if (!hit.length) {
          showToast('门店不存在', 'error');
          receiptForm.storeKeyword = receiptStoreNameOf(receiptForm.storeId);
        } else if (hit.length > 1) {
          showToast('匹配到多个门店，请从下拉列表中选择', 'error');
          receiptStoreSuggestOpen.value = true;
        }
      }, 160);
    }

