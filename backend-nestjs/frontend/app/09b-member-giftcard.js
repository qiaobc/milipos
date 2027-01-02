/* ===== 拆分片段：09b-member-giftcard.js =====
   本段：礼品卡（批量发卡 / 售卡 / 作废 / 看台账）、会员流水查询与错账冲正
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ==================== 会员管理 / 礼品卡（1.17.0） ====================
    // 一张礼品卡就是一条会员档案（类别 GIFT）：收银台按卡号就能识别、能用储值结算。
    // 发卡 = 建空卡（待售、余额 0）；售卡 = 给这张卡充值（钱进班次）；作废要求余额为 0。
    const GC_STATUS = [{ key: 0, name: '全部' }, { key: 2, name: '待售' }, { key: 1, name: '可用' }];
    const gcKeyword = ref('');
    const gcStatus = ref(0);
    const gcRows = ref([]);
    const gcPage = ref(1);
    const gcSize = ref(10);
    const gcTotal = ref(0);
    const gcSum = ref('0.00');
    const gcIssueModal = ref(false);
    const gcIssueCount = ref(10);
    const gcSaleModal = ref(false);
    const gcSaleTarget = ref(null);
    const gcSaleAmount = ref('100');
    const gcSaleGift = ref('');
    const gcSaleGiftPoints = ref('');
    const gcSaleChannel = ref('cash');
    const gcSaving = ref(false);
    const gcSums = computed(() => (Number(gcSaleAmount.value || 0) + Number(gcSaleGift.value || 0)).toFixed(2));

    // 分页取礼品卡列表（按卡号、状态筛）
    async function loadGiftCards() {
      const q = new URLSearchParams({ page: gcPage.value, size: gcSize.value });
      if (gcKeyword.value.trim()) q.set('keyword', gcKeyword.value.trim());
      if (Number(gcStatus.value)) q.set('status', gcStatus.value);
      try {
        const d = await request('/gift-cards?' + q.toString());
        gcRows.value = d.records || []; gcTotal.value = d.total || 0; gcSum.value = d.sumBalance || '0.00';
      } catch (e) { gcRows.value = []; gcTotal.value = 0; showToast(e.message, 'error'); }
    }
    // 礼品卡按条件查询（回到第 1 页）
    function gcSearch() { gcPage.value = 1; loadGiftCards(); }
    // 打开批量发卡弹窗，默认发 10 张
    function openGcIssue() { gcIssueCount.value = 10; gcIssueModal.value = true; }
    // 提交批量发卡：数量必须大于 0
    async function submitGcIssue() {
      const n = Number(gcIssueCount.value || 0);
      if (!(n > 0)) { showToast('发卡数量要大于 0', 'error'); return; }
      gcSaving.value = true;
      try {
        const d = await request('/gift-cards/issue', { method: 'POST', body: JSON.stringify({ count: n }) });
        gcIssueModal.value = false;
        showToast('已生成 ' + d.count + ' 张待售卡，售出时才收钱入账');
        gcSearch();
      } catch (e) { showToast(e.message, 'error'); }
      finally { gcSaving.value = false; }
    }
    // 打开礼品卡销售弹窗，默认售价 100 元
    function openGcSale(r) {
      gcSaleTarget.value = r;
      gcSaleAmount.value = '100'; gcSaleGift.value = ''; gcSaleGiftPoints.value = ''; gcSaleChannel.value = 'cash';
      gcSaleModal.value = true;
    }
    // 提交礼品卡销售（可带赠送金额与积分）
    async function submitGcSale() {
      const r = gcSaleTarget.value;
      if (!r) return;
      const amt = Number(gcSaleAmount.value || 0);
      if (!(amt > 0)) { showToast('售卡金额必须大于 0', 'error'); return; }
      gcSaving.value = true;
      try {
        await request('/gift-cards/' + r.id + '/sale', {
          method: 'POST',
          body: JSON.stringify({
            amount: amt, giftAmount: Number(gcSaleGift.value || 0),
            giftPoints: Number(gcSaleGiftPoints.value || 0), channel: gcSaleChannel.value,
          }),
        });
        gcSaleModal.value = false;
        showToast('售卡成功：已收 ¥' + money(amt) + '，卡内余额已入账');
        loadGiftCards();
        if (pageTabsOn.members) loadMembers();
      } catch (e) { showToast(e.message, 'error'); }
      finally { gcSaving.value = false; }
    }
    // 作废礼品卡：有余额时后端不允许作废，得先退或消费完
    async function voidGiftCard(r) {
      const ok = await uiConfirm(
        `确定作废礼品卡 ${r.cardNo} 吗？作废后这张卡不能再当会员卡识别。卡里还有余额时不能作废，需先把钱退掉或让顾客消费完。`,
        { title: '作废礼品卡', confirmText: '作废', cancelText: '取消' },
      );
      if (!ok) return;
      try {
        await request('/gift-cards/' + r.id + '/void', { method: 'POST', body: JSON.stringify({ reason: '后台作废' }) });
        showToast('已作废');
        loadGiftCards();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 从礼品卡看会员台账（把卡当会员打开）
    function gcOpenLedger(r) {
      openMemberLedger({ id: r.id, name: r.name, memberNo: r.memberNo, cardNo: r.cardNo, balance: r.balance, points: 0 });
    }

    // 打开会员充值弹窗，默认充 100 元、现金
    function showRecharge(m) {
      rechargeTarget.value = m; rechargeAmount.value = 100; rechargeChannel.value = 'cash';
      rechargeModal.value = true;
    }
    // 提交会员充值：要输当前登录账号的密码二次确认
    async function submitRecharge() {
      const amt = Number(rechargeAmount.value || 0);
      const pwd = await uiConfirm(
        `给「${rechargeTarget.value.name || '未命名会员'}」充值 ¥${money(amt)}。请输入你当前登录账号的密码确认。`,
        { title: '确认充值', confirmText: '确认充值', needPassword: true },
      );
      if (!pwd || !pwd.ok) return;
      if (!String(pwd.password || '').trim()) { showToast('请输入密码后再充值', 'error'); return; }
      try {
        await request('/members/' + rechargeTarget.value.id + '/recharge', {
          method: 'POST',
          body: JSON.stringify({
            amount: rechargeAmount.value, remark: '后台充值', channel: rechargeChannel.value,
            assertPassword: true, password: String(pwd.password || ''),
          }),
        });
        rechargeModal.value = false; showToast('充值成功'); loadMembers(); loadDashboard();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 会员档案行内「同步第三方」（v1.13.2）：以前只同步太米一家，现在按该会员手机号
    // 到太米、鲸有米（同一套 OEM 接口）各拉一次积分/余额。门店接了几家就同步几家：
    // 后端按「档案填了第三方会员名 / 台账有扣减 / 已有快照」判定渠道，没启用的通道自动跳过。
    // 每家的结果各存一行快照，列表行按渠道逐个显示「太米 120 分 / 鲸有米 80 分」。
    async function syncThirdParty(m) {
      if (m._syncing) return;
      m._syncing = true;
      try {
        const d = await request('/members/' + m.id + '/thirdparty-sync', { method: 'POST' });
        const list = Array.isArray(d.results) ? d.results : [];
        m.channelSnaps = Array.isArray(d.snaps) ? d.snaps : [];
        const ok = list.filter((x) => x.ok);
        const fail = list.filter((x) => !x.ok && !x.skipped);
        const skip = list.filter((x) => x.skipped);
        // 太米是主通道：成功时后端也回写了 member.taimi_*，这里同步刷新老字段，
        // 保证档案页/收银台读 taimi_* 的地方不留旧值
        const tm = ok.find((x) => x.code === 'TAIMI');
        if (tm) {
          m.taimiPoints = tm.points; m.taimiBalance = tm.balance;
          m.taimiSyncStatus = 1; m.taimiSyncMsg = ''; m.taimiSyncedAt = d.syncedAt;
        } else if (!m.channelSnaps.length && fail.length) {
          m.taimiSyncStatus = 2; m.taimiSyncMsg = fail[0].msg || '同步失败';
        }
        // 徽标：这次同步成功的渠道补进「在哪些通道有账」的标记里
        const chans = new Set(Array.isArray(m.taimiChannels) ? m.taimiChannels : []);
        ok.forEach((x) => chans.add(x.code));
        m.taimiChannels = ['TAIMI', 'JINGYOUMI'].filter((c) => chans.has(c));
        // 查无此人（noMember）不算失败，只在没一家成功时提一句，别让列表满屏红字
        const noMember = list.filter((x) => x.noMember);
        if (ok.length) {
          showToast('已同步：' + ok.map((x) => x.name + ' ' + x.points + ' 分（余额 ¥' + money(x.balance) + '）').join('；'));
        } else if (fail.length) {
          showToast('同步失败：' + fail.map((x) => x.name + ' ' + (x.msg || '')).join('；'), 'error');
        } else if (noMember.length) {
          showToast(noMember.map((x) => x.msg).join('；'));
        } else {
          showToast(skip.length ? skip.map((x) => x.msg).join('；') : '没有可同步的第三方通道', 'error');
        }
      } catch (e) {
        m.taimiSyncStatus = 2; m.taimiSyncMsg = e.message || '同步失败';
        showToast('同步失败：' + (e.message || '未知错误'), 'error');
      } finally { m._syncing = false; }
    }
    // 老名字保留：别的页面/键位如果还按 syncTaimi 调，走同一套多通道路径
    const syncTaimi = syncThirdParty;
    // ---------- 会员流水（只增不改，记错只能冲正） ----------
    const memLgModal = ref(false);
    const memLgMember = ref({});
    const memLgType = ref(1);
    const memLgRows = ref([]);
    const memLgPage = ref(1);
    const memLgSize = ref(20);
    const memLgTotal = ref(0);
    const memLgTarget = ref(null);
    const memLgReason = ref('');
    // 台账某行的金额：按余额/积分页签取对应字段
    function memLgVal(r) { return memLgType.value === 1 ? Number(r.amount || 0) : Number(r.points || 0); }
    // 台账金额的正负样式（扣减标红）
    function memLgNumCls(r) { const v = memLgVal(r); return v < 0 ? 'neg' : (v > 0 ? 'pos' : ''); }
    // 台账金额文案：带 +/− 与货币/积分单位
    function memLgAmtText(r) {
      if (memLgType.value === 1) {
        const v = Number(r.amount || 0);
        return (v > 0 ? '+' : (v < 0 ? '-' : '')) + '¥' + Math.abs(v).toFixed(2);
      }
      const p = Number(r.points || 0);
      return (p > 0 ? '+' : '') + p;
    }
    // 打开会员台账弹窗，默认落在余额页签并清空冲账表单
    function openMemberLedger(m) {
      memLgMember.value = { ...m };
      memLgType.value = 1; memLgPage.value = 1; memLgRows.value = []; memLgTotal.value = 0;
      memLgTarget.value = null; memLgReason.value = '';
      memLgModal.value = true; loadMemberLedger();
    }
    // 分页取会员台账（余额或积分）
    async function loadMemberLedger() {
      if (!memLgMember.value?.id) return;
      try {
        const d = await request(`/members/${memLgMember.value.id}/ledger?accountType=${memLgType.value}&page=${memLgPage.value}&size=${memLgSize.value}`);
        memLgRows.value = d.records || []; memLgTotal.value = d.total || 0;
        memLgMember.value = { ...memLgMember.value, balance: d.balance, points: d.points };
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 切余额/积分台账页签并重取
    function switchMemberLedger(t) {
      memLgType.value = t; memLgPage.value = 1;
      memLgRows.value = []; memLgTotal.value = 0; memLgTarget.value = null;
      loadMemberLedger();
    }
    // 选中一条台账准备冲账（反向调整），要求填原因
    function askLedgerReverse(r) { memLgTarget.value = r; memLgReason.value = ''; }
    // 提交台账冲账：必须填原因，后端会留痕
    async function submitLedgerReverse() {
      const t = memLgTarget.value;
      if (!t) return;
      try {
        await request(`/members/ledger/${t.id}/reverse`, {
          method: 'POST', body: JSON.stringify({ reason: memLgReason.value || '记账有误' }),
        });
        showToast('已冲正：新写一条相反流水，原流水保留');
        memLgTarget.value = null; memLgReason.value = '';
        loadMemberLedger(); loadMembers();
      } catch (e) { showToast(e.message, 'error'); }
    }    // ---------- 会员档案（新增/编辑）+ 会员设置（必填字段） ----------
    const MEMBER_CARD_TYPES = [
      { value: 1, name: '条码卡' }, { value: 2, name: 'IC 卡' }, { value: 3, name: 'ID 卡' },
      { value: 4, name: '磁条卡' }, { value: 5, name: '二维码卡' },
    ];
    const MEMBER_SOURCES = ['门店开卡', '收银台开卡', '小程序', '微信会员卡', '线上商城', '批量导入'];
    const MEMBER_REQUIRED_FIELDS = [
      { key: 'name', label: '会员姓名' }, { key: 'memberCategoryId', label: '会员类别' },
      { key: 'phone', label: '手机号码' }, { key: 'cardNo', label: '卡号' },
      { key: 'cardType', label: '卡类型' }, { key: 'gender', label: '性别' },
      { key: 'birthday', label: '阳历生日' }, { key: 'lunarBirthday', label: '阴历生日' },
      { key: 'idCard', label: '身份证号' }, { key: 'avatar', label: '会员照片' },
      { key: 'email', label: '电子邮箱' }, { key: 'wechatNick', label: '微信昵称' },
      { key: 'joinDate', label: '入会日期' }, { key: 'issueOrg', label: '发卡机构' },
      { key: 'tel', label: '座机号码' },
    ];
    // 会员类别是必填项：设置页里显示为已勾选且不可取消（后端也强制校验）
    const MEMBER_LOCKED_REQUIRED = ['memberCategoryId'];
    // 第三方会员名渠道（与后端 MEMBER_EXTERNAL_CHANNELS 一致）；以后接美团、抖音只改这一处
    const MEMBER_EXTERNAL_CHANNELS = [
      { code: 'TAIMI', name: '太米积分' }, { code: 'JINGYOUMI', name: '鲸有米' },
      { code: 'MEITUAN', name: '美团' }, { code: 'MEITUAN_GROUP', name: '美团团购' },
      { code: 'DOUYIN', name: '抖音' }, { code: 'OTHER', name: '其他' },
    ];
    const memberRequired = ref([]); const memberCardNoAuto = ref(true);
    const memberSetting = reactive({ cardNoAuto: 1, defaultCategoryId: 0, requiredFields: [] });
    // 判断某个会员字段是否必填（按后台字段设置）
    function memberIsReq(key) { return memberRequired.value.includes(key); }
    // 快速建档区固定常显这几项（收银台/前台开卡就填这些），其余字段收进「更多资料」折叠区
    const MEMBER_QUICK_KEYS = ['name', 'phone', 'memberCategoryId', 'cardNo'];
    const memberMoreOpen = ref(false);
    /** 折叠区里如果有字段被本店设为必填，收起状态下提示一句，免得点保存才报错找不到地方填 */
    const memberMoreHint = computed(() => {
      if (memberMoreOpen.value) return '';
      const hot = MEMBER_REQUIRED_FIELDS
        .filter((f) => MEMBER_QUICK_KEYS.indexOf(f.key) < 0 && memberRequired.value.indexOf(f.key) >= 0)
        .map((f) => f.label);
      return hot.length ? ('本店把「' + hot.join('、') + '」设为必填，请展开「更多资料」填写') : '';
    });
    // 会员字段 key → 中文名
    function memberFieldLabel(key) {
      const f = MEMBER_REQUIRED_FIELDS.find((x) => x.key === key);
      return f ? f.label : key;
    }
    // 会员卡类型值 → 名称
    function memberCardTypeName(v) {
      const t = MEMBER_CARD_TYPES.find((x) => x.value === Number(v || 1));
      return t ? t.name : '-';
    }
    // 会员类别 id → 名称
    function memberCategoryName(id) {
      const c = mcRows.value.find((x) => x.id === Number(id));
      return c ? c.name : '-';
    }
    // 今天的 YYYY-MM-DD（开卡默认入会日期）：统一用全局 todayStr（01-boot-consts.js）
    // 开卡的空表单（含默认入会日期、空的外部账号列表）
    function emptyMemberForm() {
      return {
        id: 0, name: '', avatar: '', phone: '', cardNo: '', memberCategoryId: 0, cardType: 1, status: 1,
        origCardNo: '', registerSource: '', joinDate: todayStr(), expireDate: '', issueDate: todayStr(),
        issueOrg: '', deposit: 0, remark: '', wechatNick: '', lunarBirthday: '', birthday: '',
        idCard: '', email: '', tel: '', gender: 0,
        balance: 0, points: 0, totalConsumption: 0, consumptionCount: 0,
        totalRecharge: 0, giftBalance: 0, electronicChange: 0,
        // 第三方会员名（美团/抖音/太米/鲸有米…），一个会员可挂多家
        externals: [],
        // 自定义字段值（1.31）：{ 字段编码: 值 }，随会员一起提交，后端存 member.ext_json
        ext: {},
      };
    }
    const memberModal = ref(false); const memberEditing = ref(false); const memberForm = reactive(emptyMemberForm());
    const memberQrModal = ref(false); const memberQrUrl = ref(''); const memberQrTarget = ref('');
    // 打开会员弹窗：开卡默认收起「更多资料」，只留常填项
    function showMemberModal(m) {
      const base = emptyMemberForm();
      // 开卡走快速模式：照片、生日、证件、卡信息、第三方会员名默认收起
      memberMoreOpen.value = false;
      if (m && m.id) {
        memberEditing.value = true;
        base.id = m.id;
        ['name', 'avatar', 'phone', 'cardNo', 'cardType', 'status', 'origCardNo', 'registerSource', 'joinDate',
          'expireDate', 'issueDate', 'issueOrg', 'deposit', 'remark', 'wechatNick', 'lunarBirthday',
          'birthday', 'idCard', 'email', 'tel', 'balance', 'points', 'totalConsumption', 'consumptionCount',
          'totalRecharge', 'giftBalance', 'electronicChange'].forEach((k) => {
          if (m[k] !== undefined && m[k] !== null) base[k] = m[k];
        });
        base.memberCategoryId = Number(m.memberCategoryId || 0);
        base.gender = Number(m.gender || 0);
        base.cardType = Number(m.cardType || 1);
        base.status = Number(m.status === 0 ? 0 : 1);
        // 第三方会员名只有详情接口带，列表行没有：打开编辑时补拉一次
        base.externals = [];
        request('/members/' + m.id).then((d) => {
          if (memberForm.id !== m.id) return;
          memberForm.externals = Array.isArray(d.externals) ? d.externals : [];
          // 详情里带最新的自定义字段值：列表行可能是旧值或没带，以详情为准
          if (d.ext && typeof d.ext === 'object') {
            memberForm.ext = Object.assign({}, d.ext);
            cfInitValues('member', memberForm.ext);
          }
        }).catch(() => {});
      } else {
        memberEditing.value = false;
        base.memberCategoryId = Number(memberSetting.defaultCategoryId || 0);
        base.cardType = 1;
        // 注册来源由系统自动记录，新增时先按「后台建档」显示，后端也会按入口再定一次
        base.registerSource = '门店开卡';
        base.externals = [];
      }
      Object.assign(memberForm, base);
      // 自定义字段值（1.31）：行数据没带 ext（列表接口不带也行），编辑时按 id 补一次详情再填
      memberForm.ext = m && m.ext && typeof m.ext === 'object' ? Object.assign({}, m.ext) : {};
      loadCustomFieldDefs().then(() => cfInitValues('member', memberForm.ext));
      memberModal.value = true;
      loadMemberCategories().then(() => {
        // 会员类别必填：没选过就默认第一个启用的分类，别让人建出「无分类」会员
        if (!Number(memberForm.memberCategoryId) && mcRows.value.length) {
          memberForm.memberCategoryId = Number(mcRows.value[0].id);
        }
      });
    }

