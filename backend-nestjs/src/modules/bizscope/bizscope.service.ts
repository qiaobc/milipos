import { Injectable } from '@nestjs/common';
import { DbService } from '../../infra/db';
import { BizException, Code } from '../../common/result';
import { assertStoreAccess } from '../../common/context';

/**
 * 门店经营范围模板（所属经营模板）。
 *
 * 业务模型：
 *   biz_scope           一个模板（校园店 / 社区店 / 生鲜店 …），里面存一份规则 JSON
 *   biz_scope_store     模板挂哪些门店（一个门店只能挂一个模板）
 *   biz_scope_product   物化的「模板 → 生效商品」，收银端查询直接用它过滤，10 万商品也不会拖慢
 *   biz_scope_manual    商品档案里对单个商品的手工加入 / 强制排除（优先级高于规则）
 *
 * 规则 JSON：
 *   categories / brands / suppliers               允许销售（都不填 = 全部）
 *   excludeCategories / excludeBrands / excludeSuppliers / excludeProducts   禁止销售
 *
 * 门店没挂模板 = 不限制（看全量），这样老门店不受影响，上线不需要一次性配完。
 */
@Injectable()
export class BizScopeService {
  constructor(private db: DbService) {}

  // ==================== 规则规范化 ====================
  private ids(v: any, max = 5000): number[] {
    const src = Array.isArray(v) ? v : String(v ?? '').split(',');
    const out: number[] = [];
    const seen = new Set<number>();
    for (const x of src) {
      const n = Number(x);
      if (!Number.isFinite(n) || n <= 0) continue;
      if (seen.has(n)) continue;
      seen.add(n);
      out.push(n);
      if (out.length >= max) break;
    }
    return out;
  }

  private normalizeRules(input: any) {
    const r = input && typeof input === 'object' ? input : {};
    return {
      categories: this.ids(r.categories),
      brands: this.ids(r.brands),
      suppliers: this.ids(r.suppliers),
      excludeCategories: this.ids(r.excludeCategories),
      excludeBrands: this.ids(r.excludeBrands),
      excludeSuppliers: this.ids(r.excludeSuppliers),
      excludeProducts: this.ids(r.excludeProducts),
    };
  }

  private parseRules(text: any) {
    try {
      return this.normalizeRules(JSON.parse(String(text || '{}')));
    } catch {
      return this.normalizeRules({});
    }
  }

  // ==================== 门店 → 模板 ====================
  /** 门店挂的模板 id；0 表示不限范围 */
  async scopeIdOfStore(storeId: number): Promise<number> {
    const id = Number(storeId) || 0;
    if (id <= 0) return 0;
    const row = await this.db.one<any>(
      `SELECT s.scope_id FROM biz_scope_store s
         JOIN biz_scope b ON b.id = s.scope_id
        WHERE s.store_id = ? AND b.status = 1 LIMIT 1`,
      [id],
    );
    return row ? Number(row.scope_id) : 0;
  }

  /**
   * 给商品查询拼范围条件。返回空 sql 表示这家店不受限制。
   * 用法：const f = await scope.filterForStore('p', storeId); where += f.sql; args.push(...f.args)
   */
  async filterForStore(alias: string, storeId: number): Promise<{ sql: string; args: any[] }> {
    const scopeId = await this.scopeIdOfStore(storeId);
    if (!scopeId) return { sql: '', args: [] };
    return {
      sql: `AND ${alias}.id IN (SELECT product_id FROM biz_scope_product WHERE scope_id = ?)`,
      args: [scopeId],
    };
  }

  /** 校验商品是否在本店经营范围，不在就抛错（收银台扫码、结算都要过这一关） */
  async assertSellable(storeId: number, productId: number, name = '') {
    const scopeId = await this.scopeIdOfStore(storeId);
    if (!scopeId) return;
    const hit = await this.db.one<any>(
      'SELECT 1 x FROM biz_scope_product WHERE scope_id = ? AND product_id = ? LIMIT 1',
      [scopeId, Number(productId) || 0],
    );
    if (!hit) {
      const b = await this.db.one<any>('SELECT name FROM biz_scope WHERE id = ?', [scopeId]);
      throw new BizException(
        Code.PARAM_ERROR,
        `${name || '该商品'}不在本店经营范围（${b?.name || '经营模板'}），不能销售`,
      );
    }
  }

  /** 批量校验（结算时一次查完，不要一单一商品一句 SQL） */
  async assertSellableBatch(storeId: number, items: { id: number; name?: string }[]) {
    const scopeId = await this.scopeIdOfStore(storeId);
    if (!scopeId || !items.length) return;
    const ids = items.map((i) => Number(i.id)).filter((n) => n > 0);
    if (!ids.length) return;
    const rows = await this.db.query<any[]>(
      'SELECT product_id FROM biz_scope_product WHERE scope_id = ? AND product_id IN (?)',
      [scopeId, ids],
    );
    const ok = new Set(rows.map((r) => Number(r.product_id)));
    const bad = items.find((i) => !ok.has(Number(i.id)));
    if (!bad) return;
    const b = await this.db.one<any>('SELECT name FROM biz_scope WHERE id = ?', [scopeId]);
    throw new BizException(
      Code.PARAM_ERROR,
      `${bad.name || '该商品'}不在本店经营范围（${b?.name || '经营模板'}），不能销售`,
    );
  }

  // ==================== 类别树 ====================
  private async categoryIndex() {
    const rows = await this.db.query<any[]>(
      'SELECT id, IFNULL(parent_id,0) pid FROM product_category WHERE is_deleted = 0',
    );
    const parent = new Map<number, number>();
    const children = new Map<number, number[]>();
    for (const r of rows) {
      const id = Number(r.id);
      const pid = Number(r.pid) || 0;
      parent.set(id, pid);
      if (!children.has(pid)) children.set(pid, []);
      // 上一行刚补过空数组，这里取到的必存在（strictNullChecks 下 get 仍带 undefined，故判一下再 push）
      children.get(pid)?.push(id);
    }
    return { parent, children };
  }

  /** 把若干类别展开成「含所有子类」的 id 列表 */
  private async expandCategories(ids: number[]): Promise<number[]> {
    if (!ids.length) return [];
    const { children } = await this.categoryIndex();
    const out = new Set<number>();
    const stack = [...ids];
    while (stack.length) {
      // while 保证了非空，pop 在严格空检查下仍返回 number|undefined，故取非空断言
      const id = stack.pop()!;
      if (out.has(id)) continue;
      out.add(id);
      for (const c of children.get(id) || []) stack.push(c);
    }
    return [...out];
  }

  /** 某个类别自身的祖先链（含自己），用来判断商品是否落在模板类别里 */
  private async categoryPath(categoryId: number): Promise<number[]> {
    const id = Number(categoryId) || 0;
    if (!id) return [];
    const { parent } = await this.categoryIndex();
    const out: number[] = [];
    let cur = id;
    for (let i = 0; i < 30 && cur > 0; i++) {
      out.push(cur);
      cur = parent.get(cur) || 0;
    }
    return out;
  }

  // ==================== 重算物化表 ====================
  /** 重算一个模板的生效商品 */
  async rebuild(scopeId: number): Promise<{ count: number }> {
    const id = Number(scopeId) || 0;
    if (!id) throw new BizException(Code.PARAM_ERROR, '模板不存在');
    const scope = await this.db.one<any>('SELECT * FROM biz_scope WHERE id = ?', [id]);
    if (!scope) throw new BizException(Code.PARAM_ERROR, '模板不存在');
    const rules = this.parseRules(scope.rule_json);

    const catIds = await this.expandCategories(rules.categories);
    const exCatIds = await this.expandCategories(rules.excludeCategories);

    const where: string[] = ['p.is_deleted = 0'];
    const argsIn: any[] = [];
    const inc: string[] = [];
    if (catIds.length) { inc.push('p.category_id IN (?)'); argsIn.push(catIds); }
    if (rules.brands.length) { inc.push('p.brand_id IN (?)'); argsIn.push(rules.brands); }
    if (rules.suppliers.length) { inc.push('p.supplier_id IN (?)'); argsIn.push(rules.suppliers); }
    if (inc.length) where.push('(' + inc.join(' OR ') + ')');

    const exc: string[] = [];
    if (exCatIds.length) { exc.push('p.category_id IN (?)'); argsIn.push(exCatIds); }
    if (rules.excludeBrands.length) { exc.push('p.brand_id IN (?)'); argsIn.push(rules.excludeBrands); }
    if (rules.excludeSuppliers.length) { exc.push('p.supplier_id IN (?)'); argsIn.push(rules.excludeSuppliers); }
    if (rules.excludeProducts.length) { exc.push('p.id IN (?)'); argsIn.push(rules.excludeProducts); }
    if (exc.length) where.push('NOT (' + exc.join(' OR ') + ')');

    await this.db.execute('DELETE FROM biz_scope_product WHERE scope_id = ?', [id]);
    // ★ 这里带数组参数（IN (?)），必须用 query 走 mysql2 的转义展开；
    //   execute 是预处理语句，数组会被当成单个值，结果一条都插不进去。
    await this.db.query(
      `INSERT IGNORE INTO biz_scope_product (scope_id, product_id, source)
       SELECT ?, p.id, 1 FROM product p WHERE ${where.join(' AND ')}`,
      [id, ...argsIn],
    );

    // 手工排除的剔掉，手工加入的补进来（优先级最高）
    await this.db.execute(
      `DELETE bp FROM biz_scope_product bp
         JOIN biz_scope_manual m ON m.scope_id = bp.scope_id AND m.product_id = bp.product_id
        WHERE bp.scope_id = ? AND m.kind = 2`,
      [id],
    );
    await this.db.execute(
      `INSERT IGNORE INTO biz_scope_product (scope_id, product_id, source)
       SELECT ?, m.product_id, 2 FROM biz_scope_manual m
         JOIN product p ON p.id = m.product_id AND p.is_deleted = 0
        WHERE m.scope_id = ? AND m.kind = 1`,
      [id, id],
    );

    const cnt = await this.db.one<any>(
      'SELECT COUNT(*) c FROM biz_scope_product WHERE scope_id = ?', [id],
    );
    const count = Number(cnt?.c || 0);
    await this.db.execute(
      'UPDATE biz_scope SET product_count = ?, updated_at = NOW() WHERE id = ?', [count, id],
    );
    return { count };
  }

  /** 商品新增/修改后，按规则把它并入各模板（10 万商品时不用整表重算） */
  async refreshProduct(productId: number): Promise<void> {
    const pid = Number(productId) || 0;
    if (!pid) return;
    const p = await this.db.one<any>(
      'SELECT id, category_id, brand_id, supplier_id, is_deleted FROM product WHERE id = ?', [pid],
    );
    if (!p) return;
    const scopes = await this.db.query<any[]>(
      'SELECT id, rule_json FROM biz_scope WHERE status = 1',
    ).catch(() => [] as any[]);
    if (!scopes.length) return;
    const path = await this.categoryPath(p.category_id);
    for (const s of scopes) {
      const rules = this.parseRules(s.rule_json);
      const manual = await this.db.one<any>(
        'SELECT kind FROM biz_scope_manual WHERE scope_id = ? AND product_id = ?', [s.id, pid],
      );
      let inScope: boolean;
      if (manual) {
        inScope = Number(manual.kind) === 1;
      } else if (Number(p.is_deleted) === 1) {
        inScope = false;
      } else {
        inScope = this.matchRules(p, path, rules);
      }
      if (inScope) {
        await this.db.execute(
          `INSERT IGNORE INTO biz_scope_product (scope_id, product_id, source) VALUES (?,?,?)`,
          [s.id, pid, manual ? 2 : 1],
        );
      } else {
        await this.db.execute(
          'DELETE FROM biz_scope_product WHERE scope_id = ? AND product_id = ?', [s.id, pid],
        );
      }
      await this.db.execute(
        `UPDATE biz_scope SET product_count =
           (SELECT COUNT(*) FROM biz_scope_product WHERE scope_id = ?), updated_at = NOW()
         WHERE id = ?`,
        [s.id, s.id],
      );
    }
  }

  private matchRules(p: any, path: number[], rules: any): boolean {
    const has = (arr: number[], v: any) => arr.includes(Number(v) || 0);
    const incAll = !rules.categories.length && !rules.brands.length && !rules.suppliers.length;
    const inc = incAll
      || path.some((c) => has(rules.categories, c))
      || has(rules.brands, p.brand_id)
      || has(rules.suppliers, p.supplier_id);
    if (!inc) return false;
    const exc = path.some((c) => has(rules.excludeCategories, c))
      || has(rules.excludeBrands, p.brand_id)
      || has(rules.excludeSuppliers, p.supplier_id)
      || has(rules.excludeProducts, p.id);
    return !exc;
  }

  // ==================== 模板 CRUD ====================
  async list(keyword?: string) {
    const kw = String(keyword || '').trim();
    const where = kw ? 'WHERE b.name LIKE ? OR b.memo LIKE ?' : '';
    const args = kw ? [`%${kw}%`, `%${kw}%`] : [];
    const rows = await this.db.query<any[]>(
      `SELECT b.*, IFNULL(s.stores, '') store_names
         FROM biz_scope b
         LEFT JOIN (SELECT ss.scope_id, GROUP_CONCAT(st.name ORDER BY st.id SEPARATOR '、') stores
                      FROM biz_scope_store ss JOIN store st ON st.id = ss.store_id
                     GROUP BY ss.scope_id) s ON s.scope_id = b.id
         ${where}
        ORDER BY b.id DESC`,
      args,
    );
    return rows.map((r) => {
      const rules = this.parseRules(r.rule_json);
      return {
        id: Number(r.id),
        name: r.name,
        memo: r.memo,
        status: Number(r.status),
        productCount: Number(r.product_count || 0),
        storeCount: Number(r.store_count || 0),
        storeNames: r.store_names || '',
        rules,
        updatedAt: r.updated_at,
      };
    });
  }

  async detail(id: number) {
    const row = await this.db.one<any>('SELECT * FROM biz_scope WHERE id = ?', [Number(id)]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '模板不存在');
    const storeIds = (await this.db.query<any[]>(
      'SELECT store_id FROM biz_scope_store WHERE scope_id = ? ORDER BY store_id', [Number(id)],
    )).map((r) => Number(r.store_id));
    return {
      id: Number(row.id),
      name: row.name,
      memo: row.memo,
      status: Number(row.status),
      productCount: Number(row.product_count || 0),
      storeIds,
      rules: this.parseRules(row.rule_json),
    };
  }

  async save(body: any) {
    const id = Number(body?.id || 0);
    const name = String(body?.name || '').trim();
    if (!name) throw new BizException(Code.PARAM_ERROR, '请填模板名称');
    if (name.length > 50) throw new BizException(Code.PARAM_ERROR, '模板名称最长 50 个字');
    const memo = String(body?.memo || '').slice(0, 200);
    const status = Number(body?.status) === 0 ? 0 : 1;
    const rules = this.normalizeRules(body?.rules);
    const storeIds = this.ids(body?.storeIds);
    // 模板挂哪些门店是报文给的：门店账号把模板挂到别店，别店的商品可售范围会被整片改掉，
    // 所以逐个过门店范围（总部账号全放行，挂多店是它的正常用法）。
    storeIds.forEach((n: number) => assertStoreAccess(n));

    const dup = await this.db.one<any>(
      'SELECT id FROM biz_scope WHERE name = ? AND id <> ? LIMIT 1', [name, id],
    );
    if (dup) throw new BizException(Code.PARAM_ERROR, `模板名称「${name}」已存在`);

    // 一个门店只能挂一个模板：先把冲突的门店挑出来，报清楚是谁占了
    if (storeIds.length) {
      const taken = await this.db.query<any[]>(
        `SELECT ss.store_id, st.name store_name, b.name scope_name
           FROM biz_scope_store ss
           JOIN biz_scope b ON b.id = ss.scope_id
           LEFT JOIN store st ON st.id = ss.store_id
          WHERE ss.store_id IN (?) AND ss.scope_id <> ?`,
        [storeIds, id || -1],
      );
      if (taken.length) {
        const t = taken[0];
        throw new BizException(
          Code.PARAM_ERROR,
          `门店「${t.store_name || t.store_id}」已经挂在「${t.scope_name}」上，请先从那边移除`,
        );
      }
    }

    let scopeId = id;
    await this.db.transaction(async (tx) => {
      if (scopeId) {
        await tx.execute(
          `UPDATE biz_scope SET name = ?, memo = ?, status = ?, rule_json = ?, updated_at = NOW() WHERE id = ?`,
          [name, memo, status, JSON.stringify(rules), scopeId],
        );
      } else {
        const r = await tx.execute(
          `INSERT INTO biz_scope (name, memo, status, rule_json, product_count, store_count, created_at, updated_at)
           VALUES (?,?,?,?,0,0,NOW(),NOW())`,
          [name, memo, status, JSON.stringify(rules)],
        );
        scopeId = Number((r as any).insertId);
      }
      await tx.execute('DELETE FROM biz_scope_store WHERE scope_id = ?', [scopeId]);
      for (const sid of storeIds) {
        await tx.execute(
          'INSERT INTO biz_scope_store (scope_id, store_id) VALUES (?,?)', [scopeId, sid],
        );
      }
      await tx.execute(
        'UPDATE biz_scope SET store_count = (SELECT COUNT(*) FROM biz_scope_store WHERE scope_id = ?) WHERE id = ?',
        [scopeId, scopeId],
      );
    });

    const rebuilt = await this.rebuild(scopeId);
    return { id: scopeId, productCount: rebuilt.count };
  }

  async remove(id: number) {
    const sid = Number(id) || 0;
    await this.db.transaction(async (tx) => {
      await tx.execute('DELETE FROM biz_scope_store WHERE scope_id = ?', [sid]);
      await tx.execute('DELETE FROM biz_scope_product WHERE scope_id = ?', [sid]);
      await tx.execute('DELETE FROM biz_scope_manual WHERE scope_id = ?', [sid]);
      await tx.execute('DELETE FROM biz_scope WHERE id = ?', [sid]);
    });
    return { ok: true };
  }

  /** 全部模板一起重算（大批量导入商品后用） */
  async rebuildAll() {
    const rows = await this.db.query<any[]>('SELECT id FROM biz_scope');
    let total = 0;
    for (const r of rows) {
      const x = await this.rebuild(Number(r.id));
      total += x.count;
    }
    return { scopes: rows.length, total };
  }

  // ==================== 商品档案页用 ====================
  /** 某个商品在各模板里的归属状态 */
  async ofProduct(productId: number) {
    const pid = Number(productId) || 0;
    const scopes = await this.db.query<any[]>(
      'SELECT id, name, status, product_count FROM biz_scope ORDER BY id',
    );
    const inRows = await this.db.query<any[]>(
      'SELECT scope_id, source FROM biz_scope_product WHERE product_id = ?', [pid],
    );
    const manRows = await this.db.query<any[]>(
      'SELECT scope_id, kind FROM biz_scope_manual WHERE product_id = ?', [pid],
    );
    const inMap = new Map<number, number>();
    inRows.forEach((r) => inMap.set(Number(r.scope_id), Number(r.source)));
    const manMap = new Map<number, number>();
    manRows.forEach((r) => manMap.set(Number(r.scope_id), Number(r.kind)));
    return scopes.map((s) => {
      const id = Number(s.id);
      const kind = manMap.get(id) || 0;
      return {
        id,
        name: s.name,
        status: Number(s.status),
        inScope: inMap.has(id),
        manual: kind, // 1 手工加入 2 手工排除 0 按规则
      };
    });
  }

  /** 商品档案里点「加入 / 排除 / 恢复按规则」 */
  async setProductScope(productId: number, scopeId: number, action: string) {
    const pid = Number(productId) || 0;
    const sid = Number(scopeId) || 0;
    if (!pid || !sid) throw new BizException(Code.PARAM_ERROR, '参数不全');
    const act = String(action || '').trim();
    if (act === 'auto') {
      await this.db.execute(
        'DELETE FROM biz_scope_manual WHERE scope_id = ? AND product_id = ?', [sid, pid],
      );
    } else if (act === 'include' || act === 'exclude') {
      await this.db.execute(
        `INSERT INTO biz_scope_manual (scope_id, product_id, kind, created_at) VALUES (?,?,?,NOW())
         ON DUPLICATE KEY UPDATE kind = VALUES(kind)`,
        [sid, pid, act === 'include' ? 1 : 2],
      );
    } else {
      throw new BizException(Code.PARAM_ERROR, '未知操作');
    }
    await this.refreshProduct(pid);
    const b = await this.db.one<any>('SELECT name FROM biz_scope WHERE id = ?', [sid]);
    return { ok: true, scopeName: b?.name || '' };
  }

  /** 下拉数据：类别树、品牌、供应商、门店 + 门店当前挂的模板 */
  async options() {
    const cats = await this.db.query<any[]>(
      `SELECT id, IFNULL(parent_id,0) pid, name FROM product_category
        WHERE is_deleted = 0 ORDER BY sort, id`,
    ).catch(() => [] as any[]);
    // 品牌表只有 status，没有 is_deleted（有 is_deleted 的是类别）；写成 is_deleted 会让整条
    // SQL 报「Unknown column」，又被下面的 .catch 吞成空数组，现象就是弹窗里
    // 「允许的品牌 / 禁卖的品牌」一个都不列。供应商同理（1.54.6 修）
    const brands = await this.db.query<any[]>(
      'SELECT id, name FROM brand WHERE status <> 0 ORDER BY id',
    ).catch(() => [] as any[]);
    const suppliers = await this.db.query<any[]>(
      'SELECT id, name FROM supplier WHERE status <> 0 ORDER BY id',
    ).catch(() => [] as any[]);
    const stores = await this.db.query<any[]>(
      `SELECT st.id, st.name, IFNULL(ss.scope_id, 0) scope_id
         FROM store st LEFT JOIN biz_scope_store ss ON ss.store_id = st.id
        WHERE st.is_deleted = 0 ORDER BY st.id`,
    ).catch(() => [] as any[]);

    // 类别拍平成「蔬菜 / 根茎类」这种可读路径，前端做树形多选
    const byId = new Map<number, any>();
    cats.forEach((c) => byId.set(Number(c.id), c));
    const withPath = cats.map((c) => {
      const parts: string[] = [];
      let cur = Number(c.id);
      for (let i = 0; i < 20 && cur > 0; i++) {
        const n = byId.get(cur);
        if (!n) break;
        parts.unshift(n.name);
        cur = Number(n.pid) || 0;
      }
      return { id: Number(c.id), pid: Number(c.pid) || 0, name: c.name, path: parts.join(' / ') };
    });

    return {
      categories: withPath,
      brands: brands.map((b) => ({ id: Number(b.id), name: b.name })),
      suppliers: suppliers.map((s) => ({ id: Number(s.id), name: s.name })),
      stores: stores.map((s) => ({ id: Number(s.id), name: s.name, scopeId: Number(s.scope_id) })),
    };
  }
}
