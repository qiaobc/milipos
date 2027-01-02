import { Injectable } from '@nestjs/common';
import { DbService } from '../../infra/db';

export interface FusionConfig {
  /** 应用 id，验签/加签用（客户经理分配） */
  program_id: string;
  /** 应用密钥（客户经理分配，仅服务端保存） */
  app_secret: string;
  /** 合作商 id */
  agent_id: string;
  /** 设备类型 id，融合 POS 插件固定 FusionPOS */
  brand_id: string;
  /** 平台接口域名 */
  api_base: string;
  /** 实际收款的通道：jucai=巨彩付，congmingpay=聪明付旧接口 */
  pay_channel: string;
  /** demo=只记账不真扣款；production=走上游通道真实收款 */
  mode: string;
  /** 是否启用这套新接口（关闭后所有对外接口直接返回 fail，不影响旧接口） */
  enabled: number;
}

const DEFAULTS: FusionConfig = {
  program_id: '',
  app_secret: '',
  agent_id: '',
  brand_id: 'FusionPOS',
  api_base: 'https://api.congmingpay.com',
  pay_channel: 'jucai',
  mode: 'demo',
  enabled: 0,
};

/**
 * FusionPOS 配置：独立一张表，和 payment_method 里的旧「聪明付」配置完全分开，
 * 两套接口互不影响（用户要求新接口与旧接口区分开）。
 */
@Injectable()
export class FusionConfigService {
  private cache: { at: number; cfg: FusionConfig } | null = null;

  constructor(private db: DbService) {}

  async get(force = false): Promise<FusionConfig> {
    if (!force && this.cache && Date.now() - this.cache.at < 15000) return this.cache.cfg;
    let row: any = null;
    try {
      row = await this.db.one<any>('SELECT * FROM fusion_config WHERE id=1');
    } catch {
      row = null; // 表还没建时不要让整个服务起不来
    }
    const cfg: FusionConfig = { ...DEFAULTS };
    if (row) {
      for (const k of Object.keys(DEFAULTS) as (keyof FusionConfig)[]) {
        if (row[k] !== null && row[k] !== undefined && row[k] !== '') (cfg as any)[k] = row[k];
      }
      cfg.enabled = Number(row.enabled) === 1 ? 1 : 0;
    }
    this.cache = { at: Date.now(), cfg };
    return cfg;
  }

  async save(patch: Partial<FusionConfig>): Promise<FusionConfig> {
    const cur = await this.get(true);
    const next: FusionConfig = { ...cur, ...patch } as FusionConfig;
    await this.db.execute(
      `INSERT INTO fusion_config
        (id, program_id, app_secret, agent_id, brand_id, api_base, pay_channel, mode, enabled, updated_at)
       VALUES (1,?,?,?,?,?,?,?,?,NOW())
       ON DUPLICATE KEY UPDATE program_id=VALUES(program_id), app_secret=VALUES(app_secret),
         agent_id=VALUES(agent_id), brand_id=VALUES(brand_id), api_base=VALUES(api_base),
         pay_channel=VALUES(pay_channel), mode=VALUES(mode), enabled=VALUES(enabled), updated_at=NOW()`,
      [next.program_id, next.app_secret, next.agent_id, next.brand_id, next.api_base, next.pay_channel, next.mode, next.enabled],
    );
    this.cache = null;
    return this.get(true);
  }

  /** 对外展示时把密钥打码 */
  mask(cfg: FusionConfig) {
    const s = cfg.app_secret || '';
    return { ...cfg, app_secret: s ? s.slice(0, 4) + '****' + s.slice(-4) : '', app_secret_set: !!s };
  }
}
