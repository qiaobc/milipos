/* ===== 拆分片段：14-receipt-print.js =====
   本段：收银台小票内容与打印、小票打印校准（本机保存）、打印模板可视化拖动设计
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 收银台小票：与后台「零售管理 → 小票模板」同步 ----------
    const POS_TICKET_PICK = 'pos_ticket_pick';
    const POS_TICKET_AUTO = 'pos_ticket_auto';
    const posTicketTpls = ref([]);
    const posTicketDefKey = ref('');
    const posTicketPick = ref(localStorage.getItem(POS_TICKET_PICK) || '');
    const posTicketAuto = ref(localStorage.getItem(POS_TICKET_AUTO) === '1');
    const posTicketLoaded = ref(false);
    /** 当前生效模板：收银台本机选的 → 本店默认 → 内置经典超市版 */
    const posTicketTpl = computed(() => {
      const list = posTicketTpls.value;
      if (!list.length) return null;
      const k = posTicketPick.value || posTicketDefKey.value;
      return list.find((t) => t.key === k) || list.find((t) => t.isDefault) || list[0];
    });
    const posTicketName = computed(() => (posTicketTpl.value ? posTicketTpl.value.name : '内置样式'));
    /** 门店信息（票面底部）+ 积分比例：随模板一起下发，出票直接用 */
    const posStore = reactive({ name: '', address: '', phone: '', hours: '', hotline: '', earnRate: 0 });
    async function loadPosTicketTpls() {
      if (posTicketLoaded.value) return;
      try {
        const r = await request('/pos/ticket-templates');
        posTicketTpls.value = (r && r.ticketTpls) || [];
        posTicketDefKey.value = (r && r.defaultKey) || '';
        // 二维码用途跟模板一起下发，收银台打票时按它决定二维码内容
        if (r && r.qr) {
          rtQrMode.value = r.qr.mode || 'ereceipt';
          rtQrReviewUrl.value = r.qr.reviewUrl || '';
        }
        if (r && r.store) {
          posStore.name = r.store.name || '';
          posStore.address = r.store.address || '';
          posStore.phone = r.store.phone || '';
          posStore.hours = r.store.hours || '';
          posStore.hotline = r.store.hotline || '';
          posStore.earnRate = Number(r.store.earnRate) || 0;
        }
        posTicketLoaded.value = true;
      } catch (e) { /* 后台不通时走纯文本兜底 */ }
    }
    // 选定门店要用的那张小票模板并记住
    function pickPosTicket(key) {
      posTicketPick.value = key || '';
      try { localStorage.setItem(POS_TICKET_PICK, posTicketPick.value); } catch (e) { /* 忽略 */ }
    }
    // 开关小票模板自动跟随总部并记住
    function setPosTicketAuto(v) {
      posTicketAuto.value = !!v;
      try { localStorage.setItem(POS_TICKET_AUTO, posTicketAuto.value ? '1' : '0'); } catch (e) { /* 忽略 */ }
    }
    /** 小票兜底样式：没拿到后台模板时也要能出票 */
    function posTicketFallbackText(d) {
      const cols = 32;
      const out = [rtCenter(d.shop, cols), rtCenter('销 售 小 票', cols), '-'.repeat(cols)];
      out.push(rtFill('单号', d.meta.no, cols));
      if (d.meta.time) out.push(rtFill('时间', d.meta.time, cols));
      if (d.meta.cashier) out.push(rtFill('收银员', d.meta.cashier, cols));
      out.push('-'.repeat(cols));
      (d.items || []).forEach((it) => out.push(rtFill(it.name, it.amount, cols)));
      out.push('-'.repeat(cols));
      out.push(rtFill('应收', d.payable, cols));
      out.push(rtFill('实收', d.received, cols));
      out.push(rtFill('找零', d.change, cols));
      out.push(rtFill('支付方式', d.method, cols));
      out.push('-'.repeat(cols), rtCenter('谢谢惠顾，欢迎再次光临', cols));
      return { text: out.join('\n'), paper: '58' };
    }
    /** 模板里有没有二维码区块（没有就不去要链接，省一次请求） */
    function rtTplHasQr(tpl) {
      return ((tpl && tpl.layout && tpl.layout.blocks) || []).some((b) => b.t === 'qr' && b.on);
    }
    /** 二维码转内联 dataURL：iframe 里等图片加载会掉码，先转好再打 */
    const posQrCache = new Map();
    function posQrDataUrl(text, px) {
      const key = px + '|' + text;
      if (posQrCache.has(key)) return Promise.resolve(posQrCache.get(key));
      return fetch('/api/public/qr.png?d=' + encodeURIComponent(text) + '&s=' + px, { credentials: 'same-origin' })
        .then((r) => { if (!r.ok) throw new Error('qr-fail'); return r.blob(); })
        .then((blob) => new Promise((res, rej) => {
          const fr = new FileReader();
          fr.onload = () => { posQrCache.set(key, fr.result); res(fr.result); };
          fr.onerror = rej;
          fr.readAsDataURL(blob);
        }));
    }
    /** 图片地址补成绝对地址（模板里存的是相对路径 img/xxx.png） */
    function posAbsUrl(u) {
      const s = String(u || '').trim();
      if (!s) return '';
      try { return new URL(s, window.location.href).href; } catch (e) { return s; }
    }
    /** 品牌 LOGO 转内联 dataURL：与二维码同理，打印时不必等图加载（拿不到就用绝对地址兜底） */
    const posLogoCache = new Map();
    function posLogoDataUrl(url) {
      const abs = posAbsUrl(url);
      if (!abs) return Promise.resolve('');
      if (posLogoCache.has(abs)) return Promise.resolve(posLogoCache.get(abs));
      return fetch(abs, { credentials: 'same-origin' })
        .then((r) => { if (!r.ok) throw new Error('logo-fail'); return r.blob(); })
        .then((blob) => new Promise((res, rej) => {
          const fr = new FileReader();
          fr.onload = () => { posLogoCache.set(abs, fr.result); res(fr.result); };
          fr.onerror = rej;
          fr.readAsDataURL(blob);
        }))
        .catch(() => abs);
    }
    /** 小票字号三档：占「可打印宽度」的比例（58mm 机按 46mm、80mm 机按 70mm 算，均已留 2mm 安全边） */
    const RT_FONT_RATIO = { sm: 0.8, md: 0.9, lg: 1 };
    /* ===== v1.13.1：小票打印校准（本机保存，不动服务器） =====
       现场两台小票机打出来一台字大居中、一台字小偏右，根因是打印机驱动里的纸张宽度不同：
       浏览器把 58mm 的页面按驱动纸张重排，字被整体缩放、内容被推到中间偏右。
       这里给三颗旋钮（字号 / 左边距 / 整体缩放），哪台机器偏了就在「打印测试小票」旁边调一次，
       调好存本机，之后每张小票都按这个走，两台就能打成一个样。 */
    const POS_PRINT_CAL_KEY = 'retail_pos_print_cal';
    const posPrintCal = reactive({ font: '', marginLeft: 2, scale: 100 });
    const posCalModal = ref(false);
    try {
      const _cal = JSON.parse(localStorage.getItem(POS_PRINT_CAL_KEY) || '{}');
      if (_cal && _cal.font) posPrintCal.font = String(_cal.font);
      if (_cal && _cal.marginLeft != null) posPrintCal.marginLeft = Number(_cal.marginLeft) || 0;
      if (_cal && _cal.scale) posPrintCal.scale = Number(_cal.scale) || 100;
    } catch (e) { /* 隐私模式下读不到就用默认 */ }
    // 保存小票打印校准（字号、左边距、缩放）到本机
    function savePosPrintCal() {
      localStorage.setItem(POS_PRINT_CAL_KEY, JSON.stringify({
        font: posPrintCal.font || '', marginLeft: Number(posPrintCal.marginLeft) || 0, scale: Number(posPrintCal.scale) || 100,
      }));
      showToast('打印校准已保存，本机以后都按这个出票');
    }
    // 恢复默认打印校准参数（字号、左边距、缩放）
    function resetPosPrintCal() {
      posPrintCal.font = ''; posPrintCal.marginLeft = 2; posPrintCal.scale = 100;
      savePosPrintCal();
    }
    /** 拼 58/80mm 打印页（打印用；页面里也能拿它做「出票效果」预览验证）
     *  ★ v1.12.4：字号按「纸宽能放几格」反算，不再写死 px
     *  ★ v1.12.6：可打印宽各留 2mm 安全边，实物票最右一列不再被切
     *  模板排版单位是「格」：ASCII 1 格、中文 2 格，一行 = cols 格（58mm→32、80mm→48）。
     *  设一格宽 u(mm)，则整行宽 = cols × u，中文字宽 = 字号 = 2u。
     *  u 由可打印宽度 × 字号比例 / cols 算出来（58mm 按 46mm 计）：
     *    58mm 小(0.80) → u=1.15mm，行宽 36.8mm，中文 2.3mm（默认，左右各约 10.6mm 白边）
     *    58mm 标准(0.90) → u=1.29mm，行宽 41.3mm，中文 2.6mm
     *    58mm 大(1.00) → u=1.44mm，行宽 46.0mm，中文 2.9mm
     *  原来写死 11.5px(≈3.04mm 中文) 等于「大」档还加了 1mm 内边距，纸上就是
     *  字大、右边被切。纸张高度按实际行数算，预览不再拖出一大截空白页。
     */
    // 把纯文本小票转成打印用 HTML，含纸宽、字号、二维码与 logo
    function buildPosTicketHtml(text, wide, qrImg, title, logoImg, font) {
      const cols = wide ? 48 : 32;
      const pw = wide ? 80 : 58;                    // 纸宽 mm
      // ★ v1.12.6：可打印宽再各留 2mm 安全边（58mm 机 48→46、80mm 机 72→70）。
      //   58mm 热敏机标称可打印 48mm，但纸在机内会左右漂 1~2mm，走满 48mm 时最右一列
      //   在实物票上就被切掉半个数字（见 202612241155430000002 那张实物票）。留 2mm 后
      //   58mm 小号 = 行宽 36.8mm、左右各约 10.6mm 白边，任何偏移都切不到内容。
      const printable = wide ? 70 : 46;             // 热敏机实际可打印宽 mm（已留安全边）
      // v1.13.1：本机校准优先于模板字号；整体缩放同步放大字号与行宽，左边距固定贴左侧，
      // 不再用 margin:auto 居中 —— 驱动纸张比页面宽时，居中会把字推到中间偏右。
      const calFont = String(posPrintCal.font || '').toLowerCase();
      const ratio = RT_FONT_RATIO[calFont] || RT_FONT_RATIO[String(font || '').toLowerCase()] || RT_FONT_RATIO.md;
      const sc = Math.min(130, Math.max(80, Number(posPrintCal.scale) || 100)) / 100;
      const ml = Math.min(12, Math.max(0, Number(posPrintCal.marginLeft) || 0));
      const u = Math.round(printable * ratio / cols * sc * 1000) / 1000; // 一格宽 mm
      const cw = Math.round(u * 2 * 1000) / 1000;   // 中文字宽 = 字号 mm
      const lh = Math.round(u * 2.6 * 100) / 100;   // 行高 mm
      const lineW = Math.round(cols * u * 100) / 100;
      const qrMm = wide ? 40 : 32;
      let body = printEsc(text);
      // 品牌 LOGO 单独成块：图塞在 <pre> 文本流里会被行盒折断，必须跳出 pre（同二维码处理）
      body = body.replace(/@@LOGO:([^@]*)@@/g, (m, src) => {
        const u2 = String(logoImg || posAbsUrl(src)).trim();
        if (!u2) return '';
        return '</pre><div class="logowrap"><img class="limg" src="' + printEsc(u2) + '" alt="品牌标志"></div><pre>';
      });
      // 二维码单独成块：块级图片塞在 <pre> 文本流里会被行盒折断（出来就是缺行、花的），必须跳出 pre
      if (qrImg) {
        body = body.replace('@@QIMG@@',
          '</pre><div class="qrwrap"><img class="qimg" src="' + qrImg + '" alt="二维码"></div><pre>');
      } else {
        body = body.replace('@@QIMG@@', '');
      }
      // 纸张高度：实际行数 × 行高 + 内边距 + 走纸余量（二维码/LOGO 单独加高）
      const nLine = String(text == null ? '' : text).split('\n').length;
      let hMm = nLine * lh + 8;
      if (qrImg) hMm += qrMm + 4;
      if (logoImg) hMm += 20;
      hMm = Math.max(40, Math.ceil(hMm));
      return '<!doctype html><html><head><meta charset="utf-8"><title>' + printEsc(title || '销售小票') + '</title>'
        + '<style>@page{size:' + pw + 'mm ' + hMm + 'mm;margin:0}'
        + 'html,body{margin:0;padding:0;background:#fff}'
        + 'pre{margin:0 0 0 ' + ml + 'mm;padding:1.5mm 0 2mm;width:' + lineW + 'mm;white-space:pre;'
        + 'font-family:NSimSun,新宋体,SimSun,Consolas,"Courier New",monospace;'
        + 'font-size:' + cw + 'mm;line-height:' + lh + 'mm;color:#000;letter-spacing:0;'
        + '-webkit-text-size-adjust:none;text-size-adjust:none}'
        + '.qrwrap{margin:1.2mm 0 0 ' + ml + 'mm;padding:0;text-align:left;width:' + lineW + 'mm}'
        + 'img.qimg{display:inline-block;vertical-align:top;width:' + qrMm + 'mm;height:' + qrMm + 'mm;'
        + 'image-rendering:pixelated;image-rendering:crisp-edges}'
        + '.logowrap{margin:1mm 0 0 ' + ml + 'mm;padding:0;text-align:left;width:' + lineW + 'mm}'
        + 'img.limg{display:inline-block;max-width:' + Math.min(lineW, wide ? 46 : 40) + 'mm;height:auto}'
        + '</style></head><body><pre>' + body + '</pre></body></html>';
    }
    /** 只生成出票 HTML（不打印），出票与预览共用 */
    async function renderPosTicketHtml(data) {
      const d = data || (lastOrder.value && lastOrder.value.ticket);
      if (!d) return '';
      const tpl = posTicketTpl.value;
      const wideTpl = !!(tpl && String(tpl.paper) === '80');
      // 评价系统模式：模板里有二维码区块就贴真二维码图，字符块只在后台预览里示意
      let qrImg = '';
      if (tpl && rtQrMode.value === 'review' && rtTplHasQr(tpl)) {
        try {
          let url = d.qrUrl;
          if (!url && d.meta && d.meta.no) {
            const r = await request('/pos/review-url?no=' + encodeURIComponent(d.meta.no));
            url = r && r.url;
            if (url) d.qrUrl = url;
          }
          if (url) qrImg = await posQrDataUrl(url, wideTpl ? 720 : 560);
        } catch (e) { /* 拿不到二维码就退回字符块，不能因此打不出票 */ }
      }
      const built = tpl
        ? { text: rtRenderTpl({ paper: tpl.paper, blocks: (tpl.layout && tpl.layout.blocks) || [] }, d, { qrImg: !!qrImg }), paper: tpl.paper }
        : posTicketFallbackText(d);
      // 票头品牌图：同样先转 dataURL，别让打印等图
      let logoImg = '';
      const logoBlk = ((tpl && tpl.layout && tpl.layout.blocks) || []).find((b) => b.t === 'logo' && b.on && String(b.src || '').trim());
      if (logoBlk) logoImg = await posLogoDataUrl(logoBlk.src);
      const wide = String(built.paper) === '80';
      const font = (tpl && tpl.layout && tpl.layout.font) || 'md';
      return buildPosTicketHtml(built.text, wide, qrImg, '销售小票 ' + d.meta.no, logoImg, font);
    }
    /** 出票：等宽文本 + 58/80mm 页面，走隐藏 iframe 直接调打印（不会被浏览器拦弹窗） */
    async function printPosTicket(data) {
      const d = data || (lastOrder.value && lastOrder.value.ticket);
      if (!d) { showToast('没有可打印的单据', 'error'); return; }
      const head = await renderPosTicketHtml(d);
      if (!head) { showToast('没有可打印的单据', 'error'); return; }
      const pw = /@page\{size:(\d+)mm/.exec(head) ? Number(/@page\{size:(\d+)mm/.exec(head)[1]) : 58;
      printPosHtml(head, pw);
    }
    /** 把拼好的出票 HTML 丢进隐藏 iframe 打印（出票与校准样票共用） */
    function printPosHtml(head, pw) {
      let fr = document.getElementById('pos-ticket-frame');
      if (!fr) {
        fr = document.createElement('iframe');
        fr.id = 'pos-ticket-frame';
        fr.setAttribute('aria-hidden', 'true');
        fr.style.cssText = 'position:fixed;left:-9999px;top:0;width:' + pw + 'mm;height:10mm;border:0;';
        document.body.appendChild(fr);
      }
      fr.style.width = pw + 'mm';
      fr.onload = () => {
        setTimeout(() => {
          // 按真实内容高度校正纸张高度：预览/出纸不再多出一大截空白
          try {
            const doc = fr.contentDocument;
            const mm = 96 / 25.4;
            // v1.13.1：出纸前按实际字体量一次宽度。最宽行超出可打印宽时，
            // 先横向压一点（字不变矮，避免整张票字被缩小），压到底还超才缩字号。
            const pre = doc.querySelector('pre');
            if (pre) {
              const applyFit = () => {
                const k = Math.min(1, pre.clientWidth / Math.max(1, pre.scrollWidth));
                const kk = Math.max(0.8, k);
                pre.style.transformOrigin = '0 0';
                pre.style.transform = kk < 0.999 ? 'scaleX(' + kk.toFixed(4) + ')' : '';
                return k;
              };
              let k = applyFit();
              let fs = parseFloat(doc.defaultView.getComputedStyle(pre).fontSize) || 0;
              let guard = 0;
              while (k < 0.8 && fs > 5 && guard < 60) {
                fs *= 0.97;
                pre.style.fontSize = fs.toFixed(3) + 'px';
                k = applyFit();
                guard++;
              }
            }
            const h = Math.ceil((doc.documentElement.scrollHeight || doc.body.scrollHeight || 0) / mm) + 5;
            const sheet = doc.styleSheets && doc.styleSheets[0];
            if (h > 30 && sheet && sheet.cssRules) {
              for (let i = sheet.cssRules.length - 1; i >= 0; i--) {
                if (sheet.cssRules[i].type === 6) sheet.deleteRule(i); // 6 = CSSRule.PAGE_RULE
              }
              sheet.insertRule('@page{size:' + pw + 'mm ' + h + 'mm;margin:0}', sheet.cssRules.length);
            }
          } catch (e) { /* 量不到就沿用 HTML 里按行数估算的高度 */ }
          try { fr.contentWindow.focus(); fr.contentWindow.print(); }
          catch (e) { showToast('调用打印失败：' + (e.message || e), 'error'); }
        }, 150);
      };
      fr.srcdoc = head;
    }
    /** 打印校准样票：同一套出票引擎，打出来能直接看出字号、左边距、右侧有没有被切 */
    function printCalTicket() {
      const wide = !!(posTicketTpl.value && String(posTicketTpl.value.paper) === '80');
      const cols = wide ? 48 : 32;
      const unit = '1234567890';
      const full = unit.repeat(Math.ceil(cols / 10)).slice(0, cols);
      const half = '-'.repeat(cols).replace(/(.{10})/g, '$1+').slice(0, cols);
      const cn = '中文宽度十格测试·中文宽度十格测试'.slice(0, Math.floor(cols / 2));
      const d = new Date();
      const p2 = (n) => String(n).padStart(2, '0');
      const ts = d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' +
        p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds());
      const fontName = { sm: '小', md: '标准', lg: '大' }[String(posPrintCal.font || '').toLowerCase()] || '跟随模板';
      const lines = [
        '打印校准样票',
        ts,
        '纸宽' + (wide ? '80' : '58') + 'mm  字号' + fontName + '  左边距' + (Number(posPrintCal.marginLeft) || 0) + 'mm  缩放' + (Number(posPrintCal.scale) || 100) + '%',
        half,
        full,
        full,
        cn,
        '品名            数量      金额',
        '小白菜 1kg        1       8.01',
        '有机小油菜 500g   2      16.02',
        half,
        '上面两条满行数字，右边最后一个数字',
        '完整才算正常；缺字就调小字号或缩放',
      ];
      const html = buildPosTicketHtml(lines.join('\n'), wide, '', '打印校准样票', '', posPrintCal.font || 'md');
      printPosHtml(html, wide ? 80 : 58);
    }
    /** 组装一张可打印的小票数据（结账成功时留一份，上一单区域随时可补打） */
    function buildPosTicket(o) {
      const str = (v) => String(v == null ? '' : v);
      const mm = (v) => Math.round(Number(v || 0) * 100) / 100;
      const two = (v) => mm(v).toFixed(2);
      // 小票抬头是商户自己的名字：优先当前门店名，其次客户填的商户名，最后才落到品牌名
      const store = (userInfo.storeName && userInfo.storeName !== '总部')
        ? userInfo.storeName
        : (merchantName.value || BRAND_NAME);
      const mem = o.member || posMember.value;
      let memberText = '';
      if (mem) {
        const ph = str(mem.phone || mem.mobile || '');
        const mp = ph.length >= 7 ? ph.slice(0, 3) + '****' + ph.slice(-4) : ph;
        memberText = mp || str(mem.cardNo || mem.code || '');
      }
      const ticket = {
        shop: store,
        meta: {
          no: str(o.orderNo),
          time: o.time,
          cashier: str(userInfo.realName || userInfo.username || ''),
          device: str(localStorage.getItem('pos_device_no') || '01'),
          member: memberText,
        },
        items: (o.items || []).map((it) => ({
          name: str(it.name), barcode: str(it.barcode),
          price: two(it.price), qty: str(it.qty), amount: two(it.amount),
          // 零售价（原价）：没有就取成交价；赠品/兑奖行由 tag 表示，不印 0.00 原价
          origPrice: it.origPrice != null && Number(it.origPrice) > 0 ? two(it.origPrice) : two(it.price),
          qtyText: str(it.qty) + str(it.unit || ''),
          tag: it.gift ? '赠' : (it.prize ? '兑' : ''),
        })),
        payable: two(o.payable),
        received: two(o.received),
        change: two(o.change),
        method: str(o.method),
        parts: (o.parts || []).slice(),
        // 品牌小票用到的汇总项：件数 = 各行数量之和，订单总价 = 优惠前合计，订单优惠 = 总价 - 应收
        count: (o.items || []).reduce((s, it) => s + Number(it.qty || 0), 0).toFixed(2),
        orderTotal: two(o.subtotal != null ? o.subtotal : o.payable),
        orderDiscount: two(Math.max(0, Number(o.subtotal != null ? o.subtotal : o.payable) - Number(o.payable || 0))),
        // 会员：手机号打码；本次积分按门店积分比例（默认 1 元 1 分）估算，会员总积分取会员档案
        memberPhone: memberText,
        pointEarn: (o.member && posStore.earnRate > 0)
          ? String(Math.floor(Number(o.payable || 0) * posStore.earnRate)) : '',
        memberPoints: mem && mem.points != null ? str(mem.points) : '',
        // 门店信息（票面底部）：地址电话取门店档案，营业时间与服务热线取门店设置
        store: {
          address: posStore.address, phone: posStore.phone,
          hours: posStore.hours, hotline: posStore.hotline,
        },
      };
      return ticket;
    }

    // 打印模板编辑页状态
    const ptType = ref('receipt');
    const ptList = ref([]);
    const ptLoading = ref(false);
    const ptForm = reactive({
      id: null, code: 'receipt', name: '', title: '', content: '', shared: false,
      config: Object.assign({}, PRINT_DEFAULT_CONFIG, { columns: PRINT_DEFAULT_CONFIG.columns.slice(), signatures: PRINT_DEFAULT_CONFIG.signatures.slice() }),
    });
    const ptContentRef = ref(null);
    const printFieldDefs = PRINT_FIELDS;
    // 明细可打印列 = 系统固定列 + 商品档案里勾了「打印带出」的自定义字段（key 前缀 cf_）
    const printColumnDefs = computed(() => printColDefsAll());
    const printSignDefs = PRINT_SIGNS;
    const printFontDefs = PRINT_FONTS;

    // ---------- 打印模板：可视化拖动设计（字段块顺序 / 显隐 / 宽度 / 字号） ----------
    const ptSelUid = ref('');
    const ptDragUid = ref('');
    const ptPaperCols = computed(() => (ptForm.config.paper === 'A5' ? 2 : (ptForm.config.paper === '80mm' ? 1 : 3)));
    const ptPaperWidth = computed(() => (ptForm.config.paper === 'A5' ? 470 : (ptForm.config.paper === '80mm' ? 268 : 620)));
    const ptHeaderBlocks = computed(() => (Array.isArray(ptForm.config.header) ? ptForm.config.header : []));
    const ptVisibleBlocks = computed(() => ptHeaderBlocks.value.filter((b) => b.show !== false));
    const ptHiddenBlocks = computed(() => ptHeaderBlocks.value.filter((b) => b.show === false));
    const ptSelBlock = computed(() => ptHeaderBlocks.value.find((b) => b.uid === ptSelUid.value) || null);
    const ptPreviewCols = computed(() => {
      const keys = (ptForm.config.columns && ptForm.config.columns.length) ? ptForm.config.columns : PRINT_DEFAULT_CONFIG.columns;
      const colsAll = printColDefsAll();
      return keys.map((k) => colsAll.filter((c) => c.key === k)[0]).filter(Boolean).slice(0, 8);
    });
    const ptPreviewSigns = computed(() => (ptForm.config.signatures || [])
      .map((k) => (PRINT_SIGNS.find((s) => s.key === k) || {}).label).filter(Boolean));
    /** 预览/画布共用的示例数据 */
    function ptSampleData() {
      return {
        storeName: '临沂兰山店', storeCode: '002',
        receiptNo: 'RK202612150000012345', returnNo: 'TH202612150000012345',
        receiveDate: '2026-12-15', orderNo: 'PO20261215000001', relatedNo: '',
        warehouseName: '兰山店门店仓', supplierName: '潍坊汇丰果蔬有限公司', supplierCode: 'SUP089',
        supplierPhone: '13529942129', supplierAddress: '济宁市兰山区工业园68号',
        buyer: '张三', validityNo: '', grossWeight: 120, tareWeight: 20, netWeight: 100,
        operatorCode: 'admin', operatorName: '系统管理员',
        auditByCode: '1001', auditBy: '李店长', auditAt: '2026-12-15 16:20:00',
        printCount: 1, statusText: '已审核', totalQty: '25', totalAmount: '380.00',
        purchaseFee: '30.00', payable: '410.00', feeShareModeText: '按金额分摊',
        remark: '', status: 2,
        items: [
          { sku: 'SK200013', barcode: '00013', productName: '基地直供小白菜 2.5kg', spec: '2.5kg', unitName: '千克',
            packageName: '箱', qty: 10, packageFactor: 1, price: 15.45, amount: 154.5, feeAmount: 12,
            costPrice: 16.65, retailPrice: 21.8, memberPrice: 19.8, specialPrice: 0, taxRate: 9, untaxed: 141.74,
            productionDate: '2026-12-10', expireDate: '2026-12-25', batchNo: 'B20261210' },
          { sku: 'SK200014', barcode: '00014', productName: '精品小白菜 500g', spec: '500g', unitName: '份',
            packageName: '提', qty: 15, packageFactor: 1, price: 15.03, amount: 225.5, feeAmount: 18,
            costPrice: 16.23, retailPrice: 12.8, memberPrice: 11.8, specialPrice: 0, taxRate: 9, untaxed: 206.88,
            productionDate: '2026-12-11', expireDate: '2026-12-26', batchNo: 'B20261211' },
        ],
      };
    }
    // 用示例数据渲染一个表头块的预览
    function ptBlockPreview(b) { return ptBlockValue(b, ptSampleData()); }
    // 往表头加字段块（支持一次加多个 key）
    function ptAddField(key) {
      const keys = Array.isArray(key) ? key : [key];
      const b = ptNewBlock({ keys, label: ptFieldLabel(keys[0]) });
      ptForm.config.header.push(b);
      ptSelUid.value = b.uid;
    }
    // 往表头加一个自定义文字块
    function ptAddText() {
      const b = ptNewBlock({ label: '', text: '自定义文字', keys: [] });
      ptForm.config.header.push(b);
      ptSelUid.value = b.uid;
    }
    // 显示/隐藏一个表头块；隐藏后取消选中
    function ptToggleBlock(b) {
      b.show = (b.show === false);
      if (b.show === false && ptSelUid.value === b.uid) ptSelUid.value = '';
    }
    // 表头块全部显示
    function ptShowAll() { ptHeaderBlocks.value.forEach((b) => { b.show = true; }); }
    // 表头块全部隐藏
    function ptHideAll() {
      ptHeaderBlocks.value.forEach((b) => { b.show = false; });
      ptSelUid.value = '';
    }
    // 选中一个表头块（右侧属性面板跟着它）
    function ptSelect(b) { ptSelUid.value = b.uid; }
    // 删掉选中的表头块
    function ptRemoveBlock() {
      const b = ptSelBlock.value;
      if (!b) return;
      const i = ptHeaderBlocks.value.findIndex((x) => x.uid === b.uid);
      if (i >= 0) ptForm.config.header.splice(i, 1);
      ptSelUid.value = '';
    }
    /** 选中块上移/下移（拖不动时用按钮兜底） */
    function ptMoveBlock(dir) {
      const b = ptSelBlock.value;
      if (!b) return;
      const list = ptForm.config.header;
      const i = list.findIndex((x) => x.uid === b.uid);
      const j = i + (dir < 0 ? -1 : 1);
      if (i < 0 || j < 0 || j >= list.length) return;
      const [mv] = list.splice(i, 1);
      list.splice(j, 0, mv);
    }
    // 设置选中块的宽度占比
    function ptSetSpan(n) { if (ptSelBlock.value) ptSelBlock.value.span = Number(n) || 1; }
    // 设置选中块的对齐方式
    function ptSetAlign(a) { if (ptSelBlock.value) ptSelBlock.value.align = a; }
    // 开始拖拽已有的块
    function ptDragStart(b) { ptDragUid.value = b.uid; }
    // 从字段库里拖一个新字段（记录来源标记）
    function ptLibDragStart(key) { ptDragUid.value = 'lib:' + key; }
    // 指针拖拽排序：按住字段块上下移动即可实时换位（不依赖浏览器原生 drag，触屏/远程桌面也稳）
    let ptDragCtx = null;
    function ptPointerDown(b, ev) {
      if (ev && ev.target && ev.target.closest && ev.target.closest('.pt-ds-hide')) return;
      if (ev && ev.button !== undefined && ev.button !== 0) return;
      if (ev && ev.preventDefault) ev.preventDefault();
      ptSelUid.value = b.uid;
      ptDragCtx = { uid: b.uid, y: ev.clientY, dragging: false };
      window.addEventListener('mousemove', ptPointerMove);
      window.addEventListener('mouseup', ptPointerUp, { once: true });
    }
    // 拖拽移动中：超过 4px 才算拖动，实时换位
    function ptPointerMove(ev) {
      if (!ptDragCtx) return;
      if (!ptDragCtx.dragging && Math.abs(ev.clientY - ptDragCtx.y) < 4) return;
      if (!ptDragCtx.dragging) {
        ptDragCtx.dragging = true;
        document.body.classList.add('pt-dragging');
      }
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const blk = el && el.closest ? el.closest('.pt-ds-blk') : null;
      if (!blk) return;
      const uid = blk.getAttribute('data-uid');
      if (!uid || uid === ptDragCtx.uid) return;
      const list = ptForm.config.header;
      const fi = list.findIndex((x) => x.uid === ptDragCtx.uid);
      const ti = list.findIndex((x) => x.uid === uid);
      if (fi < 0 || ti < 0) return;
      const [mv] = list.splice(fi, 1);
      list.splice(ti, 0, mv);
    }
    // 拖拽结束：清掉拖拽状态与全局监听
    function ptPointerUp() {
      ptDragCtx = null;
      document.body.classList.remove('pt-dragging');
      window.removeEventListener('mousemove', ptPointerMove);
    }
    // 把拖拽的块放到目标块的位置上
    function ptDropOn(b) {
      const from = ptDragUid.value;
      if (!from) return;
      const list = ptForm.config.header;
      if (from.indexOf('lib:') === 0) {
        const key = from.slice(4);
        const nb = ptNewBlock({ keys: [key], label: ptFieldLabel(key) });
        const ti = list.findIndex((x) => x.uid === b.uid);
        list.splice(ti < 0 ? list.length : ti, 0, nb);
        ptSelUid.value = nb.uid;
        ptDragUid.value = '';
        return;
      }
      if (from === b.uid) { ptDragUid.value = ''; return; }
      const fi = list.findIndex((x) => x.uid === from);
      const ti = list.findIndex((x) => x.uid === b.uid);
      if (fi < 0 || ti < 0) { ptDragUid.value = ''; return; }
      const [mv] = list.splice(fi, 1);
      list.splice(ti, 0, mv);
      ptDragUid.value = '';
    }
    // 把拖拽的块放到表头末尾
    function ptDropToEnd() {
      const from = ptDragUid.value;
      if (!from) return;
      const list = ptForm.config.header;
      if (from.indexOf('lib:') === 0) {
        const key = from.slice(4);
        const nb = ptNewBlock({ keys: [key], label: ptFieldLabel(key) });
        list.push(nb);
        ptSelUid.value = nb.uid;
        ptDragUid.value = '';
        return;
      }
      const fi = list.findIndex((x) => x.uid === from);
      if (fi < 0) { ptDragUid.value = ''; return; }
      const [mv] = list.splice(fi, 1);
      list.push(mv);
      ptDragUid.value = '';
    }

    // 把打印模板表单复位成某类单据的空白模板
    function ptResetForm(code) {
      const c = code || ptType.value;
      ptForm.id = null; ptForm.code = c; ptForm.shared = false;
      ptForm.name = (PRINT_DOC_TYPES.find((t) => t.code === c) || {}).name + ' 自定义模板';
      ptForm.title = c === 'return' ? '采 购 退 货 单' : '采 购 入 库 单';
      ptForm.content = '';
      ptForm.config = Object.assign({}, PRINT_DEFAULT_CONFIG, {
        columns: PRINT_DEFAULT_CONFIG.columns.slice(),
        signatures: PRINT_DEFAULT_CONFIG.signatures.slice(),
        header: ptDefaultHeader(c),
      });
      ptSelUid.value = '';
    }
    // 取当前单据类型的打印模板列表
    async function loadPrintTemplates() {
      ptLoading.value = true;
      // 商品自定义字段里勾了「打印带出」的要出现在列勾选里，先把定义拉好（失败不阻塞）
      loadCustomFieldDefs();
      try {
        const rows = await request('/print-templates?code=' + ptType.value);
        ptList.value = rows || [];
        if (ptList.value.length) {
          await openPrintTemplate(ptList.value[0].id);
        } else {
          ptResetForm(ptType.value);
        }
      } catch (e) { showToast(e.message, 'error'); }
      finally { ptLoading.value = false; }
    }
    // 打开某个打印模板；共享模板按副本编辑，不覆盖原模板
    async function openPrintTemplate(id) {
      try {
        const d = await request('/print-templates/' + id);
        ptForm.id = d.shared ? null : d.id;
        ptForm.code = d.code; ptForm.shared = !!d.shared;
        ptForm.name = d.shared ? d.name + '（副本）' : d.name;
        ptForm.title = d.title || '';
        ptForm.content = d.content || '';
        const cfg = Object.assign({}, PRINT_DEFAULT_CONFIG, d.config || {});
        cfg.columns = (cfg.columns && cfg.columns.length) ? cfg.columns.slice() : PRINT_DEFAULT_CONFIG.columns.slice();
        cfg.signatures = (cfg.signatures && cfg.signatures.length) ? cfg.signatures.slice() : PRINT_DEFAULT_CONFIG.signatures.slice();
        // 老模板没有 header（只有贴的 HTML），这里自动迁移成可拖动的字段块
        cfg.header = (Array.isArray(cfg.header) && cfg.header.length)
          ? cfg.header.map((b) => ptNewBlock(Object.assign({}, b, { uid: b.uid || ptUid() })))
          : ptHeaderFromContent(d.content || '', d.code || ptForm.code);
        ptForm.config = cfg;
        ptSelUid.value = '';
        if (d.shared) showToast('这是通用模板，保存后会生成本门店副本');
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 新建空白打印模板
    function newPrintTemplate() {
      ptResetForm(ptType.value);
      showToast('已新建空白模板，保存后生效');
    }
    // 把当前模板恢复成系统默认样式（保存后才生效）
    function resetPrintTemplate() {
      ptResetForm(ptForm.code || ptType.value);
      showToast('已恢复系统默认样式，保存后生效');
    }
    // 把字段占位符插到小票模板光标处
    function ptInsertField(key) {
      const el = ptContentRef.value;
      const token = '{{' + key + '}}';
      if (!el) { ptForm.content = (ptForm.content || '') + token; return; }
      const s = el.selectionStart ?? (ptForm.content || '').length;
      const e = el.selectionEnd ?? s;
      const cur = ptForm.content || '';
      ptForm.content = cur.slice(0, s) + token + cur.slice(e);
      requestAnimationFrame(() => {
        el.focus();
        el.selectionStart = el.selectionEnd = s + token.length;
      });
    }
    // 保存打印模板：设计器的块同时生成等价 HTML，兼容旧客户端
    async function savePrintTemplate() {
      if (!ptForm.name) { showToast('请填写模板名称', 'error'); return; }
      // 设计器里的字段块是唯一数据源，保存时同步生成等价 HTML（兼容旧客户端/导出）
      ptForm.content = ptHeaderToContent(ptForm.config.header);
      const body = {
        code: ptForm.code, name: ptForm.name, title: ptForm.title,
        content: ptForm.content, config: ptForm.config,
        isDefault: true,
      };
      try {
        if (ptForm.id) {
          await request('/print-templates/' + ptForm.id, { method: 'PUT', body: JSON.stringify(body) });
          showToast('模板已保存');
        } else {
          const r = await request('/print-templates', { method: 'POST', body: JSON.stringify(body) });
          ptForm.id = r.id; ptForm.shared = false;
          showToast('模板已创建并设为默认');
        }
        await loadPrintTemplates();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 把当前模板设为该单据类型的默认打印样式
    async function setDefaultPrintTemplate() {
      if (!ptForm.id) { showToast('请先保存模板', 'error'); return; }
      try {
        await request('/print-templates/' + ptForm.id + '/default', { method: 'POST' });
        showToast('已设为默认模板');
        await loadPrintTemplates();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除打印模板（删后回到系统默认样式）
    async function delPrintTemplate() {
      if (!ptForm.id) return;
      if (!await uiConfirm('确定删除模板「' + ptForm.name + '」吗？删除后打印回到系统默认样式')) return;
      try {
        await request('/print-templates/' + ptForm.id, { method: 'DELETE' });
        showToast('模板已删除');
        await loadPrintTemplates();
      } catch (e) { showToast(e.message, 'error'); }
    }
    /** 用示例数据渲染预览（iframe srcdoc） */
    const ptPreviewHtml = computed(() => {
      const html = renderPrintTemplate({ title: ptForm.title, content: ptForm.content, config: ptForm.config }, ptForm.code, ptSampleData());
      return '<!DOCTYPE html><html><head><meta charset="utf-8">' +
        '<link rel="stylesheet" href="/vendor/style.css">' +
        '<style>body{margin:0;padding:10px;background:#fff} .print-sheet{width:auto;max-width:none;margin:0}</style>' +
        '</head><body><div class="print-sheet">' + html + '</div></body></html>';
    });

