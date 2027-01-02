import { Injectable, Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import { PaymentChannel, RefundResult } from '../channel.interface';
import { HttpJsonClient } from '../http.client';
import { OrganizationService, parseChannelConfig } from '../../organization/organization.service';
import { classifyChannelState } from '../../../common/channel';

/**
 * 萤火虫 / 聪明付款通道，按《巨彩/萤火虫支付对接手册》实现：
 * - 金额单位元（两位小数），多数 GET，条码支付 POST form
 * - 签名：仅接口指定字段，字典序 k=v&...&key=秘钥，MD5 大写
 * - 条码成功：return_code=SUCCESS 且 pay_status=SUCCESS；支付中 pay_status=PAYING
 * - 查询成功：result_code=SUCCESS 且 status=1；退款成功 status=success
 * - 退款字段 orderid 为小写 i（历史遗留）
 * - 业务失败不带 code 键，不能当网络错误
 */
@Injectable()
export class CongmingChannel implements PaymentChannel {
  private http = new HttpJsonClient();
  private readonly logger = new Logger('CongmingChannel');
  /** 回调地址缺失只提醒一次，别每笔单都刷一条日志 */
  private warnedNoNotify = false;

  constructor(private org: OrganizationService) {}

  channelCode() { return 'congmingpay'; }

  /**
   * 取回调地址（1.36.3）：以前 cfg.notify_url || '' 直接吞掉空值，配漏了没声音，
   * 通道回调打不回来只能靠主动查单补记。空值时打一条 WARN，付款不拦（查单兜底还在）。
   */
  private notifyUrlOf(cfg: any): string {
    const url = String(cfg?.notify_url || '').trim();
    if (!url && !this.warnedNoNotify) {
      this.warnedNoNotify = true;
      this.logger.warn('萤火虫没有配置回调地址（付款方式 萤火虫 → 回调地址），到账只能靠主动查单补记；建议在付款方式里补齐公网可达地址');
    }
    return url;
  }

  private async config(storeId = 0) {
    const { config } = await this.org.channelConfig('CONGMINGPAY', storeId);
    return config;
  }

  /** 指定签名字段 + key，MD5 大写 */
  private sign(fields: string[], params: any, secret: string): string {
    const pairs = fields
      .filter((k) => params[k] !== '' && params[k] != null && params[k] !== undefined)
      .sort((a, b) => a.localeCompare(b))
      .map((k) => `${k}=${params[k]}`);
    return crypto.createHash('md5').update(pairs.join('&') + `&key=${secret}`).digest('hex').toUpperCase();
  }

  private isDemo(cfg: any) {
    // sandbox 无独立域名且无内置商户号时按演示处理；正式需 shop_id + key
    return cfg.mode === 'demo' || (cfg.env === 'sandbox' && !cfg.shop_id);
  }

  async createPayment(orderNo: string, amount: string, storeId: number, opts: any = {}) {
    const cfg = await this.config(storeId);
    if (this.isDemo(cfg)) {
      return {
        channel: 'congmingpay', mode: 'demo', orderNo, amount, status: 'SUCCESS',
        tradeNo: 'DEMO-CM-' + orderNo, message: '演示模式：聪明付扫码支付成功',
      };
    }
    const money = Number(amount).toFixed(2);
    // 显式 Record：这个参数对象要追加 sign 字段，字面量会被推断成固定形状、不允许再加键
    const base: Record<string, any> = {
      authCode: opts.authCode || '', money, orderId: orderNo, shopId: cfg.shop_id,
      orderType: opts.orderType || '', goodsMsg: opts.subject || ('订单' + orderNo),
      cashier: opts.cashier || 'cashier', device: cfg.device || '100101',
    };
    base['sign'] = this.sign(['authCode', 'money', 'orderId', 'shopId'], base, cfg.key || cfg.secret || '');
    const res = await this.http.postForm(`${cfg.api_url}/pay/micropay.do`, base);
    if (String(res.return_code).toUpperCase() === 'SUCCESS' && String(res.pay_status).toUpperCase() === 'SUCCESS') {
      return { channel: 'congmingpay', status: 'SUCCESS', tradeNo: res.transaction_id || res.orderId || orderNo, raw: res };
    }
    if (String(res.pay_status).toUpperCase() === 'PAYING') {
      return { channel: 'congmingpay', status: 'PAYING', tradeNo: orderNo, raw: res, message: this.msg(res) };
    }
    return { channel: 'congmingpay', status: 'FAILED', tradeNo: orderNo, raw: res, message: this.msg(res) };
  }

  /** C扫B 预支付二维码 */
  async createQr(orderNo: string, amount: string, storeId = 0, opts: any = {}) {
    const cfg = await this.config(storeId);
    if (this.isDemo(cfg)) {
      return { channel: 'congmingpay', mode: 'demo', status: 'SUCCESS', qrCode: `demo://congmingpay/${orderNo}`, tradeNo: 'DEMO-CM-' + orderNo };
    }
    // 同上：预支付参数后要追加 sign
    const base: Record<string, any> = {
      money: Number(amount).toFixed(2), orderId: orderNo, shopId: cfg.shop_id,
      type: opts.type || 'weixin', ver: opts.ver || '2.1', redirectUrl: this.notifyUrlOf(cfg),
      device: cfg.device || '100101',
    };
    base['sign'] = this.sign(['money', 'orderId', 'shopId'], base, cfg.key || cfg.secret || '');
    const res = await this.http.get(`${cfg.api_url}/pay/prepay.do`, base);
    const ok = String(res.result_code).toUpperCase() === 'SUCCESS' && !!res.code_url;
    return {
      channel: 'congmingpay', status: ok ? 'SUCCESS' : 'FAILED',
      qrCode: res.code_url || '', tradeNo: orderNo, raw: res, message: ok ? '' : this.msg(res),
    };
  }

  async query(tradeNo: string) {
    const cfg = await this.config();
    if (this.isDemo(cfg)) return { status: 'SUCCESS', tradeNo };
    const base: Record<string, any> = { shopId: cfg.shop_id, orderId: tradeNo };
    base['sign'] = this.sign(['shopId'], base, cfg.key || cfg.secret || '');
    const res = await this.http.get(`${cfg.api_url}/pay/query.do`, base);
    if (String(res.result_code).toUpperCase() === 'SUCCESS' && Number(res.status) === 1) return { status: 'SUCCESS', amount: res.money };
    if (Number(res.status) === 2) return { status: 'PAYING', message: '支付中' };
    // 顾客取消 / 订单关闭 / 查无此单：交给语义归一区分，别一律报「支付失败」（1.35.1）
    const semantic = classifyChannelState({ status: res.status, returnMsg: this.msg(res) });
    if (semantic === 'CANCELLED') return { status: 'CANCELLED', message: this.msg(res) };
    if (semantic === 'NOTFOUND') return { status: 'NOTFOUND', message: this.msg(res) };
    return { status: 'FAILED', message: this.msg(res) };
  }

  async refund(tradeNo: string, refundNo: string, amount: string, storeId = 0): Promise<RefundResult> {
    const cfg = await this.config(storeId);
    if (this.isDemo(cfg)) return { status: 'SUCCESS', channelRefundNo: 'DEMO-CM-R-' + refundNo, message: '演示模式退款成功' };
    const base: any = {
      shopId: cfg.shop_id, orderid: tradeNo, refund_order_id: refundNo,
    };
    if (amount) base.money = Number(amount).toFixed(2); // 不传表示全额退
    base['sign'] = this.sign(['money', 'orderid', 'shopId'], base, cfg.key || cfg.secret || '');
    const res = await this.http.get(`${cfg.api_url}/pay/refund.do`, base);
    const st = String(res.status || '').toLowerCase();
    if (st === 'success') return { status: 'SUCCESS', channelRefundNo: refundNo };
    if (st === 'processing') return { status: 'PROCESSING', message: '退款处理中' };
    return { status: 'FAILED', message: this.msg(res) };
  }

  async queryRefund(refundNo: string, storeId = 0): Promise<RefundResult> {
    const cfg = await this.config(storeId);
    if (this.isDemo(cfg)) return { status: 'SUCCESS', channelRefundNo: refundNo };
    const base: any = { shopId: cfg.shop_id, refund_order_id: refundNo };
    base['sign'] = this.sign(Object.keys(base), base, cfg.key || cfg.secret || '');
    const res = await this.http.get(`${cfg.api_url}/pay/queryrefundorder.do`, base);
    const st = String(res.status || '').toLowerCase();
    if (st === 'success') return { status: 'SUCCESS', channelRefundNo: refundNo };
    if (st === 'processing') return { status: 'PROCESSING', message: '退款处理中' };
    return { status: 'FAILED', message: this.msg(res) };
  }

  verifyNotify(params: Record<string, string>, sign?: string): boolean {
    const secret = (params as any).__secret || '';
    const s = sign || params.sign;
    if (!s) return false;
    return this.sign(['money', 'orderId', 'result_code', 'shopId'], params, secret) === String(s).toUpperCase();
  }

  private msg(res: any): string {
    return String(res?.pay_msg || res?.error_msg || res?.result_msg || res?.return_msg || res?.msg || '支付失败');
  }
}
