import { Injectable } from '@nestjs/common';
import { DbService } from '../../infra/db';
import { currentStoreId, assertStoreAccess, requirePerm } from '../../common/context';
import { BizException, Code } from '../../common/result';
import { MemberService } from '../member/member.service';
import { ymdhmsParsed } from '../../common/datetime';

/**
 * Windows 收银台会员兼容层（ERP 口径 /api/member/*）。
 *
 * 背景：收银台 .exe 的会员模块是照老 ERP 的接口写的（member/search、member/lookup、
 * member/recharge、member/wallet-logs），本系统原生接口是 /api/members/...
 * 两套路径字段都不一样 —— 之前收银台一识别会员就 404，会员/积分/储值/用券全链路在这里断掉。
 *
 * 这一层只做「路径 + 字段名」翻译，业务规则（门店归属、余额只能走流水、充值单落库）
 * 全部复用 MemberService，不另开一套账。
 */
@Injectable()
export class MemberCompatService {
  constructor(private db: DbService, private members: MemberService) {}

  /** 会员检索：手机号 / 卡号 / 会员号 / 姓名，精确命中排前面 */
  async search(kw: string) {
    const key = String(kw ?? '').trim();
    if (!key) return [];
    const storeId = currentStoreId();
    const where = ['m.is_deleted=0'];
    const params: any[] = [];
    if (storeId > 0) { where.push('(m.store_id=? OR m.store_id=0)'); params.push(storeId); }
    const like = `%${key}%`;
    where.push('(m.phone LIKE ? OR m.card_no LIKE ? OR m.member_no LIKE ? OR m.name LIKE ?)');
    params.push(like, like, like, like);
    const rows = await this.db.query<any[]>(
      `SELECT m.*, mc.name AS category_name, mc.allow_discount AS category_allow_discount
         FROM member m LEFT JOIN member_category mc ON mc.id=m.member_category_id
        WHERE ${where.join(' AND ')}
        ORDER BY (m.phone=? OR m.card_no=?) DESC, m.id DESC LIMIT 20`,
      [...params, key, key],
    );
    return rows.map((r) => this.erp(r));
  }

  /** 取会员全量权益（收银台识别后调一次） */
  async lookup(memberId: number) {
    const id = Number(memberId) || 0;
    if (id <= 0) throw new BizException(Code.PARAM_ERROR, '缺少会员 id');
    const row = await this.db.one<any>(
      `SELECT m.*, mc.name AS category_name, mc.allow_discount AS category_allow_discount
         FROM member m LEFT JOIN member_category mc ON mc.id=m.member_category_id
        WHERE m.id=? AND m.is_deleted=0`, [id],
    );
    if (!row) throw new BizException(Code.MEMBER_NOT_FOUND, '会员不存在');
    if (Number(row.store_id) !== 0) assertStoreAccess(Number(row.store_id));
    return { member: this.erp(row) };
  }

  /** 收银台快速开卡（按手机号建卡，卡号服务端发号） */
  async quick(body: any) {
    // 2026-12-22：补权限（以前任何登录账号都能调接口建会员卡）
    requirePerm('pos:member:query', '会员建档');
    const mobile = String(body?.mobile ?? '').trim();
    const name = String(body?.name ?? '').trim() || (mobile ? `会员${mobile.slice(-4)}` : '散客');
    if (!mobile) throw new BizException(Code.PARAM_ERROR, '请先填手机号');
    const vo: any = await this.members.create({ name, phone: mobile }, '收银台开卡');
    return { member: this.erp({ ...vo, mobile: vo.phone }) };
  }

  /** 充值（收银台现金充值）：金额、流水、充值单全部走 MemberService */
  async recharge(body: any) {
    // 2026-12-22：充值直接进会员余额，必须是有收款权限的人才能操作
    requirePerm('pos:sell', '会员充值');
    const id = Number(body?.member_id ?? body?.memberId ?? 0) || 0;
    const amount = Number(body?.amount ?? 0) || 0;
    if (id <= 0) throw new BizException(Code.PARAM_ERROR, '缺少会员 id');
    const channel = this.channelOf(body?.pay_type ?? body?.payType ?? body?.channel);
    const remark = String(body?.remark ?? '').trim() || '收银台充值';
    const vo: any = await this.members.recharge(id, amount, remark, { channel });
    return { member: this.erp({ ...vo, mobile: vo.phone }) };
  }

  /** 会员储值流水（ERP 口径 change_type：1 充值 2 赠送 3 消费 4 退款 5 调整） */
  async walletLogs(memberId: number, page = 1, size = 50) {
    const id = Number(memberId) || 0;
    if (id <= 0) return { list: [], total: 0 };
    const p = Math.max(1, Number(page) || 1);
    const s = Math.min(200, Math.max(1, Number(size) || 50));
    const total = (await this.db.one<any>(
      'SELECT COUNT(*) c FROM member_account_log WHERE member_id=? AND account_type=1', [id],
    )).c;
    const rows = await this.db.query<any[]>(
      `SELECT l.*, u.real_name AS operator_name FROM member_account_log l
         LEFT JOIN sys_user u ON u.id=l.operator_id
        WHERE l.member_id=? AND l.account_type=1
        ORDER BY l.id DESC LIMIT ? OFFSET ?`,
      [id, s, (p - 1) * s],
    );
    return {
      list: rows.map((r) => ({
        id: r.id,
        change_type: this.erpChangeType(Number(r.change_type)),
        amount: Number(r.amount ?? 0),
        balance_after: Number(r.balance_after ?? 0),
        biz_no: r.related_no ?? '',
        remark: r.remark ?? '',
        operator: r.operator_name || (r.operator_id ? String(r.operator_id) : ''),
        created_at: ymdhmsParsed(r.created_at),
      })),
      total,
    };
  }

  // ---------------- 内部 ----------------

  private channelOf(v: any) {
    const t = String(v ?? '').trim().toUpperCase();
    if (t === 'CASH' || t === '现金') return 'cash';
    if (t === 'WECHAT' || t === '微信') return 'wechat';
    if (t === 'ALIPAY' || t === '支付宝') return 'alipay';
    if (t === 'BANK' || t === 'CARD' || t === '银行卡') return 'bank';
    return 'cash';
  }

  /** 本系统流水类型 → ERP change_type（收银台的文案字典按 ERP 写死） */
  private erpChangeType(t: number) {
    if (t === 1) return 1;        // 充值
    if (t === 2) return 3;        // 消费
    if (t === 3) return 4;        // 退款退回
    if (t === 6 || t === 9) return 5;  // 冲正 / 期初结转 → 调整
    return 5;                     // 手工调整
  }

  // 1.37.0：原来的 private dt() 已删，时间串统一用 common/datetime 的 ymdhmsParsed（Date / 字符串都认）。

  /** 本系统会员行 → ERP mem_member 字段口径（收银台按这些字段名取值） */
  private erp(r: any) {
    return {
      id: Number(r.id),
      card_no: r.card_no ?? '',
      member_no: r.member_no ?? '',
      mobile: r.phone ?? r.mobile ?? '',
      name: r.name ?? '',
      balance: Number(r.balance ?? 0),
      gift_balance: Number(r.gift_balance ?? 0),
      points: Number(r.points ?? 0),
      total_points: Number(r.points ?? 0),
      total_recharge: Number(r.total_recharge ?? 0),
      total_consume: Number(r.total_consumption ?? 0),
      consume_count: Number(r.consumption_count ?? 0),
      last_consume_at: r.last_consume_at ? ymdhmsParsed(r.last_consume_at) : '',
      category_name: r.category_name ?? r.memberCategory?.name ?? '',
      level_id: r.level_id ?? 0,
      status: Number(r.status ?? 1) === 1 ? 1 : 0,
      gender: r.gender ?? '',
      // 1.36.8：生日是 DATE 列（Date 对象），走统一格式化再取日期部分，别出现 "Mon Dec 28"
      birthday: r.birthday ? ymdhmsParsed(r.birthday).slice(0, 10) : '',
      ben_point: 1,
      ben_balance: 1,
      ben_discount: Number(r.category_allow_discount ?? 1) === 1 ? 1 : 0,
      store_id: Number(r.store_id ?? 0),
    };
  }
}
