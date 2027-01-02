/**
 * 轻量级内存数据库替身：用于 Service 层 Jest 单测。
 * 支持事务快照/回滚、自增主键、常见 SELECT/INSERT/UPDATE/DELETE 语句，
 * 以及按 SQL 正则注册自定义处理器（处理复杂报表/汇总 SQL）。
 */
import { requestContext, LoginUser } from '../../src/common/context';

type Row = Record<string, any>;
type Handler = (sql: string, params: any[]) => any | Promise<any>;

export class FakeDb {
  tables: Record<string, Row[]> = {};
  private nextId = 1000;
  private handlers: Array<[RegExp, Handler]> = [];
  readonly sqlLog: string[] = [];

  seed(table: string, rows: Row[]) {
    this.tables[table] = rows.map((r) => ({ ...r }));
    return this;
  }

  rows(table: string): Row[] {
    return this.tables[table] || [];
  }

  on(pattern: RegExp, handler: Handler) {
    this.handlers.push([pattern, handler]);
    return this;
  }

  query = async <T = any>(sql: string, params: any[] = []): Promise<T> => {
    this.sqlLog.push(sql.replace(/\s+/g, ' ').trim());
    for (const [re, fn] of this.handlers) {
      if (re.test(sql)) return await fn(sql, params);
    }
    const s = sql.replace(/\s+/g, ' ').trim();
    const select = /^SELECT\s+([\s\S]+?)\s+FROM\s+`?(\w+)`?(?:\s+([\s\S]*))?$/i.exec(s);
    if (select) return this.doSelect(select[1], select[2], select[3] || '', params) as T;
    const insert = /^INSERT\s+INTO\s+`?(\w+)`?\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)/i.exec(s);
    if (insert) return this.doInsert(insert[1], insert[2], insert[3], params) as T;
    const update = /^UPDATE\s+`?(\w+)`?\s+SET\s+([\s\S]+?)\s+WHERE\s+([\s\S]+)$/i.exec(s);
    if (update) return this.doUpdate(update[1], update[2], update[3], params) as T;
    const del = /^DELETE\s+FROM\s+`?(\w+)`?\s+WHERE\s+([\s\S]+)$/i.exec(s);
    if (del) return this.doDelete(del[1], del[2], params) as T;
    throw new Error(`FakeDb 未处理的 SQL: ${s}`);
  };

  one = async <T = any>(sql: string, params: any[] = []): Promise<T | null> => {
    const rows = await this.query<any[]>(sql, params);
    return Array.isArray(rows) && rows.length ? rows[0] : (rows && !Array.isArray(rows) ? rows as any : null);
  };

  execute = async (sql: string, params: any[] = []): Promise<any> => {
    const r = await this.query(sql, params);
    if (typeof r === 'object' && r && 'affectedRows' in r) return r;
    return { affectedRows: 1, insertId: 0 };
  };

  insert = async (table: string, data: Row): Promise<number> => {
    const keys = Object.keys(data).filter((k) => data[k] !== undefined);
    const id = data.id != null ? Number(data.id) : ++this.nextId;
    const row: Row = { ...data, id };
    if (!this.tables[table]) this.tables[table] = [];
    this.tables[table].push(row);
    return id;
  };

  update = async (table: string, id: number, data: Row): Promise<void> => {
    const row = (this.tables[table] || []).find((r) => Number(r.id) === Number(id));
    if (row) Object.assign(row, data);
  };

  async transaction<T>(fn: (tx: FakeDb) => Promise<T>): Promise<T> {
    const backup = JSON.parse(JSON.stringify({ tables: this.tables, nextId: this.nextId }));
    try {
      return await fn(this);
    } catch (e) {
      this.tables = backup.tables;
      this.nextId = backup.nextId;
      throw e;
    }
  }

  private whereClause(where: string, params: any[], offset: number): (row: Row) => boolean {
    const clause = where.replace(/\s+FOR\s+UPDATE\s*$/i, '').trim();
    const parts = clause.split(/\s+AND\s+/i).filter(Boolean);
    let p = offset;
    const conds: Array<(row: Row) => boolean> = [];
    for (const part of parts) {
      const m = /`?(\w+)`?\s*(=|<>|!=|>=|<=|>|<|LIKE|IN\s*\([^)]+\))\s*(\?|'[^']*'|\d+)/i.exec(part.trim());
      if (!m) continue;
      const [, col, op, raw] = m;
      const val = raw === '?' ? params[p++] : raw.startsWith("'") ? raw.slice(1, -1) : Number(raw);
      conds.push((row) => {
        const v = row[col];
        switch (op.toUpperCase()) {
          case '=': return String(v) === String(val);
          case '<>': case '!=': return String(v) !== String(val);
          case '>': return Number(v) > Number(val);
          case '>=': return Number(v) >= Number(val);
          case '<': return Number(v) < Number(val);
          case '<=': return Number(v) <= Number(val);
          case 'LIKE': {
            const pat = String(val).replace(/%/g, '.*').replace(/_/g, '.');
            return new RegExp(`^${pat}$`, 'i').test(String(v ?? ''));
          }
          default: return true;
        }
      });
    }
    return (row) => conds.every((c) => c(row));
  }

  private doSelect(cols: string, table: string, tail: string, params: any[]): any[] {
    const whereMatch = /\bWHERE\s+([\s\S]*?)(?=\bORDER\s+BY\b|\bLIMIT\b|$)/i.exec(tail);
    const where = whereMatch ? whereMatch[1] : '';
    const order = /\bORDER\s+BY\s+([\s\S]*?)(?=\bLIMIT\b|$)/i.exec(tail);
    const limit = /\bLIMIT\s+(\d+)/i.exec(tail);
    let list = (this.tables[table] || []).filter(this.whereClause(where, params, 0));
    if (order) {
      const [col, dirRaw] = order[1].trim().split(/\s+/);
      const dir = (dirRaw || '').replace(/,$/, '');
      const k = col.replace(/`|\.$/g, '').split('.').pop()!;
      list = [...list].sort((a, b) => {
        const x = a[k], y = b[k];
        const cmp = typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''));
        return /^DESC$/i.test(dir || '') ? -cmp : cmp;
      });
    }
    if (limit) list = list.slice(0, Number(limit[1]));
    if (/^COUNT\s*\(/i.test(cols)) return [{ cnt: list.length }];
    if (/^COALESCE\s*\(\s*SUM\s*\(/i.test(cols)) return [{ s: list.reduce((s, r) => s + Number(r.amount ?? 0), 0) }];
    if (/^SUM\s*\(/i.test(cols)) return [{ total: list.reduce((s, r) => s + Number(r.amount ?? 0), 0) }];
    if (cols.trim() === '*') return list.map((r) => ({ ...r }));
    const distinct = /^DISTINCT\s+/i.test(cols);
    const pairs = cols.replace(/^DISTINCT\s+/i, '').split(',').map((c) => {
      const tokens = c.trim().replace(/`/g, '').split(/\s+/);
      const alias = tokens[tokens.length - 1];
      const src = tokens.length > 1 ? tokens[0] : alias;
      return { alias: alias.split('.').pop()!, src: src.split('.').pop()! };
    });
    const result = list.map((r) => {
      const o: Row = {};
      for (const { alias, src } of pairs) o[alias] = r[src];
      return o;
    });
    if (distinct) {
      const seen = new Set<string>();
      return result.filter((r) => {
        const k = JSON.stringify(r);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    }
    return result;
  }

  private doInsert(table: string, cols: string, marks: string, params: any[]): any {
    const keys = cols.split(',').map((c) => c.trim().replace(/`/g, ''));
    let p = 0;
    const values = marks.split(',').map((raw) => {
      const v = raw.trim();
      if (v === '?') return params[p++];
      if (v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1);
      return Number(v);
    });
    const row: Row = {};
    keys.forEach((k, i) => { row[k] = values[i]; });
    if (!this.tables[table]) this.tables[table] = [];
    const exists = this.tables[table].find((r) => row.product_id != null && r.product_id === row.product_id && r.warehouse_id === row.warehouse_id);
    if (exists) {
      for (const k of keys) {
        if (typeof values[keys.indexOf(k)] === 'number' && k.startsWith('quantity')) {
          exists[k] = Number(exists[k] ?? 0) + values[keys.indexOf(k)];
        }
      }
      return { affectedRows: 1, insertId: exists.id };
    }
    const id = ++this.nextId;
    this.tables[table].push({ ...row, id });
    return { affectedRows: 1, insertId: id };
  }

  private doUpdate(table: string, set: string, where: string, params: any[]): any {
    const sets = set.split(',').map((s) => {
      const raw = s.trim().replace(/`/g, '');
      const eq = raw.indexOf('=');
      return { col: raw.slice(0, eq).trim(), expr: raw.slice(eq + 1).trim() };
    });
    const paramOffset = (set.match(/\?/g) || []).length;
    const filter = this.whereClause(where, params, paramOffset);
    let affected = 0;
    for (const row of this.tables[table] || []) {
      if (!filter(row)) continue;
      let p = 0;
      sets.forEach(({ col, expr }) => {
        const m = /^(\w+)\s*([+-])\s*\?$/.exec(expr);
        if (m) {
          row[col] = Number(row[m[1]] ?? 0) + (m[2] === '+' ? Number(params[p++]) : -Number(params[p++]));
        } else if (expr === '?') {
          row[col] = params[p++];
        } else if (/^NULL$/i.test(expr)) {
          row[col] = null;
        } else {
          row[col] = expr.startsWith("'") && expr.endsWith("'") ? expr.slice(1, -1) : Number(expr);
        }
      });
      affected++;
    }
    return { affectedRows: affected };
  }

  private doDelete(table: string, where: string, params: any[]): any {
    const filter = this.whereClause(where, params, 0);
    const before = (this.tables[table] || []).length;
    this.tables[table] = (this.tables[table] || []).filter((r) => !filter(r));
    return { affectedRows: before - (this.tables[table] || []).length };
  }
}

export function makeUser(overrides: Partial<LoginUser> = {}): LoginUser {
  return {
    userId: 1002,
    username: '1002',
    realName: '店长',
    storeId: 1,
    userType: 1,
    isHeadquarters: false,
    roles: [],
    permCodes: ['*'],
    isSuper: true,
    limits: { maxDiscountRate: 0, maxPriceChangeRate: 0, allowBelowCost: false },
    ...overrides,
  };
}

export async function withUser<T>(user: LoginUser, fn: () => Promise<T>): Promise<T> {
  return requestContext.run({ user, storeId: user.storeId ?? undefined }, fn);
}
