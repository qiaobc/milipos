/* ===== 拆分片段：05e-pos-card.js =====
   本段：商品可售状态、次卡售卖与核销、首屏加载、扫码搜索、加购与增减删行、购物车改价折扣、会员识别与券核销、纸质券核销
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // 可售状态：1新品 / 2正常 / 3停购 可卖；4停售 / 5淘汰 不可卖（与后端 PRODUCT_STATUS_META.canSell 同口径）
    const posSellable = p => [1, 2, 3].includes(Number(p.status ?? 2));
    // ---------- 收银台：次卡（卖卡走商品行，核销走小窗） ----------
    const tcPosMap = ref({});
    const tcPosCards = ref([]); const tcPosModal = ref(false);
    // 拉次卡可售卡种，建「商品→卡种」映射，收银台加购时据此提示可核销
    async function loadTcPosProducts() {
      try { const d = await request('/timescard/card-products'); const map = {};
        (d.records || []).forEach((r) => { map[r.productId] = { templateId: r.templateId, cardName: r.cardName, totalTimes: r.totalTimes, salePrice: r.salePrice }; });
        tcPosMap.value = map;
      } catch (e) { tcPosMap.value = {}; }
    }
    // 收银台核销次卡入口：必须先识别会员
    async function openPosTcVerify() {
      if (!posMember.value) { showToast('先识别会员，再核销次卡', 'error'); return; }
      try {
        const d = await request('/timescard/member/' + posMember.value.id + '/available');
        tcPosCards.value = d.records || [];
        if (!tcPosCards.value.length) { showToast('这个会员名下没有次卡', 'error'); return; }
        tcPosModal.value = true;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 从会员卡列表点核销，关掉列表并打开核销弹窗
    function posVerifyFromCard(card) { tcPosModal.value = false; openTcVerify(card); }
    const posCatList = computed(() => {
      const out = [];
      (posProducts.value || []).forEach((p) => { const c = p.categoryName; if (c && out.indexOf(c) < 0) out.push(c); });
      return out;
    });
    const posShown = computed(() => {
      const list = posProducts.value || [];
      return posCat.value ? list.filter((p) => p.categoryName === posCat.value) : list;
    });
    // 首屏加载收银台商品与次卡卡种
    async function loadPos() {
      loadTcPosProducts();
      try { const d = await request('/products?size=100'); posProducts.value = (d.records || []).filter(posSellable); }
      catch (e) { showToast(e.message, 'error'); }
    }
    /**
     * 焦点回扫码输入框（收银台的扫描枪是键盘模式：焦点丢了，下一件扫上去就打空）。
     * 坑：弹窗（收款、会员、券、改价、锁屏）开着时不能抢焦点，否则会把正在填的输入框顶掉；
     *     DOM 刚变化完要等 nextTick，否则弹窗还在、判断命中就白聚焦。
     * 参数 allowSuccessModal：收款成功弹窗里只有两个按钮、没有输入框，焦点照样落在扫码框，
     *     收银员扫下一件就直接开新单（1.51.2：结完账焦点不许掉）。
     */
    function focusPosScan(allowSuccessModal) {
      nextTick(() => {
        if (page.value !== 'pos' || !loggedIn.value) return;
        if (document.querySelector('.lock-mask, .pad-mask, .pos-pay-modal')) return;
        const mask = document.querySelector('.modal-mask');
        if (mask && !(allowSuccessModal && mask.querySelector('.success-modal'))) return;
        const el = document.getElementById('posScanInput');
        if (!el || el.offsetParent === null) return;
        try { el.focus(); } catch (e) { /* 老内核或元素已失焦，忽略即可 */ }
      });
    }
    // 扫码/搜索：键值直接当条码查，无结果再按名称模糊搜
    async function scanOrSearch() {
      const key = posSearch.value.trim();
      // 结完账焦点就停在扫码框，这时扫进来的是下一单的第一件：
      // 空回车按「知道了」处理，先把上一单的收款成功弹窗收掉，不去刷商品列表
      if (!key) {
        if (paySuccess.value) { closePosSuccess(); return; }
        loadPos(); return;
      }
      // 新的一件进来，上一单的成功弹窗先收起，别挡着商品区
      if (paySuccess.value) paySuccess.value = null;
      try {
        const p = await request('/products/barcode/' + encodeURIComponent(key));
        // 国际条码允许重复：一个条码命中多个商品时，把候选商品铺到列表里让收银员点选
        if (p && p.multiple) {
          const d0 = await request('/products?keyword=' + encodeURIComponent(key) + '&size=50');
          posProducts.value = (d0.records || []).filter(posSellable);
          showToast('这个条码对应 ' + (p.candidates || []).length + ' 个商品，请点选要卖的那个', 'error');
          posSearch.value = '';
          focusPosScan();
          return;
        }
        // 电子秤店内码：计件商品带回件数（scaleCount，00005 就是 5 件），
        // 称重商品带回秤上的重量/金额（scaleQty / scaleAmount），直接按称重入单
        const pieceQty = Number(p.scaleCount) > 0 ? Number(p.scaleCount) : 0;
        addToCart(p, pieceQty || p.scaleQty || (p.scaleAmount && Number(p.salePrice) > 0
          ? p.scaleAmount / Number(p.salePrice) : 1), { scanned: true });
        posSearch.value = '';
        showToast('已加入：' + p.name + (pieceQty ? `　件数 ${pieceQty}` : p.scaleQty ? `　秤重 ${p.scaleQty}kg` : ''));
        // 扫完一件接着扫下一件：焦点必须留在扫码框，否则扫码枪的下一次输入打空
        focusPosScan(true);
      } catch (e) {
        // 录完商品后扫顾客付款码：商品里查不到，但号段对得上付款码，就直接走「扫码直付」收款
        // （扫码框提示本来就写着「条码 / 拼音码 / 助记码 / 付款码」，焦点常驻扫码框后这条必须能走通）
        if (cart.value.length && !paying.value && !posPay.open && isPayCodeLike(key)) {
          posSearch.value = '';
          showToast('扫到付款码，按 ' + channelLabel(posScanDefault.value || POS_SCAN_DEFAULT) + ' 收款…');
          scanPay(key);
          return;
        }
        try { const d = await request('/products?keyword=' + encodeURIComponent(key) + '&size=50'); posProducts.value = (d.records || []).filter(posSellable); }
        catch (e2) { showToast(e2.message, 'error'); }
        focusPosScan(true);
      }
    }
    /** 会员价：按会员类别配的档位取（会员价一/二/三），类别是折扣优惠时不给会员价 */
    function memberBasePriceOf(p) {
      const cat = posMember.value?.memberCategory;
      if (!cat) return posMember.value && p.memberPrice != null && Number(p.memberPrice) > 0 ? Number(p.memberPrice) : null;
      if (cat.mode !== 1) return null;
      const l1 = p.memberPrice1 != null && Number(p.memberPrice1) > 0 ? Number(p.memberPrice1)
        : (p.memberPrice != null && Number(p.memberPrice) > 0 ? Number(p.memberPrice) : null);
      const byLevel = [l1, p.memberPrice2, p.memberPrice3];
      const v = byLevel[Math.min(3, Math.max(1, Number(cat.priceLevel) || 1)) - 1] ?? l1;
      return v != null && Number(v) > 0 ? Number(v) : null;
    }
    // 算某商品的基准单价：等级商品直接用等级价，其余按会员价档位
    function basePriceOf(p) {
      // 等级商品：价格就是等级价，不参与会员价档位（避免两级价格互相打架）
      if (p.gradeId) return Number(p.salePrice);
      const memberPrice = memberBasePriceOf(p);
      return memberPrice != null ? memberPrice : Number(p.salePrice);
    }
    // 加购：同商品合并数量，非强制时先查库存与限购
    function addToCart(p, qty = 1, opts) {
      const force = !!(opts && opts.force);
      // 新一单开始了：上一单快照自动收起，不占着购物车挡住商品
      if (lastOrder.value) lastOrder.value = null;
      // 次卡是绑定会员的，没识别会员就卖等于发不出卡
      if (!force && tcPosMap.value[p.id] && !posMember.value) { showToast('卖次卡要先把会员识别出来', 'error'); return; }
      if (!posSellable(p)) { showToast('商品「' + p.name + '」已停售或淘汰，不允许销售', 'error'); return; }
      // 生鲜双单位：扫到的是包装条码（如菠萝蜜的「盒」码）时，本行按这个包装卖：
      // 数量按盒、单价按盒价，库存与批次仍按 kg 由服务端折算（qty × 换算系数）。
      const pkgId = Number(p.packageId || 0) || 0;
      const pkgName = pkgId ? String(p.packageName || '') : '';
      const pkgFactor = pkgId ? (Number(p.packageFactor) || 1) : 1;
      // 库存是 kg，按盒卖时可用盒数 = 库存 ÷ 换算系数（20kg 的菠萝蜜 = 40 盒）
      const stockKg = p.stock != null ? Number(p.stock) : null;
      const availQty = stockKg == null ? null : (pkgId ? Math.floor((stockKg / pkgFactor + 1e-9) * 1000) / 1000 : stockKg);
      if (!force && availQty != null && availQty <= 0) { showToast('库存不足', 'error'); return; }
      const base = pkgId ? Number(p.salePrice) : basePriceOf(p);
      // 允许小数销售：生鲜 / 称重 / 计件放行小数；标品只许整数（防止「一箱牛奶卖 0.01 箱」）
      const allowDecimal = Number(p.allowDecimalQty) === 1;
      let add = Number(qty) > 0 ? Number(qty) : 1;
      if (allowDecimal) add = Math.round(add * 1000) / 1000;
      else add = Math.max(1, Math.floor(add));
      // 等级商品要和主商品分行：同一支苹果扫 12300 和 12301 必须是两行两个价；
      // 包装行同理：同一件货扫 kg 码和盒码必须是两行（一个按 kg 卖、一个按盒卖）
      const gradeId = p.gradeId ? Number(p.gradeId) : 0;
      const exist = cart.value.find(i => i.id === p.id && Number(i.gradeId || 0) === gradeId
        && Number(i.packageId || 0) === pkgId);
      if (exist) {
        exist.allowDecimal = allowDecimal;
        exist.qty = allowDecimal ? Math.round((exist.qty + add) * 1000) / 1000 : Math.floor(exist.qty) + add;
      }
      else cart.value.push({
        id: p.id, gradeId: gradeId || null, gradeName: p.gradeName || null,
        // 包装维度：结算时随行上报，服务端据此折算 kg 并记包装名
        packageId: pkgId || null, packageName: pkgName, packageFactor: pkgFactor,
        // 行名带上单位，收银员一眼看得出这行是「按盒」还是「按 kg」
        name: pkgId ? p.name + '（' + pkgName + '）' : p.name,
        barcode: p.barcode || p.sku || '', unitPrice: base, basePrice: base, qty: add, rate: 100, manual: false, promo: null, allowDecimal,
        // 称重标记：结算行数量后缀按它写 kg / 件（生鲜计件也允许小数，不能拿 allowDecimal 当称重）
        weigh: Number(p.isWeigh) === 1,
        // 手工赠送标记：''＝按价卖，'manual'＝收银员赠送（0 元入账，后端校验 pos:gift）
        gift: '',
        // 竖屏结算页每行要缩略图，横屏老面板不用这个字段
        image: p.image || '',
      });
      // 竖屏结算页：刚录的这一行自动选中，下面的操作按钮条跟着它（照竞品的跟随效果）
      const hitIdx = cart.value.findIndex(i => i.id === p.id && Number(i.gradeId || 0) === gradeId
        && Number(i.packageId || 0) === pkgId);
      posVckSel.value = hitIdx;
      // 只有扫码枪/键盘扫进来的才回焦扫码框：手指点商品卡片加购时不抢焦点，
      // 否则手机竖屏会立刻弹出软键盘把商品区盖住。
      if (opts && opts.scanned) focusPosScan();
    }
    /** 收银敏感操作留痕（服务端会再次校验权限） */
    async function logPos(action, label, payload) {
      try { await request('/system/pos-log', { method: 'POST', body: JSON.stringify({ action, label, ...payload }) }); } catch (e) { /* 日志失败不阻断收银 */ }
    }
    // 改购物车某行数量，需 pos:qty 权限
    function changeQty(idx, delta) {
      if (!can('pos:qty')) { showToast('无「修改数量」权限，请联系店长授权', 'error'); return; }
      const item = cart.value[idx];
      const before = item.qty;
      if (item.allowDecimal) item.qty = Math.round((item.qty + delta) * 1000) / 1000;
      else item.qty = Math.floor(item.qty) + delta; // 标品强制整数步进
      if (item.qty <= 0) {
        if (!can('pos:item:delete')) { item.qty = before; showToast('减到 0 等于删除商品，需要「删除商品行」权限', 'error'); return; }
        cart.value.splice(idx, 1);
        clampVckSel();
        logPos('delete_item', '收银删除商品行', { productId: item.id, productName: item.name, before, after: 0 });
        return;
      }
      logPos('change_qty', '收银修改数量', { productId: item.id, productName: item.name, before, after: item.qty });
    }
    // 删掉一行商品：需要「删除商品行」权限
    function removeCart(idx) {
      if (!can('pos:item:delete')) { showToast('无「删除商品行」权限，请联系店长授权', 'error'); return; }
      const item = cart.value[idx];
      cart.value.splice(idx, 1);
      clampVckSel();
      logPos('delete_item', '收银删除商品行', { productId: item.id, productName: item.name, before: item.qty, after: 0 });
    }
    // 清空购物车：需要「清空购物车」权限，二次确认
    function clearCart() {
      if (!cart.value.length) return;
      if (!can('pos:cart:clear')) { showToast('无「清空购物车」权限，请联系店长授权', 'error'); return; }
      const count = cart.value.length;
      cart.value = [];
      orderDiscountRate.value = 100; roundingAmount.value = 0; pointsUsed.value = 0;
      clampVckSel();
      logPos('clear_cart', '收银清空购物车', { before: count, after: 0 });
    }
    // 打开改价弹窗：需要「改价」权限
    function openPriceModal(item) {
      if (!can('pos:price')) { showToast('无「改价」权限，请联系店长授权', 'error'); return; }
      // 赠品行按 0 元入账，改价没有意义；要卖钱先取消赠送，避免两个机制互相盖
      if (item && item.gift) { showToast('这一行是赠品行（0 元）；要按价卖先取消赠送', 'error'); return; }
      priceTarget.value = item;
      priceInput.value = Number(item.unitPrice).toFixed(2);
      priceModal.value = true;
    }
    // 提交改价：单价必须为正数，改完重算金额
    function submitPrice() {
      const item = priceTarget.value;
      const val = Number(priceInput.value);
      if (!Number.isFinite(val) || val <= 0) { showToast('请输入正确的单价', 'error'); return; }
      const limit = Number(userInfo.limits?.maxPriceChangeRate ?? 0);
      if (limit <= 0) { showToast('当前角色不允许改价', 'error'); return; }
      const base = Number(item.basePrice) || 1;
      const diff = Math.abs(val - base) / base * 100;
      if (diff > limit + 0.0001) {
        showToast(`改价幅度 ${diff.toFixed(2)}% 超过上限 ${limit}%`, 'error'); return;
      }
      const before = item.unitPrice;
      item.unitPrice = val;
      item.manual = true;          // 人工改价优先，促销不再覆盖这一行
      priceModal.value = false;
      showToast('已改价：' + item.name);
      logPos('change_price', '收银改价', {
        productId: item.id, productName: item.name,
        before: Number(before).toFixed(2), after: val.toFixed(2), amount: (val - before).toFixed(2), cartTotal: payable.value.toFixed(2),
      });
    }
    // 打开整单折扣/抹零弹窗：需要「打折」权限
    function openDiscountModal() {
      if (!can('pos:discount')) { showToast('无「打折」权限，请联系店长授权', 'error'); return; }
      discountForm.rate = orderDiscountRate.value;
      discountForm.rounding = roundingAmount.value;
      discountModal.value = true;
    }
    // 提交折扣与抹零：折扣率 0~100，校验通过才写回订单
    function submitDiscount() {
      const rate = Number(discountForm.rate);
      const round = Number(discountForm.rounding);
      if (!Number.isFinite(rate) || rate <= 0 || rate > 100) { showToast('折扣率需在 1~100 之间（88 表示 8.8 折）', 'error'); return; }
      if (rate < 100) {
        if (!can('pos:discount')) { showToast('无「打折」权限，请联系店长授权', 'error'); return; }
        const min = Number(userInfo.limits?.maxDiscountRate ?? 0);
        if (min > 0 && rate < min) { showToast(`折扣低于角色最低允许折扣 ${(min / 10).toFixed(1)} 折`, 'error'); return; }
      }
      if (!Number.isFinite(round) || round < 0) { showToast('抹零金额不能为负', 'error'); return; }
      if (round > 0 && !can('pos:rounding')) { showToast('无「抹零」权限，请联系店长授权', 'error'); return; }
      if (round > cartSubtotal.value - promoOrderDiscount.value - discountAmount.value) { showToast('抹零金额超过应收', 'error'); return; }
      orderDiscountRate.value = rate;
      roundingAmount.value = round;
      discountModal.value = false;
      if (rate < 100) logPos('discount', '收银整单折扣', { before: 100, after: rate, amount: discountAmount.value.toFixed(2) });
      if (round > 0) logPos('rounding', '收银抹零', { amount: round.toFixed(2), cartTotal: payable.value.toFixed(2) });
    }
    // 积分抵扣输入：没会员不能抵，且需要「积分抵扣」权限
    function onPointsInput() {
      if (!posMember.value) { pointsUsed.value = 0; pointsDeductOn.value = false; return; }
      if (pointsUsed.value > 0 && !can('pos:points')) {
        pointsUsed.value = 0; showToast('无「积分抵扣」权限，请联系店长授权', 'error'); return;
      }
      const m = pointsDeductMax.value;
      if (pointsUsed.value > m.maxPoints) {
        pointsUsed.value = m.maxPoints;
        showToast(`本单最多可用 ${m.maxPoints} 分（最多抵 ¥${money(m.maxAmount)}）`, 'error');
      }
      pointsDeductOn.value = pointsUsed.value > 0 && pointsUsed.value >= m.maxPoints;
    }
    // 按手机号/卡号识别会员，顺带加载可用券
    async function identifyMember() {
      const key = posMemberKey.value.trim();
      if (!key) { showToast('请输入手机号或卡号', 'error'); return; }
      try {
        const m = await request('/members/identify/' + encodeURIComponent(key));
        posMember.value = m;
        // 会员类别是折扣优惠：自动整单打折（服务端开单会按同一口径重算，这里只负责显示）
        const cat = m?.memberCategory;
        memberDiscountRate.value = cat && cat.mode === 2 && Number(cat.discountRate) > 0 && Number(cat.discountRate) < 100
          ? Number(cat.discountRate) : 100;
        posCouponId.value = 0; couponDiscount.value = 0; couponTip.value = '';
        loadPosCoupons(m.id);
        loadPosPoints();
        showToast('会员识别成功' + (memberDiscountRate.value < 100 ? `，自动享受 ${(memberDiscountRate.value / 10).toFixed(1)} 折` : ''));
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 拉该会员券包里可用的券
    async function loadPosCoupons(memberId) {
      try {
        const d = await request('/coupons/member/' + memberId);
        posCoupons.value = d.records || [];
      } catch (e) { posCoupons.value = []; }
    }
    /** 会员已经在享会员价/会员折扣时，不可叠加的券直接在下拉里标注，避免选了才报错 */
    function couponBlocked(c) {
      if (!c || c.stackMember) return '';
      return memberDiscountRate.value < 100 ? '（不可与会员优惠同享）' : '';
    }
    // 核销选中的券：按服务端试算结果回写优惠金额
    async function applyPosCoupon() {
      couponDiscount.value = 0; couponTip.value = '';
      const id = Number(posCouponId.value) || 0;
      if (!id || !cart.value.length) return;
      try {
        const d = await request('/coupons/preview', {
          method: 'POST',
          body: JSON.stringify({
            couponInstanceId: id,
            items: cart.value.map((i) => ({ productId: i.id, qty: i.qty, price: i.unitPrice })),
          }),
        });
        if (!d.quote) { showToast('当前购物车不满足这张券的使用条件', 'error'); posCouponId.value = 0; return; }
        couponDiscount.value = Number(d.quote.discount || 0);
        couponTip.value = d.quote.couponName || '';
      } catch (e) { showToast(e.message, 'error'); posCouponId.value = 0; }
    }
    // 清掉当前会员及其积分、券、积分上下文
    function clearMember() {
      posMember.value = null; posMemberKey.value = ''; pointsUsed.value = 0; memberDiscountRate.value = 100;
      posCouponId.value = 0; couponDiscount.value = 0; couponTip.value = ''; posCoupons.value = [];
      posPointCtx.value = null; pointsDeductOn.value = false;
      clearPosCouponCode();
    }
    // 纸质券（券码制）核销：输券号 → 校验 → 兑换券自动把商品加进购物车
    function clearPosCouponCode() {
      posCouponCode.value = ''; posCouponPassword.value = '';
      posCouponCodeInfo.value = null; posCouponNeedPwd.value = false;
      if (!Number(posCouponId.value)) { couponDiscount.value = 0; couponTip.value = ''; }
    }
    // 按券号查券（EX 会员券/纸质券都走这里），查到再试算立减
    async function lookupPosCouponCode() {
      const code = String(posCouponCode.value || '').trim().toUpperCase();
      if (!code) { showToast('请输入券号', 'error'); return; }
      try {
        const q = new URLSearchParams({ code });
        if (posCouponPassword.value) q.set('password', posCouponPassword.value);
        if (cart.value.length) {
          q.set('items', JSON.stringify(cart.value.map((i) => ({ productId: i.id, qty: i.qty, price: i.unitPrice }))));
        }
        const d = await request('/coupons/codes/lookup?' + q);
        if (d.needPassword) {
          posCouponNeedPwd.value = true;
          posCouponCodeInfo.value = null;
          showToast('请输入券面上的核销密码');
          return;
        }
        posCouponNeedPwd.value = false;
        posCouponCodeInfo.value = {
          code: d.code, name: d.couponName, label: d.label,
          type: Number(d.type), exchangeProduct: d.exchangeProduct || null,
        };
        // 兑换券：把兑换商品按原价放进购物车，券抵扣冲掉这一行
        if (d.exchangeProduct) {
          const pid = Number(d.exchangeProduct.productId);
          const exist = cart.value.find((i) => Number(i.id) === pid);
          if (exist) exist.qty = Number(exist.qty) + Number(d.exchangeProduct.qty || 1);
          else await addCartById(pid, Number(d.exchangeProduct.qty || 1));
        }
        // 不叠加会员优惠时先把会员券停用，避免重复抵扣
        if (posCouponId.value) { posCouponId.value = 0; couponDiscount.value = 0; couponTip.value = ''; }
        await quotePosCouponCode();
        showToast('券可用：' + posCouponCodeInfo.value.label);
      } catch (e) {
        posCouponCodeInfo.value = null;
        showToast(e.message, 'error');
      }
    }
