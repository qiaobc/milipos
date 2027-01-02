/**
 * 列表空态「加载中占位」检查（1.54.16）
 *
 * 管什么：public/views 下每个有列表空态的模板片段，都必须表达得出「正在加载」，
 *         不能只有「暂无…」这一种状态——接口慢的时候（供应商档案缺索引时是 1.3 秒）
 *         页面会先把「共 0 条 / 暂无商品」渲染出来，用户会当成数据丢了。
 * 怎么做：空态行拆成两行，第一行 v-if="!rows.length && reqBusy('/接口路径')"，
 *         第二行 v-else-if="!rows.length" 保留原来的「暂无…」文案。
 *         reqBusy 定义在 frontend/app/02-login-theme-store.js，按接口路径记在途请求数。
 *
 * 用法：
 *   node tools/check-list-loading.js     有违规就列出并以 1 退出（接进 check:all）
 *
 * 判定：一个片段里出现「class="empty"」+「暂无」，就必须同时出现下面任一种加载态表达：
 *   reqBusy(          —— 按接口在途判断（本版统一写法）
 *   is-loading        —— 占位行专用样式
 *   正在加载 / 加载中  —— 已有的手写文案
 * 确实不需要加载态的少数片段列在 ALLOW 里，改文案前先看清楚它是不是真列表。
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const viewsDir = path.join(root, 'public', 'views');

// 有「暂无…」但不是「联网列表」，不需要加载态：改这里必须写清理由
const ALLOW = {
  'modals/modal-dist.html': '调拨单草稿行，纯内存明细，不发请求',
  'modals/modal-lookup.html': '档案选择器，数据来自已加载的档案池，本地过滤',
  'pos.html': '会员券提示语（该会员暂无可用券），不是列表',
  'modals/modal-user.html': '门店下拉提示语，不是列表',
  'modals/modal-receipt.html': '供应商下拉提示语，不是列表',
  'softwareDownload.html': '安装包列表已有 swLoading 占位，文案是「暂无可下载的安装包」',
};

/** 递归收集 views 下所有 html 片段（相对路径用 / 分隔，方便和 ALLOW 对上） */
function walk(dir, list = []) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) walk(full, list);
    else if (name.endsWith('.html')) list.push(full);
  }
  return list;
}

const bad = [];
let checked = 0;
let withEmpty = 0;

for (const file of walk(viewsDir)) {
  const rel = path.relative(viewsDir, file).split(path.sep).join('/');
  const text = fs.readFileSync(file, 'utf8');
  checked++;
  const emptyLines = text.split(/\r?\n/).filter((l) => l.includes('class="empty"') && l.includes('暂无'));
  if (!emptyLines.length) continue;
  withEmpty++;
  if (ALLOW[rel]) continue;
  const hasLoading = /reqBusy\(/.test(text) || /is-loading/.test(text) || /正在加载|加载中/.test(text);
  if (!hasLoading) {
    bad.push({ rel, count: emptyLines.length, sample: emptyLines[0].trim().slice(0, 90) });
  }
}

if (bad.length) {
  console.error(`列表空态缺少「正在加载」占位：${bad.length} 个片段`);
  for (const b of bad) console.error(`  ${b.rel}（${b.count} 处）例：${b.sample}`);
  console.error('修法：把「暂无…」那行拆成两行，第一行 v-if="!rows.length && reqBusy(\'/接口路径\')" 显示「正在加载…」，');
  console.error('      第二行 v-else-if="!rows.length" 保留原文案；确实不是联网列表就加到本脚本 ALLOW 并写清理由。');
  process.exit(1);
}

console.log(`检查片段 ${checked} 个，其中带列表空态 ${withEmpty} 个；结论：通过（每个联网列表都能表达加载中）`);
