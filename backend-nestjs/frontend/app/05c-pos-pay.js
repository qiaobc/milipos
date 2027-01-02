/* ===== 拆分片段：05c-pos-pay.js =====
   本段：找零与实收、确认收款、直扫付款码、改价/整单折扣、会员折扣与身份标签、积分抵现额度、抹零
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // 算找零：实收减应收，负数按 0 处理
    function posPayChange() {
      const rec = Number(posPay.received || 0);
      return Math.max(0, Math.round((rec - posPayDue.value) * 100) / 100);
    }
    /** 现金面额快捷键：应收金额 + 向上凑整的几档，触屏点一下就到账 */
    const cashQuickAmounts = computed(() => {
      const due = posPayDue.value;
      const out = [];
      [5, 10, 50, 100].forEach((step) => {
        const v = Math.ceil(due / step) * step;
        if (v > due + 0.001 && !out.includes(v)) out.push(v);
      });
      return out.slice(0, 4);
    });
    // 填实收金额：保留两位，非法值或负数不写
    function setCash(v) {
      const n = Math.round(Number(v) * 100) / 100;
      if (!Number.isFinite(n) || n < 0) return;
      posPay.received = n;
    }
    // 确认收款（积分通道）：通道预检不可用时直接拦下，避免拿到超时错还当成收到钱
    async function confirmPosPay() {
      // 太米预检明确不可用时拦住：此时提交只会拿到超时/未登录错误，还容易让收银员误以为已收款
      if (isPointsCh(posPay.channel) && taimiBlocked()) {
        posPay.error = posTaimi.message || (pointsChName(posPay.channel) + '暂不可用，请改用现金或扫码收款');
        return;
      }
      await doCheckout(posPay.channel, posPay.code, Number(posPay.received || 0));
    }
    // 直扫顾客付款码：弹窗打开、走「扫码直付」通道、拿码即收款
    async function scanPay(code) {
      if (!cart.value.length || paying.value) return;
      const ch = posScanDefault.value || POS_SCAN_DEFAULT;
      posPay.channel = ch;
      posPay.code = code;
      posPay.received = posPayDue.value;
      posPay.error = '';
      posPay.open = true;
      await doCheckout(ch, code, 0);
    }
    /** 进收银台时把「米」按钮状态拉一次；刚进页面令牌可能还没恢复，稍等重试 */
    function ensurePosTaimiStatus(tries) {
      const left = tries == null ? 8 : tries;
      if (page.value !== 'pos') return;
      if (!loggedIn.value || !token.value) {
        if (left > 0) setTimeout(() => ensurePosTaimiStatus(left - 1), 500);
        return;
      }
      loadPointsChannels();
      loadPosTaimiStatus();
      // 收银门店的收付款方式（后台改名/加外币后，收银台点进来自动拿到最新）
      loadPosPayMethods();
    }
    onMounted(() => { document.addEventListener('keydown', onPosScanKey); startTaimiKeepalive(); ensurePosTaimiStatus(); loadRoundingRule(); });
    watch(page, (v) => { if (v === 'pos') ensurePosTaimiStatus(); });
    onUnmounted(() => { document.removeEventListener('keydown', onPosScanKey); });
    // 收银台敏感操作：改价弹窗、整单优惠、积分抵扣
    const priceModal = ref(false);
    const priceTarget = ref({});
    const priceInput = ref('');
    const discountModal = ref(false);
    const discountForm = reactive({ rate: 100, rounding: 0 });
    const orderDiscountRate = ref(100);
    const roundingAmount = ref(0);
    const pointsUsed = ref(0);
    // 积分上下文：识别会员后拉一次，含可用积分、抵现规则（比例/起兑/封顶）、今日会员日倍数
    const posPointCtx = ref(null);
    const pointsDeductOn = ref(false); // 付款方式「积分抵现」是否已勾上
    // 该通道是否扫码类（扫码枪可直接读）
    function isScanChannel(key) { const c = CHANNELS.find(x => x.key === key); return !!(c && c.scan); }
    const totalQty = computed(() => cart.value.reduce((s, i) => s + i.qty, 0));
    // 赠品行（手工赠送/0 元兑奖）不计金额：小计、整单折扣、应收都不能把赠品算成收入
    const cartSubtotal = computed(() => cart.value.reduce(
      (s, i) => i.gift ? s : s + i.unitPrice * i.qty * (i.rate == null ? 1 : i.rate / 100), 0));
    const discountAmount = computed(() => cartSubtotal.value * (1 - orderDiscountRate.value / 100));
    // 会员折扣（会员类别配的折扣优惠，如 85 = 8.5 折）：识别会员后自动带出，收银不用手动打折
    const memberDiscountRate = ref(100);
    const memberDiscountAmount = computed(() => memberDiscountRate.value < 100
      ? Math.round(cartSubtotal.value * (1 - memberDiscountRate.value / 100) * 100) / 100
      : 0);
    // 会员身份标签：类别名 + 会员价档位 / 折扣
    const mcPosLabel = computed(() => {
      const cat = posMember.value?.memberCategory;
      if (!cat) return '';
      if (cat.mode === 2) return `${cat.name} · ${(Number(cat.discountRate) / 10).toFixed(1)} 折`;
      if (cat.mode === 1) return `${cat.name} · 会员价${'一二三'.charAt(Number(cat.priceLevel || 1) - 1)}`;
      return `${cat.name} · 不参与优惠`;
    });
    // 会员日提示：今天命中就单独亮一条「会员日 8.8 折 · 2 倍积分」，让收银员和顾客都看得见
    const posMemberDayTip = computed(() => {
      const day = posMember.value?.memberCategory?.memberDay;
      if (!day || !day.active) return '';
      const parts = [day.label || '会员日'];
      const mode = posMember.value?.memberCategory?.mode;
      const rate = Number(posMember.value?.memberCategory?.discountRate) || 100;
      if (mode === 2 && rate > 0 && rate < 100) parts.push(`${(rate / 10).toFixed(1)} 折`);
      if (Number(day.pointsMultiple) > 1) parts.push(`积分 ${Number(day.pointsMultiple)} 倍`);
      return parts.join(' · ');
    });
    // 整单促销优惠（满额折扣/减现）由服务端算，这里只用于显示与应收
    const promoOrderDiscount = ref(0);
    const promoOrderInfo = ref(null);
    const promoOrderStamp = ref('');      // 整单促销印章字：折扣单「折」、减现单「减」
    const promoOrderTip = ref('');
    const promoGifts = ref([]);
    const promoNotes = ref([]);
    const pointsRate = computed(() => {
      const perYuan = Number(posPointCtx.value?.deduct?.pointsPerYuan) || 0;
      if (perYuan > 0) return 1 / perYuan;
      return Number(userInfo.config?.pointsDeductRate ?? 0.01);
    });
    // 抵现规则算出本单能抵多少：先按「应收 × 比例上限」，再和封顶金额、会员可用积分取最小
    const pointsDeductMax = computed(() => {
      const rule = posPointCtx.value?.deduct || null;
      const before = Math.max(0, cartSubtotal.value - promoOrderDiscount.value - memberDiscountAmount.value
        - discountAmount.value - couponDiscount.value - roundingAmount.value);
      let maxAmount = before;
      if (rule) {
        const ratio = Number(rule.maxRatio);
        if (ratio > 0 && ratio < 100) maxAmount = Math.min(maxAmount, before * ratio / 100);
        if (Number(rule.maxAmount) > 0) maxAmount = Math.min(maxAmount, Number(rule.maxAmount));
      }
      maxAmount = Math.max(0, Math.floor(maxAmount * 100) / 100);
      const perYuan = Number(rule?.pointsPerYuan) || 0;
      let maxPoints = perYuan > 0 ? Math.floor(maxAmount * perYuan) : 0;
      const memberPoints = Number(posMember.value?.points ?? 0);
      if (memberPoints > 0) maxPoints = Math.min(maxPoints, memberPoints);
      return { maxAmount, maxPoints, before, rule };
    });
    const pointsRuleHint = computed(() => {
      const rule = posPointCtx.value?.deduct;
      const parts = [];
      if (rule) {
        parts.push(`${rule.pointsPerYuan} 分抵 ¥1`);
        if (Number(rule.minPoints) > 0) parts.push(`满 ${rule.minPoints} 分起兑`);
        if (Number(rule.maxRatio) < 100) parts.push(`最多抵应收 ${rule.maxRatio}%`);
        if (Number(rule.maxAmount) > 0) parts.push(`单笔封顶 ¥${money(rule.maxAmount)}`);
        parts.push(rule.name);
      }
      const day = posPointCtx.value?.memberDay;
      if (day && day.isMemberDay) parts.push(`今日会员日 积分 ×${day.multiple}`);
      return parts.join(' · ');
    });
    // 拉当前会员的积分上下文（可用积分、已用、抵扣额），没识别会员就清空
    async function loadPosPoints() {
      if (!posMember.value) { posPointCtx.value = null; return; }
      try { posPointCtx.value = await request('/points/pos-context?memberId=' + posMember.value.id); }
      catch (e) { posPointCtx.value = null; }
    }
    /** 付款方式「积分抵现」：一键按规则用满可抵积分；再点一次取消 */
    async function applyPointsDeduct() {
      if (!posMember.value) { showToast('请先识别会员', 'error'); return; }
      if (!can('pos:points')) { showToast('无「积分抵扣」权限，请联系店长授权', 'error'); return; }
      if (pointsDeductOn.value) {
        pointsDeductOn.value = false; pointsUsed.value = 0;
        showToast('已取消积分抵现');
        return;
      }
      if (!posPointCtx.value) await loadPosPoints();
      const m = pointsDeductMax.value;
      const rule = posPointCtx.value?.deduct;
      if (!m.maxPoints || m.maxAmount <= 0) {
        showToast(`本单没有可抵金额，或会员积分不足（当前 ${posMember.value.points ?? 0} 分）`, 'error');
        return;
      }
      if (rule && Number(rule.minPoints) > 0 && Number(posMember.value.points ?? 0) < Number(rule.minPoints)) {
        showToast(`该会员卡需满 ${rule.minPoints} 分起兑`, 'error');
        return;
      }
      pointsUsed.value = m.maxPoints;
      pointsDeductOn.value = true;
      const rest = Math.max(0, Math.round((m.before - m.maxAmount) * 100) / 100);
      showToast(`积分抵现 ¥${money(m.maxAmount)}（${m.maxPoints} 分）` + (rest > 0 ? `，剩余 ¥${money(rest)} 请选择支付方式` : '，应收已抵完可直接结算'));
    }
    const pointsAmount = computed(() => {
      if (!pointsUsed.value) return 0;
      const max = pointsDeductMax.value.before;
      return Math.min(pointsUsed.value * pointsRate.value, max);
    });
