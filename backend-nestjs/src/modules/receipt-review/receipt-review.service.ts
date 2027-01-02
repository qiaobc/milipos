import { Injectable } from '@nestjs/common';
import { createHmac, randomBytes } from 'crypto';
import * as QRCode from 'qrcode';
import { DbService } from '../../infra/db';
import { currentStoreId, requestContext, scopeStoreId } from '../../common/context';
import { BizException, Code } from '../../common/result';

/** 评价标签（H5 上一排可选，后台按标签统计） */
export const REVIEW_TAGS = [
  '服务热情', '结账快', '商品新鲜', '品种齐全',
  '价格实惠', '环境整洁', '包装规范', '停车方便',
];

@Injectable()
export class ReceiptReviewService {
  constructor(private db: DbService) {}

  /** 令牌密钥：首次自动生成并落库，之后所有收银端共用 */
  private async secret(): Promise<string> {
    const row = await this.db.one<any>(
      "SELECT config_value FROM sys_config WHERE store_id=0 AND config_key='pos_review_secret' LIMIT 1",
    );
    if (row && row.config_value && String(row.config_value).length >= 16) return String(row.config_value);
    const s = randomBytes(16).toString('hex');
    if (row) await this.db.execute('UPDATE sys_config SET config_value=? WHERE store_id=0 AND config_key=?', [s, 'pos_review_secret']);
    else await this.db.insert('sys_config', { store_id: 0, config_key: 'pos_review_secret', config_value: s });
    return s;
  }

  /** 单号签名：只认本系统签出去的评价链接，改单号扫别人的单打不开 */
  async sign(no: string): Promise<string> {
    const s = await this.secret();
    return createHmac('sha256', s).update(String(no)).digest('hex').slice(0, 16);
  }

  private async checkToken(no: string, t: string): Promise<void> {
    const no2 = String(no || '').trim();
    if (!/^[0-9A-Za-z_-]{6,50}$/.test(no2)) throw new BizException(Code.PARAM_ERROR, '单号格式不正确');
    const want = await this.sign(no2);
    if (String(t || '').trim().toLowerCase() !== want) {
      throw new BizException(Code.PARAM_ERROR, '评价链接已失效，请重新扫描小票二维码');
    }
  }

  /** 读配置：本店优先，回落总部（store_id=0） */
  private async cfgValue(storeId: number, key: string, dflt = ''): Promise<string> {
    const rows = await this.db.query<any[]>(
      `SELECT store_id, config_value FROM sys_config WHERE config_key=? AND (store_id=? OR store_id=0)`,
      [key, storeId],
    ).catch(() => [] as any[]);
    const own = rows.find((r) => Number(r.store_id) === Number(storeId));
    const glob = rows.find((r) => Number(r.store_id) === 0);
    const v = (own || glob || ({} as any)).config_value;
    return v == null || v === '' ? dflt : String(v);
  }

  /** 相对地址补全成绝对地址（二维码里必须是手机能打开的完整链接） */
  private absolute(base: string, host?: string, proto?: string): string {
    const b = String(base || '').trim();
    if (/^https?:\/\//i.test(b)) return b;
    const p = b.startsWith('/') ? b : '/' + b;
    // 兜底地址不能写死端口：换端口（.env 的 PORT）就得改代码。
    // 优先用调用方传进来的访问地址（收银台会传自己连的那个 host），
    // 其次 POS_PUBLIC_HOST（部署时配对外域名/IP），最后才回落本机 + 实际端口。
    const fallbackHost = String(process.env.POS_PUBLIC_HOST || '').trim()
      || `127.0.0.1:${process.env.PORT || '54619'}`;
    const h = String(host || fallbackHost);
    const pr = proto || 'http';
    return `${pr}://${h}${p}`;
  }

  /** 生成一单的评价地址（带令牌），收银台打印二维码用 / H5 打开用 */
  async buildUrl(orderNo: string, storeId: number, host?: string, proto?: string): Promise<string> {
    const base = await this.cfgValue(storeId, 'pos_qr_review_url', '/review.html');
    const t = await this.sign(orderNo);
    const no = encodeURIComponent(orderNo);
    if (base.includes('{no}') || base.includes('{t}')) {
      return this.absolute(base.replace(/\{no\}/g, no).replace(/\{t\}/g, t), host, proto);
    }
    const full = this.absolute(base, host, proto);
    return full + (full.includes('?') ? '&' : '?') + `no=${no}&t=${t}`;
  }

  /** 收银台要一条本单评价链接 */
  async posUrl(orderNo: string, host?: string, proto?: string) {
    const no = String(orderNo || '').trim();
    if (!no) throw new BizException(Code.PARAM_ERROR, '缺少单号');
    const storeId = currentStoreId();
    return { url: await this.buildUrl(no, storeId, host, proto), tags: REVIEW_TAGS };
  }

  /** 公开：H5 打开时取本单信息（校验令牌） */
  async info(no: string, t: string) {
    const no2 = String(no || '').trim();
    await this.checkToken(no2, t);
    const order = await this.db.one<any>(
      `SELECT o.order_no, o.store_id, o.payable_amount, o.paid_amount, o.paid_at,
              s.name AS store_name, u.real_name AS cashier
         FROM sales_order o
         LEFT JOIN store s ON s.id=o.store_id
         LEFT JOIN sys_user u ON u.id=o.cashier_id
        WHERE o.order_no=? LIMIT 1`,
      [no2],
    );
    if (!order) throw new BizException(Code.PARAM_ERROR, '未找到这笔消费记录');
    const rv = await this.db.one<any>('SELECT score, created_at FROM receipt_review WHERE order_no=? LIMIT 1', [no2]);
    return {
      ok: true,
      storeName: order.store_name || '',
      orderNo: order.order_no,
      amount: String(order.paid_amount != null ? order.paid_amount : (order.payable_amount || '0')),
      paidAt: order.paid_at,
      cashier: order.cashier || '',
      done: !!rv,
      score: rv ? Number(rv.score) : null,
      tags: REVIEW_TAGS,
    };
  }

  /** 公开：提交评价（一单一评，重复提交不报错，返回已评过） */
  async submit(body: any) {
    const no = String(body?.no || '').trim();
    const t = String(body?.t || '');
    await this.checkToken(no, t);
    const score = Math.max(1, Math.min(5, Number(body?.score) || 5));
    const rawTags = Array.isArray(body?.tags) ? body.tags : String(body?.tags || '').split(',');
    const tags = rawTags.map((x: any) => String(x || '').trim())
      .filter((x: string) => x && REVIEW_TAGS.includes(x)).slice(0, 6).join(',');
    const content = String(body?.content || '').trim().slice(0, 1000);
    const contact = String(body?.contact || '').trim().slice(0, 64);

    const order = await this.db.one<any>(
      `SELECT o.store_id, o.paid_amount, o.payable_amount, u.real_name AS cashier
         FROM sales_order o LEFT JOIN sys_user u ON u.id=o.cashier_id
        WHERE o.order_no=? LIMIT 1`,
      [no],
    );
    if (!order) throw new BizException(Code.PARAM_ERROR, '未找到这笔消费记录');
    const exist = await this.db.one<any>('SELECT score FROM receipt_review WHERE order_no=? LIMIT 1', [no]);
    if (exist) return { ok: true, done: true, already: true, score: Number(exist.score) };

    const ctx = requestContext.getStore() as any;
    await this.db.insert('receipt_review', {
      store_id: Number(order.store_id) || 0,
      order_no: no,
      score,
      tags,
      content,
      contact,
      cashier: order.cashier || '',
      amount: Number(order.paid_amount != null ? order.paid_amount : (order.payable_amount || 0)) || 0,
      ip: String(ctx?.ip || '').slice(0, 64),
      ua: String(body?.ua || '').slice(0, 255),
      status: 1,
    }).catch((e: any) => {
      // 并发重复提交：唯一索引兜底，按已评过处理
      if (String(e?.code || '').includes('ER_DUP')) return 0;
      throw e;
    });
    return { ok: true, done: true, score };
  }

  /** 后台列表 + 统计 */
  async list(q: any = {}) {
    const page = Math.max(1, Number(q.page) || 1);
    const size = Math.min(100, Math.max(10, Number(q.size) || 20));
    const where: string[] = [];
    const params: any[] = [];
    const scoped = scopeStoreId();
    if (scoped != null) { where.push('r.store_id=?'); params.push(scoped); }
    if (q.storeId) { where.push('r.store_id=?'); params.push(Number(q.storeId)); }
    if (q.score) { where.push('r.score=?'); params.push(Number(q.score)); }
    if (q.status !== undefined && q.status !== '' && q.status != null) { where.push('r.status=?'); params.push(Number(q.status)); }
    if (q.kw) {
      where.push('(r.order_no LIKE ? OR r.content LIKE ? OR r.cashier LIKE ?)');
      const k = `%${String(q.kw).trim()}%`;
      params.push(k, k, k);
    }
    if (q.from) { where.push('r.created_at>=?'); params.push(String(q.from) + ' 00:00:00'); }
    if (q.to) { where.push('r.created_at<=?'); params.push(String(q.to) + ' 23:59:59'); }
    const w = where.length ? ' WHERE ' + where.join(' AND ') : '';

    const totalRow = await this.db.one<any>(`SELECT COUNT(*) AS c FROM receipt_review r${w}`, params);
    const list = await this.db.query<any[]>(
      `SELECT r.*, s.name AS store_name
         FROM receipt_review r LEFT JOIN store s ON s.id=r.store_id
         ${w} ORDER BY r.id DESC LIMIT ${size} OFFSET ${(page - 1) * size}`,
      params,
    );
    return { list, total: Number(totalRow?.c || 0), page, size, stats: await this.stats(q) };
  }

  /** 统计：均分 / 好评率 / 星级分布（隐藏的不计入） */
  async stats(q: any = {}) {
    const where: string[] = ['r.status=1'];
    const params: any[] = [];
    const scoped = scopeStoreId();
    if (scoped != null) { where.push('r.store_id=?'); params.push(scoped); }
    if (q.storeId) { where.push('r.store_id=?'); params.push(Number(q.storeId)); }
    if (q.from) { where.push('r.created_at>=?'); params.push(String(q.from) + ' 00:00:00'); }
    if (q.to) { where.push('r.created_at<=?'); params.push(String(q.to) + ' 23:59:59'); }
    const row = await this.db.one<any>(
      `SELECT COUNT(*) AS total, AVG(r.score) AS avg_score,
              SUM(CASE WHEN r.score>=4 THEN 1 ELSE 0 END) AS good,
              SUM(CASE WHEN r.score<=2 THEN 1 ELSE 0 END) AS bad,
              SUM(CASE WHEN r.score=5 THEN 1 ELSE 0 END) AS s5,
              SUM(CASE WHEN r.score=4 THEN 1 ELSE 0 END) AS s4,
              SUM(CASE WHEN r.score=3 THEN 1 ELSE 0 END) AS s3,
              SUM(CASE WHEN r.score=2 THEN 1 ELSE 0 END) AS s2,
              SUM(CASE WHEN r.score=1 THEN 1 ELSE 0 END) AS s1
         FROM receipt_review r WHERE ${where.join(' AND ')}`,
      params,
    ) || {};
    const total = Number(row.total || 0);
    const good = Number(row.good || 0);
    return {
      total,
      avg: total ? Math.round(Number(row.avg_score || 0) * 10) / 10 : 0,
      goodRate: total ? Math.round((good / total) * 100) : 0,
      bad: Number(row.bad || 0),
      dist: [5, 4, 3, 2, 1].map((s) => ({ score: s, count: Number(row['s' + s] || 0) })),
    };
  }

  /** 后台回复 */
  async reply(id: number, text: string) {
    const row = await this.db.one<any>('SELECT id FROM receipt_review WHERE id=?', [id]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '评价不存在');
    const reply = String(text || '').trim().slice(0, 500);
    await this.db.execute('UPDATE receipt_review SET reply=?, reply_at=NOW() WHERE id=?', [reply, id]);
    return { id, reply };
  }

  /** 后台隐藏 / 恢复 */
  async setStatus(id: number, status: number) {
    const row = await this.db.one<any>('SELECT id FROM receipt_review WHERE id=?', [id]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '评价不存在');
    const st = Number(status) === 0 ? 0 : 1;
    await this.db.execute('UPDATE receipt_review SET status=? WHERE id=?', [st, id]);
    return { id, status: st };
  }

  /** 二维码 PNG（Web 收银台、H5、后台预览共用；打印时当图片贴进小票） */
  async qrPng(text: string, size: number) {
    const t = String(text || '').trim();
    if (!t) throw new BizException(Code.PARAM_ERROR, '缺少二维码内容');
    const px = Math.max(160, Math.min(800, Number(size) || 240));
    // margin 留足 2 模块静区：热敏机把码贴得离纸边太近时，静区不够会扫不出
    return QRCode.toBuffer(t, { type: 'png', width: px, margin: 2, errorCorrectionLevel: 'M' });
  }
}
