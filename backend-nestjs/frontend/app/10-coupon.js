/* ===== 拆分片段：10-coupon.js =====
   本段：会员优惠券（代金券/单品券/折扣券/兑换券）、通用选择器（品类/品牌/供应商/商品/门店）、纸质券码池
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 会员管理：优惠券（代金券 / 单品券 / 折扣券 / 兑换券） ----------
    const cpTypes = ref([
      { value: 1, name: '代金券' }, { value: 2, name: '单品券' },
      { value: 3, name: '折扣券' }, { value: 4, name: '兑换券' },
    ]);
    const cpScopes = ref([
      { value: 1, name: '全场' }, { value: 2, name: '按品类' }, { value: 3, name: '按品牌' },
      { value: 4, name: '指定商品' }, { value: 5, name: '按供应商' },
    ]);
    const cpRows = ref([]);
    const cpKeyword = ref(''); const cpStatusFilter = ref('');
    const cpModal = ref(false); const cpEditing = ref(false);
    const cpStores = ref([]);
    // 编辑已有券时把 ID 翻成名称，选好之后也缓存下来给 chips 用
    const cpNameCache = ref({});
    function cpCacheName(kind, id, name) { cpNameCache.value[kind + ':' + Number(id)] = name; }
    // 从档案名称缓存里取某项名称（类别/品牌/商品/供应商）
    function cpNameOf(kind, id) { return cpNameCache.value[kind + ':' + Number(id)] || ('#' + id); }
    // 优惠券适用范围的类型 code → 档案种类
    const cpScopeKindOf = (t) => ({ 2: 'category', 3: 'brand', 4: 'product', 5: 'supplier' }[Number(t)] || '');
    // 适用范围类型 → 中文名
    const cpScopeTitleOf = (t) => ({ 2: '品类', 3: '品牌', 4: '商品', 5: '供应商' }[Number(t)] || '');
    const cpScopePickerKind = computed(() => cpScopeKindOf(cpForm.scopeType));
    const cpScopePickerTitle = computed(() => cpScopeTitleOf(cpForm.scopeType));
    const cpScopePicked = computed(() => {
      const kind = cpScopeKindOf(cpForm.scopeType);
      return (cpForm.scopeIds || []).map((id) => ({ id: Number(id), name: cpNameOf(kind, id) }));
    });
    const cpExchangeProductText = computed(() => (cpForm.exchangeProductId
      ? cpNameOf('product', cpForm.exchangeProductId) : ''));
    const cpForm = reactive({
      id: null, code: '', name: '', couponType: 1, scopeType: 1, scopeIds: [],
      thresholdAmount: 0, faceValue: 0, discountRate: 95, maxDiscount: 0,
      exchangeProductId: null, exchangeQty: 1,
      validType: 1, startDate: '', endDate: '', delayDays: 0, validDays: 30,
      totalQty: 0, perMemberLimit: 1, exchangePoints: 0, salePrice: 0, storeScope: 1, storeIds: [],
      memberOnly: true, stackMember: false, remark: '', status: 1,
      codeMode: 1, needPassword: 0, codePrefix: '', codeLen: 10, passwordLen: 4,
    });
    const cpRateLabel = computed(() => {
      const r = Number(cpForm.discountRate);
      return r > 0 && r < 100 ? (r / 10).toFixed(1) + ' 折' : '—';
    });
    // 券类型值 → 名称
    function cpTypeName(v) {
      return (cpTypes.value.find((t) => Number(t.value) === Number(v)) || {}).name || '代金券';
    }
    // 券面内容文案：折扣券带封顶、代金券带面额
    function cpContentText(c) {
      if (Number(c.couponType) === 3) {
        const cap = Number(c.maxDiscount || 0);
        return `${(Number(c.discountRate || 100) / 10).toFixed(1)} 折` + (cap > 0 ? `（最高减 ¥${money(cap)}）` : '');
      }
      if (Number(c.couponType) === 4) return `兑换商品 #${c.exchangeProductId || ''} × ${Number(c.exchangeQty || 1)}`;
      return `减 ¥${money(c.faceValue)}`;
    }
    // 券适用范围文案：全场 / 指定品类 / 兑换商品等
    function cpScopeText(c) {
      const t = Number(c.scopeType);
      if (Number(c.couponType) === 4) return '指定兑换商品';
      if (t === 1) return '全场';
      if (t === 2) return '按品类（' + (c.scopeIds || []).length + '）';
      if (t === 3) return '按品牌（' + (c.scopeIds || []).length + '）';
      if (t === 5) return '按供应商（' + (c.scopeIds || []).length + '）';
      return '指定商品（' + (c.scopeIds || []).length + '）';
    }
    // 券有效期文案：固定区间或领取后 N 天生效、有效 N 天
    function cpValidText(c) {
      if (Number(c.validType) === 1) return `${fmtDate(c.startDate)} ~ ${fmtDate(c.endDate)}`;
      return `领取后 ${c.delayDays || 0} 天生效，有效 ${c.validDays || 30} 天`;
    }
    // ----- 通用选择器（品类/品牌/供应商/商品/门店），服务端检索，一页 50 条 -----
    const cpPickerModal = ref(false);
    const cpPickerKind = ref('category');
    const cpPickerTarget = ref('scope'); // scope=适用范围 exchange=兑换商品 store=门店
    const cpPickerOwner = ref('cp'); // 选择结果写回哪张表单：cp=优惠券 pp=积分规则 ppDeduct=抵现规则
    const cpPickerKeyword = ref('');
    const cpPickerOptions = ref([]);
    const cpPickerIds = ref([]);
    const cpPickerLoading = ref(false);
    const cpPickerTitle = computed(() => ({ category: '品类', brand: '品牌', supplier: '供应商', product: '商品', store: '门店' }[cpPickerKind.value] || ''));
    const cpPickerPlaceholder = computed(() => ({
      category: '品类名称/编码，留空显示前 50 个', brand: '品牌名称，留空显示前 50 个',
      supplier: '供应商名称/编号', product: '商品名称/条码/助记码', store: '门店名称',
    }[cpPickerKind.value] || '输入关键词检索'));
    const cpPickerEmptyText = computed(() => cpPickerKeyword.value ? '没有匹配的结果，换个关键词试试' : '输入关键词后检索');
    const cpPickerChecked = computed(() => cpPickerIds.value.map((id) => ({ id: Number(id), name: cpNameOf(cpPickerKind.value, id) })));
    // 取券适用范围选择器的候选（按品类/品牌/商品/供应商分类）
    async function loadCpPickerOptions() {
      const kind = cpPickerKind.value;
      const kw = String(cpPickerKeyword.value || '').trim();
      cpPickerLoading.value = true;
      try {
        let list = [];
        if (kind === 'category') {
          const all = await request('/product-categories/options');
          list = (all || []).map((c) => ({ id: Number(c.id), name: c.name }));
        } else if (kind === 'brand') {
          const d = await request('/brands' + (kw ? '?keyword=' + encodeURIComponent(kw) : ''));
          list = (d.records || d || []).map((b) => ({ id: Number(b.id), name: b.name }));
        } else if (kind === 'supplier') {
          const d = await request('/suppliers/page?size=50' + (kw ? '&keyword=' + encodeURIComponent(kw) : ''));
          list = (d.records || d || []).map((s) => ({ id: Number(s.id), name: s.name, sub: s.code || s.contact || '' }));
        } else if (kind === 'product') {
          const d = await request('/products?size=50' + (kw ? '&keyword=' + encodeURIComponent(kw) : ''));
          list = (d.records || []).map((p) => ({ id: Number(p.id), name: p.name, sub: (p.barcode || p.sku || '') }));
        } else if (kind === 'store') {
          const all = await request('/stores/options');
          cpStores.value = all || [];
          list = (all || []).map((s) => ({ id: Number(s.id), name: s.name }));
        }
        if (kind === 'category' && kw) {
          list = list.filter((x) => String(x.name).includes(kw));
          list = list.slice(0, 80);
        }
        list.forEach((x) => cpCacheName(kind, x.id, x.name));
        cpPickerOptions.value = list;
      } catch (e) {
        cpPickerOptions.value = [];
        showToast(e.message, 'error');
      } finally { cpPickerLoading.value = false; }
    }
    let cpPickerTimer = null;
    // 券适用范围搜索防抖（200ms），避免每敲一个字都请求
    function searchCpPicker() {
      if (cpPickerTimer) clearTimeout(cpPickerTimer);
      cpPickerTimer = setTimeout(loadCpPickerOptions, 200);
    }
    // 打开适用范围选择器：商品走全站统一商品选择器，其余走轻量列表
    function openCpPicker(kind, target, owner) {
      if (!kind) { showToast('先选择适用范围类型', 'error'); return; }
      // 商品一律走全站统一商品选择器；类别 / 品牌 / 供应商 / 机构仍用轻量列表选择
      if (kind === 'product') return openCpProductPicker(target, owner);      cpPickerKind.value = kind;
      cpPickerTarget.value = target === 'exchange' ? 'exchange' : (kind === 'store' ? 'store' : 'scope');
      cpPickerOwner.value = owner || 'cp';
      cpPickerKeyword.value = '';
      const ownerForm = cpPickerOwner.value === 'pp' ? ppForm : (cpPickerOwner.value === 'ppDeduct' ? ppDeductForm : cpForm);
      if (target === 'exchange') cpPickerIds.value = cpForm.exchangeProductId ? [Number(cpForm.exchangeProductId)] : [];
      else if (cpPickerTarget.value === 'store') cpPickerIds.value = (ownerForm.storeIds || []).map(Number);
      else cpPickerIds.value = (ownerForm.scopeIds || []).map(Number);
      cpPickerOptions.value = [];
      cpPickerModal.value = true;
      loadCpPickerOptions();
    }
    /** 券 / 积分规则的「商品范围」「兑换商品」：统一商品选择器，只回传商品 id */
    function openCpProductPicker(target, owner) {
      const ownerKey = owner || 'cp';
      const ownerForm = ownerKey === 'pp' ? ppForm : (ownerKey === 'ppDeduct' ? ppDeductForm : cpForm);
      const isExchange = target === 'exchange' || target === 'exchangeProduct';
      const cur = isExchange
        ? (ownerForm.exchangeProductId ? [Number(ownerForm.exchangeProductId)] : [])
        : (ownerForm.scopeIds || []).map(Number);
      return openProdPicker('scope', '', {
        title: isExchange ? '选择兑换商品' : '选择商品范围',
        ids: cur,
        idsOnly: true,
        onPickIds: (ids) => {
          if (isExchange) {
            if (ids.length > 1) { showToast('兑换商品只能选 1 个，先取消已选的那个再选新的', 'error'); return; }
            ownerForm.exchangeProductId = ids.length ? ids[0] : null;
          } else {
            ownerForm.scopeIds = ids;
          }
        },
      });
    }
    // 确认选择器结果，按来源把 id 写回积分规则或券表单
    function confirmCpPicker() {
      const ids = cpPickerIds.value.map(Number);
      if (cpPickerOwner.value === 'pp' || cpPickerOwner.value === 'ppDeduct') {
        const form = cpPickerOwner.value === 'pp' ? ppForm : ppDeductForm;
        if (cpPickerTarget.value === 'store') form.storeIds = ids;
        else form.scopeIds = ids;
        cpPickerModal.value = false;
        return;
      }
      if (cpPickerTarget.value === 'exchange') {
        if (ids.length > 1) { showToast('兑换商品只能选 1 个', 'error'); return; }
        cpForm.exchangeProductId = ids.length ? ids[0] : null;
      } else if (cpPickerTarget.value === 'store') {
        cpForm.storeIds = ids;
      } else {
        cpForm.scopeIds = ids;
      }
      cpPickerModal.value = false;
    }
    // 从选择器里去掉一项已选范围
    function removeCpPicker(id) {
      cpPickerIds.value = cpPickerIds.value.filter((x) => Number(x) !== Number(id));
    }
    // 从券的适用范围里去掉一项
    function removeCpScope(id) {
      cpForm.scopeIds = (cpForm.scopeIds || []).filter((x) => Number(x) !== Number(id));
    }
    // 分页取优惠券列表（按关键词、状态筛）
    async function loadCoupons() {
      try {
        const q = new URLSearchParams();
        if (cpKeyword.value) q.set('keyword', cpKeyword.value);
        if (cpStatusFilter.value !== '') q.set('status', cpStatusFilter.value);
        const d = await request('/coupons?' + q);
        cpRows.value = d.records || [];
        if (Array.isArray(d.types) && d.types.length) cpTypes.value = d.types;
        if (Array.isArray(d.scopes) && d.scopes.length) cpScopes.value = d.scopes;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 打开券新增/编辑弹窗：新建默认从今天起 30 天有效
    function showCpModal(row) {
      cpEditing.value = !!row;
      const today = new Date();
      const plus = (n) => { const d = new Date(today.getTime() + n * 86400000); return d.toISOString().slice(0, 10); };
      Object.assign(cpForm, row ? {
        id: row.id, code: row.code, name: row.name, couponType: row.couponType,
        scopeType: row.scopeType, scopeIds: (row.scopeIds || []).map(Number),
        thresholdAmount: row.thresholdAmount, faceValue: row.faceValue,
        discountRate: row.discountRate < 100 ? row.discountRate : 95, maxDiscount: row.maxDiscount,
        exchangeProductId: row.exchangeProductId, exchangeQty: row.exchangeQty || 1,
        validType: row.validType, startDate: row.startDate || plus(0), endDate: row.endDate || plus(30),
        delayDays: row.delayDays, validDays: row.validDays,
        totalQty: row.totalQty, perMemberLimit: row.perMemberLimit, exchangePoints: row.exchangePoints || 0, salePrice: Number(row.salePrice || 0),
        storeScope: row.storeScope, storeIds: (row.storeIds || []).map(Number),
        memberOnly: !!row.memberOnly, stackMember: !!row.stackMember,
        remark: row.remark || '', status: row.status,
        codeMode: Number(row.codeMode) === 2 ? 2 : 1,
        needPassword: Number(row.needPassword) ? 1 : 0,
        codePrefix: row.codePrefix || '', codeLen: Number(row.codeLen) || 10,
        passwordLen: Number(row.passwordLen) || 4,
      } : {
        id: null, code: '', name: '', couponType: 1, scopeType: 1, scopeIds: [],
        thresholdAmount: 0, faceValue: 0, discountRate: 95, maxDiscount: 0,
        exchangeProductId: null, exchangeQty: 1,
        validType: 1, startDate: plus(0), endDate: plus(30), delayDays: 0, validDays: 30,
        totalQty: 0, perMemberLimit: 1, exchangePoints: 0, salePrice: 0, storeScope: 1, storeIds: [],
        memberOnly: true, stackMember: false, remark: '', status: 1,
        codeMode: 1, needPassword: 0, codePrefix: '', codeLen: 10, passwordLen: 4,
      });
      // 回显名称：券已有的范围 ID / 兑换商品 / 门店
      if (row) {
        const kind = cpScopeKindOf(row.scopeType);
        if (kind && Number(row.scopeType) !== 1 && (row.scopeIds || []).length) {
          request('/coupons/scope-names?scopeType=' + row.scopeType + '&ids=' + row.scopeIds.join(','))
            .then((d) => (d.records || []).forEach((x) => cpCacheName(kind, x.id, x.name))).catch(() => {});
        }
        if (row.exchangeProductId) {
          request('/products?size=1&keyword=').then((d) => {
            const p = (d.records || []).find((x) => Number(x.id) === Number(row.exchangeProductId));
            if (p) cpCacheName('product', p.id, p.name);
          }).catch(() => {});
          request('/coupons/scope-names?scopeType=4&ids=' + row.exchangeProductId)
            .then((d) => (d.records || []).forEach((x) => cpCacheName('product', x.id, x.name))).catch(() => {});
        }
        if (Number(row.storeScope) === 2) {
          request('/stores/options').then((all) => {
            cpStores.value = all || [];
            (all || []).forEach((s) => cpCacheName('store', s.id, s.name));
          }).catch(() => {});
        }
      }
      cpModal.value = true;
    }
    // 提交券：名称必填，代金/折扣券要填对应面额或折扣
    async function submitCoupon() {
      if (!cpForm.name.trim()) { showToast('请填写券名称', 'error'); return; }
      if ((Number(cpForm.couponType) === 1 || Number(cpForm.couponType) === 2) && !(Number(cpForm.faceValue) > 0)) {
        showToast('请填写抵扣金额', 'error'); return;
      }
      if (Number(cpForm.couponType) === 2 && Number(cpForm.scopeType) === 1) {
        showToast('单品券需要限定适用范围（品类/品牌/指定商品）', 'error'); return;
      }
      if (Number(cpForm.couponType) === 3 && !(Number(cpForm.discountRate) > 0 && Number(cpForm.discountRate) < 100)) {
        showToast('折扣率需在 1~99.9 之间（85 表示 8.5 折）', 'error'); return;
      }
      if (Number(cpForm.couponType) === 4 && !cpForm.exchangeProductId) {
        showToast('请选择可兑换的商品', 'error'); return;
      }
      if (Number(cpForm.couponType) !== 4 && Number(cpForm.scopeType) !== 1 && !cpForm.scopeIds.length) {
        showToast('请选择适用范围', 'error'); return;
      }
      if (Number(cpForm.codeMode) === 2) {
        const cl = Number(cpForm.codeLen) || 10;
        if (cl < 8 || cl > 12) { showToast('券号位数只能 8~12 位（纯数字，方便收银员手输）', 'error'); return; }
        cpForm.codePrefix = '';
      }
      if (Number(cpForm.validType) === 1 && (!cpForm.startDate || !cpForm.endDate)) {
        showToast('请设置券的生效与失效日期', 'error'); return;
      }
      const body = {
        code: cpForm.code.trim(), name: cpForm.name.trim(),
        couponType: Number(cpForm.couponType), scopeType: Number(cpForm.scopeType),
        scopeIds: cpForm.scopeIds, thresholdAmount: Number(cpForm.thresholdAmount) || 0,
        faceValue: Number(cpForm.faceValue) || 0, discountRate: Number(cpForm.discountRate) || 100,
        maxDiscount: Number(cpForm.maxDiscount) || 0,
        exchangeProductId: cpForm.exchangeProductId, exchangeQty: Number(cpForm.exchangeQty) || 1,
        validType: Number(cpForm.validType), startDate: cpForm.startDate, endDate: cpForm.endDate,
        delayDays: Number(cpForm.delayDays) || 0, validDays: Number(cpForm.validDays) || 30,
        totalQty: Number(cpForm.totalQty) || 0, perMemberLimit: Number(cpForm.perMemberLimit) || 0, exchangePoints: Number(cpForm.exchangePoints) || 0, salePrice: Number(cpForm.salePrice) || 0,
        storeScope: Number(cpForm.storeScope), storeIds: cpForm.storeIds,
        memberOnly: cpForm.memberOnly, stackMember: cpForm.stackMember,
        remark: cpForm.remark, status: Number(cpForm.status),
        codeMode: Number(cpForm.codeMode) === 2 ? 2 : 1,
        needPassword: Number(cpForm.needPassword) === 1,
        codePrefix: String(cpForm.codePrefix || '').trim().toUpperCase(),
        codeLen: Number(cpForm.codeLen) || 10,
        passwordLen: Number(cpForm.passwordLen) || 4,
      };
      try {
        if (cpEditing.value) await request('/coupons/' + cpForm.id, { method: 'PUT', body: JSON.stringify(body) });
        else await request('/coupons', { method: 'POST', body: JSON.stringify(body) });
        cpModal.value = false;
        showToast(cpEditing.value ? '优惠券已修改' : '优惠券已新增');
        loadCoupons();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 启用/停用优惠券
    async function toggleCpStatus(row) {
      const next = row.status === 1 ? 0 : 1;
      try {
        await request('/coupons/' + row.id + '/status', { method: 'POST', body: JSON.stringify({ status: next }) });
        showToast(next === 1 ? '已启用' : '已停用'); loadCoupons();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除优惠券：会员手里没用掉的券会一起作废
    async function removeCoupon(row) {
      if (!await uiConfirm('确定删除优惠券「' + row.name + '」吗？会员手里没用掉的券会一起作废。', { title: '删除优惠券', confirmText: '删除' })) return;
      try {
        await request('/coupons/' + row.id, { method: 'DELETE' });
        showToast('优惠券已删除'); loadCoupons();
      } catch (e) { showToast(e.message, 'error'); }
    }

    // HTML 转义：券面/说明里可能有尖括号，打印前先转
    function cpEsc(v) { return String(v == null ? '' : v).replace(/[&<>"]/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m])); }
    // ----- 券码池（打印纸质券） -----
    const cpCodeModal = ref(false);
    const cpCodeTarget = ref(null);
    const cpCodeBusy = ref(false);
    const cpCodeRows = ref([]);
    const cpCodeTotal = ref(0);
    const cpCodeBatches = ref([]);
    const cpCodeStat = reactive({ total: 0, unused: 0, used: 0, voided: 0, expired: 0 });
    const cpCodeForm = reactive({ count: 100, prefix: '', codeLen: 10, needPassword: 1, passwordLen: 4 });
    const cpCodeQuery = reactive({ page: 1, size: 50, status: '', batchNo: '', keyword: '' });
    // 券码池状态值 → 中文（未核销/已核销/已作废等）
    function cpCodeStatusName(s) { return ({ 1: '未核销', 2: '已核销', 3: '已作废', 4: '已过期' }[Number(s)] || '未知'); }
    // 券码状态 → 徽标样式类
    function cpCodeStatusClass(s) { return ({ 1: '2', 2: '3', 3: '4', 4: '4' }[Number(s)] || '4'); }
    // 打开某张券的券码池弹窗
    function showCpCodes(row) {
      cpCodeTarget.value = row;
      Object.assign(cpCodeForm, {
        count: 100,
        prefix: row.codePrefix || '',
        codeLen: Number(row.codeLen) || 10,
        needPassword: Number(row.needPassword) ? 1 : 0,
        passwordLen: Number(row.passwordLen) || 4,
      });
      Object.assign(cpCodeQuery, { page: 1, status: '', batchNo: '', keyword: '' });
      cpCodeModal.value = true;
      loadCouponCodes(1);
    }
    // 分页取券码池（按券与状态筛）
    async function loadCouponCodes(page) {
      if (!cpCodeTarget.value) return;
      if (page) cpCodeQuery.page = page;
      try {
        const q = new URLSearchParams({ page: String(cpCodeQuery.page), size: String(cpCodeQuery.size) });
        if (cpCodeQuery.status !== '') q.set('status', String(cpCodeQuery.status));
        if (cpCodeQuery.batchNo) q.set('batchNo', cpCodeQuery.batchNo);
        if (cpCodeQuery.keyword) q.set('keyword', cpCodeQuery.keyword);
        const d = await request('/coupons/' + cpCodeTarget.value.id + '/codes?' + q);
        cpCodeRows.value = d.records || [];
        cpCodeTotal.value = Number(d.total || 0);
        cpCodeBatches.value = d.batches || [];
        Object.assign(cpCodeStat, d.stat || {});
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 批量生成纸质券码：数量至少 1 张，码由服务端出
    async function genCouponCodes() {
      if (!cpCodeTarget.value) return;
      const n = Number(cpCodeForm.count) || 0;
      if (n < 1) { showToast('生成数量至少 1 张', 'error'); return; }
      if (n > 2000) { showToast('单次最多 2000 张', 'error'); return; }
      const cl = Number(cpCodeForm.codeLen) || 10;
      if (cl < 8 || cl > 12) { showToast('券号位数只能 8~12 位（纯数字）', 'error'); return; }
      cpCodeBusy.value = true;
      try {
        const d = await request('/coupons/' + cpCodeTarget.value.id + '/codes', {
          method: 'POST',
          body: JSON.stringify({
            count: n, codeLen: cl,
            needPassword: Number(cpCodeForm.needPassword) === 1, passwordLen: Number(cpCodeForm.passwordLen) || 4,
          }),
        });
        showToast(`已生成 ${d.count} 张券号（批次 ${d.batchNo}）`);
        cpCodeQuery.batchNo = d.batchNo;
        cpCodeQuery.status = '';
        loadCouponCodes(1);
      } catch (e) { showToast(e.message, 'error'); } finally { cpCodeBusy.value = false; }
    }
    // 作废一个券码，作废后不能再核销
    async function voidCouponCode(k) {
      if (!await uiConfirm(`确定作废券号 ${k.code} 吗？作废后不能再核销。`, { title: '作废券号', confirmText: '作废' })) return;
      try {
        await request('/coupons/codes/' + k.id + '/void', { method: 'POST' });
        showToast('券号已作废');
        loadCouponCodes();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 券面打印：A4 每页 8 张（2 列 × 4 行），含券号、密码、有效期
    async function printCouponCodes(mode) {
      if (!cpCodeTarget.value) return;
      const q = new URLSearchParams({ page: '1', size: '500' });
      if (mode === 'batch' && cpCodeQuery.batchNo) q.set('batchNo', cpCodeQuery.batchNo);
      if (mode === 'unused') q.set('status', '1');
      let rows = [];
      try {
        const d = await request('/coupons/' + cpCodeTarget.value.id + '/codes?' + q);
        rows = d.records || [];
      } catch (e) { showToast(e.message, 'error'); return; }
      if (!rows.length) { showToast('没有可打印的券号', 'error'); return; }
      // 券面条码：一次批量取回 base64 内联进打印页（新开窗口带不了登录头，不能直接放接口 URL）
      const bcMap = {};
      try {
        const d0 = await request('/coupons/codes/barcodes', {
          method: 'POST', body: JSON.stringify({ codes: rows.map((k) => k.code).slice(0, 300) }),
        });
        (d0.items || []).forEach((it) => { if (it.png) bcMap[it.code] = it.png; });
      } catch (e) { /* 条码拿不到不影响券面其他内容 */ }
      const c = cpCodeTarget.value;
      let content = cpContentText(c);
      if (Number(c.couponType) === 4 && c.exchangeProductId) {
        let pn = cpNameOf('product', c.exchangeProductId);
        if (!pn || pn.charAt(0) === '#') {
          try {
            const d = await request('/coupons/scope-names?scopeType=4&ids=' + c.exchangeProductId);
            const x = (d.records || [])[0];
            if (x && x.name) { pn = x.name; cpCacheName('product', x.id, x.name); }
          } catch (e) {}
        }
        content = '兑换 ' + (pn || ('商品#' + c.exchangeProductId)) + ' × ' + Number(c.exchangeQty || 1);
      }
      const valid = cpValidText(c);
      // 券号按 4 位分组显示，人眼念/敲不容易错位；条码里存原始连续券号
      const grp = (s) => String(s || '').replace(/(.{4})(?=.)/g, '$1 ');
      const cells = rows.map((k) => `
        <div class="cc">
          <div class="cc-name">${cpEsc(c.name)}</div>
          <div class="cc-val">${cpEsc(content)}</div>
          <div class="cc-code">${cpEsc(grp(k.code))}</div>
          ${bcMap[k.code] ? `<img class="cc-bc" src="${bcMap[k.code]}" alt="">` : ''}
          ${k.password ? `<div class="cc-pwd">核销密码 <b>${cpEsc(k.password)}</b></div>` : ''}
          <div class="cc-meta">有效期 ${cpEsc(k.expireAt || valid)}</div>
          <div class="cc-tip">${cpEsc(cpScopeText(c))}${Number(c.stackMember) ? '' : ' · 不与会员优惠同享'}</div>
        </div>`).join('');
      const w = window.open('', '_blank');
      if (!w) { showToast('浏览器拦截了打印窗口，请允许弹窗', 'error'); return; }
      w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>券面打印 · ${cpEsc(c.name)}</title>
<style>
  /* 券面打印窗口是一份独立文档（新开窗口拿不到站点样式表与 CSS 变量），
     所以这里的色值只能是字面量，语义是「白纸上的固定墨色」，与白天/夜间模式无关。 */
  @page { size: A4; margin: 8mm; }
  body { margin: 0; font-family: "Noto Sans SC","Source Han Sans SC","PingFang SC",sans-serif; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4mm; }
  .cc { border: 1px dashed #999; border-radius: 3mm; padding: 4mm; height: 62mm; box-sizing: border-box; display: flex; flex-direction: column; }
  .cc-name { font-size: 13pt; font-weight: 700; }
  .cc-val { font-size: 10pt; color: #b3261e; margin-top: 1mm; }
  .cc-code { font-family: Consolas,monospace; font-size: 17pt; letter-spacing: 1px; margin: 3mm 0 1mm; font-weight: 700; }
  .cc-bc { display: block; width: 100%; max-width: 62mm; height: 11mm; margin: 0 0 1mm; }
  .cc-pwd { font-size: 10pt; }
  .cc-meta { font-size: 9pt; color: #555; margin-top: auto; }
  .cc-tip { font-size: 8pt; color: #777; }
</style></head><body><div class="grid">${cells}</div>
<script>window.onload=function(){setTimeout(function(){window.print();},300);};</script>
</body></html>`);
      w.document.close();
    }

    // 发券
    const cpIssueModal = ref(false); const cpIssueTarget = ref(null);
    const cpIssueForm = reactive({ mode: 'member', keyword: '', member: null, memberCategoryId: 0, qty: 1 });
    // 打开发券弹窗：默认按会员发放
    function showCpIssue(row) {
      cpIssueTarget.value = row;
      Object.assign(cpIssueForm, { mode: 'member', keyword: '', member: null, memberCategoryId: 0, qty: 1 });
      loadMemberCategories();
      cpIssueModal.value = true;
    }
    // 按手机号/卡号找发券对象
    async function searchIssueMember() {
      const key = cpIssueForm.keyword.trim();
      if (!key) { showToast('请输入手机号或卡号', 'error'); return; }
      try {
        const m = await request('/members/identify/' + encodeURIComponent(key));
        cpIssueForm.member = { id: m.id, name: m.name, phone: m.phone };
      } catch (e) { cpIssueForm.member = null; showToast(e.message, 'error'); }
    }
    // 提交发券：按当前模式（指定会员/会员类别/全员）发
    async function submitCpIssue() {
      const target = cpIssueTarget.value;
      if (!target) return;
      const body = { qty: Number(cpIssueForm.qty) || 1 };
      if (cpIssueForm.mode === 'member') {
        if (!cpIssueForm.member) { showToast('请先查询并选择会员', 'error'); return; }
        body.memberIds = [cpIssueForm.member.id];
      } else if (cpIssueForm.mode === 'category') {
        if (!cpIssueForm.memberCategoryId) { showToast('请选择会员类别', 'error'); return; }
        body.memberCategoryId = Number(cpIssueForm.memberCategoryId);
      } else {
        body.all = true;
      }
      try {
        const r = await request('/coupons/' + target.id + '/issue', { method: 'POST', body: JSON.stringify(body) });
        cpIssueModal.value = false;
        showToast(`已发放 ${r.issued} 张` + (r.skipped ? `，${r.skipped} 个会员受每人限领/总量限制被跳过` : ''));
        loadCoupons();
      } catch (e) { showToast(e.message, 'error'); }
    }

    // 券明细
    const cpInsModal = ref(false); const cpInsTarget = ref(null);
    const cpInsRows = ref([]); const cpInsTotal = ref(0); const cpInsPage = ref(1);
    const cpInsKeyword = ref(''); const cpInsStatus = ref('');
    // 券实例状态值 → 中文（未使用/已使用/已过期/已作废）
    function cpInsStatusName(v) {
      return ({ 1: '未使用', 2: '已使用', 3: '已过期', 4: '已作废' })[Number(v)] || '—';
    }
    // 券实例状态 → 徽标样式类
    function cpInsBadge(v) {
      return ({ 1: 'st-1', 2: 'st-2', 3: 'st-4', 4: 'st-4' })[Number(v)] || 'st-1';
    }
    // 打开某张券的领取/使用明细
    async function showCpInstances(row) {
      cpInsTarget.value = row;
      cpInsKeyword.value = ''; cpInsStatus.value = '';
      cpInsModal.value = true;
      loadCpInstances(1);
    }
    // 分页取券实例，模板传事件对象时不当页码用
    async function loadCpInstances(page) {
      const p = Math.max(1, Number(page) || 1);
      cpInsPage.value = p;
      const q = new URLSearchParams({ couponId: cpInsTarget.value?.id || 0, page: p, size: 20 });
      if (cpInsKeyword.value) q.set('keyword', cpInsKeyword.value);
      if (cpInsStatus.value !== '') q.set('status', cpInsStatus.value);
      try {
        const d = await request('/coupons/instances?' + q);
        cpInsRows.value = d.records || [];
        cpInsTotal.value = d.total || 0;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 时间串格式化统一走全局 fmtDateTime（01-boot-consts.js），本文件不再单独实现一份

