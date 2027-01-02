"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
var PosCompatService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.PosCompatService = void 0;
const common_1 = require("@nestjs/common");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const crypto = __importStar(require("crypto"));
const decimal_js_1 = __importDefault(require("decimal.js"));
const db_1 = require("../../infra/db");
const context_1 = require("../../common/context");
const result_1 = require("../../common/result");
const barcode_1 = require("../../common/barcode");
const datetime_1 = require("../../common/datetime");
const store_price_1 = require("../../common/store-price");
const member_pricing_1 = require("../../common/member-pricing");
const stock_cost_1 = require("../../common/stock-cost");
const product_rules_1 = require("../../infra/product-rules");
const order_service_1 = require("../order/order.service");
const refund_service_1 = require("../refund/refund.service");
const promotion_pricing_service_1 = require("../promotion/promotion-pricing.service");
const promotion_defs_1 = require("../promotion/promotion.defs");
const cashier_perms_1 = require("../system/cashier-perms");
const bizscope_service_1 = require("../bizscope/bizscope.service");
const cashier_log_service_1 = require("../cashier-log/cashier-log.service");
const client_source_1 = require("../../common/client-source");
const taimi_channels_1 = require("../taimi/taimi-channels");
function safetyRound(n) {
    return Math.round((Number(n) || 0) * 100) / 100;
}
const SHA_CACHE = new Map();
let PosCompatService = class PosCompatService {
    static { PosCompatService_1 = this; }
    db;
    orderService;
    refundService;
    rules;
    pricing;
    bizScope;
    cashierLog;
    constructor(db, orderService, refundService, rules, pricing, bizScope, cashierLog) {
        this.db = db;
        this.orderService = orderService;
        this.refundService = refundService;
        this.rules = rules;
        this.pricing = pricing;
        this.bizScope = bizScope;
        this.cashierLog = cashierLog;
    }
    static totalCache = new Map();
    static TOTAL_TTL_MS = 5 * 60 * 1000;
    static idCache = new Map();
    static ID_TTL_MS = 60 * 1000;
    async products(q) {
        const page = Math.max(1, Number(q.page || 1));
        const size = Math.min(1000, Math.max(1, Number(q.page_size || q.size || 500)));
        const storeId = (0, context_1.currentStoreId)();
        const range = await this.bizScope.filterForStore('p', storeId);
        const scope = `(p.store_id=0 OR p.store_id=?) ${range.sql}`;
        const cacheKey = `${storeId}|${size}|${JSON.stringify(range.args)}`;
        const nowMs = Date.now();
        const cached = PosCompatService_1.totalCache.get(cacheKey);
        let total;
        let pages;
        if (cached && nowMs - cached.at < PosCompatService_1.TOTAL_TTL_MS) {
            total = cached.total;
            pages = cached.pages;
        }
        else {
            const totalRow = await this.db.one(`SELECT COUNT(*) total FROM product p FORCE INDEX (idx_product_del_id) WHERE p.is_deleted=0 AND p.status IN (1,2,3) AND ${scope}`, [storeId, ...range.args]);
            total = Number(totalRow?.total || 0);
            pages = Math.max(1, Math.ceil(total / size));
            PosCompatService_1.totalCache.set(cacheKey, { total, pages, at: nowMs });
            if (PosCompatService_1.totalCache.size > 50) {
                for (const [k, v] of PosCompatService_1.totalCache) {
                    if (nowMs - v.at > PosCompatService_1.TOTAL_TTL_MS)
                        PosCompatService_1.totalCache.delete(k);
                }
            }
        }
        const pageNo = Math.min(page, pages);
        const offset = (pageNo - 1) * size;
        let minId = null;
        if (offset > 0) {
            const idsKey = `${storeId}|${JSON.stringify(range.args)}`;
            let idBox = PosCompatService_1.idCache.get(idsKey);
            if (!idBox || Date.now() - idBox.at >= PosCompatService_1.ID_TTL_MS) {
                const rows = await this.db.query(`SELECT p.id FROM product p FORCE INDEX (idx_product_del_id) WHERE p.is_deleted=0 AND p.status IN (1,2,3) AND ${scope} ORDER BY p.id`, [storeId, ...range.args]);
                idBox = { ids: rows.map((r) => Number(r.id)), at: Date.now() };
                PosCompatService_1.idCache.set(idsKey, idBox);
                if (PosCompatService_1.idCache.size > 20) {
                    for (const [k, v] of PosCompatService_1.idCache) {
                        if (Date.now() - v.at >= PosCompatService_1.ID_TTL_MS)
                            PosCompatService_1.idCache.delete(k);
                    }
                }
            }
            const boundary = idBox.ids[offset];
            if (boundary == null) {
                return { list: [], total, page: pageNo, page_size: size, pages, has_more: false };
            }
            minId = boundary;
        }
        const idGuard = minId == null ? '' : 'AND p.id >= ?';
        const idParams = minId == null ? [] : [minId];
        const list = await this.db.query(`SELECT p.id AS sku_id,
              p.sku AS sku_code,
              IFNULL(p.barcode,'') AS bar_code,
              p.name AS name,
              -- 商品图片（1.54.8）：/uploads/product/xxx.jpg，安卓收款机与 Windows 收银台的
              -- 商品格都读这个字段；以前这条 SQL 不带 image，客户端永远拿不到图，界面上只有占位图
              IFNULL(p.image,'') AS image,
              IFNULL(p.short_name,'') AS short_name,
              (p.sale_price+0e0) AS sale_price,
              (IFNULL(p.member_price,0)+0e0) AS member_price,
              -- 成本先给档案值兜底，真正的值在下面用 stockCostMap 统一覆盖（1.54.3：
              -- 商品下发 / 扫码 / 开单拦截三处必须同一个数）
              (IFNULL(p.cost_price,0)+0e0) AS purchase_price,
              IFNULL(p.category_id,0) AS cat_id,
              IFNULL(c.name,'未分类') AS category_name,
              IFNULL(u.name, CASE WHEN p.is_weigh=1 THEN 'kg' ELSE '件' END) AS unit,
              IFNULL(p.spec,'') AS spec,
              CASE WHEN p.is_weigh=1 THEN 2 WHEN p.business_type=3 THEN 3 ELSE 1 END AS manage_type,
              IFNULL(p.allow_manual_discount,1) AS allow_discount,
              IFNULL(p.allow_change_price,1) AS allow_price_edit,
              IFNULL(p.front_pricing,0) AS front_price_edit,
              IFNULL(p.allow_manual_bargain,1) AS allow_rounding,
              IFNULL(p.mnemonic,'') AS py_code,
              (IFNULL(inv.qty,0)+0e0) AS stock_qty,
              0 AS barcode_count,
              IFNULL(p.is_prize,0) AS is_prize,
              IFNULL(p.prize_rule,'') AS prize_rule,
              (IFNULL(p.prize_param,0)+0e0) AS prize_param
         FROM product p FORCE INDEX (idx_product_del_id)
         LEFT JOIN product_category c ON c.id=p.category_id
         LEFT JOIN product_unit u ON u.id=p.unit_id
         LEFT JOIN (SELECT product_id, SUM(quantity) qty
                      FROM inventory WHERE store_id=? GROUP BY product_id) inv
                ON inv.product_id=p.id
        WHERE p.is_deleted=0 AND p.status IN (1,2,3) AND ${scope} ${idGuard}
        ORDER BY p.id
        LIMIT ?`, [storeId, storeId, ...range.args, ...idParams, size]).catch(async () => {
            return this.db.query(`SELECT p.id AS sku_id, p.sku AS sku_code, IFNULL(p.barcode,'') AS bar_code, p.name AS name,
                IFNULL(p.image,'') AS image,
                IFNULL(p.short_name,'') AS short_name,
                (p.sale_price+0e0) AS sale_price,
                (IFNULL(p.member_price,0)+0e0) AS member_price,
                (IFNULL(p.cost_price,0)+0e0) AS purchase_price,
                IFNULL(p.category_id,0) AS cat_id, IFNULL(c.name,'未分类') AS category_name,
                CASE WHEN p.is_weigh=1 THEN 'kg' ELSE '件' END AS unit, IFNULL(p.spec,'') AS spec,
                CASE WHEN p.is_weigh=1 THEN 2 WHEN p.business_type=3 THEN 3 ELSE 1 END AS manage_type,
                IFNULL(p.allow_manual_discount,1) AS allow_discount,
                IFNULL(p.allow_change_price,1) AS allow_price_edit,
                IFNULL(p.front_pricing,0) AS front_price_edit,
                IFNULL(p.allow_manual_bargain,1) AS allow_rounding,
                IFNULL(p.mnemonic,'') AS py_code, 0 AS stock_qty,
                0 AS barcode_count,
                IFNULL(p.is_prize,0) AS is_prize,
                IFNULL(p.prize_rule,'') AS prize_rule,
                (IFNULL(p.prize_param,0)+0e0) AS prize_param
           FROM product p FORCE INDEX (idx_product_del_id) LEFT JOIN product_category c ON c.id=p.category_id
          WHERE p.is_deleted=0 AND p.status IN (1,2,3) AND ${scope} ${idGuard}
          ORDER BY p.id LIMIT ?`, [storeId, ...range.args, ...idParams, size]);
        });
        await (0, store_price_1.applyStorePrices)(this.db, storeId, list, { idField: 'sku_id' });
        const costMap = await (0, stock_cost_1.stockCostMap)(this.db, storeId, list.map((r) => Number(r.sku_id)));
        for (const r of list) {
            const c = costMap.get(Number(r.sku_id));
            if (c)
                r.purchase_price = c.toNumber();
        }
        for (const r of list) {
            const saleP = Number(r.sale_price) || 0;
            const memP = Number(r.member_price) || 0;
            if (saleP > 0 && memP > saleP)
                r.member_price = saleP;
        }
        return {
            list: list.map((r) => ({ ...r, sku_id: Number(r.sku_id), cat_id: Number(r.cat_id) })),
            total,
            page: pageNo,
            page_size: size,
            pages,
            has_more: pageNo < pages,
        };
    }
    async categories() {
        const storeId = (0, context_1.currentStoreId)();
        const rows = await this.db.query(`SELECT id, IFNULL(parent_id,0) parent_id, IFNULL(code,'') code, name
         FROM product_category
        WHERE is_deleted=0 AND status=1 AND (store_id=0 OR store_id=?)
        ORDER BY sort, id`, [storeId]);
        return rows.map((r) => ({ id: Number(r.id), parent_id: Number(r.parent_id), code: r.code, name: r.name }));
    }
    async config() {
        const storeId = (0, context_1.currentStoreId)();
        const rows = await this.db.query(`SELECT config_key, config_value FROM sys_config
        WHERE (store_id=0 OR store_id=?) AND config_key LIKE 'pos_%'`, [storeId]).catch(() => []);
        const map = {
            goods_show_price: true,
            goods_show_spec: true,
            goods_show_sku: false,
            goods_show_member_price: true,
            goods_show_stock: true,
            cart_show_barcode: true,
        };
        for (const r of rows) {
            const key = String(r.config_key || '').replace(/^pos_/, '');
            const v = r.config_value;
            map[key] = v === '1' || v === 'true' ? true : v === '0' || v === 'false' ? false : v;
        }
        const sc = await this.rules.scaleConfig();
        map.scale_rule = sc.rule;
        map.scale_rule18 = sc.rule18;
        map.scale_prefix = sc.prefix;
        map.scale_unit = sc.unit;
        map.scale_check = sc.check;
        return { map, list: [] };
    }
    async saveConfig(body) {
        (0, context_1.requirePerm)('pos:settings', '收银设置');
        const storeId = (0, context_1.currentStoreId)();
        const items = Array.isArray(body?.items) ? body.items : [];
        for (const it of items) {
            const key = 'pos_' + String(it?.key || '').trim();
            if (!key || key === 'pos_')
                continue;
            const val = typeof it.value === 'boolean' ? (it.value ? '1' : '0') : String(it.value ?? '');
            const exist = await this.db.one('SELECT id FROM sys_config WHERE store_id=? AND config_key=? LIMIT 1', [storeId, key]).catch(() => null);
            if (exist) {
                await this.db.execute('UPDATE sys_config SET config_value=? WHERE id=?', [val, exist.id]);
            }
            else {
                await this.db.insert('sys_config', { store_id: storeId, config_key: key, config_value: val });
            }
        }
        return { saved: items.length };
    }
    async perms() {
        const user = (0, context_1.currentUser)();
        const has = (c) => (0, context_1.hasPerm)(c);
        const perms = [];
        if (has('pos:price'))
            perms.push('price_change');
        if (has('pos:discount'))
            perms.push('discount');
        if (has('pos:item:delete'))
            perms.push('remove_item');
        if (has('pos:qty'))
            perms.push('qty_change');
        if (has('pos:refund'))
            perms.push('refund');
        if (has('pos:refund:audit'))
            perms.push('refund_audit');
        if (has('pos:rounding'))
            perms.push('rounding');
        if (has('pos:points'))
            perms.push('points');
        if (has('pos:hold'))
            perms.push('hold');
        if (has('pos:void'))
            perms.push('void');
        if (has('pos:cart:clear'))
            perms.push('cart_clear');
        if (has('pos:cost:view'))
            perms.push('cost_view');
        if (has('pos:price:below-cost'))
            perms.push('below_cost');
        if (has('pos:discount:item'))
            perms.push('discount_item');
        if (has('pos:discount:order'))
            perms.push('discount_order');
        if (has('pos:gift'))
            perms.push('gift');
        if (has('pos:member:query'))
            perms.push('member_query');
        if (has('pos:member:recharge'))
            perms.push('member_recharge');
        if (has('pos:points:redeem'))
            perms.push('points_redeem');
        if (has('pos:coupon'))
            perms.push('coupon');
        if (has('pos:order:lookup'))
            perms.push('records');
        if (has('pos:order:revoke'))
            perms.push('order_revoke');
        if (has('pos:shift'))
            perms.push('shift_report');
        if (has('pos:report'))
            perms.push('report');
        if (has('pos:goods:create'))
            perms.push('goods_create');
        if (has('pos:sync'))
            perms.push('sync');
        if (has('pos:settings'))
            perms.push('settings');
        if (has('pos:stock:view'))
            perms.push('stock_view');
        for (const g of cashier_perms_1.CASHIER_PERM_GROUPS) {
            for (const item of g.items) {
                if (!item.clientKey || perms.includes(item.clientKey))
                    continue;
                if (has(item.key))
                    perms.push(item.clientKey);
            }
        }
        return {
            perms,
            can_gift: has('pos:gift') ? 1 : 0,
            can_return: has('pos:refund') ? 1 : 0,
            can_view_flow: has('order:list') || user.isSuper ? 1 : 0,
            can_void: has('pos:void') ? 1 : 0,
            can_price_change: has('pos:price') ? 1 : 0,
            can_discount: has('pos:discount') ? 1 : 0,
            can_remove_item: has('pos:item:delete') ? 1 : 0,
            can_qty_change: has('pos:qty') ? 1 : 0,
            can_points: has('pos:points') ? 1 : 0,
            can_rounding: has('pos:rounding') ? 1 : 0,
            can_cost_view: has('pos:cost:view') ? 1 : 0,
            can_member_recharge: has('pos:member:recharge') ? 1 : 0,
            can_report: has('pos:report') ? 1 : 0,
            can_sync: has('pos:sync') ? 1 : 0,
            can_settings: has('pos:settings') ? 1 : 0,
            holdClearAuthMode: has('pos:hold') ? 'code' : 'account',
            limits: user.limits,
        };
    }
    channelReady(code, cfg) {
        return !/"enabled"\s*:\s*false/i.test(cfg || '');
    }
    async payMethods() {
        const storeId = (0, context_1.currentStoreId)();
        const rows = storeId > 0
            ? await this.db.query(`SELECT p.code, p.name, p.allow_recharge, IFNULL(p.config_json,'') config_json, ps.name AS store_name
             FROM payment_method p
             LEFT JOIN payment_method_store ps
                    ON ps.payment_method_id=p.id AND ps.store_id=? AND ps.is_deleted=0
            WHERE p.is_deleted=0 AND p.status=1 AND p.show_pos=1
              AND (ps.id IS NULL OR ps.status=1)
            ORDER BY p.sort, p.id`, [storeId])
            : await this.db.query(`SELECT code, name, allow_recharge, IFNULL(config_json,'') config_json, NULL AS store_name FROM payment_method
            WHERE is_deleted=0 AND status=1 AND show_pos=1 ORDER BY sort, id`);
        const alias = {
            CASH: 'CASH', WECHAT: 'WECHAT', ALIPAY: 'ALIPAY', MEMBER_CARD: 'BALANCE',
            JUCAI: 'JUCAI', CONGMINGPAY: 'CONGMINGPAY', COUPON: 'COUPON', POINTS: 'POINTS',
            TAIMI: 'TAIMI', JINGYOUMI: 'JINGYOUMI',
        };
        const behavior = {
            CASH: 'CASH',
            BALANCE: 'MEMBER_BALANCE',
            MEMBER_CARD: 'MEMBER_BALANCE',
            JUCAI: 'AGGREGATE',
            CONGMINGPAY: 'AGGREGATE',
            TAIMI: 'TAIMI',
            JINGYOUMI: 'TAIMI',
            WECHAT: 'WECHAT',
            ALIPAY: 'ALIPAY',
            BANK: 'OTHER',
            COUPON: 'OTHER',
            POINTS: 'OTHER',
        };
        return rows.map((r) => {
            const key = String(r.code).toUpperCase();
            const code = alias[key] || key;
            return {
                code,
                name: r.store_name || r.name,
                behavior_type: behavior[code] || 'OTHER',
                currency_code: 'CNY',
                currency_symbol: '¥',
                recharge_allowed: code === 'CASH' ? true : Number(r.allow_recharge) === 1,
                channel_ready: this.channelReady(code, String(r.config_json || '')),
            };
        });
    }
    async applyClientStore(body) {
        if ((0, context_1.currentStoreId)() > 0)
            return;
        const direct = Number(body?.store_id ?? body?.storeId ?? 0) || 0;
        if (direct > 0) {
            (0, context_1.setRequestStoreId)(direct);
            return;
        }
        const wh = Number(body?.warehouse_id ?? 0) || 0;
        if (wh > 0) {
            const row = await this.db.one('SELECT store_id FROM warehouse WHERE id=? AND is_deleted=0 LIMIT 1', [wh]);
            const sid = Number(row?.store_id) || 0;
            if (sid > 0)
                (0, context_1.setRequestStoreId)(sid);
        }
    }
    async refineAndroidSource(source, clientIdHint) {
        if (String(source || '').toUpperCase() !== 'ANDROID')
            return source;
        if ((0, client_source_1.isSelfClientId)(clientIdHint))
            return 'SELF';
        if (String(clientIdHint || '').trim())
            return source;
        try {
            const uid = (0, context_1.currentUser)()?.userId;
            if (!uid)
                return source;
            const row = await this.db.one(`SELECT client_id FROM pos_login_log
         WHERE user_id=? AND client_id IS NOT NULL AND client_id<>''
         ORDER BY login_at DESC LIMIT 1`, [uid]);
            return (0, client_source_1.isSelfClientId)(row?.client_id) ? 'SELF' : source;
        }
        catch {
            return source;
        }
    }
    async checkout(body, source = 'WINDOWS', req, clientIdHint) {
        (0, context_1.requirePerm)('pos:sell', '开单收款');
        source = await this.refineAndroidSource(source, clientIdHint);
        await this.applyClientStore(body);
        const externalNo = String(body?.local_order_no || body?.ticket_no || '').trim()
            || `POS${Date.now()}${Math.floor(Math.random() * 1000)}`;
        const storeId = (0, context_1.currentStoreId)();
        if (!(storeId > 0))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '未指定收银门店：请用门店账号登录，或在收银机设置里选好本店');
        const memberId = Number(body?.member_id || 0) || undefined;
        const rawItems = Array.isArray(body?.items) ? body.items : [];
        if (!rawItems.length)
            throw new result_1.BizException(result_1.Code.CART_EMPTY, '购物车为空');
        const items = [];
        const itemNames = new Map();
        for (const it of rawItems) {
            const pid = Number(it.sku_id || 0);
            if (!pid)
                continue;
            const p = await this.db.one('SELECT id, name, sale_price, member_price, cost_price, min_sale_price FROM product WHERE id=? AND is_deleted=0', [pid]);
            if (!p)
                throw new result_1.BizException(result_1.Code.PRODUCT_NOT_FOUND, '商品不存在或已下架');
            await (0, store_price_1.applyStorePrices)(this.db, storeId, [p]);
            itemNames.set(pid, p.name);
            const sale = Number(p.sale_price);
            const mem = p.member_price != null ? Number(p.member_price) : null;
            const memSell = memberId ? (0, member_pricing_1.memberPriceCap)(mem, sale) : null;
            const base = memSell != null ? Number(memSell) : sale;
            const pkgId = Number(it.package_id || it.packageId || 0);
            let pkg = null;
            if (pkgId) {
                const row = await this.db.one('SELECT id, name, factor, sale_price FROM product_package WHERE id=? AND product_id=? AND status=1', [pkgId, pid]);
                if (!row)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, `「${p.name}」的包装已停用，请重新扫码`);
                const factor = Number(row.factor) > 0 ? Number(row.factor) : 1;
                const pkgPrice = row.sale_price != null ? Number(row.sale_price) : sale * factor;
                pkg = { id: Number(row.id), name: String(row.name), factor, price: pkgPrice };
            }
            const given = it.price != null ? Number(it.price) : (pkg ? pkg.price : base);
            const rate = it.discount_rate != null ? new decimal_js_1.default(it.discount_rate).mul(100) : undefined;
            const manual = pkg
                ? Math.abs(given - pkg.price) >= 0.005
                : (Math.abs(given - sale) >= 0.005 && (mem == null || Math.abs(given - mem) >= 0.005));
            const src = String(it.source || '').toLowerCase();
            const isGift = src === 'gift' || src === 'prize';
            const giftKind = String(it.gift_kind || (isGift ? 'promo' : '')).toLowerCase();
            items.push({
                productId: pid,
                qty: Number(it.qty || 0),
                unitPrice: isGift
                    ? (giftKind === 'prize' && it.price != null ? Number(it.price) : undefined)
                    : (manual ? given : undefined),
                discountRate: !isGift && rate && rate.lt(100) ? rate.toNumber() : undefined,
                isGift,
                giftKind: isGift ? giftKind : undefined,
                pkg: pkg ?? undefined,
            });
        }
        if (!items.length)
            throw new result_1.BizException(result_1.Code.CART_EMPTY, '购物车为空');
        const outOfScope = await this.bizScope.outOfScopeNames(storeId, items.map((i) => ({ id: Number(i.productId), name: itemNames.get(Number(i.productId)) })));
        const order = await this.orderService.create({
            externalNo,
            orderNo: String(body?.ticket_no || body?.local_order_no || '').trim() || undefined,
            deviceNo: String(req?.headers?.['x-device-no'] || body?.device_no || '').trim() || undefined,
            memberId,
            source,
            discountAmount: body?.discount_amount ? Number(body.discount_amount) : undefined,
            roundingAmount: body?.round_off ? Number(body.round_off) : undefined,
            pointsUsed: body?.use_points ? Number(body.use_points) : undefined,
            couponInstanceIds: Array.isArray(body?.coupon_ids)
                ? body.coupon_ids.map((n) => Number(n)).filter((n) => n > 0)
                : undefined,
            couponCode: String(body?.coupon_code || '').trim() || undefined,
            couponPassword: String(body?.coupon_password || '').trim() || undefined,
            remark: [
                outOfScope.length ? '经营范围外:' + outOfScope.slice(0, 6).join('、') : '',
                String(body?.remark || '').trim()
                    || (String(body?.cashier_name || '').trim() ? `收银台:${String(body.cashier_name).trim()}` : ''),
            ]
                .filter(Boolean)
                .join(' ')
                .slice(0, 200) || undefined,
            items,
        });
        const pays = Array.isArray(body?.payments) ? body.payments : [];
        let payErr = '';
        for (const pay of pays) {
            let amount = Number(pay?.amount || 0);
            const channel = this.mapChannel(pay?.pay_type);
            if ((0, taimi_channels_1.isTaimiFamily)(channel) && !String(pay?.phone ?? pay?.taimi_phone ?? '').trim()) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '积分收款缺少会员手机号');
            }
            if (amount <= 0 && Number(order.payableAmount || 0) > 0)
                continue;
            if (!(0, taimi_channels_1.isTaimiFamily)(channel)) {
                const due = new decimal_js_1.default(order.payableAmount ?? 0);
                const given = new decimal_js_1.default(amount);
                if (due.gt(0) && given.lt(due) && due.sub(given).lte(0.02))
                    amount = due.toNumber();
            }
            try {
                await this.orderService.pay(order.id, channel, pay?.trade_no || undefined, amount, (0, taimi_channels_1.isTaimiFamily)(channel)
                    ? { taimiPhone: String(pay?.phone ?? pay?.taimi_phone ?? '').trim() }
                    : undefined);
            }
            catch (e) {
                payErr = e?.message || '收款失败';
                if ((0, taimi_channels_1.isTaimiFamily)(channel))
                    throw e;
            }
        }
        let giftPayErr = '';
        if (!pays.length && Number(order.payableAmount ?? 0) <= 0 && Number(order.status ?? 1) === 1) {
            try {
                await this.orderService.pay(order.id, 'cash', undefined, 0);
            }
            catch (e) {
                giftPayErr = e?.message || '兑奖出库失败';
            }
        }
        const fresh = await this.orderService.detail(order.id).catch(() => order);
        const payable = Number(fresh.payableAmount ?? order.payableAmount ?? 0);
        const paid = Number(fresh.paidAmount ?? order.paidAmount ?? 0);
        const short = Math.max(0, Math.round((payable - paid) * 100) / 100);
        const tailErr = [payErr, giftPayErr].filter(Boolean).join('；');
        return {
            order_id: order.id,
            order_no: fresh.orderNo ?? order.orderNo,
            payable,
            paid,
            short,
            paid_ok: !giftPayErr && short <= 0.004,
            message: giftPayErr
                ? `兑奖出库失败：${giftPayErr}，请重试`
                : (short > 0.004
                    ? `还差 ¥${short.toFixed(2)}，请用现金/微信/支付宝补收` + (tailErr ? `（${tailErr}）` : '')
                    : tailErr),
            local_order_no: externalNo,
            store_id: storeId,
        };
    }
    async lookup(no) {
        const key = String(no || '').trim();
        if (!key)
            return [];
        const storeId = (0, context_1.currentStoreId)();
        if (!(storeId > 0)) {
            return this.db.query(`SELECT id, order_no, (payable_amount+0e0) payable,
                (paid_amount+0e0) paid, status, created_at
           FROM sales_order
          WHERE (order_no=? OR external_no=?)
          ORDER BY id DESC LIMIT 5`, [key, key]);
        }
        return this.db.query(`SELECT id, order_no, (payable_amount+0e0) payable,
              (paid_amount+0e0) paid, status, created_at
         FROM sales_order
        WHERE store_id=? AND (order_no=? OR external_no=?)
        ORDER BY id DESC LIMIT 5`, [storeId, key, key]);
    }
    async orderDetail(no) {
        const key = String(no || '').trim();
        if (!key)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '小票号不能为空');
        const storeId = (0, context_1.currentStoreId)();
        const order = storeId > 0
            ? await this.db.one(`SELECT id, order_no, store_id, status, (payable_amount+0e0) payable,
                (paid_amount+0e0) paid, (IFNULL(refunded_amount,0)+0e0) refunded,
                IFNULL(payment_method,'cash') payment_method, created_at
           FROM sales_order WHERE store_id=? AND (order_no=? OR external_no=?)
          ORDER BY id DESC LIMIT 1`, [storeId, key, key])
            : await this.db.one(`SELECT id, order_no, store_id, status, (payable_amount+0e0) payable,
                (paid_amount+0e0) paid, (IFNULL(refunded_amount,0)+0e0) refunded,
                IFNULL(payment_method,'cash') payment_method, created_at
           FROM sales_order WHERE (order_no=? OR external_no=?)
          ORDER BY id DESC LIMIT 1`, [key, key]);
        if (!order)
            throw new result_1.BizException(result_1.Code.ORDER_NOT_FOUND, '订单不存在');
        const rows = await this.db.query(`SELECT id, product_id, product_name, (qty+0e0) qty, (IFNULL(refund_qty,0)+0e0) refund_qty,
              (unit_price+0e0) unit_price, (subtotal+0e0) subtotal
         FROM sales_order_item WHERE order_id=? ORDER BY id`, [order.id]);
        const paid = Number(order.paid ?? 0);
        const payable = Number(order.payable ?? 0);
        const ratio = payable > 0 ? paid / payable : 1;
        const items = rows.map((r) => {
            const qty = Number(r.qty ?? 0);
            const refunded = Number(r.refund_qty ?? 0);
            const canQty = Math.max(0, qty - refunded);
            const paidUnit = qty > 0 ? Number(((Number(r.subtotal ?? 0) * ratio) / qty).toFixed(4)) : 0;
            return {
                order_item_id: Number(r.id),
                product_id: Number(r.product_id ?? 0),
                product_name: r.product_name ?? '',
                qty, refund_qty: refunded, can_qty: canQty,
                unit_price: Number(r.unit_price ?? 0),
                paid_unit: paidUnit,
                paid_amount: Number((paidUnit * canQty).toFixed(2)),
            };
        });
        return {
            id: Number(order.id), order_no: order.order_no, status: Number(order.status ?? 0),
            payable, paid, refunded: Number(order.refunded ?? 0),
            refundable: Number(Math.max(0, paid - Number(order.refunded ?? 0)).toFixed(2)),
            payment_method: order.payment_method, created_at: order.created_at, items,
        };
    }
    async returnOrder(id, body) {
        (0, context_1.requirePerm)('pos:refund', '退款');
        const extNo = `RET-POS-${id}-${Date.now()}`;
        const inItems = Array.isArray(body?.items) ? body.items : [];
        if (Array.isArray(body?.items) && !inItems.length) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请先勾选要退的商品');
        }
        let refundType = 1;
        let items = undefined;
        if (inItems.length) {
            const rows = await this.db.query('SELECT id, product_id, product_name FROM sales_order_item WHERE order_id=?', [id]);
            if (!rows.length)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '订单没有明细，不能单品退');
            items = [];
            for (const it of inItems) {
                let hit = it?.orderItemId
                    ? rows.find((r) => Number(r.id) === Number(it.orderItemId))
                    : undefined;
                if (!hit && it?.productName) {
                    const same = rows.filter((r) => String(r.product_name ?? '') === String(it.productName));
                    if (same.length === 1)
                        hit = same[0];
                }
                if (!hit)
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, `订单里找不到要退的商品：${it?.productName ?? it?.orderItemId ?? ''}`);
                const qty = Number(it?.refundQty ?? 0);
                if (!(qty > 0))
                    throw new result_1.BizException(result_1.Code.PARAM_ERROR, '退款数量必须大于 0');
                items.push({ orderItemId: Number(hit.id), refundQty: qty });
            }
            refundType = 2;
        }
        const refund = await this.refundService.apply({
            orderId: id,
            refundType,
            items,
            externalRefundNo: extNo,
            reason: body?.reason || (refundType === 2 ? '收银台单品退货' : '收银台退货'),
        });
        let executed = null;
        if (Number(refund.status) === 1 && (0, context_1.hasPerm)('pos:refund:audit')) {
            try {
                executed = await this.refundService.execute(refund.id);
            }
            catch (e) {
                return {
                    refund_id: refund.id, refund_no: refund.refundNo ?? refund.refund_no ?? extNo,
                    status: 6, ok: false,
                    message: `退货已申请成功（单号 ${refund.refundNo ?? refund.refund_no ?? extNo}），但退款执行失败：${e?.message ?? '未知错误'}，请在后台退款单里重试`,
                };
            }
        }
        return {
            refund_id: refund.id, refund_no: refund.refundNo ?? refund.refund_no ?? extNo,
            status: executed?.status ?? refund.status, ok: true,
            refund_type: refund.refundType ?? refund.refund_type ?? refundType,
            amount: Number(refund.amount ?? 0),
        };
    }
    async today() {
        const storeId = (0, context_1.currentStoreId)();
        const scope = storeId > 0 ? 'store_id=? AND ' : '';
        const args = storeId > 0 ? [storeId] : [];
        const row = await this.db.one(`SELECT COUNT(*) orders, (IFNULL(SUM(paid_amount),0)+0e0) amount
         FROM sales_order WHERE ${scope}status IN (2,3) AND created_at >= CURDATE() AND created_at < DATE_ADD(CURDATE(), INTERVAL 1 DAY)`, args);
        const ret = await this.db.one(`SELECT (IFNULL(SUM(amount),0)+0e0) amt FROM sales_refund
        WHERE ${scope}status IN (2,4,5) AND created_at >= CURDATE() AND created_at < DATE_ADD(CURDATE(), INTERVAL 1 DAY)`, args).catch(() => null);
        const orders = Number(row?.orders || 0);
        const amount = Number(row?.amount || 0);
        const refund = Number(ret?.amt || 0);
        return {
            orders, amount,
            order_count: orders, sale_amount: amount, return_amount: refund,
        };
    }
    async byCode(code) {
        const storeId = (0, context_1.currentStoreId)();
        const key = String(code || '').trim();
        const pickOne = (by, field) => {
            const cond = field === 'barcode' ? 'p.barcode=?' : 'p.sku=?';
            return this.db.one(`SELECT p.id sku_id, p.sku sku_code, IFNULL(p.barcode,'') bar_code, p.name,
                IFNULL(p.image,'') image,
                (p.sale_price+0e0) sale_price, (IFNULL(p.member_price,0)+0e0) member_price,
                (IFNULL(p.cost_price,0)+0e0) purchase_price,
                IFNULL(p.spec,'') spec, IFNULL(p.category_id,0) cat_id,
                IFNULL(c.name,'未分类') category_name, IFNULL(u.name, CASE WHEN p.is_weigh=1 THEN 'kg' ELSE '件' END) unit,
                IFNULL(p.mnemonic,'') py_code,
                CASE WHEN p.is_weigh=1 THEN 2 WHEN p.business_type=3 THEN 3 ELSE 1 END manage_type
           FROM product p
           LEFT JOIN product_category c ON c.id=p.category_id
           LEFT JOIN product_unit u ON u.id=p.unit_id
          WHERE p.is_deleted=0 AND p.status IN (1,2,3) AND (p.store_id=0 OR p.store_id=?)
            AND ${cond}
          LIMIT 1`, [storeId, by]).catch(() => this.db.one(`SELECT p.id sku_id, p.sku sku_code, IFNULL(p.barcode,'') bar_code, p.name,
                IFNULL(p.image,'') image,
                (p.sale_price+0e0) sale_price, (IFNULL(p.member_price,0)+0e0) member_price,
                (IFNULL(p.cost_price,0)+0e0) purchase_price,
                IFNULL(p.spec,'') spec, IFNULL(p.category_id,0) cat_id,
                IFNULL(c.name,'未分类') category_name, CASE WHEN p.is_weigh=1 THEN 'kg' ELSE '件' END unit, IFNULL(p.mnemonic,'') py_code,
                CASE WHEN p.is_weigh=1 THEN 2 WHEN p.business_type=3 THEN 3 ELSE 1 END manage_type
           FROM product p
           LEFT JOIN product_category c ON c.id=p.category_id
          WHERE p.is_deleted=0 AND p.status IN (1,2,3) AND (p.store_id=0 OR p.store_id=?)
            AND ${cond}
          LIMIT 1`, [storeId, by]));
        };
        const find = async (by) => (await pickOne(by, 'barcode')) || (await pickOne(by, 'sku'));
        let row = await find(key);
        if (!row) {
            const scaleCfg = await this.rules.scaleConfig();
            const scale = (0, barcode_1.parseScaleBarcode)(key, scaleCfg);
            if (scale) {
                const byPlu = await find(scale.plu);
                if (byPlu) {
                    const isPiece = Number(byPlu.manage_type) !== 2;
                    row = {
                        ...byPlu, scale_mode: isPiece ? 'count' : scale.mode,
                        scale_qty: isPiece ? null : (scale.qty ?? null),
                        scale_amount: isPiece ? null : (scale.amount ?? null),
                        scale_count: isPiece ? (0, barcode_1.scalePieceCount)(scale, scaleCfg) : null,
                        scale_plu: scale.plu,
                    };
                }
            }
        }
        if (!row)
            throw new result_1.BizException(result_1.Code.BARCODE_NOT_FOUND, '商品不存在');
        await (0, store_price_1.applyStorePrices)(this.db, storeId, [row], { idField: 'sku_id' });
        const invCost = await (0, stock_cost_1.stockCostOf)(this.db, storeId, Number(row.sku_id));
        if (invCost)
            row.purchase_price = invCost.toNumber();
        if (Number(row.sale_price) > 0 && Number(row.member_price) > Number(row.sale_price)) {
            row.member_price = Number(row.sale_price);
        }
        await this.bizScope.assertSellable(storeId, row.sku_id, row.name);
        return { ...row, found: true, product: row };
    }
    async quickCreate(body) {
        (0, context_1.requirePerm)('pos:sell', '开单收款');
        const name = String(body?.name || '').trim();
        if (!name)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '商品名称不能为空');
        const barcode = String(body?.bar_code || body?.barcode || '').trim();
        const skuIn = String(body?.sku_code || body?.sku || '').trim();
        let storeId = Number(body?.store_id ?? body?.storeId ?? 0) || 0;
        if (!(storeId > 0))
            storeId = (0, context_1.currentStoreId)() || 0;
        if (storeId > 0)
            (0, context_1.assertStoreAccess)(storeId);
        if (barcode) {
            const byBar = await this.db.one(`SELECT id, sku FROM product
          WHERE is_deleted=0 AND barcode=? AND (store_id=? OR store_id=0)
          ORDER BY store_id DESC LIMIT 1`, [barcode, storeId]);
            if (byBar)
                return { sku_id: Number(byBar.id), sku_code: byBar.sku, name, duplicated: true };
        }
        const sku = skuIn || barcode || `P${Date.now()}`;
        {
            const bySku = await this.db.one('SELECT id FROM product WHERE is_deleted=0 AND store_id=? AND sku=? LIMIT 1', [storeId, sku]);
            if (bySku)
                return { sku_id: Number(bySku.id), sku_code: sku, name, duplicated: true };
        }
        const price = Number(body?.sale_price ?? body?.salePrice ?? 0) || 0;
        const memberPrice = Number(body?.member_price ?? body?.memberPrice ?? 0) || 0;
        const costPrice = Number(body?.purchase_price ?? body?.cost_price ?? body?.costPrice ?? 0) || 0;
        const catId = Number(body?.category_id ?? body?.cat_id ?? body?.categoryId ?? 0) || 0;
        const manageType = Number(body?.manage_type ?? body?.manageType ?? 1) || 1;
        const isWeigh = manageType === 2 ? 1 : 0;
        const unitText = String(body?.unit || '').trim().slice(0, 50);
        let unitId = null;
        if (unitText) {
            const u = await this.db
                .one('SELECT id FROM product_unit WHERE name=? LIMIT 1', [unitText])
                .catch(() => null);
            if (u)
                unitId = Number(u.id);
            else {
                try {
                    unitId = Number(await this.db.insert('product_unit', { name: unitText }));
                }
                catch {
                    const again = await this.db
                        .one('SELECT id FROM product_unit WHERE name=? LIMIT 1', [unitText])
                        .catch(() => null);
                    if (again)
                        unitId = Number(again.id);
                }
            }
        }
        const id = await this.db.insert('product', {
            store_id: storeId,
            sku,
            name,
            short_name: String(body?.short_name || body?.shortName || '').trim() || null,
            barcode: barcode || null,
            sale_price: price,
            member_price: memberPrice > 0 ? memberPrice : null,
            cost_price: costPrice > 0 ? costPrice : null,
            category_id: catId > 0 ? catId : null,
            unit_id: unitId,
            spec: String(body?.spec || '').trim(),
            origin: String(body?.origin || '').trim() || null,
            is_weigh: isWeigh,
            allow_decimal_qty: isWeigh,
            business_type: manageType === 3 ? 3 : 1,
            attr_fresh: Number(body?.is_fresh ?? body?.isFresh ?? 0) ? 1 : 0,
            stock_manage: 1,
            status: 1,
            allow_sale: 1,
            allow_change_price: 1,
        });
        return { sku_id: Number(id), sku_code: sku, name, duplicated: false };
    }
    async promotions() {
        const storeId = (0, context_1.currentStoreId)();
        const today = this.todayStr();
        const rows = await this.db.query(`SELECT id, code, mode, scheme, scope,
              DATE_FORMAT(start_date,'%Y-%m-%d') AS start_date,
              DATE_FORMAT(end_date,'%Y-%m-%d') AS end_date,
              day_type, weekdays, monthdays,
              time_start, time_end, threshold_amount, reduce_amount, discount_rate,
              gift_qty, gift_desc, remark, multiple
         FROM promotion
        WHERE status=1 AND is_deleted=0 AND store_id IN (?,0)
          AND (start_date IS NULL OR start_date<=?) AND (end_date IS NULL OR end_date>=?)
        ORDER BY id DESC`, [storeId, today, today]);
        if (!rows.length)
            return { list: [] };
        const ids = rows.map((r) => r.id);
        const marks = ids.map(() => '?').join(',');
        const items = await this.db.query(`SELECT i.promotion_id, i.product_id, i.product_code, i.name, i.promo_price, i.limit_qty, p.member_price
         FROM promotion_item i LEFT JOIN product p ON p.id=i.product_id
        WHERE i.promotion_id IN (${marks})`, ids);
        const typeCode = { special: 1, discount: 2, cutoff: 3, gift: 4, exchange: 5, coupon: 6, merge: 7 };
        const typeName = { special: '特价', discount: '折扣', cutoff: '满减', gift: '赠品', exchange: '换购', coupon: '赠券', merge: '融合' };
        const scopeType = { all: 1, category: 2, brand: 3, item: 4 };
        const scopeName = { all: '全场', category: '按类别', brand: '按品牌', item: '按单品' };
        return {
            list: rows.map((r) => ({
                id: r.id,
                promo_no: r.code,
                name: (0, promotion_defs_1.findScheme)(r.scheme)?.scheme.name || r.scheme,
                promo_type: typeCode[r.mode] || 1,
                type_name: typeName[r.mode] || '',
                sub_type: 0,
                scope_type: scopeType[r.scope] || (items.some((i) => i.promotion_id === r.id) ? 4 : 1),
                scope_name: scopeName[r.scope] || (items.some((i) => i.promotion_id === r.id) ? '按单品' : '全场'),
                scope_ids: '',
                full_amount: Number(r.threshold_amount || 0),
                reduce_amount: Number(r.reduce_amount || 0),
                discount_rate: Number(r.discount_rate || 0),
                gift_sku_id: 0,
                gift_qty: Number(r.gift_qty || 0),
                buy_sku_id: 0, buy_qty: 0, buy_price: 0,
                limit_qty: 0,
                member_only: false,
                member_cat_id: 0,
                begin_date: r.start_date ? (0, datetime_1.ymd)(r.start_date) : '',
                end_date: r.end_date ? (0, datetime_1.ymd)(r.end_date) : '',
                week_days: r.day_type === 'weekly' ? String(r.weekdays || '') : '',
                begin_time: r.time_start || '00:00',
                end_time: r.time_end || '23:59',
                priority: 0,
                remark: r.remark || r.gift_desc || '',
                items: items.filter((i) => i.promotion_id === r.id).map((i) => ({
                    promotion_id: i.promotion_id,
                    sku_id: Number(i.product_id),
                    sku_code: i.product_code || '',
                    sku_name: i.name || '',
                    promo_price: Number(i.promo_price || 0),
                    discount_rate: Number(r.discount_rate || 0),
                    limit_qty: Number(i.limit_qty || 0),
                })),
            })),
        };
    }
    async promotionCalc(body) {
        const storeId = (0, context_1.currentStoreId)();
        if (!(storeId > 0))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '总部账号请先选择门店');
        const memberId = Number(body?.member_id || 0) || undefined;
        const raw = Array.isArray(body?.items) ? body.items : [];
        if (!raw.length) {
            return { lines: [], promo_discount: 0, promo_save: 0, goods_amount: 0, hits: [], gifts: [] };
        }
        const ids = [...new Set(raw.map((i) => Number(i.sku_id || 0)).filter((n) => n > 0))];
        if (!ids.length)
            throw new result_1.BizException(result_1.Code.CART_EMPTY, '购物车为空');
        const marks = ids.map(() => '?').join(',');
        const products = await this.db.query(`SELECT id, name, sale_price, member_price, category_id, brand_id, supplier_id, cost_price
         FROM product WHERE id IN (${marks}) AND is_deleted=0`, ids);
        await (0, store_price_1.applyStorePrices)(this.db, storeId, products);
        const byId = new Map(products.map((p) => [Number(p.id), p]));
        const items = raw
            .map((i) => {
            const p = byId.get(Number(i.sku_id || 0));
            if (!p)
                return null;
            const memBase = (0, member_pricing_1.memberPriceCap)(p.member_price, p.sale_price);
            return {
                productId: Number(p.id), qty: Number(i.qty || 0),
                salePrice: p.sale_price, memberPrice: memBase != null ? Number(memBase) : undefined,
                categoryId: p.category_id, brandId: p.brand_id, supplierId: p.supplier_id, cost: p.cost_price,
                clientId: Number(i.client_id || 0),
                given: i.price != null ? Number(i.price) : null,
            };
        })
            .filter(Boolean);
        const quote = await this.pricing.quote(storeId, !!memberId, items);
        const lines = quote.lines.map((l, idx) => {
            const src = items[idx] || {};
            const isMember = !!memberId;
            const salePrice = new decimal_js_1.default(l.salePrice);
            const base = new decimal_js_1.default(l.basePrice);
            const memberCut = isMember ? salePrice.sub(base).mul(l.qty).toDecimalPlaces(2) : new decimal_js_1.default(0);
            const lineCut = base.mul(l.qty).sub(l.amount).toDecimalPlaces(2);
            const stampMap = {
                special: '特', discount: '折', cutoff: '减', gift: '赠',
                exchange: '换', coupon: '券', merge: '堆',
            };
            const stamp = l.promotionCode
                ? (stampMap[String(l.mode || '')] || '促')
                : (isMember && base.lt(salePrice) ? '会' : '');
            return {
                client_id: src.clientId || 0,
                sku_id: l.productId,
                qty: l.qty,
                sale_price: l.salePrice,
                base_price: l.basePrice,
                final_price: l.finalPrice,
                amount: l.amount,
                promo_discount: lineCut.toNumber(),
                member_discount: memberCut.toNumber(),
                promotion_code: l.promotionCode || '',
                scheme_name: l.schemeName || '',
                stamp,
                stamp_kind: l.promotionCode ? String(l.mode || 'promo') : (stamp ? 'member' : ''),
            };
        });
        const hits = quote.lines
            .filter((l) => l.promotionCode)
            .map((l) => ({
            name: `${l.schemeName}（${l.promotionCode}）`,
            type_name: l.schemeName || '',
            discount: l.saved,
        }));
        const saleTotal = lines.reduce((s, l) => s + Number(l.sale_price) * Number(l.qty), 0);
        return {
            lines,
            promo_discount: safetyRound(quote.promotionDiscount),
            promo_save: safetyRound(saleTotal - quote.payable),
            goods_amount: safetyRound(quote.original),
            hits,
            gifts: [],
            balance: safetyRound(quote.payable),
            benefit_warn: [...(quote.gifts || []), ...(quote.notes || [])].join('；'),
        };
    }
    todayStr() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    async pointRule() {
        const row = await this.db.one('SELECT config_value FROM sys_config WHERE config_key=?').catch(() => null);
        return { enabled: true, rate: 1, use_rate: 100, max_rate: 0, raw: row?.config_value ?? null };
    }
    async screen() { return { lines: [] }; }
    async recommend() { return []; }
    async shiftRow() {
        const storeId = (0, context_1.currentStoreId)();
        const u = (0, context_1.currentUser)();
        if (!(storeId > 0))
            return null;
        return await this.db.one(`SELECT id, shift_no, cashier_id, open_time, close_time, open_amount, close_amount,
              order_count, total_amount, status, remark
         FROM cashier_shift
        WHERE store_id=? AND cashier_id=? AND status=1
        ORDER BY id DESC LIMIT 1`, [storeId, u?.userId ?? 0]).catch(() => null);
    }
    async shiftCurrent() {
        const row = await this.shiftRow();
        if (!row)
            return null;
        return {
            shift_no: row.shift_no,
            cashier_id: Number(row.cashier_id),
            open_time: (0, datetime_1.ymdhmsText)(row.open_time),
            begin_cash: Number(row.open_amount || 0),
            status: 1,
        };
    }
    async shiftOpen(body) {
        const storeId = (0, context_1.currentStoreId)();
        const u = (0, context_1.currentUser)();
        if (!(storeId > 0))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '未指定收银门店：请用门店账号登录，或先选门店');
        const exist = await this.shiftRow();
        if (exist)
            return { shift_no: exist.shift_no, open_time: (0, datetime_1.ymdhmsText)(exist.open_time), begin_cash: Number(exist.open_amount || 0) };
        const pad = (n) => String(n).padStart(2, '0');
        const d = new Date();
        const no = 'S' + String(d.getFullYear()).slice(2) + pad(d.getMonth() + 1) + pad(d.getDate())
            + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds())
            + String(Math.floor(Math.random() * 900) + 100);
        const beginCash = Number(body?.begin_cash ?? body?.beginCash ?? 0) || 0;
        await this.db.insert('cashier_shift', {
            store_id: storeId,
            shift_no: no,
            cashier_id: u?.userId ?? 0,
            open_time: new Date(),
            open_amount: beginCash,
            order_count: 0,
            total_amount: 0,
            status: 1,
        });
        return { shift_no: no, open_time: (0, datetime_1.ymdhmsText)(new Date()), begin_cash: beginCash };
    }
    async shiftClose(body) {
        const storeId = (0, context_1.currentStoreId)();
        const row = await this.shiftRow();
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '没有进行中的班次（可能已在别处交班）');
        const u = (0, context_1.currentUser)();
        const last = await this.db.one(`SELECT close_time FROM cashier_shift
        WHERE store_id=? AND cashier_id=? AND status=2 AND close_time IS NOT NULL
        ORDER BY close_time DESC LIMIT 1`, [storeId, u?.userId ?? 0]).catch(() => null);
        const start = last?.close_time ?? new Date(new Date().setHours(0, 0, 0, 0));
        const actual = Number(body?.actual_cash ?? body?.actualCash ?? row.close_amount ?? 0) || 0;
        const remark = String(body?.remark ?? '').slice(0, 190);
        const prize = await this.shiftPrizeSummary(storeId, u?.userId ?? 0, start);
        const capActualRaw = body?.cap_actual ?? body?.capActual;
        const capActual = capActualRaw == null ? Number(prize.cap_expect) : (Number(capActualRaw) || 0);
        const capExpect = Number(prize.cap_expect);
        const capDiff = Math.max(0, Number((capExpect - capActual).toFixed(3)));
        const avgCost = capExpect > 0 ? Number((Number(prize.cap_cost) / capExpect).toFixed(2)) : 0;
        const capDiffAmount = capDiff > 0 ? Number((capDiff * avgCost).toFixed(2)) : 0;
        const capReason = String(body?.cap_diff_reason ?? body?.capDiffReason ?? '').slice(0, 20);
        const capNote = String(body?.cap_diff_note ?? body?.capDiffNote ?? '').slice(0, 190);
        const capMode = Number(body?.cap_diff_mode ?? body?.capDiffMode ?? 1) === 2 ? 2 : 1;
        const cashFinal = capMode === 2 && capDiffAmount > 0
            ? Number((actual + capDiffAmount).toFixed(2)) : actual;
        let deductionId = null;
        let stat = null;
        await this.db.transaction(async (tx) => {
            await tx.execute(`UPDATE sales_order SET shift_id=?
          WHERE store_id=? AND cashier_id=? AND status IN (2,3)
            AND paid_at>=? AND paid_at<=NOW() AND (shift_id IS NULL OR shift_id=0)`, [row.id, storeId, u?.userId ?? 0, start]).catch(() => null);
            await tx.execute(`UPDATE member_recharge SET shift_id=?
          WHERE store_id=? AND operator_id=? AND shift_id IS NULL AND status=1
            AND created_at>=? AND created_at<=NOW()`, [row.id, storeId, u?.userId ?? 0, start]).catch(() => null);
            stat = await tx.one(`SELECT COUNT(*) cnt,
                (IFNULL(SUM(paid_amount),0) - IFNULL(SUM(refunded_amount),0) + 0e0) amt
           FROM sales_order WHERE shift_id=? AND status IN (2,3)`, [row.id]).catch(() => null);
            const cCash = await tx.one(`SELECT COALESCE(SUM(p.amount - COALESCE(p.refunded_amount,0)),0) v
           FROM sales_payment p JOIN sales_order o ON o.id=p.order_id
          WHERE o.shift_id=? AND p.channel='cash'`, [row.id]).catch(() => null);
            const cRec = await tx.one(`SELECT COALESCE(SUM(amount),0) v FROM member_recharge
          WHERE shift_id=? AND channel='cash' AND status=1`, [row.id]).catch(() => null);
            const cRef = await tx.one(`SELECT COALESCE(SUM(f.amount),0) v FROM sales_refund f JOIN sales_order fo ON fo.id=f.order_id
          WHERE f.shift_id=? AND f.status=5 AND LOWER(f.channel)='cash'
            AND (fo.shift_id IS NULL OR fo.shift_id=0 OR fo.shift_id<>f.shift_id)`, [row.id]).catch(() => null);
            const salesCash = Number(cCash?.v || 0);
            const rechargeCash = Number(cRec?.v || 0);
            const refundCash = Number(cRef?.v || 0);
            const shiftCash = (salesCash + rechargeCash - refundCash).toFixed(2);
            const closed = await tx.execute(`UPDATE cashier_shift
            SET open_time=?, close_time=NOW(), close_amount=?, order_count=?, total_amount=?, status=2, remark=?,
                cash_amount=?, recharge_cash=?,
                prize_qty=?, prize_amount=?, cap_expect=?, cap_actual=?, cap_diff=?, cap_diff_amount=?,
                cap_diff_reason=?, cap_diff_note=?, cap_diff_mode=?
          WHERE id=? AND status=1`, [start, cashFinal, Number(stat?.cnt || 0), Number(stat?.amt || 0), remark,
                shiftCash, rechargeCash.toFixed(2),
                Number(prize.prize_qty), Number(prize.prize_amount), capExpect, capActual, capDiff, capDiffAmount,
                capReason, capNote, capMode, row.id]);
            if (!closed?.affectedRows) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该班次已交班，请刷新后查看交班单');
            }
            await tx.execute(`UPDATE prize_record SET shift_id=?
          WHERE store_id=? AND cashier_id=? AND created_at>=? AND (shift_id IS NULL OR shift_id=0)`, [row.id, storeId, u?.userId ?? 0, start]).catch(() => null);
            if (capMode === 1 && capDiffAmount > 0) {
                deductionId = await tx.insert('staff_deduction', {
                    store_id: storeId,
                    staff_id: u?.userId ?? 0,
                    shift_id: row.id,
                    source: 1,
                    ref_qty: capDiff.toString(),
                    unit_price: avgCost.toString(),
                    amount: capDiffAmount.toString(),
                    reason: capReason || '其他',
                    note: capNote,
                    status: 1,
                    created_at: new Date(),
                });
            }
        });
        return {
            shift_no: row.shift_no,
            close_time: (0, datetime_1.ymdhmsText)(new Date()),
            actual_cash: cashFinal,
            order_count: Number(stat?.cnt || 0),
            total_amount: Number(stat?.amt || 0),
            prize_qty: Number(prize.prize_qty),
            prize_amount: Number(prize.prize_amount),
            cap_expect: capExpect,
            cap_actual: capActual,
            cap_diff: capDiff,
            cap_diff_amount: capDiffAmount,
            cap_diff_mode: capMode,
            deduction_id: deductionId,
        };
    }
    async shiftPrizeSummary(storeId, cashierId, start) {
        const agg = await this.db.one(`SELECT IFNULL(SUM(p.qty),0)+0e0 qty,
              IFNULL(SUM(p.amount),0)+0e0 amt,
              IFNULL(SUM(p.cap_qty),0)+0e0 cap_expect,
              IFNULL(SUM(p.cap_qty * p.unit_cost),0)+0e0 cap_cost
         FROM prize_record p
         JOIN sales_order o ON o.id=p.order_id
        WHERE p.store_id=? AND p.cashier_id=? AND p.created_at>=? AND o.status<>4`, [storeId, cashierId, start]).catch(() => null);
        const lines = await this.db.query(`SELECT p.product_id, p.product_name, p.barcode,
              IFNULL(SUM(p.qty),0)+0e0 qty,
              IFNULL(SUM(p.amount),0)+0e0 amount,
              IFNULL(SUM(p.cap_qty),0)+0e0 cap_qty
         FROM prize_record p
         JOIN sales_order o ON o.id=p.order_id
        WHERE p.store_id=? AND p.cashier_id=? AND p.created_at>=? AND o.status<>4
        GROUP BY p.product_id, p.product_name, p.barcode
        ORDER BY qty DESC`, [storeId, cashierId, start]).catch(() => []);
        return {
            prize_qty: Number(agg?.qty || 0),
            prize_amount: Number(agg?.amt || 0),
            cap_expect: Number(agg?.cap_expect || 0),
            cap_cost: Number(agg?.cap_cost || 0),
            lines: (lines || []).map((r) => ({
                product_id: Number(r.product_id),
                product_name: r.product_name,
                barcode: r.barcode,
                qty: Number(r.qty),
                amount: Number(r.amount),
                cap_qty: Number(r.cap_qty),
            })),
        };
    }
    async shiftPrizePreview() {
        const storeId = (0, context_1.currentStoreId)();
        const u = (0, context_1.currentUser)();
        const last = await this.db.one(`SELECT close_time FROM cashier_shift
        WHERE store_id=? AND cashier_id=? AND status=2 AND close_time IS NOT NULL
        ORDER BY close_time DESC LIMIT 1`, [storeId, u?.userId ?? 0]).catch(() => null);
        const start = last?.close_time ?? new Date(new Date().setHours(0, 0, 0, 0));
        const s = await this.shiftPrizeSummary(storeId, u?.userId ?? 0, start);
        return { ...s, start_time: (0, datetime_1.ymdhmsText)(start), stage: 'preview' };
    }
    async coupons() { return []; }
    clientDownloadDir() {
        return path.join(__dirname, '..', '..', '..', 'public', 'download');
    }
    clientLatest() {
        try {
            const v = fs.readFileSync(path.join(this.clientDownloadDir(), 'client-version.txt'), 'utf8').trim();
            return v.replace(/^v/i, '');
        }
        catch {
            return '';
        }
    }
    clientNotes() {
        try {
            return fs
                .readFileSync(path.join(this.clientDownloadDir(), 'client-notes.txt'), 'utf8')
                .replace(/\r/g, '')
                .trim()
                .split('\n')
                .slice(0, 6)
                .join('\n');
        }
        catch {
            return '';
        }
    }
    static cmpVer(a, b) {
        const pa = String(a || '').split(/[.\-+]/).map((x) => parseInt(x, 10) || 0);
        const pb = String(b || '').split(/[.\-+]/).map((x) => parseInt(x, 10) || 0);
        const n = Math.max(pa.length, pb.length);
        for (let i = 0; i < n; i++) {
            const d = (pa[i] || 0) - (pb[i] || 0);
            if (d)
                return d > 0 ? 1 : -1;
        }
        return 0;
    }
    clientPkg(ver) {
        const dir = this.clientDownloadDir();
        try {
            const cands = fs.readdirSync(dir).filter((f) => /\.(exe|zip)$/i.test(f));
            let hit = ver ? cands.filter((f) => f.includes(ver)) : [];
            if (!hit.length)
                hit = cands.filter((f) => /MiLiCashier_Setup/i.test(f));
            if (!hit.length)
                return null;
            const exe = hit.filter((f) => /\.exe$/i.test(f));
            const pick = (exe.length ? exe : hit).sort().pop();
            const full = path.join(dir, pick);
            return { file: full, name: pick, size: fs.statSync(full).size };
        }
        catch {
            return null;
        }
    }
    async clientVersion(v) {
        const latest = this.clientLatest();
        const pkg = latest ? this.clientPkg(latest) : null;
        let sha = '';
        if (pkg && /\.exe$/i.test(pkg.name)) {
            const key = pkg.name + ':' + pkg.size;
            sha = SHA_CACHE.get(key) || '';
            if (!sha) {
                try {
                    sha = crypto.createHash('sha256').update(fs.readFileSync(pkg.file)).digest('hex');
                    SHA_CACHE.set(key, sha);
                }
                catch {
                    sha = '';
                }
            }
        }
        return {
            ok: true,
            latest: latest || '',
            notes: latest
                ? this.clientNotes() || `收银台 ${latest}：收银主链路与后台字段打通（赠品/兑奖行、会员券、升级与日志通道）`
                : '',
            size: pkg ? pkg.size : 0,
            sha256: sha,
            filename: pkg ? pkg.name : '',
            has_file: !!(pkg && /\.exe$/i.test(pkg.name)),
            has_update: !!latest && PosCompatService_1.cmpVer(latest, v) > 0,
            pkg_url: '',
            disk_url: '',
            disk_pwd: '',
        };
    }
    async clientDownload(v, res) {
        const pkg = this.clientPkg(String(v || '').trim());
        if (!pkg)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '服务器上没有这个版本的安装包');
        return res.download(pkg.file, pkg.name);
    }
    async clientLog(body) {
        const action = String(body?.action || '').toLowerCase();
        if (action === 'batch' && Array.isArray(body?.logs)) {
            const r = await this.cashierLog.saveBatch(body.logs, '');
            if (!r.ok)
                return { ok: false, msg: r.msg, created: 0, dup: 0, failed: [] };
            return { ok: true, created: r.created, dup: r.dup, failed: r.failed };
        }
        const no = 'L' + Date.now() + String(Math.floor(Math.random() * 900) + 100);
        try {
            const dir = path.join(__dirname, '..', '..', '..', 'logs');
            fs.mkdirSync(dir, { recursive: true });
            const line = JSON.stringify({ at: new Date().toISOString(), log_no: no, ...(body || {}) }).slice(0, 8000);
            fs.appendFileSync(path.join(dir, 'pos-client.log'), line + '\n');
        }
        catch {
        }
        return { log_no: no, received: true };
    }
    async cashierLogPing() {
        return this.cashierLog.ping();
    }
    async shopSupport() {
        const sid = (0, context_1.currentStoreId)();
        let name = '';
        if (sid > 0) {
            const row = await this.db
                .one('SELECT name FROM store WHERE id=? LIMIT 1', [sid])
                .catch(() => null);
            name = String(row?.name || '');
        }
        return { shop_name: name, store_id: sid };
    }
    mapChannel(payType) {
        const raw = String(payType ?? '').trim();
        if (!raw)
            return 'cash';
        const t = raw.toUpperCase();
        switch (t) {
            case 'CASH':
            case '现金':
            case '现金支付': return 'cash';
            case 'WECHAT':
            case 'WX':
            case 'WECHATPAY':
            case '微信':
            case '微信支付': return 'wechat';
            case 'ALIPAY':
            case 'ZFB':
            case '支付宝':
            case '支付宝支付': return 'alipay';
            case 'BANK':
            case 'CARD':
            case '银行卡':
            case '银联':
            case '刷卡':
            case 'UNIONPAY': return 'card';
            case 'BALANCE':
            case 'MEMBER':
            case 'MEMBER_CARD':
            case 'STOREDVALUE':
            case '储值':
            case '余额':
            case '会员卡':
            case '会员余额': return 'balance';
            case 'JUCAI':
            case 'JUCAIPAY':
            case '巨彩':
            case '巨彩付': return 'jucai';
            case 'CONGMINGPAY':
            case 'CONGMING':
            case '聪明付':
            case '萤火虫':
            case '聪明付款': return 'congmingpay';
            case 'COUPON':
            case '优惠券': return 'coupon';
            case 'POINTS':
            case '积分': return 'points';
            case 'TAIMI':
            case '太米':
            case '太米积分': return 'taimi';
            case 'JINGYOUMI':
            case 'JYM':
            case '鲸有米': return 'jingyoumi';
            case 'OTHER':
            case '其他': return 'other';
            default:
                try {
                    console.warn('[pos-compat] 未识别的付款方式，按 other 记账：' + raw);
                }
                catch { }
                return 'other';
        }
    }
};
exports.PosCompatService = PosCompatService;
exports.PosCompatService = PosCompatService = PosCompatService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService,
        order_service_1.OrderService,
        refund_service_1.RefundService,
        product_rules_1.ProductRulesService,
        promotion_pricing_service_1.PromotionPricingService,
        bizscope_service_1.BizScopeService,
        cashier_log_service_1.CashierLogService])
], PosCompatService);
//# sourceMappingURL=pos-compat.service.js.map