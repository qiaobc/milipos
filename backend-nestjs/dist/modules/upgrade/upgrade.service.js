"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var UpgradeService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.UpgradeService = void 0;
const common_1 = require("@nestjs/common");
const crypto_1 = require("crypto");
const fs_1 = require("fs");
const path_1 = require("path");
const child_process_1 = require("child_process");
const util_1 = require("util");
const db_1 = require("../../infra/db");
const sql_split_1 = require("../../infra/sql-split");
const context_1 = require("../../common/context");
const result_1 = require("../../common/result");
const datetime_1 = require("../../common/datetime");
const bcrypt = __importStar(require("bcryptjs"));
const fsx = require('fs');
const execFileP = (0, util_1.promisify)(child_process_1.execFile);
const SOURCE_LABEL = { cnb: '主源 CNB', gitee: '备用源 Gitee', github: '备用源 GitHub', codeup: '备用源 Codeup' };
const SOURCE_SHOW = { cnb: '主源 CNB', gitee: '备用源 Gitee', github: '第三源 GitHub', codeup: '第四源 Codeup' };
let UpgradeService = class UpgradeService {
    static { UpgradeService_1 = this; }
    db;
    static BACKUP_SKIP_PUBLIC = new Set(['download']);
    busyId = 0;
    aborted = new Set();
    activeSource = null;
    constructor(db) {
        this.db = db;
    }
    async onModuleInit() {
        setTimeout(() => {
            try {
                this.ensureDownload();
            }
            catch (e) {
                this.warnQuiet('启动时检查安装包目录失败', e);
            }
            try {
                this.syncVersionFiles();
            }
            catch (e) {
                this.warnQuiet('启动时对齐版本文件失败', e);
            }
            this.reconcileAfterBoot().catch((e) => this.warnQuiet('启动后对账升级记录失败', e));
        }, 4000);
    }
    async reconcileAfterBoot() {
        await this.ensureTable();
        const rows = await this.db.query(`SELECT id, from_version, to_version, status, detail FROM sys_upgrade_log
        WHERE status IN ('restarting','running') ORDER BY id DESC LIMIT 5`);
        if (!rows || !rows.length)
            return;
        const cur = this.currentVersion();
        for (const row of rows) {
            const id = Number(row.id);
            if (!id || id === Number(this.busyId))
                continue;
            if (this.readFinisherResult(id))
                continue;
            let steps = [];
            try {
                steps = row.detail ? JSON.parse(row.detail) : [];
            }
            catch {
                steps = [];
            }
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
    get root() {
        const env = String(process.env.UPGRADE_ROOT || '').trim();
        if (env)
            return env.replace(/[\\/]+$/, '');
        return (0, path_1.join)(__dirname, '..', '..', '..');
    }
    get versionFile() {
        const up = (0, path_1.join)(this.root, '..', 'VERSION.txt');
        if ((0, fs_1.existsSync)(up))
            return up;
        const inside = (0, path_1.join)(this.root, 'VERSION.txt');
        return (0, fs_1.existsSync)(inside) ? inside : up;
    }
    get tmpDir() {
        return (0, path_1.join)(this.root, '..', 'upgrade-tmp');
    }
    get backupDir() {
        return (0, path_1.join)(this.root, '..', 'upgrade-backup');
    }
    stamp14(d = new Date()) {
        const p2 = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
    }
    currentVersion() {
        try {
            return (0, fs_1.readFileSync)(this.versionFile, 'utf8').trim().split(/\r?\n/)[0].trim();
        }
        catch {
            return '';
        }
    }
    static cmpVersion(a, b) {
        const pa = String(a || '0').split(/[.\-+]/).map((x) => Number(x) || 0);
        const pb = String(b || '0').split(/[.\-+]/).map((x) => Number(x) || 0);
        const n = Math.max(pa.length, pb.length);
        for (let i = 0; i < n; i++) {
            const d = (pa[i] || 0) - (pb[i] || 0);
            if (d)
                return d > 0 ? 1 : -1;
        }
        return 0;
    }
    capability() {
        const sources = this.gitSources();
        const git = sources.find((s) => s.primary) || sources[0] || null;
        const mirror = sources.find((s) => s.kind === 'gitee') || null;
        const third = sources.find((s) => s.kind === 'github') || null;
        const fourth = sources.find((s) => s.kind === 'codeup') || null;
        const activeKind = this.activeSource ? this.activeSource.kind : (git ? git.kind : '');
        const pick = (kind, src, token) => ({
            kind,
            label: kind === 'cnb' ? 'CNB' : kind === 'gitee' ? 'Gitee' : kind === 'github' ? 'GitHub' : 'Codeup',
            configured: !!src,
            repo: src ? src.repo : '',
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
            healthUrl: String(process.env.UPGRADE_HEALTH_URL || `http://127.0.0.1:${process.env.PORT || 54619}/api/health`),
            manifestUrl: String(process.env.UPGRADE_MANIFEST_URL || ''),
            gitSource: git ? git.source : '',
            gitUrl: git ? this.publicUrl(git) : '',
            gitRepo: git ? git.repo : '',
            gitRef: git ? git.ref : '',
            gitHost: git ? git.host : '',
            gitTokenSet: !!String(process.env.UPGRADE_GIT_TOKEN || '').trim(),
            gitMirrorRepo: mirror ? mirror.repo : '',
            gitMirrorRef: mirror ? mirror.ref : '',
            gitMirrorHost: mirror ? mirror.host : '',
            gitMirrorKind: mirror ? mirror.kind : '',
            gitMirror2Repo: third ? third.repo : '',
            gitMirror2Ref: third ? third.ref : '',
            gitMirror2Host: third ? third.host : '',
            gitMirror3Repo: fourth ? fourth.repo : '',
            gitMirror3Ref: fourth ? fourth.ref : '',
            gitMirror3Host: fourth ? fourth.host : '',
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
    repoShortName(repo) {
        const s = String(repo || '').trim().replace(/\.git$/i, '').replace(/\/+$/, '');
        if (!s)
            return '';
        const parts = s.split('/').filter(Boolean);
        return parts.length ? parts[parts.length - 1] : s;
    }
    gitConf() {
        const repo = String(process.env.UPGRADE_GIT_REPO || '').trim();
        if (!repo)
            return null;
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
    gitMirrorConf() {
        if (String(process.env.UPGRADE_GIT_MIRROR || 'on').trim().toLowerCase() === 'off')
            return null;
        const repo = String(process.env.UPGRADE_GIT_MIRROR_REPO || '').trim();
        if (!repo)
            return null;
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
    giteeTarballUrl(host, repo, ref, token) {
        const q = `ref=${encodeURIComponent(ref)}${token ? `&access_token=${encodeURIComponent(token)}` : ''}`;
        return `https://${host}/api/v5/repos/${repo}/tarball?${q}`;
    }
    gitMirror2Conf() {
        const repo = String(process.env.UPGRADE_GIT_MIRROR2_REPO || '').trim();
        if (!repo)
            return null;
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
    gitMirror3Conf() {
        const repo = String(process.env.UPGRADE_GIT_MIRROR3_REPO || '').trim();
        if (!repo)
            return null;
        const ref = String(process.env.UPGRADE_GIT_MIRROR3_REF || 'release').trim() || 'release';
        const user = String(process.env.UPGRADE_GIT_MIRROR3_USER || '').trim();
        const token = String(process.env.UPGRADE_GIT_MIRROR3_TOKEN || '').trim();
        const host = String(process.env.UPGRADE_GIT_MIRROR3_HOST || '')
            .replace(/^https?:\/\//, '').replace(/\/.*$/, '');
        return {
            kind: 'codeup',
            repo,
            ref,
            url: `https://${host}/${repo}.git`,
            authToken: token,
            gitUser: user,
            source: `${repo} @ ${ref}`,
            host,
            primary: false,
        };
    }
    gitSources() {
        const list = [];
        const primary = this.gitConf();
        if (primary)
            list.push(primary);
        for (const extra of [this.gitMirrorConf(), this.gitMirror2Conf(), this.gitMirror3Conf()]) {
            if (!extra)
                continue;
            if (list.some((s) => `${s.repo}@${s.ref}` === `${extra.repo}@${extra.ref}`))
                continue;
            list.push(extra);
        }
        return list;
    }
    publicUrl(src, ref = src.ref) {
        return this.archiveUrlOf(src, ref).split('?')[0];
    }
    archiveUrlOf(src, ref) {
        if (src.kind === 'gitee') {
            return src.url.replace(/([?&]ref=)[^&]*/, `$1${encodeURIComponent(ref)}`);
        }
        if (src.kind === 'github') {
            return src.url.replace(/(\/tarball\/)[^/?]+$/, `$1${encodeURIComponent(ref)}`);
        }
        if (src.kind === 'codeup') {
            return src.url;
        }
        const i = src.url.indexOf('?');
        const path = i >= 0 ? src.url.slice(0, i) : src.url;
        const query = i >= 0 ? src.url.slice(i) : '';
        return path.replace(/\/archive\/[^/]+\.tar\.gz$/, `/archive/${ref}.tar.gz`) + query;
    }
    async trySources(scene, fn) {
        const list = this.gitSources();
        if (!list.length) {
            throw new Error('没有配置升级源（.env 里设 UPGRADE_GIT_REPO，或在页面填清单地址）');
        }
        const failed = [];
        for (const src of list) {
            try {
                const value = await fn(src);
                this.activeSource = { source: src.source, kind: src.kind, at: new Date().toISOString() };
                if (failed.length)
                    await this.logSourceSwitch(scene, failed, src);
                return { value, src, failed };
            }
            catch (e) {
                failed.push({ src, msg: e?.message || String(e) });
            }
        }
        const detail = failed
            .map((f) => `${SOURCE_SHOW[f.src.kind] || '升级源'}（${f.src.repo} @ ${f.src.ref}）：${f.msg}`)
            .join('；');
        throw new Error(`${scene}失败，配了 ${list.length} 个升级源全不可用——${detail}`);
    }
    async logSourceSwitch(scene, failed, used) {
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
    readVersion(file) {
        try {
            return (0, fs_1.readFileSync)(file, 'utf8').trim().split(/\r?\n/)[0].trim();
        }
        catch {
            return '';
        }
    }
    locatePayload(root) {
        let base = '';
        const walk = (d, depth) => {
            if (base || depth > 5)
                return;
            if ((0, fs_1.existsSync)((0, path_1.join)(d, 'dist')) || (0, fs_1.existsSync)((0, path_1.join)(d, 'public'))) {
                base = d;
                return;
            }
            let ents = [];
            try {
                ents = (0, fs_1.readdirSync)(d, { withFileTypes: true }).filter((e) => e.isDirectory());
            }
            catch {
                return;
            }
            for (const e of ents)
                walk((0, path_1.join)(d, e.name), depth + 1);
        };
        walk(root, 0);
        if (!base)
            base = root;
        const versionFile = [
            (0, path_1.join)(base, '..', 'VERSION.txt'),
            (0, path_1.join)(base, 'VERSION.txt'),
            (0, path_1.join)(root, 'VERSION.txt'),
        ].find((p) => (0, fs_1.existsSync)(p)) || '';
        return { base, dist: (0, path_1.join)(base, 'dist'), public: (0, path_1.join)(base, 'public'), versionFile };
    }
    async info() {
        await this.ensureTable();
        const cap = this.capability();
        const rows = await this.db.query(`SELECT l.id, l.from_version, l.to_version, l.build, l.mode, l.status, l.step, l.message,
              l.operator_name, COALESCE(NULLIF(u.user_code, ''), '') AS operator_code,
              l.started_at, l.finished_at
         FROM sys_upgrade_log l
         LEFT JOIN sys_user u ON u.id = l.operator_id
        ORDER BY l.id DESC LIMIT 5`);
        return { ...cap, recent: rows };
    }
    static BACKUP_KEEP_KEY = 'upgrade_backup_keep_days';
    static BACKUP_KEEP_DEFAULT = 90;
    async backupKeepDays() {
        let n = UpgradeService_1.BACKUP_KEEP_DEFAULT;
        try {
            const row = await this.db.one('SELECT config_value FROM sys_config WHERE config_key=? AND store_id=0 LIMIT 1', [UpgradeService_1.BACKUP_KEEP_KEY]);
            const v = Number(row?.config_value);
            if (Number.isFinite(v) && v >= 1 && v <= 3650)
                n = Math.floor(v);
        }
        catch { }
        return n;
    }
    dirSize(p) {
        let total = 0;
        let list = [];
        try {
            list = (0, fs_1.readdirSync)(p, { withFileTypes: true });
        }
        catch {
            return 0;
        }
        for (const f of list) {
            const full = (0, path_1.join)(p, f.name);
            try {
                if (f.isDirectory())
                    total += this.dirSize(full);
                else
                    total += (0, fs_1.statSync)(full).size;
            }
            catch { }
        }
        return total;
    }
    scanBackups() {
        let names = [];
        try {
            names = (0, fs_1.readdirSync)(this.backupDir);
        }
        catch {
            return [];
        }
        const out = [];
        for (const name of names) {
            const full = (0, path_1.resolve)((0, path_1.join)(this.backupDir, name));
            try {
                if (!(0, fs_1.lstatSync)(full).isDirectory())
                    continue;
                const st = (0, fs_1.statSync)(full);
                const m = /^(\d+\.\d+\.\d+)_(\d{8,14})$/.exec(name);
                out.push({
                    name,
                    path: full,
                    version: m ? m[1] : '',
                    kind: name.startsWith('rollback_') ? 'rollback' : 'apply',
                    createdAt: st.mtime,
                    sizeBytes: this.dirSize(full),
                });
            }
            catch { }
        }
        return out.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    }
    async rollbackProtectedDirs() {
        const keep = new Set();
        try {
            const rows = await this.db.query(`SELECT backup_dir FROM sys_upgrade_log
          WHERE IFNULL(backup_dir,'') <> '' AND status IN ('running','restarting')`);
            rows.forEach((r) => keep.add((0, path_1.resolve)(String(r.backup_dir))));
        }
        catch { }
        try {
            const last = await this.rollbackTarget();
            const raw = last ? String(last.backup_dir || '') : '';
            const dir = raw ? (0, path_1.resolve)(raw) : '';
            if (dir && String(last.to_version || '') === this.currentVersion()
                && !this.applyRanSql(last) && !this.isCrossVersion(last.from_version, last.to_version)
                && (0, fs_1.existsSync)(dir)) {
                keep.add(dir);
            }
        }
        catch { }
        return keep;
    }
    static BACKUP_MIN_KEEP = 5;
    async backupInfo() {
        await this.ensureTable();
        const keepDays = await this.backupKeepDays();
        const items = this.scanBackups();
        const prot = await this.rollbackProtectedDirs();
        const minKeep = UpgradeService_1.BACKUP_MIN_KEEP;
        const recent = new Set(items.slice(0, minKeep).map((x) => x.path));
        const reason = (p) => (prot.has(p) ? 'rollback' : (recent.has(p) ? 'recent' : ''));
        return {
            dir: this.backupDir,
            keepDays,
            minKeep,
            count: items.length,
            sizeBytes: items.reduce((s, x) => s + Number(x.sizeBytes || 0), 0),
            rollbackCount: items.filter((x) => prot.has(x.path)).length,
            cleanableCount: items.filter((x) => !reason(x.path)).length,
            items: items.slice(0, 30).map((x) => ({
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
    async cleanBackups(opts) {
        await this.ensureTable();
        const mode = opts?.mode === 'unrollbackable' ? 'unrollbackable' : 'days';
        let keepDays = await this.backupKeepDays();
        const want = Number(opts?.keepDays);
        if (Number.isFinite(want) && want >= 1 && want <= 3650) {
            keepDays = Math.floor(want);
            if (opts?.manual && mode === 'days') {
                try {
                    await this.db.execute(`INSERT INTO sys_config (store_id,config_key,config_value,remark) VALUES (0,?,?,?)
             ON DUPLICATE KEY UPDATE config_value=VALUES(config_value)`, [UpgradeService_1.BACKUP_KEEP_KEY, String(keepDays), '升级备份保留天数（超过就自动清理）']);
                }
                catch { }
            }
        }
        const cutoff = Date.now() - keepDays * 86400 * 1000;
        const items = this.scanBackups();
        const prot = await this.rollbackProtectedDirs();
        const recent = new Set(items.slice(0, UpgradeService_1.BACKUP_MIN_KEEP).map((x) => x.path));
        const removed = [];
        let freed = 0;
        for (const it of items) {
            if (prot.has(it.path))
                continue;
            if (recent.has(it.path))
                continue;
            if (mode === 'days' && it.createdAt.getTime() > cutoff)
                continue;
            try {
                (0, fs_1.rmSync)(it.path, { recursive: true, force: true });
                removed.push(it.name);
                freed += Number(it.sizeBytes || 0);
            }
            catch { }
        }
        if (opts?.manual || removed.length) {
            const mb = (freed / 1024 / 1024).toFixed(1);
            let uid = null;
            try {
                uid = (0, context_1.currentUser)()?.userId ?? null;
            }
            catch {
                uid = null;
            }
            const op = removed.length
                ? (mode === 'unrollbackable'
                    ? `系统升级：清理不可回滚的备份 ${removed.length} 份，释放 ${mb} MB（保留最近 ${UpgradeService_1.BACKUP_MIN_KEEP} 份和可回滚的那份）`
                    : `系统升级：清理过期备份 ${removed.length} 份，释放 ${mb} MB（保留 ${keepDays} 天，最近 ${UpgradeService_1.BACKUP_MIN_KEEP} 份和可回滚的那份不动）`)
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
    rethrowBiz(e) {
        if (e instanceof result_1.BizException)
            throw e;
        throw new result_1.BizException(result_1.Code.SYSTEM_ERROR, e?.message || String(e));
    }
    async check(urlIn) {
        try {
            return await this.doCheck(urlIn);
        }
        catch (e) {
            this.rethrowBiz(e);
        }
    }
    async doCheck(urlIn) {
        const url = String(urlIn || process.env.UPGRADE_MANIFEST_URL || '').trim();
        if (!url) {
            const sources = this.gitSources();
            if (sources.length) {
                const r = await this.trySources('检查更新', (src) => this.checkFromGit(src));
                return { ...r.value, failover: r.failed.length > 0 };
            }
        }
        if (!url)
            throw new Error('没有配置升级源（页面填清单地址，或在 .env 设 UPGRADE_GIT_REPO / UPGRADE_MANIFEST_URL）');
        const m = await this.fetchJson(url);
        if (!m || !m.version || !m.url)
            throw new Error('清单格式不对：至少要包含 version 和 url 两个字段');
        const cur = this.currentVersion();
        const cmp = UpgradeService_1.cmpVersion(m.version, cur);
        let blockReason = '';
        if (cmp <= 0)
            blockReason = `当前已是 ${cur}，清单版本 ${m.version} 不比它新`;
        else if (m.minVersion && UpgradeService_1.cmpVersion(cur, m.minVersion) < 0) {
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
    async fetchJson(url) {
        const res = await fetch(url, { headers: { 'Cache-Control': 'no-cache' } });
        if (!res.ok)
            throw new Error(`拉清单失败：HTTP ${res.status}`);
        return (await res.json());
    }
    findMeta(work, names) {
        const re = new RegExp(`^(${names.join('|')})$`, 'i');
        const hits = [];
        const walk = (d, depth) => {
            if (depth > 3 || hits.length)
                return;
            let list = [];
            try {
                list = (0, fs_1.readdirSync)(d, { withFileTypes: true });
            }
            catch {
                return;
            }
            for (const f of list) {
                const p = (0, path_1.join)(d, f.name);
                if (f.isDirectory()) {
                    if (/^(node_modules|\.git|download)$/i.test(f.name))
                        continue;
                    walk(p, depth + 1);
                }
                else if (re.test(f.name))
                    hits.push(p);
            }
        };
        walk(work, 0);
        return hits[0] || '';
    }
    readVersions(work) {
        const p = this.findMeta(work, ['VERSIONS\\.json']);
        if (!p)
            return [];
        try {
            const raw = JSON.parse((0, fs_1.readFileSync)(p, 'utf8'));
            const list = Array.isArray(raw) ? raw : (Array.isArray(raw?.versions) ? raw.versions : []);
            return list
                .map((x) => ({
                version: String(x?.version || '').trim(),
                sha: String(x?.sha || x?.commit || '').trim(),
                date: String(x?.date || '').trim() || undefined,
            }))
                .filter((x) => /^\d+\.\d+\.\d+$/.test(x.version) && /^[0-9a-f]{7,40}$/i.test(x.sha));
        }
        catch {
            return [];
        }
    }
    pickNotes(work, ver) {
        const p = this.findMeta(work, ['UPDATE_NOTES\\.md', '更新说明\\.md']);
        if (!p)
            return '';
        let txt = '';
        try {
            txt = (0, fs_1.readFileSync)(p, 'utf8');
        }
        catch {
            return '';
        }
        const out = [];
        let on = false;
        for (const raw of txt.split(/\r?\n/)) {
            const line = raw.replace(/\s+$/, '');
            const m = /^##\s+v?(\d+\.\d+\.\d+)/.exec(line.trim());
            if (m) {
                if (on)
                    break;
                if (m[1] === ver) {
                    on = true;
                    continue;
                }
                continue;
            }
            if (on)
                out.push(line);
        }
        const s = out.join('\n').trim();
        if (!s)
            return '';
        return s.length > 1200 ? `${s.slice(0, 1200)}…` : s;
    }
    async checkFromGit(git) {
        const cur = this.currentVersion();
        const work = (0, path_1.join)(this.tmpDir, `check-${Date.now()}`);
        (0, fs_1.mkdirSync)(work, { recursive: true });
        const pkg = (0, path_1.join)(work, 'repo.tar.gz');
        try {
            const got = await this.fetchPackage(git, git.ref, pkg);
            await this.extractPayload(pkg, work);
            const payload = this.locatePayload(work);
            if (!(0, fs_1.existsSync)(payload.dist)) {
                throw new Error(`${git.ref} 分支里没有 dist/，不是运行产物分支；源码分支要在本地编译后用 make_release_branch.ps1 推 release`);
            }
            const latest = this.readVersion(payload.versionFile);
            if (!latest)
                throw new Error('归档里找不到 VERSION.txt，判断不了版本号');
            const cmp = UpgradeService_1.cmpVersion(latest, cur);
            const hist = this.readVersions(work).filter((v) => UpgradeService_1.cmpVersion(v.version, cur) > 0 && v.version !== latest);
            const versions = [
                { version: latest, ref: git.ref, latest: true, notes: this.pickNotes(work, latest) },
                ...hist
                    .sort((a, b) => UpgradeService_1.cmpVersion(b.version, a.version))
                    .map((v) => ({ version: v.version, ref: v.sha, latest: false, date: v.date, notes: this.pickNotes(work, v.version) })),
            ];
            const sqlFiles = this.listSqlFiles(payload.base);
            return {
                source: git.source,
                manifestUrl: this.publicUrl(git),
                sourceKind: git.kind,
                current: cur,
                latest,
                build: '',
                notes: this.pickNotes(work, latest),
                size: got.size,
                sql: sqlFiles,
                schemaChange: sqlFiles.length > 0 || this.isCrossVersion(cur, latest),
                upgradable: cmp > 0,
                versions,
                reason: cmp > 0 ? '' : (cmp === 0
                    ? `当前版本是 ${cur}，与仓库 ${git.ref} 上的 ${latest} 版本一致，无需更新`
                    : `当前已是 ${cur}，仓库 ${git.ref} 上的 ${latest} 不比它新`),
            };
        }
        finally {
            (0, fs_1.rmSync)(work, { recursive: true, force: true });
        }
    }
    async ensureTable() {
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
    async apply(body) {
        try {
            return await this.doApply(body);
        }
        catch (e) {
            this.rethrowBiz(e);
        }
    }
    async doApply(body) {
        await this.ensureTable();
        if (this.busyId)
            throw new Error(`已有升级任务在跑（#${this.busyId}），等它结束再操作`);
        const manifestUrl = String(body?.manifestUrl || process.env.UPGRADE_MANIFEST_URL || '').trim();
        const dryRun = !!body?.dryRun;
        const wantVer = String(body?.targetVersion || '').trim();
        const sources = this.gitSources();
        let m;
        let prepared = null;
        if (!manifestUrl && sources.length) {
            const got = await this.trySources('下载升级包', (src) => this.planFromSource(src, wantVer));
            m = got.value.m;
            prepared = got.value.prepared;
        }
        else {
            if (!manifestUrl)
                throw new Error('没有配置升级源（页面填清单地址，或在 .env 设 UPGRADE_GIT_REPO）');
            m = await this.fetchJson(manifestUrl);
        }
        if (!m?.version || !m?.url)
            throw new Error('清单格式不对：至少要包含 version 和 url');
        const from = this.currentVersion();
        const cmp = UpgradeService_1.cmpVersion(m.version, from);
        if (cmp <= 0)
            throw new Error(`当前已是 ${from}，目标版本 ${m.version} 不比它新；要降版本请用历史记录里的回滚`);
        if (m.minVersion && UpgradeService_1.cmpVersion(from, m.minVersion) < 0) {
            throw new Error(`当前 ${from} 低于该包要求的最低版本 ${m.minVersion}，不能直接跨版本升级`);
        }
        const user = (0, context_1.currentUser)();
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
        this.runJob(id, m, manifestUrl, dryRun, prepared)
            .catch((e) => this.warnQuiet(`升级任务 #${id} 后台执行异常`, e));
        return { id, from, to: m.version, dryRun };
    }
    async planFromSource(src, wantVer) {
        const base = await this.prepareGit(src);
        let chosen = base;
        let hitRef = src.ref;
        if (wantVer && wantVer !== base.version) {
            const hist = this.readVersions(base.workDir);
            const hit = hist.find((v) => v.version === wantVer);
            if (!hit) {
                const cur0 = this.currentVersion();
                const avail = [
                    ...(UpgradeService_1.cmpVersion(base.version, cur0) > 0 ? [base.version] : []),
                    ...hist.filter((v) => UpgradeService_1.cmpVersion(v.version, cur0) > 0).map((v) => v.version),
                ];
                (0, fs_1.rmSync)(base.workDir, { recursive: true, force: true });
                throw new Error(avail.length
                    ? `仓库里没有 ${wantVer} 这个版本；当前 ${cur0}，可升级到：${avail.join(' / ')}（要降版本请用回滚）`
                    : `仓库里没有 ${wantVer} 这个版本；当前 ${cur0}，仓库里没有比它更新的版本`);
            }
            try {
                chosen = await this.prepareGit({ ...src, ref: hit.sha, url: this.archiveUrlOf(src, hit.sha), source: `${src.repo} @ ${hit.version}` });
            }
            catch (e) {
                (0, fs_1.rmSync)(base.workDir, { recursive: true, force: true });
                throw new Error(`${wantVer} 这一版的升级包在仓库里已经取不到了（${e?.message || e}）。` +
                    `当前是 ${this.currentVersion()}，请把目标版本改成最新的 ${base.version} 再升级`);
            }
            hitRef = hit.sha;
            if (chosen.version !== wantVer) {
                (0, fs_1.rmSync)(chosen.workDir, { recursive: true, force: true });
                (0, fs_1.rmSync)(base.workDir, { recursive: true, force: true });
                throw new Error(`取到的归档版本是 ${chosen.version}，和要升的 ${wantVer} 不一致，已中止`);
            }
            (0, fs_1.rmSync)(base.workDir, { recursive: true, force: true });
        }
        const pkgUrl = hitRef === src.ref ? this.publicUrl(src) : this.publicUrl(src, hitRef);
        return {
            m: { version: chosen.version, url: pkgUrl, build: '', notes: this.pickNotes(chosen.workDir, chosen.version) },
            prepared: { pkgFile: chosen.pkgFile, workDir: chosen.workDir, size: chosen.size, sha256: chosen.sha256 },
        };
    }
    async extractPayload(pkgFile, workDir) {
        const listed = await execFileP('tar', ['-tzf', pkgFile], { timeout: 180000, maxBuffer: 256 * 1024 * 1024 });
        const entries = String(listed.stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        const picks = new Set();
        for (const raw of entries) {
            const name = raw.replace(/^\.\//, '');
            if (/[^\x00-\x7F]/.test(name))
                continue;
            const parts = name.split('/').filter(Boolean);
            if (!parts.length)
                continue;
            const di = parts.findIndex((p) => p === 'dist' || p === 'public');
            if (di >= 0)
                picks.add(parts.slice(0, di + 1).join('/'));
            if (parts.length <= 2 && parts[parts.length - 1].toLowerCase() === 'sql')
                picks.add(parts.join('/'));
            const fn = parts[parts.length - 1].toLowerCase();
            if (fn === 'version.txt' && parts.length <= 2)
                picks.add(parts.join('/'));
            if (fn === 'update_notes.md' && parts.length <= 2)
                picks.add(parts.join('/'));
            if (fn === 'versions.json' && parts.length <= 2)
                picks.add(parts.join('/'));
        }
        if (!picks.size) {
            throw new Error('归档里没有 dist/ 目录，这个分支不是运行产物分支；源码分支要在本地编译后用 make_release_branch.ps1 推 release');
        }
        const list = Array.from(picks);
        for (let i = 0; i < list.length; i += 40) {
            await execFileP('tar', ['-xzf', pkgFile, '-C', workDir, ...list.slice(i, i + 40)], { timeout: 180000 });
        }
        return this.countFiles(workDir);
    }
    async fetchPackage(src, ref, pkgFile) {
        if (src.kind !== 'codeup') {
            return this.download(this.archiveUrlOf(src, ref), pkgFile, src.authToken);
        }
        const work = `${pkgFile}-clone`;
        (0, fs_1.rmSync)(work, { recursive: true, force: true });
        (0, fs_1.mkdirSync)(work, { recursive: true });
        try {
            await this.cloneCodeup(src, ref, (0, path_1.join)(work, 'src'));
            await execFileP('tar', ['-czf', pkgFile, '-C', work, '--exclude=src/.git', 'src'], { timeout: 300000 });
        }
        finally {
            (0, fs_1.rmSync)(work, { recursive: true, force: true });
        }
        const buf = (0, fs_1.readFileSync)(pkgFile);
        if (buf.length < 2 || buf[0] !== 0x1f || buf[1] !== 0x8b)
            throw new Error('Codeup 取包失败：本地打出来的不是 tar.gz');
        return { size: buf.length, sha256: (0, crypto_1.createHash)('sha256').update(buf).digest('hex') };
    }
    async cloneCodeup(src, ref, dest) {
        const url = `https://${encodeURIComponent(src.gitUser || '')}:${encodeURIComponent(src.authToken || '')}@${src.host}/${src.repo}.git`;
        const mask = (m) => (src.authToken ? String(m || '').split(src.authToken).join('***') : String(m || ''));
        const opts = { timeout: 900000, maxBuffer: 64 * 1024 * 1024 };
        try {
            (0, fs_1.mkdirSync)(dest, { recursive: true });
            await execFileP('git', ['init', '-q', dest], opts);
            await execFileP('git', ['-C', dest, 'remote', 'add', 'origin', url], opts);
            await execFileP('git', ['-C', dest, '-c', 'credential.helper=', '-c', 'core.askPass=', 'fetch', '-q', '--depth', '1', '--no-tags', 'origin', ref], opts);
            await execFileP('git', ['-C', dest, 'checkout', '-q', 'FETCH_HEAD'], opts);
        }
        catch (e) {
            const msg = mask(e?.stderr || e?.message || String(e)).replace(/\s+/g, ' ').trim();
            if (/ENOENT/.test(msg))
                throw new Error('这台服务器没有 git 命令，Codeup 源用不了（其它源不受影响，装好 git 后自动可用）');
            throw new Error(`Codeup 取包失败（${src.host}/${src.repo} @ ${ref}）：${msg.slice(0, 300)}`);
        }
    }
    async prepareGit(git) {
        const workDir = (0, path_1.join)(this.tmpDir, `git-${Date.now()}`);
        (0, fs_1.mkdirSync)(workDir, { recursive: true });
        const pkgFile = (0, path_1.join)(workDir, 'repo.tar.gz');
        try {
            const got = await this.fetchPackage(git, git.ref, pkgFile);
            await this.extractPayload(pkgFile, workDir);
            const payload = this.locatePayload(workDir);
            if (!(0, fs_1.existsSync)(payload.dist)) {
                throw new Error(`${git.source || git.ref} 的包里没有 dist/，不是运行产物包（该版本产物可能已下架，请直接升最新版）`);
            }
            const version = this.readVersion(payload.versionFile);
            if (!version)
                throw new Error('归档里找不到 VERSION.txt，判断不了版本号');
            return { version, pkgFile, workDir, payload, size: got.size, sha256: got.sha256 };
        }
        catch (e) {
            (0, fs_1.rmSync)(workDir, { recursive: true, force: true });
            throw e;
        }
    }
    async status(id) {
        await this.ensureTable();
        let row = await this.db.one(`SELECT * FROM sys_upgrade_log WHERE id=?`, [id]);
        if (!row)
            throw new Error('升级记录不存在');
        if (row.status === 'restarting') {
            const done = this.readFinisherResult(id);
            if (done) {
                let status = String(done.status || 'failed');
                let message = String(done.message || '');
                let steps = done.steps || [];
                if (status === 'failed' && row.backup_dir) {
                    try {
                        this.restoreBackup(String(row.backup_dir));
                        steps = steps.concat([{ at: new Date().toISOString(), step: 'rollback', ok: true, msg: '健康检查未通过，已恢复到升级前状态' }]);
                        status = 'rolledback';
                        message = '健康检查未通过，已自动回滚';
                    }
                    catch (e) {
                        steps = steps.concat([{ at: new Date().toISOString(), step: 'rollback', ok: false, msg: e?.message || String(e) }]);
                    }
                }
                await this.patch(id, {
                    status, message: message.slice(0, 200), step: status, finished_at: new Date(), detail: JSON.stringify(steps),
                });
                row = await this.db.one(`SELECT * FROM sys_upgrade_log WHERE id=?`, [id]);
            }
        }
        if (row.status === 'running' && Number(row.id) !== Number(this.busyId)) {
            let prev = [];
            try {
                prev = row.detail ? JSON.parse(row.detail) : [];
            }
            catch {
                prev = [];
            }
            prev = prev.concat([{
                    at: new Date().toISOString(), step: 'abort', ok: false,
                    msg: '任务执行到一半被打断（服务重启或进程退出），没有走到覆盖收尾',
                }]);
            await this.patch(id, {
                status: 'failed', step: 'abort',
                message: '任务被打断（服务重启或进程退出），本次未改动文件，可重新升级',
                finished_at: new Date(), detail: JSON.stringify(prev),
            });
            row = await this.db.one(`SELECT * FROM sys_upgrade_log WHERE id=?`, [id]);
        }
        let detail = [];
        try {
            detail = row.detail ? JSON.parse(row.detail) : [];
        }
        catch {
            detail = [];
        }
        return { ...row, steps: detail };
    }
    readFinisherResult(id) {
        const f = (0, path_1.join)(this.tmpDir, `job-${id}.result.json`);
        if (!(0, fs_1.existsSync)(f))
            return null;
        try {
            return JSON.parse((0, fs_1.readFileSync)(f, 'utf8'));
        }
        catch {
            return null;
        }
    }
    spawnFinisher(id, m, steps, backupPath, restartCmd) {
        const pendingFile = (0, path_1.join)(this.tmpDir, `job-${id}.pending.json`);
        const resultFile = (0, path_1.join)(this.tmpDir, `job-${id}.result.json`);
        const scriptFile = (0, path_1.join)(this.tmpDir, 'finisher.js');
        (0, fs_1.mkdirSync)(this.tmpDir, { recursive: true });
        (0, fs_1.writeFileSync)(pendingFile, JSON.stringify({
            id, version: m.version, restartCmd, backupPath,
            healthUrl: String(process.env.UPGRADE_HEALTH_URL || `http://127.0.0.1:${process.env.PORT || 54619}/api/health`),
            steps,
        }), 'utf8');
        (0, fs_1.writeFileSync)(scriptFile, FINISHER_JS, 'utf8');
        try {
            (0, fs_1.rmSync)(resultFile, { force: true });
        }
        catch { }
        const child = (0, child_process_1.spawn)(process.execPath, [scriptFile, pendingFile, resultFile], {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
        });
        child.unref();
    }
    copyTree(src, dest) {
        const st = (0, fs_1.lstatSync)(src);
        if (st.isDirectory()) {
            (0, fs_1.mkdirSync)(dest, { recursive: true });
            for (const ent of (0, fs_1.readdirSync)(src, { withFileTypes: true })) {
                this.copyTree((0, path_1.join)(src, ent.name), (0, path_1.join)(dest, ent.name));
            }
        }
        else {
            (0, fs_1.mkdirSync)((0, path_1.join)(dest, '..'), { recursive: true });
            fsx.copyFileSync(src, dest);
        }
    }
    syncVersionFiles() {
        const main = (0, path_1.join)(this.root, '..', 'VERSION.txt');
        const legacy = (0, path_1.join)(this.root, 'VERSION.txt');
        if (!(0, fs_1.existsSync)(main) || !(0, fs_1.existsSync)(legacy))
            return false;
        const a = (0, fs_1.readFileSync)(main, 'utf8').trim();
        const b = (0, fs_1.readFileSync)(legacy, 'utf8').trim();
        if (!a || a === b)
            return false;
        (0, fs_1.writeFileSync)(legacy, `${a}\n`, 'utf8');
        console.warn(`[升级] 部署根里的残留版本文件是 ${b}，已按生效版本对齐为 ${a}（${legacy}）`);
        return true;
    }
    get downloadStore() {
        return (0, path_1.join)(this.root, '..', 'download-store');
    }
    get publicDownloadDir() {
        return (0, path_1.join)(this.root, 'public', 'download');
    }
    dirManifest(dir) {
        const out = [];
        const walk = (abs, rel) => {
            for (const ent of (0, fs_1.readdirSync)(abs, { withFileTypes: true })) {
                const sub = (0, path_1.join)(abs, ent.name);
                const name = rel ? `${rel}/${ent.name}` : ent.name;
                if (ent.isDirectory()) {
                    walk(sub, name);
                    continue;
                }
                if (!ent.isFile())
                    continue;
                out.push(`${name}\t${(0, fs_1.statSync)(sub).size}`);
            }
        };
        walk(dir, '');
        return out.sort();
    }
    mirrorDownload() {
        const src = this.publicDownloadDir;
        if (!(0, fs_1.existsSync)(src))
            return false;
        let a = [];
        let b = [];
        try {
            a = this.dirManifest(src);
        }
        catch {
            return false;
        }
        if (!a.length)
            return false;
        try {
            b = (0, fs_1.existsSync)(this.downloadStore) ? this.dirManifest(this.downloadStore) : [];
        }
        catch {
            b = [];
        }
        if (a.join('\n') === b.join('\n'))
            return false;
        (0, fs_1.rmSync)(this.downloadStore, { recursive: true, force: true });
        (0, fs_1.mkdirSync)(this.downloadStore, { recursive: true });
        this.copyTree(src, this.downloadStore);
        return true;
    }
    ensureDownload() {
        const dl = this.publicDownloadDir;
        const store = this.downloadStore;
        let alive = 0;
        try {
            alive = (0, fs_1.existsSync)(dl) ? (0, fs_1.readdirSync)(dl).length : 0;
        }
        catch {
            alive = 0;
        }
        if (alive > 0) {
            this.mirrorDownload();
            return false;
        }
        if (!(0, fs_1.existsSync)(store)) {
            this.warnQuiet('安装包目录 public/download 是空的、download-store 也没有副本', new Error('只能从升级备份 upgrade-backup/rollback_* 里人工恢复'));
            return false;
        }
        (0, fs_1.mkdirSync)((0, path_1.join)(dl, '..'), { recursive: true });
        (0, fs_1.rmSync)(dl, { recursive: true, force: true });
        this.copyTree(store, dl);
        console.warn(`[升级] 安装包目录被删过，已从 ${store} 自动还原到 ${dl}`);
        return true;
    }
    replaceSubFromBackup(dir, sub) {
        const src = (0, path_1.join)(dir, sub);
        if (!(0, fs_1.existsSync)(src))
            return false;
        const dest = (0, path_1.join)(this.root, sub);
        let keepDl = null;
        if (sub === 'public') {
            const dl = (0, path_1.join)(dest, 'download');
            if ((0, fs_1.existsSync)(dl)) {
                (0, fs_1.mkdirSync)(this.tmpDir, { recursive: true });
                keepDl = (0, path_1.join)(this.tmpDir, `keep-download-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
                this.copyTree(dl, keepDl);
            }
        }
        (0, fs_1.rmSync)(dest, { recursive: true, force: true });
        this.copyTree(src, dest);
        if (keepDl) {
            (0, fs_1.rmSync)((0, path_1.join)(dest, 'download'), { recursive: true, force: true });
            this.copyTree(keepDl, (0, path_1.join)(dest, 'download'));
            (0, fs_1.rmSync)(keepDl, { recursive: true, force: true });
        }
        if (sub === 'public') {
            try {
                this.ensureDownload();
            }
            catch (e) {
                this.warnQuiet('替换 public 后检查安装包目录失败', e);
            }
        }
        return true;
    }
    restoreBackup(dir) {
        for (const sub of ['dist', 'public'])
            this.replaceSubFromBackup(dir, sub);
        const bv = (0, path_1.join)(dir, 'VERSION.txt');
        if ((0, fs_1.existsSync)(bv))
            fsx.copyFileSync(bv, this.versionFile);
    }
    async history(page = 1, size = 20) {
        await this.ensureTable();
        const p = Math.max(1, Number(page) || 1);
        const s = Math.min(100, Math.max(1, Number(size) || 20));
        const rows = await this.db.query(`SELECT l.id, l.from_version, l.to_version, l.build, l.mode, l.status, l.step, l.message, l.detail,
              l.operator_name, COALESCE(NULLIF(u.user_code, ''), '') AS operator_code,
              l.started_at, l.finished_at, l.backup_dir
         FROM sys_upgrade_log l
         LEFT JOIN sys_user u ON u.id = l.operator_id
        ORDER BY l.id DESC LIMIT ? OFFSET ?`, [s, (p - 1) * s]);
        const c = await this.db.one(`SELECT COUNT(*) AS n FROM sys_upgrade_log`);
        const cur = this.currentVersion();
        const last = await this.rollbackTarget().catch(() => null);
        const list = (rows || []).map((r) => {
            const same = !!last && Number(last.id) === Number(r.id);
            const sqlRan = this.applyRanSql(r);
            const cross = this.isCrossVersion(r.from_version, r.to_version);
            r.sqlRisk = sqlRan;
            r.crossVersion = cross;
            r.rollbackBlock = !same ? ''
                : (sqlRan
                    ? `#${r.id} 这次升级执行过数据库脚本，表结构已经改到 ${r.to_version}：升级成功后不允许降级，回退旧程序配新结构会把账目搞乱`
                    : (cross
                        ? `#${r.id} 是跨版本升级（${r.from_version} → ${r.to_version}），升级成功后不支持降级`
                        : ''));
            r.canRollback = same
                && String(r.to_version || '') === cur
                && !!r.backup_dir && (0, fs_1.existsSync)(String(r.backup_dir))
                && !sqlRan && !cross;
            return r;
        });
        return {
            records: list, total: Number(c?.n || 0), page: p, size: s, currentVersion: cur,
            rollbackRule: '升级可选中间版本、默认最新，且只升不降：跨版本或执行过数据库脚本的升级，成功后一律不可降级（程序能换回旧版，数据库退不回去，账会错乱），确需退回请用升级前备份的数据库+程序整机恢复；仅同版本小修补可凭管理员密码回滚最近一次，每条限一次。',
        };
    }
    async runJob(id, m, manifestUrl, dryRun, prepared) {
        const steps = [];
        const stage = async (step, fn) => {
            try {
                const msg = await fn();
                steps.push({ at: new Date().toISOString(), step, ok: true, msg: String(msg || '') });
                await this.patch(id, { step, message: String(msg || '').slice(0, 200), detail: JSON.stringify(steps) });
                return true;
            }
            catch (e) {
                steps.push({ at: new Date().toISOString(), step, ok: false, msg: e?.message || String(e) });
                await this.patch(id, { step, message: ('失败：' + (e?.message || e)).slice(0, 200), detail: JSON.stringify(steps) });
                throw e;
            }
        };
        const workDir = prepared ? prepared.workDir : (0, path_1.join)(this.tmpDir, `job-${id}-${Date.now()}`);
        const pkgFile = prepared ? prepared.pkgFile : (0, path_1.join)(workDir, 'pkg.tar.gz');
        const unpackDir = prepared ? prepared.workDir : (0, path_1.join)(workDir, 'unpack');
        let payload = { base: unpackDir, dist: (0, path_1.join)(unpackDir, 'dist'), public: (0, path_1.join)(unpackDir, 'public'), versionFile: '' };
        const token = this.gitSources().find((s) => s.primary)?.authToken || '';
        let backupPath = '';
        try {
            await stage('prepare', () => {
                (0, fs_1.mkdirSync)(workDir, { recursive: true });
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
                    (0, fs_1.mkdirSync)(unpackDir, { recursive: true });
                    await execFileP('tar', ['-xzf', pkgFile, '-C', unpackDir], { timeout: 120000 });
                }
                payload = this.locatePayload(unpackDir);
                const hasDist = (0, fs_1.existsSync)(payload.dist);
                const hasPublic = (0, fs_1.existsSync)(payload.public);
                if (!hasDist && !hasPublic)
                    throw new Error('包里既没有 dist/ 也没有 public/，不像升级包');
                return `解压出 ${this.countFiles(payload.base)} 个文件`;
            });
            if (dryRun) {
                await this.patch(id, {
                    status: 'success', step: 'dryRun', message: '模拟升级完成（未覆盖任何文件、未执行 SQL、未重启）',
                    finished_at: new Date(), detail: JSON.stringify(steps),
                });
                (0, fs_1.rmSync)(workDir, { recursive: true, force: true });
                return;
            }
            await stage('backup', async () => {
                const stamp = this.stamp14();
                backupPath = (0, path_1.join)(this.backupDir, `${m.version}_${stamp}`);
                (0, fs_1.mkdirSync)(backupPath, { recursive: true });
                this.mirrorDownload();
                for (const sub of ['dist', 'public']) {
                    const src = (0, path_1.join)(this.root, sub);
                    if (!(0, fs_1.existsSync)(src))
                        continue;
                    if (sub === 'public') {
                        (0, fs_1.mkdirSync)((0, path_1.join)(backupPath, 'public'), { recursive: true });
                        for (const ent of (0, fs_1.readdirSync)(src, { withFileTypes: true })) {
                            if (UpgradeService_1.BACKUP_SKIP_PUBLIC.has(ent.name))
                                continue;
                            this.copyTree((0, path_1.join)(src, ent.name), (0, path_1.join)(backupPath, 'public', ent.name));
                        }
                        continue;
                    }
                    this.copyTree(src, (0, path_1.join)(backupPath, sub));
                }
                const vf = this.versionFile;
                if ((0, fs_1.existsSync)(vf))
                    fsx.copyFileSync(vf, (0, path_1.join)(backupPath, 'VERSION.txt'));
                await this.patch(id, { backup_dir: backupPath });
                return `已备份到 ${backupPath}（安装包目录 public/download 不进备份）`;
            });
            await stage('overlay', async () => {
                const copied = [];
                for (const sub of ['dist', 'public']) {
                    const src = (0, path_1.join)(payload.base, sub);
                    if (!(0, fs_1.existsSync)(src))
                        continue;
                    const dest = (0, path_1.join)(this.root, sub);
                    (0, fs_1.mkdirSync)(dest, { recursive: true });
                    this.copyTree(src, dest);
                    copied.push(sub);
                }
                try {
                    this.ensureDownload();
                }
                catch (e) {
                    this.warnQuiet('覆盖后检查安装包目录失败', e);
                }
                return `已覆盖：${copied.join('、') || '（无）'}`;
            });
            await stage('version', async () => {
                const vf = this.versionFile;
                (0, fs_1.mkdirSync)((0, path_1.join)(vf, '..'), { recursive: true });
                const packaged = payload.versionFile;
                const text = packaged && (0, fs_1.existsSync)(packaged) ? (0, fs_1.readFileSync)(packaged, 'utf8') : m.version + '\n';
                (0, fs_1.writeFileSync)(vf, text, 'utf8');
                return `VERSION.txt → ${text.trim()}`;
            });
            await stage('sql', async () => {
                const list = await this.runSql(payload.base, m);
                return list.length ? `执行 ${list.length} 个脚本：${list.join(', ')}` : '该包没有 SQL';
            });
            await stage('restart', async () => {
                const cmd = String(process.env.UPGRADE_RESTART_CMD || '').trim();
                if (!cmd)
                    return '未配置 UPGRADE_RESTART_CMD，跳过重启（需要手工重启服务）';
                this.spawnFinisher(id, m, steps, backupPath, cmd);
                await this.patch(id, {
                    status: 'restarting', step: 'restarting',
                    message: '已交给收尾脚本：重启服务并做健康检查', detail: JSON.stringify(steps),
                });
                return '已交接给收尾脚本（重启 + 健康检查）';
            });
            const restartCmd = String(process.env.UPGRADE_RESTART_CMD || '').trim();
            if (restartCmd)
                return;
            await stage('health', async () => {
                const url = String(process.env.UPGRADE_HEALTH_URL || `http://127.0.0.1:${process.env.PORT || 54619}/api/health`);
                const ok = await this.waitHealthy(url);
                if (!ok)
                    throw new Error(`健康检查没有通过（${url}）`);
                return `健康检查通过 ${url}`;
            });
            await this.patch(id, {
                status: 'success', step: 'done', message: `已升级到 ${m.version}`,
                finished_at: new Date(), detail: JSON.stringify(steps),
            });
            (0, fs_1.rmSync)(workDir, { recursive: true, force: true });
        }
        catch (e) {
            const overlaid = steps.some((s) => s.step === 'overlay' && s.ok);
            let msg = '失败：' + (e?.message || e);
            if (overlaid && backupPath) {
                try {
                    for (const sub of ['dist', 'public'])
                        this.replaceSubFromBackup(backupPath, sub);
                    const bv = (0, path_1.join)(backupPath, 'VERSION.txt');
                    if ((0, fs_1.existsSync)(bv))
                        fsx.copyFileSync(bv, this.versionFile);
                    steps.push({ at: new Date().toISOString(), step: 'rollback', ok: true, msg: '已恢复到升级前状态' });
                    msg += '；已自动回滚';
                }
                catch (e2) {
                    steps.push({ at: new Date().toISOString(), step: 'rollback', ok: false, msg: e2?.message || String(e2) });
                    msg += '；回滚也失败了，请人工检查 ' + backupPath;
                }
            }
            await this.patch(id, {
                status: overlaid ? 'rolledback' : 'failed',
                message: msg.slice(0, 200), finished_at: new Date(), detail: JSON.stringify(steps),
            });
        }
        finally {
            if (this.busyId === id)
                this.busyId = 0;
        }
    }
    warnQuiet(what, e) {
        const msg = e?.message || String(e || '未知错误');
        const line = `[升级] ${what}：${msg}`;
        console.warn(line);
        try {
            const dir = (0, path_1.join)(process.cwd(), 'log');
            if ((0, fs_1.existsSync)(dir)) {
                fsx.appendFileSync((0, path_1.join)(dir, 'upgrade-warn.log'), `${new Date().toISOString()} ${line}\n`);
            }
        }
        catch { }
    }
    async patch(id, data) {
        const keys = Object.keys(data).filter((k) => data[k] !== undefined);
        if (!keys.length)
            return;
        const sets = keys.map((k) => `\`${k}\`=?`).join(',');
        await this.db.query(`UPDATE sys_upgrade_log SET ${sets} WHERE id=?`, [...keys.map((k) => data[k]), id])
            .catch((e) => this.warnQuiet(`写升级任务进度失败（任务 #${id}）`, e));
        if (data.status && UpgradeService_1.FINAL_STATUS.has(String(data.status))) {
            await this.logUpgradeResult(id).catch((e) => this.warnQuiet(`写升级日志中心失败（任务 #${id}）`, e));
        }
    }
    static FINAL_STATUS = new Set(['success', 'failed', 'rolledback']);
    async logUpgradeResult(id) {
        const row = await this.db.one('SELECT * FROM sys_upgrade_log WHERE id=?', [Number(id)]);
        if (!row)
            return;
        if (Number(row.logged || 0) === 1)
            return;
        const status = String(row.status || '');
        if (!UpgradeService_1.FINAL_STATUS.has(status))
            return;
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
        await this.db.query('UPDATE sys_upgrade_log SET logged=1 WHERE id=?', [Number(id)])
            .catch((e) => this.warnQuiet(`标记升级记录 #${id} 已写日志失败`, e));
        if (status === 'success' && !isDry && !isRollback) {
            this.cleanBackups().catch(() => null);
        }
    }
    download(url, dest, token = '', redirects = 0) {
        return new Promise((resolve, reject) => {
            if (redirects > 4)
                return reject(new Error('下载重定向次数过多'));
            let target;
            try {
                target = new URL(url);
            }
            catch {
                return reject(new Error('下载地址不合法：' + url));
            }
            const lib = target.protocol === 'https:' ? require('https') : require('http');
            const headers = {
                'User-Agent': 'MiLi-Upgrade/1.0 (+retail-pos)',
                Accept: '*/*',
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
            };
            const req = lib.get(target, { timeout: 120000, headers }, (res) => {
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
                if (code !== 200) {
                    res.resume();
                    return reject(new Error(`下载失败：HTTP ${code} ${url}`));
                }
                const file = fsx.createWriteStream(dest);
                const hash = (0, crypto_1.createHash)('sha256');
                let size = 0;
                let settled = false;
                const ctype = String(res.headers['content-type'] || '');
                const head = [];
                res.on('data', (c) => {
                    size += c.length;
                    hash.update(c);
                    if (head.length < 2)
                        head.push(c.subarray(0, Math.min(2, c.length)));
                });
                res.on('error', (e) => { if (!settled) {
                    settled = true;
                    file.destroy();
                    reject(e);
                } });
                file.on('error', (e) => { if (!settled) {
                    settled = true;
                    reject(e);
                } });
                file.on('finish', () => {
                    if (settled)
                        return;
                    settled = true;
                    file.close(() => {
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
            req.on('error', (e) => reject(e));
        });
    }
    httpGetJson(url) {
        return new Promise((resolve, reject) => {
            let target;
            try {
                target = new URL(url);
            }
            catch {
                return reject(new Error('地址不合法：' + url));
            }
            const lib = target.protocol === 'https:' ? require('https') : require('http');
            const req = lib.get(target, { timeout: 5000 }, (res) => {
                const chunks = [];
                res.on('data', (c) => chunks.push(c));
                res.on('end', () => {
                    const text = Buffer.concat(chunks).toString('utf8');
                    let json = null;
                    try {
                        json = JSON.parse(text);
                    }
                    catch {
                        json = null;
                    }
                    resolve({ status: Number(res.statusCode || 0), json });
                });
                res.on('error', reject);
            });
            req.on('timeout', () => req.destroy(new Error('请求超时：' + url)));
            req.on('error', (e) => reject(e));
        });
    }
    listSqlFiles(base) {
        const dir = (0, path_1.join)(base, 'sql');
        if (!(0, fs_1.existsSync)(dir))
            return [];
        try {
            return (0, fs_1.readdirSync)(dir).filter((f) => /\.sql$/i.test(f)).sort();
        }
        catch {
            return [];
        }
    }
    countFiles(dir) {
        let n = 0;
        for (const d of (0, fs_1.readdirSync)(dir, { withFileTypes: true })) {
            if (d.isDirectory())
                n += this.countFiles((0, path_1.join)(dir, d.name));
            else
                n++;
        }
        return n;
    }
    async runSql(unpackDir, m) {
        const sqlDir = (0, path_1.join)(unpackDir, 'sql');
        if (!(0, fs_1.existsSync)(sqlDir))
            return [];
        const all = (0, fs_1.readdirSync)(sqlDir).filter((f) => /\.sql$/i.test(f));
        const wanted = (m.sql && m.sql.length) ? m.sql.filter((f) => all.includes(f)) : all.sort();
        const done = [];
        for (const f of wanted) {
            const text = (0, fs_1.readFileSync)((0, path_1.join)(sqlDir, f), 'utf8');
            const sha = (0, crypto_1.createHash)('sha256').update(text).digest('hex');
            const hit = await this.db.one(`SELECT id FROM sys_upgrade_sql WHERE version=? AND file_name=? LIMIT 1`, [m.version, f]);
            if (hit)
                continue;
            const statements = (0, sql_split_1.splitSqlStatements)(text);
            if (!statements.length)
                continue;
            let seq = 0;
            for (const st of statements) {
                seq += 1;
                try {
                    (0, sql_split_1.assertNoSessionScopedStatement)(st);
                    await this.db.query(st);
                }
                catch (e) {
                    const brief = st.replace(/\s+/g, ' ').slice(0, 120);
                    throw new Error(`SQL 脚本 ${f} 第 ${seq} 条执行失败：${e?.message || e}；语句：${brief}`);
                }
            }
            await this.db.query(`INSERT INTO sys_upgrade_sql (version, file_name, sha256) VALUES (?,?,?)
         ON DUPLICATE KEY UPDATE executed_at=NOW()`, [m.version, f, sha])
                .catch((e) => this.warnQuiet(`登记已执行 SQL 脚本失败（${m.version} / ${f}）`, e));
            done.push(f);
        }
        return done;
    }
    async waitHealthy(url) {
        for (let i = 0; i < 20; i++) {
            try {
                const r = await this.httpGetJson(url);
                if (r.status >= 200 && r.status < 300) {
                    const j = r.json;
                    if (j && (j.ok || j.data?.ok || j.code === 0))
                        return true;
                    if (!j)
                        return true;
                }
            }
            catch { }
            await new Promise((r) => setTimeout(r, 1000));
        }
        return false;
    }
    async rollback(logId, body = {}) {
        try {
            return await this.doRollback(logId, body || {});
        }
        catch (e) {
            this.rethrowBiz(e);
        }
    }
    async assertLoginPassword(pwd) {
        const p = String(pwd == null ? '' : pwd);
        if (!p)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请输入当前登录账号的密码，再执行回滚');
        const user = (0, context_1.currentUser)();
        const u = await this.db.one(`SELECT password FROM sys_user WHERE id=? AND (is_deleted=0 OR is_deleted IS NULL)`, [user.userId]);
        if (!u)
            throw new result_1.BizException(result_1.Code.UNAUTHORIZED, '账号已失效，请重新登录');
        const stored = String(u.password || '');
        const ok = stored.startsWith('$2') ? await bcrypt.compare(p, stored) : stored === p;
        if (!ok)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '密码不正确，回滚已取消');
    }
    localStamp(d = new Date()) {
        return (0, datetime_1.ymdhmsOfDate)(d);
    }
    applyRanSql(row) {
        let steps = [];
        try {
            steps = row?.detail ? JSON.parse(row.detail) : [];
        }
        catch {
            steps = [];
        }
        return (steps || []).some((s) => s && s.step === 'sql' && s.ok
            && !/没有\s*SQL|无\s*SQL|0\s*个/.test(String(s.msg || '')));
    }
    isCrossVersion(from, to) {
        const a = String(from || '').split('.').map((n) => Number(n) || 0);
        const b = String(to || '').split('.').map((n) => Number(n) || 0);
        return a[0] !== b[0] || a[1] !== b[1];
    }
    async rollbackTarget() {
        return this.db.one(`SELECT * FROM sys_upgrade_log WHERE mode='apply' AND status='success' ORDER BY id DESC LIMIT 1`);
    }
    async doRollback(logId, body) {
        await this.assertLoginPassword(body.password);
        await this.ensureTable();
        if (this.busyId)
            throw new Error(`已有升级任务在跑（#${this.busyId}），等它结束再回滚`);
        const row = await this.db.one(`SELECT * FROM sys_upgrade_log WHERE id=?`, [logId]);
        if (!row)
            throw new Error('升级记录不存在');
        if (String(row.mode) !== 'apply')
            throw new Error('只有「升级」记录可以回滚，回滚记录本身不能再回滚');
        if (String(row.status) === 'rolledback')
            throw new Error(`#${logId} 已经回滚过了，同一次升级只允许回滚一次`);
        const last = await this.rollbackTarget();
        if (!last)
            throw new Error('没有可回滚的成功升级记录');
        if (Number(last.id) !== Number(logId)) {
            throw new Error(`只能回滚最近一次成功升级（#${last.id}）；#${logId} 更早，回滚会跳过中间几次升级，数据库也回不去。要回到旧版本请用升级包升回`);
        }
        const cur = this.currentVersion();
        if (String(row.to_version || '') !== cur) {
            throw new Error(`当前版本是 ${cur}，不是 #${logId} 升级后的 ${row.to_version}，中间版本又变动过，不能回滚`);
        }
        const dir = String(row.backup_dir || '');
        if (!dir || !(0, fs_1.existsSync)(dir))
            throw new Error('这条记录的备份目录已不存在（可能被清理），无法回滚');
        if (this.applyRanSql(row)) {
            throw new Error(`#${logId} 这次升级执行过数据库脚本，表结构已经改到 ${row.to_version}，升级成功后不允许降级：光把程序换回旧版，库结构退不回去，账目和单据都会错乱。确需退回旧版本，只能用这次升级前备份的数据库 + 程序做整机恢复。`);
        }
        if (this.isCrossVersion(row.from_version, row.to_version)) {
            throw new Error(`#${logId} 是跨版本升级（${row.from_version} → ${row.to_version}），升级成功后不支持降级；确需退回旧版本，只能用升级前备份的数据库 + 程序做整机恢复。`);
        }
        const before = cur;
        const stamp = this.stamp14();
        const nowDir = (0, path_1.join)(this.backupDir, `rollback_${stamp}`);
        (0, fs_1.mkdirSync)(nowDir, { recursive: true });
        for (const sub of ['dist', 'public']) {
            const src = (0, path_1.join)(this.root, sub);
            if ((0, fs_1.existsSync)(src))
                this.copyTree(src, (0, path_1.join)(nowDir, sub));
        }
        for (const sub of ['dist', 'public'])
            this.replaceSubFromBackup(dir, sub);
        const bv = (0, path_1.join)(dir, 'VERSION.txt');
        if ((0, fs_1.existsSync)(bv))
            fsx.copyFileSync(bv, this.versionFile);
        const user = (0, context_1.currentUser)();
        const toVer = this.currentVersion();
        await this.db.query('UPDATE sys_upgrade_log SET status=?, message=?, logged=1 WHERE id=?', ['rolledback',
            `${String(row.message || '').slice(0, 120)}${row.message ? ' · ' : ''}已于 ${this.localStamp()} 回滚到 ${toVer}`,
            logId]).catch((e) => this.warnQuiet(`回滚结果写回升级记录 #${logId} 失败`, e));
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
        }).catch((e) => this.warnQuiet(`写回滚操作日志失败（回滚记录 #${logId}）`, e));
        return { ok: true, restoredFrom: dir, currentBackup: nowDir, version: toVer, rolledbackId: logId };
    }
};
exports.UpgradeService = UpgradeService;
exports.UpgradeService = UpgradeService = UpgradeService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService])
], UpgradeService);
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
//# sourceMappingURL=upgrade.service.js.map