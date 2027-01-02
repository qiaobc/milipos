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
exports.TakeawayService = void 0;
const common_1 = require("@nestjs/common");
const decimal_js_1 = __importDefault(require("decimal.js"));
const result_1 = require("../../common/result");
const context_1 = require("../../common/context");
const db_1 = require("../../infra/db");
const cache_1 = require("../../infra/cache");
const order_service_1 = require("../order/order.service");
const payment_service_1 = require("../payment/payment.service");
const PLATFORMS = {
    MEITUAN: 'MEITUAN',
    DOUYIN: 'DOUYIN',
    ELEME: 'ELEME',
    TAKEAWAY: 'TAKEAWAY',
};
const PLATFORM_DEV = {
    MEITUAN: '901',
    DOUYIN: '902',
    ELEME: '903',
    TAKEAWAY: '909',
};
let TakeawayService = class TakeawayService {
    db;
    order;
    payment;
    cache;
    constructor(db, order, payment, cache) {
        this.db = db;
        this.order = order;
        this.payment = payment;
        this.cache = cache;
    }
    async receive(appId, body) {
        const platform = String(body?.platform || '').trim().toUpperCase();
        const extOrderNo = String(body?.extOrderNo || '').trim();
        const storeCode = String(body?.storeCode || '').trim();
        if (!PLATFORMS[platform]) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `platform 只能是 ${Object.keys(PLATFORMS).join(' / ')}`);
        }
        if (!extOrderNo)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '缺少平台单号 extOrderNo');
        if (!storeCode)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '缺少门店编码 storeCode');
        if (!Array.isArray(body?.items) || !body.items.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, 'items 不能为空');
        const store = await this.db.one('SELECT id, name, code, status, allow_retail FROM store WHERE code=? AND is_deleted=0 LIMIT 1', [storeCode]);
        if (!store)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `门店编码「${storeCode}」在本系统里不存在`);
        if (Number(store.status) !== 1)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `门店「${store.name}」已停用，不能接单`);
        if (Number(store.allow_retail) !== 1)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `门店「${store.name}」未开启「允许零售」，不能接单`);
        this.assertStoreAllowed(Number(store.id));
        const exist = await this.db.one('SELECT * FROM open_takeaway_order WHERE platform=? AND ext_order_no=? LIMIT 1', [platform, extOrderNo]);
        if (exist && Number(exist.status) === 1) {
            return { duplicated: true, localOrderNo: exist.local_order_no, localOrderId: Number(exist.local_order_id) };
        }
        const matched = [];
        const missing = [];
        for (const it of body.items) {
            const hit = await this.matchItem(platform, Number(store.id), it);
            if (hit)
                matched.push(hit);
            else
                missing.push(it.barcode ? `${it.name || ''}(${it.barcode})`.trim() : (it.name || it.extItemCode || '未命名菜品'));
        }
        const goodsAmount = new decimal_js_1.default(body.goodsAmount ?? 0);
        if (!goodsAmount.isFinite() || goodsAmount.lte(0)) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, 'goodsAmount（商品实收金额）必须大于 0');
        }
        if (missing.length) {
            const msg = `有 ${missing.length} 个菜品对不上本地商品：${missing.join('、')}。请在「开放接口 → 外卖对接」里配映射后让平台重推`;
            await this.writeRecord(appId, platform, extOrderNo, storeCode, Number(store.id), goodsAmount, body, 2, 0, '', msg);
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, msg);
        }
        const itemsTotal = matched.reduce((s, m) => s.add(new decimal_js_1.default(m.priceNum).mul(new decimal_js_1.default(m.qtyNum))), new decimal_js_1.default(0));
        if (itemsTotal.minus(goodsAmount).abs().gt(new decimal_js_1.default('0.01'))) {
            const msg = `明细合计 ${itemsTotal.toFixed(2)} 与商品实收 ${goodsAmount.toFixed(2)} 不一致，请平台按实收重算单价后再推`;
            await this.writeRecord(appId, platform, extOrderNo, storeCode, Number(store.id), goodsAmount, body, 3, 0, '', msg);
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, msg);
        }
        const ctx = context_1.requestContext.getStore();
        if (!ctx)
            throw new result_1.BizException(result_1.Code.SYSTEM_ERROR, '请求上下文缺失');
        ctx.storeId = Number(store.id);
        const payAmount = new decimal_js_1.default(body.payAmount ?? goodsAmount);
        let localOrderId = 0;
        let localOrderNo = '';
        let orderPayable = new decimal_js_1.default(0);
        try {
            const orderNo = await this.nextOrderNo(platform);
            const created = await this.order.create({
                orderNo,
                externalNo: `${platform}:${extOrderNo}`,
                source: PLATFORMS[platform],
                payMethod: 'other',
                remark: `外卖单 ${platform} ${extOrderNo}｜顾客实付 ${payAmount.toFixed(2)}${body.remark ? '｜' + body.remark : ''}`,
                items: matched.map((m) => ({ productId: m.productId, qty: m.qtyNum, unitPrice: m.priceNum })),
            });
            localOrderId = Number(created?.id ?? 0);
            localOrderNo = String(created?.orderNo ?? '');
            orderPayable = new decimal_js_1.default(created?.payableAmount ?? goodsAmount);
            if (!localOrderId)
                throw new result_1.BizException(result_1.Code.SYSTEM_ERROR, '开单成功但没有拿到订单号');
        }
        catch (e) {
            if (e instanceof result_1.BizException) {
                await this.writeRecord(appId, platform, extOrderNo, storeCode, Number(store.id), goodsAmount, body, 3, 0, '', String(e.message).slice(0, 200));
            }
            throw e;
        }
        try {
            await this.payment.confirmPay(localOrderId, 'other', extOrderNo, orderPayable);
        }
        catch (e) {
            const msg = `订单 ${localOrderNo} 已开、平台代收记账失败：${String(e?.message ?? e).slice(0, 160)}`;
            await this.writeRecord(appId, platform, extOrderNo, storeCode, Number(store.id), goodsAmount, body, 3, localOrderId, localOrderNo, msg);
            throw new result_1.BizException(result_1.Code.SYSTEM_ERROR, msg);
        }
        await this.writeRecord(appId, platform, extOrderNo, storeCode, Number(store.id), goodsAmount, body, 1, localOrderId, localOrderNo, '');
        return { duplicated: false, localOrderId, localOrderNo, storeId: Number(store.id), goodsAmount: goodsAmount.toFixed(2) };
    }
    async matchItem(platform, storeId, it) {
        const qty = new decimal_js_1.default(it.qty ?? 0);
        const price = new decimal_js_1.default(it.price ?? 0);
        if (!qty.isFinite() || qty.lte(0)) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `菜品「${it.name || it.barcode || ''}」数量必须大于 0`);
        }
        if (!price.isFinite() || price.lte(0)) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `菜品「${it.name || it.barcode || ''}」缺少成交单价 price（按实收入账必须有真实单价）`);
        }
        const barcode = String(it.barcode || '').trim();
        const extItemCode = String(it.extItemCode || barcode || '').trim();
        if (barcode) {
            const p = await this.db.one('SELECT id, name, barcode FROM product WHERE barcode=? AND is_deleted=0 AND (store_id=0 OR store_id=?) LIMIT 1', [barcode, storeId]);
            if (p)
                return { productId: Number(p.id), qtyNum: qty.toNumber(), priceNum: price.toNumber(), matchType: 'barcode', extItemCode, barcode, name: String(it.name || p.name || '') };
            const pb = await this.db.one(`SELECT pb.product_id, p.name FROM product_barcode pb
           JOIN product p ON p.id=pb.product_id AND p.is_deleted=0
          WHERE pb.barcode=? AND pb.status=1 AND (pb.store_id=0 OR pb.store_id=?)
          LIMIT 1`, [barcode, storeId]);
            if (pb)
                return { productId: Number(pb.product_id), qtyNum: qty.toNumber(), priceNum: price.toNumber(), matchType: 'barcode2', extItemCode, barcode, name: String(it.name || pb.name || '') };
        }
        if (extItemCode) {
            const mp = await this.db.one(`SELECT m.local_product_id, p.name FROM open_takeaway_item_map m
           JOIN product p ON p.id=m.local_product_id AND p.is_deleted=0
          WHERE m.ext_item_code=? AND m.status=1 AND (m.platform=? OR m.platform='')
          ORDER BY m.platform DESC LIMIT 1`, [extItemCode, platform]);
            if (mp)
                return { productId: Number(mp.local_product_id), qtyNum: qty.toNumber(), priceNum: price.toNumber(), matchType: 'map', extItemCode, barcode, name: String(it.name || mp.name || '') };
        }
        return null;
    }
    async nextOrderNo(platform) {
        const d = new Date();
        const p = (n) => String(n).padStart(2, '0');
        const ts = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
        const ymd = ts.slice(0, 8);
        const dev = PLATFORM_DEV[platform] || PLATFORM_DEV.TAKEAWAY;
        const key = `open:takeaway:no:${ymd}:${dev}`;
        for (let i = 0; i < 50; i++) {
            const seq = this.cache.increment(key, 24 * 3600 * 1000) % 10000;
            const no = `${ts}${dev}${String(seq).padStart(4, '0')}`;
            const dup = await this.db.one('SELECT id FROM sales_order WHERE order_no=? LIMIT 1', [no]);
            if (!dup)
                return no;
        }
        throw new result_1.BizException(result_1.Code.SYSTEM_ERROR, '生成外卖单号失败：同一秒内撞号次数过多，请稍后重试');
    }
    assertStoreAllowed(storeId) {
        const user = context_1.requestContext.getStore()?.user;
        const scope = Array.isArray(user?.scopeStoreIds) ? user.scopeStoreIds : null;
        if (scope && scope.length && !scope.includes(Number(storeId))) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, `门店 ${storeId} 不在该应用的授权门店范围内`);
        }
    }
    async writeRecord(appId, platform, extOrderNo, storeCode, storeId, goodsAmount, body, status, localOrderId, localOrderNo, msg) {
        const payAmount = new decimal_js_1.default(body?.payAmount ?? goodsAmount ?? 0);
        await this.db.execute(`INSERT INTO open_takeaway_order
        (app_id, platform, ext_order_no, store_code, store_id, goods_amount, pay_amount, status, local_order_id, local_order_no, result_msg, raw_body)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE status=VALUES(status), local_order_id=VALUES(local_order_id),
         local_order_no=VALUES(local_order_no), result_msg=VALUES(result_msg), store_id=VALUES(store_id)`, [
            appId, platform, extOrderNo, storeCode, storeId,
            new decimal_js_1.default(goodsAmount || 0).toFixed(2), payAmount.toFixed(2),
            status, localOrderId || null, localOrderNo || '', String(msg || '').slice(0, 250),
            JSON.stringify(body ?? {}),
        ]).catch(() => null);
    }
    async listRecords(q, page = 1, size = 20) {
        const where = ['1=1'];
        const params = [];
        if (q?.platform) {
            where.push('platform=?');
            params.push(String(q.platform).toUpperCase());
        }
        if (q?.status !== undefined && q?.status !== '' && q?.status != null) {
            where.push('status=?');
            params.push(Number(q.status));
        }
        if (q?.keyword) {
            where.push('(ext_order_no LIKE ? OR local_order_no LIKE ? OR store_code LIKE ?)');
            params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`);
        }
        if (q?.dateFrom) {
            where.push('created_at>=?');
            params.push(`${String(q.dateFrom).slice(0, 10)} 00:00:00`);
        }
        if (q?.dateTo) {
            where.push('created_at<=?');
            params.push(`${String(q.dateTo).slice(0, 10)} 23:59:59`);
        }
        const w = where.join(' AND ');
        const total = (await this.db.one(`SELECT COUNT(*) c FROM open_takeaway_order WHERE ${w}`, params)).c;
        const rows = await this.db.query(`SELECT id, app_id, platform, ext_order_no, store_code, store_id, goods_amount, pay_amount,
              status, local_order_id, local_order_no, result_msg, created_at
         FROM open_takeaway_order WHERE ${w} ORDER BY id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        return { records: rows, total, page, size };
    }
    async listItemMaps(q, page = 1, size = 20) {
        const where = ['1=1'];
        const params = [];
        if (q?.platform) {
            where.push("(m.platform=? OR m.platform='')");
            params.push(String(q.platform).toUpperCase());
        }
        if (q?.keyword) {
            where.push('(m.ext_item_code LIKE ? OR m.ext_item_name LIKE ?)');
            params.push(`%${q.keyword}%`, `%${q.keyword}%`);
        }
        const w = where.join(' AND ');
        const total = (await this.db.one(`SELECT COUNT(*) c FROM open_takeaway_item_map m WHERE ${w}`, params)).c;
        const rows = await this.db.query(`SELECT m.*, p.name product_name, p.barcode product_barcode
         FROM open_takeaway_item_map m LEFT JOIN product p ON p.id=m.local_product_id
        WHERE ${w}
        ORDER BY m.id DESC LIMIT ? OFFSET ?`, [...params, size, (page - 1) * size]);
        return { records: rows, total, page, size };
    }
    async saveItemMap(dto) {
        const platform = String(dto?.platform || '').trim().toUpperCase();
        const extItemCode = String(dto?.extItemCode || '').trim();
        const productId = Number(dto?.localProductId || 0);
        if (!extItemCode)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请填写平台菜品码或条码');
        if (!(productId > 0))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择要对应的本地商品');
        const p = await this.db.one('SELECT id, name FROM product WHERE id=? AND is_deleted=0', [productId]);
        if (!p)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '本地商品不存在或已删除');
        await this.db.execute(`INSERT INTO open_takeaway_item_map (platform, ext_item_code, ext_item_name, local_product_id, remark, status)
       VALUES (?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE ext_item_name=VALUES(ext_item_name), local_product_id=VALUES(local_product_id),
         remark=VALUES(remark), status=VALUES(status)`, [platform, extItemCode, String(dto?.extItemName || '').slice(0, 100), productId, String(dto?.remark || '').slice(0, 200), Number(dto?.status ?? 1) === 1 ? 1 : 0]);
        return { ok: true, productName: p.name };
    }
    async removeItemMap(id) {
        await this.db.execute('DELETE FROM open_takeaway_item_map WHERE id=?', [id]);
        return { ok: true };
    }
    async retryRecord(id, appId) {
        const row = await this.db.one('SELECT * FROM open_takeaway_order WHERE id=?', [id]);
        if (!row)
            throw new result_1.BizException(result_1.Code.ORDER_NOT_FOUND, '接单记录不存在');
        if (Number(row.status) === 1)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '这一单已经落过了，不用重试');
        let body = null;
        try {
            body = JSON.parse(String(row.raw_body || '{}'));
        }
        catch {
            body = null;
        }
        if (!body?.items?.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '原始报文已丢失，无法重试，请让平台重推');
        await this.db.execute('DELETE FROM open_takeaway_order WHERE id=?', [id]);
        return this.receive(appId || String(row.app_id || ''), body);
    }
    currentStore() { return (0, context_1.currentStoreId)(); }
};
exports.TakeawayService = TakeawayService;
exports.TakeawayService = TakeawayService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService,
        order_service_1.OrderService,
        payment_service_1.PaymentService,
        cache_1.CacheService])
], TakeawayService);
//# sourceMappingURL=takeaway.service.js.map