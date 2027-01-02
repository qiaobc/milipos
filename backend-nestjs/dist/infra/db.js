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
exports.Tx = exports.DbService = void 0;
const common_1 = require("@nestjs/common");
const promise_1 = __importDefault(require("mysql2/promise"));
let DbService = class DbService {
    pool;
    constructor() {
        const dbName = String(process.env.DB_NAME || '').trim();
        if (!dbName) {
            throw new Error('缺少环境变量 DB_NAME（数据库名）：老机填 jsh_pos，新机填 mili_pos，请在 .env 里显式配置');
        }
        this.pool = promise_1.default.createPool({
            host: process.env.DB_HOST || 'localhost',
            port: Number(process.env.DB_PORT || 3306),
            user: process.env.DB_USER || 'root',
            password: process.env.DB_PASSWORD || 'root',
            database: dbName,
            charset: 'utf8mb4',
            timezone: '+08:00',
            decimalNumbers: false,
            dateStrings: ['DATE'],
            waitForConnections: true,
            connectionLimit: Number(process.env.DB_POOL_SIZE || 10),
            queueLimit: 0,
        });
    }
    async query(sql, params) {
        const [rows] = await this.pool.query(sql, params);
        return rows;
    }
    async one(sql, params) {
        const rows = await this.query(sql, params);
        return rows.length ? rows[0] : null;
    }
    async execute(sql, params) {
        const [result] = await this.pool.execute(sql, params);
        return result;
    }
    async insert(table, data) {
        const keys = Object.keys(data).filter((k) => data[k] !== undefined);
        const cols = keys.map((k) => `\`${k}\``).join(',');
        const marks = keys.map(() => '?').join(',');
        const r = await this.execute(`INSERT INTO \`${table}\` (${cols}) VALUES (${marks})`, keys.map((k) => data[k]));
        return r.insertId;
    }
    async update(table, id, data) {
        const keys = Object.keys(data).filter((k) => data[k] !== undefined);
        if (!keys.length)
            return;
        const sets = keys.map((k) => `\`${k}\`=?`).join(',');
        await this.execute(`UPDATE \`${table}\` SET ${sets} WHERE id=?`, [...keys.map((k) => data[k]), id]);
    }
    async transaction(fn) {
        const conn = await this.pool.getConnection();
        const tx = new Tx(conn);
        try {
            await conn.beginTransaction();
            const result = await fn(tx);
            await conn.commit();
            return result;
        }
        catch (e) {
            await conn.rollback();
            throw e;
        }
        finally {
            conn.release();
        }
    }
    async onModuleDestroy() {
        await this.pool.end();
    }
};
exports.DbService = DbService;
exports.DbService = DbService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [])
], DbService);
class Tx {
    conn;
    constructor(conn) {
        this.conn = conn;
    }
    async query(sql, params) {
        const [rows] = await this.conn.query(sql, params);
        return rows;
    }
    async one(sql, params) {
        const rows = await this.query(sql, params);
        return rows.length ? rows[0] : null;
    }
    async execute(sql, params) {
        const [r] = await this.conn.execute(sql, params);
        return r;
    }
    async insert(table, data) {
        const keys = Object.keys(data).filter((k) => data[k] !== undefined);
        const r = await this.execute(`INSERT INTO \`${table}\` (${keys.map((k) => `\`${k}\``).join(',')}) VALUES (${keys.map(() => '?').join(',')})`, keys.map((k) => data[k]));
        return r.insertId;
    }
    async update(table, id, data) {
        const keys = Object.keys(data).filter((k) => data[k] !== undefined);
        if (!keys.length)
            return;
        await this.execute(`UPDATE \`${table}\` SET ${keys.map((k) => `\`${k}\`=?`).join(',')} WHERE id=?`, [...keys.map((k) => data[k]), id]);
    }
}
exports.Tx = Tx;
//# sourceMappingURL=db.js.map