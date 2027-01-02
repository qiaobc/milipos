"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.MemberCompatService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const context_1 = require("../../common/context");
const result_1 = require("../../common/result");
const member_service_1 = require("../member/member.service");
const datetime_1 = require("../../common/datetime");
let MemberCompatService = class MemberCompatService {
    db;
    members;
    constructor(db, members) {
        this.db = db;
        this.members = members;
    }
    async search(kw) {
        const key = String(kw ?? '').trim();
        if (!key)
            return [];
        const storeId = (0, context_1.currentStoreId)();
        const where = ['m.is_deleted=0'];
        const params = [];
        if (storeId > 0) {
            where.push('(m.store_id=? OR m.store_id=0)');
            params.push(storeId);
        }
        const like = `%${key}%`;
        where.push('(m.phone LIKE ? OR m.card_no LIKE ? OR m.member_no LIKE ? OR m.name LIKE ?)');
        params.push(like, like, like, like);
        const rows = await this.db.query(`SELECT m.*, mc.name AS category_name, mc.allow_discount AS category_allow_discount
         FROM member m LEFT JOIN member_category mc ON mc.id=m.member_category_id
        WHERE ${where.join(' AND ')}
        ORDER BY (m.phone=? OR m.card_no=?) DESC, m.id DESC LIMIT 20`, [...params, key, key]);
        return rows.map((r) => this.erp(r));
    }
    async lookup(memberId) {
        const id = Number(memberId) || 0;
        if (id <= 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '缺少会员 id');
        const row = await this.db.one(`SELECT m.*, mc.name AS category_name, mc.allow_discount AS category_allow_discount
         FROM member m LEFT JOIN member_category mc ON mc.id=m.member_category_id
        WHERE m.id=? AND m.is_deleted=0`, [id]);
        if (!row)
            throw new result_1.BizException(result_1.Code.MEMBER_NOT_FOUND, '会员不存在');
        if (Number(row.store_id) !== 0)
            (0, context_1.assertStoreAccess)(Number(row.store_id));
        return { member: this.erp(row) };
    }
    async quick(body) {
        (0, context_1.requirePerm)('pos:member:query', '会员建档');
        const mobile = String(body?.mobile ?? '').trim();
        const name = String(body?.name ?? '').trim() || (mobile ? `会员${mobile.slice(-4)}` : '散客');
        if (!mobile)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请先填手机号');
        const vo = await this.members.create({ name, phone: mobile }, '收银台开卡');
        return { member: this.erp({ ...vo, mobile: vo.phone }) };
    }
    async recharge(body) {
        (0, context_1.requirePerm)('pos:sell', '会员充值');
        const id = Number(body?.member_id ?? body?.memberId ?? 0) || 0;
        const amount = Number(body?.amount ?? 0) || 0;
        if (id <= 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '缺少会员 id');
        const channel = this.channelOf(body?.pay_type ?? body?.payType ?? body?.channel);
        const remark = String(body?.remark ?? '').trim() || '收银台充值';
        const vo = await this.members.recharge(id, amount, remark, { channel });
        return { member: this.erp({ ...vo, mobile: vo.phone }) };
    }
    async walletLogs(memberId, page = 1, size = 50) {
        const id = Number(memberId) || 0;
        if (id <= 0)
            return { list: [], total: 0 };
        const p = Math.max(1, Number(page) || 1);
        const s = Math.min(200, Math.max(1, Number(size) || 50));
        const total = (await this.db.one('SELECT COUNT(*) c FROM member_account_log WHERE member_id=? AND account_type=1', [id])).c;
        const rows = await this.db.query(`SELECT l.*, u.real_name AS operator_name FROM member_account_log l
         LEFT JOIN sys_user u ON u.id=l.operator_id
        WHERE l.member_id=? AND l.account_type=1
        ORDER BY l.id DESC LIMIT ? OFFSET ?`, [id, s, (p - 1) * s]);
        return {
            list: rows.map((r) => ({
                id: r.id,
                change_type: this.erpChangeType(Number(r.change_type)),
                amount: Number(r.amount ?? 0),
                balance_after: Number(r.balance_after ?? 0),
                biz_no: r.related_no ?? '',
                remark: r.remark ?? '',
                operator: r.operator_name || (r.operator_id ? String(r.operator_id) : ''),
                created_at: (0, datetime_1.ymdhmsParsed)(r.created_at),
            })),
            total,
        };
    }
    channelOf(v) {
        const t = String(v ?? '').trim().toUpperCase();
        if (t === 'CASH' || t === '现金')
            return 'cash';
        if (t === 'WECHAT' || t === '微信')
            return 'wechat';
        if (t === 'ALIPAY' || t === '支付宝')
            return 'alipay';
        if (t === 'BANK' || t === 'CARD' || t === '银行卡')
            return 'bank';
        return 'cash';
    }
    erpChangeType(t) {
        if (t === 1)
            return 1;
        if (t === 2)
            return 3;
        if (t === 3)
            return 4;
        if (t === 6 || t === 9)
            return 5;
        return 5;
    }
    erp(r) {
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
            last_consume_at: r.last_consume_at ? (0, datetime_1.ymdhmsParsed)(r.last_consume_at) : '',
            category_name: r.category_name ?? r.memberCategory?.name ?? '',
            level_id: r.level_id ?? 0,
            status: Number(r.status ?? 1) === 1 ? 1 : 0,
            gender: r.gender ?? '',
            birthday: r.birthday ? (0, datetime_1.ymdhmsParsed)(r.birthday).slice(0, 10) : '',
            ben_point: 1,
            ben_balance: 1,
            ben_discount: Number(r.category_allow_discount ?? 1) === 1 ? 1 : 0,
            store_id: Number(r.store_id ?? 0),
        };
    }
};
exports.MemberCompatService = MemberCompatService;
exports.MemberCompatService = MemberCompatService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService, member_service_1.MemberService])
], MemberCompatService);
//# sourceMappingURL=member-compat.service.js.map