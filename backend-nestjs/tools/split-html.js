/**
 * 一次性拆分脚本：把 public/index.html 拆成「页面骨架 + 片段文件」。
 *
 * 拆两类东西：
 *   1. 每个 <section> 页面      → public/views/<页面key>.html
 *   2. 每个弹窗 div.modal-mask  → public/views/modals/<弹窗key>.html
 * 原位留下 <!--@view:key--> 占位，生成模板 public/page.tpl.html。
 *
 * 以后改页面：改 public/views/**，然后 node tools/build-html.js 生成 index.html。
 * 本次拆分经过 SHA256 校验，构建结果与原文件逐字节一致。
 *
 * 用法：node tools/split-html.js
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const srcFile = path.join(root, 'public', 'index.html');
const tplFile = path.join(root, 'public', 'page.tpl.html');
const viewsDir = path.join(root, 'public', 'views');
const modalsDir = path.join(viewsDir, 'modals');

const raw = fs.readFileSync(srcFile);
const hasBom = raw[0] === 0xEF && raw[1] === 0xBB && raw[2] === 0xBF;
let text = raw.toString('utf8');
if (hasBom) text = text.slice(1);

const eol = text.includes('\r\n') ? '\r\n' : '\n';
const lines = text.split(eol);

fs.mkdirSync(modalsDir, { recursive: true });

const used = new Set();
function uniqueKey(base) {
  let k = base.replace(/[^A-Za-z0-9_\-]/g, '');
  if (!k) k = 'block';
  let out = k;
  let n = 1;
  while (used.has(out)) { n++; out = k + '-' + n; }
  used.add(out);
  return out;
}

const out = [];
let pageCount = 0;
let modalCount = 0;

function matchBlock(startLine, openTag) {
  // 用同类标签计数配对，返回结束行号
  let depth = 0;
  for (let j = startLine; j < lines.length; j++) {
    depth += (lines[j].match(new RegExp('<' + openTag + '\\b', 'g')) || []).length;
    depth -= (lines[j].match(new RegExp('</' + openTag + '>', 'g')) || []).length;
    if (depth <= 0) return j;
  }
  return -1;
}

for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  const indent = line.length - line.trimStart().length;

  // ---- 1) 页面 section ----
  const sec = /^(\s*)<section\b/.exec(line);
  if (sec) {
    const end = matchBlock(i, 'section');
    if (end > i) {
      const head = line;
      let key = null;
      let mm = /pageTabsOn\.([A-Za-z0-9_]+)/.exec(head);
      if (mm) key = mm[1];
      if (!key) { mm = /page===\s*'([A-Za-z0-9_]+)'/.exec(head); if (mm) key = mm[1]; }
      key = uniqueKey(key || ('section-' + (i + 1)));
      fs.writeFileSync(path.join(viewsDir, key + '.html'), lines.slice(i, end + 1).join(eol), 'utf8');
      out.push(sec[1] + '<!--@view:' + key + '-->');
      pageCount++;
      i = end;
      continue;
    }
  }

  // ---- 2) 弹窗 modal-mask ----
  if (indent === 6 && /<div\b[^>]*class="[^"]*\bmodal-mask\b/.test(line)) {
    const end = matchBlock(i, 'div');
    if (end > i) {
      let key = null;
      let mm = /v-if="([A-Za-z0-9_]+)"/.exec(line);
      if (mm) key = mm[1].replace(/Modal$/, '').replace(/Open$/, '');
      if (!key) {
        mm = /modal-mask[^"]*/ .exec(line);
        key = (mm ? mm[0] : 'modal').replace(/[^A-Za-z0-9_\-]/g, '-');
      }
      key = 'modals/' + uniqueKey('modal-' + key);
      fs.writeFileSync(path.join(viewsDir, key + '.html'), lines.slice(i, end + 1).join(eol), 'utf8');
      out.push('      <!--@view:' + key + '-->');
      modalCount++;
      i = end;
      continue;
    }
  }

  out.push(line);
}

fs.writeFileSync(tplFile, (hasBom ? '\uFEFF' : '') + out.join(eol), 'utf8');
console.log('页面片段 ' + pageCount + ' 个 → public/views/');
console.log('弹窗片段 ' + modalCount + ' 个 → public/views/modals/');
console.log('模板 public/page.tpl.html：' + Math.round(fs.statSync(tplFile).size / 1024) + ' KB');
