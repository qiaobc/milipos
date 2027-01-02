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
Object.defineProperty(exports, "__esModule", { value: true });
exports.ReceiptReviewService = exports.REVIEW_TAGS = void 0;
const common_1 = require("@nestjs/common");
const crypto_1 = require("crypto");
const QRCode = __importStar(require("qrcode"));
const db_1 = require("../../infra/db");
const context_1 = require("../../common/context");
const result_1 = require("../../common/result");
exports.REVIEW_TAGS = [
    '服务热情', '结账快', '商品新鲜', '品种齐全',
    '价格实惠', '环境整洁', '包装规范', '停车方便',
];
let ReceiptReviewService = class ReceiptReviewService {
    db;
    constructor(db) {
        this.db = db;
    }
    async secret() {
        const row = await this.db.one("SELECT config_value FROM sys_config WHERE store_id=0 AND config_key='pos_review_secret' LIMIT 1");
        if (row && row.config_value && String(row.config_value).length >= 16)
            return String(row.config_value);
        const s = (0, crypto_1.randomBytes)(16).toString('hex');
        if (row)
            await this.db.execute('UPDATE sys_config SET config_value=? WHERE store_id=0 AND config_key=?', [s, 'pos_review_secret']);
        else
            await this.db.insert('sys_config', { store_id: 0, config_key: 'pos_review_secret', config_value: s });
        return s;
    }
    async sign(no) {
        const s = await this.secret();
        return (0, crypto_1.createHmac)('sha256', s).update(String(no)).digest('hex').slice(0, 16);
    }
    async checkToken(no, t) {
        const no2 = String(no || '').trim();
        if (!/^[0-9A-Za-z_-]{6,50}$/.test(no2))
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '单号格式不正确');
        const want = await this.sign(no2);
        if (String(t || '').trim().toLowerCase() !== want) {
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '评价链接已失效，请重新扫描小票二维码');
        }
    }
    async cfgValue(storeId, key, dflt = '') {
        const rows = await this.db.query(`SELECT store_id, config_value FROM sys_config WHERE config_key=? AND (store_id=? OR store_id=0)`, [key, storeId]).catch(() => []);
        const own = rows.find((r) => Number(r.store_id) === Number(storeId));
        const glob = rows.find((r) => Number(r.store_id) === 0);
        const v = (own || glob || {}).config_value;
        return v == null || v === '' ? dflt : String(v);
    }
    absolute(base, host, proto) {
        const b = String(base || '').trim();
        if (/^https?:\/\//i.test(b))
            return b;
        const p = b.startsWith('/') ? b : '/' + b;
        const fallbackHost = String(process.env.POS_PUBLIC_HOST || '').trim()
            || `127.0.0.1:${process.env.PORT || '54619'}`;
        const h = String(host || fallbackHost);
        const pr = proto || 'http';
        return `${pr}://${h}${p}`;
    }
    async buildUrl(orderNo, storeId, host, proto) {
        const base = await this.cfgValue(storeId, 'pos_qr_review_url', '/review.html');
        const t = await this.sign(orderNo);
        const no = encodeURIComponent(orderNo);
        if (base.includes('{no}') || base.includes('{t}')) {
            return this.absolute(base.replace(/\{no\}/g, no).replace(/\{t\}/g, t), host, proto);
        }
        const full = this.absolute(base, host, proto);
        return full + (full.includes('?') ? '&' : '?') + `no=${no}&t=${t}`;
    }
    async posUrl(orderNo, host, proto) {
        const no = String(orderNo || '').trim();
        if (!no)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '缺少单号');
        const storeId = (0, context_1.currentStoreId)();
        return { url: await this.buildUrl(no, storeId, host, proto), tags: exports.REVIEW_TAGS };
    }
    async info(no, t) {
        const no2 = String(no || '').trim();
        await this.checkToken(no2, t);
        const order = await this.db.one(`SELECT o.order_no, o.store_id, o.payable_amount, o.paid_amount, o.paid_at,
              s.name AS store_name, u.real_name AS cashier
         FROM sales_order o
         LEFT JOIN store s ON s.id=o.store_id
         LEFT JOIN sys_user u ON u.id=o.cashier_id
        WHERE o.order_no=? LIMIT 1`, [no2]);
        if (!order)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '未找到这笔消费记录');
        const rv = await this.db.one('SELECT score, created_at FROM receipt_review WHERE order_no=? LIMIT 1', [no2]);
        return {
            ok: true,
            storeName: order.store_name || '',
            orderNo: order.order_no,
            amount: String(order.paid_amount != null ? order.paid_amount : (order.payable_amount || '0')),
            paidAt: order.paid_at,
            cashier: order.cashier || '',
            done: !!rv,
            score: rv ? Number(rv.score) : null,
            tags: exports.REVIEW_TAGS,
        };
    }
    async submit(body) {
        const no = String(body?.no || '').trim();
        const t = String(body?.t || '');
        await this.checkToken(no, t);
        const score = Math.max(1, Math.min(5, Number(body?.score) || 5));
        const rawTags = Array.isArray(body?.tags) ? body.tags : String(body?.tags || '').split(',');
        const tags = rawTags.map((x) => String(x || '').trim())
            .filter((x) => x && exports.REVIEW_TAGS.includes(x)).slice(0, 6).join(',');
        const content = String(body?.content || '').trim().slice(0, 1000);
        const contact = String(body?.contact || '').trim().slice(0, 64);
        const order = await this.db.one(`SELECT o.store_id, o.paid_amount, o.payable_amount, u.real_name AS cashier
         FROM sales_order o LEFT JOIN sys_user u ON u.id=o.cashier_id
        WHERE o.order_no=? LIMIT 1`, [no]);
        if (!order)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '未找到这笔消费记录');
        const exist = await this.db.one('SELECT score FROM receipt_review WHERE order_no=? LIMIT 1', [no]);
        if (exist)
            return { ok: true, done: true, already: true, score: Number(exist.score) };
        const ctx = context_1.requestContext.getStore();
        await this.db.insert('receipt_review', {
            store_id: Number(order.store_id) || 0,
            order_no: no,
            score,
            tags,
            content,
            contact,
            cashier: order.cashier || '',
            amount: Number(order.paid_amount != null ? order.paid_amount : (order.payable_amount || 0)) || 0,
            ip: String(ctx?.ip || '').slice(0, 64),
            ua: String(body?.ua || '').slice(0, 255),
            status: 1,
        }).catch((e) => {
            if (String(e?.code || '').includes('ER_DUP'))
                return 0;
            throw e;
        });
        return { ok: true, done: true, score };
    }
    async list(q = {}) {
        const page = Math.max(1, Number(q.page) || 1);
        const size = Math.min(100, Math.max(10, Number(q.size) || 20));
        const where = [];
        const params = [];
        const scoped = (0, context_1.scopeStoreId)();
        if (scoped != null) {
            where.push('r.store_id=?');
            params.push(scoped);
        }
        if (q.storeId) {
            where.push('r.store_id=?');
            params.push(Number(q.storeId));
        }
        if (q.score) {
            where.push('r.score=?');
            params.push(Number(q.score));
        }
        if (q.status !== undefined && q.status !== '' && q.status != null) {
            where.push('r.status=?');
            params.push(Number(q.status));
        }
        if (q.kw) {
            where.push('(r.order_no LIKE ? OR r.content LIKE ? OR r.cashier LIKE ?)');
            const k = `%${String(q.kw).trim()}%`;
            params.push(k, k, k);
        }
        if (q.from) {
            where.push('r.created_at>=?');
            params.push(String(q.from) + ' 00:00:00');
        }
        if (q.to) {
            where.push('r.created_at<=?');
            params.push(String(q.to) + ' 23:59:59');
        }
        const w = where.length ? ' WHERE ' + where.join(' AND ') : '';
        const totalRow = await this.db.one(`SELECT COUNT(*) AS c FROM receipt_review r${w}`, params);
        const list = await this.db.query(`SELECT r.*, s.name AS store_name
         FROM receipt_review r LEFT JOIN store s ON s.id=r.store_id
         ${w} ORDER BY r.id DESC LIMIT ${size} OFFSET ${(page - 1) * size}`, params);
        return { list, total: Number(totalRow?.c || 0), page, size, stats: await this.stats(q) };
    }
    async stats(q = {}) {
        const where = ['r.status=1'];
        const params = [];
        const scoped = (0, context_1.scopeStoreId)();
        if (scoped != null) {
            where.push('r.store_id=?');
            params.push(scoped);
        }
        if (q.storeId) {
            where.push('r.store_id=?');
            params.push(Number(q.storeId));
        }
        if (q.from) {
            where.push('r.created_at>=?');
            params.push(String(q.from) + ' 00:00:00');
        }
        if (q.to) {
            where.push('r.created_at<=?');
            params.push(String(q.to) + ' 23:59:59');
        }
        const row = await this.db.one(`SELECT COUNT(*) AS total, AVG(r.score) AS avg_score,
              SUM(CASE WHEN r.score>=4 THEN 1 ELSE 0 END) AS good,
              SUM(CASE WHEN r.score<=2 THEN 1 ELSE 0 END) AS bad,
              SUM(CASE WHEN r.score=5 THEN 1 ELSE 0 END) AS s5,
              SUM(CASE WHEN r.score=4 THEN 1 ELSE 0 END) AS s4,
              SUM(CASE WHEN r.score=3 THEN 1 ELSE 0 END) AS s3,
              SUM(CASE WHEN r.score=2 THEN 1 ELSE 0 END) AS s2,
              SUM(CASE WHEN r.score=1 THEN 1 ELSE 0 END) AS s1
         FROM receipt_review r WHERE ${where.join(' AND ')}`, params) || {};
        const total = Number(row.total || 0);
        const good = Number(row.good || 0);
        return {
            total,
            avg: total ? Math.round(Number(row.avg_score || 0) * 10) / 10 : 0,
            goodRate: total ? Math.round((good / total) * 100) : 0,
            bad: Number(row.bad || 0),
            dist: [5, 4, 3, 2, 1].map((s) => ({ score: s, count: Number(row['s' + s] || 0) })),
        };
    }
    async reply(id, text) {
        const row = await this.db.one('SELECT id FROM receipt_review WHERE id=?', [id]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '评价不存在');
        const reply = String(text || '').trim().slice(0, 500);
        await this.db.execute('UPDATE receipt_review SET reply=?, reply_at=NOW() WHERE id=?', [reply, id]);
        return { id, reply };
    }
    async setStatus(id, status) {
        const row = await this.db.one('SELECT id FROM receipt_review WHERE id=?', [id]);
        if (!row)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '评价不存在');
        const st = Number(status) === 0 ? 0 : 1;
        await this.db.execute('UPDATE receipt_review SET status=? WHERE id=?', [st, id]);
        return { id, status: st };
    }
    async qrPng(text, size) {
        const t = String(text || '').trim();
        if (!t)
            throw new result_1.BizException(result_1.Code.PARAM_ERROR, '缺少二维码内容');
        const px = Math.max(160, Math.min(800, Number(size) || 240));
        return QRCode.toBuffer(t, { type: 'png', width: px, margin: 2, errorCorrectionLevel: 'M' });
    }
};
exports.ReceiptReviewService = ReceiptReviewService;
exports.ReceiptReviewService = ReceiptReviewService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [db_1.DbService])
], ReceiptReviewService);
//# sourceMappingURL=receipt-review.service.js.map