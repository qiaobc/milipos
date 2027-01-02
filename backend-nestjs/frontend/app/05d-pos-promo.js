/* ===== 拆分片段：05d-pos-promo.js =====
   本段：会员券试算、促销报价防抖与印章标记
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // 会员券：收银台识别会员后列出可用券，选中后由服务端试算能减多少（开单时同一套逻辑重算）
    const posCoupons = ref([]);
    const posCouponCode = ref(''); const posCouponPassword = ref('');
    const posCouponCodeInfo = ref(null); const posCouponNeedPwd = ref(false);
    // 触屏弹窗：会员识别 / 券核销（都带 0-9 数字键盘）
    const posMemberModal = ref(false); const posCouponModal = ref(false);
    const posCouponId = ref(0);
    const couponDiscount = ref(0);
    const couponTip = ref('');
    // 抹零（四舍五入）规则：后台「设置中心 → 收银与结算 → 结算与抹零」下发
    const roundingRule = ref({ enabled: false, mode: 0, freeYuan: 0, freeJiao: 5, freeFen: 0, applyMethods: ['cash'], text: '不抹零' });
    async function loadRoundingRule() {
      try {
        const d = await request('/settings/rounding');
        if (d && typeof d === 'object') roundingRule.value = { ...roundingRule.value, ...d };
      } catch (e) { /* 老服务端没这个接口：按不抹零处理，不影响收银 */ }
    }
    /** 参与抹零的金额：商品金额 − 会员价差 − 整单促销 − 整单折扣 − 券 */
    const roundingBase = computed(() => Math.max(0,
      cartSubtotal.value - promoOrderDiscount.value - memberDiscountAmount.value - discountAmount.value - couponDiscount.value));
    /** 按后台规则算抹零额：正数=抹掉零头，负数=四舍五入进位（顾客多付几分） */
    function calcRounding(amount) {
      const r = roundingRule.value || {};
      const mode = Number(r.mode) || 0;
      const base = Number(amount) || 0;
      if (!r.enabled || !mode || base <= 0) return 0;
      const round2 = (v) => Math.round(v * 100) / 100;
      let target = base;
      if (mode === 1) target = Math.floor(base * 10) / 10;                 // 舍去分
      else if (mode === 2) target = Math.floor(base);                       // 舍去角
      else if (mode === 3) target = Math.round(base * 10) / 10;             // 四舍五入到角
      else if (mode === 4) target = Math.round(base);                       // 四舍五入到元
      else if (mode === 5) {                                                // 零头不足阈值舍去
        const th = (Number(r.freeYuan) || 0) + (Number(r.freeJiao) || 0) / 10 + (Number(r.freeFen) || 0) / 100;
        const yuan = Math.floor(base);
        target = (base - yuan) < th ? yuan : base;
      }
      return round2(base - target);
    }
    const autoRounding = computed(() => calcRounding(roundingBase.value));
    /** 该收款通道是否参与抹零：后台「参与抹零的付款方式」勾了才算，默认只有现金 */
    function roundingAppliesChannel(ch) {
      const r = roundingRule.value || {};
      if (!r.enabled || !(Number(r.mode) > 0)) return false;
      const list = (Array.isArray(r.applyMethods) && r.applyMethods.length) ? r.applyMethods : ['cash'];
      const key = String(ch || '').toLowerCase();
      return list.some((x) => String(x).toLowerCase() === key);
    }
    /** 某个收款通道实际生效的抹零额：手工抹零整单生效，否则只对参与抹零的通道自动算 */
    function channelRounding(ch) {
      const manual = Number(roundingAmount.value) || 0;
      if (manual !== 0) return manual;
      return roundingAppliesChannel(ch) ? autoRounding.value : 0;
    }
    /** 兼容旧模板/旧逻辑：不区分通道的「整单抹零」 */
    const effectiveRounding = computed(() => {
      const manual = Number(roundingAmount.value) || 0;
      return manual !== 0 ? manual : autoRounding.value;
    });
    /** 折扣后、抹零前的应收（不含抹零与积分） */
    const payableBase = computed(() => Math.max(0,
      cartSubtotal.value - promoOrderDiscount.value - memberDiscountAmount.value - discountAmount.value
      - couponDiscount.value - pointsAmount.value));
    /** 指定收款通道的应收：参与抹零的通道按规则取整，扫码/储值等实收不动 */
    function payableFor(ch) {
      const v = payableBase.value - channelRounding(ch);
      return Math.max(0, Math.round(v * 100) / 100);
    }
    /** 购物车显示的应收，按底部当前选中的付款方式算 */
    const payable = computed(() => payableFor(payChannel.value));
    /**
     * 收款用的应收金额：单据一旦开到后台，就以服务端算出的 payable_amount 为准。
     * 服务端逐行四舍五入、折扣也按分取整，跟购物车里的连乘小数能差一分钱，
     * 差这一分钱就会被判「支付金额不足」（打折/称重散装最容易碰上）。
     */
    const posPayDue = computed(() => {
      // 补收阶段：太米已经抵掉一部分，只收剩下的差额
      if (posPay.remain != null) return Math.max(0, Math.round(Number(posPay.remain) * 100) / 100);
      const o = posPay.order;
      // 单据还没开到后台：按弹窗里选中的付款方式算（现金取整、扫码实收）
      const v = o && o.payableAmount != null ? Number(o.payableAmount) : payableFor(posPay.channel);
      return Math.max(0, Math.round(v * 100) / 100);
    });

    /**
     * 购物车实时试算：会员价优先，促销单勾了「会员折上折」才叠加。
     * 服务端算完后把成交价写回行上；收银手工改过的行不再被覆盖。
     */
    let promoQuoteTimer = null;
    let promoQuoteSeq = 0;
    // 促销模式 → 购物车「印章」标记：特价盖「特」、折扣盖「折」、减现盖「减」、赠送盖「赠」…
    const PROMO_STAMP = {
      special: { t: '特', k: 'special' },
      discount: { t: '折', k: 'discount' },
      cutoff: { t: '减', k: 'cutoff' },
      gift: { t: '赠', k: 'gift' },
      exchange: { t: '换', k: 'exchange' },
      coupon: { t: '券', k: 'coupon' },
      merge: { t: '堆', k: 'merge' },
    };
    // 促销试算防抖：购物车连点时合并成一次请求（260ms）
    function schedulePromoQuote() {
      if (promoQuoteTimer) clearTimeout(promoQuoteTimer);
      promoQuoteTimer = setTimeout(refreshPromoQuote, 260);
    }
    // 重新向服务端要促销报价：金额一律以服务端算的为准，购物车空了就清掉优惠
    async function refreshPromoQuote() {
      if (!cart.value.length) {
        promoOrderDiscount.value = 0; promoOrderInfo.value = null;
        promoOrderStamp.value = ''; promoOrderTip.value = '';
        promoGifts.value = []; promoNotes.value = [];
        // 购物车被清空，券自然也用不上
        posCouponId.value = 0; couponDiscount.value = 0; couponTip.value = '';
        return;
      }
      // 改了商品/数量后券的抵扣金额要跟着重算（门槛、可抵扣金额都可能变）
      if (Number(posCouponId.value) > 0) applyPosCoupon();
      if (posCouponCodeInfo.value) quotePosCouponCode();
      const seq = ++promoQuoteSeq;
      try {
        const d = await request('/promotion/quote', {
          method: 'POST',
          body: JSON.stringify({
            memberId: posMember.value?.id,
            // 等级商品不参与促销试算：价格由等级价决定，促销不能把等级价覆盖掉
            items: cart.value.filter(i => !i.gradeId).map(i => ({ productId: i.id, qty: i.qty })),
          }),
        });
        if (seq !== promoQuoteSeq) return;   // 有更新的试算在跑，丢掉旧结果
        const byId = new Map((d.lines || []).map(l => [l.productId, l]));
        cart.value.forEach((it) => {
          if (it.gradeId) {   // 等级行：价格固定为等级价，只打「级」标
            it.promo = null;
            it.stamp = '级'; it.stampKind = 'grade'; it.stampTip = `等级价 ¥${money(it.unitPrice)}（${it.gradeName}）`;
            return;
          }
          const l = byId.get(it.id);
          if (!l) return;
          if (it.manual) { it.stamp = ''; it.stampKind = ''; it.stampTip = ''; return; }  // 收银改过价的行以人工价为准
          it.unitPrice = Number(l.finalPrice);
          if (l.promotionCode) {
            it.promo = { code: l.promotionCode, name: l.schemeName, basePrice: Number(l.basePrice), saved: Number(l.saved) };
            const st = PROMO_STAMP[l.mode] || { t: '促', k: 'promo' };
            it.stamp = st.t;
            it.stampKind = st.k;
            it.stampTip = `${l.schemeName}（${l.promotionCode}）省 ¥${money(l.saved)}`;
          } else if (Number(l.basePrice) < Number(l.salePrice) - 0.005) {
            it.promo = null;
            it.stamp = '会';
            it.stampKind = 'member';
            it.stampTip = `会员价 ¥${money(l.basePrice)}（原价 ¥${money(l.salePrice)}）`;
          } else {
            it.promo = null;
            it.stamp = ''; it.stampKind = ''; it.stampTip = '';
          }
        });
        promoOrderDiscount.value = Number(d.promotionDiscount || 0);
        promoOrderInfo.value = d.promotionDiscount > 0 ? { amount: Number(d.promotionDiscount) } : null;
        if (d.promotionDiscount > 0) {
          const op = d.orderPromo || {};
          promoOrderStamp.value = op.mode === 'discount' ? '折' : '减';
          promoOrderTip.value = `${op.schemeName || '整单促销'}${op.code ? '（' + op.code + '）' : ''}`;
        } else {
          promoOrderStamp.value = ''; promoOrderTip.value = '';
        }
        promoGifts.value = d.gifts || [];
        promoNotes.value = d.notes || [];
      } catch (e) { /* 试算失败不阻断收银，按原价走 */ }
    }
    watch(() => cart.value.map(i => `${i.id}:${i.qty}:${i.rate}:${i.manual ? 1 : 0}`).join('|'),
      () => schedulePromoQuote());
    watch(() => posMember.value?.id, () => { cart.value.forEach(i => { i.manual = false; }); schedulePromoQuote(); });


