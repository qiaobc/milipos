import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import Decimal from 'decimal.js';
import { DbService } from '../../infra/db';
import { BizException, Code } from '../../common/result';
import {
  assertPwdStrength, checkPwd, ensureMemberAccount, hashPwd,
} from '../../common/member-account';
import { BALANCE_CHANGE, writeMemberBalance } from '../../common/member-balance';
import { ChannelFactory } from '../payment/channel.factory';
import { ymd, ymdhms, ymdParsed } from '../../common/datetime';

/** 每日签到积分（后续可挪到 sys_config，先按 5 分跑通） */
const SIGN_POINTS = 5;
/** 连续密码错误 5 次锁 10 分钟 */
const MAX_FAIL = 5;
const LOCK_MINUTES = 10;

// 1.37.0：日期口径统一走 common/datetime。
// 本文件原来的 p2 / dateStr / anyDate / fmt 四件小工具已删除：
//   anyDate → ymdParsed（DATE 列、'2026-12-28 00:00:00'、ISO 串都能吃）
//   fmt     → ymdhms（Date / 已格式化串都直接给 'YYYY-MM-DD HH:mm:ss'）
// 会员生日、券到期日、H5 券包「有效期至」原来靠这几件拼串，现在统一出口径。

/** 会员签到/券码相关的表都在下面这些 service 方法里，日期格式不要在这里再自己拼 */
const money2 = (v: any) => (v === null || v === undefined ? '0.00' : new Decimal(v).toDecimalPlaces(2).toFixed(2));

/**
 * 顾客端（H5 /c 会员中心）接口层：会员用手机号+密码登录，只能看自己的数据。
 * 负责：登录/改密、我的资料、签到、我的订单、积分明细、券包与券码、券商城兑换、
 *       特价券购买与订单状态。
 * 主要表：member / member_account(_log) / member_sign_log / coupon(_instance) / coupon_mall_order / sales_order。
 * 注意：所有方法都以「当前登录会员」为边界，不从入参取会员 id，避免越权查别人券包。
 */
@Injectable()
export class CustomerService {
  constructor(
    private db: DbService,
    private jwt: JwtService,
    private channels: ChannelFactory,
  ) {}

  // ==================== 登录 ====================

  async login(account: string, password: string) {
    const acc = String(account ?? '').trim();
    const pwd = String(password ?? '');
    if (!acc) throw new BizException(Code.PARAM_ERROR, '请输入会员号或手机号');
    if (!pwd) throw new BizException(Code.PARAM_ERROR, '请输入密码');

    const m = await this.db.one<any>(
      `SELECT m.*, s.name store_name, mc.name category_name
         FROM member m
         LEFT JOIN store s ON s.id=m.store_id
         LEFT JOIN member_category mc ON mc.id=m.member_category_id
        WHERE m.is_deleted=0 AND (m.member_no=? OR m.phone=? OR m.card_no=?)
        LIMIT 1`,
      [acc, acc, acc],
    );
    if (!m) throw new BizException(Code.LOGIN_ERROR, '会员号或手机号不存在，请到门店收银台开卡');
    if (Number(m.status) !== 1) throw new BizException(Code.LOGIN_ERROR, '会员卡已停用或挂失，请联系门店');

    // 老会员（1.6.5 之前建的）没有账号，登录时补一个初始密码，登录后照样强制改密
    await ensureMemberAccount(this.db, Number(m.id));
    const a = await this.db.one<any>('SELECT * FROM member_account WHERE member_id=?', [m.id]);
    if (!a) throw new BizException(Code.LOGIN_ERROR, '会员账号初始化失败，请稍后再试');

    if (a.locked_until && new Date(a.locked_until).getTime() > Date.now()) {
      const mins = Math.ceil((new Date(a.locked_until).getTime() - Date.now()) / 60000);
      throw new BizException(Code.LOGIN_ERROR, `密码错误次数过多，请 ${mins} 分钟后再试`);
    }
    if (!checkPwd(pwd, String(a.pwd_hash))) {
      const fail = Number(a.fail_count ?? 0) + 1;
      if (fail >= MAX_FAIL) {
        await this.db.execute(
          `UPDATE member_account SET fail_count=0, locked_until=DATE_ADD(NOW(), INTERVAL ${LOCK_MINUTES} MINUTE) WHERE member_id=?`,
          [m.id],
        );
        throw new BizException(Code.LOGIN_ERROR, `密码连续错误 ${MAX_FAIL} 次，账号锁定 ${LOCK_MINUTES} 分钟`);
      }
      await this.db.execute('UPDATE member_account SET fail_count=? WHERE member_id=?', [fail, m.id]);
      throw new BizException(Code.LOGIN_ERROR, `密码错误，还可以再试 ${MAX_FAIL - fail} 次`);
    }
    await this.db.execute(
      'UPDATE member_account SET fail_count=0, locked_until=NULL, last_login_at=NOW() WHERE member_id=?', [m.id],
    );

    const token = this.jwt.sign({ mid: Number(m.id), typ: 'm' }, { expiresIn: '30d' });
    return {
      token,
      mustChange: Number(a.must_change) === 1,
      member: this.brief(m),
    };
  }

  // ==================== 改密 ====================

  async changePassword(memberId: number, oldPwd: string, newPwd: string, confirm?: string) {
    const np = String(newPwd ?? '').trim();
    if (confirm !== undefined && np !== String(confirm ?? '')) {
      throw new BizException(Code.PARAM_ERROR, '两次输入的新密码不一致');
    }
    try {
      assertPwdStrength(np);
    } catch (e: any) {
      throw new BizException(Code.PARAM_ERROR, e.message || '新密码不符合要求');
    }
    const a = await this.db.one<any>('SELECT * FROM member_account WHERE member_id=?', [memberId]);
    if (!a) throw new BizException(Code.MEMBER_NOT_FOUND, '会员账号不存在');
    if (!checkPwd(String(oldPwd ?? ''), String(a.pwd_hash))) {
      throw new BizException(Code.PARAM_ERROR, '原密码不正确');
    }
    if (np === String(oldPwd ?? '')) throw new BizException(Code.PARAM_ERROR, '新密码不能和原密码相同');
    await this.db.execute(
      'UPDATE member_account SET pwd_hash=?, must_change=0, pwd_updated_at=NOW(), fail_count=0, locked_until=NULL WHERE member_id=?',
      [hashPwd(np), memberId],
    );
    return { changed: true };
  }

  // ==================== 会员中心 ====================

  async profile(memberId: number) {
    const m = await this.member(memberId);
    const coupon = await this.db.one<any>(
      `SELECT COUNT(*) c FROM coupon_instance
        WHERE member_id=? AND status=1 AND (expire_at IS NULL OR expire_at>NOW())`, [memberId],
    );
    const signedToday = !!(await this.db.one<any>(
      'SELECT id FROM member_sign_log WHERE member_id=? AND sign_date=?', [memberId, ymd(new Date())],
    ));
    const account = await this.db.one<any>('SELECT must_change FROM member_account WHERE member_id=?', [memberId]);
    return {
      ...this.brief(m),
      couponCount: Number(coupon?.c ?? 0),
      signedToday,
      signStreak: await this.streak(memberId, signedToday),
      signPoints: SIGN_POINTS,
      mustChange: Number(account?.must_change ?? 0) === 1,
      totalConsumption: money2(m.total_consumption),
      consumptionCount: Number(m.consumption_count ?? 0),
      totalRecharge: money2(m.total_recharge),
      birthday: ymdParsed(m.birthday) || null,
    };
  }

  // ==================== 签到 ====================

  async signIn(memberId: number) {
    const m = await this.member(memberId);
    const today = ymd(new Date());
    const exist = await this.db.one<any>(
      'SELECT id FROM member_sign_log WHERE member_id=? AND sign_date=?', [memberId, today],
    );
    if (exist) throw new BizException(Code.PARAM_ERROR, '今天已经签过了，明天再来');
    try {
      await this.db.transaction(async (tx) => {
        await tx.execute(
          'INSERT INTO member_sign_log (member_id, sign_date, points, created_at) VALUES (?,?,?,NOW())',
          [memberId, today, SIGN_POINTS],
        );
        await this.writePoints(tx, {
          memberId, storeId: Number(m.store_id) || 0, points: SIGN_POINTS,
          changeType: 5, relatedNo: `SIGN${today.replace(/-/g, '')}`, remark: '每日签到',
        });
      });
    } catch (e: any) {
      // 并发点两次：唯一键拦住，给一句人话，别把 SQL 错误抛给顾客
      if (String(e?.code).includes('ER_DUP_ENTRY') || String(e?.message).includes('Duplicate')) {
        throw new BizException(Code.PARAM_ERROR, '今天已经签过了，明天再来');
      }
      throw e;
    }
    const mp = await this.db.one<any>('SELECT points FROM member WHERE id=?', [memberId]);
    return {
      points: SIGN_POINTS, totalPoints: Number(mp?.points ?? 0), signStreak: await this.streak(memberId, true),
    };
  }

  /** 连续签到天数：今天签了从今天倒数，没签从上一天倒数 */
  private async streak(memberId: number, signedToday: boolean): Promise<number> {
    const rows = await this.db.query<any[]>(
      `SELECT sign_date FROM member_sign_log WHERE member_id=? ORDER BY sign_date DESC LIMIT 90`, [memberId],
    );
    if (!rows.length) return 0;
    const set = new Set(rows.map((r) => (r.sign_date instanceof Date ? ymd(r.sign_date) : String(r.sign_date).slice(0, 10))));
    const cur = new Date();
    if (!signedToday) cur.setDate(cur.getDate() - 1);
    let n = 0;
    for (let i = 0; i < 90; i += 1) {
      if (!set.has(ymd(cur))) break;
      n += 1;
      cur.setDate(cur.getDate() - 1);
    }
    return n;
  }

  // ==================== 消费记录 ====================

  async orders(memberId: number, page = 1, size = 10) {
    const pg = Math.max(1, Number(page) || 1);
    const sz = Math.min(50, Math.max(5, Number(size) || 10));
    const total = Number((await this.db.one<any>(
      'SELECT COUNT(*) c FROM sales_order WHERE member_id=?', [memberId],
    ))?.c ?? 0);
    const rows = await this.db.query<any[]>(
      `SELECT o.id, o.order_no, o.store_id, s.name store_name, o.total_qty, o.paid_amount,
              o.refunded_amount, o.payment_method, o.status, o.paid_at, o.created_at
         FROM sales_order o LEFT JOIN store s ON s.id=o.store_id
        WHERE o.member_id=?
        ORDER BY o.id DESC LIMIT ? OFFSET ?`,
      [memberId, sz, (pg - 1) * sz],
    );
    return {
      total, page: pg, size: sz,
      records: rows.map((r) => ({
        id: Number(r.id),
        orderNo: r.order_no,
        storeName: r.store_name || '',
        qty: Number(r.total_qty ?? 0),
        amount: money2(r.paid_amount),
        refunded: money2(r.refunded_amount),
        payment: this.payText(r.payment_method),
        status: Number(r.status ?? 1),
        statusText: Number(r.status ?? 1) === 1 ? '已完成' : (Number(r.refunded_amount ?? 0) > 0 ? '部分退货' : '已退货'),
        time: ymdhms(r.paid_at || r.created_at),
      })),
    };
  }

  async pointsLog(memberId: number, page = 1, size = 10) {
    const pg = Math.max(1, Number(page) || 1);
    const sz = Math.min(50, Math.max(5, Number(size) || 10));
    const total = Number((await this.db.one<any>(
      'SELECT COUNT(*) c FROM member_account_log WHERE member_id=? AND account_type=2', [memberId],
    ))?.c ?? 0);
    const rows = await this.db.query<any[]>(
      `SELECT id, change_type, points, points_after, related_no, remark, created_at
         FROM member_account_log WHERE member_id=? AND account_type=2
        ORDER BY id DESC LIMIT ? OFFSET ?`,
      [memberId, sz, (pg - 1) * sz],
    );
    return {
      total, page: pg, size: sz,
      records: rows.map((r) => ({
        id: Number(r.id),
        changeType: Number(r.change_type),
        changeTypeText: POINTS_TYPE_TEXT[Number(r.change_type)] ?? '调整',
        points: Number(r.points ?? 0),
        pointsAfter: r.points_after === null ? null : Number(r.points_after),
        relatedNo: r.related_no,
        remark: r.remark,
        time: ymdhms(r.created_at),
      })),
    };
  }

  // ==================== 我的券包 ====================

  async coupons(memberId: number, status = 1) {
    // 过期券先翻成「已过期」，否则券包里永远躺着过期券当可用券
    await this.db.execute(
      'UPDATE coupon_instance SET status=3 WHERE member_id=? AND status=1 AND expire_at IS NOT NULL AND expire_at<NOW()',
      [memberId],
    );
    const st = [1, 2, 3].includes(Number(status)) ? Number(status) : 1;
    const rows = await this.db.query<any[]>(
      `SELECT i.id, i.code, i.status, i.expire_at, i.used_at, i.order_no,
              c.name, c.coupon_type, c.threshold_amount, c.face_value,
              c.discount_rate, c.max_discount, c.exchange_product_id, c.scope_type
         FROM coupon_instance i JOIN coupon c ON c.id=i.coupon_id
        WHERE i.member_id=? AND i.status=?
        ORDER BY i.expire_at ASC, i.id DESC LIMIT 100`,
      [memberId, st],
    );
    const counts = await this.db.query<any[]>(
      'SELECT status, COUNT(*) c FROM coupon_instance WHERE member_id=? GROUP BY status', [memberId],
    );
    const cnt: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
    counts.forEach((r) => { cnt[Number(r.status)] = Number(r.c); });
    return {
      counts: { unused: cnt[1] || 0, used: cnt[2] || 0, expired: cnt[3] || 0 },
      records: rows.map((r) => ({
        id: Number(r.id), code: r.code, status: Number(r.status),
        name: r.name,
        label: this.couponLabel(r),
        sub: Number(r.threshold_amount) > 0 ? `满 ${money2(r.threshold_amount)} 元可用` : '无门槛',
        expireAt: ymdhms(r.expire_at),
        usedAt: ymdhms(r.used_at),
        orderNo: r.order_no || null,
      })),
    };
  }

  /**
   * 校验券码是不是这个会员券包里的券。
   * 只用于「生成券码图片」这一步，不核销；核销仍然在开单事务里做。
   */
  async assertMyCouponCode(memberId: number, code: string) {
    const c = String(code || '').trim().toUpperCase();
    if (!c) throw new BizException(Code.PARAM_ERROR, '缺少券码');
    if (!/^[A-Z0-9]{4,32}$/.test(c)) throw new BizException(Code.PARAM_ERROR, '券码格式不对');
    const row = await this.db.one<any>(
      'SELECT id, status FROM coupon_instance WHERE code=? AND member_id=?', [c, memberId]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '这张券不在你的券包里');
    return { code: c, status: Number(row.status) };
  }

  // ==================== 积分兑券 ====================

  async couponMall(memberId: number) {
    const rows = await this.db.query<any[]>(
      `SELECT c.id, c.name, c.coupon_type, c.threshold_amount, c.face_value, c.discount_rate,
              c.max_discount, c.exchange_points, c.total_qty, c.per_member_limit, c.valid_type,
              c.start_date, c.end_date, c.delay_days, c.valid_days, c.exchange_product_id,
              (SELECT COUNT(*) FROM coupon_instance i WHERE i.coupon_id=c.id) issued,
              (SELECT COUNT(*) FROM coupon_instance i WHERE i.coupon_id=c.id AND i.member_id=?) mine
         FROM coupon c
        WHERE c.is_deleted=0 AND c.status=1 AND c.exchange_points>0
        ORDER BY c.exchange_points ASC, c.id DESC`,
      [memberId],
    );
    const mp = await this.db.one<any>('SELECT points FROM member WHERE id=?', [memberId]);
    return {
      points: Number(mp?.points ?? 0),
      records: rows.map((r) => {
        const limit = Number(r.per_member_limit ?? 0);
        const mine = Number(r.mine ?? 0);
        const stock = Number(r.total_qty ?? 0);
        const issued = Number(r.issued ?? 0);
        const soldOut = stock > 0 && issued >= stock;
        const limitReached = limit > 0 && mine >= limit;
        return {
          id: Number(r.id), name: r.name, label: this.couponLabel(r),
          sub: Number(r.threshold_amount) > 0 ? `满 ${money2(r.threshold_amount)} 元可用` : '无门槛',
          points: Number(r.exchange_points ?? 0),
          validText: this.validText(r),
          stock: stock > 0 ? Math.max(0, stock - issued) : null,
          mine, limit,
          soldOut, limitReached,
          canExchange: !soldOut && !limitReached,
        };
      }),
    };
  }

  async exchange(memberId: number, couponId: number) {
    const cid = Number(couponId) || 0;
    if (!cid) throw new BizException(Code.PARAM_ERROR, '优惠券参数不正确');
    const result = await this.db.transaction(async (tx) => {
      const m = await tx.one<any>('SELECT id, store_id, points, is_deleted, status FROM member WHERE id=? FOR UPDATE', [memberId]);
      if (!m || Number(m.is_deleted) === 1) throw new BizException(Code.MEMBER_NOT_FOUND, '会员不存在');
      const c = await tx.one<any>('SELECT * FROM coupon WHERE id=? FOR UPDATE', [cid]);
      if (!c || Number(c.is_deleted) === 1 || Number(c.status) !== 1) {
        throw new BizException(Code.PARAM_ERROR, '该券已下架');
      }
      const need = Number(c.exchange_points ?? 0);
      if (need <= 0) throw new BizException(Code.PARAM_ERROR, '该券不参与积分兑换');
      const limit = Number(c.per_member_limit ?? 0);
      if (limit > 0) {
        const mine = Number((await tx.one<any>(
          'SELECT COUNT(*) c FROM coupon_instance WHERE coupon_id=? AND member_id=?', [cid, memberId],
        ))?.c ?? 0);
        if (mine >= limit) throw new BizException(Code.PARAM_ERROR, `每人限兑 ${limit} 张，你已经兑过了`);
      }
      const stock = Number(c.total_qty ?? 0);
      if (stock > 0) {
        const issued = Number((await tx.one<any>(
          'SELECT COUNT(*) c FROM coupon_instance WHERE coupon_id=?', [cid],
        ))?.c ?? 0);
        if (issued >= stock) throw new BizException(Code.PARAM_ERROR, '这张券已经兑完了');
      }
      const before = Number(m.points ?? 0);
      if (before < need) throw new BizException(Code.POINTS_NOT_ENOUGH, `积分不足，还差 ${need - before} 分`);

      const issued = await this.issueCoupon(tx, c, memberId, '积分兑换');
      await this.writePoints(tx, {
        memberId, storeId: Number(m.store_id) || 0, points: -need,
        changeType: 8, relatedNo: issued.code, remark: `积分兑换：${c.name}`,
      });
      return { code: issued.code, name: c.name, need, expireAt: issued.expireAt };
    });
    const mp = await this.db.one<any>('SELECT points FROM member WHERE id=?', [memberId]);
    return { ...result, totalPoints: Number(mp?.points ?? 0) };
  }

  /** 券码：EX + 时间戳后 10 位 + 4 位随机，全局唯一 */
  private async genCouponCode(tx: any): Promise<string> {
    for (let i = 0; i < 10; i += 1) {
      const code = `EX${String(Date.now()).slice(-10)}${String(Math.floor(Math.random() * 9000) + 1000)}`;
      const dup = await tx.one('SELECT id FROM coupon_instance WHERE code=?', [code]);
      if (!dup) return code;
    }
    throw new BizException(Code.SYSTEM_ERROR, '券码生成失败，请重试');
  }

  /**
   * 发一张券进会员账户，返回券码与到期时间。
   * 积分兑换、券集市买券都走这里，有效期口径只有一处，避免两套算错。
   */
  private async issueCoupon(tx: any, c: any, memberId: number, remark: string) {
    const now = new Date();
    const startAt = Number(c.valid_type) === 2
      ? new Date(now.getTime() + Math.max(0, Number(c.delay_days) || 0) * 86400000) : now;
    const expireAt = Number(c.valid_type) === 2
      ? new Date(now.getTime() + (Math.max(0, Number(c.delay_days) || 0) + Math.max(1, Number(c.valid_days) || 30)) * 86400000)
      : (c.end_date ? new Date(`${ymdParsed(c.end_date)}T23:59:59`) : null);
    const code = await this.genCouponCode(tx);
    await tx.execute(
      `INSERT INTO coupon_instance (coupon_id, store_id, member_id, code, status, received_at, start_at, expire_at, remark)
       VALUES (?,?,?,?,1,?,?,?,?)`,
      [Number(c.id), Number(c.store_id) || 0, memberId, code, ymdhms(now), ymdhms(startAt), expireAt ? ymdhms(expireAt) : null, remark],
    );
    return { code, expireAt: expireAt ? ymdhms(expireAt) : null };
  }

  // ==================== 券集市（现金买券） ====================

  async saleMall(memberId: number) {
    const rows = await this.db.query<any[]>(
      `SELECT c.id, c.name, c.coupon_type, c.threshold_amount, c.face_value, c.discount_rate,
              c.max_discount, c.sale_price, c.total_qty, c.per_member_limit, c.valid_type,
              c.end_date, c.delay_days, c.valid_days,
              (SELECT COUNT(*) FROM coupon_instance i WHERE i.coupon_id=c.id) issued,
              (SELECT COUNT(*) FROM coupon_instance i WHERE i.coupon_id=c.id AND i.member_id=?) mine
         FROM coupon c
        WHERE c.is_deleted=0 AND c.status=1 AND c.sale_price>0
        ORDER BY c.sale_price ASC, c.id DESC`,
      [memberId],
    );
    const mp = await this.db.one<any>('SELECT balance FROM member WHERE id=?', [memberId]);
    return {
      balance: money2(mp?.balance ?? 0),
      records: rows.map((r) => {
        const limit = Number(r.per_member_limit ?? 0);
        const mine = Number(r.mine ?? 0);
        const stock = Number(r.total_qty ?? 0);
        const issued = Number(r.issued ?? 0);
        const soldOut = stock > 0 && issued >= stock;
        const limitReached = limit > 0 && mine >= limit;
        return {
          id: Number(r.id), name: r.name, label: this.couponLabel(r),
          sub: Number(r.threshold_amount) > 0 ? `满 ${money2(r.threshold_amount)} 元可用` : '无门槛',
          price: money2(r.sale_price), priceNum: Number(r.sale_price ?? 0),
          validText: this.validText(r, '购买'),
          stock: stock > 0 ? Math.max(0, stock - issued) : null,
          mine, limit, soldOut, limitReached,
          canBuy: !soldOut && !limitReached,
        };
      }),
    };
  }

  /**
   * 券集市下单。
   * - balance：直接扣储值余额发券，一步完成（钱不够直接拦）；
   * - jucai：巨彩付 C 扫 B，出聚合二维码给顾客扫，付完前端轮询到账再发券。
   */
  async buySaleCoupon(memberId: number, couponId: number, payMode: string) {
    const cid = Number(couponId) || 0;
    if (!cid) throw new BizException(Code.PARAM_ERROR, '优惠券参数不正确');
    const mode = String(payMode || 'balance') === 'jucai' ? 'jucai' : 'balance';
    const c = await this.db.one<any>('SELECT * FROM coupon WHERE id=? AND is_deleted=0', [cid]);
    if (!c || Number(c.status) !== 1) throw new BizException(Code.PARAM_ERROR, '该券已下架');
    const price = Number(c.sale_price ?? 0);
    if (!(price > 0)) throw new BizException(Code.PARAM_ERROR, '该券不在券集市出售');

    const m = await this.member(memberId);
    const storeId = Number(m.store_id) || 0;
    const now = new Date();
    const orderNo = `CM${String(now.getTime())}${String(Math.floor(Math.random() * 900) + 100)}`;
    const orderId = await this.db.insert('coupon_mall_order', {
      order_no: orderNo, member_id: memberId, store_id: storeId,
      coupon_id: cid, coupon_name: c.name, amount: new Decimal(price).toFixed(2),
      pay_mode: mode, status: 0, created_at: now,
      expire_at: new Date(now.getTime() + 15 * 60000),
    });

    if (mode === 'balance') {
      const r = await this.db.transaction(async (tx) => {
        const cc = await tx.one<any>('SELECT * FROM coupon WHERE id=? FOR UPDATE', [cid]);
        await this.assertBuyable(tx, cc, memberId);
        const issued = await this.issueCoupon(tx, cc, memberId, `券集市购买（储值余额 ¥${new Decimal(price).toFixed(2)}）`);
        await writeMemberBalance(tx as any, {
          memberId, storeId,
          amount: new Decimal(price).neg(),
          changeType: BALANCE_CHANGE.COUPON_MALL,
          relatedNo: orderNo,
          remark: `券集市购券：${cc.name}`,
        });
        const mb = await tx.one<any>('SELECT balance FROM member WHERE id=?', [memberId]);
        await tx.execute(
          'UPDATE coupon_mall_order SET status=1, pay_at=NOW(), trade_no=?, ticket_code=? WHERE id=?',
          ['BAL-' + orderNo, issued.code, orderId],
        );
        return { code: issued.code, expireAt: issued.expireAt, balance: money2(mb?.balance ?? 0) };
      });
      return {
        paid: true, orderNo, name: c.name, price: money2(price),
        code: r.code, expireAt: r.expireAt, balance: r.balance, mode,
      };
    }

    // 巨彩付：出聚合二维码
    let qr: any = null;
    try {
      const ch: any = this.channels.get('jucai');
      qr = await ch.createQr(orderNo, new Decimal(price).toFixed(2), storeId, { subject: `购券-${c.name}` });
    } catch (e: any) {
      await this.db.execute('UPDATE coupon_mall_order SET status=2, close_reason=? WHERE id=?', ['在线支付通道异常', orderId]);
      throw new BizException(Code.SYSTEM_ERROR, '在线支付暂时不可用，请改用储值余额或到店购买');
    }
    if (!qr || !qr.qrCode) {
      await this.db.execute('UPDATE coupon_mall_order SET status=2, close_reason=? WHERE id=?', [qr?.message || '二维码下单失败', orderId]);
      throw new BizException(Code.SYSTEM_ERROR, qr?.message || '在线支付暂时不可用，请改用储值余额或到店购买');
    }
    await this.db.execute(
      'UPDATE coupon_mall_order SET trade_no=?, qr_code=? WHERE id=?',
      [qr.tradeNo || orderNo, String(qr.qrCode), orderId],
    );
    // 演示模式（没配生产商户号）出的是 demo:// 假二维码，扫码付不了：
    // 直接按已支付发券，方便门店/后台先走通流程，真实商户号配上后走轮询。
    if (String(qr.qrCode).indexOf('demo://') === 0) {
      const done = await this.settleMallOrder(orderNo, memberId);
      return { ...done, mode, demo: true };
    }
    return {
      paid: false, orderNo, name: c.name, price: money2(price),
      qrCode: String(qr.qrCode), mode,
    };
  }

  /** 轮询券集市订单：待支付单会去网关查一次，付成功就发券（幂等） */
  async mallOrderStatus(memberId: number, orderNo: string) {
    const no = String(orderNo || '').trim();
    if (!no) throw new BizException(Code.PARAM_ERROR, '订单号不能为空');
    const o = await this.db.one<any>('SELECT * FROM coupon_mall_order WHERE order_no=? AND member_id=?', [no, memberId]);
    if (!o) throw new BizException(Code.PARAM_ERROR, '订单不存在');
    if (Number(o.status) === 1) {
      return { status: 1, paid: true, code: o.ticket_code, name: o.coupon_name, message: '支付成功，券已入券包' };
    }
    if (Number(o.status) === 2) {
      return { status: 2, paid: false, name: o.coupon_name, message: o.close_reason || '订单已关闭' };
    }
    if (o.expire_at && new Date(o.expire_at).getTime() < Date.now()) {
      await this.db.execute("UPDATE coupon_mall_order SET status=2, close_reason='支付超时自动关闭' WHERE id=? AND status=0", [o.id]);
      return { status: 2, paid: false, name: o.coupon_name, message: '支付超时，订单已关闭' };
    }
    let q: any = null;
    try {
      const ch: any = this.channels.get('jucai');
      q = await ch.query(o.trade_no || no);
    } catch {
      return { status: 0, paid: false, name: o.coupon_name, message: '支付结果查询中，请稍候' };
    }
    if (q && q.status === 'SUCCESS') {
      const done = await this.settleMallOrder(no, memberId);
      return { ...done, status: 1, paid: true };
    }
    if (q && q.status === 'FAILED') {
      await this.db.execute("UPDATE coupon_mall_order SET status=2, close_reason=? WHERE id=? AND status=0", [q.message || '支付失败', o.id]);
      return { status: 2, paid: false, name: o.coupon_name, message: q.message || '支付失败' };
    }
    return { status: 0, paid: false, name: o.coupon_name, message: '等待支付' };
  }

  /** 支付到账后发券：锁单 + 锁券，重复回调只发一次 */
  private async settleMallOrder(orderNo: string, memberId: number) {
    return this.db.transaction(async (tx) => {
      const o = await tx.one<any>('SELECT * FROM coupon_mall_order WHERE order_no=? AND member_id=? FOR UPDATE', [orderNo, memberId]);
      if (!o) throw new BizException(Code.PARAM_ERROR, '订单不存在');
      if (Number(o.status) === 1) {
        return { orderNo, paid: true, code: o.ticket_code, name: o.coupon_name, balance: null };
      }
      if (Number(o.status) === 2) throw new BizException(Code.PARAM_ERROR, '订单已关闭，无法发券');
      const cc = await tx.one<any>('SELECT * FROM coupon WHERE id=? FOR UPDATE', [o.coupon_id]);
      await this.assertBuyable(tx, cc, memberId);
      const issued = await this.issueCoupon(tx, cc, memberId, `券集市购买（${o.pay_mode === 'jucai' ? '在线支付' : '储值余额'} ¥${money2(o.amount)}）`);
      await tx.execute(
        'UPDATE coupon_mall_order SET status=1, pay_at=NOW(), ticket_code=? WHERE id=?',
        [issued.code, o.id],
      );
      return { orderNo, paid: true, code: issued.code, expireAt: issued.expireAt, name: o.coupon_name, balance: null };
    });
  }

  /** 购买前校验：在售、每人限购、库存，任一条不满足都不许发券 */
  private async assertBuyable(tx: any, c: any, memberId: number) {
    if (!c || Number(c.is_deleted) === 1 || Number(c.status) !== 1) {
      throw new BizException(Code.PARAM_ERROR, '该券已下架');
    }
    const price = Number(c.sale_price ?? 0);
    if (!(price > 0)) throw new BizException(Code.PARAM_ERROR, '该券不在券集市出售');
    const limit = Number(c.per_member_limit ?? 0);
    if (limit > 0) {
      const mine = Number((await tx.one(
        'SELECT COUNT(*) c FROM coupon_instance WHERE coupon_id=? AND member_id=?', [c.id, memberId],
      ))?.c ?? 0);
      if (mine >= limit) throw new BizException(Code.PARAM_ERROR, `每人限购 ${limit} 张，你已经买过了`);
    }
    const stock = Number(c.total_qty ?? 0);
    if (stock > 0) {
      const issued = Number((await tx.one(
        'SELECT COUNT(*) c FROM coupon_instance WHERE coupon_id=?', [c.id],
      ))?.c ?? 0);
      if (issued >= stock) throw new BizException(Code.PARAM_ERROR, '这张券已经卖完了');
    }
    return { price };
  }

  // ==================== 内部工具 ====================

  private async member(memberId: number) {
    const m = await this.db.one<any>(
      `SELECT m.*, s.name store_name, mc.name category_name
         FROM member m
         LEFT JOIN store s ON s.id=m.store_id
         LEFT JOIN member_category mc ON mc.id=m.member_category_id
        WHERE m.id=? AND m.is_deleted=0`,
      [memberId],
    );
    if (!m) throw new BizException(Code.MEMBER_NOT_FOUND, '会员不存在');
    return m;
  }

  private brief(m: any) {
    return {
      id: Number(m.id),
      name: m.name,
      memberNo: m.member_no,
      cardNo: m.card_no,
      phone: this.maskPhone(m.phone),
      balance: money2(m.balance),
      points: Number(m.points ?? 0),
      storeId: Number(m.store_id ?? 0),
      storeName: m.store_name ?? null,
      categoryName: m.category_name ?? null,
      createdAt: ymdhms(m.created_at),
    };
  }

  /** 积分流水：正数加分、负数扣分，余额快照同步回写 member.points */
  private async writePoints(tx: any, opts: {
    memberId: number; storeId: number; points: number;
    changeType: number; relatedNo?: string; remark?: string;
  }) {
    const m = await tx.one('SELECT points FROM member WHERE id=? FOR UPDATE', [opts.memberId]);
    const before = Number(m?.points ?? 0);
    const after = before + Number(opts.points);
    if (after < 0) throw new BizException(Code.POINTS_NOT_ENOUGH, '积分不足');
    await tx.execute(
      `INSERT INTO member_account_log
        (store_id, member_id, account_type, change_type, points, points_after, related_no, remark, operator_id, created_at)
       VALUES (?,?,2,?,?,?,?,?,NULL,NOW())`,
      [opts.storeId ?? 0, opts.memberId, opts.changeType, opts.points, after, opts.relatedNo ?? null, opts.remark ?? null],
    );
    await tx.execute('UPDATE member SET points=? WHERE id=?', [after, opts.memberId]);
  }

  /** 券面主文案：代金 / 单品 / 折扣 / 商品兑换（coupon_type：1 代金 2 单品 3 折扣 4 兑换商品） */
  private couponLabel(c: any): string {
    const tidy = (v: any) => money2(v).replace(/\.00$/, '');
    const t = Number(c.coupon_type ?? 1);
    const face = tidy(c.face_value);
    const th = Number(c.threshold_amount ?? 0);
    if (t === 3) {
      const rate = Number(c.discount_rate ?? 100);
      const zhe = new Decimal(rate).div(10).toDecimalPlaces(1).toString().replace(/\.0$/, '');
      const cap = Number(c.max_discount ?? 0) > 0 ? `，最高减 ${tidy(c.max_discount)}` : '';
      return `${zhe} 折券${th > 0 ? `（满 ${tidy(th)}）` : ''}${cap}`;
    }
    if (t === 4) return '商品兑换券';
    return th > 0 ? `${face} 元券（满 ${tidy(th)}）` : `${face} 元无门槛券`;
  }

  private validText(c: any, verb = '兑换') {
    if (Number(c.valid_type) === 2) {
      const days = Math.max(1, Number(c.valid_days) || 30);
      return `${verb}后 ${days} 天内有效`;
    }
    return c.end_date ? `有效期至 ${ymdParsed(c.end_date)}` : '长期有效';
  }

  private payText(v: any): string {
    const map: Record<string, string> = {
      cash: '现金', wechat: '微信', alipay: '支付宝', card: '银行卡', bank: '银行卡',
      member: '会员储值', balance: '会员储值', jucai: '巨彩付', congingpay: '聪明付',
      congmingpay: '聪明付', mixed: '组合支付', other: '其他',
    };
    const k = String(v ?? '').trim().toLowerCase();
    return map[k] || (k ? k : '—');
  }

  private maskPhone(v: any): string | null {
    const s = String(v ?? '').trim();
    if (!s) return null;
    return s.length >= 11 ? `${s.slice(0, 3)}****${s.slice(-4)}` : s;
  }
  // 1.37.0：原来的 private dt() 只是 ymdhms 的壳，已删；调用方直接用 common/datetime 的 ymdhms。
}

/** 积分流水类型（与 member_account_log.change_type 对应） */
const POINTS_TYPE_TEXT: Record<number, string> = {
  1: '充值赠送', 2: '消费获得', 3: '退款扣回', 4: '手工调整',
  5: '每日签到', 6: '冲正', 8: '积分兑换', 9: '期初结转',
};
