/* ===== 拆分片段：17-stock-inout-produce.js =====
   本段：其他入库/其他出库、生产加工（组合/拆分/BOM）、BOM 配方、按配方批量排产
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 其他入库 / 其他出库 ----------
    const otherType = ref(5);
    const otherStocks = ref([]); const otherTotal = ref(0);
    const otherKeyword = ref(''); const otherPage = ref(1); const otherSize = ref(20);
    const otherStoreId = ref(''); const otherWarehouseId = ref('');
    const otherNo = ref(''); const otherProductName = ref('');
    const otherDateFrom = ref(''); const otherDateTo = ref('');
    // 按类型（报损/领用/其他出入库）取单据列表
    async function loadOtherStocks(type) {
      if (type != null) { otherType.value = type; otherPage.value = 1; }
      try {
        const q = new URLSearchParams({ type: otherType.value, page: otherPage.value, size: otherSize.value });
        if (otherKeyword.value) q.set('keyword', otherKeyword.value);
        if (otherStoreId.value) q.set('storeId', otherStoreId.value);
        if (otherWarehouseId.value) q.set('warehouseId', otherWarehouseId.value);
        if (otherNo.value) q.set('no', otherNo.value);
        if (otherProductName.value) q.set('productName', otherProductName.value);
        if (otherDateFrom.value) q.set('dateFrom', otherDateFrom.value);
        if (otherDateTo.value) q.set('dateTo', otherDateTo.value);
        const d = await request('/other-stocks?' + q);
        otherStocks.value = d.records; otherTotal.value = d.total;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 其它出入库列表回到第 1 页重查
    function reloadOtherStocks() { otherPage.value = 1; loadOtherStocks(); }
    // 重置其它出入库的筛选条件
    function resetOtherFilter() {
      otherKeyword.value = ''; otherStoreId.value = ''; otherWarehouseId.value = '';
      otherNo.value = ''; otherProductName.value = '';
      otherDateFrom.value = ''; otherDateTo.value = '';
      reloadOtherStocks();
    }
    const otherModal = ref(false);
    const otherDraft = reactive({ type: 5, remark: '', items: [] });
    // 打开其它出入库开单弹窗（首次先加载商品）
    async function showOtherModal(type) {
      try {
        if (!purchaseProducts.value.length) {
          const d = await request('/products?size=200'); purchaseProducts.value = d.records;
        }
        Object.assign(otherDraft, {
          type: type ?? otherType.value, remark: '',
          items: [newBlankRow()],
        });
        otherModal.value = true;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 其它出入库行取商品名（草稿只存了 id 时按 id 找）
    function otherDraftProductName(item) {
      if (!item) return '';
      if (item.productName) return item.productName;
      const p = purchaseProducts.value.find((x) => Number(x.id) === Number(item.productId));
      return p ? p.name : ('商品 #' + item.productId);
    }
    // 往其它出入库草稿加商品，已有该商品就累加数量
    function addOtherProduct(p, target) {
      if (!p || !p.id) return false;
      const list = otherDraft.items;
      let item = null;
      if (target) item = list.find((x) => x === target || (x._rowKey && x._rowKey === target._rowKey));
      if (item && Number(item.productId) > 0) item = null;
      if (!item) item = list.find((x) => !(Number(x.productId) > 0));
      if (!item) { list.push(newBlankRow()); item = list[list.length - 1]; }
      item.productId = p.id; item.productName = p.name || ''; item.qty = 1; item.price = Number(p.costPrice) || 0;
      if (!item._rowKey) item._rowKey = newRowKey();
      return true;
    }
    // 其它出入库加一行（默认取第一个商品）
    function addOtherItem() {
      const p = purchaseProducts.value[0];
      if (!p) { showToast('请先建立商品档案', 'error'); return; }
      addOtherProduct(p);
    }
    // 删掉其它出入库的一行
    function removeOtherItem(idx) { otherDraft.items.splice(idx, 1); }
    // 提交其它出入库单：至少要有一条明细，空行自动清掉
    async function submitOtherStock() {
      const rows = filledRows(otherDraft.items);   // 空行自动清理，只保存有数据的行
      if (!rows.length) { showToast('请至少添加一条明细', 'error'); return; }
      try {
        await request('/other-stocks', { method: 'POST', body: JSON.stringify({
          type: otherDraft.type, remark: otherDraft.remark,
          items: rows.map(i => ({ productId: Number(i.productId), qty: Number(i.qty), price: Number(i.price) })),
        }) });
        otherModal.value = false; showToast('单据已保存，库存已更新'); loadOtherStocks(); loadInventory();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除其它出入库单：二次确认，会回滚库存
    async function removeOtherStock(row) {
      if (!await uiConfirm('确定删除单据「' + row.changeNo + '」吗？将回滚库存。')) return;
      try { await request('/other-stocks/' + row.id, { method: 'DELETE' }); showToast('已删除'); loadOtherStocks(); loadInventory(); }
      catch (e) { showToast(e.message, 'error'); }
    }

    // ---------- 商品管理 / 生产加工：组合、拆分、BOM 加工 ----------
    const PROCESS_TYPES = [{ value: 1, label: '组合' }, { value: 2, label: '拆分' }, { value: 3, label: 'BOM 加工' }];
    const PROCESS_COST_MODES = [
      { value: 1, label: '按数量分摊' }, { value: 2, label: '按售价分摊' }, { value: 3, label: '手工比例' },
    ];
    const processTab = ref('orders');       // orders 加工单 / boms 配方
    const processFilter = reactive({ type: '', status: '', keyword: '', dateFrom: '', dateTo: '' });
    const processOrders = ref([]);
    const processPage = ref(1); const processSize = ref(20); const processTotal = ref(0);
    const processLoading = ref(false);
    const processEditing = ref(false);
    const processDraft = reactive({
      id: null, type: 1, warehouseId: null, finishedProductId: null, finishedProductName: '',
      planQty: 1, costMode: 2, bomId: null, remark: '', items: [],
    });
    const processDetail = ref(null);
    const processSummary = ref({ orders: 0, pending: 0, cost: 0, outQty: 0 });
    const processBoms = ref([]);
    const processBomEditing = ref(false);
    const processBomDraft = reactive({
      id: null, bomType: 1, finishedProductId: null, finishedProductName: '',
      outputQty: 1, costMode: 2, lossRate: 0, effectiveFrom: '', versionNo: 1,
      remark: '', items: [],
    });
    /** 批量排产弹窗 */
    const processBatch = reactive({
      open: false, saving: false, bomId: null, bomType: 1, finishedName: '', versionNo: 1,
      baseQty: 1, outputUnit: '', lossRate: 0, warehouseId: null,
      totalQty: 1, perBatch: null, remark: '',
    });
    /** 作业仓：优先当前门店的仓（主仓排前）；总部未切店时给全部仓 */
    const processWarehouses = computed(() => {
      const sid = Number(currentStoreId.value);
      const own = whOptions.value.filter(w => Number(w.storeId) === sid);
      if (own.length) return own;
      return whOptions.value;
    });
    // 加工类型值 → 中文名
    const processTypeText = (t) => (PROCESS_TYPES.find(x => x.value === Number(t)) || {}).label || '-';
    // 成本分摊方式值 → 中文名
    const processCostModeText = (m) => (PROCESS_COST_MODES.find(x => x.value === Number(m)) || {}).label || '-';
    const processInTotal = computed(() => (processDraft.items || [])
      .filter(i => Number(i.direction) === 1 && Number(i.productId) > 0)
      .reduce((s, i) => s + Number(i.actualQty || 0) * Number(i.costPrice || 0), 0));
    const processOutQty = computed(() => (processDraft.items || [])
      .filter(i => Number(i.direction) === 2 && Number(i.productId) > 0)
      .reduce((s, i) => s + Number(i.actualQty || 0), 0));
    const processOutSale = computed(() => (processDraft.items || [])
      .filter(i => Number(i.direction) === 2 && Number(i.productId) > 0)
      .reduce((s, i) => s + Number(i.actualQty || 0) * Number(i.salePrice || 0), 0));

    // 切加工页签（加工单/配方），切过去再懒加载对应列表
    function switchProcessTab(t) {
      processTab.value = t;
      processEditing.value = false; processBomEditing.value = false;
      if (t === 'boms') loadProcessBoms();
      else loadProcessOrders();
    }
    // 把加工列表的筛选条件拼成参数对象
    function processFilterParams() {
      return {
        type: processFilter.type || '', status: processFilter.status || '',
        keyword: processFilter.keyword || '',
        dateFrom: processFilter.dateFrom || '', dateTo: processFilter.dateTo || '',
      };
    }
    // 取加工汇总（单数、投入产出与成本合计）
    async function loadProcessSummary() {
      try {
        const d = await request('/process/summary?' + new URLSearchParams(processFilterParams()).toString());
        processSummary.value = {
          orders: Number(d.orders || 0), pending: Number(d.pending || 0),
          cost: Number(d.cost || 0), outQty: Number(d.outQty || 0),
        };
      } catch (e) { processSummary.value = { orders: 0, pending: 0, cost: 0, outQty: 0 }; }
    }
    // 取加工单分页列表，同时刷新汇总
    async function loadProcessOrders() {
      processLoading.value = true;
      loadProcessSummary();
      try {
        const q = new URLSearchParams(Object.assign({
          page: processPage.value, size: processSize.value,
        }, processFilterParams()));
        const d = await request('/process/orders?' + q.toString());
        processOrders.value = d.rows || [];
        processTotal.value = Number(d.total || 0);
      } catch (e) {
        processOrders.value = []; processTotal.value = 0;
        showToast(e.message || '加工单加载失败', 'error');
      } finally { processLoading.value = false; }
    }
    // 加工单按条件查询（回到第 1 页）
    function searchProcessOrders() { processPage.value = 1; loadProcessOrders(); }
    // 重置加工单筛选
    function resetProcessFilter() {
      processFilter.type = ''; processFilter.status = '';
      processFilter.keyword = ''; processFilter.dateFrom = ''; processFilter.dateTo = '';
      processPage.value = 1; loadProcessOrders();
    }
    // 新建一条加工明细行（投入方向 1 / 产出方向 2）
    function blankProcessItem(direction) {
      return { direction, productId: null, productName: '', sku: '', spec: '', unitName: '',
        qty: 1, actualQty: 1, shareRatio: 0, costPrice: 0, salePrice: 0, stock: 0 };
    }
    // 把作业仓默认选成该门店的默认仓
    async function resetProcessToDefaultWarehouse() {
      if (!whOptions.value.length) await loadWarehouseOptions();
      const list = processWarehouses.value;
      const main = list.find(w => w.isDefault) || list[0];
      processDraft.warehouseId = main ? main.id : null;
    }
    // 新建加工单草稿（默认取默认仓与当天）
    async function newProcessOrder(type) {
      await resetProcessToDefaultWarehouse();
      Object.assign(processDraft, {
        id: null, type: type || 1, finishedProductId: null, finishedProductName: '',
        planQty: 1, costMode: 2, bomId: null, remark: '',
        items: [blankProcessItem(1), blankProcessItem(2)],
      });
      processEditing.value = true;
    }
    // 查看加工单详情
    async function openProcessOrder(row) {
      try {
        processDetail.value = await request('/process/orders/' + row.id);
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 关闭加工单详情
    function closeProcessDetail() { processDetail.value = null; }
    // 把加工单转成可编辑草稿：只有待审核的能改
    async function editProcessOrder() {
      const d = processDetail.value;
      if (!d) return;
      if (Number(d.status) !== 1) { showToast('只有待审核的加工单可以修改', 'error'); return; }
      Object.assign(processDraft, {
        id: d.id, type: d.type, warehouseId: d.warehouseId, costMode: d.costMode,
        finishedProductId: d.finishedProductId, finishedProductName: d.finishedName,
        planQty: d.planQty, bomId: d.bomId, remark: d.remark, items: [],
      });
      processDraft.items = (d.items || []).map(i => ({
        direction: i.direction, productId: i.productId, productName: i.productName, sku: i.sku,
        spec: i.spec, unitName: i.unitName, qty: i.qty, actualQty: i.actualQty,
        shareRatio: i.shareRatio, costPrice: i.costPrice, salePrice: i.salePrice, stock: i.stock,
      }));
      if (!processDraft.items.length) processDraft.items = [blankProcessItem(1), blankProcessItem(2)];
      processDetail.value = null;
      processEditing.value = true;
    }
    // 放弃本次加工单编辑
    function cancelProcessEdit() { processEditing.value = false; }

    /** 选商品：用现有商品选择器，回调里回填到指定位置 */
    function pickProcessFinished() {
      openProdPicker('process', '', {
        onPick: async (list) => {
          const p = list[0];
          if (!p) return;
          processDraft.finishedProductId = p.id;
          processDraft.finishedProductName = p.name || '';
          try {
            const d = await request('/process/orders/preview', {
              method: 'POST', body: JSON.stringify({
                type: processDraft.type, productId: p.id, qty: Number(processDraft.planQty || 1),
                warehouseId: processDraft.warehouseId,
              }),
            });
            processDraft.bomId = d.bomId;
            processDraft.costMode = d.costMode || 2;
            processDraft.items = (d.items || []).map(i => ({ ...i }));
            showToast('已按配方带出 ' + processDraft.items.length + ' 行明细');
          } catch (e) {
            showToast(e.message || '该商品还没有配方，可手工添加明细', 'error');
          }
        },
      });
    }
    // 给某条明细行选商品（复用统一商品选择器）
    function pickProcessItem(item) {
      openProdPicker('process', '', {
        onPick: (list) => {
          const p = list[0];
          if (!p || !item) return;
          item.productId = p.id; item.productName = p.name || '';
          item.sku = p.sku || ''; item.spec = p.spec || '';
          item.unitName = p.unitName || p.packingUnit || '';
          item.costPrice = Number(p.costPrice || 0);
          item.salePrice = Number(p.salePrice || 0);
        },
      });
    }
    // 加一条加工明细（指定投入/产出方向）
    function addProcessItem(direction) {
      processDraft.items.push(blankProcessItem(direction));
    }
    // 删掉一条加工明细
    function removeProcessItem(idx) { processDraft.items.splice(idx, 1); }
    // 保存加工单：投入和产出至少各一条
    async function saveProcessOrder() {
      const items = (processDraft.items || []).filter(i => Number(i.productId) > 0);
      if (!items.some(i => Number(i.direction) === 1)) { showToast('请至少添加一行投入商品', 'error'); return; }
      if (!items.some(i => Number(i.direction) === 2)) { showToast('请至少添加一行产出商品', 'error'); return; }
      try {
        const payload = JSON.stringify({
          type: processDraft.type, warehouseId: processDraft.warehouseId,
          finishedProductId: processDraft.finishedProductId, bomId: processDraft.bomId,
          planQty: processDraft.planQty, costMode: processDraft.costMode, remark: processDraft.remark,
          items: items.map(i => ({
            direction: i.direction, productId: i.productId,
            qty: Number(i.qty || i.actualQty || 0), actualQty: Number(i.actualQty || 0),
            shareRatio: Number(i.shareRatio || 0),
          })),
        });
        const d = processDraft.id
          ? await request('/process/orders/' + processDraft.id, { method: 'PUT', body: payload })
          : await request('/process/orders', { method: 'POST', body: payload });
        processEditing.value = false;
        showToast('加工单已保存：' + d.orderNo);
        loadProcessOrders();
      } catch (e) { showToast(e.message || '保存失败', 'error'); }
    }
    // 审核加工单：审核后立即增减库存
    async function auditProcessOrder(row) {
      if (!await uiConfirm('审核后立即增减库存（单号 ' + (row.orderNo || '') + '），确定审核？')) return;
      try {
        const d = await request('/process/orders/' + row.id + '/audit', { method: 'POST', body: JSON.stringify({}) });
        showToast('已审核，投入成本 ¥' + money(d.totalCost));
        if (processDetail.value && Number(processDetail.value.id) === Number(row.id)) openProcessOrder(row);
        loadProcessOrders();
      } catch (e) {
        const msg = e.message || '审核失败';
        if (msg.indexOf('损耗上限') >= 0) {
          if (!await uiConfirm(msg + '。仍要按实际用量审核吗？')) return;
          try {
            const d2 = await request('/process/orders/' + row.id + '/audit', {
              method: 'POST', body: JSON.stringify({ force: true }),
            });
            showToast('已审核（超损耗放行），投入成本 ¥' + money(d2.totalCost));
            if (processDetail.value && Number(processDetail.value.id) === Number(row.id)) openProcessOrder(row);
            loadProcessOrders();
          } catch (e2) { showToast(e2.message || '审核失败', 'error'); }
          return;
        }
        showToast(msg, 'error');
      }
    }
    // 作废加工单：会回滚库存与成本
    async function voidProcessOrder(row) {
      if (!await uiConfirm('作废后会把库存与成本回滚（单号 ' + (row.orderNo || '') + '），确定作废？')) return;
      try {
        await request('/process/orders/' + row.id + '/void', { method: 'POST' });
        showToast('已作废并回滚库存');
        if (processDetail.value && Number(processDetail.value.id) === Number(row.id)) openProcessOrder(row);
        loadProcessOrders();
      } catch (e) { showToast(e.message || '作废失败', 'error'); }
    }

    // ---- BOM 配方 ----
    async function loadProcessBoms() {
      try {
        const d = await request('/process/boms');
        processBoms.value = d.rows || [];
      } catch (e) { processBoms.value = []; showToast(e.message || '配方加载失败', 'error'); }
    }
    // 新建一条配方明细行
    function blankBomItem(direction) {
      return { direction, productId: null, productName: '', sku: '', spec: '', unitName: '',
        qty: 1, ratio: 0, lossRate: 0, salePrice: 0, costPrice: 0 };
    }
    // 新建配方草稿（默认当天生效）
    function newBom(type) {
      Object.assign(processBomDraft, {
        id: null, bomType: type || 1, finishedProductId: null, finishedProductName: '',
        outputQty: 1, costMode: 2, lossRate: 0, effectiveFrom: todayStr(), versionNo: 1,
        remark: '',
        items: [blankBomItem(1), blankBomItem(2)],
      });
      processBomEditing.value = true;
    }
    // 编辑已有配方，把后端数据灌进草稿
    async function editBom(row) {
      try {
        const d = await request('/process/boms/' + row.id);
        Object.assign(processBomDraft, {
          id: d.id, bomType: d.bomType, finishedProductId: d.finishedProductId,
          finishedProductName: d.finishedName, outputQty: d.outputQty,
          costMode: d.costMode, lossRate: d.lossRate, remark: d.remark,
          effectiveFrom: d.effectiveFrom || '', versionNo: Number(d.versionNo || 1),
          items: (d.items || []).map(i => ({ ...i })),
        });
        if (!processBomDraft.items.length) processBomDraft.items = [blankBomItem(1), blankBomItem(2)];
        processBomEditing.value = true;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 给配方选成品
    function pickBomFinished() {
      openProdPicker('process', '', {
        onPick: (list) => {
          const p = list[0];
          if (!p) return;
          processBomDraft.finishedProductId = p.id;
          processBomDraft.finishedProductName = p.name || '';
        },
      });
    }
    // 给配方某条明细选原料
    function pickBomItem(item) {
      openProdPicker('process', '', {
        onPick: (list) => {
          const p = list[0];
          if (!p || !item) return;
          item.productId = p.id; item.productName = p.name || '';
          item.sku = p.sku || ''; item.spec = p.spec || '';
          item.unitName = p.unitName || p.packingUnit || '';
          item.costPrice = Number(p.costPrice || 0);
          item.salePrice = Number(p.salePrice || 0);
        },
      });
    }
    // 加一条配方明细行
    function addBomItem(direction) { processBomDraft.items.push(blankBomItem(direction)); }
    // 删掉一条配方明细
    function removeBomItem(idx) { processBomDraft.items.splice(idx, 1); }
    // 保存配方：成品必填，投入至少一条
    async function saveBom() {
      const items = (processBomDraft.items || []).filter(i => Number(i.productId) > 0);
      if (!processBomDraft.finishedProductId) { showToast('请先选择成品', 'error'); return; }
      if (!items.some(i => Number(i.direction) === 1)) { showToast('请至少添加一行投入原料', 'error'); return; }
      if (!items.some(i => Number(i.direction) === 2)) { showToast('请至少添加一行产出商品', 'error'); return; }
      try {
        const payload = JSON.stringify({
          bomType: processBomDraft.bomType, finishedProductId: processBomDraft.finishedProductId,
          outputQty: processBomDraft.outputQty, costMode: processBomDraft.costMode,
          lossRate: processBomDraft.lossRate, remark: processBomDraft.remark,
          effectiveFrom: processBomDraft.effectiveFrom || null,
          items: items.map(i => ({
            direction: i.direction, productId: i.productId, qty: Number(i.qty || 0),
            ratio: Number(i.ratio || 0), lossRate: Number(i.lossRate || 0), unitName: i.unitName || '',
          })),
        });
        if (processBomDraft.id) await request('/process/boms/' + processBomDraft.id, { method: 'PUT', body: payload });
        else await request('/process/boms', { method: 'POST', body: payload });
        processBomEditing.value = false;
        showToast('配方已保存');
        loadProcessBoms();
      } catch (e) { showToast(e.message || '保存失败', 'error'); }
    }
    // 停用/删除配方
    async function deleteBom(row) {
      if (!await uiConfirm('确定停用/删除配方「' + (row.finishedName || '') + '」吗？')) return;
      try {
        const d = await request('/process/boms/' + row.id, { method: 'DELETE' });
        showToast(d.disabled ? '该配方已被加工单使用，已改为停用' : '已删除');
        loadProcessBoms();
      } catch (e) { showToast(e.message, 'error'); }
    }

    // ---- 按配方批量排产 ----
    const processBatchCount = computed(() => {
      const total = Number(processBatch.totalQty || 0);
      const per = Number(processBatch.perBatch || 0);
      if (total <= 0) return 0;
      if (per <= 0) return 1;
      return Math.min(50, Math.ceil(total / per));
    });
    // 打开排产（批量建加工单）弹窗，默认取默认仓
    async function openBatch(row) {
      if (!whOptions.value.length) await loadWarehouseOptions();
      const list = processWarehouses.value;
      const main = list.find(w => w.isDefault) || list[0];
      Object.assign(processBatch, {
        open: true, saving: false, bomId: row.id, bomType: row.bomType,
        finishedName: row.finishedName || '', versionNo: row.versionNo || 1,
        baseQty: row.outputQty || 1, outputUnit: row.outputUnit || '',
        lossRate: row.lossRate || 0,
        warehouseId: main ? main.id : null,
        totalQty: row.outputQty || 1, perBatch: null, remark: '',
      });
    }
    // 关闭排产弹窗
    function closeProcessBatch() { processBatch.open = false; processBatch.saving = false; }
    // 提交排产：必须选作业仓且总量大于 0
    async function submitBatch() {
      if (!processBatch.warehouseId) { showToast('请选择作业仓', 'error'); return; }
      if (Number(processBatch.totalQty) <= 0) { showToast('排产总量必须大于 0', 'error'); return; }
      processBatch.saving = true;
      try {
        const d = await request('/process/orders/batch', {
          method: 'POST', body: JSON.stringify({
            bomId: processBatch.bomId, warehouseId: processBatch.warehouseId,
            totalQty: Number(processBatch.totalQty),
            perBatch: Number(processBatch.perBatch || 0),
            remark: processBatch.remark || '',
          }),
        });
        processBatch.open = false;
        showToast('已生成 ' + d.count + ' 张待审核加工单');
        processTab.value = 'orders';
        processEditing.value = false; processBomEditing.value = false;
        loadProcessOrders();
      } catch (e) { showToast(e.message || '排产失败', 'error'); }
      finally { processBatch.saving = false; }
    }

