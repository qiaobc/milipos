import { Injectable, Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import { PaymentChannel, RefundResult } from '../channel.interface';
import { HttpJsonClient } from '../http.client';
import { OrganizationService, parseChannelConfig } from '../../organization/organization.service';
import { classifyChannelState } from '../../../common/channel';

/**
 * 巨彩支付（山东巨彩金融）通道，按《巨彩/萤火虫支付对接手册》实现：
 * - 金额单位分（整数），HTTPS POST JSON
 * - 签名：全部非空字段（除 sign）按字段名排序 k=v&...&key=secret，MD5 小写
 * - 成功：code=200 且 data.returnCode=000000；查询另需 transStat=SUCCESS
 * - 支付中白名单含 030010 + 文案兜底（踩坑 §6.1）
 * - 查询必须带 termId/businessSource 参与签名
 */
@Injectable()
export class JucaiChannel implements PaymentChannel {
  private http = new HttpJsonClient();
  private readonly logger = new Logger('JucaiChannel');
  /** 回调地址缺失只提醒一次，别每笔单都刷一条日志 */
  private warnedNoNotify = false;

  constructor(private org: OrganizationService) {}

  channelCode() { return 'jucai'; }

  /**
   * 取回调地址（1.36.3）：以前这里是 cfg.notify_url || '' 直接吞掉，
   * 配漏了也不吭声——结果通道回调打不回来，只能靠后台主动查单补记到账。
   * 现在空值时打一条 WARN 指路，付款照常进行（查单兜底还在，不因为缺回调就拦单）。
   */
  private notifyUrlOf(cfg: any): string {
    const url = String(cfg?.notify_url || '').trim();
    if (!url && !this.warnedNoNotify) {
      this.warnedNoNotify = true;
      this.logger.warn('巨彩付没有配置回调地址（付款方式 巨彩付 → 回调地址），到账只能靠主动查单补记；建议在付款方式里补齐公网可达地址');
    }
    return url;
  }

  private async config(storeId = 0) {
    const { config } = await this.org.channelConfig('JUCAI', storeId);
    return config;
  }

  /** 字典序拼接 + key，MD5 小写 */
  private sign(params: any, secret: string): string {
    const pairs = Object.keys(params)
      .filter((k) => k !== 'sign' && params[k] !== '' && params[k] != null && params[k] !== undefined)
      .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
      .map((k) => `${k}=${params[k]}`);
    return crypto.createHash('md5').update(pairs.join('&') + `&key=${secret}`).digest('hex').toLowerCase();
  }

  private signed(body: any, cfg: any) {
    const payload = { ...body };
    payload.sign = this.sign(payload, cfg.secret || '');
    return payload;
  }

  private isDemo(cfg: any) { return cfg.mode !== 'production'; }

  async createPayment(orderNo: string, amount: string, storeId: number, opts: any = {}) {
    const cfg = await this.config(storeId);
    // 演示模式：模拟扫码支付成功，返回可确认的流水号
    if (this.isDemo(cfg)) {
      return {
        channel: 'jucai', mode: 'demo', orderNo, amount,
        status: 'SUCCESS', tradeNo: 'DEMO-JC-' + orderNo,
        message: '演示模式：巨彩付扫码支付成功',
      };
    }
    const fen = Math.round(Number(amount) * 100);
    const subject = opts.subject || ('订单' + orderNo);
    const body = this.signed({
      version: '1.0',
      mchNo: cfg.mch_no, appId: cfg.app_id, termId: cfg.term_id || '88888888',
      businessSource: cfg.business_source || 'A007',
      mchOrderNo: orderNo, amount: fen, authCode: opts.authCode || '',
      subject, body: subject, scene: '1',
      wayCode: opts.wayCode || '', clientIp: opts.clientIp || '127.0.0.1',
    }, cfg);
    const url = `${cfg.api_url}/pay/api/1.0/b2cUnifiedOrder`;
    const res = await this.http.postJson(url, body);
    if (Number(res.code) === 200 && res.data?.returnCode === '000000') {
      // wayCode 是通道识别的真实钱包（WECHAT/ALIPAY/UNIONPAY），付款码是谁家的由它说了算，
      // 比收银台按付款码前缀猜的准；带回去让调用方落库与显示 logo（1.35.0）
      return {
        channel: 'jucai', status: 'SUCCESS', tradeNo: res.data.tradeNo || res.data.mchOrderNo || orderNo,
        wayCode: String(res.data?.wayCode || ''), raw: res,
      };
    }
    if (this.isPaying(res)) {
      return {
        channel: 'jucai', status: 'PAYING', tradeNo: res.data?.tradeNo || orderNo,
        wayCode: String(res.data?.wayCode || ''), raw: res, message: this.msg(res),
      };
    }
    return { channel: 'jucai', status: 'FAILED', tradeNo: orderNo, raw: res, message: this.msg(res) };
  }

  /** C扫B 二维码 */
  async createQr(orderNo: string, amount: string, storeId = 0, opts: any = {}) {
    const cfg = await this.config(storeId);
    if (this.isDemo(cfg)) {
      return { channel: 'jucai', mode: 'demo', status: 'SUCCESS', qrCode: `demo://jucai/${orderNo}`, tradeNo: 'DEMO-JC-' + orderNo };
    }
    const fen = Math.round(Number(amount) * 100);
    const subject = opts.subject || ('订单' + orderNo);
    // 网关必填：version / body / wayCode（WECHAT|ALIPAY|UNIONPAY）/ clientIp / notifyUrl
    const body = this.signed({
      version: '1.0',
      mchNo: cfg.mch_no, appId: cfg.app_id, termId: cfg.term_id || '88888888',
      businessSource: cfg.business_source || 'A007', mchOrderNo: orderNo,
      amount: fen, subject, body: subject,
      wayCode: opts.wayCode || 'WECHAT',
      clientIp: opts.clientIp || '127.0.0.1',
      notifyUrl: this.notifyUrlOf(cfg),
    }, cfg);
    const res = await this.http.postJson(`${cfg.api_url}/pay/api/1.0/c2bUnifiedOrder`, body);
    const ok = Number(res.code) === 200 && res.data?.returnCode === '000000';
    return {
      channel: 'jucai', status: ok ? 'SUCCESS' : 'FAILED',
      qrCode: res.data?.qrCode || res.data?.codeUrl || '',
      tradeNo: res.data?.mchOrderNo || orderNo, raw: res,
      message: ok ? '' : this.msg(res),
    };
  }

  async query(tradeNo: string) {
    const cfg = await this.config();
    if (this.isDemo(cfg)) return { status: 'SUCCESS', amount: undefined, tradeNo };
    // 关键：queryOrder 必须带 termId/businessSource（踩坑 §6.1）
    const body = this.signed({
      mchNo: cfg.mch_no, appId: cfg.app_id, termId: cfg.term_id || '88888888',
      businessSource: cfg.business_source || 'A007', mchOrderNo: tradeNo,
    }, cfg);
    const res = await this.http.postJson(`${cfg.api_url}/pay/api/1.0/queryOrder`, body);
    const d = res.data || {};
    if (Number(res.code) === 200 && d.returnCode === '000000' && d.transStat === 'SUCCESS') {
      // wayCode：通道认出来的钱包（WECHAT/ALIPAY/UNIONPAY）。收银台轮询到它就能把图标纠正过来（1.35.0）
      return {
        status: 'SUCCESS', amount: d.amount ? String(Number(d.amount) / 100) : undefined,
        wayCode: String(d.wayCode || ''),
      };
    }
    if (d.transStat === 'REFUND') return { status: 'REFUNDED', message: '订单已退款', wayCode: String(d.wayCode || '') };
    if (this.isPaying(res)) return { status: 'PAYING', message: this.msg(res), wayCode: String(d.wayCode || '') };
    // 顾客在手机上点「取消支付」后，通道会把订单关掉（transStat / returnCode / 文案三者不一定谁先到），
    // 这里统一过一遍语义归一：能认成「已关闭」的就报 CANCELLED，收银台立刻停等并提示，
    // 不再笼统报「支付失败」让收银员以为是系统卡住（1.35.1）
    const semantic = classifyChannelState({
      transStat: d.transStat, returnCode: d.returnCode ?? res.code,
      returnMsg: d.returnMsg || this.msg(res),
    });
    const channelStatus = String(d.transStat || d.returnCode || '');
    if (semantic === 'CANCELLED') {
      return { status: 'CANCELLED', channelStatus, message: this.msg(res) || '订单已关闭' };
    }
    if (semantic === 'NOTFOUND') {
      return { status: 'NOTFOUND', channelStatus, message: this.msg(res) || '通道查不到这笔支付记录' };
    }
    return { status: 'FAILED', channelStatus, message: this.msg(res) };
  }

  async refund(tradeNo: string, refundNo: string, amount: string, storeId = 0): Promise<RefundResult> {
    const cfg = await this.config(storeId);
    if (this.isDemo(cfg)) return { status: 'SUCCESS', channelRefundNo: 'DEMO-JC-R-' + refundNo, message: '演示模式退款成功' };
    // 退款前先查原单：巨彩退款必须带原单真实 wayCode，且要原单总额（amount 字段是原单总额，不是退款额）
    let wayCode = '';
    let origCents = Math.round(Number(amount) * 100);
    try {
      const qs = this.signed({
        mchNo: cfg.mch_no, appId: cfg.app_id, termId: cfg.term_id || '88888888',
        businessSource: cfg.business_source || 'A007', mchOrderNo: tradeNo,
      }, cfg);
      const q = await this.http.postJson(`${cfg.api_url}/pay/api/1.0/queryOrder`, qs);
      const d: any = q?.data || {};
      if (d.wayCode) wayCode = String(d.wayCode);
      if (d.amount) origCents = Number(d.amount);
    } catch { /* 查不到就按传入金额退，由网关兜底报错 */ }
    // 【字段口径·实测】巨彩 refund 与直觉相反：mchOrderNo=本次退款单号，refundOrderNo=原交易单号
    const body = this.signed({
      version: '1.0',
      mchNo: cfg.mch_no, appId: cfg.app_id, termId: cfg.term_id || '88888888',
      mchOrderNo: refundNo, refundOrderNo: tradeNo,
      amount: origCents, refundAmt: Math.round(Number(amount) * 100),
      businessSource: cfg.business_source || 'A007',
      ...(wayCode ? { wayCode } : {}),
    }, cfg);
    const res = await this.http.postJson(`${cfg.api_url}/pay/api/1.0/refund`, body);
    if (Number(res.code) === 200 && res.data?.returnCode === '000000') {
      // 【口径·实测 2026-12-27】退款成功返回里的 refundOrderNo 是「原交易单号」，不是退款单号；
      // 本次退款的商户单号就是我们提交的 mchOrderNo（= refundNo）。channel_refund_no 必须记这个，
      // 否则后续 queryRefund 拿原单号去查永远查不到，退回「处理中」的单会卡死。
      return { status: 'SUCCESS', channelRefundNo: refundNo };
    }
    return { status: 'FAILED', message: this.msg(res) };
  }

  async queryRefund(refundNo: string, storeId = 0): Promise<RefundResult> {
    const cfg = await this.config(storeId);
    if (this.isDemo(cfg)) return { status: 'SUCCESS', channelRefundNo: refundNo };
    // 【字段口径·实测 2026-12-27】refundQuery 只认 mchOrderNo（=退款时提交的退款单号）。
    // 以前这里传 refundOrderNo，网关直接回 500「商户订单号不能为空」——等于退款查询从来没成功过。
    const body = this.signed({
      mchNo: cfg.mch_no, appId: cfg.app_id, termId: cfg.term_id || '88888888',
      businessSource: cfg.business_source || 'A007', mchOrderNo: refundNo,
    }, cfg);
    const res = await this.http.postJson(`${cfg.api_url}/pay/api/1.0/refundQuery`, body);
    const d: any = res.data || {};
    // 退款单查询成功时 transStat=SUCCESS（'REFUND' 是原单查询里「已退款」的标记，不是退款单状态，
    // 两种都认，避免巨彩换口径后又被判成失败）
    if (Number(res.code) === 200 && d.returnCode === '000000'
      && (d.transStat === 'SUCCESS' || d.transStat === 'REFUND')) {
      return { status: 'SUCCESS', channelRefundNo: refundNo };
    }
    // 「处理中 / 订单不存在」不能当失败：钱可能还在路上，交给上层按处理中处理，让人稍后重试
    if (/处理中|不存在|未找到|稍后再试/.test(this.msg(res))) {
      return { status: 'PROCESSING', message: this.msg(res) };
    }
    return { status: 'FAILED', message: this.msg(res) };
  }

  verifyNotify(params: Record<string, string>, sign?: string): boolean {
    const cfgRaw = (params as any).__config;
    const secret = cfgRaw?.secret || '';
    const s = sign || params.sign;
    if (!s) return false;
    // 内部注入的 __config 等辅助字段不参与签名，否则永远验不过
    const clean: any = {};
    Object.keys(params).forEach((k) => { if (!k.startsWith('__')) clean[k] = (params as any)[k]; });
    return this.sign(clean, secret) === String(s).toLowerCase();
  }

  private isPaying(res: any): boolean {
    const code = String(res?.data?.returnCode ?? res?.returnCode ?? '');
    if (['USERPAYING', '10000', 'PAYING', '030010'].includes(code)) return true;
    const text = String(res?.data?.returnMsg ?? res?.returnMsg ?? res?.message ?? '');
    return /等待用户支付|用户支付中|支付中|输入密码|确认中|处理中/.test(text);
  }

  private msg(res: any): string {
    return String(res?.data?.returnMsg || res?.returnMsg || res?.message || res?.msg || '支付失败');
  }

  private today(): string {
    const d = new Date();
    return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  }
}
