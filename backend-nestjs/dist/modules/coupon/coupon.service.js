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
exports.CouponService = exports.INSTANCE_STATUS = exports.COUPON_SCOPES = exports.COUPON_TYPES = void 0;
const common_1 = require("@nestjs/common");
const decimal_js_1 = __importDefault(require("decimal.js"));
const db_1 = require("../../infra/db");
const context_1 = require("../../common/context");
const result_1 = require("../../common/result");
const bwipjs = require('bwip-js');
const member_pricing_1 = require("../../common/member-pricing");
const store_price_1 = require("../../common/store-price");
exports.COUPON_TYPES = [
    { value: 1, name: '代金券' },
    { value: 2, name: '单品券' },
    { value: 3, name: '折扣券' },
    { value: 4, name: '兑换券' },
];
exports.COUPON_SCOPES = [
    { value: 1, name: '全场' },
    { value: 2, name: '按品类' },
    { value: 3, name: '按品牌' },
    { value: 4, name: '指定商品' },
    { value: 5, name: '按供应商' },
];
exports.INSTANCE_STATUS = [
    { value: 1, name: '未使用' },
    { value: 2, name: '已使用' },
    { value: 3, name: '已过期' },
    { value: 4, name: '已作废' },
];
let CouponService = class CouponService {
    db;
    constructor(db) {
        this.db = db;
    }
    async list(keyword, status) {
        const params = [];
        let where = ' WHERE c.is_deleted=0';
        if (keyword) {
            where += ' AND (c.name LIKE ? OR c.code LIKE ?)';
            params.push(`%${keyword}%`, `%${keyword}%`);
        }
        if (status === '0' || status === '1') {
            where += ' AND c.status=?';
            params.push(Number(status));
        }
        const rows = await this.db.query(`SELECT c.*,
              (SELECT COUNT(*) FROM coupon_instance i WHERE i.coupon_id=c.id) issued,
              (SELECT COUNT(*) FROM coupon_instance i WHERE i.coupon_id=c.id AND i.status=2) used_cnt,
              (SELECT COUNT(*) FROM coupon_instance i WHERE i.coupon_id=c.id AND i.status=1) unused_cnt,
              (SELECT COUNT(*) FROM coupon_code k WHERE k.coupon_id=c.id) code_total,
              (SELECT COUNT(*) FROM coupon_code k WHERE k.coupon_id=c.id AND k.status=2) code_used
         FROM coupon c${where}
        ORDER BY c.status DESC, c.id DESC`, params);
        return {
            records: rows.map((r) => this.vo(r)),
            types: exports.COUPON_TYPES, scopes: exports.COUPON_SCOPES, instanceStatus: exports.INSTANCE_STATUS,
        };
    }
    async create(body) {
        const data = await this.normalize(body);
        data.code = await this.pickCode(String(body?.code ?? '').trim());
        data.store_id = 0;
        data.created_at = new Date();
        data.updated_at = new Date();
        const id = await this.db.insert('coupon', data);
        return { id, code: data.code };
    }
    async update(id, body) {
        const cur = await this.db.one('SELECT * FROM coupon WHERE id=? AND is_deleted=0', [id]);
        if (!cur)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '优惠券不存在');
        const data = await this.normalize(body);
        const code = String(body?.code ?? '').trim() || cur.code;
        if (code !== cur.code) {
            if (await this.db.one('SELECT id FROM coupon WHERE code=? AND id<>?', [code, id])) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '券编码已被占用');
            }
        }
        data.code = code;
        data.updated_at = new Date();
        await this.db.update('coupon', id, data);
        return { id };
    }
    async setStatus(id, status) {
        const cur = await this.db.one('SELECT id FROM coupon WHERE id=? AND is_deleted=0', [id]);
        if (!cur)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '优惠券不存在');
        await this.db.execute('UPDATE coupon SET status=? WHERE id=?', [status === 1 ? 1 : 0, id]);
        return { id, status: status === 1 ? 1 : 0 };
    }
    async remove(id) {
        const cur = await this.db.one('SELECT * FROM coupon WHERE id=? AND is_deleted=0', [id]);
        if (!cur)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '优惠券不存在');
        const used = await this.db.one('SELECT COUNT(*) c FROM coupon_instance WHERE coupon_id=? AND status=2', [id]);
        if (Number(used?.c || 0) > 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '已有会员使用过这张券，不能删除，可改成停用');
        await this.db.execute('UPDATE coupon SET is_deleted=1 WHERE id=?', [id]);
        await this.db.execute("UPDATE coupon_instance SET status=4, remark='券已删除作废' WHERE coupon_id=? AND status=1", [id]);
        return { id };
    }
    async issue(id, body) {
        const c = await this.db.one('SELECT * FROM coupon WHERE id=? AND is_deleted=0', [id]);
        if (!c)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '优惠券不存在');
        if (Number(c.status) !== 1)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '优惠券已停用，不能发放');
        const qty = Math.max(1, Math.min(50, Number(body?.qty) || 1));
        const memberIds = await this.pickMembers(body);
        if (!memberIds.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '没有符合条件的会员可发放');
        const storeId = (0, context_1.currentStoreId)();
        const results = { issued: 0, skipped: 0, members: memberIds.length };
        const now = new Date();
        for (const mid of memberIds) {
            if (Number(c.per_member_limit) > 0) {
                const held = await this.db.one('SELECT COUNT(*) n FROM coupon_instance WHERE coupon_id=? AND member_id=?', [id, mid]);
                const can = Number(c.per_member_limit) - Number(held?.n || 0);
                if (can <= 0) {
                    results.skipped += 1;
                    continue;
                }
                const give = Math.min(qty, can);
                const ok = await this.insertInstances(c, mid, give, now, storeId);
                results.issued += ok;
                if (ok < give)
                    results.skipped += 1;
            }
            else {
                const ok = await this.insertInstances(c, mid, qty, now, storeId);
                results.issued += ok;
                if (ok < qty)
                    results.skipped += 1;
            }
        }
        return results;
    }
    async instances(query) {
        const page = Math.max(1, Number(query?.page) || 1);
        const size = Math.min(200, Math.max(1, Number(query?.size) || 20));
        const where = [];
        const params = [];
        if (Number(query?.couponId) > 0) {
            where.push('i.coupon_id=?');
            params.push(Number(query.couponId));
        }
        if (query?.status !== undefined && query?.status !== '') {
            where.push('i.status=?');
            params.push(Number(query.status));
        }
        if (query?.keyword) {
            where.push('(i.code LIKE ? OR m.name LIKE ? OR m.phone LIKE ? OR c.name LIKE ?)');
            const k = `%${query.keyword}%`;
            params.push(k, k, k, k);
        }
        const w = where.length ? ' WHERE ' + where.join(' AND ') : '';
        const total = (await this.db.one(`SELECT COUNT(*) c FROM coupon_instance i LEFT JOIN coupon c ON c.id=i.coupon_id
         LEFT JOIN member m ON m.id=i.member_id${w}`, params)).c;
        const rows = await this.db.query(`SELECT i.*, c.name coupon_name, c.coupon_type, m.name member_name, m.phone member_phone
         FROM coupon_instance i LEFT JOIN coupon c ON c.id=i.coupon_id
         LEFT JOIN member m ON m.id=i.member_id${w}
        ORDER BY i.id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        return {
            records: rows.map((r) => ({
                id: Number(r.id), couponId: Number(r.coupon_id), couponName: r.coupon_name,
                couponType: Number(r.coupon_type), code: r.code,
                memberId: r.member_id ? Number(r.member_id) : null,
                memberName: r.member_name || '', memberPhone: r.member_phone || '',
                status: Number(r.status), receivedAt: r.received_at, startAt: r.start_at,
                expireAt: r.expire_at, usedAt: r.used_at, orderNo: r.order_no || '',
            })),
            total: Number(total), page, size,
        };
    }
    async memberCoupons(memberId) {
        const storeId = (0, context_1.currentStoreId)();
        if (!(memberId > 0))
            return { records: [] };
        const rows = await this.db.query(`SELECT i.*, c.name, c.coupon_type, c.scope_type, c.scope_ids, c.threshold_amount,
              c.face_value, c.discount_rate, c.max_discount, c.exchange_product_id, c.exchange_qty,
              c.stack_member, c.member_only, c.store_scope, c.store_ids, c.status cstatus
         FROM coupon_instance i JOIN coupon c ON c.id=i.coupon_id
        WHERE i.member_id=? AND i.status=1 AND c.is_deleted=0 AND c.status=1
        ORDER BY i.expire_at ASC, i.id ASC`, [memberId]);
        const now = Date.now();
        const records = rows.filter((r) => this.instanceUsable(r, now, storeId)).map((r) => ({
            instanceId: Number(r.id), code: r.code, couponId: Number(r.coupon_id), name: r.name,
            type: Number(r.coupon_type), scopeType: Number(r.scope_type),
            faceValue: Number(r.face_value || 0), threshold: Number(r.threshold_amount || 0),
            discountRate: Number(r.discount_rate || 100), maxDiscount: Number(r.max_discount || 0),
            exchangeProductId: r.exchange_product_id ? Number(r.exchange_product_id) : null,
            exchangeQty: Number(r.exchange_qty || 1),
            stackMember: Number(r.stack_member) === 1,
            expireAt: r.expire_at, label: this.labelOf(r),
        }));
        return { records };
    }
    quoteForInstance(instance, coupon, lines, isMember, storeId, cap) {
        const capAmt = cap && cap.gt(0) ? cap : null;
        if (cap && cap.lte(0))
            return null;
        const now = Date.now();
        if (!this.instanceUsable(instance, now, storeId))
            return null;
        if (!this.couponUsable(coupon, now))
            return null;
        if (Number(coupon.member_only) === 1 && !instance.member_id)
            return null;
        const scopeType = Number(coupon.scope_type) || 1;
        const scopeIds = String(coupon.scope_ids || '').split(',').map((x) => Number(x)).filter((n) => n > 0);
        const inScope = (l) => {
            if (scopeType === 1)
                return true;
            if (scopeType === 2)
                return l.categoryId != null && scopeIds.includes(Number(l.categoryId));
            if (scopeType === 3)
                return l.brandId != null && scopeIds.includes(Number(l.brandId));
            if (scopeType === 4)
                return scopeIds.includes(Number(l.productId));
            if (scopeType === 5)
                return l.supplierId != null && scopeIds.includes(Number(l.supplierId));
            return false;
        };
        const type = Number(coupon.coupon_type);
        const eligible = lines.filter(inScope).reduce((s, l) => s.add(l.amount), new decimal_js_1.default(0));
        if (eligible.lte(0))
            return null;
        if (type === 4) {
            const pid = Number(coupon.exchange_product_id || 0);
            const line = lines.find((l) => Number(l.productId) === pid);
            if (!line)
                return null;
            const qtyLimit = Math.min(Number(coupon.exchange_qty || 1), line.qty);
            if (qtyLimit <= 0)
                return null;
            const unit = line.amount.div(line.qty || 1);
            let discount = unit.mul(qtyLimit).toDecimalPlaces(2);
            if (capAmt && discount.gt(capAmt))
                discount = capAmt;
            return {
                couponId: Number(coupon.id), couponName: coupon.name, type, scopeType,
                discount, eligible,
                detail: `兑换券：免「商品#${pid}」${qtyLimit} 件，减 ¥${discount.toFixed(2)}`,
            };
        }
        const threshold = new decimal_js_1.default(coupon.threshold_amount || 0);
        if (eligible.lt(threshold))
            return null;
        if (type === 3) {
            const rate = new decimal_js_1.default(coupon.discount_rate || 100);
            if (!(rate.gt(0) && rate.lt(100)))
                return null;
            let discount = eligible.mul(new decimal_js_1.default(100).minus(rate)).div(100).toDecimalPlaces(2);
            const cap = new decimal_js_1.default(coupon.max_discount || 0);
            if (cap.gt(0) && discount.gt(cap))
                discount = cap;
            if (capAmt && discount.gt(capAmt))
                discount = capAmt;
            return {
                couponId: Number(coupon.id), couponName: coupon.name, type, scopeType, discount, eligible,
                detail: `${coupon.name}（${(rate.toNumber() / 10).toFixed(1)} 折）减 ¥${discount.toFixed(2)}`,
            };
        }
        const face = new decimal_js_1.default(coupon.face_value || 0);
        if (face.lte(0))
            return null;
        let discount = decimal_js_1.default.min(face, eligible).toDecimalPlaces(2);
        if (capAmt && discount.gt(capAmt))
            discount = capAmt;
        return {
            couponId: Number(coupon.id), couponName: coupon.name, type, scopeType, discount, eligible,
            detail: `${coupon.name} 减 ¥${discount.toFixed(2)}`,
        };
    }
    async preview(body) {
        const instanceId = Number(body?.couponInstanceId) || 0;
        const items = Array.isArray(body?.items) ? body.items : [];
        if (!instanceId || !items.length)
            return { record: null };
        const row = await this.db.one(`SELECT i.*, c.id cid, c.name, c.coupon_type, c.scope_type, c.scope_ids, c.threshold_amount,
              c.face_value, c.discount_rate, c.max_discount, c.exchange_product_id, c.exchange_qty,
              c.member_only, c.stack_member, c.store_scope, c.store_ids, c.status cstatus, c.is_deleted
         FROM coupon_instance i JOIN coupon c ON c.id=i.coupon_id WHERE i.id=?`, [instanceId]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '优惠券不存在');
        if (row.member_id && Number(row.stack_member) !== 1) {
            const policy = await (0, member_pricing_1.loadMemberPricePolicy)(this.db, Number(row.member_id));
            if (policy && Number(policy.mode) !== 0) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${row.name}」不能与会员优惠同享，换一张券或取消会员优惠`);
            }
        }
        const lines = await this.buildLines(items, this.db, (0, context_1.currentStoreId)());
        const quote = this.quoteForInstance(row, {
            ...row, id: row.cid, is_deleted: row.is_deleted,
        }, lines, !!row.member_id, (0, context_1.currentStoreId)());
        return { quote: quote ? { ...quote, discount: quote.discount.toNumber(), eligible: quote.eligible.toNumber() } : null };
    }
    async resolveForOrder(tx, instanceId, memberId, lines, storeId, memberBenefit = false, cap) {
        const row = await tx.one(`SELECT i.*, c.id cid, c.name, c.coupon_type, c.scope_type, c.scope_ids, c.threshold_amount,
              c.face_value, c.discount_rate, c.max_discount, c.exchange_product_id, c.exchange_qty,
              c.member_only, c.stack_member, c.store_scope, c.store_ids, c.status cstatus, c.is_deleted
         FROM coupon_instance i JOIN coupon c ON c.id=i.coupon_id WHERE i.id=? FOR UPDATE`, [instanceId]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '优惠券不存在');
        if (Number(row.status) !== 1)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '这张券已使用或已失效');
        if (row.member_id && Number(row.member_id) !== Number(memberId || 0)) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '这张券不属于当前会员');
        }
        if (memberBenefit && Number(row.stack_member) !== 1) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${row.name}」不能与会员优惠同享，请先取消会员优惠或换一张券`);
        }
        const quote = this.quoteForInstance(row, { ...row, id: row.cid }, lines, !!memberId, storeId, cap);
        if (!quote)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '当前订单不满足这张券的使用条件');
        if (cap != null && quote.discount.lte(0)) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${row.name}」在本单已无可抵扣金额（前面的券已抵完），请去掉这张券`);
        }
        return { quote, instanceId: Number(row.id), couponName: row.name };
    }
    async markUsed(tx, instanceId, orderId, orderNo, storeId) {
        const r = await tx.execute(`UPDATE coupon_instance SET status=2, used_at=NOW(), order_id=?, order_no=?, used_store_id=?
        WHERE id=? AND status=1`, [orderId, orderNo, storeId, instanceId]);
        if (!r.affectedRows) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该优惠券已被核销或已失效，请重新选券后再结算');
        }
    }
    async revertByOrder(tx, orderId) {
        await tx.execute(`UPDATE coupon_instance SET status=1, used_at=NULL, order_id=NULL, order_no=NULL, used_store_id=NULL
        WHERE order_id=? AND status=2`, [orderId]);
        await tx.execute(`UPDATE coupon_code SET status=1, used_at=NULL, order_id=NULL, order_no=NULL, used_store_id=NULL
        WHERE order_id=? AND status=2`, [orderId]);
    }
    async scopeNames(scopeType, ids) {
        const idList = String(ids || '').split(',').map((x) => Number(x)).filter((n) => n > 0);
        if (!idList.length)
            return { records: [] };
        const map = { 2: 'product_category', 3: 'brand', 4: 'product', 5: 'supplier' };
        const table = map[Number(scopeType)];
        if (!table)
            return { records: [] };
        const rows = await this.db.query(`SELECT id, name FROM ${table} WHERE id IN (${idList.map(() => '?').join(',')})`, idList);
        return { records: rows.map((r) => ({ id: Number(r.id), name: r.name })) };
    }
    async expireStale() {
        await this.db.execute("UPDATE coupon_instance SET status=3 WHERE status=1 AND expire_at IS NOT NULL AND expire_at < NOW()");
        await this.db.execute("UPDATE coupon_code SET status=4 WHERE status=1 AND expire_at IS NOT NULL AND expire_at < NOW()");
    }
    async genCodes(id, body) {
        const c = await this.db.one('SELECT * FROM coupon WHERE id=? AND is_deleted=0', [id]);
        if (!c)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '优惠券不存在');
        if (Number(c.status) !== 1)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '优惠券已停用，不能生成券号');
        const count = Math.min(2000, Math.max(1, Number(body?.count) || 50));
        const len = Math.min(12, Math.max(8, Number(body?.codeLen) || Number(c.code_len) || 10));
        const needPwd = body?.needPassword != null ? !!body.needPassword : Number(c.need_password) === 1;
        const pwdLen = Math.min(8, Math.max(3, Number(body?.passwordLen) || Number(c.password_len) || 4));
        const batchNo = 'B' + new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14) + String(Math.floor(Math.random() * 90) + 10);
        const storeId = Number(body?.storeId) || 0;
        if (storeId > 0)
            (0, context_1.assertStoreAccess)(storeId);
        const now = new Date();
        const expireAt = Number(c.valid_type) === 2
            ? new Date(now.getTime() + (Math.max(0, Number(c.delay_days) || 0) + Math.max(1, Number(c.valid_days) || 30)) * 86400000)
            : (c.end_date ? new Date(this.dateStr(c.end_date) + 'T23:59:59') : null);
        const startAt = Number(c.valid_type) === 2
            ? new Date(now.getTime() + Math.max(0, Number(c.delay_days) || 0) * 86400000) : now;
        const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} `
            + `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
        const startStr = fmt(startAt);
        const expireStr = expireAt ? fmt(expireAt) : null;
        const codes = [];
        const seen = new Set();
        let guard = 0;
        while (codes.length < count && guard < count * 30) {
            guard += 1;
            const code = this.randomDigits(len);
            if (seen.has(code))
                continue;
            if (await this.db.one('SELECT id FROM coupon_code WHERE code=?', [code]))
                continue;
            seen.add(code);
            codes.push({ code, password: needPwd ? this.randomDigits(pwdLen) : null });
        }
        if (!codes.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '券号生成失败，请重试');
        const chunk = 200;
        for (let i = 0; i < codes.length; i += chunk) {
            const part = codes.slice(i, i + chunk);
            const values = part.map(() => '(?,?,?,?,?,1,?,?,?,?)').join(',');
            const params = [];
            part.forEach((x) => {
                params.push(Number(c.id), storeId, batchNo, x.code, x.password, startStr, expireStr, null, fmt(now));
            });
            await this.db.execute(`INSERT INTO coupon_code (coupon_id, store_id, batch_no, code, password, status, start_at, expire_at, remark, created_at)
         VALUES ${values}`, params);
        }
        await this.db.execute('UPDATE coupon SET code_mode=2, need_password=?, code_prefix=?, code_len=?, password_len=? WHERE id=?', [needPwd ? 1 : 0, '', len, pwdLen, Number(c.id)]);
        return { batchNo, count: codes.length, needPassword: needPwd, codes, couponName: c.name, expireAt: expireStr, codeLen: len, digitsOnly: true };
    }
    async codeBarcodes(codes) {
        const list = (Array.isArray(codes) ? codes : []).map((x) => String(x || '').trim().toUpperCase())
            .filter((x) => /^[A-Z0-9]{4,20}$/.test(x)).slice(0, 300);
        if (!list.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '没有需要打条码的券号');
        const items = [];
        for (const code of list) {
            try {
                const buf = await bwipjs.toBuffer({
                    bcid: 'code128', text: code, scale: 2, height: 12,
                    includetext: false, backgroundcolor: 'FFFFFF', paddingwidth: 4, paddingheight: 2,
                });
                items.push({ code, png: 'data:image/png;base64,' + buf.toString('base64') });
            }
            catch {
                items.push({ code, png: '' });
            }
        }
        return { items };
    }
    async listCodes(id, query) {
        await this.expireStale();
        const page = Math.max(1, Number(query?.page) || 1);
        const size = Math.min(500, Math.max(1, Number(query?.size) || 50));
        const where = ['k.coupon_id=?'];
        const params = [id];
        if (query?.batchNo) {
            where.push('k.batch_no=?');
            params.push(String(query.batchNo));
        }
        if (query?.status !== undefined && query?.status !== '') {
            where.push('k.status=?');
            params.push(Number(query.status));
        }
        if (query?.keyword) {
            where.push('(k.code LIKE ? OR k.order_no LIKE ?)');
            params.push(`%${query.keyword}%`, `%${query.keyword}%`);
        }
        const w = where.join(' AND ');
        const total = Number((await this.db.one(`SELECT COUNT(*) c FROM coupon_code k WHERE ${w}`, params))?.c || 0);
        const rows = await this.db.query(`SELECT k.*, m.name member_name, m.phone member_phone,
              DATE_FORMAT(k.start_at,'%Y-%m-%d %H:%i') start_at_s,
              DATE_FORMAT(k.expire_at,'%Y-%m-%d %H:%i') expire_at_s,
              DATE_FORMAT(k.used_at,'%Y-%m-%d %H:%i') used_at_s,
              DATE_FORMAT(k.created_at,'%Y-%m-%d %H:%i') created_at_s
         FROM coupon_code k LEFT JOIN member m ON m.id=k.member_id
        WHERE ${w} ORDER BY k.id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        const stat = await this.db.one(`SELECT COUNT(*) total,
              SUM(status=1) unused, SUM(status=2) used, SUM(status=3) voided, SUM(status=4) expired
         FROM coupon_code WHERE coupon_id=?`, [id]);
        return {
            records: rows.map((r) => ({
                id: Number(r.id), code: r.code, password: r.password, status: Number(r.status),
                batchNo: r.batch_no, memberName: r.member_name || '', memberPhone: r.member_phone || '',
                startAt: r.start_at_s, expireAt: r.expire_at_s, usedAt: r.used_at_s,
                orderNo: r.order_no || '', createdAt: r.created_at_s,
            })),
            total, page, size,
            batches: await this.db.query('SELECT batch_no, COUNT(*) n, SUM(status=2) used FROM coupon_code WHERE coupon_id=? GROUP BY batch_no ORDER BY batch_no DESC LIMIT 50', [id]),
            stat: {
                total: Number(stat?.total || 0), unused: Number(stat?.unused || 0),
                used: Number(stat?.used || 0), voided: Number(stat?.voided || 0), expired: Number(stat?.expired || 0),
            },
            instanceStatus: exports.INSTANCE_STATUS,
        };
    }
    async voidCode(codeId) {
        const r = await this.db.one('SELECT * FROM coupon_code WHERE id=?', [codeId]);
        if (!r)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '券码不存在');
        if (Number(r.status) === 2)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '这张券已核销，不能作废');
        await this.db.execute("UPDATE coupon_code SET status=3, remark='手工作废' WHERE id=?", [codeId]);
        return { id: codeId };
    }
    async voidBatch(id, batchNo) {
        const res = await this.db.execute('UPDATE coupon_code SET status=3, remark=? WHERE coupon_id=? AND batch_no=? AND status=1', ['整批作废', id, batchNo]);
        return { batchNo, voided: Number(res?.affectedRows || 0) };
    }
    async lookupByCode(code, password, items) {
        const raw = String(code || '').trim().toUpperCase();
        if (!raw)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请输入券号');
        const row = await this.db.one(`SELECT k.*, c.id cid, c.name, c.coupon_type, c.scope_type, c.scope_ids, c.threshold_amount,
              c.face_value, c.discount_rate, c.max_discount, c.exchange_product_id, c.exchange_qty,
              c.member_only, c.stack_member, c.store_scope, c.store_ids, c.status cstatus, c.is_deleted,
              c.valid_type, c.start_date, c.end_date
         FROM coupon_code k JOIN coupon c ON c.id=k.coupon_id WHERE k.code=?`, [raw]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '券号不存在，请核对后重新输入');
        const storeId = (0, context_1.currentStoreId)();
        const now = Date.now();
        if (Number(row.is_deleted) === 1 || Number(row.cstatus) !== 1)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '这张券已停用或已删除');
        if (Number(row.status) !== 1) {
            const map = { 2: '这张券已经核销过了', 3: '这张券已作废', 4: '这张券已过期' };
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, map[Number(row.status)] || '这张券不可用');
        }
        if (row.expire_at && new Date(row.expire_at).getTime() < now)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '这张券已过期');
        if (row.start_at && new Date(row.start_at).getTime() > now)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '这张券还没到生效时间');
        const scope = Number(row.store_scope || 1);
        if (scope === 2) {
            const ids = String(row.store_ids || '').split(',').map((x) => Number(x)).filter((n) => n > 0);
            if (ids.length && !ids.includes(Number(storeId)))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '这张券不能在本门店使用');
        }
        const needPwd = !!row.password;
        if (needPwd) {
            if (password == null || String(password).trim() === '') {
                return {
                    needPassword: true, code: raw, couponId: Number(row.cid), couponName: row.name,
                    type: Number(row.coupon_type), scopeType: Number(row.scope_type), label: this.labelOf(row),
                    expireAt: row.expire_s || row.expire_at, exchangeProduct: null, quote: null,
                };
            }
            if (String(password).trim() !== String(row.password).trim()) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '券密码不正确');
            }
        }
        let exchangeProduct = null;
        if (Number(row.coupon_type) === 4 && row.exchange_product_id) {
            const p = await this.db.one('SELECT id, name, spec, packing_unit, sale_price, barcode FROM product WHERE id=?', [Number(row.exchange_product_id)]);
            if (p) {
                await (0, store_price_1.applyStorePrices)(this.db, Number(storeId) || 0, [p]);
                exchangeProduct = {
                    productId: Number(p.id), name: p.name, spec: p.spec || '', unitName: p.packing_unit || '',
                    price: Number(p.sale_price || 0), qty: Number(row.exchange_qty || 1),
                };
            }
        }
        const lines = items && items.length ? await this.buildLines(items, this.db, storeId) : [];
        const quote = lines.length ? this.quoteForInstance(row, { ...row, id: row.cid }, lines, !!row.member_id, storeId) : null;
        return {
            needPassword: false, code: raw, couponId: Number(row.cid), couponName: row.name,
            type: Number(row.coupon_type), scopeType: Number(row.scope_type), label: this.labelOf(row),
            threshold: Number(row.threshold_amount || 0), faceValue: Number(row.face_value || 0),
            discountRate: Number(row.discount_rate || 100), maxDiscount: Number(row.max_discount || 0),
            stackMember: Number(row.stack_member) === 1, memberOnly: Number(row.member_only) === 1,
            expireAt: row.expire_s || row.expire_at, exchangeProduct,
            quote: quote ? { ...quote, discount: quote.discount.toNumber(), eligible: quote.eligible.toNumber() } : null,
        };
    }
    async resolveForOrderByCode(tx, code, password, memberId, lines, storeId, memberBenefit = false) {
        const raw = String(code || '').trim().toUpperCase();
        const row = await tx.one(`SELECT k.*, c.id cid, c.name, c.coupon_type, c.scope_type, c.scope_ids, c.threshold_amount,
              c.face_value, c.discount_rate, c.max_discount, c.exchange_product_id, c.exchange_qty,
              c.member_only, c.stack_member, c.store_scope, c.store_ids, c.status cstatus, c.is_deleted,
              c.valid_type, c.start_date, c.end_date
         FROM coupon_code k JOIN coupon c ON c.id=k.coupon_id WHERE k.code=? FOR UPDATE`, [raw]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '券号不存在');
        if (Number(row.status) !== 1)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '这张券已使用或已失效');
        if (row.password && String(password || '').trim() !== String(row.password).trim()) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '券密码不正确');
        }
        if (memberBenefit && Number(row.stack_member) !== 1) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${row.name}」不能与会员优惠同享，请先取消会员优惠`);
        }
        const quote = this.quoteForInstance(row, { ...row, id: row.cid }, lines, !!memberId, storeId);
        if (!quote)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '当前订单不满足这张券的使用条件');
        return { quote, codeId: Number(row.id), couponName: row.name, code: raw };
    }
    async markUsedByCode(tx, codeId, orderId, orderNo, storeId, memberId) {
        await tx.execute(`UPDATE coupon_code SET status=2, used_at=NOW(), order_id=?, order_no=?, used_store_id=?, member_id=IFNULL(member_id, ?)
        WHERE id=? AND status=1`, [orderId, orderNo, storeId, memberId, codeId]);
    }
    randomDigits(len) {
        let s = '';
        for (let i = 0; i < Math.max(1, len); i += 1)
            s += String(Math.floor(Math.random() * 10));
        return s;
    }
    async buildLines(items, db, storeId = 0) {
        const ids = [...new Set(items.map((i) => Number(i.productId || 0)).filter((n) => n > 0))];
        if (!ids.length)
            return [];
        const marks = ids.map(() => '?').join(',');
        const ps = await db.query(`SELECT id, sale_price, member_price, member_price1, member_price2, member_price3, category_id, brand_id, supplier_id
         FROM product WHERE id IN (${marks})`, ids);
        await (0, store_price_1.applyStorePrices)(db, Number(storeId) || 0, ps);
        const byId = new Map(ps.map((p) => [Number(p.id), p]));
        return items.map((i) => {
            const p = byId.get(Number(i.productId || 0));
            const qty = Number(i.qty || 0);
            const price = i.price != null ? Number(i.price) : Number(p?.sale_price || 0);
            return {
                productId: Number(i.productId || 0),
                categoryId: p?.category_id != null ? Number(p.category_id) : null,
                brandId: p?.brand_id != null ? Number(p.brand_id) : null,
                supplierId: p?.supplier_id != null ? Number(p.supplier_id) : null,
                qty,
                amount: new decimal_js_1.default(price).mul(qty),
            };
        });
    }
    instanceUsable(r, now, storeId) {
        if (Number(r.status) !== 1)
            return false;
        if (r.expire_at && new Date(r.expire_at).getTime() < now)
            return false;
        if (r.start_at && new Date(r.start_at).getTime() > now)
            return false;
        const scope = Number(r.store_scope || 1);
        if (scope === 2) {
            const ids = String(r.store_ids || '').split(',').map((x) => Number(x)).filter((n) => n > 0);
            if (ids.length && !ids.includes(Number(storeId)))
                return false;
        }
        return true;
    }
    couponUsable(c, now) {
        if (Number(c.is_deleted) === 1)
            return false;
        if (c.cstatus != null && Number(c.cstatus) !== 1)
            return false;
        if (Number(c.valid_type) === 1) {
            const s = c.start_date ? new Date(this.dateStr(c.start_date) + 'T00:00:00').getTime() : null;
            const e = c.end_date ? new Date(this.dateStr(c.end_date) + 'T23:59:59').getTime() : null;
            if (s && now < s)
                return false;
            if (e && now > e)
                return false;
        }
        return true;
    }
    async insertInstances(c, memberId, qty, now, storeId) {
        let ok = 0;
        for (let i = 0; i < qty; i += 1) {
            if (Number(c.total_qty) > 0) {
                const issued = await this.db.one('SELECT COUNT(*) n FROM coupon_instance WHERE coupon_id=?', [c.id]);
                if (Number(issued?.n || 0) >= Number(c.total_qty))
                    break;
            }
            const startAt = Number(c.valid_type) === 2
                ? new Date(now.getTime() + Math.max(0, Number(c.delay_days) || 0) * 86400000) : now;
            const expireAt = Number(c.valid_type) === 2
                ? new Date(startAt.getTime() + Math.max(1, Number(c.valid_days) || 30) * 86400000)
                : (c.end_date ? new Date(this.dateStr(c.end_date) + 'T23:59:59') : null);
            await this.db.insert('coupon_instance', {
                coupon_id: c.id, store_id: storeId, member_id: memberId,
                code: this.genCode(c.id), status: 1, received_at: now,
                start_at: startAt, expire_at: expireAt,
            });
            ok += 1;
        }
        return ok;
    }
    dateStr(v) {
        if (!v)
            return '';
        if (v instanceof Date) {
            const m = String(v.getMonth() + 1).padStart(2, '0');
            const d = String(v.getDate()).padStart(2, '0');
            return v.getFullYear() + '-' + m + '-' + d;
        }
        return String(v).slice(0, 10);
    }
    genCode(couponId) {
        const rand = Math.floor(Math.random() * 1e8).toString().padStart(8, '0');
        return `${String(couponId).padStart(3, '0')}${Date.now().toString().slice(-8)}${rand}`;
    }
    async pickMembers(body) {
        const storeId = (0, context_1.currentStoreId)();
        if (Array.isArray(body?.memberIds) && body.memberIds.length) {
            const ids = body.memberIds.map((x) => Number(x)).filter((n) => n > 0);
            if (!ids.length)
                return [];
            const marks = ids.map(() => '?').join(',');
            const rows = await this.db.query(`SELECT id FROM member WHERE id IN (${marks}) AND is_deleted=0 AND (store_id=? OR store_id=0)`, [...ids, storeId]);
            return rows.map((r) => Number(r.id));
        }
        if (Number(body?.memberCategoryId) > 0) {
            const rows = await this.db.query(`SELECT id FROM member WHERE is_deleted=0 AND member_category_id=? AND (store_id=? OR store_id=0)`, [Number(body.memberCategoryId), storeId]);
            return rows.map((r) => Number(r.id));
        }
        if (body?.all) {
            const rows = await this.db.query('SELECT id FROM member WHERE is_deleted=0 AND status=1 AND (store_id=? OR store_id=0)', [storeId]);
            return rows.map((r) => Number(r.id));
        }
        return [];
    }
    async pickCode(input) {
        if (input) {
            if (!/^[A-Za-z0-9_-]{1,20}$/.test(input))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '券编码只能是 1-20 位字母、数字、_ 或 -');
            if (await this.db.one('SELECT id FROM coupon WHERE code=?', [input])) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '券编码已被占用');
            }
            return input;
        }
        const rows = await this.db.query("SELECT code FROM coupon WHERE code LIKE 'CP%'");
        let max = 0;
        rows.forEach((r) => {
            const m = String(r.code || '').match(/^CP(\d+)$/);
            if (m)
                max = Math.max(max, Number(m[1]));
        });
        return `CP${String(max + 1).padStart(3, '0')}`;
    }
    async normalize(body) {
        const name = String(body?.name ?? '').trim();
        if (!name)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '券名称不能为空');
        if (name.length > 80)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '券名称最多 80 个字');
        const type = [1, 2, 3, 4].includes(Number(body?.couponType)) ? Number(body.couponType) : 1;
        const scopeType = [1, 2, 3, 4, 5].includes(Number(body?.scopeType)) ? Number(body.scopeType) : 1;
        const scopeIds = scopeType === 1 ? [] : (Array.isArray(body?.scopeIds) ? body.scopeIds : String(body?.scopeIds ?? '').split(','))
            .map((x) => Number(x)).filter((n) => n > 0);
        if (scopeType !== 1 && !scopeIds.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择券的适用范围');
        if (type === 2 && scopeType === 1)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '单品券需要限定适用的商品范围');
        const threshold = Math.max(0, Number(body?.thresholdAmount) || 0);
        const faceValue = Math.max(0, Number(body?.faceValue) || 0);
        let discountRate = Number(body?.discountRate);
        const maxDiscount = Math.max(0, Number(body?.maxDiscount) || 0);
        if (type === 1 || type === 2) {
            if (faceValue <= 0)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, type === 1 ? '代金券请填写抵扣金额' : '单品券请填写抵扣金额');
        }
        if (type === 3) {
            if (!(discountRate > 0 && discountRate < 100))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '折扣券折扣率需在 0~100 之间（85 表示 8.5 折）');
        }
        else
            discountRate = 100;
        let exchangeProductId = null;
        let exchangeQty = 1;
        if (type === 4) {
            exchangeProductId = Number(body?.exchangeProductId) || null;
            if (!exchangeProductId)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '兑换券请选择可兑换的商品');
            exchangeQty = Math.max(0.001, Number(body?.exchangeQty) || 1);
            const p = await this.db.one('SELECT id FROM product WHERE id=? AND is_deleted=0', [exchangeProductId]);
            if (!p)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '兑换的商品不存在');
        }
        const validType = Number(body?.validType) === 2 ? 2 : 1;
        let startDate = null;
        let endDate = null;
        if (validType === 1) {
            startDate = body?.startDate ? String(body.startDate).slice(0, 10) : null;
            endDate = body?.endDate ? String(body.endDate).slice(0, 10) : null;
            if (!startDate || !endDate)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请设置券的生效与失效日期');
            if (startDate > endDate)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '失效日期不能早于生效日期');
        }
        const hasExchangePoints = body?.exchangePoints !== undefined && body?.exchangePoints !== null && body?.exchangePoints !== '';
        const exchangePoints = hasExchangePoints ? Math.max(0, Math.min(999999, Number(body.exchangePoints) || 0)) : undefined;
        const hasSalePrice = body?.salePrice !== undefined && body?.salePrice !== null && body?.salePrice !== '';
        const salePrice = hasSalePrice ? new decimal_js_1.default(Math.max(0, Number(body.salePrice) || 0)).toDecimalPlaces(2).toFixed(2) : undefined;
        const storeScope = Number(body?.storeScope) === 2 ? 2 : 1;
        const storeIds = storeScope === 2
            ? (Array.isArray(body?.storeIds) ? body.storeIds : String(body?.storeIds ?? '').split(','))
                .map((x) => Number(x)).filter((n) => n > 0)
            : [];
        if (storeScope === 2 && !storeIds.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择券可用的机构');
        storeIds.forEach((n) => (0, context_1.assertStoreAccess)(n));
        return {
            name,
            coupon_type: type,
            scope_type: scopeType,
            scope_ids: scopeIds.join(','),
            threshold_amount: threshold.toFixed(2),
            face_value: faceValue.toFixed(2),
            discount_rate: Number(discountRate || 100).toFixed(2),
            max_discount: maxDiscount.toFixed(2),
            exchange_product_id: exchangeProductId,
            exchange_qty: String(exchangeQty),
            valid_type: validType,
            start_date: startDate,
            end_date: endDate,
            delay_days: Math.max(0, Number(body?.delayDays) || 0),
            valid_days: Math.max(1, Number(body?.validDays) || 30),
            total_qty: Math.max(0, Number(body?.totalQty) || 0),
            per_member_limit: Math.max(0, Number(body?.perMemberLimit) || 0),
            store_scope: storeScope,
            store_ids: storeIds.join(','),
            ...(exchangePoints === undefined ? {} : { exchange_points: exchangePoints }),
            ...(salePrice === undefined ? {} : { sale_price: salePrice }),
            member_only: body?.memberOnly === false ? 0 : 1,
            stack_member: body?.stackMember ? 1 : 0,
            code_mode: Number(body?.codeMode) === 2 ? 2 : 1,
            need_password: body?.needPassword ? 1 : 0,
            code_prefix: String(body?.codePrefix ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8),
            code_len: Math.min(18, Math.max(6, Number(body?.codeLen) || 10)),
            password_len: Math.min(8, Math.max(3, Number(body?.passwordLen) || 4)),
            remark: String(body?.remark ?? '').trim().slice(0, 200) || null,
            status: Number(body?.status) === 0 ? 0 : 1,
        };
    }
    labelOf(r) {
        const type = Number(r.coupon_type);
        if (type === 3)
            return `${(Number(r.discount_rate) / 10).toFixed(1)} 折`;
        if (type === 4)
            return '兑换指定商品';
        return `减 ¥${Number(r.face_value || 0).toFixed(2)}`;
    }
    vo(r) {
        return {
            id: Number(r.id), code: r.code, name: r.name,
            couponType: Number(r.coupon_type), scopeType: Number(r.scope_type),
            scopeIds: String(r.scope_ids || '').split(',').map((x) => Number(x)).filter((n) => n > 0),
            thresholdAmount: Number(r.threshold_amount || 0), faceValue: Number(r.face_value || 0),
            discountRate: Number(r.discount_rate || 100), maxDiscount: Number(r.max_discount || 0),
            exchangeProductId: r.exchange_product_id ? Number(r.exchange_product_id) : null,
            exchangeQty: Number(r.exchange_qty || 1),
            validType: Number(r.valid_type), startDate: this.dateStr(r.start_date) || null, endDate: this.dateStr(r.end_date) || null,
            delayDays: Number(r.delay_days || 0), validDays: Number(r.valid_days || 30),
            totalQty: Number(r.total_qty || 0), perMemberLimit: Number(r.per_member_limit || 0),
            exchangePoints: Number(r.exchange_points || 0),
            salePrice: Number(r.sale_price || 0),
            storeScope: Number(r.store_scope || 1),
            storeIds: String(r.store_ids || '').split(',').map((x) => Number(x)).filter((n) => n > 0),
            memberOnly: Number(r.member_only) === 1, stackMember: Number(r.stack_member) === 1,
            codeMode: Number(r.code_mode || 1), needPassword: Number(r.need_password) === 1,
            codePrefix: r.code_prefix || '', codeLen: Number(r.code_len || 10),
            passwordLen: Number(r.password_len || 4),
            codeTotal: Number(r.code_total || 0), codeUsed: Number(r.code_used || 0),
            remark: r.remark || '', status: Number(r.status),
            issued: Number(r.issued || 0), usedCount: Number(r.used_cnt || 0), unusedCount: Number(r.unused_cnt || 0),
        };
    }
};
exports.CouponService = CouponService;
exports.CouponService = CouponService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService])
], CouponService);
//# sourceMappingURL=coupon.service.js.map