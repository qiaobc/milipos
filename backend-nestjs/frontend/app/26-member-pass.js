/* ===== 拆分片段：26-member-pass.js =====
   本段：会员次卡（模板、发卡、核销、延期调整冻结）
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ==================== 会员次卡（计次卡 / 2.21） ====================
    // 口径：售卡当期算营业额；核销业绩算核销门店；是否必选技师、是否计积分走参数；
    // 退款默认原路退回；计时卡、转让、续卡本期不做。
    const tcCfg = ref({ needStaff: false, pointsEnabled: false, upgradeEnabled: false, revenueMode: 'sale', alertDays: 7, expireVoidDays: 0, refundFeeRate: 0 });
    async function loadTcConfigs() {
      try { tcCfg.value = await request('/timescard/configs'); } catch (e) { /* 参数读不到就用默认值，不挡业务 */ }
    }

    // ---------- 次卡模板 ----------
    const tcTplRows = ref([]); const tcTplKeyword = ref(''); const tcTplStatus = ref('');
    const tcTplPage = ref(1); const tcTplSize = ref(20); const tcTplTotal = ref(0);
    const tcTplModal = ref(false);
    const tcTplForm = reactive({
      id: 0, cardName: '', cardType: 1, salePrice: 0, totalTimes: 0,
      expiryType: 1, expiryDays: 365, validFrom: '', validTo: '',
      dailyLimit: 0, useInterval: 0,
      storeScope: 1, storeIds: [], levelScope: 1, levelIds: [],
      isRenewable: true, isRefundable: true, isTransferable: false,
      description: '', status: 1, items: [],
    });
    const tcProdKeyword = ref(''); const tcProdRows = ref([]);
    const tcTplTotalTimes = computed(() => (Number(tcTplForm.cardType) === 3
      ? (Number(tcTplForm.totalTimes) || 0)
      : tcTplForm.items.reduce((s, i) => s + (Number(i.times) || 0), 0)));
    const tcUnitPrice = computed(() => (tcTplTotalTimes.value > 0 ? (Number(tcTplForm.salePrice) || 0) / tcTplTotalTimes.value : 0));

    // 分页取次卡模板
    async function loadTcTemplates() {
      try {
        const q = new URLSearchParams({ page: tcTplPage.value, size: tcTplSize.value });
        if (tcTplKeyword.value) q.set('keyword', tcTplKeyword.value);
        if (tcTplStatus.value !== '') q.set('status', tcTplStatus.value);
        const d = await request('/timescard/templates?' + q);
        tcTplRows.value = d.records || []; tcTplTotal.value = d.total || 0;
      } catch (e) { showToast(e.message, 'error'); }
    }

    // 打开次卡模板编辑，预加载门店、会员分类与可选商品
    function openTcTpl(id) {
      loadMcStores();
      if (!mcRows.value.length) loadMemberCategories();
      searchTcProducts();
      if (!id) {
        Object.assign(tcTplForm, {
          id: 0, cardName: '', cardType: 1, salePrice: 0, totalTimes: 0,
          expiryType: 1, expiryDays: 365, validFrom: '', validTo: '',
          dailyLimit: 0, useInterval: 0, storeScope: 1, storeIds: [], levelScope: 1, levelIds: [],
          isRenewable: true, isRefundable: true, isTransferable: false, description: '', status: 1, items: [],
        });
        tcTplModal.value = true;
        return;
      }
      request('/timescard/templates/' + id).then((d) => {
        Object.assign(tcTplForm, d, {
          items: (d.items || []).map((i) => ({ productId: i.productId, productName: i.productName, times: i.times })),
          storeIds: d.storeIds ? String(d.storeIds).split(',').filter(Boolean).map(Number) : [],
          levelIds: d.levelIds ? String(d.levelIds).split(',').filter(Boolean).map(Number) : [],
          expiryDays: d.expiryDays || 365,
        });
        tcTplModal.value = true;
      }).catch((e) => showToast(e.message, 'error'));
    }

    // 按关键词搜次卡可选服务项目
    async function searchTcProducts() {
      try {
        const d = await request('/timescard/products' + (tcProdKeyword.value ? '?keyword=' + encodeURIComponent(tcProdKeyword.value) : ''));
        tcProdRows.value = d.records || [];
      } catch (e) { tcProdRows.value = []; }
    }
    // 往次卡模板加服务项目（单次卡只能一项）
    function addTcTplItem(p) {
      if (tcTplForm.items.some((i) => Number(i.productId) === Number(p.id))) { showToast('这个项目已经加过了，直接改次数就行', 'error'); return; }
      if (Number(tcTplForm.cardType) === 1 && tcTplForm.items.length >= 1) { showToast('单项卡只能绑一个项目，多项目请选套餐卡', 'error'); return; }
      tcTplForm.items.push({ productId: p.id, productName: p.name, times: 1 });
    }
    // 提交次卡模板：名称必填，非计次卡至少要一个项目
    async function submitTcTpl() {
      const f = tcTplForm;
      if (!String(f.cardName || '').trim()) { showToast('请填写次卡名称', 'error'); return; }
      if (Number(f.cardType) !== 3 && !f.items.length) { showToast('请至少选一个服务项目', 'error'); return; }
      const body = {
        cardName: String(f.cardName).trim(), cardType: Number(f.cardType),
        salePrice: Number(f.salePrice) || 0,
        totalTimes: Number(f.cardType) === 3 ? (Number(f.totalTimes) || 0) : tcTplTotalTimes.value,
        expiryType: Number(f.expiryType), expiryDays: Number(f.expiryDays) || 0,
        validFrom: f.validFrom, validTo: f.validTo,
        dailyLimit: Number(f.dailyLimit) || 0, useInterval: Number(f.useInterval) || 0,
        storeScope: Number(f.storeScope), storeIds: (f.storeIds || []).join(','),
        levelScope: Number(f.levelScope), levelIds: (f.levelIds || []).join(','),
        isRenewable: !!f.isRenewable, isRefundable: !!f.isRefundable, isTransferable: !!f.isTransferable,
        description: f.description, status: Number(f.status),
        items: Number(f.cardType) === 3 ? [] : f.items.map((i) => ({ productId: i.productId, times: Number(i.times) || 1 })),
      };
      try {
        if (f.id) await request('/timescard/templates/' + f.id, { method: 'PUT', body: JSON.stringify(body) });
        else await request('/timescard/templates', { method: 'POST', body: JSON.stringify(body) });
        showToast('次卡模板已保存'); tcTplModal.value = false; loadTcTemplates();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 复制一张次卡模板
    async function copyTcTpl(row) {
      try { await request('/timescard/templates/' + row.id + '/copy', { method: 'POST' }); showToast('已复制一份，改名后即可用'); loadTcTemplates(); } catch (e) { showToast(e.message, 'error'); }
    }
    // 启用/停用次卡模板（停用后收银台不再出现）
    async function toggleTcTpl(row) {
      try {
        await request('/timescard/templates/' + row.id + '/status', { method: 'PUT', body: JSON.stringify({ status: Number(row.status) === 1 ? 0 : 1 }) });
        showToast(Number(row.status) === 1 ? '已停用，收银台不再出现这张卡' : '已启用'); loadTcTemplates();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除次卡模板（已售出的卡不受影响）
    async function removeTcTpl(row) {
      if (!await uiConfirm('删除后不能恢复，已经卖出去的卡不受影响。确定删除「' + row.cardName + '」？', { title: '删除次卡模板', confirmText: '删除' })) return;
      try { await request('/timescard/templates/' + row.id, { method: 'DELETE' }); showToast('模板已删除'); loadTcTemplates(); } catch (e) { showToast(e.message, 'error'); }
    }

    // ---------- 会员次卡 ----------
    const tcRows = ref([]); const tcKeyword = ref(''); const tcStatus = ref(''); const tcExpiring = ref('');
    const tcPage = ref(1); const tcSize = ref(20); const tcTotal = ref(0);
    // 分页取已售次卡
    async function loadTcCards() {
      try {
        const q = new URLSearchParams({ page: tcPage.value, size: tcSize.value });
        if (tcKeyword.value) q.set('keyword', tcKeyword.value);
        if (tcStatus.value !== '') q.set('status', tcStatus.value);
        if (tcExpiring.value !== '') q.set('expiringDays', tcExpiring.value);
        const d = await request('/timescard/cards?' + q);
        tcRows.value = d.records || []; tcTotal.value = d.total || 0;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 次卡状态 → 徽标样式
    function tcStatusBadge(st) { return ({ 1: 1, 2: 5, 3: 5, 4: 5, 5: 5, 6: 5 })[Number(st)] || 5; }
    // 门店显示名（次卡列表用）
    function tcStoreName(id) {
      const s = mcStores.value.find((x) => Number(x.id) === Number(id));
      return s ? s.name : '门店 ' + id;
    }

    const tcDetailModal = ref(false); const tcDetail = ref(null); const tcDetailTab = ref('items');
    // 打开次卡详情（默认看核销记录）
    async function openTcDetail(id) {
      try {
        tcDetail.value = await request('/timescard/cards/' + id);
        tcDetailTab.value = 'items'; tcDetailModal.value = true;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 撤销一次核销：次数退回卡里并留冲正流水
    async function reverseTcVerify(v) {
      if (!await uiConfirm('撤销后这次核销的次数退回卡里，核销单标记为已撤销并留一条冲正流水。确定撤销 ' + v.verifyNo + '？', { title: '撤销核销', confirmText: '撤销' })) return;
      try {
        await request('/timescard/verify/' + v.id + '/reverse', { method: 'POST', body: JSON.stringify({ reason: '后台撤销' }) });
        showToast('已撤销，次数已退回');
        if (tcDetail.value) openTcDetail(tcDetail.value.id);
        loadTcCards();
      } catch (e) { showToast(e.message, 'error'); }
    }

    // ---------- 核销 ----------
    const tcVerifyModal = ref(false); const tcVerifyCard = ref(null); const tcVerifyItems = ref([]);
    const tcVerifyForm = reactive({ productId: 0, times: 1, staffName: '', remark: '' });
    // 打开核销弹窗并清空表单
    function openTcVerify(card) {
      tcVerifyCard.value = card;
      Object.assign(tcVerifyForm, { productId: 0, times: 1, staffName: '', remark: '' });
      tcVerifyItems.value = [];
      tcVerifyModal.value = true;
      request('/timescard/cards/' + card.id).then((d) => {
        tcVerifyItems.value = d.items || [];
        tcVerifyCard.value = d;
        if ((d.items || []).length === 1) tcVerifyForm.productId = d.items[0].productId;
      }).catch(() => {});
    }
    // 提交核销：非计次卡必须选项目，要求填经手人时必填
    async function submitTcVerify() {
      const c = tcVerifyCard.value; if (!c) return;
      if (Number(c.cardType) !== 3 && !tcVerifyForm.productId) { showToast('请选择服务项目', 'error'); return; }
      if (tcCfg.value.needStaff && !String(tcVerifyForm.staffName || '').trim()) { showToast('本店设置了核销必须填技师', 'error'); return; }
      try {
        const d = await request('/timescard/verify', { method: 'POST', body: JSON.stringify({
          cardId: c.id, productId: Number(tcVerifyForm.productId) || 0,
          times: Number(tcVerifyForm.times) || 1,
          staffName: String(tcVerifyForm.staffName || '').trim(), remark: tcVerifyForm.remark,
        }) });
        showToast('核销成功，剩余 ' + d.remain + ' 次');
        tcVerifyModal.value = false;
        loadTcCards();
        if (tcDetailModal.value && tcDetail.value) openTcDetail(tcDetail.value.id);
      } catch (e) { showToast(e.message, 'error'); }
    }

    // ---------- 后台售卡发卡 ----------
    const tcSellModal = ref(false); const tcSellMemberKey = ref(''); const tcSellMemberRows = ref([]);
    const tcSellMember = ref(null); const tcSellTemplates = ref([]);
    const tcSellForm = reactive({ templateId: 0, qty: 1, remark: '' });
    // 打开售卡弹窗（先搜会员再选卡种）
    function openTcSell() {
      tcSellMemberKey.value = ''; tcSellMemberRows.value = []; tcSellMember.value = null; tcSellTemplates.value = [];
      Object.assign(tcSellForm, { templateId: 0, qty: 1, remark: '' });
      tcSellModal.value = true;
    }
    // 按姓名/手机号/卡号搜会员
    async function searchTcSellMembers() {
      const k = String(tcSellMemberKey.value || '').trim();
      if (!k) { showToast('请输入姓名/手机号/卡号', 'error'); return; }
      try {
        const d = await request('/members?keyword=' + encodeURIComponent(k) + '&page=1&size=10');
        tcSellMemberRows.value = d.records || [];
        if (!tcSellMemberRows.value.length) showToast('没找到这个会员，先去新增会员', 'error');
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 选定会员后只列出该会员可买的卡种
    async function pickTcSellMember(m) {
      tcSellMember.value = m; tcSellMemberRows.value = []; tcSellForm.templateId = 0;
      try { const d = await request('/timescard/templates/saleable?memberId=' + m.id); tcSellTemplates.value = d.records || []; }
      catch (e) { tcSellTemplates.value = []; }
    }
    // 提交售卡：会员与卡种必填
    async function submitTcSell() {
      if (!tcSellMember.value) { showToast('先选会员', 'error'); return; }
      if (!tcSellForm.templateId) { showToast('请选择卡种', 'error'); return; }
      try {
        const d = await request('/timescard/issue', { method: 'POST', body: JSON.stringify({
          memberId: tcSellMember.value.id, templateId: Number(tcSellForm.templateId),
          qty: Number(tcSellForm.qty) || 1, remark: tcSellForm.remark,
        }) });
        showToast('已发卡 ' + d.count + ' 张'); tcSellModal.value = false; loadTcCards();
      } catch (e) { showToast(e.message, 'error'); }
    }

    // ---------- 延期 / 调整 / 冻结 ----------
    const tcOpModal = ref(false); const tcOpType = ref('delay'); const tcOpCard = ref(null); const tcOpItems = ref([]);
    const tcOpForm = reactive({ days: 30, delta: 0, productId: 0, reason: '' });
    const tcOpTitle = computed(() => ({ delay: '次卡延期', adjust: '调整次数', freeze: '冻结次卡' })[tcOpType.value] || '次卡操作');
    // 打开次卡操作弹窗（延期/冻结/加减次）
    function openTcOp(type, card) {
      tcOpType.value = type; tcOpCard.value = card; tcOpItems.value = [];
      Object.assign(tcOpForm, { days: 30, delta: 0, productId: 0, reason: '' });
      tcOpModal.value = true;
      if (type === 'adjust') {
        request('/timescard/cards/' + card.id).then((d) => {
          tcOpItems.value = d.items || [];
          if ((d.items || []).length === 1) tcOpForm.productId = d.items[0].productId;
        }).catch(() => {});
      }
    }
    // 提交次卡操作：冻结必须填原因
    async function submitTcOp() {
      const c = tcOpCard.value; if (!c) return;
      if (tcOpType.value === 'freeze' && !String(tcOpForm.reason || '').trim()) { showToast('请填写冻结原因', 'error'); return; }
      try {
        if (tcOpType.value === 'delay') {
          await request('/timescard/cards/' + c.id + '/delay', { method: 'POST', body: JSON.stringify({ days: Number(tcOpForm.days) || 0, reason: tcOpForm.reason }) });
          showToast('已延期');
        } else if (tcOpType.value === 'adjust') {
          await request('/timescard/cards/' + c.id + '/adjust', { method: 'POST', body: JSON.stringify({ delta: Number(tcOpForm.delta) || 0, productId: Number(tcOpForm.productId) || 0, reason: tcOpForm.reason }) });
          showToast('次数已调整');
        } else {
          await request('/timescard/cards/' + c.id + '/freeze', { method: 'POST', body: JSON.stringify({ reason: tcOpForm.reason }) });
          showToast('已冻结');
        }
        tcOpModal.value = false;
        loadTcCards();
        if (tcDetailModal.value && tcDetail.value) openTcDetail(tcDetail.value.id);
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 解冻次卡，恢复可核销
    async function submitTcUnfreeze(card) {
      if (!await uiConfirm('解冻后这张卡可以继续核销。确定解冻 ' + card.cardNo + '？', { title: '解冻次卡', confirmText: '解冻' })) return;
      try {
        await request('/timescard/cards/' + card.id + '/unfreeze', { method: 'POST' });
        showToast('已解冻'); loadTcCards();
        if (tcDetailModal.value && tcDetail.value) openTcDetail(tcDetail.value.id);
      } catch (e) { showToast(e.message, 'error'); }
    }

    const initExpose = { INIT_STEPS, initCfg, initSamples, initLoading, loadInitSetting, saveInitSetting, toggleInitLock };

    const tcExpose = {
      tcCfg, loadTcConfigs,
      tcTplRows, tcTplKeyword, tcTplStatus, tcTplPage, tcTplSize, tcTplTotal, tcTplModal, tcTplForm,
      tcProdKeyword, tcProdRows, tcTplTotalTimes, tcUnitPrice,
      loadTcTemplates, openTcTpl, searchTcProducts, addTcTplItem, submitTcTpl, copyTcTpl, toggleTcTpl, removeTcTpl,
      tcRows, tcKeyword, tcStatus, tcExpiring, tcPage, tcSize, tcTotal, loadTcCards, tcStatusBadge, tcStoreName,
      tcDetailModal, tcDetail, tcDetailTab, openTcDetail, reverseTcVerify,
      tcVerifyModal, tcVerifyCard, tcVerifyItems, tcVerifyForm, openTcVerify, submitTcVerify,
      tcSellModal, tcSellMemberKey, tcSellMemberRows, tcSellMember, tcSellTemplates, tcSellForm,
      openTcSell, searchTcSellMembers, pickTcSellMember, submitTcSell,
      tcOpModal, tcOpType, tcOpCard, tcOpItems, tcOpForm, tcOpTitle, openTcOp, submitTcOp, submitTcUnfreeze,
    };

