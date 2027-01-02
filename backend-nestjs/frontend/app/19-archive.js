/* ===== 拆分片段：19-archive.js =====
   本段：进销存汇总、门店档案、仓库信息、收付款方式、付款方式门店分配、太米登录状态、POS 登录统计
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 进销存汇总 ----------
    const summaryRows = ref([]); const summaryTotal = ref(0);
    const summaryDate = ref(''); const summaryKeyword = ref('');
    const summaryDateFrom = ref(todayStr()); const summaryDateTo = ref(todayStr()); const summaryCategoryId = ref(''); const summarySku = ref('');
    const summaryIncludeIdle = ref(false);
    // 门店筛选：总部账号默认看全部门店，可单独选一家（门店账号恒为本店，后端按登录门店锁定）
    const summaryStoreId = ref('');
    const summaryPage = ref(1); const summarySize = ref(20);
    // 分页取库存汇总（日结快照）
    async function loadInventorySummary() {
      try {
        const q = new URLSearchParams({ page: summaryPage.value, size: summarySize.value });
        if (summaryIncludeIdle.value) q.set('all', '1');
        if (summaryStoreId.value) q.set('storeId', summaryStoreId.value);
        if (summaryDate.value) q.set('date', summaryDate.value);
        if (summaryKeyword.value) q.set('keyword', summaryKeyword.value);
        if (summaryDateFrom.value) q.set('dateFrom', summaryDateFrom.value);
        if (summaryDateTo.value) q.set('dateTo', summaryDateTo.value);
        if (summaryCategoryId.value) q.set('categoryId', summaryCategoryId.value);
        if (summarySku.value) q.set('sku', summarySku.value);
        const d = await request('/inventory-summary?' + q);
        summaryRows.value = d.records; summaryTotal.value = d.total;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 库存汇总回到第 1 页重查
    function reloadSummary() { summaryPage.value = 1; loadInventorySummary(); }
    // 重置库存汇总筛选（默认今天）
    function resetSummaryFilter() {
      summaryDate.value = ''; summaryKeyword.value = '';
      summaryDateFrom.value = todayStr(); summaryDateTo.value = todayStr();
      summaryCategoryId.value = ''; summarySku.value = '';
      summaryIncludeIdle.value = false;
      summaryStoreId.value = '';
      reloadSummary();
    }
    // 重算某天的库存汇总快照
    async function rebuildSummary() {
      try {
        const d = await request('/inventory-summary/rebuild', { method: 'POST', body: JSON.stringify({ date: summaryDate.value || undefined }) });
        showToast('已重算 ' + d.date + ' 汇总'); loadInventorySummary();
      } catch (e) { showToast(e.message, 'error'); }
    }

    // ---------- 档案管理：门店档案 ----------
    const storeRows = ref([]); const storeTotal = ref(0);
    const storePage = ref(1); const storeSize = ref(20);
    const storeKeyword = ref(''); const storeTypeFilter = ref(''); const storeStatusFilter = ref('');
    const storeTypeOptions = ref([]); const storePropertyOptions = ref([]); const storeCategoryOptions = ref([]);
    const storeOptions = ref([]); const hqExists = ref(false);
    const storeModal = ref(false); const storeEditing = ref(false); const storeTypeModal = ref(false);
    // 新店默认「允许出入库 / 允许零售」全开；「允许配送」是总部/配送中心属性，门店不给默认勾
    const emptyStoreForm = () => ({
      id: null, code: '', name: '', mnemonic: '', region: '', category: '', type: 2, property: '', parentId: '',
      supervisor: '', distributionCenter: '', deliveryCycle: '', deliveryDays: 0,
      useFlag: true, allowInout: true, allowRetail: true, allowDelivery: false,
      negativeStockMode: '同系统设置', documentPrefix: '', roundingMode: '同系统设置',
      requestTimeStart: '', requestTimeEnd: '', status: 1,
      // 1.23.0 要货备货口径：周期 + 到货延迟 + 安全天数 = 覆盖天数（默认 7+1+2）
      requestCycleDays: 7, arriveDelayDays: 1, safeDays: 2,
    });
    const storeForm = reactive(emptyStoreForm());

    // 加载门店类型等门店基础字典
    async function loadStoreMeta() {
      try {
        const meta = await request('/store-types');
        storeTypeOptions.value = meta.types || [];
        storePropertyOptions.value = meta.properties || [];
        storeCategoryOptions.value = meta.categories || [];
        const [opts, page] = await Promise.all([
          request('/stores/options'), request('/stores?size=200'),
        ]);
        storeOptions.value = opts;
        hqExists.value = (page.records || []).some(s => s.type === 1 && (!storeForm.id || s.id !== storeForm.id));
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 分页取门店档案
    async function loadStores(page) {
      try {
        if (page != null) storePage.value = page;
        const q = new URLSearchParams({ page: storePage.value, size: storeSize.value });
        if (storeKeyword.value) q.set('keyword', storeKeyword.value);
        if (storeTypeFilter.value) q.set('type', storeTypeFilter.value);
        if (storeStatusFilter.value !== '') q.set('status', storeStatusFilter.value);
        const d = await request('/stores?' + q);
        storeRows.value = d.records; storeTotal.value = d.total;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 重置门店筛选并回到第 1 页
    function resetStoreFilter() {
      storeKeyword.value = ''; storeTypeFilter.value = ''; storeStatusFilter.value = '';
      loadStores(1);
    }
    // 启用/停用门店
    async function toggleStoreStatus(row) {
      try {
        const next = row.status === 1 ? 0 : 1;
        await request('/stores/' + row.id + '/status', { method: 'PATCH', body: JSON.stringify({ status: next }) });
        showToast(next === 1 ? '门店已启用' : '门店已停用');
        loadStores();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 打开门店类型选择弹窗
    async function showStoreTypePicker() {
      await loadStoreMeta();
      storeTypeModal.value = true;
    }
    // 选定门店类型：总部只能有一个，配送能力默认跟着类型走
    async function chooseStoreType(type) {
      if (type === 1 && hqExists.value) { showToast('总部只能有一个，请先调整已有总部', 'error'); return; }
      storeTypeModal.value = false;
      Object.assign(storeForm, emptyStoreForm(), { type, allowDelivery: type === 1 || type === 4 });
      storeEditing.value = false;
      storeModal.value = true;
    }
    // 打开门店新增/编辑弹窗
    async function showStoreModal(row) {
      await loadStoreMeta();
      Object.assign(storeForm, emptyStoreForm(), {
        id: row.id, code: row.code, name: row.name, mnemonic: row.mnemonic, region: row.region,
        category: row.category || '', type: row.type, property: row.property, parentId: row.parentId || '', supervisor: row.supervisor,
        distributionCenter: row.distributionCenter, deliveryCycle: row.deliveryCycle,
        deliveryDays: row.deliveryDays,
        useFlag: row.status === 1, allowInout: row.allowInout, allowRetail: row.allowRetail,
        // 允许配送是总部/配送中心属性，门店一律显示为未勾选且不可勾
        allowDelivery: (row.type === 1 || row.type === 4) && !!row.allowDelivery, negativeStockMode: row.negativeStockMode,
        documentPrefix: row.documentPrefix, roundingMode: row.roundingMode,
        requestTimeStart: row.requestTimeStart, requestTimeEnd: row.requestTimeEnd, status: row.status,
        requestCycleDays: row.requestCycleDays ?? 7, arriveDelayDays: row.arriveDelayDays ?? 1, safeDays: row.safeDays ?? 2,
      });
      storeEditing.value = true;
      storeModal.value = true;
    }
    // 提交门店档案（启停用标记转成 status）
    async function submitStore() {
      try {
        const body = { ...storeForm, status: storeForm.useFlag ? 1 : 0 };
        if (storeEditing.value) await request('/stores/' + storeForm.id, { method: 'PUT', body: JSON.stringify(body) });
        else await request('/stores', { method: 'POST', body: JSON.stringify(body) });
        storeModal.value = false;
        showToast(storeEditing.value ? '机构已修改' : '机构已新增');
        loadStores(storeEditing.value ? storePage.value : 1);
        loadStoreMeta();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除门店：有销售或库存记录的只能停用
    async function removeStore(row) {
      if (row && row.canDelete === false) {
        showToast('该门店已有销售或库存记录，只能「停用」，不能删除', 'error');
        return;
      }
      if (!await uiConfirm('确定删除机构「' + row.name + '」吗？')) return;
      try {
        await request('/stores/' + row.id, { method: 'DELETE' });
        showToast('机构已删除'); loadStores(); loadStoreMeta();
      } catch (e) { showToast(e.message, 'error'); }
    }

    // ---------- 档案管理：仓库信息 ----------
    const warehouseRows = ref([]); const warehouseTotal = ref(0);
    const warehousePage = ref(1); const warehouseSize = ref(20);
    const warehouseKeyword = ref(''); const warehouseStoreFilter = ref(''); const warehouseCategoryFilter = ref('');
    const warehouseCategoryOptions = ref([]);
    const warehouseModal = ref(false); const warehouseEditing = ref(false);
    // 新建仓库的空表单
    const emptyWarehouseForm = () => ({
      id: null, storeId: '', code: '', name: '', category: '常温仓', area: '', manager: '',
      phone: '', address: '', status: 1, remark: '',
    });
    const warehouseForm = reactive(emptyWarehouseForm());

    // 加载仓库类别与门店下拉
    async function loadWarehouseMeta() {
      try {
        warehouseCategoryOptions.value = await request('/warehouse-categories');
        if (!storeOptions.value.length) await loadStoreMeta();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 分页取仓库列表
    async function loadWarehouses(page) {
      try {
        if (page != null) warehousePage.value = page;
        const q = new URLSearchParams({ page: warehousePage.value, size: warehouseSize.value });
        if (warehouseKeyword.value) q.set('keyword', warehouseKeyword.value);
        if (warehouseStoreFilter.value) q.set('storeId', warehouseStoreFilter.value);
        if (warehouseCategoryFilter.value) q.set('category', warehouseCategoryFilter.value);
        const d = await request('/warehouses?' + q);
        warehouseRows.value = d.records; warehouseTotal.value = d.total;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 打开仓库新增/编辑弹窗
    async function showWarehouseModal(row) {
      await loadWarehouseMeta();
      Object.assign(warehouseForm, emptyWarehouseForm(), row
        ? { id: row.id, storeId: row.storeId || '', code: row.code, name: row.name, category: row.category,
            area: row.area, manager: row.manager, phone: row.phone, address: row.address,
            status: row.status, remark: row.remark }
        : {});
      warehouseEditing.value = !!row;
      warehouseModal.value = true;
    }
    // 提交仓库新增或编辑
    async function submitWarehouse() {
      try {
        if (warehouseEditing.value) await request('/warehouses/' + warehouseForm.id, { method: 'PUT', body: JSON.stringify(warehouseForm) });
        else await request('/warehouses', { method: 'POST', body: JSON.stringify(warehouseForm) });
        warehouseModal.value = false;
        showToast(warehouseEditing.value ? '仓库已修改' : '仓库已新增');
        loadWarehouses(warehouseEditing.value ? warehousePage.value : 1);
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除仓库（二次确认）
    async function removeWarehouse(row) {
      if (!await uiConfirm('确定删除仓库「' + row.name + '」吗？')) return;
      try {
        await request('/warehouses/' + row.id, { method: 'DELETE' });
        showToast('仓库已删除'); loadWarehouses();
      } catch (e) { showToast(e.message, 'error'); }
    }

    // ---------- 档案管理：收付款方式 ----------
    const paymentRows = ref([]); const paymentTotal = ref(0);
    const paymentPage = ref(1); const paymentSize = ref(20);
    const paymentKeyword = ref(''); const paymentStatusFilter = ref('');
    const paymentModal = ref(false); const paymentEditing = ref(false);
    // 新建收付款方式的空表单（含外币折算默认值）
    const emptyPaymentForm = () => ({
      id: null, code: '', name: '', allowRecharge: false, showPos: true, status: 1, sort: 99, remark: '', systemDefault: false,
      channelType: 'cash', fxEnabled: false, fxCurrency: '', fxRate: null, fxDecimals: 2, fxChangeMode: 1,
    });
    const paymentForm = reactive(emptyPaymentForm());

    // 外币折算只对「店内收付」有意义：在线通道收的是通道回传的金额，挂汇率会算错账
    const FX_ALLOWED_TYPES = ['cash', 'member', 'bank', 'other'];
    const fxAllowedForType = computed(() => FX_ALLOWED_TYPES.includes(paymentForm.channelType));
    // 外币金额预期折算：外币 × 汇率
    const fxPreview = (v) => {
      const r = Number(paymentForm.fxRate || 0);
      const n = Number(v || 0) * r;
      return Number.isFinite(n) ? n.toFixed(2) : '0.00';
    };
    // 人民币反算外币金额（按汇率与小数位）
    const fxReverse = (cny) => {
      const r = Number(paymentForm.fxRate || 0);
      if (!(r > 0) || !cny) return '0';
      return (Number(cny) / r).toFixed(Math.max(0, Number(paymentForm.fxDecimals ?? 2)));
    };

    // 分页回收付款方式档案
    async function loadPaymentMethods(page) {
      try {
        if (page != null) paymentPage.value = page;
        const q = new URLSearchParams({ page: paymentPage.value, size: paymentSize.value });
        if (paymentKeyword.value) q.set('keyword', paymentKeyword.value);
        if (paymentStatusFilter.value !== '') q.set('status', paymentStatusFilter.value);
        const d = await request('/payment-methods?' + q);
        paymentRows.value = d.records; paymentTotal.value = d.total;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 打开收付款方式新增/编辑弹窗
    function showPaymentModal(row) {
      Object.assign(paymentForm, emptyPaymentForm(), row
        ? { id: row.id, code: row.code, name: row.name, allowRecharge: row.allowRecharge,
            showPos: row.showPos, status: row.status, sort: row.sort, remark: row.remark,
            systemDefault: row.systemDefault, channelType: row.channelType || 'other',
            fxEnabled: !!row.fxEnabled, fxCurrency: row.fxCurrency || '',
            fxRate: row.fxRate ?? null, fxDecimals: row.fxDecimals ?? 2, fxChangeMode: row.fxChangeMode ?? 1 }
        : {});
      paymentEditing.value = !!row;
      paymentModal.value = true;
    }
    // 提交收付款方式：外币开关打开时必须填币种和汇率，先本地拦住
    async function submitPaymentMethod() {
      // 外币开关打开但缺币种/汇率，先在本地拦住，免得提交上去只回一句参数错误
      if (paymentForm.fxEnabled && fxAllowedForType.value) {
        if (!String(paymentForm.fxCurrency || '').trim()) { showToast('外币折算要填货币单位，如 美元', 'error'); return; }
        if (!(Number(paymentForm.fxRate) > 0)) { showToast('外币折算汇率必须大于 0', 'error'); return; }
      }
      const body = { ...paymentForm, fxEnabled: !!(paymentForm.fxEnabled && fxAllowedForType.value) };
      try {
        if (paymentEditing.value) await request('/payment-methods/' + paymentForm.id, { method: 'PUT', body: JSON.stringify(body) });
        else await request('/payment-methods', { method: 'POST', body: JSON.stringify(body) });
        paymentModal.value = false;
        showToast(paymentEditing.value ? '收付款方式已更新' : '收付款方式已新增');
        loadPaymentMethods(paymentEditing.value ? paymentPage.value : 1);
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 启用/停用或切换显示开关；外币字段要一起回传，否则会被清空
    async function togglePaymentMethod(row, field) {
      const next = field === 'status' ? (row.status === 1 ? 0 : 1) : !row[field];
      // 外币字段要一起回传：后端 updatePaymentMethod 是整体覆盖，漏传会把汇率清零
      const body = { code: row.code, name: row.name, allowRecharge: row.allowRecharge,
        showPos: row.showPos, status: row.status, sort: row.sort, remark: row.remark,
        channelType: row.channelType, fxEnabled: row.fxEnabled, fxCurrency: row.fxCurrency,
        fxRate: row.fxRate, fxDecimals: row.fxDecimals, fxChangeMode: row.fxChangeMode,
        [field]: next };
      try {
        await request('/payment-methods/' + row.id, { method: 'PUT', body: JSON.stringify(body) });
        row[field] = next;
        showToast('配置已更新');
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除收付款方式
    async function removePaymentMethod(row) {
      if (!await uiConfirm('确定删除收付款方式「' + row.name + '」吗？')) return;
      try {
        await request('/payment-methods/' + row.id, { method: 'DELETE' });
        showToast('收付款方式已删除'); loadPaymentMethods();
      } catch (e) { showToast(e.message, 'error'); }
    }

    // ---------- 付款方式 · 门店分配（哪些门店可用 / 门店别名 / 门店专属通道参数） ----------
    const paymentStoresModal = ref(false);
    const paymentStoreMethod = reactive({ id: null, code: '', name: '', hasConfig: false });
    const paymentStoreRows = ref([]);
    const storeParamOpen = ref({});
    // 门店级通道参数的空结构
    const emptyStoreCfg = () => ({
      mode: '', api_url: '', mch_no: '', app_id: '', secret: '', term_id: '', business_source: '',
      shop_id: '', key: '', device: '', base_url: '', shop_no: '', username: '', password: '', ratio: '', notify_url: '',
    });
    // 判断门店参数是否为空（空就表示沿用总部配置）
    const storeCfgIsEmpty = (txt) => !txt || !String(txt).trim() || String(txt).trim() === '{}';
    // 解析门店参数 JSON 文本，坏了给空对象
    function parseCfgText(txt) { try { return txt ? JSON.parse(txt) : {}; } catch (e) { return {}; } }
    // 打开某收付款方式的门店参数配置
    async function showPaymentStores(row) {
      storeParamOpen.value = {};
      try {
        const rows = await request('/payment-methods/' + row.id + '/stores');
        paymentStoreMethod.id = row.id; paymentStoreMethod.code = row.code;
        paymentStoreMethod.name = row.name; paymentStoreMethod.hasConfig = !!row.hasConfig;
        paymentStoreRows.value = rows.map(r => ({
          storeId: r.storeId, storeCode: r.storeCode, storeName: r.storeName,
          enabled: !!r.status, name: r.name || '', configText: r.configText || '',
          config: Object.assign(emptyStoreCfg(), parseCfgText(r.configText)),
        }));
        paymentStoresModal.value = true;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 展开/收起某个门店的参数区
    function toggleStoreParam(row) { storeParamOpen.value[row.storeId] = !storeParamOpen.value[row.storeId]; }
    // 清空某门店的参数，保存后沿用总部配置
    function clearStoreParam(row) {
      row.config = emptyStoreCfg(); row.configText = '';
      showToast('该门店参数已清空，保存后沿用总部配置');
    }
    // 保存各门店的通道启用状态与参数
    async function savePaymentStores() {
      try {
        const stores = paymentStoreRows.value.map(r => ({
          storeId: r.storeId, status: r.enabled ? 1 : 0, name: String(r.name || '').trim(),
          config: paymentStoreMethod.hasConfig ? r.config : null,
        }));
        await request('/payment-methods/' + paymentStoreMethod.id + '/stores', { method: 'PUT', body: JSON.stringify({ stores }) });
        paymentStoresModal.value = false;
        showToast('门店分配已保存');
        loadPaymentMethods(paymentPage.value);
      } catch (e) { showToast(e.message, 'error'); }
    }

    // 支付通道配置（巨彩付 / 萤火虫）：环境切换自动切换域名
    const channelConfigModal = ref(false);
    const channelConfigCode = ref('');
    const channelEnv = ref('test'); // test | production
    const channelPresets = ref({}); // 后端环境预设域名（单一数据源）
    const emptyChannelForm = () => ({
      mode: 'demo', api_url: '', prod_api_url: '', mch_no: '', app_id: '', secret: '', term_id: '88888888',
      business_source: 'A007', shop_id: '', key: '', device: '100101', env: 'sandbox', notify_url: '',
      // 太米积分
      base_url: 'https://gas.taimi100.com', shop_no: '', username: '', password: '', ratio: 1,
      // 太米告警外发：企业微信/钉钉/飞书机器人地址，留空则只在后台页面告警
      alert_webhook: '',
    });
    const channelForm = reactive(emptyChannelForm());
    const currentChannelPreset = computed(() => {
      const p = channelPresets.value[channelConfigCode.value];
      return p ? (p.envs[channelEnv.value] || null) : null;
    });
    // 取各通道的环境参数预设（沙箱/生产）
    async function loadChannelPresets() {
      try { channelPresets.value = await request('/payment-methods/channel-env-presets'); }
      catch (e) { channelPresets.value = {}; }
    }
    // 按当前配置反推所处环境
    function detectChannelEnv(cfg) {
      return (cfg.mode === 'production' || cfg.env === 'production') ? 'production' : 'test';
    }
    // 把某个通道的配置灌进通道配置表单
    async function loadChannelForm(code) {
      const row = paymentRows.value.find(p => p.code === code);
      if (!row) return;
      channelConfigCode.value = code;
      const cfg = Object.assign(emptyChannelForm(), row.config || {});
      Object.assign(channelForm, cfg);
      channelForm.prod_api_url = cfg.prod_api_url || '';
      channelEnv.value = detectChannelEnv(cfg);
      // 库里的老配置可能没有 env 字段（巨彩付早期只存 mode），按 mode 补齐，避免显示「production / sandbox」
      if (!channelForm.env) channelForm.env = channelForm.mode === 'production' ? 'production' : 'sandbox';
      // 域名口径：预设里 editableDomain=false 的通道（巨彩付/萤火虫）一律显示系统固定值，
      // 不信任库里的历史值；允许自填的通道才在「域名为空」时按当前环境补齐。
      const preset = currentChannelPreset.value;
      if (preset?.api_url && !preset.editableDomain) {
        channelForm.api_url = preset.api_url;
      } else if (!channelForm.api_url && preset?.api_url) {
        channelForm.api_url = preset.api_url;
      }
    }
    // 切换支付通道（同一弹窗内切巨彩/聪明付，各自环境自动套用）
    async function switchConfigChannel(code) {
      if (code === channelConfigCode.value) return;
      await loadChannelForm(code);
      // 太米族切通道：验证码和登录提示必须清掉重来，否则会把太米的图当成鲸有米的
      if (isTaimiChannel.value) {
        taimiCaptcha.value = ''; taimiCode.value = ''; taimiMsg.value = ''; taimiMsgType.value = '';
        await loadTaimiStatus();
      }
    }
    // 切换测试/正式环境：模式、渠道号、域名一起切
    // 域名口径（2026-12-27 定死）：巨彩付/萤火虫的网关由系统内置，不给用户填，
    // 也不记忆用户改过的值 —— 手填最容易把 https 写成 http 或漏一个字母，改了就收不到钱。
    // 只有 preset.editableDomain 为 true 的通道才保留「记住用户填的正式域名」这套逻辑。
    function applyChannelEnv(env) {
      const code = channelConfigCode.value;
      const preset = channelPresets.value[code]?.envs?.[env];
      if (!preset) return;
      const editable = !!preset.editableDomain;
      if (code === 'JUCAI') {
        // 离开正式环境前记住用户填写的正式网关域名（仅限允许自填域名的通道）
        if (editable && channelEnv.value === 'production' && env !== 'production' && channelForm.api_url) {
          channelForm.prod_api_url = channelForm.api_url;
        }
        channelForm.mode = preset.mode;
        // 巨彩付以前没写 env，切环境时表单里的 env 留着上一个通道的值，
        // 结果「模式 / 环境」显示成「production / sandbox」这种自相矛盾的样子。
        channelForm.env = preset.env || (env === 'production' ? 'production' : 'sandbox');
        channelForm.business_source = preset.business_source || 'A007';
        if (editable) {
          channelForm.api_url = env === 'production' ? (channelForm.prod_api_url || '') : preset.api_url;
        } else if (preset.api_url) {
          channelForm.api_url = preset.api_url;
        }
      } else {
        channelForm.mode = preset.mode;
        channelForm.env = preset.env || 'sandbox';
        if (preset.api_url) channelForm.api_url = preset.api_url;
      }
      channelEnv.value = env;
    }
    // 打开通道参数配置弹窗（含积分通道登录态）
    async function showChannelConfig(row) {
      taimiCaptcha.value = ''; taimiCode.value = '';
      if (!Object.keys(channelPresets.value).length) await loadChannelPresets();
      await loadChannelForm(row.code);
      if (row.code === 'TAIMI' || row.code === 'JINGYOUMI') await loadTaimiStatus();
      channelConfigModal.value = true;
    }
    // 保存通道配置
    async function submitChannelConfig() {
      try {
        const row = paymentRows.value.find(p => p.code === channelConfigCode.value);
        const body = { allowRecharge: row.allowRecharge, showPos: row.showPos, status: row.status,
          sort: row.sort, remark: row.remark, config: { ...channelForm } };
        await request('/payment-methods/' + row.id, { method: 'PUT', body: JSON.stringify(body) });
        channelConfigModal.value = false;
        showToast('通道配置已保存'); loadPaymentMethods();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // ---------- 太米积分：登录状态 / 图形验证码 / 登录 ----------
    const taimiStatus = reactive({ enabled: false, mode: 'demo', ratio: 1, baseUrl: '', shopNo: '',
      username: '', hasPassword: false, configured: false, loggedIn: false, shopName: '', loginAt: null });
    const taimiCaptcha = ref('');
    const taimiCaptchaMime = ref('image/png');
    const taimiCaptchaLoading = ref(false);
    const taimiCode = ref('');
    const taimiLogging = ref(false);
    const taimiMsg = ref('');
    const taimiMsgType = ref('');
    // 后台通道配置弹窗当前看的通道（TAIMI / JINGYOUMI），所有太米族接口都带这个 ch
    const channelChCode = computed(() => channelConfigCode.value || 'TAIMI');
    const isTaimiChannel = computed(() => ['TAIMI', 'JINGYOUMI'].includes(channelConfigCode.value));
    const channelConfigName = computed(() => (channelConfigCode.value === 'JINGYOUMI' ? '鲸有米'
      : (channelConfigCode.value === 'TAIMI' ? '太米积分'
        : (channelConfigCode.value === 'JUCAI' ? '巨彩付' : '萤火虫'))));
    // 取积分通道当前登录态；未配置时接口也给默认值，失败忽略
    async function loadTaimiStatus() {
      try { Object.assign(taimiStatus, await request('/taimi/status?ch=' + encodeURIComponent(channelChCode.value))); }
      catch (e) { /* 未配置时接口也会返回默认状态，失败忽略 */ }
    }
    // 用已保存的登录去太米后台首页读店铺名（不用重输验证码）
    const taimiShopNameBusy = ref(false);
    async function refreshTaimiShopName() {
      if (taimiShopNameBusy.value) return;
      taimiShopNameBusy.value = true;
      try {
        const d = await request('/taimi/shopname', { method: 'POST', body: JSON.stringify({ ch: channelChCode.value }) });
        await loadTaimiStatus();
        if (d && d.shopName) showToast('已读取店铺名：' + d.shopName);
        else showToast('没读到店铺名：' + channelConfigName.value + '登录可能已失效，请重新输验证码登录', 'error');
      } catch (e) {
        showToast('读取店铺名失败：' + e.message, 'error');
      } finally { taimiShopNameBusy.value = false; }
    }
    // 只换图，不落盘配置（验证码填错后自动刷新用）
    async function fetchTaimiCaptcha() {
      const d = await request('/taimi/captcha', { method: 'POST', body: JSON.stringify({ ch: channelChCode.value }) });
      taimiCaptcha.value = d.image;
      taimiCaptchaMime.value = d.mime || 'image/png';
      taimiCode.value = '';
    }
    // 刷新积分通道图形验证码
    async function refreshTaimiCaptcha() {
      taimiCaptchaLoading.value = true;
      taimiMsg.value = ''; taimiMsgType.value = '';
      try {
        // 先落盘当前表单，否则后端取到的是旧账号密码
        const row = paymentRows.value.find(p => p.code === channelChCode.value);
        if (row) {
          await request('/payment-methods/' + row.id, {
            method: 'PUT', body: JSON.stringify({ allowRecharge: row.allowRecharge, showPos: row.showPos,
              status: row.status, sort: row.sort, remark: row.remark, config: { ...channelForm } }),
          });
          loadPaymentMethods();
          await loadTaimiStatus();
        }
        await fetchTaimiCaptcha();
      } catch (e) { taimiMsg.value = '获取验证码失败：' + e.message; taimiMsgType.value = 'error'; }
      finally { taimiCaptchaLoading.value = false; }
    }
    // 提交积分通道后台登录
    async function submitTaimiLogin() {
      if (!taimiCode.value.trim()) { taimiMsg.value = '请先输入图形验证码'; taimiMsgType.value = 'error'; return; }
      taimiLogging.value = true;
      taimiMsg.value = '正在登录' + channelConfigName.value + '后台，请稍候…'; taimiMsgType.value = 'info';
      try {
        const r = await request('/taimi/login', { method: 'POST', body: JSON.stringify({ ch: channelChCode.value, verifyCode: taimiCode.value.trim() }) });
        taimiCaptcha.value = ''; taimiCode.value = '';
        await loadTaimiStatus();
        taimiMsg.value = '登录成功' + (r.shopName ? '：' + r.shopName : '') + '，可在收银台使用' + channelConfigName.value + '收款';
        taimiMsgType.value = 'ok';
        loadPaymentMethods();
      } catch (e) {
        taimiMsg.value = '登录失败：' + e.message;
        taimiMsgType.value = 'error';
        // 验证码类错误直接换一张图，省得用户再点
        if (/验证码/.test(e.message || '')) {
          try { await fetchTaimiCaptcha(); } catch (err) { /* 换图失败保留错误提示 */ }
        }
      }
      finally { taimiLogging.value = false; }
    }

    // ---------- POS 管理：各门店收银台登录统计 ----------
    const posStats = reactive({ storeCount: 0, loginStoreCount: 0, loginTotal: 0, loginToday: 0, onlineCount: 0, cashierToday: 0 });
    const posStoreRows = ref([]); const posStoreTotal = ref(0);
    const posStorePage = ref(1); const posStoreSize = ref(20);
    const posStoreKeyword = ref('');
    const posLogRows = ref([]); const posLogTotal = ref(0);
    const posLogPage = ref(1); const posLogSize = ref(20);
    const posLogKeyword = ref(''); const posLogStoreFilter = ref('');
    const posLogOnlineOnly = ref(false); const posLogDateFrom = ref(''); const posLogDateTo = ref('');
    const posTab = ref('stores');

    // 加载收银台在线概况与门店统计
    async function loadPosManagement() {
      try { Object.assign(posStats, await request('/pos-login/summary')); }
      catch (e) { showToast(e.message, 'error'); }
      loadPosStoreStats(1);
      loadPosLoginLogs(1);
    }
    // 分页取各门店收银台在线/登录统计
    async function loadPosStoreStats(page) {
      try {
        if (page != null) posStorePage.value = page;
        const q = new URLSearchParams({ page: posStorePage.value, size: posStoreSize.value });
        if (posStoreKeyword.value) q.set('keyword', posStoreKeyword.value);
        const d = await request('/pos-login/stores?' + q);
        const hq = d.headquarters ? [d.headquarters] : [];
        posStoreRows.value = [...hq, ...d.records];
        posStoreTotal.value = d.total + hq.length;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 重置收银台门店统计筛选
    function resetPosStoreFilter() { posStoreKeyword.value = ''; loadPosStoreStats(1); }
    // 分页取收银台登录日志
    async function loadPosLoginLogs(page) {
      try {
        if (page != null) posLogPage.value = page;
        const q = new URLSearchParams({ page: posLogPage.value, size: posLogSize.value });
        if (posLogKeyword.value) q.set('keyword', posLogKeyword.value);
        if (posLogStoreFilter.value !== '') q.set('storeId', posLogStoreFilter.value);
        if (posLogOnlineOnly.value) q.set('online', '1');
        if (posLogDateFrom.value) q.set('dateFrom', posLogDateFrom.value);
        if (posLogDateTo.value) q.set('dateTo', posLogDateTo.value);
        const d = await request('/pos-login/logs?' + q);
        posLogRows.value = d.records; posLogTotal.value = d.total;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 重置收银台登录日志筛选
    function resetPosLogFilter() {
      posLogKeyword.value = ''; posLogStoreFilter.value = ''; posLogOnlineOnly.value = false;
      posLogDateFrom.value = ''; posLogDateTo.value = '';
      loadPosLoginLogs(1);
    }
    // 从门店统计跳到该门店的登录日志
    function filterStoreLog(row) {
      posLogStoreFilter.value = String(row.storeId);
      posTab.value = 'logs';
      loadPosLoginLogs(1);
    }

