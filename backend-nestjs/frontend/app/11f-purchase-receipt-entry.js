/* ===== 拆分片段：11f-purchase-receipt-entry.js =====
   本段：单据行内录入、商品模糊检索与全站商品选择器（各单据共用的录入口）
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 商品统一检索（条码 / 编码 / 名称 / 名称首字母）----------
    // extra 为商品选择器的分列/分档筛选：sku、barcode、name、mnemonic、categoryId、brandId、supplierId、freshFlag
    // 只在真有值时才拼进 URL，避免把空串传给后端当成「必须为空」的条件
    async function queryDocProducts(kw, page, size, extra) {
      const q = new URLSearchParams({ page: String(page || 1), size: String(size || 50) });
      const key = String(kw || '').trim();
      if (key) q.set('keyword', key);
      const ex = extra || {};
      ['sku', 'barcode', 'name', 'mnemonic'].forEach((k) => {
        const v = String(ex[k] == null ? '' : ex[k]).trim();
        if (v) q.set(k, v);
      });
      ['categoryId', 'brandId', 'supplierId'].forEach((k) => {
        const v = Number(ex[k]) || 0;
        if (v > 0) q.set(k, String(v));
      });
      // freshFlag：0=普通 1=生鲜，未选（全部）时不下发
      if (ex.freshFlag === 0 || ex.freshFlag === 1) q.set('freshFlag', String(ex.freshFlag));
      const d = await request('/products?' + q);
      return { rows: d.records || [], total: Number(d.total) || 0 };
    }
    // ---------- 单据明细「空行」录入：可连续加空行，在空行输入条码/名称检索自动录入本行；选择器优先覆盖空行，不足自动追加 ----------
    const rowSearch = reactive({
      open: false, doc: '', item: null, kw: '', loading: false, rows: [], active: 0,
      left: 0, top: 0, width: 400,
    });
    let rowSearchTimer = null;
    let rowSearchSeq = 0;
    /** 新建一条未选商品的空行（保存时会被自动清理，不落库） */
    function newBlankRow() {
      return {
        productId: null, productName: '', qty: 1, price: 0, packages: [], packageId: null,
        taxRate: 0, retailPrice: 0, memberPrice: 0, specialPrice: 0, stockQty: 0, tareWeight: 0,
        isFresh: false, productionDate: '', expireDate: '', batchNo: '', _rowKey: newRowKey(), _kw: '',
      };
    }
    // 按单据类型取明细数组（入库/退货/采购）
    function docRowList(doc) {
      if (doc === 'receipt') return receiptForm.items;
      if (doc === 'ret') return retForm.items;
      if (doc === 'purchase') return purchaseDraft.items;
      if (doc === 'other') return otherDraft.items;
      if (doc === 'req') return reqDraft.items;
      if (doc === 'dist') return distDraft.items;
      return null;
    }
    // 该单据当前是否可编辑
    function docCanEdit(doc) {
      if (doc === 'receipt') return !!receiptEditing.value;
      if (doc === 'ret') return !!retEditing.value;
      return true;
    }
    /** 只取有商品的行（保存 / 统计用），空行一律忽略 */
    function filledRows(list) { return (list || []).filter((x) => x && Number(x.productId) > 0); }
    function filledCount(list) { return filledRows(list).length; }
    // 数出还没填商品的有效空行数
    function blankCount(list) { return (list || []).filter((x) => x && !(Number(x.productId) > 0)).length; }
    /** 点击「＋ 添加空行」：追加一行空白录入行并聚焦 */
    function addBlankRow(doc) {
      const list = docRowList(doc);
      if (!list) return;
      if (!docCanEdit(doc)) { showToast('单据为查看状态，点「修改」或「复制」后再添加空行', 'error'); return; }
      const row = newBlankRow();
      list.push(row);
      if (doc === 'receipt') focusRcItemRow(list.length - 1);
      if (doc === 'ret') focusRtItemRow(list.length - 1);
      nextTick(() => {
        const el = document.querySelector('.rc-row-input[data-rowkey="' + row._rowKey + '"]');
        if (el) { try { el.scrollIntoView({ block: 'nearest' }); } catch (e) { /* 忽略 */ } el.focus(); }
      });
    }
    // 关闭行内商品检索下拉并清空其状态
    function closeRowSearch() {
      rowSearch.open = false; rowSearch.rows = []; rowSearch.loading = false;
      rowSearch.item = null; rowSearch.doc = ''; rowSearch.kw = ''; rowSearch.active = 0;
      rowSearchSeq += 1;
      clearTimeout(rowSearchTimer);
    }
    // 把行内检索下拉定位到当前输入框下方（窄屏自适应宽度）
    function rowSearchAnchor(el) {
      if (!el || !el.getBoundingClientRect) return;
      const r = el.getBoundingClientRect();
      const w = Math.min(440, Math.max(320, window.innerWidth - 16));
      rowSearch.width = w;
      rowSearch.left = Math.round(Math.min(Math.max(8, r.left), window.innerWidth - w - 8));
      const dropH = 280;
      rowSearch.top = Math.round((r.bottom + 4 + dropH > window.innerHeight - 8) ? Math.max(8, r.top - dropH - 4) : (r.bottom + 4));
    }
    // 行内商品框获得焦点：编辑态才开检索；已有内容就直接查
    function onRowKwFocus(doc, item, ev) {
      if (!docCanEdit(doc)) return;
      if (String(item._kw || '').trim()) onRowKwInput(doc, item, ev);
      // 点到另一个空行输入框时：新框没内容就收起旧下拉，有内容由新框的检索接管
      else closeRowSearch();
    }
    /** 空行输入：防抖检索商品；条码 / 编码精确命中时自动录入本行 */
    function onRowKwInput(doc, item, ev) {
      const el = ev && ev.target;
      if (!docCanEdit(doc)) return;
      const kw = String((el && el.value != null ? el.value : item._kw) || '').trim();
      rowSearch.doc = doc; rowSearch.item = item; rowSearch.kw = kw;
      if (el) rowSearchAnchor(el);
      clearTimeout(rowSearchTimer);
      const seq = ++rowSearchSeq;
      if (!kw) { rowSearch.open = false; rowSearch.rows = []; rowSearch.loading = false; return; }
      rowSearch.open = true; rowSearch.loading = true; rowSearch.rows = []; rowSearch.active = 0;
      rowSearchTimer = setTimeout(async () => {
        try {
          const d = await queryDocProducts(kw, 1, 12);
          if (seq !== rowSearchSeq) return;
          rowSearch.rows = d.rows || [];
          rowSearch.loading = false;
          const lk = kw.toLowerCase();
          const exact = rowSearch.rows.find((p) => [p.barcode, p.sku].some((v) => String(v || '').trim().toLowerCase() === lk));
          if (exact) await applyRowProduct(doc, item, exact);
        } catch (e) {
          if (seq === rowSearchSeq) { rowSearch.rows = []; rowSearch.loading = false; }
        }
      }, 220);
    }
    // 行内检索的键盘操作：Esc 收起、上下键选、回车加入
    function onRowKwKeydown(doc, item, ev) {
      if (ev.key === 'Escape') { ev.stopPropagation(); closeRowSearch(); return; }
      if (ev.key === 'ArrowDown') { ev.preventDefault(); if (rowSearch.open && rowSearch.rows.length) rowSearch.active = (rowSearch.active + 1) % rowSearch.rows.length; return; }
      if (ev.key === 'ArrowUp') { ev.preventDefault(); if (rowSearch.open && rowSearch.rows.length) rowSearch.active = (rowSearch.active - 1 + rowSearch.rows.length) % rowSearch.rows.length; return; }
      if (ev.key !== 'Enter') return;
      ev.preventDefault();
      if (!docCanEdit(doc)) return;
      const kw = String(item._kw || '').trim();
      if (!kw) return;
      if (!rowSearch.open || rowSearch.doc !== doc || rowSearch.item !== item) {
        rowSearch.doc = doc; rowSearch.item = item; rowSearch.kw = kw;
        if (ev.target) rowSearchAnchor(ev.target);
        rowSearch.open = true; rowSearch.rows = []; rowSearch.loading = true; rowSearch.active = 0;
        const seq = ++rowSearchSeq;
        clearTimeout(rowSearchTimer);
        rowSearchTimer = setTimeout(async () => {
          try {
            const d = await queryDocProducts(kw, 1, 12);
            if (seq !== rowSearchSeq) return;
            rowSearch.rows = d.rows || []; rowSearch.loading = false;
            if (!rowSearch.rows.length) { showToast('商品不存在', 'error'); return; }
            await applyRowProduct(doc, item, rowSearch.rows[0]);
          } catch (e) { rowSearch.loading = false; showToast(e.message || '商品检索失败', 'error'); }
        }, 0);
        return;
      }
      if (rowSearch.loading) return;
      const rows = rowSearch.rows || [];
      if (!rows.length) { showToast('商品不存在', 'error'); return; }
      const p = rows[Math.min(Math.max(0, rowSearch.active), rows.length - 1)] || rows[0];
      applyRowProduct(doc, item, p);
    }
    // 行内检索失焦：焦点只是换到另一空行时不收下拉，交给新框接管
    function onRowKwBlur() {
      // 焦点若只是移到了另一条空行的输入框，由那个输入框的 focus/input 接管，不在这里关掉
      setTimeout(() => {
        const ae = document.activeElement;
        if (ae && ae.classList && ae.classList.contains('rc-row-input')) return;
        closeRowSearch();
      }, 160);
    }
    /** 下拉选中 / 回车 / 条码命中：把商品填进指定空行 */
    async function applyRowProduct(doc, item, p) {
      if (!p || !item) return;
      closeRowSearch();
      let ok = false;
      if (doc === 'receipt') ok = await pickReceiptProduct(p, item);
      else if (doc === 'ret') ok = await pickRetProduct(p, item);
      else if (doc === 'purchase') ok = await addDraftProduct(p, item);
      else if (doc === 'other') ok = await addOtherProduct(p, item);
      else if (doc === 'req') ok = await addReqProduct(p, item);
      else if (doc === 'dist') ok = await addDistProduct(p, item);
      if (ok) { if ('_kw' in item) item._kw = ''; }
      else showToast('录入失败，请重试', 'error');
    }

    // ---------- 全站统一商品选择器：左栏类别/品牌/供应商 + 顶部全部/普通/生鲜 + 12 列宽表 + 分页 ----------
    // 版式按行业主流 POS 的「商品选择」窗重排（2026-12-30），三种模式不变：多选批量 / 行内填入 / 只回 id
    const prodPick = reactive({
      open: false, ctx: 'receipt', title: '', keyword: '', rows: [], total: 0, page: 1, size: 50,
      loading: false, selected: [], presetIds: [], idsOnly: false, rowItem: null,
      onPick: null, onPickIds: null,
      // 左栏维度：category 商品类别 / brand 商品品牌 / supplier 供应商
      dim: 'category', dimKeyword: '', sideId: 0, type: 'all',
      // 分列筛选：文本走 LIKE，类别/品牌/供应商走 id
      filters: { sku: '', barcode: '', name: '', mnemonic: '', categoryId: 0, brandId: 0, supplierId: 0 },
      // 左栏数据（首次打开时拉一次，之后复用）
      catTree: [], brandList: [], supplierList: [], catExpanded: {}, listsLoaded: false,
      // 当前打开的表头漏斗列（''=未开）
      filterCol: '',
    });
    let prodPickTimer = null;
    const prodPickBusy = ref(false);
    // 左栏三档维度的显示名
    const PROD_PICK_DIMS = [
      { value: 'category', label: '商品类别' },
      { value: 'brand', label: '商品品牌' },
      { value: 'supplier', label: '供应商' },
    ];
    // 顶部商品类型单选：全部=不带 freshFlag，普通/生鲜=0/1
    const PROD_PICK_TYPES = [
      { value: 'all', label: '全部' },
      { value: 'normal', label: '普通' },
      { value: 'fresh', label: '生鲜' },
    ];
    const prodPickDimLabel = computed(() => (PROD_PICK_DIMS.find((d) => d.value === prodPick.dim) || {}).label || '商品类别');
    const PROD_PICK_CTX_TEXT = {
      receipt: '加入验收入库单', ret: '加入采购退货单', purchase: '加入采购订单',
      other: '加入其他出入库单 / 报损单', req: '加入门店要货申请单', dist: '加入配送单 / 调拨单',
      price: '加入调价单', check: '加入盘点单', promo: '加入促销方案', scope: '选择商品范围',
    };
    const prodPickCtxLabel = computed(() => prodPick.title || PROD_PICK_CTX_TEXT[prodPick.ctx] || '选择商品');
    const prodPickRowMode = computed(() => !!prodPick.rowItem);
    /** 底部主按钮文案：单据类显示“加入单据”，其它业务显示“加入”，只回传 id 的显示“确定” */
    const prodPickConfirmLabel = computed(() => (prodPick.idsOnly ? '确定' : (prodPick.onPick ? '加入' : '加入单据')));
    const prodPickPickedCount = computed(() => {
      const ids = new Set(prodPick.presetIds.map(Number));
      (prodPick.selected || []).forEach((p) => ids.add(Number(p.id)));
      return ids.size;
    });
    /** 类别树拍平成「带层级 + 带全路径」的行；筛词命中父级或子级时强制展开，方便一眼看到目标 */
    const prodPickCategoryFlat = computed(() => {
      const out = [];
      const walk = (nodes, level, prefix) => (nodes || []).forEach((n) => {
        const path = prefix ? prefix + ' / ' + n.name : n.name;
        out.push({ id: n.id, name: n.name, path, level, productCount: n.productCount, children: n.children || [] });
        if ((n.children || []).length) walk(n.children, level + 1, path);
      });
      walk(prodPick.catTree, 1, '');
      return out;
    });
    /** 左栏可见行：类别按展开状态拍平，品牌/供应商按存在与否直接列；三者都受左栏筛词约束 */
    const prodPickSideRows = computed(() => {
      const kw = String(prodPick.dimKeyword || '').trim().toLowerCase();
      if (prodPick.dim !== 'category') {
        const src = prodPick.dim === 'brand' ? prodPick.brandList : prodPick.supplierList;
        return (src || []).filter((n) => !kw || String(n.name || '').toLowerCase().includes(kw));
      }
      // 类别：命中自身或任一子孙命中才保留；有筛词时强制展开命中分支
      const hit = (n) => !kw || String(n.name || '').toLowerCase().includes(kw);
      const deepHit = (n) => (n.children || []).some((c) => hit(c) || deepHit(c));
      const out = [];
      const walk = (nodes, level) => (nodes || []).forEach((n) => {
        if (!hit(n) && !deepHit(n)) return;
        const kids = n.children || [];
        out.push({ id: n.id, name: n.name, level, productCount: n.productCount, children: kids });
        const open = kw ? true : !!prodPick.catExpanded[n.id];
        if (kids.length && open) walk(kids, level + 1);
      });
      walk(prodPick.catTree, 1);
      return out;
    });
    /** 左栏数据只拉一次：类别树 / 品牌 / 供应商，任一失败都不影响右侧检索 */
    async function loadProdPickLists() {
      if (prodPick.listsLoaded) return;
      try {
        const [tree, brands, suppliers] = await Promise.all([
          request('/product-categories/tree'),
          request('/brands'),
          request('/suppliers'),
        ]);
        prodPick.catTree = Array.isArray(tree) ? tree : [];
        prodPick.brandList = (Array.isArray(brands) ? brands : []).map((b) => ({ id: b.id, name: b.name, productCount: b.productCount }));
        prodPick.supplierList = (Array.isArray(suppliers) ? suppliers : []).map((s) => ({ id: s.id, name: s.name, productCount: s.productCount }));
        prodPick.listsLoaded = true;
      } catch (e) {
        // 左栏拉不到就把列表留空，右侧按关键词照样能选商品
        prodPick.catTree = prodPick.catTree || [];
      }
    }
    // 切换左栏维度：保留各维度已选的筛选 id，只把当前维度的高亮还原
    function switchProdPickDim(dim) {
      if (prodPick.dim === dim) return;
      prodPick.dim = dim;
      prodPick.dimKeyword = '';
      prodPick.filterCol = '';
    }
    // 选左栏节点（id=0 表示「全部类别/品牌/供应商」）
    function selectProdPickSide(id) {
      const nid = Number(id) || 0;
      prodPick.sideId = nid;
      if (prodPick.dim === 'category') prodPick.filters.categoryId = nid;
      else if (prodPick.dim === 'brand') prodPick.filters.brandId = nid;
      else prodPick.filters.supplierId = nid;
      loadProdPicker(1, true);
    }
    // 展开/收起类别节点
    function toggleProdPickCat(id) { prodPick.catExpanded[id] = !prodPick.catExpanded[id]; }
    // 开关某一列的表头漏斗（同一时间只开一个）
    function toggleProdPickFilter(col) { prodPick.filterCol = prodPick.filterCol === col ? '' : col; }
    // 漏斗条件应用：收起浮层并回到第 1 页重查
    function applyProdPickFilter() { prodPick.filterCol = ''; return loadProdPicker(1, true); }
    // 清空某一列的筛选条件（类别/品牌/供应商同时清掉左栏选中态）
    function clearProdPickFilter(col) {
      if (col === 'categoryId' || col === 'brandId' || col === 'supplierId') {
        prodPick.filters[col] = 0;
        if ((col === 'categoryId' && prodPick.dim === 'category') || (col === 'brandId' && prodPick.dim === 'brand') || (col === 'supplierId' && prodPick.dim === 'supplier')) prodPick.sideId = 0;
      } else {
        prodPick.filters[col] = '';
      }
      prodPick.filterCol = '';
      return loadProdPicker(1, true);
    }
    /** 统一入口：ctx 决定默认加到哪里；opts.item 走“填入本行”；opts.ids/idsOnly 走“只回传 id 集合” */
    async function openProdPicker(ctx, kw, opts) {
      const o = opts || {};
      closeRowSearch();
      prodPick.ctx = ctx || 'receipt';
      prodPick.title = o.title || '';
      prodPick.rowItem = o.item || null;
      prodPick.onPick = typeof o.onPick === 'function' ? o.onPick : null;
      prodPick.onPickIds = typeof o.onPickIds === 'function' ? o.onPickIds : null;
      prodPick.idsOnly = !!o.idsOnly;
      prodPick.presetIds = Array.isArray(o.ids) ? o.ids.map(Number).filter((n) => !Number.isNaN(n)) : [];
      prodPick.keyword = String(kw == null ? '' : kw);
      prodPick.page = 1;
      prodPick.rows = [];
      prodPick.total = 0;
      prodPick.selected = [];
      // 每次打开都回到「全部类别 + 全部类型 + 无分列筛选」，避免上一张单的条件串到下一张单
      prodPick.dim = 'category';
      prodPick.dimKeyword = '';
      prodPick.sideId = 0;
      prodPick.type = 'all';
      prodPick.filterCol = '';
      prodPick.filters = { sku: '', barcode: '', name: '', mnemonic: '', categoryId: 0, brandId: 0, supplierId: 0 };
      prodPickBusy.value = false;
      prodPick.open = true;
      loadProdPickLists();
      await loadProdPicker(1, true);
    }
    /** 单据明细「选择商品」：点开选择器，选中后直接填进这一行 */
    function openProdPickForRow(ctx, item) {
      return openProdPicker(ctx, item && item._kw ? item._kw : '', { item });
    }
    // 取商品选择器分页数据，resetSelected 时清掉已选
    // 顶部「全部/普通/生鲜」+ 表头漏斗条件一起下发给 /products，后端按 sku/barcode/name/mnemonic/类别/品牌/供应商/freshFlag 过滤
    async function loadProdPicker(page, resetSelected) {
      const pg = Math.max(1, Number(page) || 1);
      if (resetSelected) prodPick.selected = [];
      prodPick.page = pg;
      prodPick.loading = true;
      try {
        const extra = Object.assign({}, prodPick.filters, {
          freshFlag: prodPick.type === 'normal' ? 0 : (prodPick.type === 'fresh' ? 1 : undefined),
        });
        const d = await queryDocProducts(prodPick.keyword, pg, prodPick.size, extra);
        prodPick.rows = d.rows;
        prodPick.total = d.total;
      } catch (e) {
        prodPick.rows = [];
        prodPick.total = 0;
        showToast(e.message || '商品检索失败', 'error');
      } finally { prodPick.loading = false; }
    }
    // 商品选择器检索（回到第 1 页并清空已选）
    function searchProdPicker() { return loadProdPicker(1, true); }
    /** 检索框输入即检索（300ms 防抖，回车立即查） */
    function onProdPickInput() {
      if (prodPickTimer) clearTimeout(prodPickTimer);
      prodPickTimer = setTimeout(() => { loadProdPicker(1); }, 300);
    }
    /** 勾选判断 / 单行勾选 / 全选本页（按商品 id 去重；跨页已选、外部带入的已选都保留） */
    function isProdPicked(p) {
      if (!p) return false;
      const id = Number(p.id);
      return prodPick.selected.some((x) => Number(x.id) === id) || prodPick.presetIds.includes(id);
    }
    // 勾选/取消勾选一个商品
    function toggleProdPick(p, checked) {
      if (!p) return;
      const id = Number(p.id);
      const idx = prodPick.selected.findIndex((x) => Number(x.id) === id);
      const pi = prodPick.presetIds.indexOf(id);
      if (checked) {
        if (idx < 0 && pi < 0) prodPick.selected.push(p);
      } else {
        if (idx >= 0) prodPick.selected.splice(idx, 1);
        if (pi >= 0) prodPick.presetIds.splice(pi, 1);
      }
    }
    // 当前页全选/全不选
    function toggleProdPickAll(checked) {
      const rows = prodPick.rows || [];
      rows.forEach((p) => toggleProdPick(p, checked));
    }
    const prodPickPageAll = computed(() => prodPick.rows.length > 0 && prodPick.rows.every((p) => isProdPicked(p)));
    const prodPickPageSome = computed(() => prodPick.rows.some((p) => isProdPicked(p)) && !prodPickPageAll.value);
    /** 逐条把已勾选商品加入单据（与单据明细同一录入逻辑） */
    async function confirmProdPick() {
      const list = prodPick.selected.slice();
      if (prodPick.idsOnly) {
        const cb = prodPick.onPickIds;
        const ids = [...new Set([...prodPick.presetIds.map(Number), ...list.map((p) => Number(p.id))])];
        closeProdPicker();
        if (cb) await cb(ids, list);
        return;
      }
      if (!list.length) { showToast('请先勾选要加入的商品', 'error'); return; }
      if (prodPickBusy.value) return;
      if (prodPick.ctx === 'ret' && !retEditing.value) { showToast('单据为查看状态，点「复制」另开新单后再添加商品', 'error'); return; }
      if (prodPick.ctx === 'receipt' && !receiptEditing.value) { showToast('单据为查看状态，点「修改」后再添加商品', 'error'); return; }
      if (prodPick.onPick) {
        const cb = prodPick.onPick;
        closeProdPicker();
        await cb(list);
        return;
      }
      prodPickBusy.value = true;
      try {
        let added = 0;
        for (const p of list) {
          const ok = await addProdByCtx(p);
          if (ok) added += 1;
        }
        if (added > 0) {
          showToast(added > 1 ? `已加入 ${added} 个商品` : '已加入商品');
          closeProdPicker();
        }
      } catch (e) {
        showToast(e.message || '加入商品失败', 'error');
      } finally { prodPickBusy.value = false; }
    }
    /** 按选择器来源上下文把勾选商品加入对应单据（收货/退货走原明细逻辑，其余草稿单走各自新增逻辑） */
    async function addProdByCtx(p) {
      if (!p) return false;
      if (prodPick.ctx === 'ret') return pickRetProduct(p);
      if (prodPick.ctx === 'receipt') return pickReceiptProduct(p);
      if (prodPick.ctx === 'purchase') return addDraftProduct(p);
      if (prodPick.ctx === 'other') return addOtherProduct(p);
      if (prodPick.ctx === 'req') return addReqProduct(p);
      if (prodPick.ctx === 'dist') return addDistProduct(p);
      return false;
    }
    /** 操作列「加入」：单行模式直接填进那一行；否则加入单据 / 交给外部回调 */
    async function pickProdRow(p) {
      if (!p) return;
      if (prodPick.rowItem) {
        const item = prodPick.rowItem;
        const ctx = prodPick.ctx;
        prodPick.rowItem = null;
        closeProdPicker();
        await applyRowProduct(ctx, item, p);
        return;
      }
      if (prodPick.idsOnly) {
        const cb = prodPick.onPickIds;
        closeProdPicker();
        if (cb) await cb([...new Set([...prodPick.presetIds.map(Number), Number(p.id)])], [p]);
        return;
      }
      if (prodPick.onPick) {
        const cb = prodPick.onPick;
        closeProdPicker();
        await cb([p]);
        return;
      }
      const ok = await addProdByCtx(p);
      if (ok) closeProdPicker();
    }
    /** 行内点击商品行：单行模式=直接填入；多选模式=勾选/取消 */
    function onProdPickRowClick(p) {
      if (prodPick.rowItem) return pickProdRow(p);
      toggleProdPick(p, !isProdPicked(p));
      return Promise.resolve();
    }
    // 关闭商品选择器并清掉已选
    function closeProdPicker() {
      if (prodPickTimer) clearTimeout(prodPickTimer);
      prodPick.open = false;
      prodPick.selected = [];
      prodPick.presetIds = [];
      prodPick.rowItem = null;
      prodPick.onPick = null;
      prodPick.onPickIds = null;
      prodPick.idsOnly = false;
      prodPickBusy.value = false;
    }

