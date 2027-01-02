/**
 * 升级「用备份覆盖 public」时必须保住 public/download。
 *
 * 管什么：upgrade.service.ts 的 replaceSubFromBackup —— 手动回滚、升级失败自动回滚、
 * 恢复备份三条路都走它。public/download 放的是安卓 APK、Windows 安装包、传秤工具，
 * 备份按设计跳过它（四百多兆，跟程序无关），所以替换前必须把它抽出来再放回去。
 *
 * 为什么必须测：2027-01-01 线上真实事故 —— 一次手动回滚把整个 download 目录删光，
 * 后台下载页 11 个安装包全部 404。这条用例就是那次事故的最小复现。
 */
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { UpgradeService } from '../src/modules/upgrade/upgrade.service';

describe('升级覆盖 public 时保住 download 目录', () => {
  let base = '';
  let rootDir = '';
  let backupDir = '';
  let oldRoot = '';

  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), 'upg-keep-'));
    rootDir = join(base, 'root');
    backupDir = join(base, 'backup');
    // 线上现场：public 有页面和安装包目录，dist 有编译产物
    mkdirSync(join(rootDir, 'public', 'download'), { recursive: true });
    mkdirSync(join(rootDir, 'dist'), { recursive: true });
    writeFileSync(join(rootDir, 'public', 'index.html'), 'NEW-PAGE', 'utf8');
    writeFileSync(join(rootDir, 'public', 'download', 'app.apk'), 'APK-BYTES', 'utf8');
    writeFileSync(join(rootDir, 'public', 'download', 'client-version.txt'), '1.7.11', 'utf8');
    writeFileSync(join(rootDir, 'dist', 'main.js'), 'NEW-CODE', 'utf8');
    // 备份现场：按设计不含 download，页面是旧版本
    mkdirSync(join(backupDir, 'public'), { recursive: true });
    mkdirSync(join(backupDir, 'dist'), { recursive: true });
    writeFileSync(join(backupDir, 'public', 'index.html'), 'OLD-PAGE', 'utf8');
    writeFileSync(join(backupDir, 'dist', 'main.js'), 'OLD-CODE', 'utf8');
    oldRoot = process.env.UPGRADE_ROOT || '';
    process.env.UPGRADE_ROOT = rootDir;
  });

  afterEach(() => {
    if (oldRoot) process.env.UPGRADE_ROOT = oldRoot;
    else delete process.env.UPGRADE_ROOT;
    rmSync(base, { recursive: true, force: true });
  });

  it('回滚覆盖 public 后，安装包目录及其文件仍在，页面已换成备份版本', () => {
    const svc = new UpgradeService({} as any);
    const ok = (svc as any).replaceSubFromBackup(backupDir, 'public');
    expect(ok).toBe(true);
    // 页面来自备份
    expect(readFileSync(join(rootDir, 'public', 'index.html'), 'utf8')).toBe('OLD-PAGE');
    // 安装包必须还在，且内容没被改
    expect(existsSync(join(rootDir, 'public', 'download', 'app.apk'))).toBe(true);
    expect(readFileSync(join(rootDir, 'public', 'download', 'app.apk'), 'utf8')).toBe('APK-BYTES');
    expect(readFileSync(join(rootDir, 'public', 'download', 'client-version.txt'), 'utf8')).toBe('1.7.11');
  });

  it('dist 没有 download 概念，照常整目录替换', () => {
    const svc = new UpgradeService({} as any);
    expect((svc as any).replaceSubFromBackup(backupDir, 'dist')).toBe(true);
    expect(readFileSync(join(rootDir, 'dist', 'main.js'), 'utf8')).toBe('OLD-CODE');
  });

  it('备份里没有 public/download 也不报错，现场安装包原样保留', () => {
    const svc = new UpgradeService({} as any);
    expect((svc as any).restoreBackup(backupDir)).toBeUndefined();
    expect(readFileSync(join(rootDir, 'public', 'download', 'app.apk'), 'utf8')).toBe('APK-BYTES');
    expect(readFileSync(join(rootDir, 'public', 'index.html'), 'utf8')).toBe('OLD-PAGE');
  });

  it('现场安装包已经被旧版代码删光时，回滚后从 download-store 自动补回', () => {
    // download-store 是 root 的上一级目录，模拟「副本还在、门面被删」的最坏情况
    const store = join(base, 'download-store');
    mkdirSync(store, { recursive: true });
    writeFileSync(join(store, 'app.apk'), 'APK-BYTES', 'utf8');
    writeFileSync(join(store, 'client-version.txt'), '1.7.11', 'utf8');
    rmSync(join(rootDir, 'public', 'download'), { recursive: true, force: true });

    const svc = new UpgradeService({} as any);
    expect((svc as any).replaceSubFromBackup(backupDir, 'public')).toBe(true);
    // 页面换成备份版本，同时安装包被副本补回来（否则下载页又是 404）
    expect(readFileSync(join(rootDir, 'public', 'index.html'), 'utf8')).toBe('OLD-PAGE');
    expect(readFileSync(join(rootDir, 'public', 'download', 'app.apk'), 'utf8')).toBe('APK-BYTES');
    expect(readFileSync(join(rootDir, 'public', 'download', 'client-version.txt'), 'utf8')).toBe('1.7.11');
  });

  it('新增安装包后，保价副本跟着更新；没变化时不重复拷', () => {
    const store = join(base, 'download-store');
    const svc = new UpgradeService({} as any);
    // 第一次：副本不存在 → 同步
    expect((svc as any).mirrorDownload()).toBe(true);
    expect(readFileSync(join(store, 'app.apk'), 'utf8')).toBe('APK-BYTES');
    // 第二次：清单一致 → 不动（443MB 不能每次都白拷）
    expect((svc as any).mirrorDownload()).toBe(false);
    // 上传了新 APK → 清单变了 → 重新同步，新文件进副本
    writeFileSync(join(rootDir, 'public', 'download', 'retail-2.5.1.apk'), 'NEW-APK', 'utf8');
    expect((svc as any).mirrorDownload()).toBe(true);
    expect(readFileSync(join(store, 'retail-2.5.1.apk'), 'utf8')).toBe('NEW-APK');
  });

  it('public/download 还完好时启动自检只对齐副本，不动现场文件', () => {
    const store = join(base, 'download-store');
    const svc = new UpgradeService({} as any);
    expect((svc as any).ensureDownload()).toBe(false);
    expect(readFileSync(join(rootDir, 'public', 'download', 'app.apk'), 'utf8')).toBe('APK-BYTES');
    // 顺手把副本建起来，老部署第一次启动就能有备份
    expect(existsSync(join(store, 'app.apk'))).toBe(true);
  });

  it('部署根里的残留旧版本文件会对齐到生效版本', () => {
    // 线上实测：上一级是正常的 1.54.11，部署根里却留着 1.19.0 的老文件
    writeFileSync(join(base, 'VERSION.txt'), '1.54.11\n', 'utf8');
    writeFileSync(join(rootDir, 'VERSION.txt'), '1.19.0\n', 'utf8');
    const svc = new UpgradeService({} as any);
    expect((svc as any).syncVersionFiles()).toBe(true);
    expect(readFileSync(join(rootDir, 'VERSION.txt'), 'utf8').trim()).toBe('1.54.11');
    // 对齐之后再跑一次不用动
    expect((svc as any).syncVersionFiles()).toBe(false);
  });
});
