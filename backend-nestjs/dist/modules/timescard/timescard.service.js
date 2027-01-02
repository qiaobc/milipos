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
exports.TimesCardService = exports.CARD_LOG = exports.CARD_STATUS = void 0;
const common_1 = require("@nestjs/common");
const decimal_js_1 = __importDefault(require("decimal.js"));
const db_1 = require("../../infra/db");
const sequence_1 = require("../../infra/sequence");
const result_1 = require("../../common/result");
const context_1 = require("../../common/context");
const datetime_1 = require("../../common/datetime");
exports.CARD_STATUS = {
    NORMAL: 1, FROZEN: 2, USED_UP: 3, EXPIRED: 4, REFUNDED: 5, VOID: 6,
};
exports.CARD_LOG = {
    ISSUE: 1, VERIFY: 2, REVERSE: 3, REFUND: 4, DELAY: 5,
    FREEZE: 6, UNFREEZE: 7, TRANSFER_OUT: 8, TRANSFER_IN: 9, RENEW: 10, ADJUST: 11, VOID: 12,
};
const CARD_STATUS_TEXT = {
    1: '正常', 2: '已冻结', 3: '已用完', 4: '已过期', 5: '已退款', 6: '已作废',
};
const LOG_TEXT = {
    1: '发卡', 2: '核销', 3: '撤销核销', 4: '退款清零', 5: '延期',
    6: '冻结', 7: '解冻', 8: '转让转出', 9: '转让转入', 10: '续卡', 11: '调整次数', 12: '过期作废',
};
function money(v, dp = 2) {
    return new decimal_js_1.default(v ?? 0).toDecimalPlaces(dp).toString();
}
let TimesCardService = class TimesCardService {
    db;
    seq;
    constructor(db, seq) {
        this.db = db;
        this.seq = seq;
    }
    async configs() {
        const rows = await this.db.query("SELECT config_key k, config_value v FROM sys_config WHERE store_id=0 AND config_key LIKE 'timescard.%'");
        const map = {};
        for (const r of rows)
            map[r.k] = r.v;
        return {
            revenueMode: map['timescard.revenue_mode'] || 'sale',
            refundFeeRate: Number(map['timescard.refund_fee_rate'] || 0),
            expireVoidDays: Number(map['timescard.expire_void_days'] || 0),
            alertDays: Number(map['timescard.alert_days'] || 7),
            pointsEnabled: map['timescard.points_enabled'] === '1',
            upgradeEnabled: map['timescard.upgrade_enabled'] === '1',
            needStaff: map['timescard.need_staff'] === '1',
        };
    }
    async saveConfigs(body) {
        (0, context_1.requirePerm)('member:timescard:manage', '次卡参数');
        const pairs = [
            ['timescard.revenue_mode', String(body?.revenueMode || 'sale'), '次卡收入口径'],
            ['timescard.refund_fee_rate', String(Number(body?.refundFeeRate ?? 0)), '次卡退款手续费比例(%)'],
            ['timescard.expire_void_days', String(Number(body?.expireVoidDays ?? 0)), '过期N天自动作废'],
            ['timescard.alert_days', String(Number(body?.alertDays ?? 7)), '到期前N天提醒'],
            ['timescard.points_enabled', body?.pointsEnabled ? '1' : '0', '核销是否计积分'],
            ['timescard.upgrade_enabled', body?.upgradeEnabled ? '1' : '0', '核销是否参与升级'],
            ['timescard.need_staff', body?.needStaff ? '1' : '0', '核销是否必选技师'],
        ];
        for (const [k, v, r] of pairs) {
            await this.db.execute(`INSERT INTO sys_config (store_id, config_key, config_value, remark) VALUES (0,?,?,?)
         ON DUPLICATE KEY UPDATE config_value=VALUES(config_value)`, [k, v, r]);
        }
        return this.configs();
    }
    async templateList(q) {
        (0, context_1.requirePerm)('member:timescard:template', '次卡模板');
        const page = Math.max(1, Number(q?.page) || 1);
        const size = Math.min(200, Math.max(1, Number(q?.size) || 20));
        const where = ['t.is_deleted=0'];
        const params = [];
        const storeId = (0, context_1.scopeStoreId)();
        if (storeId) {
            where.push('(t.store_id=0 OR t.store_id=?)');
            params.push(storeId);
        }
        if (q?.keyword) {
            where.push('t.card_name LIKE ?');
            params.push(`%${q.keyword}%`);
        }
        if (q?.cardType) {
            where.push('t.card_type=?');
            params.push(Number(q.cardType));
        }
        if (q?.status !== '' && q?.status != null) {
            where.push('t.status=?');
            params.push(Number(q.status));
        }
        const w = `WHERE ${where.join(' AND ')}`;
        const total = await this.db.one(`SELECT COUNT(*) c FROM member_times_card_template t ${w}`, params);
        const rows = await this.db.query(`SELECT t.*, (SELECT COUNT(*) FROM member_times_card c WHERE c.template_id=t.id AND c.is_deleted=0) sold
       FROM member_times_card_template t ${w}
       ORDER BY t.id DESC LIMIT ${size} OFFSET ${(page - 1) * size}`, params);
        return { records: rows.map((r) => this.templateVO(r)), total: Number(total?.c || 0), page, size };
    }
    async templateDetail(id) {
        (0, context_1.requirePerm)('member:timescard:template', '次卡模板');
        const t = await this.db.one('SELECT * FROM member_times_card_template WHERE id=? AND is_deleted=0', [id]);
        if (!t)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '次卡模板不存在');
        const items = await this.db.query('SELECT * FROM member_times_card_template_item WHERE template_id=? ORDER BY sort, id', [id]);
        return { ...this.templateVO(t), items: items.map((i) => this.templateItemVO(i)) };
    }
    async templateSave(body, id) {
        (0, context_1.requirePerm)('member:timescard:manage', '维护次卡模板');
        const storeId = (0, context_1.currentStoreId)();
        const name = String(body?.cardName || '').trim();
        if (!name)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请填写次卡名称');
        if (name.length > 50)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '次卡名称最多 50 字');
        const cardType = Number(body?.cardType);
        if (![1, 2, 3, 4].includes(cardType))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '次卡类型不正确');
        if (cardType === 4)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '计时卡本期暂未开放，请先做计次卡');
        const salePrice = new decimal_js_1.default(body?.salePrice ?? 0);
        if (salePrice.lt(0))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '售价不能为负数');
        const rawItems = Array.isArray(body?.items) ? body.items : [];
        if ((cardType === 1 || cardType === 2) && !rawItems.length) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请至少选择一个服务项目');
        }
        if (cardType === 1 && rawItems.length > 1) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '单项次卡只能绑定一个服务项目');
        }
        const items = [];
        for (const it of rawItems) {
            const productId = Number(it?.productId);
            const times = Number(it?.times);
            if (!productId)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择服务项目');
            if (!Number.isInteger(times) || times <= 0)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '项目次数必须是正整数');
            const p = await this.db.one('SELECT id,name,stock_manage,status,is_deleted FROM product WHERE id=?', [productId]);
            if (!p || Number(p.is_deleted) === 1)
                throw new result_1.BizException(result_1.Code.PRODUCT_NOT_FOUND, '服务项目不存在');
            if (Number(p.stock_manage) === 1) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${p.name}」是管理库存的商品，次卡只能绑定服务类项目`);
            }
            if ([4, 5].includes(Number(p.status)))
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${p.name}」已停售，不能绑定`);
            if (items.some((x) => x.productId === productId)) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${p.name}」重复选择，请合并次数`);
            }
            items.push({ productId, productName: p.name, times });
        }
        const totalTimes = items.length ? items.reduce((s, x) => s + x.times, 0) : Number(body?.totalTimes ?? 0);
        if (!Number.isInteger(totalTimes) || totalTimes <= 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '总次数必须是正整数');
        if (salePrice.gt(0) && totalTimes <= 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '有售价的次卡必须设置次数');
        const unitPrice = new decimal_js_1.default(salePrice).div(totalTimes).toDecimalPlaces(4);
        const expiryType = Number(body?.expiryType ?? 1);
        if (![1, 2, 3].includes(expiryType))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '有效期类型不正确');
        const expiryDays = expiryType === 1 ? Number(body?.expiryDays ?? 0) : null;
        if (expiryType === 1 && (!Number.isInteger(expiryDays) || expiryDays <= 0)) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请填写有效期天数');
        }
        const validFrom = expiryType === 2 ? String(body?.validFrom || '') || null : null;
        const validTo = expiryType === 2 ? String(body?.validTo || '') || null : null;
        if (expiryType === 2 && (!validFrom || !validTo))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择固定有效期区间');
        if (expiryType === 2 && validFrom > validTo)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '开始日期不能晚于结束日期');
        const dailyLimit = Number(body?.dailyLimit ?? 0);
        const useInterval = Number(body?.useInterval ?? 0);
        if (!Number.isInteger(dailyLimit) || dailyLimit < 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '每日上限不能为负数');
        if (!Number.isInteger(useInterval) || useInterval < 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '使用间隔不能为负数');
        const storeScope = Number(body?.storeScope ?? 1) === 2 ? 2 : 1;
        const storeIds = storeScope === 2 ? String(body?.storeIds || '').trim() : '';
        if (storeScope === 2 && !storeIds)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择适用门店');
        String(storeIds).split(',').map((x) => Number(x)).filter((n) => n > 0)
            .forEach((n) => (0, context_1.assertStoreAccess)(n));
        const levelScope = Number(body?.levelScope ?? 1) === 2 ? 2 : 1;
        const levelIds = levelScope === 2 ? String(body?.levelIds || '').trim() : '';
        if (levelScope === 2 && !levelIds)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择适用会员等级');
        const payload = {
            store_id: storeId,
            card_name: name,
            card_type: cardType,
            total_times: totalTimes,
            sale_price: money(salePrice),
            unit_price: unitPrice.toString(),
            expiry_type: expiryType,
            expiry_days: expiryDays,
            valid_from: validFrom,
            valid_to: validTo,
            daily_limit: dailyLimit,
            use_interval: useInterval,
            store_scope: storeScope,
            store_ids: storeIds || null,
            level_scope: levelScope,
            level_ids: levelIds || null,
            is_renewable: body?.isRenewable === false ? 0 : 1,
            is_refundable: body?.isRefundable === false ? 0 : 1,
            is_transferable: body?.isTransferable ? 1 : 0,
            card_image: body?.cardImage || null,
            description: body?.description || null,
            status: body?.status === 0 || body?.status === '0' ? 0 : 1,
        };
        return this.db.transaction(async (tx) => {
            let templateId = Number(id || 0);
            if (templateId) {
                const old = await tx.one('SELECT * FROM member_times_card_template WHERE id=? AND is_deleted=0', [templateId]);
                if (!old)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '次卡模板不存在');
                await tx.update('member_times_card_template', templateId, payload);
                await tx.execute('DELETE FROM member_times_card_template_item WHERE template_id=?', [templateId]);
            }
            else {
                templateId = await tx.insert('member_times_card_template', payload);
            }
            for (let i = 0; i < items.length; i++) {
                await tx.insert('member_times_card_template_item', {
                    template_id: templateId, product_id: items[i].productId, product_name: items[i].productName,
                    times: items[i].times, sort: i,
                });
            }
            await this.syncSaleProduct(tx, templateId, payload);
            return { id: templateId };
        });
    }
    async templateCopy(id) {
        (0, context_1.requirePerm)('member:timescard:manage', '维护次卡模板');
        const d = await this.templateDetail(id);
        const body = {
            cardName: `${d.cardName}（复制）`, cardType: d.cardType, salePrice: d.salePrice,
            totalTimes: d.totalTimes, expiryType: d.expiryType, expiryDays: d.expiryDays,
            validFrom: d.validFrom, validTo: d.validTo, dailyLimit: d.dailyLimit, useInterval: d.useInterval,
            storeScope: d.storeScope, storeIds: d.storeIds, levelScope: d.levelScope, levelIds: d.levelIds,
            isRenewable: !!d.isRenewable, isRefundable: !!d.isRefundable, isTransferable: !!d.isTransferable,
            cardImage: d.cardImage, description: d.description, status: d.status,
            items: (d.items || []).map((i) => ({ productId: i.productId, times: i.times })),
        };
        return this.templateSave(body);
    }
    async templateStatus(id, status) {
        (0, context_1.requirePerm)('member:timescard:manage', '维护次卡模板');
        const t = await this.db.one('SELECT id, sale_product_id FROM member_times_card_template WHERE id=? AND is_deleted=0', [id]);
        if (!t)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '次卡模板不存在');
        const next = Number(status) === 0 ? 0 : 1;
        await this.db.update('member_times_card_template', id, { status: next });
        if (t.sale_product_id) {
            await this.db.execute('UPDATE product SET status=? WHERE id=?', [next === 1 ? 2 : 4, Number(t.sale_product_id)]);
        }
        return { id, status: next };
    }
    async templateDelete(id) {
        (0, context_1.requirePerm)('member:timescard:manage', '维护次卡模板');
        const sold = await this.db.one('SELECT COUNT(*) c FROM member_times_card WHERE template_id=? AND is_deleted=0', [id]);
        if (Number(sold?.c || 0) > 0) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该模板已售出过次卡，不能删除，请改为停用');
        }
        await this.db.execute('UPDATE member_times_card_template SET is_deleted=1, status=0 WHERE id=?', [id]);
        await this.db.execute('UPDATE product SET status=4, is_deleted=1 WHERE id=(SELECT sale_product_id FROM (SELECT sale_product_id FROM member_times_card_template WHERE id=?) x)', [id]);
        return { id };
    }
    async syncSaleProduct(tx, templateId, t) {
        const tpl = await tx.one('SELECT sale_product_id, status FROM member_times_card_template WHERE id=?', [templateId]);
        const name = `次卡·${t.card_name}`.slice(0, 200);
        const status = Number(t.status) === 1 ? 2 : 4;
        const data = {
            store_id: 0, name, sale_price: t.sale_price, stock_manage: 0, price_type: 1,
            status, display_flag: 1, is_deleted: 0, allow_decimal_qty: 0, sku: `TC${templateId}`,
            spec: `${t.total_times} 次`, remark1: `次卡模板 #${templateId}`,
        };
        if (tpl?.sale_product_id) {
            await tx.execute(`UPDATE product SET name=?, sale_price=?, status=?, spec=?, is_deleted=0 WHERE id=?`, [data.name, data.sale_price, data.status, data.spec, Number(tpl.sale_product_id)]);
            return Number(tpl.sale_product_id);
        }
        const exist = await tx.one('SELECT id FROM product WHERE sku=? LIMIT 1', [data.sku]);
        const productId = exist
            ? (await tx.execute(`UPDATE product SET name=?, sale_price=?, status=?, spec=?, is_deleted=0 WHERE id=?`, [data.name, data.sale_price, data.status, data.spec, Number(exist.id)]), Number(exist.id))
            : await tx.insert('product', data);
        await tx.execute('UPDATE member_times_card_template SET sale_product_id=? WHERE id=?', [productId, templateId]);
        return productId;
    }
    async cardProducts() {
        const rows = await this.db.query(`SELECT t.id template_id, t.card_name, t.total_times, t.sale_price, t.sale_product_id
       FROM member_times_card_template t
       WHERE t.is_deleted=0 AND t.status=1 AND t.sale_product_id IS NOT NULL`);
        return {
            records: rows.map((r) => ({
                templateId: Number(r.template_id), productId: Number(r.sale_product_id),
                cardName: r.card_name, totalTimes: Number(r.total_times), salePrice: money(r.sale_price),
            })), total: rows.length,
        };
    }
    async serviceProducts(keyword) {
        const where = ['is_deleted=0', 'stock_manage=0', 'status IN (1,2,3)'];
        const params = [];
        const storeId = (0, context_1.scopeStoreId)();
        if (storeId) {
            where.push('(store_id=0 OR store_id=?)');
            params.push(storeId);
        }
        if (keyword) {
            where.push('(name LIKE ? OR barcode LIKE ? OR sku LIKE ?)');
            const k = `%${keyword}%`;
            params.push(k, k, k);
        }
        const rows = await this.db.query(`SELECT id, name, barcode, sku, spec, sale_price FROM product WHERE ${where.join(' AND ')} ORDER BY id LIMIT 100`, params);
        return { records: rows.map((r) => ({
                id: Number(r.id), name: r.name, barcode: r.barcode || '', sku: r.sku || '',
                spec: r.spec || '', salePrice: money(r.sale_price),
            })), total: rows.length };
    }
    async saleable(memberId) {
        if (!Number(memberId))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '缺少会员 id');
        const storeId = (0, context_1.currentStoreId)();
        const member = await this.db.one('SELECT id,store_id,level_id FROM member WHERE id=? AND is_deleted=0', [memberId]);
        if (!member)
            throw new result_1.BizException(result_1.Code.MEMBER_NOT_FOUND, '会员不存在');
        const rows = await this.db.query('SELECT * FROM member_times_card_template WHERE is_deleted=0 AND status=1 AND card_type<>4 ORDER BY id DESC');
        const list = [];
        for (const t of rows) {
            if (Number(t.store_scope) === 2) {
                const ids = String(t.store_ids || '').split(',').map((x) => Number(x)).filter(Boolean);
                if (!ids.includes(storeId))
                    continue;
            }
            if (Number(t.level_scope) === 2) {
                const ids = String(t.level_ids || '').split(',').map((x) => Number(x)).filter(Boolean);
                if (!ids.includes(Number(member.level_id)))
                    continue;
            }
            list.push(this.templateVO(t));
        }
        return { records: list, total: list.length };
    }
    async issue(body) {
        (0, context_1.requirePerm)('member:timescard:sale', '售卡发卡');
        const storeId = (0, context_1.currentStoreId)();
        const memberId = Number(body?.memberId);
        const templateId = Number(body?.templateId);
        const qty = Math.max(1, Math.min(99, Number(body?.qty || 1)));
        if (!memberId || !templateId)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择会员和次卡');
        const member = await this.db.one('SELECT * FROM member WHERE id=? AND is_deleted=0', [memberId]);
        if (!member)
            throw new result_1.BizException(result_1.Code.MEMBER_NOT_FOUND, '会员不存在');
        if (Number(member.store_id) !== 0)
            (0, context_1.assertStoreAccess)(Number(member.store_id));
        const t = await this.db.one('SELECT * FROM member_times_card_template WHERE id=? AND is_deleted=0', [templateId]);
        if (!t)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '次卡模板不存在');
        if (Number(t.status) !== 1)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该次卡已停用，不能销售');
        if (Number(t.store_scope) === 2) {
            const ids = String(t.store_ids || '').split(',').map((x) => Number(x)).filter(Boolean);
            if (!ids.includes(storeId))
                throw new result_1.BizException(result_1.Code.FORBIDDEN, '该次卡不适用于当前门店');
        }
        if (Number(t.level_scope) === 2) {
            const ids = String(t.level_ids || '').split(',').map((x) => Number(x)).filter(Boolean);
            if (!ids.includes(Number(member.level_id)))
                throw new result_1.BizException(result_1.Code.FORBIDDEN, '该会员等级不能购买此卡');
        }
        const items = await this.db.query('SELECT * FROM member_times_card_template_item WHERE template_id=? ORDER BY sort, id', [templateId]);
        const unitPrice = new decimal_js_1.default(t.unit_price ?? 0);
        const total = Number(t.total_times ?? 0);
        if (total <= 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '次卡模板次数未设置，不能发卡');
        const today = (0, datetime_1.todayYmd)();
        let validFrom = today;
        let validTo = null;
        if (Number(t.expiry_type) === 1) {
            const d = new Date();
            d.setDate(d.getDate() + Number(t.expiry_days || 0));
            validTo = (0, datetime_1.ymd)(d);
        }
        else if (Number(t.expiry_type) === 2) {
            validFrom = (0, datetime_1.ymdParsed)(t.valid_from);
            validTo = (0, datetime_1.ymdParsed)(t.valid_to);
        }
        const user = (0, context_1.currentUser)();
        const operatorName = user.realName || user.username || '';
        const shift = await this.db.one('SELECT id FROM cashier_shift WHERE store_id=? AND cashier_id=? AND status=1 ORDER BY id DESC LIMIT 1', [storeId, user.userId]);
        const cards = [];
        await this.db.transaction(async (tx) => {
            for (let i = 0; i < qty; i++) {
                const cardNo = this.seq.orderNo(storeId, 'CK');
                const cardId = await tx.insert('member_times_card', {
                    card_no: cardNo, store_id: storeId, member_id: memberId,
                    member_name: member.name, member_phone: member.phone,
                    template_id: templateId, template_name: t.card_name, card_type: Number(t.card_type),
                    total_times: total, used_times: 0, remain_times: total,
                    sale_price: money(t.sale_price), unit_price: unitPrice.toString(),
                    valid_from: validFrom, valid_to: validTo,
                    daily_limit: Number(t.daily_limit || 0), use_interval: Number(t.use_interval || 0),
                    store_scope: Number(t.store_scope || 1), store_ids: t.store_ids || null,
                    buy_order_no: body?.orderNo || null, buy_shift_id: Number(body?.shiftId || shift?.id || 0) || null,
                    status: exports.CARD_STATUS.NORMAL,
                    remark: body?.remark || null,
                });
                for (const it of items) {
                    await tx.insert('member_times_card_item', {
                        card_id: cardId, product_id: Number(it.product_id), product_name: it.product_name,
                        total_times: Number(it.times), used_times: 0, remain_times: Number(it.times),
                    });
                }
                await this.cardLog(tx, {
                    cardId, cardNo, memberId, storeId, changeType: exports.CARD_LOG.ISSUE,
                    delta: total, after: total, orderNo: body?.orderNo || null,
                    shiftId: Number(body?.shiftId || shift?.id || 0) || null,
                    operatorId: user.userId, operatorName,
                    remark: `购买次卡「${t.card_name}」`,
                });
                cards.push({ id: cardId, cardNo });
            }
            if (Number(member.card_type || 1) === 1) {
                await tx.execute('UPDATE member SET card_type=4 WHERE id=? AND is_deleted=0', [memberId]);
            }
        });
        return { memberId, templateId, cards, count: cards.length };
    }
    async list(q) {
        (0, context_1.requirePerm)('member:timescard:view', '会员次卡');
        const page = Math.max(1, Number(q?.page) || 1);
        const size = Math.min(200, Math.max(1, Number(q?.size) || 20));
        const where = ['c.is_deleted=0'];
        const params = [];
        const storeId = (0, context_1.scopeStoreId)();
        if (storeId) {
            where.push('c.store_id=?');
            params.push(storeId);
        }
        if (q?.keyword) {
            where.push('(c.card_no LIKE ? OR c.member_name LIKE ? OR c.member_phone LIKE ? OR c.template_name LIKE ?)');
            const k = `%${q.keyword}%`;
            params.push(k, k, k, k);
        }
        if (q?.status) {
            where.push('c.status=?');
            params.push(Number(q.status));
        }
        if (q?.expireFrom) {
            where.push('c.valid_to IS NOT NULL AND c.valid_to>=?');
            params.push(q.expireFrom);
        }
        if (q?.expireTo) {
            where.push('c.valid_to IS NOT NULL AND c.valid_to<=?');
            params.push(q.expireTo);
        }
        if (q?.expiringDays) {
            where.push('c.status=1 AND c.valid_to IS NOT NULL AND c.valid_to<=DATE_ADD(CURDATE(), INTERVAL ? DAY)');
            params.push(Number(q.expiringDays));
        }
        const w = `WHERE ${where.join(' AND ')}`;
        const total = await this.db.one(`SELECT COUNT(*) c FROM member_times_card c ${w}`, params);
        const rows = await this.db.query(`SELECT c.*, m.phone memberPhone2, m.level_id FROM member_times_card c
       LEFT JOIN member m ON m.id=c.member_id
       ${w} ORDER BY c.id DESC LIMIT ${size} OFFSET ${(page - 1) * size}`, params);
        return { records: rows.map((r) => this.cardVO(r)), total: Number(total?.c || 0), page, size };
    }
    async detail(id) {
        (0, context_1.requirePerm)('member:timescard:view', '会员次卡');
        const c = await this.db.one('SELECT * FROM member_times_card WHERE id=? AND is_deleted=0', [id]);
        if (!c)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '次卡不存在');
        const items = await this.db.query('SELECT * FROM member_times_card_item WHERE card_id=? ORDER BY id', [id]);
        const verifies = await this.db.query(`SELECT * FROM member_times_card_verify WHERE card_id=? ORDER BY id DESC LIMIT 100`, [id]);
        const logs = await this.db.query(`SELECT * FROM member_times_card_log WHERE card_id=? ORDER BY id DESC LIMIT 200`, [id]);
        return {
            ...this.cardVO(c),
            items: items.map((i) => ({
                productId: Number(i.product_id), productName: i.product_name,
                totalTimes: Number(i.total_times), usedTimes: Number(i.used_times), remainTimes: Number(i.remain_times),
            })),
            verifies: verifies.map((v) => ({
                id: Number(v.id), verifyNo: v.verify_no, productName: v.product_name, times: Number(v.times),
                amount: money(v.amount), staffName: v.staff_name, status: Number(v.status),
                statusText: Number(v.status) === 2 ? '已撤销' : '正常',
                operatorName: v.operator_name, createdAt: (0, datetime_1.ymdhmsParsed)(v.created_at),
            })),
            logs: logs.map((l) => ({
                id: Number(l.id), changeType: Number(l.change_type),
                changeText: LOG_TEXT[Number(l.change_type)] || '变动',
                timesDelta: Number(l.times_delta), timesAfter: Number(l.times_after),
                orderNo: l.order_no, operatorName: l.operator_name, remark: l.remark,
                reverseOf: l.reverse_of ? Number(l.reverse_of) : null, createdAt: (0, datetime_1.ymdhmsParsed)(l.created_at),
            })),
        };
    }
    async memberCards(memberId) {
        (0, context_1.requirePerm)('member:timescard:view', '会员次卡');
        const rows = await this.db.query('SELECT * FROM member_times_card WHERE member_id=? AND is_deleted=0 ORDER BY status=1 DESC, id DESC', [memberId]);
        return { records: rows.map((r) => this.cardVO(r)), total: rows.length };
    }
    async available(memberId, productId) {
        (0, context_1.requirePerm)('member:timescard:verify', '次卡核销');
        const storeId = (0, context_1.currentStoreId)();
        const rows = await this.db.query('SELECT * FROM member_times_card WHERE member_id=? AND is_deleted=0 ORDER BY id DESC', [memberId]);
        const out = [];
        for (const c of rows) {
            const items = await this.db.query('SELECT * FROM member_times_card_item WHERE card_id=? ORDER BY id', [c.id]);
            const chk = this.checkCard(c, items, Number(productId || 0), 1, storeId);
            out.push({ ...this.cardVO(c), usable: chk.ok, reason: chk.reason, items: items.map((i) => ({
                    productId: Number(i.product_id), productName: i.product_name, remainTimes: Number(i.remain_times),
                })) });
        }
        return { records: out, total: out.length };
    }
    async verify(body) {
        (0, context_1.requirePerm)('member:timescard:verify', '次卡核销');
        const storeId = (0, context_1.currentStoreId)();
        const cardId = Number(body?.cardId);
        const times = Number(body?.times || 1);
        const productId = Number(body?.productId || 0);
        const staffId = Number(body?.staffId || 0);
        if (!cardId)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择次卡');
        if (!Number.isInteger(times) || times <= 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '核销次数必须是正整数');
        const cfg = await this.configs();
        if (cfg.needStaff && !staffId && !String(body?.staffName || '').trim()) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择技师/服务员');
        }
        const user = (0, context_1.currentUser)();
        const operatorName = user.realName || user.username || '';
        const result = await this.db.transaction(async (tx) => {
            const c = await tx.one('SELECT * FROM member_times_card WHERE id=? AND is_deleted=0 FOR UPDATE', [cardId]);
            if (!c)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '次卡不存在');
            const items = await tx.query('SELECT * FROM member_times_card_item WHERE card_id=? FOR UPDATE', [cardId]);
            const chk = this.checkCard(c, items, productId, times, storeId);
            if (!chk.ok)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, chk.reason || '该次卡当前不可用');
            const today = (0, datetime_1.todayYmd)();
            const lastDate = (0, datetime_1.ymdParsed)(c.last_verify_date);
            const todayUsed = lastDate === today ? Number(c.today_used || 0) : 0;
            const remain = Number(c.remain_times) - times;
            const used = Number(c.used_times) + times;
            await tx.update('member_times_card', cardId, {
                used_times: used,
                remain_times: remain,
                last_verify_date: today,
                today_used: todayUsed + times,
                status: remain <= 0 ? exports.CARD_STATUS.USED_UP : Number(c.status),
            });
            const item = items.find((i) => Number(i.product_id) === productId);
            if (item) {
                await tx.update('member_times_card_item', Number(item.id), {
                    used_times: Number(item.used_times) + times,
                    remain_times: Number(item.remain_times) - times,
                });
            }
            const staffName = staffId ? (body?.staffName || `#${staffId}`) : null;
            const verifyNo = this.seq.orderNo(storeId, 'HX');
            const shift = await tx.one('SELECT id FROM cashier_shift WHERE store_id=? AND cashier_id=? AND status=1 ORDER BY id DESC LIMIT 1', [storeId, user.userId]);
            const amount = new decimal_js_1.default(c.unit_price ?? 0).mul(times).toDecimalPlaces(2);
            const verifyId = await tx.insert('member_times_card_verify', {
                verify_no: verifyNo, card_id: cardId, card_no: c.card_no,
                member_id: Number(c.member_id), member_name: c.member_name,
                store_id: storeId, shift_id: shift?.id ?? null,
                product_id: productId, product_name: item?.product_name ?? (productId ? null : '通用核销'),
                times, unit_price: new decimal_js_1.default(c.unit_price ?? 0).toString(), amount: amount.toString(),
                staff_id: staffId || null, staff_name: staffName,
                status: 1, operator_id: user.userId, operator_name: operatorName,
                remark: body?.remark || null,
            });
            await this.cardLog(tx, {
                cardId, cardNo: c.card_no, memberId: Number(c.member_id), storeId,
                changeType: exports.CARD_LOG.VERIFY, delta: -times, after: remain,
                productId, orderNo: verifyNo, shiftId: shift?.id ?? null,
                operatorId: user.userId, operatorName,
                remark: `核销 ${times} 次${item ? '：' + item.product_name : ''}`,
            });
            return { verifyId, verifyNo, remain, used, productName: item?.product_name ?? null, times, amount: amount.toString() };
        });
        return result;
    }
    async reverseVerify(verifyId, reason) {
        (0, context_1.requirePerm)('member:timescard:reverse', '撤销核销');
        const user = (0, context_1.currentUser)();
        const operatorName = user.realName || user.username || '';
        return this.db.transaction(async (tx) => {
            const v = await tx.one('SELECT * FROM member_times_card_verify WHERE id=? FOR UPDATE', [verifyId]);
            if (!v)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '核销记录不存在');
            if (Number(v.status) === 2)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该核销已撤销，请勿重复操作');
            if ((0, datetime_1.ymdParsed)(v.created_at) !== (0, datetime_1.todayYmd)())
                throw new result_1.BizException(result_1.Code.FORBIDDEN, '只能撤销当天的核销记录');
            if (!(0, context_1.hasPerm)('*') && !user.isSuper && Number(v.operator_id) !== user.userId) {
                if (!user.isSuper && !(0, context_1.hasPerm)('member:timescard:reverse')) {
                    throw new result_1.BizException(result_1.Code.FORBIDDEN, '只能撤销本人的核销记录');
                }
            }
            const c = await tx.one('SELECT * FROM member_times_card WHERE id=? FOR UPDATE', [Number(v.card_id)]);
            if (!c)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '次卡不存在');
            const times = Number(v.times);
            const remain = Number(c.remain_times) + times;
            const used = Math.max(0, Number(c.used_times) - times);
            const status = Number(c.status) === exports.CARD_STATUS.USED_UP || Number(c.status) === exports.CARD_STATUS.NORMAL
                ? exports.CARD_STATUS.NORMAL : Number(c.status);
            await tx.update('member_times_card', Number(c.id), { used_times: used, remain_times: remain, status });
            const item = await tx.one('SELECT * FROM member_times_card_item WHERE card_id=? AND product_id=? FOR UPDATE', [Number(c.id), Number(v.product_id)]);
            if (item) {
                await tx.update('member_times_card_item', Number(item.id), {
                    used_times: Math.max(0, Number(item.used_times) - times),
                    remain_times: Number(item.remain_times) + times,
                });
            }
            const original = await tx.one('SELECT id FROM member_times_card_log WHERE card_id=? AND order_no=? AND change_type=? ORDER BY id LIMIT 1', [Number(c.id), v.verify_no, exports.CARD_LOG.VERIFY]);
            await tx.execute('UPDATE member_times_card_verify SET status=2 WHERE id=?', [verifyId]);
            await this.cardLog(tx, {
                cardId: Number(c.id), cardNo: c.card_no, memberId: Number(c.member_id), storeId: Number(v.store_id),
                changeType: exports.CARD_LOG.REVERSE, delta: times, after: remain,
                productId: Number(v.product_id), orderNo: v.verify_no, shiftId: v.shift_id ? Number(v.shift_id) : null,
                operatorId: user.userId, operatorName, reverseOf: original?.id ? Number(original.id) : null,
                remark: `撤销核销 ${v.verify_no}${reason ? '：' + reason : ''}`,
            });
            return { verifyId, cardId: Number(c.id), remain, times };
        });
    }
    async adjust(cardId, delta, reason, productId) {
        (0, context_1.requirePerm)('member:timescard:adjust', '调整次数');
        if (!Number.isInteger(delta) || delta === 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '调整次数必须是非零整数');
        if (!reason || !String(reason).trim())
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请填写调整原因');
        const user = (0, context_1.currentUser)();
        return this.db.transaction(async (tx) => {
            const c = await tx.one('SELECT * FROM member_times_card WHERE id=? AND is_deleted=0 FOR UPDATE', [cardId]);
            if (!c)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '次卡不存在');
            if ([exports.CARD_STATUS.REFUNDED, exports.CARD_STATUS.VOID].includes(Number(c.status))) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '已退款或已作废的次卡不能调整次数');
            }
            const items = await tx.query('SELECT * FROM member_times_card_item WHERE card_id=? FOR UPDATE', [cardId]);
            let item = null;
            if (Number(c.card_type) !== 3) {
                if (!productId)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择要调整的服务项目');
                item = items.find((i) => Number(i.product_id) === Number(productId));
                if (!item)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该次卡不含此服务项目');
                if (Number(item.remain_times) + delta < 0) {
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${item.product_name}」调整后剩余次数为负（剩 ${item.remain_times}）`);
                }
            }
            const remain = Number(c.remain_times) + delta;
            if (remain < 0)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, `调整后剩余次数为负（当前 ${c.remain_times}）`);
            await tx.update('member_times_card', cardId, {
                total_times: Number(c.total_times) + delta,
                remain_times: remain,
                status: remain === 0 ? exports.CARD_STATUS.USED_UP : (Number(c.status) === exports.CARD_STATUS.USED_UP ? exports.CARD_STATUS.NORMAL : Number(c.status)),
            });
            if (item) {
                await tx.update('member_times_card_item', Number(item.id), {
                    total_times: Number(item.total_times) + delta,
                    remain_times: Number(item.remain_times) + delta,
                });
            }
            await this.cardLog(tx, {
                cardId, cardNo: c.card_no, memberId: Number(c.member_id), storeId: Number(c.store_id),
                changeType: exports.CARD_LOG.ADJUST, delta, after: remain,
                productId: item ? Number(item.product_id) : null,
                operatorId: user.userId, operatorName: user.realName || user.username,
                remark: String(reason).trim() + (item ? `（${item.product_name}）` : ''),
            });
            return { cardId, remain, productId: item ? Number(item.product_id) : null };
        });
    }
    async delay(cardId, days, reason) {
        (0, context_1.requirePerm)('member:timescard:delay', '次卡延期');
        if (!Number.isInteger(days) || days <= 0)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '延期天数必须是正整数');
        const user = (0, context_1.currentUser)();
        return this.db.transaction(async (tx) => {
            const c = await tx.one('SELECT * FROM member_times_card WHERE id=? AND is_deleted=0 FOR UPDATE', [cardId]);
            if (!c)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '次卡不存在');
            if (Number(c.status) === exports.CARD_STATUS.VOID)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '已作废的次卡不能延期');
            const base = c.valid_to && (0, datetime_1.ymdParsed)(c.valid_to) > (0, datetime_1.todayYmd)() ? new Date(c.valid_to) : new Date();
            base.setDate(base.getDate() + days);
            const newTo = (0, datetime_1.ymd)(base);
            await tx.update('member_times_card', cardId, {
                valid_to: newTo,
                status: Number(c.status) === exports.CARD_STATUS.EXPIRED ? exports.CARD_STATUS.NORMAL : Number(c.status),
            });
            await this.cardLog(tx, {
                cardId, cardNo: c.card_no, memberId: Number(c.member_id), storeId: Number(c.store_id),
                changeType: exports.CARD_LOG.DELAY, delta: 0, after: Number(c.remain_times),
                operatorId: user.userId, operatorName: user.realName || user.username,
                remark: `延期 ${days} 天，到期日 ${(0, datetime_1.ymdParsed)(c.valid_to) || '永久'} → ${newTo}${reason ? '；' + reason : ''}`,
            });
            return { cardId, validTo: newTo };
        });
    }
    async freeze(cardId, reason) {
        (0, context_1.requirePerm)('member:timescard:freeze', '冻结次卡');
        const user = (0, context_1.currentUser)();
        return this.db.transaction(async (tx) => {
            const c = await tx.one('SELECT * FROM member_times_card WHERE id=? AND is_deleted=0 FOR UPDATE', [cardId]);
            if (!c)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '次卡不存在');
            if (Number(c.status) !== exports.CARD_STATUS.NORMAL)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '只有正常状态的次卡才能冻结');
            await tx.update('member_times_card', cardId, {
                status: exports.CARD_STATUS.FROZEN, freeze_reason: reason || null,
                freeze_by: user.realName || user.username, freeze_at: new Date(),
            });
            await this.cardLog(tx, {
                cardId, cardNo: c.card_no, memberId: Number(c.member_id), storeId: Number(c.store_id),
                changeType: exports.CARD_LOG.FREEZE, delta: 0, after: Number(c.remain_times),
                operatorId: user.userId, operatorName: user.realName || user.username, remark: reason || '冻结',
            });
            return { cardId, status: exports.CARD_STATUS.FROZEN };
        });
    }
    async unfreeze(cardId) {
        (0, context_1.requirePerm)('member:timescard:freeze', '解冻次卡');
        const user = (0, context_1.currentUser)();
        return this.db.transaction(async (tx) => {
            const c = await tx.one('SELECT * FROM member_times_card WHERE id=? AND is_deleted=0 FOR UPDATE', [cardId]);
            if (!c)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '次卡不存在');
            if (Number(c.status) !== exports.CARD_STATUS.FROZEN)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该次卡不是冻结状态');
            const expired = c.valid_to && (0, datetime_1.ymdParsed)(c.valid_to) < (0, datetime_1.todayYmd)();
            const status = expired ? exports.CARD_STATUS.EXPIRED : exports.CARD_STATUS.NORMAL;
            await tx.update('member_times_card', cardId, {
                status, freeze_reason: null, freeze_by: null, freeze_at: null,
            });
            await this.cardLog(tx, {
                cardId, cardNo: c.card_no, memberId: Number(c.member_id), storeId: Number(c.store_id),
                changeType: exports.CARD_LOG.UNFREEZE, delta: 0, after: Number(c.remain_times),
                operatorId: user.userId, operatorName: user.realName || user.username, remark: '解冻',
            });
            return { cardId, status };
        });
    }
    async expiring(days = 7) {
        const rows = await this.db.query(`SELECT c.id, c.card_no, c.member_name, c.member_phone, c.template_name, c.remain_times, c.valid_to
       FROM member_times_card c
       WHERE c.is_deleted=0 AND c.status=1 AND c.valid_to IS NOT NULL
         AND c.valid_to BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL ? DAY)
       ORDER BY c.valid_to LIMIT 50`, [Number(days)]);
        return { records: rows.map((r) => ({
                id: Number(r.id), cardNo: r.card_no, memberName: r.member_name, memberPhone: r.member_phone,
                templateName: r.template_name, remainTimes: Number(r.remain_times), validTo: (0, datetime_1.ymdParsed)(r.valid_to),
            })), total: rows.length };
    }
    checkCard(c, items, productId, times, storeId) {
        const st = Number(c.status);
        if (st === exports.CARD_STATUS.VOID)
            return { ok: false, reason: '该次卡已作废' };
        if (st === exports.CARD_STATUS.REFUNDED)
            return { ok: false, reason: '该次卡已退款' };
        if (st === exports.CARD_STATUS.FROZEN)
            return { ok: false, reason: '该次卡已冻结' };
        if (st === exports.CARD_STATUS.USED_UP)
            return { ok: false, reason: '该次卡已用完，请续卡' };
        const today = (0, datetime_1.todayYmd)();
        const from = (0, datetime_1.ymdParsed)(c.valid_from);
        const to = (0, datetime_1.ymdParsed)(c.valid_to);
        if (from && today < from)
            return { ok: false, reason: `该次卡 ${from} 才生效` };
        if (to && today > to)
            return { ok: false, reason: `该次卡已于 ${to} 到期` };
        if (st === exports.CARD_STATUS.EXPIRED)
            return { ok: false, reason: '该次卡已过期' };
        if (Number(c.remain_times) < times)
            return { ok: false, reason: `剩余次数不足（剩 ${c.remain_times} 次）` };
        const daily = Number(c.daily_limit || 0);
        if (daily > 0) {
            const usedToday = (0, datetime_1.ymdParsed)(c.last_verify_date) === today ? Number(c.today_used || 0) : 0;
            if (usedToday + times > daily)
                return { ok: false, reason: `每日限用 ${daily} 次，今日已用 ${usedToday} 次` };
        }
        const gap = Number(c.use_interval || 0);
        if (gap > 0 && c.last_verify_date) {
            const last = new Date(`${(0, datetime_1.ymdParsed)(c.last_verify_date)}T00:00:00`);
            const diff = Math.floor((new Date(`${today}T00:00:00`).getTime() - last.getTime()) / 86400000);
            if (diff < gap)
                return { ok: false, reason: `每 ${gap} 天可用 1 次，请 ${gap - diff} 天后再来` };
        }
        if (Number(c.store_scope) === 2) {
            const ids = String(c.store_ids || '').split(',').map((x) => Number(x)).filter(Boolean);
            if (!ids.includes(Number(storeId)))
                return { ok: false, reason: '该次卡不适用于本门店' };
        }
        if (Number(c.card_type) === 3)
            return { ok: true, reason: '' };
        const item = items.find((i) => Number(i.product_id) === Number(productId));
        if (!productId) {
            const anyLeft = items.some((i) => Number(i.remain_times) > 0);
            if (!anyLeft)
                return { ok: false, reason: '该次卡项目次数已用完' };
            return { ok: true, reason: '' };
        }
        if (!item)
            return { ok: false, reason: '该次卡不含此服务项目' };
        if (Number(item.remain_times) < times)
            return { ok: false, reason: `该服务项目剩余次数不足（剩 ${item.remain_times} 次）` };
        return { ok: true, reason: '' };
    }
    async cardLog(tx, p) {
        return tx.insert('member_times_card_log', {
            card_id: p.cardId, card_no: p.cardNo, member_id: p.memberId, store_id: p.storeId,
            change_type: p.changeType, times_delta: p.delta, times_after: p.after,
            product_id: p.productId ?? null, order_no: p.orderNo ?? null, shift_id: p.shiftId ?? null,
            operator_id: p.operatorId ?? null, operator_name: p.operatorName ?? null,
            reverse_of: p.reverseOf ?? null, remark: p.remark ?? null,
        });
    }
    templateVO(r) {
        return {
            id: Number(r.id), storeId: Number(r.store_id), cardName: r.card_name,
            cardType: Number(r.card_type),
            cardTypeText: { 1: '单项卡', 2: '套餐卡', 3: '通用卡', 4: '计时卡' }[Number(r.card_type)] || '',
            totalTimes: Number(r.total_times), salePrice: money(r.sale_price), unitPrice: money(r.unit_price, 4),
            expiryType: Number(r.expiry_type), expiryDays: r.expiry_days == null ? null : Number(r.expiry_days),
            validFrom: r.valid_from ? (0, datetime_1.ymdParsed)(r.valid_from) : '', validTo: r.valid_to ? (0, datetime_1.ymdParsed)(r.valid_to) : '',
            dailyLimit: Number(r.daily_limit), useInterval: Number(r.use_interval),
            storeScope: Number(r.store_scope), storeIds: r.store_ids || '',
            levelScope: Number(r.level_scope), levelIds: r.level_ids || '',
            isRenewable: !!Number(r.is_renewable), isRefundable: !!Number(r.is_refundable),
            isTransferable: !!Number(r.is_transferable),
            cardImage: r.card_image || '', description: r.description || '',
            status: Number(r.status), sold: r.sold == null ? undefined : Number(r.sold),
            createdAt: (0, datetime_1.ymdhmsParsed)(r.created_at),
            expiryText: Number(r.expiry_type) === 3 ? '永久有效'
                : Number(r.expiry_type) === 1 ? `购买后 ${r.expiry_days} 天`
                    : `${(0, datetime_1.ymdParsed)(r.valid_from)} ~ ${(0, datetime_1.ymdParsed)(r.valid_to)}`,
        };
    }
    templateItemVO(i) {
        return { id: Number(i.id), productId: Number(i.product_id), productName: i.product_name, times: Number(i.times) };
    }
    cardVO(r) {
        const st = Number(r.status);
        return {
            id: Number(r.id), cardNo: r.card_no, storeId: Number(r.store_id),
            memberId: Number(r.member_id), memberName: r.member_name, memberPhone: r.member_phone,
            templateId: Number(r.template_id), templateName: r.template_name, cardType: Number(r.card_type),
            totalTimes: Number(r.total_times), usedTimes: Number(r.used_times), remainTimes: Number(r.remain_times),
            salePrice: money(r.sale_price), unitPrice: money(r.unit_price, 4),
            validFrom: r.valid_from ? (0, datetime_1.ymdParsed)(r.valid_from) : '', validTo: r.valid_to ? (0, datetime_1.ymdParsed)(r.valid_to) : '',
            dailyLimit: Number(r.daily_limit), useInterval: Number(r.use_interval),
            storeScope: Number(r.store_scope), storeIds: r.store_ids || '',
            buyOrderNo: r.buy_order_no || '', status: st, statusText: CARD_STATUS_TEXT[st] || '',
            freezeReason: r.freeze_reason || '', lastVerifyDate: r.last_verify_date ? (0, datetime_1.ymdParsed)(r.last_verify_date) : '',
            createdAt: (0, datetime_1.ymdhmsParsed)(r.created_at),
            expired: !!(r.valid_to && (0, datetime_1.ymdParsed)(r.valid_to) < (0, datetime_1.todayYmd)()),
        };
    }
};
exports.TimesCardService = TimesCardService;
exports.TimesCardService = TimesCardService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService, sequence_1.SequenceService])
], TimesCardService);
//# sourceMappingURL=timescard.service.js.map