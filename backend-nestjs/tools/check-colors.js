/**
 * 颜色守卫（V1.29.0 起随每次发布跑一遍）
 * 作用：拦住「写死十六进制色值 / var() 里塞回退色 / 半透明 rgba 硬编码」这三类问题，
 *      它们是换主题色、切夜间模式时颜色不跟着变的根因（俗称孤立颜色）。
 *
 * 判定口径
 *  1) 令牌定义行（行首 --xxx: #hex）永远允许——令牌本身就是色值的唯一收口处。
 *  2) 行尾带 `@color-fixed` 标记的允许，用于确实必须固定的场合：
 *     打印纸面（白纸固定墨色）、canvas 画布填充、支付通道品牌色、启动画面深底。
 *  3) CSS 文件里 var(--x, #hex) 这种「回退色」一律报错（夜间模式会被回退色顶掉）。
 *  4) CSS 文件里纯白 #fff 只有在当文字色/边框色时允许，当底色必须写 var(--card)，
 *     否则夜间模式下白卡片会闪白。
 *
 * 用法：node tools/check-colors.js   —— 有违规时退出码 1，可直接接进发布流程
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
// 需要守的样式表与模板（app.js 只警告不拦，因为它天然要写 canvas/打印窗口的字面量）
const CSS_TARGETS = [
  'public/vendor/style.css',
  'public/page.tpl.html',
  'public/m/pos.css',
  'public/m/m.css',
];
const VIEWS_DIR = path.join(ROOT, 'public/views');
const JS_TARGET = 'public/vendor/app.js';

const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g;
const PROP_RE = /(background-color|background|border-(?:top|right|bottom|left)(?:-color)?|border-color|border|outline-color|outline|box-shadow|text-shadow|fill|stroke|color)\s*:\s*[^;"'}]*$/i;

function kindOf(line, index) {
  const m = line.slice(0, index).match(PROP_RE);
  if (!m) return '*';
  const p = m[1].toLowerCase();
  if (p.startsWith('background')) return 'background';
  if (p.startsWith('border') || p.startsWith('outline')) return 'border';
  if (p === 'color' || p === 'fill' || p === 'stroke' || p.includes('shadow')) return 'color';
  return '*';
}
const isPureWhiteOrBlack = (v) => /^#(fff|ffffff|000|000000)$/i.test(v);
const isTokenDef = (line) => /^\s*--[A-Za-z0-9_-]+\s*:/.test(line);

/**
 * 扫一份样式表/模板，返回违规数组
 * @param {string} file 相对 ROOT 的路径
 * @param {string} text 文件内容
 */
function scanCss(file, text) {
  const bad = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const lineNo = i + 1;
    // 令牌定义、主题色预设、显式标注固定、meta 主题色：放行
    if (isTokenDef(line) || /@color-fixed/.test(line) || /name="theme-color"/.test(line)) return;
    // 主题色预设与夜间令牌块：这里就是色值的定义处，必须允许字面色
    if (/^html\[data-(accent|theme)/.test(line.trim())) return;
    // 回退色：var(--x, #hex) —— 夜间/换主题时会被回退色顶掉，必须清掉
    if (/var\(\s*--[\w-]+\s*,\s*#[0-9a-fA-F]{3,8}/.test(line)) {
      bad.push({ file, line: lineNo, rule: 'var 回退色', text: line.trim() });
      return;
    }
    const ms = [...line.matchAll(COLOR_RE)];
    for (const m of ms) {
      const raw = m[0];
      if (isPureWhiteOrBlack(raw)) {
        // 纯白当文字/边框色是有意的（品牌底 + 白字）；当底色则必须用 --card
        const k = kindOf(line, m.index);
        if (k === 'background') {
          // logo / 头像 / 缩略图 / 二维码 / 验证码这类容器底必须留纯白，否则透明 PNG 在深底上会发灰
          if (/logo|avatar|thumb|photo|\bpic\b|img|qr|barcode|captcha/i.test(line)) continue;
          bad.push({ file, line: lineNo, rule: '纯白当底色（应用 var(--card)）', text: line.trim() });
        }
        continue;
      }
      bad.push({ file, line: lineNo, rule: '写死色值', text: line.trim() });
      break; // 一行只报一次，够用了
    }
  });
  return bad;
}

/** app.js 只给警告：调动画布与打印窗口本来就要字面色值，但要盯住不要在外层界面散写 */
function scanJs(file, text) {
  const warn = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (isTokenDef(line) || /@color-fixed/.test(line)) return;
    if (!COLOR_RE.test(line)) { COLOR_RE.lastIndex = 0; return; }
    COLOR_RE.lastIndex = 0;
    // 已知合理的字面量场景：画布填充、打印窗口/内联 HTML、调色板清单
    if (/fillStyle|style="|@page|<style>|\.cc[\s{.-]|html,\s*body\{|font-size:|CHANNELS|THEME_ACCENTS/.test(line)) return;
    warn.push({ file, line: i + 1, text: line.trim() });
  });
  return warn;
}

const violations = [];
for (const rel of CSS_TARGETS) {
  const f = path.join(ROOT, rel);
  if (!fs.existsSync(f)) continue;
  violations.push(...scanCss(rel, fs.readFileSync(f, 'utf8')));
}
if (fs.existsSync(VIEWS_DIR)) {
  for (const name of fs.readdirSync(VIEWS_DIR)) {
    if (!/\.html$/.test(name)) continue;
    const rel = 'public/views/' + name;
    violations.push(...scanCss(rel, fs.readFileSync(path.join(VIEWS_DIR, name), 'utf8')));
  }
}
const warns = fs.existsSync(path.join(ROOT, JS_TARGET)) ? scanJs(JS_TARGET, fs.readFileSync(path.join(ROOT, JS_TARGET), 'utf8')) : [];

if (warns.length) {
  console.log(`[提示] ${JS_TARGET} 有 ${warns.length} 行带字面色值（不拦，确认属于画布/打印/调色板即可）：`);
  warns.slice(0, 30).forEach((w) => console.log(`  ${w.file}:${w.line}  ${w.text}`));
}
if (violations.length) {
  console.log(`\n[不通过] 发现 ${violations.length} 处孤立颜色：`);
  violations.forEach((v) => console.log(`  ${v.file}:${v.line}  [${v.rule}]  ${v.text}`));
  console.log('\n修法：换成设计令牌（--primary / --text / --muted / --card / --warn 等），');
  console.log('      或把色值加到 style.css 的 :root 里成为新令牌；确需固定的加行尾注释 @color-fixed。');
  process.exit(1);
}
console.log('[通过] 颜色全部走令牌，没有写死色值与 var 回退色。');
