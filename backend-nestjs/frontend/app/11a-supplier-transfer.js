/* ===== 拆分片段：11a-supplier-transfer.js =====
   本段：商品转供应商单（把挂在某供应商名下的商品整批换到别家，转前必须清空库存）
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 商品管理：商品转供应商单（1.18.0） ----------
    // 供应商要改经营方式（购销/联营）时，先把挂在它名下的商品批量换到别家；
    // 转之前商品库存必须为 0 —— 库存怎么清（盘点/退货/报损）是用户自己的事，本单不碰库存。
    const tsfKeyword = ref('');
    const tsfStatus = ref(0);
    const tsfRows = ref([]);
    const tsfPage = ref(1); const tsfSize = ref(20); const tsfTotal = ref(0);
    const tsfModal = ref(false);
    const tsfSaving = ref(false);
    const tsfReadonly = ref(false);
    const tsfForm = reactive({ id: null, transferNo: '', toSupplierId: '', remark: '' });
    const tsfItems = ref([]);              // 已选商品：{productId, productName, sku, supplierId, supplierName, stock}
    const tsfPickKeyword = ref('');
    const tsfPickRows = ref([]);
    const tsfPickPage = ref(1); const tsfPickSize = ref(10); const tsfPickTotal = ref(0);
    // 从「供应商 → 经营方式核验」跳过来时，商品列表只显示这家供应商的货
    const tsfPickSupplierId = ref(0);
    const tsfPickSupplierName = ref('');
    const tsfFromLabel = ref('');          // 只读查看时显示单据上的原供应商
    const tsfHasStock = (p) => Math.abs(Number((p && p.stock) || 0)) > 0.0005;
    const tsfFromSupplierName = computed(() => tsfFromLabel.value
      || (tsfItems.value.length ? (tsfItems.value[0].supplierName || '未设供应商') : '—'));
    // 新供应商下拉：排掉原供应商（同一家不用转）
    const tsfSupplierOptions = computed(() => {
      const from = tsfItems.value.length ? Number(tsfItems.value[0].supplierId || 0) : 0;
      return (suppliers.value || []).filter((s) => Number(s.id) !== from);
    });

    // 分页取商品转供应商单
    async function loadTsfRows() {
      const q = new URLSearchParams({ page: tsfPage.value, size: tsfSize.value });
      if (tsfKeyword.value.trim()) q.set('keyword', tsfKeyword.value.trim());
      if (tsfStatus.value) q.set('status', tsfStatus.value);
      try {
        const d = await request('/product-supplier-transfers?' + q.toString());
        tsfRows.value = d.records || []; tsfTotal.value = d.total || 0;
      } catch (e) { tsfRows.value = []; tsfTotal.value = 0; showToast(e.message, 'error'); }
    }
    // 转供应商单按条件查询（回到第 1 页）
    function tsfSearch() { tsfPage.value = 1; loadTsfRows(); }

    // 分页取可转入的商品（按关键词与供应商筛）
    async function loadTsfPick() {
      const q = new URLSearchParams({ page: tsfPickPage.value, size: tsfPickSize.value });
      if (tsfPickKeyword.value.trim()) q.set('keyword', tsfPickKeyword.value.trim());
      if (tsfPickSupplierId.value) q.set('supplierId', tsfPickSupplierId.value);
      try {
        const d = await request('/product-supplier-transfers/product-options?' + q.toString());
        tsfPickRows.value = d.records || []; tsfPickTotal.value = d.total || 0;
      } catch (e) { tsfPickRows.value = []; tsfPickTotal.value = 0; showToast(e.message, 'error'); }
    }
    // 清掉可选商品列表的供应商筛选并重查
    function tsfClearPickSupplier() {
      tsfPickSupplierId.value = 0; tsfPickSupplierName.value = '';
      tsfPickPage.value = 1; loadTsfPick();
    }
    // 该商品是否已被勾进本单
    function tsfPicked(id) { return tsfItems.value.some((x) => Number(x.productId) === Number(id)); }
    // 勾选/取消商品；有库存的不让转，要求先把库存清到 0
    function tsfTogglePick(p, on) {
      if (!on) { tsfRemoveItem(p.id); return; }
      if (tsfHasStock(p)) {
        showToast('「' + p.name + '」还有库存 ' + p.stock + '，先把库存清到 0 再转', 'error');
        return;
      }
      const from = tsfItems.value.length ? Number(tsfItems.value[0].supplierId || 0) : null;
      if (from !== null && Number(p.supplierId || 0) !== from) {
        showToast('一张单只能选同一家供应商的商品：「' + p.name + '」挂在「'
          + (p.supplierName || '未设供应商') + '」，请分开做单', 'error');
        return;
      }
      if (tsfPicked(p.id)) return;
      tsfItems.value.push({
        productId: Number(p.id), productName: p.name, sku: p.sku || '',
        supplierId: Number(p.supplierId || 0), supplierName: p.supplierName || '', stock: Number(p.stock || 0),
      });
      if (tsfItems.value.length === 1 && Number(tsfForm.toSupplierId || 0) === Number(p.supplierId || 0)) {
        tsfForm.toSupplierId = '';
      }
    }
    // 从转供应商明细里去掉一个商品
    function tsfRemoveItem(pid) {
      tsfItems.value = tsfItems.value.filter((x) => Number(x.productId) !== Number(pid));
    }

    // 打开转供应商单弹窗，readonly 时只看不改
    async function showTsfModal(row, readonly) {
      tsfSaving.value = false;
      tsfReadonly.value = !!readonly;
      tsfFromLabel.value = '';
      tsfItems.value = [];
      tsfPickKeyword.value = ''; tsfPickRows.value = []; tsfPickPage.value = 1; tsfPickTotal.value = 0;
      if (row) { tsfPickSupplierId.value = 0; tsfPickSupplierName.value = ''; }
      Object.assign(tsfForm, { id: null, transferNo: '', toSupplierId: '', remark: '' });
      if (!suppliers.value.length) await loadSuppliers();
      if (row) {
        try {
          const d = await request('/product-supplier-transfers/' + row.id);
          Object.assign(tsfForm, {
            id: d.id, transferNo: d.transferNo, toSupplierId: d.toSupplierId, remark: d.remark || '',
          });
          tsfFromLabel.value = d.fromSupplierName || '未设供应商';
          tsfItems.value = (d.items || []).map((i) => ({
            productId: Number(i.productId), productName: i.productName, sku: i.sku || '',
            supplierId: Number(d.fromSupplierId || 0), supplierName: d.fromSupplierName || '未设供应商',
            stock: Number(i.stock || 0),
          }));
        } catch (e) { showToast(e.message, 'error'); return; }
      }
      tsfModal.value = true;
      if (!row) loadTsfPick();
    }
    // 查看转供应商单详情（只读）
    function openTsfDetail(row) { showTsfModal(row, true); }

    // 保存转供应商单：必须选新供应商并勾至少一个商品
    async function saveTsf() {
      if (!tsfForm.toSupplierId) { showToast('请选择新供应商', 'error'); return; }
      if (!tsfItems.value.length) { showToast('请先勾选要转的商品', 'error'); return; }
      const dirty = tsfItems.value.filter((x) => tsfHasStock(x));
      if (dirty.length) { showToast('有商品库存不为 0，先清库存再保存', 'error'); return; }
      tsfSaving.value = true;
      try {
        const body = JSON.stringify({
          toSupplierId: Number(tsfForm.toSupplierId),
          remark: String(tsfForm.remark || '').trim(),
          items: tsfItems.value.map((x) => ({ productId: x.productId })),
        });
        if (tsfForm.id) await request('/product-supplier-transfers/' + tsfForm.id, { method: 'PUT', body });
        else await request('/product-supplier-transfers', { method: 'POST', body });
        showToast('已保存，审核后才生效');
        tsfModal.value = false;
        loadTsfRows();
      } catch (e) { showToast(e.message, 'error'); }
      finally { tsfSaving.value = false; }
    }

    // 审核转供应商单：生效后商品归属就改了，且不能退回
    async function auditTsf(row) {
      const ok = await uiConfirm(
        '审核后立即生效：把这 ' + (row.itemCount || 0) + ' 个商品从「' + (row.fromSupplierName || '未设供应商')
        + '」改到「' + row.toSupplierName + '」。生效后不能退回，前提是这些商品库存为 0。',
        { title: '审核转供应商单', confirmText: '审核生效' },
      );
      if (!ok) return;
      try {
        await request('/product-supplier-transfers/' + row.id + '/audit', { method: 'POST' });
        showToast('已生效：商品供应商换成「' + row.toSupplierName + '」');
        loadTsfRows();
        if (pageTabsOn.products) loadProducts();
        if (pageTabsOn.suppliers) loadSupplierPage();
      } catch (e) { showToast(e.message, 'error'); }
    }

    // 删除转供应商单（不影响商品本身）
    async function removeTsf(row) {
      const ok = await uiConfirm('删除这张转供应商单？' + row.transferNo + '（不影响商品）',
        { title: '删除单据', confirmText: '删除' });
      if (!ok) return;
      try {
        await request('/product-supplier-transfers/' + row.id, { method: 'DELETE' });
        showToast('已删除');
        loadTsfRows();
      } catch (e) { showToast(e.message, 'error'); }
    }

