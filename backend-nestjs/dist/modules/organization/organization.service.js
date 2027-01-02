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
exports.OrganizationService = void 0;
exports.parseChannelConfig = parseChannelConfig;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const result_1 = require("../../common/result");
const secret_1 = require("../../common/secret");
const sequence_1 = require("../../infra/sequence");
const context_1 = require("../../common/context");
const STORE_TYPES = { 1: '总部', 2: '直营店', 3: '加盟店', 4: '配送中心' };
const STORE_PROPERTIES = ['配送中心', '区域中心', '直营店', '加盟店', '仓库'];
const STORE_CATEGORIES = ['默省类别', '直营类别', '加盟类别', '配送类别', '其它类别'];
const WAREHOUSE_CATEGORIES = ['常温仓', '冷仓', '素材仓', '门店仓', '半成品仓'];
const DEFAULT_PAYMENTS = [
    { code: 'CASH', name: '现金', allow_recharge: 0, show_pos: 1 },
    { code: 'MEMBER_CARD', name: '会员卡', allow_recharge: 1, show_pos: 1 },
    { code: 'COUPON', name: '优惠券', allow_recharge: 0, show_pos: 1 },
    { code: 'POINTS', name: '积分', allow_recharge: 0, show_pos: 1 },
    { code: 'WECHAT', name: '微信', allow_recharge: 1, show_pos: 1 },
    { code: 'ALIPAY', name: '支付宝', allow_recharge: 1, show_pos: 1 },
    { code: 'JUCAI', name: '巨彩付', allow_recharge: 0, show_pos: 1 },
    { code: 'CONGMINGPAY', name: '萤火虫', allow_recharge: 0, show_pos: 1 },
    { code: 'TAIMI', name: '太米积分', allow_recharge: 0, show_pos: 1 },
    { code: 'JINGYOUMI', name: '鲸有米', allow_recharge: 0, show_pos: 1 },
];
const TAIMI_FAMILY_CODES = ['TAIMI', 'JINGYOUMI'];
const isTaimiFamilyCode = (code) => TAIMI_FAMILY_CODES.includes(String(code || '').toUpperCase());
const CHANNEL_TYPES = {
    cash: '现金',
    member: '会员储值',
    coupon: '优惠券',
    points: '积分',
    bank: '银行卡',
    wechat: '微信',
    alipay: '支付宝',
    jucai: '巨彩付',
    congmingpay: '萤火虫',
    taimi: '太米积分',
    jingyoumi: '鲸有米',
    other: '其他（线下收款）',
};
const DEFAULT_CODE_CHANNEL_TYPE = {
    CASH: 'cash', MEMBER_CARD: 'member', COUPON: 'coupon', POINTS: 'points',
    WECHAT: 'wechat', ALIPAY: 'alipay', JUCAI: 'jucai', CONGMINGPAY: 'congmingpay',
    TAIMI: 'taimi', JINGYOUMI: 'jingyoumi',
};
const DEFAULT_CHANNEL_CONFIG = {
    JUCAI: {
        mode: 'demo', api_url: 'https://dev.jucaishangfu.com', mch_no: '', app_id: '',
        secret: '', term_id: '88888888', business_source: 'A007', notify_url: '',
    },
    CONGMINGPAY: {
        mode: 'demo', api_url: 'http://pay.congmingpay.com', shop_id: '', key: '',
        device: '100101', notify_url: '', env: 'sandbox',
    },
    TAIMI: {
        mode: 'demo', base_url: 'https://gas.taimi100.com', shop_no: '', username: '',
        password: '', ratio: 1, alert_webhook: '',
        logo: '/img/taimi-logo.png',
    },
    JINGYOUMI: {
        mode: 'production', base_url: 'http://zhyz.jucaishangfu.com', shop_no: '', username: '',
        password: '', ratio: 1, alert_webhook: '',
        logo: '/img/jingyoumi-logo.png',
    },
};
const CHANNEL_ENV_PRESETS = {
    JUCAI: {
        channelName: '巨彩付',
        envs: {
            test: {
                label: '测试环境', mode: 'demo', env: 'sandbox', api_url: 'https://dev.jucaishangfu.com',
                business_source: 'A007', editableDomain: false,
                note: '测试环境固定使用巨彩测试网关与渠道号 A007，演示模式无需真实商户号。',
            },
            production: {
                label: '正式环境', mode: 'production', env: 'production', api_url: 'https://api.jucaishangfu.com',
                business_source: 'A007', editableDomain: false,
                note: '正式网关固定为 api.jucaishangfu.com（系统内置，不用填）；只要配齐商户号、应用ID、密钥即可真收款。',
            },
        },
    },
    CONGMINGPAY: {
        channelName: '萤火虫',
        envs: {
            test: {
                label: '沙箱环境', mode: 'sandbox', env: 'sandbox', api_url: 'http://pay.congmingpay.com',
                editableDomain: false,
                note: '萤火虫沙箱与正式同域名，沙箱走平台预置测试商户号；无需填写商户号/秘钥即可演示。',
            },
            production: {
                label: '正式环境', mode: 'production', env: 'production', api_url: 'http://pay.congmingpay.com',
                editableDomain: false,
                note: '正式与沙箱同域名，靠商户号+秘钥区分；切换到正式必须填写商户id(shop_id)与秘钥(key)，否则通道不可用。',
            },
        },
    },
};
const FIXED_CHANNEL_GATEWAYS = {
    JUCAI: { test: 'https://dev.jucaishangfu.com', production: 'https://api.jucaishangfu.com' },
    CONGMINGPAY: { test: 'http://pay.congmingpay.com', production: 'http://pay.congmingpay.com' },
};
function pinChannelGateway(code, cfg) {
    const fixed = FIXED_CHANNEL_GATEWAYS[String(code || '').toUpperCase()];
    if (!fixed || !cfg || typeof cfg !== 'object')
        return cfg;
    const isProd = String(cfg.mode || '').toLowerCase() === 'production';
    cfg.api_url = isProd ? fixed.production : fixed.test;
    cfg.prod_api_url = fixed.production;
    return cfg;
}
function parseChannelConfig(code, raw) {
    let cfg = {};
    if (typeof raw === 'string' && raw.trim()) {
        try {
            cfg = JSON.parse(raw);
        }
        catch {
            cfg = {};
        }
    }
    else if (raw && typeof raw === 'object')
        cfg = raw;
    return { ...(DEFAULT_CHANNEL_CONFIG[code] || {}), ...cfg };
}
function pageArgs(q) {
    const page = Math.max(1, Number(q?.page || 1));
    const size = Math.min(200, Math.max(1, Number(q?.size || 20)));
    return { page, size, offset: (page - 1) * size };
}
let OrganizationService = class OrganizationService {
    db;
    seq;
    constructor(db, seq) {
        this.db = db;
        this.seq = seq;
    }
    async onModuleInit() { await this.ensurePaymentDefaults(); }
    storeTypes() {
        return Object.entries(STORE_TYPES).map(([value, name]) => ({ value: Number(value), name }));
    }
    storeProperties() { return STORE_PROPERTIES.map((name) => ({ name })); }
    storeCategories() { return STORE_CATEGORIES.map((name) => ({ name })); }
    async storeOptions() {
        const rows = await this.db.query('SELECT id,code,name,type FROM store WHERE company_id=1 AND is_deleted=0 AND status=1 ORDER BY id');
        return rows.map((r) => ({
            id: r.id,
            code: r.code,
            name: r.name || '',
            displayName: r.name || `未命名门店 ${r.code || ''}`.trim(),
            type: Number(r.type ?? 2),
        }));
    }
    async listStores(q) {
        const { page, size, offset } = pageArgs(q);
        const where = ['s.company_id=1', 's.is_deleted=0'];
        const params = [];
        if (q?.keyword) {
            where.push('(s.name LIKE ? OR s.code LIKE ? OR s.mnemonic LIKE ? OR s.region LIKE ?)');
            const kw = `%${q.keyword}%`;
            params.push(kw, kw, kw, kw);
        }
        if (q?.type) {
            where.push('s.type=?');
            params.push(Number(q.type));
        }
        if (q?.status !== '' && q?.status != null) {
            where.push('s.status=?');
            params.push(Number(q.status));
        }
        const sqlWhere = where.join(' AND ');
        const total = (await this.db.one(`SELECT COUNT(*) c FROM store s WHERE ${sqlWhere}`, params))?.c || 0;
        const rows = await this.db.query(`SELECT s.*, p.name parent_name,
              EXISTS(SELECT 1 FROM sales_order so WHERE so.store_id=s.id) has_sales,
              EXISTS(SELECT 1 FROM inventory i WHERE i.store_id=s.id AND i.quantity<>0) has_stock
       FROM store s LEFT JOIN store p ON p.id=s.parent_id
       WHERE ${sqlWhere} ORDER BY s.type,s.id LIMIT ? OFFSET ?`, [...params, size, offset]);
        return {
            total: Number(total),
            records: rows.map((r) => ({
                id: r.id, code: r.code, name: r.name || '',
                displayName: r.name || `未命名门店 ${r.code || ''}`.trim(),
                mnemonic: r.mnemonic || '',
                type: r.type, typeText: STORE_TYPES[r.type] || '直营店',
                property: r.property || '', parentId: r.parent_id || null, parentName: r.parent_name || '',
                region: r.region || '', category: r.category || '', supervisor: r.supervisor || '',
                distributionCenter: r.distribution_center || '', deliveryCycle: r.delivery_cycle || '',
                deliveryDays: r.delivery_days || 0, documentPrefix: r.document_prefix || '',
                negativeStockMode: r.negative_stock_mode || '同系统设置', roundingMode: r.rounding_mode || '同系统设置',
                requestTimeStart: r.request_time_start || '', requestTimeEnd: r.request_time_end || '',
                requestCycleDays: Number(r.request_cycle_days ?? 7),
                arriveDelayDays: Number(r.arrive_delay_days ?? 1),
                safeDays: Number(r.safe_days ?? 2),
                phone: r.phone || '', address: r.address || '',
                allowInout: !!r.allow_inout, allowRetail: !!r.allow_retail, allowDelivery: !!r.allow_delivery,
                status: Number(r.status), createdAt: r.created_at,
                hasSales: !!Number(r.has_sales), hasStock: !!Number(r.has_stock),
                canDelete: Number(r.type) !== 1 && !Number(r.has_sales) && !Number(r.has_stock),
            })),
        };
    }
    async nextStoreCode() {
        const rows = await this.db.query('SELECT code FROM store WHERE company_id=1 AND is_deleted=0');
        const used = new Set(rows.map((r) => String(r.code)));
        for (let i = 1; i <= 999; i++) {
            const c = String(i).padStart(3, '0');
            if (!used.has(c))
                return c;
        }
        throw new result_1.BizException(result_1.Code.PARAM_ERROR, '门店编码 001~999 已用尽');
    }
    async storeFields(body, id = 0) {
        const name = String(body?.name || '').trim();
        if (!name)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '机构名称不能为空');
        const type = Number(body?.type || 2);
        if (!STORE_TYPES[type])
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择机构类型');
        let code = String(body?.code || '').trim();
        if (type === 1) {
            code = '000';
        }
        else if (code) {
            if (!/^\d{3}$/.test(code) || code === '000') {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '门店编码必须是 001~999 的三位数字（000 保留给总部）');
            }
        }
        else {
            code = await this.nextStoreCode();
        }
        const dup = await this.db.one('SELECT id FROM store WHERE company_id=1 AND code=? AND is_deleted=0 AND id<>?', [code, id]);
        if (dup)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '机构编码已被占用，请换一个');
        if (type === 1) {
            const hq = await this.db.one('SELECT id FROM store WHERE company_id=1 AND type=1 AND is_deleted=0 AND id<>?', [id]);
            if (hq)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '总部只能有一个，请先调整已有总部');
        }
        const parentId = Number(body?.parentId || 0) || null;
        if (parentId && parentId === id)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '上级机构不能是自己');
        return {
            company_id: 1, code, name,
            type,
            mnemonic: String(body?.mnemonic || '').trim() || null,
            region: body?.region || null,
            category: body?.category || null,
            property: body?.property || null,
            parent_id: parentId,
            supervisor: body?.supervisor || null,
            distribution_center: body?.distributionCenter || null,
            delivery_cycle: body?.deliveryCycle || null,
            delivery_days: Number(body?.deliveryDays || 0),
            phone: body?.phone || null,
            address: addressOf(body),
            use_flag: body?.useFlag === 0 ? 0 : 1,
            allow_inout: body?.allowInout ? 1 : 0,
            allow_retail: body?.allowRetail ? 1 : 0,
            allow_delivery: (type === 1 || type === 4) && body?.allowDelivery ? 1 : 0,
            negative_stock_mode: body?.negativeStockMode || '同系统设置',
            document_prefix: body?.documentPrefix || null,
            rounding_mode: body?.roundingMode || '同系统设置',
            request_time_start: body?.requestTimeStart || null,
            request_time_end: body?.requestTimeEnd || null,
            request_cycle_days: Math.max(1, Math.min(60, Math.round(Number(body?.requestCycleDays ?? 7) || 7))),
            arrive_delay_days: Math.max(0, Math.min(30, Math.round(Number(body?.arriveDelayDays ?? 1) || 0))),
            safe_days: Math.max(0, Math.min(30, Math.round(Number(body?.safeDays ?? 2) || 0))),
            status: Number(body?.status) === 0 ? 0 : 1,
        };
    }
    async createStore(body) {
        const data = await this.storeFields(body);
        const id = await this.db.insert('store', data);
        void this.seq.reloadStoreTags();
        return { id };
    }
    async updateStore(id, body) {
        const old = await this.db.one('SELECT id, status FROM store WHERE id=? AND company_id=1 AND is_deleted=0', [id]);
        if (!old)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '门店不存在');
        const payload = body?.status === undefined || body?.status === null || body?.status === ''
            ? { ...body, status: Number(old.status) } : body;
        await this.db.update('store', id, await this.storeFields(payload, id));
        void this.seq.reloadStoreTags();
        return { id };
    }
    async setStoreStatus(id, status) {
        const store = await this.db.one('SELECT id, name, type, status FROM store WHERE id=? AND company_id=1 AND is_deleted=0', [id]);
        if (!store)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '门店不存在');
        const next = Number(status) === 0 ? 0 : 1;
        if (next === 0 && Number(store.type) === 1) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '总部机构不能停用');
        }
        if (Number(store.status) === next)
            return { id, status: next };
        await this.db.execute('UPDATE store SET status=? WHERE id=?', [next, id]);
        return { id, status: next };
    }
    async deleteStore(id) {
        const store = await this.db.one('SELECT id, code, name, type FROM store WHERE id=? AND company_id=1 AND is_deleted=0', [id]);
        if (!store)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '门店不存在');
        if (Number(store.type) === 1)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '总部机构不能删除');
        const used = await this.db.one('SELECT id FROM store WHERE parent_id=? AND is_deleted=0', [id]);
        if (used)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '存在下级机构，不能删除');
        const sale = await this.db.one('SELECT id FROM sales_order WHERE store_id=? LIMIT 1', [id]);
        if (sale)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该门店已有销售记录，不能删除，请改为「停用」');
        const inv = await this.db.one('SELECT id FROM inventory WHERE store_id=? AND quantity<>0 LIMIT 1', [id]);
        if (inv)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该门店还有库存，不能删除，请先处理库存或改为「停用」');
        await this.db.execute('UPDATE store SET is_deleted=id, status=0 WHERE id=?', [id]);
        return { id };
    }
    warehouseCategories() { return WAREHOUSE_CATEGORIES.map((name) => ({ name })); }
    async listWarehouses(q) {
        const { page, size, offset } = pageArgs(q);
        const where = ['w.is_deleted=0'];
        const params = [];
        if (q?.keyword) {
            where.push('(w.name LIKE ? OR w.code LIKE ? OR w.manager LIKE ?)');
            const kw = `%${q.keyword}%`;
            params.push(kw, kw, kw);
        }
        if (q?.storeId) {
            (0, context_1.assertStoreAccess)(Number(q.storeId));
            where.push('w.store_id=?');
            params.push(Number(q.storeId));
        }
        if (q?.category) {
            where.push('w.category=?');
            params.push(String(q.category));
        }
        const sqlWhere = where.join(' AND ');
        const total = (await this.db.one(`SELECT COUNT(*) c FROM warehouse w WHERE ${sqlWhere}`, params))?.c || 0;
        const rows = await this.db.query(`SELECT w.*, s.name store_name FROM warehouse w
       LEFT JOIN store s ON s.id=w.store_id
       WHERE ${sqlWhere} ORDER BY w.store_id,w.id LIMIT ? OFFSET ?`, [...params, size, offset]);
        return {
            total: Number(total),
            records: rows.map((r) => ({
                id: r.id, storeId: r.store_id, storeName: r.store_id ? (r.store_name || '') : '总部',
                code: r.code, name: r.name, category: r.category || '常温仓',
                area: r.area == null ? '' : Number(r.area), manager: r.manager || '', phone: r.phone || '',
                address: r.address || '', status: Number(r.status), remark: r.remark || '', createdAt: r.created_at,
            })),
        };
    }
    async warehouseFields(body) {
        const storeId = Number(body?.storeId || 0);
        if (storeId > 0)
            (0, context_1.assertStoreAccess)(storeId);
        let code = String(body?.code || '').trim();
        if (!code) {
            let n = Number((await this.db.one('SELECT COUNT(*) c FROM warehouse'))?.c || 0) + 1;
            while (await this.db.one('SELECT id FROM warehouse WHERE code=?', ['WH' + String(n).padStart(3, '0')]))
                n++;
            code = 'WH' + String(n).padStart(3, '0');
        }
        const dup = await this.db.one('SELECT id FROM warehouse WHERE store_id=? AND code=? AND id<>?', [storeId, code, Number(body?.id || 0)]);
        if (dup)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '该门店下仓库编码已存在');
        const name = String(body?.name || '').trim();
        if (!name)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '仓库名称不能为空');
        return {
            store_id: storeId, name, code,
            category: body?.category || '常温仓',
            type: storeId ? 2 : 1,
            area: body?.area === '' || body?.area == null ? null : Number(body.area),
            manager: body?.manager || null, phone: body?.phone || null, address: body?.address || null,
            remark: body?.remark || null,
            status: body?.status === 0 ? 0 : 1,
        };
    }
    async createWarehouse(body) {
        const id = await this.db.insert('warehouse', await this.warehouseFields(body));
        return { id };
    }
    async updateWarehouse(id, body) {
        const old = await this.db.one('SELECT id FROM warehouse WHERE id=? AND is_deleted=0', [id]);
        if (!old)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '仓库不存在');
        await this.db.update('warehouse', id, await this.warehouseFields({ ...body, id }));
        return { id };
    }
    async deleteWarehouse(id) {
        await this.db.execute('UPDATE warehouse SET is_deleted=1 WHERE id=?', [id]);
        return { id };
    }
    async ensurePaymentDefaults() {
        for (let i = 0; i < DEFAULT_PAYMENTS.length; i++) {
            const d = DEFAULT_PAYMENTS[i];
            const old = await this.db.one('SELECT id FROM payment_method WHERE code=? AND is_deleted=0', [d.code]);
            if (!old) {
                await this.db.insert('payment_method', {
                    code: d.code, name: d.name, system_default: 1, allow_recharge: d.allow_recharge,
                    show_pos: d.show_pos, status: 1, sort: i + 1,
                    config_json: DEFAULT_CHANNEL_CONFIG[d.code] ? JSON.stringify(DEFAULT_CHANNEL_CONFIG[d.code]) : null,
                });
            }
            else if (DEFAULT_CHANNEL_CONFIG[d.code]) {
                await this.db.execute('UPDATE payment_method SET config_json=? WHERE id=? AND (config_json IS NULL OR config_json=\'\')', [JSON.stringify(DEFAULT_CHANNEL_CONFIG[d.code]), old.id]);
            }
        }
    }
    async ensurePaymentStoreRows() {
        await this.db.execute(`INSERT IGNORE INTO payment_method_store (payment_method_id, store_id, status)
       SELECT p.id, s.id, 1 FROM payment_method p
       JOIN store s ON s.company_id=1 AND s.is_deleted=0
       LEFT JOIN payment_method_store ps
              ON ps.payment_method_id=p.id AND ps.store_id=s.id
       WHERE p.is_deleted=0 AND ps.id IS NULL`);
    }
    async paymentStores(id) {
        await this.ensurePaymentStoreRows();
        const rows = await this.db.query(`SELECT ps.store_id, ps.status, ps.name, ps.config_json, s.code store_code, s.name store_name
         FROM payment_method_store ps
         JOIN store s ON s.id=ps.store_id AND s.is_deleted=0
        WHERE ps.payment_method_id=? AND ps.is_deleted=0
        ORDER BY s.id`, [id]);
        return rows.map((r) => ({
            storeId: Number(r.store_id), storeCode: r.store_code, storeName: r.store_name,
            status: Number(r.status) === 1,
            name: r.name || '',
            configText: r.config_json || '',
        }));
    }
    async savePaymentStores(id, body) {
        const method = await this.db.one('SELECT * FROM payment_method WHERE id=? AND is_deleted=0', [id]);
        if (!method)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '付款方式不存在');
        const list = Array.isArray(body?.stores) ? body.stores : [];
        if (!list.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '没有需要保存的门店');
        const code = String(method.code || '').toUpperCase();
        const isChannel = !!DEFAULT_CHANNEL_CONFIG[code];
        for (const item of list) {
            const storeId = Number(item?.storeId || 0);
            if (!storeId)
                continue;
            (0, context_1.assertStoreAccess)(storeId);
            const old = await this.db.one('SELECT * FROM payment_method_store WHERE payment_method_id=? AND store_id=?', [id, storeId]);
            const data = { status: item?.status === false || item?.status === 0 ? 0 : 1, name: String(item?.name || '').trim() || null };
            if (isChannel) {
                const cfg = item?.config && typeof item.config === 'object' ? { ...item.config } : null;
                if (cfg) {
                    if (isTaimiFamilyCode(code)) {
                        const pwd = String(cfg.password || '');
                        if (pwd)
                            cfg.password = (0, secret_1.encryptSecret)(pwd);
                        else {
                            let oldCfg = {};
                            try {
                                oldCfg = old?.config_json ? JSON.parse(old.config_json) : {};
                            }
                            catch {
                                oldCfg = {};
                            }
                            if (oldCfg.password)
                                cfg.password = oldCfg.password;
                            else
                                delete cfg.password;
                        }
                        delete cfg.session;
                    }
                    const picked = {};
                    for (const k of Object.keys(cfg)) {
                        const v = cfg[k];
                        if (v !== '' && v !== null && v !== undefined)
                            picked[k] = v;
                    }
                    data.config_json = Object.keys(picked).length
                        ? JSON.stringify(pinChannelGateway(code, picked)) : null;
                }
            }
            if (old)
                await this.db.update('payment_method_store', old.id, { ...data, is_deleted: 0 });
            else
                await this.db.insert('payment_method_store', { payment_method_id: id, store_id: storeId, ...data });
        }
        return { id };
    }
    async paymentMethodsForStore(storeId) {
        if (Number(storeId) > 0)
            (0, context_1.assertStoreAccess)(Number(storeId));
        await this.ensurePaymentStoreRows();
        const rows = await this.db.query(`SELECT p.code, p.name, p.allow_recharge, p.channel_type,
              p.fx_enabled, p.fx_currency, p.fx_rate, p.fx_decimals, p.fx_change_mode,
              ps.name store_name, ps.status store_status
         FROM payment_method p
         LEFT JOIN payment_method_store ps
                ON ps.payment_method_id=p.id AND ps.store_id=? AND ps.is_deleted=0
        WHERE p.is_deleted=0 AND p.status=1 AND p.show_pos=1
          AND (ps.id IS NULL OR ps.status=1)
        ORDER BY p.sort, p.id`, [storeId || 0]);
        return rows.map((r) => ({
            code: r.code, name: r.store_name || r.name, allow_recharge: Number(r.allow_recharge) === 1,
            storeConfig: storeId > 0 && r.store_name ? true : false,
            channelType: r.channel_type || '',
            fxEnabled: Number(r.fx_enabled) === 1,
            fxCurrency: r.fx_currency || '',
            fxRate: r.fx_rate != null ? Number(r.fx_rate) : null,
            fxDecimals: Number(r.fx_decimals ?? 2),
            fxChangeMode: Number(r.fx_change_mode ?? 1),
        }));
    }
    async listPaymentMethods(q) {
        await this.ensurePaymentDefaults();
        await this.ensurePaymentStoreRows();
        const { page, size, offset } = pageArgs(q);
        const where = ['is_deleted=0'];
        const params = [];
        if (q?.keyword) {
            where.push('(name LIKE ? OR code LIKE ?)');
            const kw = `%${q.keyword}%`;
            params.push(kw, kw);
        }
        if (q?.status !== '' && q?.status != null) {
            where.push('status=?');
            params.push(Number(q.status));
        }
        const sqlWhere = where.join(' AND ');
        const total = (await this.db.one(`SELECT COUNT(*) c FROM payment_method WHERE ${sqlWhere}`, params))?.c || 0;
        const rows = await this.db.query(`SELECT * FROM payment_method WHERE ${sqlWhere} ORDER BY system_default DESC,sort,id LIMIT ? OFFSET ?`, [...params, size, offset]);
        const ids = rows.map((r) => Number(r.id));
        const storeMap = {};
        if (ids.length) {
            const psRows = await this.db.query(`SELECT ps.payment_method_id, ps.store_id, ps.status, ps.name, s.code store_code, s.name store_name
           FROM payment_method_store ps
           JOIN store s ON s.id=ps.store_id AND s.is_deleted=0
          WHERE ps.is_deleted=0 AND ps.payment_method_id IN (?)
          ORDER BY s.id`, [ids]);
            for (const r of psRows) {
                const k = Number(r.payment_method_id);
                (storeMap[k] = storeMap[k] || []).push({
                    storeId: Number(r.store_id), storeCode: r.store_code, storeName: r.store_name,
                    status: Number(r.status) === 1, name: r.name || '',
                });
            }
        }
        return {
            total: Number(total),
            records: rows.map((r) => {
                const cfg = (r.code === 'JUCAI' || r.code === 'CONGMINGPAY' || isTaimiFamilyCode(r.code))
                    ? pinChannelGateway(r.code, parseChannelConfig(r.code, r.config_json)) : null;
                if (cfg && isTaimiFamilyCode(r.code))
                    cfg.password = '';
                const stores = storeMap[Number(r.id)] || [];
                return {
                    id: r.id, code: r.code, name: r.name, systemDefault: Number(r.system_default) === 1,
                    allowRecharge: !!r.allow_recharge, showPos: !!r.show_pos, status: Number(r.status),
                    sort: Number(r.sort || 0), remark: r.remark || '',
                    channelType: r.channel_type || '',
                    fxEnabled: Number(r.fx_enabled) === 1,
                    fxCurrency: r.fx_currency || '',
                    fxRate: r.fx_rate != null ? Number(r.fx_rate) : null,
                    fxDecimals: Number(r.fx_decimals ?? 2),
                    fxChangeMode: Number(r.fx_change_mode ?? 1),
                    config: cfg,
                    hasConfig: !!cfg,
                    stores,
                    storeTotal: stores.length,
                    storeEnabled: stores.filter((s) => s.status).length,
                };
            }),
        };
    }
    paymentChannelFields(body, old) {
        const code = String(body?.code || old?.code || '').trim().toUpperCase();
        const lockedType = DEFAULT_CODE_CHANNEL_TYPE[code];
        let channelType = String(body?.channelType ?? old?.channel_type ?? '').trim().toLowerCase();
        if (lockedType && Number(old?.system_default) === 1)
            channelType = lockedType;
        if (!channelType)
            channelType = lockedType || '';
        if (!channelType)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择通道类型');
        if (!CHANNEL_TYPES[channelType]) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, `通道类型「${channelType}」不支持，可选：${Object.keys(CHANNEL_TYPES).join('/')}`);
        }
        const fxEnabled = body?.fxEnabled ? 1 : 0;
        let fxCurrency = null;
        let fxRate = null;
        let fxDecimals = 2;
        let fxChangeMode = 1;
        if (fxEnabled) {
            fxCurrency = String(body?.fxCurrency || '').trim().slice(0, 20);
            if (!fxCurrency)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '外币收款方式请填写货币单位（如 美元 / 港币）');
            fxRate = Number(body?.fxRate);
            if (!Number.isFinite(fxRate) || fxRate <= 0)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '折算汇率必须大于 0');
            if (fxRate > 99999)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '折算汇率过大，请按「1 外币 = 多少人民币」填写');
            const dec = Number(body?.fxDecimals);
            fxDecimals = [0, 1, 2, 3].includes(dec) ? dec : 2;
            fxChangeMode = Number(body?.fxChangeMode) === 2 ? 2 : 1;
            if (['wechat', 'alipay', 'jucai', 'congmingpay', 'taimi', 'jingyoumi'].includes(channelType)) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '外币折算只能用在店内收付（现金/银行卡/其他），在线通道不支持');
            }
        }
        return {
            channel_type: channelType, fx_enabled: fxEnabled, fx_currency: fxCurrency,
            fx_rate: fxRate, fx_decimals: fxDecimals, fx_change_mode: fxChangeMode,
        };
    }
    async createPaymentMethod(body) {
        const code = String(body?.code || '').trim();
        const name = String(body?.name || '').trim();
        if (!code || !name)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '编码和名称不能为空');
        const dup = await this.db.one('SELECT id FROM payment_method WHERE code=?', [code]);
        if (dup)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '付款方式编码已存在');
        const chFields = this.paymentChannelFields(body);
        const id = await this.db.insert('payment_method', {
            code, name, system_default: 0,
            allow_recharge: body?.allowRecharge ? 1 : 0,
            show_pos: body?.showPos === false || body?.showPos === 0 ? 0 : 1,
            status: body?.status === 0 ? 0 : 1,
            sort: Number(body?.sort || 99), remark: body?.remark || null,
            ...chFields,
        });
        await this.ensurePaymentStoreRows();
        return { id };
    }
    async updatePaymentMethod(id, body) {
        const old = await this.db.one('SELECT * FROM payment_method WHERE id=? AND is_deleted=0', [id]);
        if (!old)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '付款方式不存在');
        const data = {
            allow_recharge: body?.allowRecharge ? 1 : 0,
            show_pos: body?.showPos === false || body?.showPos === 0 ? 0 : 1,
            status: body?.status === 0 ? 0 : 1,
            sort: Number(body?.sort || old.sort || 0),
            remark: body?.remark || null,
        };
        if (Number(old.system_default) !== 1) {
            const code = String(body?.code || '').trim();
            const name = String(body?.name || '').trim();
            if (!code || !name)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '编码和名称不能为空');
            const dup = await this.db.one('SELECT id FROM payment_method WHERE code=? AND id<>?', [code, id]);
            if (dup)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '付款方式编码已存在');
            data.code = code;
            data.name = name;
        }
        Object.assign(data, this.paymentChannelFields({ ...body, code: data.code || old.code }, old));
        if (body?.config != null && DEFAULT_CHANNEL_CONFIG[old.code]) {
            const cfg = parseChannelConfig(old.code, body.config);
            if (isTaimiFamilyCode(old.code)) {
                const input = String(body.config?.password || '');
                if (input)
                    cfg.password = (0, secret_1.encryptSecret)(input);
                else {
                    let oldCfg = {};
                    try {
                        oldCfg = old.config_json ? JSON.parse(old.config_json) : {};
                    }
                    catch {
                        oldCfg = {};
                    }
                    cfg.password = oldCfg.password || '';
                }
                delete cfg.session;
            }
            data.config_json = JSON.stringify(pinChannelGateway(old.code, cfg));
        }
        await this.db.update('payment_method', id, data);
        return { id };
    }
    channelEnvPresets() { return CHANNEL_ENV_PRESETS; }
    async channelConfig(code, storeId = 0) {
        if (Number(storeId) > 0)
            (0, context_1.assertStoreAccess)(Number(storeId));
        const upper = String(code).toUpperCase();
        const row = await this.db.one('SELECT id,code,config_json,status FROM payment_method WHERE code=? AND is_deleted=0', [upper]);
        const base = parseChannelConfig(upper, row ? row.config_json : null);
        let storeEnabled = null;
        if (row && storeId > 0) {
            const ps = await this.db.one('SELECT status,config_json FROM payment_method_store WHERE payment_method_id=? AND store_id=? AND is_deleted=0', [row.id, storeId]);
            if (ps) {
                storeEnabled = Number(ps.status) === 1;
                if (ps.config_json && String(ps.config_json).trim()) {
                    let scfg = {};
                    try {
                        scfg = JSON.parse(ps.config_json);
                    }
                    catch {
                        scfg = {};
                    }
                    for (const k of Object.keys(scfg || {})) {
                        const v = scfg[k];
                        if (v !== '' && v !== null && v !== undefined)
                            base[k] = v;
                    }
                }
            }
        }
        pinChannelGateway(upper, base);
        const config = base;
        if (!row)
            return { enabled: false, config };
        const enabled = Number(row.status) === 1 && storeEnabled !== false;
        return { enabled, config };
    }
    async deletePaymentMethod(id) {
        const old = await this.db.one('SELECT system_default FROM payment_method WHERE id=? AND is_deleted=0', [id]);
        if (!old)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '付款方式不存在');
        if (Number(old.system_default) === 1)
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '系统默认付款方式不允许删除');
        await this.db.execute('UPDATE payment_method SET is_deleted=1 WHERE id=?', [id]);
        await this.db.execute('UPDATE payment_method_store SET is_deleted=1 WHERE payment_method_id=?', [id]);
        return { id };
    }
    async posLoginSummary() {
        const today = (await this.db.one('SELECT CURDATE() d'))?.d;
        const row = await this.db.one(`SELECT
         (SELECT COUNT(*) FROM store WHERE company_id=1 AND is_deleted=0) store_count,
         (SELECT COUNT(DISTINCT store_id) FROM pos_login_log) login_store_count,
         (SELECT COUNT(*) FROM pos_login_log) login_total,
         (SELECT COUNT(*) FROM pos_login_log WHERE login_at >= ? AND login_at < DATE_ADD(?, INTERVAL 1 DAY)) login_today,
         (SELECT COUNT(*) FROM pos_login_log WHERE logout_at IS NULL) online_count,
         (SELECT COUNT(DISTINCT user_id) FROM pos_login_log WHERE login_at >= ? AND login_at < DATE_ADD(?, INTERVAL 1 DAY)) cashier_today`, [today, today, today, today]);
        return {
            storeCount: Number(row?.store_count || 0),
            loginStoreCount: Number(row?.login_store_count || 0),
            loginTotal: Number(row?.login_total || 0),
            loginToday: Number(row?.login_today || 0),
            onlineCount: Number(row?.online_count || 0),
            cashierToday: Number(row?.cashier_today || 0),
        };
    }
    async posLoginStats(q) {
        const { page, size, offset } = pageArgs(q);
        const today = (await this.db.one('SELECT CURDATE() d'))?.d;
        const where = ['s.company_id=1', 's.is_deleted=0'];
        const params = [];
        if (q?.keyword) {
            where.push('(s.name LIKE ? OR s.code LIKE ?)');
            const kw = `%${q.keyword}%`;
            params.push(kw, kw);
        }
        if (q?.storeId) {
            where.push('s.id=?');
            params.push(Number(q.storeId));
        }
        const sqlWhere = where.join(' AND ');
        const total = (await this.db.one(`SELECT COUNT(*) c FROM store s WHERE ${sqlWhere}`, params))?.c || 0;
        const rows = await this.db.query(`SELECT s.id store_id, s.code store_code, s.name store_name, s.type store_type,
              COUNT(l.id) login_total,
              SUM(CASE WHEN l.id IS NOT NULL AND l.login_at >= ? AND l.login_at < DATE_ADD(?, INTERVAL 1 DAY) THEN 1 ELSE 0 END) login_today,
              COUNT(DISTINCT l.user_id) cashier_count,
              SUM(CASE WHEN l.id IS NOT NULL AND l.logout_at IS NULL THEN 1 ELSE 0 END) online_count,
              MAX(l.login_at) last_login_at,
              SUM(COALESCE(l.online_minutes,0)) online_minutes
       FROM store s LEFT JOIN pos_login_log l ON l.store_id=s.id
       WHERE ${sqlWhere}
       GROUP BY s.id, s.code, s.name, s.type
       ORDER BY login_today DESC, last_login_at DESC, s.id
       LIMIT ? OFFSET ?`, [today, today, ...params, size, offset]);
        let hqRow = null;
        if (!q?.storeId && (!q?.keyword || '总部'.includes(q.keyword))) {
            hqRow = await this.db.one(`SELECT 0 store_id, 'HQ' store_code, '总部' store_name, 1 store_type,
                COUNT(*) login_total,
                SUM(CASE WHEN login_at >= ? AND login_at < DATE_ADD(?, INTERVAL 1 DAY) THEN 1 ELSE 0 END) login_today,
                COUNT(DISTINCT user_id) cashier_count,
                SUM(CASE WHEN logout_at IS NULL THEN 1 ELSE 0 END) online_count,
                MAX(login_at) last_login_at,
                SUM(COALESCE(online_minutes,0)) online_minutes
         FROM pos_login_log WHERE store_id IS NULL`, [today, today]);
        }
        return {
            total: Number(total),
            records: rows.map((r) => ({
                storeId: r.store_id, storeCode: r.store_code, storeName: r.store_name,
                storeType: STORE_TYPES[r.store_type] || '直营店',
                loginTotal: Number(r.login_total || 0), loginToday: Number(r.login_today || 0),
                cashierCount: Number(r.cashier_count || 0), onlineCount: Number(r.online_count || 0),
                lastLoginAt: r.last_login_at, onlineMinutes: Number(r.online_minutes || 0),
            })),
            headquarters: hqRow ? {
                storeId: 0, storeCode: '000', storeName: '总部', storeType: '总部',
                loginTotal: Number(hqRow.login_total || 0), loginToday: Number(hqRow.login_today || 0),
                cashierCount: Number(hqRow.cashier_count || 0), onlineCount: Number(hqRow.online_count || 0),
                lastLoginAt: hqRow.last_login_at, onlineMinutes: Number(hqRow.online_minutes || 0),
            } : null,
        };
    }
    async posLoginLogs(q) {
        const { page, size, offset } = pageArgs(q);
        const where = ['1=1'];
        const params = [];
        if (q?.storeId !== '' && q?.storeId != null) {
            if (Number(q.storeId) === 0)
                where.push('l.store_id IS NULL');
            else {
                where.push('l.store_id=?');
                params.push(Number(q.storeId));
            }
        }
        if (q?.keyword) {
            where.push('(l.username LIKE ? OR l.real_name LIKE ? OR l.client_id LIKE ?)');
            const kw = `%${q.keyword}%`;
            params.push(kw, kw, kw);
        }
        if (q?.dateFrom) {
            where.push('l.login_at >= ?');
            params.push(String(q.dateFrom));
        }
        if (q?.dateTo) {
            where.push('l.login_at < DATE_ADD(?, INTERVAL 1 DAY)');
            params.push(String(q.dateTo));
        }
        if (q?.online === '1')
            where.push('l.logout_at IS NULL');
        const sqlWhere = where.join(' AND ');
        const total = (await this.db.one(`SELECT COUNT(*) c FROM pos_login_log l WHERE ${sqlWhere}`, params))?.c || 0;
        const rows = await this.db.query(`SELECT l.*, s.name store_name FROM pos_login_log l
       LEFT JOIN store s ON s.id=l.store_id
       WHERE ${sqlWhere} ORDER BY l.login_at DESC, l.id DESC LIMIT ? OFFSET ?`, [...params, size, offset]);
        return {
            total: Number(total),
            records: rows.map((r) => ({
                id: r.id, storeId: r.store_id, storeName: r.store_id ? (r.store_name || '') : '总部',
                userId: r.user_id, username: r.username, realName: r.real_name,
                clientId: r.client_id || '', loginAt: r.login_at, logoutAt: r.logout_at,
                onlineMinutes: Number(r.online_minutes || 0), online: r.logout_at == null,
                userType: r.user_type,
            })),
        };
    }
};
exports.OrganizationService = OrganizationService;
exports.OrganizationService = OrganizationService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService, sequence_1.SequenceService])
], OrganizationService);
;
function addressOf(body) { return String(body?.address || '').trim() || null; }
//# sourceMappingURL=organization.service.js.map