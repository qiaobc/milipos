/* ===== 拆分片段：09e-member-category.js =====
   本段：会员类别（会员类型 / 积分储值优惠 / 价格或折扣 / 适用范围）
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 会员管理：会员类别（会员类型 / 积分·储值·优惠 / 价格或折扣 / 适用范围） ----------
    const MC_CARD_TYPES = [
      { key: 'barcode', name: '条码卡' }, { key: 'ic', name: 'IC 卡' }, { key: 'id', name: 'ID 卡' },
      { key: 'mag', name: '磁条卡' }, { key: 'qr', name: '二维码卡' },
    ];
    const MC_MEMBER_TYPES = [
      { value: 1, name: '普通会员' }, { value: 2, name: '超级会员' }, { value: 3, name: '礼品卡' },
    ];
    const mcRows = ref([]); const mcKeyword = ref('');
    const mcCardTypes = ref(MC_CARD_TYPES.slice());
    const mcMemberTypes = ref(MC_MEMBER_TYPES.slice());
    const mcStores = ref([]);
    const mcModal = ref(false); const mcEditing = ref(false);
    const mcForm = reactive({
      id: null, code: '', name: '', memberType: 1,
      allowDiscount: true, allowPoints: true, allowStoredValue: true,
      discountType: 1, priceLevel: 1, discountRate: 95, pointsThreshold: 0,
      scopeType: 1, scopeStoreIds: [],
      // 会员日（1.22.0）：每周几 / 每月几号 / 会员日折扣 / 会员日积分倍数
      memberDayEnabled: false, memberDayWeekdays: [], memberDayDiscount: 0,
      memberDayPriceLevel: 0, memberDayPointsMultiple: 1,
      cardTypes: ['barcode'], status: 1, sort: 0, remark: '',
    });
    const mcWeekOptions = [
      { value: 1, name: '周一' }, { value: 2, name: '周二' }, { value: 3, name: '周三' },
      { value: 4, name: '周四' }, { value: 5, name: '周五' }, { value: 6, name: '周六' },
      { value: 7, name: '周日' },
    ];
    // 会员日星期值 → 中文名
    const mcWeekName = (v) => (mcWeekOptions.find((d) => d.value === Number(v)) || {}).name || '';
    // 每月几号用文本框填（8,18,28），提交时拆成数组
    const mcMonthDaysText = ref('');
    watch(() => mcForm.memberDayEnabled, (on) => {
      if (on && !mcForm.memberDayWeekdays.length && !mcMonthDaysText.value) mcForm.memberDayWeekdays = [3];
    });
    // 今天是不是会员日：拿表单里正在改的配置即时算，改完不用保存就能看到「今天生效」
    const mcMemberDayToday = computed(() => {
      if (!mcForm.memberDayEnabled) return '未启用';
      const wd = new Date().getDay() === 0 ? 7 : new Date().getDay();
      const md = new Date().getDate();
      const hitWeek = mcForm.memberDayWeekdays.includes(wd);
      const hitMonth = parseDayList(mcMonthDaysText.value).includes(md);
      if (hitWeek && hitMonth) return `是（${mcWeekName(wd)} · 每月 ${md} 日）`;
      if (hitWeek) return `是（${mcWeekName(wd)}）`;
      if (hitMonth) return `是（每月 ${md} 日）`;
      return '否';
    });
    const mcMemberDayDiscountLabel = computed(() => {
      const r = Number(mcForm.memberDayDiscount);
      if (!(r > 0 && r < 100)) return '= 沿用日常';
      return '= ' + (r / 10).toFixed(1) + ' 折';
    });
    /** 「8,18,28」→ [8,18,28]，非 1~31 的丢掉 */
    function parseDayList(txt) {
      return String(txt || '').split(/[,，\s]+/)
        .map((x) => Number(x)).filter((n) => Number.isInteger(n) && n >= 1 && n <= 31);
    }
    /** 列表上的会员日摘要：周三 8.5折 2倍 */
    function mcDaySummary(row) {
      const parts = [];
      if (row.memberDayWeekdays?.length) parts.push(row.memberDayWeekdays.map(mcWeekName).join('/'));
      if (row.memberDayMonthdays?.length) parts.push('每月 ' + row.memberDayMonthdays.join('/'));
      const dr = Number(row.memberDayDiscount);
      if (dr > 0 && dr < 100) parts.push((dr / 10).toFixed(1) + ' 折');
      else if (Number(row.memberDayPriceLevel) > 0) parts.push('会员价' + ([ '', '一', '二', '三' ][Number(row.memberDayPriceLevel)] || '一'));
      const mp = Number(row.memberDayPointsMultiple);
      if (mp > 1) parts.push(mp + ' 倍积分');
      return parts.join(' · ') || '已启用';
    }
    // 「85」在界面上读作 8.5 折，避免收银和管理员互相理解成「85 折」
    const mcDiscountLabel = computed(() => {
      const r = Number(mcForm.discountRate);
      if (!(r > 0 && r < 100)) return '—';
      return (r / 10).toFixed(1) + ' 折';
    });
    // 会员卡类型 key → 名称
    function mcCardName(key) {
      return (mcCardTypes.value.find((t) => t.key === key) || MC_CARD_TYPES.find((t) => t.key === key))?.name || key;
    }
    // 会员类别的折扣策略文案（不参与/会员价档位/几折）
    function mcDiscountText(row) {
      if (!row.allowDiscount) return '不参与';
      if (row.discountType === 1) return '会员价' + (['一', '二', '三'][Number(row.priceLevel) - 1] || '一');
      if (row.discountType === 2) return (Number(row.discountRate) / 10).toFixed(1) + ' 折';
      return '未设置';
    }
    // 会员类型值 → 名称
    function mcMemberTypeName(v) {
      return (mcMemberTypes.value.find((t) => Number(t.value) === Number(v)) || {}).name || '普通会员';
    }
    // 取会员类别可选门店（一次性，已取过就复用）
    async function loadMcStores() {
      if (mcStores.value.length) return;
      try { mcStores.value = await request('/stores/options'); } catch (e) { mcStores.value = []; }
    }
