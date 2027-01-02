/* ===== 拆分片段：07d-product-form.js =====
   本段：商品档案表单：图片裁剪、一品多包装、一品多码、单位/类别/品牌/供应商匹配
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 商品档案：一品多包装（库存按最小包装计，大包装自动折算） ----------
    function normalizePkgRows(list) {
      return (list || []).map((p) => ({
        name: p.name || '',
        factor: Number(p.factor || 1),
        barcode: p.barcode || '',
        salePrice: p.salePrice === '' || p.salePrice == null ? '' : Number(p.salePrice),
        isBase: !!p.isBase,
      }));
    }
    const basePackageName = computed(() => {
      const base = (productForm.packages || []).find((p) => p.isBase);
      return (base && base.name) || '个';
    });
    // 包装换算文案：最小包装还是「1箱=12个」这种
    function packageEqText(p) {
      if (p.isBase) return '最小包装（库存按此计）';
      return `1${p.name || '包装'} = ${Number(p.factor) || 0}${basePackageName.value}`;
    }
    const packageSummary = computed(() => {
      const list = productForm.packages || [];
      if (!list.length) return '';
      const base = list.find((p) => p.isBase);
      if (!base) return '未指定最小包装';
      const ups = list.filter((p) => !p.isBase)
        .slice().sort((a, b) => (Number(a.factor) || 0) - (Number(b.factor) || 0));
      const parts = ups.map((p) => `${p.name || '?'} = ${Number(p.factor) || 0}${base.name || '个'}`);
      return `当前配置：${base.name || '个'}（最小包装）` + (parts.length ? ' · ' + parts.join(' · ') : '');
    });
    // 新增一个包装规格；列表为空时先补一个最小包装
    function addPackage() {
      const list = productForm.packages;
      if (!list.length) {
        list.push({ name: '', factor: 1, barcode: '', salePrice: '', isBase: true });
        return;
      }
      list.push({ name: '', factor: '', barcode: '', salePrice: '', isBase: false });
    }
    // 删掉一个包装规格，最小包装不允许删
    function removePackage(idx) {
      const p = productForm.packages[idx];
      if (!p || p.isBase) return;
      productForm.packages.splice(idx, 1);
    }
    // 把某个包装设为最小包装（换算系数固定为 1）
    function setBasePackage(idx) {
      productForm.packages.forEach((p, i) => {
        p.isBase = i === idx;
        if (i === idx) p.factor = 1;
        else if (!(Number(p.factor) > 1)) p.factor = 2;
      });
    }
    // 保证至少有一个最小包装，缺了按默认名补上
    function ensureBasePackage(fallbackName) {
      if (!productForm.packages.length) {
        productForm.packages = [{
          name: fallbackName || '个', factor: 1, barcode: productForm.barcode || '', salePrice: '', isBase: true,
        }];
      }
    }
    // 校验包装：必须有最小包装、名称不重复、换算系数为正
    function validateProductPackages() {
      const list = productForm.packages || [];
      if (!list.length) { showToast('请先添加最小包装', 'error'); return false; }
      const names = new Set();
      let baseCount = 0;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        const name = String(p.name || '').trim();
        if (!name) { showToast('第 ' + (i + 1) + ' 行包装没有填名称', 'error'); return false; }
        if (names.has(name)) { showToast('包装名称「' + name + '」重复', 'error'); return false; }
        names.add(name);
        if (p.isBase) {
          baseCount++;
          if (Number(p.factor) !== 1) { showToast('最小包装的换算系数必须是 1', 'error'); return false; }
        } else if (!(Number(p.factor) > 1)) {
          showToast('包装「' + name + '」的换算系数要大于 1', 'error');
          return false;
        }
      }
      if (baseCount !== 1) { showToast('必须且只能有一条标记为最小包装', 'error'); return false; }
      return true;
    }

    // ---------- 商品档案：一品多码（副条码） ----------
    function normalizeBarcodeRows(list) {
      return (list || []).map((b) => ({ barcode: b.barcode || '', remark: b.remark || '' }));
    }
    // 加一行附加条码
    function addBarcode() {
      if (!Array.isArray(productForm.barcodes)) productForm.barcodes = [];
      productForm.barcodes.push({ barcode: '', remark: '' });
    }
    // 删掉一行附加条码
    function removeBarcode(i) {
      productForm.barcodes.splice(i, 1);
    }
    const barcodeSummary = computed(() => {
      const rows = (productForm.barcodes || []).filter((b) => String(b.barcode || '').trim());
      if (!rows.length) return '未录副条码，只认主条码';
      return '已录 ' + rows.length + ' 个副条码，扫码都会认到这个商品';
    });
    // 校验条码：不能和主条码重复，附加条码之间也不能重复
    function validateProductBarcodes() {
      const rows = productForm.barcodes || [];
      const main = String(productForm.barcode || '').trim();
      const seen = new Set();
      for (let i = 0; i < rows.length; i++) {
        const code = String(rows[i].barcode || '').trim();
        if (!code) continue;
        if (main && code === main) { showToast('第 ' + (i + 1) + ' 行副条码和主条码一样，直接删掉这一行就行', 'error'); return false; }
        if (seen.has(code)) { showToast('副条码 ' + code + ' 重复了', 'error'); return false; }
        seen.add(code);
      }
      return true;
    }
    // 整理附加条码：去空格、丢弃空行
    const cleanBarcodes = () => (productForm.barcodes || [])
      .map((b) => ({ barcode: String(b.barcode || '').trim(), remark: String(b.remark || '').trim() }))
      .filter((b) => !!b.barcode);

    // ---------- 商品档案：单位/类别/品牌/供应商 输入匹配与选择 ----------
    const LOOKUP_TEXT_KEYS = { unit: 'unitText', category: 'categoryText', brand: 'brandText', supplier: 'supplierText' };
    const LOOKUP_ID_KEYS = { unit: 'unitId', category: 'categoryId', brand: 'brandId', supplier: 'supplierId' };
    const LOOKUP_ENDPOINTS = {
      unit: '/product-units', category: '/product-categories', brand: '/brands', supplier: '/suppliers',
    };

    const LOOKUP_CONFIG = {
      unit: {
        title: '包装单位', addTitle: '新增包装单位',
        filters: [{ key: 'code', label: '单位编码' }, { key: 'name', label: '单位名称' }],
        columns: [{ key: 'id', label: '单位编码' }, { key: 'name', label: '单位名称' }],
      },
      category: {
        title: '商品类别', addTitle: '新增商品类别',
        filters: [{ key: 'code', label: '类别编码' }, { key: 'name', label: '类别名称' }],
        columns: [{ key: 'code', label: '类别编码' }, { key: 'path', label: '类别名称' }, { key: 'level', label: '级数' }],
      },
      brand: {
        title: '商品品牌', addTitle: '新增品牌',
        filters: [{ key: 'code', label: '品牌编码' }, { key: 'name', label: '品牌名称' }],
        columns: [{ key: 'code', label: '品牌编码' }, { key: 'name', label: '品牌名称' }, { key: 'productCount', label: '商品数' }],
      },
      supplier: {
        title: '主供应商', addTitle: '新增供应商',
        filters: [
          { key: 'code', label: '供应商编码' }, { key: 'name', label: '供应商名称' },
          { key: 'region', label: '供应商区域' }, { key: 'mnemonic', label: '供应商助记码' },
        ],
        columns: [
          { key: 'code', label: '供应商编码' }, { key: 'name', label: '供应商名称' },
          { key: 'region', label: '供应商区域' }, { key: 'mnemonic', label: '供应商助记码' },
        ],
      },
    };

    const lookupActive = ref('');
    const lookupModal = ref(false);
    const lookupType = ref('supplier');
    const lookupFilters = reactive({ code: '', name: '', region: '', mnemonic: '' });
    const lookupField = ref(''); const lookupKeyword = ref('');
    const lookupPage = ref(1); const lookupSize = ref(50);
    const lookupSelectedId = ref(null);
    const lookupQuickModal = ref(false);
    const lookupQuickForm = reactive({ name: '', code: '', region: '', mnemonic: '', contact: '', phone: '', parentId: 0 });
    const lookupConfig = computed(() => LOOKUP_CONFIG[lookupType.value] || LOOKUP_CONFIG.supplier);

    // 取某一类档案的候选数据源（单位/类别/品牌/供应商）
    function lookupSource(type) {
      if (type === 'unit') return unitsAll.value || [];
      if (type === 'category') return categoryOptions.value || [];
      if (type === 'brand') return brandsAll.value || [];
      if (type === 'supplier') return suppliersAll.value || [];
      return [];
    }
    // 取档案输入框里的原始文本
    function lookupTextValue(type) { return String(productForm[LOOKUP_TEXT_KEYS[type]] || '').trim(); }
    // 去掉「[编码]」前缀后的纯名称
    function lookupPlainName(type) {
      let text = lookupTextValue(type);
      const lb = text.indexOf('[');
      const rb = text.indexOf(']');
      if (lb === 0 && rb > lb) text = text.slice(rb + 1).trim();
      const fullLeft = text.indexOf('（');
      const fullRight = text.lastIndexOf('）');
      if (fullLeft > 0 && fullRight > fullLeft) text = text.slice(0, fullLeft).trim();
      const halfLeft = text.indexOf('(');
      const halfRight = text.lastIndexOf(')');
      if (halfLeft > 0 && halfRight > halfLeft) text = text.slice(0, halfLeft).trim();
      return text.trim();
    }
    // 一个档案行能用来匹配的全部文本（id、编码、名称、拼音）
    function lookupSearchValues(type, row) {
      let values;
      if (type === 'unit') values = [row.id, row.name];
      else if (type === 'category') values = [row.id, row.code, row.name, row.path];
      else if (type === 'brand') values = [row.id, row.code, row.name];
      else values = [row.id, row.code, row.name, row.region, row.mnemonic, row.contact, row.phone];
      // 编辑回填使用的是带编码的展示文本（如 [011] 饮料 / 供应商（SUP002）），
      // 必须把展示文本也纳入匹配字段，否则会被误判为不存在。
      const label = lookupLabel(type, row);
      return label ? [...values, label] : values;
    }
    // 档案行 → 输入框展示文本（类别带完整路径）
    function lookupLabel(type, row) {
      if (!row) return '';
      if (type === 'category') return row.code ? `[${row.code}] ${row.path || row.name}` : (row.path || row.name);
      if (type === 'brand') return row.code ? `[${row.code}] ${row.name}` : row.name;
      if (type === 'supplier') return row.code ? `${row.name}（${row.code}）` : row.name;
      return row.name;
    }
    // 下拉建议的显示文本，与输入框格式保持一致
    function suggestionLabel(type, row) { return lookupLabel(type, row); }
    // 按输入文本精确匹配到一条档案，匹配不上返回 null
    function lookupExact(type) {
      const text = lookupTextValue(type).toLowerCase();
      if (!text) return null;
      return lookupSource(type).find((r) => lookupSearchValues(type, r).some((v) => String(v ?? '').toLowerCase() === text)) || null;
    }
    // 按输入文本给模糊建议（最多若干条）
    function lookupSuggestions(type) {
      const text = lookupTextValue(type).toLowerCase();
      if (!text) return [];
      return lookupSource(type)
        .filter((r) => lookupSearchValues(type, r).some((v) => String(v ?? '').toLowerCase().includes(text)))
        .slice(0, 8);
    }
    // 输入了文本却匹配不上任何档案（表单里标红提示用）
    function lookupMissing(type) {
      return !!lookupTextValue(type) && !lookupExact(type) && !lookupSuggestions(type).length;
    }
    // 档案输入框边输边找：精确命中就直接选中
    function onLookupInput(type) {
      lookupActive.value = type;
      const hit = lookupExact(type);
      if (hit) {
        productForm[LOOKUP_ID_KEYS[type]] = hit.id;
        productForm[LOOKUP_TEXT_KEYS[type]] = lookupLabel(type, hit);
      } else {
        productForm[LOOKUP_ID_KEYS[type]] = '';
      }
    }
    // 档案框失焦：精确命中就落 id，匹配不上给提示
    function onLookupBlur(type) {
      setTimeout(() => { if (lookupActive.value === type) lookupActive.value = ''; }, 180);
      const text = lookupTextValue(type);
      if (text && !lookupExact(type) && !lookupSuggestions(type).length) {
        showToast('未找到对应档案，可点击 + 新增', 'error');
      }
    }
    // 选中一条档案，同时写 id 与展示文本
    function chooseLookup(type, row) {
      if (!row) return;
      productForm[LOOKUP_ID_KEYS[type]] = row.id;
      productForm[LOOKUP_TEXT_KEYS[type]] = lookupLabel(type, row);
      lookupSelectedId.value = row.id;
      lookupActive.value = '';
      lookupModal.value = false;
    }
    // 按 id 反向补齐单位/类别/品牌/供应商的展示文本
    function syncProductLookupTexts() {
      [['unit', 'unitId', 'unitText'], ['category', 'categoryId', 'categoryText'],
        ['brand', 'brandId', 'brandText'], ['supplier', 'supplierId', 'supplierText']].forEach(([type, idKey, textKey]) => {
        const id = productForm[idKey];
        if (!id) { productForm[textKey] = ''; return; }
        const row = lookupSource(type).find((r) => Number(r.id) === Number(id));
        if (row) productForm[textKey] = lookupLabel(type, row);
      });
    }
    // 打开档案选择器：默认展示全部，不按输入框文本预筛
    function openLookup(type) {
      lookupType.value = type;
      // 编辑时打开选择器默认展示全部档案，不按当前输入框文本预筛选
      Object.keys(lookupFilters).forEach((k) => { lookupFilters[k] = ''; });
      lookupField.value = ''; lookupKeyword.value = '';
      lookupPage.value = 1; lookupSelectedId.value = null;
      lookupModal.value = true;
    }
    // 档案选择器查询：改条件后回到第 1 页
    function applyLookupSearch() { lookupPage.value = 1; }
    // 重置档案选择器的筛选条件
    function resetLookupSearch() {
      Object.keys(lookupFilters).forEach((k) => { lookupFilters[k] = ''; });
      lookupField.value = ''; lookupKeyword.value = ''; lookupPage.value = 1;
    }
    const lookupRows = computed(() => {
      const type = lookupType.value;
      const f = lookupFilters;
      const text = (v) => String(v ?? '').toLowerCase();
      const kw = lookupKeyword.value.trim();
      const field = lookupField.value;
      return lookupSource(type).filter((r) => {
        if (f.code && !lookupSearchValues(type, r).some((v) => text(v).includes(text(f.code)))) return false;
        if (f.name && !lookupSearchValues(type, r).some((v) => text(v).includes(text(f.name)))) return false;
        if (f.region && !text(r.region).includes(text(f.region))) return false;
        if (f.mnemonic && !text(r.mnemonic).includes(text(f.mnemonic))) return false;
        // 「查找资料」下拉检索：按选定字段（或全部字段）匹配，名称/编码均可
        if (kw) {
          const all = lookupSearchValues(type, r);
          let pool;
          if (!field || field === 'all') pool = all;
          else if (field === 'code') pool = [r.code, r.id, ...all]; // 单位无 code，用 id 兜底
          else if (field === 'name') pool = [r.name, r.path, lookupLabel(type, r), ...all];
          else pool = [r[field], ...all];
          if (!pool.some((v) => text(v).includes(text(kw)))) return false;
        }
        return true;
      });
    });
    const lookupTotalPages = computed(() => Math.max(1, Math.ceil(lookupRows.value.length / Number(lookupSize.value || 50))));
    const lookupSafePage = computed(() => Math.min(Math.max(1, Number(lookupPage.value) || 1), lookupTotalPages.value));
    const lookupPagedRows = computed(() => {
      const size = Number(lookupSize.value || 50);
      const start = (lookupSafePage.value - 1) * size;
      return lookupRows.value.slice(start, start + size);
    });
    watch([lookupKeyword, lookupField], () => { lookupPage.value = 1; });
    watch(lookupFilters, () => { lookupPage.value = 1; }, { deep: true });
    // 确认选择器里选中的档案并回填表单
    function confirmLookup(row) {
      const target = row || lookupRows.value.find((r) => r.id === lookupSelectedId.value);
      if (!target) { showToast('请先选择一条记录', 'error'); return; }
      chooseLookup(lookupType.value, target);
    }
    // 打开档案快速新增（把已输入的名称带过去）
    function openQuickAdd(type) {
      lookupType.value = type;
      const text = lookupPlainName(type);
      Object.assign(lookupQuickForm, {
        name: text, code: '', region: '', mnemonic: '', contact: '', phone: '', parentId: 0,
      });
      lookupQuickModal.value = true;
    }
    // 快速新增成功后重取该类档案的下拉数据
    async function reloadLookupOptions(type) {
      if (type === 'unit') unitsAll.value = await request('/product-units');
      else if (type === 'category') categoryOptions.value = await request('/product-categories/options');
      else if (type === 'brand') brandsAll.value = await request('/brands');
      else if (type === 'supplier') suppliersAll.value = await request('/suppliers');
    }
    // 提交档案快速新增：名称必填，成功后自动选中新档案
    async function submitLookupQuickAdd() {
      try {
        const name = String(lookupQuickForm.name || '').trim();
        if (!name) { showToast('名称不能为空', 'error'); return; }
        const type = lookupType.value;
        let body = { name };
        if (type === 'category') body = { name, parentId: Number(lookupQuickForm.parentId || 0), sort: 0 };
        if (type === 'supplier') {
          body = {
            name, code: lookupQuickForm.code, region: lookupQuickForm.region,
            mnemonic: lookupQuickForm.mnemonic, contact: lookupQuickForm.contact,
            phone: lookupQuickForm.phone, settlementType: 1,
          };
        }
        const saved = await request(LOOKUP_ENDPOINTS[type], { method: 'POST', body: JSON.stringify(body) });
        await reloadLookupOptions(type);
        const row = lookupSource(type).find((r) => Number(r.id) === Number(saved.id));
        lookupQuickModal.value = false;
        if (row) chooseLookup(type, row);
        showToast(lookupConfig.value.addTitle.replace('新增', '') + '已新增');
      } catch (e) { showToast(e.message, 'error'); }
    }

    // 国际条码：生鲜给 5 位码，普通商品给随机合法 EAN-13；保存时为空服务端也会兜底生成
    async function genProductBarcode() {
      const fresh = Number(productForm.priceType) === 2 || Number(productForm.priceType) === 3 || !!productForm.attrFresh;
      try {
        const code = await request('/products/gen-barcode?fresh=' + (fresh ? 1 : 0));
        const val = typeof code === 'string' ? code : ((code && (code.barcode || code.code)) || '');
        if (!val) { showToast('条码生成失败，请重试', 'error'); return; }
        productForm.barcode = val;
        if (fresh) autoFreshBarcode = val;
        showToast('已生成条码 ' + val);
      } catch (e) {
        showToast('条码生成失败，请重试', 'error');
      }
    }

    // 生鲜商品没条码时自动取一个可用条码
    async function ensureFreshBarcode() {
      if (freshBarcodeLoading || !productForm.attrFresh || productForm.barcode) return;
      freshBarcodeLoading = true;
      try {
        const code = await request('/products/next-fresh-barcode');
        productForm.barcode = code;
        autoFreshBarcode = code;
      } catch (e) {
        // 条码预览失败不影响手工录入，保存时服务端仍会自动生成
      } finally {
        freshBarcodeLoading = false;
      }
    }
    watch(() => productForm.priceType, (v) => {
      if (v === 2 || v === 3) {
        productForm.attrFresh = true;
        autoFreshBarcode = '';
        ensureFreshBarcode();
      } else {
        if (autoFreshBarcode && productForm.barcode === autoFreshBarcode) productForm.barcode = '';
        autoFreshBarcode = '';
        productForm.attrFresh = false;
      }
    });
    watch(() => productForm.attrFresh, (v) => { if (v) ensureFreshBarcode(); });

    // 编辑商品时补拉包装规格
    async function loadPackagesForEdit(id) {
      try {
        const d = await request('/products/' + id);
        productForm.packages = normalizePkgRows(d.packages);
        productForm.barcodes = normalizeBarcodeRows(d.barcodes);
      } catch (e) {
        productForm.packages = [];
        productForm.barcodes = [];
      }
      ensureBasePackage(productForm.unitText || '个');
      loadProductScopes(id);
    }

    // ── 生鲜分级（等级商品）────────────────────────────────────
    // 等级不建库存、不进采购：只是「另一个条码 + 另一个价格」，库存与成本永远记在主商品上
    const productGrades = ref([]);
    function addGrade() {
      productGrades.value.push({ name: '', barcode: '', salePrice: null });
    }
    // 删掉一行商品等级
    function removeGrade(i) {
      productGrades.value.splice(i, 1);
    }
    // 编辑商品时补拉等级商品价格
    async function loadGradesForEdit(id) {
      productGrades.value = [];
      try {
        const d = await request('/products/' + id + '/grades');
        productGrades.value = (d || []).map((g) => ({
          name: g.name, barcode: g.barcode, salePrice: Number(g.salePrice ?? 0),
        }));
      } catch (e) {
        productGrades.value = [];
      }
    }
    // 保存商品等级：必须先存过商品档案才有 id
    async function saveProductGrades() {
      if (!productEditing.value) return showToast('先保存商品档案', 'warning');
      const list = productGrades.value.map((g) => ({
        name: String(g.name || '').trim(),
        barcode: String(g.barcode || '').trim(),
        salePrice: Number(g.salePrice ?? 0),
      }));
      for (const g of list) {
        if (!g.name) return showToast('等级名称不能为空', 'warning');
        if (!g.barcode) return showToast('等级条码不能为空', 'warning');
      }
      try {
        const d = await request('/products/' + productForm.id + '/grades', { method: 'PUT', body: JSON.stringify({ grades: list }) });
        productGrades.value = (d || []).map((g) => ({ name: g.name, barcode: g.barcode, salePrice: Number(g.salePrice ?? 0) }));
        showToast('等级已保存');
        loadProducts();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // ── 门店价格（只读，数据来自调价单）────────────────────────
    const productStorePrice = ref(null);
    const storePriceLoading = ref(false);
    const storePriceError = ref('');
    // 加载该商品在各部门店的专属价
    async function loadProductStorePrices(id) {
      if (!id) { productStorePrice.value = null; storePriceError.value = ''; return; }
      storePriceLoading.value = true;
      storePriceError.value = '';
      productStorePrice.value = null;
      try {
        productStorePrice.value = await request('/products/' + id + '/store-prices');
      } catch (e) {
        productStorePrice.value = null;
        storePriceError.value = e.message || '加载失败';
        showToast(storePriceError.value, 'error');
      }
      storePriceLoading.value = false;
    }
    // ── 门店供应商（入库自动记录 + 可手工指定）──────────────────
    const productStoreSupplier = ref(null);
    const storeSupplierLoading = ref(false);
    const storeSupplierError = ref('');
    const storeSupplierSaving = ref(0);
    const storeSupplierOptions = ref([]);   // 总部账号可见全部供应商（含各门店专属）
    // 取某商品的门店供应商配置（总部可见全部门店专属供应商）
    async function loadProductStoreSuppliers(id) {
      if (!id) { productStoreSupplier.value = null; storeSupplierError.value = ''; return; }
      storeSupplierLoading.value = true;
      storeSupplierError.value = '';
      productStoreSupplier.value = null;
      try {
        const [data] = await Promise.all([
          request('/products/' + id + '/store-suppliers'),
          storeSupplierOptions.value.length ? Promise.resolve(null) : request('/suppliers/page?page=1&size=500')
            .then((d) => { storeSupplierOptions.value = d.records || []; }).catch(() => null),
        ]);
        productStoreSupplier.value = data;
      } catch (e) {
        productStoreSupplier.value = null;
        storeSupplierError.value = e.message || '加载失败';
        showToast(storeSupplierError.value, 'error');
      }
      storeSupplierLoading.value = false;
    }
    /** 某门店可选的供应商：总部供应商全门店可用 + 该门店专属供应商 */
    function storeSupplierChoices(storeId) {
      const list = storeSupplierOptions.value || [];
      return {
        hq: list.filter((s) => !Number(s.storeId || 0)),
        own: list.filter((s) => Number(s.storeId || 0) === Number(storeId)),
      };
    }
    // 保存某门店对该商品的指定供应商
    async function saveStoreSupplier(row, value) {
      if (!productForm.id) return;
      const sid = Number(value || 0);
      storeSupplierSaving.value = row.storeId;
      try {
        productStoreSupplier.value = await request(
          '/products/' + productForm.id + '/store-suppliers/' + row.storeId,
          { method: 'PUT', body: JSON.stringify({ supplierId: sid }) },
        );
        showToast(sid ? `${row.storeName} 的供应商已指定` : `${row.storeName} 已恢复跟随总部供应商`);
      } catch (e) { showToast(e.message, 'error'); }
      storeSupplierSaving.value = 0;
    }
    // 切商品编辑页签，按页签懒加载门店价/门店供应商
    function switchProductTab(i) {
      productTab.value = i;
      if (i === 5 && productForm.id) loadProductStorePrices(productForm.id);
      if (i === 6 && productForm.id) loadProductStoreSuppliers(productForm.id);
      if (i === 7) loadProductScopes(productForm.id);
    }

