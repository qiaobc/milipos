import { Logger } from '@nestjs/common';
import { migrateSecretValue, secretKeyConfigured } from './secret';

/**
 * 换钥迁移（JSH_SECRET_KEY）
 * ------------------------------------------------------------------
 * 背景：太米操作员密码落库是 AES-256-CBC 密文，密钥 = sha256(JSH_SECRET_KEY || 内置常量)。
 * 服务器一直没配 JSH_SECRET_KEY，所以库里的密文都是用内置常量加的。
 * 一旦配上真正的密钥并重启，旧密文就解不开（表现为「太米登录失败」，看着像密码丢了）。
 *
 * 处理：启动时扫一遍付款方式的密码字段——
 *   1) 当前密钥能解 → 已经是新钥，跳过；
 *   2) 当前密钥解不开、内置常量能解 → 用新钥重新加密写回（只改密码这一个字段，别的字段一个不动）；
 *   3) 都解不开 → 只告警，不碰数据（大概率是历史损坏或别的密钥，交给人处理）。
 *
 * 幂等：迁移过之后再启动，第 1 步就命中，不会反复写库。
 * 只在配了 JSH_SECRET_KEY（≥16 位）时才跑；没配等于新旧钥相同，直接返回。
 */
export async function migrateChannelSecrets(db: any, logger = new Logger('SecretMigrate')) {
  if (!secretKeyConfigured()) return { checked: 0, migrated: 0, skipped: true };
  let checked = 0;
  let migrated = 0;
  const rowsOf = async (sql: string): Promise<any[]> => {
    try { return (await db.query(sql)) || []; } catch { return []; }
  };

  const migrateCfg = async (row: any, table: 'payment_method' | 'payment_method_store') => {
    if (!row?.config_json) return;
    let cfg: any;
    try { cfg = JSON.parse(row.config_json); } catch { return; }
    const pwd = String(cfg?.password || '');
    if (!pwd) return;
    checked++;
    const r = migrateSecretValue(pwd);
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
  for (const row of pmRows) await migrateCfg(row, 'payment_method');

  const pmsRows = await rowsOf("SELECT id, config_json FROM payment_method_store WHERE IFNULL(config_json,'') LIKE '%password%'");
  for (const row of pmsRows) await migrateCfg(row, 'payment_method_store');

  logger.log(`密码换钥迁移完成：检查 ${checked} 条，迁移 ${migrated} 条`);
  return { checked, migrated, skipped: false };
}
