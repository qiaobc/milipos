/**
 * 演示主数据生成脚本
 * ------------------------------------------------------------------
 * 生成内容：
 *   1. 商品类别：一级 10 个 / 二级 50 个 / 三级 180 个（编码层级 01 / 0101 / 010101）
 *   2. 供应商：100 个，类型覆盖 经销 / 代销 / 联营 / 租赁
 *   3. 商品：3000 条，含 生鲜商品（称重）、生鲜分割（加工）、标准商品
 *   4. 库存：总部中心仓全量 + 两门店主仓 + 冷藏仓，并补期初入库流水（保证进销存勾稽一致）
 *
 * 用法：
 *   node scripts/seed-demo-master-data.js            # 已有本轮数据则跳过
 *   node scripts/seed-demo-master-data.js --force    # 先清掉本轮数据再重建
 */
const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const FORCE = process.argv.includes('--force');
const SKU_PREFIX = 'SK2';          // 本轮生成商品编码段，区别于原 SK1xxxxx
const SUP_CODE_PREFIX = 'SUP';     // 供应商编码 SUP001..SUP100

// ==================================================================
// 一、类目树：10 一级 / 50 二级 / 180 三级
// ==================================================================
const CATEGORY_TREE = [
  { name: '蔬菜', fresh: true, children: [
    { name: '叶菜类', children: ['小白菜', '菠菜', '生菜', '油麦菜'] },
    { name: '根茎类', children: ['土豆', '白萝卜', '胡萝卜', '山药'] },
    { name: '瓜果类', children: ['黄瓜', '西红柿', '茄子', '青椒'] },
    { name: '菌菇类', children: ['金针菇', '香菇', '平菇', '杏鲍菇'] },
    { name: '豆制品', children: ['豆腐', '豆干', '腐竹', '豆皮'] },
  ]},
  { name: '水果', fresh: true, children: [
    { name: '国产水果', children: ['苹果', '梨', '桃', '葡萄'] },
    { name: '进口水果', children: ['车厘子', '榴莲', '奇异果', '牛油果'] },
    { name: '时令水果', children: ['西瓜', '草莓', '荔枝', '芒果'] },
    { name: '水果礼盒', children: ['精品果篮', '进口果盒', '节庆果盒', '鲜果组合'] },
    { name: '干果鲜果', children: ['红枣', '枸杞', '桂圆干', '葡萄干'] },
  ]},
  { name: '肉禽蛋', fresh: true, children: [
    { name: '猪肉', children: ['五花肉', '里脊肉', '前腿肉', '猪蹄'], split: true },
    { name: '牛肉', children: ['牛腩', '牛腱', '肥牛卷', '牛排'], split: true },
    { name: '羊肉', children: ['羊腿', '羊排', '羊肉卷', '羊蝎子'], split: true },
    { name: '禽肉', children: ['鸡胸肉', '鸡腿', '鸭腿', '整鸡'], split: true },
    { name: '蛋品', children: ['鸡蛋', '鸭蛋', '鹌鹑蛋', '咸鸭蛋'] },
  ]},
  { name: '水产', fresh: true, children: [
    { name: '鲜活鱼类', children: ['草鱼', '鲈鱼', '鲫鱼', '鲤鱼'], split: true },
    { name: '虾蟹贝类', children: ['基围虾', '小龙虾', '大闸蟹', '花蛤'] },
    { name: '冷冻水产', children: ['冻虾仁', '冻带鱼', '冻鱿鱼', '冻鱼片'] },
    { name: '水产干货', children: ['干海带', '虾皮', '干贝', '鱿鱼干'] },
    { name: '冰鲜分割', children: ['三文鱼', '鳕鱼', '鲅鱼', '黄花鱼'], split: true },
  ]},
  { name: '熟食面点', fresh: true, children: [
    { name: '熟食卤味', children: ['卤牛肉', '酱鸭', '盐水鸭', '卤鸡爪'] },
    { name: '面点主食', children: ['馒头', '花卷', '包子', '手擀面'] },
    { name: '凉菜拌菜', children: ['凉拌木耳', '夫妻肺片', '口水鸡', '拌黄瓜'] },
    { name: '烘焙现制', children: ['吐司', '蛋挞', '欧包', '戚风蛋糕'] },
    { name: '速冻食品', children: ['速冻水饺', '汤圆', '手抓饼', '馄饨'] },
  ]},
  { name: '粮油调味', fresh: false, children: [
    { name: '米面杂粮', children: ['大米', '面粉', '小米', '杂粮'] },
    { name: '食用油', children: ['花生油', '大豆油', '菜籽油', '橄榄油'] },
    { name: '调味酱料', children: ['酱油', '食醋', '蚝油', '豆瓣酱'] },
    { name: '干货调料', children: ['八角', '花椒', '干辣椒', '桂皮'] },
    { name: '糖类淀粉', children: ['白砂糖', '冰糖', '淀粉', '红糖'] },
  ]},
  { name: '乳品烘焙', fresh: false, children: [
    { name: '常温奶', children: ['纯牛奶', '早餐奶', '儿童奶'] },
    { name: '低温奶', children: ['鲜牛奶', '巴氏奶', '低温奶饮品'] },
    { name: '酸奶', children: ['原味酸奶', '果粒酸奶', '老酸奶'] },
    { name: '奶酪黄油', children: ['切片奶酪', '黄油', '淡奶油'] },
    { name: '面包糕点', children: ['切片面包', '蛋糕卷', '中式糕点'] },
  ]},
  { name: '酒水饮料', fresh: false, children: [
    { name: '白酒', children: ['浓香型白酒', '酱香型白酒', '清香型白酒'] },
    { name: '啤酒', children: ['淡爽啤酒', '精酿啤酒', '黑啤酒'] },
    { name: '葡萄酒', children: ['干红葡萄酒', '干白葡萄酒', '起泡酒'] },
    { name: '饮料', children: ['碳酸饮料', '果汁饮料', '功能饮料'] },
    { name: '饮用水', children: ['矿泉水', '纯净水', '苏打水'] },
  ]},
  { name: '休闲食品', fresh: false, children: [
    { name: '膨化食品', children: ['薯片', '虾条', '锅巴'] },
    { name: '坚果炒货', children: ['混合坚果', '瓜子', '开心果'] },
    { name: '糖果巧克力', children: ['硬糖', '软糖', '巧克力'] },
    { name: '饼干蛋糕', children: ['苏打饼干', '夹心饼干', '派类糕点'] },
    { name: '肉干海味', children: ['牛肉干', '猪肉脯', '海苔'] },
  ]},
  { name: '日化百货', fresh: false, children: [
    { name: '洗护清洁', children: ['洗发水', '沐浴露', '洗衣液'] },
    { name: '纸品湿巾', children: ['抽纸', '卷纸', '湿巾'] },
    { name: '厨房用品', children: ['保鲜膜', '洗碗巾', '垃圾袋'] },
    { name: '家居百货', children: ['收纳箱', '衣架', '文具'] },
    { name: '母婴用品', children: ['纸尿裤', '婴儿湿巾', '奶瓶'] },
  ]},
];

// 一级类目兜底：成本价区间 / 保质期 / 规格池
const CATEGORY_META = {
  蔬菜:     { cost: [2, 10],   shelf: 3,    specs: ['500g', '1kg', '2.5kg', '散装称重'] },
  水果:     { cost: [3, 40],   shelf: 7,    specs: ['500g', '1kg', '2.5kg', '散装称重'] },
  肉禽蛋:   { cost: [12, 60],  shelf: 3,    specs: ['500g', '1kg', '2kg', '散装称重'] },
  水产:     { cost: [15, 90],  shelf: 2,    specs: ['500g', '1kg', '2kg', '散装称重'] },
  熟食面点: { cost: [5, 40],   shelf: 3,    specs: ['250g', '500g', '1kg'] },
  粮油调味: { cost: [6, 120],  shelf: 365,  specs: ['500g', '1kg', '5kg', '1.8L', '5L'] },
  乳品烘焙: { cost: [3, 60],   shelf: 21,   specs: ['200ml', '250ml', '500ml', '1L', '袋装'] },
  酒水饮料: { cost: [2, 300],  shelf: 730,  specs: ['330ml', '500ml', '1L', '1.5L', '箱装'] },
  休闲食品: { cost: [2, 50],   shelf: 180,  specs: ['75g', '150g', '250g', '500g', '袋装'] },
  日化百货: { cost: [3, 100],  shelf: 1095, specs: ['500ml', '1L', '2L', '3卷', '10卷'] },
};

// 二级类目：成本单价区间（每 kg / 每 L / 每枚 / 每件，最终价 = 单价 × 规格量）
const PRICE_BY_L2 = {
  叶菜类: [4, 12], 根茎类: [2, 7], 瓜果类: [4, 12], 菌菇类: [8, 26], 豆制品: [5, 20],
  国产水果: [6, 26], 进口水果: [30, 160], 时令水果: [6, 30], 水果礼盒: [40, 180], 干果鲜果: [20, 80],
  猪肉: [25, 62], 牛肉: [60, 140], 羊肉: [65, 130], 禽肉: [15, 45], 蛋品: [1.0, 2.5],
  鲜活鱼类: [25, 90], 虾蟹贝类: [50, 200], 冷冻水产: [30, 90], 水产干货: [60, 260], 冰鲜分割: [60, 260],
  熟食卤味: [35, 90], 面点主食: [6, 20], 凉菜拌菜: [20, 60], 烘焙现制: [15, 60], 速冻食品: [15, 50],
  米面杂粮: [4, 12], 食用油: [10, 60], 调味酱料: [6, 25], 干货调料: [30, 120], 糖类淀粉: [5, 16],
  常温奶: [8, 20], 低温奶: [10, 26], 酸奶: [8, 24], 奶酪黄油: [60, 160], 面包糕点: [15, 50],
  白酒: [80, 800], 啤酒: [5, 25], 葡萄酒: [50, 400], 饮料: [3, 10], 饮用水: [1, 5],
  膨化食品: [30, 80], 坚果炒货: [60, 180], 糖果巧克力: [35, 90], 饼干蛋糕: [25, 70], 肉干海味: [80, 220],
  洗护清洁: [25, 90], 纸品湿巾: [2, 6], 厨房用品: [5, 30], 家居百货: [10, 80], 母婴用品: [20, 150],
};

// 二级类目：规格池（避免「大米 1.8L」这类错配）
const SPEC_BY_L2 = {
  米面杂粮: ['500g', '1kg', '2.5kg', '5kg'],
  食用油: ['900ml', '1.8L', '5L'],
  调味酱料: ['500ml', '1L', '1.8L'],
  干货调料: ['50g', '100g', '250g'],
  糖类淀粉: ['400g', '500g', '1kg'],
  常温奶: ['200ml', '250ml', '1L', '箱装'],
  低温奶: ['200ml', '250ml', '950ml'],
  酸奶: ['100g', '150g', '200g', '杯装'],
  奶酪黄油: ['200g', '250g', '500g'],
  面包糕点: ['袋装', '盒装', '400g'],
  白酒: ['500ml', '瓶装', '箱装'],
  啤酒: ['330ml', '500ml', '箱装'],
  葡萄酒: ['750ml', '箱装'],
  饮料: ['330ml', '500ml', '1L', '1.5L', '箱装'],
  饮用水: ['350ml', '550ml', '1.5L', '箱装'],
  膨化食品: ['75g', '150g', '250g'],
  坚果炒货: ['150g', '250g', '500g'],
  糖果巧克力: ['100g', '200g', '袋装'],
  饼干蛋糕: ['100g', '200g', '400g'],
  肉干海味: ['50g', '100g', '200g'],
  洗护清洁: ['500ml', '1L', '2L'],
  纸品湿巾: ['3卷', '10卷', '提装', '箱装'],
  厨房用品: ['小号装', '中号装', '家庭装'],
  家居百货: ['单件装', '两件装', '套装'],
  母婴用品: ['小包', '大包', '箱装'],
  蛋品: ['10枚', '20枚', '30枚'],
  面点主食: ['袋装', '盒装', '4个装', '500g'],
  速冻食品: ['400g', '500g', '1kg'],
  烘焙现制: ['盒装', '袋装', '4个装', '500g'],
  豆制品: ['250g', '500g', '袋装'],
  水果礼盒: ['礼盒装', '精品装', '箱装'],
};

// 二级类目：品牌池（品牌必须和品类对得上）
const BRAND_BY_L2 = {
  米面杂粮: ['金龙鱼', '福临门', '十月稻田', '中粮'],
  食用油: ['金龙鱼', '福临门', '鲁花', '中粮'],
  调味酱料: ['海天', '李锦记', '中粮'],
  干货调料: ['福临门', '中粮'],
  糖类淀粉: ['福临门', '中粮'],
  常温奶: ['伊利', '蒙牛', '光明', '三元'],
  低温奶: ['光明', '三元', '君乐宝', '蒙牛'],
  酸奶: ['伊利', '蒙牛', '君乐宝', '光明'],
  奶酪黄油: ['安佳', '伊利'],
  面包糕点: ['达利园', '好丽友', '盼盼'],
  白酒: ['五粮液', '泸州老窖', '洋河', '汾酒'],
  啤酒: ['青岛啤酒', '雪花'],
  葡萄酒: ['张裕'],
  饮料: ['可口可乐', '百事', '农夫山泉', '娃哈哈', '康师傅'],
  饮用水: ['农夫山泉', '娃哈哈', '康师傅'],
  膨化食品: ['乐事', '盼盼', '良品铺子'],
  坚果炒货: ['三只松鼠', '良品铺子'],
  糖果巧克力: ['好丽友', '奥利奥'],
  饼干蛋糕: ['奥利奥', '达利园', '好丽友'],
  肉干海味: ['良品铺子', '三只松鼠'],
  洗护清洁: ['宝洁', '联合利华', '蓝月亮', '立白'],
  纸品湿巾: ['心相印', '维达'],
  厨房用品: ['立白'],
  家居百货: ['晨光'],
  母婴用品: ['帮宝适'],
};

// 生鲜修饰词 / 标准商品修饰词
const FRESH_PREFIX = ['本地', '优选', '有机', '精品', '基地直供', '当季', '鲜采', '散装'];
const GIFT_PREFIX = ['节庆', '尊享', '商务', '豪华', '进口', '当季', '高端', '经典'];
const PACK_PREFIX_FOOD = ['经典', '精选', '家庭装', '实惠装', '便携', '升级版', '大包装', '量贩装'];
const PACK_PREFIX_DAILY = ['加厚', '大号', '家庭装', '实惠装', '便携', '升级版', '大包装', '量贩装'];

// 新增品牌（补齐品牌档案，避免品牌列大量空白）
const EXTRA_BRANDS = [
  ['金龙鱼', 'JLY'], ['福临门', 'FLM'], ['鲁花', 'LH'], ['十月稻田', 'SYDT'], ['海天', 'HT'],
  ['李锦记', 'LJJ'], ['中粮', 'ZL'], ['伊利', 'YL'], ['蒙牛', 'MN'], ['光明', 'GM'],
  ['君乐宝', 'JLB'], ['三元', 'SY'], ['安佳', 'AJ'], ['百事', 'BS'], ['青岛啤酒', 'QDPJ'],
  ['雪花', 'XH'], ['张裕', 'ZY'], ['娃哈哈', 'WHH'], ['康师傅', 'KSF'], ['三只松鼠', 'SZSS'],
  ['良品铺子', 'LPPZ'], ['盼盼', 'PP'], ['达利园', 'DLY'], ['好丽友', 'HLY'], ['奥利奥', 'ALO'],
  ['宝洁', 'P&G'], ['联合利华', 'UL'], ['蓝月亮', 'LYL'], ['立白', 'LB'], ['心相印', 'XXY'],
  ['维达', 'VD'], ['帮宝适', 'PMP'], ['五粮液', 'WLY'], ['泸州老窖', 'LZLJ'], ['洋河', 'YH'], ['汾酒', 'FJ'],
];

// ==================================================================
// 二、供应商：100 个，四类经营方式
// ==================================================================
const REGIONS = ['临沂', '济南', '青岛', '潍坊', '烟台', '济宁', '泰安', '日照',
  '淄博', '枣庄', '德州', '聊城', '菏泽', '滨州', '东营', '威海'];
const SURNAMES = ['王', '李', '张', '刘', '陈', '杨', '赵', '黄', '周', '吴',
  '徐', '孙', '马', '朱', '胡', '郭', '林', '何', '高', '罗'];
const GIVEN = ['建国', '秀兰', '志强', '海涛', '玉梅', '国庆', '晓东', '丽华', '文军', '春燕',
  '永强', '桂芳', '宏伟', '小红', '德军', '秀英', '立新', '秀珍', '俊杰', '美玲'];
const ZIHAO = ['汇丰', '鑫源', '绿康', '万家', '恒通', '天成', '瑞丰', '金穗', '禾丰', '百川',
  '康源', '新绿', '润泽', '丰泽', '嘉禾', '益民', '正大', '安泰', '宏发', '德胜',
  '金桥', '顺达', '华宇', '博远', '利民'];

// 行业词 → 后缀（避免「商贸贸易有限公司」「供应链供应链有限公司」这类叠词）
const SUFFIX_BY_INDUSTRY = {
  食品: ['食品有限公司', '商贸有限公司', '有限公司'],
  商贸: ['商贸有限公司', '贸易有限公司', '有限公司'],
  供应链管理: ['供应链有限公司', '有限公司'],
  农产品: ['农产品有限公司', '专业合作社', '有限公司'],
  粮油: ['粮油有限公司', '商贸有限公司'],
  日化: ['日化有限公司', '商贸有限公司'],
  酒业: ['酒业有限公司', '商贸有限公司'],
  休闲食品: ['食品有限公司', '商贸有限公司'],
  果蔬: ['果蔬有限公司', '专业合作社'],
  肉食: ['肉食品有限公司', '商贸有限公司'],
  水产: ['水产有限公司', '商贸有限公司'],
  熟食: ['食品有限公司', '商贸有限公司'],
};

// 经营方式：1经销 2代销 3联营 4租赁
const SUPPLIER_SPECS = [
  { type: 1, count: 53, industries: ['食品', '商贸', '供应链管理', '农产品', '粮油', '日化'] },
  { type: 2, count: 20, industries: ['食品', '酒业', '日化', '休闲食品'] },
  { type: 3, count: 15, industries: ['果蔬', '肉食', '水产', '熟食'] },
  { type: 4, count: 10, industries: ['烘焙坊', '熟食专柜', '药房专柜', '服饰专柜', '茶叶专柜'] },
];

// ==================================================================
// 工具
// ==================================================================
let seed = 20261214;
function rnd() { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; }
function pick(arr) { return arr[Math.floor(rnd() * arr.length)]; }
function randInt(a, b) { return a + Math.floor(rnd() * (b - a + 1)); }
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function randPrice(a, b) { return Math.round((a + rnd() * (b - a)) * 100) / 100; }
function round1(v) { return Math.round(v * 10) / 10; }
function retailPrice(cost, ratio) {
  const raw = cost * ratio;
  if (raw < 10) return Math.max(0.5, Math.round(raw) - 0.1);
  if (raw < 100) return Math.round(raw) - 0.1;
  return Math.round(raw / 10) * 10 - 0.1;
}
// 规格换算成数量基准（kg / L / 枚 / 卷 / 件）
function specQty(spec, l2) {
  if (!spec) return 1;
  if (spec.includes('散装')) return 1;          // 称重商品报价即每 kg 价
  if (spec.includes('提装')) return 10;
  if (spec.includes('箱')) return (l2 === '白酒' || l2 === '葡萄酒' || l2 === '水果礼盒') ? 6 : 12;
  if (spec.includes('两件')) return 2;
  const m = /([\d.]+)\s*(kg|g|ml|L|枚|卷|个|件|包|瓶|支)/.exec(spec);
  if (m) {
    const v = parseFloat(m[1]);
    const u = m[2];
    if (u === 'g' || u === 'ml') return v / 1000;
    return v;
  }
  return 1;
}
function unitBySpec(spec, isWeigh) {
  if (isWeigh) return 6;                                    // 千克
  if (!spec) return 5;
  if (spec.includes('ml') || spec.includes('L')) return 1;   // 瓶
  if (spec.includes('枚')) return 2;                         // 盒
  if (spec.includes('卷')) return 5;
  if (spec.includes('箱')) return 5;
  if (spec.includes('装') || spec.includes('g')) return 3;   // 袋
  if (spec.includes('套') || spec.includes('件') || spec.includes('个')) return 5;
  return 2;
}
function padded(n, len) { return String(n).padStart(len, '0'); }

// ==================================================================
// 主流程
// ==================================================================
(async () => {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 21581),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'jsh_pos',
    charset: 'utf8mb4',
    multipleStatements: true,
  });
  console.log('已连接数据库:', process.env.DB_NAME || 'jsh_pos');

  // ---------- 0. 幂等检查 / 清理 ----------
  const [exist] = await conn.query(
    "SELECT COUNT(*) c FROM product WHERE sku LIKE ? AND is_deleted=0", [SKU_PREFIX + '%']);
  if (exist[0].c > 0) {
    if (!FORCE) {
      console.log(`检测到本轮已生成 ${exist[0].c} 条商品（SK2xxxxx）。如需重建请加 --force`);
      await conn.end();
      return;
    }
    console.log('--force：清理上一轮生成的数据 …');
    await conn.query("DELETE i FROM inventory i JOIN product p ON p.id=i.product_id WHERE p.sku LIKE ?", [SKU_PREFIX + '%']);
    await conn.query("DELETE sci FROM stock_change_item sci JOIN product p ON p.id=sci.product_id WHERE p.sku LIKE ?", [SKU_PREFIX + '%']);
    await conn.query("DELETE p FROM product p WHERE p.sku LIKE ?", [SKU_PREFIX + '%']);
    await conn.query(`DELETE o FROM stock_change_order o
      WHERE o.remark='演示数据期初入库' AND NOT EXISTS (SELECT 1 FROM stock_change_item i WHERE i.change_id=o.id)`);
    // 注意：MySQL 5.7 的 REGEXP 对 {n} 量词支持不稳定，这里用 IN + 基本 ERE / LIKE
    await conn.query("DELETE FROM product_category WHERE is_deleted=0 AND CHAR_LENGTH(code) IN (2,4,6) AND code REGEXP '^[0-9]+$'");
    await conn.query("DELETE FROM supplier WHERE code LIKE 'SUP___' AND code NOT IN ('SUP001','SUP002')");
    await conn.query("DELETE FROM brand WHERE code IN (?)", [EXTRA_BRANDS.map((b) => b[1])]);
    await conn.query("DELETE FROM rpt_inventory_summary WHERE stat_date=CURDATE()");
    console.log('清理完成');
  }

  // ---------- 1. 旧类目软删除（腾出 01-10 标准编码空间） ----------
  {
    const [r] = await conn.query(
      `UPDATE product_category SET is_deleted=1, code=CONCAT('X', IFNULL(code,'')) 
       WHERE is_deleted=0 AND code NOT LIKE 'X%'`);
    console.log(`旧类目软删除：${r.affectedRows} 个（商品稍后迁移到新分类树）`);
  }

  // ---------- 2. 品牌 ----------
  const brandIdMap = {};
  {
    const [rows] = await conn.query('SELECT id,name FROM brand');
    rows.forEach((r) => { brandIdMap[r.name] = r.id; });
    const inserts = EXTRA_BRANDS.filter(([n]) => !brandIdMap[n]);
    if (inserts.length) {
      const [res] = await conn.query('INSERT INTO brand (name,code,status) VALUES ?', [inserts.map(([n, c]) => [n, c, 1])]);
      const firstId = res.insertId;
      inserts.forEach(([n], i) => { brandIdMap[n] = firstId + i; });
    }
    console.log(`品牌：新增 ${inserts.length} 个，可用 ${Object.keys(brandIdMap).length} 个`);
  }

  // ---------- 3. 类目（10 / 50 / 180） ----------
  const catIds = { L1: [], L2: [], L3: [] };
  const leafList = [];
  {
    let sort1 = 0;
    for (let i = 0; i < CATEGORY_TREE.length; i++) {
      const l1 = CATEGORY_TREE[i];
      const code1 = padded(i + 1, 2);
      const [r1] = await conn.query(
        'INSERT INTO product_category (store_id,name,code,parent_id,sort,status) VALUES (0,?,?,0,?,1)',
        [l1.name, code1, ++sort1]);
      catIds.L1.push({ id: r1.insertId, name: l1.name, fresh: l1.fresh });
      let sort2 = 0;
      for (let j = 0; j < l1.children.length; j++) {
        const l2 = l1.children[j];
        const code2 = code1 + padded(j + 1, 2);
        const [r2] = await conn.query(
          'INSERT INTO product_category (store_id,name,code,parent_id,sort,status) VALUES (0,?,?,?,?,1)',
          [l2.name, code2, r1.insertId, ++sort2]);
        catIds.L2.push({ id: r2.insertId, name: l2.name, parent: r1.insertId });
        let sort3 = 0;
        for (let k = 0; k < l2.children.length; k++) {
          const name3 = l2.children[k];
          const code3 = code2 + padded(k + 1, 2);
          const [r3] = await conn.query(
            'INSERT INTO product_category (store_id,name,code,parent_id,sort,status) VALUES (0,?,?,?,?,1)',
            [name3, code3, r2.insertId, ++sort3]);
          catIds.L3.push({ id: r3.insertId, name: name3, parent: r2.insertId });
          leafList.push({
            id: r3.insertId, name: name3, l1: l1.name, l2: l2.name,
            fresh: l1.fresh, split: !!l2.split,
          });
        }
      }
    }
    console.log(`类目：一级 ${catIds.L1.length} / 二级 ${catIds.L2.length} / 三级 ${catIds.L3.length}`);

    // 旧演示商品迁移到新分类树，保证历史订单的分类归属不乱
    const findLeaf = (l1, l2, l3) => {
      const hit = leafList.find((x) => x.l1 === l1 && x.l2 === l2 && x.name === l3);
      return hit ? hit.id : null;
    };
    const REMAP = [
      { ids: [1], path: ['酒水饮料', '饮用水', '矿泉水'] },
      { ids: [2], path: ['酒水饮料', '饮料', '碳酸饮料'] },
      { ids: [3], path: ['酒水饮料', '饮料', '果汁饮料'] },
      { ids: [4], path: ['休闲食品', '膨化食品', '薯片'] },
      { ids: [5], path: ['休闲食品', '坚果炒货', '混合坚果'] },
      { ids: [6, 7, 8, 9, 10], path: ['日化百货', '家居百货', '文具'] },
      { ids: [14], path: ['蔬菜', '叶菜类', '小白菜'] },
      { ids: [15], path: ['蔬菜', '叶菜类', '菠菜'] },
      { ids: [16], path: ['蔬菜', '叶菜类', '生菜'] },
    ];
    let moved = 0;
    for (const m of REMAP) {
      const cid = findLeaf(...m.path);
      if (!cid) continue;
      const [r] = await conn.query(
        'UPDATE product SET category_id=? WHERE id IN (?) AND is_deleted=0', [cid, m.ids]);
      moved += r.affectedRows;
    }
    console.log(`旧商品迁移到新分类：${moved} 条`);
  }

  // ---------- 4. 供应商 100 个 ----------
  const suppliers = [];
  {
    await conn.query(
      `UPDATE supplier SET name='河北汇丰食品有限公司', region='河北', contact='王建国', phone='13800000001',
              supplier_type=1, joint_deduct=0, settlement_type=2, mnemonic=''
       WHERE code='SUP001' AND name='华北饮料供应商'`);
    await conn.query(
      `UPDATE supplier SET name='山东万家日化有限公司', region='山东', contact='李志强', phone='13800000002',
              supplier_type=1, joint_deduct=0, settlement_type=2, mnemonic=''
       WHERE code='SUP002' AND name='日用百货供应商'`);
    const [legacy] = await conn.query("SELECT id,code FROM supplier WHERE code IN ('SUP001','SUP002') ORDER BY id");
    legacy.forEach((r) => suppliers.push({ id: r.id, type: 1 }));

    const used = new Set();
    let seq = 3;
    for (const spec of SUPPLIER_SPECS) {
      for (let i = 0; i < spec.count; i++) {
        let name = '';
        let guard = 0;
        do {
          const region = pick(REGIONS);
          const zi = pick(ZIHAO);
          const ind = pick(spec.industries);
          // 租赁类本身就是完整商号（烘焙坊/专柜），不再拼「有限公司」
          const suf = spec.type === 4 ? '' : pick(SUFFIX_BY_INDUSTRY[ind] || ['有限公司']);
          name = `${region}${zi}${ind}${suf}`;
          guard++;
        } while (used.has(name) && guard < 800);
        used.add(name);
        const code = SUP_CODE_PREFIX + padded(seq, 3);
        seq++;
        const contact = pick(SURNAMES) + pick(GIVEN);
        const phone = '13' + randInt(100000000, 999999999);
        const settlement = spec.type === 2 ? 3 : (spec.type === 3 ? 2 : (rnd() > 0.55 ? 2 : 1));
        const [res] = await conn.query(
          `INSERT INTO supplier (store_id,name,code,supplier_type,joint_deduct,contact,phone,address,bank_account,settlement_type,status,region,mnemonic)
           VALUES (0,?,?,?,?,?,?,?,?,?,1,?,?)`,
          [name, code, spec.type, spec.type === 3 ? randInt(15, 30) : 0,
            contact, phone, `${pick(REGIONS)}市${pick(['兰山区', '罗庄区', '河东区', '高新区'])}${pick(['工业园', '物流园', '商贸城'])}${randInt(1, 88)}号`,
            '62' + String(randInt(100000000000, 999999999999)), settlement,
            pick(REGIONS), '']);
        suppliers.push({ id: res.insertId, type: spec.type });
      }
    }
    console.log(`供应商：共 ${suppliers.length} 个（经销/代销/联营/租赁）`);
  }
  const supByType = (t) => suppliers.filter((s) => s.type === t).map((s) => s.id);

  // ---------- 5. 商品 3000 条 ----------
  const TOTAL_PRODUCTS = 3000;
  {
    const base = Math.floor(TOTAL_PRODUCTS / leafList.length);
    const extra = TOTAL_PRODUCTS - base * leafList.length;
    let skuSeq = 200001;
    let barcodeSeq = 200001;
    const rows = [];
    const brandNameById = {};
    Object.keys(brandIdMap).forEach((n) => { brandNameById[brandIdMap[n]] = n; });

    for (let idx = 0; idx < leafList.length; idx++) {
      const leaf = leafList[idx];
      const count = base + (idx < extra ? 1 : 0);
      const meta = CATEGORY_META[leaf.l1];
      const specs = SPEC_BY_L2[leaf.l2] || meta.specs;
      const brands = (BRAND_BY_L2[leaf.l2] || []).map((b) => brandIdMap[b]).filter(Boolean);
      const packageLeaf = ['蛋品', '面点主食', '速冻食品', '烘焙现制', '豆制品'].includes(leaf.l2);
      const isWeigh = leaf.fresh && !packageLeaf;

      // 组合池：保证同一类目内商品名不重复
      const packPrefix = leaf.l1 === '日化百货' ? PACK_PREFIX_DAILY : PACK_PREFIX_FOOD;
      let combos = [];
      if (leaf.l2 === '水果礼盒') {
        for (const pre of GIFT_PREFIX) for (const sp of specs) combos.push({ pre, brandId: null, spec: sp });
      } else if (leaf.fresh) {
        for (const pre of FRESH_PREFIX) for (const sp of specs) combos.push({ pre, brandId: null, spec: sp });
      } else if (brands.length) {
        for (const pre of packPrefix) for (const b of brands) for (const sp of specs) {
          combos.push({ pre, brandId: b, spec: sp });
        }
      } else {
        for (const pre of packPrefix) for (const sp of specs) combos.push({ pre, brandId: null, spec: sp });
      }
      combos = combos.filter((c) => !(c.pre && leaf.name.includes(c.pre)));
      combos = shuffle(combos);

      for (let n = 0; n < count; n++) {
        // 组合池不足时循环取用（正常不会发生，兜底防崩）
        const c = combos[n] || combos[n % combos.length];
        const spec = c.spec;
        const isSplit = leaf.split && rnd() < 0.4;

        let name;
        if (leaf.fresh) {
          name = `${c.pre}${leaf.name} ${spec}`;
        } else if (c.brandId) {
          name = `${brandNameById[c.brandId]} ${c.pre}${leaf.name} ${spec}`;
        } else {
          name = `${c.pre}${leaf.name} ${spec}`;
        }
        if (isSplit) name = name.replace(` ${spec}`, `（分割） ${spec}`);

        const range = PRICE_BY_L2[leaf.l2] || meta.cost;
        const qtyBase = specQty(spec, leaf.l2);
        let cost = Math.round(randPrice(range[0], range[1]) * qtyBase * 100) / 100;
        cost = Math.min(Math.max(0.3, cost), 2000);
        if (isSplit) cost = Math.round(cost * 1.08 * 100) / 100;
        let sale = retailPrice(cost, 1.22 + rnd() * 0.45);
        if (sale <= cost) sale = Math.round(cost * 1.5 * 10) / 10;   // 兜底：售价必须高于成本
        let member = round1(sale * 0.95);
        if (member < cost) member = round1(cost * 1.05);
        const sku = 'SK' + skuSeq;
        const barcode = (isWeigh ? '22' : '69') + padded(barcodeSeq, 11);
        skuSeq++; barcodeSeq++;

        let supplierId;
        if (leaf.fresh) {
          const pool = rnd() < 0.3 ? supByType(3) : supByType(1);
          supplierId = pool.length ? pick(pool) : suppliers[0].id;
        } else {
          const d = supByType(2);
          supplierId = (rnd() < 0.22 && d.length) ? pick(d) : pick(supByType(1));
        }
        const businessType = leaf.fresh ? (rnd() < 0.12 ? 3 : 1) : (rnd() < 0.18 ? 2 : 1);

        rows.push([
          0, sku, name, isSplit ? '生鲜分割' : (leaf.fresh ? '生鲜' : null), leaf.name,
          leaf.id, c.brandId, supplierId, unitBySpec(spec, isWeigh), spec, barcode, '',
          sale, member, cost,
          isWeigh ? 1 : 0, businessType, isWeigh ? 3 : 1,
          leaf.fresh ? 1 : 0, rnd() < 0.12 ? 1 : 0, rnd() < 0.1 ? 1 : 0,
          meta.shelf, 1,
          1, isSplit ? 1 : 0,
          leaf.l1 === '蔬菜' || leaf.l1 === '水果' || leaf.l2 === '低温奶' ? 1 : 0,
          meta.shelf <= 30 ? 1 : 0, meta.shelf <= 30 ? 2 : null,
          isSplit ? leaf.name : null, 0, isWeigh ? 1 : 0,
        ]);
      }
    }

    const COLS = `store_id,sku,name,tags,short_name,category_id,brand_id,supplier_id,unit_id,spec,barcode,mnemonic,
      sale_price,member_price,cost_price,is_weigh,business_type,price_type,attr_fresh,attr_daily,attr_hot,
      shelf_life_days,status,stock_manage,processing_goods,daily_delivery,enable_expiry,expiry_alert_days,
      origin,grade_flag,bulk_flag`;
    const CHUNK = 300;
    for (let i = 0; i < rows.length; i += CHUNK) {
      await conn.query(`INSERT INTO product (${COLS}) VALUES ?`, [rows.slice(i, i + CHUNK)]);
      process.stdout.write(`\r商品写入 ${Math.min(i + CHUNK, rows.length)}/${rows.length}`);
    }
    console.log(`\n商品：新增 ${rows.length} 条`);
  }

  // ---------- 6. 库存 + 期初流水 ----------
  {
    const [newProducts] = await conn.query(
      `SELECT id, cost_price, attr_fresh, category_id FROM product
       WHERE sku LIKE ? AND is_deleted=0 ORDER BY id`, [SKU_PREFIX + '%']);
    console.log(`读取新商品 ${newProducts.length} 条，准备生成库存 …`);

    const whs = [
      { id: 1, store: 3, name: '总部中心仓', ratio: 1.0, min: 40, max: 600 },
      { id: 2, store: 1, name: '罗庄店门店仓', ratio: 0.62, min: 10, max: 180 },
      { id: 3, store: 2, name: '兰山店门店仓', ratio: 0.62, min: 10, max: 180 },
      { id: 4, store: 1, name: '罗庄店冷藏仓', ratio: 0.14, min: 5, max: 60, coldOnly: true },
      { id: 5, store: 2, name: '兰山店冷藏仓', ratio: 0.14, min: 5, max: 60, coldOnly: true },
    ];
    const coldNames = ['低温奶', '酸奶', '奶酪黄油', '鲜活鱼类', '虾蟹贝类', '冷冻水产', '冰鲜分割',
      '猪肉', '牛肉', '羊肉', '禽肉', '熟食卤味', '凉菜拌菜'];
    const [l2rows] = await conn.query('SELECT id,name FROM product_category WHERE CHAR_LENGTH(code)=4 AND is_deleted=0');
    const coldCatIds = new Set(l2rows.filter((r) => coldNames.includes(r.name)).map((r) => r.id));
    const [l3rows] = await conn.query('SELECT id,parent_id FROM product_category WHERE CHAR_LENGTH(code)=6 AND is_deleted=0');
    const catParent = {};
    l3rows.forEach((r) => { catParent[r.id] = r.parent_id; });
    const isCold = (catId) => coldCatIds.has(catParent[catId]);

    let changeSeq = 1;
    for (const wh of whs) {
      const picked = [];
      for (const p of newProducts) {
        const hit = wh.coldOnly ? isCold(p.category_id) : true;
        if (!hit) continue;
        if (!wh.coldOnly && rnd() > wh.ratio) continue;
        const fresh = Number(p.attr_fresh) === 1;
        const qty = fresh
          ? randInt(wh.min, Math.max(wh.min + 10, Math.round(wh.max * 0.6)))
          : randInt(wh.min, wh.max);
        picked.push({ p, qty });
      }
      if (!picked.length) continue;

      const changeNo = `QC${new Date().getFullYear()}${padded(changeSeq++, 4)}`;
      const totalQty = picked.reduce((s, x) => s + x.qty, 0);
      const totalAmt = picked.reduce((s, x) => s + x.qty * Number(x.p.cost_price), 0);
      const [ord] = await conn.query(
        `INSERT INTO stock_change_order (store_id,change_no,type,warehouse_id,related_no,total_qty,total_amount,status,operator_id,remark,created_at)
         VALUES (?,?,5,?,NULL,?,?,2,1,'演示数据期初入库',NOW())`,
        [wh.store, changeNo, wh.id, totalQty, Math.round(totalAmt * 100) / 100]);

      const CH = 400;
      const invRows = picked.map((x) => [wh.store, wh.id, x.p.id, x.qty, 0, x.qty, Number(x.p.cost_price), 0]);
      for (let i = 0; i < invRows.length; i += CH) {
        await conn.query(
          `INSERT INTO inventory (store_id,warehouse_id,product_id,quantity,locked_quantity,available_quantity,cost_price,safety_stock)
           VALUES ? ON DUPLICATE KEY UPDATE quantity=VALUES(quantity),available_quantity=VALUES(available_quantity),cost_price=VALUES(cost_price)`,
          [invRows.slice(i, i + CH)]);
      }
      const itemRows = picked.map((x) => [ord.insertId, wh.store, x.p.id, null, x.qty, Number(x.p.cost_price),
        Math.round(x.qty * Number(x.p.cost_price) * 100) / 100]);
      for (let i = 0; i < itemRows.length; i += CH) {
        await conn.query(
          'INSERT INTO stock_change_item (change_id,store_id,product_id,batch_no,qty,cost_price,amount) VALUES ?',
          [itemRows.slice(i, i + CH)]);
      }
      console.log(`  ${wh.name}：库存 ${picked.length} 条，单号 ${changeNo}`);
    }
  }

  // ---------- 7. 汇总统计 ----------
  const [[stat]] = await conn.query(`SELECT
      (SELECT COUNT(*) FROM product_category WHERE is_deleted=0) cat,
      (SELECT COUNT(*) FROM supplier WHERE status=1) sup,
      (SELECT COUNT(*) FROM product WHERE is_deleted=0) prod,
      (SELECT COUNT(*) FROM inventory) inv,
      (SELECT COUNT(*) FROM product WHERE is_deleted=0 AND processing_goods=1) split`);
  console.log('\n===== 完成 =====');
  console.log(`类别(有效) ${stat.cat} | 供应商 ${stat.sup} | 商品 ${stat.prod}（生鲜分割 ${stat.split}）| 库存行 ${stat.inv}`);
  console.log('提示：请调用 POST /api/inventory-summary/rebuild（带 X-Store-Id）重算进销存汇总。');

  await conn.end();
})().catch((e) => { console.error('生成失败：', e); process.exit(1); });
