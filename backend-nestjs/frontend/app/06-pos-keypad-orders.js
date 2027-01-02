/* ===== 拆分片段：06-pos-keypad-orders.js =====
   本段：触屏数字键盘（会员识别/券核销）、零售订单与退款、促销方案
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 触屏数字键盘：会员识别 / 券核销 ----------
    function openPosMemberPad() { posMemberKey.value = ''; posMemberModal.value = true; }
    function openPosCouponPad() { if (!posCouponCodeInfo.value) { posCouponCode.value = ''; posCouponPassword.value = ''; } posCouponModal.value = true; }
    /** 键盘按键：会员输入手机号/卡号；券弹窗里还没验证通过时，先给券号，需要密码时再切到密码框 */
    function padTap(which, k) {
      const target = which === 'member'
        ? posMemberKey
        : (posCouponNeedPwd.value && !posCouponCodeInfo.value ? posCouponPassword : posCouponCode);
      let s = String(target.value || '');
      if (k === 'del') s = s.slice(0, -1);
      else if (k === 'clear') s = '';
      else if (s.length < 24) s += k;
      target.value = s;
    }
    // 小键盘确认会员：识别成功才关弹窗
    async function padMemberOk() {
      await identifyMember();
      if (posMember.value) posMemberModal.value = false;
    }
    // 小键盘确认券号：查到券才关弹窗
    async function padCouponOk() {
      await lookupPosCouponCode();
      if (posCouponCodeInfo.value) posCouponModal.value = false;
    }

    // 按商品 id 直接加购（扫码枪/外部调用用），库存为 0 也提示但强制加入
    async function addCartById(pid, qty = 1) {      try {
        const p = await request('/products/' + pid);
        if (p && p.stock != null && Number(p.stock) <= 0) showToast('提示：该商品库存为 ' + p.stock + '，兑换后按负库存出库', 'error');
        addToCart(p, qty, { force: true });
      } catch (e) { showToast('兑换商品加入购物车失败：' + e.message, 'error'); }
    }
    // 券码试算：把券号与当前购物车一起送服务端算立减
    async function quotePosCouponCode() {
      if (!posCouponCodeInfo.value || !cart.value.length) return;
      try {
        const q = new URLSearchParams({ code: posCouponCodeInfo.value.code });
        if (posCouponPassword.value) q.set('password', posCouponPassword.value);
        q.set('items', JSON.stringify(cart.value.map((i) => ({ productId: i.id, qty: i.qty, price: i.unitPrice }))));
        const d = await request('/coupons/codes/lookup?' + q);
        if (d.quote) {
          couponDiscount.value = Number(d.quote.discount || 0);
          couponTip.value = d.quote.detail || posCouponCodeInfo.value.name;
        } else {
          couponDiscount.value = 0; couponTip.value = '';
        }
      } catch (e) { couponDiscount.value = 0; couponTip.value = ''; }
    }
    // 结算入口：按当前付款方式走统一结算流程
    async function checkout() { await doCheckout(payChannel.value, authCode.value, 0); }
    // 统一结算：校验购物车与权限，组报文提交，成功后清车并展示找零
    async function doCheckout(channel, code, received) {
      if (!cart.value.length || paying.value) return;
      let ch = channel || 'cash';
      let payCode = String(code || '').trim();
      // 次卡行：卖卡走正常商品行，付款成功后按「卡商品 → 模板」回写发卡
      const tcMemberId = posMember.value?.id || 0;
      const tcLines = cart.value.filter((i) => tcPosMap.value[i.id]).map((i) => ({ templateId: tcPosMap.value[i.id].templateId, qty: i.qty, cardName: tcPosMap.value[i.id].cardName }));
      if (tcLines.length && !tcMemberId) { showToast('卖次卡要先识别会员', 'error'); return; }
      // 储值支付：必须已识别会员且余额够，否则不收（后端同样强校验，这里先拦一道给收银员看）
      if (ch === 'balance') {
        if (!posMember.value) { showToast('储值支付需先识别会员', 'error'); return; }
        const bal = Number(posMember.value.balance ?? 0);
        if (bal + 0.0001 < posPayDue.value) {
          showToast(`会员储值余额不足：当前 ¥${bal.toFixed(2)}，本单应收 ¥${posPayDue.value.toFixed(2)}`, 'error');
          return;
        }
      }
      // 太米积分：必须先查会员；积分只按整分抵扣，抵不完的差额随后用现金/扫码补收
      if (isPointsCh(ch)) {
        if (!posPay.taimiMember || !posPay.taimiPhone) {
          const msg = pointsChName(ch) + '收款要先输入顾客手机号并查询积分';
          if (posPay.open) posPay.error = msg;
          showToast(msg, 'error');
          return;
        }
        const avail = Number(posPay.taimiMember.yuanAvailable || 0);
        if (avail < 0.01) {
          const msg = `该顾客${pointsChName(ch)} ${posPay.taimiMember.points} 分，不足 1 分，不能用积分抵扣`;
          if (posPay.open) posPay.error = msg;
          showToast(msg, 'error');
          return;
        }
      }
      // 外币收款（美元/港币这类）：按库中汇率折人民币校验，少收一分都不收，多收了是找零
      const fxPay = posFxOf(ch);
      if (fxPay) {
        const fxGot = Number(posPay.fxReceived || 0);
        if (!(fxGot > 0)) {
          const msg = `请输入实收${fxPay.currency}金额`;
          if (posPay.open) posPay.error = msg;
          showToast(msg, 'error');
          return;
        }
        const cny = fxToCny(fxGot, fxPay);
        if (cny + 0.0001 < posPayDue.value) {
          const msg = `实收 ${fxGot} ${fxPay.currency} × ${fxPay.rate} = ¥${cny.toFixed(2)}，少于应收 ¥${posPayDue.value.toFixed(2)}`;
          if (posPay.open) posPay.error = msg;
          showToast(msg, 'error');
          return;
        }
        if (cny - posPayDue.value > 100.004) {
          const back = Math.round((cny - posPayDue.value) * 100) / 100;
          const msg = `折合找零 ¥${back.toFixed(2)} 超过 100 元上限，请核对实收外币`;
          if (posPay.open) posPay.error = msg;
          showToast(msg, 'error');
          return;
        }
      }
      // 现金：实收金额不够不收（允许以后台「抹零」处理差额，不允许少收）
      if (ch === 'cash' && !fxPay && received > 0 && received + 0.0001 < posPayDue.value) {
        const msg = `实收 ¥${received.toFixed(2)} 少于应收 ¥${posPayDue.value.toFixed(2)}`;
        if (posPay.open) posPay.error = msg;
        showToast(msg, 'error');
        return;
      }
      // 找零上限 100 元：超过基本就是实收录错了（多按一个 0），直接拦下
      if (ch === 'cash' && !fxPay && received > 0 && received - posPayDue.value > 100.004) {
        const back = Math.round((received - posPayDue.value) * 100) / 100;
        const msg = `找零 ¥${back.toFixed(2)} 超过 100 元上限，请核对实收金额`;
        if (posPay.open) posPay.error = msg;
        showToast(msg, 'error');
        return;
      }
      paying.value = true;
      posPay.busy = true;
      posPay.checking = false;
      posPay.error = '';
      posPay.retryable = false;
      // 钱包类型（1.35.0）：扫到码的瞬间按号段先猜一个，等待框里的图标立刻画对；
      // 通道返回 wayCode 后再纠正（下面下单/轮询两处覆盖）。猜错只影响图标，不影响金额。
      if (isScanChannel(ch) && payCode) {
        const guess = guessWalletByCode(payCode);
        if (guess) posPay.wallet = guess;
      }
      // 券把整单抵到 0 元：走现金通道确认，不再去支付网关下单
      if (posPayDue.value <= 0 && isScanChannel(ch)) ch = 'cash';
      try {
        // 外部单号只用纯数字（后台销售单号也是纯数字，收银员看单时不至于一串字母）
        let order = posPay.order;
        if (!order) {
          const extNo = String(Date.now()) + String(Math.floor(Math.random() * 1000)).padStart(3, '0');
          order = await request('/orders', {
            method: 'POST', body: JSON.stringify({
              externalNo: extNo, memberId: posMember.value?.id,
              couponInstanceId: Number(posCouponId.value) || undefined,
              couponCode: posCouponCodeInfo.value ? posCouponCodeInfo.value.code : undefined,
              couponPassword: posCouponCodeInfo.value ? (posCouponPassword.value || undefined) : undefined,
              discountAmount: Number(discountAmount.value.toFixed(2)),
              // 抹零只对后台勾选「参与抹零」的付款方式生效：现金取整，扫码/储值按实收
              roundingAmount: Number(channelRounding(ch).toFixed(2)),
              payMethod: ch,
              pointsUsed: Number(pointsUsed.value) || 0,
              items: cart.value.map(i => ({
                productId: i.id, qty: i.qty,
                // 等级商品：只传 gradeId，价格由服务端按等级价算，库存仍扣主商品
                gradeId: i.gradeId || undefined,
                // 生鲜双单位：按包装卖的行带包装信息，服务端按 qty×换算系数扣 kg 库存、明细记包装名；
                // 价格传包装价，服务端折成每 kg 等值价，不会被当成改价
                pkg: i.packageId
                  ? { id: Number(i.packageId), name: String(i.packageName || ''), factor: Number(i.packageFactor) || 1, price: Number(i.unitPrice) }
                  : undefined,
                // 只传人工改过的价，正常价（会员价/促销价）交给服务端算，避免被当成“收银改价”
                unitPrice: i.manual ? i.unitPrice : undefined,
                discountRate: i.rate,
                // 手工赠送行：后端按 isGift+giftKind=manual 走 0 元入账、照常出库、校验 pos:gift
                isGift: i.gift ? true : undefined,
                giftKind: i.gift ? 'manual' : undefined,
              })),
            }),
          });
          posPay.order = order;
        }
        let tradeNo = '';
        if (isScanChannel(ch)) {
          if (!payCode) throw new Error('请先扫顾客付款码');
          // B扫C：调用支付通道下单，然后一直等到通道回传终态（最长 30 秒）
          startPosWait();
          const pay = await request('/payments/create', {
            method: 'POST', body: JSON.stringify({
              channel: ch, orderNo: order.orderNo, amount: posPayDue.value.toFixed(2),
              authCode: payCode, subject: '收银台订单' + order.orderNo,
            }),
          });
          tradeNo = pay.tradeNo || order.orderNo;
          posPay.tradeNo = tradeNo;
          // 通道按付款码识别的钱包（巨彩反扫响应带 wayCode），比前缀猜的准，有就覆盖（1.35.0）
          const payWallet = normWallet(pay.wayCode);
          if (payWallet) posPay.wallet = payWallet;
          // 通道当场就把订单关掉（顾客一扫码就取消，或付款码已失效）：别进等待，直接说明原因（1.35.1）
          if (pay.status === 'CANCELLED') throw new Error('顾客已取消支付，这笔没收到钱，可重新扫码或换一种付款方式');
          if (pay.status === 'FAILED') throw new Error(pay.message || '支付失败');
          if (pay.status !== 'SUCCESS') {
            // 支付中：等顾客输密码，轮询通道终态，进度回填到倒计时
            const final = await pollPayment(ch, tradeNo, (sec) => { posPay.waited = sec; });
            if (final.status === 'SUCCESS') tradeNo = final.tradeNo || tradeNo;
            else throw new Error(final.message || '支付未完成');
          }
          stopPosWait();
        }
        await finalizePosPaid(order, ch, tradeNo, received);
      } catch (e) {
        stopPosWait();
        const msg = (e && e.message) ? e.message : '收款失败';
        if (posPay.open) {
          posPay.error = msg;
          // 扫码通道失败/超时：留着重试入口（重新查询 / 重新出示付款码）
          posPay.retryable = !!(posPay.order && isScanChannel(ch));
        }
        showToast(msg, 'error');
      }
      finally { paying.value = false; posPay.busy = false; }
    }
    // 收款成功落库 + 清空这一单的临时数据（正常收款和"重新查询"成功后都走这里）
    async function finalizePosPaid(order, ch, tradeNo, received) {
      const tcMemberId = posMember.value?.id || 0;
      const tcLines = cart.value.filter((i) => tcPosMap.value[i.id]).map((i) => ({ templateId: tcPosMap.value[i.id].templateId, qty: i.qty, cardName: tcPosMap.value[i.id].cardName }));
      const fxPay = posFxOf(ch);
      const payBody = { orderId: order.id, channel: ch, paidAmount: posPayDue.value,
        channelTradeNo: tradeNo, taimiPhone: isPointsCh(ch) ? posPay.taimiPhone : undefined };
      // 钱包类型（1.35.0）：扫码通道带上「顾客用的哪个钱包」，后端写进 sales_payment.wallet，
      // 后台「支付方式」才能拆出「微信巨彩付 / 支付宝巨彩付 / 银联云闪付」
      if (isScanChannel(ch) && posPay.wallet) payBody.wallet = posPay.wallet;
      // 外币：报「顾客实付多少外币 + 币种」，人民币金额由服务端按库中汇率重算（防止前端改汇率）
      if (fxPay) {
        payBody.fxAmount = Number(posPay.fxReceived || 0);
        payBody.fxCurrency = fxPay.currency;
      }
      const paid = await request('/orders/pay', { method: 'POST', body: JSON.stringify(payBody) });
      // 太米积分按整分抵（8.01 元只抵 8 分 = 8.00 元），差的那一分必须继续收：
      // 弹窗不关、购物车不清，直接切到「补收差额」，收齐了才落单。
      const left = Math.round((Number(paid.payableAmount || 0) - Number(paid.paidAmount || 0)) * 100) / 100;
      if (left > 0.004 && Number(paid.status) === 1) {
        const got = Math.round(Number(paid.paidAmount || 0) * 100) / 100;
        posPay.remain = left;
        posPay.paidBy = `已收 ¥${money(got)}（${isPointsCh(ch) ? pointsChName(ch) : channelLabel(ch)}）`;
        posPay.notice = isPointsCh(ch)
          ? `${pointsChName(ch)}只抵整分，已抵 ¥${money(got)}，还差 ¥${money(left)}，请用现金或扫码补收`
          : `还差 ¥${money(left)}，请继续收款`;
        posPay.order = { id: order.id, orderNo: paid.orderNo || order.orderNo, payableAmount: Number(paid.payableAmount) };
        // 太米一单只能扣一次，切走后不再允许重选太米
        posPay.taimiMember = null;
        pickPosPayChannel('cash');
        posPay.received = left;
        showToast(`还差 ¥${money(left)}，请继续收款`);
        return;
      }
      const dueSnap = posPayDue.value;
      // 快捷现金（不录实收、没有找零）：不弹「收款成功」框，靠左侧上一单 + 提示条确认，
      // 收银员可以立刻扫下一件商品，中间不用点「完成」
      const silentOk = ch === 'cash' && !(received > 0);
      paySuccess.value = silentOk ? null : paid;
      if (silentOk) showToast('已收款 ¥' + money(Number(paid.paidAmount != null ? paid.paidAmount : dueSnap)) + '，可以扫下一件了');
      // 现金找零提示（弹窗关掉后仍然要看得见）
      if (ch === 'cash' && received > 0) {
        const back = Math.round((received - dueSnap) * 100) / 100;
        if (back > 0) showToast('收款成功，找零 ¥' + back.toFixed(2));
      }
      // 留一份上一单快照：购物车清空后显示，收银员扫下一件商品就自动收起
      const paidTotal = Number(paid.payableAmount != null ? paid.payableAmount : dueSnap);
      const changeBack = ch === 'cash' && received > 0 ? Math.max(0, Math.round((received - dueSnap) * 100) / 100) : 0;
      const nowStr = fmtTime(new Date());
      const tktItems = cart.value.map(i => ({
        name: i.name + (i.gradeName ? '·' + i.gradeName : ''),
        barcode: i.barcode || '',
        // 赠品行小票打 0 元并挂「赠」标记（14-receipt-print 按 gift 字段出标签）
        price: i.gift ? 0 : Math.round(i.unitPrice * (i.rate == null ? 1 : i.rate / 100) * 100) / 100,
        qty: i.qty,
        amount: i.gift ? 0 : Math.round(i.unitPrice * i.qty * (i.rate == null ? 1 : i.rate / 100) * 100) / 100,
        gift: i.gift ? true : undefined,
      }));
      const ticket = buildPosTicket({
        orderNo: paid.orderNo || order.orderNo,
        time: nowStr,
        items: tktItems,
        payable: paidTotal,
        received: ch === 'cash' && received > 0 ? received : paidTotal,
        change: changeBack,
        method: channelLabel(ch),
        parts: [channelLabel(ch) + ' ' + Number(ch === 'cash' && received > 0 ? received : paidTotal).toFixed(2) + ' ' + nowStr.slice(11, 16)],
        member: posMember.value,
      });
      lastOrder.value = {
        orderNo: paid.orderNo || order.orderNo,
        payLabel: channelLabel(ch),
        time: fmtTime(new Date()).slice(11, 16),
        total: paidTotal,
        change: changeBack,
        items: tktItems.map(it => ({ name: it.name, qty: it.qty, amount: it.amount })),
        ticket,
      };
      resetPosPay();
      // 先把卡发出去再清购物车：发卡失败不影响已收的款，只提示去后台补发
      for (const ln of tcLines) {
        try {
          await request('/timescard/issue', { method: 'POST', body: JSON.stringify({ memberId: tcMemberId, templateId: ln.templateId, qty: ln.qty, orderNo: order.orderNo }) });
          showToast('已发卡：' + ln.cardName);
        } catch (e) { showToast('次卡「' + ln.cardName + '」发卡失败：' + e.message + '，去会员次卡里手工补发', 'error'); }
      }
      cart.value = []; posMember.value = null; posMemberKey.value = ''; authCode.value = '';
      orderDiscountRate.value = 100; roundingAmount.value = 0; pointsUsed.value = 0;
      posPointCtx.value = null; pointsDeductOn.value = false;
      // 券是一单一张，结算完必须复位，否则下一单还会挂着上一单的抵扣
      posCouponId.value = 0; couponDiscount.value = 0; couponTip.value = ''; posCoupons.value = [];
      posCouponCode.value = ''; posCouponPassword.value = ''; posCouponCodeInfo.value = null; posCouponNeedPwd.value = false;
      promoOrderDiscount.value = 0; promoOrderInfo.value = null; promoGifts.value = []; promoNotes.value = [];
      promoOrderStamp.value = ''; promoOrderTip.value = '';
      // 自动打小票：开关在上一单区域，关着就只留快照，随时手动补打
      if (posTicketAuto.value) { try { printPosTicket(ticket); } catch (e) { /* 打印失败不影响这一单 */ } }
      // 结账收尾（1.51.2）：钱收完、车清空之后要「回到商品区 + 焦点回扫码框」。
      // 坑：原来这里只清数据不关结算页，竖屏收银收完款就停在空的结算页上，
      // 收银员得手点左上角返回才能扫下一件；焦点也留在「收款」按钮上，扫码枪打空。
      // 放在打印之后：先保证小票与上一单快照都拿到，再切界面。
      if (posVertical.value && posCartOpen.value) closeVck();
      // true = 收款成功弹窗开着也照样把焦点放回扫码框：它只有两个按钮没有输入框，
      // 收银员扫下一件就直接开新单，不用先手点一下「完成」
      focusPosScan(true);
      loadDashboard();
    }
    // 单次核对通道交易状态：直接问后端 /payments/query（后端再去通道查），
    // 不跑倒计时——收银员点一下就该在几秒内看到结果。返回 { status, message }。
    // status 口径与后端一致：SUCCESS 收到钱 / REFUNDED 已退款 / PAYING 还在支付中 / FAILED 没这笔 / ERROR 网络或参数问题
    async function queryChannelOnce(ch, tradeNo) {
      try {
        const q = await request('/payments/query?channel=' + encodeURIComponent(ch) + '&tradeNo=' + encodeURIComponent(tradeNo));
        // 通道查回来的 wayCode 顺手纠正钱包（重新查询/重新支付核对时也能补上）（1.35.0）
        const wq = normWallet(q && q.wayCode);
        if (wq) posPay.wallet = wq;
        return q || { status: 'FAILED', message: '通道没有返回结果' };
      } catch (e) {
        return { status: 'ERROR', message: (e && e.message) ? e.message : '查询通道失败' };
      }
    }
    // 连查几轮（默认 3 轮、间隔 2 秒）：顾客刚输完密码时通道可能还没落库，
    // 所以查不到不急着判死，隔两秒再问一次；一旦 SUCCESS 立即返回，省得收银员干等。
    // 网络/参数错误直接返回（重试也没用）；PAYING 继续等；最后一轮是什么就报什么。
    async function queryChannelFew(ch, tradeNo, tries = 3, gap = 2000) {
      let last = { status: 'FAILED', message: '通道没有这笔的支付记录' };
      for (let i = 0; i < tries; i++) {
        if (i > 0) await new Promise(r => setTimeout(r, gap));
        last = await queryChannelOnce(ch, tradeNo);
        if (last.status === 'SUCCESS') return last;
        if (last.status === 'ERROR') return last;
      }
      return last;
    }
    // 重新查询：即时核对这一笔的通道状态，查到成功就直接入账 ——
    // 顾客其实付成功了只是回传慢，走这里补记，不用让顾客再付一遍。
    // 1.34.11 起不再重跑 30 秒倒计时（原来点完还要干等半分钟，比竞品慢太多）。
    async function requeryPosPay() {
      // 流水号可能还没有（扫码下单当场被通道拒了，或者刚下单没回流水号）：
      // 巨彩/萤火虫查询用的就是我们的订单号，所以退一步用订单号去查，避免点了没反应。
      const tradeNo = posPay.tradeNo || (posPay.order && posPay.order.orderNo) || '';
      if (!posPay.order || !tradeNo || paying.value || posPay.checking) return;
      paying.value = true; posPay.busy = true; posPay.checking = true;
      posPay.error = ''; posPay.retryable = false;
      const ch = posPay.channel;
      try {
        const q = await queryChannelFew(ch, tradeNo, 3, 2000);
        if (q.status === 'SUCCESS') {
          await finalizePosPaid(posPay.order, ch, tradeNo, Number(posPay.received || 0));
          return;
        }
        if (q.status === 'REFUNDED') throw new Error('这笔通道显示已退款，不能再入账，请重新收款');
        if (q.status === 'PAYING') throw new Error('通道仍显示支付中（顾客可能还在输密码），请稍等再点「重新查询」');
        if (q.status === 'ERROR') throw new Error('查询通道失败：' + (q.message || '网络异常') + '，请再点一次「重新查询」');
        // 顾客自己取消了、或通道把这笔单关了：明确没收到钱，不用再点「重新查询」白折腾（1.35.1）
        if (q.status === 'CANCELLED') throw new Error('顾客已取消支付（通道已关闭这笔订单），这笔没收到钱，请点「重新支付」重新扫码');
        throw new Error('查询失败：通道没有这笔的支付记录。顾客确实没付成的话，点「重新支付」重新扫码');
      } catch (e) {
        posPay.error = (e && e.message) ? e.message : '查询失败';
        posPay.retryable = true;
        showToast(posPay.error, 'error');
      } finally {
        posPay.checking = false; paying.value = false; posPay.busy = false;
      }
    }
    // 重新支付：让顾客重新出示付款码再扫一次。
    // 但先核一遍原交易——顾客可能其实付成功了，直接放行重扫就会扣两遍钱。
    // 只有通道明确没收到钱（FAILED / 查无此单）才允许重扫；仍在支付中一律拦下。
    async function retryPosPay() {
      if (posPay.busy || posPay.checking) return;
      const ch = posPay.channel;
      const tradeNo = posPay.tradeNo;
      if (isScanChannel(ch) && tradeNo) {
        posPay.checking = true; posPay.busy = true; posPay.error = '';
        let q;
        try {
          q = await queryChannelFew(ch, tradeNo, 2, 1500);
        } finally {
          posPay.checking = false; posPay.busy = false;
        }
        if (q.status === 'SUCCESS') {
          await finalizePosPaid(posPay.order, ch, tradeNo, Number(posPay.received || 0));
          return;
        }
        if (q.status === 'REFUNDED' || q.status === 'PAYING' || q.status === 'ERROR') {
          posPay.error = q.status === 'PAYING'
            ? '原交易仍在支付中，不能重新收款，请稍等再点「重新查询」'
            : (q.status === 'REFUNDED' ? '这笔通道显示已退款，请重新收款' : ('核对通道失败：' + (q.message || '网络异常') + '，请先点「重新查询」'));
          posPay.retryable = true;
          showToast(posPay.error, 'error');
          return;
        }
        // 走到这里说明通道明确没收到钱：放行重扫
        // （FAILED / NOTFOUND / CANCELLED 都算——顾客取消或订单关闭时本来就该重新收）
      }
      posPay.code = '';
      posPay.error = '';
      posPay.retryable = false;
      posPay.waited = 0;
      // 旧流水号作废：重扫会拿到新的流水号，别让「重新查询」再去查一笔已经判死的旧单
      posPay.tradeNo = '';
      nextTick(() => {
        const el = document.querySelector('.pos-pay-modal .ppay-focus');
        if (el) { try { el.focus(); } catch (err) { /* 聚焦失败可忽略 */ } }
      });
    }
    // 扫码支付后等结果：每 2 秒查一次通道终态，上限 30 秒（与 startPosWait 默认值同步）。
    // 2026-12-27（1.34.10）收银台占着等会拖住排队，所以上限取 30 秒；但**到点不判失败**：
    // 只报「结果未确认」并把这一笔上报后台「支付核对」，顾客其实付成功了点「重新查询」就能补上。
    // 以前写死 30 秒并按失败收场，顾客输密码稍慢就出现「钱扣了、收银台说失败」。
    // 2026-12-27（1.35.1）通道若明确「订单已关闭 / 顾客取消」，立刻停等并说明原因，
    // 收银员不用再盯着进度条干等（顾客自己按了取消，等多久都不会到账）。
    async function pollPayment(ch, tradeNo, onTick, maxSec = 30) {
      const started = Date.now();
      const limit = Number(maxSec) > 0 ? Number(maxSec) : 30;
      // 通道刚落库时可能查不到这笔单（下单与查询异步），所以「查无此单」先容忍两轮再判死
      let notFound = 0;
      for (;;) {
        await new Promise(r => setTimeout(r, 2000));
        const elapsed = Math.round((Date.now() - started) / 1000);
        if (onTick) onTick(elapsed);
        if (elapsed >= limit) {
          // 30 秒到点：不判失败、不收二次款。顾客可能还在手机上输密码，
          // 所以给两个出口——已付的点「重新查询」即时核对入账，没付成的点「重新支付」重扫。
          const msg = '支付结果未确认。顾客已付款就点「重新查询」入账；确认没付成，点「重新支付」重新扫码（这笔也记到后台「支付核对」了）';
          await reportPosPayWaiting(ch, tradeNo, msg);
          return { status: 'UNKNOWN', message: msg };
        }
        let q;
        try {
          q = await request('/payments/query?channel=' + encodeURIComponent(ch) + '&tradeNo=' + encodeURIComponent(tradeNo));
        } catch (e) { continue; }
        // 通道查回来的 wayCode 也能纠正钱包（下单时没拿到、这里补上）（1.35.0）
        const qWallet = normWallet(q && q.wayCode);
        if (qWallet) posPay.wallet = qWallet;
        if (q.status === 'SUCCESS') return { status: 'SUCCESS', tradeNo };
        // 顾客在手机上点了「取消支付」/ 通道把订单关了：这是终态，钱不会再来，立即停等并上报后台
        if (q.status === 'CANCELLED') {
          const msg = '顾客已取消支付，这笔没收到钱，不用再等。可以重新扫码，或换一种付款方式继续收款';
          await reportPosPayWaiting(ch, tradeNo, msg, 'cancelled');
          return { status: 'CANCELLED', message: msg };
        }
        if (q.status === 'NOTFOUND') {
          notFound += 1;
          // 前两轮当「还没落库」放过；连查三次都查不到，说明这笔单在通道那边根本不存在
          if (notFound >= 3) {
            const msg = '通道查不到这笔支付记录（可能下单未成功或订单已关闭），请点「重新支付」重新扫码';
            await reportPosPayWaiting(ch, tradeNo, msg, 'cancelled');
            return { status: 'NOTFOUND', message: msg };
          }
          continue;
        }
        if (q.status === 'FAILED') return { status: 'FAILED', message: q.message || '支付失败' };
        // 通道明确在「支付中 / 等顾客输密码」：把等待提示切过去，收银员才知道还在等什么，
        // 不会以为卡死而重扫一次（重扫就是二次扣款风险）
        if (q.status === 'PAYING' || /输入密码|支付中|等待用户|确认中/.test(String(q.message || ''))) {
          setPosWaitHint('顾客正在输入支付密码，请不要关闭窗口…（顾客取消付款后这里会自动提示）');
        }
      }
    }
    // 把「等待超时、结果未确认」或「顾客已取消」报给后台：后端落 payment_pending
    // （status=3 待核对 / status=4 顾客已取消），后台「支付核对」看得到。
    // 上报失败不影响收银员操作，界面照旧提示。
    async function reportPosPayWaiting(ch, tradeNo, hint, result) {
      try {
        const o = posPay.order;
        if (!o || !tradeNo) return;
        await request('/payments/waiting', {
          method: 'POST',
          body: JSON.stringify({
            orderNo: o.orderNo, orderId: o.id, channel: ch, tradeNo,
            amount: Number(posPayDue.value || 0).toFixed(2), hint,
            result: result || '',
          }),
        });
      } catch (e) { /* 上报失败可忽略 */ }
    }

    // ---------- 零售：订单 / 退款 ----------
    const orders = ref([]); const orderTotal = ref(0);
    // 每页条数（1.44.4）：默认 50 条，一屏能多看几单、少翻页；可选 20/50/100，后端 list 的 size 直传无上限
    const orderPage = ref(1); const orderSize = ref(50);
    // 查询项折叠（1.44.4）：默认收起，只留日期行 + 一行常用条件，省下的高度全给流水列表；展开状态记在本机
    const orderFilterMore = ref(false);
    try { orderFilterMore.value = localStorage.getItem('retail_order_filter_more') === '1'; } catch (e) { /* 读不到就按收起处理 */ }
    function toggleOrderFilterMore() {
      orderFilterMore.value = !orderFilterMore.value;
      try { localStorage.setItem('retail_order_filter_more', orderFilterMore.value ? '1' : '0'); } catch (e) { /* 存不上不影响本次使用 */ }
    }
    // 换每页条数：回到第 1 页重查，否则会停在第 7 页、实际只剩 2 页那种错位
    function setOrderSize(n) {
      const v = Number(n);
      orderSize.value = (v === 20 || v === 50 || v === 100) ? v : 50;
      reloadOrders();
    }
    // 顶部检索参数（按竞品流水查询：门店 / 收银员 / 状态 / 付款方式 / 来源 / 商品 / 会员 / 金额 / 日期）
    // 来源（1.41.0）：要能单独筛「自助收款机」—— 自助机没人工盯，账要逐单核
    const orderFilter = reactive({
      dateFrom: '', dateTo: '', storeId: 0, cashierId: 0, status: '',
      // sourcePlatform（1.52.0）：网页收银再细分到平台，安卓 Chrome / iOS Safari 这类
      paymentMethod: '', source: '', sourcePlatform: '', product: '', member: '', keyword: '', amountMin: '', amountMax: '',
    });
    const orderCashiers = ref([]);
    const orderPayOptions = ref([]);
    const orderSelectedId = ref(0);
    const orderDetail = ref(null);
    const orderDetailLoading = ref(false);
    // Date → YYYY-MM-DD（订单筛选默认当天用）
    function ymd(d) {
      const p = (n) => String(n).padStart(2, '0');
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
    }
    // 日期快捷：今天 / 昨天 / 近 7 天 / 本月
    function orderRangePreset(preset) {
      const now = new Date();
      if (preset === 'yesterday') {
        const y = new Date(now.getTime() - 86400000);
        orderFilter.dateFrom = ymd(y); orderFilter.dateTo = ymd(y);
      } else if (preset === 'week') {
        orderFilter.dateFrom = ymd(new Date(now.getTime() - 6 * 86400000)); orderFilter.dateTo = ymd(now);
      } else if (preset === 'month') {
        orderFilter.dateFrom = ymd(new Date(now.getFullYear(), now.getMonth(), 1)); orderFilter.dateTo = ymd(now);
      } else {
        orderFilter.dateFrom = ymd(now); orderFilter.dateTo = ymd(now);
      }
      reloadOrders();
    }
    // 重置订单筛选条件（默认今天、全部门店、全部状态）
    function resetOrderFilter() {
      Object.assign(orderFilter, {
        dateFrom: ymd(new Date()), dateTo: ymd(new Date()), storeId: 0, cashierId: 0,
        status: '', paymentMethod: '', source: '', sourcePlatform: '', product: '', member: '', keyword: '', amountMin: '', amountMax: '',
      });
      reloadOrders();
    }
    // 加载订单筛选用的收银员列表
    async function loadOrderOptions() {
      try {
        orderCashiers.value = await request('/shift/cashiers');
      } catch (e) { orderCashiers.value = []; }
      try {
        const codes = await request('/orders/payment-options');
        orderPayOptions.value = (Array.isArray(codes) ? codes : []).map((c) => ({ value: c, name: channelName(c) }));
      } catch (e) {
        orderPayOptions.value = [
          { value: 'cash', name: '现金' }, { value: 'wechat', name: '微信' },
          { value: 'alipay', name: '支付宝' }, { value: 'card', name: '银行卡' },
          { value: 'balance', name: '余额' }, { value: 'jucai', name: '巨彩付' },
        ];
      }
    }
    // 按筛选条件分页取订单列表
    async function loadOrders() {
      try {
        const q = new URLSearchParams({ page: orderPage.value, size: orderSize.value });
        if (orderFilter.dateFrom) q.set('dateFrom', orderFilter.dateFrom);
        if (orderFilter.dateTo) q.set('dateTo', orderFilter.dateTo);
        if (orderFilter.storeId > 0) q.set('storeId', orderFilter.storeId);
        if (orderFilter.cashierId > 0) q.set('cashierId', orderFilter.cashierId);
        if (orderFilter.status !== '' && orderFilter.status != null) q.set('status', orderFilter.status);
        if (orderFilter.paymentMethod) q.set('paymentMethod', orderFilter.paymentMethod);
        if (orderFilter.source) q.set('source', orderFilter.source);
        // 网页平台细分（1.52.0）：安卓 Chrome / iOS Safari 这类，只影响网页收银的单
        if (orderFilter.sourcePlatform) q.set('sourcePlatform', orderFilter.sourcePlatform);
        if (orderFilter.product) q.set('product', orderFilter.product);
        if (orderFilter.member) q.set('member', orderFilter.member);
        if (orderFilter.keyword) q.set('keyword', orderFilter.keyword);
        if (orderFilter.amountMin !== '') q.set('amountMin', orderFilter.amountMin);
        if (orderFilter.amountMax !== '') q.set('amountMax', orderFilter.amountMax);
        const d = await request('/orders?' + q);
        orders.value = d.records; orderTotal.value = d.total;
        // 选中项：还在列表里就保留，否则默认选第一条并拉详情
        const keep = orders.value.find((o) => Number(o.id) === Number(orderSelectedId.value));
        if (keep) { orderDetail.value = null; selectOrder(keep); }
        else if (orders.value.length) selectOrder(orders.value[0]);
        else { orderSelectedId.value = 0; orderDetail.value = null; }
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 筛选条件变了回到第 1 页重查
    function reloadOrders() { orderPage.value = 1; loadOrders(); }
    const orderPages = computed(() => Math.max(1, Math.ceil((orderTotal.value || 0) / (orderSize.value || 50))));
    // 订单列表翻页：限制在 1~总页数之间
    function goOrderPage(p) {
      const tp = orderPages.value;
      const next = Math.min(Math.max(1, Number(p) || 1), tp);
      if (next === orderPage.value) return;
      orderPage.value = next;
      loadOrders();
    }
    // 首次进页面：日期默认今天，收银员/付款方式下拉只拉一次
    let ordersInited = false;
    function initOrdersPage() {
      if (!ordersInited) {
        ordersInited = true;
        const now = new Date();
        orderFilter.dateFrom = ymd(now);
        orderFilter.dateTo = ymd(now);
        loadOrderOptions();
      }
      loadOrders();
    }
    // 选中一行订单并拉详情（明细、付款、退款记录）
    async function selectOrder(o) {
      if (!o) return;
      orderSelectedId.value = Number(o.id);
      orderDetailLoading.value = true;
      try {
        orderDetail.value = await request('/orders/' + o.id);
      } catch (e) { orderDetail.value = null; showToast(e.message, 'error'); }
      finally { orderDetailLoading.value = false; }
    }
    const refundModal = ref(false); const refundTarget = ref({});
    const refundForm = reactive({ refundType: 1, amount: 0, reason: '' });
    // 打开发起退款弹窗，默认退剩余可退金额
    function refundOrder(o) {
      refundTarget.value = o;
      Object.assign(refundForm, { refundType: 1, amount: o.paidAmount - o.refundedAmount, reason: '' });
      refundModal.value = true;
    }
    // 提交退款申请：成功后刷新列表与详情
    async function submitRefund() {
      try {
        await request('/refunds/apply', {
          method: 'POST', body: JSON.stringify({
            externalRefundNo: 'WR-' + Date.now(), orderId: refundTarget.value.id,
            refundType: refundForm.refundType, amount: refundForm.amount, reason: refundForm.reason,
          }),
        });
        refundModal.value = false; showToast('退款成功');
        loadOrders(); loadRefunds(); loadDashboard();
      } catch (e) { showToast(e.message, 'error'); }
    }

    const refunds = ref([]); const refundTotal = ref(0); const refundStatus = ref(undefined);
    const refundPage = ref(1); const refundSize = ref(20);
    // 分页取退款申请列表
    async function loadRefunds() {
      try {
        const q = new URLSearchParams({ page: refundPage.value, size: refundSize.value });
        if (refundStatus.value != null) q.set('status', refundStatus.value);
        const d = await request('/refunds?' + q);
        refunds.value = d.records; refundTotal.value = d.total || 0;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 退款列表回到第 1 页重查
    function reloadRefunds() { refundPage.value = 1; loadRefunds(); }

    // ---------- 零售管理：促销方案（促销单） ----------
    const promoModes = ref([]);              // 7 种促销模式（后端下发，文案照竞品）
    const promoFilterExpanded = ref(true);
    const promoFilter = reactive({
      code: '', mode: '', creator: '', auditStatus: '', effective: '',
      dateFrom: '', dateTo: '', startFrom: '', startTo: '', storeId: 0,
    });
    const promotions = ref([]); const promoTotal = ref(0);
    const promoPage = ref(1); const promoSize = ref(20);

    // 促销日：竞品按「周日→周六」排，存库统一 1=周一 … 7=周日
    const promoWeekOptions = [
      { value: 7, name: '周日' }, { value: 1, name: '周一' }, { value: 2, name: '周二' }, { value: 3, name: '周三' },
      { value: 4, name: '周四' }, { value: 5, name: '周五' }, { value: 6, name: '周六' },
    ];
    const SCOPE_NAMES = { all: '全场', category: '按类别', brand: '按品牌', item: '按单品' };
    // 促销适用范围 code → 中文名
    const scopeName = (s) => SCOPE_NAMES[s] || '';

    const promoModal = ref(false);
    const promoItemEditing = ref(0);
    const promoConflictIds = ref([]);
    // 新建促销单的空表单（默认门店取当前门店、日期取今天）
    const emptyPromoForm = () => ({
      id: null, code: '', tab: 'mode', mode: 'special', scheme: '', scope: '',
      storeId: currentStoreId.value || 0, custGroup: '', remark: '',
      startDate: todayStr(), endDate: todayStr(), dayType: 'weekly',
      weekdays: ['1', '2', '3', '4', '5', '6', '7'], monthdays: '',
      timeStart: '00:00', timeEnd: '23:59',
      memberStack: false, memberDayLimit: 0, memberMonthLimit: 0,
      joinSubsidy: false, joinCoupon: true,
      thresholdAmount: 0, thresholdQty: 0, discountRate: 0, reduceAmount: 0,
      giftDesc: '', giftQty: 0, couponDesc: '', exchangePrice: 0, exchangeDesc: '', multiple: 1,
      items: [], readonly: false,
    });
    const promoForm = reactive(emptyPromoForm());

    const currentSchemes = computed(() => {
      const m = promoModes.value.find((x) => x.code === promoForm.mode);
      return m ? m.schemes : [];
    });
    const promoSchemeDef = computed(() => {
      for (const m of promoModes.value) {
        const s = m.schemes.find((x) => x.code === promoForm.scheme);
        if (s) return s;
      }
      return null;
    });
    const promoSchemeLabel = computed(() => {
      const m = promoModes.value.find((x) => x.code === promoForm.mode);
      const s = promoSchemeDef.value;
      if (!s) return '请先在「促销模式」里选一种促销方式';
      return `${m ? m.name : ''} / ${s.name}${promoForm.scope ? '（' + scopeName(promoForm.scope) + '）' : ''}`;
    });
    const promoSchemeFields = computed(() => (promoSchemeDef.value ? promoSchemeDef.value.fields : []));
    // 动态参数字段：把 promoForm 上的同名字段接到输入框上
    const promoFieldModel = reactive({});
    // 后端字段是 snake_case（threshold_amount），表单里是 camelCase（thresholdAmount），这里做一层映射
    const toCamel = (k) => String(k).replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    watch(promoSchemeFields, (fields) => {
      (fields || []).forEach((f) => {
        const k = toCamel(f.key);
        promoFieldModel[f.key] = promoForm[k] != null ? promoForm[k] : (f.type === 'text' ? '' : 0);
      });
    }, { immediate: true });
    watch(promoFieldModel, (v) => {
      Object.keys(v || {}).forEach((k) => { promoForm[toCamel(k)] = v[k]; });
    }, { deep: true });
    const promoConflictCount = computed(() => promoConflictIds.value.length);

    // 拉促销模式与规则模板（后端下发，前端只渲染），已有就不重复取
    async function loadPromotionModes() {
      if (promoModes.value.length) return;
      try {
        const d = await request('/promotion/modes');
        promoModes.value = d.modes || [];
      } catch (e) { showToast(e.message, 'error'); }
    }

    // 分页取促销单列表，门店选项没加载就顺手加载
    async function loadPromotions(page) {
      try {
        if (page != null) promoPage.value = page;
        if (!storeOptions.value.length) loadStoreMeta();
        const q = new URLSearchParams({ page: promoPage.value, size: promoSize.value });
        Object.keys(promoFilter).forEach((k) => {
          const v = promoFilter[k];
          if (v !== '' && v != null && !(k === 'storeId' && !v)) q.set(k, v);
        });
        const d = await request('/promotion/list?' + q);
        promotions.value = d.records || []; promoTotal.value = d.total || 0;
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 重置促销筛选并回到第 1 页
    function resetPromoFilter() {
      Object.assign(promoFilter, { code: '', mode: '', creator: '', auditStatus: '', effective: '', dateFrom: '', dateTo: '', startFrom: '', startTo: '', storeId: 0 });
      loadPromotions(1);
    }

    // 选促销模式：该模式只有一条规则时直接带出规则
    function pickMode(code) {
      promoForm.mode = code;
      const m = promoModes.value.find((x) => x.code === code);
      if (m && m.schemes.length === 1) pickScheme(m.schemes[0]);
    }
    /** 点卡片 = 选促销方式；有范围标签的，点标签就连范围一起定下来 */
    function pickScheme(s, scope) {
      promoForm.scheme = s.code;
      promoForm.scope = scope || s.scopes[0] || '';
      if (s.needItems && !promoForm.items.length && !promoForm.readonly) {
        // 选完方式直接进明细，省一次点击
        promoForm.tab = 'detail';
      }
    }

    // 今天的 YYYY-MM-DD：统一用全局 todayStr（01-boot-consts.js），本段不再重写一份
    // 本月 1 号的 YYYY-MM-DD
    function monthStartStr() {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
    }

    // 打开促销单：编辑时回填，新建时给空表单并清掉冲突标记
    async function openPromotion(row, edit) {
      await loadPromotionModes();
      Object.assign(promoForm, emptyPromoForm());
      promoConflictIds.value = [];
      promoItemEditing.value = 0;
      if (row) {
        try {
          const d = await request('/promotion/' + row.id);
          Object.assign(promoForm, {
            ...d,
            tab: d.scheme ? 'detail' : 'mode',
            weekdays: String(d.weekdays || '').split(',').filter(Boolean),
            readonly: false,
          });
          promoForm.items = (d.items || []).map((i) => ({ ...i, conflict: false }));
          await refreshPromoConflicts();
        } catch (e) { showToast(e.message, 'error'); return; }
      } else {
        promoForm.tab = 'mode';
        promoForm.mode = 'special';
        // 默认日期：今天 ~ 往后 30 天
        const s = new Date(); const e = new Date(Date.now() + 30 * 86400000);
        promoForm.startDate = todayStr();
        promoForm.endDate = `${e.getFullYear()}-${String(e.getMonth() + 1).padStart(2, '0')}-${String(e.getDate()).padStart(2, '0')}`;
      }
      promoForm.readonly = promoForm.readonly || (row && row.status === 1 && !edit);
      promoModal.value = true;
    }
    // 关闭促销单弹窗
    function closePromotion() { promoModal.value = false; }

    /** 明细里哪些商品已经有生效中的促销（表头标黄） */
    async function refreshPromoConflicts() {
      const ids = promoForm.items.map((i) => i.productId).filter(Boolean);
      if (!ids.length) { promoConflictIds.value = []; return; }
      try {
        const d = await request(`/promotion/conflicts?ids=${ids.join(',')}&excludeId=${promoForm.id || 0}`);
        promoConflictIds.value = d.ids || [];
        promoForm.items.forEach((i) => { i.conflict = promoConflictIds.value.includes(i.productId); });
      } catch { promoConflictIds.value = []; }
    }

    // 选择商品
    const promoPickerOpen = ref(false);
    const promoPickerKeyword = ref('');
    const promoPickerList = ref([]);
    const promoPickerIds = ref([]);
    // 打开商品选择器（加促销商品）并清掉上次选择
    async function openPromoPicker() {
      promoPickerKeyword.value = '';
      promoPickerIds.value = [];
      promoPickerList.value = [];
      return openProdPicker('promo', '', {
        title: '加入促销方案',
        onPick: async (list) => {
          (list || []).forEach((p) => {
            if (promoForm.items.some((i) => Number(i.productId) === Number(p.id))) return;
            promoForm.items.push({
              productId: p.id, productCode: p.sku, barcode: p.barcode, name: p.name,
              unit: p.unitName || p.unit || '', spec: p.spec || '',
              refInPrice: Number(p.costPrice || 0), refGross: Number(p.salePrice || 0) - Number(p.costPrice || 0),
              salePrice: Number(p.salePrice || 0),
              // 默认按 9 折先填一个促销价，店员可以逐行改
              promoPrice: Math.round(Number(p.salePrice || 0) * 0.9 * 100) / 100,
              exchangePoints: 0, limitQty: 0, feeRate: 0, conflict: false,
            });
          });
          await refreshPromoConflicts();
        },
      });
    }
    // 按关键词搜可选商品（一次 50 条）
    async function loadPromoPicker() {
      try {
        const q = new URLSearchParams({ page: 1, size: 50 });
        if (promoPickerKeyword.value) q.set('keyword', promoPickerKeyword.value);
        const d = await request('/products?' + q);
        promoPickerList.value = d.records || [];
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 勾选/取消勾选一个商品
    function togglePromoPick(p) {
      const i = promoPickerIds.value.indexOf(p.id);
      if (i >= 0) promoPickerIds.value.splice(i, 1);
      else promoPickerIds.value.push(p.id);
    }
    // 把勾选的商品加进促销明细，已在明细里的跳过
    async function confirmPromoPick() {
      const add = promoPickerList.value.filter((p) => promoPickerIds.value.includes(p.id));
      add.forEach((p) => {
        if (promoForm.items.some((i) => i.productId === p.id)) return;
        promoForm.items.push({
          productId: p.id, productCode: p.sku, barcode: p.barcode, name: p.name,
          unit: p.unitName || p.unit || '', spec: p.spec || '',
          refInPrice: Number(p.costPrice || 0), refGross: Number(p.salePrice || 0) - Number(p.costPrice || 0),
          salePrice: Number(p.salePrice || 0),
          // 默认按 9 折先填一个促销价，店员可以逐行改
          promoPrice: Math.round(Number(p.salePrice || 0) * 0.9 * 100) / 100,
          exchangePoints: 0, limitQty: 0, feeRate: 0, conflict: false,
        });
      });
      promoPickerOpen.value = false;
      await refreshPromoConflicts();
    }
    // 删掉促销明细里的一行
    function removePromoItem(idx) { promoForm.items.splice(idx, 1); }

    // 批量改价
    const promoBatchOpen = ref(false);
    const promoBatch = reactive({ type: 'rate', rate: 90, price: 0, reduce: 0 });
    // 批量改促销价：按折扣率或按减多少统一算，再写回每行
    function applyPromoBatch() {
      promoForm.items.forEach((it) => {
        const sale = Number(it.salePrice || 0);
        if (promoBatch.type === 'rate') it.promoPrice = Math.round(sale * (Number(promoBatch.rate || 0) / 100) * 100) / 100;
        else if (promoBatch.type === 'price') it.promoPrice = Number(promoBatch.price || 0);
        else it.promoPrice = Math.max(0, Math.round((sale - Number(promoBatch.reduce || 0)) * 100) / 100);
      });
      promoBatchOpen.value = false;
      showToast('已批量改好促销价，检查后保存');
    }

    // 组促销单提交报文体（方案、范围、门店、明细）
    function promoPayload() {
      return {
        scheme: promoForm.scheme, scope: promoForm.scope, storeId: promoForm.storeId,
        custGroup: promoForm.custGroup, remark: promoForm.remark,
        startDate: promoForm.startDate, endDate: promoForm.endDate,
        dayType: promoForm.dayType, weekdays: promoForm.weekdays, monthdays: promoForm.monthdays,
        timeStart: promoForm.timeStart, timeEnd: promoForm.timeEnd,
        memberStack: promoForm.memberStack, memberDayLimit: promoForm.memberDayLimit, memberMonthLimit: promoForm.memberMonthLimit,
        joinSubsidy: promoForm.joinSubsidy, joinCoupon: promoForm.joinCoupon,
        thresholdAmount: promoForm.thresholdAmount, thresholdQty: promoForm.thresholdQty,
        discountRate: promoForm.discountRate, reduceAmount: promoForm.reduceAmount,
        giftDesc: promoForm.giftDesc, giftQty: promoForm.giftQty, couponDesc: promoForm.couponDesc,
        exchangePrice: promoForm.exchangePrice, exchangeDesc: promoForm.exchangeDesc, multiple: promoForm.multiple,
        items: promoForm.items.map((i) => ({
          productId: i.productId, promoPrice: i.promoPrice,
          exchangePoints: i.exchangePoints, limitQty: i.limitQty, feeRate: i.feeRate,
        })),
      };
    }

    // 保存促销单，auditAfter 为真则存完直接审核生效
    async function savePromotion(auditAfter) {
      if (!promoForm.scheme) { showToast('先在「促销模式」里选一种促销方式', 'error'); return; }
      try {
        const body = JSON.stringify(promoPayload());
        const d = promoForm.id
          ? await request('/promotion/' + promoForm.id, { method: 'PUT', body })
          : await request('/promotion', { method: 'POST', body });
        if (auditAfter) await request(`/promotion/${d.id}/audit`, { method: 'POST', body: JSON.stringify({ action: 'audit' }) });
        promoModal.value = false;
        showToast(auditAfter ? '促销单已保存并审核' : '促销单已保存');
        loadPromotions(promoForm.id ? promoPage.value : 1);
      } catch (e) { showToast(e.message, 'error'); }
    }

    // 审核/反审核促销单：审核后收银台立即生效或停止
    async function auditPromotion(row, action) {
      try {
        await request(`/promotion/${row.id}/audit`, { method: 'POST', body: JSON.stringify({ action }) });
        showToast(action === 'audit' ? '已审核，收银台立即生效' : '已反审核，促销停止生效');
        loadPromotions();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除促销单（二次确认后调接口）
    async function deletePromotion(row) {
      if (!await uiConfirm(`确定删除促销单 ${row.code}？`)) return;
      try {
        await request('/promotion/' + row.id, { method: 'DELETE' });
        showToast('已删除'); loadPromotions();
      } catch (e) { showToast(e.message, 'error'); }
    }

