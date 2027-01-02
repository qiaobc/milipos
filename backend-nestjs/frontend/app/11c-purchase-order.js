/* ===== 拆分片段：11c-purchase-order.js =====
   本段：采购订单：列表与待审核口径、采购草稿开单、审核与删除
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 采购管理：采购订单 ----------
    const purchaseOrders = ref([]); const purchaseOrderTotal = ref(0);
    const purchaseOrderKeyword = ref(''); const purchaseOrderStatus = ref(undefined);
    const purchaseOrderAudited = ref(undefined);
    const purchaseOrderPending = ref(false);   // 首页「待审核」点进来时的口径开关
    const purchaseOrderPage = ref(1); const purchaseOrderSize = ref(20);
    // 采购订单表尾合计：只算当前页（数量按明细件数口径累加，金额按采购金额）
    const poPageSum = computed(() => {
      const out = { qty: 0, amount: 0 };
      (purchaseOrders.value || []).forEach((o) => {
        out.qty += Number(o.totalQty || 0);
        out.amount += Number(o.totalAmount || 0);
      });
      out.qty = Number(out.qty.toFixed(3));
      out.amount = Number(out.amount.toFixed(2));
      return out;
    });
    // 分页取采购订单（可按待审核口径过滤）
    async function loadPurchaseOrders() {
      try {
        const q = new URLSearchParams({ page: purchaseOrderPage.value, size: purchaseOrderSize.value });
        if (purchaseOrderKeyword.value) q.set('keyword', purchaseOrderKeyword.value);
        if (purchaseOrderStatus.value != null) q.set('status', purchaseOrderStatus.value);
        if (purchaseOrderAudited.value != null) q.set('audited', purchaseOrderAudited.value);
        if (purchaseOrderPending.value) q.set('pending', '1');
        const d = await request('/purchase-orders?' + q);
        purchaseOrders.value = d.records; purchaseOrderTotal.value = d.total;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 采购单列表回到第 1 页重查
    function reloadPurchaseOrders() { purchaseOrderPage.value = 1; loadPurchaseOrders(); }
    const pendingPurchaseOrders = computed(() =>
      purchaseOrders.value.filter(o => o.status === 1 || o.status === 2));

    const purchaseDraftModal = ref(false);
    const purchaseProducts = ref([]);
    const purchaseProductKeyword = ref('');
    const purchaseDraft = reactive({ supplierId: null, remark: '', items: [] });

    /** 采购明细的商品下拉默认只有前 200 个商品，搜一下筛出目标商品（已选中的不丢） */
    async function searchPurchaseProducts() {
      try {
        const kw = String(purchaseProductKeyword.value || '').trim();
        const q = new URLSearchParams({ page: '1', size: '50' });
        if (kw) q.set('keyword', kw);
        const d = await request('/products?' + q);
        const selectedIds = purchaseDraft.items.map((i) => Number(i.productId));
        const merged = [];
        (d.records || []).forEach((p) => merged.push(p));
        purchaseProducts.value.forEach((p) => {
          if (selectedIds.includes(Number(p.id)) && !merged.find((x) => x.id === p.id)) merged.push(p);
        });
        purchaseProducts.value = merged;
        if (kw) showToast(`找到 ${d.records.length} 个商品`);
      } catch (e) { showToast(e.message, 'error'); }
    }
    const draftTotal = computed(() => purchaseDraft.items.reduce(
      (s, i) => s + Number(i.qty || 0) * Number(i.price || 0), 0));
    // 采购明细里取商品名：草稿行可能只存了 id
    function draftProductName(item) {
      if (!item) return '';
      if (item.productName) return item.productName;
      const p = purchaseProducts.value.find((x) => Number(x.id) === Number(item.productId));
      return p ? p.name : ('商品 #' + item.productId);
    }
    /** 商品选择器勾选后加入采购明细（行内商品名称只读；优先填进空行，空行不够再追加） */
    async function addDraftProduct(p, target) {
      if (!p || !p.id) return false;
      const list = purchaseDraft.items;
      let item = null;
      if (target) item = list.find((x) => x === target || (x._rowKey && x._rowKey === target._rowKey));
      if (item && Number(item.productId) > 0) item = null;
      if (!item) item = list.find((x) => !(Number(x.productId) > 0));
      if (!item) { list.push(newBlankRow()); item = list[list.length - 1]; }
      item.productId = p.id; item.productName = p.name || ''; item.qty = 1; item.price = Number(p.costPrice) || 0;
      if (!item._rowKey) item._rowKey = newRowKey();
      // 取 reactive 数组里的 proxy 元素再回填包装，否则视图不刷新
      await onDraftProductChange(item, p);
      return true;
    }
    // 采购草稿加一行（默认取第一个商品）
    async function addDraftItem() {
      const p = purchaseProducts.value[0];
      if (!p) { showToast('请先建立商品档案', 'error'); return; }
      await addDraftProduct(p);
    }
    // 删掉采购草稿里的一行
    function removeDraftItem(idx) { purchaseDraft.items.splice(idx, 1); }
    // 取该行选中的包装规格
    function draftPackageOf(item) {
      return (item.packages || []).find((p) => p.id === item.packageId) || null;
    }
    // 该行包装的换算系数（无包装按 1）
    function draftFactorOf(item) {
      const pk = draftPackageOf(item);
      return pk ? Number(pk.factor) || 1 : 1;
    }
    // 采购行「基准单位数量」提示文案，系数为 1 时不显示
    function draftBaseText(item) {
      const f = draftFactorOf(item);
      if (f <= 1) return '';
      const base = (item.packages || []).find((p) => p.isBase);
      return `= ${Number(((Number(item.qty) || 0) * f).toFixed(3))}${base ? base.name : ''}`;
    }
    // 换包装单位后按成本价乘系数重算这一行单价
    function onDraftUnitChange(item) {
      const f = draftFactorOf(item);
      const p = purchaseProducts.value.find((x) => x.id === Number(item.productId));
      if (p) item.price = Number(((Number(p.costPrice) || 0) * f).toFixed(2));
    }
    // 选商品后带出名称、条码、包装与默认进价
    async function onDraftProductChange(item, prod) {
      const p = prod || purchaseProducts.value.find((x) => x.id === Number(item.productId));
      if (!p) return;
      if (!item.productName) item.productName = p.name || '';
      try {
        item.packages = (await request('/products/' + p.id + '/packages')) || [];
      } catch (e) { item.packages = []; }
      const base = (item.packages || []).find((x) => x.isBase);
      item.packageId = base ? base.id : null;
      item.price = Number(p.costPrice) || 0;
    }
    // 保存采购草稿：必须选供应商、至少一条有效明细（空行自动清掉）
    async function submitPurchaseDraft() {
      if (!purchaseDraft.supplierId) { showToast('请选择供应商', 'error'); return; }
      const rows = filledRows(purchaseDraft.items);   // 空行不保存，自动清理
      if (!rows.length) { showToast('请至少添加一条采购明细', 'error'); return; }
      const editing = !!purchaseDraft.id;
      try {
        await request(editing ? '/purchase-orders/' + purchaseDraft.id : '/purchase-orders', {
          method: editing ? 'PUT' : 'POST', body: JSON.stringify({
            supplierId: purchaseDraft.supplierId, remark: purchaseDraft.remark,
            items: rows.map(i => ({
              productId: Number(i.productId), qty: Number(i.qty), price: Number(i.price),
              packageId: draftFactorOf(i) > 1 ? i.packageId : null,
            })),
          }),
        });
        purchaseDraftModal.value = false; showToast(editing ? '采购订单已修改' : '采购订单已创建');
        loadPurchaseOrders();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 打开采购单编辑（草稿继续填或看已审核的单）
    async function showPurchaseDraft(row) {
      docCapture();
      try {
        if (!suppliers.value.length) await loadSuppliers();
        if (!purchaseProducts.value.length) {
          const d = await request('/products?size=200');
          purchaseProducts.value = d.records;
        }
        if (row) {
          const d = await request('/purchase-orders/' + row.id);
          Object.assign(purchaseDraft, {
            id: row.id, supplierId: d.supplierId, remark: d.remark || '',
            items: d.items.map(i => {
              const f = Number(i.packageFactor) || 1;
              return {
                productId: i.productId,
                productName: i.productName || '',
                qty: f > 1 && i.qtyPkg != null ? Number(i.qtyPkg) : Number(i.grossQty ?? i.qty),
                // 落库的是最小包装进价，编辑时按包装还原成包装价
                price: Number((Number(i.price) * f).toFixed(2)),
                packages: i.packages || [],
                packageId: i.packageId || null,
              };
            }).concat([newBlankRow()]),
          });
        } else {
          Object.assign(purchaseDraft, {
            id: null, supplierId: suppliers.value[0]?.id ?? null, remark: '',
            items: [newBlankRow()],
          });
        }
        openDocTab('purchase');
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除采购单（二次确认）
    async function removePurchaseOrder(row) {
      if (!await uiConfirm('确定删除采购单「' + row.orderNo + '」吗？')) return;
      try { await request('/purchase-orders/' + row.id, { method: 'DELETE' }); showToast('已删除'); loadPurchaseOrders(); }
      catch (e) { showToast(e.message, 'error'); }
    }
    // 采购单审核/反审核切换
    async function togglePurchaseAudit(row) {
      try {
        await request('/purchase-orders/' + row.id + '/audit', {
          method: 'POST', body: JSON.stringify({ audited: !row.audited }),
        });
        showToast(row.audited ? '已反审核' : '已审核'); loadPurchaseOrders();
      } catch (e) { showToast(e.message, 'error'); }
    }

