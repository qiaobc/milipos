"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.migrateChannelSecrets = migrateChannelSecrets;
const common_1 = require("@nestjs/common");
const secret_1 = require("./secret");
async function migrateChannelSecrets(db, logger = new common_1.Logger('SecretMigrate')) {
    if (!(0, secret_1.secretKeyConfigured)())
        return { checked: 0, migrated: 0, skipped: true };
    let checked = 0;
    let migrated = 0;
    const rowsOf = async (sql) => {
        try {
            return (await db.query(sql)) || [];
        }
        catch {
            return [];
        }
    };
    const migrateCfg = async (row, table) => {
        if (!row?.config_json)
            return;
        let cfg;
        try {
            cfg = JSON.parse(row.config_json);
        }
        catch {
            return;
        }
        const pwd = String(cfg?.password || '');
        if (!pwd)
            return;
        checked++;
        const r = (0, secret_1.migrateSecretValue)(pwd);
        if (!r.migrated) {
            if (r.reason === 'undecryptable') {
                logger.warn(`${table} id=${row.id} 的太米密码既解不开当前密钥也解不开内置常量，保持原样，请在配置页重新填写`);
            }
            return;
        }
        cfg.password = r.value;
        await db.execute(`UPDATE ${table} SET config_json=? WHERE id=?`, [JSON.stringify(cfg), row.id]);
        migrated++;
        logger.log(`${table} id=${row.id} 太米密码已用新密钥重新加密`);
    };
    const pmRows = await rowsOf("SELECT id, config_json FROM payment_method WHERE is_deleted=0 AND config_json LIKE '%password%'");
    for (const row of pmRows)
        await migrateCfg(row, 'payment_method');
    const pmsRows = await rowsOf("SELECT id, config_json FROM payment_method_store WHERE IFNULL(config_json,'') LIKE '%password%'");
    for (const row of pmsRows)
        await migrateCfg(row, 'payment_method_store');
    logger.log(`密码换钥迁移完成：检查 ${checked} 条，迁移 ${migrated} 条`);
    return { checked, migrated, skipped: false };
}
//# sourceMappingURL=secret-migrate.js.map