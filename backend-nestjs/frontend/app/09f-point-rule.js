/* ===== 拆分片段：09f-point-rule.js =====
   本段：积分规则：积分获取规则与积分抵现规则（适用范围、有效期、启停）
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 会员管理 / 积分规则（2.5） ----------
    // 一张表管「怎么给分」，另一张管「多少分当 1 元花」；收银台的积分抵现按钮按抵现规则自动算额度
    const pointTab = ref('earn');
    const ppRows = ref([]); const ppKeyword = ref('');
    const ppDeductRows = ref([]); const ppGlobalPerYuan = ref(0);
    const ppScopes = ref([
      { value: 1, name: '全部商品' }, { value: 2, name: '按品类' }, { value: 3, name: '按品牌' },
      { value: 4, name: '指定商品' }, { value: 5, name: '按供应商' },
    ]);
    const ppCategories = ref([]);
    const ppWeekOptions = [
      { value: 1, name: '周一' }, { value: 2, name: '周二' }, { value: 3, name: '周三' },
      { value: 4, name: '周四' }, { value: 5, name: '周五' }, { value: 6, name: '周六' }, { value: 7, name: '周日' },
    ];
    const ppModal = ref(false); const ppEditing = ref(false);
    const ppForm = reactive({
      id: null, name: '', memberCategoryIds: [], scopeType: 1, scopeIds: [],
      earnMode: 1, earnRate: 1, earnMultiple: 1,
      dayType: 0, weekdays: [], startDate: '', endDate: '',
      minAmount: 0, noPoints: false, storeScope: 1, storeIds: [],
      priority: 100, status: 1, remark: '',
    });
    const ppDeductModal = ref(false); const ppDeductEditing = ref(false);
    const ppDeductForm = reactive({
      id: null, name: '', memberCategoryIds: [], pointsPerYuan: 100, minPoints: 0,
      maxRatio: 100, maxAmount: 0, storeScope: 1, storeIds: [], priority: 100, status: 1, remark: '',
    });
    // 积分规则适用范围的类型 code → 档案种类
    const ppScopeKindOf = (t) => ({ 2: 'category', 3: 'brand', 4: 'product', 5: 'supplier' }[Number(t)] || '');
    // 适用范围类型 → 中文名（品类/品牌/商品/供应商）
    const ppScopeTitleOf = (t) => ({ 2: '品类', 3: '品牌', 4: '商品', 5: '供应商' }[Number(t)] || '');
    const ppScopePickerTitle = computed(() => ppScopeTitleOf(ppForm.scopeType));
    const ppScopePicked = computed(() => {
      const kind = ppScopeKindOf(ppForm.scopeType);
      return (ppForm.scopeIds || []).map((id) => ({ id: Number(id), name: cpNameOf(kind, id) }));
    });
    const ppDeductRateText = computed(() => {
      const n = Number(ppDeductForm.pointsPerYuan);
      return n > 0 ? `${n} 分 = ¥1，即 1 分抵 ¥${(1 / n).toFixed(4)}` : '—';
    });
    const pointEarnPreviewText = computed(() => {
      const r = Number(ppForm.earnRate) || 0;
      const m = Number(ppForm.earnMultiple) || 1;
      if (Number(ppForm.earnMode) === 2) return `买 3 件得 ${Math.floor(3 * r * m)} 分（每件 ${r} 分 × ${m} 倍）`;
      return `买 ¥100 得 ${Math.floor(100 * r * m)} 分（每元 ${r} 分 × ${m} 倍）`;
    });
    // 积分规则适用范围文案：全部商品还是指定 N 项
    function pointScopeText(r) {
      const t = Number(r.scopeType);
      const n = (r.scopeIds || []).length;
      if (t === 1) return '全部商品';
      const label = { 2: '按品类', 3: '按品牌', 4: '指定商品', 5: '按供应商' }[t] || '范围';
      const names = (r.scopeNames || []).slice(0, 2).join('、');
      return `${label}（${n}）` + (names ? '：' + names + (n > 2 ? ' 等' : '') : '');
    }
    // 积分获取规则文案：每元几分 / 每件几分 / 不积分
    function pointEarnText(r) {
      if (r.noPoints) return '不积分';
      const rate = Number(r.earnRate) || 0;
      return Number(r.earnMode) === 2 ? `每件 ${rate} 分` : `每元 ${rate} 分`;
    }
    // 积分有效期文案：长期、按周、按月
    function pointDayText(r) {
      const t = Number(r.dayType);
      if (t === 0) return '长期有效';
      if (t === 1) return '每周 ' + (r.weekdays || []).map((w) => (ppWeekOptions.find((x) => x.value === Number(w)) || {}).name || '').filter(Boolean).join('、');
      return `${r.startDate || ''} ~ ${r.endDate || ''}`;
    }
    // 切积分「获取规则 / 抵现规则」页签并取数
    function switchPointTab(tab) {
      pointTab.value = tab === 'deduct' ? 'deduct' : 'earn';
      if (pointTab.value === 'earn') loadPointRules(); else loadDeductRules();
    }
    // 取会员类别（积分规则适用范围用），已取过就复用
    async function loadPpCategories() {
      if (ppCategories.value.length) return;
      try {
        const d = await request('/member-categories');
        ppCategories.value = (d.records || []).map((c) => ({ id: Number(c.id), name: c.name }));
      } catch (e) { ppCategories.value = []; }
    }
    // 分页取积分获取规则
    async function loadPointRules() {
      try {
        const q = new URLSearchParams();
        if (ppKeyword.value) q.set('keyword', ppKeyword.value);
        const d = await request('/points/rules?' + q);
        ppRows.value = d.records || [];
        if (Array.isArray(d.scopes) && d.scopes.length) ppScopes.value = d.scopes;
        loadPpCategories();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 取积分抵现规则列表
    async function loadDeductRules() {
      try {
        const d = await request('/points/deduct-rules');
        ppDeductRows.value = d.records || [];
        ppGlobalPerYuan.value = Number(d.globalPointsPerYuan) || 0;
        loadPpCategories();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 打开积分规则弹窗：编辑回填，新建给默认值
    function showPointRuleModal(row) {
      ppEditing.value = !!row;
      Object.assign(ppForm, row ? {
        id: row.id, name: row.name,
        memberCategoryIds: (row.memberCategoryIds || []).map(Number),
        scopeType: row.scopeType, scopeIds: (row.scopeIds || []).map(Number),
        earnMode: row.earnMode, earnRate: row.earnRate, earnMultiple: row.earnMultiple,
        dayType: row.dayType, weekdays: (row.weekdays || []).map(Number),
        startDate: row.startDate || '', endDate: row.endDate || '',
        minAmount: row.minAmount, noPoints: !!row.noPoints,
        storeScope: row.storeScope, storeIds: (row.storeIds || []).map(Number),
        priority: row.priority, status: row.status, remark: row.remark || '',
      } : {
        id: null, name: '', memberCategoryIds: [], scopeType: 1, scopeIds: [],
        earnMode: 1, earnRate: 1, earnMultiple: 1,
        dayType: 0, weekdays: [], startDate: '', endDate: '',
        minAmount: 0, noPoints: false, storeScope: 1, storeIds: [],
        priority: 100, status: 1, remark: '',
      });
      // 回显范围名称：把 ID 换成名字，chips 才不是 #123
      if (row && Number(row.scopeType) !== 1) {
        const kind = ppScopeKindOf(row.scopeType);
        request('/points/scope-names?scopeType=' + row.scopeType + '&ids=' + (row.scopeIds || []).join(','))
          .then((d) => (d.records || []).forEach((x) => cpCacheName(kind, x.id, x.name))).catch(() => {});
      }
      loadPpCategories();
      ppModal.value = true;
    }
    // 提交积分规则：名称必填，指定范围时必须选具体对象
    async function submitPointRule() {
      const f = ppForm;
      if (!String(f.name || '').trim()) { showToast('请填写规则名称', 'error'); return; }
      if (Number(f.scopeType) !== 1 && !(f.scopeIds || []).length) { showToast('请选择适用范围', 'error'); return; }
      try {
        const body = {
          name: f.name, memberCategoryIds: f.memberCategoryIds || [],
          scopeType: f.scopeType, scopeIds: f.scopeIds || [],
          earnMode: f.earnMode, earnRate: f.earnRate, earnMultiple: f.earnMultiple,
          dayType: f.dayType, weekdays: f.weekdays || [],
          startDate: f.startDate || null, endDate: f.endDate || null,
          minAmount: f.minAmount, noPoints: !!f.noPoints,
          storeScope: f.storeScope, storeIds: f.storeIds || [],
          priority: f.priority, status: f.status, remark: f.remark,
        };
        if (f.id) await request('/points/rules/' + f.id, { method: 'PUT', body: JSON.stringify(body) });
        else await request('/points/rules', { method: 'POST', body: JSON.stringify(body) });
        ppModal.value = false;
        showToast('积分规则已保存');
        loadPointRules();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 启用/停用积分规则
    async function togglePointRule(r) {
      try {
        await request('/points/rules/' + r.id + '/status', { method: 'POST', body: JSON.stringify({ status: Number(r.status) === 1 ? 0 : 1 }) });
        loadPointRules();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除积分规则
    /* 坑：删除类确认原来用浏览器原生 confirm()，嵌入式 / 自助机浏览器会被宿主吞掉，
       看着像点了没反应；统一换成站内确认框，样式与其他单据一致，键盘也能答。 */
    async function removePointRule(r) {
      if (!await uiConfirm('删除积分规则「' + r.name + '」？',
        { title: '删除积分规则', confirmText: '删除', cancelText: '取消' })) return;
      try {
        await request('/points/rules/' + r.id, { method: 'DELETE' });
        showToast('已删除');
        loadPointRules();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 打开积分抵现规则弹窗：编辑回填
    function showPointDeductModal(row) {
      ppDeductEditing.value = !!row;
      Object.assign(ppDeductForm, row ? {
        id: row.id, name: row.name,
        memberCategoryIds: (row.memberCategoryIds || []).map(Number),
        pointsPerYuan: row.pointsPerYuan, minPoints: row.minPoints,
        maxRatio: row.maxRatio, maxAmount: row.maxAmount,
        storeScope: row.storeScope, storeIds: (row.storeIds || []).map(Number),
        priority: row.priority, status: row.status, remark: row.remark || '',
      } : {
        id: null, name: '', memberCategoryIds: [], pointsPerYuan: 100, minPoints: 0,
        maxRatio: 100, maxAmount: 0, storeScope: 1, storeIds: [], priority: 100, status: 1, remark: '',
      });
      loadPpCategories();
      ppDeductModal.value = true;
    }
    // 提交积分抵现规则
    async function submitPointDeduct() {
      const f = ppDeductForm;
      if (!String(f.name || '').trim()) { showToast('请填写规则名称', 'error'); return; }
      try {
        const body = {
          name: f.name, memberCategoryIds: f.memberCategoryIds || [],
          pointsPerYuan: f.pointsPerYuan, minPoints: f.minPoints,
          maxRatio: f.maxRatio, maxAmount: f.maxAmount,
          storeScope: f.storeScope, storeIds: f.storeIds || [],
          priority: f.priority, status: f.status, remark: f.remark,
        };
        if (f.id) await request('/points/deduct-rules/' + f.id, { method: 'PUT', body: JSON.stringify(body) });
        else await request('/points/deduct-rules', { method: 'POST', body: JSON.stringify(body) });
        ppDeductModal.value = false;
        showToast('抵现规则已保存');
        loadDeductRules();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 启用/停用积分抵现规则
    async function togglePointDeduct(r) {
      try {
        await request('/points/deduct-rules/' + r.id + '/status', { method: 'POST', body: JSON.stringify({ status: Number(r.status) === 1 ? 0 : 1 }) });
        loadDeductRules();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除积分抵现规则
    async function removePointDeduct(r) {
      if (!await uiConfirm('删除抵现规则「' + r.name + '」？',
        { title: '删除积分抵现规则', confirmText: '删除', cancelText: '取消' })) return;
      try {
        await request('/points/deduct-rules/' + r.id, { method: 'DELETE' });
        showToast('已删除');
        loadDeductRules();
      } catch (e) { showToast(e.message, 'error'); }
    }
    /** 积分规则里的选择器：复用券的通用选择器，写入目标换成积分规则表单 */
    function openPpPicker(target, owner) {
      const kind = target === 'store' ? 'store' : ppScopeKindOf(ppForm.scopeType);
      if (!kind) { showToast('先选择适用范围类型', 'error'); return; }
      openCpPicker(kind, target === 'store' ? 'store' : 'scope', owner === 'deduct' ? 'ppDeduct' : 'pp');
    }
    // 从适用范围里去掉一项
    function removePpScope(id) {
      ppForm.scopeIds = (ppForm.scopeIds || []).filter((x) => Number(x) !== Number(id));
    }

    // 按关键词取会员类别列表
    async function loadMemberCategories() {
      try {
        const q = new URLSearchParams();
        if (mcKeyword.value) q.set('keyword', mcKeyword.value);
        const d = await request('/member-categories?' + q);
        mcRows.value = d.records || [];
        if (Array.isArray(d.cardTypes) && d.cardTypes.length) mcCardTypes.value = d.cardTypes;
        if (Array.isArray(d.memberTypes) && d.memberTypes.length) mcMemberTypes.value = d.memberTypes;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 打开会员类别弹窗：编辑回填，新建按最大排序号往后排
    function showMcModal(row) {
      mcEditing.value = !!row;
      const nextSort = mcRows.value.reduce((m, r) => Math.max(m, Number(r.sort) || 0), 0) + 1;
      Object.assign(mcForm, {
        id: row?.id || null,
        code: row?.code || '',
        name: row?.name || '',
        memberType: row?.memberType || 1,
        allowDiscount: row ? !!row.allowDiscount : true,
        allowPoints: row ? !!row.allowPoints : true,
        allowStoredValue: row ? !!row.allowStoredValue : true,
        discountType: row?.discountType || 1,
        priceLevel: row?.priceLevel || 1,
        discountRate: row?.discountRate && row.discountRate < 100 ? Number(row.discountRate) : 95,
        pointsThreshold: row?.pointsThreshold || 0,
        scopeType: row?.scopeType || 1,
        scopeStoreIds: row?.scopeStoreIds?.length ? row.scopeStoreIds.map(Number) : [],
        memberDayEnabled: !!row?.memberDayEnabled,
        memberDayWeekdays: row?.memberDayWeekdays?.length ? row.memberDayWeekdays.map(Number) : [],
        memberDayDiscount: Number(row?.memberDayDiscount) || 0,
        memberDayPriceLevel: Number(row?.memberDayPriceLevel) || 0,
        memberDayPointsMultiple: Number(row?.memberDayPointsMultiple) || 1,
        cardTypes: row?.cardTypes?.length ? row.cardTypes.slice() : ['barcode'],
        status: row ? row.status : 1,
        sort: row ? row.sort : nextSort,
        remark: row?.remark || '',
      });
      mcMonthDaysText.value = row?.memberDayMonthdays?.length ? row.memberDayMonthdays.join(',') : '';
      loadMcStores();
      mcModal.value = true;
    }
    // 提交会员类别：名称必填、至少一种卡类型、折扣配置要合法
    async function submitMemberCategory() {
      if (!mcForm.name.trim()) { showToast('请填写类别名称', 'error'); return; }
      if (!mcForm.cardTypes.length) { showToast('请至少选择一种卡类型', 'error'); return; }
      if (mcForm.allowDiscount && mcForm.discountType === 2) {
        const r = Number(mcForm.discountRate);
        if (!(r > 0 && r < 100)) { showToast('折扣率需在 1~99.9 之间（85 表示 8.5 折）', 'error'); return; }
      }
      if (mcForm.allowDiscount && mcForm.scopeType === 2 && !mcForm.scopeStoreIds.length) {
        showToast('适用范围选择「指定机构」时，请至少勾选一个机构', 'error'); return;
      }
      // 会员日：开了就得有日子、折扣不能填成 100 及以上、倍数不能超过 99
      const mDays = parseDayList(mcMonthDaysText.value);
      if (mcForm.memberDayEnabled && !mcForm.memberDayWeekdays.length && !mDays.length) {
        showToast('开启会员日后，至少选一个「每周几」或填一个「每月几号」', 'error'); return;
      }
      const mdRate = Number(mcForm.memberDayDiscount) || 0;
      if (mcForm.memberDayEnabled && mdRate >= 100) {
        showToast('会员日折扣率要小于 100（85 表示 8.5 折）', 'error'); return;
      }
      const mdMultiple = Number(mcForm.memberDayPointsMultiple) || 1;
      if (mcForm.memberDayEnabled && (mdMultiple < 1 || mdMultiple > 99)) {
        showToast('会员日积分倍数需在 1~99 之间', 'error'); return;
      }
      const body = {
        code: mcForm.code.trim(), name: mcForm.name.trim(),
        memberType: Number(mcForm.memberType) || 1,
        allowDiscount: mcForm.allowDiscount, allowPoints: mcForm.allowPoints,
        allowStoredValue: mcForm.allowStoredValue,
        discountType: mcForm.allowDiscount ? Number(mcForm.discountType) : 0,
        priceLevel: Number(mcForm.priceLevel) || 1,
        discountRate: mcForm.allowDiscount && Number(mcForm.discountType) === 2 ? Number(mcForm.discountRate) : 100,
        pointsThreshold: Number(mcForm.pointsThreshold) || 0,
        scopeType: mcForm.allowDiscount ? Number(mcForm.scopeType) : 1,
        scopeStoreIds: mcForm.allowDiscount && Number(mcForm.scopeType) === 2 ? mcForm.scopeStoreIds : [],
        memberDayEnabled: !!mcForm.memberDayEnabled,
        memberDayWeekdays: mcForm.memberDayEnabled ? mcForm.memberDayWeekdays : [],
        memberDayMonthdays: mcForm.memberDayEnabled ? mDays : [],
        memberDayDiscount: mcForm.memberDayEnabled ? mdRate : 0,
        memberDayPriceLevel: mcForm.memberDayEnabled ? (Number(mcForm.memberDayPriceLevel) || 0) : 0,
        memberDayPointsMultiple: mcForm.memberDayEnabled ? mdMultiple : 1,
        cardTypes: mcForm.cardTypes,
        status: Number(mcForm.status), sort: Number(mcForm.sort) || 0, remark: mcForm.remark,
      };
      try {
        if (mcEditing.value) await request('/member-categories/' + mcForm.id, { method: 'PUT', body: JSON.stringify(body) });
        else await request('/member-categories', { method: 'POST', body: JSON.stringify(body) });
        mcModal.value = false;
        showToast(mcEditing.value ? '会员类别已修改' : '会员类别已新增');
        loadMemberCategories();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 启用/停用会员类别
    async function toggleMcStatus(row) {
      const next = row.status === 1 ? 0 : 1;
      try {
        await request('/member-categories/' + row.id + '/status', { method: 'POST', body: JSON.stringify({ status: next }) });
        showToast(next === 1 ? '已启用' : '已停用'); loadMemberCategories();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除会员类别（二次确认，不能恢复）
    async function removeMemberCategory(row) {
      if (!await uiConfirm('确定删除会员类别「' + row.name + '」吗？删除后不能恢复。', { title: '删除会员类别', confirmText: '删除' })) return;
      try {
        await request('/member-categories/' + row.id, { method: 'DELETE' });
        showToast('会员类别已删除'); loadMemberCategories();
      } catch (e) { showToast(e.message, 'error'); }
    }

