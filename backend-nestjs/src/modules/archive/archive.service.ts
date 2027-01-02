import { Injectable } from '@nestjs/common';
import { DbService } from '../../infra/db';
import { currentStoreId } from '../../common/context';
import { BizException, Code } from '../../common/result';
import { ProductRulesService } from '../../infra/product-rules';
import { CodeService } from '../../infra/code';

/** 商品档案基础资料：商品类别（三级树）、品牌、单位 */
@Injectable()
export class ArchiveService {
  constructor(private db: DbService, private rules: ProductRulesService, private codes: CodeService) {}

  // ---------------- 商品类别 ----------------

  private async categoryRows() {
    const storeId = currentStoreId();
    return this.db.query<any[]>(
      `SELECT c.id,c.code,c.name,c.parent_id,c.sort,c.status,c.is_deleted,c.batch_manage,
              (SELECT COUNT(*) FROM product p WHERE p.category_id=c.id AND p.is_deleted=0) product_count
       FROM product_category c
       WHERE c.is_deleted=0 AND (c.store_id=? OR c.store_id=0)
       ORDER BY c.sort,c.id`,
      [storeId],
    );
  }

  private levelOf(rows: any[], id: number): number {
    let level = 1;
    let cur = rows.find((r) => Number(r.id) === id);
    let guard = 0;
    while (cur && Number(cur.parent_id || 0) !== 0 && guard++ < 10) {
      level += 1;
      cur = rows.find((r) => Number(r.id) === Number(cur.parent_id));
    }
    return level;
  }

  private subtreeDepth(rows: any[], id: number, depth = 1): number {
    const children = rows.filter((r) => Number(r.parent_id || 0) === id);
    if (!children.length) return depth;
    return Math.max(...children.map((c) => this.subtreeDepth(rows, Number(c.id), depth + 1)));
  }

  /** 三级树形类别；keyword 匹配节点时保留其祖先链 */
  async categoryTree(keyword?: string) {
    const rows = await this.categoryRows();
    const byId = new Map<number, any>();
    rows.forEach((r) => {
      byId.set(Number(r.id), {
        id: Number(r.id), code: r.code ?? undefined, name: r.name, parentId: Number(r.parent_id || 0),
        sort: Number(r.sort || 0), level: this.levelOf(rows, Number(r.id)),
        productCount: Number(r.product_count || 0), children: [],
        // 1.46.0：品类是否按批管理（界面上勾选框回显）
        batchManage: Number(r.batch_manage ?? 0) === 1,
      });
    });
    const roots: any[] = [];
    rows.forEach((r) => {
      const node = byId.get(Number(r.id));
      const parent = byId.get(Number(r.parent_id || 0));
      if (parent) parent.children.push(node); else roots.push(node);
    });

    // 父级数量 = 自身直挂商品 + 所有子孙商品；否则一级/二级永远显示 0
    const rollup = (node: any): number => {
      node.productCount = Number(node.productCount || 0) + node.children.reduce((s: number, c: any) => s + rollup(c), 0);
      return node.productCount;
    };
    roots.forEach(rollup);

    if (keyword) {
      const kw = keyword.trim().toLowerCase();
      const keep = (node: any): boolean => {
        node.children = node.children.filter(keep);
        return String(node.name).toLowerCase().includes(kw) || node.children.length > 0;
      };
      return roots.filter(keep);
    }
    return roots;
  }

  /** 商品档案下拉用：扁平类别，名称带层级路径 */
  async categoryOptions() {
    const rows = await this.categoryRows();
    const pathOf = (id: number): string => {
      const chain: string[] = [];
      let cur = rows.find((r) => Number(r.id) === id);
      let guard = 0;
      while (cur && guard++ < 10) {
        chain.unshift(cur.name);
        cur = rows.find((r) => Number(r.id) === Number(cur.parent_id || 0));
      }
      return chain.join(' / ');
    };
    return rows.map((r) => ({
      id: Number(r.id), code: r.code ?? undefined, name: r.name, path: pathOf(Number(r.id)),
      parentId: Number(r.parent_id || 0), level: this.levelOf(rows, Number(r.id)),
    }));
  }

  /** 新增类别自动生成编码：C001、C002 ... */
  private async nextCategoryCode() {
    const rows = await this.db.query<any[]>("SELECT code FROM product_category WHERE code LIKE 'C%'");
    let max = 0;
    rows.forEach((r) => {
      const m = String(r.code || '').match(/^C(\d+)$/);
      if (m) max = Math.max(max, Number(m[1]));
    });
    return `C${String(max + 1).padStart(3, '0')}`;
  }

  async createCategory(body: any) {
    const name = String(body?.name ?? '').trim();
    if (!name) throw new BizException(Code.PARAM_ERROR, '类别名称不能为空');
    const parentId = Number(body?.parentId || 0);
    const rows = await this.categoryRows();
    const [maxLevel, allowDuplicateName] = await Promise.all([
      this.rules.get<number>('productCategoryMaxLevel'),
      this.rules.get<boolean>('productCategoryNameDuplicate'),
    ]);
    if (parentId) {
      if (!rows.some((r) => Number(r.id) === parentId)) throw new BizException(Code.PARAM_ERROR, '上级类别不存在');
      if (this.levelOf(rows, parentId) >= maxLevel) {
        throw new BizException(Code.PARAM_ERROR, `商品类别最多支持${maxLevel}级（可在商品设置中调整）`);
      }
    }
    if (!allowDuplicateName && rows.some((r) => Number(r.parent_id || 0) === parentId && r.name === name)) {
      throw new BizException(Code.PARAM_ERROR, '同级下已存在同名类别（可在商品设置中允许重复）');
    }
    // 类别编码：开了「初始化设置 → 类别编码自动生成」就按拼接式发号，否则沿用老的 C 序号
    const codeCfg = await this.codes.settings();
    const code = codeCfg.category.auto
      ? await this.codes.next('category', { categoryId: parentId, storeId: currentStoreId() })
      : await this.nextCategoryCode();
    const id = await this.db.insert('product_category', {
      store_id: currentStoreId(), code, name, parent_id: parentId,
      sort: Number(body?.sort ?? 0), status: 1,
      // 1.46.0：品类级「按批次管理」开关（全局口径为移动加权时，该品类下的商品跟着按批）
      batch_manage: body?.batchManage ? 1 : 0,
    });
    return { id };
  }

  async updateCategory(id: number, body: any) {
    const rows = await this.categoryRows();
    const target = rows.find((r) => Number(r.id) === id);
    if (!target) throw new BizException(Code.PARAM_ERROR, '类别不存在');
    const name = String(body?.name ?? '').trim();
    if (!name) throw new BizException(Code.PARAM_ERROR, '类别名称不能为空');
    const parentId = body?.parentId === undefined ? Number(target.parent_id || 0) : Number(body.parentId || 0);

    if (parentId) {
      if (parentId === id) throw new BizException(Code.PARAM_ERROR, '上级类别不能是自己');
      if (!rows.some((r) => Number(r.id) === parentId)) throw new BizException(Code.PARAM_ERROR, '上级类别不存在');
      // 禁止移动到自己的后代下，形成环
      let cur: any = rows.find((r) => Number(r.id) === parentId);
      let guard = 0;
      while (cur && guard++ < 10) {
        if (Number(cur.id) === id) throw new BizException(Code.PARAM_ERROR, '不能将类别移动到自己的下级');
        cur = rows.find((r) => Number(r.id) === Number(cur.parent_id || 0));
      }
      const parentLevel = this.levelOf(rows, parentId);
      const maxLevel = await this.rules.get<number>('productCategoryMaxLevel');
      if (parentLevel + this.subtreeDepth(rows, id) > maxLevel) {
        throw new BizException(Code.PARAM_ERROR, `调整后层级将超过${maxLevel}级（可在商品设置中调整）`);
      }
    }
    const allowDuplicateName = await this.rules.get<boolean>('productCategoryNameDuplicate');
    if (!allowDuplicateName && rows.some((r) => Number(r.id) !== id && Number(r.parent_id || 0) === parentId && r.name === name)) {
      throw new BizException(Code.PARAM_ERROR, '同级下已存在同名类别（可在商品设置中允许重复）');
    }
    await this.db.update('product_category', id, {
      name, parent_id: parentId, sort: Number(body?.sort ?? target.sort ?? 0),
      // 1.46.0：品类级批次开关，没提交该字段就沿用原值
      batch_manage: body?.batchManage === undefined ? Number(target.batch_manage ?? 0) : (body.batchManage ? 1 : 0),
    });
    return { id };
  }

  async deleteCategory(id: number) {
    const rows = await this.categoryRows();
    const target = rows.find((r) => Number(r.id) === id);
    if (!target) throw new BizException(Code.PARAM_ERROR, '类别不存在');
    if (rows.some((r) => Number(r.parent_id || 0) === id)) throw new BizException(Code.PARAM_ERROR, '请先删除下级类别');
    if (Number(target.product_count || 0) > 0) throw new BizException(Code.PARAM_ERROR, '该类别下已有商品，不能删除');
    await this.db.execute('UPDATE product_category SET is_deleted=1 WHERE id=?', [id]);
    return { id };
  }

  // ---------------- 商品品牌 ----------------

  /**
   * 品牌列表（带每个品牌在用的商品数）。
   *
   * 1.44.23（2026-12-30 用 20 万商品实测）：原写法是每个品牌挂一句相关子查询
   * `(SELECT COUNT(*) FROM product p WHERE p.brand_id=b.id AND p.is_deleted=0)`，
   * product 上没有以 brand_id 打头的索引，EXPLAIN 每次只用到 is_deleted（rows≈9.85 万），
   * 36 个品牌一串下来接口 12~13 秒。改成先把商品按品牌聚一次再 LEFT JOIN，
   * 配合声明式迁移补的 idx_product_del_brand，商品再多也只扫一遍。
   * 不用 GROUP BY b.* 是为了兼容 MariaDB：那边不认「按主键分组就依赖其余列」的推断，
   * 一旦客户开了 ONLY_FULL_GROUP_BY 会直接报错。
   */
  async listBrands(keyword?: string) {
    const params: any[] = [];
    const where = keyword ? ' WHERE (b.name LIKE ? OR b.code LIKE ?)' : '';
    if (keyword) params.push(`%${keyword}%`, `%${keyword}%`);
    const rows = await this.db.query<any[]>(
      `SELECT b.id,b.name,b.code,b.status, COALESCE(pc.n, 0) product_count
       FROM brand b
       LEFT JOIN (SELECT brand_id, COUNT(*) n FROM product WHERE is_deleted=0 GROUP BY brand_id) pc
              ON pc.brand_id = b.id${where}
       ORDER BY b.id`, params);
    return rows.map((r) => ({
      id: Number(r.id), name: r.name, code: r.code, status: Number(r.status),
      productCount: Number(r.product_count || 0),
    }));
  }

  /** 新增品牌自动生成编码：BR001、BR002 ... */
  private async nextBrandCode() {
    const rows = await this.db.query<any[]>("SELECT code FROM brand WHERE code LIKE 'BR%'");
    let max = 0;
    rows.forEach((r) => {
      const m = String(r.code || '').match(/^BR(\d+)$/);
      if (m) max = Math.max(max, Number(m[1]));
    });
    return `BR${String(max + 1).padStart(3, '0')}`;
  }

  async createBrand(body: any) {
    const name = String(body?.name ?? '').trim();
    if (!name) throw new BizException(Code.PARAM_ERROR, '品牌名称不能为空');
    if (await this.db.one<any>('SELECT id FROM brand WHERE name=?', [name])) {
      throw new BizException(Code.PARAM_ERROR, '品牌名称已存在');
    }
    const code = await this.nextBrandCode();
    const id = await this.db.insert('brand', { name, code, status: 1 });
    // 注意：不能返回名为 code 的字段，会被统一响应拦截器当成业务码原样放行
    return { id, brandCode: code };
  }

  async updateBrand(id: number, body: any) {
    const name = String(body?.name ?? '').trim();
    if (!name) throw new BizException(Code.PARAM_ERROR, '品牌名称不能为空');
    if (await this.db.one<any>('SELECT id FROM brand WHERE name=? AND id<>?', [name, id])) {
      throw new BizException(Code.PARAM_ERROR, '品牌名称已存在');
    }
    await this.db.update('brand', id, { name });
    return { id };
  }

  async deleteBrand(id: number) {
    const used = await this.db.one<any>('SELECT COUNT(*) c FROM product WHERE brand_id=? AND is_deleted=0', [id]);
    if (Number(used?.c || 0) > 0) throw new BizException(Code.PARAM_ERROR, '该品牌已被商品使用，不能删除');
    await this.db.execute('DELETE FROM brand WHERE id=?', [id]);
    return { id };
  }

  // ---------------- 商品单位 ----------------

  async listUnits(keyword?: string) {
    const params: any[] = [];
    const where = keyword ? ' WHERE name LIKE ?' : '';
    if (keyword) params.push(`%${keyword}%`);
    const rows = await this.db.query<any[]>(`SELECT id,name FROM product_unit${where} ORDER BY id`, params);
    return rows.map((r) => ({ id: Number(r.id), name: r.name }));
  }

  async createUnit(body: any) {
    const name = String(body?.name ?? '').trim();
    if (!name) throw new BizException(Code.PARAM_ERROR, '单位名称不能为空');
    if (await this.db.one<any>('SELECT id FROM product_unit WHERE name=?', [name])) {
      throw new BizException(Code.PARAM_ERROR, '单位名称已存在');
    }
    const id = await this.db.insert('product_unit', { name });
    return { id };
  }

  async updateUnit(id: number, body: any) {
    const name = String(body?.name ?? '').trim();
    if (!name) throw new BizException(Code.PARAM_ERROR, '单位名称不能为空');
    if (await this.db.one<any>('SELECT id FROM product_unit WHERE name=? AND id<>?', [name, id])) {
      throw new BizException(Code.PARAM_ERROR, '单位名称已存在');
    }
    await this.db.update('product_unit', id, { name });
    return { id };
  }

  async deleteUnit(id: number) {
    const used = await this.db.one<any>('SELECT COUNT(*) c FROM product WHERE unit_id=? AND is_deleted=0', [id]);
    if (Number(used?.c || 0) > 0) throw new BizException(Code.PARAM_ERROR, '该单位已被商品使用，不能删除');
    await this.db.execute('DELETE FROM product_unit WHERE id=?', [id]);
    return { id };
  }
}
