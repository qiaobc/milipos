/* ===== 拆分片段：12-print-doc.js =====
   本段：单据打印（入库单/退货单内置版式与自定义字段列）、打印模板、单据头部字段块、小票模板
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
    // ---------- 单据打印（入库单 / 退货单） ----------
    const printPreview = ref(null);
    function printEsc(v) {
      return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }
    /** 打印预览兜底清理：小票里的商品名、会员备注、券名都来自外部输入，
     *  拼接进模板后统一去掉脚本标签与事件属性，防止 v-html 渲染时被注入（V1.10.1） */
    function sanitizePrintHtml(html) {
      let s = String(html == null ? '' : html);
      s = s.replace(/<\s*(script|iframe|object|embed)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '');
      s = s.replace(/<\s*(script|iframe|object|embed)\b[^>]*\/?\s*>/gi, '');
      s = s.replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, '');
      s = s.replace(/\son[a-z]+\s*=\s*'[^']*'/gi, '');
      s = s.replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, '');
      s = s.replace(/javascript\s*:/gi, '');
      return s;
    }
    // 打开打印预览（先清洗 HTML，再交给浏览器打印）
    function openPrintWindow(title, html, narrow) {
      printPreview.value = { title, html: sanitizePrintHtml(html), narrow: !!narrow };
    }
    // 调浏览器打印
    function doPrint() { window.print(); }
    // 关闭打印预览
    function closePrintPreview() { printPreview.value = null; }
    /** 单据印章：已审核才盖，红色双圈，含审核人工号/姓名 + 审核时间 */
    function docStamp(d, label, opts) {
      const o = opts || {};
      const draft = !!o.draft;
      if (draft) {
        return `<div class="doc-stamp draft"><div class="s-top">${printEsc(d.storeName || '零售连锁管理系统')}</div>
          <div class="s-mid">未 审 核</div><div class="s-bot">待审核生效</div></div>`;
      }
      const who = o.who || [d.auditByCode, d.auditBy].filter(Boolean).join(' ') || '-';
      const when = o.time || (d.auditAt ? fmtTime(d.auditAt) : '');
      return `<div class="doc-stamp"><div class="s-top">零售连锁管理系统</div>
        <div class="s-mid">${printEsc(o.mid || '审 核 通 过')}</div>
        <div class="s-bot">${printEsc(o.whoLabel || '审核人')} ${printEsc(who)}</div>
        ${when ? `<div class="s-date">${printEsc(when)}</div>` : ''}</div>`;
    }
    /** 单据签字栏：每个签字位上方打印真实操作人（工号 + 姓名）；印章随栏一起定位 */
    function docSignFoot(cells, stamp) {
      return `<div class="sign-box">${stamp || ''}<div class="foot">${cells.map((c) => `
        <div><div class="who">${printEsc(c.who || '')}</div>${printEsc(c.label)}</div>`).join('')}</div></div>`;
    }
    /** 采购入库单打印版式（单张 / 批量共用） */
    /**
     * 内置打印版式（没有自定义模板时走这里）里的商品自定义字段列。
     * 只有商品档案里勾了「打印带出」的字段才出现；一个都没勾时返回空串，
     * 老商户的打印版式完全不变。表头和单元格都按同一顺序取，不能分开改。
     */
    function printCfHeadHtml() {
      return cfPrintDefs('product')
        .map((d) => `<th style="width:84px">${printEsc(d.name)}</th>`).join('');
    }
    function printCfRowHtml(it) {
      return cfPrintDefs('product').map((d) => {
        let ext = it.productExt;
        if (typeof ext === 'string') {
          try { ext = ext ? JSON.parse(ext) : {}; } catch (e) { ext = {}; } // 坏 JSON 当没填
        }
        const v = ext && typeof ext === 'object' ? ext[d.code] : undefined;
        return `<td>${printEsc(v === undefined || v === null || v === '' ? '-' : cfDisplay(d, v))}</td>`;
      }).join('');
    }

    function receiptPrintHtml(d) {
      const rows = (d.items || []).map((i, idx) => `
          <tr>
            <td class="num">${idx + 1}</td>
            <td>${printEsc(i.barcode)}</td>
            <td>${printEsc(i.productName)}</td>
            <td>${printEsc(i.spec)}</td>
            <td>${printEsc(i.unitName)}</td>
            <td class="num">${i.grossQty != null ? i.grossQty : i.qty}</td>
            <td class="num">${Number(i.attrFresh) === 1 ? num3(i.tareWeight) : '-'}</td>
            <td class="num">${Number(i.attrFresh) === 1 ? num3(i.netWeight) : '-'}</td>
            <td class="num">${money(i.price)}</td>
            <td class="num">${money(i.amount)}</td>
            <td>${printEsc(i.productionDate)}</td>
            <td>${printEsc(i.expireDate)}</td>${printCfRowHtml(i)}
          </tr>`).join('');
      const printRoundOff = Number(d.roundOff || 0);
      const printPayable = Number((Number(d.totalAmount || 0)
        + (Number(d.feeShareMode) > 0 ? Number(d.purchaseFee || 0) : 0) - printRoundOff).toFixed(2));
      const feeRow = `<div class="sum">
          ${Number(d.purchaseFee) > 0 ? `<span>采购费用：¥${money(d.purchaseFee)}（${
            Number(d.feeShareMode) === 2 ? '按数量分摊' : (Number(d.feeShareMode) === 1 ? '按金额分摊' : '不分摊')}）</span>` : ''}
          ${printRoundOff > 0 ? `<span>抹零：-¥${money(printRoundOff)}</span>` : ''}
          <span>应付合计：¥${money(printPayable)}</span></div>`;
      const operator = [d.operatorCode, d.operatorName].filter(Boolean).join(' ') || '-';
      const auditor = Number(d.status) === 2
        ? ([d.auditByCode, d.auditBy].filter(Boolean).join(' ') || '-') : '待审核';
      const storeText = d.storeName ? `${d.storeName}${d.storeCode ? '（' + d.storeCode + '）' : ''}` : '零售系统';
      return `<h1>采 购 入 库 单</h1>
          <div class="sub">${printEsc(storeText)}${d.remark ? ' · ' + printEsc(d.remark) : ''}</div>
          <div class="meta">
            <div>单据号：${printEsc(d.receiptNo)}</div>
            <div>收货日期：${printEsc(d.receiveDate)}</div>
            <div>供应商：${printEsc(d.supplierName)}${d.supplierCode ? '（' + printEsc(d.supplierCode) + '）' : ''}</div>
            <div>联系电话：${printEsc(d.supplierPhone || '-')}</div>
            <div>收货仓库：${printEsc(d.warehouseName)}</div>
            <div>来源订单：${printEsc(d.orderNo || '-')}</div>
            <div>业务员：${printEsc(d.buyer || '-')}</div>
            <div>制单人：${printEsc(operator)}</div>
            <div>审核人：${printEsc(auditor)}</div>
            <div>审核时间：${Number(d.status) === 2 ? printEsc(fmtTime(d.auditAt)) : '未审核'}</div>
            <div>打印次数：第 ${Number(d.printCount || 0) + 1} 次</div>
          </div>
          <table>
            <thead><tr>
              <th class="num" style="width:36px">序号</th><th style="width:110px">条码</th><th>商品名称</th>
              <th style="width:80px">规格</th><th style="width:56px">单位</th><th class="num" style="width:70px">数量</th>
              <th class="num" style="width:60px">皮重</th><th class="num" style="width:60px">净重</th>
              <th class="num" style="width:70px">单价</th><th class="num" style="width:84px">金额</th>
              <th style="width:86px">生产日期</th><th style="width:86px">有效期至</th>${printCfHeadHtml()}
            </tr></thead>
            <tbody>${rows}</tbody>
          </table>
          <div class="sum"><span>入库数量（净重）：${d.totalQty}</span><span>商品金额：¥${money(d.totalAmount)}</span></div>
          ${feeRow}
          ${docSignFoot([
            { who: operator, label: '制单人（工号 姓名）' },
            { who: Number(d.status) === 2 ? ([d.auditByCode, d.auditBy].filter(Boolean).join(' ') || '') : '', label: '审核人（工号 姓名）' },
            { who: '', label: '收货人' },
            { who: '', label: '仓管' },
            { who: '', label: '供应商签章' },
          ], docStamp(d, storeText, { draft: Number(d.status) !== 2 }))}`;
    }

    /** 采购退货单内置打印版式（无自定义模板时使用） */
    function returnPrintHtml(d) {
      const no = d.returnNo;
      const date = fmtDate(d.createdAt);
      const rows = (d.items || []).map((i, idx) => `
          <tr>
            <td class="num">${idx + 1}</td>
            <td>${printEsc(i.barcode)}</td>
            <td>${printEsc(i.productName)}</td>
            <td>${printEsc(i.spec)}</td>
            <td>${printEsc(i.unitName)}</td>
            <td class="num">${i.grossQty != null ? i.grossQty : i.qty}</td>
            <td class="num">${Number(i.attrFresh) === 1 ? num3(i.tareWeight) : '-'}</td>
            <td class="num">${Number(i.attrFresh) === 1 ? num3(i.netWeight) : '-'}</td>
            <td class="num">${money(i.price)}</td>
            <td class="num">${money(i.amount)}</td>${printCfRowHtml(i)}
          </tr>`).join('');
      const head = `
          <div class="meta">
            <div>单据号：${printEsc(no)}</div>
            <div>退货日期：${printEsc(date)}</div>
            <div>供应商：${printEsc(d.supplierName)}</div>
            <div>退货仓库：${printEsc(d.warehouseName)}</div>
            <div>关联单号：${printEsc(d.relatedNo || '-')}</div>
            <div>状态：${printEsc(d.statusText)}</div>
            <div>制单人：${printEsc([d.operatorCode, d.operatorName].filter(Boolean).join(' ') || '-')}</div>
            <div>仓库主管：${printEsc('')}</div>
            <div>打印次数：第 ${Number(d.printCount || 0) + 1} 次</div>
            <div>单据类型：采购退货</div>
          </div>`;
      const table = `
          <table>
            <thead><tr>
              <th class="num" style="width:36px">序号</th><th style="width:110px">条码</th><th>商品名称</th>
              <th style="width:80px">规格</th><th style="width:56px">单位</th><th class="num" style="width:70px">数量</th>
              <th class="num" style="width:60px">皮重</th><th class="num" style="width:60px">净重</th>
              <th class="num" style="width:70px">单价</th><th class="num" style="width:84px">金额</th>${printCfHeadHtml()}
            </tr></thead>
            <tbody>${rows}</tbody>
          </table>`;
      const sum = `<div class="sum">
            <span>退货数量（净重）：${(d.items || []).reduce((s, i) => s + Number(i.qty || 0), 0)}</span>
            <span>合计金额：¥${money(d.totalAmount)}</span>
          </div>`;
      const foot = docSignFoot([
        { who: [d.operatorCode, d.operatorName].filter(Boolean).join(' '), label: '制单人（工号 姓名）' },
        { who: '', label: '仓库主管' },
        { who: '', label: '收货人' }, { who: '', label: '供应商签章' },
      ], docStamp(d, '采 购 退 货 单', {
        draft: false, mid: '单 据 生 效', whoLabel: '制单人',
        who: [d.operatorCode, d.operatorName].filter(Boolean).join(' ') || '-',
        time: fmtTime(d.createdAt),
      }));
      return `<h1>采 购 退 货 单</h1>
          <div class="sub">${printEsc(d.storeName || '零售系统')} · ${printEsc(d.supplierName || '')}${d.remark ? ' · ' + printEsc(d.remark) : ''}</div>
          ${head}${table}${sum}${foot}`;
    }

    // 按单据类型打印采购类单据（入库单/退货单/采购单），先取后端打印数据
    async function printPurchaseDoc(kind, id) {
      try {
        // 打印模板里可能挂了商品自定义字段列，先把定义拉好（失败不阻塞打印）
        await loadCustomFieldDefs();
        if (kind === 'receipt') {
          const rd = await request('/purchase-receipts/' + id);
          openPrintWindow(rd.receiptNo, await docPrintHtml('receipt', rd));
          request('/purchase-receipts/' + id + '/print', { method: 'POST' }).catch(() => {});
          return;
        }
        const d = await request('/purchase-returns/' + id);
        openPrintWindow(d.returnNo, await docPrintHtml('return', d));
        request('/purchase-returns/' + id + '/print', { method: 'POST' }).catch(() => {});
      } catch (e) { showToast(e.message, 'error'); }
    }

    // ---------- 打印模板（可自定义单据打印样式） ----------
    const PRINT_DOC_TYPES = [
      { code: 'receipt', name: '采购入库单' },
      { code: 'return', name: '采购退货单' },
    ];
    /** 模板可用的单据字段（{{key}} 占位符） */
    const PRINT_FIELDS = [
      { key: 'storeName', label: '门店名称' },
      { key: 'storeCode', label: '门店编码' },
      { key: 'receiptNo', label: '入库单号' },
      { key: 'returnNo', label: '退货单号' },
      { key: 'receiveDate', label: '收货日期' },
      { key: 'orderNo', label: '来源订单' },
      { key: 'relatedNo', label: '关联单号' },
      { key: 'supplierName', label: '供应商' },
      { key: 'supplierCode', label: '供应商编码' },
      { key: 'supplierPhone', label: '供应商电话' },
      { key: 'supplierAddress', label: '供应商地址' },
      { key: 'warehouseName', label: '仓库' },
      { key: 'buyer', label: '业务员' },
      { key: 'validityNo', label: '有效期号' },
      { key: 'grossWeight', label: '毛重' },
      { key: 'weightMeta', label: '毛重皮重净重（整块·无生鲜自动隐藏）' },
      { key: 'tareWeight', label: '皮重' },
      { key: 'netWeight', label: '净重' },
      { key: 'operatorCode', label: '制单人工号' },
      { key: 'operatorName', label: '制单人姓名' },
      { key: 'auditByCode', label: '审核人工号' },
      { key: 'auditBy', label: '审核人姓名' },
      { key: 'auditAt', label: '审核时间' },
      { key: 'printCount', label: '打印次数' },
      { key: 'statusText', label: '单据状态' },
      { key: 'totalQty', label: '合计数量' },
      { key: 'totalAmount', label: '商品金额' },
      { key: 'purchaseFee', label: '采购费用' },
      { key: 'payable', label: '应付合计' },
      { key: 'feeShareModeText', label: '费用分摊模式' },
      { key: 'remark', label: '备注' },
    ];
    /** 明细可打印列 */
    const PRINT_COLUMNS = [
      { key: 'idx', label: '序号', width: 34, align: 'num' },
      { key: 'sku', label: '商品编码', width: 84 },
      { key: 'barcode', label: '国际条码', width: 100 },
      { key: 'productName', label: '商品名称' },
      { key: 'spec', label: '规格', width: 68 },
      { key: 'unitName', label: '单位', width: 48 },
      { key: 'packageName', label: '包装', width: 60 },
      { key: 'qty', label: '数量', width: 62, align: 'num', sum: true },
      { key: 'baseQty', label: '库存单位数量', width: 76, align: 'num' },
      { key: 'price', label: '单价', width: 64, align: 'num' },
      { key: 'amount', label: '金额', width: 76, align: 'num', sum: true },
      { key: 'feeAmount', label: '分摊费用', width: 70, align: 'num', sum: true },
      { key: 'costPrice', label: '进价', width: 64, align: 'num' },
      { key: 'retailPrice', label: '零售价', width: 64, align: 'num' },
      { key: 'memberPrice', label: '会员价', width: 64, align: 'num' },
      { key: 'specialPrice', label: '特价', width: 58, align: 'num' },
      { key: 'taxRate', label: '税率%', width: 54, align: 'num' },
      { key: 'untaxed', label: '未税金额', width: 70, align: 'num' },
      { key: 'productionDate', label: '生产日期', width: 78 },
      { key: 'expireDate', label: '有效期至', width: 78 },
      { key: 'batchNo', label: '批次号', width: 78 },
    ];
    /** 签字栏可选项 */
    const PRINT_SIGNS = [
      { key: 'operator', label: '制单人（工号 姓名）', who: (d) => [d.operatorCode, d.operatorName].filter(Boolean).join(' ') },
      { key: 'auditor', label: '审核人（工号 姓名）', who: (d) => (Number(d.status) === 2 ? [d.auditByCode, d.auditBy].filter(Boolean).join(' ') : '') },
      { key: 'receiver', label: '收货人', who: () => '' },
      { key: 'warehouse', label: '仓管', who: () => '' },
      { key: 'supplier', label: '供应商签章', who: () => '' },
    ];
    const PRINT_DEFAULT_CONFIG = {
      paper: 'A4', fontFamily: 'sans-serif', fontSize: 12, titleSize: 17,
      columns: ['idx', 'barcode', 'productName', 'spec', 'unitName', 'qty', 'price', 'amount', 'productionDate', 'expireDate'],
      signatures: ['operator', 'auditor', 'receiver', 'warehouse', 'supplier'],
      showStamp: true, stampText: '审 核 通 过',
    };
    const PRINT_FONTS = [
      { value: 'sans-serif', label: '无衬线（系统默认）' },
      { value: 'serif', label: '衬线（宋体族）' },
      { value: 'monospace', label: '等宽' },
    ];

    // ---------- 单据头部：字段块（可视化拖动设计与打印共用同一份数据 config.header） ----------
    let PT_UID = 0;
    function ptUid() { PT_UID += 1; return 'pb' + PT_UID; }
    // 打印字段 key → 中文名
    function ptFieldLabel(key) {
      const f = PRINT_FIELDS.find((x) => x.key === key);
      return f ? f.label : key;
    }
    /** 新建一个字段块：keys 为该块包含的字段（多个字段按空格拼接），text 为自定义文字块 */
    function ptNewBlock(patch) {
      return Object.assign({
        uid: ptUid(), label: '', keys: [], text: '', show: true, span: 1, bold: false, align: 'left', size: 0,
      }, patch || {});
    }
    /** 系统默认的头部字段块（按单据类型） */
    function ptDefaultHeader(code) {
      const isReturn = code === 'return';
      const defs = isReturn
        ? [['returnNo', ['returnNo'], '退货单号'], ['receiveDate', ['receiveDate'], '退货日期'],
          ['supplierName', ['supplierName', 'supplierCode'], '供应商'], ['supplierPhone', ['supplierPhone'], '联系电话'],
          ['warehouseName', ['warehouseName'], '退货仓库'], ['relatedNo', ['relatedNo'], '关联单号'],
          ['weightMeta', ['weightMeta'], ''], ['operatorCode', ['operatorCode', 'operatorName'], '制单人'],
          ['statusText', ['statusText'], '单据状态'], ['auditByCode', ['auditByCode', 'auditBy'], '审核人'],
          ['auditAt', ['auditAt'], '审核时间']]
        : [['receiptNo', ['receiptNo'], '单据号'], ['receiveDate', ['receiveDate'], '收货日期'],
          ['supplierName', ['supplierName', 'supplierCode'], '供应商'], ['supplierPhone', ['supplierPhone'], '联系电话'],
          ['warehouseName', ['warehouseName'], '收货仓库'], ['orderNo', ['orderNo'], '来源订单'],
          ['weightMeta', ['weightMeta'], ''], ['buyer', ['buyer'], '业务员'],
          ['operatorCode', ['operatorCode', 'operatorName'], '制单人'], ['auditByCode', ['auditByCode', 'auditBy'], '审核人'],
          ['auditAt', ['auditAt'], '审核时间'], ['printCount', ['printCount'], '打印次数']];
      return defs.map(([, keys, label]) => ptNewBlock({ keys, label }));
    }
    /** 旧模板（贴 HTML 占位符）自动转成字段块，保证升级后原有版式不丢 */
    function ptHeaderFromContent(content, code) {
      const blocks = [];
      const re = /<div[^>]*>([\s\S]*?)<\/div>|\{\{\s*([\w]+)\s*\}\}/g;
      let m;
      while ((m = re.exec(String(content || '')))) {
        const inner = m[1] !== undefined ? m[1] : ('{{' + m[2] + '}}');
        const keys = [];
        inner.replace(/\{\{\s*([\w]+)\s*\}\}/g, (mm, k) => { if (keys.indexOf(k) < 0) keys.push(k); return mm; });
        if (!keys.length) continue;
        const plain = inner.replace(/\{\{[\s\S]*?\}\}/g, '').replace(/<[^>]+>/g, '').trim();
        const cut = plain.split(/[：:]/)[0].trim();
        const label = (cut && cut.length <= 12) ? cut : (keys.length === 1 && keys[0] === 'weightMeta' ? '' : ptFieldLabel(keys[0]));
        blocks.push(ptNewBlock({ keys, label }));
      }
      return blocks.length ? blocks : ptDefaultHeader(code);
    }
    /** 取模板实际生效的头部字段块：新模板用 config.header，旧模板从 content 迁移 */
    function normalizePrintHeader(tpl, code) {
      const cfg = (tpl && tpl.config) || {};
      if (Array.isArray(cfg.header) && cfg.header.length) return cfg.header;
      const content = String((tpl && tpl.content) || '');
      if (content && content.indexOf('{{') >= 0) return ptHeaderFromContent(content, code);
      return ptDefaultHeader(code);
    }
    /** 一个字段块的显示文字（打印与画布预览共用） */
    function ptBlockValue(b, data) {
      if (!b) return '';
      if (b.text) return String(b.text);
      const keys = b.keys || [];
      const parts = keys.map((k) => {
        if (k === 'weightMeta') {
          const gw = Number(data.grossWeight || 0), tw = Number(data.tareWeight || 0), nw = Number(data.netWeight || 0);
          return (gw > 0 || tw > 0 || nw > 0) ? ('毛重 ' + gw + '　皮重 ' + tw + '　净重 ' + nw) : '';
        }
        const v = data[k];
        return v === undefined || v === null || v === '' ? '' : String(v);
      }).filter(Boolean);
      const weightOnly = keys.length === 1 && keys[0] === 'weightMeta';
      if (weightOnly) return parts.length ? parts.join(' ') : '';
      const body = parts.length ? parts.join(' ') : '-';
      return b.label ? (b.label + '：' + body) : body;
    }
    /** 头部 HTML：按纸张决定列数（A4 三列 / A5 两列 / 小票一列），隐藏块不输出，生鲜重量为空时整块不输出 */
    function renderPrintHeader(header, data, cfg) {
      const cols = cfg.paper === 'A5' ? 2 : (cfg.paper === '80mm' ? 1 : 3);
      const out = [];
      for (const b of (header || [])) {
        if (!b || b.show === false) continue;
        const txt = ptBlockValue(b, data);
        if (!txt) continue;
        const span = Math.min(Math.max(Number(b.span) || 1, 1), cols);
        const st = ['grid-column:span ' + span];
        if (b.bold) st.push('font-weight:600');
        if (Number(b.size) > 0) st.push('font-size:' + Number(b.size) + 'px');
        if (b.align === 'center') st.push('text-align:center');
        else if (b.align === 'right') st.push('text-align:right');
        out.push('<div class="mi" style="' + st.join(';') + '">' + printEsc(txt) + '</div>');
      }
      if (!out.length) return '';
      return '<div class="meta pt-meta" style="display:grid;grid-template-columns:repeat(' + cols + ',minmax(0,1fr));gap:2px 12px">'
        + out.join('') + '</div>';
    }
    /** 字段块 → 等价的头部 HTML（保存时一并写回 content，兼容旧客户端与后端导出） */
    function ptHeaderToContent(header) {
      const parts = (header || []).filter((b) => b && b.show !== false).map((b) => {
        if (b.text) return '<div>' + printEsc(b.text) + '</div>';
        const toks = (b.keys || []).map((k) => '{{' + k + '}}').join(' ');
        return '<div>' + (b.label ? printEsc(b.label) + '：' : '') + toks + '</div>';
      });
      return '<div class="meta">' + parts.join('') + '</div>';
    }

    // 打印模板默认表头（退货单与入库单字段不同，按类型给）
    function printDefaultHead(code) {
      if (code === 'return') {
        return ['<div class="meta">',
          '<div>退货单号：{{returnNo}}</div>', '<div>退货日期：{{receiveDate}}</div>',
          '<div>供应商：{{supplierName}} {{supplierCode}}</div>', '<div>联系电话：{{supplierPhone}}</div>',
          '<div>退货仓库：{{warehouseName}}</div>', '<div>关联单号：{{relatedNo}}</div>',
          '{{weightMeta}}',
          '<div>制单人：{{operatorCode}} {{operatorName}}</div>', '<div>单据状态：{{statusText}}</div>',
          '<div>审核人：{{auditByCode}} {{auditBy}}</div>', '<div>审核时间：{{auditAt}}</div>',
          '</div>'].join('');
      }
      return ['<div class="meta">',
        '<div>单据号：{{receiptNo}}</div>', '<div>收货日期：{{receiveDate}}</div>',
        '<div>供应商：{{supplierName}} {{supplierCode}}</div>', '<div>联系电话：{{supplierPhone}}</div>',
        '<div>收货仓库：{{warehouseName}}</div>', '<div>来源订单：{{orderNo}}</div>',
        '{{weightMeta}}', '<div>业务员：{{buyer}}</div>',
        '<div>制单人：{{operatorCode}} {{operatorName}}</div>', '<div>审核人：{{auditByCode}} {{auditBy}}</div>',
        '<div>审核时间：{{auditAt}}</div>', '<div>打印次数：第 {{printCount}} 次</div>',
        '</div>'].join('');
    }

    /** 单据数据 → 模板占位符字典（打印前统一整理） */
    function buildPrintData(code, d) {
      const status = Number(d.status ?? 2);
      const isReturn = code === 'return';
      const payable = Number(d.totalAmount || 0) + (Number(d.feeShareMode) > 0 ? Number(d.purchaseFee || 0) : 0);
      const gw = Number(d.grossWeight || 0), tw = Number(d.tareWeight || 0), nw = Number(d.netWeight || 0);
      // 毛重/皮重/净重只有验收生鲜（过磅）才有意义，全为 0 时整块不打印
      const hasWeight = gw > 0 || tw > 0 || nw > 0;
      return {
        storeName: d.storeName || '', storeCode: d.storeCode || '',
        receiptNo: d.receiptNo || '', returnNo: d.returnNo || '',
        receiveDate: d.receiveDate || '', orderNo: d.orderNo || '', relatedNo: d.relatedNo || '',
        warehouseName: d.warehouseName || '',
        supplierName: d.supplierName || '', supplierCode: d.supplierCode || '',
        supplierPhone: d.supplierPhone || '', supplierAddress: d.supplierAddress || '',
        buyer: d.buyer || '', validityNo: d.validityNo || '',
        grossWeight: d.grossWeight ?? 0, tareWeight: d.tareWeight ?? 0, netWeight: d.netWeight ?? 0,
        hasWeight,
        // 三段重量合并成一个可整体隐藏的 HTML 片段
        weightMeta: hasWeight
          ? '<div>毛重：' + gw + '　皮重：' + tw + '　净重：' + nw + '</div>' : '',
        operatorCode: d.operatorCode || '', operatorName: d.operatorName || '',
        auditByCode: d.auditByCode || '', auditBy: d.auditBy || '',
        auditAt: d.auditAt ? fmtTime(d.auditAt) : '',
        printCount: Number(d.printCount || 0) + 1,
        statusText: isReturn ? (status === 1 ? '待审' : '已生效') : (status === 2 ? '已审核' : '未审核'),
        totalQty: money2(d.totalQty || 0), totalAmount: money(d.totalAmount || 0),
        purchaseFee: money(d.purchaseFee || 0), payable: money(payable),
        feeShareModeText: Number(d.feeShareMode) === 2 ? '按数量分摊' : (Number(d.feeShareMode) === 1 ? '按金额分摊' : '不分摊'),
        remark: d.remark || '', status, items: d.items || [],
      };
    }
    // 打印列取值：序号、基准数量、不含税单价等按列 key 现算
    function printColumnText(key, it, idx) {
      if (key === 'idx') return String(idx + 1);
      // 商品自定义字段列（key 形如 cf_货架号编码）：明细行带的是商品档案 ext_json 串
      if (key.indexOf('cf_') === 0) {
        const code = key.slice(3);
        let ext = it.productExt;
        if (typeof ext === 'string') {
          try { ext = ext ? JSON.parse(ext) : {}; } catch (e) { ext = {}; } // 坏 JSON 当没填，不整单报错
        }
        if (!ext || typeof ext !== 'object') return '';
        const v = ext[code];
        if (v === undefined || v === null || v === '') return '';
        const def = cfPrintDefs('product').filter((d) => d.code === code)[0];
        return def ? cfDisplay(def, v) : String(v);
      }
      if (key === 'baseQty') return money2(Number(it.qty || 0) * Number(it.packageFactor || 1));
      if (key === 'untaxed') return money(Number(it.amount || 0) / (1 + Number(it.taxRate || 0) / 100));
      if (key === 'qty') return money2(it.qty);
      if (['price', 'amount', 'feeAmount', 'costPrice', 'retailPrice', 'memberPrice', 'specialPrice'].includes(key)) {
        return money(it[key]);
      }
      if (key === 'taxRate') return it.taxRate == null || it.taxRate === '' ? '' : String(it.taxRate);
      return it[key] == null ? '' : String(it[key]);
    }
    /** 按模板渲染整张单据 HTML */
    function renderPrintTemplate(tpl, code, data) {
      const cfg = Object.assign({}, PRINT_DEFAULT_CONFIG, (tpl && tpl.config) || {});
      const title = (tpl && tpl.title) || (code === 'return' ? '采 购 退 货 单' : '采 购 入 库 单');
      const header = normalizePrintHeader(tpl, code);
      const head = renderPrintHeader(header, data, cfg);
      const colKeys = (cfg.columns && cfg.columns.length) ? cfg.columns : PRINT_DEFAULT_CONFIG.columns;
      const colsAll = printColDefsAll();
      const cols = colKeys.map((k) => colsAll.filter((c) => c.key === k)[0]).filter(Boolean);
      const items = data.items || [];
      const thead = '<tr>' + cols.map((c) => {
        const w = c.width ? ' style="width:' + c.width + 'px"' : '';
        const cls = (c.align === 'num' ? 'num ' : '') + (c.key === 'productName' ? 'pn' : '');
        return '<th' + w + (cls ? ' class="' + cls.trim() + '"' : '') + '>' + printEsc(c.label) + '</th>';
      }).join('') + '</tr>';
      const tbody = items.length
        ? items.map((it, i) => '<tr>' + cols.map((c) => {
          const txt = printEsc(printColumnText(c.key, it, i));
          const cls = (c.align === 'num' ? 'num ' : '') + (c.key === 'productName' ? 'pn' : '');
          return '<td' + (cls ? ' class="' + cls.trim() + '"' : '') + '>' + txt + '</td>';
        }).join('') + '</tr>').join('')
        : '<tr><td colspan="' + Math.max(cols.length, 1) + '" style="text-align:center;color:#888">无明细</td></tr>';
      const sumParts = [];
      sumParts.push('<span>合计数量：' + printEsc(String(data.totalQty)) + '</span>');
      sumParts.push('<span>商品金额：¥' + printEsc(String(data.totalAmount)) + '</span>');
      if (Number(data.purchaseFee) > 0) {
        sumParts.push('<span>采购费用：¥' + printEsc(String(data.purchaseFee)) + '（' + printEsc(data.feeShareModeText) + '）</span>');
      }
      sumParts.push('<span>应付合计：¥' + printEsc(String(data.payable)) + '</span>');
      const sumRow = '<div class="sum">' + sumParts.join('') + '</div>';
      const signCells = (cfg.signatures || []).map((k) => {
        const def = PRINT_SIGNS.find((s) => s.key === k);
        if (!def) return '';
        return '<div><div class="who">' + printEsc((def.who && def.who(data)) || '') + '</div>' + printEsc(def.label) + '</div>';
      }).join('');
      const stamp = cfg.showStamp
        ? docStamp(data, title, { mid: cfg.stampText || '审 核 通 过', draft: Number(data.status) !== 2 })
        : '';
      const signBox = signCells ? ('<div class="sign-box">' + stamp + '<div class="foot">' + signCells + '</div></div>') : '';
      const paperW = cfg.paper === 'A5' ? '148mm' : (cfg.paper === '80mm' ? '72mm' : '760px');
      const fs = Number(cfg.fontSize) || 12;
      const ts = Number(cfg.titleSize) || 17;
      const ff = ['sans-serif', 'serif', 'monospace'].includes(cfg.fontFamily) ? cfg.fontFamily : 'sans-serif';
      const sub = [data.storeName ? data.storeName + (data.storeCode ? '（' + data.storeCode + '）' : '') : '', data.remark]
        .filter(Boolean).map((x) => printEsc(String(x))).join(' · ');
      return ['<div class="tpl-doc" style="width:' + paperW + ';max-width:100%;margin:0 auto;font-family:' + ff +
        ';font-size:' + fs + 'px">',
        '<h1 style="font-size:' + ts + 'px">' + printEsc(title) + '</h1>',
        sub ? '<div class="sub">' + sub + '</div>' : '',
        head,
        '<table><thead>' + thead + '</thead><tbody>' + tbody + '</tbody></table>',
        sumRow,
        signBox,
        '</div>'].join('');
    }
    /** 打印时取生效模板；没有模板返回 null，由调用方走内置版式 */
    async function resolvePrintTemplate(code) {
      try {
        const t = await request('/print-templates/active?code=' + code);
        return t && t.id ? t : null;
      } catch (e) { return null; }
    }

    // ---------- 小票模板（零售管理 → 小票模板，收银台同步同一份定义） ----------
    const RT_BLOCK_NAMES = {
      logo: '品牌 LOGO', shop: '门店抬头', title: '小票标题', sub: '副标题 / 广告语', line: '分隔线', blank: '空行',
      meta: '单据信息', items: '商品明细', totals: '金额合计', payparts: '付款明细',
      member: '会员区', store: '门店信息', qr: '单号二维码', recommend: '营销推荐', footer: '页脚',
    };
    const rtList = ref([]);
    const rtKey = ref('');
    const rtBuiltin = ref(false);
    const rtLoading = ref(false);
    const rtForm = reactive({ name: '', paper: '58', font: 'sm', remark: '', blocks: [] });
    const rtCols = computed(() => (String(rtForm.paper) === '80' ? 48 : 32));
    // 小票二维码用途：电子小票 / 评价系统 / 不打（店长自选，收银台跟着走）
    const rtQrMode = ref('ereceipt');
    const rtQrReviewUrl = ref('');
    // 取小票二维码配置（电子小票/评价页地址）
    async function loadQrConfig() {
      try {
        const r = await request('/receipt-templates/qr-config/setting');
        if (r) { rtQrMode.value = r.mode || 'ereceipt'; rtQrReviewUrl.value = r.reviewUrl || ''; }
      } catch (e) { /* 配置读不到就用默认电子小票，不拦页面 */ }
    }
    // 保存小票二维码配置（模式 + 评价地址）
    async function saveQrConfig() {
      // 评价系统留空 = 用系统自建评价页，不再拦着商户填地址
      if (rtQrMode.value === 'review' && !String(rtQrReviewUrl.value || '').trim()) {
        rtQrReviewUrl.value = '/review.html';
      }
      try {
        await request('/receipt-templates/qr-config/setting', {
          method: 'PUT',
          body: JSON.stringify({ mode: rtQrMode.value, reviewUrl: rtQrReviewUrl.value }),
        });
        showToast('二维码设置已保存，收银台下次同步即生效');
      } catch (e) { showToast(e.message, 'error'); }
    }
    // 门店信息（小票底部）：地址电话来自门店档案，营业时间与服务热线门店自填
    const rtStore = reactive({ address: '', phone: '', hours: '', hotline: '', name: '', earnRate: 0 });
    async function loadStoreConfig() {
      try {
        const r = await request('/receipt-templates/store-config/setting');
        if (r) {
          rtStore.name = r.name || ''; rtStore.address = r.address || ''; rtStore.phone = r.phone || '';
          rtStore.hours = r.hours || ''; rtStore.hotline = r.hotline || ''; rtStore.earnRate = Number(r.earnRate) || 0;
        }
      } catch (e) { /* 读不到就留空，票面少印两行，不拦页面 */ }
    }
    // 保存门店自填的小票抬头信息
    async function saveStoreConfig() {
      try {
        const r = await request('/receipt-templates/store-config/setting', {
          method: 'PUT',
          body: JSON.stringify({ hours: rtStore.hours, hotline: rtStore.hotline }),
        });
        if (r) { rtStore.hours = r.hours || ''; rtStore.hotline = r.hotline || ''; rtStore.address = r.address || rtStore.address; rtStore.phone = r.phone || rtStore.phone; }
        showToast('门店信息已保存，收银台下次同步即生效');
      } catch (e) { showToast(e.message, 'error'); }
    }
