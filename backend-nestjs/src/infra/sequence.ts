import { Injectable, OnModuleInit } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { CacheService } from './cache';
import { DbService } from './db';

/** 门店单据标识缓存有效期：改门店档案后会主动刷新，这里只是兜底 */
const TAG_TTL = 5 * 60 * 1000;

/** 单号生成：门店单据标识 + 前缀 + 日期 + 门店自增序号 + 随机尾号 */
@Injectable()
export class SequenceService implements OnModuleInit {
  /** store_id -> 单据标识（门店档案「单据标识」，如 LX）。空表示不拼前缀，保持旧单号格式 */
  private storeTags = new Map<number, { at: number; tag: string }>();

  constructor(private cache: CacheService, private db: DbService) {}

  async onModuleInit() {
    try {
      await this.reloadStoreTags();
    } catch {
      // 启动早期库可能还没就绪，等下次刷新
    }
  }

  /** 重新载入门店单据标识（改门店档案后调用，立即生效） */
  async reloadStoreTags() {
    try {
      const rows = await this.db.query<any[]>(
        'SELECT id, document_prefix FROM store WHERE is_deleted=0',
      );
      const next = new Map<number, { at: number; tag: string }>();
      const now = Date.now();
      for (const r of rows) {
        const tag = String(r.document_prefix ?? '').trim();
        next.set(Number(r.id), { at: now, tag });
      }
      this.storeTags = next;
    } catch {
      // 读不到就沿用旧缓存
    }
  }

  /** 取门店单据标识（未配置返回空串） */
  storeTag(storeId: number): string {
    const hit = this.storeTags.get(Number(storeId));
    if (!hit) return '';
    if (Date.now() - hit.at > TAG_TTL) return '';
    // 单号列宽 40，标识过长会挤爆单号，最多取 8 位
    return hit.tag.replace(/[^0-9A-Za-z\u4e00-\u9fa5-]/g, '').slice(0, 8);
  }

  orderNo(storeId: number, prefix = 'XS'): string {
    const date = new Date();
    const ymd = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;
    const seq = this.cache.increment(`pos:order:no:${storeId}`, 24 * 3600 * 1000);
    const tag = this.storeTag(storeId);
    const head = tag ? `${tag}-${prefix}` : prefix;
    return `${head}${ymd}${String(seq).padStart(6, '0')}${randomBytes(2).toString('hex').toUpperCase()}`;
  }

  /**
   * 收银销售单号 / 小票号：**纯数字 21 位** = 日期时间(14) + 设备号(3) + 流水(4)。
   * 例：20261217115802 + 888 + 1234。
   *
   * 为什么不用 orderNo()：门店收银的单号要能直接念、能当小票号打印，
   * 带字母前缀和十六进制尾号既难念也容易被收银员抄错。
   * 设备号取客户端上报的 3 位（机器名派生的稳定值），流水按「门店+天」自增。
   */
  ticketNo(storeId: number, deviceNo?: string): string {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    const ts = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
    const ymd = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
    const dev = this.device3(deviceNo);
    const seq = this.cache.increment(`pos:ticket:no:${storeId}:${ymd}`, 24 * 3600 * 1000);
    return `${ts}${dev}${String(seq).padStart(4, '0')}`;
  }

  /** 设备号归一成 3 位数字：客户端已给 3 位数字就直接用，否则按机器名散列出稳定值 */
  device3(raw?: string): string {
    const s = String(raw ?? '').trim();
    if (/^\d{3}$/.test(s)) return s;
    if (!s) return '000';
    const n = createHash('md5').update(s).digest().readUInt32BE(0) % 1000;
    return String(n).padStart(3, '0');
  }

  payNo(): string {
    return `PAY${Date.now()}${randomBytes(3).toString('hex').toUpperCase()}`;
  }

  refundNo(): string {
    const d = new Date();
    const hms = `${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;
    return `TK${this.dateStr(d)}${hms}${randomBytes(2).toString('hex').toUpperCase()}`;
  }

  private dateStr(d: Date) {
    return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  }
}
