/* ===== 拆分片段：07a-product-status.js =====
   本段：商品状态流转（新品/正常/停售/停购/淘汰）、商品设置与建码规则、初始化锁
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 商品档案：商品设置（全局规则） ----------
    const settingsItems = ref([]);
    const settingsForm = reactive({});
    // ---------- 商品档案：商品状态设置（五级生命周期） ----------
    // 1新品 2正常 3停购 4停售 5淘汰：停购只停采购、停售与淘汰不可销售
    const STATUS_LABELS = { 1: '新品', 2: '正常', 3: '停购', 4: '停售', 5: '淘汰' };
    const STATUS_RULE_DESC = { 1: '未处理', 2: '0 销售', 3: '0 销售', 4: '未处理且库存为 0' };
    // 商品状态值 → 中文标签（默认按正常）
    function statusLabel(v) { return STATUS_LABELS[Number(v) || 2] || '正常'; }
    // 商品状态 → 处理建议文案
    function statusRuleDesc(v) { return STATUS_RULE_DESC[Number(v)] || '未处理'; }
    /** 列表里一键流转：新品→正常，正常→停售，停购→停售，停售/淘汰→正常 */
    function statusActionText(v) {
      const n = Number(v) || 2;
      if (n === 1) return '转正';
      if (n === 2) return '停售';
      if (n === 3) return '转停售';
      if (n === 4) return '恢复';
      return '恢复';
    }
    // 一键流转的目标状态：新品→正常、正常→停售、停购→停售、停售/淘汰→正常
    function statusActionTarget(v) {
      const n = Number(v) || 2;
      if (n === 1) return 2;
      if (n === 2) return 4;
      if (n === 3) return 4;
      return 2;
    }

    const statusRules = ref([]);
    const statusCounts = ref({});
    const statusConfirmMode = ref('manual');
    const statusPendingOverdue = ref(0);
    const pendingRows = ref([]); const pendingTotal = ref(0);
    const pendingPage = ref(1); const pendingSize = ref(20);
    const pendingKeyword = ref(''); const pendingTarget = ref(''); const pendingOverdueOnly = ref(false);

    // 把后端下发的状态规则、各状态数量、确认模式写进页面状态
    function applyStatusDescribe(d) {
      statusRules.value = (d.rules || []).map((r) => ({ ...r }));
      statusCounts.value = d.statusCounts || {};
      statusConfirmMode.value = d.confirmMode || 'manual';
      statusPendingOverdue.value = Number(d.pendingOverdue || 0);
    }
    // 加载商品状态规则
    async function loadStatusSetting() {
      try {
        applyStatusDescribe(await request('/product-status/rules'));
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 保存商品状态规则（确认模式 + 各状态是否允许售卖）
    async function saveStatusRules() {
      try {
        const body = {
          confirmMode: statusConfirmMode.value,
          rules: statusRules.value.map((r) => ({
            status: r.status, enabled: !!r.enabled, autoTip: !!r.autoTip,
            keepDays: Number(r.keepDays) || 30, nextStatus: r.nextStatus == null ? null : Number(r.nextStatus),
            aheadDays: Number(r.aheadDays) || 0,
          })),
        };
        applyStatusDescribe(await request('/product-status/rules', { method: 'PUT', body: JSON.stringify(body) }));
        showToast('商品状态规则已保存，下次扫描按新规则执行');
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 手动触发一次商品状态巡检（临期/零销售等），结果直接回填页面
    async function scanProductStatus() {
      try {
        const d = await request('/product-status/scan', { method: 'POST' });
        applyStatusDescribe(d);
        showToast(`扫描完成：新增待确认 ${d.created} 条${d.applied ? '，自动流转 ' + d.applied + ' 个商品' : ''}`);
        loadStatusPending(1);
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 分页取「待确认」的状态变更记录
    async function loadStatusPending(page) {
      if (page) pendingPage.value = page;
      try {
        const q = new URLSearchParams({
          page: String(pendingPage.value), size: String(pendingSize.value),
        });
        if (pendingKeyword.value) q.set('keyword', pendingKeyword.value);
        if (pendingTarget.value) q.set('status', String(pendingTarget.value));
        if (pendingOverdueOnly.value) q.set('overdue', '1');
        const d = await request('/product-status/pending?' + q.toString());
        pendingRows.value = d.records || [];
        pendingTotal.value = Number(d.total || 0);
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 刷新状态规则、数量统计与待确认列表
    async function refreshStatusAll() {
      await loadStatusSetting();
      loadStatusPending();
    }
    // 确认一条待确认的状态变更，按建议状态生效
    async function confirmPending(row) {
      try {
        await request('/product-status/pending/' + row.id + '/confirm', { method: 'POST' });
        showToast(`「${row.productName}」已转为${row.toStatusLabel}`);
        refreshStatusAll(); loadProducts();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 忽略一条待确认的状态变更，不改商品状态
    async function ignorePending(row) {
      try {
        await request('/product-status/pending/' + row.id + '/ignore', { method: 'POST' });
        showToast('已忽略该条待确认数据');
        refreshStatusAll();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 一键确认全部待确认记录
    async function confirmAllPending() {
      try {
        const d = await request('/product-status/pending/confirm-all', {
          method: 'POST',
          body: JSON.stringify({ keyword: pendingKeyword.value || '', status: pendingTarget.value || '' }),
        });
        showToast(`已确认 ${d.confirmed} 条`);
        refreshStatusAll(); loadProducts();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 直接把某个商品的状态改成指定值
    async function setProductStatus(row, status) {
      try {
        await request('/product-status/set', { method: 'POST', body: JSON.stringify({ productIds: [row.id], status }) });
        showToast(`「${row.name}」状态已改为${statusLabel(status)}`);
        loadProducts();
      } catch (e) { showToast(e.message, 'error'); }
    }

    // 加载商品相关设置项（开关类）与当前值
    async function loadProductSettings() {
      try {
        const d = await request('/product-settings');
        settingsItems.value = d.items;
    // 保存商品设置：只提交表单里出现的键
        Object.keys(settingsForm).forEach((k) => delete settingsForm[k]);
        Object.assign(settingsForm, d.values);
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 保存商品相关设置项
    async function saveProductSettings() {
      try {
        const body = {};
        settingsItems.value.forEach((it) => { body[it.key] = settingsForm[it.key]; });
        const d = await request('/product-settings', { method: 'PUT', body: JSON.stringify(body) });
        Object.assign(settingsForm, d.values);
        showToast('商品设置已保存，规则立即生效');
      } catch (e) { showToast(e.message, 'error'); }
    }

    // ---------- 初始化设置（建码规则） ----------
    const INIT_STEPS = [
      { no: '01', name: '类别编码', key: 'category' },
      { no: '02', name: '商品编码', key: 'product' },
      { no: '03', name: '供应商编码', key: 'supplier' },
      { no: '04', name: '客户编码', key: 'customer' },
      { no: '05', name: '会员号', key: 'member_no' },
      { no: '06', name: '会员卡号', key: 'member_card' },
      // 1.46.0：成本核算方式也算「初始化」决策，列进步骤条一眼看全
      { no: '07', name: '成本核算', key: 'cost' },
    ];
    const initCfg = ref(null);
    const initSamples = ref({});
    const initLoading = ref(false);
    // 加载初始化保护设置（是否已初始化、是否锁定）
    async function loadInitSetting() {
      initLoading.value = true;
      try {
        const d = await request('/init/settings');
        initCfg.value = d.config;
        initSamples.value = d.samples || {};
      } catch (e) { showToast(e.message, 'error'); }
      initLoading.value = false;
    }
    // 保存初始化保护设置
    async function saveInitSetting() {
      if (!initCfg.value) return;
      initLoading.value = true;
      try {
        const d = await request('/init/settings', { method: 'PUT', body: JSON.stringify({ config: initCfg.value }) });
        initCfg.value = d.config;
        initSamples.value = d.samples || {};
        showToast('建码规则已保存，新增档案立即按新规则发号');
      } catch (e) { showToast(e.message, 'error'); }
      initLoading.value = false;
    }
    // 开/关初始化锁定：已锁定时要二次确认才能解开，防止误重新初始化
    async function toggleInitLock() {
      if (!initCfg.value) return;
      const locked = !!initCfg.value.initLocked;
      const ok = await uiConfirm(locked
        ? '解锁后可以重新修改前缀、前缀来源和级数，历史编码不会重排。确定解锁？'
        : '锁定后前缀、前缀来源、级数都不能再改，只能把流水位数放宽（加长）。确定锁定？',
        { title: locked ? '解锁初始化设置' : '锁定初始化设置', confirmText: locked ? '解锁' : '锁定设置' });
      if (!ok) return;
      initLoading.value = true;
      try {
        const d = await request('/init/lock', { method: 'POST', body: JSON.stringify({ locked: !locked }) });
        initCfg.value = d.config;
        initSamples.value = d.samples || {};
        showToast(!locked ? '建码规则已锁定' : '已解锁，可以重新调整规则');
      } catch (e) { showToast(e.message, 'error'); }
      initLoading.value = false;
    }
    // 秤码试算：按当前选的前缀 / 规则 / 单位，算出电子秤实际会打出来的码，
    // 调秤的时候照着这个码在秤上打一张，扫一下就知道对不对。
    const scaleSampleCodes = computed(() => {
      const pf = String(settingsForm.productScaleBarcodePrefix || '22');
      const rule13 = String(settingsForm.productScaleBarcodeRule || '13_weight');
      const rule18 = String(settingsForm.productScale18Rule || '18_amount_weight');
      const unit = String(settingsForm.productScaleWeightUnit || 'kg');
      const per = { kg: 1000, '500g': 500, '100g': 100, '50g': 50, '10g': 10, g: 1 }[unit] || 1000;
      const pad = (n) => String(n).padStart(5, '0');
      const plu = '00001';                       // 生鲜第一个商品（当季小白菜）的 5 位码
      const w = pad(Math.round(1.234 * per));    // 1.234kg 在当前单位下的数值
      const a = pad(1234);                       // 12.34 元
      const chk = (body) => {
        let s = 0;
        for (let i = 0; i < body.length; i++) { const d = +body[i]; s += i % 2 === 0 ? d : d * 3; }
        return body + String((10 - (s % 10)) % 10);
      };
      const list = [];
      const add = (name, body) => { const code = chk(body); if (!list.some((x) => x.code === code)) list.push({ name, code }); };
      // 13 位按「13位规则」、18 位按「18位规则」各出一张，两种秤都能照着核对
      if (rule13 === '13_amount') add('13 位 金额码（12.34 元）', pf + plu + a);
      else add('13 位 重量码（1.234kg）', pf + plu + w);
      if (rule18 === '18_weight_amount') add('18 位 重量+金额（1.234kg / 12.34 元）', pf + plu + w + a);
      else add('18 位 金额+重量（12.34 元 / 1.234kg）', pf + plu + a + w);
      return list;
    });

