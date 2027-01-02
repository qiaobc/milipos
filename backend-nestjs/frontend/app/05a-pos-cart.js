/* ===== 拆分片段：05a-pos-cart.js =====
   本段：收银台主界面：商品分类筛选、购物车、收款弹窗、付款方式档案（按门店下发）、快捷收款按钮与扫码直付
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 收银台 ----------
    const posProducts = ref([]);
    const posSearch = ref('');
    // v2 收银台：商品分类筛选（tab 用 categoryName 聚合）
    const posCat = ref('');
    const cart = ref([]);
    // 竖屏结算页：当前选中的购物车行（-1＝没选）。照竞品手机收银台的做法——
    // 点一行才冒出这一行的操作按钮，按钮条钉在清单下方，行滚出屏幕后按钮条还留在屏幕下方，
    // 不会跟着那一行跑丢，也不会每行都挂一排按钮把清单撑高。
    const posVckSel = ref(-1);
    // 点一行：已选中就取消，没选中就选它
    function pickVckLine(idx) {
      posVckSel.value = posVckSel.value === idx ? -1 : idx;
    }
    // 清单行数变了（删行、清空、改量到 0）要收敛选中项，不然按钮条会指着不存在的那一行
    function clampVckSel() {
      const n = cart.value.length;
      if (!n) { posVckSel.value = -1; return; }
      if (posVckSel.value > n - 1) posVckSel.value = n - 1;
    }
    // 打开 / 收起整屏结算页：打开时默认选中最后一行（刚录的那件），收起时清掉选中
    function openVck() {
      posCartOpen.value = true;
      if (posVckSel.value < 0 && cart.value.length) posVckSel.value = cart.value.length - 1;
    }
    function closeVck() {
      posCartOpen.value = false;
      posVckSel.value = -1;
    }
    // 手工赠送（对应后端 pos:gift 权限与 order.service 的 giftKind='manual' 分支）：
    // 把选中行标成赠品行，按 0 元入账、照常出库扣库存，落审计「手工赠送」。
    // 注意：赠送靠行上的 gift 字段，行单价 unitPrice 不能改成 0——后端会把 unitPrice<=0 当非法改价拒单。
    function toggleGiftLine(idx) {
      const item = cart.value[idx];
      if (!item) return;
      if (!can('pos:gift')) { showToast('无「赠送」权限，请联系店长授权', 'error'); return; }
      if (item.gift) {
        item.gift = '';
        showToast('「' + item.name + '」已取消赠送，按原价计价');
      } else {
        item.gift = 'manual';
        showToast('「' + item.name + '」按赠送出库，0 元入账');
      }
      logPos('gift_line', '收银手工赠送', {
        productId: item.id, productName: item.name, before: item.gift ? item.basePrice : 0, after: item.gift ? 0 : item.basePrice,
      });
    }
    // 精确改数量的弹窗：计重商品要填 0.5kg 这种，加减一格的按法不够用
    const posQtyModal = ref(false);
    const posQtyIdx = ref(-1);
    const posQtyInput = ref('');
    function openQtyModal(idx) {
      if (!can('pos:qty')) { showToast('无「修改数量」权限，请联系店长授权', 'error'); return; }
      const item = cart.value[idx];
      if (!item) return;
      posQtyIdx.value = idx;
      posQtyInput.value = String(item.qty);
      posQtyModal.value = true;
    }
    // 提交精确数量：标品取整、计重留三位小数；填 0 或负数不接受（删行请用「删除」）
    function submitQty() {
      const idx = posQtyIdx.value;
      const item = cart.value[idx];
      if (!item) { posQtyModal.value = false; return; }
      let val = Number(posQtyInput.value);
      if (!Number.isFinite(val) || val <= 0) { showToast('请输入大于 0 的数量', 'error'); return; }
      val = item.allowDecimal ? Math.round(val * 1000) / 1000 : Math.floor(val);
      if (val <= 0) { showToast('请输入大于 0 的数量', 'error'); return; }
      const before = item.qty;
      item.qty = val;
      logPos('change_qty', '收银修改数量', { productId: item.id, productName: item.name, before, after: val });
      posQtyModal.value = false;
    }
    const posMemberKey = ref('');
    const posMember = ref(null);
    const payChannel = ref('cash');
    const channels = CHANNELS;
    const paySuccess = ref(null);
    // 收款成功弹窗关闭（1.51.2）：关掉就回商品区，并把焦点送回扫码框，
    // 扫码枪不用等人手点一下输入框就能接着扫下一件。focusPosScan 在 05e 里定义，同一个闭包可直接用。
    function closePosSuccess() {
      paySuccess.value = null;
      focusPosScan();
    }
    const authCode = ref(''); // 付款码（巨彩付/萤火虫 B扫C）
    const paying = ref(false);
    // 收款弹窗：先点「结算」再选付款方式（默认现金）
    const posPay = reactive({ open: false, channel: 'cash', code: '', received: 0, busy: false, error: '',
      waiting: false, waited: 0, tradeNo: '', order: null, retryable: false,
      // 1.34.11：点「重新查询 / 重新支付」时正在向通道核对，界面要显示「正在核对」并禁按钮
      checking: false,
      // 2026-12-27（1.34.10）：等待上限按门店场景取舍 —— 顾客扫码后输密码一般 10~30 秒，
      // 等待框占着收银台会拖住排队，所以上限取 30 秒；到点不判失败（见 pollPayment），
      // 只提示「结果未确认」，由收银员点「重新查询」即时核对通道（1.34.11 起不再干等一轮）。
      waitMax: 30, hint: '',
      // 1.35.0 钱包类型：扫码收款时顾客用的是微信/支付宝/云闪付。
      // 扫到付款码的瞬间按前缀先猜一个（立即画对 logo），通道返回 wayCode 后再纠正，
      // 收款成功时随 /orders/pay 上报，后台「支付方式」统计就按 通道+钱包 拆开。
      wallet: '',
      // 太米积分抵完还差的钱：非空时弹窗不关，直接进入「补收」状态，只收这一笔差额
      remain: null, notice: '', paidBy: '',
      // 太米积分：手机号 → 查会员 → 可抵金额（服务端结算时按手机号实时复核扣减）
      taimiPhone: '', taimiMember: null, taimiLoading: false,
      // 外币收款：顾客实付多少外币（人民币金额 = 外币 × 汇率，服务端会按库中汇率再算一遍）
      fxReceived: 0 });
    // 收银台「米」按钮：太米后台会话过期时，收银员在收银台现场填账号密码 + 图形验证码登录
    const posTaimi = reactive({
      // 当前在用的积分通道编码：TAIMI / JINGYOUMI（收款窗口里选了哪家就切到哪家）
      ch: 'TAIMI',
      loading: false, loggedIn: false, shopName: '', loginAt: null,
      shopNo: '', username: '', password: '', hasPassword: false, save: true,
      open: false, showForm: false, aliveAt: null, checking: false,
      captcha: '', captchaMime: 'image/png', code: '',
      captchaLoading: false, submitting: false, msg: '', msgType: '',
      // 收款前预检结果：ready=false 时积分收款不让点，并给出原因（网络不通 / 未登录 / 未启用）
      prechecking: false, ready: null, online: null, reason: '', message: '', latencyMs: null,
    });
    // 收款弹窗里可选的通道（微信/支付宝/银行卡为线下收款确认）
    const POS_PAY_KEYS = ['cash', 'wechat', 'alipay', 'card', 'balance', 'jucai', 'congmingpay', 'taimi', 'jingyoumi'];
    // 积分通道族（太米 / 鲸有米）：后台启用了哪几个，收款窗口就显示哪几个
    const POINTS_CHANNELS = [
      { code: 'TAIMI', key: 'taimi', name: '太米积分' },
      { code: 'JINGYOUMI', key: 'jingyoumi', name: '鲸有米' },
    ];
    // 判断某个付款方式是否属于积分通道（太米/鲸有米）
    const isPointsCh = (k) => POINTS_CHANNELS.some((x) => x.key === k);
    // 积分通道 key → 后端通道码
    const pointsCodeOf = (k) => (POINTS_CHANNELS.find((x) => x.key === k) || {}).code || 'TAIMI';
    // 积分通道 key → 显示名
    const pointsChName = (k) => (POINTS_CHANNELS.find((x) => x.key === k) || {}).name || '积分';
    const pointsOn = ref({ taimi: true, jingyoumi: false });
    const posPayChannels = ref(CHANNELS.filter((c) => POS_PAY_KEYS.includes(c.key)));
    // 后台「收付款方式」按门店下发的档案：名称商户可自定义（美元/港币/随行付），
    // 收银台只管按 channelType 走收款逻辑，名称照后台的显示，不再写死在安装包里。
    const posPayMethods = ref([]);
    async function loadPosPayMethods() {
      try {
        const sid = Number(posStoreId.value || 0);
        const list = await request('/payment-methods/for-store/' + sid);
        posPayMethods.value = Array.isArray(list) ? list : [];
        refreshPosPayChannels();
      } catch (e) { /* 取不到就沿用内置通道，不影响收款 */ }
    }
    // 按当前开启的付款方式与积分通道重算收银台可选通道
    function refreshPosPayChannels() {
      const base = CHANNELS.filter((c) => POS_PAY_KEYS.includes(c.key)
        && (!isPointsCh(c.key) || !!pointsOn.value[c.key]))
        .map((c) => ({ ...c }));
      // 后台档案：已有内置通道的，只覆盖名称（门店别名）与外币参数；没有的按自定义方式追加
      const extras = [];
      for (const m of posPayMethods.value) {
        const key = String(m.code || '').toLowerCase();
        if (!key) continue;
        const fx = m.fxEnabled && Number(m.fxRate) > 0
          ? { enabled: true, currency: m.fxCurrency || '外币', rate: Number(m.fxRate),
              decimals: Number(m.fxDecimals ?? 2), changeMode: Number(m.fxChangeMode ?? 1) }
          : null;
        const hit = base.find((c) => c.key === key);
        if (hit) {
          if (m.name) hit.name = m.name;
          hit.fx = fx;
          continue;
        }
        // 新增的自定义方式：积分通道、扫码通道按后台类型复用本地行为
        extras.push({
          key, name: m.name || m.code, color: CHANNEL_FALLBACK, custom: true,
          channelType: m.channelType || 'other', fx,
          scan: ['jucai', 'congmingpay'].includes(m.channelType) ? true : undefined,
          points: isPointsCh(key) || undefined,
        });
      }
      posPayChannels.value = [...base, ...extras];
      if (scanChannels) scanChannels.value = posPayChannels.value.filter((c) => c.scan);
    }
    /** 该通道的外币配置（没开外币返回 null） */
    function posFxOf(key) {
      const c = posPayChannels.value.find((x) => x.key === key);
      return c && c.fx && c.fx.enabled ? c.fx : null;
    }
    // 是否是外币/自定义通道（走后台收付款方式档案里配的汇率）
    const isFxCh = (key) => !!posFxOf(key);
    /** 读后台启用的积分通道：没配置的（比如没开鲸有米）不在收款窗口里出现，免得点了报错 */
    async function loadPointsChannels() {
      let next = null;
      try {
        const list = await request('/taimi/channels');
        if (Array.isArray(list) && list.length) {
          next = { taimi: false, jingyoumi: false };
          list.forEach((c) => { if (c && c.key in next) next[c.key] = !!c.enabled; });
        }
      } catch (e) { /* 通道列表取不到，下面用本通道状态兜底 */ }
      if (!next) {
        // 收银台独立窗口对后台接口的可见范围更窄，取不到列表时改用收银台自己的状态接口探一次
        try {
          const s = await request('/taimi/pos/status?ch=JINGYOUMI');
          next = { taimi: true, jingyoumi: !!(s && s.enabled) };
        } catch (e) { return; }
      }
      pointsOn.value = next;
      refreshPosPayChannels();
      // 只剩一家时直接用那一家，别让「米」按钮和收款状态指向没启用的通道
      if (!next.taimi && next.jingyoumi) posTaimi.ch = 'JINGYOUMI';
      else if (next.taimi) posTaimi.ch = 'TAIMI';
    }
    // 扫码枪直扫收款默认走的网关通道（有真实对接的）；收银员可在快捷支付设置里改
    const POS_SCAN_DEFAULT = 'jucai';
    const posScanBuf = ref('');
    // ==== 快捷支付：底部两个可配置按钮 + 扫码直付通道（配置存本机，每台收银机各自一套） ====
    const QUICK_PAY_LS = 'retail_pos_quickpay';
    const SCAN_PAY_LS = 'retail_pos_scanpay';
    // 读收银台两个快捷收款按钮的本地配置，坏了就回默认
    function readQuickSlots() {
      try {
        const a = JSON.parse(localStorage.getItem(QUICK_PAY_LS) || 'null');
        if (Array.isArray(a) && a.length >= 2) {
          return [0, 1].map(i => ({ key: POS_PAY_KEYS.includes(a[i]) ? a[i] : (i === 0 ? 'cash' : POS_SCAN_DEFAULT) }));
        }
      } catch (e) { /* 配置坏了用默认 */ }
      return [{ key: 'cash' }, { key: POS_SCAN_DEFAULT }];
    }
    const quickPaySlots = ref(readQuickSlots());
    const posScanDefault = ref((() => {
      const k = localStorage.getItem(SCAN_PAY_LS);
      return POS_PAY_KEYS.includes(k) && k !== 'balance' && !isPointsCh(k) ? k : POS_SCAN_DEFAULT;
    })());
    const scanChannels = ref(posPayChannels.value.filter(c => c.scan));
    const quickCfg = reactive({ open: false });
    /** 上一单快照：结算成功后留在购物车区给收银员核对，加购/扫码后自动收起 */
    const lastOrder = ref(null);
    function saveQuickSlots() {
      try { localStorage.setItem(QUICK_PAY_LS, JSON.stringify(quickPaySlots.value.map(s => s.key))); } catch (e) { /* 无痕模式忽略 */ }
    }
    // 打开快捷收款按钮设置
    function openQuickPayCfg() { quickCfg.open = true; }
    // 设快捷收款按钮：只允许收款类通道，两个按钮不能重复
    function setQuickSlot(i, key) {
      if (!POS_PAY_KEYS.includes(key) || (i !== 0 && i !== 1)) return;
      const other = i === 0 ? 1 : 0;
      if (quickPaySlots.value[other].key === key) { showToast('两个快捷按钮不能是同一个支付方式', 'error'); return; }
      quickPaySlots.value[i].key = key;
      saveQuickSlots();
    }
    // 设扫码默认付款方式并存本地
    function setScanDefault(key) {
      if (!POS_PAY_KEYS.includes(key)) return;
      posScanDefault.value = key;
      try { localStorage.setItem(SCAN_PAY_LS, key); } catch (e) { /* 忽略 */ }
    }
    /** 快捷支付：现金直接落单（不弹找零），其它方式打开收款窗口并预选该通道 */
    async function quickPay(key) {
      if (!cart.value.length || paying.value) return;
      if (key === 'cash') { await doCheckout('cash', '', 0); return; }
      openPosPay(key);
    }
    let posScanTimer = null;
    /** 长得像顾客付款码：16 位以上纯数字且号段对得上（微信 10-15 / 支付宝 25-30 / 云闪付 62） */
    function isPayCodeLike(code) {
      const c = String(code == null ? '' : code).trim();
      return /^\d{16,32}$/.test(c) && guessWalletByCode(c) !== '';
    }
    // 付款码直扫 + 焦点救回：扫码枪走的是键盘模式，焦点落在按钮或空白处时，
    // 先把焦点拉回扫码框（1.51.2：收银台里焦点常驻扫码框），再按原逻辑兜底。
    function onPosScanKey(e) {
      if (page.value !== 'pos' || !loggedIn.value) return;
      const t = e.target;
      const tag = t && t.tagName ? t.tagName : '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
      // 需要填输入的弹层（改价、数量、会员、券、收款、锁屏）不抢焦点，收款成功弹窗只有按钮，可以抢
      if (document.querySelector('.lock-mask, .pad-mask, .pos-pay-modal')) return;
      const mask = document.querySelector('.modal-mask');
      if (mask && !mask.querySelector('.success-modal')) return;
      const box = document.getElementById('posScanInput');
      if (box && box.offsetParent !== null) {
        try { box.focus(); } catch (e0) { /* 老内核或元素不可聚焦，忽略 */ }
        // 扫码枪的首字符已经在 keydown 里过来了，手工补进输入框，否则条码会少一位
        if (e.key && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          posSearch.value = posSearch.value + e.key;
          e.preventDefault();
          return;
        }
      }
      if (!cart.value.length || paying.value || posPay.open) return;
      if (e.key === 'Enter') {
        if (posScanBuf.value.length >= 8) { const code = posScanBuf.value; posScanBuf.value = ''; scanPay(code); }
        return;
      }
      if (/^[0-9]$/.test(e.key)) {
        posScanBuf.value = (posScanBuf.value + e.key).slice(-24);
        if (posScanTimer) clearTimeout(posScanTimer);
        // 扫码枪多数会带回车；不带回车的，16 位以上停 300ms 也自动提交
        posScanTimer = setTimeout(() => {
          if (posScanBuf.value.length >= 16) { const code = posScanBuf.value; posScanBuf.value = ''; scanPay(code); }
        }, 300);
      }
    }
    let posWaitTimer = null;
    // 开始等支付结果：清状态并起倒计时。扫码等顾客输密码一般 10~30 秒就结束，
    // 等太久会拖住后面的顾客排队，所以默认 30 秒；时长仍可由调用方传。
    // 关键是：到点只是「结果未确认」，不再按失败收场（见 06 的 pollPayment）。
    function startPosWait(maxSec) {
      posPay.waiting = true; posPay.waited = 0; posPay.error = ''; posPay.retryable = false;
      posPay.waitMax = Number(maxSec) > 0 ? Number(maxSec) : 30;
      posPay.hint = '等待顾客扫码支付…';
      if (posWaitTimer) clearInterval(posWaitTimer);
      posWaitTimer = setInterval(() => { if (posPay.waited < posPay.waitMax) posPay.waited += 1; }, 1000);
    }
    // 等待期间换提示：通道回「支付中 / 等顾客输入密码」时由轮询函数调用
    function setPosWaitHint(text) {
      if (posPay.waiting && text) posPay.hint = text;
    }
    // 停止等待支付，清掉倒计时
    function stopPosWait() {
      posPay.waiting = false;
      if (posWaitTimer) { clearInterval(posWaitTimer); posWaitTimer = null; }
    }
    // 把收款弹窗状态复位到初始（现金、无金额、无报错）
    function resetPosPay() {
      stopPosWait();
      posPay.open = false; posPay.channel = 'cash'; posPay.code = '';
      posPay.received = 0; posPay.busy = false; posPay.error = '';
      posPay.tradeNo = ''; posPay.order = null; posPay.retryable = false;
      posPay.remain = null; posPay.notice = ''; posPay.paidBy = '';
      posPay.taimiPhone = ''; posPay.taimiMember = null; posPay.taimiLoading = false;
      posPay.fxReceived = 0;
      // 钱包类型跟着单子走：清掉，别把上一单的「微信/支付宝」带到下一单
      posPay.wallet = '';
    }
    // 打开收款弹窗：购物车为空或正在结算时不响应
    function openPosPay(channel) {
      if (!cart.value.length || paying.value) return;
      const ch = (POS_PAY_KEYS.includes(channel) || posPayChannels.value.some((c) => c.key === channel)) ? channel : 'cash';
      posPay.channel = ch;
      posPay.code = '';
      posPay.received = ch === 'cash' ? posPayDue.value : 0;
      // 外币：默认按应收折成外币（应收 70 / 汇率 7 = 10.00），收银员按实际收到改
      const fx0 = posFxOf(ch);
      posPay.fxReceived = fx0 ? fxToAmount(posPayDue.value, fx0) : 0;
      posPay.error = '';
      posPay.busy = false;
      posPay.remain = null; posPay.notice = ''; posPay.paidBy = '';
      posPay.taimiPhone = ''; posPay.taimiMember = null;
      posPay.open = true;
      // 后台改过收付款方式（改名/汇率）时，一开窗就拿最新档案，不用重启收银台
      loadPosPayMethods();
      // 扫码类通道（巨彩付/萤火虫）：直接落到付款码录入框，扫码枪扫完即提交
      // 一打开收款弹窗就预检太米：不可用时通道上直接标「不可用」，别等顾客掏手机
      if (isPointsCh(ch)) posTaimi.ch = pointsCodeOf(ch);
      precheckPosTaimi();
      if (isPointsCh(ch)) loadPosTaimiStatus();
      nextTick(() => {
        const el = document.querySelector('.pos-pay-modal .ppay-focus');
        if (el) { try { el.focus(); el.select(); } catch (err) { /* 聚焦失败可忽略 */ } }
      });
    }
    // 关闭收款弹窗，正在收款（busy）时不打断
    function closePosPay() { if (!posPay.busy) resetPosPay(); }
    // 付款方式 key → 显示名：先认内置通道，再认后台自定义档案
    function channelLabel(key) {
      const c = CHANNELS.find((x) => x.key === key) || posPayChannels.value.find((x) => x.key === key);
      return (c && c.name) || key;
    }

    // ---------- 钱包类型（1.35.0）----------
    // 扫码收款时顾客用的是哪个钱包。两个来源：扫到付款码的瞬间按号段先猜（立即画对图标），
    // 通道返回 wayCode 后再纠正（最终以后端落库的为准）。只影响图标和统计分项，不影响金额。
    const WALLET_LABEL = { WECHAT: '微信', ALIPAY: '支付宝', UNIONPAY: '云闪付' };
    /** 钱包码归一：只认三种，其余空（脏值会把统计拆散） */
    function normWallet(raw) {
      const k = String(raw == null ? '' : raw).trim();
      if (!k) return '';
      const up = k.toUpperCase();
      if (WALLET_LABEL[up]) return up;
      if (k === '微信' || k === '微信支付') return 'WECHAT';
      if (k === '支付宝') return 'ALIPAY';
      if (k === '云闪付' || k === '银联' || k === '银联云闪付') return 'UNIONPAY';
      return '';
    }
    /** 钱包显示名（「微信」「支付宝」「云闪付」），认不出返回空串 */
    function walletLabel(raw) { return WALLET_LABEL[normWallet(raw)] || ''; }
    /**
     * 按付款码号段预判钱包：微信 10-15 开头、支付宝 25-30 开头、云闪付 62 开头。
     * 判错只影响图标，收款成功后一律用通道 wayCode 覆盖。
     */
    function guessWalletByCode(code) {
      const c = String(code == null ? '' : code).trim();
      if (!/^\d{12,32}$/.test(c)) return '';
      if (/^6[2-9]/.test(c)) return 'UNIONPAY';
      if (/^(25|26|27|28|29|30)/.test(c)) return 'ALIPAY';
      if (/^(10|11|12|13|14|15)/.test(c)) return 'WECHAT';
      return '';
    }
    /** 扫码通道才谈「钱包」：现金/储值/积分通道没有钱包维度（scan 标志见 05c 的 isScanChannel） */
    function isWalletChannel(key) { return isScanChannel(key); }
    // 等待框按这个 key 画 logo：'WECHAT' / 'ALIPAY' / 'UNIONPAY'，空串表示还没判出来（画通用扫码动画）
    const posPayWalletKey = computed(() => normWallet(posPay.wallet));
    // 付款方式 key → 颜色：按主题色明暗档派生（清单里没有的自定义通道给中间档），取不到才用中性灰
    function channelColor(key) {
      const c = CHANNELS.find((x) => x.key === key) || posPayChannels.value.find((x) => x.key === key);
      return c ? channelToneColor(c.key) : CHANNEL_FALLBACK;
    }
    /** 人民币应收 → 应收多少外币（按录入小数位，向上取整，保证折合不少于应收） */
    function fxToAmount(cny, fx) {
      const rate = Number(fx && fx.rate) || 0;
      if (!(rate > 0)) return 0;
      const d = Math.max(0, Number(fx.decimals ?? 2));
      const p = Math.pow(10, d);
      return Math.ceil((Number(cny || 0) / rate) * p - 1e-9) / p;
    }
    /** 外币实收 → 折合人民币（两位小数，与后端同口径） */
    function fxToCny(amount, fx) {
      const rate = Number(fx && fx.rate) || 0;
      const n = Number(amount || 0) * rate;
      return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
    }
    /** 外币收款的找零（人民币口径）：折合金额 - 本单还需收款 */
    function fxChangeCny(key) {
      const fx = posFxOf(key);
      if (!fx) return 0;
      const diff = fxToCny(posPay.fxReceived, fx) - Number(posPayDue.value || 0);
      return diff > 0 ? Math.round(diff * 100) / 100 : 0;
    }
    // 在收款弹窗里换付款方式：选现金时把实收默认填成应收
    function pickPosPayChannel(key) {
      posPay.channel = key;
      posPay.error = '';
      // 换付款方式就换钱包：从巨彩付切到现金，上一笔猜出来的「微信」不能留着
      posPay.wallet = '';
      if (key === 'cash') posPay.received = posPayDue.value;
      const fx = posFxOf(key);
      posPay.fxReceived = fx ? fxToAmount(posPayDue.value, fx) : 0;
      // 积分通道：切到当前选中的这一家（太米 / 鲸有米各有一套会话与账号）
      if (isPointsCh(key)) { posTaimi.ch = pointsCodeOf(key); loadPosTaimiStatus(); precheckPosTaimi(); }
      nextTick(() => {
        const el = document.querySelector('.pos-pay-modal .ppay-focus');
        if (el) { try { el.focus(); el.select(); } catch (err) { /* 聚焦失败可忽略 */ } }
      });
    }
    // 太米积分：按手机号查会员积分与可抵金额（服务端结算时会再实时复核一次）
    async function queryTaimiMember() {
      const phone = String(posPay.taimiPhone || '').trim();
      if (!/^1[3-9]\d{9}$/.test(phone)) { showToast('请输入 11 位手机号', 'error'); return; }
      posPay.taimiLoading = true; posPay.error = '';
      try {
        const m = await request('/taimi/member?phone=' + encodeURIComponent(phone) + '&ch=' + encodeURIComponent(pointsCodeOf(posPay.channel)));
        posPay.taimiMember = m;
        const avail = Number(m.yuanAvailable || 0);
        if (avail + 0.0001 < posPayDue.value) {
          // 不是错误：太米按整分抵，能抵多少抵多少，差额随后用现金/扫码补收
          posPay.notice = `可抵 ¥${money(avail)}（${m.points} 分，1 元 = ${m.ratio} 分），本单 ¥${money(posPayDue.value)}，差额需用现金或扫码补收`;
        } else {
          posPay.notice = '';
        }
      } catch (e) {
        posPay.taimiMember = null;
        posPay.error = e.message;
        // 会话过期：直接打开「米」登录弹窗，省得收银员翻后台
        if (/登录|失效|会话/.test(e.message || '')) { openTaimiLogin(); }
        showToast(e.message, 'error');
      } finally { posPay.taimiLoading = false; }
    }
