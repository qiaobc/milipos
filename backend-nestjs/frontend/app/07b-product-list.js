/* ===== 拆分片段：07b-product-list.js =====
   本段：商品类别三级树、商品列表筛选与分页、标签、导出
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 商品档案浏览（截图版） ----------
    const products = ref([]); const productTotal = ref(0);
    const productPage = ref(1); const productSize = ref(20);
    const filterExpanded = ref(true);
    const pf = reactive({
      storeId: '', name: '', barcode: '', mnemonic: '', categoryId: '', brandId: '', supplierId: '',
      status: '', businessType: '', priceType: '', displayFlag: '', pointsFlag: '', freshFlag: '',
      attr: '', dateFrom: '', dateTo: '',
    });
    const attrOptions = [
      { label: '日清商品', value: 'daily' }, { label: '爆款商品', value: 'hot' },
      { label: '称重商品', value: 'weigh' },
    ];
    const categoryOptions = ref([]); const brandsAll = ref([]); const unitsAll = ref([]); const suppliersAll = ref([]);
    const sideTab = ref('category'); const sideKeyword = ref('');
    const sideSelected = reactive({ type: '', id: 0 });
    const sideCategoryTree = ref([]); const sidePlainList = ref([]);
    // 类别树展开状态：商品档案左侧与「商品类别」菜单共用，默认全部为 +（收起）
    const categoryExpanded = reactive({});
    function isCategoryLeaf(n) { return !(n && n.children && n.children.length); }
    // 展开/收起一个商品类别节点
    function toggleCategoryExpand(id) { categoryExpanded[id] = !categoryExpanded[id]; }
    // 递归展开整棵类别树的所有非叶子节点
    function expandCategoryTree(nodes) {
      (nodes || []).forEach((n) => {
        if (!isCategoryLeaf(n)) { categoryExpanded[n.id] = true; expandCategoryTree(n.children); }
      });
    }
    // 按当前展开状态拍平成可见节点列表（侧栏渲染用）
    function visibleCategoryNodes(nodes, out) {
      out = out || [];
      (nodes || []).forEach((n) => {
        out.push(n);
        if (!isCategoryLeaf(n) && categoryExpanded[n.id]) visibleCategoryNodes(n.children, out);
      });
      return out;
    }
    const sideCategoryRows = computed(() => visibleCategoryNodes(sideCategoryTree.value, []));
    // 完整路径：让末级类别也能看清上一级，避免看起来像孤立节点
    const categoryPathMap = computed(() => {
      const map = {};
      const walk = (nodes, prefix) => {
        (nodes || []).forEach((n) => {
          const path = prefix ? prefix + ' / ' + n.name : n.name;
          map[n.id] = path;
          walk(n.children, path);
        });
      };
      walk(categoryTree.value, '');
      walk(sideCategoryTree.value, '');
      return map;
    });
    // 类别 id → 完整路径（父级/子级拼好的名称）
    function categoryPath(id) { return categoryPathMap.value[id] || ''; }
    // 展开全部类别
    function expandAllCategories() { expandCategoryTree(categoryTree.value); }
    // 收起全部类别
    function collapseAllCategories() { Object.keys(categoryExpanded).forEach((k) => delete categoryExpanded[k]); }

    // 商品标签串拆成数组（去空、去重）
    function parseTags(tags) { return tags ? String(tags).split(',').map(s => s.trim()).filter(Boolean) : []; }
    // 标签 → 对应颜色样式类
    function tagClass(t) {
      if (t === '新品') return 'tag-new';
      if (t === '生鲜') return 'tag-fresh';
      if (t === '农残') return 'tag-pesticide';
      if (t === '爆款') return 'tag-hot';
      return '';
    }
    // 日期只显示到天：直接用全局 fmtDate（01-boot-consts.js 里那份），此处不再重写一份

    // 分页取商品列表；模板直接绑定时会把事件对象传进来，所以要过滤成真正的页码
    async function loadProducts(page) {
      // 自定义字段列要按定义渲染：拉到就缓存，拉不到就不显示多余列，不挡商品列表
      loadCustomFieldDefs();
      try {
        // 模板里 @click="loadProducts" 会把 PointerEvent 传进来，只认真正的页码
        const p = Number(page);
        if (Number.isInteger(p) && p > 0) productPage.value = p;
        const q = new URLSearchParams({ page: productPage.value, size: productSize.value });
        Object.keys(pf).forEach(k => {
          if (pf[k] === '' || pf[k] == null) return;
          // 状态多选（如「停售淘汰」= 4,5）：走 statuses，单值仍走 status
          if (k === 'status' && String(pf[k]).indexOf(',') >= 0) { q.set('statuses', pf[k]); return; }
          q.set(k, pf[k]);
        });
        // 左侧切换作为筛选条件
        if (sideSelected.type === 'category' && sideSelected.id) q.set('categoryId', sideSelected.id);
        if (sideSelected.type === 'brand' && sideSelected.id) q.set('brandId', sideSelected.id);
        if (sideSelected.type === 'supplier' && sideSelected.id) q.set('supplierId', sideSelected.id);
        // 自定义字段筛选（1.32）：有填才带，后端按 ext_json 做包含匹配
        const extQ = cfFilterExt('product');
        if (extQ) q.set('ext', extQ);
        const d = await request('/products?' + q);
        products.value = d.records; productTotal.value = d.total;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 商品列表回到第 1 页重查
    function reloadProducts() { loadProducts(1); }
    // 重置商品筛选与侧栏选中项，回到第 1 页
    function resetProductFilter() {
      Object.keys(pf).forEach(k => { pf[k] = ''; });
      cfFilterClear('product'); // 自定义字段条件一起清，否则「重置」看着生效其实还在筛
      sideSelected.type = ''; sideSelected.id = 0;
      loadProducts(1);
    }
    // 导出商品：走后端全量导出并带当前筛选，不只导当前页
    function exportProducts() {
      // 改为走后端全量导出（含当前筛选），不再只导当前页
      return exportIo('products');
    }

