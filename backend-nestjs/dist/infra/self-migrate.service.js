"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SelfMigrateService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("./db");
const schema_registry_1 = require("./schema-registry");
const migrate_1341_ddl_1 = require("./migrate-1341.ddl");
const migrate_1345_ddl_1 = require("./migrate-1345.ddl");
let SelfMigrateService = class SelfMigrateService {
    db;
    log = new common_1.Logger('SelfMigrate');
    constructor(db) {
        this.db = db;
    }
    async onApplicationBootstrap() {
        try {
            await this.applySchemaRegistry();
        }
        catch (e) {
            this.log.error(`声明式结构自检失败（相关新页面可能报错）：${e?.message || e}`);
        }
        try {
            await this.migrate1170();
        }
        catch (e) {
            this.log.error(`启动自迁移失败（不影响启动，但相关页面可能报错）：${e?.message || e}`);
        }
        try {
            await this.migrate1180();
        }
        catch (e) {
            this.log.error(`1.18.0 自迁移失败（商品转供应商单可能打不开）：${e?.message || e}`);
        }
        try {
            await this.backfillUpgradeLog();
        }
        catch (e) {
            this.log.error(`历史升级回填日志中心失败（不影响使用）：${e?.message || e}`);
        }
        try {
            await this.migrate1190();
        }
        catch (e) {
            this.log.error(`1.19.0 自迁移失败（充值方案设置可能打不开）：${e?.message || e}`);
        }
        try {
            await this.migrate1200();
        }
        catch (e) {
            this.log.error(`1.20.0 自迁移失败（收付款方式/外币汇率可能打不开）：${e?.message || e}`);
        }
        try {
            await this.migrate1210();
        }
        catch (e) {
            this.log.error(`1.21.0 自迁移失败（门店业务开关可能被误拦）：${e?.message || e}`);
        }
        try {
            await this.migrate1211();
        }
        catch (e) {
            this.log.error(`1.21.1 自迁移失败（允许配送范围可能不对）：${e?.message || e}`);
        }
        try {
            await this.migrate1220();
        }
        catch (e) {
            this.log.error(`1.22.0 自迁移失败（会员日可能打不开）：${e?.message || e}`);
        }
        try {
            await this.migrate1230();
        }
        catch (e) {
            this.log.error(`1.23.0 自迁移失败（门店要货建议可能打不开）：${e?.message || e}`);
        }
        try {
            await this.migrate1290();
        }
        catch (e) {
            this.log.error(`1.29.0 自迁移失败（财务中心菜单可能不显示）：${e?.message || e}`);
        }
        try {
            await this.migrate1341();
        }
        catch (e) {
            this.log.error(`1.34.1 自迁移失败（批发起价/客户赊账可能打不开）：${e?.message || e}`);
        }
        try {
            await this.migrate1345();
        }
        catch (e) {
            this.log.error(`1.34.5 自迁移失败（配送单配送价列可能缺失）：${e?.message || e}`);
        }
        try {
            await this.migrate1510();
        }
        catch (e) {
            this.log.error(`1.51.0 自迁移失败（现金单据审核权限可能缺失）：${e?.message || e}`);
        }
    }
    async migrate1510() {
        const VER = '1.51.0';
        const FILE = 'upgrade-1.51.0-cash-perm.sql';
        await this.ensureLedger();
        if (await this.done(VER, FILE))
            return;
        const acts = [];
        const parent = await this.db.one(`SELECT id FROM sys_permission WHERE code='finance:ledger' LIMIT 1`);
        const pid = Number(parent?.id || 0);
        const btns = [
            ['现金单据审核', 'finance:cash:audit', 4],
            ['现金单据作废', 'finance:cash:void', 5],
        ];
        const btnIds = [];
        for (const [name, code, sort] of btns) {
            const hit = await this.db.one(`SELECT id FROM sys_permission WHERE code=? LIMIT 1`, [code]);
            if (hit) {
                btnIds.push([code, Number(hit.id)]);
                continue;
            }
            const r = await this.db.query(`INSERT INTO sys_permission (parent_id, name, code, type, path, icon, sort, status)
         VALUES (?,?,?,3,NULL,NULL,?,1)`, [pid, name, code, sort]);
            btnIds.push([code, Number(r?.insertId || 0)]);
            acts.push(code);
        }
        if (pid) {
            const roles = await this.db.query(`SELECT role_id FROM sys_role_permission WHERE permission_id=?`, [pid]);
            for (const r of roles) {
                const roleId = Number(r.role_id || 0);
                if (!roleId)
                    continue;
                for (const [code, permId] of btnIds) {
                    if (!permId)
                        continue;
                    const has = await this.db.one(`SELECT role_id FROM sys_role_permission WHERE role_id=? AND permission_id=? LIMIT 1`, [roleId, permId]);
                    if (has)
                        continue;
                    await this.db.query(`INSERT INTO sys_role_permission (role_id, permission_id) VALUES (?,?)`, [roleId, permId]);
                    acts.push(`角色${roleId}补${code}`);
                }
            }
        }
        await this.record(VER, FILE);
        if (acts.length)
            this.log.log(`1.51.0 现金单据权限已拆分：${acts.join('、')}`);
    }
    async migrate1345() {
        const VER = '1.34.5';
        const FILE = 'upgrade-1.34.5-distribution-price.sql';
        await this.ensureLedger();
        const acts = [];
        for (const [table, col, ddl] of migrate_1345_ddl_1.MIGRATE_1345_COLUMNS) {
            if (!(await this.hasColumn(table, col))) {
                await this.db.query(`ALTER TABLE ${table} ${ddl}`);
                acts.push(`${table}.${col}`);
            }
        }
        for (const sql of migrate_1345_ddl_1.MIGRATE_1345_BACKFILL) {
            await this.db.query(sql);
        }
        await this.record(VER, FILE);
        if (acts.length)
            this.log.log(`1.34.5 启动自迁移已补齐列：${acts.join('、')}`);
    }
    async migrate1341() {
        const VER = '1.34.1';
        const FILE = 'upgrade-1.34.1-customer-price-credit.sql';
        await this.ensureLedger();
        const acts = [];
        for (const ddl of migrate_1341_ddl_1.MIGRATE_1341_TABLES) {
            await this.db.query(ddl);
        }
        for (const [table, col, ddl] of migrate_1341_ddl_1.MIGRATE_1341_COLUMNS) {
            if (!(await this.hasColumn(table, col))) {
                await this.db.query(`ALTER TABLE ${table} ${ddl}`);
                acts.push(`${table}.${col}`);
            }
        }
        await this.record(VER, FILE);
        if (acts.length)
            this.log.log(`1.34.1 启动自迁移已补齐列：${acts.join('、')}`);
    }
    async migrate1290() {
        const VER = '1.29.0';
        const FILE = 'self-migrate:finance-perm';
        await this.ensureLedger();
        if (await this.done(VER, FILE))
            return;
        const acts = [];
        let grp = await this.db.one(`SELECT id FROM sys_permission WHERE parent_id=0 AND type=1 AND name='财务中心' LIMIT 1`);
        if (!grp) {
            const r = await this.db.query(`INSERT INTO sys_permission (parent_id, name, code, type, path, icon, sort, status)
         VALUES (0, '财务中心', NULL, 1, NULL, NULL, 95, 1)`);
            grp = { id: r?.insertId };
            acts.push('分组 财务中心');
        }
        const gid = Number(grp?.id || 95);
        const menus = [
            ['账务中心', 'finance:ledger', 'financeCenter', 1],
        ];
        for (const [name, code, path, sort] of menus) {
            const hit = await this.db.one(`SELECT id FROM sys_permission WHERE code=? LIMIT 1`, [code]);
            if (!hit) {
                await this.db.query(`INSERT INTO sys_permission (parent_id, name, code, type, path, icon, sort, status)
           VALUES (?,?,?,2,?,NULL,?,1)`, [gid, name, code, path, sort]);
                acts.push(code);
            }
        }
        const parent = await this.db.one(`SELECT id FROM sys_permission WHERE code='finance:ledger' LIMIT 1`);
        const pid = Number(parent?.id || gid);
        const btns = [
            ['台账回填', 'finance:ledger:post', 1],
            ['流水冲红', 'finance:ledger:reverse', 2],
            ['月结/反月结', 'finance:period:close', 3],
        ];
        for (const [name, code, sort] of btns) {
            const hit = await this.db.one(`SELECT id FROM sys_permission WHERE code=? LIMIT 1`, [code]);
            if (!hit) {
                await this.db.query(`INSERT INTO sys_permission (parent_id, name, code, type, path, icon, sort, status)
           VALUES (?,?,?,3,NULL,NULL,?,1)`, [pid, name, code, sort]);
                acts.push(code);
            }
        }
        await this.record(VER, FILE);
        if (acts.length)
            this.log.log(`1.29.0 财务中心权限已种入：${acts.join('、')}`);
    }
    async migrate1220() {
        const VER = '1.22.0';
        const FILE = 'upgrade-1.22.0-member-day.sql';
        await this.ensureLedger();
        if (await this.done(VER, FILE))
            return;
        const acts = [];
        const cols = [
            ['member_category', 'member_day_enabled',
                `ADD COLUMN member_day_enabled tinyint(4) NOT NULL DEFAULT 0 COMMENT '1=有会员日 0=没有'`],
            ['member_category', 'member_day_weekdays',
                `ADD COLUMN member_day_weekdays varchar(20) NOT NULL DEFAULT '' COMMENT '每周会员日 1=周一…7=周日'`],
            ['member_category', 'member_day_monthdays',
                `ADD COLUMN member_day_monthdays varchar(64) NOT NULL DEFAULT '' COMMENT '每月会员日 1,15,28'`],
            ['member_category', 'member_day_discount',
                `ADD COLUMN member_day_discount decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT '会员日折扣率 85=8.5折'`],
            ['member_category', 'member_day_price_level',
                `ADD COLUMN member_day_price_level tinyint(4) NOT NULL DEFAULT 0 COMMENT '会员日会员价档位 0=沿用日常'`],
            ['member_category', 'member_day_points_multiple',
                `ADD COLUMN member_day_points_multiple decimal(6,2) NOT NULL DEFAULT '1.00' COMMENT '会员日积分倍数'`],
            ['sales_order', 'member_day_tag',
                `ADD COLUMN member_day_tag varchar(50) NOT NULL DEFAULT '' COMMENT '命中的会员日标记'`],
            ['sales_order', 'member_day_points_multiple',
                `ADD COLUMN member_day_points_multiple decimal(6,2) NOT NULL DEFAULT '1.00' COMMENT '本单积分倍数快照'`],
        ];
        for (const [table, col, ddl] of cols) {
            if (!(await this.hasColumn(table, col))) {
                await this.db.query(`ALTER TABLE ${table} ${ddl}`);
                acts.push(`${table}.${col}`);
            }
        }
        await this.record(VER, FILE);
        if (acts.length)
            this.log.log(`1.22.0 启动自迁移已补齐：${acts.join('、')}`);
    }
    async migrate1230() {
        const VER = '1.23.0';
        const FILE = 'upgrade-1.23.0-store-replenish.sql';
        await this.ensureLedger();
        if (await this.done(VER, FILE))
            return;
        const acts = [];
        const cols = [
            ['store', 'request_cycle_days',
                `ADD COLUMN request_cycle_days int(11) NOT NULL DEFAULT 7 COMMENT '要货周期（天）'`],
            ['store', 'arrive_delay_days',
                `ADD COLUMN arrive_delay_days int(11) NOT NULL DEFAULT 1 COMMENT '到货延迟（天）'`],
            ['store', 'safe_days',
                `ADD COLUMN safe_days int(11) NOT NULL DEFAULT 2 COMMENT '安全天数'`],
            ['distribution_request', 'source',
                `ADD COLUMN source tinyint(4) NOT NULL DEFAULT 1 COMMENT '1手工 2建议补货 3常购清单 4节日备货'`],
            ['distribution_request_item', 'suggest_qty',
                `ADD COLUMN suggest_qty decimal(12,3) DEFAULT NULL COMMENT '系统建议量'`],
            ['distribution_request_item', 'sale_qty',
                `ADD COLUMN sale_qty decimal(12,3) DEFAULT NULL COMMENT '区间净销量'`],
            ['distribution_request_item', 'stock_qty',
                `ADD COLUMN stock_qty decimal(12,3) DEFAULT NULL COMMENT '门店库存'`],
            ['distribution_request_item', 'calc_note',
                `ADD COLUMN calc_note varchar(255) NOT NULL DEFAULT '' COMMENT '算量说明'`],
            ['distribution_request_item', 'manual_adjusted',
                `ADD COLUMN manual_adjusted tinyint(4) NOT NULL DEFAULT 0 COMMENT '1=手动改过'`],
        ];
        for (const [table, col, ddl] of cols) {
            if (!(await this.hasColumn(table, col))) {
                await this.db.query(`ALTER TABLE ${table} ${ddl}`);
                acts.push(`${table}.${col}`);
            }
        }
        const tables = [
            `CREATE TABLE IF NOT EXISTS store_product_param (
        id bigint(20) NOT NULL AUTO_INCREMENT,
        store_id bigint(20) NOT NULL,
        product_id bigint(20) NOT NULL,
        min_order_qty decimal(12,3) NOT NULL DEFAULT '0.000' COMMENT '起订量，0=不限制',
        order_step decimal(12,3) NOT NULL DEFAULT '0.000' COMMENT '订货步进，0=用商品采购换算系数',
        suggest_on tinyint(4) NOT NULL DEFAULT 1 COMMENT '1=参与建议',
        must_order tinyint(4) NOT NULL DEFAULT 0 COMMENT '1=常备必订',
        stock_min decimal(12,3) DEFAULT NULL COMMENT '可选库存下限',
        stock_max decimal(12,3) DEFAULT NULL COMMENT '可选库存上限',
        created_at datetime DEFAULT CURRENT_TIMESTAMP,
        updated_at datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY uk_store_product (store_id, product_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='门店商品要货参数'`,
            `CREATE TABLE IF NOT EXISTS holiday_calendar (
        id bigint(20) NOT NULL AUTO_INCREMENT,
        name varchar(50) NOT NULL COMMENT '节日名',
        start_date date NOT NULL COMMENT '档期开始',
        end_date date NOT NULL COMMENT '档期结束',
        lead_days int(11) NOT NULL DEFAULT 10 COMMENT '提前备货天数',
        factor decimal(5,2) NOT NULL DEFAULT '1.30' COMMENT '备货系数',
        category_ids varchar(255) NOT NULL DEFAULT '' COMMENT '适用分类，空=全店',
        cat_factors varchar(500) NOT NULL DEFAULT '' COMMENT '分类单独系数 12:3.0,15:2.5',
        remind_on tinyint(4) NOT NULL DEFAULT 1 COMMENT '1=生成提醒',
        enabled tinyint(4) NOT NULL DEFAULT 1,
        note varchar(200) NOT NULL DEFAULT '',
        created_at datetime DEFAULT CURRENT_TIMESTAMP,
        updated_at datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        KEY idx_date (start_date, end_date)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='节日备货档案'`,
            `CREATE TABLE IF NOT EXISTS holiday_feedback (
        id bigint(20) NOT NULL AUTO_INCREMENT,
        holiday_id bigint(20) NOT NULL,
        store_id bigint(20) NOT NULL,
        category_id bigint(20) NOT NULL DEFAULT 0 COMMENT '0=全店汇总',
        snap_date date NOT NULL,
        suggest_qty decimal(14,3) NOT NULL DEFAULT '0.000',
        actual_qty decimal(14,3) DEFAULT NULL,
        ratio decimal(8,4) DEFAULT NULL,
        created_at datetime DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY uk_holiday_store_snap (holiday_id, store_id, category_id, snap_date)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='节日建议与实际销量对账'`,
            `CREATE TABLE IF NOT EXISTS inventory_daily_snapshot (
        id bigint(20) NOT NULL AUTO_INCREMENT,
        store_id bigint(20) NOT NULL,
        product_id bigint(20) NOT NULL,
        snap_date date NOT NULL,
        available decimal(12,3) NOT NULL DEFAULT '0.000',
        created_at datetime DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY uk_store_product_date (store_id, product_id, snap_date),
        KEY idx_date (snap_date)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='每日可用库存快照'`,
        ];
        for (const sql of tables)
            await this.db.query(sql);
        const holidayCount = Number((await this.db.one('SELECT COUNT(*) c FROM holiday_calendar'))?.c || 0);
        if (holidayCount === 0) {
            await this.db.query(`INSERT INTO holiday_calendar (name, start_date, end_date, lead_days, factor, remind_on, enabled, note) VALUES
         ('元旦','2026-12-30','2027-01-01',10,1.30,1,1,'跨年三天，礼盒/酒水加量'),
         ('春节','2027-02-01','2027-02-06',30,2.00,1,1,'一年最大档，提前一个月备货'),
         ('元宵','2027-02-10','2027-02-11',7,1.30,1,1,'汤圆/元宵'),
         ('清明','2027-04-03','2027-04-05',7,1.20,1,1,''),
         ('劳动节','2027-05-01','2027-05-03',10,1.30,1,1,''),
         ('端午','2027-06-07','2027-06-09',15,1.50,1,1,'粽子/咸鸭蛋'),
         ('中秋','2027-09-13','2027-09-15',25,2.00,1,1,'月饼按品类单独加系数'),
         ('国庆','2027-10-01','2027-10-07',15,1.50,1,1,'')`);
            acts.push('内置节日 8 个');
        }
        await this.record(VER, FILE);
        if (acts.length)
            this.log.log(`1.23.0 启动自迁移已补齐：${acts.join('、')}`);
    }
    async migrate1211() {
        const VER = '1.21.1';
        const FILE = 'self-migrate:store-delivery-scope';
        await this.ensureLedger();
        if (await this.done(VER, FILE))
            return;
        const acts = [];
        const on = await this.db.query('UPDATE store SET allow_delivery=1 WHERE type IN (1,4) AND allow_delivery=0');
        if (Number(on?.affectedRows || 0) > 0)
            acts.push(`总部/配送中心开启 ${on.affectedRows} 家`);
        const off = await this.db.query('UPDATE store SET allow_delivery=0 WHERE type NOT IN (1,4) AND allow_delivery=1');
        if (Number(off?.affectedRows || 0) > 0)
            acts.push(`门店关闭 ${off.affectedRows} 家`);
        await this.record(VER, FILE);
        if (acts.length)
            this.log.log(`1.21.1 允许配送按机构类型纠正：${acts.join('，')}`);
    }
    async migrate1210() {
        const VER = '1.21.0';
        const FILE = 'self-migrate:store-policy-backfill';
        await this.ensureLedger();
        if (await this.done(VER, FILE))
            return;
        const acts = [];
        for (const [col, label] of [
            ['allow_retail', '允许零售'], ['allow_inout', '允许出入库'], ['allow_delivery', '允许配送'],
        ]) {
            const r = await this.db.query(`UPDATE store SET ${col}=1 WHERE ${col}=0`);
            const n = Number(r?.affectedRows || 0);
            if (n > 0)
                acts.push(`${label} ${n} 家`);
        }
        await this.record(VER, FILE);
        if (acts.length)
            this.log.log(`1.21.0 门店业务开关已默认打开：${acts.join('，')}`);
    }
    async applySchemaRegistry() {
        if (!schema_registry_1.SCHEMA_TABLES.length)
            return;
        await this.ensureLedger();
        const names = schema_registry_1.SCHEMA_TABLES.map((d) => d.table);
        const tRows = await this.db.query(`SELECT TABLE_NAME t FROM information_schema.TABLES
        WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?)`, [names]);
        const tables = new Set(tRows.map((r) => String(r.t)));
        const columns = new Map();
        const indexes = new Map();
        const existing = Array.from(tables);
        if (existing.length) {
            const cRows = await this.db.query(`SELECT TABLE_NAME t, COLUMN_NAME c FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?)`, [existing]);
            for (const r of cRows) {
                const t = String(r.t);
                if (!columns.has(t))
                    columns.set(t, new Set());
                columns.get(t).add(String(r.c));
            }
            const iRows = await this.db.query(`SELECT TABLE_NAME t, INDEX_NAME i FROM information_schema.STATISTICS
          WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?)`, [existing]);
            for (const r of iRows) {
                const t = String(r.t);
                if (!indexes.has(t))
                    indexes.set(t, new Set());
                indexes.get(t).add(String(r.i));
            }
        }
        let dialect = 'mysql';
        try {
            const vRow = await this.db.one('SELECT VERSION() v');
            if (/mariadb/i.test(String(vRow?.v || '')))
                dialect = 'mariadb';
        }
        catch {
        }
        const plan = (0, schema_registry_1.planSchema)({ tables, columns, indexes }, undefined, { dialect });
        if ((0, schema_registry_1.planIsEmpty)(plan)) {
            this.log.log(`表结构自检通过：${names.join('、')} 均已就绪`);
            return;
        }
        for (const t of plan.createTables) {
            await this.db.query(t.createSql);
            await this.record('schema', `schema:${t.table}`);
        }
        for (const c of plan.addColumns) {
            await this.db.query(`ALTER TABLE ${c.table} ${c.column.ddl}`);
            await this.record('schema', `schema:${c.table}.${c.column.name}`);
        }
        const asyncIndexes = plan.addIndexes;
        if (asyncIndexes.length) {
            setTimeout(() => {
                (async () => {
                    for (const i of asyncIndexes) {
                        try {
                            const t0 = Date.now();
                            await this.db.query(`ALTER TABLE ${i.table} ${i.index.ddl}`);
                            await this.record('schema', `schema:${i.table}.${i.index.name}`);
                            this.log.log(`结构自迁移异步补齐索引：${i.table}.${i.index.name}（${Date.now() - t0}ms）`);
                        }
                        catch (e) {
                            this.log.error(`补齐索引 ${i.table}.${i.index.name} 失败（下次启动重试）：${e?.message || e}`);
                        }
                    }
                })();
            }, 3000);
        }
        this.log.log(`声明式结构迁移已执行：${(0, schema_registry_1.describePlan)(plan)}${asyncIndexes.length ? '（索引稍后异步补齐）' : ''}`);
    }
    async ensureLedger() {
        await this.db.query(`CREATE TABLE IF NOT EXISTS sys_upgrade_sql (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      version VARCHAR(32) NOT NULL,
      file_name VARCHAR(190) NOT NULL,
      sha256 CHAR(64) NULL,
      executed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uk_ver_file (version, file_name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    }
    async hasColumn(table, col) {
        const r = await this.db.one(`SELECT COUNT(*) n FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=?`, [table, col]);
        return Number(r?.n || 0) > 0;
    }
    async done(version, file) {
        const r = await this.db.one(`SELECT id FROM sys_upgrade_sql WHERE version=? AND file_name=? LIMIT 1`, [version, file]);
        return !!r;
    }
    async record(version, file) {
        await this.db.query(`INSERT IGNORE INTO sys_upgrade_sql (version, file_name) VALUES (?, ?)`, [version, file]);
    }
    async migrate1170() {
        const VER = '1.17.0';
        const FILE = 'upgrade-1.17.0-member-card-gift.sql';
        await this.ensureLedger();
        if (await this.done(VER, FILE))
            return;
        const acts = [];
        if (!(await this.hasColumn('member_recharge', 'gift_amount'))) {
            await this.db.query(`ALTER TABLE member_recharge
        ADD COLUMN gift_amount decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '赠送金额' AFTER amount`);
            acts.push('member_recharge.gift_amount');
        }
        if (!(await this.hasColumn('member_recharge', 'gift_points'))) {
            await this.db.query(`ALTER TABLE member_recharge
        ADD COLUMN gift_points int(11) NOT NULL DEFAULT 0 COMMENT '赠送积分' AFTER gift_amount`);
            acts.push('member_recharge.gift_points');
        }
        if (!(await this.hasColumn('member_recharge_rule', 'sort'))) {
            await this.db.query(`ALTER TABLE member_recharge_rule
        ADD COLUMN sort int(11) NOT NULL DEFAULT 0 COMMENT '排序，小的在前' AFTER status`);
            acts.push('member_recharge_rule.sort');
        }
        if (!(await this.hasColumn('member_recharge_rule', 'remark'))) {
            await this.db.query(`ALTER TABLE member_recharge_rule
        ADD COLUMN remark varchar(200) DEFAULT NULL COMMENT '备注' AFTER sort`);
            acts.push('member_recharge_rule.remark');
        }
        const cat = await this.db.one(`SELECT id FROM member_category WHERE code='GIFT' LIMIT 1`);
        if (!cat) {
            await this.db.query(`INSERT INTO member_category
          (store_id, code, name, member_type, allow_discount, allow_points, points_threshold,
           monthly_coupon_ids, allow_stored_value, discount_type, price_level, discount_rate,
           scope_type, scope_store_ids, card_types, remark, status, sort, is_deleted)
         VALUES (0,'GIFT','礼品卡',3,0,0,0,'',1,0,1,100.00,1,'','barcode,id',
                 '礼品卡专用类别：不积分、不打折、卡内余额可消费',1,99,0)`);
            acts.push('member_category.GIFT');
        }
        await this.db.query(`UPDATE sys_permission SET type=2, path='memberRecharge', sort=6 WHERE code='member:recharge'`);
        await this.db.query(`UPDATE sys_permission SET type=2, path='giftCards', sort=9 WHERE code='member:gift'`);
        const parent = await this.db.one(`SELECT id FROM sys_permission WHERE code='member:list' LIMIT 1`);
        const parentId = Number(parent?.id || 80);
        const btns = [
            ['维护充值方案', 'member:recharge:rule', 61],
            ['发卡/售卡', 'member:gift:issue', 62],
            ['礼品卡作废', 'member:gift:void', 63],
        ];
        for (const [name, code, sort] of btns) {
            const hit = await this.db.one(`SELECT id FROM sys_permission WHERE code=? LIMIT 1`, [code]);
            if (!hit) {
                const p = await this.db.one(`SELECT parent_id FROM sys_permission WHERE code='member:list' LIMIT 1`);
                const pid = Number(p?.parent_id || parentId);
                await this.db.query(`INSERT INTO sys_permission (parent_id, name, code, type, path, icon, sort, status)
           VALUES (?,?,?,3,NULL,NULL,?,1)`, [pid, name, code, sort]);
                acts.push(code);
            }
        }
        await this.record(VER, FILE);
        if (acts.length)
            this.log.log(`1.17.0 启动自迁移已补齐：${acts.join('、')}`);
    }
    async migrate1180() {
        const VER = '1.18.0';
        const FILE = 'upgrade-1.18.0-product-supplier-transfer.sql';
        await this.ensureLedger();
        if (await this.done(VER, FILE))
            return;
        const acts = [];
        await this.db.query(`CREATE TABLE IF NOT EXISTS product_supplier_transfer (
      id INT AUTO_INCREMENT PRIMARY KEY,
      store_id INT NOT NULL DEFAULT 0,
      transfer_no VARCHAR(40) NOT NULL,
      from_supplier_id INT NOT NULL DEFAULT 0,
      to_supplier_id INT NOT NULL DEFAULT 0,
      item_count INT NOT NULL DEFAULT 0,
      total_stock DECIMAL(14,3) NOT NULL DEFAULT 0.000,
      status TINYINT NOT NULL DEFAULT 1 COMMENT '1 待审核 2 已生效 3 已作废',
      remark VARCHAR(255) NULL,
      created_by INT NULL,
      created_by_name VARCHAR(64) NULL,
      created_at DATETIME NULL,
      audited_by INT NULL,
      audited_by_name VARCHAR(64) NULL,
      audited_at DATETIME NULL,
      UNIQUE KEY uk_pst_no (transfer_no),
      KEY idx_pst_status (status),
      KEY idx_pst_from (from_supplier_id),
      KEY idx_pst_to (to_supplier_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品转供应商单'`);
        await this.db.query(`CREATE TABLE IF NOT EXISTS product_supplier_transfer_item (
      id INT AUTO_INCREMENT PRIMARY KEY,
      transfer_id INT NOT NULL,
      transfer_no VARCHAR(40) NULL,
      product_id INT NOT NULL,
      product_name VARCHAR(160) NULL,
      sku VARCHAR(64) NULL,
      barcode VARCHAR(64) NULL,
      from_supplier_id INT NOT NULL DEFAULT 0,
      to_supplier_id INT NOT NULL DEFAULT 0,
      stock DECIMAL(14,3) NOT NULL DEFAULT 0.000,
      created_at DATETIME NULL,
      KEY idx_psti_tid (transfer_id),
      KEY idx_psti_pid (product_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='商品转供应商单明细'`);
        const menu = await this.db.one(`SELECT id FROM sys_permission WHERE code='product:transfer' LIMIT 1`);
        let menuId = Number(menu?.id || 0);
        if (!menuId) {
            const grp = await this.db.one(`SELECT id FROM sys_permission WHERE parent_id=0 AND name='商品档案' LIMIT 1`);
            await this.db.query(`INSERT INTO sys_permission (parent_id, name, code, type, path, sort, status)
         VALUES (?,?,?,2,'productTransfers',31,1)`, [Number(grp?.id || 20), '商品转供应商单', 'product:transfer']);
            const hit = await this.db.one(`SELECT id FROM sys_permission WHERE code='product:transfer' LIMIT 1`);
            menuId = Number(hit?.id || 0);
            acts.push('product:transfer');
        }
        const btns = [
            ['转供应商单：新增/修改/删除', 'product:transfer:edit', 1],
            ['转供应商单：审核生效', 'product:transfer:audit', 2],
        ];
        for (const [name, code, sort] of btns) {
            const hit = await this.db.one(`SELECT id FROM sys_permission WHERE code=? LIMIT 1`, [code]);
            if (!hit && menuId) {
                await this.db.query(`INSERT INTO sys_permission (parent_id, name, code, type, path, sort, status)
           VALUES (?,?,?,3,NULL,?,1)`, [menuId, name, code, sort]);
                acts.push(code);
            }
        }
        await this.record(VER, FILE);
        if (acts.length)
            this.log.log(`1.18.0 启动自迁移已补齐：${acts.join('、')}`);
    }
    async migrate1190() {
        const VER = '1.19.0';
        const FILE = 'upgrade-1.19.0-recharge-plan.sql';
        await this.ensureLedger();
        if (await this.done(VER, FILE))
            return;
        const acts = [];
        const cols = [
            ['valid_type', `ADD COLUMN valid_type tinyint(4) NOT NULL DEFAULT 0 COMMENT '有效时间 0长期 1指定时间'`],
            ['valid_start', `ADD COLUMN valid_start date DEFAULT NULL COMMENT '生效日期（valid_type=1）'`],
            ['valid_end', `ADD COLUMN valid_end date DEFAULT NULL COMMENT '失效日期（valid_type=1）'`],
            ['scope_type', `ADD COLUMN scope_type tinyint(4) NOT NULL DEFAULT 1 COMMENT '适用门店 1全部门店 2指定门店'`],
            ['scope_store_ids', `ADD COLUMN scope_store_ids varchar(500) NOT NULL DEFAULT '' COMMENT '指定门店ID，逗号分隔'`],
            ['scope_category_type', `ADD COLUMN scope_category_type tinyint(4) NOT NULL DEFAULT 1 COMMENT '适用会员分类 1全部分类 2指定分类'`],
            ['scope_category_ids', `ADD COLUMN scope_category_ids varchar(500) NOT NULL DEFAULT '' COMMENT '指定会员类别ID，逗号分隔'`],
            ['month_limit', `ADD COLUMN month_limit int(11) NOT NULL DEFAULT 0 COMMENT '每会员每月最多储值次数，0=不限'`],
        ];
        for (const [col, ddl] of cols) {
            if (!(await this.hasColumn('member_recharge_rule', col))) {
                await this.db.query(`ALTER TABLE member_recharge_rule ${ddl}`);
                acts.push(`member_recharge_rule.${col}`);
            }
        }
        await this.db.query(`CREATE TABLE IF NOT EXISTS member_recharge_rule_tier (
      id bigint(20) NOT NULL AUTO_INCREMENT,
      rule_id bigint(20) NOT NULL,
      recharge_amount decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '这一档充多少（实收）',
      gift_amount decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '送多少金额',
      gift_points int(11) NOT NULL DEFAULT 0 COMMENT '送多少积分',
      sort int(11) NOT NULL DEFAULT 0 COMMENT '排序，小的在前',
      PRIMARY KEY (id),
      KEY idx_mrrt_rule (rule_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员充值方案-储值阶梯'`);
        if (!(await this.hasColumn('member_recharge', 'rule_id'))) {
            await this.db.query(`ALTER TABLE member_recharge
        ADD COLUMN rule_id bigint(20) NOT NULL DEFAULT 0 COMMENT '充值方案ID，0=手工充值'`);
            acts.push('member_recharge.rule_id');
        }
        if (!(await this.hasColumn('member_recharge', 'tier_id'))) {
            await this.db.query(`ALTER TABLE member_recharge
        ADD COLUMN tier_id bigint(20) NOT NULL DEFAULT 0 COMMENT '储值阶梯ID'`);
            acts.push('member_recharge.tier_id');
        }
        const idx = await this.db.one(`SELECT COUNT(*) n FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='member_recharge' AND INDEX_NAME='idx_mr_rule_member'`);
        if (Number(idx?.n || 0) === 0) {
            await this.db.query('ALTER TABLE member_recharge ADD KEY idx_mr_rule_member (member_id, rule_id, created_at)');
            acts.push('member_recharge.idx_mr_rule_member');
        }
        const moved = await this.db.query(`INSERT INTO member_recharge_rule_tier (rule_id, recharge_amount, gift_amount, gift_points, sort)
       SELECT r.id, r.recharge_amount, IFNULL(r.gift_amount,0), IFNULL(r.gift_points,0), 0
         FROM member_recharge_rule r
        WHERE NOT EXISTS (SELECT 1 FROM member_recharge_rule_tier t WHERE t.rule_id=r.id)`);
        const movedCount = Number(moved?.affectedRows || 0);
        if (movedCount > 0)
            acts.push(`老方案搬成阶梯 ${movedCount} 条`);
        await this.record(VER, FILE);
        if (acts.length)
            this.log.log(`1.19.0 启动自迁移已补齐：${acts.join('、')}`);
    }
    async migrate1200() {
        const VER = '1.20.0';
        const FILE = 'upgrade-1.20.0-payment-channel-fx.sql';
        await this.ensureLedger();
        if (await this.done(VER, FILE))
            return;
        const acts = [];
        const pmCols = [
            ['channel_type', `ADD COLUMN channel_type varchar(30) NOT NULL DEFAULT '' COMMENT '通道类型' AFTER name`],
            ['fx_enabled', `ADD COLUMN fx_enabled tinyint(4) NOT NULL DEFAULT 0 COMMENT '1=外币收款方式'`],
            ['fx_currency', `ADD COLUMN fx_currency varchar(20) DEFAULT NULL COMMENT '货币单位'`],
            ['fx_rate', `ADD COLUMN fx_rate decimal(14,4) DEFAULT NULL COMMENT '1 外币 = ? 人民币'`],
            ['fx_decimals', `ADD COLUMN fx_decimals tinyint(4) NOT NULL DEFAULT 2 COMMENT '外币录入小数位'`],
            ['fx_change_mode', `ADD COLUMN fx_change_mode tinyint(4) NOT NULL DEFAULT 1 COMMENT '找零方式 1人民币 2外币'`],
        ];
        for (const [col, ddl] of pmCols) {
            if (!(await this.hasColumn('payment_method', col))) {
                await this.db.query(`ALTER TABLE payment_method ${ddl}`);
                acts.push(`payment_method.${col}`);
            }
        }
        const map = [
            ['CASH', 'cash'], ['MEMBER_CARD', 'member'], ['COUPON', 'coupon'], ['POINTS', 'points'],
            ['WECHAT', 'wechat'], ['ALIPAY', 'alipay'], ['JUCAI', 'jucai'], ['CONGMINGPAY', 'congmingpay'],
            ['TAIMI', 'taimi'], ['JINGYOUMI', 'jingyoumi'],
        ];
        for (const [code, type] of map) {
            const r = await this.db.query("UPDATE payment_method SET channel_type=? WHERE (channel_type IS NULL OR channel_type='') AND code=?", [type, code]);
            if (Number(r?.affectedRows || 0) > 0)
                acts.push(`通道类型 ${code}=${type}`);
        }
        const fill = await this.db.query("UPDATE payment_method SET channel_type='other' WHERE channel_type IS NULL OR channel_type=''");
        if (Number(fill?.affectedRows || 0) > 0)
            acts.push('未知 code 兜底 other');
        const spCols = [
            ['fx_currency', `ADD COLUMN fx_currency varchar(20) DEFAULT NULL COMMENT '外币币种快照'`],
            ['fx_rate', `ADD COLUMN fx_rate decimal(14,4) DEFAULT NULL COMMENT '汇率快照'`],
            ['fx_amount', `ADD COLUMN fx_amount decimal(14,2) DEFAULT NULL COMMENT '实付外币金额'`],
        ];
        for (const [col, ddl] of spCols) {
            if (!(await this.hasColumn('sales_payment', col))) {
                await this.db.query(`ALTER TABLE sales_payment ${ddl}`);
                acts.push(`sales_payment.${col}`);
            }
        }
        await this.record(VER, FILE);
        if (acts.length)
            this.log.log(`1.20.0 启动自迁移已补齐：${acts.join('、')}`);
    }
    async backfillUpgradeLog() {
        const VER = '1.18.0';
        const FILE = 'backfill-upgrade-log-to-log-center.sql';
        await this.ensureLedger();
        if (await this.done(VER, FILE))
            return;
        if (!(await this.hasColumn('sys_upgrade_log', 'to_version')))
            return;
        if (!(await this.hasColumn('sys_upgrade_log', 'logged'))) {
            await this.db.query('ALTER TABLE sys_upgrade_log ADD COLUMN logged TINYINT NOT NULL DEFAULT 0').catch(() => null);
        }
        if (!(await this.hasColumn('sys_upgrade_log', 'logged')))
            return;
        await this.db.query(`
      INSERT INTO sys_operation_log
        (store_id, user_id, module, operation, method, url, ip, params, result, success, cost_ms, created_at)
      SELECT NULL, l.operator_id, 'SYSTEM',
             LEFT(CONCAT('系统升级：',
               CASE
                 WHEN l.mode='rollback' THEN CASE WHEN l.status='success' THEN '回滚成功' ELSE '回滚失败' END
                 WHEN l.mode='dryRun'  THEN CASE WHEN l.status='success' THEN '演练通过'
                                                 WHEN l.status='rolledback' THEN '演练失败已自动回滚' ELSE '演练失败' END
                 ELSE CASE WHEN l.status='success' THEN '升级成功'
                           WHEN l.status='rolledback' THEN '升级失败已自动回滚' ELSE '升级失败' END
               END,
               ' ', IFNULL(l.from_version,''), ' → ', IFNULL(l.to_version,''),
               CASE WHEN l.message IS NULL OR l.message='' THEN '' ELSE CONCAT('｜', LEFT(l.message, 100)) END
             ), 190),
             'POST',
             CASE WHEN l.mode='rollback' THEN '/api/upgrade/rollback' ELSE '/api/upgrade/apply' END,
             NULL,
             JSON_OBJECT('升级记录', l.id, '从', l.from_version, '到', l.to_version,
                         '方式', CASE WHEN l.mode='rollback' THEN '回滚' WHEN l.mode='dryRun' THEN '演练' ELSE '升级' END),
             LEFT(IFNULL(l.message,''), 500),
             CASE WHEN l.status='success' THEN 1 ELSE 0 END, 0,
             IFNULL(l.finished_at, IFNULL(l.started_at, l.created_at))
        FROM sys_upgrade_log l
       WHERE l.status IN ('success','failed','rolledback') AND IFNULL(l.logged,0)=0
       ORDER BY l.id
    `);
        await this.db.query(`UPDATE sys_upgrade_log SET logged=1
        WHERE status IN ('success','failed','rolledback') AND IFNULL(logged,0)=0`);
        await this.record(VER, FILE);
        this.log.log('历史升级记录已回填到日志中心（系统升级）');
    }
};
exports.SelfMigrateService = SelfMigrateService;
exports.SelfMigrateService = SelfMigrateService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService])
], SelfMigrateService);
//# sourceMappingURL=self-migrate.service.js.map