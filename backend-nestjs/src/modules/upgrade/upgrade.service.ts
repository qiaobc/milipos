import { Injectable, OnModuleInit } from '@nestjs/common';
import { createHash } from 'crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, lstatSync} from 'fs';
import { join, resolve } from 'path';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { DbService } from '../../infra/db';
import { assertNoSessionScopedStatement, splitSqlStatements } from '../../infra/sql-split';
import { currentUser } from '../../common/context';
import { BizException, Code } from '../../common/result';
import { ymdhmsOfDate } from '../../common/datetime';
import * as bcrypt from 'bcryptjs';

const fsx: any = require('fs');
const execFileP = promisify(execFile);

/** 升级包清单（部署到下载区的 manifest.json） */
export interface UpgradeManifest {
  version: string;
  build?: string;
  url: string;
  sha256?: string;
  size?: number;
  sql?: string[];
  minVersion?: string;
  notes?: string;
}

interface StepLog {
  at: string;
  step: string;
  ok: boolean;
  msg: string;
}

/**
 * 一个升级源 = 一套「仓库 + 分支 + 令牌 + 归档地址规则」。
 * 主源（CNB）拉不到时按顺序切到备用源（Gitee），再不行才试第三源（GitHub）。
 */
export interface GitSource {
  /**
   * cnb：Bearer 头鉴权；gitee：令牌拼在地址的 access_token 上；github：Bearer 头鉴权；
   * codeup：没有可用的 HTTP 归档接口（网页端要 SSO 登录），改走 git clone --depth 1 取包
   */
  kind: 'cnb' | 'gitee' | 'github' | 'codeup';
  repo: string;
  ref: string;
  /** 归档下载地址（分支已填好，可能带令牌参数，只能服务端用）；codeup 存的是不带账号的仓库地址 */
  url: string;
  /** 走 HTTP 头鉴权的令牌：CNB 私有库要；Gitee 走地址参数，这里留空；codeup 当 git 密码用 */
  authToken: string;
  /** codeup 专用的 git 账号（克隆账号，和平台登录名不一定一样） */
  gitUser?: string;
  /** 给人看的「repo @ ref」 */
  source: string;
  /** 域名，页面用来认平台图标 */
  host: string;
  /** 是不是主源（false = 备用源） */
  primary: boolean;
}

/**
 * 源在日志/报错里的叫法：切换记录和「全挂」提示里都按这个称呼，别让人猜是哪个仓库。
 */
const SOURCE_LABEL: Record<string, string> = { cnb: '主源 CNB', gitee: '备用源 Gitee', github: '备用源 GitHub', codeup: '备用源 Codeup' };
const SOURCE_SHOW: Record<string, string> = { cnb: '主源 CNB', gitee: '备用源 Gitee', github: '第三源 GitHub', codeup: '第四源 Codeup' };

/**
 * 服务端升级器（P0）。
 *
 * 为什么不直接 git pull：客户机没有 Node/编译环境，pull 下来也编译不出 dist；
 * 数据库脚本也不会自己执行。这里改成「发布包 + 校验 + 备份 + 执行 + 健康检查 + 回滚」，
 * 客户机只需要能访问下载区、能重启服务。
 *
 * 所有路径都基于「部署根」（dist 的上一级），本地沙箱测试用环境变量 UPGRADE_ROOT 指到模拟目录，
 * 不会碰到本机真实 dist。
 */
@Injectable()
export class UpgradeService implements OnModuleInit {
  /**
   * 备份时跳过的 public 子目录：只放安装包（APK/安装程序/工具包），没有程序代码。
   * 跳过它是为了备份从四百多兆降到十几兆，代价是「备份里没有安装包」——
   * 所以安装包另外有 download-store 保命副本（见 downloadStore / ensureDownload），
   * 加上回滚时 rollback_* 里的那份，共两道兜底，别再指望备份本身能还原安装包。
   */
  private static readonly BACKUP_SKIP_PUBLIC = new Set(['download']);  /** 同一时刻只允许一个升级任务 */
  private busyId = 0;
  private aborted = new Set<number>();
  /** 最近一次真正跑通的升级源（主源挂了会自动落到备用源，页面要能看出当前用的是哪个） */
  private activeSource: { source: string; kind: string; at: string } | null = null;

  constructor(private db: DbService) {}

  /**
   * 开机自检：升级最后一步要重启服务，而收尾脚本和主进程在同一个 systemd cgroup 里，
   * systemd 重启时会把它们一起杀掉，结果文件写不出来，记录就会永远停在「重启中」。
   * 所以每次启动后按磁盘上的真实版本对一次账，把这类记录补成最终状态。
   */
  async onModuleInit() {
    // 对账失败不影响启动，但不能静默：吞掉异常后没人知道「重启中」的记录没对上账
    setTimeout(() => {
      // 每次启动先看一眼安装包目录：万一被旧版本的回滚代码删掉了（2027-01-01 那次），
      // 从 download-store 保命副本自动补回来，下载页不用等人发现再手工恢复
      try { this.ensureDownload(); } catch (e: any) { this.warnQuiet('启动时检查安装包目录失败', e); }
      // 两处版本文件对齐：部署根里那份老残留会把版本判断带偏（上一级文件万一没了就轮到它）
      try { this.syncVersionFiles(); } catch (e: any) { this.warnQuiet('启动时对齐版本文件失败', e); }
      this.reconcileAfterBoot().catch((e: any) => this.warnQuiet('启动后对账升级记录失败', e));
    }, 4000);
  }

  private async reconcileAfterBoot() {
    await this.ensureTable();
    const rows = await this.db.query<any[]>(
      `SELECT id, from_version, to_version, status, detail FROM sys_upgrade_log
        WHERE status IN ('restarting','running') ORDER BY id DESC LIMIT 5`,
    );
    if (!rows || !rows.length) return;
    const cur = this.currentVersion();
    for (const row of rows) {
      const id = Number(row.id);
      if (!id || id === Number(this.busyId)) continue;
      if (this.readFinisherResult(id)) continue; // 收尾脚本活着写完了结果，交给 status 惰性对账
      let steps: StepLog[] = [];
      try { steps = row.detail ? JSON.parse(row.detail) : []; } catch { steps = []; }
      const to = String(row.to_version || '').trim();
      if (row.status === 'restarting' && to && cur === to) {
        steps.push({ at: new Date().toISOString(), step: 'health', ok: true, msg: `服务重启后自检通过，当前版本 ${cur}` });
        await this.patch(id, {
          status: 'success', step: 'done',
          message: `已升级到 ${cur}（服务重启后自动确认）`,
          finished_at: new Date(), detail: JSON.stringify(steps),
        });
        continue;
      }
      steps.push({
        at: new Date().toISOString(), step: 'abort', ok: false,
        msg: `服务重启后自检：磁盘当前版本 ${cur || '未知'}，目标是 ${to || '?'}`,
      });
      await this.patch(id, {
        status: 'failed', step: 'abort',
        message: `升级没有完成：当前版本 ${cur || '未知'}，目标是 ${to || '?'}，可重新升级`,
        finished_at: new Date(), detail: JSON.stringify(steps),
      });
    }
  }

  /** 部署根：dist 的上一级。dist/modules/upgrade → 上三级 */
  get root(): string {
    const env = String(process.env.UPGRADE_ROOT || '').trim();
    if (env) return env.replace(/[\\/]+$/, '');
    return join(__dirname, '..', '..', '..');
  }

  private get versionFile(): string {
    const up = join(this.root, '..', 'VERSION.txt');
    if (existsSync(up)) return up;
    const inside = join(this.root, 'VERSION.txt');
    return existsSync(inside) ? inside : up;
  }

  private get tmpDir(): string {
    return join(this.root, '..', 'upgrade-tmp');
  }

  private get backupDir(): string {
    return join(this.root, '..', 'upgrade-backup');
  }

  /**
   * 备份目录名里用的时间戳 yyyyMMddHHmmss，必须按服务器本地时区取。
   * 1.28.1 修正：以前用 toISOString()（UTC），东八区上午 7:36 建的备份会被叫成前一天 23:36。
   */
  private stamp14(d: Date = new Date()): string {
    const p2 = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
  }

  currentVersion(): string {
    try {
      return readFileSync(this.versionFile, 'utf8').trim().split(/\r?\n/)[0].trim();
    } catch {
      return '';
    }
  }

  /** 版本号比较：1.10.0 > 1.9.9 */
  static cmpVersion(a: string, b: string): number {
    const pa = String(a || '0').split(/[.\-+]/).map((x) => Number(x) || 0);
    const pb = String(b || '0').split(/[.\-+]/).map((x) => Number(x) || 0);
    const n = Math.max(pa.length, pb.length);
    for (let i = 0; i < n; i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d > 0 ? 1 : -1;
    }
    return 0;
  }

  /** 平台能力：能不能跑 tar、有没有配置重启命令 */
  capability() {
    const sources = this.gitSources();
    const git = sources.find((s) => s.primary) || sources[0] || null;
    const mirror = sources.find((s) => s.kind === 'gitee') || null;
    const third = sources.find((s) => s.kind === 'github') || null;
    const fourth = sources.find((s) => s.kind === 'codeup') || null;
    // 当前实际在用哪个源：检查更新/下载成功后才有值；没检查过就默认认为主源在用
    const activeKind = this.activeSource ? this.activeSource.kind : (git ? git.kind : '');
    // 四个源的固定展示顺序：主源平台、Gitee、GitHub、Codeup；没配的那几个也要回一条（页面画成灰色），
    // 这样界面上一眼能看出「哪种源已经启用、哪种还没数据」
    const pick = (kind: 'cnb' | 'gitee' | 'github' | 'codeup', src: GitSource | null, token: string) => ({
      kind,
      label: kind === 'cnb' ? 'CNB' : kind === 'gitee' ? 'Gitee' : kind === 'github' ? 'GitHub' : 'Codeup',
      configured: !!src,
      repo: src ? src.repo : '',
      // 页面只显示仓库名（bldpos / milipos），不把 owner 那个用户名露出去；四个源靠平台 logo 区分
      repoName: src ? this.repoShortName(src.repo) : '',
      ref: src ? src.ref : '',
      host: src ? src.host : '',
      tokenSet: !!token,
      primary: !!src && src.primary,
      active: !!src && activeKind === kind,
    });
    return {
      root: this.root,
      versionFile: this.versionFile,
      currentVersion: this.currentVersion(),
      platform: process.platform,
      restartCmd: String(process.env.UPGRADE_RESTART_CMD || ''),
      // 兜底端口跟产品默认一致（54619，见 .env 的 PORT）。以前写 8080 是开发机习惯，
      // 一旦部署时漏配 UPGRADE_HEALTH_URL，就会去敲一个没人监听的端口，升级卡在健康检查。
      healthUrl: String(process.env.UPGRADE_HEALTH_URL || `http://127.0.0.1:${process.env.PORT || 54619}/api/health`),
      manifestUrl: String(process.env.UPGRADE_MANIFEST_URL || ''),
      // 仓库升级源：只回显地址与分支，令牌只报「配没配」，绝不回传明文
      gitSource: git ? git.source : '',
      gitUrl: git ? this.publicUrl(git) : '',
      gitRepo: git ? git.repo : '',
      gitRef: git ? git.ref : '',
      gitHost: git ? git.host : '',
      gitTokenSet: !!String(process.env.UPGRADE_GIT_TOKEN || '').trim(),
      // 备用源（Gitee 镜像）：主源连不上时自动切到这里，页面上标出当前实际用的是哪个
      gitMirrorRepo: mirror ? mirror.repo : '',
      gitMirrorRef: mirror ? mirror.ref : '',
      gitMirrorHost: mirror ? mirror.host : '',
      gitMirrorKind: mirror ? mirror.kind : '',
      // 第三源（GitHub）：可选，没配就是空，页面画灰色图标
      gitMirror2Repo: third ? third.repo : '',
      gitMirror2Ref: third ? third.ref : '',
      gitMirror2Host: third ? third.host : '',
      // 第四源（阿里云云效 Codeup）：可选，走 git clone 取包，没配同样画灰色
      gitMirror3Repo: fourth ? fourth.repo : '',
      gitMirror3Ref: fourth ? fourth.ref : '',
      gitMirror3Host: fourth ? fourth.host : '',
      // 页面用这一个数组画「升级源」四张卡片（已配置正常色、未配置灰色）
      gitSources: [
        pick('cnb', sources.find((s) => s.kind === 'cnb') || null, String(process.env.UPGRADE_GIT_TOKEN || '').trim()),
        pick('gitee', mirror, String(process.env.UPGRADE_GIT_MIRROR_TOKEN || '').trim()),
        pick('github', third, String(process.env.UPGRADE_GIT_MIRROR2_TOKEN || '').trim()),
        pick('codeup', fourth, String(process.env.UPGRADE_GIT_MIRROR3_TOKEN || '').trim()),
      ],
      gitActiveSource: this.activeSource ? this.activeSource.source : '',
      gitActiveKind: this.activeSource ? this.activeSource.kind : '',
      gitActiveAt: this.activeSource ? this.activeSource.at : '',
      sandbox: !!process.env.UPGRADE_ROOT,
    };
  }

  /**
   * 页面显示的仓库名：去掉 owner 前缀与 .git 后缀，只留仓库主体名。
   * 例：<账号>/<仓库> → <仓库>；<账号>/<仓库>.git → <仓库>
   * 后台升级页是给客户看的，不该把账号名（owner）显示出来，四个源靠各自平台 logo + 平台小字区分。
   * 仓库名本身也按「能少写就少写」处理：页面与文档只用来区分是哪个源，不承担定位私有库的作用。
   */
  private repoShortName(repo: string): string {
    const s = String(repo || '').trim().replace(/\.git$/i, '').replace(/\/+$/, '');
    if (!s) return '';
    const parts = s.split('/').filter(Boolean);
    return parts.length ? parts[parts.length - 1] : s;
  }

  /**
   * 主源配置（CNB）。
   * 例：UPGRADE_GIT_REPO=<账号>/<仓库>  UPGRADE_GIT_REF=release  UPGRADE_GIT_TOKEN=xxx
   * 下载地址走 CNB 的归档接口，拉到的是 git archive 打出来的 tar.gz。
   */
  private gitConf(): GitSource | null {
    const repo = String(process.env.UPGRADE_GIT_REPO || '').trim();
    if (!repo) return null;
    const ref = String(process.env.UPGRADE_GIT_REF || 'release').trim() || 'release';
    const token = String(process.env.UPGRADE_GIT_TOKEN || '').trim();
    const api = String(process.env.UPGRADE_GIT_API || 'https://api.cnb.cool').replace(/\/+$/, '');
    const host = api.replace(/^https?:\/\//, '').replace(/^api\./, '').replace(/\/.*$/, '');
    return {
      kind: 'cnb',
      repo,
      ref,
      url: `${api}/${repo}/-/git/archive/${ref}.tar.gz`,
      authToken: token,
      source: `${repo} @ ${ref}`,
      host,
      primary: true,
    };
  }

  /**
   * 备用源配置（Gitee 镜像仓）。
   * 仓库地址一律从 .env 的 UPGRADE_GIT_MIRROR_REPO 读，不在代码里写死任何具体仓库：
   * 镜像库是私有库，写进代码就等于随 upgrade 包发到每台客户机上，属于不该外露的信息。
   * 没配就返回 null，页面把这一源画成「未配置」灰卡，不影响其它源。
   * 要在 .env 里配 UPGRADE_GIT_MIRROR_TOKEN
   * （Gitee 的「私人令牌」，read-only 即可），因为 Gitee 的归档地址对非浏览器客户端会回一张
   * HTML 页面挡下来，只有 API v5 的 tarball 接口能稳定拿到 tar.gz。
   * 关掉备用源设 UPGRADE_GIT_MIRROR=off。
   */
  private gitMirrorConf(): GitSource | null {
    if (String(process.env.UPGRADE_GIT_MIRROR || 'on').trim().toLowerCase() === 'off') return null;
    const repo = String(process.env.UPGRADE_GIT_MIRROR_REPO || '').trim();
    if (!repo) return null;
    const ref = String(process.env.UPGRADE_GIT_MIRROR_REF || 'release').trim() || 'release';
    const token = String(process.env.UPGRADE_GIT_MIRROR_TOKEN || '').trim();
    const host = String(process.env.UPGRADE_GIT_MIRROR_HOST || 'gitee.com')
      .replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    return {
      kind: 'gitee',
      repo,
      ref,
      url: this.giteeTarballUrl(host, repo, ref, token),
      authToken: '',
      source: `${repo} @ ${ref}`,
      host,
      primary: false,
    };
  }

  /** Gitee 取归档：走 API v5 的 tarball 接口（令牌放查询参数，Gitee 不认 Bearer 头） */
  private giteeTarballUrl(host: string, repo: string, ref: string, token: string): string {
    const q = `ref=${encodeURIComponent(ref)}${token ? `&access_token=${encodeURIComponent(token)}` : ''}`;
    return `https://${host}/api/v5/repos/${repo}/tarball?${q}`;
  }

  /**
   * 第三源（GitHub，可选）。不配 UPGRADE_GIT_MIRROR2_REPO 就是「没数据」，
   * 页面上那张卡片画灰色；配了就按 Gitee 之后的顺序参与自动切换。
   * 取包走 GitHub 的 tarball 接口：https://api.github.com/repos/{owner}/{repo}/tarball/{ref}
   * 私有库要把令牌放 Authorization: Bearer（这里记在 authToken 上，不拼进地址）。
   */
  private gitMirror2Conf(): GitSource | null {
    const repo = String(process.env.UPGRADE_GIT_MIRROR2_REPO || '').trim();
    if (!repo) return null;
    const ref = String(process.env.UPGRADE_GIT_MIRROR2_REF || 'release').trim() || 'release';
    const token = String(process.env.UPGRADE_GIT_MIRROR2_TOKEN || '').trim();
    const host = String(process.env.UPGRADE_GIT_MIRROR2_HOST || 'github.com')
      .replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    return {
      kind: 'github',
      repo,
      ref,
      url: `https://api.${host}/repos/${repo}/tarball/${ref}`,
      authToken: token,
      source: `${repo} @ ${ref}`,
      host,
      primary: false,
    };
  }

  /**
   * 第四源（阿里云云效 Codeup，可选）。不配 UPGRADE_GIT_MIRROR3_REPO 就是「没数据」，卡片画灰色。
   * 坑：Codeup 专属版的网页归档地址（/codeup/{组}/{库}/archive/{ref}.tar.gz）只认浏览器会话，
   * 带 Basic 认证也只会 302 跳 SSO 登录页，令牌根本用不上；所以这里不拼归档地址，
   * 改成让服务器自己 git clone --depth 1（令牌当密码，账号用克隆账号），再本地打成 tar.gz 交给后面的流程。
   * 因此这台服务器上必须装 git（tar 本来就有）。
   */
  private gitMirror3Conf(): GitSource | null {
    const repo = String(process.env.UPGRADE_GIT_MIRROR3_REPO || '').trim();
    if (!repo) return null;
    const ref = String(process.env.UPGRADE_GIT_MIRROR3_REF || 'release').trim() || 'release';
    const user = String(process.env.UPGRADE_GIT_MIRROR3_USER || '').trim();
    const token = String(process.env.UPGRADE_GIT_MIRROR3_TOKEN || '').trim();
    const host = String(process.env.UPGRADE_GIT_MIRROR3_HOST || '')
      .replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    return {
      kind: 'codeup',
      repo,
      ref,
      // 只存不带账号的地址，令牌在 clone 时临时拼进 URL，绝不留在对象里
      url: `https://${host}/${repo}.git`,
      authToken: token,
      gitUser: user,
      source: `${repo} @ ${ref}`,
      host,
      primary: false,
    };
  }

  /** 所有可用升级源：主源在前，Gitee、GitHub、Codeup 依次兜底（同一个仓库同一分支只留一条） */
  private gitSources(): GitSource[] {
    const list: GitSource[] = [];
    const primary = this.gitConf();
    if (primary) list.push(primary);
    for (const extra of [this.gitMirrorConf(), this.gitMirror2Conf(), this.gitMirror3Conf()]) {
      if (!extra) continue;
      if (list.some((s) => `${s.repo}@${s.ref}` === `${extra.repo}@${extra.ref}`)) continue;
      list.push(extra);
    }
    return list;
  }

  /** 给页面看的归档地址：去掉 access_token 之类查询参数，令牌绝不回传前端 */
  private publicUrl(src: GitSource, ref = src.ref): string {
    return this.archiveUrlOf(src, ref).split('?')[0];
  }

  /** 归档地址换版本：CNB 换路径里的 ref，Gitee 换查询参数里的 ref，GitHub 换 /tarball/ 后的 ref */
  private archiveUrlOf(src: GitSource, ref: string): string {
    if (src.kind === 'gitee') {
      // 形如 .../tarball?ref=release&access_token=xxx
      return src.url.replace(/([?&]ref=)[^&]*/, `$1${encodeURIComponent(ref)}`);
    }
    if (src.kind === 'github') {
      // 形如 https://api.github.com/repos/{repo}/tarball/release
      return src.url.replace(/(\/tarball\/)[^/?]+$/, `$1${encodeURIComponent(ref)}`);
    }
    if (src.kind === 'codeup') {
      // Codeup 没有带令牌就能用的 HTTP 归档，ref 由 cloneCodeup() 单独带，地址本身不变
      return src.url;
    }
    const i = src.url.indexOf('?');
    const path = i >= 0 ? src.url.slice(0, i) : src.url;
    const query = i >= 0 ? src.url.slice(i) : '';
    return path.replace(/\/archive\/[^/]+\.tar\.gz$/, `/archive/${ref}.tar.gz`) + query;
  }

  /**
   * 按顺序试各个升级源（主源 → 备用源），任一成功就返回，失败的记下原因继续下一个。
   * 这一层只管「源连不连得上」：拉不下来、超时、HTTP 报错、归档结构不对都算源故障，
   * 直接把下一个源试一遍；两个源全挂才抛错，并把每个源的具体原因原样带出来，方便运维定位。
   */
  private async trySources<T>(
    scene: string,
    fn: (src: GitSource) => Promise<T>,
  ): Promise<{ value: T; src: GitSource; failed: { src: GitSource; msg: string }[] }> {
    const list = this.gitSources();
    if (!list.length) {
      throw new Error('没有配置升级源（.env 里设 UPGRADE_GIT_REPO，或在页面填清单地址）');
    }
    const failed: { src: GitSource; msg: string }[] = [];
    for (const src of list) {
      try {
        const value = await fn(src);
        this.activeSource = { source: src.source, kind: src.kind, at: new Date().toISOString() };
        // 主源失败、靠备用源顶上来，这事必须留痕，否则运维只看到"升级成功"不知道仓库挂了
        if (failed.length) await this.logSourceSwitch(scene, failed, src);
        return { value, src, failed };
      } catch (e: any) {
        failed.push({ src, msg: e?.message || String(e) });
      }
    }
    const detail = failed
      .map((f) => `${SOURCE_SHOW[f.src.kind] || '升级源'}（${f.src.repo} @ ${f.src.ref}）：${f.msg}`)
      .join('；');
    throw new Error(`${scene}失败，配了 ${list.length} 个升级源全不可用——${detail}`);
  }

  /** 切源留痕：写到日志中心（SYSTEM 模块），只记失败原因摘要，不记令牌 */
  private async logSourceSwitch(
    scene: string,
    failed: { src: GitSource; msg: string }[],
    used: GitSource,
  ): Promise<void> {
    const why = failed.map((f) => `${f.src.kind.toUpperCase()} ${f.msg}`).join('；').replace(/\b[0-9a-f]{32,}\b/gi, 'sha256…');
    await this.db.insert('sys_operation_log', {
      store_id: null,
      user_id: null,
      module: 'SYSTEM',
      operation: `升级源切换：改用${SOURCE_LABEL[used.kind] || '其它源'}（${scene}）`.slice(0, 190),
      method: 'GET',
      url: scene === '下载升级包' ? '/api/upgrade/apply' : '/api/upgrade/check',
      params: JSON.stringify({ 失败源: why.slice(0, 800), 实际使用: used.source }).slice(0, 2000),
      result: `已切到 ${used.source}`,
      success: 1,
      cost_ms: 0,
      created_at: new Date(),
    }).catch(() => null);
  }

  /** 读某个 VERSION.txt 的第一行 */
  private readVersion(file: string): string {
    try { return readFileSync(file, 'utf8').trim().split(/\r?\n/)[0].trim(); } catch { return ''; }
  }

  /**
   * 在解压目录里找「真正要覆盖的那一层」。
   * git archive 出来是 <仓库名>-<sha>/backend-nestjs/dist|public，本地打包是 dist|public 平铺，
   * 两种都要认：递归向下找第一个含 dist 或 public 的目录，最多下钻 5 层。
   */
  private locatePayload(root: string): { base: string; dist: string; public: string; versionFile: string } {
    let base = '';
    const walk = (d: string, depth: number) => {
      if (base || depth > 5) return;
      if (existsSync(join(d, 'dist')) || existsSync(join(d, 'public'))) { base = d; return; }
      let ents: any[] = [];
      try { ents = readdirSync(d, { withFileTypes: true }).filter((e: any) => e.isDirectory()); } catch { return; }
      for (const e of ents) walk(join(d, e.name), depth + 1);
    };
    walk(root, 0);
    if (!base) base = root;
    const versionFile = [
      join(base, '..', 'VERSION.txt'),
      join(base, 'VERSION.txt'),
      join(root, 'VERSION.txt'),
    ].find((p) => existsSync(p)) || '';
    return { base, dist: join(base, 'dist'), public: join(base, 'public'), versionFile };
  }


  async info() {
    await this.ensureTable();
    const cap = this.capability();
    // 最近 5 条同样带用户编码，口径与 history() 保持一致
    const rows = await this.db.query<any[]>(
      `SELECT l.id, l.from_version, l.to_version, l.build, l.mode, l.status, l.step, l.message,
              l.operator_name, COALESCE(NULLIF(u.user_code, ''), '') AS operator_code,
              l.started_at, l.finished_at
         FROM sys_upgrade_log l
         LEFT JOIN sys_user u ON u.id = l.operator_id
        ORDER BY l.id DESC LIMIT 5`,
    );
    return { ...cap, recent: rows };
  }

  // ---------- 升级备份：查看占用 + 按保留天数清理 ----------
  /**
   * 保留天数存在设置表里；没配就按 90 天。
   * 1.54.17 从 30 天放宽到 90 天：客户的退路就是这台机器上这一份份旧版本备份
   * （仓库里只保最新几版、更早的产物早没了），一份备份十几兆，多留两个月比事后找不回强。
   */
  private static readonly BACKUP_KEEP_KEY = 'upgrade_backup_keep_days';
  private static readonly BACKUP_KEEP_DEFAULT = 90;

  private async backupKeepDays(): Promise<number> {
    let n = UpgradeService.BACKUP_KEEP_DEFAULT;
    try {
      const row = await this.db.one<any>(
        'SELECT config_value FROM sys_config WHERE config_key=? AND store_id=0 LIMIT 1',
        [UpgradeService.BACKUP_KEEP_KEY],
      );
      const v = Number(row?.config_value);
      // 顺手挡住 0 和离谱值：0 天等于把刚做完的备份删光，不能这么配
      if (Number.isFinite(v) && v >= 1 && v <= 3650) n = Math.floor(v);
    } catch { /* 配置表读不到按默认 30 天 */ }
    return n;
  }

  private dirSize(p: string): number {
    let total = 0;
    let list: any[] = [];
    try { list = readdirSync(p, { withFileTypes: true }); } catch { return 0; }
    for (const f of list) {
      const full = join(p, f.name);
      try {
        if (f.isDirectory()) total += this.dirSize(full);
        else total += statSync(full).size;
      } catch { /* 单个文件读不到不影响统计 */ }
    }
    return total;
  }

  /** 扫备份目录：命名规则 <版本>_<yyyyMMddHHmmss>（升级备份）或 rollback_<时间戳>（回滚前另存的当前版本） */
  private scanBackups() {
    let names: string[] = [];
    try { names = readdirSync(this.backupDir); } catch { return [] as any[]; }
    const out: any[] = [];
    for (const name of names) {
      const full = resolve(join(this.backupDir, name));
      try {
        if (!lstatSync(full).isDirectory()) continue;
        const st = statSync(full);
        const m = /^(\d+\.\d+\.\d+)_(\d{8,14})$/.exec(name);
        out.push({
          name,
          path: full,
          version: m ? m[1] : '',
          kind: name.startsWith('rollback_') ? 'rollback' : 'apply',
          createdAt: st.mtime,
          sizeBytes: this.dirSize(full),
        });
      } catch { /* 跳过读不到的目录 */ }
    }
    return out.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  /**
   * 一律不许删的备份：
   * 1) 还在跑 / 正在重启的任务用到的备份；
   * 2) 现在「还能回滚」的那一份——最近一次成功升级、当前版本正好是它升上去的版本、
   *    且这次升级没执行过 SQL、不是跨版本升级。跨版本或改过表结构的升级本来就不允许回滚，
   *    对应的备份也就没有「退路」价值，可以清。
   */
  private async rollbackProtectedDirs(): Promise<Set<string>> {
    const keep = new Set<string>();
    try {
      const rows = await this.db.query<any[]>(
        `SELECT backup_dir FROM sys_upgrade_log
          WHERE IFNULL(backup_dir,'') <> '' AND status IN ('running','restarting')`,
      );
      rows.forEach((r: any) => keep.add(resolve(String(r.backup_dir))));
    } catch { /* 表读不到就少一层保护，下面还有「最近 5 份」兜底 */ }
    try {
      const last = await this.rollbackTarget();
      const raw = last ? String(last.backup_dir || '') : '';
      const dir = raw ? resolve(raw) : '';
      if (dir && String(last.to_version || '') === this.currentVersion()
        && !this.applyRanSql(last) && !this.isCrossVersion(last.from_version, last.to_version)
        && existsSync(dir)) {
        keep.add(dir);
      }
    } catch { /* 同上 */ }
    return keep;
  }

  /**
   * 无论怎么清，最近 5 份备份都不动（跨 upgrade / rollback 两类一起算）。
   * 1.54.17 从 3 份提到 5 份：客户连着升几版之后想退回前两版，3 份很容易被后面的升级挤出去。
   */
  private static readonly BACKUP_MIN_KEEP = 5;

  async backupInfo() {
    await this.ensureTable();
    const keepDays = await this.backupKeepDays();
    const items = this.scanBackups();
    const prot = await this.rollbackProtectedDirs();
    const minKeep = UpgradeService.BACKUP_MIN_KEEP;
    const recent = new Set(items.slice(0, minKeep).map((x: any) => x.path));
    const reason = (p: string) => (prot.has(p) ? 'rollback' : (recent.has(p) ? 'recent' : ''));
    return {
      dir: this.backupDir,
      keepDays,
      minKeep,
      count: items.length,
      sizeBytes: items.reduce((s: number, x: any) => s + Number(x.sizeBytes || 0), 0),
      rollbackCount: items.filter((x: any) => prot.has(x.path)).length,
      cleanableCount: items.filter((x: any) => !reason(x.path)).length,
      items: items.slice(0, 30).map((x: any) => ({
        name: x.name,
        version: x.version,
        kind: x.kind,
        sizeBytes: x.sizeBytes,
        createdAt: x.createdAt.toISOString(),
        keep: !!reason(x.path),
        keepReason: reason(x.path),
      })),
    };
  }

  /**
   * 清理备份。两条口径：
   * - mode='days'（默认）：删掉超过保留天数的；
   * - mode='unrollbackable'：把「不能回滚的」一次清掉，不看天数（跨版本、改过表结构、更早的历史都算）。
   * 两种都永远保留：还能回滚的那一份、正在跑的任务用的那份、最近 5 份。
   */
  async cleanBackups(opts?: { keepDays?: number; manual?: boolean; mode?: string }) {
    await this.ensureTable();
    const mode = opts?.mode === 'unrollbackable' ? 'unrollbackable' : 'days';
    let keepDays = await this.backupKeepDays();
    const want = Number(opts?.keepDays);
    if (Number.isFinite(want) && want >= 1 && want <= 3650) {
      keepDays = Math.floor(want);
      if (opts?.manual && mode === 'days') {
        try {
          await this.db.execute(
            `INSERT INTO sys_config (store_id,config_key,config_value,remark) VALUES (0,?,?,?)
             ON DUPLICATE KEY UPDATE config_value=VALUES(config_value)`,
            [UpgradeService.BACKUP_KEEP_KEY, String(keepDays), '升级备份保留天数（超过就自动清理）'],
          );
        } catch { /* 存不进设置也要能把旧备份清掉 */ }
      }
    }
    const cutoff = Date.now() - keepDays * 86400 * 1000;
    const items = this.scanBackups();
    const prot = await this.rollbackProtectedDirs();
    const recent = new Set(items.slice(0, UpgradeService.BACKUP_MIN_KEEP).map((x: any) => x.path));
    const removed: string[] = [];
    let freed = 0;
    for (const it of items) {
      if (prot.has(it.path)) continue;           // 还能回滚的，禁止清理
      if (recent.has(it.path)) continue;         // 最近 5 份，怎么都不动
      if (mode === 'days' && it.createdAt.getTime() > cutoff) continue;
      try {
        rmSync(it.path, { recursive: true, force: true });
        removed.push(it.name);
        freed += Number(it.sizeBytes || 0);
      } catch { /* 删不掉（占用/权限）就留着，下次再清 */ }
    }
    if (opts?.manual || removed.length) {
      const mb = (freed / 1024 / 1024).toFixed(1);
      // 自动清理可能在无请求上下文的场合跑（升级结束回调、定时），取不到当前用户就记空
      let uid: number | null = null;
      try { uid = (currentUser() as any)?.userId ?? null; } catch { uid = null; }
      const op = removed.length
        ? (mode === 'unrollbackable'
          ? `系统升级：清理不可回滚的备份 ${removed.length} 份，释放 ${mb} MB（保留最近 ${UpgradeService.BACKUP_MIN_KEEP} 份和可回滚的那份）`
          : `系统升级：清理过期备份 ${removed.length} 份，释放 ${mb} MB（保留 ${keepDays} 天，最近 ${UpgradeService.BACKUP_MIN_KEEP} 份和可回滚的那份不动）`)
        : (mode === 'unrollbackable'
          ? '系统升级：清理不可回滚的备份，没有可清理的备份（最近 5 份和可回滚的那份都保留）'
          : `系统升级：清理过期备份，没有超过 ${keepDays} 天的备份`);
      await this.db.insert('sys_operation_log', {
        store_id: null,
        user_id: uid,
        module: 'SYSTEM',
        operation: op.slice(0, 190),
        method: 'POST',
        url: '/api/upgrade/backups/clean',
        params: JSON.stringify({ 方式: mode, 保留天数: keepDays, 删除: removed }).slice(0, 2000),
        result: `释放 ${mb} MB`,
        success: 1,
        cost_ms: 0,
        created_at: new Date(),
      }).catch(() => null);
    }
    return { keepDays, mode, removedCount: removed.length, removed, freedBytes: freed };
  }

  /**
   * 抛给页面的错误要能看懂。
   * 全局异常过滤器会把普通 Error 统一抹成「系统繁忙，请稍后重试」，
   * 所以这里同步接口的失败必须转成 BizException，把真实原因带给前端。
   */
  private rethrowBiz(e: any): never {
    if (e instanceof BizException) throw e;
    throw new BizException(Code.SYSTEM_ERROR, e?.message || String(e));
  }

  /** 拉清单并比对，不下载包 */
  async check(urlIn?: string) {
    try { return await this.doCheck(urlIn); } catch (e: any) { this.rethrowBiz(e); }
  }

  private async doCheck(urlIn?: string) {
    const url = String(urlIn || process.env.UPGRADE_MANIFEST_URL || '').trim();
    if (!url) {
      const sources = this.gitSources();
      if (sources.length) {
        // 仓库模式：主源（CNB）连不上会自动落到备用源（Gitee），失败原因随结果带回去
        const r = await this.trySources('检查更新', (src) => this.checkFromGit(src));
        return { ...r.value, failover: r.failed.length > 0 };
      }
    }
    if (!url) throw new Error('没有配置升级源（页面填清单地址，或在 .env 设 UPGRADE_GIT_REPO / UPGRADE_MANIFEST_URL）');
    const m = await this.fetchJson(url);
    if (!m || !m.version || !m.url) throw new Error('清单格式不对：至少要包含 version 和 url 两个字段');
    const cur = this.currentVersion();
    const cmp = UpgradeService.cmpVersion(m.version, cur);
    let blockReason = '';
    if (cmp <= 0) blockReason = `当前已是 ${cur}，清单版本 ${m.version} 不比它新`;
    else if (m.minVersion && UpgradeService.cmpVersion(cur, m.minVersion) < 0) {
      blockReason = `当前 ${cur} 低于该包要求的最低版本 ${m.minVersion}，请先升到中间版本`;
    }
    return {
      manifestUrl: url,
      current: cur,
      latest: m.version,
      build: m.build || '',
      notes: m.notes || '',
      size: m.size || 0,
      sql: m.sql || [],
      schemaChange: (m.sql || []).length > 0 || this.isCrossVersion(cur, m.version),
      upgradable: !blockReason,
      reason: blockReason,
    };
  }

  private async fetchJson(url: string): Promise<UpgradeManifest> {
    const res = await fetch(url, { headers: { 'Cache-Control': 'no-cache' } });
    if (!res.ok) throw new Error(`拉清单失败：HTTP ${res.status}`);
    return (await res.json()) as UpgradeManifest;
  }

  /**
   * 从发布包里的 UPDATE_NOTES.md（源码根的「更新说明.md」）取出指定版本的简介。
   * 文件格式：`## 1.16.10 | 2026-12-25` 起头，后面若干 `- 条目`，到下个 `## ` 结束。
   * 读不到就返回空串，页面上不显示更新简介，不影响升级本身。
   */
  /** 在解包目录里找一个元信息文件（VERSION.txt / UPDATE_NOTES.md / VERSIONS.json 这一层） */
  private findMeta(work: string, names: string[]): string {
    const re = new RegExp(`^(${names.join('|')})$`, 'i');
    const hits: string[] = [];
    const walk = (d: string, depth: number) => {
      if (depth > 3 || hits.length) return;
      let list: any[] = [];
      try { list = readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const f of list) {
        const p = join(d, f.name);
        if (f.isDirectory()) {
          if (/^(node_modules|\.git|download)$/i.test(f.name)) continue;
          walk(p, depth + 1);
        } else if (re.test(f.name)) hits.push(p);
      }
    };
    walk(work, 0);
    return hits[0] || '';
  }

  /**
   * 读 release 里的可选版本清单 VERSIONS.json，形如
   * { "versions": [ { "version": "1.16.9", "sha": "777000a" }, ... ] }
   * 有了它，页面上才能"只升到 1.16.9 而不升最新"：按版本拿到当时的 commit，归档按 commit 取。
   */
  private readVersions(work: string): { version: string; sha: string; date?: string }[] {
    const p = this.findMeta(work, ['VERSIONS\\.json']);
    if (!p) return [];
    try {
      const raw = JSON.parse(readFileSync(p, 'utf8'));
      const list = Array.isArray(raw) ? raw : (Array.isArray(raw?.versions) ? raw.versions : []);
      return list
        .map((x: any) => ({
          version: String(x?.version || '').trim(),
          sha: String(x?.sha || x?.commit || '').trim(),
          date: String(x?.date || '').trim() || undefined,
        }))
        .filter((x: { version: string; sha: string }) => /^\d+\.\d+\.\d+$/.test(x.version) && /^[0-9a-f]{7,40}$/i.test(x.sha));
    } catch { return []; }
  }

  private pickNotes(work: string, ver: string): string {
    const p = this.findMeta(work, ['UPDATE_NOTES\\.md', '更新说明\\.md']);
    if (!p) return '';
    let txt = '';
    try { txt = readFileSync(p, 'utf8'); } catch { return ''; }
    const out: string[] = [];
    let on = false;
    for (const raw of txt.split(/\r?\n/)) {
      const line = raw.replace(/\s+$/, '');
      const m = /^##\s+v?(\d+\.\d+\.\d+)/.exec(line.trim());
      if (m) {
        if (on) break;
        if (m[1] === ver) { on = true; continue; }
        continue;
      }
      if (on) out.push(line);
    }
    const s = out.join('\n').trim();
    if (!s) return '';
    return s.length > 1200 ? `${s.slice(0, 1200)}…` : s;
  }

  /** 仓库模式检查：拉归档 → 解压 → 读 VERSION.txt 比版本 */
  private async checkFromGit(git: GitSource) {
    const cur = this.currentVersion();
    const work = join(this.tmpDir, `check-${Date.now()}`);
    mkdirSync(work, { recursive: true });
    const pkg = join(work, 'repo.tar.gz');
    try {
      const got = await this.fetchPackage(git, git.ref, pkg);
      await this.extractPayload(pkg, work);
      const payload = this.locatePayload(work);
      if (!existsSync(payload.dist)) {
        throw new Error(`${git.ref} 分支里没有 dist/，不是运行产物分支；源码分支要在本地编译后用 make_release_branch.ps1 推 release`);
      }
      const latest = this.readVersion(payload.versionFile);
      if (!latest) throw new Error('归档里找不到 VERSION.txt，判断不了版本号');
      const cmp = UpgradeService.cmpVersion(latest, cur);
      // 可选版本：最新版 + VERSIONS.json 里比当前新的历史版本（降级请走回滚，不在这里选）
      const hist = this.readVersions(work).filter((v) => UpgradeService.cmpVersion(v.version, cur) > 0 && v.version !== latest);
      // 每个可选版本都带自己的更新简介：页面上选了哪个版本，就显示那个版本改了什么，
      // 不能拿最新版的说明去描述一个中间版本（1.27.0 起）。
      const versions = [
        { version: latest, ref: git.ref, latest: true, notes: this.pickNotes(work, latest) },
        ...hist
          .sort((a, b) => UpgradeService.cmpVersion(b.version, a.version))
          .map((v) => ({ version: v.version, ref: v.sha, latest: false, date: v.date, notes: this.pickNotes(work, v.version) })),
      ];
      const sqlFiles = this.listSqlFiles(payload.base);
      return {
        source: git.source,
        // 页面只给不带令牌的地址，Gitee 私有镜像的 access_token 不能漏到前端
        manifestUrl: this.publicUrl(git),
        sourceKind: git.kind,
        current: cur,
        latest,
        build: '',
        notes: this.pickNotes(work, latest),
        size: got.size,
        sql: sqlFiles,
        // 这一版带 SQL，或本身是跨版本升级（主/次版本变了）——升级成功后都会关闭降级通道，
        // 提前在页面上说清楚；跨版本即使这包没 SQL，库结构也大概率动过（由启动自迁移补齐）
        schemaChange: sqlFiles.length > 0 || this.isCrossVersion(cur, latest),
        upgradable: cmp > 0,
        versions,
        reason: cmp > 0 ? '' : (cmp === 0
          ? `当前版本是 ${cur}，与仓库 ${git.ref} 上的 ${latest} 版本一致，无需更新`
          : `当前已是 ${cur}，仓库 ${git.ref} 上的 ${latest} 不比它新`),
      };
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }

  /** 建表（幂等），避免升级器本身依赖一次手工 SQL */
  private async ensureTable() {
    await this.db.query(`CREATE TABLE IF NOT EXISTS sys_upgrade_log (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      from_version VARCHAR(32) NULL,
      to_version VARCHAR(32) NULL,
      build VARCHAR(32) NULL,
      mode VARCHAR(16) NOT NULL DEFAULT 'apply',
      status VARCHAR(16) NOT NULL DEFAULT 'running',
      step VARCHAR(64) NULL,
      message VARCHAR(500) NULL,
      detail MEDIUMTEXT NULL,
      backup_dir VARCHAR(255) NULL,
      package_url VARCHAR(500) NULL,
      package_sha256 CHAR(64) NULL,
      operator_id BIGINT NULL,
      operator_name VARCHAR(64) NULL,
      started_at DATETIME NULL,
      finished_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      logged TINYINT NOT NULL DEFAULT 0
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => null);
    // 老库的表没有 logged 列：补上（已经写过日志中心的不重复写）
    await this.db.query('ALTER TABLE sys_upgrade_log ADD COLUMN logged TINYINT NOT NULL DEFAULT 0')
      .catch(() => null);
    await this.db.query(`CREATE TABLE IF NOT EXISTS sys_upgrade_sql (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      version VARCHAR(32) NOT NULL,
      file_name VARCHAR(190) NOT NULL,
      sha256 CHAR(64) NULL,
      executed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uk_ver_file (version, file_name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`).catch(() => null);
  }

  /** 投递升级任务，立即返回日志 id，前端轮询 /status/:id */
  async apply(body: any) {
    try { return await this.doApply(body); } catch (e: any) { this.rethrowBiz(e); }
  }

  private async doApply(body: any) {
    await this.ensureTable();
    if (this.busyId) throw new Error(`已有升级任务在跑（#${this.busyId}），等它结束再操作`);
    const manifestUrl = String(body?.manifestUrl || process.env.UPGRADE_MANIFEST_URL || '').trim();
    const dryRun = !!body?.dryRun;
    const wantVer = String(body?.targetVersion || '').trim();
    // 所有可用升级源：主源（CNB）+ 备用源（Gitee 镜像），逐个试，任一成功即用
    const sources = this.gitSources();
    let m!: UpgradeManifest;
    let prepared: { pkgFile: string; workDir: string; size: number; sha256: string } | null = null;
    if (!manifestUrl && sources.length) {
      // 仓库模式：主源连不上/超时/HTTP 报错就自动切备用源，切源写日志中心
      const got = await this.trySources('下载升级包', (src) => this.planFromSource(src, wantVer));
      m = got.value.m;
      prepared = got.value.prepared;
    } else {
      if (!manifestUrl) throw new Error('没有配置升级源（页面填清单地址，或在 .env 设 UPGRADE_GIT_REPO）');
      m = await this.fetchJson(manifestUrl);
    }
    if (!m?.version || !m?.url) throw new Error('清单格式不对：至少要包含 version 和 url');

    const from = this.currentVersion();
    const cmp = UpgradeService.cmpVersion(m.version, from);
    if (cmp <= 0) throw new Error(`当前已是 ${from}，目标版本 ${m.version} 不比它新；要降版本请用历史记录里的回滚`);
    if (m.minVersion && UpgradeService.cmpVersion(from, m.minVersion) < 0) {
      throw new Error(`当前 ${from} 低于该包要求的最低版本 ${m.minVersion}，不能直接跨版本升级`);
    }

    const user: any = currentUser();
    const id = await this.db.insert('sys_upgrade_log', {
      from_version: from,
      to_version: m.version,
      build: m.build || null,
      mode: dryRun ? 'dryRun' : 'apply',
      status: 'running',
      step: 'queued',
      message: '任务已投递',
      package_url: m.url,
      package_sha256: m.sha256 || null,
      operator_id: user?.userId ?? null,
      operator_name: user?.realName || user?.username || null,
      started_at: new Date(),
    });
    this.busyId = id;
    // 发起也留一条：万一升级把服务搞挂了、终态没写上，至少日志中心能看到谁在什么时候点过
    await this.db.insert('sys_operation_log', {
      store_id: null,
      user_id: user?.userId ?? null,
      module: 'SYSTEM',
      operation: `系统升级：发起${dryRun ? '演练' : '升级'} ${from} → ${m.version}`.slice(0, 190),
      method: 'POST',
      url: '/api/upgrade/apply',
      params: JSON.stringify({ 升级记录: id, 从: from, 到: m.version, 方式: dryRun ? '演练' : '升级' }).slice(0, 2000),
      result: '任务已投递',
      success: 1,
      cost_ms: 0,
      created_at: new Date(),
    }).catch(() => null);
    // 后台跑，不阻塞 HTTP；前端靠 /status 轮询
    // 坑：这里以前是 .catch(() => null)，任务里抛出的异常就这么静默吞掉了，
    //     前端只看到「升级中」一直转、服务器上什么都不留，无法定位。改成留一条告警日志。
    this.runJob(id, m, manifestUrl, dryRun, prepared)
      .catch((e: any) => this.warnQuiet(`升级任务 #${id} 后台执行异常`, e));
    return { id, from, to: m.version, dryRun };
  }

  /**
   * 从一个源准备升级包：拉归档 → 解压 → 看清 VERSION.txt 再决定升哪个版本。
   * 单独摘成方法，是为了主源（CNB）拉不下来时，同一套逻辑能在备用源（Gitee）上原样再跑一遍。
   */
  private async planFromSource(
    src: GitSource,
    wantVer: string,
  ): Promise<{ m: UpgradeManifest; prepared: { pkgFile: string; workDir: string; size: number; sha256: string } }> {
    // 仓库模式：先把归档拉下来解开，看清楚里面的版本号再决定要不要升
    const base = await this.prepareGit(src);
    let chosen: any = base;
    let hitRef = src.ref;
    if (wantVer && wantVer !== base.version) {
      // 指定了别的版本：从 VERSIONS.json 里找当时的 commit，按 commit 取归档，绝不偷换成最新
      const hist = this.readVersions(base.workDir);
      const hit = hist.find((v) => v.version === wantVer);
      if (!hit) {
        // 只列比当前高的，避免把"能升的"和"得回滚的"混在一起说
        const cur0 = this.currentVersion();
        const avail = [
          ...(UpgradeService.cmpVersion(base.version, cur0) > 0 ? [base.version] : []),
          ...hist.filter((v) => UpgradeService.cmpVersion(v.version, cur0) > 0).map((v) => v.version),
        ];
        rmSync(base.workDir, { recursive: true, force: true });
        throw new Error(avail.length
          ? `仓库里没有 ${wantVer} 这个版本；当前 ${cur0}，可升级到：${avail.join(' / ')}（要降版本请用回滚）`
          : `仓库里没有 ${wantVer} 这个版本；当前 ${cur0}，仓库里没有比它更新的版本`);
      }
      // 指定版本取包失败时要说人话：清单里可能还留着已经下架的旧版本（release 分支以前每次发布
      // 都整体重建，历史产物被冲掉过），照它的 sha 取只能拿到源码树或者直接 404，
      // 四个源轮流失败会显示成一堆技术报错，看不出「这版没了、升最新就行」。
      try {
        chosen = await this.prepareGit({ ...src, ref: hit.sha, url: this.archiveUrlOf(src, hit.sha), source: `${src.repo} @ ${hit.version}` });
      } catch (e: any) {
        rmSync(base.workDir, { recursive: true, force: true });
        throw new Error(
          `${wantVer} 这一版的升级包在仓库里已经取不到了（${e?.message || e}）。` +
          `当前是 ${this.currentVersion()}，请把目标版本改成最新的 ${base.version} 再升级`,
        );
      }
      hitRef = hit.sha;
      if (chosen.version !== wantVer) {
        rmSync(chosen.workDir, { recursive: true, force: true });
        rmSync(base.workDir, { recursive: true, force: true });
        throw new Error(`取到的归档版本是 ${chosen.version}，和要升的 ${wantVer} 不一致，已中止`);
      }
      rmSync(base.workDir, { recursive: true, force: true });   // 最新版那份用不上了
    }
    // 落库/展示用的地址一律去掉令牌参数：sys_upgrade_log.package_url 会被页面和导出看到
    const pkgUrl = hitRef === src.ref ? this.publicUrl(src) : this.publicUrl(src, hitRef);
    return {
      // 指定历史版本时，更新简介取那个版本的段落
      m: { version: chosen.version, url: pkgUrl, build: '', notes: this.pickNotes(chosen.workDir, chosen.version) },
      prepared: { pkgFile: chosen.pkgFile, workDir: chosen.workDir, size: chosen.size, sha256: chosen.sha256 },
    };
  }

  /**
   * 只解出 dist / public / VERSION.txt。
   * 不能整棵树解开：源码分支里有中文目录名，Windows 的 bsdtar 会整片报 Invalid empty pathname；
   * 而且升级只用运行产物，别的解出来也没用。按 tar 条目列表精确指定成员解压。
   */
  private async extractPayload(pkgFile: string, workDir: string): Promise<number> {
    const listed = await execFileP('tar', ['-tzf', pkgFile], { timeout: 180000, maxBuffer: 256 * 1024 * 1024 });
    const entries = String(listed.stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const picks = new Set<string>();
    for (const raw of entries) {
      const name = raw.replace(/^\.\//, '');
      // 非 ASCII 成员一律跳过：Windows 的 tar 用成员名匹配会因编码不一致报 Not found，
      // 而且运行产物（dist/public）本来就是 ASCII 路径
      if (/[^\x00-\x7F]/.test(name)) continue;
      const parts = name.split('/').filter(Boolean);
      if (!parts.length) continue;
      const di = parts.findIndex((p) => p === 'dist' || p === 'public');
      if (di >= 0) picks.add(parts.slice(0, di + 1).join('/'));
      // 升级 SQL 目录：只认归档根或产物上一级的 sql/（release 里是 backend-nestjs/sql），
      // 不能按名字泛匹配，源码与依赖里有太多叫 sql 的目录
      if (parts.length <= 2 && parts[parts.length - 1].toLowerCase() === 'sql') picks.add(parts.join('/'));
      // VERSION.txt 只认归档根目录或产物上一级，别把源码里某个 version.txt 也拿来解
      const fn = parts[parts.length - 1].toLowerCase();
      if (fn === 'version.txt' && parts.length <= 2) picks.add(parts.join('/'));
      // 更新简介同样只认归档根或产物上一级（release 里叫 UPDATE_NOTES.md）
      if (fn === 'update_notes.md' && parts.length <= 2) picks.add(parts.join('/'));
      // 可选版本清单（VERSIONS.json）：记录历史版本对应的 commit，供"升到指定版本"用
      if (fn === 'versions.json' && parts.length <= 2) picks.add(parts.join('/'));
    }
    if (!picks.size) {
      throw new Error('归档里没有 dist/ 目录，这个分支不是运行产物分支；源码分支要在本地编译后用 make_release_branch.ps1 推 release');
    }
    const list = Array.from(picks);
    // 分批解压，避免一次命令行太长
    for (let i = 0; i < list.length; i += 40) {
      await execFileP('tar', ['-xzf', pkgFile, '-C', workDir, ...list.slice(i, i + 40)], { timeout: 180000 });
    }
    return this.countFiles(workDir);
  }

  /**
   * 取某个源在指定 ref 上的升级包（落成本地 tar.gz），返回包大小与 sha256。
   * 三个 HTTP 源走各自的归档接口；Codeup 没得走——网页归档地址只认浏览器会话，
   * 带 Basic 认证也只会 302 跳 SSO 登录页，所以改成服务器自己 git clone --depth 1 再本地打包，
   * 打成 tar.gz 后，后面解包/定位 dist/public 的流程四个源完全共用。
   */
  private async fetchPackage(src: GitSource, ref: string, pkgFile: string): Promise<{ size: number; sha256: string }> {
    if (src.kind !== 'codeup') {
      return this.download(this.archiveUrlOf(src, ref), pkgFile, src.authToken);
    }
    const work = `${pkgFile}-clone`;
    rmSync(work, { recursive: true, force: true });
    mkdirSync(work, { recursive: true });
    try {
      await this.cloneCodeup(src, ref, join(work, 'src'));
      // .git 目录不要（几十 MB 的二进制对象，升级用不到），成员名保留 src/ 前缀，locatePayload 照样能下钻找到
      await execFileP('tar', ['-czf', pkgFile, '-C', work, '--exclude=src/.git', 'src'], { timeout: 300000 });
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
    const buf = readFileSync(pkgFile);
    if (buf.length < 2 || buf[0] !== 0x1f || buf[1] !== 0x8b) throw new Error('Codeup 取包失败：本地打出来的不是 tar.gz');
    return { size: buf.length, sha256: createHash('sha256').update(buf).digest('hex') };
  }

  /**
   * Codeup 取包：init + remote add + fetch --depth 1 + checkout FETCH_HEAD。
   * 为什么不用 git clone --branch：指定历史版本时 ref 是 commit sha，--branch 只认分支和标签。
   * 令牌放 URL 的密码位（账号用克隆账号，不是平台登录名）；git 报错会把整条 URL 打出来，
   * 所以抛出前把令牌替换成 *** ，防止明文进日志中心和页面。
   */
  private async cloneCodeup(src: GitSource, ref: string, dest: string): Promise<void> {
    const url = `https://${encodeURIComponent(src.gitUser || '')}:${encodeURIComponent(src.authToken || '')}@${src.host}/${src.repo}.git`;
    const mask = (m: string) => (src.authToken ? String(m || '').split(src.authToken).join('***') : String(m || ''));
    const opts = { timeout: 900000, maxBuffer: 64 * 1024 * 1024 };
    try {
      mkdirSync(dest, { recursive: true });
      await execFileP('git', ['init', '-q', dest], opts);
      await execFileP('git', ['-C', dest, 'remote', 'add', 'origin', url], opts);
      await execFileP('git', ['-C', dest, '-c', 'credential.helper=', '-c', 'core.askPass=', 'fetch', '-q', '--depth', '1', '--no-tags', 'origin', ref], opts);
      await execFileP('git', ['-C', dest, 'checkout', '-q', 'FETCH_HEAD'], opts);
    } catch (e: any) {
      const msg = mask(e?.stderr || e?.message || String(e)).replace(/\s+/g, ' ').trim();
      if (/ENOENT/.test(msg)) throw new Error('这台服务器没有 git 命令，Codeup 源用不了（其它源不受影响，装好 git 后自动可用）');
      throw new Error(`Codeup 取包失败（${src.host}/${src.repo} @ ${ref}）：${msg.slice(0, 300)}`);
    }
  }

  /** 仓库模式：下载归档 → 解压 → 定位 dist/public → 读版本号 */
  private async prepareGit(git: GitSource) {
    const workDir = join(this.tmpDir, `git-${Date.now()}`);
    mkdirSync(workDir, { recursive: true });
    const pkgFile = join(workDir, 'repo.tar.gz');
    try {
      const got = await this.fetchPackage(git, git.ref, pkgFile);
      await this.extractPayload(pkgFile, workDir);
      const payload = this.locatePayload(workDir);
      if (!existsSync(payload.dist)) {
        // 按 commit sha 取归档时，可能取到的是源码树（这个 sha 在 main 上有、在 release 上早被覆盖），
        // 也可能是个已经不可达的旧提交。统一说成「这版产物不在这里」，别让人以为是分支名配错了。
        throw new Error(`${git.source || git.ref} 的包里没有 dist/，不是运行产物包（该版本产物可能已下架，请直接升最新版）`);
      }
      const version = this.readVersion(payload.versionFile);
      if (!version) throw new Error('归档里找不到 VERSION.txt，判断不了版本号');
      return { version, pkgFile, workDir, payload, size: got.size, sha256: got.sha256 };
    } catch (e) {
      rmSync(workDir, { recursive: true, force: true });
      throw e;
    }
  }

  async status(id: number) {
    await this.ensureTable();
    let row = await this.db.one<any>(`SELECT * FROM sys_upgrade_log WHERE id=?`, [id]);
    if (!row) throw new Error('升级记录不存在');
    // 走到「重启」这一步时，主进程已经被重启杀掉，结果由收尾脚本落文件；
    // 服务起来后这里做一次惰性对账，把状态补回数据库
    if (row.status === 'restarting') {
      const done = this.readFinisherResult(id);
      if (done) {
        let status = String(done.status || 'failed');
        let message = String(done.message || '');
        let steps: StepLog[] = done.steps || [];
        if (status === 'failed' && row.backup_dir) {
          try {
            this.restoreBackup(String(row.backup_dir));
            steps = steps.concat([{ at: new Date().toISOString(), step: 'rollback', ok: true, msg: '健康检查未通过，已恢复到升级前状态' }]);
            status = 'rolledback';
            message = '健康检查未通过，已自动回滚';
          } catch (e: any) {
            steps = steps.concat([{ at: new Date().toISOString(), step: 'rollback', ok: false, msg: e?.message || String(e) }]);
          }
        }
        await this.patch(id, {
          status, message: message.slice(0, 200), step: status, finished_at: new Date(), detail: JSON.stringify(steps),
        });
        row = await this.db.one<any>(`SELECT * FROM sys_upgrade_log WHERE id=?`, [id]);
      }
    }
    // 本进程并没有在跑这个任务（服务重启 / 进程退出过），又没留下结论 → 判为中断，
    // 否则重启一次就会留下一条永远显示「进行中」的僵尸记录
    if (row.status === 'running' && Number(row.id) !== Number(this.busyId)) {
      let prev: StepLog[] = [];
      try { prev = row.detail ? JSON.parse(row.detail) : []; } catch { prev = []; }
      prev = prev.concat([{
        at: new Date().toISOString(), step: 'abort', ok: false,
        msg: '任务执行到一半被打断（服务重启或进程退出），没有走到覆盖收尾',
      }]);
      await this.patch(id, {
        status: 'failed', step: 'abort',
        message: '任务被打断（服务重启或进程退出），本次未改动文件，可重新升级',
        finished_at: new Date(), detail: JSON.stringify(prev),
      });
      row = await this.db.one<any>(`SELECT * FROM sys_upgrade_log WHERE id=?`, [id]);
    }
    let detail: StepLog[] = [];
    try { detail = row.detail ? JSON.parse(row.detail) : []; } catch { detail = []; }
    return { ...row, steps: detail };
  }

  /** 收尾脚本写的结果文件（重启+健康检查的结论） */
  private readFinisherResult(id: number): any {
    const f = join(this.tmpDir, `job-${id}.result.json`);
    if (!existsSync(f)) return null;
    try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; }
  }

  /**
   * 起一个脱离当前进程树的收尾脚本：执行重启命令 → 等健康 → 写结果文件。
   * 主进程马上会被重启杀掉，所以这一步不能自己 await。
   */
  private spawnFinisher(id: number, m: UpgradeManifest, steps: StepLog[], backupPath: string, restartCmd: string) {
    const pendingFile = join(this.tmpDir, `job-${id}.pending.json`);
    const resultFile = join(this.tmpDir, `job-${id}.result.json`);
    const scriptFile = join(this.tmpDir, 'finisher.js');
    mkdirSync(this.tmpDir, { recursive: true });
    writeFileSync(pendingFile, JSON.stringify({
      id, version: m.version, restartCmd, backupPath,
      healthUrl: String(process.env.UPGRADE_HEALTH_URL || `http://127.0.0.1:${process.env.PORT || 54619}/api/health`),
      steps,
    }), 'utf8');
    writeFileSync(scriptFile, FINISHER_JS, 'utf8');
    try { rmSync(resultFile, { force: true }); } catch { /* 没有就算了 */ }
    const child = spawn(process.execPath, [scriptFile, pendingFile, resultFile], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
  }

  /**
   * 递归复制目录/文件。
   * 不用 fs.cpSync：Node 22 在 Windows + 非 ASCII 路径下（本机 D:\零售系统-V1.0.0 就带中文）
   * 会让进程直接 fastfail 退出（退出码 0xC0000409），没有任何异常栈，所以自己逐层复制。
   */
  private copyTree(src: string, dest: string) {
    const st = lstatSync(src);
    if (st.isDirectory()) {
      mkdirSync(dest, { recursive: true });
      for (const ent of readdirSync(src, { withFileTypes: true })) {
        this.copyTree(join(src, ent.name), join(dest, ent.name));
      }
    } else {
      mkdirSync(join(dest, '..'), { recursive: true });
      fsx.copyFileSync(src, dest);
    }
  }
  /**
   * 两处版本文件对账。
   *
   * 升级器读的是「部署根上一级」的 VERSION.txt —— 那才是真正生效的那份。
   * 但部署根里面也可能留着另一份老版本文件：线上实测 `backend-nestjs/VERSION.txt` 还是 1.19.0
   * （历史手工部署的残留，Dec 25 的老文件），而上一级那份是正常的 1.54.11。
   * 平时不会出问题，可一旦上一级那份被删掉，versionFile 就会回落到这份老值，
   * 版本判断跟着整个错位：升级中心显示错版本、跨版本判断错、回滚按钮该出不出。
   * 所以每次启动把根的残留那份对齐到上一级的真值。
   */
  private syncVersionFiles(): boolean {
    const main = join(this.root, '..', 'VERSION.txt');
    const legacy = join(this.root, 'VERSION.txt');
    if (!existsSync(main) || !existsSync(legacy)) return false;
    const a = readFileSync(main, 'utf8').trim();
    const b = readFileSync(legacy, 'utf8').trim();
    if (!a || a === b) return false;
    writeFileSync(legacy, `${a}\n`, 'utf8');
    console.warn(`[升级] 部署根里的残留版本文件是 ${b}，已按生效版本对齐为 ${a}（${legacy}）`);
    return true;
  }

  /**
   * 安装包的保命副本目录：部署根上一级的 download-store。
   *
   * 为什么单独在外面存一份：public/download 里是安卓 APK、Windows 安装程序、传秤工具，
   * 四百多兆，既进不了升级包（发布脚本 /XD download 排除），也不进升级备份（BACKUP_SKIP_PUBLIC），
   * 而升级/回滚历史上都是整目录替换。2027-01-01 就是被「手动回滚」连目录一起删光，
   * 现场连一个能拷回来的正式副本都没有，只能去 upgrade-backup/rollback_* 里碰运气。
   * 有了这个副本，哪个版本的代码把目录删了，启动都能自动补回来。
   */
  private get downloadStore(): string {
    return join(this.root, '..', 'download-store');
  }

  /**
   * 线上对外的安装包目录（public/download，由后端 app.useStaticAssets 静态托管，
   * nginx 只做 proxy_pass 反代，不直接读这个目录 —— 别被旧说法带偏）
   */
  private get publicDownloadDir(): string {
    return join(this.root, 'public', 'download');
  }

  /**
   * 目录清单：相对路径 + 字节数，按名字排好序。
   * 用来判断「public/download 和 download-store 是不是同一批文件」，
   * 比逐字节比对省事，443MB 一秒内能算完。
   */
  private dirManifest(dir: string): string[] {
    const out: string[] = [];
    const walk = (abs: string, rel: string) => {
      for (const ent of readdirSync(abs, { withFileTypes: true })) {
        const sub = join(abs, ent.name);
        const name = rel ? `${rel}/${ent.name}` : ent.name;
        if (ent.isDirectory()) { walk(sub, name); continue; }
        if (!ent.isFile()) continue;
        out.push(`${name}\t${statSync(sub).size}`);
      }
    };
    walk(dir, '');
    return out.sort();
  }

  /**
   * 把 public/download 同步到 download-store 保命副本。
   * 只有文件清单不一致时才真拷（443MB 拷一次十来秒，不能每次升级都白拷）。
   * 返回 true 表示这次真同步了。
   */
  private mirrorDownload(): boolean {
    const src = this.publicDownloadDir;
    if (!existsSync(src)) return false;
    let a: string[] = [];
    let b: string[] = [];
    try { a = this.dirManifest(src); } catch { return false; }
    if (!a.length) return false;
    try { b = existsSync(this.downloadStore) ? this.dirManifest(this.downloadStore) : []; } catch { b = []; }
    if (a.join('\n') === b.join('\n')) return false;
    // 先清干净再拷：清单不一致说明副本过期，混着放会出现「旧文件回魂」
    rmSync(this.downloadStore, { recursive: true, force: true });
    mkdirSync(this.downloadStore, { recursive: true });
    this.copyTree(src, this.downloadStore);
    return true;
  }

  /**
   * 安装包目录自愈：public/download 没了或空了，就从 download-store 还原。
   * 升级、回滚、启动三处都会调一次；返回 true 表示这次真补了东西。
   *
   * 坑（2027-01-01 踩实）：触发这条的正是「回滚删掉整个 public」——
   * 旧版本代码里没有这个兜底，只能靠人发现下载页 404 再手工 scp。
   */
  private ensureDownload(): boolean {
    const dl = this.publicDownloadDir;
    const store = this.downloadStore;
    let alive = 0;
    try { alive = existsSync(dl) ? readdirSync(dl).length : 0; } catch { alive = 0; }
    if (alive > 0) {
      // 门面还在，顺手把副本对齐一次（新上传的安装包要能进副本，否则下次被删就丢新的）
      this.mirrorDownload();
      return false;
    }
    if (!existsSync(store)) {
      this.warnQuiet('安装包目录 public/download 是空的、download-store 也没有副本', new Error('只能从升级备份 upgrade-backup/rollback_* 里人工恢复'));
      return false;
    }
    mkdirSync(join(dl, '..'), { recursive: true });
    rmSync(dl, { recursive: true, force: true });
    this.copyTree(store, dl);
    console.warn(`[升级] 安装包目录被删过，已从 ${store} 自动还原到 ${dl}`);
    return true;
  }

  /**
   * 用备份目录里的 dist / public 整体替换线上目录，返回是否真的替换了。
   *
   * 坑（2027-01-01 踩实）：public/download 放的是安卓 APK、Windows 安装包、传秤工具，四百多兆，
   * 备份按设计跳过它（见 BACKUP_SKIP_PUBLIC）。这里如果直接删掉整目录再把备份拷回来，
   * 线上安装包会跟着目录一起消失、后台下载页当场 404 —— 当时是「手动回滚」那条路删的。
   * 所以 public 一律先把 download 抽到临时目录，替换完成再原样放回；
   * 手动回滚、升级失败自动回滚、恢复备份三条路都走这个方法，别再各写一遍。
   */
  private replaceSubFromBackup(dir: string, sub: 'dist' | 'public'): boolean {
    const src = join(dir, sub);
    if (!existsSync(src)) return false;
    const dest = join(this.root, sub);
    let keepDl: string | null = null;
    if (sub === 'public') {
      const dl = join(dest, 'download');
      if (existsSync(dl)) {
        mkdirSync(this.tmpDir, { recursive: true });
        keepDl = join(this.tmpDir, `keep-download-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
        this.copyTree(dl, keepDl);
      }
    }
    rmSync(dest, { recursive: true, force: true });
    this.copyTree(src, dest);
    if (keepDl) {
      rmSync(join(dest, 'download'), { recursive: true, force: true });
      this.copyTree(keepDl, join(dest, 'download'));
      rmSync(keepDl, { recursive: true, force: true });
    }
    // public 替换完必须收尾一次：现场原来就没有 download（或被上一版旧代码删过）时，
    // keepDl 是空的，这里会从 download-store 把安装包补回来；有的话顺手对齐副本。
    if (sub === 'public') {
      try { this.ensureDownload(); } catch (e: any) { this.warnQuiet('替换 public 后检查安装包目录失败', e); }
    }
    return true;
  }
  private restoreBackup(dir: string) {
    for (const sub of ['dist', 'public'] as const) this.replaceSubFromBackup(dir, sub);
    const bv = join(dir, 'VERSION.txt');
    if (existsSync(bv)) fsx.copyFileSync(bv, this.versionFile);
  }


  async history(page = 1, size = 20) {
    await this.ensureTable();
    const p = Math.max(1, Number(page) || 1);
    const s = Math.min(100, Math.max(1, Number(size) || 20));
    // 用户编码走 sys_user 实时关联：日志表里只留了 operator_id 和名字，而名字会重名
    // （用户表里真有两个「张小明」：01003 和 01005），只有编码才分得清是谁点的升级。
    // 历史记录都有 operator_id，所以关联一次就把老数据的编码一起补出来了，不用加列、不用回填。
    const rows = await this.db.query<any[]>(
      `SELECT l.id, l.from_version, l.to_version, l.build, l.mode, l.status, l.step, l.message, l.detail,
              l.operator_name, COALESCE(NULLIF(u.user_code, ''), '') AS operator_code,
              l.started_at, l.finished_at, l.backup_dir
         FROM sys_upgrade_log l
         LEFT JOIN sys_user u ON u.id = l.operator_id
        ORDER BY l.id DESC LIMIT ? OFFSET ?`,
      [s, (p - 1) * s],
    );
    const c = await this.db.one<any>(`SELECT COUNT(*) AS n FROM sys_upgrade_log`);
    // 回滚入口只给唯一一条：最近一次成功升级、且当前版本正好是它升级后的版本
    // （老记录一律不给按钮，避免「回滚到很早以前」把中间几次升级连带抹掉）
    const cur = this.currentVersion();
    const last = await this.rollbackTarget().catch(() => null);
    const list = (rows || []).map((r: any) => {
      const same = !!last && Number(last.id) === Number(r.id);
      const sqlRan = this.applyRanSql(r);
      const cross = this.isCrossVersion(r.from_version, r.to_version);
      r.sqlRisk = sqlRan;
      r.crossVersion = cross;
      // 被「不许降级」规则挡下的，说清楚为什么，前端把按钮换成这句提示
      r.rollbackBlock = !same ? ''
        : (sqlRan
          ? `#${r.id} 这次升级执行过数据库脚本，表结构已经改到 ${r.to_version}：升级成功后不允许降级，回退旧程序配新结构会把账目搞乱`
          : (cross
            ? `#${r.id} 是跨版本升级（${r.from_version} → ${r.to_version}），升级成功后不支持降级`
            : ''));
      // 回滚入口只给唯一一条：最近一次成功升级、当前版本正好是它升级后的版本，
      // 且这一版没动过表结构、也不是跨版本升级
      r.canRollback = same
        && String(r.to_version || '') === cur
        && !!r.backup_dir && existsSync(String(r.backup_dir))
        && !sqlRan && !cross;
      return r;
    });
    return {
      records: list, total: Number(c?.n || 0), page: p, size: s, currentVersion: cur,
      rollbackRule: '升级可选中间版本、默认最新，且只升不降：跨版本或执行过数据库脚本的升级，成功后一律不可降级（程序能换回旧版，数据库退不回去，账会错乱），确需退回请用升级前备份的数据库+程序整机恢复；仅同版本小修补可凭管理员密码回滚最近一次，每条限一次。',
    };
  }

  // ---------------- 任务执行 ----------------

  private async runJob(
    id: number, m: UpgradeManifest, manifestUrl: string, dryRun: boolean,
    prepared?: { pkgFile: string; workDir: string; size: number; sha256: string } | null,
  ) {
    const steps: StepLog[] = [];
    const stage = async (step: string, fn: () => Promise<string> | string) => {
      try {
        const msg = await fn();
        steps.push({ at: new Date().toISOString(), step, ok: true, msg: String(msg || '') });
        await this.patch(id, { step, message: String(msg || '').slice(0, 200), detail: JSON.stringify(steps) });
        return true;
      } catch (e: any) {
        steps.push({ at: new Date().toISOString(), step, ok: false, msg: e?.message || String(e) });
        await this.patch(id, { step, message: ('失败：' + (e?.message || e)).slice(0, 200), detail: JSON.stringify(steps) });
        throw e;
      }
    };

    const workDir = prepared ? prepared.workDir : join(this.tmpDir, `job-${id}-${Date.now()}`);
    const pkgFile = prepared ? prepared.pkgFile : join(workDir, 'pkg.tar.gz');
    const unpackDir = prepared ? prepared.workDir : join(workDir, 'unpack');
    let payload = { base: unpackDir, dist: join(unpackDir, 'dist'), public: join(unpackDir, 'public'), versionFile: '' };
    // 清单模式要重新下载包的场合才用得到令牌：取主源（CNB）的 Bearer 令牌；
    // 仓库模式在检查/发起时已经把包拉好了（prepared），不会走这里
    const token = this.gitSources().find((s) => s.primary)?.authToken || '';
    let backupPath = '';

    try {
      await stage('prepare', () => {
        mkdirSync(workDir, { recursive: true });
        return `工作目录 ${workDir}`;
      });

      await stage('download', async () => {
        if (prepared) {
          await this.patch(id, { package_sha256: prepared.sha256 });
          return `${(prepared.size / 1024 / 1024).toFixed(2)} MB，sha256 ${prepared.sha256.slice(0, 16)}…（检查更新时已下载）`;
        }
        const got = await this.download(m.url, pkgFile, token);
        if (m.size && got.size !== Number(m.size)) {
          throw new Error(`包大小不对：期望 ${m.size} 字节，实际 ${got.size} 字节`);
        }
        if (m.sha256 && got.sha256.toLowerCase() !== String(m.sha256).toLowerCase()) {
          throw new Error(`sha256 校验不通过：期望 ${m.sha256}，实际 ${got.sha256}`);
        }
        await this.patch(id, { package_sha256: got.sha256 });
        return `${(got.size / 1024 / 1024).toFixed(2)} MB，sha256 ${got.sha256.slice(0, 16)}…`;
      });

      await stage('unpack', async () => {
        if (!prepared) {
          mkdirSync(unpackDir, { recursive: true });
          await execFileP('tar', ['-xzf', pkgFile, '-C', unpackDir], { timeout: 120000 });
        }
        payload = this.locatePayload(unpackDir);
        const hasDist = existsSync(payload.dist);
        const hasPublic = existsSync(payload.public);
        if (!hasDist && !hasPublic) throw new Error('包里既没有 dist/ 也没有 public/，不像升级包');
        return `解压出 ${this.countFiles(payload.base)} 个文件`;
      });

      if (dryRun) {
        await this.patch(id, {
          status: 'success', step: 'dryRun', message: '模拟升级完成（未覆盖任何文件、未执行 SQL、未重启）',
          finished_at: new Date(), detail: JSON.stringify(steps),
        });
        rmSync(workDir, { recursive: true, force: true });
        return;
      }

      await stage('backup', async () => {
        const stamp = this.stamp14();
        backupPath = join(this.backupDir, `${m.version}_${stamp}`);
        mkdirSync(backupPath, { recursive: true });
        // 备份里不含安装包，所以先给安装包留一份正式副本：后面任何一次回滚（本版代码或
        // 将来被换回旧版代码）删掉了 public/download，都能靠它还原，不用再去 rollback_* 碰运气
        this.mirrorDownload();
        for (const sub of ['dist', 'public']) {
          const src = join(this.root, sub);
          if (!existsSync(src)) continue;
          // public/download 放的是安卓 APK、Windows 安装包、传秤工具，四百多兆，
          // 跟程序代码无关、回滚也用不上：备份跳过它，一份备份从 400 多兆降到十几兆。
          if (sub === 'public') {
            mkdirSync(join(backupPath, 'public'), { recursive: true });
            for (const ent of readdirSync(src, { withFileTypes: true })) {
              if (UpgradeService.BACKUP_SKIP_PUBLIC.has(ent.name)) continue;
              this.copyTree(join(src, ent.name), join(backupPath, 'public', ent.name));
            }
            continue;
          }
          this.copyTree(src, join(backupPath, sub));
        }
        const vf = this.versionFile;
        if (existsSync(vf)) fsx.copyFileSync(vf, join(backupPath, 'VERSION.txt'));
        await this.patch(id, { backup_dir: backupPath });
        return `已备份到 ${backupPath}（安装包目录 public/download 不进备份）`;
      });

      await stage('overlay', async () => {
        const copied: string[] = [];
        for (const sub of ['dist', 'public']) {
          const src = join(payload.base, sub);
          if (!existsSync(src)) continue;
          const dest = join(this.root, sub);
          mkdirSync(dest, { recursive: true });
          this.copyTree(src, dest);
          copied.push(sub);
        }
        // 覆盖是逐文件拷，不删目录；这一句是给以后改逻辑的人兜底：
        // 真有人把 overlay 改成整目录替换，安装包在这一步就被补回来了
        try { this.ensureDownload(); } catch (e: any) { this.warnQuiet('覆盖后检查安装包目录失败', e); }
        return `已覆盖：${copied.join('、') || '（无）'}`;
      });

      await stage('version', async () => {
        const vf = this.versionFile;
        mkdirSync(join(vf, '..'), { recursive: true });
        const packaged = payload.versionFile;
        const text = packaged && existsSync(packaged) ? readFileSync(packaged, 'utf8') : m.version + '\n';
        writeFileSync(vf, text, 'utf8');
        return `VERSION.txt → ${text.trim()}`;
      });

      await stage('sql', async () => {
        const list = await this.runSql(payload.base, m);
        return list.length ? `执行 ${list.length} 个脚本：${list.join(', ')}` : '该包没有 SQL';
      });

      await stage('restart', async () => {
        const cmd = String(process.env.UPGRADE_RESTART_CMD || '').trim();
        if (!cmd) return '未配置 UPGRADE_RESTART_CMD，跳过重启（需要手工重启服务）';
        // 重启会把自己杀掉，后面的健康检查没法在本进程里做。
        // 把「重启 → 等健康 → 写结果」交给脱离当前进程树的收尾脚本，
        // 服务起来后 status 接口会读 result 文件把状态补上。
        this.spawnFinisher(id, m, steps, backupPath, cmd);
        await this.patch(id, {
          status: 'restarting', step: 'restarting',
          message: '已交给收尾脚本：重启服务并做健康检查', detail: JSON.stringify(steps),
        });
        return '已交接给收尾脚本（重启 + 健康检查）';
      });

      const restartCmd = String(process.env.UPGRADE_RESTART_CMD || '').trim();
      if (restartCmd) return; // 后续由收尾脚本 + status 对账完成，本进程马上会被重启杀掉

      await stage('health', async () => {
        const url = String(process.env.UPGRADE_HEALTH_URL || `http://127.0.0.1:${process.env.PORT || 54619}/api/health`);
        const ok = await this.waitHealthy(url);
        if (!ok) throw new Error(`健康检查没有通过（${url}）`);
        return `健康检查通过 ${url}`;
      });

      await this.patch(id, {
        status: 'success', step: 'done', message: `已升级到 ${m.version}`,
        finished_at: new Date(), detail: JSON.stringify(steps),
      });
      rmSync(workDir, { recursive: true, force: true });
    } catch (e: any) {
      // 只有真正覆盖过文件才回滚；下载/校验/解压失败时不用动现场
      const overlaid = steps.some((s) => s.step === 'overlay' && s.ok);
      let msg = '失败：' + (e?.message || e);
      if (overlaid && backupPath) {
        try {
          // 走统一方法：public 里的 download（安装包）不在备份里，直接整目录替换会把它删掉
          for (const sub of ['dist', 'public'] as const) this.replaceSubFromBackup(backupPath, sub);
          const bv = join(backupPath, 'VERSION.txt');
          if (existsSync(bv)) fsx.copyFileSync(bv, this.versionFile);
          steps.push({ at: new Date().toISOString(), step: 'rollback', ok: true, msg: '已恢复到升级前状态' });
          msg += '；已自动回滚';
        } catch (e2: any) {
          steps.push({ at: new Date().toISOString(), step: 'rollback', ok: false, msg: e2?.message || String(e2) });
          msg += '；回滚也失败了，请人工检查 ' + backupPath;
        }
      }
      await this.patch(id, {
        status: overlaid ? 'rolledback' : 'failed',
        message: msg.slice(0, 200), finished_at: new Date(), detail: JSON.stringify(steps),
      });
    } finally {
      if (this.busyId === id) this.busyId = 0;
    }
  }

  /**
   * 「失败也不该中断流程」的地方统一走这里：既不改调用方行为，也把原因打进控制台与升级日志，
   * 排查时不会出现「明明没升级成功、日志里却什么都没有」。
   */
  private warnQuiet(what: string, e: any) {
    const msg = e?.message || String(e || '未知错误');
    const line = `[升级] ${what}：${msg}`;
    console.warn(line);
    try {
      const dir = join(process.cwd(), 'log');
      if (existsSync(dir)) {
        fsx.appendFileSync(join(dir, 'upgrade-warn.log'), `${new Date().toISOString()} ${line}\n`);
      }
    } catch { /* 连告警文件都写不了就只能打控制台，绝不因此再抛错 */ }
  }

  private async patch(id: number, data: Record<string, any>) {
    const keys = Object.keys(data).filter((k) => data[k] !== undefined);
    if (!keys.length) return;
    const sets = keys.map((k) => `\`${k}\`=?`).join(',');
    // 写任务进度失败不该中断升级流程，但要留痕：以前这里静默吞掉，任务卡住时查不到原因
    await this.db.query(`UPDATE sys_upgrade_log SET ${sets} WHERE id=?`, [...keys.map((k) => data[k]), id])
      .catch((e: any) => this.warnQuiet(`写升级任务进度失败（任务 #${id}）`, e));
    // 走到终态就往日志中心补一条（成功 / 失败 / 自动回滚都算），logged 标记保证只写一次
    if (data.status && UpgradeService.FINAL_STATUS.has(String(data.status))) {
      await this.logUpgradeResult(id).catch((e: any) => this.warnQuiet(`写升级日志中心失败（任务 #${id}）`, e));
    }
  }

  /** 日志中心要看到系统升级：终态（成功/失败/已回滚）落一条到 sys_operation_log */
  private static readonly FINAL_STATUS = new Set(['success', 'failed', 'rolledback']);

  private async logUpgradeResult(id: number) {
    const row = await this.db.one<any>('SELECT * FROM sys_upgrade_log WHERE id=?', [Number(id)]);
    if (!row) return;
    if (Number(row.logged || 0) === 1) return;          // 已经写过，收尾脚本对账 / 轮询不重复写
    const status = String(row.status || '');
    if (!UpgradeService.FINAL_STATUS.has(status)) return;
    const from = String(row.from_version || '');
    const to = String(row.to_version || '');
    const ver = from && to ? `${from} → ${to}` : (to || from);
    const isDry = String(row.mode) === 'dryRun';
    const isRollback = String(row.mode) === 'rollback';
    const head = status === 'success'
      ? (isRollback ? '回滚成功' : (isDry ? '演练通过' : '升级成功'))
      : (status === 'rolledback'
        ? (isDry ? '演练失败已自动回滚' : '升级失败已自动回滚')
        : (isRollback ? '回滚失败' : (isDry ? '演练失败' : '升级失败')));
    // 消息里常带整串 sha256，日志表一行会被撑爆：压成 sha256… 再截断
    const brief = String(row.message || '').replace(/\b[0-9a-f]{32,}\b/gi, 'sha256…').slice(0, 100);
    const op = `系统升级：${head} ${ver}${brief ? `｜${brief}` : ''}`;
    await this.db.insert('sys_operation_log', {
      store_id: null,
      user_id: row.operator_id ?? null,
      module: 'SYSTEM',
      operation: op.slice(0, 190),
      method: 'POST',
      url: String(row.mode) === 'rollback' ? '/api/upgrade/rollback' : '/api/upgrade/apply',
      params: JSON.stringify({
        升级记录: Number(row.id), 从: from, 到: to, 方式: isRollback ? '回滚' : (isDry ? '演练' : '升级'),
      }).slice(0, 2000),
      result: String(row.message || '').slice(0, 500),
      success: status === 'success' ? 1 : 0,
      cost_ms: 0,
      created_at: row.finished_at || new Date(),
    });
    // 打标记失败会让同一条升级记录下次再往日志中心写一遍，属于要能查到的异常，不再静默
    await this.db.query('UPDATE sys_upgrade_log SET logged=1 WHERE id=?', [Number(id)])
      .catch((e: any) => this.warnQuiet(`标记升级记录 #${id} 已写日志失败`, e));
    // 升级成功顺手清一次过期备份（默认只删 30 天前的，最近一份和可回滚的那份不动）
    if (status === 'success' && !isDry && !isRollback) {
      this.cleanBackups().catch(() => null);
    }
  }

  /**
   * 下载升级包 —— 用原生 http/https。
   * 不能用内置 fetch：Node 22 的 undici 在拉大文件时会在 Parser.finish 断言失败，直接把进程打死
   * （2.8MB 的包必现，表现为升级中途服务连不上、日志里只有 ERR_ASSERTION）。
   */
  private download(url: string, dest: string, token = '', redirects = 0): Promise<{ size: number; sha256: string }> {
    return new Promise((resolve, reject) => {
      if (redirects > 4) return reject(new Error('下载重定向次数过多'));
      let target: URL;
      try { target = new URL(url); } catch { return reject(new Error('下载地址不合法：' + url)); }
      const lib: any = target.protocol === 'https:' ? require('https') : require('http');
      // 私有仓库拉归档必须带令牌；公开地址不传 token 时保持原样。
      // 必须带 User-Agent：Gitee 对没 UA 的请求会回一张 HTML 页面（HTTP 200），
      // 存下来是个几万字节的网页，后面 tar 就会报 Unrecognized archive format
      const headers: Record<string, string> = {
        'User-Agent': 'MiLi-Upgrade/1.0 (+retail-pos)',
        Accept: '*/*',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      };
      const req = lib.get(target, { timeout: 120000, headers }, (res: any) => {
        const code = Number(res.statusCode || 0);
        if (code >= 300 && code < 400 && res.headers.location) {
          res.resume();
          const next = new URL(String(res.headers.location), target).toString();
          this.download(next, dest, token, redirects + 1).then(resolve, reject);
          return;
        }
        if (code === 401 || code === 403) {
          res.resume();
          return reject(new Error(`仓库令牌无效或没有这个仓库的权限（HTTP ${code}），检查 UPGRADE_GIT_TOKEN / UPGRADE_GIT_MIRROR_TOKEN 是否过期`));
        }
        if (code !== 200) { res.resume(); return reject(new Error(`下载失败：HTTP ${code} ${url}`)); }
        const file = fsx.createWriteStream(dest);
        const hash = createHash('sha256');
        let size = 0;
        let settled = false;
        const ctype = String(res.headers['content-type'] || '');
        const head: Buffer[] = [];
        res.on('data', (c: Buffer) => {
          size += c.length;
          hash.update(c);
          if (head.length < 2) head.push(c.subarray(0, Math.min(2, c.length)));
        });
        res.on('error', (e: any) => { if (!settled) { settled = true; file.destroy(); reject(e); } });
        file.on('error', (e: any) => { if (!settled) { settled = true; reject(e); } });
        file.on('finish', () => {
          if (settled) return;
          settled = true;
          file.close(() => {
            // 只认 gzip 魔数 1f 8b：仓库站点挡爬虫时照样回 HTTP 200 的一张网页，
            // 存下来再交给 tar 只会报 Unrecognized archive format，看不出真正原因
            const magic = Buffer.concat(head);
            if (magic.length < 2 || magic[0] !== 0x1f || magic[1] !== 0x8b) {
              reject(new Error(`下载到的不是 tar.gz（HTTP 200，${ctype || '无 content-type'}，${size} 字节），仓库站点可能挡了这次请求`));
              return;
            }
            resolve({ size, sha256: hash.digest('hex') });
          });
        });
        res.pipe(file);
      });
      req.on('timeout', () => req.destroy(new Error('下载超时：' + url)));
      req.on('error', (e: any) => reject(e));
    });
  }

  /** 健康检查用的小 GET（同样避开 undici） */
  private httpGetJson(url: string): Promise<{ status: number; json: any }> {
    return new Promise((resolve, reject) => {
      let target: URL;
      try { target = new URL(url); } catch { return reject(new Error('地址不合法：' + url)); }
      const lib: any = target.protocol === 'https:' ? require('https') : require('http');
      const req = lib.get(target, { timeout: 5000 }, (res: any) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: any = null;
          try { json = JSON.parse(text); } catch { json = null; }
          resolve({ status: Number(res.statusCode || 0), json });
        });
        res.on('error', reject);
      });
      req.on('timeout', () => req.destroy(new Error('请求超时：' + url)));
      req.on('error', (e: any) => reject(e));
    });
  }

  /** 包里带了哪些升级 SQL（release 的 sql/ 目录），用于页面显示"SQL 脚本 N 个" */
  private listSqlFiles(base: string): string[] {
    const dir = join(base, 'sql');
    if (!existsSync(dir)) return [];
    try {
      return readdirSync(dir).filter((f: string) => /\.sql$/i.test(f)).sort();
    } catch {
      return [];
    }
  }

  private countFiles(dir: string): number {
    let n = 0;
    for (const d of readdirSync(dir, { withFileTypes: true })) {
      if (d.isDirectory()) n += this.countFiles(join(dir, d.name));
      else n++;
    }
    return n;
  }

  private async runSql(unpackDir: string, m: UpgradeManifest): Promise<string[]> {
    const sqlDir = join(unpackDir, 'sql');
    if (!existsSync(sqlDir)) return [];
    const all = readdirSync(sqlDir).filter((f) => /\.sql$/i.test(f));
    const wanted = (m.sql && m.sql.length) ? m.sql.filter((f) => all.includes(f)) : all.sort();
    const done: string[] = [];
    for (const f of wanted) {
      const text = readFileSync(join(sqlDir, f), 'utf8');
      const sha = createHash('sha256').update(text).digest('hex');
      const hit = await this.db.one<any>(
        `SELECT id FROM sys_upgrade_sql WHERE version=? AND file_name=? LIMIT 1`, [m.version, f]);
      if (hit) continue; // 同一个版本的同一个脚本只跑一次
      // 剥注释 + 按「引号外的分号」切成单条（见 infra/sql-split.ts 的事故说明）：
      // 1.34.0 曾把 PREPARE/EXECUTE 写在一行，老切法把三条并成一条发给 MariaDB，
      // 报 near 'EXECUTE...' 整包回滚。现在切分与守卫都在 infra/sql-split.ts 里统一维护。
      const statements = splitSqlStatements(text);
      if (!statements.length) continue;
      let seq = 0;
      for (const st of statements) {
        seq += 1;
        try {
          // 会话级语句（SET @x / PREPARE / EXECUTE）在连接池下必然出错，先拦成可读错误
          assertNoSessionScopedStatement(st);
          await this.db.query(st);
        } catch (e: any) {
          const brief = st.replace(/\s+/g, ' ').slice(0, 120);
          throw new Error(`SQL 脚本 ${f} 第 ${seq} 条执行失败：${e?.message || e}；语句：${brief}`);
        }
      }
      // 执行过的 SQL 脚本要登记：登记失败会导致下次升级重复执行同一个脚本，必须留痕
      await this.db.query(
        `INSERT INTO sys_upgrade_sql (version, file_name, sha256) VALUES (?,?,?)
         ON DUPLICATE KEY UPDATE executed_at=NOW()`, [m.version, f, sha])
        .catch((e: any) => this.warnQuiet(`登记已执行 SQL 脚本失败（${m.version} / ${f}）`, e));
      done.push(f);
    }
    return done;
  }

  private async waitHealthy(url: string): Promise<boolean> {
    for (let i = 0; i < 20; i++) {
      try {
        const r = await this.httpGetJson(url);
        if (r.status >= 200 && r.status < 300) {
          const j: any = r.json;
          if (j && (j.ok || j.data?.ok || j.code === 0)) return true;
          if (!j) return true;
        }
      } catch { /* 还没起来 */ }
      await new Promise((r) => setTimeout(r, 1000));
    }
    return false;
  }

  /**
   * 从某次升级的备份回滚（人工触发）。
   * 2026-12-25 加固（回滚不能无限来回，否则数据会乱）：
   *  ① 必须输入当前登录账号的密码，密码不对一律不执行；
   *  ② 只允许回滚「最近一次成功升级」，且当前版本必须正好是那次升级后的版本；
   *  ③ 每条升级只能回滚一次，回滚后该记录标记「已回滚」，入口随之消失；
   *  ④ 那次升级执行过 SQL 的，数据库不会跟着退回，必须显式勾选确认；
   *  ⑤ 回滚前的现场仍留一份备份（rollback_*）只作人工抢救用，不再提供「回滚回去」的接口，
   *    要回到新版本就走正常升级。
   */
  async rollback(logId: number, body: any = {}) {
    try { return await this.doRollback(logId, body || {}); } catch (e: any) { this.rethrowBiz(e); }
  }

  /** 二次确认：校验当前登录人的密码（兼容老库遗留明文密码，与登录口径一致） */
  private async assertLoginPassword(pwd: any) {
    const p = String(pwd == null ? '' : pwd);
    if (!p) throw new BizException(Code.PARAM_ERROR, '请输入当前登录账号的密码，再执行回滚');
    const user: any = currentUser();
    const u = await this.db.one<any>(
      `SELECT password FROM sys_user WHERE id=? AND (is_deleted=0 OR is_deleted IS NULL)`, [user.userId],
    );
    if (!u) throw new BizException(Code.UNAUTHORIZED, '账号已失效，请重新登录');
    const stored = String(u.password || '');
    const ok = stored.startsWith('$2') ? await bcrypt.compare(p, stored) : stored === p;
    if (!ok) throw new BizException(Code.PARAM_ERROR, '密码不正确，回滚已取消');
  }

  /**
   * 时间串（给用户看的文案）：统一走东八区。
   * 这里以前按「服务器本地时区」算，服务器在 UTC（新机就是）时，升级记录会比北京时间早 8 小时，
   * 跟后台其它地方的时间对不上，看着像升级发生在几小时前。
   */
  private localStamp(d = new Date()) {
    return ymdhmsOfDate(d);
  }

  /** 那一次升级是否真的执行过 SQL（SQL 不会随回滚退回） */
  private applyRanSql(row: any): boolean {
    let steps: any[] = [];
    try { steps = row?.detail ? JSON.parse(row.detail) : []; } catch { steps = []; }
    return (steps || []).some((s) => s && s.step === 'sql' && s.ok
      && !/没有\s*SQL|无\s*SQL|0\s*个/.test(String(s.msg || '')));
  }

  /** 跨版本升级：主/次版本号变了（1.16.x → 1.17.0），这种升级成功后不给降级 */
  private isCrossVersion(from: any, to: any): boolean {
    const a = String(from || '').split('.').map((n) => Number(n) || 0);
    const b = String(to || '').split('.').map((n) => Number(n) || 0);
    return a[0] !== b[0] || a[1] !== b[1];
  }

  /** 找出唯一允许回滚的记录（最近一次成功升级） */
  private async rollbackTarget() {
    return this.db.one<any>(
      `SELECT * FROM sys_upgrade_log WHERE mode='apply' AND status='success' ORDER BY id DESC LIMIT 1`,
    );
  }

  private async doRollback(logId: number, body: any) {
    await this.assertLoginPassword(body.password);
    await this.ensureTable();
    if (this.busyId) throw new Error(`已有升级任务在跑（#${this.busyId}），等它结束再回滚`);
    const row = await this.db.one<any>(`SELECT * FROM sys_upgrade_log WHERE id=?`, [logId]);
    if (!row) throw new Error('升级记录不存在');
    if (String(row.mode) !== 'apply') throw new Error('只有「升级」记录可以回滚，回滚记录本身不能再回滚');
    if (String(row.status) === 'rolledback') throw new Error(`#${logId} 已经回滚过了，同一次升级只允许回滚一次`);
    const last = await this.rollbackTarget();
    if (!last) throw new Error('没有可回滚的成功升级记录');
    if (Number(last.id) !== Number(logId)) {
      throw new Error(`只能回滚最近一次成功升级（#${last.id}）；#${logId} 更早，回滚会跳过中间几次升级，数据库也回不去。要回到旧版本请用升级包升回`);
    }
    const cur = this.currentVersion();
    if (String(row.to_version || '') !== cur) {
      throw new Error(`当前版本是 ${cur}，不是 #${logId} 升级后的 ${row.to_version}，中间版本又变动过，不能回滚`);
    }
    const dir = String(row.backup_dir || '');
    if (!dir || !existsSync(dir)) throw new Error('这条记录的备份目录已不存在（可能被清理），无法回滚');
    if (this.applyRanSql(row)) {
      throw new Error(`#${logId} 这次升级执行过数据库脚本，表结构已经改到 ${row.to_version}，升级成功后不允许降级：光把程序换回旧版，库结构退不回去，账目和单据都会错乱。确需退回旧版本，只能用这次升级前备份的数据库 + 程序做整机恢复。`);
    }
    if (this.isCrossVersion(row.from_version, row.to_version)) {
      throw new Error(`#${logId} 是跨版本升级（${row.from_version} → ${row.to_version}），升级成功后不支持降级；确需退回旧版本，只能用升级前备份的数据库 + 程序做整机恢复。`);
    }
    const before = cur;
    const stamp = this.stamp14();
    const nowDir = join(this.backupDir, `rollback_${stamp}`);
    mkdirSync(nowDir, { recursive: true });
    // 回滚前把现场留一份备份，只作人工抢救证据，接口不再提供「再滚回来」。
    // 注意：这里**故意连 public/download 一起拷**（443MB 也拷），跟普通升级备份不同。
    // 2027-01-01 那次安装包被删光，就是靠 upgrade-backup/rollback_*/public/download 救回来的，
    // 所以别为了省空间把这行改成跳过 download —— 有 download-store 副本做第一道、这里是第二道。
    for (const sub of ['dist', 'public']) {
      const src = join(this.root, sub);
      if (existsSync(src)) this.copyTree(src, join(nowDir, sub));
    }
    // 坑（2027-01-01 实锤）：这里原来直接删 public 再拷备份，而备份跳过 public/download，
    // 一次手动回滚就把线上全部安装包删干净了。统一走 replaceSubFromBackup，它会保住 download。
    for (const sub of ['dist', 'public'] as const) this.replaceSubFromBackup(dir, sub);
    const bv = join(dir, 'VERSION.txt');
    if (existsSync(bv)) fsx.copyFileSync(bv, this.versionFile);
    const user: any = currentUser();
    const toVer = this.currentVersion();
    // 这条升级记录锁死，不能再被回滚第二次。
    // 这里不用 patch：patch 会把 rolledback 当成「升级失败已自动回滚」写日志，
    // 手动回滚要自己写一条准确的说法，所以直接改库并打上 logged 标记。
    // 回滚结果写回库里：写不进去就等于回滚没留档，必须能查到
    await this.db.query(
      'UPDATE sys_upgrade_log SET status=?, message=?, logged=1 WHERE id=?',
      ['rolledback',
        `${String(row.message || '').slice(0, 120)}${row.message ? ' · ' : ''}已于 ${this.localStamp()} 回滚到 ${toVer}`,
        logId],
    ).catch((e: any) => this.warnQuiet(`回滚结果写回升级记录 #${logId} 失败`, e));
    await this.db.insert('sys_upgrade_log', {
      from_version: before,
      to_version: row.from_version,
      mode: 'rollback',
      status: 'success',
      step: 'rollback',
      message: `回滚到 #${logId} 升级前（备份 ${dir}）`,
      backup_dir: nowDir,
      operator_id: user?.userId ?? null,
      operator_name: user?.realName || user?.username || null,
      started_at: new Date(),
      finished_at: new Date(),
      logged: 1,
    });
    // 日志中心：手动回滚留一条
    await this.db.insert('sys_operation_log', {
      store_id: null,
      user_id: user?.userId ?? null,
      module: 'SYSTEM',
      operation: `系统升级：回滚 ${before} → ${toVer}（回滚 #${logId} 那次升级）`.slice(0, 190),
      method: 'POST',
      url: '/api/upgrade/rollback',
      params: JSON.stringify({ 回滚记录: logId, 从: before, 到: toVer }).slice(0, 2000),
      result: '已恢复升级前的程序与页面',
      success: 1,
      cost_ms: 0,
      created_at: new Date(),
    }).catch((e: any) => this.warnQuiet(`写回滚操作日志失败（回滚记录 #${logId}）`, e));
    return { ok: true, restoredFrom: dir, currentBackup: nowDir, version: toVer, rolledbackId: logId };
  }
}
/**
 * 收尾脚本（脱离主进程运行）：重启服务 → 轮询健康 → 把结论写到 result 文件。
 * 主进程执行 restart 时会被自己杀掉，所以这段不能写在服务里。
 */
const FINISHER_JS = `
const { execFileSync } = require('child_process');
const fs = require('fs');
const pendingFile = process.argv[2];
const resultFile = process.argv[3];
const p = JSON.parse(fs.readFileSync(pendingFile, 'utf8'));
const steps = p.steps || [];
const push = (step, ok, msg) => steps.push({ at: new Date().toISOString(), step: step, ok: ok, msg: String(msg || '') });
const write = (o) => { try { fs.writeFileSync(resultFile, JSON.stringify(o)); } catch (e) {} };
(async () => {
  await new Promise((r) => setTimeout(r, 1500));
  try {
    const parts = String(p.restartCmd || '').split(/\\s+/).filter(Boolean);
    if (!parts.length) push('restart', true, '没有重启命令，跳过');
    else {
      execFileSync(parts[0], parts.slice(1), { timeout: 180000, stdio: 'ignore' });
      push('restart', true, '已执行 ' + p.restartCmd);
    }
  } catch (e) {
    push('restart', false, '重启命令失败：' + ((e && e.message) || e));
  }
  let ok = false;
  let lastErr = '';
  for (let i = 0; i < 30; i++) {
    try {
      const r = await fetch(p.healthUrl, { signal: AbortSignal.timeout(3000) });
      if (r.ok) { ok = true; break; }
      lastErr = 'HTTP ' + r.status;
    } catch (e) { lastErr = (e && e.message) || String(e); }
    await new Promise((r) => setTimeout(r, 2000));
  }
  push('health', ok, ok ? ('健康检查通过 ' + p.healthUrl) : ('健康检查未通过 ' + p.healthUrl + '（' + lastErr + '）'));
  write({ status: ok ? 'success' : 'failed', message: ok ? ('已升级到 ' + p.version) : '健康检查未通过，需要回滚', steps: steps });
})();
`;