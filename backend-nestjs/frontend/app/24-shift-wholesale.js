/* ===== 拆分片段：24-shift-wholesale.js =====
   本段：交班管理汇总、批发管理（客户等级/客户资料/批发订单/发货出库/批发退货）
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 交班管理（后台只汇总，交班在收银台做） ----------
    const shiftStart = ref(todayStr());
    const shiftEnd = ref(todayStr());
    const shiftKeyword = ref('');
    const shiftCashierId = ref(0);
    const shiftPage = ref(1); const shiftSize = ref(20); const shiftTotal = ref(0);
    const shiftRows = ref([]);
    const shiftStat = reactive({ shiftCount: 0, orderCount: 0, totalAmount: 0, cashAmount: 0, diff: 0 });
    const shiftCashiers = ref([]);
    const shiftByCashier = ref([]);
    // 交班状态文案
    function shiftStatusText(s) { return s === 2 ? '已交班' : '当班中'; }
    // 取收银员下拉（拿不到不影响主表）
    async function loadShiftCashiers() {
      try { shiftCashiers.value = await request('/shift/cashiers'); }
      catch (e) { /* 下拉拿不到不影响主表 */ }
    }
    // 分页取交班记录
    async function loadShift() {
      try {
        const q = new URLSearchParams({ page: shiftPage.value, size: shiftSize.value });
        if (shiftStart.value) q.set('start', shiftStart.value);
        if (shiftEnd.value) q.set('end', shiftEnd.value);
        if (shiftKeyword.value) q.set('keyword', shiftKeyword.value);
        if (shiftCashierId.value) q.set('cashierId', shiftCashierId.value);
        const d = await request('/shift/list?' + q);
        shiftRows.value = d.list; shiftTotal.value = d.total;
        Object.assign(shiftStat, d.stat);
        const q2 = new URLSearchParams();
        if (shiftStart.value) q2.set('start', shiftStart.value);
        if (shiftEnd.value) q2.set('end', shiftEnd.value);
        shiftByCashier.value = (await request('/shift/by-cashier?' + q2)).list;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 交班列表回到第 1 页重查
    function reloadShift() { shiftPage.value = 1; loadShift(); }

    // ---------- 批发管理：客户等级 ----------
    const wlLevels = ref([]);
    const wlLevelModal = ref(false);
    const wlLevelEditing = ref(false);
    const wlLevelForm = reactive({ id: null, name: '', rate: 100, remark: '', isDefault: false });
    // 取批发客户等级列表
    async function loadWlLevels() {
      try { wlLevels.value = await request('/wholesale/levels'); }
      catch (e) { showToast(e.message, 'error'); }
    }
    // 打开批发等级新增/编辑弹窗
    function showWlLevelModal(row) {
      wlLevelEditing.value = !!row;
      Object.assign(wlLevelForm, row
        ? { id: row.id, name: row.name, rate: row.rate, remark: row.remark, isDefault: row.isDefault }
        : { id: null, name: '', rate: 100, remark: '', isDefault: false });
      wlLevelModal.value = true;
    }
    // 提交批发等级：名称必填
    async function submitWlLevel() {
      if (!wlLevelForm.name.trim()) return showToast('等级名称不能为空', 'error');
      try {
        await request('/wholesale/levels', { method: 'POST', body: JSON.stringify(wlLevelForm) });
        wlLevelModal.value = false; showToast('等级已保存'); loadWlLevels();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除批发等级
    async function removeWlLevel(row) {
      if (!await uiConfirm(`确定删除等级「${row.name}」吗？`)) return;
      try { await request('/wholesale/levels/' + row.id, { method: 'DELETE' }); showToast('已删除'); loadWlLevels(); }
      catch (e) { showToast(e.message, 'error'); }
    }

    // ---------- 批发管理：客户资料 ----------
    const wlCustomers = ref([]);
    const wlCustTotal = ref(0); const wlCustPage = ref(1); const wlCustSize = ref(20);
    const wlCustKeyword = ref(''); const wlCustLevelFilter = ref(0);
    const wlCustModal = ref(false); const wlCustEditing = ref(false);
    const wlCustForm = reactive({
      id: null, name: '', code: '', area: '', levelId: 0, contact: '', phone: '',
      address: '', remark: '', status: 1,
      creditLimit: 0,   // 赊账额度（1.34.0）：0 = 不允许挂账
    });
    // 分页取批发客户
    async function loadWlCustomers() {
      try {
        const q = new URLSearchParams({ page: wlCustPage.value, size: wlCustSize.value });
        if (wlCustKeyword.value) q.set('keyword', wlCustKeyword.value);
        if (wlCustLevelFilter.value) q.set('levelId', wlCustLevelFilter.value);
        const d = await request('/wholesale/customers?' + q);
        wlCustomers.value = d.list; wlCustTotal.value = d.total;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 批发客户回到第 1 页重查
    function reloadWlCustomers() { wlCustPage.value = 1; loadWlCustomers(); }
    // 打开批发客户新增/编辑弹窗
    function showWlCustModal(row) {
      wlCustEditing.value = !!row;
      Object.assign(wlCustForm, row ? {
        id: row.id, name: row.name, code: row.code, area: row.area,
        levelId: row.levelId || 0, contact: row.contact, phone: row.phone,
        address: row.address, remark: row.remark, status: row.status,
        creditLimit: Number(row.creditLimit || 0),
      } : {
        id: null, name: '', code: '', area: '',
        levelId: (wlLevels.value.find((l) => l.isDefault) || wlLevels.value[0] || {}).id || 0,
        contact: '', phone: '', address: '', remark: '', status: 1, creditLimit: 0,
      });
      wlCustModal.value = true;
    }
    // 提交批发客户：名称必填
    async function submitWlCustomer() {
      if (!wlCustForm.name.trim()) return showToast('客户名称不能为空', 'error');
      try {
        const url = wlCustEditing.value ? '/wholesale/customers/' + wlCustForm.id : '/wholesale/customers';
        await request(url, { method: wlCustEditing.value ? 'PUT' : 'POST', body: JSON.stringify(wlCustForm) });
        wlCustModal.value = false; showToast('客户已保存'); loadWlCustomers();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除批发客户
    async function removeWlCustomer(row) {
      if (!await uiConfirm(`确定删除批发客户「${row.name}」吗？`)) return;
      try { await request('/wholesale/customers/' + row.id, { method: 'DELETE' }); showToast('已删除'); loadWlCustomers(); }
      catch (e) { showToast(e.message, 'error'); }
    }

    // ---------- 批发管理：批发订单 ----------
    const WL_ORDER_STATUS = [
      { value: 1, name: '待出库', cls: 'st-1' },
      { value: 2, name: '已出库', cls: 'st-2' },
      { value: 9, name: '已作废', cls: 'st-4' },
    ];
    // 批发单状态值 → 中文名
    const wlOrderStatusText = (s) => (WL_ORDER_STATUS.find((x) => x.value === s) || {}).name || '-';
    // 批发单状态 → 徽标样式
    const wlOrderStatusCls = (s) => (WL_ORDER_STATUS.find((x) => x.value === s) || {}).cls || 'st-1';

    const wlOrders = ref([]); const wlOrderTotal = ref(0);
    const wlOrderPage = ref(1); const wlOrderSize = ref(20);
    const wlOrderKeyword = ref(''); const wlOrderStatus = ref(undefined);
    // 批发单表尾合计：只算当前页，口径与列表两列一致（数量/批发额/已退额/成本/毛利）
    const wlPageSum = computed(() => {
      const out = { qty: 0, amount: 0, returned: 0, cost: 0, profit: 0 };
      (wlOrders.value || []).forEach((o) => {
        out.qty += Number(o.totalQty || 0);
        out.amount += Number(o.totalAmount || 0);
        out.returned += Number(o.returnAmount || 0);
        out.cost += Number(o.costAmount || 0);
        out.profit += Number(o.profitAmount || 0);
      });
      out.qty = Number(out.qty.toFixed(3));
      ['amount', 'returned', 'cost', 'profit'].forEach((k) => { out[k] = Number(out[k].toFixed(2)); });
      return out;
    });
    // 分页取批发单
    async function loadWlOrders() {
      try {
        const q = new URLSearchParams({ page: wlOrderPage.value, size: wlOrderSize.value });
        if (wlOrderKeyword.value) q.set('keyword', wlOrderKeyword.value);
        if (wlOrderStatus.value) q.set('status', wlOrderStatus.value);
        const d = await request('/wholesale/orders?' + q);
        wlOrders.value = d.list; wlOrderTotal.value = d.total;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 批发单回到第 1 页重查
    function reloadWlOrders() { wlOrderPage.value = 1; loadWlOrders(); }

    // 开单弹窗
    const wlOrderModal = ref(false);
    // payType：1=现结 2=赊账（1.34.0），赊账要过客户额度校验，金额记客户应收
    const wlOrderDraft = reactive({ customerId: 0, remark: '', payType: 1, items: [] });
    const wlPickKeyword = ref('');
    const wlPickList = ref([]);
    const wlPickLoading = ref(false);
    const wlDraftCustomer = computed(() => wlCustomers.value.find((c) => c.id === wlOrderDraft.customerId) || null);
    const wlDraftTotal = computed(() => wlOrderDraft.items.reduce((s, i) => s + (Number(i.qty) || 0) * (Number(i.price) || 0), 0));
    const wlDraftQty = computed(() => wlOrderDraft.items.reduce((s, i) => s + (Number(i.qty) || 0), 0));

    // 按客户等级取可下单的商品与批发价（1.34.0：带上 customerId，专属价优先）
    async function loadWlPick() {
      const c = wlDraftCustomer.value;
      const levelId = c ? c.levelId : 0;
      if (!levelId) { wlPickList.value = []; return; }
      wlPickLoading.value = true;
      try {
        const q = new URLSearchParams({ levelId, limit: 20 });
        if (c && c.id) q.set('customerId', c.id);
        if (wlPickKeyword.value) q.set('keyword', wlPickKeyword.value);
        wlPickList.value = await request('/wholesale/products?' + q);
      } catch (e) { showToast(e.message, 'error'); } finally { wlPickLoading.value = false; }
    }
    // 打开批发开单弹窗，默认取第一个客户
    function showWlOrderModal() {
      docCapture();
      Object.assign(wlOrderDraft, {
        customerId: wlCustomers.value[0] ? wlCustomers.value[0].id : 0,
        remark: '', payType: 1, items: [],
      });
      wlPickKeyword.value = ''; wlPickList.value = [];
      openDocTab('wlOrder');
      if (wlOrderDraft.customerId) loadWlPick();
    }
    // 换批发客户：清空明细并按新等级重取价格
    function onWlDraftCustomer() { wlOrderDraft.items = []; loadWlPick(); }
    // 往批发单加商品，已有就数量加一
    function wlAddItem(p) {
      const exist = wlOrderDraft.items.find((i) => i.productId === p.productId);
      if (exist) { exist.qty = Number(exist.qty) + 1; return; }
      wlOrderDraft.items.push({
        productId: p.productId, name: p.name, unit: p.unit, qty: 1,
        price: p.price, salePrice: p.salePrice, priceFrom: p.priceFrom,
      });
    }
    // 删掉批发单的一行
    function wlRemoveItem(idx) { wlOrderDraft.items.splice(idx, 1); }
    /** 批发单选商品：统一商品选择器，加入时按客户等级取批发价 */
    async function openWlProdPicker() {
      const c = wlDraftCustomer.value;
      if (!wlOrderDraft.customerId || !c) { showToast('请先选批发客户', 'error'); return; }
      if (!c.levelId) { showToast('该客户还没有批发等级，先到批发客户里定级', 'error'); return; }
      const levelId = c.levelId;
      return openProdPicker('wl', wlPickKeyword.value, {
        title: '加入批发单',
        onPick: async (list) => {
          let added = 0;
          for (const p of list) {
            try {
              // 带上 customerId，服务端才能先看有没有客户专属价（一客一价）
              const q = new URLSearchParams({ levelId, limit: 20, customerId: c.id, keyword: p.barcode || p.sku || p.name });
              const arr = await request('/wholesale/products?' + q);
              const hit = (arr || []).find((x) => Number(x.productId) === Number(p.id));
              if (hit) { wlAddItem(hit); added += 1; }
              else {
                wlAddItem({
                  productId: p.id, name: p.name, unit: p.unitName,
                  price: Number(p.salePrice || 0), salePrice: Number(p.salePrice || 0), priceFrom: '零售价',
                });
                added += 1;
              }
            } catch (e) { showToast(e.message || '取批发价失败', 'error'); }
          }
          if (added) showToast(added > 1 ? `已加入 ${added} 个商品` : '已加入商品');
        },
      });
    }
    // 提交批发单：客户与明细必填
    async function submitWlOrder() {
      if (!wlOrderDraft.customerId) return showToast('请先选批发客户', 'error');
      if (!wlOrderDraft.items.length) return showToast('请先加商品', 'error');
      try {
        const d = await request('/wholesale/orders', {
          method: 'POST',
          body: JSON.stringify({
            customerId: wlOrderDraft.customerId,
            remark: wlOrderDraft.remark,
            payType: wlOrderDraft.payType,
            items: wlOrderDraft.items.map((i) => ({ productId: i.productId, qty: i.qty, price: i.price })),
          }),
        });
        wlOrderModal.value = false;
        showToast('批发单已开：' + d.orderNo + (Number(d.payType) === 2 ? '（赊账，已记客户应收）' : ''));
        loadWlOrders(); loadWlShipping(); loadWlCustomers();
      } catch (e) { showToast(e.message, 'error'); }
    }

    // 详情弹窗
    const wlDetailModal = ref(false);
    const wlDetail = ref(null);
    // 查看批发单详情
    async function showWlDetail(row) {
      try { wlDetail.value = await request('/wholesale/orders/' + row.id); wlDetailModal.value = true; }
      catch (e) { showToast(e.message, 'error'); }
    }

    // ---------- 批发管理：发货出库 ----------
    const wlShipOrders = ref([]);
    const wlShipTotal = ref(0); const wlShipPage = ref(1); const wlShipSize = ref(20);
    const wlShipKeyword = ref('');
    // 分页取待发货的批发单
    async function loadWlShipping() {
      try {
        const q = new URLSearchParams({ page: wlShipPage.value, size: wlShipSize.value, status: 1 });
        if (wlShipKeyword.value) q.set('keyword', wlShipKeyword.value);
        const d = await request('/wholesale/orders?' + q);
        wlShipOrders.value = d.list; wlShipTotal.value = d.total;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 批发单回到第 1 页重查
    function reloadWlShipping() { wlShipPage.value = 1; loadWlShipping(); }
    // 批发单发货：二次确认，出库会扣库存
    async function shipWlOrder(row) {
      if (!await uiConfirm(`确认给「${row.customerName}」发出 ${row.orderNo}？出库会扣库存。`)) return;
      try {
        await request('/wholesale/orders/' + row.id + '/ship', { method: 'POST' });
        showToast('已出库，库存已扣减'); loadWlShipping(); loadWlOrders();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 作废批发单
    async function cancelWlOrder(row) {
      if (!await uiConfirm(`确定作废批发单 ${row.orderNo} 吗？`)) return;
      try {
        await request('/wholesale/orders/' + row.id + '/cancel', { method: 'POST' });
        showToast('已作废'); loadWlOrders(); loadWlShipping();
      } catch (e) { showToast(e.message, 'error'); }
    }

    // ---------- 批发管理：批发退货 ----------
    const wlReturns = ref([]); const wlReturnTotal = ref(0);
    const wlReturnPage = ref(1); const wlReturnSize = ref(20);
    const wlReturnKeyword = ref('');
    // 批发退货单状态文案
    const wlReturnStatusText = (s) => (s === 2 ? '已入库' : (s === 9 ? '已作废' : '待确认'));
    // 分页取批发退货单
    async function loadWlReturns() {
      try {
        const q = new URLSearchParams({ page: wlReturnPage.value, size: wlReturnSize.value });
        if (wlReturnKeyword.value) q.set('keyword', wlReturnKeyword.value);
        const d = await request('/wholesale/returns?' + q);
        wlReturns.value = d.list; wlReturnTotal.value = d.total;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 批发退货单回到第 1 页重查
    function reloadWlReturns() { wlReturnPage.value = 1; loadWlReturns(); }

    const wlReturnModal = ref(false);
    const wlReturnDraft = reactive({ orderId: 0, orderNo: '', customerName: '', items: [], remark: '' });
    const wlReturnableOrders = ref([]);
    const wlReturnTotal2 = computed(() => wlReturnDraft.items.reduce((s, i) => s + (Number(i.qty) || 0) * (Number(i.price) || 0), 0));
    // 打开批发退货开单弹窗
    async function showWlReturnModal() {
      docCapture();
      Object.assign(wlReturnDraft, { orderId: 0, orderNo: '', customerName: '', items: [], remark: '' });
      try {
        const d = await request('/wholesale/orders?page=1&size=100&status=2');
        wlReturnableOrders.value = d.list;
      } catch (e) { showToast(e.message, 'error'); wlReturnableOrders.value = []; }
        openDocTab('wlReturn');
    }
    // 选择原批发单后按明细带出可退数量
    async function onWlReturnOrder() {
      wlReturnDraft.items = [];
      if (!wlReturnDraft.orderId) return;
      try {
        const d = await request('/wholesale/orders/' + wlReturnDraft.orderId + '/returnable');
        wlReturnDraft.orderNo = d.orderNo;
        const ord = wlReturnableOrders.value.find((o) => o.id === wlReturnDraft.orderId);
        wlReturnDraft.customerName = ord ? ord.customerName : '';
        wlReturnDraft.items = d.items.map((i) => ({ ...i, origQty: i.qty, qty: 0 }));
        if (!d.items.length) showToast('这张单已经全部退完了', 'error');
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 提交批发退货：必须选原单且至少一行有退货数量
    async function submitWlReturn() {
      const items = wlReturnDraft.items.filter((i) => Number(i.qty) > 0);
      if (!wlReturnDraft.orderId) return showToast('请选择要退的原批发单', 'error');
      if (!items.length) return showToast('请填写退货数量', 'error');
      try {
        const d = await request('/wholesale/returns', {
          method: 'POST',
          body: JSON.stringify({
            orderId: wlReturnDraft.orderId, remark: wlReturnDraft.remark,
            items: items.map((i) => ({ productId: i.productId, qty: Number(i.qty) })),
          }),
        });
        wlReturnModal.value = false; showToast('退货单已建：' + d.returnNo); loadWlReturns();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 确认退货入库：库存回补
    async function confirmWlReturn(row) {
      if (!await uiConfirm(`确认退货单 ${row.returnNo} 入库？库存会回补。`)) return;
      try {
        await request('/wholesale/returns/' + row.id + '/confirm', { method: 'POST' });
        showToast('已入库，库存已回补'); loadWlReturns();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 作废批发退货单
    async function cancelWlReturn(row) {
      if (!await uiConfirm(`确定作废退货单 ${row.returnNo} 吗？`)) return;
      try {
        await request('/wholesale/returns/' + row.id + '/cancel', { method: 'POST' });
        showToast('已作废'); loadWlReturns();
      } catch (e) { showToast(e.message, 'error'); }
    }

    // ---------- 一客一价：客户专属价（1.34.0） ----------
    const wlCustPriceModal = ref(false);
    const wlCustPrice = reactive({ customerId: 0, customerName: '', levelId: 0, rows: [] });
    const wlCustPriceKeyword = ref('');
    const wlCustPriceCandidates = ref([]);
    // 打开某客户的专属价弹窗
    async function openWlCustPrice(row) {
      Object.assign(wlCustPrice, {
        customerId: row.id, customerName: row.name, levelId: row.levelId || 0, rows: [],
      });
      wlCustPriceKeyword.value = '';
      wlCustPriceCandidates.value = [];
      wlCustPriceModal.value = true;
      await loadWlCustPrice();
    }
    // 取该客户已有专属价（带等级价对照、来源、最近单号）
    async function loadWlCustPrice() {
      try {
        const d = await request('/wholesale/customers/' + wlCustPrice.customerId + '/prices');
        wlCustPrice.customerName = d.customerName || wlCustPrice.customerName;
        wlCustPrice.rows = (d.records || []).map((r) => ({ ...r, saved: true, savedPrice: Number(r.price) }));
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 搜商品（找出可加专属价的候选，价格按等级价带出来做参考）
    async function searchWlCustPriceProducts() {
      const kw = String(wlCustPriceKeyword.value || '').trim();
      if (!kw) { wlCustPriceCandidates.value = []; return; }
      try {
        const q = new URLSearchParams({ customerId: wlCustPrice.customerId, limit: 20, keyword: kw });
        if (wlCustPrice.levelId) q.set('levelId', wlCustPrice.levelId);
        wlCustPriceCandidates.value = await request('/wholesale/products?' + q);
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 把某个候选商品加进待保存列表（默认取它当前的自动价，用户可改）
    function addWlCustPriceRow(p) {
      if (wlCustPrice.rows.some((r) => Number(r.productId) === Number(p.productId))) {
        showToast('这个商品已经在列表里了', 'error'); return;
      }
      wlCustPrice.rows.unshift({
        productId: p.productId, productName: p.name, barcode: p.barcode || '',
        salePrice: Number(p.salePrice || 0), levelPrice: p.priceFrom === 'level' ? Number(p.price) : null,
        price: Number(p.price || 0), sourceText: '未保存', lastOrderNo: '', saved: false,
      });
      wlCustPriceCandidates.value = [];
      wlCustPriceKeyword.value = '';
    }
    // 保存：新加的和改过价的都提交（source=2 档案维护）
    async function saveWlCustPrices() {
      let n = 0;
      for (const r of wlCustPrice.rows) {
        if (Number(r.price) <= 0) { showToast('「' + r.productName + '」专属价要大于 0', 'error'); return; }
        if (r.saved && Math.abs(Number(r.price) - Number(r.savedPrice || r.price)) < 0.005) continue;
        try {
          await request('/wholesale/customers/prices', {
            method: 'POST',
            body: JSON.stringify({ customerId: wlCustPrice.customerId, productId: r.productId, price: Number(r.price) }),
          });
          n += 1;
        } catch (e) { showToast(e.message, 'error'); return; }
      }
      showToast(n ? `已保存 ${n} 条专属价` : '没有改动');
      await loadWlCustPrice();
    }
    // 删掉一条：已保存的走接口（回落等级价），没保存的直接从列表去掉
    async function removeWlCustPriceRow(r) {
      if (!r.saved) {
        const i = wlCustPrice.rows.findIndex((x) => Number(x.productId) === Number(r.productId));
        if (i >= 0) wlCustPrice.rows.splice(i, 1);
        return;
      }
      if (!await uiConfirm(`删掉「${r.productName}」的专属价？删掉后这个客户按等级价走。`)) return;
      try {
        await request('/wholesale/customers/' + wlCustPrice.customerId + '/prices/' + r.productId, { method: 'DELETE' });
        showToast('已删除，回落到等级价');
        await loadWlCustPrice();
      } catch (e) { showToast(e.message, 'error'); }
    }

    // ---------- 客户赊账（1.34.0）：额度 / 对账 / 收款 ----------
    const wcList = ref([]); const wcTotal = ref(0);
    const wcPage = ref(1); const wcSize = ref(20);
    const wcKeyword = ref(''); const wcOnlyDebt = ref(false);
    const wcStat = reactive({ debt: 0, quota: 0, debtCustomers: 0 });
    // 取赊账总览（客户额度/应收/可用）
    async function loadWcList() {
      try {
        const q = new URLSearchParams({ page: wcPage.value, size: wcSize.value });
        if (wcKeyword.value) q.set('keyword', wcKeyword.value);
        if (wcOnlyDebt.value) q.set('onlyDebt', '1');
        const d = await request('/wholesale/credit/overview?' + q);
        wcList.value = d.list; wcTotal.value = d.total;
        Object.assign(wcStat, d.summary || {});
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 赊账列表回到第 1 页重查
    function reloadWcList() { wcPage.value = 1; loadWcList(); }

    const wcLedgerModal = ref(false);
    const wcLedgerPage = ref(1);
    const wcLedger = reactive({
      customerId: 0, customerName: '', creditLimit: 0, creditBalance: 0, list: [], total: 0,
    });
    // 打开某客户的对账单
    async function openWcLedger(row) {
      Object.assign(wcLedger, {
        customerId: row.id, customerName: row.name,
        creditLimit: Number(row.creditLimit || 0), creditBalance: Number(row.creditBalance || 0),
        list: [], total: 0,
      });
      wcLedgerPage.value = 1;
      wcLedgerModal.value = true;
      await loadWcLedger();
    }
    // 取台账（每笔挂账/还款/退货冲减 + 结余）
    async function loadWcLedger() {
      try {
        const d = await request(`/wholesale/credit/ledger?customerId=${wcLedger.customerId}&page=${wcLedgerPage.value}&size=20`);
        wcLedger.customerName = d.customerName || wcLedger.customerName;
        wcLedger.creditLimit = Number(d.creditLimit || 0);
        wcLedger.creditBalance = Number(d.creditBalance || 0);
        wcLedger.list = d.list; wcLedger.total = d.total;
      } catch (e) { showToast(e.message, 'error'); }
    }

    const wcRepayModal = ref(false);
    const wcRepay = reactive({
      customerId: 0, customerName: '', balance: 0, amount: 0, payMethod: '现金', remark: '',
    });
    // 打开收款弹窗（从赊账列表或对账单进来都行）
    function openWcRepay(row) {
      Object.assign(wcRepay, {
        customerId: row.id, customerName: row.name,
        balance: Number(row.creditBalance || row.balance || 0),
        amount: 0, payMethod: '现金', remark: '',
      });
      wcRepayModal.value = true;
    }
    // 提交收款：金额不能超应收（服务端也会再卡一遍）
    async function submitWcRepay() {
      const amount = Math.round((Number(wcRepay.amount) || 0) * 100) / 100;
      if (!(amount > 0)) { showToast('收款金额要大于 0', 'error'); return; }
      if (amount > wcRepay.balance + 0.001) { showToast(`最多收 ${wcRepay.balance.toFixed(2)}`, 'error'); return; }
      try {
        const d = await request('/wholesale/credit/repay', {
          method: 'POST',
          body: JSON.stringify({
            customerId: wcRepay.customerId, amount,
            payMethod: wcRepay.payMethod, remark: wcRepay.remark,
          }),
        });
        wcRepayModal.value = false;
        showToast(`已收款 ${amount.toFixed(2)}，应收剩 ${Number(d.after).toFixed(2)}`);
        loadWcList(); loadWlCustomers();
        if (wcLedgerModal.value) loadWcLedger();
      } catch (e) { showToast(e.message, 'error'); }
    }

    const wcRepayListModal = ref(false);
    const wcRepays = ref([]);
    // 全部收款记录
    async function openWcRepayList() {
      try {
        const d = await request('/wholesale/credit/repays?page=1&size=50');
        wcRepays.value = d.list;
        wcRepayListModal.value = true;
      } catch (e) { showToast(e.message, 'error'); }
    }

