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
Object.defineProperty(exports, "__esModule", { value: true });
exports.SetupService = void 0;
const common_1 = require("@nestjs/common");
const result_1 = require("../../common/result");
const db_1 = require("../../infra/db");
const context_1 = require("../../common/context");
const bcrypt = __importStar(require("bcryptjs"));
const KEY_SETUP_DONE = 'setup_completed';
const KEY_SETUP_AT = 'setup_completed_at';
const KEY_MERCHANT_NAME = 'merchant_name';
const KEY_SYSTEM_NAME_LEGACY = 'system_name';
const SEED_USERNAMES = ['boss', 'cashier01', 'stock01'];
const WEAK_PASSWORDS = new Set([
    '12345678', '123456789', '1234567890', '87654321', '11111111', '00000000',
    '88888888', '66666666', 'password', 'password1', 'passw0rd', 'admin123',
    'admin1234', 'admin888', 'abc12345', 'abcd1234', 'qwertyui', 'qwerty123',
    'a1234567', 'aa123456', '123456a', '123456ab', 'p@ssw0rd', 'iloveyou',
]);
let SetupService = class SetupService {
    db;
    logger = new common_1.Logger('Setup');
    constructor(db) {
        this.db = db;
    }
    async status() {
        try {
            await this.db.query('SELECT 1 FROM sys_user LIMIT 1');
            await this.db.query('SELECT 1 FROM sys_config LIMIT 1');
            await this.db.query('SELECT 1 FROM sys_user_role LIMIT 1');
        }
        catch (e) {
            this.logger.warn('初始化状态检查失败（库未就绪）：' + (e?.message || e));
            return {
                dbReady: false,
                initialized: false,
                merchantName: '',
                systemName: '',
                dbError: String(e?.message || e || '').slice(0, 200),
            };
        }
        const merchantName = await this.readMerchantName();
        const flag = await this.getConfig(KEY_SETUP_DONE);
        const common = { merchantName, systemName: merchantName };
        if (flag === '1') {
            return { dbReady: true, initialized: true, ...common };
        }
        const used = await this.detectUsed();
        if (used) {
            await this.markDone('auto');
            this.logger.log('检测到已有业务数据的库，自动标记为已初始化');
            return { dbReady: true, initialized: true, autoMigrated: true, ...common };
        }
        return { dbReady: true, initialized: false, ...common };
    }
    async init(body) {
        const st = await this.status();
        if (!st.dbReady) {
            throw new result_1.BizException(result_1.Code.SYSTEM_ERROR, '数据库还没导入，请先导入 database/install-full.sql 再打开后台');
        }
        if (st.initialized) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '这套系统已经初始化过了，请直接用你自己的账号登录');
        }
        const merchantName = String(body?.merchantName ?? body?.systemName ?? '').trim();
        const username = String(body?.username || '').trim();
        const password = String(body?.password || '');
        const confirm = body?.confirmPassword == null ? password : String(body.confirmPassword);
        const storeName = String(body?.storeName || '').trim();
        if (merchantName.length < 2 || merchantName.length > 20) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '商户名称请填 2~20 个字，比如「米粒生鲜超市」');
        }
        if (!/^[A-Za-z][A-Za-z0-9_]{3,19}$/.test(username)) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '管理员账号 4~20 位，字母开头，只能用字母、数字、下划线');
        }
        this.checkPassword(password, username);
        if (confirm !== password) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '两次输入的密码不一样');
        }
        if (storeName.length > 30) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '门店名称最多 30 个字');
        }
        const hash = await bcrypt.hash(password, 10);
        const ip = context_1.requestContext.getStore()?.ip || '';
        await this.db.transaction(async (tx) => {
            const flag = await this.getConfig(KEY_SETUP_DONE, tx);
            if (flag === '1') {
                throw new result_1.BizException(result_1.Code.FORBIDDEN, '这套系统刚刚已经初始化过了，请直接登录');
            }
            const admin = await tx.one('SELECT id FROM sys_user WHERE id=1 LIMIT 1', []);
            if (!admin) {
                throw new result_1.BizException(result_1.Code.SYSTEM_ERROR, '库里没有预置管理员账号（id=1），请重新导入 database/install-full.sql 后再初始化');
            }
            await tx.execute(`UPDATE sys_user
            SET username=?, password=?, real_name=?, phone=NULL,
                store_id=NULL, user_type=3, status=1, is_deleted=0,
                token_version=token_version+1, updated_at=NOW()
          WHERE id=1`, [username, hash, '管理员']);
            const seedMarks = SEED_USERNAMES.map(() => '?').join(',');
            try {
                await tx.execute(`DELETE FROM sys_user_role WHERE user_id IN (
             SELECT id FROM sys_user WHERE id<>1 AND username IN (${seedMarks})
           )`, SEED_USERNAMES);
            }
            catch { }
            await tx.execute(`DELETE FROM sys_user WHERE id<>1 AND username IN (${seedMarks})`, SEED_USERNAMES);
            await this.putConfig(tx, KEY_MERCHANT_NAME, merchantName);
            await this.putConfig(tx, KEY_SETUP_DONE, '1');
            await this.putConfig(tx, KEY_SETUP_AT, this.now());
            if (storeName) {
                const hq = await tx.one("SELECT id FROM store WHERE code='000' AND IFNULL(is_deleted,0)=0 LIMIT 1", []);
                const target = hq || (await tx.one('SELECT id FROM store WHERE IFNULL(is_deleted,0)=0 ORDER BY id LIMIT 1', []));
                if (target) {
                    await tx.execute('UPDATE store SET name=?, updated_at=NOW() WHERE id=?', [storeName, target.id]);
                    await this.putConfig(tx, 'store_name', storeName);
                }
            }
            await tx.insert('sys_operation_log', {
                store_id: null,
                user_id: 1,
                module: 'SYSTEM',
                operation: '首次使用初始化：设置商户名称与管理员账号',
                method: 'POST',
                url: '/api/setup/init',
                ip: ip || null,
                params: JSON.stringify({ merchantName, username, storeName: storeName || null }).slice(0, 2000),
                result: '成功',
                success: 1,
                cost_ms: 0,
                created_at: new Date(),
            }).catch(() => undefined);
        });
        this.logger.log(`系统初始化完成：商户名称=${merchantName}，管理员=${username}`);
        return { initialized: true, merchantName, systemName: merchantName, username, storeName: storeName || '' };
    }
    checkPassword(password, username) {
        if (password.length < 8 || password.length > 32) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '密码请设 8~32 位，别少于 8 位');
        }
        if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '密码要同时包含字母和数字');
        }
        if (password.toLowerCase() === username.toLowerCase()) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '密码不能和账号一样');
        }
        if (WEAK_PASSWORDS.has(password.toLowerCase())) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '这个密码太常见了，换一个别人猜不到的');
        }
        return true;
    }
    async detectUsed() {
        let otherUsers = 0;
        let namedStores = 0;
        let orders = 0;
        try {
            const row = await this.db.one(`SELECT
           (SELECT COUNT(*) FROM sys_user WHERE IFNULL(is_deleted,0)=0 AND username<>'admin') AS other_users,
           (SELECT COUNT(*) FROM store WHERE IFNULL(is_deleted,0)=0
              AND TRIM(IFNULL(name,'')) NOT IN ('','总部')) AS named_stores`, []);
            otherUsers = Number(row?.other_users || 0);
            namedStores = Number(row?.named_stores || 0);
        }
        catch { }
        try {
            const o = await this.db.one('SELECT COUNT(*) AS c FROM sales_order', []);
            orders = Number(o?.c || 0);
        }
        catch { }
        return otherUsers + namedStores + orders > 0;
    }
    async markDone(reason) {
        try {
            await this.putConfig(this.db, KEY_SETUP_DONE, '1');
            await this.putConfig(this.db, KEY_SETUP_AT, `${this.now()} (${reason})`);
        }
        catch { }
    }
    async readMerchantName() {
        const v = (await this.getConfig(KEY_MERCHANT_NAME)) ||
            (await this.getConfig(KEY_SYSTEM_NAME_LEGACY)) ||
            '';
        return String(v).trim();
    }
    async getConfig(key, db = this.db) {
        const row = await db.one('SELECT config_value FROM sys_config WHERE store_id=0 AND config_key=? LIMIT 1', [key]);
        return row?.config_value == null ? '' : String(row.config_value);
    }
    async putConfig(db, key, value) {
        await db.execute(`INSERT INTO sys_config (store_id, config_key, config_value, remark)
       VALUES (0, ?, ?, '首次使用初始化')
       ON DUPLICATE KEY UPDATE config_value=VALUES(config_value), remark=VALUES(remark)`, [key, value]);
    }
    now() {
        const d = new Date(Date.now() + 8 * 3600 * 1000);
        return d.toISOString().replace('T', ' ').slice(0, 19);
    }
};
exports.SetupService = SetupService;
exports.SetupService = SetupService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService])
], SetupService);
//# sourceMappingURL=setup.service.js.map