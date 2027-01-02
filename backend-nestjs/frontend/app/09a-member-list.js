/* ===== 拆分片段：09a-member-list.js =====
   本段：会员管理列表与筛选、卡充值工作台（充值 / 充值记录 / 充值方案三标签）
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 会员管理 ----------
    const members = ref([]); const memberTotal = ref(0); const memberKeyword = ref('');
    const memberPage = ref(1); const memberSize = ref(20);
    // 条件区（1.32）：手机号 + 自定义字段筛选，默认收起，点「更多条件」展开
    const memberPhone = ref('');
    const memberFilterExpanded = ref(false);
    // 列表三态（1.44.6）：加载中 / 加载失败可重试 / 真的没有会员。
    // 坑：原来请求失败只弹一个 toast 就完事，表格直接落成「暂无会员 + 共 0 条」，
    //     百万会员冷读被 30 秒超时掐断时，页面看着就像库里根本没有会员。
    const memberLoading = ref(false);
    const memberLoadError = ref('');
    // 会员列表首屏单独放宽到 90 秒：100 万行冷读实测 12~45 秒，默认 30 秒会先被客户端掐断，
    // 只能靠用户自己再点一次「查询」才出数（这就是「刚进来没有会员」的现场）。
    const MEMBER_LIST_TIMEOUT_MS = 90000;
    // 分页取会员列表，带上关键词与筛选条件
    async function loadMembers() {
      // 同上：会员列表的自定义列按定义渲染
      loadCustomFieldDefs();
      memberLoading.value = true;
      memberLoadError.value = '';
      try {
        const q = new URLSearchParams({ page: memberPage.value, size: memberSize.value });
        if (memberKeyword.value) q.set('keyword', memberKeyword.value);
        if (memberPhone.value) q.set('phone', memberPhone.value);
        // 自定义字段筛选（1.32）：有填才带，后端按 ext_json 做包含匹配
        const extQ = cfFilterExt('member');
        if (extQ) q.set('ext', extQ);
        const d = await request('/members?' + q, { timeoutMs: MEMBER_LIST_TIMEOUT_MS });
        members.value = (d && d.records) || [];
        memberTotal.value = Number((d && d.total) || 0);
      } catch (e) {
        // 失败不再静默落空表：清掉旧数据，把原因挂在表体上，并给「重新加载」按钮
        members.value = []; memberTotal.value = 0;
        memberLoadError.value = (e && e.message) || '加载失败';
        showToast(memberLoadError.value, 'error');
      } finally {
        memberLoading.value = false;
      }
    }
    // 会员列表回到第 1 页重查
    function reloadMembers() { memberPage.value = 1; loadMembers(); }
    // 重置会员筛选：关键词、手机号、自定义字段一起清（不然「重置」只清一半）
    function resetMemberFilter() {
      memberKeyword.value = ''; memberPhone.value = '';
      cfFilterClear('member');
      memberPage.value = 1;
      loadMembers();
    }
    const rechargeModal = ref(false); const rechargeTarget = ref({}); const rechargeAmount = ref(100);
    const rechargeChannel = ref('cash');
    // ==================== 会员管理 / 卡充值（1.17.0） ====================
    // 独立充值工作台：先定位会员 → 点充值方案自动带出实收/赠送 → 确认充值。
    // 钱走的是同一个充值接口（member.recharge），所以班次现金、储值流水、操作日志与收银台完全一致。
    const MR_CHANNELS = [
      { key: 'cash', name: '现金' }, { key: 'wechat', name: '微信' }, { key: 'alipay', name: '支付宝' },
      { key: 'card', name: '银行卡' }, { key: 'other', name: '其他' },
    ];
    // 卡充值渠道 key → 中文名
    const mrChannelName = (k) => (MR_CHANNELS.find((c) => c.key === k) || {}).name || k || '现金';
    const mrKeyword = ref('');
    const mrMember = ref(null);
    const mrAmount = ref('');
    const mrGift = ref('');
    const mrGiftPoints = ref('');
    const mrChannel = ref('cash');
    const mrRemark = ref('');
    const mrRules = ref([]);
    const mrRecords = ref([]);
    const mrPage = ref(1);
    const mrSize = ref(10);
    const mrTotal = ref(0);
    const mrSumAmount = ref('0.00');
    const mrSumGift = ref('0.00');
    const mrRecKeyword = ref('');
    const mrFrom = ref('');
    const mrTo = ref('');
    const mrRuleModal = ref(false);
    // 一条方案 = 规则名称 + 有效时间 + 适用门店 + 储值阶梯（多档）+ 会员分类 + 每月限次
    const mrRuleForm = reactive({
      id: null, name: '',
      validType: 0, validStart: '', validEnd: '',
      scopeType: 1, scopeStoreIds: [], scopeCategoryType: 1, scopeCategoryIds: [],
      monthLimit: 0, sort: 0, remark: '', status: 1,
      tiers: [{ rechargeAmount: '', giftAmount: '', giftPoints: '' }],
    });
    // 选中会员后按「门店 + 会员分类 + 有效期 + 每月次数」过滤出来的可用方案
    const mrMemberRules = ref([]);
    // 点了哪一档：带 ruleId/tierId 交给后端，后端按档位取金额并复核限次
    const mrRulePicked = ref({ ruleId: 0, tierId: 0 });
    const mrCategoryOptions = ref([]);
    const mrStoreOptions = computed(() => (currentStoreOptions.value || []).filter((s) => Number(s.status ?? 1) === 1));
    // 没选会员时先按门店/有效期展示（分类限定的要选会员后才知道能不能用）
    const mrShowRules = computed(() => {
      if (mrMember.value) return mrMemberRules.value;
      return mrRules.value.filter((r) => Number(r.status) === 1 && r.validNow !== false);
    });
    const mrSaving = ref(false);
    // 卡充值页三个子标签：1 充值 / 2 充值记录 / 3 充值方案
    // 从菜单点进来（新开页签）默认落在「充值」；同一标签页刷新后停在上次的子标签
    const MR_TAB_KEY = 'retail_mr_tab';
    function readMrTab() {
      try { const v = Number(sessionStorage.getItem(MR_TAB_KEY) || 1); return (v === 2 || v === 3) ? v : 1; }
      catch (e) { return 1; }
    }
    const mrTab = ref(readMrTab());
    // 切卡充值页签（充值/记录/方案），页码记住到 sessionStorage
    function mrTabSet(n) {
      const v = Number(n);
      mrTab.value = (v === 2 || v === 3) ? v : 1;
      try { sessionStorage.setItem(MR_TAB_KEY, String(mrTab.value)); } catch (e) { /* 隐私模式忽略 */ }
    }
    const mrToAccount = computed(() => (Number(mrAmount.value || 0) + Number(mrGift.value || 0)).toFixed(2));

    // 清空充值表单（金额、赠送、积分、备注、已选方案）
    function mrResetForm() {
      mrAmount.value = ''; mrGift.value = ''; mrGiftPoints.value = ''; mrRemark.value = '';
      mrRulePicked.value = { ruleId: 0, tierId: 0 };
    }
    // 取后台配置的充值方案与储值阶梯
    async function loadMrRules() {
      try { const d = await request('/members/recharge-rules'); mrRules.value = d.records || []; }
      catch (e) { mrRules.value = []; }
    }
    /** 会员可用方案（点档位前先按会员门店/分类/有效期/次数过滤） */
    async function loadMrMemberRules() {
      if (!mrMember.value) { mrMemberRules.value = []; return; }
      try {
        const d = await request('/members/recharge-rules/for/' + mrMember.value.id);
        mrMemberRules.value = d.records || [];
      } catch (e) { mrMemberRules.value = []; }
    }
    /** 弹窗里的门店、会员分类选项 */
    async function loadMrRuleOptions() {
      if (!currentStoreOptions.value.length) { try { await resolveStore(); } catch (e) { /* 门店取不到时弹窗里给提示 */ } }
      if (mrCategoryOptions.value.length) return;
      try {
        const d = await request('/member-categories?page=1&size=200');
        mrCategoryOptions.value = (d.records || []).filter((c) => Number(c.memberType) !== 3);
      } catch (e) { mrCategoryOptions.value = []; }
    }
    // 分页取充值记录，支持关键词与日期区间
    async function loadMrRecords() {
      const q = new URLSearchParams({ page: mrPage.value, size: mrSize.value });
      if (mrRecKeyword.value.trim()) q.set('keyword', mrRecKeyword.value.trim());
      if (mrFrom.value) q.set('from', mrFrom.value);
      if (mrTo.value) q.set('to', mrTo.value);
      try {
        const d = await request('/members/recharges?' + q.toString());
        mrRecords.value = d.records || []; mrTotal.value = d.total || 0;
        mrSumAmount.value = d.sumAmount || '0.00'; mrSumGift.value = d.sumGift || '0.00';
      } catch (e) { mrRecords.value = []; mrTotal.value = 0; showToast(e.message, 'error'); }
    }
    // 充值记录按条件查询（回到第 1 页）
    function mrSearch() { mrPage.value = 1; loadMrRecords(); }
    // 按会员号/手机号/卡号找会员，并带出可用的充值方案
    async function mrFindMember() {
      const kw = String(mrKeyword.value || '').trim();
      if (!kw) { showToast('请输入会员号 / 手机号 / 卡号', 'error'); return; }
      try {
        const m = await request('/members/identify/' + encodeURIComponent(kw));
        mrMember.value = m;
        mrKeyword.value = '';
        if (!mrAmount.value) mrAmount.value = '100';
        loadMrMemberRules();
      } catch (e) { mrMember.value = null; showToast(e.message || '没找到这个会员', 'error'); }
    }
    // 清掉当前选中的充值会员与方案
    function mrClearMember() { mrMember.value = null; mrMemberRules.value = []; mrResetForm(); }
    // 选一个储值阶梯：本月次数用完的不让选
    function mrPickRule(r, t) {
      const tier = t || (r.tiers && r.tiers[0]) || null;
      if (!tier) return;
      if (r.remainTimes === 0) { showToast('这个方案本月次数已用完，换个方案或等下个月', 'error'); return; }
      mrAmount.value = Number(tier.rechargeAmount).toFixed(2);
      mrGift.value = Number(tier.giftAmount) > 0 ? Number(tier.giftAmount).toFixed(2) : '';
      mrGiftPoints.value = Number(tier.giftPoints) > 0 ? String(tier.giftPoints) : '';
      mrRulePicked.value = { ruleId: Number(r.id) || 0, tierId: Number(tier.id) || 0 };
    }
    /** 手改金额就脱离方案：不带 ruleId，避免后端按档位把金额改回去 */
    function mrAmountEdited() { mrRulePicked.value = { ruleId: 0, tierId: 0 }; }
    async function submitMrRecharge() {
      if (!mrMember.value) { showToast('先在上面查询会员，再充值', 'error'); return; }
      const amt = Number(mrAmount.value || 0);
      if (!(amt > 0)) { showToast('充值金额必须大于 0', 'error'); return; }
      // 充值算动钱的操作：确认前要先输当前登录账号的密码，避免别人坐在这台电脑上顺手充值
      const pwd = await uiConfirm(
        `给「${mrMember.value.name || '未命名会员'}」充值：实收 ¥${money(amt)}，本次到账 ¥${mrToAccount.value}`
        + (Number(mrGiftPoints.value) > 0 ? `，另赠 ${mrGiftPoints.value} 积分` : '')
        + '。请输入你当前登录账号的密码确认。',
        { title: '确认充值', confirmText: '确认充值', needPassword: true },
      );
      if (!pwd || !pwd.ok) return;
      if (!String(pwd.password || '').trim()) { showToast('请输入密码后再充值', 'error'); return; }
      mrSaving.value = true;
      try {
        await request('/members/' + mrMember.value.id + '/recharge', {
          method: 'POST',
          body: JSON.stringify({
            amount: amt,
            giftAmount: Number(mrGift.value || 0),
            giftPoints: Number(mrGiftPoints.value || 0),
            channel: mrChannel.value,
            ruleId: mrRulePicked.value.ruleId || undefined,
            tierId: mrRulePicked.value.tierId || undefined,
            remark: String(mrRemark.value || '').trim() || '后台卡充值',
            assertPassword: true,
            password: String(pwd.password || ''),
          }),
        });
        showToast('充值成功：实收 ¥' + money(amt) + '，赠送 ¥' + money(mrGift.value || 0));
        const mid = mrMember.value.id;
        mrResetForm();
        try { mrMember.value = await request('/members/' + mid); } catch (e) { /* 余额刷新失败不影响这笔已成功的充值 */ }
        loadMrRecords();
        loadMrMemberRules();
        if (pageTabsOn.members) loadMembers();
      } catch (e) { showToast(e.message, 'error'); }
      finally { mrSaving.value = false; }
    }
    // 加一档储值阶梯（最多 20 档）
    function mrAddTier() {
      if (mrRuleForm.tiers.length >= 20) { showToast('储值阶梯最多 20 档', 'error'); return; }
      mrRuleForm.tiers.push({ rechargeAmount: '', giftAmount: '', giftPoints: '' });
    }
    // 删一档储值阶梯（至少留一档）
    function mrRemoveTier(i) {
      if (mrRuleForm.tiers.length <= 1) { showToast('至少留一档储值阶梯', 'error'); return; }
      mrRuleForm.tiers.splice(i, 1);
    }
    // 打开充值方案弹窗：编辑回填，新建给空表单
    function showMrRuleModal(r) {
      loadMrRuleOptions();
      if (r) {
        Object.assign(mrRuleForm, {
          id: r.id, name: r.name,
          validType: Number(r.validType) === 1 ? 1 : 0,
          validStart: r.validStart || '', validEnd: r.validEnd || '',
          scopeType: Number(r.scopeType) === 2 ? 2 : 1,
          scopeStoreIds: (r.scopeStoreIds || []).map(Number),
          scopeCategoryType: Number(r.scopeCategoryType) === 2 ? 2 : 1,
          scopeCategoryIds: (r.scopeCategoryIds || []).map(Number),
          monthLimit: Number(r.monthLimit) || 0,
          sort: Number(r.sort) || 0, remark: r.remark || '', status: Number(r.status) === 0 ? 0 : 1,
          tiers: (r.tiers && r.tiers.length
            ? r.tiers.map((t) => ({
                rechargeAmount: Number(t.rechargeAmount) ? String(Number(t.rechargeAmount).toFixed(2)) : '',
                giftAmount: Number(t.giftAmount) ? String(Number(t.giftAmount).toFixed(2)) : '',
                giftPoints: Number(t.giftPoints) ? String(Number(t.giftPoints)) : '',
              }))
            : [{ rechargeAmount: '', giftAmount: '', giftPoints: '' }]),
        });
      } else {
        Object.assign(mrRuleForm, {
          id: null, name: '', validType: 0, validStart: '', validEnd: '',
          scopeType: 1, scopeStoreIds: [], scopeCategoryType: 1, scopeCategoryIds: [],
          monthLimit: 0, sort: 0, remark: '', status: 1,
          tiers: [{ rechargeAmount: '', giftAmount: '', giftPoints: '' }],
        });
      }
      mrRuleModal.value = true;
    }
    // 提交充值方案：名称必填、至少一档且充值金额大于 0
    async function submitMrRule() {
      const f = mrRuleForm;
      if (!String(f.name || '').trim()) { showToast('规则名称不能空，例如「门店储值优惠」', 'error'); return; }
      const tiers = (f.tiers || []).filter((t) => Number(t.rechargeAmount) > 0);
      if (!tiers.length) { showToast('储值阶梯至少填一档，充值金额要大于 0', 'error'); return; }
      const amts = tiers.map((t) => Number(t.rechargeAmount).toFixed(2));
      if (new Set(amts).size !== amts.length) { showToast('储值阶梯里有重复的充值金额，请删掉一档', 'error'); return; }
      if (Number(f.validType) === 1) {
        if (!f.validStart && !f.validEnd) { showToast('指定时间要填开始或结束日期；长期有效请选「长期有效」', 'error'); return; }
        if (f.validStart && f.validEnd && f.validStart > f.validEnd) { showToast('开始日期不能晚于结束日期', 'error'); return; }
      }
      if (Number(f.scopeType) === 2 && !(f.scopeStoreIds || []).length) { showToast('适用门店选了「指定门店」，请至少勾一个门店', 'error'); return; }
      if (Number(f.scopeCategoryType) === 2 && !(f.scopeCategoryIds || []).length) { showToast('适用会员分类选了「指定分类」，请至少勾一个分类', 'error'); return; }
      mrSaving.value = true;
      try {
        await request('/members/recharge-rules', {
          method: 'POST',
          body: JSON.stringify({
            id: f.id || undefined, name: String(f.name).trim(),
            validType: Number(f.validType) === 1 ? 1 : 0,
            validStart: f.validStart || '', validEnd: f.validEnd || '',
            scopeType: Number(f.scopeType) === 2 ? 2 : 1,
            scopeStoreIds: (f.scopeStoreIds || []).map(Number),
            scopeCategoryType: Number(f.scopeCategoryType) === 2 ? 2 : 1,
            scopeCategoryIds: (f.scopeCategoryIds || []).map(Number),
            monthLimit: Math.min(999, Math.max(0, Math.floor(Number(f.monthLimit) || 0))),
            sort: Number(f.sort || 0),
            remark: String(f.remark || ''), status: Number(f.status) === 0 ? 0 : 1,
            tiers: tiers.map((t) => ({
              rechargeAmount: Number(t.rechargeAmount),
              giftAmount: Number(t.giftAmount || 0),
              giftPoints: Number(t.giftPoints || 0),
            })),
          }),
        });
        mrRuleModal.value = false;
        showToast('充值方案已保存');
        loadMrRules();
        if (mrMember.value) loadMrMemberRules();
      } catch (e) { showToast(e.message, 'error'); }
      finally { mrSaving.value = false; }
    }
    /** 列表上直接启用 / 停用 */
    async function toggleMrRule(r) {
      const next = Number(r.status) === 1 ? 0 : 1;
      try {
        await request('/members/recharge-rules/' + r.id + '/status', {
          method: 'POST', body: JSON.stringify({ status: next }),
        });
        showToast(next ? '已启用' : '已停用');
        loadMrRules();
        if (mrMember.value) loadMrMemberRules();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除充值方案：只影响以后能不能选，历史充值记录不动
    async function removeMrRule(r) {
      const ok = await uiConfirm(`删除充值方案「${r.name}」？删除后收银台和本页都不再显示它，已充值的历史记录不受影响。`, {
        title: '删除充值方案', confirmText: '删除', cancelText: '取消',
      });
      if (!ok) return;
      try {
        await request('/members/recharge-rules/' + r.id, { method: 'DELETE' });
        showToast('已删除');
        loadMrRules();
        if (mrMember.value) loadMrMemberRules();
      } catch (e) { showToast(e.message, 'error'); }
    }

