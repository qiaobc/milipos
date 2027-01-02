/* ===== 拆分片段：13-review-staff.js =====
   本段：顾客评价汇总与回复、兑奖台账、员工扣款
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 顾客评价（扫码评价汇总，差评可回复/隐藏） ----------
    const rrLoading = ref(false);
    const rrList = ref([]);
    const rrTotal = ref(0);
    const rrPage = ref(1);
    const rrSize = ref(20);
    const rrFilter = reactive({ score: '', status: '', kw: '', from: '', to: '' });
    const rrStats = ref({ total: 0, avg: 0, goodRate: 0, bad: 0, dist: [] });
    const rrReplyShow = ref(false);
    const rrReplyRow = ref(null);
    const rrReplyText = ref('');
    // 评分转星星（0~5 星，空心补齐）
    function rrStars(n) {
      const s = Math.max(0, Math.min(5, Number(n) || 0));
      return '★'.repeat(s) + '☆'.repeat(5 - s);
    }
    /** 星级分布条：按最多的一档做 100%，没有数据时全空 */
    function rrDistPct(c) {
      const dist = (rrStats.value && rrStats.value.dist) || [];
      const max = dist.reduce((m, x) => Math.max(m, Number(x.count) || 0), 0);
      return max > 0 ? Math.round((Number(c) || 0) / max * 100) : 0;
    }
    // 分页取小票评价（按分数、状态、关键词、日期筛）
    async function loadReceiptReviews(page) {
      rrLoading.value = true;
      try {
        const q = new URLSearchParams();
        q.set('page', String(page || 1));
        q.set('size', String(rrSize.value));
        if (rrFilter.score) q.set('score', rrFilter.score);
        if (rrFilter.status !== '') q.set('status', rrFilter.status);
        if (rrFilter.kw) q.set('kw', rrFilter.kw);
        if (rrFilter.from) q.set('from', rrFilter.from);
        if (rrFilter.to) q.set('to', rrFilter.to);
        const r = await request('/receipt-reviews?' + q.toString());
        rrList.value = (r && r.list) || [];
        rrTotal.value = Number((r && r.total) || 0);
        rrStats.value = (r && r.stats) || { total: 0, avg: 0, goodRate: 0, bad: 0, dist: [] };
        rrPage.value = Number(page) || 1;
      } catch (e) { showToast(e.message, 'error'); }
      finally { rrLoading.value = false; }
    }
    // 重置评价筛选并回到第 1 页
    function rrResetFilter() {
      rrFilter.score = ''; rrFilter.status = ''; rrFilter.kw = ''; rrFilter.from = ''; rrFilter.to = '';
      loadReceiptReviews(1);
    }
    // 打开评价回复框，带出已有回复
    function rrOpenReply(row) {
      rrReplyRow.value = row;
      rrReplyText.value = row.reply || '';
      rrReplyShow.value = true;
    }
    // 保存评价回复
    async function rrSaveReply() {
      const row = rrReplyRow.value;
      if (!row) return;
      try {
        await request('/receipt-reviews/' + row.id + '/reply', {
          method: 'PUT', body: JSON.stringify({ reply: rrReplyText.value }),
        });
        showToast('回复已保存');
        rrReplyShow.value = false;
        loadReceiptReviews(rrPage.value);
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 显示/隐藏某条评价（隐藏后顾客端不再展示）
    async function rrToggleStatus(row) {
      try {
        await request('/receipt-reviews/' + row.id + '/status', {
          method: 'PUT', body: JSON.stringify({ status: row.status ? 0 : 1 }),
        });
        showToast(row.status ? '已隐藏，不再计入评分统计' : '已恢复显示');
        loadReceiptReviews(rrPage.value);
      } catch (e) { showToast(e.message, 'error'); }
    }

    // ---------- 兑奖台账（P1：兑奖出库流水，瓶盖按 1:1 记数） ----------
    const prList = ref([]);
    const prTotal = ref(0);
    const prPage = ref(1);
    const prSize = ref(20);
    const prLoading = ref(false);
    const prFilter = reactive({ from: '', to: '', kw: '', capStatus: '' });
    const prSummary = ref({ cnt: 0, qty: 0, amount: 0, capPending: 0, capSettled: 0, byProduct: [], bySupplier: [] });
    // 拼中奖记录查询串（分页、筛选一起带上）
    function prQuery(page) {
      const q = new URLSearchParams();
      q.set('page', String(page || 1));
      q.set('pageSize', String(prSize.value));
      if (prFilter.from) q.set('from', prFilter.from);
      if (prFilter.to) q.set('to', prFilter.to);
      if (prFilter.kw) q.set('keyword', prFilter.kw);
      if (prFilter.capStatus) q.set('capStatus', prFilter.capStatus);
      return q;
    }
    // 分页取抽奖中奖记录
    async function loadPrizeRecords(page) {
      prLoading.value = true;
      try {
        const r = await request('/prize/records?' + prQuery(page).toString());
        prList.value = (r && r.rows) || [];
        prTotal.value = Number((r && r.total) || 0);
        prPage.value = Number(page) || 1;
      } catch (e) { showToast(e.message, 'error'); }
      finally { prLoading.value = false; }
    }
    // 取中奖汇总（按当前筛选的日期区间）
    async function loadPrizeSummary() {
      try {
        const q = new URLSearchParams();
        if (prFilter.from) q.set('from', prFilter.from);
        if (prFilter.to) q.set('to', prFilter.to);
        const r = await request('/prize/summary?' + q.toString());
        prSummary.value = r || prSummary.value;
      } catch (e) { /* 汇总失败不打断列表 */ }
    }
    // 重置奖品发放记录筛选并重查
    function prResetFilter() {
      prFilter.from = ''; prFilter.to = ''; prFilter.kw = ''; prFilter.capStatus = '';
      loadPrizeRecords(1); loadPrizeSummary();
    }
    // 中奖记录按条件查询：列表与汇总一起刷
    function prSearch() { loadPrizeRecords(1); loadPrizeSummary(); }

    // ---------- 员工扣款（P1：瓶盖差额折款挂收银员，扣到钱才算结案） ----------
    const sdList = ref([]);
    const sdTotal = ref(0);
    const sdPage = ref(1);
    const sdSize = ref(20);
    const sdLoading = ref(false);
    const sdFilter = reactive({ status: '1', from: '', to: '' });
    const sdStats = ref({ total: 0, pendingAmount: 0, settledAmount: 0 });
    // 分页取员工扣款记录（瓶盖差额折款挂收银员）
    async function loadStaffDeductions(page) {
      sdLoading.value = true;
      try {
        const q = new URLSearchParams();
        q.set('page', String(page || 1));
        q.set('pageSize', String(sdSize.value));
        if (sdFilter.status) q.set('status', sdFilter.status);
        if (sdFilter.from) q.set('from', sdFilter.from);
        if (sdFilter.to) q.set('to', sdFilter.to);
        const r = await request('/prize/deductions?' + q.toString());
        sdList.value = (r && r.rows) || [];
        sdTotal.value = Number((r && r.total) || 0);
        sdStats.value = {
          total: Number((r && r.total) || 0),
          pendingAmount: Number((r && r.pendingAmount) || 0),
          settledAmount: Number((r && r.settledAmount) || 0),
        };
        sdPage.value = Number(page) || 1;
      } catch (e) { showToast(e.message, 'error'); }
      finally { sdLoading.value = false; }
    }
    // 员工扣款结案：确认已收到钱或免除，二次确认后才改状态
    async function sdSettle(row, status) {
      const label = status === 2 ? '确认已经收到这笔钱？' : '确认免除这笔扣款？';
      if (!await uiConfirm(`${label}（${row.staffName} · ¥${Number(row.amount).toFixed(2)}）`, {
        title: status === 2 ? '扣款已收' : '免除扣款', confirmText: status === 2 ? '确认已扣' : '确认免除',
      })) return;
      try {
        await request('/prize/deductions/' + row.id + '/settle', {
          method: 'POST', body: JSON.stringify({ status }),
        });
        showToast(status === 2 ? '已记为收到扣款' : '已免除');
        loadStaffDeductions(sdPage.value);
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 小票模板区块类型 → 中文名
    function rtBlockName(t) { return RT_BLOCK_NAMES[t] || t; }
    // 数一下模板里某个区块用了几个（用于区块序号）
    function rtOnCount(t) { return ((t && t.layout && t.layout.blocks) || []).filter((b) => b.on).length; }
    // 深拷贝模板对象，编辑时不动原数据
    function rtClone(o) { return JSON.parse(JSON.stringify(o || {})); }
    // 把后端返回的模板灌进编辑表单
    function rtApply(t) {
      rtKey.value = t.key || '';
      rtBuiltin.value = !!t.builtin;
      rtForm.name = t.name || '';
      rtForm.paper = String(t.paper || '58');
      rtForm.font = String((t.layout && t.layout.font) || 'md');
      rtForm.remark = t.remark || '';
      rtForm.blocks = rtClone((t.layout && t.layout.blocks) || []);
    }
    // 取小票模板清单，keepKey 时保留当前选中
    async function loadReceiptTemplates(keepKey) {
      rtLoading.value = true;
      try {
        const rows = await request('/receipt-templates');
        rtList.value = Array.isArray(rows) ? rows : [];
        const key = keepKey || rtKey.value || ((rtList.value.find((t) => t.isDefault) || rtList.value[0] || {}).key);
        const hit = rtList.value.find((t) => t.key === key);
        if (hit) rtApply(hit);
      } catch (e) { showToast(e.message, 'error'); }
      finally { rtLoading.value = false; }
    }
    // 切到某个小票模板（已选中的不重复拉）
    async function rtOpen(key) {
      if (rtKey.value === key) return;
      try {
        const t = await request('/receipt-templates/' + encodeURIComponent(key));
        rtApply(t);
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 以当前模板为底新建一个副本
    function rtNew() {
      rtKey.value = '';
      rtBuiltin.value = false;
      rtForm.name = (rtForm.name || '小票模板') + ' 副本';
      rtForm.blocks = rtClone(rtForm.blocks);
      showToast('已复制为草稿，改完点「另存为新模板」');
    }
    // 模板区块上移/下移一位
    function rtMove(i, dir) {
      const j = i + dir;
      if (j < 0 || j >= rtForm.blocks.length) return;
      const [mv] = rtForm.blocks.splice(i, 1);
      rtForm.blocks.splice(j, 0, mv);
    }
    // 组小票模板保存报文（列定义、区块布局、字号）
    function rtPayload() {
      return {
        name: rtForm.name, paper: rtForm.paper, cols: rtCols.value, remark: rtForm.remark,
        layout: { blocks: rtForm.blocks, font: rtForm.font },
      };
    }
    // 保存模板：内置模板只读，未命名走另存为
    async function rtSave() {
      if (rtBuiltin.value) { showToast('内置模板只读，请点「另存为新模板」再改', 'error'); return; }
      if (!rtKey.value) { return rtSaveAs(); }
      if (!String(rtForm.name || '').trim()) { showToast('请填写模板名称', 'error'); return; }
      try {
        await request('/receipt-templates/' + encodeURIComponent(rtKey.value), { method: 'PUT', body: JSON.stringify(rtPayload()) });
        showToast('模板已保存，收银台下次同步即生效');
        loadReceiptTemplates(rtKey.value);
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 另存为新模板（内置模板改动的唯一出口）
    async function rtSaveAs() {
      if (!String(rtForm.name || '').trim()) { showToast('请填写模板名称', 'error'); return; }
      try {
        const r = await request('/receipt-templates', { method: 'POST', body: JSON.stringify(rtPayload()) });
        showToast('已保存为本店模板并设为默认');
        rtKey.value = r.key || '';
        loadReceiptTemplates(rtKey.value);
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 把当前模板设为默认，收银台出票就用它
    async function rtSetDefault() {
      if (!rtKey.value) return;
      try {
        await request('/receipt-templates/' + encodeURIComponent(rtKey.value) + '/default', { method: 'POST', body: '{}' });
        showToast('已设为默认模板');
        loadReceiptTemplates(rtKey.value);
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 删除模板：内置模板不能删，删后收银台回落默认模板
    async function rtDelete() {
      if (!rtKey.value || rtBuiltin.value) return;
      if (!await uiConfirm('确定删除模板「' + rtForm.name + '」？删除后收银台回落到默认模板。')) return;
      try {
        await request('/receipt-templates/' + encodeURIComponent(rtKey.value), { method: 'DELETE' });
        showToast('模板已删除');
        rtKey.value = '';
        loadReceiptTemplates();
      } catch (e) { showToast(e.message, 'error'); }
    }
    // —— 排版器：中文算 2 格，与收银端 ReceiptTemplate.cs 同一套算法，预览即出票 ——
    function rtWide(s) {
      let w = 0;
      for (const c of String(s == null ? '' : s)) w += (c.codePointAt(0) > 0x2E7F ? 2 : 1);
      return w;
    }
    // 按显示宽度截断（中文算两格），超出加省略号
    function rtTrim(s, total) {
      s = String(s == null ? '' : s);
      if (rtWide(s) <= total) return s;
      const budget = Math.max(0, total - 2);
      let out = '', w = 0;
      for (const c of s) {
        const cw = c.codePointAt(0) > 0x2E7F ? 2 : 1;
        if (w + cw > budget) break;
        out += c; w += cw;
      }
      return out + '..';
    }
    // 按显示宽度居中（不够补空格，超了先截断）
    function rtCenter(s, total) {
      s = String(s == null ? '' : s);
      const w = rtWide(s);
      if (w >= total) return rtTrim(s, total);
      const left = Math.floor((total - w) / 2);
      return ' '.repeat(left) + s + ' '.repeat(Math.max(0, total - w - left));
    }
    // 左右两段对齐成一行（左文右值，中间补空格）
    function rtFill(left, right, total) {
      right = String(right == null ? '' : right);
      const rw = rtWide(right);
      const budget = Math.max(0, total - rw - 1);
      left = rtTrim(String(left == null ? '' : left), budget);
      const gap = Math.max(1, total - rtWide(left) - rw);
      return left + '.'.repeat(gap) + right;
    }
    // 大字号区块：把内容折成双倍宽度的字符拼出来
    function rtBig(s, size) {
      s = String(s == null ? '' : s);
      if (String(size || 'md').toLowerCase() !== 'lg') return s;
      let out = '';
      for (const c of s) { out += c; if (c !== ' ') out += ' '; }
      return out.replace(/\s+$/, '');
    }
    // 按对齐方式把一行撑到指定宽度（左/中/右）
    function rtLine(s, total, align) {
      s = String(s == null ? '' : s);
      if (rtWide(s) >= total) return rtTrim(s, total);
      const a = String(align || 'left').toLowerCase();
      if (a === 'center') return rtCenter(s, total);
      if (a === 'right') return ' '.repeat(total - rtWide(s)) + s;
      return s;
    }
    /** 预览用示例单据（仿大超小票，含会员/积分/付款明细） */
    function rtSample() {
      const shop = (userInfo.storeName && userInfo.storeName !== '总部') ? userInfo.storeName : '示例生活超市罗庄店';
      return {
        shop,
        meta: {
          no: '202612191150093380002', time: '2026-12-19 11:50:09',
          cashier: '张小明', device: '01', member: '138****8888',
        },
        items: [
          { name: '砀山梨', barcode: '29600', price: '3.18', origPrice: '3.18', qty: '1.158', qtyText: '1.158kg', amount: '3.66' },
          { name: '秋月梨', barcode: '29573', price: '4.58', origPrice: '5.08', qty: '1.170', qtyText: '1.170kg', amount: '5.34' },
          { name: '卫岗鲜淳风味发酵乳', barcode: '00085059', price: '9.90', origPrice: '9.90', qty: '1', qtyText: '1瓶', amount: '9.93' },
        ],
        payable: '18.93', received: '20.00', change: '1.07', method: '现金',
        parts: ['现金 20.00 11:50', '本笔积分 10.80'],
        // 品牌小票用到的汇总项与会员项（老模板不读，不影响）
        count: '3', orderTotal: '18.93', orderDiscount: '0.00',
        memberPhone: '138****8888', pointEarn: '18', memberPoints: '579',
        store: { address: '临沂罗庄区开元路与建设街交叉口南60米', phone: '17686296726', hours: '8:00-23:00', hotline: '400-010-7777' },
      };
    }
    /** 二维码示意块：收银台/浏览器端按单号画 12×12 方块，LPT 并口机走 ESC/POS 真二维码 */
    function rtQrLines(seed, cols) {
      const out = [rtCenter('[ 二 维 码 ]', cols)];
      let h = 0;
      for (const c of String(seed || '0')) h = (h * 31 + c.codePointAt(0)) & 0x7fffffff;
      const n = cols >= 44 ? 16 : 12;
      for (let y = 0; y < n; y++) {
        let row = '';
        for (let x = 0; x < n; x++) {
          h = (h * 1103515245 + 12345) & 0x7fffffff;
          row += ((h >> 16) & 1) ? '█' : ' ';
        }
        out.push(rtCenter(row, cols));
      }
      return out;
    }

    // 用模板把数据渲染成纯文本小票（58mm 32 字 / 80mm 48 字）
    function rtRenderTpl(tpl, data, opts) {
      const o = opts || {};
      const blocks = (tpl && tpl.blocks) || [];
      const cols = String(tpl && tpl.paper) === '80' ? 48 : 32;
      const d = data || rtSample();
      const out = [];
      let rtBrandHeader = '';
      for (const b of blocks) {
        if (!b.on) continue;
        const w = (b.pad > 0 && b.pad < cols) ? b.pad : cols;
        const al = b.align || 'left';
        switch (b.t) {
          case 'logo': {
            // 品牌 LOGO 区：配了图片就贴图（@@LOGO:地址@@ 由出票页替换成 <img>，收银端按同地址加载缓存），
            // 没配图片就打品牌名大字 —— 所有热敏机都能出，不会因为缺图变成空白票头
            // ★ 2026-12-22：模板没填品牌名就默认打本店门店名；残留的示例品牌名/图一律丢掉
            let src = String(b.src || '').trim();
            let brand = String(b.text || '').trim();
            // ★ 2026-12-22（v1.6.1）：这里只做「模板没填品牌 → 打本店门店名」。
            //   不再按字面匹配去删改内容 —— 门店自己就叫这个名字时会被改错。
            if (!brand) brand = String(d.shop || '').trim();
            rtBrandHeader = brand;
            if (src) out.push('@@LOGO:' + src + '@@');
            else if (brand) out.push(rtLine(rtBig(brand, b.size), w, al));
            break;
          }
          case 'shop':
            // 票头已经用大字打过同一个门店名时不再重复
            if (rtBrandHeader && rtBrandHeader === String(d.shop || '').trim()) break;
            out.push(rtLine(rtBig(d.shop, b.size), w, al));
            break;
          case 'title': out.push(rtLine(rtBig(b.text || '', b.size), w, al)); break;
          case 'sub':
            String(b.text || '').split('\n').forEach((l) => out.push(rtLine(rtBig(l, b.size), w, al)));
            break;
          case 'line': out.push(String(b.char || '-').repeat(w)); break;
          case 'blank': {
            const n = Math.min(6, Math.max(1, Number(b.lines) || 1));
            for (let k = 0; k < n; k++) out.push('');
            break;
          }
          case 'meta':
            (b.items || []).forEach((it) => {
              if (!it.on) return;
              const v = d.meta[it.k];
              if (v == null || v === '') return;
              const pad = (it.pad > 0 && it.pad < w) ? it.pad : w;
              out.push(rtLine(rtBig((it.label || '') + v, it.size), pad, it.align));
            });
            break;
          case 'items':
            if (b.cols5) {
              // 折后价版式（品牌连锁小票）：第一行品名，第二行 零售价 / 折后价 / 数量 / 金额
              const cw5 = cols >= 44 ? [12, 12, 12, 12] : [8, 8, 8, 8];
              const cell5 = (s, n) => {
                s = rtTrim(String(s == null ? '' : s), n);
                const pad = Math.max(0, n - rtWide(s));
                return ' '.repeat(pad) + s;
              };
              out.push(rtTrim('品名（计价单位）', cols));
              out.push(cell5('零售价', cw5[0]) + cell5('折后价', cw5[1]) + cell5('数量', cw5[2]) + cell5('金额', cw5[3]));
              d.items.forEach((it) => {
                const tag = it.tag || (it.gift ? '赠' : '');
                out.push(rtTrim(String(it.name || '') + (tag ? '（' + tag + '）' : ''), cols));
                const orig = it.origPrice == null || it.origPrice === '' ? it.price : it.origPrice;
                out.push(cell5(tag && !it.origPrice ? tag : orig, cw5[0]) + cell5(it.price, cw5[1])
                  + cell5(it.qtyText || it.qty, cw5[2]) + cell5(it.amount, cw5[3]));
              });
              break;
            }
            if (b.cols4) {
              // 四列明细：商品 / 数量 / 单价 / 小计（仿大超、加油站小票）
              const cw = cols >= 44 ? [20, 8, 9, 11] : [12, 6, 7, 7];
              const cell = (s, n, right) => {
                s = rtTrim(String(s == null ? '' : s), n);
                const pad = Math.max(0, n - rtWide(s));
                return right ? ' '.repeat(pad) + s : s + ' '.repeat(pad);
              };
              out.push(cell('商品', cw[0], 0) + cell('数量', cw[1], 1) + cell('单价', cw[2], 1) + cell('小计', cw[3], 1));
              out.push('-'.repeat(cols));
              d.items.forEach((it) => {
                if (b.barcode && it.barcode) out.push(rtTrim(' ' + it.barcode, cols));
                out.push(cell(it.name, cw[0], 0) + cell('x' + it.qty, cw[1], 1) + cell(it.price, cw[2], 1) + cell(it.amount, cw[3], 1));
              });
              break;
            }
            d.items.forEach((it, idx) => {
              const label = b.numbered ? (idx + 1) + '. ' : '';
              out.push(rtFill(label + it.name, it.amount, cols));
              if (b.subline) out.push('  ' + it.price + ' × ' + it.qty);
              if (b.barcode && it.barcode) out.push('  条码：' + it.barcode);
            });
            break;
          case 'totals': {
            // 两栏一行（品牌小票版式）：左边一项、右边一项，加起来正好纸宽
            const brand = !!(b.count || b.ordertotal);   // 品牌版式：带冒号、金额带 ¥
            const money = (v) => {
              const s = String(v == null || v === '' ? '0.00' : v);
              return /^[¥￥\-]/.test(s) ? s : '¥' + s;
            };
            const twoCol = (lLabel, lVal, rLabel, rVal) => {
              const n = Math.floor(cols / 2);
              const mark = brand ? '：' : ' ';
              const left = rtTrim((lLabel ? lLabel + mark : '') + lVal, n);
              const right = rLabel ? rLabel + mark + rVal : String(rVal == null ? '' : rVal);
              const pad = Math.max(1, cols - rtWide(left) - rtWide(right));
              return left + ' '.repeat(pad) + right;
            };
            const lab = (t) => (brand ? t + '：' : t + ' ');
            if (b.count || b.ordertotal) {
              const cnt = (v) => {
                if (v == null || v === '') return '';
                const n = Number(v);
                return isFinite(n) ? n.toFixed(2) : String(v);
              };
              out.push(twoCol(b.count ? '件数' : '', b.count ? cnt(d.count) : '',
                b.ordertotal ? '订单总价' : '', b.ordertotal ? money(d.orderTotal) : ''));
            }
            const cut = d.orderDiscount != null && d.orderDiscount !== '' ? d.orderDiscount : '0.00';
            if (b.discount || b.count || b.ordertotal) {
              out.push(twoCol(b.discount ? '订单优惠' : '', b.discount ? money(cut) : '', '应收', money(d.payable)));
            } else out.push(rtFill('应收', d.payable, cols));
            if (b.received) {
              // 品牌版式：实收 / 找零 并排一行（扫码时实收=应收、找零 0.00，和实拍一致）
              if (brand) out.push(twoCol('实收', money(d.received || d.payable), '找零', money(d.change || '0.00')));
              else { out.push(rtFill('实收', d.received, cols)); out.push(rtFill('找零', d.change, cols)); }
            }
            if (b.method) {
              // 品牌版式：支付方式左对齐一行，不打点线（实拍就是这样）
              if (brand) out.push(rtTrim('支付方式：' + (d.method || '现金'), cols));
              else out.push(rtFill('支付方式', d.method, cols));
            }
            break;
          }
          case 'payparts':
            if (!d.parts || !d.parts.length) break;
            out.push(rtCenter('付 款 明 细', cols));
            d.parts.forEach((p) => out.push(rtTrim('  ' + p, cols)));
            break;
          case 'member': {
            // 新式会员区（品牌小票）：手机号 / 本次积分 / 会员积分 三项各自可关；
            // 老模板没这三项开关，仍旧打「会员专享 + 会员串」，行为一个字不变
            const wantPhone = b.phone === 1 && d.memberPhone;
            const wantEarn = b.earn === 1 && d.pointEarn != null && d.pointEarn !== '';
            const wantPts = b.points === 1 && d.memberPoints != null && d.memberPoints !== '';
            if (!wantPhone && !wantEarn && !wantPts) {
              if (!d.meta || !d.meta.member) break;
              out.push(rtCenter('【 会 员 专 享 】', cols));
              out.push(rtCenter(d.meta.member, cols));
              break;
            }
            if (wantPhone) out.push(rtTrim('会员手机号：' + d.memberPhone, cols));
            if (wantEarn || wantPts) {
              const half = Math.floor(cols / 2);
              const left = wantEarn ? rtTrim('本次积分：' + d.pointEarn, half) : '';
              const right = wantPts ? '会员积分：' + d.memberPoints : '';
              out.push(left + ' '.repeat(Math.max(1, cols - rtWide(left) - rtWide(right))) + right);
            }
            break;
          }
          case 'store': {
            // 门店信息：地址/电话取门店档案，营业时间与服务热线取门店设置；都没有就退回模板里手填的文字
            const st = d.store || {};
            const rows = [['门店地址：', st.address], ['门店电话：', st.phone],
              ['营业时间：', st.hours], ['服务热线：', st.hotline]];
            const printed = rows.filter((r) => r[1]);
            // 长地址折行而不是砍掉（续行缩进，和手写单一致），别把「南60米」截没了
            const wrapRow = (label, val) => {
              let s = label + String(val);
              if (rtWide(s) <= cols) { out.push(s); return; }
              const indent = ' '.repeat(rtWide(label));
              let line = label;
              for (const c of String(val)) {
                const cw = c.codePointAt(0) > 0x2E7F ? 2 : 1;
                if (rtWide(line) + cw > cols) { out.push(line); line = indent; }
                line += c;
              }
              if (line.trim()) out.push(line);
            };
            if (printed.length) printed.forEach((r) => wrapRow(r[0], r[1]));
            else String(b.text || '').split('\n').forEach((l) => { if (l) out.push(rtTrim(l, cols)); });
            break;
          }
          case 'qr': {
            if (rtQrMode.value === 'none') break;
            // 提示文字支持多行（品牌小票写「每月8号会员日…」两行）
            const tips = String(b.text || (rtQrMode.value === 'review' ? '扫码评价本次服务' : '扫码查看电子小票')).split('\n');
            if (o.qrImg) {
              out.push('@@QIMG@@');
              tips.forEach((t) => out.push(rtCenter(t, cols)));
              break;
            }
            rtQrLines(d.meta && d.meta.no, cols).forEach((l) => out.push(l));
            tips.forEach((t) => out.push(rtCenter(t, cols)));
            break;
          }
          case 'recommend':
            String(b.text || '').split('\n').forEach((l) => out.push(rtLine(rtBig(l, b.size || 'sm'), w, al)));
            break;
          case 'footer':
            String(b.text || '谢谢惠顾，欢迎再次光临').split('\n').forEach((l) => out.push(rtLine(rtBig(l, b.size || 'sm'), w, al)));
            break;
        }
      }
      return out.join('\n');
    }
    const rtPreviewLogo = computed(() => {
      const b = (rtForm.blocks || []).find((x) => x.t === 'logo' && x.on && String(x.src || '').trim());
      return b ? String(b.src).trim() : '';
    });
    const rtPreviewText = computed(() => rtRenderTpl({ paper: rtForm.paper, blocks: rtForm.blocks })
      .replace(/@@LOGO:[^@]*@@\n?/g, ''));
