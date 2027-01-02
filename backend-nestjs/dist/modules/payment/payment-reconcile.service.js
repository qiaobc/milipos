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
exports.PaymentReconcileService = void 0;
const common_1 = require("@nestjs/common");
const db_1 = require("../../infra/db");
const context_1 = require("../../common/context");
const payment_service_1 = require("./payment.service");
let PaymentReconcileService = class PaymentReconcileService {
    db;
    pay;
    logger = new common_1.Logger('PayReconcile');
    timer;
    running = false;
    constructor(db, pay) {
        this.db = db;
        this.pay = pay;
    }
    onModuleInit() {
        if (process.env.PAY_RECONCILE_DISABLED === '1') {
            this.logger.warn('支付挂起自动核对已按环境变量关闭（PAY_RECONCILE_DISABLED=1）');
            return;
        }
        const first = setTimeout(() => void this.tick(), 90_000);
        if (typeof first.unref === 'function')
            first.unref();
        this.timer = setInterval(() => void this.tick(), 60_000);
        if (typeof this.timer.unref === 'function')
            this.timer.unref();
    }
    async tick() {
        try {
            const r = await this.runOnce();
            if (r.paid || r.closed || r.failed) {
                this.logger.log(`支付自动核对：查 ${r.checked} 条，补记账 ${r.paid} 条，仍在支付中 ${r.paying} 条，` +
                    `顾客取消/关闭 ${r.closed} 条，失败 ${r.failed} 条`);
            }
        }
        catch (e) {
            this.logger.warn('支付自动核对失败：' + (e?.message || e));
        }
    }
    async runOnce(opts) {
        const result = { checked: 0, paid: 0, paying: 0, closed: 0, failed: 0, errors: 0 };
        if (this.running)
            return result;
        this.running = true;
        try {
            const limit = Math.max(1, Math.min(200, Math.floor(Number(opts?.limit) || 30)));
            const storeId = Math.max(0, Math.floor(Number(opts?.storeId) || 0));
            const where = [
                'status IN (0,2,3)',
                "channel_trade_no IS NOT NULL AND channel_trade_no <> ''",
                'created_at <= (NOW() - INTERVAL 60 SECOND)',
                '((status <> 2 AND (updated_at IS NULL OR updated_at <= (NOW() - INTERVAL 120 SECOND)))'
                    + ' OR (status = 2 AND (updated_at IS NULL OR updated_at <= (NOW() - INTERVAL 1800 SECOND))))',
                '(status <> 2 OR created_at >= (NOW() - INTERVAL 24 HOUR))',
            ];
            const params = [];
            if (storeId > 0) {
                where.push('store_id=?');
                params.push(storeId);
            }
            const rows = await this.db.query(`SELECT id, store_id, channel, channel_trade_no, amount, status
         FROM payment_pending WHERE ${where.join(' AND ')} ORDER BY id ASC LIMIT ?`, [...params, limit]);
            for (const row of rows) {
                const id = Number(row.id);
                const rowStore = Number(row.store_id) || 0;
                result.checked++;
                let res;
                try {
                    res = await context_1.requestContext.run({ user: this.systemUser(), storeId: rowStore }, () => this.pay.reconfirmPending(id));
                }
                catch (e) {
                    const msg = String(e?.message || e);
                    if (msg.includes('正在处理中'))
                        continue;
                    result.errors++;
                    this.logger.warn(`支付自动核对 #${id} 失败：${msg.slice(0, 160)}`);
                    continue;
                }
                const st = String(res?.status || '').toUpperCase();
                if (st === 'PAID')
                    result.paid++;
                else if (st === 'PAYING' || st === 'PROCESSING')
                    result.paying++;
                else if (st === 'CANCELLED' || st === 'NOTFOUND')
                    result.closed++;
                else
                    result.failed++;
            }
            return result;
        }
        finally {
            this.running = false;
        }
    }
    systemUser() {
        return {
            userId: 0,
            username: 'system',
            realName: '系统自动核对',
            storeId: null,
            userType: 3,
            isHeadquarters: true,
            roles: [],
            permCodes: [],
            isSuper: true,
            limits: { maxDiscountRate: 0, maxPriceChangeRate: 0, allowBelowCost: true },
        };
    }
};
exports.PaymentReconcileService = PaymentReconcileService;
exports.PaymentReconcileService = PaymentReconcileService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService, payment_service_1.PaymentService])
], PaymentReconcileService);
//# sourceMappingURL=payment-reconcile.service.js.map