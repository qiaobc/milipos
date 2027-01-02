/* ===== 拆分片段：15-stock.js =====
   本段：库存管理入口、库存台账（区间进销存）、库存台账字段选择与列宽、库存查询（多店多仓）
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 库存管理 ----------
    // 各页查询条件是否展开（true=展开），统一放在这里，切页面不丢状态
    const flt = reactive({
      inventory: true, stockQuery: true, stockFlows: true, stockAlerts: true,
      stockChecks: true, otherStock: true, inventorySummary: true,
      distributionRequests: true, distributions: true, transfers: true,
      distributionDiffs: true,
      // 现金侧单据（1.48.0）：三个页面各有自己的查询区
      storeDeposit: true, storeCashBill: true, storeReconcile: true,
    });
    const inventory = ref([]); const inventoryKeyword = ref(''); const inventoryTotal = ref(0);
    const inventoryPage = ref(1); const inventorySize = ref(20);
    const inventoryWarehouseId = ref('');
    const inventoryStoreId = ref('');
    const inventoryCategoryId = ref(''); const inventoryBrandId = ref('');
    const inventorySku = ref(''); const inventoryBarcode = ref(''); const inventoryName = ref('');
    const inventoryProductStatus = ref(''); const inventoryQtyStatus = ref(0);
    const inventoryQtyOp = ref(''); const inventoryQtyVal = ref('');
    // 库存查询表尾合计：只算当前页，字段与表格列一一对应（在库/锁定/可用/安全库存）
    const invPageSum = computed(() => {
      const out = { quantity: 0, locked: 0, available: 0, safety: 0 };
      (inventory.value || []).forEach((r) => {
        out.quantity += Number(r.quantity || 0);
        out.locked += Number(r.lockedQuantity || 0);
        out.available += Number(r.availableQuantity || 0);
        out.safety += Number(r.safetyStock || 0);
      });
      ['quantity', 'locked', 'available', 'safety'].forEach((k) => {
        out[k] = Number(out[k].toFixed(3));
      });
      return out;
    });
    // 分页取库存现存量
    async function loadInventory() {
      try {
        const q = new URLSearchParams({ page: inventoryPage.value, size: inventorySize.value });
        if (inventoryKeyword.value) q.set('keyword', inventoryKeyword.value);
        if (inventoryWarehouseId.value) q.set('warehouseId', inventoryWarehouseId.value);
        if (inventoryStoreId.value) q.set('storeId', inventoryStoreId.value);
        if (inventoryCategoryId.value) q.set('categoryId', inventoryCategoryId.value);
        if (inventoryBrandId.value) q.set('brandId', inventoryBrandId.value);
        if (inventorySku.value) q.set('sku', inventorySku.value);
        if (inventoryBarcode.value) q.set('barcode', inventoryBarcode.value);
        if (inventoryName.value) q.set('name', inventoryName.value);
        if (inventoryProductStatus.value !== '') q.set('productStatus', inventoryProductStatus.value);
        if (Number(inventoryQtyStatus.value) > 0) q.set('qtyStatus', inventoryQtyStatus.value);
        if (inventoryQtyVal.value !== '' && inventoryQtyVal.value != null) {
          q.set('qtyOp', inventoryQtyOp.value || 'eq');
          q.set('qtyVal', inventoryQtyVal.value);
        }
        const d = await request('/inventory?' + q);
        inventory.value = d.records; inventoryTotal.value = d.total;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 库存列表回到第 1 页重查
    function reloadInventory() { inventoryPage.value = 1; loadInventory(); }
    // 重置库存查询的全部筛选条件
    function resetInventoryFilter() {
      inventoryKeyword.value = ''; inventoryWarehouseId.value = ''; inventoryStoreId.value = '';
      inventoryCategoryId.value = ''; inventoryBrandId.value = '';
      inventorySku.value = ''; inventoryBarcode.value = ''; inventoryName.value = '';
      inventoryProductStatus.value = ''; inventoryQtyStatus.value = 0;
      inventoryQtyOp.value = ''; inventoryQtyVal.value = '';
      inventoryPage.value = 1;
      invQuery();
    }
    /** 当前门店可选仓库（库存台账筛选用） */
    const inventoryWarehouses = computed(() =>
      whOptions.value.filter(w => Number(w.storeId) === Number(currentStoreId.value)));

    // ---------- 库存台账：按日期区间统计进销存（期初 / 入库 / 出库 / 期末） ----------
    // 两个口径并存：flow=进销存统计（默认，后台主要是看业务），stock=当前库存快照
    const INV_QUICK_RANGES = [
      { key: 'today', text: '今天' }, { key: 'yesterday', text: '昨天' },
      { key: 'week', text: '本周' }, { key: 'lastWeek', text: '上周' },
      { key: 'month', text: '本月' }, { key: 'lastMonth', text: '上月' },
      { key: 'last7', text: '近7天' }, { key: 'last30', text: '近30天' },
    ];
    const invMode = ref(localStorage.getItem('inv_mode') === 'stock' ? 'stock' : 'flow');
    const invQuick = ref('today');
    const invFrom = ref(todayStr());
    const invTo = ref(todayStr());
    const invLgRows = ref([]); const invLgTotal = ref(0);
    const invLgPage = ref(1); const invLgSize = ref(20);
    const invLgLoading = ref(false);
    const invLgOpen = reactive({});
    const invLgTotals = ref({
      beginQty: 0, inQty: 0, outQty: 0, endQty: 0,
      beginAmount: 0, inAmount: 0, outAmount: 0, endAmount: 0, productCount: 0,
    });
    const invLgIn = ref([]); const invLgOut = ref([]);

    // Date → YYYY-MM-DD（本地时区，库存流水默认区间用）
    function ymdLocal(d) {
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    /** 本周 / 上周一律按自然周（周一为第一天） */
    function pickInvRange(key) {
      const now = new Date();
      const mondayOffset = (now.getDay() + 6) % 7;
      let from = todayStr(), to = todayStr();
      if (key === 'yesterday') {
        const d = new Date(now); d.setDate(d.getDate() - 1); from = to = ymdLocal(d);
      } else if (key === 'week') {
        const d = new Date(now); d.setDate(d.getDate() - mondayOffset); from = ymdLocal(d); to = todayStr();
      } else if (key === 'lastWeek') {
        const s = new Date(now); s.setDate(s.getDate() - mondayOffset - 7);
        const e = new Date(s); e.setDate(e.getDate() + 6);
        from = ymdLocal(s); to = ymdLocal(e);
      } else if (key === 'month') {
        from = monthStartStr(); to = todayStr();
      } else if (key === 'lastMonth') {
        const s = new Date(now.getFullYear(), now.getMonth() - 1, 1);
        const e = new Date(now.getFullYear(), now.getMonth(), 0);
        from = ymdLocal(s); to = ymdLocal(e);
      } else if (key === 'last7') {
        const d = new Date(now); d.setDate(d.getDate() - 6); from = ymdLocal(d); to = todayStr();
      } else if (key === 'last30') {
        const d = new Date(now); d.setDate(d.getDate() - 29); from = ymdLocal(d); to = todayStr();
      }
      invQuick.value = key; invFrom.value = from; invTo.value = to;
      invLgPage.value = 1;
      loadInventoryLedger();
    }
    // 手改日期区间就切到「自定义」，起止颠倒时自动对调
    function onInvDateChange() {
      invQuick.value = 'custom';
      if (invFrom.value > invTo.value) { const t = invFrom.value; invFrom.value = invTo.value; invTo.value = t; }
      invLgPage.value = 1;
      loadInventoryLedger();
    }
    const invDays = computed(() => {
      if (!invFrom.value || !invTo.value) return 0;
      const a = new Date(invFrom.value + 'T00:00:00');
      const b = new Date(invTo.value + 'T00:00:00');
      if (isNaN(a.getTime()) || isNaN(b.getTime())) return 0;
      return Math.max(1, Math.round((b - a) / 86400000) + 1);
    });

    // 按区间取库存流水汇总（出入库、结存）
    async function loadInventoryLedger() {
      invLgLoading.value = true;
      try {
        const q = new URLSearchParams({ from: invFrom.value, to: invTo.value, page: invLgPage.value, size: invLgSize.value });
        if (inventoryStoreId.value) q.set('storeId', inventoryStoreId.value);
        if (inventoryWarehouseId.value) q.set('warehouseId', inventoryWarehouseId.value);
        if (inventoryCategoryId.value) q.set('categoryId', inventoryCategoryId.value);
        if (inventoryBrandId.value) q.set('brandId', inventoryBrandId.value);
        if (inventorySku.value) q.set('sku', inventorySku.value);
        if (inventoryBarcode.value) q.set('barcode', inventoryBarcode.value);
        if (inventoryName.value) q.set('name', inventoryName.value);
        const d = await request('/inventory/ledger?' + q);
        invLgRows.value = d.records || [];
        invLgTotal.value = Number(d.total || 0);
        invLgTotals.value = d.totals || invLgTotals.value;
        invLgIn.value = d.inBreakdown || [];
        invLgOut.value = d.outBreakdown || [];
        Object.keys(invLgOpen).forEach((k) => delete invLgOpen[k]);
      } catch (e) { showToast(e.message, 'error'); }
      finally { invLgLoading.value = false; }
    }
    // 展开/收起一条库存流水汇总的明细
    function toggleInvLgRow(id) { invLgOpen[id] = !invLgOpen[id]; }
    /** 展开行里的分类明细：只列有数量的类型 */
    function invLgItems(row, dir) {
      const d = (dir === 'in' ? row.inDetail : row.outDetail) || {};
      const map = dir === 'in'
        ? [['purchase', '采购入库'], ['refund', '销售退单'], ['other', '其他入库'], ['transfer', '转仓入'], ['check', '盘盈']]
        : [['sale', '销售出库'], ['purchase', '采购退货'], ['other', '其他出库'], ['damage', '报损'], ['transfer', '转仓出'], ['check', '盘亏']];
      return map.filter(([k]) => Number(d[k] || 0) !== 0).map(([k, text]) => ({ key: k, text, qty: Number(d[k] || 0) }));
    }
    const invLgInList = computed(() => (invLgIn.value || []).filter((x) => Number(x.qty) !== 0));
    const invLgOutList = computed(() => (invLgOut.value || []).filter((x) => Number(x.qty) !== 0));
    const invLgInText = computed(() => invLgInList.value.map((x) => `${x.text} ${money2(x.qty)}`).join(' · '));
    const invLgOutText = computed(() => invLgOutList.value.map((x) => `${x.text} ${money2(x.qty)}`).join(' · '));

    // ---------- 库存台账：字段选择 + 列宽（按账号存本机） ----------
    const INV_LEDGER_COLS = [
      { key: 'name', label: '商品名称', w: 190, fixed: true },
      { key: 'sku', label: '商品编码', w: 120 },
      { key: 'barcode', label: '国际条码', w: 120 },
      { key: 'spec', label: '规格', w: 90 },
      { key: 'unit', label: '单位', w: 70 },
      { key: 'categoryName', label: '商品类别', w: 110 },
      { key: 'brandName', label: '品牌', w: 100 },
      { key: 'costPrice', label: '成本价', w: 90, num: true, money: true },
      { key: 'beginQty', label: '期初数量', w: 90, num: true },
      { key: 'inQty', label: '入库数量', w: 90, num: true },
      { key: 'outQty', label: '出库数量', w: 90, num: true },
      { key: 'endQty', label: '期末数量', w: 90, num: true, bold: true },
      { key: 'beginAmount', label: '期初金额', w: 105, num: true, money: true },
      { key: 'inAmount', label: '入库金额', w: 105, num: true, money: true },
      { key: 'outAmount', label: '出库金额', w: 105, num: true, money: true },
      { key: 'endAmount', label: '期末成本', w: 105, num: true, money: true },
    ];
    const INV_COL_DEFAULT = ['name', 'sku', 'barcode', 'beginQty', 'inQty', 'outQty', 'endQty', 'inAmount', 'outAmount', 'endAmount'];
    const invColOpen = ref(false);
    const invCols = ref(INV_COL_DEFAULT.slice());
    const invColW = ref({});
    (function initInvCols() {
      try {
        const s = JSON.parse(localStorage.getItem('inv_ledger_cols') || 'null');
        if (Array.isArray(s) && s.length) invCols.value = s.filter((k) => k === 'name' || INV_LEDGER_COLS.some((c) => c.key === k));
        const w = JSON.parse(localStorage.getItem('inv_ledger_widths') || 'null');
        if (w && typeof w === 'object') invColW.value = w;
      } catch (e) { /* 存档坏了就用默认 */ }
    })();
    const visibleInvCols = computed(() => INV_LEDGER_COLS.filter((c) => invCols.value.includes(c.key)));
    const invTableWidth = computed(() => visibleInvCols.value.reduce((s, c) => s + (Number(invColW.value[c.key]) || c.w), 0));
    // 把库存流水的列显示与列宽存到本地
    function persistInvCols() {
      localStorage.setItem('inv_ledger_cols', JSON.stringify(invCols.value));
      localStorage.setItem('inv_ledger_widths', JSON.stringify(invColW.value));
    }
    // 切换某列的显示；固定列不允许隐藏
    function toggleInvCol(key) {
      const col = INV_LEDGER_COLS.find((c) => c.key === key);
      if (!col || col.fixed) return;
      invCols.value = invCols.value.includes(key)
        ? invCols.value.filter((k) => k !== key)
        : INV_LEDGER_COLS.filter((c) => invCols.value.includes(c.key) || c.key === key).map((c) => c.key);
      persistInvCols();
    }
    // 设置某列宽度（限制 50~600px）
    function setInvColW(key, val) {
      const n = Math.min(Math.max(Number(val) || 0, 50), 600);
      const col = INV_LEDGER_COLS.find((c) => c.key === key);
      invColW.value = { ...invColW.value, [key]: n || (col ? col.w : 100) };
      persistInvCols();
    }
    // 列设置恢复默认
    function resetInvCols() {
      invCols.value = INV_COL_DEFAULT.slice();
      invColW.value = {};
      persistInvCols();
    }
    // 按列定义格式化单元格（金额带¥、数字保留两位、空值显示—）
    function invColVal(r, c) {
      const v = r[c.key];
      if (c.money) return '¥' + money(v || 0);
      if (c.num) return Number(v) ? money2(v) : '—';
      return v || '—';
    }

    // 切库存的「现存量 / 流水」模式并记住选择
    function switchInvMode(m) {
      if (invMode.value === m) return;
      invMode.value = m;
      localStorage.setItem('inv_mode', m);
      invQuery();
    }
    /** 页面进入时按记住的口径加载 */
    function invModeInit() {
      if (invMode.value === 'flow') loadInventoryLedger();
      else loadInventory();
    }
    /** 统一查询入口：两种口径共用一个「查询」按钮 */
    function invQuery() {
      if (invMode.value === 'flow') { invLgPage.value = 1; loadInventoryLedger(); }
      else { inventoryPage.value = 1; loadInventory(); }
    }
    // ---------- 库存查询：同一商品在多个门店 / 仓库的库存分别列出 ----------
    const sqStoreId = ref(''); const sqWarehouseId = ref('');
    const sqSku = ref(''); const sqBarcode = ref(''); const sqName = ref('');
    const sqCategoryId = ref(''); const sqBrandId = ref(''); const sqSupplierId = ref('');
    const sqProductStatus = ref(''); const sqQtyOp = ref(''); const sqQtyVal = ref('');
    const sqRows = ref([]); const sqTotal = ref(0);
    const sqPage = ref(1); const sqSize = ref(20);
    const sqSummary = ref({ storeCount: 0, warehouseCount: 0, productCount: 0, qtySum: 0, amountSum: 0 });
    const sqStores = ref([]);
    const sqOrderBy = ref('product');

    /** 选了机构就只留该机构的仓库，避免出现「A 店的商品挂在 B 店仓库」这种错配 */
    const sqWarehouseOptions = computed(() => {
      const all = whOptions.value || [];
      if (!sqStoreId.value) return all;
      return all.filter((w) => Number(w.storeId) === Number(sqStoreId.value));
    });

    /** 库存查询条件：全部走「输入即检索」的选择框，不预先展开全量下拉 */
    const sqStoreOpts = computed(() => (sqStores.value || []).map((s) => ({ value: s.id, label: s.name, sub: s.code || '' })));
    const sqWhOpts = computed(() => (sqWarehouseOptions.value || []).map((w) => ({ value: w.id, label: w.name, sub: w.storeName || '' })));
    const sqCatOpts = computed(() => (categoryOptions.value || []).map((c) => ({ value: c.id, label: c.path })));
    const sqBrandOpts = computed(() => (brandsAll.value || []).map((b) => ({ value: b.id, label: b.name })));
    const sqSupOpts = computed(() => (suppliersAll.value || []).map((s) => ({ value: s.id, label: s.name, sub: s.code || '' })));
    const SQ_STATUS_OPTS = [
      { value: '1', label: '新品' }, { value: '2', label: '正常' }, { value: '3', label: '停购' },
      { value: '4', label: '停售' }, { value: '5', label: '淘汰' },
    ];

    /** 数量展示：最多 3 位小数并去掉末尾 0，整数直接显示（带千分位） */
    function fmtQty(v) {
      const n = Number(v || 0);
      if (!n) return '0';
      const fixed = Number(n.toFixed(3));
      return fixed.toLocaleString('zh-CN', { maximumFractionDigits: 3 });
    }
    /** 金额展示：两位小数 + 千分位（仅用于汇总行，不改全局 money） */
    function fmtMoneyK(v) {
      const n = Number(v || 0);
      return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    /** 库存查询：当前页合计，用于底部汇总与全部结果对照 */
    const sqPageQty = computed(() => sqRows.value.reduce((s, r) => s + Number(r.quantity || 0), 0));
    const sqPageAmount = computed(() => sqRows.value.reduce((s, r) => s + Number(r.amount || 0), 0));

    // 首屏加载库存查询要用的档案下拉与门店列表
    async function loadStockQueryPage() {
      if (!categoryOptions.value.length || !brandsAll.value.length || !suppliersAll.value.length) loadArchiveOptions();
      if (!whOptions.value.length) loadWarehouseOptions();
      if (!sqStores.value.length) {
        try { sqStores.value = (await request('/stores?page=1&size=200')).records || []; }
        catch (e) { sqStores.value = []; }
      }
      sqPage.value = 1;
      loadStockQuery();
    }
    // 换门店后仓库不在该门店范围内就清空仓库
    function onSqStoreChange() {
      if (sqWarehouseId.value && !sqWarehouseOptions.value.some((w) => Number(w.id) === Number(sqWarehouseId.value))) {
        sqWarehouseId.value = '';
      }
      sqPage.value = 1;
    }
    // 按条件分页查库存（模板传事件对象时不当页码）
    async function loadStockQuery(page) {
      try {
        const p = Number(page);
        if (Number.isInteger(p) && p > 0) sqPage.value = p;
        const q = new URLSearchParams({ page: sqPage.value, size: sqSize.value });
        if (sqOrderBy.value) q.set('orderBy', sqOrderBy.value);
        if (sqStoreId.value) q.set('storeId', sqStoreId.value);
        if (sqWarehouseId.value) q.set('warehouseId', sqWarehouseId.value);
        if (sqSku.value) q.set('sku', sqSku.value);
        if (sqBarcode.value) q.set('barcode', sqBarcode.value);
        if (sqName.value) q.set('name', sqName.value);
        if (sqCategoryId.value) q.set('categoryId', sqCategoryId.value);
        if (sqBrandId.value) q.set('brandId', sqBrandId.value);
        if (sqSupplierId.value) q.set('supplierId', sqSupplierId.value);
        if (sqProductStatus.value !== '') q.set('productStatus', sqProductStatus.value);
        if (sqQtyVal.value !== '' && sqQtyVal.value != null) {
          q.set('qtyOp', sqQtyOp.value || 'eq');
          q.set('qtyVal', sqQtyVal.value);
        }
        const d = await request('/inventory/search?' + q);
        sqRows.value = d.records || [];
        sqTotal.value = d.total || 0;
        if (d.summary) sqSummary.value = d.summary;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 重置库存查询条件
    function resetStockQuery() {
      sqStoreId.value = ''; sqWarehouseId.value = '';
      sqSku.value = ''; sqBarcode.value = ''; sqName.value = '';
      sqCategoryId.value = ''; sqBrandId.value = ''; sqSupplierId.value = '';
      sqProductStatus.value = ''; sqQtyOp.value = ''; sqQtyVal.value = '';
      sqOrderBy.value = 'product';
      sqPage.value = 1;
      loadStockQuery();
    }

    const stockFlows = ref([]); const stockFlowTotal = ref(0);    const stockFlowType = ref(undefined); const stockFlowKeyword = ref('');
    const stockFlowPage = ref(1); const stockFlowSize = ref(20);
    const stockFlowStoreId = ref(''); const stockFlowWarehouseId = ref('');
    const stockFlowDirection = ref(''); const stockFlowNo = ref('');
    const stockFlowProductName = ref(''); const stockFlowBarcode = ref('');
    const stockFlowDateFrom = ref(''); const stockFlowDateTo = ref('');
    // 按类型取库存流水明细（只有数字类型才当类型用）
    async function loadStockFlows(type) {
      try {
        // 同上：@click 传进来的是事件对象，只有数字类型才当作流水类型
        const t = Number(type);
        if (Number.isInteger(t) && t >= 1 && t <= 11) stockFlowType.value = t;
        const q = new URLSearchParams({ page: stockFlowPage.value, size: stockFlowSize.value });
        if (stockFlowType.value != null) q.set('type', stockFlowType.value);
        if (stockFlowKeyword.value) q.set('keyword', stockFlowKeyword.value);
        if (stockFlowStoreId.value) q.set('storeId', stockFlowStoreId.value);
        if (stockFlowWarehouseId.value) q.set('warehouseId', stockFlowWarehouseId.value);
        if (stockFlowDirection.value) q.set('direction', stockFlowDirection.value);
        if (stockFlowNo.value) q.set('no', stockFlowNo.value);
        if (stockFlowProductName.value) q.set('productName', stockFlowProductName.value);
        if (stockFlowBarcode.value) q.set('barcode', stockFlowBarcode.value);
        if (stockFlowDateFrom.value) q.set('dateFrom', stockFlowDateFrom.value);
        if (stockFlowDateTo.value) q.set('dateTo', stockFlowDateTo.value);
        const d = await request('/inventory/flows?' + q);
        stockFlows.value = d.records; stockFlowTotal.value = d.total;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 库存流水回到第 1 页重查
    function reloadStockFlows() { stockFlowPage.value = 1; loadStockFlows(); }
    // 重置库存流水的筛选条件
    function resetStockFlowFilter() {
      stockFlowType.value = undefined; stockFlowKeyword.value = '';
      stockFlowStoreId.value = ''; stockFlowWarehouseId.value = '';
      stockFlowDirection.value = ''; stockFlowNo.value = '';
      stockFlowProductName.value = ''; stockFlowBarcode.value = '';
      stockFlowDateFrom.value = ''; stockFlowDateTo.value = '';
      reloadStockFlows();
    }
    const stockAlerts = ref([]);
    const alertStoreId = ref(''); const alertWarehouseId = ref('');
    const alertCategoryId = ref(''); const alertBrandId = ref('');
    const alertType = ref(0); const alertKeyword = ref('');
    // 按条件取库存预警（缺货/超储/临期等）
    async function loadStockAlerts() {
      try {
        const q = new URLSearchParams();
        if (alertStoreId.value) q.set('storeId', alertStoreId.value);
        if (alertWarehouseId.value) q.set('warehouseId', alertWarehouseId.value);
        if (alertCategoryId.value) q.set('categoryId', alertCategoryId.value);
        if (alertBrandId.value) q.set('brandId', alertBrandId.value);
        if (Number(alertType.value) > 0) q.set('alertType', alertType.value);
        if (alertKeyword.value) q.set('keyword', alertKeyword.value);
        stockAlerts.value = await request('/inventory/alerts?' + q);
      } catch (e) { showToast(e.message, 'error'); }
    }
    /** 行内设置安全库存：保存后按当前条件重新拉列表，保证数字与首页卡片一致 */
    async function saveAlertSafety(a) {
      const v = Number(a.editSafety);
      if (!Number.isFinite(v) || v < 0) { showToast('安全库存必须是不小于 0 的数字', 'error'); return; }
      a.saving = true;
      try {
        await request('/inventory/safety-stock', { method: 'PATCH', body: JSON.stringify({ storeId: a.storeId, productId: a.productId, safetyStock: v }) });
        showToast('安全库存已更新');
        await loadStockAlerts();
      } catch (e) { showToast(e.message, 'error'); }
      a.saving = false;
    }
    // 重置库存预警筛选
    function resetAlertFilter() {
      alertStoreId.value = ''; alertWarehouseId.value = '';
      alertCategoryId.value = ''; alertBrandId.value = ''; alertType.value = 0; alertKeyword.value = '';
      loadStockAlerts();
    }

