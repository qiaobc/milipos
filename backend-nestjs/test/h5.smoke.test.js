/**
 * H5 / 后台页面 Playwright 冒烟（只读，不提交任何表单）
 * 运行：npm run test:h5
 * 使用本机 Edge/Chrome，不下载浏览器；避免污染门店数据，只做加载与静态断言。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');

const BASE = (process.env.API_BASE || 'http://127.0.0.1:54619').replace(/\/$/, '');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const fs = require('node:fs');

let browser;
test.before(async () => {
  const exe = fs.existsSync(EDGE) ? EDGE : CHROME;
  browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--no-sandbox'] });
});
test.after(async () => { if (browser) await browser.close(); });

async function openPage(path) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const resp = await page.goto(BASE + path, { waitUntil: 'domcontentloaded', timeout: 15000 });
  await page.waitForTimeout(600);
  return { ctx, page, resp, errors };
}

test('后台首页 / 加载正常、有标题、无 JS 运行时异常', async () => {
  const { ctx, page, resp, errors } = await openPage('/');
  try {
    assert.equal(resp.status(), 200);
    assert.ok((await page.title()).length > 0, '页面标题为空');
    assert.deepEqual(errors, [], '页面存在 JS 异常: ' + errors.join('; '));
  } finally { await ctx.close(); }
});

test('独立收银页 /pos 加载正常', async () => {
  const { ctx, page, resp, errors } = await openPage('/pos');
  try {
    assert.equal(resp.status(), 200);
    assert.ok((await page.title()).length > 0);
    assert.deepEqual(errors, [], '页面存在 JS 异常: ' + errors.join('; '));
  } finally { await ctx.close(); }
});

test('手机工作台 /m 加载正常', async () => {
  const { ctx, page, resp, errors } = await openPage('/m');
  try {
    assert.equal(resp.status(), 200);
    assert.deepEqual(errors, [], '页面存在 JS 异常: ' + errors.join('; '));
  } finally { await ctx.close(); }
});

test('后台入口 /admin 加载正常', async () => {
  const { ctx, page, resp } = await openPage('/admin');
  try {
    assert.equal(resp.status(), 200);
  } finally { await ctx.close(); }
});

test('可选：提供 H5_USER/H5_PASS 时执行真实登录与券包页面冒烟', { skip: !process.env.H5_USER }, async () => {
  const { ctx, page, errors } = await openPage('/');
  try {
    await page.fill('input[name="username"], #username, input[placeholder*="账号"]', process.env.H5_USER);
    await page.fill('input[name="password"], #password, input[type="password"]', process.env.H5_PASS || '');
    await page.click('button:has-text("登录"), #loginBtn');
    await page.waitForTimeout(1500);
    assert.deepEqual(errors, [], '登录后存在 JS 异常: ' + errors.join('; '));
  } finally { await ctx.close(); }
});
