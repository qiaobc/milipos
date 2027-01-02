import { Injectable, Logger } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DbService } from '../../infra/db';
import { BizException, Code } from '../../common/result';
import { ChannelFactory } from '../payment/channel.factory';
import { HttpJsonClient } from '../payment/http.client';
import { FusionConfigService } from './fusion-config.service';
import { fmtTime, signed, verifySign, signOf } from './fusion-sign';

/**
 * 新萤火虫 FusionPOS（聪明付云平台）对接：
 * - 「对接方实现」四个接口：条码支付下单 / 订单查询 / 退款 / 退款查询 —— 平台调我们，免登录，靠 sign 验签；
 * - 「平台提供」的建档 / 授权 / 设备管理接口 —— 我们调平台，走后台带登录；
 * - 记账独立：fusion_order / fusion_refund 两张表，不碰 sales_order，旧聪明付通道一行没动。
 */
@Injectable()
export class FusionPosService {
  private readonly logger = new Logger('FusionPOS');
  private http = new HttpJsonClient();

  constructor(
    private db: DbService,
    private cfgSvc: FusionConfigService,
    private channels: ChannelFactory,
  ) {}

  // ============ 对外接口（平台 → 我们） ============

  /** 2-9 条码支付下单 */
  async order(body: any) {
    const cfg = await this.cfgSvc.get();
    const bad = this.precheck(cfg, body);
    if (bad) return this.reply(cfg, bad);

    const orderId = String(body.order_id).trim();
    const money = this.money(body.money);
    const authCode = String(body.auth_code ?? '').trim();
    if (!orderId) return this.reply(cfg, { error_msg: 'order_id 不能为空' });
    if (!money.gt(0)) return this.reply(cfg, { error_msg: 'money 必须大于 0', order_id: orderId });
    if (!authCode) return this.reply(cfg, { error_msg: 'auth_code 不能为空', order_id: orderId });

    // 幂等：同一平台订单号重复下单，直接回放上一次结果，绝不重复扣款
    const exist = await this.findOrder({ order_id: orderId });
    if (exist) return this.reply(cfg, this.orderSnapshot(exist));

    const now = fmtTime();
    const channel = cfg.pay_channel || 'jucai';
    let payStatus = 'fail';
    let failMsg = '';
    let transactionId: string | null = null;
    let channelTradeNo: string | null = null;
    let upstreamTradeNo: string | null = null;

    if (cfg.mode !== 'production') {
      // 演示模式：不真扣款，按成功记账，方便联调
      payStatus = 'success';
      transactionId = `DEMO${orderId}`;
      channelTradeNo = `DEMOCH${orderId}`;
      upstreamTradeNo = transactionId;
    } else {
      try {
        const ch = this.channels.get(channel);
        const res: any = await ch.createPayment(`FUS${orderId}`.slice(0, 32), money.toFixed(2), 0, {
          authCode,
          subject: String(body.body ?? '').slice(0, 60) || `融合POS收款 ${orderId}`,
        });
        const st = String(res?.status ?? '').toUpperCase();
        upstreamTradeNo = res?.tradeNo ?? null;
        if (st === 'SUCCESS') {
          payStatus = 'success';
          transactionId = `FUS${orderId}`.slice(0, 32);
          channelTradeNo = String(res?.tradeNo ?? upstreamTradeNo ?? '');
        } else if (st === 'PAYING' || st === 'PROCESSING') {
          payStatus = 'paying';
        } else {
          payStatus = 'fail';
          failMsg = String(res?.message ?? '上游通道返回失败');
        }
      } catch (e: any) {
        payStatus = 'fail';
        failMsg = `上游通道异常：${e?.message ?? e}`;
        this.logger.error(`下单失败 order=${orderId} ${failMsg}`);
      }
    }

    await this.db.execute(
      `INSERT INTO fusion_order
        (order_id, shop_id, short_key, sn, money, body, auth_code_tail, pay_status, pay_fail_msg,
         transaction_id, channel_trade_no, time_end, upstream_channel, upstream_trade_no, raw, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NOW(),NOW())
       ON DUPLICATE KEY UPDATE pay_status=VALUES(pay_status), pay_fail_msg=VALUES(pay_fail_msg),
         transaction_id=VALUES(transaction_id), channel_trade_no=VALUES(channel_trade_no),
         time_end=VALUES(time_end), raw=VALUES(raw), updated_at=NOW()`,
      [
        orderId, String(body.shop_id ?? '').slice(0, 32), String(body.sn ?? '').slice(0, 32),
        String(body.sn ?? '').slice(0, 32), money.toFixed(2), String(body.body ?? '').slice(0, 64),
        authCode.slice(-4), payStatus, failMsg.slice(0, 255),
        transactionId, channelTradeNo, now, channel, upstreamTradeNo,
        JSON.stringify(body).slice(0, 60000),
      ],
    );

    const row = await this.findOrder({ order_id: orderId });
    return this.reply(cfg, this.orderSnapshot(row));
  }

  /** 2-10 订单查询 */
  async query(body: any) {
    const cfg = await this.cfgSvc.get();
    const bad = this.precheck(cfg, body);
    if (bad) return this.reply(cfg, bad);

    const row = await this.findOrder({
      order_id: body.order_id,
      transaction_id: body.transaction_id,
      channel_trade_no: body.channel_trade_no,
    });
    if (!row) {
      return this.reply(cfg, { result_code: 'success', order_id: String(body.order_id ?? ''), pay_status: 'fail', pay_fail_msg: '订单不存在', time_end: fmtTime() });
    }
    // 支付中则去上游再确认一次（生产模式）
    if (row.pay_status === 'paying' && cfg.mode === 'production' && row.upstream_trade_no) {
      try {
        const res: any = await this.channels.get(row.upstream_channel || 'jucai').query(row.upstream_trade_no);
        const st = String(res?.status ?? '').toUpperCase();
        if (st === 'SUCCESS') {
          await this.db.execute(
            `UPDATE fusion_order SET pay_status='success', pay_fail_msg='', time_end=?, updated_at=NOW() WHERE order_id=?`,
            [fmtTime(), row.order_id],
          );
          row.pay_status = 'success';
        } else if (st === 'FAILED') {
          await this.db.execute(
            `UPDATE fusion_order SET pay_status='fail', pay_fail_msg='上游查询为失败', updated_at=NOW() WHERE order_id=?`,
            [row.order_id],
          );
          row.pay_status = 'fail';
        }
      } catch (e: any) {
        this.logger.warn(`查询上游失败 order=${row.order_id} ${e?.message}`);
      }
    }
    return this.reply(cfg, this.orderSnapshot(row));
  }

  /** 2-11 退款 */
  async refund(body: any) {
    const cfg = await this.cfgSvc.get();
    const bad = this.precheck(cfg, body);
    if (bad) return this.reply(cfg, bad);

    const refundNo = String(body.refund_order_id ?? '').trim();
    const orderId = String(body.order_id ?? '').trim();
    const money = this.money(body.money);
    if (!refundNo) return this.reply(cfg, { error_msg: 'refund_order_id 不能为空', order_id: orderId });
    if (!orderId) return this.reply(cfg, { error_msg: 'order_id 不能为空' });
    if (!money.gt(0)) return this.reply(cfg, { error_msg: '退款金额必须大于 0', order_id: orderId });

    const order = await this.findOrder({ order_id: orderId });
    if (!order) return this.reply(cfg, { order_id: orderId, refund_order_id: refundNo, refund_status: 'fail', refund_fail_msg: '原订单不存在' });
    if (order.pay_status !== 'success') {
      return this.reply(cfg, { order_id: orderId, refund_order_id: refundNo, refund_status: 'fail', refund_fail_msg: '原订单未支付成功，不能退款' });
    }

    // 幂等：同一退款单号回放
    const exist = await this.findRefund(refundNo);
    if (exist) return this.reply(cfg, this.refundSnapshot(exist));

    const used = await this.db.one<any>(
      `SELECT COALESCE(SUM(money),0) AS s FROM fusion_refund WHERE order_id=? AND refund_status IN ('success','refunding')`,
      [orderId],
    );
    const remain = new Decimal(order.money).sub(new Decimal(used?.s ?? 0));
    if (money.gt(remain)) {
      return this.reply(cfg, {
        order_id: orderId, refund_order_id: refundNo, refund_status: 'fail',
        refund_fail_msg: `退款金额超过可退余额（可退 ¥${remain.toFixed(2)}）`,
      });
    }

    let refundStatus = 'fail';
    let failMsg = '';
    let refundTxnId: string | null = null;
    let refundTime: string | null = null;

    if (cfg.mode !== 'production') {
      refundStatus = 'success';
      refundTxnId = `DEMOR${refundNo}`;
      refundTime = fmtTime();
    } else {
      try {
        const ch = this.channels.get(order.upstream_channel || 'jucai');
        const res: any = await ch.refund(order.upstream_trade_no || order.order_id, refundNo, money.toFixed(2));
        const st = String(res?.status ?? '').toUpperCase();
        if (st === 'SUCCESS') {
          refundStatus = 'success';
          refundTxnId = String(res?.channelRefundNo ?? refundNo);
          refundTime = fmtTime();
        } else if (st === 'PROCESSING') {
          refundStatus = 'refunding';
          refundTxnId = String(res?.channelRefundNo ?? '');
        } else {
          failMsg = String(res?.message ?? '上游退款失败');
        }
      } catch (e: any) {
        failMsg = `上游退款异常：${e?.message ?? e}`;
        this.logger.error(`退款失败 refund=${refundNo} ${failMsg}`);
      }
    }

    await this.db.execute(
      `INSERT INTO fusion_refund
        (refund_order_id, order_id, money, refund_status, refund_fail_msg, refund_transaction_id, refund_time, raw, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,NOW(),NOW())
       ON DUPLICATE KEY UPDATE refund_status=VALUES(refund_status), refund_fail_msg=VALUES(refund_fail_msg),
         refund_transaction_id=VALUES(refund_transaction_id), refund_time=VALUES(refund_time), updated_at=NOW()`,
      [refundNo, orderId, money.toFixed(2), refundStatus, failMsg.slice(0, 255), refundTxnId, refundTime, JSON.stringify(body).slice(0, 60000)],
    );

    const row = await this.findRefund(refundNo);
    return this.reply(cfg, this.refundSnapshot(row));
  }

  /** 2-12 退款查询 */
  async refundQuery(body: any) {
    const cfg = await this.cfgSvc.get();
    const bad = this.precheck(cfg, body);
    if (bad) return this.reply(cfg, bad);

    const refundNo = String(body.refund_order_id ?? '').trim();
    if (!refundNo) return this.reply(cfg, { error_msg: 'refund_order_id 不能为空' });
    const row = await this.findRefund(refundNo);
    if (!row) {
      return this.reply(cfg, { result_code: 'success', refund_order_id: refundNo, refund_status: 'fail', refund_fail_msg: '退款单不存在', refund_time: fmtTime() });
    }
    if (row.refund_status === 'refunding' && cfg.mode === 'production') {
      try {
        const order = await this.findOrder({ order_id: row.order_id });
        const res: any = await this.channels.get(order?.upstream_channel || 'jucai').queryRefund(refundNo);
        const st = String(res?.status ?? '').toUpperCase();
        if (st === 'SUCCESS' || st === 'PROCESSING' || st === 'FAILED') {
          const next = st === 'SUCCESS' ? 'success' : st === 'PROCESSING' ? 'refunding' : 'fail';
          await this.db.execute(
            `UPDATE fusion_refund SET refund_status=?, refund_transaction_id=COALESCE(?, refund_transaction_id), refund_time=?, updated_at=NOW() WHERE refund_order_id=?`,
            [next, res?.channelRefundNo ?? null, next === 'success' ? fmtTime() : null, refundNo],
          );
          const fresh = await this.findRefund(refundNo);
          return this.reply(cfg, this.refundSnapshot(fresh));
        }
      } catch (e: any) {
        this.logger.warn(`查询上游退款失败 refund=${refundNo} ${e?.message}`);
      }
    }
    return this.reply(cfg, this.refundSnapshot(row));
  }

  /** 2-13 授权结果回调（平台 → 我们） */
  async authCallback(body: any) {
    const cfg = await this.cfgSvc.get();
    if (!this.verify(cfg, body)) {
      this.logger.warn(`授权回调验签失败 shop_id=${body?.shop_id}`);
      return { result_code: 'fail', error_msg: '验签失败' };
    }
    this.logger.log(`授权回调 shop_id=${body?.shop_id} state=${body?.shop_state} ${body?.error_msg ?? ''}`);
    // 授权结果只做记录：真正的绑定参数仍在后台「融合POS」页填，避免一处回调改全线配置
    await this.db
      .execute(
        `INSERT INTO fusion_event (type, payload, created_at) VALUES ('auth_callback', ?, NOW())`,
        [JSON.stringify(body).slice(0, 60000)],
      )
      .catch(() => undefined);
    return { result_code: 'success', error_msg: '接收成功' };
  }

  // ============ 平台提供的接口（我们 → 平台，后台用） ============

  async provision(body: any) {
    const cfg = await this.cfgSvc.get();
    this.assertReady(cfg);
    const payload = {
      program_id: cfg.program_id,
      agent_id: cfg.agent_id,
      shop_name: String(body.shop_name ?? ''),
      phone: String(body.phone ?? ''),
      keeper: String(body.keeper ?? ''),
      province: String(body.province ?? ''),
      city: String(body.city ?? ''),
      city_code: String(body.city_code ?? ''),
      channel: String(body.channel ?? 'owner_self'),
    };
    return this.callPlatform(cfg, '/api/initFusionPosDeviceMerchant.do', payload);
  }

  async authorize(body: any) {
    const cfg = await this.cfgSvc.get();
    this.assertReady(cfg);
    const payload: any = { program_id: cfg.program_id, shop_id: String(body.shop_id ?? '') };
    if (body.phone) payload.phone = String(body.phone);
    if (body.callback_url) payload.callback_url = String(body.callback_url);
    return this.callPlatform(cfg, '/api/shopBindApp.do', payload);
  }

  async bindState(shopId: string) {
    const cfg = await this.cfgSvc.get();
    this.assertReady(cfg);
    return this.callPlatform(cfg, '/api/queryShopBindState.do', { program_id: cfg.program_id, shop_id: String(shopId ?? '') });
  }

  async deviceCreate(body: any) {
    const cfg = await this.cfgSvc.get();
    this.assertReady(cfg);
    const payload: any = { program_id: cfg.program_id, brand_id: cfg.brand_id || 'FusionPOS' };
    for (const k of ['shop_id', 'device_name', 'short_key']) {
      if (body[k]) payload[k] = String(body[k]);
    }
    return this.callPlatform(cfg, '/api/initFusionPosDeviceBind.do', payload);
  }

  async deviceQuery(shopId: string, shortKey: string) {
    const cfg = await this.cfgSvc.get();
    this.assertReady(cfg);
    return this.callPlatform(cfg, '/api/FusionPosDeviceQuery.do', { program_id: cfg.program_id, shop_id: String(shopId ?? ''), short_key: String(shortKey ?? '') });
  }

  async deviceUnbind(body: any) {
    const cfg = await this.cfgSvc.get();
    this.assertReady(cfg);
    return this.callPlatform(cfg, '/api/FusionPosDeviceUnbind.do', {
      program_id: cfg.program_id, shop_id: String(body.shop_id ?? ''), short_key: String(body.short_key ?? ''), reason: String(body.reason ?? '重置'),
    });
  }

  async deviceDelete(body: any) {
    const cfg = await this.cfgSvc.get();
    this.assertReady(cfg);
    return this.callPlatform(cfg, '/api/FusionPosDeviceDelete.do', {
      program_id: cfg.program_id, shop_id: String(body.shop_id ?? ''), short_key: String(body.short_key ?? ''), reason: String(body.reason ?? '重置'),
    });
  }

  async deviceUpdate(body: any) {
    const cfg = await this.cfgSvc.get();
    this.assertReady(cfg);
    return this.callPlatform(cfg, '/api/FusionPosDeviceUpdate.do', {
      program_id: cfg.program_id, shop_id: String(body.shop_id ?? ''), short_key: String(body.short_key ?? ''),
    });
  }

  /** 本机台账：平台订单 / 退款 */
  async listOrders(q: any) {
    const page = Math.max(1, Number(q?.page ?? 1));
    const size = Math.min(200, Math.max(1, Number(q?.size ?? 20)));
    const where: string[] = ['1=1'];
    const args: any[] = [];
    if (q?.keyword) {
      where.push('(order_id LIKE ? OR shop_id LIKE ? OR transaction_id LIKE ?)');
      args.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`);
    }
    if (q?.status) { where.push('pay_status=?'); args.push(String(q.status)); }
    const w = where.join(' AND ');
    const total = await this.db.one<any>(`SELECT COUNT(*) AS n FROM fusion_order WHERE ${w}`, args);
    const rows = await this.db.query<any[]>(
      `SELECT order_id, shop_id, money, pay_status, pay_fail_msg, transaction_id, channel_trade_no, time_end, created_at
         FROM fusion_order WHERE ${w} ORDER BY id DESC LIMIT ?,?`,
      [...args, (page - 1) * size, size],
    );
    const sum = await this.db.one<any>(
      `SELECT COALESCE(SUM(CASE WHEN pay_status='success' THEN money ELSE 0 END),0) AS paid,
              COALESCE(SUM(CASE WHEN pay_status='paying' THEN money ELSE 0 END),0) AS paying
         FROM fusion_order WHERE ${w}`,
      args,
    );
    return { list: rows, total: Number(total?.n ?? 0), page, size, paid: sum?.paid ?? '0', paying: sum?.paying ?? '0' };
  }

  async listRefunds(q: any) {
    const page = Math.max(1, Number(q?.page ?? 1));
    const size = Math.min(200, Math.max(1, Number(q?.size ?? 20)));
    const total = await this.db.one<any>('SELECT COUNT(*) AS n FROM fusion_refund');
    const rows = await this.db.query<any[]>(
      `SELECT refund_order_id, order_id, money, refund_status, refund_fail_msg, refund_transaction_id, refund_time, created_at
         FROM fusion_refund ORDER BY id DESC LIMIT ?,?`,
      [(page - 1) * size, size],
    );
    return { list: rows, total: Number(total?.n ?? 0), page, size };
  }

  /** 本机自检：不调平台，验证密钥与签名链路是否配置正确 */
  async selfCheck() {
    const cfg = await this.cfgSvc.get();
    if (!cfg.app_secret) return { ok: false, message: '还没填应用密钥' };
    const probe = { program_id: cfg.program_id, shop_id: '0', t: String(Date.now()) };
    const s = signOf(probe, cfg.app_secret);
    const ok = verifySign({ ...probe, sign: s }, cfg.app_secret);
    return {
      ok,
      message: ok ? '加签/验签自检通过' : '加签与验签结果不一致',
      enabled: Number(cfg.enabled) === 1,
      mode: cfg.mode,
      pay_channel: cfg.pay_channel,
      program_id: cfg.program_id || '(未填)',
      api_base: cfg.api_base,
      endpoints: {
        order: '/api/fusion/order',
        query: '/api/fusion/query',
        refund: '/api/fusion/refund',
        refundquery: '/api/fusion/refundquery',
        authCallback: '/api/fusion/auth-callback',
      },
    };
  }

  // ============ 内部工具 ============

  private assertReady(cfg: any) {
    if (!cfg.program_id || !cfg.app_secret) {
      throw new BizException(Code.PARAM_ERROR, '还没配 program_id / 应用密钥，找客户经理拿到后填在「融合POS」页');
    }
  }

  private async callPlatform(cfg: any, path: string, payload: any) {
    const body = signed(payload, cfg.app_secret);
    const res = await this.http.postJson(`${cfg.api_base}${path}`, body);
    // 平台返回也带 sign：验不过只提示，不阻断（字段扩展时也不至于整条链路瘫掉）
    if (res && res.sign && !verifySign(res, cfg.app_secret)) {
      this.logger.warn(`平台返回验签不通过 ${path}`);
      (res as any).__signWarning = true;
    }
    return res;
  }

  /** 公共前置：开关 / 密钥 / 验签 */
  private precheck(cfg: any, body: any): Record<string, any> | null {
    if (Number(cfg.enabled) !== 1) return { error_msg: '融合POS接口未启用（后台「融合POS」页打开开关后生效）' };
    if (!cfg.app_secret) return { error_msg: '服务端未配置应用密钥' };
    if (!this.verify(cfg, body)) return { error_msg: '验签失败', order_id: String(body?.order_id ?? '') };
    return null;
  }

  private verify(cfg: any, body: any) { return verifySign(body || {}, cfg.app_secret); }

  private money(v: any) { return new Decimal(Number(v ?? 0) || 0); }

  private async findOrder(by: { order_id?: any; transaction_id?: any; channel_trade_no?: any }) {
    const parts: string[] = [];
    const args: any[] = [];
    if (by.order_id) { parts.push('order_id=?'); args.push(String(by.order_id)); }
    if (by.transaction_id) { parts.push('transaction_id=?'); args.push(String(by.transaction_id)); }
    if (by.channel_trade_no) { parts.push('channel_trade_no=?'); args.push(String(by.channel_trade_no)); }
    if (!parts.length) return null;
    return this.db.one<any>(`SELECT * FROM fusion_order WHERE ${parts.join(' OR ')} ORDER BY id DESC LIMIT 1`, args);
  }

  private async findRefund(refundNo: string) {
    return this.db.one<any>('SELECT * FROM fusion_refund WHERE refund_order_id=? LIMIT 1', [refundNo]);
  }

  private orderSnapshot(row: any): Record<string, any> {
    if (!row) return { pay_status: 'fail', pay_fail_msg: '订单不存在' };
    return {
      result_code: 'success',
      error_msg: '',
      order_id: row.order_id,
      pay_status: row.pay_status,
      pay_fail_msg: row.pay_fail_msg || '',
      transaction_id: row.transaction_id || '',
      channel_trade_no: row.channel_trade_no || '',
      pay_money: Number(row.money || 0),
      time_end: row.time_end || fmtTime(),
    };
  }

  private refundSnapshot(row: any): Record<string, any> {
    if (!row) return { refund_status: 'fail', refund_fail_msg: '退款单不存在' };
    return {
      result_code: 'success',
      error_msg: '',
      order_id: row.order_id,
      refund_order_id: row.refund_order_id,
      refund_status: row.refund_status,
      refund_fail_msg: row.refund_fail_msg || '',
      refund_transaction_id: row.refund_transaction_id || '',
      refund_time: row.refund_time || fmtTime(),
    };
  }

  /** 统一出口：补 result_code/error_msg 并加签 */
  private reply(cfg: any, payload: Record<string, any>) {
    const body: Record<string, any> = { ...payload };
    if (body.error_msg === undefined) body.error_msg = '';
    if (body.result_code === undefined) body.result_code = body.error_msg ? 'fail' : 'success';
    return signed(body, cfg.app_secret || '');
  }
}
