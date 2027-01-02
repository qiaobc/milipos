/* ===== 拆分片段：30d-doc-tools.js =====
   本段：单据录入提速三件套 —— 查找字段「输编码就地解析」、明细「批量修改」、明细行语义底色
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。
   关键表：supplier（供应商档案 code/name/phone/address）、warehouse（仓库 code/name/storeId）、
          purchase_receipt + purchase_receipt_item、purchase_return + purchase_return_item。
   坑一：供应商下拉分「总部供应商 / 门店自建供应商」两组，解析必须在同一个候选池里找，
        只查其中一组会漏掉另一组，收银员会以为档案没建。
   坑二：编码多是纯数字，命中必须三级退让「完全相等 → 以关键字开头 → 包含」，
        否则输入 0001 会先撞上 00010，选错供应商后单据金额全错。 */

    // ==================== 查找字段：输编码 / 名称就地解析 ====================
    /** 供应商候选池：总部 + 门店自建（与验收入库单下拉的两组 optgroup 保持一致） */
    function docSupplierPool() {
      const a = (hqSuppliers && hqSuppliers.value) ? hqSuppliers.value : [];
      const b = (storeOwnSuppliers && storeOwnSuppliers.value) ? storeOwnSuppliers.value : [];
      return a.concat(b);
    }
    /** 把一条档案压成可搜文本：编码 / 名称 / 显示名 / 助记码都算命中面 */
    function docHitText(row) {
      if (!row) return '';
      return [row.code, row.name, row.displayName, row.mnemonic, row.pinyin]
        .filter(function (x) { return x != null && x !== ''; })
        .join(' ')
        .toLowerCase();
    }
    /** 三级匹配：完全相等 → 以关键字开头 → 包含。返回命中数组，由调用方按长度决定「就地选中」还是「提示再挑」 */
    function docPickFrom(pool, kw) {
      const list = pool || [];
      const k = String(kw == null ? '' : kw).trim().toLowerCase();
      if (!k || !list.length) return [];
      const exact = list.filter(function (r) {
        return String(r.code == null ? '' : r.code).toLowerCase() === k
          || String(r.name == null ? '' : r.name).toLowerCase() === k;
      });
      if (exact.length) return exact;
      const starts = list.filter(function (r) {
        return docHitText(r).indexOf(k) === 0 || String(r.code == null ? '' : r.code).toLowerCase().indexOf(k) === 0;
      });
      if (starts.length) return starts;
      return list.filter(function (r) { return docHitText(r).indexOf(k) >= 0; });
    }

    // 验收单 / 退货单上的三个查找框各自一个关键字（互不干扰，切单据页签也不串）
    const receiptSupplierKw = ref('');
    const receiptWarehouseKw = ref('');
    const retSupplierKw = ref('');

    /** 解析供应商：唯一命中就写进表单并带出电话 / 地址；命中多家只提示，绝不瞎选一个 */
    function pickDocSupplier(kind) {
      const isRet = kind === 'ret';
      const kwRef = isRet ? retSupplierKw : receiptSupplierKw;
      const form = isRet ? retForm : receiptForm;
      const kw = String(kwRef.value == null ? '' : kwRef.value).trim();
      if (!kw) { showToast('先输入供应商编码或名称', 'error'); return; }
      const pool = isRet ? (suppliers.value || []) : docSupplierPool();
      if (!pool.length) { showToast('还没有供应商档案，请先到「采购管理 → 供应商档案」建档', 'error'); return; }
      const hit = docPickFrom(pool, kw);
      if (hit.length === 1) {
        const s = hit[0];
        form.supplierId = s.id;
        form.supplierPhone = s.phone || s.tel || '';
        form.supplierAddress = s.address || '';
        kwRef.value = '';
        showToast('已选供应商：' + (s.displayName || s.name || s.code || ''));
        return;
      }
      if (!hit.length) { showToast('没有匹配「' + kw + '」的供应商，检查编码或换名称里的字', 'error'); return; }
      showToast('匹配到 ' + hit.length + ' 家，请在右侧下拉里挑准确的那家', 'error');
    }

    /** 解析收货仓：仓库编码在门店之间会重名，所以只在本单当前可选的仓库里找 */
    function pickReceiptWarehouse() {
      const kw = String(receiptWarehouseKw.value == null ? '' : receiptWarehouseKw.value).trim();
      if (!kw) { showToast('先输入仓库编码或名称', 'error'); return; }
      const pool = (receiptWarehouseOptions && receiptWarehouseOptions.value) ? receiptWarehouseOptions.value : [];
      if (!pool.length) { showToast('当前门店还没有可用仓库，请先到「档案管理 → 仓库信息」建档', 'error'); return; }
      const hit = docPickFrom(pool, kw);
      if (hit.length === 1) {
        receiptForm.warehouseId = hit[0].id;
        receiptWarehouseKw.value = '';
        // 换仓要重新按仓库取库存数，否则「库存数」列显示的是上一个仓的
        try { onReceiptWarehouseChange(); } catch (e) { /* 货还没保存时取数失败不影响选仓 */ }
        showToast('已选收货仓：' + (hit[0].name || hit[0].code || ''));
        return;
      }
      if (!hit.length) { showToast('没有匹配「' + kw + '」的仓库', 'error'); return; }
      showToast('匹配到 ' + hit.length + ' 个仓库，请在右侧下拉里挑', 'error');
    }

    // ==================== 明细「批量修改」 ====================
    // 验收单最常见的一步：整单几十行同一个供应商价，逐行改太慢，统一改更稳
    const rcBatchOpen = ref(false);
    const rcBatchField = ref('qty');
    const rcBatchValue = ref(null);
    const rcBatchScope = ref('all');            // all = 整单，page = 当前页
    const RC_BATCH_FIELDS = [
      { key: 'qty', name: '收货数量' },
      { key: 'price', name: '单价' },
      { key: 'retailPrice', name: '零售价' },
      { key: 'memberPrice', name: '会员价' },
      { key: 'taxRate', name: '税率%' },
    ];
    function openRcBatch() {
      rcBatchField.value = 'qty';
      rcBatchValue.value = null;
      rcBatchScope.value = 'all';
      rcBatchOpen.value = true;
    }
    function closeRcBatch() { rcBatchOpen.value = false; }
    /** 批量写入：只动已录入商品的行，空行保持空，写完全程不碰别的字段 */
    function applyRcBatch() {
      const v = Number(rcBatchValue.value);
      if (!isFinite(v) || v < 0) { showToast('请先填一个不小于 0 的数值', 'error'); return; }
      const rows = rcBatchScope.value === 'page'
        ? (rcPagedItems.value || [])
        : (receiptForm.items || []);
      let n = 0;
      rows.forEach(function (it) {
        if (!it || !it.productId) return;
        it[rcBatchField.value] = v;
        n++;
      });
      if (!n) { showToast('这个范围里还没有已录入商品的行', 'error'); return; }
      rcBatchOpen.value = false;
      showToast('已批量修改 ' + n + ' 行');
    }

    // ==================== 明细行语义底色 ====================
    /** 红行：零售价低于进价（越卖越亏，保存前必须看见） */
    function rcLineDanger(it) {
      if (!it || !it.productId) return false;
      const cost = Number(receiptCostPrice(it)) || 0;
      const retail = Number(it.retailPrice) || 0;
      return cost > 0 && retail > 0 && retail < cost;
    }
    /** 黄行：数量没填，或生鲜净重折成 0（这种行保存后库存是空的，等于白录） */
    function rcLineWarn(it) {
      if (!it || !it.productId) return false;
      if (rcLineDanger(it)) return false;                  // 红比黄严重，同一行只标一种颜色
      if (!(Number(it.qty) > 0)) return true;
      if (it.isFresh && !(Number(receiptLineNet(it)) > 0)) return true;
      return false;
    }
    /** 退货单同口径：零售价低于进价时标红（退货价通常取进价，低于进价说明单价填错了） */
    function rtLineDanger(it) {
      if (!it || !it.productId) return false;
      const cost = Number(retCostPrice(it)) || 0;
      const price = Number(it.price) || 0;
      return cost > 0 && price > 0 && price < cost;
    }
    function rtLineWarn(it) {
      if (!it || !it.productId) return false;
      if (rtLineDanger(it)) return false;
      return !(Number(it.qty) > 0);
    }
