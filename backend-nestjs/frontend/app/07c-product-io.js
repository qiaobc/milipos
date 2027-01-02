/* ===== 拆分片段：07c-product-io.js =====
   本段：通用导入导出（商品/会员/供应商等模板下载与批量导入）+ 商品表单回填 fillProductForm
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ==================== 通用导入导出 ====================
    const ioOpen = ref(false);
    const ioType = ref('');
    const ioTitle = ref('');
    const ioFileName = ref('');
    const ioContent = ref('');
    const ioCheck = ref(null);
    const ioResult = ref(null);
    const ioBusy = ref(false);
    const ioFields = ref([]);
    const ioShowFields = ref(false);
    let ioTypesCache = null;

    // 取可导入导出的数据类型清单（只取一次并缓存）
    async function fetchIoTypes() {
      if (!ioTypesCache) ioTypesCache = await request('/data-io/types');
      return ioTypesCache;
    }
    // 打开导入导出弹窗，按类型取说明与字段
    async function openIo(type) {
      try {
        const types = await fetchIoTypes();
        const t = types.find(x => x.key === type);
        if (!t) { showToast('该模块暂不支持导入导出', 'error'); return; }
        ioType.value = type; ioTitle.value = t.name; ioFields.value = t.fields || [];
        ioFileName.value = ''; ioContent.value = ''; ioCheck.value = null; ioResult.value = null;
        ioShowFields.value = false; ioBusy.value = false;
        ioOpen.value = true;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 关闭导入导出弹窗
    function closeIo() { ioOpen.value = false; }

    // 导出时把页面当前筛选条件带上，做到「看到什么就导什么」
    function ioFilterQuery(type) {
      const q = new URLSearchParams();
      if (type === 'products') {
        Object.keys(pf).forEach(k => { if (pf[k] !== '' && pf[k] != null) q.set(k, pf[k]); });
        if (sideSelected.type === 'category' && sideSelected.id) q.set('categoryId', sideSelected.id);
        if (sideSelected.type === 'brand' && sideSelected.id) q.set('brandId', sideSelected.id);
        if (sideSelected.type === 'supplier' && sideSelected.id) q.set('supplierId', sideSelected.id);
      } else {
        const map = {
          categories: categoryKeyword, brands: brandKeyword, units: unitKeyword,
          members: memberKeyword, suppliers: supplierKeyword, wholesale: wlCustKeyword,
          warehouses: warehouseKeyword, users: userKeyword, stores: storeKeyword,
        };
        const kw = map[type];
        if (kw && kw.value) q.set('keyword', kw.value);
      }
      return q.toString();
    }
    // 带令牌下载文件流并落成文件；顺带带上当前门店
    async function downloadBlob(path, fallbackName) {
      const headers = { Authorization: 'Bearer ' + token.value };
      if (currentStoreId.value) headers['X-Store-Id'] = String(currentStoreId.value);
      const res = await fetch(API + path, { headers });
      if (!res.ok) throw new Error('下载失败（HTTP ' + res.status + '）');
      const blob = await res.blob();
      let name = fallbackName;
      const cd = res.headers.get('Content-Disposition') || '';
      const m = /filename\*=UTF-8''([^;]+)/i.exec(cd);
      if (m) { try { name = decodeURIComponent(m[1]); } catch (e) { /* 保持默认名 */ } }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return blob.size;
    }
    // 按类型导出数据，带上页面当前筛选条件（看到什么导什么）
    async function exportIo(type) {
      try {
        const qs = ioFilterQuery(type);
        const path = '/data-io/' + type + '/export' + (qs ? '?' + qs : '');
        await downloadBlob(path, type + '.csv');
        showToast('已导出，可用 Excel 打开');
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 下载当前类型的导入模板 CSV
    async function downloadIoTemplate() {
      try { await downloadBlob('/data-io/' + ioType.value + '/template', ioType.value + '-模板.csv'); showToast('模板已下载'); }
      catch (e) { showToast(e.message, 'error'); }
    }
    // 选择导入文件后读成文本：限 18MB，太大要求拆分
    function onIoFileChange(e) {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      if (f.size > 18 * 1024 * 1024) { showToast('文件过大，请拆分后导入', 'error'); return; }
      ioFileName.value = f.name; ioCheck.value = null; ioResult.value = null;
      const reader = new FileReader();
      reader.onload = () => {
        let text = String(reader.result || '');
        if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
        ioContent.value = text;
        runIoCheck();
      };
      reader.readAsText(f, 'UTF-8');
    }
    // 先跑导入预检查，把行级错误列出来，不落库
    async function runIoCheck() {
      if (!ioContent.value) return;
      ioBusy.value = true;
      try {
        ioCheck.value = await request('/data-io/' + ioType.value + '/check', {
          method: 'POST', body: JSON.stringify({ content: ioContent.value }),
        });
        ioResult.value = null;
      } catch (e) { ioCheck.value = null; showToast(e.message, 'error'); }
      finally { ioBusy.value = false; }
    }
    const IO_REFRESH = {
      products: () => { loadProducts(1); loadArchiveOptions(); },
      categories: () => { loadCategoryTree(); loadArchiveOptions(); },
      brands: () => { loadBrands(); loadArchiveOptions(); },
      units: () => { loadUnits(); loadArchiveOptions(); },
      suppliers: () => { loadSuppliers(); loadArchiveOptions(); },
      members: () => loadMembers(),
      wholesale: () => reloadWlCustomers(),
      warehouses: () => loadWarehouses(1),
      stores: () => loadStores(1),
      users: () => loadUsers(1),
    };
    // 正式导入：预检查有错会被后端拒绝，成功后刷新列表
    async function submitIo() {
      if (!ioContent.value) { showToast('请先选择要导入的 CSV 文件', 'error'); return; }
      ioBusy.value = true;
      try {
        const r = await request('/data-io/' + ioType.value + '/import', {
          method: 'POST', body: JSON.stringify({ content: ioContent.value }),
        });
        ioResult.value = r;
        if (ioCheck.value) ioCheck.value = null;
        ioContent.value = '';
        const done = (r.created || 0) + (r.updated || 0);
        if (done > 0) showToast('导入完成：新增 ' + (r.created || 0) + ' 条，更新 ' + (r.updated || 0) + ' 条');
        else if (r.failed) showToast('没有数据被导入，请检查错误行', 'error');
        if (IO_REFRESH[ioType.value]) IO_REFRESH[ioType.value]();
      } catch (e) { showToast(e.message, 'error'); }
      finally { ioBusy.value = false; }
    }

    // 预加载商品表单要用的档案下拉（类别/品牌/单位/供应商）
    async function loadArchiveOptions() {
      try {
        const [c, b, u, s] = await Promise.all([
          request('/product-categories/options'), request('/brands'),
          request('/product-units'), request('/suppliers'),
        ]);
        categoryOptions.value = c; brandsAll.value = b; unitsAll.value = u; suppliersAll.value = s;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 按侧栏页签取数据（类别树、品牌、单位、供应商、门店等）
    async function loadSideData() {
      try {
        if (sideTab.value === 'category') {
          const q = new URLSearchParams();
          if (sideKeyword.value) q.set('keyword', sideKeyword.value);
          const tree = await request('/product-categories/tree?' + q);
          Object.keys(categoryExpanded).forEach((k) => delete categoryExpanded[k]);
          if (sideKeyword.value) expandCategoryTree(tree);
          sideCategoryTree.value = tree;
        } else {
          const list = sideTab.value === 'brand' ? brandsAll.value : suppliersAll.value;
          const kw = sideKeyword.value.trim().toLowerCase();
          sidePlainList.value = kw ? list.filter(x => x.name.toLowerCase().includes(kw)) : list;
        }
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 把树拍平成数组（父在前子在后）
    function flattenTree(nodes, out) {
      out = out || [];
      (nodes || []).forEach(n => { out.push(n); flattenTree(n.children, out); });
      return out;
    }
    // 切侧栏页签：清掉选中项与关键词，重取数据
    function onSideTabChange() {
      sideSelected.type = ''; sideSelected.id = 0;
      sideKeyword.value = '';
      loadSideData(); loadProducts(1);
    }
    // 点侧栏某一项做筛选，再点同一项取消筛选
    function selectSide(type, id) {
      if (sideSelected.type === type && sideSelected.id === id) { sideSelected.type = ''; sideSelected.id = 0; }
      else { sideSelected.type = type; sideSelected.id = id; }
      loadProducts(1);
    }

    const productModal = ref(false); const productEditing = ref(false);
    const productTabs = ['基本信息', '一品多码', '一品多包装', '扩展信息', '等级商品', '门店价格', '门店供应商', '所属经营模板', '商品图片', '兑奖设置'];
    const productTab = ref(0);
    const productNavIndex = ref(0);
    // 新建商品的空表单（含包装、条码、价格档位等默认结构）
    const emptyProductForm = () => ({
      id: null, sku: '', name: '', shortName: '', englishName: '', tags: '', mnemonic: '',
      categoryId: '', brandId: '', supplierId: '', unitId: '', spec: '', barcode: '', pickingGroup: '', origin: '',
      unitText: '', categoryText: '', brandText: '', supplierText: '',
      salePrice: 0, costPrice: 0, memberPrice: '', memberPrice1: '', memberPrice2: '', memberPrice3: '',
      minSalePrice: '', wholesalePrice: '', deliveryPrice: '', pricingMargin: 0, wholesaleMargin: 0, deliveryMargin: 0,
      purchaseFactor: 1, deliveryFactor: 1, wholesaleFactor: 1,
      jointDeduct: 0, jointPromoDeduct: 0,
      businessType: 1, priceType: 1, status: 1, displayFlag: 1, pointsFlag: 1,
      stockManage: false, gradeFlag: false, frontPricing: false, packageBox: false, hiddenFlag: false,
      bulkFlag: false, fixedSupplier: false, processingGoods: false,
      isPresale: false, isWeigh: false, attrFresh: false, attrDaily: false, attrHot: false,
      purchaseTaxRate: 0.12, salesTaxRate: 0.10, enableExpiry: false, shelfLifeDays: 30, expiryAlertDays: 5, dailyDelivery: false,
      allowPoints: true, pointsPerItem: '', taxCode: '', allowGift: true, commissionMode: 1,
      allowManualDiscount: 0, allowMemberDiscount: 1, commissionAmount: '', allowManualBargain: 1,
      commissionRatio: '', allowReturn: 1, printLabel: 0, allowSale: 1, allowChangePrice: 1,
      allowDecimalQty: false,
      // 1.46.0：单商品按批次管理（全局口径为移动加权时才生效）
      batchManage: false,
      ingredients: '', remark1: '', remark2: '', remark3: '', createdAt: '', updatedAt: '',
      // 1.48.0：维护记录里的「创建人 / 最后修改人」，后端详情 JOIN sys_user 带出的真实姓名
      createdByName: '', updatedByName: '',
      // 1.38.6：库存预警阈值（安全库存 / 库存上限），超储、断货两张异常报表读这两个值；
      // 0 表示不启用，保存在本店默认仓库的库存记录上
      safetyStock: 0, maxStock: 0,
      // 阈值所属门店名（总部跨店视角才有值，弹窗里点明「改的是哪家店」）
      stockLimitStoreName: '',
      image: '',
      packages: [],
      // 一品多码：主条码之外的副条码（旧包装码/供应商条码/外箱码）
      barcodes: [],
      // 兑奖商品（方案 v1.2）：isPrize 勾了才算兑奖；prizeRule 只推 bogo/plusbuy/amount
      isPrize: false, prizeRule: '', prizeParam: 0, prizeKeepCap: false,
      prizeSupplierId: '', prizeNote: '', prizeDailyLimit: 0,
      // 自定义字段值（1.31）：{ 字段编码: 值 }，跟着商品一起提交，后端存 product.ext_json
      ext: {},
    });
    const productForm = reactive(emptyProductForm());
    // 兑奖设置标签按需出现：只有勾了「兑奖商品」的商品才显示（同等级商品一样按属性控制）
    const productTabList = computed(() => productTabs
      .map((name, i) => ({ i, name }))
      .filter((t) => t.i !== 9 || !!productForm.isPrize));
    // 兑奖标签页「当前规则预览」：一句话说清收银台会怎么算，老板不用猜
    const prizePreview = computed(() => {
      if (!productForm.isPrize) return '未启用兑奖';
      const p = Number(productForm.prizeParam || 0);
      const cap = productForm.prizeKeepCap ? ' · 需上交瓶盖' : '';
      if (productForm.prizeRule === 'bogo') return '免费兑换：0 元出库' + cap;
      if (productForm.prizeRule === 'plusbuy') return `加价兑换：顾客付 ¥${p.toFixed(2)}` + cap;
      if (productForm.prizeRule === 'amount') return `固定兑价：¥${p.toFixed(2)} 一瓶` + cap;
      if (productForm.prizeRule === 'halfbuy') return '第二瓶半价' + cap;
      if (productForm.prizeRule === 'add') return `原价 + ¥${p.toFixed(2)}` + cap;
      return '未选兑奖方式（收银台按 0 元处理）' + cap;
    });
    // 允许小数销售与商品属性同步：生鲜 / 称重 / 计件自动勾上并锁定，普通标品由用户勾选（默认关）
    watch(() => [productForm.priceType, productForm.attrFresh, productForm.isWeigh], () => {
      if (productForm.attrFresh || Number(productForm.priceType) !== 1 || productForm.isWeigh) {
        productForm.allowDecimalQty = true;
      }
    });
    let freshBarcodeLoading = false;
    let autoFreshBarcode = '';
    // ---------- 商品图片：一个商品只留一张，选图后居中裁成 800×800 方图再上传 ----------
    const productImageUploading = ref(false);
    function onProductImage(ev) {
      const input = ev && ev.target;
      const file = input && input.files && input.files[0];
      if (input) input.value = '';
      if (!file) return;
      if (!/^image\//.test(file.type)) { showToast('请选择图片文件', 'error'); return; }
      if (file.size > 8 * 1024 * 1024) { showToast('原图太大，请选 8MB 以内的图片', 'error'); return; }
      if (!can('product:edit')) { showToast('没有商品编辑权限，不能改图片', 'error'); return; }
      const reader = new FileReader();
      reader.onerror = () => showToast('文件读取失败，请重试', 'error');
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => showToast('图片读取失败，换一张试试', 'error');
        img.onload = async () => {
          try {
            const side = 800;
            const cv = document.createElement('canvas');
            cv.width = side; cv.height = side;
            const ctx = cv.getContext('2d');
            // 先铺白底，PNG 透明区域在收银台不会变黑
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, side, side);
            const sw = img.naturalWidth || img.width;
            const sh = img.naturalHeight || img.height;
            const edge = Math.min(sw, sh);
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, (sw - edge) / 2, (sh - edge) / 2, edge, edge, 0, 0, side, side);
            const dataUrl = cv.toDataURL('image/jpeg', 0.86);
            productImageUploading.value = true;
            const res = await request('/upload/product-image', { method: 'POST', body: JSON.stringify({ dataUrl }) });
            if (res && res.url) { productForm.image = res.url; showToast('图片已裁成 800×800 并上传'); }
            else showToast('上传失败，请重试', 'error');
          } catch (e) {
            showToast('图片处理失败：' + ((e && e.message) || '未知错误'), 'error');
          } finally { productImageUploading.value = false; }
        };
        img.src = String(reader.result || '');
      };
      reader.readAsDataURL(file);
    }
    // 把后端商品数据回填到编辑表单（含包装、条码、档案显示文本）
    function fillProductForm(row) {
      Object.assign(productForm, emptyProductForm());
      if (!row) return;
      const map = {
        id: 'id', sku: 'sku', name: 'name', shortName: 'shortName', englishName: 'englishName',
        tags: 'tags', mnemonic: 'mnemonic', categoryId: 'categoryId', brandId: 'brandId',
        supplierId: 'supplierId', unitId: 'unitId', spec: 'spec', barcode: 'barcode',
        pickingGroup: 'pickingGroup', origin: 'origin', salePrice: 'salePrice', costPrice: 'costPrice',
        memberPrice: 'memberPrice', memberPrice1: 'memberPrice1', memberPrice2: 'memberPrice2', memberPrice3: 'memberPrice3',
        minSalePrice: 'minSalePrice', wholesalePrice: 'wholesalePrice', deliveryPrice: 'deliveryPrice',
        purchaseFactor: 'purchaseFactor', deliveryFactor: 'deliveryFactor', wholesaleFactor: 'wholesaleFactor',
        jointDeduct: 'jointDeduct', jointPromoDeduct: 'jointPromoDeduct', businessType: 'businessType',
        priceType: 'priceType', status: 'status', displayFlag: 'displayFlag', pointsFlag: 'pointsFlag',
        purchaseTaxRate: 'purchaseTaxRate', salesTaxRate: 'salesTaxRate', shelfLifeDays: 'shelfLifeDays',
        expiryAlertDays: 'expiryAlertDays', commissionMode: 'commissionMode', commissionAmount: 'commissionAmount',
        commissionRatio: 'commissionRatio', ingredients: 'ingredients', remark1: 'remark1', remark2: 'remark2',
        remark3: 'remark3', taxCode: 'taxCode', pointsPerItem: 'pointsPerItem', createdAt: 'createdAt', updatedAt: 'updatedAt',
        createdByName: 'createdByName', updatedByName: 'updatedByName',
        // 库存预警阈值：列表接口随商品一起返回（safetyStock / maxStock），编辑时回显；
        // stockLimitStoreName 是后端告诉我们「这条阈值属于哪家店」（总部跨店视角才非空）
        safetyStock: 'safetyStock', maxStock: 'maxStock', stockLimitStoreName: 'stockLimitStoreName',
        image: 'image',
        // 兑奖商品（P0）：后台标签页回显
        prizeRule: 'prizeRule', prizeParam: 'prizeParam', prizeSupplierId: 'prizeSupplierId',
        prizeNote: 'prizeNote', prizeDailyLimit: 'prizeDailyLimit',
      };
      Object.entries(map).forEach(([k, src]) => {
        if (row[src] !== undefined && row[src] !== null) productForm[k] = row[src];
      });
      const bools = ['stockManage','gradeFlag','frontPricing','packageBox','hiddenFlag','bulkFlag',
        'fixedSupplier','processingGoods','isPresale','isWeigh','attrFresh','attrDaily','attrHot',
        'enableExpiry','dailyDelivery','allowPoints','allowGift','allowManualDiscount','allowMemberDiscount',
        'allowManualBargain','allowReturn','printLabel','allowSale','allowChangePrice','allowDecimalQty',
        // 1.46.0：单商品按批次管理（后端 vo 返回 batchManage）
        'batchManage',
        'isPrize','prizeKeepCap'];
      bools.forEach((k) => { productForm[k] = !!row[k]; });
      // 1.46.0：全局口径选了「批次核算」时，所有商品实际都按批，开关要显示成勾上并置灰，
      // 别露出「商品未勾选」的假象（后端不受这个勾影响，只按全局口径走）
      if (initCfg.value && initCfg.value.costMethod === 'batch') productForm.batchManage = true;
      if (Number(productForm.priceType) === 1) productForm.attrFresh = false;
      autoFreshBarcode = '';
      // 自定义字段值（1.31）：后端 vo() 给的是 ext 对象，原样搬进表单；没有就给空对象
      productForm.ext = row && row.ext && typeof row.ext === 'object' ? Object.assign({}, row.ext) : {};
      productForm.unitText = row?.unitName || '';
      productForm.packages = normalizePkgRows(row?.packages);
      productForm.categoryText = row?.categoryName || '';
      productForm.brandText = row?.brandCode ? `[${row.brandCode}] ${row.brandName || ''}` : (row?.brandName || '');
      productForm.supplierText = row?.supplierName || '';
    }

