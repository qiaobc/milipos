/* ===== 拆分片段：07e-product-archive.js =====
   本段：门店供应商维护、商品保存与状态切换、类别/品牌/单位档案
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // 打开商品编辑弹窗：填表、记住当前序号便于上下条切换
    async function showProductModal(row, index) {
      // 列表接口不返回「维护记录」要的创建人/修改人（也不带 updatedAt，以前「修改日期」一直是空），
      // 所以进弹窗前补拉一次详情；拉不到就用列表行兜底，不阻断编辑
      let src = row;
      if (row && row.id) {
        try {
          const det = await request('/products/' + row.id);
          if (det && det.id) src = det;
        } catch (e) { /* 详情失败：继续用列表行，维护记录里显示占位符 */ }
      }
      fillProductForm(src);
      productEditing.value = !!row;
      productNavIndex.value = index != null ? index : Math.max(0, products.value.findIndex((p) => p.id === row?.id));
      productTab.value = 0;
      productStorePrice.value = null;
      productStoreSupplier.value = null;
      await loadArchiveOptions();
      // 自定义字段定义要先到位，表单才渲染得出输入框；新商品顺手补上默认值
      await loadCustomFieldDefs();
      cfInitValues('product', productForm.ext);
      if (row?.id) { await loadPackagesForEdit(row.id); await loadGradesForEdit(row.id); }
      else { ensureBasePackage(productForm.unitText || '个'); productGrades.value = [{ name: '', barcode: '', salePrice: null }]; }
      syncProductLookupTexts();
      productModal.value = true;
    }
    // 商品弹窗里上下切换相邻商品
    async function navProduct(delta) {
      const next = productNavIndex.value + delta;
      if (next < 0 || next >= products.value.length) return;
      productNavIndex.value = next;
      fillProductForm(products.value[next]);
      // 切换相邻商品同样要保证字段定义在、默认值补齐
      await loadCustomFieldDefs();
      cfInitValues('product', productForm.ext);
      syncProductLookupTexts();
      productEditing.value = true;
      productTab.value = 0;
      productStorePrice.value = null;
      productStoreSupplier.value = null;
      if (products.value[next]?.id) { await loadPackagesForEdit(products.value[next].id); await loadGradesForEdit(products.value[next].id); }
    }
    // 提交商品：先校验包装与条码，失败就跳到对应页签
    async function submitProduct() {
      try {
        if (!validateProductPackages()) return;
        if (!validateProductBarcodes()) { productTab.value = 1; return; }
        // 兑奖设置校验：勾了兑奖必须选方式；加价/固定兑价必须 > 0（0 元请直接用「免费兑换」）
        if (productForm.isPrize) {
          if (!productForm.prizeRule) { showToast('请选择兑奖方式：免费兑换 / 加价兑换 / 固定兑价', 'error'); productTab.value = 9; return; }
          if ((productForm.prizeRule === 'plusbuy' || productForm.prizeRule === 'amount') && !(Number(productForm.prizeParam) > 0)) {
            showToast('加价 / 兑价金额必须大于 0；要 0 元出库请选「免费兑换」', 'error'); productTab.value = 9; return;
          }
        }
        const body = { ...productForm, memberPrice: productForm.memberPrice === '' ? null : Number(productForm.memberPrice) };
        delete body.id;
        // 前端辅助字段不入库
        ['pricingMargin','wholesalePrice','deliveryPrice','wholesaleMargin','deliveryMargin','createdAt','updatedAt',
          'unitText','categoryText','brandText','supplierText'].forEach(k => delete body[k]);
        // 助记码留空时按商品名称自动生成拼音首字母，保证「首字母检索」始终可用
        body.mnemonic = String(body.mnemonic || '').trim() || pinyinInitialsOf(body.name);
        // 兑奖：没勾兑奖就把规则清空，避免「停用了兑奖却还留着规则」，以后重新勾上时按旧规则乱算
        if (!productForm.isPrize) {
          body.prizeRule = ''; body.prizeParam = 0; body.prizeSupplierId = ''; body.prizeNote = '';
          body.prizeKeepCap = false; body.prizeDailyLimit = 0;
        } else {
          body.prizeParam = Number(productForm.prizeParam || 0);
          body.prizeSupplierId = productForm.prizeSupplierId ? Number(productForm.prizeSupplierId) : '';
        }
        // 包装：最小包装的条码留空时跟商品条码走，扫码才认得出
        body.packages = (productForm.packages || []).map((p, i) => ({
          name: String(p.name || '').trim(),
          factor: p.isBase ? 1 : Number(p.factor),
          barcode: String(p.barcode || '').trim() || (p.isBase ? String(productForm.barcode || '').trim() : ''),
          salePrice: p.salePrice === '' || p.salePrice == null ? null : Number(p.salePrice),
          isBase: !!p.isBase,
          sort: i,
        }));
        // 一品多码：空白行自动丢弃，副条码随档案一起提交（后端整体覆盖）
        body.barcodes = cleanBarcodes();
        // 自定义字段：只提交启用字段的值（停用字段后端保留原值，不清客户数据）
        body.ext = cfCollect('product', productForm.ext);
        if (productEditing.value) await request('/products/' + productForm.id, { method: 'PUT', body: JSON.stringify(body) });
        else await request('/products', { method: 'POST', body: JSON.stringify(body) });
        productModal.value = false; showToast(productEditing.value ? '商品已修改' : '商品已新增');
        loadProducts(); loadSideData();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除商品（二次确认）
    async function removeProduct(row) {
      if (!await uiConfirm('确定删除商品「' + row.name + '」吗？')) return;
      try {
        await request('/products/' + row.id, { method: 'DELETE' });
        showToast('商品已删除'); loadProducts(); loadSideData();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 列表一键流转商品状态
    async function toggleProductStatus(row) {
      await setProductStatus(row, statusActionTarget(row.status));
    }

    // ---------- 商品档案：商品类别（三级树） ----------
    const categoryTree = ref([]); const categoryKeyword = ref('');
    async function loadCategoryTree() {
      try {
        const q = new URLSearchParams();
        if (categoryKeyword.value) q.set('keyword', categoryKeyword.value);
        const tree = await request('/product-categories/tree?' + q);
        Object.keys(categoryExpanded).forEach((k) => delete categoryExpanded[k]);
        if (categoryKeyword.value) expandCategoryTree(tree);
        categoryTree.value = tree;
      } catch (e) { showToast(e.message, 'error'); }
    }
    const categoryRows = computed(() => visibleCategoryNodes(categoryTree.value, []));
    const categoryModal = ref(false); const categoryEditing = ref(false);
    const categoryForm = reactive({ id: null, name: '', parentId: '', sort: 0, batchManage: false });
    // 打开类别新增/编辑弹窗，带出父级与排序
    async function showCategoryModal(row, parentId) {
      Object.assign(categoryForm, {
        id: row?.id || null, name: row?.name || '',
        parentId: row ? (row.parentId || '') : (parentId || ''), sort: row?.sort ?? 0,
        // 1.46.0：品类按批次管理的回显（后端 categoryTree 给 batchManage 布尔值）；
        // 全局口径是「批次」时所有品类实际都按批，显示成勾上，别让人以为这家没开
        batchManage: !!row?.batchManage || (initCfg.value && initCfg.value.costMethod === 'batch'),
      });
      categoryEditing.value = !!row;
      if (!categoryOptions.value.length) await loadArchiveOptions();
      categoryModal.value = true;
    }
    // 提交类别新增或编辑
    async function submitCategory() {
      try {
        const body = { name: categoryForm.name, parentId: categoryForm.parentId, sort: Number(categoryForm.sort || 0),
          // 1.46.0：品类按批次管理开关
          batchManage: !!categoryForm.batchManage };
        if (categoryEditing.value) await request('/product-categories/' + categoryForm.id, { method: 'PUT', body: JSON.stringify(body) });
        else await request('/product-categories', { method: 'POST', body: JSON.stringify(body) });
        categoryModal.value = false; showToast(categoryEditing.value ? '类别已修改' : '类别已新增');
        loadCategoryTree(); categoryOptions.value = [];
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除类别（二次确认，有子级或商品时后端会拒）
    async function removeCategory(row) {
      if (!await uiConfirm('确定删除类别「' + row.name + '」吗？')) return;
      try {
        await request('/product-categories/' + row.id, { method: 'DELETE' });
        showToast('类别已删除'); loadCategoryTree();
      } catch (e) { showToast(e.message, 'error'); }
    }
    const parentCategoryOptions = computed(() => categoryOptions.value.filter(
      (c) => c.level < 3 && (!categoryEditing.value || c.id !== categoryForm.id),
    ));

    // ---------- 商品档案：品牌 ----------
    const brands = ref([]); const brandKeyword = ref('');
    const brandPage = ref(1); const brandSize = ref(20);
    const brandPaged = computed(() => brands.value.slice((brandPage.value - 1) * brandSize.value, brandPage.value * brandSize.value));
    // 按关键词取品牌列表
    async function loadBrands() {
      try {
        const q = new URLSearchParams();
        if (brandKeyword.value) q.set('keyword', brandKeyword.value);
        brands.value = await request('/brands?' + q);
      } catch (e) { showToast(e.message, 'error'); }
    }
    const brandModal = ref(false); const brandEditing = ref(false);
    const brandForm = reactive({ id: null, name: '', code: '' });
    // 打开品牌新增/编辑弹窗
    function showBrandModal(row) {
      Object.assign(brandForm, { id: row?.id || null, name: row?.name || '', code: row?.code || '' });
      brandEditing.value = !!row;
      brandModal.value = true;
    }
    // 提交品牌新增或编辑
    async function submitBrand() {
      try {
        const body = { name: brandForm.name };
        if (brandEditing.value) await request('/brands/' + brandForm.id, { method: 'PUT', body: JSON.stringify(body) });
        else await request('/brands', { method: 'POST', body: JSON.stringify(body) });
        brandModal.value = false; showToast(brandEditing.value ? '品牌已修改' : '品牌已新增，编码已自动生成');
        loadBrands(); brandsAll.value = [];
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除品牌（二次确认）
    async function removeBrand(row) {
      if (!await uiConfirm('确定删除品牌「' + row.name + '」吗？')) return;
      try {
        await request('/brands/' + row.id, { method: 'DELETE' });
        showToast('品牌已删除'); loadBrands();
      } catch (e) { showToast(e.message, 'error'); }
    }

    // ---------- 商品档案：单位 ----------
    const units = ref([]); const unitKeyword = ref('');
    const unitPage = ref(1); const unitSize = ref(20);
    const unitPaged = computed(() => units.value.slice((unitPage.value - 1) * unitSize.value, unitPage.value * unitSize.value));
    // 按关键词取单位列表
    async function loadUnits() {
      try {
        const q = new URLSearchParams();
        if (unitKeyword.value) q.set('keyword', unitKeyword.value);
        units.value = await request('/product-units?' + q);
      } catch (e) { showToast(e.message, 'error'); }
    }
    const unitModal = ref(false); const unitEditing = ref(false);
    const unitForm = reactive({ id: null, name: '' });
    // 打开单位新增/编辑弹窗
    function showUnitModal(row) {
      Object.assign(unitForm, { id: row?.id || null, name: row?.name || '' });
      unitEditing.value = !!row;
      unitModal.value = true;
    }
    // 提交单位新增或编辑
    async function submitUnit() {
      try {
        const body = { name: unitForm.name };
        if (unitEditing.value) await request('/product-units/' + unitForm.id, { method: 'PUT', body: JSON.stringify(body) });
        else await request('/product-units', { method: 'POST', body: JSON.stringify(body) });
        unitModal.value = false; showToast(unitEditing.value ? '单位已修改' : '单位已新增');
        loadUnits(); unitsAll.value = [];
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除单位（二次确认）
    async function removeUnit(row) {
      if (!await uiConfirm('确定删除单位「' + row.name + '」吗？')) return;
      try {
        await request('/product-units/' + row.id, { method: 'DELETE' });
        showToast('单位已删除'); loadUnits();
      } catch (e) { showToast(e.message, 'error'); }
    }

