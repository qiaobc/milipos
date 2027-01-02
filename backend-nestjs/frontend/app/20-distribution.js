/* ===== 拆分片段：20-distribution.js =====
   本段：连锁配送：仓库/门店调拨、配送单、发货收货、配送差异、门店要货申请与 1.23 销量驱动要货、节日备货档案
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ==================== 连锁配送：仓库调拨 / 门店调拨 / 配送 / 要货 ====================

    const DIST_STATUS_OPTIONS = [
      { value: 1, text: '待发货' }, { value: 2, text: '在途' },
      { value: 3, text: '已收货' }, { value: 4, text: '有差异' }, { value: 5, text: '已完成' },
    ];
    const REQ_STATUS_OPTIONS = [
      { value: 1, text: '待审核' }, { value: 2, text: '已审核' },
      { value: 3, text: '已完成' }, { value: 4, text: '已取消' },
    ];

    // ---------- 仓库/门店基础数据 ----------
    const whOptions = ref([]);
    async function loadWarehouseOptions() {
      try { whOptions.value = await request('/distribution/warehouses'); }
      catch (e) { whOptions.value = []; }
    }
    // 取某门店下的全部仓库
    function whOfStore(storeId) {
      return whOptions.value.filter(w => Number(w.storeId) === Number(storeId));
    }
    // 取某门店的默认仓（没有默认就取第一个）
    function mainWhOfStore(storeId) {
      const list = whOfStore(storeId);
      const m = list.find(w => w.isDefault);
      return m ? m.id : (list.length ? list[0].id : null);
    }
    // 仓库显示文案「门店 / 仓库」
    function whLabel(id) {
      const w = whOptions.value.find(x => Number(x.id) === Number(id));
      return w ? (w.storeName + ' / ' + w.name) : '-';
    }
    // 门店显示名，取不到用「门店+id」兜底
    function storeLabel(id) {
      const s = (storeOptions.value || []).find(x => Number(x.id) === Number(id));
      return s ? s.name : ('门店' + id);
    }
    // 取总部门店 id（门店类型 1），没有返回 null
    function hqStoreId() {
      const s = (storeOptions.value || []).find(x => Number(x.type) === 1);
      return s ? s.id : null;
    }
    // 打开业务单据前先备好门店、仓库与商品下拉
    async function ensureBizBase() {
      if (!storeOptions.value.length) await loadStoreMeta();
      if (!whOptions.value.length) await loadWarehouseOptions();
      if (!purchaseProducts.value.length) {
        const d = await request('/products?size=200');
        purchaseProducts.value = d.records || [];
      }
    }
    // 今天的 YYYY-MM-DD：统一用全局 todayStr（01-boot-consts.js），本段不再重写一份

    // ---------- 配送单（type=1） ----------
    const distList = ref([]); const distTotal = ref(0);
    const distKeyword = ref(''); const distStatus = ref(''); const distPage = ref(1); const distSize = ref(20);
    const distNo = ref(''); const distFromStoreId = ref(''); const distToStoreId = ref('');
    const distDateFrom = ref(''); const distDateTo = ref('');
    // 分页取配送单（type=1 总部配送）
    async function loadDistributions() {
      try {
        const q = new URLSearchParams({ type: 1, page: distPage.value, size: distSize.value });
        if (distKeyword.value) q.set('keyword', distKeyword.value);
        if (distStatus.value) q.set('status', distStatus.value);
        if (distNo.value) q.set('distributionNo', distNo.value);
        if (distFromStoreId.value) q.set('fromStoreId', distFromStoreId.value);
        if (distToStoreId.value) q.set('toStoreId', distToStoreId.value);
        if (distDateFrom.value) q.set('dateFrom', distDateFrom.value);
        if (distDateTo.value) q.set('dateTo', distDateTo.value);
        const d = await request('/distributions?' + q);
        distList.value = d.records; distTotal.value = d.total;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 配送单回到第 1 页重查
    function reloadDistributions() { distPage.value = 1; loadDistributions(); }
    // 重置配送单筛选条件
    function resetDistFilter() {
      distKeyword.value = ''; distStatus.value = ''; distNo.value = '';
      distFromStoreId.value = ''; distToStoreId.value = '';
      distDateFrom.value = ''; distDateTo.value = '';
      reloadDistributions();
    }

    // ---------- 调拨单（type=2，含同门店仓间调拨） ----------
    const trList = ref([]); const trTotal = ref(0);
    const trKeyword = ref(''); const trStatus = ref(''); const trPage = ref(1); const trSize = ref(20);
    const trNo = ref(''); const trFromStoreId = ref(''); const trToStoreId = ref('');
    const trDateFrom = ref(''); const trDateTo = ref('');
    // 分页取调拨单（type=2 门店间调拨）
    async function loadTransfers() {
      try {
        const q = new URLSearchParams({ type: 2, page: trPage.value, size: trSize.value });
        if (trKeyword.value) q.set('keyword', trKeyword.value);
        if (trStatus.value) q.set('status', trStatus.value);
        if (trNo.value) q.set('distributionNo', trNo.value);
        if (trFromStoreId.value) q.set('fromStoreId', trFromStoreId.value);
        if (trToStoreId.value) q.set('toStoreId', trToStoreId.value);
        if (trDateFrom.value) q.set('dateFrom', trDateFrom.value);
        if (trDateTo.value) q.set('dateTo', trDateTo.value);
        const d = await request('/distributions?' + q);
        trList.value = d.records; trTotal.value = d.total;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 调拨单回到第 1 页重查
    function reloadTransfers() { trPage.value = 1; loadTransfers(); }
    // 重置调拨单筛选条件
    function resetTrFilter() {
      trKeyword.value = ''; trStatus.value = ''; trNo.value = '';
      trFromStoreId.value = ''; trToStoreId.value = '';
      trDateFrom.value = ''; trDateTo.value = '';
      reloadTransfers();
    }

    // ---------- 新建配送/调拨单 ----------
    const distModal = ref(false);
    const distDraft = reactive({
      mode: 'dist', type: 1,
      fromStoreId: null, toStoreId: null, fromWarehouseId: null, toWarehouseId: null,
      remark: '', items: [],
    });
    // 打开配送/调拨开单弹窗，默认调出方取当前门店
    async function showDistModal(mode) {
      try {
        await ensureBizBase();
        const cur = currentStoreId.value || null;
        if (mode === 'dist') {
          const hq = hqStoreId();
          Object.assign(distDraft, {
            mode: 'dist', type: 1, fromStoreId: hq, toStoreId: cur && cur !== hq ? cur : (storeOptions.value.find(s => Number(s.type) === 2) || {}).id || null,
            fromWarehouseId: hq ? mainWhOfStore(hq) : null, remark: '',
            items: [newBlankRow()],
          });
          distDraft.toWarehouseId = mainWhOfStore(distDraft.toStoreId);
        } else {
          Object.assign(distDraft, {
            mode: 'transfer', type: 2, fromStoreId: cur, toStoreId: cur,
            fromWarehouseId: mainWhOfStore(cur), remark: '',
            items: [newBlankRow()],
          });
          // 默认同门店仓间调拨：调入仓自动选该门店的第二个仓
          const list = whOfStore(cur);
          distDraft.toWarehouseId = list.length > 1 ? list.find(w => Number(w.id) !== Number(distDraft.fromWarehouseId))?.id : null;
        }
        distModal.value = true;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 换调出/调入门店：仓库自动带成各自默认仓
    function onDistFromStore() {
      distDraft.fromWarehouseId = mainWhOfStore(distDraft.fromStoreId);
      distDraft.toWarehouseId = mainWhOfStore(distDraft.toStoreId);
    }
    // 换调入门店：调入仓带成默认仓
    function onDistToStore() {
      distDraft.toWarehouseId = mainWhOfStore(distDraft.toStoreId);
    }
    // 调出仓与调入仓完全相同时自动换一个仓库，避免自己调给自己
    function onDistFromWh() {
      if (Number(distDraft.fromStoreId) === Number(distDraft.toStoreId) &&
          Number(distDraft.fromWarehouseId) === Number(distDraft.toWarehouseId)) {
        const alt = whOfStore(distDraft.fromStoreId).find(w => Number(w.id) !== Number(distDraft.fromWarehouseId));
        if (alt) distDraft.toWarehouseId = alt.id;
      }
    }
    // 配送明细取商品名（草稿只存 id 时按 id 找）
    function distProductName(item) {
      if (!item) return '';
      if (item.productName) return item.productName;
      const p = purchaseProducts.value.find((x) => Number(x.id) === Number(item.productId));
      return p ? p.name : ('商品 #' + item.productId);
    }
    // 往配送草稿加商品，已有就累加数量
    function addDistProduct(p, target) {
      if (!p || !p.id) return false;
      const list = distDraft.items;
      let item = null;
      if (target) item = list.find((x) => x === target || (x._rowKey && x._rowKey === target._rowKey));
      if (item && Number(item.productId) > 0) item = null;
      if (!item) item = list.find((x) => !(Number(x.productId) > 0));
      if (!item) { list.push(newBlankRow()); item = list[list.length - 1]; }
      item.productId = p.id; item.productName = p.name || ''; item.qty = 1;
      if (!item._rowKey) item._rowKey = newRowKey();
      return true;
    }
    // 配送单加一行（默认取第一个商品）
    function addDistItem() {
      const p = purchaseProducts.value[0];
      if (!p) { showToast('请先建立商品档案', 'error'); return; }
      addDistProduct(p);
    }
    // 删掉配送单的一行
    function removeDistItem(idx) { distDraft.items.splice(idx, 1); }
    // 提交配送/调拨单：调入方、进出仓必填且不能是同一个仓
    async function submitDist() {
      if (!distDraft.toStoreId) { showToast('请选择调入门店', 'error'); return; }
      if (!distDraft.fromWarehouseId || !distDraft.toWarehouseId) { showToast('请选择调出仓与调入仓', 'error'); return; }
      if (Number(distDraft.fromWarehouseId) === Number(distDraft.toWarehouseId)) { showToast('调出仓与调入仓不能相同', 'error'); return; }
      const rows = filledRows(distDraft.items);   // 空行自动清理，只保存有数据的行
      if (!rows.length) { showToast('请至少添加一条明细', 'error'); return; }
      try {
        const d = await request('/distributions', { method: 'POST', body: JSON.stringify({
          type: distDraft.type, fromStoreId: distDraft.fromStoreId, toStoreId: distDraft.toStoreId,
          fromWarehouseId: distDraft.fromWarehouseId, toWarehouseId: distDraft.toWarehouseId,
          remark: distDraft.remark,
          items: rows.map(i => ({ productId: Number(i.productId), qty: Number(i.qty) })),
        }) });
        distModal.value = false;
        const sameStore = Number(distDraft.fromStoreId) === Number(distDraft.toStoreId);
        showToast(sameStore ? '仓间调拨已完成，库存已转移' : '单据已创建，请发货');
        loadDistributions(); loadTransfers(); loadInventory();
      } catch (e) { showToast(e.message, 'error'); }
    }

    // ---------- 发货 / 收货 ----------
    async function shipDist(row) {
      if (!await uiConfirm('确定对单据「' + row.distributionNo + '」发货吗？将从调出仓扣减库存。')) return;
      try {
        await request('/distributions/' + row.id + '/ship', { method: 'POST' });
        showToast('已发货，货物进入在途');
        loadDistributions(); loadTransfers(); loadInventory();
      } catch (e) { showToast(e.message, 'error'); }
    }
    const recvDistModal = ref(false);
    /**
     * 收货状态（1.33.7 加扫码）。
     * items 每行：id/商品名/条码/编码/应发/实收。
     * 两种收货方式：
     *   普通模式（scanMode=false）：默认全收，人只改少收的行 —— 原来的行为，不动。
     *   扫码模式（scanMode=true） ：实收全部清 0，扫一件 +1，扫到不在本单的条码
     *     记为「异常」（多发/串货），提交时仍然只按实收数量入库。
     */
    const recvDist = reactive({
      id: null, no: '', items: [],
      scanMode: false, scanCode: '', scanMsg: '', scanErr: false, scanAbnormal: [],
    });
    // 打开收货确认弹窗，带出待收明细
    async function openReceiveDist(row) {
      try {
        const d = await request('/distributions/' + row.id);
        Object.assign(recvDist, {
          id: d.id, no: d.distributionNo,
          items: d.items.map(i => ({
            id: i.id, productName: i.productName,
            barcode: i.barcode || '', sku: i.sku || '',
            sendQty: i.sendQty, receiveQty: i.sendQty,
          })),
          scanMode: false, scanCode: '', scanMsg: '', scanErr: false, scanAbnormal: [],
        });
        recvDistModal.value = true;
      } catch (e) { showToast(e.message, 'error'); }
    }
    /** 切换扫码收货：进扫码模式时实收清零，避免「默认全收」把没扫的量也算进去 */
    function toggleRecvScan(on) {
      recvDist.scanMode = !!on;
      recvDist.scanMsg = '';
      recvDist.scanErr = false;
      recvDist.scanAbnormal = [];
      recvDist.items.forEach(i => { i.receiveQty = on ? 0 : i.sendQty; });
    }
    /** 一键按应发填入（扫不完或补录时用） */
    function fillRecvAll() {
      recvDist.items.forEach(i => { i.receiveQty = Number(i.sendQty); });
      recvDist.scanMsg = '已按应发数量全部填入';
      recvDist.scanErr = false;
    }
    /** 实收全部清零重扫 */
    function clearRecvAll() {
      recvDist.items.forEach(i => { i.receiveQty = 0; });
      recvDist.scanAbnormal = [];
      recvDist.scanMsg = '已清零，重新扫码';
      recvDist.scanErr = false;
    }
    /**
     * 扫到一件：按条码 / 商品编码 / 商品名 命中本单明细，实收 +1。
     * 命中但已收满 → 提示，不再累加（防止重复扫把数量扫超）。
     * 未命中 → 用 /products/barcode/:code 反查是什么商品，记成异常行，提醒可能多发或串货。
     */
    async function onRecvScan() {
      const code = String(recvDist.scanCode || '').trim();
      recvDist.scanCode = '';
      if (!code) return;
      const hit = recvDist.items.find(i => i.barcode === code)
        || recvDist.items.find(i => i.sku === code)
        || recvDist.items.find(i => i.productName === code);
      if (hit) {
        const send = Number(hit.sendQty);
        const now = Number(hit.receiveQty || 0);
        if (now >= send) {
          recvDist.scanMsg = `「${hit.productName}」已收满（应发 ${send}），这一下没有累加`;
          recvDist.scanErr = true;
          return;
        }
        hit.receiveQty = now + 1;
        recvDist.scanMsg = `「${hit.productName}」已收 ${hit.receiveQty} / 应发 ${send}`;
        recvDist.scanErr = false;
        return;
      }
      // 不在本单内：查一下是什么商品，给收银员一个能看懂的说法
      let name = '';
      try {
        const p = await request('/products/barcode/' + encodeURIComponent(code));
        name = (p && (p.name || p.productName)) || '';
      } catch (e) { name = ''; }
      const text = name ? `「${name}」不在本单内（可能多发或串货）` : `条码 ${code} 未找到商品`;
      recvDist.scanMsg = text;
      recvDist.scanErr = true;
      if (!recvDist.scanAbnormal.some(a => a.code === code)) {
        recvDist.scanAbnormal.push({ code, name: name || '未识别' });
      }
    }
    /** 扫码进度：已扫件数 / 应发件数（按件数算，不是按金额） */
    const recvScanProgress = computed(() => {
      const send = recvDist.items.reduce((s, i) => s + Number(i.sendQty || 0), 0);
      const got = recvDist.items.reduce((s, i) => s + Number(i.receiveQty || 0), 0);
      return { send, got };
    });
    // 提交配送收货：按每行实收数量入库并记差异
    async function submitReceiveDist() {
      try {
        const d = await request('/distributions/' + recvDist.id + '/receive', { method: 'POST', body: JSON.stringify({
          items: recvDist.items.map(i => ({ itemId: i.id, receiveQty: Number(i.receiveQty) })),
        }) });
        const abn = recvDist.scanAbnormal.length;
        recvDistModal.value = false;
        showToast(
          (d.hasDiff ? '收货完成，存在差异，可在「配送差异」查看' : '收货完成，库存已入库')
          + (abn ? `；另有 ${abn} 个条码不在本单内，已忽略` : ''),
          d.hasDiff || abn ? 'warn' : 'success',
        );
        loadDistributions(); loadTransfers(); loadInventory(); loadDiffList();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除配送/调拨单
    async function removeDist(row) {
      if (!await uiConfirm('确定删除单据「' + row.distributionNo + '」吗？')) return;
      try { await request('/distributions/' + row.id, { method: 'DELETE' }); showToast('已删除'); loadDistributions(); loadTransfers(); }
      catch (e) { showToast(e.message, 'error'); }
    }

    // ---------- 配送价（1.34.5） ----------
    /**
     * 改配送价。
     * 口径：直营内部配送默认按成本价，不加价；要按内部结算价走时才改。
     * 限制在「待发货」——发货后已按成本扣库、门店按实收挂账，再改价账就对不上。
     * 成本价只读展示，不允许在这里改（成本决定库存成本与总部毛利）。
     */
    const distPriceModal = ref(false);
    const distPrice = reactive({ id: null, no: '', oldTotal: 0, items: [] });
    /** 弹窗里的合计：前端只做显示，真正落库的金额由后端按明细重算 */
    const distPriceTotal = computed(() =>
      (distPrice.items || []).reduce((s, i) => s + (Number(i.price) || 0) * (Number(i.sendQty) || 0), 0));

    async function openDistPrice(row) {
      try {
        const d = await request('/distributions/' + row.id);
        Object.assign(distPrice, {
          id: d.id, no: d.distributionNo, oldTotal: Number(d.totalAmount || 0),
          items: d.items.map(i => ({
            id: i.id, productName: i.productName,
            sendQty: i.sendQty, costPrice: i.costPrice, price: i.price,
          })),
        });
        distPriceModal.value = true;
      } catch (e) { showToast(e.message, 'error'); }
    }

    async function saveDistPrice() {
      try {
        const r = await request('/distributions/' + distPrice.id + '/items/price', { method: 'POST', body: JSON.stringify({
          items: distPrice.items.map(i => ({ itemId: i.id, price: Number(i.price) || 0 })),
        }) });
        distPriceModal.value = false;
        showToast('配送价已保存，单据金额 ¥' + money(r.totalAmount));
        loadDistributions();
      } catch (e) { showToast(e.message, 'error'); }
    }

    // ---------- 配送差异 ----------
    const diffList = ref([]); const diffTotal = ref(0);
    const diffKeyword = ref(''); const diffPage = ref(1); const diffSize = ref(20);
    const diffNo = ref(''); const diffType = ref(''); const diffToStoreId = ref('');
    const diffDateFrom = ref(''); const diffDateTo = ref(''); const diffProductName = ref('');
    // 分页取配送差异核对列表
    async function loadDiffList() {
      try {
        const q = new URLSearchParams({ page: diffPage.value, size: diffSize.value });
        if (diffKeyword.value) q.set('keyword', diffKeyword.value);
        if (diffNo.value) q.set('distributionNo', diffNo.value);
        if (diffType.value) q.set('type', diffType.value);
        if (diffToStoreId.value) q.set('toStoreId', diffToStoreId.value);
        if (diffDateFrom.value) q.set('dateFrom', diffDateFrom.value);
        if (diffDateTo.value) q.set('dateTo', diffDateTo.value);
        if (diffProductName.value) q.set('productName', diffProductName.value);
        const d = await request('/distribution-diffs?' + q);
        diffList.value = d.records; diffTotal.value = d.total;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 差异列表回到第 1 页重查
    function reloadDiffList() { diffPage.value = 1; loadDiffList(); }

    /**
     * 配送差异结案（1.33.0）。
     * 发货按 send_qty 扣了调出仓、收货只按 recv_qty 入调入仓，差额以前只写进明细字段就
     * 把单据置成「有差异」，没有任何处理入口 —— 调出仓少货、调入仓没收，账实永远不平。
     * 两种口径：
     *   loss    货确实没了（丢件/破损/短装）→ 只结案留痕，库存不再动（实际库存已反映）
     *   receive 差额其实收到了、只是漏登记 → 把差额补入调入仓
     */
    async function resolveDiff(row, action) {
      const word = action === 'loss' ? '确认损耗（不再调整库存，只结案留痕）' : '差异补收（把差额补入收货仓）';
      const remark = window.prompt(`差异结案：${row.distributionNo}\n处理方式：${word}\n请写说明（会留在单据上，月结对账要看）：`, '');
      if (remark === null) return;
      if (!remark.trim()) { showToast('请写一句说明：这批差额是怎么处理的', 'error'); return; }
      try {
        await request(`/distributions/${row.distributionId}/resolve-diff`, {
          method: 'POST', body: JSON.stringify({ action, remark: remark.trim() }),
        });
        showToast(action === 'loss' ? '已按「确认损耗」结案' : '已按「差异补收」补入收货仓并结案', 'success');
        loadDiffList();
      } catch (e) { showToast(e.message || '结案失败', 'error'); }
    }

    // 重置差异核对筛选
    function resetDiffFilter() {
      diffKeyword.value = ''; diffNo.value = ''; diffType.value = '';
      diffToStoreId.value = ''; diffDateFrom.value = ''; diffDateTo.value = ''; diffProductName.value = '';
      reloadDiffList();
    }

    // ---------- 门店要货申请 ----------
    const reqList = ref([]); const reqTotal = ref(0);
    const reqKeyword = ref(''); const reqStatus = ref(''); const reqPage = ref(1); const reqSize = ref(20);
    const reqNo = ref(''); const reqStoreId = ref('');
    const reqDateFrom = ref(''); const reqDateTo = ref('');
    // 分页取门店要货单
    async function loadRequests() {
      try {
        const q = new URLSearchParams({ page: reqPage.value, size: reqSize.value });
        if (reqKeyword.value) q.set('keyword', reqKeyword.value);
        if (reqStatus.value) q.set('status', reqStatus.value);
        if (reqNo.value) q.set('requestNo', reqNo.value);
        if (reqStoreId.value) q.set('storeId', reqStoreId.value);
        if (reqDateFrom.value) q.set('dateFrom', reqDateFrom.value);
        if (reqDateTo.value) q.set('dateTo', reqDateTo.value);
        const d = await request('/distribution-requests?' + q);
        reqList.value = d.records; reqTotal.value = d.total;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 要货单回到第 1 页重查
    function reloadRequests() { reqPage.value = 1; loadRequests(); }
    // 重置要货单筛选
    function resetReqFilter() {
      reqKeyword.value = ''; reqStatus.value = ''; reqNo.value = ''; reqStoreId.value = '';
      reqDateFrom.value = ''; reqDateTo.value = '';
      reloadRequests();
    }
    // ---------- 门店要货（1.23.0：按销量算，不用库存上下限） ----------
    const reqModal = ref(false);
    const reqDraft = reactive({ storeId: null, expectDate: '', remark: '', items: [] });
    const reqTab = ref('suggest');
    const reqPicked = reactive({});
    const reqHoliday = ref(null);
    const rpCfg = reactive({ cycleDays: 7, arriveDays: 1, safeDays: 2 });
    const rpSug = reactive({ loading: false, list: [], days: 28, keyword: '', onlySuggest: true, useSnapshot: false, snapshotDays: 0, holiday: null });
    const rpFreq = ref([]);
    const rpCoverDays = computed(() => (Number(rpCfg.cycleDays) || 0) + (Number(rpCfg.arriveDays) || 0) + (Number(rpCfg.safeDays) || 0));
    const rpSuggestCount = computed(() => rpSug.list.filter((x) => Number(x.suggestQty) > 0).length);
    const reqPickedCount = computed(() => Object.keys(reqPicked).filter((k) => reqPicked[k]).length);
    const reqPickedTotal = computed(() => reqDraft.items.reduce((s, i) => s + (Number(i.qty) || 0), 0));

    // 清掉要货勾选状态
    function reqPickedClear() { Object.keys(reqPicked).forEach((k) => { delete reqPicked[k]; }); }
    // 要货单归属门店：单据上没填就取当前门店，再兜底第一个门店
    function reqPickStoreId() {
      return Number(reqDraft.storeId) || Number(currentStoreId.value) || (storeOptions.value[0] && storeOptions.value[0].id) || 0;
    }
    // 取该门店的要货参数（要货周期、到货延迟、安全天数）
    async function loadReplenishCfg() {
      const sid = reqPickStoreId();
      if (!sid) return;
      try {
        const d = await request('/replenish/settings?storeId=' + sid);
        rpCfg.cycleDays = Number(d.cycleDays); rpCfg.arriveDays = Number(d.arriveDays); rpCfg.safeDays = Number(d.safeDays);
      } catch (e) { /* 参数拉不到不影响要货 */ }
    }
    // 取要货建议量（按近 28 天销量与参数算）
    async function loadSuggest() {
      const sid = reqPickStoreId();
      if (!sid) return;
      rpSug.loading = true;
      try {
        const q = new URLSearchParams({ storeId: sid, days: rpSug.days });
        if (rpSug.keyword) q.set('keyword', rpSug.keyword);
        if (rpSug.onlySuggest) q.set('onlySuggest', '1');
        const d = await request('/replenish/suggest?' + q.toString());
        rpSug.list = (d.items || []).map((it) => Object.assign({}, it, { editQty: Number(it.suggestQty) || 0 }));
        rpSug.useSnapshot = !!d.useSnapshot;
        rpSug.snapshotDays = Number(d.snapshotDays || 0);
        rpSug.holiday = d.holiday || null;
        if (d.holiday) reqHoliday.value = d.holiday;
      } catch (e) { showToast(e.message, 'error'); }
      finally { rpSug.loading = false; }
    }
    // 取该门店的常卖商品清单
    async function loadFrequent() {
      const sid = reqPickStoreId();
      if (!sid) return;
      try {
        const d = await request('/replenish/frequent?storeId=' + sid);
        rpFreq.value = (d.items || []).map((it) => {
          const sug = rpSug.list.find((x) => Number(x.productId) === Number(it.productId));
          return Object.assign({}, it, { editQty: sug ? (Number(sug.suggestQty) || 0) : (Number(it.lastQty) || 0) });
        });
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 切到要货页时整体刷新（参数 + 常卖 + 建议量）
    function loadReplenishAll() {
      reqPickedClear();
      rpFreq.value = []; rpSug.list = [];
      loadReplenishCfg();
      loadSuggest().then(() => loadFrequent());
    }
    // 取节假日备货提醒
    async function loadReqHoliday() {
      try {
        const q = currentStoreId.value ? ('?storeId=' + currentStoreId.value) : '';
        const d = await request('/replenish/reminders' + q);
        const r = (d.reminders || [])[0];
        reqHoliday.value = r ? { name: r.name, daysLeft: r.daysLeft, factor: r.factor, startDate: r.startDate, endDate: r.endDate, phase: r.phase } : null;
      } catch (e) { reqHoliday.value = null; }
    }
    // 保存门店要货参数
    async function saveReqSetting() {
      const sid = reqPickStoreId();
      if (!sid) return;
      try {
        const d = await request('/replenish/settings', { method: 'POST', body: JSON.stringify({
          storeId: sid, cycleDays: rpCfg.cycleDays, arriveDays: rpCfg.arriveDays, safeDays: rpCfg.safeDays,
        }) });
        rpCfg.cycleDays = Number(d.cycleDays); rpCfg.arriveDays = Number(d.arriveDays); rpCfg.safeDays = Number(d.safeDays);
        showToast('已保存，备货覆盖 ' + d.coverDays + ' 天');
        loadSuggest();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 切要货页签，常卖页签没数据就懒加载
    function switchReqTab(t) {
      reqTab.value = t;
      if (t === 'frequent' && !rpFreq.value.length) loadFrequent();
    }
    // 按商品从要货明细里去掉一行
    function reqRemoveByProduct(pid) {
      const i = reqDraft.items.findIndex((x) => Number(x.productId) === Number(pid));
      if (i >= 0) reqDraft.items.splice(i, 1);
    }
    // 往要货明细加一行（同商品累加数量，带上来源与算法说明）
    function reqAddRow(p, qty, source, calcNote) {
      const pid = Number(p.productId || p.id);
      if (!pid) return null;
      let row = reqDraft.items.find((x) => Number(x.productId) === pid);
      if (!row) {
        row = { _rowKey: newRowKey(), productId: pid, productName: p.productName || p.name || '', qty: 0 };
        reqDraft.items.push(row);
      }
      row.qty = Math.max(0, Number(qty) || 0);
      row.source = source;
      row.calcNote = calcNote || '';
      if (source === 2) {
        row.suggestQty = Number(p.suggestQty) || 0;
        row.saleQty = Number(p.saleQty) || 0;
        row.stockQty = Number(p.stock) || 0;
      }
      return row;
    }
    // 勾选/取消一条建议量（勾上按建议数量加入明细）
    function reqToggleSuggest(it) {
      const pid = Number(it.productId);
      if (reqPicked[pid]) {
        delete reqPicked[pid];
        reqRemoveByProduct(pid);
      } else {
        reqPicked[pid] = true;
        if (!(Number(it.editQty) > 0)) it.editQty = Number(it.suggestQty) || 0;
        reqAddRow(it, it.editQty, 2, it.note);
      }
    }
    // 改建议数量时同步更新明细里该商品的数量
    function reqSyncSuggestQty(it) {
      if (!reqPicked[it.productId]) return;
      const row = reqDraft.items.find((x) => Number(x.productId) === Number(it.productId));
      if (row) row.qty = Math.max(0, Number(it.editQty) || 0);
    }
    // 一键勾选全部建议量大于 0 的商品
    function reqPickAllSuggest() {
      let n = 0;
      rpSug.list.forEach((it) => {
        if (!(Number(it.suggestQty) > 0) || reqPicked[it.productId]) return;
        reqPicked[it.productId] = true;
        it.editQty = Number(it.suggestQty);
        reqAddRow(it, it.suggestQty, 2, it.note);
        n++;
      });
      showToast(n ? ('已加入 ' + n + ' 个商品') : '本页没有算得出建议的商品');
    }
    // 勾选/取消一条常卖商品
    function reqToggleFreq(it) {
      const pid = Number(it.productId);
      if (reqPicked[pid]) {
        delete reqPicked[pid];
        reqRemoveByProduct(pid);
      } else {
        reqPicked[pid] = true;
        reqAddRow(it, it.editQty || it.lastQty, 3, '常购，上次要 ' + it.lastQty);
      }
    }
    // 改常卖商品数量时同步明细
    function reqSyncFreqQty(it) {
      if (!reqPicked[it.productId]) return;
      const row = reqDraft.items.find((x) => Number(x.productId) === Number(it.productId));
      if (row) row.qty = Math.max(0, Number(it.editQty) || 0);
    }
    // 打开要货单（新建），默认取当前门店与今天
    async function showReqModal() {
      try {
        await ensureBizBase();
        Object.assign(reqDraft, {
          storeId: Number(currentStoreId.value) || (storeOptions.value[0] && storeOptions.value[0].id) || null,
          expectDate: todayStr(), remark: '', items: [],
        });
        reqTab.value = 'suggest';
        reqPickedClear();
        reqModal.value = true;
        loadReplenishAll();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 要货明细取商品名（草稿只存 id 时按 id 找）
    function reqProductName(item) {
      if (!item) return '';
      if (item.productName) return item.productName;
      const p = purchaseProducts.value.find((x) => Number(x.id) === Number(item.productId));
      return p ? p.name : ('商品 #' + item.productId);
    }
    // 往要货草稿加商品，已有就累加数量
    function addReqProduct(p, target) {
      if (!p || !p.id) return false;
      const list = reqDraft.items;
      let item = null;
      if (target) item = list.find((x) => x === target || (x._rowKey && x._rowKey === target._rowKey));
      if (item && Number(item.productId) > 0) item = null;
      if (!item) item = list.find((x) => !(Number(x.productId) > 0));
      if (!item) { list.push(newBlankRow()); item = list[list.length - 1]; }
      item.productId = p.id; item.productName = p.name || ''; item.qty = 1;
      if (!item._rowKey) item._rowKey = newRowKey();
      return true;
    }
    // 要货单加一行（默认取第一个商品）
    function addReqItem() {
      const p = purchaseProducts.value[0];
      if (!p) { showToast('请先建立商品档案', 'error'); return; }
      addReqProduct(p);
    }
    // 删掉要货单的一行
    function removeReqItem(idx) { reqDraft.items.splice(idx, 1); }
    // 提交要货单：按明细来源汇总来源标记，可存草稿
    async function submitReq(asDraft) {
      const rows = reqDraft.items.filter((i) => Number(i.productId) > 0 && Number(i.qty) > 0);
      if (!rows.length) { showToast('请至少添加一条要货明细', 'error'); return; }
      const src = rows.some((r) => r.source === 3) ? 3 : (rows.some((r) => r.source === 2) ? 2 : 1);
      try {
        const d = await request('/distribution-requests', { method: 'POST', body: JSON.stringify({
          storeId: reqDraft.storeId, expectDate: reqDraft.expectDate || undefined, remark: reqDraft.remark,
          source: src, draft: !!asDraft,
          items: rows.map((i) => ({
            productId: Number(i.productId), qty: Number(i.qty),
            suggestQty: i.suggestQty === undefined ? null : i.suggestQty,
            saleQty: i.saleQty === undefined ? null : i.saleQty,
            stockQty: i.stockQty === undefined ? null : i.stockQty,
            calcNote: i.calcNote || '',
          })),
        }) });
        reqModal.value = false;
        showToast(asDraft ? ('已存草稿 ' + d.requestNo) : '要货申请已提交，等待总部审核');
        loadRequests();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 把要货草稿提交给总部审核
    async function submitReqDraft(row) {
      try {
        await request('/distribution-requests/' + row.id + '/submit', { method: 'POST' });
        showToast('已提交，等待总部审核');
        loadRequests();
      } catch (e) { showToast(e.message, 'error'); }
    }
    const auditReqModal = ref(false);
    const auditReq = reactive({ id: null, no: '', storeName: '', items: [] });
    // 打开总部审核要货单弹窗
    async function openAuditReq(row) {
      try {
        const d = await request('/distribution-requests/' + row.id);
        Object.assign(auditReq, {
          id: d.id, no: d.requestNo, storeName: d.storeName,
          items: d.items.map(i => ({ id: i.id, productName: i.productName, qty: i.qty, approvedQty: i.qty })),
        });
        auditReqModal.value = true;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 提交要货审核：按每行核准数量通过
    async function submitAuditReq() {
      try {
        const d = await request('/distribution-requests/' + auditReq.id + '/audit', { method: 'POST', body: JSON.stringify({
          items: auditReq.items.map(i => ({ itemId: i.id, approvedQty: Number(i.approvedQty) })),
        }) });
        auditReqModal.value = false;
        showToast('已审核，生成配送单 ' + d.distributionNo + (d.shortage && d.shortage.length ? '（部分缺货：' + d.shortage.join('、') + '）' : ''));
        loadRequests(); loadDistributions();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 取消要货单
    async function cancelReq(row) {
      if (!await uiConfirm('确定取消要货单「' + row.requestNo + '」吗？')) return;
      try { await request('/distribution-requests/' + row.id + '/cancel', { method: 'POST' }); showToast('已取消'); loadRequests(); }
      catch (e) { showToast(e.message, 'error'); }
    }

    // ---------- 节日备货档案（1.23.0） ----------
    const holList = ref([]); const holYear = ref(new Date().getFullYear());
    const holModal = ref(false);
    const holForm = reactive({
      id: null, name: '', startDate: '', endDate: '', leadDays: 10, factor: 1.3,
      remindOn: true, enabled: true, note: '',
    });
    // 按年份取节假日档期
    async function loadHolidays() {
      try { holList.value = await request('/holidays' + (holYear.value ? ('?year=' + holYear.value) : '')) || []; }
      catch (e) { showToast(e.message, 'error'); }
    }
    // 打开节日新增/编辑弹窗
    function showHolModal(row) {
      Object.assign(holForm, row ? {
        id: row.id, name: row.name, startDate: row.startDate, endDate: row.endDate,
        leadDays: row.leadDays, factor: row.factor, remindOn: row.remindOn, enabled: row.enabled, note: row.note || '',
      } : {
        id: null, name: '', startDate: '', endDate: '', leadDays: 10, factor: 1.3,
        remindOn: true, enabled: true, note: '',
      });
      holModal.value = true;
    }
    // 保存节日档期：名称与开始日期必填
    async function saveHol() {
      if (!holForm.name) { showToast('节日名称不能为空', 'error'); return; }
      if (!holForm.startDate) { showToast('请选档期开始日期', 'error'); return; }
      try {
        await request('/holidays', { method: 'POST', body: JSON.stringify({
          id: holForm.id || undefined, name: holForm.name,
          startDate: holForm.startDate, endDate: holForm.endDate || holForm.startDate,
          leadDays: holForm.leadDays, factor: holForm.factor,
          remindOn: holForm.remindOn, enabled: holForm.enabled, note: holForm.note,
        }) });
        holModal.value = false;
        showToast('已保存');
        loadHolidays(); loadReqHoliday();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除节日档期（删了不再提醒备货）
    async function delHol(row) {
      if (!await uiConfirm('删除节日「' + row.name + '」？删了就不再提醒备货。')) return;
      try { await request('/holidays/' + row.id, { method: 'DELETE' }); showToast('已删除'); loadHolidays(); }
      catch (e) { showToast(e.message, 'error'); }
    }

