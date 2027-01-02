/* ===== 拆分片段：11b-supplier.js =====
   本段：供应商档案：列表分页、证照上传与压缩、经营方式校验、增删改
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 采购管理：供应商 ----------
    // suppliers 保留全量（商品档案、结算单等下拉需要）；档案列表走服务端分页
    const suppliers = ref([]);
    const supplierRows = ref([]);
    const supplierPage = ref(1); const supplierSize = ref(20);
    const supplierTotal = ref(0);
    const supplierKeyword = ref('');
    const supplierTypeFilter = ref(0);
    const supplierPaged = computed(() => supplierRows.value);
    // 供应商分页回到第 1 页重查
    function reloadSuppliers() { supplierPage.value = 1; loadSupplierPage(); }
    // 取供应商下拉列表，可按门店取
    async function loadSuppliers(storeId) {
      try { suppliers.value = await request('/suppliers' + (storeId ? '?storeId=' + Number(storeId) : '')); }
      catch (e) { showToast(e.message, 'error'); }
    }
    /** 供应商下拉分组：总部供应商全门店可用；门店专属供应商只有本门店可用 */
    const hqSuppliers = computed(() => (suppliers.value || []).filter((s) => !Number(s.storeId || 0)));
    const storeOwnSuppliers = computed(() => (suppliers.value || []).filter((s) => Number(s.storeId || 0) > 0));
    const storeOwnSupplierLabel = computed(() => {
      const list = storeOwnSuppliers.value;
      return (list.length && list[0].storeName ? list[0].storeName : '本门店') + '专属';
    });
    // 分页取供应商档案列表
    async function loadSupplierPage() {
      try {
        const q = new URLSearchParams({ page: supplierPage.value, size: supplierSize.value });
        if (supplierKeyword.value) q.set('keyword', supplierKeyword.value);
        if (supplierTypeFilter.value) q.set('supplierType', supplierTypeFilter.value);
        const d = await request('/suppliers/page?' + q);
        supplierRows.value = d.records; supplierTotal.value = d.total;
      } catch (e) { showToast(e.message, 'error'); }
    }
    const supplierModal = ref(false); const supplierEditing = ref(false);
    const supplierTabs = ['基础信息', '证照资料', '维护记录'];
    const supplierTab = ref(0);
    const LIC_TYPES = [
      { value: 1, name: '营业执照' }, { value: 2, name: '生产许可' }, { value: 3, name: '食品经营许可' },
      { value: 4, name: '税务登记' }, { value: 5, name: '质检报告' }, { value: 6, name: '其他' },
    ];
    // 新建供应商的空表单（含账期、结算、联营扣点等默认值）
    const emptySupplier = () => ({
      id: null, name: '', code: '', supplierType: 1, jointDeduct: 0, region: '', mnemonic: '',
      contact: '', phone: '', mobile: '', email: '', fax: '', zipcode: '', address: '',
      purchaseCycle: 0, deliveryDays: 0, settleDay: 0, settleDays: 0, jointPromoDeduct: 0,
      bankName: '', bankOwner: '', bankAccount: '', cashBankName: '', cashBankAccount: '',
      taxNo: '', licenseNo: '', settlementType: 1, status: 1, storeId: 0,
    });
    const newSupplier = reactive(emptySupplier());
    // 经营方式：建档时可随便选；建档后锁定，核验通过才解锁
    const supplierTypeLocked = computed(() => supplierEditing.value && !supplierBizUnlocked.value);
    const supplierBizUnlocked = ref(false);
    const supplierBizDialog = ref(false); const supplierBizCheck = ref(null);
    const supplierLicenses = ref([]); const supplierLogs = ref([]);
    const licForm = reactive({ licType: 1, title: '' });
    const licTab = ref(0);            // 证照列表筛选：0=全部，其余=证照类型
    const licUploading = ref(false);
    const licTypeCounts = computed(() => {
      const m = {};
      (supplierLicenses.value || []).forEach((l) => {
        const k = Number(l.licType || 0);
        m[k] = (m[k] || 0) + 1;
      });
      return m;
    });
    const visibleLicenses = computed(() => licTab.value === 0
      ? (supplierLicenses.value || [])
      : (supplierLicenses.value || []).filter((l) => Number(l.licType) === Number(licTab.value)));
    // 切证照类型页签并同步表单里的类型
    function pickLicType(v) { licTab.value = Number(v); licForm.licType = Number(v); }
    // 文件大小格式化：B / KB / MB
    function fmtFileSize(n) {
      const b = Number(n || 0);
      if (b < 1024) return b + 'B';
      if (b < 1024 * 1024) return (b / 1024).toFixed(0) + 'KB';
      return (b / 1024 / 1024).toFixed(2) + 'MB';
    }
    /** 前端压缩：长边 1600px、JPEG 0.82，2M 的证件照一般压到 200KB 上下 */
    function compressImageFile(file, maxSide = 1600, quality = 0.82) {
      return new Promise((resolve, reject) => {
        const img = new Image();
        const url = URL.createObjectURL(file);
        img.onload = () => {
          try {
            const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
            const w = Math.max(1, Math.round(img.width * scale));
            const h = Math.max(1, Math.round(img.height * scale));
            const cv = document.createElement('canvas');
            cv.width = w; cv.height = h;
            const ctx = cv.getContext('2d');
            ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);   // 透明 PNG 转 JPEG 不变黑
            ctx.drawImage(img, 0, 0, w, h);
            URL.revokeObjectURL(url);
            resolve({ dataUrl: cv.toDataURL('image/jpeg', quality), width: w, height: h });
          } catch (e) { URL.revokeObjectURL(url); reject(e); }
        };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('图片读取失败，换一张试试')); };
        img.src = url;
      });
    }
    // 取当前供应商的证照附件列表（新建时为空）
    async function loadSupplierLicenses() {
      if (!supplierEditing.value) { supplierLicenses.value = []; return; }
      try { supplierLicenses.value = await request('/suppliers/' + newSupplier.id + '/licenses'); }
      catch (e) { showToast(e.message, 'error'); }
    }
    // 取当前供应商的变更日志
    async function loadSupplierLogs() {
      if (!supplierEditing.value) { supplierLogs.value = []; return; }
      try { supplierLogs.value = await request('/suppliers/' + newSupplier.id + '/logs'); }
      catch (e) { showToast(e.message, 'error'); }
    }
    // 选中证照文件后上传
    async function onSupplierLicPick(e) {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) { showToast('只支持 JPG / PNG / WEBP 图片', 'error'); return; }
      if (file.size > 2 * 1024 * 1024) { showToast('图片超过 2M，请先压缩再上传', 'error'); return; }
      licUploading.value = true;
      try {
        const c = await compressImageFile(file);
        const saved = await request('/suppliers/' + newSupplier.id + '/licenses', {
          method: 'POST',
          body: JSON.stringify({
            licType: licForm.licType, title: licForm.title, dataUrl: c.dataUrl,
            rawSize: file.size, width: c.width, height: c.height,
          }),
        });
        supplierLicenses.value = [saved, ...supplierLicenses.value.filter((x) => x.id !== saved.id)];
        licTab.value = Number(saved.licType || licForm.licType);   // 传完自动定位到该分类
        licForm.title = '';
        showToast(`已上传，原图 ${fmtFileSize(file.size)} → 压缩后 ${fmtFileSize(saved.fileSize)}`);
        loadSupplierLogs(); loadSupplierPage();
      } catch (err) { showToast(err.message, 'error'); }
      licUploading.value = false;
    }
    // 删除证照：连同服务器上的文件一起删
    async function removeSupplierLic(l) {
      if (!await uiConfirm('删除这张证照？文件会一并从服务器删掉。')) return;
      try {
        await request('/suppliers/' + newSupplier.id + '/licenses/' + l.id, { method: 'DELETE' });
        supplierLicenses.value = supplierLicenses.value.filter((x) => x.id !== l.id);
        showToast('已删除'); loadSupplierLogs(); loadSupplierPage();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 查供应商经营方式能否变更（库存是否已清空等前置条件）
    async function openSupplierBizCheck() {
      try {
        supplierBizCheck.value = await request('/suppliers/' + newSupplier.id + '/biz-check');
        supplierBizDialog.value = true;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 核验通过后解锁经营方式字段，允许修改
    function applySupplierBizUnlock() {
      if (!supplierBizCheck.value?.canChange) return;
      supplierBizUnlocked.value = true; supplierBizDialog.value = false;
      showToast('核验通过，经营方式已解锁，改完记得点保存');
    }
    // 核验里「关联商品」没过时，直接把人带到商品转供应商单（批量换供应商，不用一个个改商品档案）
    const supplierBizHasLinkedProduct = computed(() => {
      const items = (supplierBizCheck.value && supplierBizCheck.value.items) || [];
      const it = items.find((x) => x.key === 'product');
      return !!it && Number(it.count || 0) > 0;
    });
    // 跳到商品转供应商单，并把当前供应商带过去
    function gotoProductTransfer() {
      const c = supplierBizCheck.value || {};
      try {
        sessionStorage.setItem('retail_tsf_from_supplier', String(c.supplierId || ''));
        sessionStorage.setItem('retail_tsf_from_supplier_name', String(c.supplierName || ''));
      } catch (e) { /* 忽略 */ }
      supplierBizDialog.value = false;
      go('productTransfers');
    }
    // 打开供应商新增/编辑弹窗，先清一次表单再回填
    function showSupplierModal(row) {
      supplierEditing.value = !!row;
      if (!storeOptions.value.length) loadStoreMeta();
      Object.assign(newSupplier, emptySupplier());
      if (row) Object.assign(newSupplier, {
        id: row.id, name: row.name || '', code: row.code || '', supplierType: row.supplierType ?? 1,
        jointDeduct: row.jointDeduct ?? 0, region: row.region || '', mnemonic: row.mnemonic || '',
        contact: row.contact || '', phone: row.phone || '', mobile: row.mobile || '', email: row.email || '',
        fax: row.fax || '', zipcode: row.zipcode || '', address: row.address || '',
        purchaseCycle: row.purchaseCycle ?? 0, deliveryDays: row.deliveryDays ?? 0,
        settleDay: row.settleDay ?? 0, settleDays: row.settleDays ?? 0,
        jointPromoDeduct: row.jointPromoDeduct ?? 0,
        bankName: row.bankName || '', bankOwner: row.bankOwner || '', bankAccount: row.bankAccount || '',
        cashBankName: row.cashBankName || '', cashBankAccount: row.cashBankAccount || '',
        taxNo: row.taxNo || '', licenseNo: row.licenseNo || '',
        settlementType: row.settlementType ?? 1, status: row.status ?? 1,
        storeId: Number(row.storeId || 0),
      });
      supplierTab.value = 0;
      supplierBizUnlocked.value = false; supplierBizCheck.value = null; supplierBizDialog.value = false;
      licForm.licType = 1; licForm.title = ''; licTab.value = 0;
      supplierLicenses.value = []; supplierLogs.value = [];
      supplierModal.value = true;
      if (supplierEditing.value) { loadSupplierLicenses(); loadSupplierLogs(); }
    }
    // 提交供应商：名称必填
    async function submitSupplier() {
      if (!String(newSupplier.name || '').trim()) { showToast('供应商名称不能为空', 'error'); return; }
      try {
        const url = supplierEditing.value ? '/suppliers/' + newSupplier.id : '/suppliers';
        await request(url, { method: supplierEditing.value ? 'PUT' : 'POST', body: JSON.stringify(newSupplier) });
        supplierModal.value = false; showToast('供应商已保存');
        supplierBizUnlocked.value = false;
        loadSuppliers(); loadSupplierPage();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除供应商（二次确认）
    async function removeSupplier(row) {
      if (!await uiConfirm('确定删除供应商「' + row.name + '」吗？')) return;
      try { await request('/suppliers/' + row.id, { method: 'DELETE' }); showToast('已删除'); loadSuppliers(); loadSupplierPage(); }
      catch (e) { showToast(e.message, 'error'); }
    }

