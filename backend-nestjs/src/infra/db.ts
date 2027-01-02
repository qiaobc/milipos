import { Injectable, OnModuleDestroy } from '@nestjs/common';
import mysql, { Pool, PoolConnection, RowDataPacket, ResultSetHeader } from 'mysql2/promise';

/**
 * 轻量数据层：直接基于 mysql2 连接池，不引入 ORM。
 * 低配服务器友好，SQL 与现有表结构一一对应。
 */
@Injectable()
export class DbService implements OnModuleDestroy {
  private pool: Pool;

  constructor() {
    // P2-2：不再默认 jsh_pos。新机是 mili_pos，一旦漏配 DB_NAME 就会静默连到另一个库，
    // 把账写进错的地方；宁可启动失败，也不能带错库跑。
    const dbName = String(process.env.DB_NAME || '').trim();
    if (!dbName) {
      throw new Error('缺少环境变量 DB_NAME（数据库名）：老机填 jsh_pos，新机填 mili_pos，请在 .env 里显式配置');
    }
    this.pool = mysql.createPool({
      host: process.env.DB_HOST || 'localhost',
      port: Number(process.env.DB_PORT || 3306),
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD || 'root',
      database: dbName,
      charset: 'utf8mb4',
      timezone: '+08:00',
      decimalNumbers: false,      // 金额以字符串返回，避免浮点精度问题
      // 1.37.0：只让 DATE 列直接返回 'YYYY-MM-DD'（mysql2 默认给 JS Date，截字符串会截出
      // 英文 "Mon Dec 28"，且和 '2026-12-28' 做 Map 键永远对不上）。
      // 注意必须只写 'DATE'：写成 true 会把 DATETIME/TIMESTAMP 也变字符串，收银台时间戳会变形。
      dateStrings: ['DATE'],
      waitForConnections: true,
      connectionLimit: Number(process.env.DB_POOL_SIZE || 10),
      queueLimit: 0,
    });
  }

  async query<T = RowDataPacket[]>(sql: string, params?: any[]): Promise<T> {
    const [rows] = await this.pool.query(sql, params);
    return rows as T;
  }

  async one<T = any>(sql: string, params?: any[]): Promise<T | null> {
    const rows = await this.query<any[]>(sql, params);
    return rows.length ? rows[0] : null;
  }

  async execute(sql: string, params?: any[]): Promise<ResultSetHeader> {
    const [result] = await this.pool.execute(sql, params);
    return result as ResultSetHeader;
  }

  async insert(table: string, data: Record<string, any>): Promise<number> {
    const keys = Object.keys(data).filter((k) => data[k] !== undefined);
    const cols = keys.map((k) => `\`${k}\``).join(',');
    const marks = keys.map(() => '?').join(',');
    const r = await this.execute(`INSERT INTO \`${table}\` (${cols}) VALUES (${marks})`, keys.map((k) => data[k]));
    return r.insertId;
  }

  async update(table: string, id: number, data: Record<string, any>): Promise<void> {
    const keys = Object.keys(data).filter((k) => data[k] !== undefined);
    if (!keys.length) return;
    const sets = keys.map((k) => `\`${k}\`=?`).join(',');
    await this.execute(`UPDATE \`${table}\` SET ${sets} WHERE id=?`, [...keys.map((k) => data[k]), id]);
  }

  /** 事务：回调内使用传入连接执行 query/execute */
  async transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    const conn = await this.pool.getConnection();
    const tx = new Tx(conn);
    try {
      await conn.beginTransaction();
      const result = await fn(tx);
      await conn.commit();
      return result;
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  }

  async onModuleDestroy() {
    await this.pool.end();
  }
}

export class Tx {
  constructor(private conn: PoolConnection) {}
  async query<T = any>(sql: string, params?: any[]): Promise<T> {
    const [rows] = await this.conn.query(sql, params);
    return rows as T;
  }
  async one<T = any>(sql: string, params?: any[]): Promise<T | null> {
    const rows = await this.query<any[]>(sql, params);
    return rows.length ? rows[0] : null;
  }
  async execute(sql: string, params?: any[]): Promise<ResultSetHeader> {
    const [r] = await this.conn.execute(sql, params);
    return r as ResultSetHeader;
  }
  async insert(table: string, data: Record<string, any>): Promise<number> {
    const keys = Object.keys(data).filter((k) => data[k] !== undefined);
    const r = await this.execute(
      `INSERT INTO \`${table}\` (${keys.map((k) => `\`${k}\``).join(',')}) VALUES (${keys.map(() => '?').join(',')})`,
      keys.map((k) => data[k]),
    );
    return r.insertId;
  }
  async update(table: string, id: number, data: Record<string, any>): Promise<void> {
    const keys = Object.keys(data).filter((k) => data[k] !== undefined);
    if (!keys.length) return;
    await this.execute(
      `UPDATE \`${table}\` SET ${keys.map((k) => `\`${k}\`=?`).join(',')} WHERE id=?`,
      [...keys.map((k) => data[k]), id],
    );
  }
}

/** 可供 Service 使用的数据访问接口（DbService 与 Tx 的交集） */
export interface DbLike {
  query<T = any>(sql: string, params?: any[]): Promise<T>;
  one<T = any>(sql: string, params?: any[]): Promise<T | null>;
  execute(sql: string, params?: any[]): Promise<ResultSetHeader>;
  insert(table: string, data: Record<string, any>): Promise<number>;
  update(table: string, id: number, data: Record<string, any>): Promise<void>;
}
