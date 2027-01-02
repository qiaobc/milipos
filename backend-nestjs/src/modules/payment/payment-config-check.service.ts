import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DbService } from '../../infra/db';
import { channelLabel, normalizeChannel } from '../../common/channel';

/**
 * 支付通道配置自检（1.36.3）
 * ----------------------------------------------------------------------------
 * 关键表：payment_method（code / name / status / config_json）
 *
 * 为什么要有：巨彩付、萤火虫（聪明付款）这类网关通道的商户号、应用ID、签名密钥、
 * 回调地址都存在 payment_method.config_json 里。配漏一个不会在保存时报错，要等到
 * 顾客扫码下单失败、或者通道回调打不回来，才发现配置不全——那时候钱可能已经收了、
 * 系统却没记，只能人工到通道后台对账。
 *
 * 做法：启动后按通道必需的字段逐项过一遍，缺项汇总成一条 WARN 打日志；同时开一个
 * 只读接口 GET /payments/config-check，后台和排障随时能复查（令牌藏着不返回明文）。
 *
 * 口径说明：
 *   - 只对「网关类」通道校验必需字段：jucai、congmingpay（萤火虫）。
 *     积分类通道（太米、鲸有米）的会话与密钥存在 taimi_channels 表，由太米台账那条
 *     线自己校验，这里不重复，避免误报。
 *   - 回调地址 notify_url 缺省只算「警告」不算「错误」：巨彩/萤火虫都支持主动查单，
 *     回调只是让到账更及时；商户号/应用ID/密钥缺了就是「错误」，下单必失败。
 *   - 停用的付款方式（status≠1）只报「已停用」，不做必需校验。
 *   - 回调地址指向 127.0.0.1 / localhost 时单独警告：这是本机地址，通道侧打不回来。
 */
type Need = { field: string; label: string; level?: 'error' | 'warn'; anyOf?: string[] };

/** 网关类通道的必需字段表。field 为 config_json 里的键名，label 给运维看的人话 */
const CHANNEL_NEEDS: Record<string, Need[]> = {
  jucai: [
    { field: 'api_url', label: '接口网关地址' },
    { field: 'mch_no', label: '商户号' },
    { field: 'app_id', label: '应用ID' },
    { field: 'secret', label: '签名密钥' },
    { field: 'notify_url', label: '回调地址', level: 'warn' },
  ],
  congmingpay: [
    { field: 'api_url', label: '接口网关地址' },
    { field: 'shop_id', label: '门店编号 shopId' },
    { field: 'key', label: '签名密钥 key/secret', anyOf: ['key', 'secret'] },
    { field: 'notify_url', label: '回调地址', level: 'warn' },
  ],
  // 太米 / 鲸有米：不是网关下单，而是登录商户后台实时改积分（会话存在 taimi_session）。
  // config_json 里是蛇形键 base_url / shop_no / username / password（taimi.service 里映射成 baseUrl）。
  // 密码在库里是密文，这里只看「有没有值」，不做解密、不回显。
  taimi: [
    { field: 'base_url', label: '通道站点地址 base_url' },
    { field: 'shop_no', label: '商户门店号 shop_no' },
    { field: 'username', label: '操作员账号' },
    { field: 'password', label: '操作员密码' },
  ],
  jingyoumi: [
    { field: 'base_url', label: '通道站点地址 base_url' },
    { field: 'shop_no', label: '商户门店号 shop_no' },
    { field: 'username', label: '操作员账号' },
    { field: 'password', label: '操作员密码' },
  ],
};

/** 自检结果的一条：谁（通道）、缺什么、多严重、怎么处理 */
export interface ConfigCheckItem {
  id?: number;
  code: string;
  name: string;
  field: string;
  label: string;
  level: 'error' | 'warn' | 'info';
  message: string;
}

@Injectable()
export class PaymentConfigCheckService implements OnModuleInit {
  private readonly logger = new Logger('PayConfig');

  constructor(private db: DbService) {}

  onModuleInit() {
    // 启动 12 秒后再查：让自迁移把 payment_method 补齐、库连接稳定之后再看，
    // 避免启动瞬间表还没建好误报一堆「缺字段」。
    const t = setTimeout(() => void this.checkAndLog(), 12_000);
    if (typeof (t as any).unref === 'function') (t as any).unref();
  }

  /** 启动时跑一次，有问题汇总成一条日志；没问题就不打，免得服务器日志被刷 */
  private async checkAndLog() {
    try {
      const r = await this.checkAll();
      const bad = r.items.filter((x) => x.level === 'error');
      const warn = r.items.filter((x) => x.level === 'warn');
      if (!bad.length && !warn.length) return;
      const fmt = (list: ConfigCheckItem[]) =>
        list.map((x) => `${x.name}(${x.code}) 缺 ${x.label}[${x.field}]`).join('；');
      if (bad.length) this.logger.error(`支付通道配置不全，下单会失败：${fmt(bad)}`);
      if (warn.length) this.logger.warn(`支付通道配置建议补全：${fmt(warn)}`);
    } catch (e: any) {
      // 自检本身出错绝不能影响启动
      this.logger.warn('支付通道配置自检跳过：' + (e?.message || e));
    }
  }

  /**
   * 全量自检。返回 { checked, errors, warns, items }，items 里按通道逐项列出问题。
   * 只读，不写库。
   */
  async checkAll(): Promise<{ checked: number; errors: number; warns: number; items: ConfigCheckItem[] }> {
    const rows = await this.db.query<any[]>(
      `SELECT id, code, name, status, config_json FROM payment_method
       WHERE is_deleted=0 ORDER BY sort ASC, id ASC`,
    );
    const items: ConfigCheckItem[] = [];
    let checked = 0;
    for (const row of rows || []) {
      const code = normalizeChannel(row.code);
      const needs = CHANNEL_NEEDS[code];
      if (!needs) continue; // 现金/储值/券/积分/外币等本地通道没有网关配置
      checked++;
      const name = String(row.name || '').trim() || channelLabel(row.code);
      if (Number(row.status) !== 1) {
        items.push({
          id: Number(row.id), code, name, field: 'status', label: '启用状态', level: 'info',
          message: '该付款方式已停用，收银台不会用到，跳过配置校验',
        });
        continue;
      }
      const cfg = this.parseCfg(row.config_json);
      // 演示模式（mode=demo，或萤火虫 sandbox 且没 shopId）根本不会调真通道，付款是模拟成功的。
      // 这种通道缺配置不报错误，只提示一句「演示模式」；否则一台从来不接萤火虫的店
      // 每天启动都刷一条 ERROR，反而盖住真问题。
      const demo = String(cfg?.mode || '').toLowerCase() === 'demo'
        || (code === 'congmingpay' && String(cfg?.env || '').toLowerCase() === 'sandbox' && !String(cfg?.shop_id || '').trim());
      for (const need of needs) {
        const val = this.pick(cfg, need);
        if (!val) {
          items.push({
            id: Number(row.id), code, name, field: need.field, label: need.label,
            level: demo ? 'info' : (need.level || 'error'),
            message: demo
              ? `当前是演示模式，收款走模拟不会真调通道；要正式收款得补${need.label}（config_json.${need.field}）`
              : `没有填写${need.label}（config_json.${need.field}），付款方式配置里补上`,
          });
          continue;
        }
        // 回调地址是本机回环时，通道那侧根本打不回来，单独提示一句（演示模式不提示）
        if (!demo && need.field === 'notify_url' && /(^|\/\/)(127\.0\.0\.1|localhost)(:|\/|$)/i.test(val)) {
          items.push({
            id: Number(row.id), code, name, field: need.field, label: need.label, level: 'warn',
            message: `回调地址是本机地址（${val}），通道服务器打不回来，只能靠主动查单补记到账`,
          });
        }
      }
    }
    return {
      checked,
      errors: items.filter((x) => x.level === 'error').length,
      warns: items.filter((x) => x.level === 'warn').length,
      items,
    };
  }

  /** config_json 兼容字符串/对象；解析失败当空配置（与通道里 parseChannelConfig 一致的口径） */
  private parseCfg(raw: any): any {
    if (typeof raw === 'string' && raw.trim()) {
      try { return JSON.parse(raw) || {}; } catch { return {}; }
    }
    return raw && typeof raw === 'object' ? raw : {};
  }

  /** 取字段值：支持 anyOf（如萤火虫 key 与 secret 二选一），去空白后为空算缺 */
  private pick(cfg: any, need: Need): string {
    const fields = need.anyOf && need.anyOf.length ? need.anyOf : [need.field];
    for (const f of fields) {
      const v = String(cfg?.[f] ?? '').trim();
      if (v) return v;
    }
    return '';
  }
}
