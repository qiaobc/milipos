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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.GiftCardService = void 0;
const common_1 = require("@nestjs/common");
const decimal_js_1 = __importDefault(require("decimal.js"));
const db_1 = require("../../infra/db");
const context_1 = require("../../common/context");
const result_1 = require("../../common/result");
const member_service_1 = require("../member/member.service");
const operation_log_service_1 = require("../system/operation-log.service");
const GIFT_LOG_MODULE = '会员管理';
const money2 = (v) => (v === null || v === undefined ? null : Number(v).toFixed(2));
const dt2 = (v) => {
    if (!v)
        return null;
    const d = v instanceof Date ? v : new Date(v);
    if (isNaN(d.getTime()))
        return String(v);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
const STATUS_TEXT = { 1: '可用', 2: '待售', 3: '挂失' };
let GiftCardService = class GiftCardService {
    db;
    member;
    opLog;
    constructor(db, member, opLog) {
        this.db = db;
        this.member = member;
        this.opLog = opLog;
    }
    async giftCategoryId() {
        const c = await this.db.one("SELECT id FROM member_category WHERE code='GIFT' AND is_deleted=0 LIMIT 1");
        if (!c)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '礼品卡类别缺失，请先执行 1.17.0 升级 SQL');
        return Number(c.id);
    }
    async genCardNo(tx) {
        for (let i = 0; i < 30; i++) {
            const no = '88' + String(Math.floor(Math.random() * 1e10)).padStart(10, '0');
            const dup = await tx.one('SELECT id FROM member WHERE card_no=? LIMIT 1', [no]);
            if (!dup)
                return no;
        }
        throw new result_1.BizException(result_1.Code.PARAM_ERROR, '卡号生成失败（连续撞号），请重试');
    }
    async list(q = {}) {
        const storeId = (0, context_1.currentStoreId)();
        const page = Math.max(1, Number(q.page ?? 1));
        const size = Math.min(100, Math.max(5, Number(q.size ?? 20)));
        const where = ["m.is_deleted=0", "(c.code='GIFT' OR c.member_type=3)"];
        const params = [];
        if (storeId > 0) {
            where.push('m.store_id=?');
            params.push(storeId);
        }
        const kw = String(q.keyword || '').trim();
        if (kw) {
            where.push('(m.card_no LIKE ? OR m.member_no LIKE ? OR m.name LIKE ?)');
            params.push(`%${kw}%`, `%${kw}%`, `%${kw}%`);
        }
        const st = Number(q.status) || 0;
        if (st) {
            where.push('m.status=?');
            params.push(st);
        }
        const w = where.join(' AND ');
        const base = `FROM member m
      LEFT JOIN member_category c ON c.id=m.member_category_id
      LEFT JOIN store s ON s.id=m.store_id
      WHERE ${w}`;
        const sum = await this.db.one(`SELECT COUNT(*) c, COALESCE(SUM(m.balance),0) bal ${base}`, params);
        const rows = await this.db.query(`SELECT m.id, m.member_no, m.card_no, m.name, m.status, m.balance, m.total_recharge, m.store_id,
              m.created_at, m.issue_date, m.remark, s.name store_name
       ${base} ORDER BY m.id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        return {
            total: Number(sum?.c ?? 0),
            sumBalance: money2(sum?.bal ?? 0),
            page,
            size,
            records: rows.map((r) => ({
                id: Number(r.id),
                memberNo: r.member_no,
                cardNo: r.card_no || '',
                name: r.name || '',
                status: Number(r.status),
                statusText: STATUS_TEXT[Number(r.status)] ?? '未知',
                balance: money2(r.balance),
                totalRecharge: money2(r.total_recharge),
                storeName: r.store_name || (Number(r.store_id) === 0 ? '总部' : ''),
                issueDate: r.issue_date ? String(dt2(r.issue_date) || '').slice(0, 10) : null,
                createdAt: dt2(r.created_at),
                remark: r.remark || '',
            })),
        };
    }
    async issue(body) {
        const count = Math.min(200, Math.max(1, Number(body?.count ?? 1)));
        const storeId = (0, context_1.currentStoreId)();
        const catId = await this.giftCategoryId();
        const u = (0, context_1.currentUser)();
        const d = new Date();
        const p = (n) => String(n).padStart(2, '0');
        const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
        const ids = [];
        const cardNos = [];
        await this.db.transaction(async (tx) => {
            for (let i = 0; i < count; i++) {
                const cardNo = await this.genCardNo(tx);
                let memberNo = '';
                let ok = false;
                for (let t = 0; t < 5 && !ok; t++) {
                    memberNo = `GC${stamp}${String(Date.now()).slice(-5)}${p(i + 1)}${p(Math.floor(Math.random() * 100))}`;
                    const dup = await tx.one('SELECT id FROM member WHERE member_no=? LIMIT 1', [memberNo]);
                    ok = !dup;
                }
                if (!ok)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '会员号生成失败，请重试');
                const id = await tx.insert('member', {
                    store_id: storeId,
                    member_no: memberNo,
                    name: `礼品卡${cardNo.slice(-4)}`,
                    card_no: cardNo,
                    card_type: 1,
                    member_category_id: catId,
                    status: 2,
                    balance: '0.00',
                    gift_balance: '0.00',
                    points: 0,
                    total_recharge: '0.00',
                    deposit: '0.00',
                    issue_date: d,
                    register_source: '礼品卡发卡',
                    issue_org: u.username || '',
                    remark: `礼品卡（待售） 制卡人 ${u.realName || u.username || ''}`.slice(0, 200),
                    created_at: new Date(),
                });
                ids.push(Number(id));
                cardNos.push(cardNo);
            }
        });
        await this.opLog.write({
            module: GIFT_LOG_MODULE,
            operation: `礼品卡发卡 ${count} 张`,
            params: { count, storeId, cardNos },
            result: `已生成 ${count} 张待售卡`,
        });
        return { count: ids.length, ids, cardNos };
    }
    async sale(id, body) {
        const m = await this.db.one(`SELECT m.*, c.code cat_code FROM member m
        LEFT JOIN member_category c ON c.id=m.member_category_id
       WHERE m.id=? AND m.is_deleted=0`, [id]);
        if (!m)
            throw new result_1.BizException(result_1.Code.MEMBER_NOT_FOUND, '礼品卡不存在或已作废');
        if (m.cat_code !== 'GIFT')
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '这不是礼品卡，请到「会员资料」里充值');
        if (Number(m.status) === 3)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '这张卡已挂失，不能售卡');
        const amount = Number(body?.amount ?? 0);
        if (!(amount > 0))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '售卡金额必须大于 0');
        const detail = await this.member.recharge(id, amount, String(body?.remark || '礼品卡售卡').slice(0, 100), {
            channel: body?.channel,
            giftAmount: Number(body?.giftAmount) || 0,
            giftPoints: Number(body?.giftPoints) || 0,
        });
        await this.db.execute('UPDATE member SET status=1, issue_date=CURDATE() WHERE id=?', [id]);
        await this.opLog.write({
            module: GIFT_LOG_MODULE,
            operation: `礼品卡售卡 卡号 ${m.card_no || ''} ¥${amount.toFixed(2)}`,
            params: { id, cardNo: m.card_no, amount, channel: body?.channel ?? null },
            result: '已收款，卡内余额已入账',
        });
        return detail;
    }
    async voidCard(id, reason) {
        const m = await this.db.one(`SELECT m.*, c.code cat_code FROM member m
        LEFT JOIN member_category c ON c.id=m.member_category_id
       WHERE m.id=? AND m.is_deleted=0`, [id]);
        if (!m)
            throw new result_1.BizException(result_1.Code.MEMBER_NOT_FOUND, '礼品卡不存在或已作废');
        if (m.cat_code !== 'GIFT')
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '这不是礼品卡');
        const bal = new decimal_js_1.default(m.balance ?? 0);
        if (bal.gt(0)) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `这张卡还有余额 ¥${bal.toFixed(2)}，不能直接作废：请先在会员流水里冲正这笔充值，或让顾客消费完再作废`);
        }
        await this.db.execute('UPDATE member SET is_deleted=1, remark=? WHERE id=?', [`礼品卡作废${reason ? ('：' + reason) : ''}`.slice(0, 200), id]);
        await this.opLog.write({
            module: GIFT_LOG_MODULE,
            operation: `礼品卡作废 卡号 ${m.card_no || ''}`,
            params: { id, cardNo: m.card_no, reason: reason ?? '' },
            result: '已作废',
        });
        return { ok: true };
    }
};
exports.GiftCardService = GiftCardService;
exports.GiftCardService = GiftCardService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService,
        member_service_1.MemberService,
        operation_log_service_1.OperationLogService])
], GiftCardService);
//# sourceMappingURL=gift-card.service.js.map