/* ===== 拆分片段：01-boot-consts.js =====
   本段：启动兜底计时器、全局常量（支付通道、主题色、菜单表、图标、流程图类型）与小工具函数
   说明：本文件与同目录其它片段是按原 app.js 顺序切开的同一段代码，共享 setup() 的同一个闭包，
        不是 ES 模块；末尾不能单独加 import/export。拼接顺序 = 文件名前缀顺序，
        由 tools/build-app.js 汇总成 public/vendor/app.js，不要直接改生成物。 */
/* 启动兜底：12 秒还没挂载完（脚本 404 / 接口超时 / 模板编译卡住），
   提示重试，避免页面一直停在未编译的 {{ }} 状态 */
window.__bootTimer = setTimeout(function () {
  var b = document.getElementById('boot');
  if (b && !b.classList.contains('boot-out')) {
    var e = document.getElementById('bootErr');
    if (e) e.hidden = false;
    var s = b.querySelector('.boot-sub');
    if (s) s.textContent = '加载时间过长…';
  }
}, 12000);

const { createApp, ref, reactive, computed, watch, watchEffect, onMounted, onUnmounted, nextTick, getCurrentInstance } = Vue;

const API = '/api';

// 供应商类型：经销 / 代销 / 联营 / 租赁
const SUPPLIER_TYPES = [
  { value: 1, name: '购销', desc: '买断经营，货款两清' },
  { value: 2, name: '代销', desc: '售后结算，滞销可退' },
  { value: 3, name: '联营', desc: '扣点结算，供应商自营' },
  { value: 4, name: '租赁', desc: '场地租赁，收取租金' },
];
// ---------------------------------------------------------------------------
// 付款通道调色板（跟主题色同族，靠明暗差区分通道）
// 1.54.11 起不再写死品牌色。原来现金那条借用了默认主题色（薄荷青），换成葡萄紫之类的
// 主题后，付款占比图里会孤零零留一条绿，点开收款弹窗时那一块颜色也和主界面不一样，
// 看着像没换肤。现在统一从 --primary 派生：tone 为正混白变浅、为负混黑变深、0 就是主色本身。
// 新增通道时在清单里加一行并挑个没被占用的 tone，别在别处再散写十六进制色值。
// ---------------------------------------------------------------------------
const CHANNELS = [
  { key: 'wechat', name: '微信支付', tone: -36 },
  { key: 'alipay', name: '支付宝', tone: -52 },
  { key: 'cash', name: '现金', tone: 0 },
  { key: 'card', name: '银行卡', tone: -66 },
  { key: 'balance', name: '储值', tone: 48 },
  { key: 'jucai', name: '巨彩付', tone: -22, scan: true },
  { key: 'congmingpay', name: '萤火虫', tone: 64, scan: true },
  { key: 'taimi', name: '太米积分', tone: 30 },
  // 鲸有米：OEM 的太米，独立通道、独立台账（后台启用了才在收银台出现）
  { key: 'jingyoumi', name: '鲸有米', tone: 78 },
  // 券/积分/其他：后台流水、交班里会出现这三种记账，要能显示中文名
  { key: 'coupon', name: '优惠券', tone: 14 },
  { key: 'points', name: '积分', tone: -82 },
  { key: 'other', name: '其他', tone: -8 },
];
// 主题色调档：tone 为正把主色混白变浅、为负混黑变深，0 原样返回主色
// 返回的是 CSS 表达式而不是十六进制，所以只能用在 style 里（SVG 的 fill/stroke 也要走 style，写在属性上不认 var）
function themeShade(tone) {
  const t = typeof tone === 'number' ? tone : 40;
  if (t === 0) return 'var(--primary)';
  return t > 0
    ? 'color-mix(in srgb, var(--primary) ' + (100 - t) + '%, #ffffff)'
    : 'color-mix(in srgb, var(--primary) ' + (100 + t) + '%, #000000)';
}
// 通道 key → 颜色。后台自定义的通道不在清单里，给个中间档，保证也是同族色
function channelToneColor(key) {
  const c = CHANNELS.find((x) => x.key === key);
  return themeShade(c ? c.tone : 40);
}
// 取不到通道色时的兜底：中性灰，避免出现「说不清是什么通道」的杂色
const CHANNEL_FALLBACK = 'var(--muted-2)';

/**
 * 通道类型：收付款方式的「收款逻辑」由它决定，名称只是商户给顾客看的叫法。
 * 同一类型能挂多个名称（现金 / 美元 / 港币 都按 cash 收钱），在线通道必须走各自网关。
 * 与后端 organization.service.ts 的 CHANNEL_TYPES 一一对应，新增类型两边一起加。
 */
const CHANNEL_TYPE_OPTIONS = [
  { value: 'cash', name: '现金', hint: '按现金收钱，可加汇率折外币', group: '店内收付' },
  { value: 'member', name: '会员储值', hint: '扣会员余额', group: '店内收付' },
  { value: 'bank', name: '银行卡', hint: '刷卡/转账，线下确认', group: '店内收付' },
  { value: 'other', name: '其他（线下收款）', hint: '只要记一笔账', group: '店内收付' },
  { value: 'coupon', name: '优惠券', hint: '券核销抵扣', group: '店内收付' },
  { value: 'points', name: '积分', hint: '积分抵扣', group: '店内收付' },
  { value: 'wechat', name: '微信', hint: '微信扫码/付款码', group: '在线通道' },
  { value: 'alipay', name: '支付宝', hint: '支付宝扫码/付款码', group: '在线通道' },
  { value: 'jucai', name: '巨彩付', hint: '调巨彩付网关收款', group: '在线通道' },
  { value: 'congmingpay', name: '萤火虫', hint: '调萤火虫网关收款', group: '在线通道' },
  { value: 'taimi', name: '太米积分', hint: '扣太米积分', group: '在线通道' },
  { value: 'jingyoumi', name: '鲸有米', hint: '扣鲸有米积分', group: '在线通道' },
];
// 收付方式类型 code → 中文名（查不到就原样回显 code）
const channelTypeName = (t) => (CHANNEL_TYPE_OPTIONS.find((x) => x.value === t) || {}).name || '未设置';
/** 下拉用：按「店内收付 / 在线通道」分组 */
const channelTypeGroups = (() => {
  const groups = [];
  for (const o of CHANNEL_TYPE_OPTIONS) {
    let g = groups.find((x) => x.group === o.group);
    if (!g) { g = { group: o.group, items: [] }; groups.push(g); }
    g.items.push(o);
  }
  return groups;
})();

// 外观主题色（马卡龙色系）：与 style.css 的 html[data-accent="..."] 一一对应
const THEME_ACCENTS = [
  { key: 'mint', name: '薄荷青', color: '#0e9f8a' },
  { key: 'sakura', name: '樱花粉', color: '#d9648a' },
  { key: 'lavender', name: '薰衣草', color: '#8172dc' },
  { key: 'sky', name: '海盐蓝', color: '#3f8fd9' },
  { key: 'matcha', name: '抹茶绿', color: '#4d9e68' },
  { key: 'peach', name: '蜜桃橙', color: '#d96f45' },
  { key: 'butter', name: '奶油黄', color: '#b0861c' },
  { key: 'grape', name: '葡萄紫', color: '#9a5fb8' },
];

// ---------------------------------------------------------------------------
// 全局日期 / 数量小工具（1.37.0 收口）
// 原来 todayStr 在 06 / 09b / 20 各写一份、fmtDate 在 07b 单独一份、fmtDateTime 在 10 单独一份，
// 口径靠人肉对齐，改一处就容易漏，这里统一成一份，别处只调用不要重写。
// 全部用 function 声明（会整体提升），所以后面片段不管在哪调用都能拿到。
// 一律按本机本地时区换算，不用 toISOString —— 那个按 UTC 走，东八区会差一天。
// ---------------------------------------------------------------------------
/** 今天：YYYY-MM-DD（表单默认值、当天区间都用它） */
function todayStr() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
/** 任意日期值 → YYYY-MM-DD；空值返回 '-'，非法值原样截 10 位兜底（列表、打印、券有效期统一用它） */
function fmtDate(v) {
  if (!v) return '-';
  const d = new Date(v);
  if (isNaN(d.getTime())) return String(v).slice(0, 10);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
/** 任意日期值 → YYYY-MM-DD HH:mm；空值返回 '-'，非法值原样截 16 位兜底 */
function fmtDateTime(v) {
  if (!v) return '-';
  const d = new Date(v);
  if (isNaN(d.getTime())) return String(v).replace('T', ' ').slice(0, 16);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 名称拼音首字母（商品助记码兜底，与 scripts/backfill-product-mnemonic.js 同一套规则） */
const PY_LETTERS = 'ABCDEFGHJKLMNOPQRSTWXYZ';
const PY_BOUNDS = ['阿', '八', '擦', '搭', '蛾', '发', '噶', '哈', '击', '喀', '拉', '妈', '拿', '哦', '啪', '期', '然', '撒', '塌', '挖', '昔', '压', '匝'];
let _pyCollator = null;
// 中文取拼音首字母做搜索匹配（Intl.Collator 打底，异常时返回空串不影响搜索）
function pinyinInitialsOf(text) {
  try {
    if (!_pyCollator) _pyCollator = new Intl.Collator('zh-Hans-CN', { sensitivity: 'base' });
    let out = '';
    for (const ch of String(text == null ? '' : text)) {
      if (/[A-Za-z0-9]/.test(ch)) out += ch.toUpperCase();
      else if (/[\u4e00-\u9fa5]/.test(ch)) {
        if (_pyCollator.compare(ch, PY_BOUNDS[0]) < 0) continue;
        for (let i = 0; i < PY_BOUNDS.length; i += 1) {
          if (_pyCollator.compare(ch, PY_BOUNDS[i]) >= 0) out += PY_LETTERS[i];
          else break;
        }
      }
    }
    return out.slice(0, 20);
  } catch (e) { return ''; }
}

// 菜单严格按《收银系统功能与技术框架文档》第 3.2 / 4.2 章的功能大类整理
// perm：进入该页面需要的权限码；侧边栏与页面访问都按它过滤（超级管理员不受限）
// 决策分析报表清单（与后端 GET /api/analysis/meta 一一对应）
// 每组第一项是分组标题，点不进去，只用来给 50 多张报表分段
const ANALYSIS_REPORTS = [
  ['销售报表', [
    ['salesDetail', '销售明细流水'],
    ['productRank', '商品销售排行'],
    ['categorySales', '类别销售汇总'],
    ['brandSales', '品牌销售汇总'],
    ['supplierSales', '供应商销售汇总'],
    ['hourSales', '时段销售分析'],
    ['weekdaySales', '星期销售分析'],
    ['cashierSales', '收银员业绩'],
    ['paymentSummary', '支付方式汇总'],
    ['memberVsWalkin', '会员与散客对比'],
    ['ticketDist', '客单价区间分布'],
    ['refundDetail', '退款明细'],
    ['orderSource', '单据来源分析'],
    ['dailyTrend', '每日销售趋势'],
    ['gradeProfit', '生鲜分级毛利'],
  ]],
  ['库存报表', [
    ['stockNow', '库存现况表'],
    // 1.46.0：按批次看结存、批价、入库时间与来源单，先进先出扣得对不对一眼可查
    ['batchStock', '批次结存表'],
    ['stockByCategory', '库存金额分布'],
    ['abcAnalysis', '商品 ABC 分析'],
    ['turnOver', '库存周转分析'],
    ['lossReport', '报损汇总'],
    ['inOutCompare', '进销对比分析'],
  ]],
  ['七大异常', [
    ['abnNegativeStock', '异常01 负库存'],
    ['abnSlowMoving', '异常02 滞销商品'],
    ['abnOverStock', '异常03 超储商品'],
    ['abnOutOfStock', '异常04 断货商品'],
    ['abnNegativeProfit', '异常05 负毛利商品'],
    ['abnZeroSales', '异常06 零销售商品'],
    ['abnExpiring', '异常07 临期过期'],
  ]],
  ['促销报表', [
    ['promoEffect', '促销效果分析'],
    ['promoItemSales', '促销商品动销'],
    ['discountSummary', '优惠汇总'],
    ['discountDetail', '折扣明细'],
    ['couponUse', '优惠券核销'],
    ['giftIssue', '赠品发放'],
  ]],
  ['会员报表', [
    ['memberRank', '会员消费排行'],
    ['memberGrowth', '会员新增趋势'],
    ['memberLevelMix', '会员等级分布'],
    ['memberRecharge', '储值充值消费'],
    ['memberPoints', '积分发放使用'],
    ['memberRepurchase', '会员复购分析'],
  ]],
  ['采购报表', [
    ['purchaseSummary', '采购汇总'],
    ['purchaseDetail', '采购明细'],
    ['purchaseReturn', '采购退货汇总'],
    ['supplierRank', '供应商供货排行'],
    ['priceTrend', '进价波动'],
  ]],
  ['批发报表', [
    ['wsSummary', '批发销售汇总'],
    ['wsCustomerRank', '批发客户排行'],
    ['wsProfit', '批发毛利分析'],
    ['wsReturn', '批发退货汇总'],
  ]],
  ['财务报表', [
    ['profitDaily', '每日毛利表'],
    ['ledgerSummary', '往来账汇总'],
    ['shiftReport', '交班对账报表'],
  ]],
];

const MENU_GROUPS = [
  { key: 'productFiles', name: '商品管理', items: [
    { name: '商品档案', page: 'products', perm: 'product:list' },
    { name: '商品类别', page: 'categories', perm: 'product:category' },
    { name: '商品品牌', page: 'brands', perm: 'product:brand' },
    { name: '商品单位', page: 'units', perm: 'product:unit' },
    { name: '经营范围', page: 'bizScopes', perm: 'product:setting' },
    { name: '商品设置', page: 'productSettings', perm: 'product:setting', hidden: true },
    { name: '商品状态设置', page: 'productStatusSetting', perm: 'product:setting', hidden: true },
    { name: '生产加工', page: 'processOrders', perm: 'process:list' },
    { name: '商品转供应商单', page: 'productTransfers', perm: 'product:transfer' },
  ]},
  { key: 'archives', name: '档案管理', items: [
    { name: '门店档案', page: 'stores', perm: 'store:list' },
    { name: '仓库信息', page: 'warehouses', perm: 'warehouse:list' },
    { name: '收付款方式', page: 'paymentMethods', perm: 'payment:method' },
    { name: 'POS 管理', page: 'posManagement', perm: 'pos:manage', hidden: true },
  ]},
  { key: 'retail', name: '零售管理', items: [
    { name: '前台销售流水', page: 'orders', perm: 'order:list' },
    { name: '退单/退款管理', page: 'refunds', perm: 'refund:list' },
    { name: '支付核对', page: 'payPending', perm: 'pos:sell' },
    { name: '交班管理', page: 'shiftList', perm: 'shift:list' },
    { name: '促销方案', page: 'promotion', perm: 'promotion:list' },
    { name: '销售汇总', page: 'salesSummary', perm: 'report:sales' },
    { name: '调价单', page: 'priceChange', perm: 'retail:price' },
    { name: '小票模板', page: 'receiptTemplates', perm: 'receipt:template' },
    { name: '顾客评价', page: 'receiptReviews', perm: 'receipt:review' },
    { name: '兑奖台账', page: 'prizeRecords', perm: 'prize:record' },
    // 1.33.0：断网收的单在服务端有个队列，失败的一直躺着没人知道。给它一个能看的页面：
    // 有多少单没成功、为什么、能不能强制同步（降级入账）。
    { name: '离线单同步', page: 'offlineQueue', perm: 'pos:sync' },
  ]},
  { key: 'purchase', name: '采购管理', items: [
    { name: '供应商档案', page: 'suppliers', perm: 'supplier:list' },
    { name: '采购订单', page: 'purchaseOrders', perm: 'purchase:order' },
    { name: '采购入库单', page: 'purchaseReceive', perm: 'purchase:receive' },
    { name: '采购退货单', page: 'purchaseReturns', perm: 'purchase:return' },
  ]},
  { key: 'stock', name: '库存管理', items: [
    { name: '库存台账', page: 'inventory', perm: 'inventory:list' },
    { name: '库存查询', page: 'stockQuery', perm: 'inventory:list' },
    { name: '库存流水', page: 'stockFlows', perm: 'inventory:flow' },
    { name: '库存预警', page: 'stockAlerts', perm: 'inventory:alert' },
    { name: '库存盘点单', page: 'stockChecks', perm: 'inventory:check' },
    { name: '盘点差异单', page: 'stockCheckDiff', perm: 'inventory:check' },
    { name: '快速盘点', page: 'stockQuickCheck', perm: 'stock:quick' },
    { name: '其他入库单', page: 'otherIn', perm: 'inventory:other' },
    { name: '其他出库单', page: 'otherOut', perm: 'inventory:other' },
  ]},
  { key: 'distribution', name: '连锁配送', items: [
    { name: '门店要货申请单', page: 'distributionRequests', perm: 'distribution:request' },
    { name: '节日备货档案', page: 'holidays', perm: 'distribution:request' },
    { name: '配送单', page: 'distributions', perm: 'distribution:deliver' },
    { name: '调拨单', page: 'transfers', perm: 'distribution:transfer' },
    { name: '配送差异', page: 'distributionDiffs', perm: 'distribution:diff' },
  ]},
  { key: 'wholesale', name: '批发管理', items: [
    { name: '客户资料', page: 'wholesaleCustomers', perm: 'wholesale:customer' },
    { name: '客户等级', page: 'wholesaleLevels', perm: 'wholesale:customer' },
    { name: '批发订单', page: 'wholesaleOrders', perm: 'wholesale:order' },
    { name: '发货出库', page: 'wholesaleShipping', perm: 'wholesale:ship' },
    { name: '批发退货', page: 'wholesaleReturns', perm: 'wholesale:return' },
    // 客户赊账（1.34.0）：额度 / 应收对账 / 收款登记
    { name: '客户赊账', page: 'wholesaleCredit', perm: 'wholesale:order' },
  ]},
  { key: 'member', name: '会员管理', items: [
    { name: '会员资料', page: 'members', perm: 'member:list' },
    { name: '会员类别', page: 'memberCategories', perm: 'member:category' },
    { name: '次卡模板', page: 'timesCardTemplates', perm: 'member:timescard:template' },
    { name: '会员次卡', page: 'timesCards', perm: 'member:timescard:view' },
    { name: '会员设置', page: 'memberSettings', perm: 'member:setting' },
    { name: '优惠券', page: 'coupons', perm: 'member:coupon' },
    { name: '卡充值', page: 'memberRecharge', perm: 'member:recharge' },
    { name: '积分规则', page: 'points', perm: 'member:points' },
    { name: '礼品卡', page: 'giftCards', perm: 'member:gift' },
  ]},
  { key: 'settlement', name: '结算管理', items: [
    { name: '供应商结算单', page: 'supplierStatements', perm: 'settlement:supplier' },
    { name: '门店结算单', page: 'storeStatements', perm: 'settlement:store' },
    { name: '往来账查询', page: 'settleLedger', perm: 'settlement:ledger' },
    { name: '员工扣款', page: 'staffDeductions', perm: 'prize:deduction' },
  ]},
  // 财务中心：统一账务台账（每个业务动作落一条可对账的流水）+ 单据流转轨迹。
  // 单独立组而不是塞进「结算管理」，因为结算管的是往来对账（供应商/门店），
  // 这里管的是钱怎么进怎么出、每张单走到哪一步，口径不同。
  { key: 'finance', name: '财务中心', items: [
    { name: '账务中心', page: 'financeCenter', perm: 'finance:ledger' },
    // 现金侧单据（1.48.0）：门店日结现金存银行、门店收支登记、门店总收对账。
    // 菜单码仍是「账务中心」finance:ledger（能进页面就能开单）；1.51.0 起审核/反审核、
    // 作废在按钮上另看 finance:cash:audit / finance:cash:void，升级时老角色已自动补授，
    // 要分离权责在角色管理里把这几个按钮摘掉即可。
    { name: '门店存款单', page: 'storeDeposits', perm: 'finance:ledger' },
    { name: '门店收支单', page: 'storeCashBills', perm: 'finance:ledger' },
    { name: '总收对账', page: 'storeReconcile', perm: 'finance:ledger' },
    { name: '单据流转', page: 'docFlow', perm: 'system:log' },
  ]},
  { key: 'analysis', name: '决策分析', items: [
    { name: '基础报表', page: '', perm: 'report:analysis', isGroup: true },
    { name: '进销存日报', page: 'inventorySummary', perm: 'report:daily' },
    { name: '进销存月报', page: 'inventoryMonthly', perm: 'report:monthly' },
    { name: '销售分析', page: 'salesAnalysis', perm: 'report:analysis' },
    { name: '会员分析', page: 'memberAnalysis', perm: 'report:member' },
    ...ANALYSIS_REPORTS.flatMap(([group, list]) => [
      { name: group, page: '', perm: 'report:analysis', isGroup: true },
      ...list.map(([key, name]) => ({ name, page: 'rc:' + key, perm: 'report:analysis' })),
    ]),
  ]},
  { key: 'system', name: '系统管理', items: [
    { name: '设置中心', page: 'settingsCenter', perm: 'system:config' },
    // 自定义字段：客户自己给商品/会员加字段（存 sys_custom_field + ext_json），加字段不用再改表发版
    { name: '自定义字段', page: 'customField', perm: 'system:config' },
    { name: '常用软件下载', page: 'softwareDownload', perm: null },
    { name: '用户管理', page: 'users', perm: 'system:user' },
    { name: '日志中心', page: 'logCenter', perm: 'system:log' },
    { name: '收银操作日志', page: 'cashierLog', perm: 'system:log' },
    { name: '积分台账', page: 'taimiLog', perm: 'taimi:audit' },
    { name: '系统升级', page: 'upgradeCenter', perm: 'system:config' },
    // 开放接口（1.42.0）：给第三方（美团/抖音/连接器）发 app_id + 密钥做只读对接
    { name: '开放接口', page: 'openApi', perm: 'system:config' },
    { name: '初始化设置', page: 'initSetting', perm: 'system:init', hidden: true },
    { name: '打印模板', page: 'printTemplates', perm: 'system:config', hidden: true },
  ]},
];

// 二级分组标注：给分组内的子项记上所属组名与数量，浮层里点组名才展开
MENU_GROUPS.forEach((g) => {
  let cur = '';
  g.items.forEach((it) => {
    if (it.isGroup) cur = it.name;
    else if (cur) it.sub = cur;
  });
  g.items.filter((it) => it.isGroup).forEach((gr) => {
    gr.count = g.items.filter((it) => !it.isGroup && it.sub === gr.name).length;
  });
});
const MENU_ICONS = {
  productFiles: ['M20 7 12 3 4 7v10l8 4 8-4V7z', 'M4 7l8 4 8-4', 'M12 11v10'],
  archives: ['M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
  retail: ['M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.6L21 8H6', 'M9 20a1 1 0 1 0 2 0a1 1 0 1 0-2 0', 'M17 20a1 1 0 1 0 2 0a1 1 0 1 0-2 0'],
  purchase: ['M3 6h11v10H3z', 'M14 10h4l3 3v3h-7z', 'M7 18a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0-3', 'M18 18a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0-3'],
  stock: ['M3 10 12 4l9 6v10H3z', 'M7 20v-7h10v7', 'M7 16h10'],
  distribution: ['M4 7h12', 'M13 4l3 3-3 3', 'M20 17H8', 'M11 14l-3 3 3 3'],
  wholesale: ['M4 9h16l-1-5H5z', 'M4 9v11h16V9', 'M9 20v-6h6v6'],
  member: ['M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2', 'M17 4a4 4 0 0 1 0 8', 'M18 14a5 5 0 0 1 4 5v2'],
  settlement: ['M6 3h12v18l-3-2-3 2-3-2-3 2z', 'M9 8l3 4 3-4', 'M9 13h6', 'M9 16h6'],
  // 财务中心：账本 + 对勾（台账/对账）；单据流转用流程箭头（见 docFlow 页内 svg）
  finance: ['M5 3h11l4 4v14H5z', 'M8 9h8', 'M8 13h8', 'M8 17h5', 'M16 3v4h4'],
  analysis: ['M4 20V10', 'M10 20V4', 'M16 20v-7', 'M21 20H3'],
  system: ['M12 3v3', 'M12 18v3', 'M3 12h3', 'M18 12h3', 'M6 6l2 2', 'M16 16l2 2', 'M18 6l-2 2', 'M8 16l-2 2', 'M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0'],
};

const PAGE_TITLES = MENU_GROUPS.reduce((map, g) => {
  g.items.forEach((i) => { map[i.page] = i.name; });
  return map;
}, {});

// 页面 → 权限码：登录后按角色权限过滤菜单，并拦截无权限的页面访问
const PAGE_PERMS = {};
MENU_GROUPS.forEach((g) => {
  g.items.forEach((i) => { if (!PAGE_PERMS[i.page]) PAGE_PERMS[i.page] = i.perm; });
});
// 仪表盘对所有人开放；用户管理下的三个页签分别校验
PAGE_TITLES['dashboard'] = '首页';
PAGE_PERMS['dashboard'] = null;
// 报表中心是一个通用页，具体报表靠 rc:<key> 切换，标题跟着报表名走
PAGE_TITLES['reportCenter'] = '报表中心';
PAGE_PERMS['reportCenter'] = 'report:analysis';

const FLOW_TYPES = [
  { value: 1, text: '采购入库' }, { value: 2, text: '采购退货' },
  { value: 3, text: '销售出库' }, { value: 4, text: '销售退单' },
  { value: 5, text: '其他入库' }, { value: 6, text: '其他出库' },
  { value: 7, text: '报损' }, { value: 8, text: '转仓出' },
  { value: 9, text: '转仓入' }, { value: 10, text: '成本调价' }, { value: 11, text: '盘盈盘亏' },
];

// 统一分页组件：页码 +/- 2、省略号、每页条数、跳至、已选条数
// 约定：selected / all 是可选能力，不传就和原来完全一样，老页面不用改一行
const Pager = {
  props: {
    page: { type: Number, default: 1 },
    size: { type: Number, default: 20 },
    total: { type: Number, default: 0 },
    // 已勾选条数：只有多选列表传，传了才显示「已选 N 条」
    selected: { type: Number, default: null },
    // 「全部」档：父组件必须能处理 size=0（一页取全部），不传就没有这一档
    all: { type: Boolean, default: false },
    // 量词：单据列表习惯说「张」、商品与库存说「项」、流水说「笔」。
    // 默认「条」保持老页面一字不变；页面自己左侧再写一遍「共 N 张」的要删掉，
    // 否则同一行会出现两个总数、且单位不一致。
    unit: { type: String, default: '条' },
    // 列表请求是否在途：传了才把「共 0 条 / 第 1 / 1 页」换成长短号占位。
    // 为什么需要：表格区已经显示「正在加载…」，但同一行分页条还写着「共 0 条」，
    // 慢查询时用户照样会以为数据没了；不传就保持老页面一字不变。
    busy: { type: Boolean, default: false },
  },
  emits: ['update:page', 'update:size'],
  setup(props, { emit }) {
    // size=0 表示「全部」：此时只有一页，用 total 当分母，避免除以 0 得出 NaN 页
    const pageSize = computed(() => (props.size > 0 ? props.size : Math.max(1, props.total || 1)));
    const totalPages = computed(() => Math.max(1, Math.ceil((props.total || 0) / pageSize.value)));
    const pageList = computed(() => {
      const tp = totalPages.value;
      const cur = Math.min(Math.max(1, props.page || 1), tp);
      const set = new Set([1, tp, cur - 2, cur - 1, cur, cur + 1, cur + 2]);
      const nums = [...set].filter((n) => n >= 1 && n <= tp).sort((a, b) => a - b);
      const out = [];
      nums.forEach((n, i) => {
        if (i > 0 && n - nums[i - 1] > 1) out.push('...');
        out.push(n);
      });
      return out;
    });
    // 分页跳转：只在 1~总页数之间才真正切页
    function go(p) { if (p >= 1 && p <= totalPages.value) emit('update:page', p); }
    // 改每页条数后回到第 1 页，由父组件重新取数
    // 坑：0 是合法值（全部），不能用 `|| 20` 兜底，否则选「全部」会被打回 20 条
    function onSize(e) {
      const n = Number(e.target.value);
      emit('update:size', n === 0 ? 0 : (n || 20));
      emit('update:page', 1);
    }
    // 跳至输入：回车或失焦才动作，非法值（空/0/超界）一律不动，并把输入框清空
    const jumpVal = ref('');
    function doJump() {
      const n = parseInt(jumpVal.value, 10) || 0;
      jumpVal.value = '';
      if (n >= 1 && n <= totalPages.value && n !== (props.page || 1)) emit('update:page', n);
    }
    return { totalPages, pageList, go, onSize, jumpVal, doJump };
  },
  template: `<div class="pager">
    <span v-if="busy" class="pager-busy">共 … {{ unit }}</span>
    <span v-else>共 {{ total }} {{ unit }}</span>
    <span v-if="selected !== null" class="pager-selected">已选 {{ selected }} {{ unit }}</span>
    <button :disabled="busy || page<=1" @click="go(1)">首页</button>
    <button :disabled="busy || page<=1" @click="go(page-1)">上一页</button>
    <template v-if="busy">
      <button disabled>1</button>
    </template>
    <template v-else>
      <template v-for="(p,i) in pageList" :key="i">
        <span v-if="p==='...'" class="pager-ellipsis">…</span>
        <button v-else :class="{'pager-active':p===page}" @click="go(p)">{{ p }}</button>
      </template>
    </template>
    <button :disabled="busy || page>=totalPages" @click="go(page+1)">下一页</button>
    <button :disabled="busy || page>=totalPages" @click="go(totalPages)">末页</button>
    <select :value="size" @change="onSize"><option :value="10">10 条/页</option><option :value="20">20 条/页</option><option :value="50">50 条/页</option><option :value="100">100 条/页</option><option v-if="all" :value="0">全部</option></select>
    <span class="pager-jump">跳至<input v-model="jumpVal" inputmode="numeric" @keyup.enter="doJump" @blur="doJump">页</span>
    <span v-if="busy" class="pager-busy">第 — / — 页</span>
    <span v-else>第 {{ page }} / {{ totalPages }} 页</span>
  </div>`,
};

/**
 * 统一日期选择器（替代原生 input[type=date]）
 * - 显示固定 YYYY-MM-DD，不再出现 yyyy/mm/dd 这种半截占位
 * - 点输入框弹出自己画的日历，可选今天 / 清空 / 翻年翻月
 * - month-only 时只选年月（值 YYYY-MM）
 * - 空值默认显示「不限」，需要默认今天的字段加 default-today
 */
const DatePick = {
  inheritAttrs: false,
  props: {
    modelValue: { type: String, default: '' },
    placeholder: { type: String, default: '不限' },
    clearable: { type: Boolean, default: true },
    disabled: { type: Boolean, default: false },
    readonly: { type: Boolean, default: false },
    monthOnly: { type: Boolean, default: false },
    defaultToday: { type: Boolean, default: false },
    // 双联区间模式（2026-12-30）：v-model 收起日、v-model:range-end 收止日，
    // 弹层左侧是快捷项（今天/昨天/本周/上周/近一周/本月/上月/近一月/近三月），中间并排两个月历，底部清空/确定
    range: { type: Boolean, default: false },
    rangeEnd: { type: String, default: '' },
  },
  emits: ['update:modelValue', 'update:rangeEnd', 'change'],
  setup(props, { emit, attrs }) {
    const open = ref(false);
    const wrap = ref(null);
    const pos = ref({ left: 0, top: 0, width: 0 });
    const viewY = ref(new Date().getFullYear());
    const viewM = ref(new Date().getMonth() + 1);
    // 右半边日历的视图（区间模式固定比左边晚一个月）
    const rightY = ref(new Date().getFullYear());
    const rightM = ref(new Date().getMonth() + 1);
    // 区间还没「确定」之前的临时起止，点确定才提交，避免边点边触发查询
    const tStart = ref('');
    const tEnd = ref('');
    // 补零成两位：3 → 03
    const pad = (x) => String(x).padStart(2, '0');
    // Date → YYYY-MM-DD（走本地时区，不用 toISOString 免得差一天）
    const fmt = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    const todayStr = fmt(new Date());
    const text = computed(() => props.modelValue || '');
    // 区间模式的输入框显示「起 - 止」，缺一头就用 … 占位，别显示成半截
    const rangeText = computed(() => {
      const a = props.modelValue || '';
      const b = props.rangeEnd || '';
      if (!a && !b) return '';
      return (a || '…') + ' - ' + (b || '…');
    });
    const shownText = computed(() => (props.range ? rangeText.value : text.value));

    // 把外部传入的日期同步到日历视图与选中态，空值回到当月
    function syncView() {
      const v = (props.range ? props.modelValue : props.modelValue) || '';
      const m = /^(\d{4})-(\d{1,2})/.exec(v);
      const now = new Date();
      const y = m ? Number(m[1]) : now.getFullYear();
      const mo = m ? Number(m[2]) : now.getMonth() + 1;
      joinWindow(y, mo);
    }
    // 左月历落在 y-mo，右月历自动接下一个自然月，翻页时两屏始终连在一起
    function joinWindow(y, mo) {
      viewY.value = y;
      viewM.value = mo;
      const nxt = new Date(y, mo, 1); // mo 是 1..12，这里直接取「下一个自然月」
      rightY.value = nxt.getFullYear();
      rightM.value = nxt.getMonth() + 1;
    }
    // 造某年某月的 42 格（周一为第一列，前后补灰）
    function buildCells(y, mo) {
      const first = new Date(y, mo - 1, 1);
      const startDow = (first.getDay() + 6) % 7; // 周一为第一列
      const out = [];
      for (let i = 0; i < 42; i++) {
        const d = new Date(y, mo - 1, 1 - startDow + i);
        out.push({ d: d.getDate(), str: fmt(d), cur: d.getMonth() + 1 === mo });
      }
      return out;
    }
    const cells = computed(() => buildCells(viewY.value, viewM.value));
    const cellsRight = computed(() => buildCells(rightY.value, rightM.value));

    const months = computed(() => {
      const out = [];
      for (let i = 1; i <= 12; i++) out.push({ m: i, str: viewY.value + '-' + pad(i) });
      return out;
    });

    const popStyle = computed(() => ({
      left: pos.value.left + 'px',
      top: pos.value.top + 'px',
      minWidth: props.range ? '0' : Math.max(240, pos.value.width) + 'px',
    }));

    // 让日历浮层贴着输入框定位，下方放不下就翻到上方（区间模式是两个月并排，尺寸更大）
    function place() {
      const el = wrap.value && wrap.value.querySelector('input');
      if (!el) return;
      const r = el.getBoundingClientRect();
      const h = props.range ? 372 : (props.monthOnly ? 250 : 316);
      const w = props.range ? 588 : 268;
      const top = r.bottom + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 4) : r.bottom + 4;
      pos.value = { left: Math.max(8, Math.min(r.left, window.innerWidth - w - 8)), top, width: r.width };
    }

    // 打开日历浮层：先同步视图再摆位置；只读/禁用状态不响应
    function show() {
      if (props.disabled || props.readonly) return;
      syncView();
      if (props.range) { tStart.value = props.modelValue || ''; tEnd.value = props.rangeEnd || ''; }
      place();
      open.value = true;
      nextTick(() => {});
    }
    // 关闭日历浮层
    function hide() { open.value = false; }

    // 点输入框和浮层以外的地方自动收起
    function onDocDown(e) {
      if (!open.value) return;
      const pop = document.querySelector('.dp-pop');
      if ((wrap.value && wrap.value.contains(e.target)) || (pop && pop.contains(e.target))) return;
      hide();
    }
    onMounted(() => {
      document.addEventListener('mousedown', onDocDown, true);
      window.addEventListener('resize', hide);
      if (props.defaultToday && !props.modelValue) emit('update:modelValue', todayStr);
    });
    onUnmounted(() => {
      document.removeEventListener('mousedown', onDocDown, true);
      window.removeEventListener('resize', hide);
    });

    // 选中日期：回写 v-model 并触发 change，然后收起浮层
    function pick(v) {
      emit('update:modelValue', v);
      emit('change', v);
      hide();
    }
    // 前后翻月，跨年自动进位/退位
    function shiftMonth(n) {
      let y = viewY.value;
      let m = viewM.value + n;
      if (m < 1) { m = 12; y--; }
      if (m > 12) { m = 1; y++; }
      viewY.value = y; viewM.value = m;
    }
    // 前后翻年
    function shiftYear(n) { viewY.value += n; }

    /** 手输：容忍 2026/1/5、20260105、2026-1-5，统一成 2026-01-05 */
    function normDate(raw) {
      const s = String(raw || '').trim();
      if (!s) return '';
      const t = s.replace(/[年月.\/]/g, '-').replace(/日/g, '').replace(/-+$/, '');
      let out = '';
      let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
      if (m) out = m[1] + '-' + pad(m[2]) + '-' + pad(m[3]);
      else if ((m = /^(\d{4})(\d{2})(\d{2})$/.exec(s))) out = m[1] + '-' + m[2] + '-' + m[3];
      else if ((m = /^(\d{4})-(\d{1,2})$/.exec(t))) out = m[1] + '-' + pad(m[2]);
      if (out && props.monthOnly) out = out.slice(0, 7);
      return out;
    }

    /** 手输单日：回写 v-model 并触发 change */
    function onType(e) {
      const raw = String(e.target.value || '').trim();
      if (!raw) { emit('update:modelValue', ''); emit('change', ''); return; }
      const out = normDate(raw);
      if (!out) { e.target.value = text.value; return; }
      emit('update:modelValue', out);
      emit('change', out);
    }

    // ---------- 双联区间：快捷项 + 两个月历 ----------
    // 区间内的日期工具：加减天、当月最后一天
    function addDays(d, n) { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() + n); return x; }
    function lastDay(y, m) { return new Date(y, m, 0).getDate(); }
    // 快捷项：口径固定成「含今天」的自然周期，全站同一套，避免各页面自己算错一天
    const quickList = computed(() => {
      const now = new Date();
      const t = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const dow = (t.getDay() + 6) % 7; // 周一 = 0
      const mon = addDays(t, -dow);         // 本周一
      const sun = addDays(mon, 6);          // 本周日
      const pMon = addDays(mon, -7);        // 上周一
      const pSun = addDays(mon, -1);        // 上周日
      const mStart = new Date(t.getFullYear(), t.getMonth(), 1);
      const mEnd = new Date(t.getFullYear(), t.getMonth(), lastDay(t.getFullYear(), t.getMonth() + 1));
      const pmStart = new Date(t.getFullYear(), t.getMonth() - 1, 1);
      const pmEnd = new Date(t.getFullYear(), t.getMonth(), 0);
      return [
        { label: '今天', start: fmt(t), end: fmt(t) },
        { label: '昨天', start: fmt(addDays(t, -1)), end: fmt(addDays(t, -1)) },
        { label: '本周', start: fmt(mon), end: fmt(sun) },
        { label: '上周', start: fmt(pMon), end: fmt(pSun) },
        { label: '近一周', start: fmt(addDays(t, -6)), end: fmt(t) },
        { label: '本月', start: fmt(mStart), end: fmt(mEnd) },
        { label: '上月', start: fmt(pmStart), end: fmt(pmEnd) },
        { label: '近一月', start: fmt(addDays(t, -29)), end: fmt(t) },
        { label: '近三月', start: fmt(addDays(t, -89)), end: fmt(t) },
      ];
    });
    // 点快捷项：只填临时起止并把日历翻到起始月，等「确定」再提交
    function applyQuick(q) {
      tStart.value = q.start;
      tEnd.value = q.end;
      const m = /^(\d{4})-(\d{1,2})/.exec(q.start);
      if (m) joinWindow(Number(m[1]), Number(m[2]));
    }
    // 点日：第一次定起日，第二次定止日（倒着点自动对调），再点重开区间
    function pickRangeDay(str) {
      if (!tStart.value || (tStart.value && tEnd.value)) { tStart.value = str; tEnd.value = ''; return; }
      if (str < tStart.value) { tEnd.value = tStart.value; tStart.value = str; }
      else tEnd.value = str;
    }
    // 日历格子的态：端点实心、区间内浅底、今天描边、非本月变灰
    function dayCls(c) {
      const on = (tStart.value && c.str === tStart.value) || (tEnd.value && c.str === tEnd.value);
      const inBand = !!(tStart.value && tEnd.value && c.str > tStart.value && c.str < tEnd.value);
      return { 'dp-other': !c.cur, 'dp-today': c.str === todayStr, 'dp-on': !!on, 'dp-in': inBand };
    }
    // 区间模式的「确定」：一次提交起止，只触发一次 change，页面只查一次
    function applyRange() {
      const a = tStart.value || '';
      const b = tEnd.value || '';
      emit('update:modelValue', a);
      emit('update:rangeEnd', b);
      emit('change', { start: a, end: b });
      hide();
    }
    // 区间模式的「清空」：起止都置空
    function clearRange() {
      tStart.value = '';
      tEnd.value = '';
      emit('update:modelValue', '');
      emit('update:rangeEnd', '');
      emit('change', { start: '', end: '' });
      hide();
    }
    // 区间手输：从一段文字里抠出两个日期，支持「2026-12-01 - 2026-12-30」「20261201~20261230」
    function onTypeRange(e) {
      const raw = String(e.target.value || '').trim();
      if (!raw) { clearRangeKeepOpen(); return; }
      const hits = raw.match(/\d{4}[-/.]\d{1,2}([-/.]\d{1,2})?|\d{8}/g) || [];
      const a = normDate(hits[0] || '');
      const b = normDate(hits[1] || '');
      if (!a) { e.target.value = rangeText.value; return; }
      emit('update:modelValue', a);
      emit('update:rangeEnd', b);
      emit('change', { start: a, end: b });
    }
    // 手输清空时不要收弹层（用户可能还要点日期）
    function clearRangeKeepOpen() {
      emit('update:modelValue', '');
      emit('update:rangeEnd', '');
      emit('change', { start: '', end: '' });
    }
    // 区间翻页：两屏一起移，始终是相邻两个月
    function shiftWindow(n) {
      const d = new Date(viewY.value, viewM.value - 1 + n, 1);
      joinWindow(d.getFullYear(), d.getMonth() + 1);
    }

    return {
      open, wrap, pos, viewY, viewM, rightY, rightM, cells, cellsRight, months, popStyle, text, shownText, rangeText,
      todayStr, pad, show, hide, pick, shiftMonth, shiftYear, onType, onTypeRange, attrs,
      tStart, tEnd, quickList, applyQuick, pickRangeDay, dayCls, applyRange, clearRange, shiftWindow,
    };
  },
  template: `<span class="dp" :class="{ 'dp-range-wrap': range }" ref="wrap">
    <input class="dp-input" :value="shownText" :placeholder="range ? '不限' : placeholder" :disabled="disabled"
           v-bind="attrs" @focus="show" @click="show" @change="range ? onTypeRange($event) : onType($event)"
           @keydown.enter.prevent="range ? applyRange() : hide()">
    <Teleport to="body">
      <div v-if="open" class="dp-pop" :class="{ 'dp-pop-range': range }" :style="popStyle" @mousedown.prevent>
        <!-- 双联区间：左快捷项 + 两个相邻月历 + 底部清空/确定 -->
        <div v-if="range" class="dp-range-body">
          <div class="dp-quick">
            <button type="button" v-for="q in quickList" :key="q.label" class="dp-quick-btn"
                    :class="{ on: tStart === q.start && tEnd === q.end }" @click="applyQuick(q)">{{ q.label }}</button>
          </div>
          <div class="dp-cals">
            <div class="dp-cal">
              <div class="dp-head">
                <button type="button" class="dp-nav" @click="shiftWindow(-12)">«</button>
                <button type="button" class="dp-nav" @click="shiftWindow(-1)">‹</button>
                <span class="dp-title">{{ viewY }} 年 {{ pad(viewM) }} 月</span>
                <button type="button" class="dp-nav" @click="shiftWindow(1)">›</button>
                <button type="button" class="dp-nav" @click="shiftWindow(12)">»</button>
              </div>
              <div class="dp-week">
                <span v-for="w in ['一','二','三','四','五','六','日']" :key="w">{{ w }}</span>
              </div>
              <div class="dp-days">
                <button type="button" v-for="(c,i) in cells" :key="'l'+i" class="dp-day" :class="dayCls(c)"
                        @click="pickRangeDay(c.str)">{{ c.d }}</button>
              </div>
            </div>
            <div class="dp-cal">
              <div class="dp-head">
                <button type="button" class="dp-nav" @click="shiftWindow(-12)">«</button>
                <button type="button" class="dp-nav" @click="shiftWindow(-1)">‹</button>
                <span class="dp-title">{{ rightY }} 年 {{ pad(rightM) }} 月</span>
                <button type="button" class="dp-nav" @click="shiftWindow(1)">›</button>
                <button type="button" class="dp-nav" @click="shiftWindow(12)">»</button>
              </div>
              <div class="dp-week">
                <span v-for="w in ['一','二','三','四','五','六','日']" :key="'rw'+w">{{ w }}</span>
              </div>
              <div class="dp-days">
                <button type="button" v-for="(c,i) in cellsRight" :key="'r'+i" class="dp-day" :class="dayCls(c)"
                        @click="pickRangeDay(c.str)">{{ c.d }}</button>
              </div>
            </div>
          </div>
        </div>
        <template v-else>
          <div class="dp-head">
            <button type="button" class="dp-nav" @click="shiftYear(-1)">«</button>
            <button type="button" class="dp-nav" @click="shiftMonth(-1)">‹</button>
            <span class="dp-title">{{ viewY }} 年 {{ pad(viewM) }} 月</span>
            <button type="button" class="dp-nav" @click="shiftMonth(1)">›</button>
            <button type="button" class="dp-nav" @click="shiftYear(1)">»</button>
          </div>
          <template v-if="!$props.monthOnly">
            <div class="dp-week">
              <span v-for="w in ['一','二','三','四','五','六','日']" :key="w">{{ w }}</span>
            </div>
            <div class="dp-days">
              <button type="button" v-for="(c,i) in cells" :key="i" class="dp-day"
                      :class="{'dp-other':!c.cur,'dp-today':c.str===todayStr,'dp-on':c.str===text}"
                      @click="pick(c.str)">{{ c.d }}</button>
            </div>
          </template>
          <div class="dp-months" v-else>
            <button type="button" v-for="x in months" :key="x.m" class="dp-day dp-month"
                    :class="{'dp-on':x.str===text}" @click="pick(x.str)">{{ x.m }} 月</button>
          </div>
        </template>
        <div class="dp-foot" :class="{ 'dp-foot-range': range }">
          <template v-if="range">
            <span class="dp-range-tip">点日期选起止，或点左侧快捷项</span>
            <button type="button" class="dp-btn" @click="clearRange">清空</button>
            <button type="button" class="dp-btn dp-btn-main" @click="applyRange">确定</button>
          </template>
          <template v-else>
            <button type="button" class="dp-btn dp-btn-main" @click="pick(todayStr)">今天</button>
            <button type="button" class="dp-btn" v-if="clearable && !$props.monthOnly" @click="pick('')">清空</button>
          </template>
        </div>
      </div>
    </Teleport>
  </span>`,
};

/**
 * 查询条件条：左上角「隐藏查询条件 / 展开查询条件」，下面是条件区，右侧可放导出/打印等按钮。
 * 全站列表统一用它，避免有的页面能收、有的页面不能收。
 */
const FilterBar = {
  props: { open: { type: Boolean, default: true }, hint: { type: String, default: '' } },
  emits: ['update:open'],
  template: `<div class="fb">
    <div class="fb-bar">
      <button type="button" class="fb-toggle" @click="$emit('update:open', !open)">
        <svg class="fb-ico" :class="{ 'fb-ico-down': !open }" viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
          <path d="M2.4 7.6 6 4l3.6 3.6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
        <span>{{ open ? '隐藏查询条件' : '展开查询条件' }}</span>
      </button>
      <span class="fb-hint" v-if="hint">{{ hint }}</span>
      <div class="fb-extra"><slot name="extra"></slot></div>
    </div>
    <div class="fb-body" v-show="open"><slot></slot></div>
  </div>`,
};

/**
 * 输入即检索的选择框：默认不铺开全量下拉，用户打字过滤，选中才绑定 id。
 * 传 options: [{ value, label, sub }]，空值时表示「全部」。
 */
const Typeahead = {
  props: {
    modelValue: { default: '' },
    options: { type: Array, default: () => [] },
    placeholder: { type: String, default: '输入关键字' },
    width: { type: String, default: '100%' },
    emptyText: { type: String, default: '无匹配项，换个关键字' },
  },
  emits: ['update:modelValue', 'change'],
  setup(props, { emit }) {
    const text = ref('');
    const open = ref(false);
    const query = ref(null);
    const active = ref(0);
    const cur = computed(() => (props.options || []).find((o) => String(o.value) === String(props.modelValue)));
    watch(() => props.modelValue, () => { text.value = cur.value ? cur.value.label : ''; }, { immediate: true });
    watch(() => props.options, () => { text.value = cur.value ? cur.value.label : text.value; });
    const list = computed(() => {
      const kw = (query.value === null ? '' : String(query.value)).trim().toLowerCase();
      const all = props.options || [];
      const arr = kw
        ? all.filter((o) => `${o.label || ''} ${o.sub || ''} ${o.code || ''}`.toLowerCase().includes(kw))
        : all;
      return arr.slice(0, 60);
    });
    // 获得焦点就展开全部选项（查询词清空）
    function focus() { query.value = ''; open.value = true; active.value = 0; }
    // 输入即过滤，并清掉之前选中的值（改字等于换条件）
    function input(e) {
      const v = e.target.value;
      text.value = v; query.value = v; open.value = true; active.value = 0;
      if (props.modelValue !== '') { emit('update:modelValue', ''); emit('change', ''); }
    }
    // 选中下拉项：显示 label、存 value，收起并清查询词
    function pick(o) {
      text.value = o.label; open.value = false; query.value = null;
      emit('update:modelValue', o.value); emit('change', o.value);
    }
    // 清空：显示与已选值一起清，并重新展开选项
    function clear() {
      text.value = ''; query.value = ''; open.value = true;
      emit('update:modelValue', ''); emit('change', '');
    }
    // 键盘操作：Esc 收起、上下键移动高亮、回车选定
    function keydown(e) {
      if (e.key === 'Escape') { open.value = false; return; }
      if (!open.value) { if (e.key === 'ArrowDown' || e.key === 'Enter') { e.preventDefault(); focus(); } return; }
      if (e.key === 'ArrowDown') { e.preventDefault(); active.value = Math.min(active.value + 1, Math.max(list.value.length - 1, 0)); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); active.value = Math.max(active.value - 1, 0); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        const o = list.value[active.value];
        if (o) pick(o); else open.value = false;
      }
    }
    // 失焦收起；有已选值却被手输清空时按取消选择处理
    function blur() {
      setTimeout(() => {
        open.value = false;
        if (!String(text.value || '').trim() && props.modelValue !== '') { emit('update:modelValue', ''); emit('change', ''); }
      }, 160);
    }
    return { text, open, list, active, focus, input, pick, clear, keydown, blur };
  },
  template: `<div class="ta" :style="{width:width}">
    <input class="ta-in" :value="text" :placeholder="placeholder" autocomplete="off"
           @focus="focus" @input="input" @keydown="keydown" @blur="blur">
    <button type="button" class="ta-x" v-if="text" @mousedown.prevent="clear" title="清空">×</button>
    <div class="ta-panel" v-if="open && list.length">
      <button type="button" class="ta-opt" v-for="(o,i) in list" :key="o.value" :class="{on:i===active}"
              @mousedown.prevent="pick(o)" @mouseenter="active=i">
        <span class="ta-opt-label">{{ o.label }}</span>
        <span class="ta-opt-sub" v-if="o.sub">{{ o.sub }}</span>
      </button>
    </div>
    <div class="ta-none" v-else-if="open">{{ emptyText }}</div>
  </div>`,
};

createApp({
  components: { Pager, FilterBar, Typeahead, DatePick },
  setup() {
