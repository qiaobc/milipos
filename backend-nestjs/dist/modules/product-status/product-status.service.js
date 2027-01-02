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
exports.ProductStatusService = exports.CONFIRM_MODE_KEY = exports.PRODUCT_STATUS_META = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const result_1 = require("../../common/result");
const datetime_1 = require("../../common/datetime");
exports.PRODUCT_STATUS_META = {
    1: { label: '新品', canBuy: true, canSell: true, remark: '试销期，可采购、可销售' },
    2: { label: '正常', canBuy: true, canSell: true, remark: '必经阶段，可采购、配送、销售' },
    3: { label: '停购', canBuy: false, canSell: true, remark: '停止采购订货，仍可销售清仓' },
    4: { label: '停售', canBuy: false, canSell: false, remark: '停止销售，不进不出' },
    5: { label: '淘汰', canBuy: false, canSell: false, remark: '生命周期结束，不可销售等业务' },
};
exports.CONFIRM_MODE_KEY = 'productStatusConfirmMode';
let ProductStatusService = class ProductStatusService {
    db;
    logger = new common_1.Logger('ProductStatus');
    scanTimer;
    constructor(db) {
        this.db = db;
    }
    onModuleInit() {
        const tick = async () => {
            try {
                const r = await this.scan();
                if (r.created || r.applied) {
                    this.logger.log(`商品状态自动扫描：新增待确认 ${r.created} 个，自动流转 ${r.applied} 个`);
                }
            }
            catch (e) {
                this.logger.warn('商品状态自动扫描失败：' + (e?.message || e));
            }
        };
        const first = setTimeout(tick, 60_000);
        if (typeof first.unref === 'function')
            first.unref();
        this.scanTimer = setInterval(tick, 6 * 3600_000);
        if (typeof this.scanTimer.unref === 'function')
            this.scanTimer.unref();
    }
    async describe() {
        const rules = await this.db.query('SELECT status,enabled,auto_tip,keep_days,next_status,ahead_days,remark FROM product_status_rule ORDER BY status');
        const modeRow = await this.db.one('SELECT config_value FROM sys_config WHERE store_id=0 AND config_key=?', [exports.CONFIRM_MODE_KEY]);
        const counts = await this.db.query('SELECT status,COUNT(*) cnt FROM product WHERE is_deleted=0 GROUP BY status');
        const pending = await this.db.one('SELECT COUNT(*) cnt, SUM(days_left<=0) overdue FROM product_status_pending WHERE state=0');
        return {
            confirmMode: String(modeRow?.config_value || 'manual'),
            rules: rules.map((r) => ({
                status: Number(r.status),
                label: exports.PRODUCT_STATUS_META[Number(r.status)]?.label || String(r.status),
                canClose: ![2, 5].includes(Number(r.status)),
                enabled: Number(r.enabled) === 1,
                autoTip: Number(r.auto_tip) === 1,
                keepDays: Number(r.keep_days),
                nextStatus: r.next_status == null ? null : Number(r.next_status),
                aheadDays: Number(r.ahead_days),
                remark: r.remark || exports.PRODUCT_STATUS_META[Number(r.status)]?.remark || '',
            })),
            statusCounts: counts.reduce((m, r) => {
                m[Number(r.status)] = Number(r.cnt);
                return m;
            }, {}),
            pendingCount: Number(pending?.cnt || 0),
            pendingOverdue: Number(pending?.overdue || 0),
            meta: exports.PRODUCT_STATUS_META,
        };
    }
    async saveRules(body) {
        const rules = Array.isArray(body?.rules) ? body.rules : [];
        for (const r of rules) {
            const status = Number(r.status);
            if (!exports.PRODUCT_STATUS_META[status])
                continue;
            const canClose = ![2, 5].includes(status);
            const enabled = canClose ? (r.enabled === true || r.enabled === 1 || r.enabled === 'true' ? 1 : 0) : 0;
            const autoTip = r.autoTip === false || r.autoTip === 0 || r.autoTip === 'false' ? 0 : 1;
            const keepDays = Math.max(1, Math.min(3650, Number(r.keepDays) || 30));
            const aheadDays = Math.max(0, Math.min(keepDays, Number(r.aheadDays) || 0));
            let nextStatus = r.nextStatus == null || r.nextStatus === '' ? null : Number(r.nextStatus);
            if (nextStatus != null && (!exports.PRODUCT_STATUS_META[nextStatus] || nextStatus <= status))
                nextStatus = null;
            if (status === 5)
                nextStatus = null;
            await this.db.execute(`UPDATE product_status_rule SET enabled=?,auto_tip=?,keep_days=?,next_status=?,ahead_days=? WHERE status=?`, [enabled, autoTip, keepDays, nextStatus, aheadDays, status]);
        }
        if (body?.confirmMode === 'auto' || body?.confirmMode === 'manual') {
            await this.db.execute(`INSERT INTO sys_config (store_id,config_key,config_value,remark) VALUES (0,?,?,?)
         ON DUPLICATE KEY UPDATE config_value=VALUES(config_value)`, [exports.CONFIRM_MODE_KEY, body.confirmMode, '商品状态待确认数据处理方式 manual/auto']);
        }
        return this.describe();
    }
    async scan() {
        const rules = await this.db.query(`SELECT status,enabled,auto_tip,keep_days,next_status,ahead_days FROM product_status_rule
       WHERE enabled=1 AND next_status IS NOT NULL ORDER BY status`);
        const modeRow = await this.db.one('SELECT config_value FROM sys_config WHERE store_id=0 AND config_key=?', [exports.CONFIRM_MODE_KEY]);
        const autoMode = String(modeRow?.config_value || 'manual') === 'auto';
        let created = 0;
        let applied = 0;
        for (const rule of rules) {
            const fromStatus = Number(rule.status);
            const toStatus = Number(rule.next_status);
            const keepDays = Number(rule.keep_days) || 30;
            const aheadDays = Number(rule.ahead_days) || 0;
            const rows = await this.db.query(`SELECT p.id,p.sku,p.name,p.created_at, ls.last_sale,
                COALESCE(iv.qty,0) AS stock
           FROM product p
           LEFT JOIN (
             SELECT soi.product_id pid, MAX(so.created_at) last_sale
               FROM sales_order_item soi
               JOIN sales_order so ON so.id=soi.order_id AND so.status<>4
              GROUP BY soi.product_id
           ) ls ON ls.pid=p.id
           LEFT JOIN (
             SELECT product_id pid, SUM(quantity) qty FROM inventory GROUP BY product_id
           ) iv ON iv.pid=p.id
          WHERE p.is_deleted=0 AND p.status=?`, [fromStatus]);
            const pendingRows = await this.db.query('SELECT product_id,state FROM product_status_pending WHERE to_status=?', [toStatus]);
            const ignored = new Set();
            for (const pr of pendingRows) {
                if (Number(pr.state) === 2)
                    ignored.add(Number(pr.product_id));
            }
            const batch = [];
            const flush = async () => {
                if (!batch.length)
                    return;
                const valuesSql = batch.map(() => '(?,?,?,?,?,?,?,?,?,?)').join(',');
                const args = [];
                for (const b of batch)
                    args.push(...b);
                await this.db.execute(`INSERT INTO product_status_pending
             (product_id,sku,product_name,from_status,to_status,base_date,idle_days,days_left,state,confirmed_at)
           VALUES ${valuesSql}
           ON DUPLICATE KEY UPDATE sku=VALUES(sku),product_name=VALUES(product_name),
             from_status=VALUES(from_status),base_date=VALUES(base_date),
             idle_days=VALUES(idle_days),days_left=VALUES(days_left),state=VALUES(state),
             confirmed_at=VALUES(confirmed_at)`, args);
                batch.length = 0;
            };
            for (const p of rows) {
                const base = p.last_sale ? new Date(p.last_sale) : new Date(p.created_at);
                const idleDays = Math.floor((Date.now() - base.getTime()) / 86400000);
                const daysLeft = keepDays - idleDays;
                if (daysLeft > aheadDays)
                    continue;
                const stock = Number(p.stock || 0);
                if (toStatus === 5 && stock > 0)
                    continue;
                if (ignored.has(Number(p.id)))
                    continue;
                const overdue = daysLeft <= 0;
                const baseDate = (0, datetime_1.ymd)(base);
                if (autoMode && overdue) {
                    await this.changeStatus(p.id, fromStatus, toStatus);
                    batch.push([p.id, p.sku, p.name, fromStatus, toStatus, baseDate, idleDays, daysLeft, 1, new Date()]);
                    applied += 1;
                }
                else {
                    batch.push([p.id, p.sku, p.name, fromStatus, toStatus, baseDate, idleDays, daysLeft, 0, null]);
                    created += 1;
                }
                if (batch.length >= 200)
                    await flush();
            }
            await flush();
        }
        return { scanned: rules.length, created, applied, ...(await this.describe()) };
    }
    async pendingList(q, page = 1, size = 20) {
        const where = ['ps.state=0'];
        const params = [];
        if (q.status) {
            where.push('ps.to_status=?');
            params.push(Number(q.status));
        }
        if (q.keyword) {
            where.push('(ps.sku LIKE ? OR ps.product_name LIKE ?)');
            params.push(`%${q.keyword}%`, `%${q.keyword}%`);
        }
        if (q.overdue === '1' || q.overdue === 1 || q.overdue === true)
            where.push('ps.days_left<=0');
        const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
        const total = await this.db.one(`SELECT COUNT(*) cnt FROM product_status_pending ps ${w}`, params);
        const sizeN = Math.max(1, Math.min(200, Number(size) || 20));
        const pageN = Math.max(1, Number(page) || 1);
        const rows = await this.db.query(`SELECT ps.*, p.status cur_status, p.sale_price, p.cost_price,
              (SELECT COALESCE(SUM(i.quantity),0) FROM inventory i WHERE i.product_id=ps.product_id) stock,
              (SELECT COALESCE(SUM(i.quantity*i.cost_price),0) FROM inventory i WHERE i.product_id=ps.product_id) stock_amount
         FROM product_status_pending ps
         JOIN product p ON p.id=ps.product_id
         ${w}
         ORDER BY ps.days_left ASC, ps.id DESC
         LIMIT ${sizeN} OFFSET ${(pageN - 1) * sizeN}`, params);
        return {
            records: rows.map((r) => ({
                id: Number(r.id),
                productId: Number(r.product_id),
                sku: r.sku,
                productName: r.product_name,
                fromStatus: Number(r.from_status),
                fromStatusLabel: exports.PRODUCT_STATUS_META[Number(r.from_status)]?.label,
                toStatus: Number(r.to_status),
                toStatusLabel: exports.PRODUCT_STATUS_META[Number(r.to_status)]?.label,
                baseDate: this.fmtDate(r.base_date),
                idleDays: Number(r.idle_days),
                daysLeft: Number(r.days_left),
                overdue: Number(r.days_left) <= 0,
                stock: Number(r.stock || 0),
                stockAmount: Number(r.stock_amount || 0),
                salePrice: Number(r.sale_price || 0),
                costPrice: Number(r.cost_price || 0),
            })),
            total: Number(total?.cnt || 0),
            page: pageN,
            size: sizeN,
        };
    }
    async confirm(id) {
        const row = await this.db.one('SELECT * FROM product_status_pending WHERE id=?', [id]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '待确认记录不存在');
        await this.changeStatus(Number(row.product_id), Number(row.from_status), Number(row.to_status));
        await this.db.execute('UPDATE product_status_pending SET state=1,confirmed_at=NOW() WHERE id=?', [id]);
        return { id, productId: Number(row.product_id), toStatus: Number(row.to_status) };
    }
    async ignore(id) {
        await this.db.execute('UPDATE product_status_pending SET state=2 WHERE id=?', [id]);
        return { id };
    }
    async confirmAll(q) {
        const list = await this.pendingList({ ...q, overdue: '' }, 1, 1000);
        let done = 0;
        for (const r of list.records) {
            await this.changeStatus(r.productId, r.fromStatus, r.toStatus);
            await this.db.execute('UPDATE product_status_pending SET state=1,confirmed_at=NOW() WHERE id=?', [r.id]);
            done += 1;
        }
        return { confirmed: done };
    }
    async setStatus(productIds, status) {
        if (!exports.PRODUCT_STATUS_META[status])
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '商品状态取值不合法');
        const ids = (productIds || []).map(Number).filter((n) => n > 0);
        if (!ids.length)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '请选择商品');
        const inList = ids.join(',');
        await this.db.execute(`UPDATE product SET status=? WHERE id IN (${inList}) AND is_deleted=0`, [status]);
        await this.db.execute(`UPDATE product_status_pending SET state=1,confirmed_at=NOW() WHERE product_id IN (${inList}) AND state=0`);
        return { updated: ids.length, status };
    }
    async changeStatus(productId, fromStatus, toStatus) {
        await this.db.execute('UPDATE product SET status=? WHERE id=? AND status=? AND is_deleted=0', [toStatus, productId, fromStatus]);
    }
    fmtDate(v) {
        return v ? (0, datetime_1.ymd)(v) : null;
    }
};
exports.ProductStatusService = ProductStatusService;
exports.ProductStatusService = ProductStatusService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService])
], ProductStatusService);
//# sourceMappingURL=product-status.service.js.map