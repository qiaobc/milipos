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
exports.ReceiptTemplateService = exports.BUILTIN_TICKETS = exports.TICKET_META_LABELS = exports.TICKET_META_KEYS = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const context_1 = require("../../common/context");
const result_1 = require("../../common/result");
exports.TICKET_META_KEYS = ['no', 'time', 'cashier', 'device', 'member'];
exports.TICKET_META_LABELS = {
    no: '单  号：', time: '时  间：', cashier: '收银员：',
    device: '收银机：', member: '会  员：',
};
const metaItems = (on = ['no', 'time', 'cashier', 'device', 'member']) => {
    const order = [...on.filter((k) => exports.TICKET_META_KEYS.includes(k)),
        ...exports.TICKET_META_KEYS.filter((k) => !on.includes(k))];
    return order.map((k) => ({
        k, on: on.includes(k) ? 1 : 0, label: exports.TICKET_META_LABELS[k], pad: 0, size: 'sm', align: 'left',
    }));
};
const shopBlock = () => ({ t: 'shop', on: 1, align: 'center', size: 'lg', bold: 1 });
const shopName = () => ({ t: 'shop', on: 1, align: 'center', size: 'md', bold: 1 });
const titleBlock = (text) => ({ t: 'title', on: 1, align: 'center', size: 'md', text });
const lineBlock = (char) => ({ t: 'line', on: 1, char });
const itemsFour = () => ({ t: 'items', on: 1, cols4: 1, numbered: 0, barcode: 1, subline: 0 });
const itemsNormal = (barcode = 0, subline = 1, numbered = 0) => ({ t: 'items', on: 1, cols4: 0, numbered, barcode, subline });
const totalsBlock = (received = 1, method = 1) => ({ t: 'totals', on: 1, received, method });
const footerBlock = (text) => ({ t: 'footer', on: 1, align: 'center', size: 'sm', text });
const logoBlock = (text = '', src = '') => ({ t: 'logo', on: 1, align: 'center', size: 'lg', text, src });
const memberBlock = (phone = 1, earn = 1, points = 1) => ({ t: 'member', on: 1, phone, earn, points });
const itemsPrice = () => ({ t: 'items', on: 1, cols4: 0, cols5: 1, numbered: 0, barcode: 0, subline: 0 });
const totalsFull = () => ({ t: 'totals', on: 1, count: 1, ordertotal: 1, discount: 1, received: 1, method: 1 });
const storeBlock = () => ({ t: 'store', on: 1, align: 'left' });
exports.BUILTIN_TICKETS = [
    {
        id: 9001, name: '四列明细版 · 80mm', paper: '80', cols: 48, builtin: true,
        remark: '商品/数量/单价/小计四列，条码单独一行，最像大超和加油站小票',
        layout: { blocks: [
                shopBlock(),
                titleBlock('销 售 小 票'),
                lineBlock('*'),
                { t: 'meta', on: 1, items: metaItems(['no', 'time', 'cashier', 'device', 'member']) },
                lineBlock('-'),
                itemsFour(),
                lineBlock('-'),
                totalsBlock(1, 1),
                { t: 'payparts', on: 1 },
                lineBlock('-'),
                footerBlock('数量与找零请当面点清\n本小票为退换货唯一凭证\n如需发票请当月内开具，不累计\n电话：0539-0000000\n地址：临沂市罗庄区宝丽财富广场\n谢谢惠顾，欢迎再次光临'),
            ] },
    },
    {
        id: 9002, name: '四列明细版 · 58mm', paper: '58', cols: 32, builtin: true,
        remark: '窄纸机也能四列对齐，商品名单行截断',
        layout: { blocks: [
                shopBlock(),
                titleBlock('销 售 小 票'),
                lineBlock('-'),
                { t: 'meta', on: 1, items: metaItems(['no', 'time', 'cashier', 'member']) },
                lineBlock('-'),
                itemsFour(),
                lineBlock('-'),
                totalsBlock(1, 1),
                lineBlock('-'),
                footerBlock('数量与找零请当面点清\n本小票为退换货唯一凭证\n谢谢惠顾，欢迎再次光临'),
            ] },
    },
    {
        id: 9003, name: '经典超市版 · 80mm', paper: '80', cols: 48, builtin: true,
        remark: '店名大字 + 广告语 + 星号线 + 会员区 + 付款明细，气势足',
        layout: { blocks: [
                shopBlock(),
                { t: 'sub', on: 1, align: 'center', size: 'sm', text: '天天低价  新鲜到家' },
                lineBlock('*'),
                { t: 'meta', on: 1, items: metaItems() },
                lineBlock('-'),
                { t: 'items', on: 1, cols4: 0, numbered: 1, barcode: 1, subline: 1 },
                lineBlock('-'),
                totalsBlock(1, 1),
                { t: 'payparts', on: 1 },
                { t: 'member', on: 1 },
                lineBlock('*'),
                footerBlock('数量与找零请当面点清\n本小票为退换货唯一凭证\n如需发票请当月内开具，不累计\n电话：0539-0000000\n地址：临沂市罗庄区宝丽财富广场\n谢谢惠顾，欢迎再次光临'),
            ] },
    },
    {
        id: 9004, name: '经典超市版 · 58mm', paper: '58', cols: 32, builtin: true,
        remark: '经典超市版的窄纸版本，生鲜称重店常用',
        layout: { blocks: [
                shopBlock(),
                { t: 'sub', on: 1, align: 'center', size: 'sm', text: '天天低价  新鲜到家' },
                lineBlock('='),
                { t: 'meta', on: 1, items: metaItems(['no', 'time', 'cashier']) },
                lineBlock('-'),
                itemsNormal(0, 1, 1),
                lineBlock('-'),
                totalsBlock(1, 1),
                { t: 'payparts', on: 1 },
                lineBlock('-'),
                footerBlock('生鲜称重商品请当面复秤\n非质量问题不予退换\n谢谢惠顾，欢迎再次光临'),
            ] },
    },
    {
        id: 9005, name: '简约门店版 · 80mm', paper: '80', cols: 48, builtin: true,
        remark: '会员与时间两行、商品连排、金额逐项列，干净利落',
        layout: { blocks: [
                shopBlock(),
                titleBlock('销 售 小 票'),
                lineBlock('-'),
                { t: 'meta', on: 1, items: metaItems(['member', 'time']) },
                lineBlock('-'),
                itemsNormal(0, 1, 0),
                lineBlock('-'),
                totalsBlock(1, 1),
                { t: 'meta', on: 1, items: metaItems(['no']) },
                lineBlock('-'),
                footerBlock('小票请妥善保管，退换凭此小票'),
            ] },
    },
    {
        id: 9006, name: '简约门店版 · 58mm', paper: '58', cols: 32, builtin: true,
        remark: '最省纸的一版，便利店/小店出票快',
        layout: { blocks: [
                shopBlock(),
                titleBlock('销 售 小 票'),
                lineBlock('-'),
                { t: 'meta', on: 1, items: metaItems(['member', 'time']) },
                lineBlock('-'),
                itemsNormal(0, 0, 0),
                lineBlock('-'),
                totalsBlock(1, 1),
                lineBlock('-'),
                footerBlock('小票请妥善保管，退换凭此小票'),
            ] },
    },
    {
        id: 9007, name: '营销版 · 80mm', paper: '80', cols: 48, builtin: true,
        remark: '票头带单号二维码，票尾留营销区，适合做会员拉新',
        layout: { blocks: [
                shopBlock(),
                { t: 'qr', on: 1, align: 'center' },
                lineBlock('*'),
                { t: 'meta', on: 1, items: metaItems(['no', 'time', 'cashier', 'member']) },
                lineBlock('-'),
                { t: 'items', on: 1, cols4: 0, numbered: 0, barcode: 1, subline: 1 },
                lineBlock('-'),
                totalsBlock(1, 1),
                lineBlock('-'),
                { t: 'recommend', on: 1, align: 'center', size: 'md', text: '扫码加入会员\n积分抵现 · 生日礼 · 会员日折扣' },
                lineBlock('*'),
                footerBlock('谢谢惠顾，欢迎再次光临\n电话：0539-0000000\n地址：临沂市罗庄区宝丽财富广场'),
            ] },
    },
    {
        id: 9008, name: '营销版 · 58mm', paper: '58', cols: 32, builtin: true,
        remark: '窄纸营销版，票尾三行引导语',
        layout: { blocks: [
                shopBlock(),
                lineBlock('*'),
                { t: 'meta', on: 1, items: metaItems(['no', 'time']) },
                lineBlock('-'),
                itemsNormal(0, 1, 0),
                lineBlock('-'),
                totalsBlock(1, 1),
                lineBlock('-'),
                { t: 'recommend', on: 1, align: 'center', size: 'sm', text: '扫码加入会员\n积分抵现 · 生日礼' },
                footerBlock('谢谢惠顾，欢迎再次光临'),
            ] },
    },
    {
        id: 9009, name: '扫码小票版 · 80mm', paper: '80', cols: 48, builtin: true,
        remark: '票尾二维码用途可切：电子小票或评价系统；票面信息全，像商场小票',
        layout: { blocks: [
                shopBlock(),
                lineBlock('='),
                { t: 'meta', on: 1, items: metaItems(['no', 'time', 'cashier', 'device', 'member']) },
                lineBlock('-'),
                itemsFour(),
                lineBlock('-'),
                totalsBlock(1, 1),
                lineBlock('-'),
                footerBlock('请妥善保管此票，作为退换货凭证\n如需发票请当月内开具，不累计\n电话：0539-0000000\n地址：临沂市罗庄区宝丽财富广场'),
                { t: 'qr', on: 1, align: 'center', text: '' },
                footerBlock('谢谢惠顾，欢迎再次光临'),
            ] },
    },
    {
        id: 9010, name: '扫码小票版 · 58mm', paper: '58', cols: 32, builtin: true,
        remark: '窄纸扫码版，票尾二维码 + 一行提示，商场/加油站常用',
        layout: { blocks: [
                shopBlock(),
                lineBlock('='),
                { t: 'meta', on: 1, items: metaItems(['no', 'time', 'cashier', 'device']) },
                lineBlock('-'),
                itemsFour(),
                lineBlock('-'),
                totalsBlock(1, 1),
                lineBlock('-'),
                footerBlock('请妥善保管此票，作为退换货凭证\n电话：0539-0000000'),
                { t: 'qr', on: 1, align: 'center', text: '' },
                footerBlock('谢谢惠顾，欢迎再次光临'),
            ] },
    },
    {
        id: 9011, name: '品牌连锁版 · 58mm', paper: '58', cols: 32, builtin: true,
        remark: '票头打本店门店名 + 单号收款时间；商品印零售价/折后价/数量/金额；底部门店地址电话营业时间热线 + 营销二维码',
        layout: { blocks: [
                logoBlock(),
                shopName(),
                { t: 'meta', on: 1, items: [
                        { k: 'no', on: 1, label: '单号：', pad: 0, size: 'sm', align: 'left' },
                        { k: 'time', on: 1, label: '收款时间：', pad: 0, size: 'sm', align: 'left' },
                        { k: 'cashier', on: 0, label: '收银员：', pad: 0, size: 'sm', align: 'left' },
                        { k: 'device', on: 0, label: '收银机：', pad: 0, size: 'sm', align: 'left' },
                        { k: 'member', on: 0, label: '会  员：', pad: 0, size: 'sm', align: 'left' },
                    ] },
                lineBlock('-'),
                itemsPrice(),
                lineBlock('-'),
                totalsFull(),
                memberBlock(),
                storeBlock(),
                { t: 'qr', on: 1, align: 'center', text: '每月8号会员日 会员独享8.8折\n（会员价及特例商品除外）' },
            ] },
    },
    {
        id: 9012, name: '品牌连锁版 · 80mm', paper: '80', cols: 48, builtin: true,
        remark: '品牌连锁版的宽纸版本，字段一致，列更宽松',
        layout: { blocks: [
                logoBlock(),
                shopName(),
                { t: 'meta', on: 1, items: [
                        { k: 'no', on: 1, label: '单号：', pad: 0, size: 'sm', align: 'left' },
                        { k: 'time', on: 1, label: '收款时间：', pad: 0, size: 'sm', align: 'left' },
                        { k: 'cashier', on: 0, label: '收银员：', pad: 0, size: 'sm', align: 'left' },
                        { k: 'device', on: 0, label: '收银机：', pad: 0, size: 'sm', align: 'left' },
                        { k: 'member', on: 0, label: '会  员：', pad: 0, size: 'sm', align: 'left' },
                    ] },
                lineBlock('-'),
                itemsPrice(),
                lineBlock('-'),
                totalsFull(),
                memberBlock(),
                storeBlock(),
                { t: 'qr', on: 1, align: 'center', text: '每月8号会员日 会员独享8.8折\n（会员价及特例商品除外）' },
            ] },
    },
];
let ReceiptTemplateService = class ReceiptTemplateService {
    db;
    constructor(db) {
        this.db = db;
    }
    async defaultKey(storeId) {
        const row = await this.db.one(`SELECT config_value FROM sys_config WHERE config_key='pos_ticket_default' AND (store_id=? OR store_id=0)
        ORDER BY (store_id=?) DESC LIMIT 1`, [storeId, storeId]).catch(() => null);
        return String(row?.config_value || 'b:9001');
    }
    async setDefaultKey(storeId, key) {
        const exist = await this.db.one("SELECT id FROM sys_config WHERE store_id=? AND config_key='pos_ticket_default' LIMIT 1", [storeId]).catch(() => null);
        if (exist)
            await this.db.execute('UPDATE sys_config SET config_value=? WHERE id=?', [key, exist.id]);
        else
            await this.db.insert('sys_config', { store_id: storeId, config_key: 'pos_ticket_default', config_value: key });
    }
    rowVO(row, defKey) {
        let layout = { blocks: [] };
        if (row.layout) {
            try {
                layout = JSON.parse(row.layout);
            }
            catch {
                layout = { blocks: [] };
            }
        }
        const key = 'd:' + Number(row.id);
        return {
            id: Number(row.id), key, name: row.name, paper: row.paper || '58',
            cols: Number(row.cols) || (row.paper === '80' ? 48 : 32),
            remark: row.remark || '', layout,
            builtin: false, isDefault: defKey === key, status: Number(row.status),
            storeId: Number(row.store_id), updatedAt: row.updated_at,
        };
    }
    builtinVO(t, defKey) {
        return {
            id: t.id, key: 'b:' + t.id, name: t.name, paper: t.paper, cols: t.cols,
            remark: t.remark, layout: t.layout, builtin: true,
            isDefault: defKey === 'b:' + t.id, status: 1, storeId: 0, updatedAt: null,
        };
    }
    async list() {
        const storeId = (0, context_1.currentStoreId)();
        const defKey = await this.defaultKey(storeId);
        const rows = await this.db.query(`SELECT id, store_id, name, paper, cols, layout, remark, status, updated_at
         FROM receipt_template WHERE status=1 AND (store_id=? OR store_id=0)
        ORDER BY id ASC`, [storeId]).catch(() => []);
        return [
            ...exports.BUILTIN_TICKETS.map((t) => this.builtinVO(t, defKey)),
            ...rows.map((r) => this.rowVO(r, defKey)),
        ];
    }
    async detail(key) {
        const storeId = (0, context_1.currentStoreId)();
        const defKey = await this.defaultKey(storeId);
        if (String(key).startsWith('b:')) {
            const t = exports.BUILTIN_TICKETS.find((x) => x.id === Number(String(key).slice(2)));
            if (!t)
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '模板不存在');
            return this.builtinVO(t, defKey);
        }
        const id = Number(String(key).replace(/^d:/, ''));
        const row = await this.db.one('SELECT * FROM receipt_template WHERE id=?', [id]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '模板不存在');
        return this.rowVO(row, defKey);
    }
    async create(body) {
        const storeId = (0, context_1.currentStoreId)();
        const name = String(body?.name || '').trim();
        if (!name)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请填写模板名称');
        const paper = body?.paper === '80' ? '80' : '58';
        const layout = body?.layout && Array.isArray(body.layout.blocks)
            ? JSON.stringify(body.layout) : null;
        if (!layout)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '模板内容为空');
        const id = await this.db.insert('receipt_template', {
            store_id: storeId, name, paper,
            cols: Number(body?.cols) || (paper === '80' ? 48 : 32),
            layout, remark: body?.remark || null, status: 1, is_default: 0,
            updated_by: (0, context_1.currentUser)().userId,
        });
        if (body?.isDefault !== false)
            await this.setDefaultKey(storeId, 'd:' + Number(id));
        return { id: Number(id), key: 'd:' + Number(id) };
    }
    async update(key, body) {
        const storeId = (0, context_1.currentStoreId)();
        const id = Number(String(key).replace(/^d:/, ''));
        const row = await this.db.one('SELECT * FROM receipt_template WHERE id=?', [id]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '模板不存在');
        if (Number(row.store_id) !== storeId) {
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '通用模板不能直接修改，请先复制成本店模板');
        }
        const paper = body?.paper ?? row.paper;
        await this.db.execute(`UPDATE receipt_template SET name=?, paper=?, cols=?, layout=?, remark=?, status=?, updated_by=?, updated_at=NOW()
        WHERE id=?`, [
            body?.name ?? row.name, paper,
            Number(body?.cols) || (paper === '80' ? 48 : 32),
            body?.layout ? JSON.stringify(body.layout) : row.layout,
            body?.remark ?? row.remark,
            body?.status !== undefined ? Number(body.status) : row.status,
            (0, context_1.currentUser)().userId, id,
        ]);
        if (body?.isDefault === true)
            await this.setDefaultKey(storeId, 'd:' + id);
        return { id, key: 'd:' + id };
    }
    async remove(key) {
        const storeId = (0, context_1.currentStoreId)();
        const id = Number(String(key).replace(/^d:/, ''));
        const row = await this.db.one('SELECT * FROM receipt_template WHERE id=?', [id]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '模板不存在');
        if (Number(row.store_id) !== storeId)
            throw new result_1.BizException(result_1.Code.FORBIDDEN, '通用模板不能删除');
        await this.db.execute('DELETE FROM receipt_template WHERE id=? AND store_id=?', [id, storeId]);
        if ((await this.defaultKey(storeId)) === 'd:' + id)
            await this.setDefaultKey(storeId, 'b:9001');
        return { key };
    }
    async setDefault(key) {
        const storeId = (0, context_1.currentStoreId)();
        if (String(key).startsWith('b:')) {
            if (!exports.BUILTIN_TICKETS.some((t) => t.id === Number(String(key).slice(2)))) {
                throw new result_1.BizException(result_1.Code.PARAM_ERROR, '模板不存在');
            }
            await this.setDefaultKey(storeId, key);
            return { key };
        }
        const id = Number(String(key).replace(/^d:/, ''));
        const row = await this.db.one('SELECT id FROM receipt_template WHERE id=?', [id]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '模板不存在');
        await this.setDefaultKey(storeId, 'd:' + id);
        return { key };
    }
    async qrConfig() {
        const storeId = (0, context_1.currentStoreId)();
        const rows = await this.db.query(`SELECT store_id, config_key, config_value FROM sys_config
        WHERE config_key IN ('pos_qr_mode','pos_qr_review_url') AND (store_id=? OR store_id=0)`, [storeId]).catch(() => []);
        const pick = (k, dflt) => {
            const own = rows.find((r) => r.config_key === k && Number(r.store_id) === storeId);
            const glob = rows.find((r) => r.config_key === k && Number(r.store_id) === 0);
            const v = (own || glob || {}).config_value;
            return v == null || v === '' ? dflt : String(v);
        };
        return { mode: pick('pos_qr_mode', 'ereceipt'), reviewUrl: pick('pos_qr_review_url', '') };
    }
    async setQrConfig(body) {
        const storeId = (0, context_1.currentStoreId)();
        const m = String(body?.mode || '').trim();
        const mode = ['ereceipt', 'review', 'none'].includes(m) ? m : 'ereceipt';
        let reviewUrl = String(body?.reviewUrl || '').trim().slice(0, 300);
        if (mode === 'review' && !reviewUrl)
            reviewUrl = '/review.html';
        await this.putConfig(storeId, 'pos_qr_mode', mode);
        await this.putConfig(storeId, 'pos_qr_review_url', reviewUrl);
        return { mode, reviewUrl };
    }
    async storeConfig() {
        let storeId = (0, context_1.currentStoreId)();
        if (storeId <= 0) {
            const first = await this.db.one('SELECT id FROM store WHERE status=1 ORDER BY id LIMIT 1').catch(() => null);
            storeId = Number(first?.id) || 0;
        }
        const st = storeId > 0 ? await this.db.one('SELECT name, phone, address FROM store WHERE id=?', [storeId]).catch(() => null) : null;
        const rows = await this.db.query(`SELECT store_id, config_key, config_value FROM sys_config
        WHERE config_key IN ('pos_store_hours','pos_service_hotline','points_earn_rate')
          AND (store_id=? OR store_id=0)`, [storeId]).catch(() => []);
        const pick = (k, dflt) => {
            const own = rows.find((r) => r.config_key === k && Number(r.store_id) === storeId);
            const glob = rows.find((r) => r.config_key === k && Number(r.store_id) === 0);
            const v = (own || glob || {}).config_value;
            return v == null || v === '' ? dflt : String(v);
        };
        return {
            name: String(st?.name || ''),
            address: String(st?.address || ''),
            phone: String(st?.phone || ''),
            hours: pick('pos_store_hours', ''),
            hotline: pick('pos_service_hotline', ''),
            earnRate: Number(pick('points_earn_rate', '1')) || 0,
        };
    }
    async setStoreConfig(body) {
        const storeId = (0, context_1.currentStoreId)();
        const hours = String(body?.hours ?? '').trim().slice(0, 60);
        const hotline = String(body?.hotline ?? '').trim().slice(0, 60);
        await this.putConfig(storeId, 'pos_store_hours', hours);
        await this.putConfig(storeId, 'pos_service_hotline', hotline);
        return this.storeConfig();
    }
    async putConfig(storeId, key, value) {
        const exist = await this.db.one('SELECT id FROM sys_config WHERE store_id=? AND config_key=? LIMIT 1', [storeId, key]).catch(() => null);
        if (exist)
            await this.db.execute('UPDATE sys_config SET config_value=? WHERE id=?', [value, exist.id]);
        else
            await this.db.insert('sys_config', { store_id: storeId, config_key: key, config_value: value });
    }
    async posList() {
        const storeId = (0, context_1.currentStoreId)();
        const all = await this.list();
        const qr = await this.qrConfig().catch(() => ({ mode: 'ereceipt', reviewUrl: '' }));
        const store = await this.storeConfig().catch(() => null);
        return {
            ok: true,
            ticketTpls: all.map((t) => ({
                key: t.key,
                id: t.builtin ? t.id : Number(t.id),
                name: t.name, paper: t.paper, cols: t.cols,
                isDefault: t.isDefault, isBuiltin: t.builtin,
                layout: t.layout,
            })),
            defaultKey: (all.find((t) => t.isDefault) || all[0] || {}).key || 'b:9001',
            qr,
            store,
        };
    }
};
exports.ReceiptTemplateService = ReceiptTemplateService;
exports.ReceiptTemplateService = ReceiptTemplateService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService])
], ReceiptTemplateService);
//# sourceMappingURL=receipt-template.service.js.map