import { Injectable } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { DbService } from '../../infra/db';
import { currentStoreId, requirePerm } from '../../common/context';
import { BizException, Code } from '../../common/result';
import { parseCsv, toCsv, normHeader } from './csv.util';
import { DATA_IO_TYPES, FieldDef, RefKind, TypeDef, enumLabel, findType } from './data-io.defs';
import { CodeService } from '../../infra/code';

type Dict = Map<string, number>; // 名称/编码（小写）→ id

function fOf(t: TypeDef, key: string): FieldDef {
  return t.fields.find((f) => f.key === key) || { key, title: key };
}

export interface RowError { row: number; column: string; message: string }

interface ParsedRow {
  row: number;
  values: Record<string, any>;
  label: string;
}

/**
 * 数据导入导出：按类型给模板 → 导出 → 预检查（check）→ 正式导入。
 * 覆盖档案类数据：商品/分类/单位/品牌、供应商、仓库、门店、会员与等级、批发客户与等级、用户。
 * 注意：导入一律「先 check 再 import」，check 返回的行级错误原样给前端，导入阶段遇到同一批
 *      重复只能靠业务唯一键兜（不做整批回滚，失败行单独报，避免已成功的行白导一遍）。
 */
@Injectable()
export class DataIoService {
  constructor(private db: DbService, private codes: CodeService) {}

  // ---------------- 元信息 / 模板 ----------------

  /** 给前端渲染「填表说明」用 */
  listTypes() {
    return DATA_IO_TYPES.map((t) => ({
      key: t.key, name: t.name, unique: t.unique,
      fields: t.fields.map((f) => ({
        title: f.title, required: !!f.required, type: f.type || 'text',
        sample: f.sample || '', note: f.note || '',
        options: f.enumMap ? Object.keys(f.enumMap) : null,
      })),
    }));
  }

  template(key: string) {
    const t = findType(key);
    requirePerm(t.perm);
    return {
      filename: `${t.name}-导入模板.csv`,
      content: toCsv([t.fields.map((f) => f.title + (f.required ? '*' : ''))]),
    };
  }

  // ---------------- 导出 ----------------

  async exportData(key: string, query: Record<string, any>) {
    const t = findType(key);
    requirePerm(t.perm);
    const rows = await this.exportRows(t, query || {});
    return {
      filename: `${t.name}-${this.stamp()}.csv`,
      content: toCsv([t.fields.map((f) => f.title), ...rows]),
      count: rows.length,
    };
  }

  private stamp(): string {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}`;
  }

  private async exportRows(t: TypeDef, q: Record<string, any>): Promise<any[][]> {
    const storeId = currentStoreId();
    const kw = String(q.keyword || '').trim();

    if (t.key === 'products') {
      const where = ["p.is_deleted=0", "(p.store_id=? OR p.store_id=0)"];
      const params: any[] = [storeId];
      if (kw) { where.push('(p.name LIKE ? OR p.barcode LIKE ? OR p.sku LIKE ?)'); params.push(`%${kw}%`, `%${kw}%`, `%${kw}%`); }
      if (q.categoryId) { where.push('p.category_id=?'); params.push(Number(q.categoryId)); }
      if (q.brandId) { where.push('p.brand_id=?'); params.push(Number(q.brandId)); }
      if (q.supplierId) { where.push('p.supplier_id=?'); params.push(Number(q.supplierId)); }
      const list = await this.db.query<any[]>(
        `SELECT p.*, c.name category_name, b.name brand_name, s.name supplier_name, u.name unit_name
           FROM product p
           LEFT JOIN product_category c ON c.id=p.category_id
           LEFT JOIN brand b ON b.id=p.brand_id
           LEFT JOIN supplier s ON s.id=p.supplier_id
           LEFT JOIN product_unit u ON u.id=p.unit_id
          WHERE ${where.join(' AND ')} ORDER BY p.id`,
        params,
      );
      return list.map((r) => [
        r.sku, r.barcode, r.name, r.spec, r.category_name, r.brand_name, r.supplier_name, r.unit_name,
        this.numOut(r.sale_price), this.numOut(r.member_price), this.numOut(r.cost_price),
        this.numOut(r.purchase_factor ?? 1), this.numOut(r.delivery_factor ?? 1), this.numOut(r.wholesale_factor ?? 1), r.shelf_life_days ?? '',
        r.is_weigh ? '是' : '否', enumLabel(fOf(t, 'status'), r.status), r.mnemonic, r.remark1,
      ]);
    }

    if (t.key === 'categories') {
      const list = await this.db.query<any[]>(
        `SELECT c.*, p.name parent_name FROM product_category c
           LEFT JOIN product_category p ON p.id=c.parent_id
          WHERE c.is_deleted=0 AND (c.store_id=? OR c.store_id=0)
          ORDER BY c.sort, c.id`, [storeId],
      );
      return list.map((r) => [r.code, r.name, r.parent_name, r.sort, enumLabel(fOf(t, 'status'), r.status)]);
    }

    if (t.key === 'brands') {
      const list = await this.db.query<any[]>('SELECT * FROM brand ORDER BY id');
      return list.map((r) => [r.code, r.name, enumLabel(fOf(t, 'status'), r.status)]);
    }

    if (t.key === 'units') {
      const list = await this.db.query<any[]>('SELECT * FROM product_unit ORDER BY id');
      return list.map((r) => [r.name]);
    }

    if (t.key === 'suppliers') {
      const where = ['(store_id=? OR store_id=0)'];
      const params: any[] = [storeId];
      if (kw) { where.push('(name LIKE ? OR code LIKE ?)'); params.push(`%${kw}%`, `%${kw}%`); }
      const list = await this.db.query<any[]>(
        `SELECT * FROM supplier WHERE ${where.join(' AND ')} ORDER BY id`, params,
      );
      return list.map((r) => [
        r.code, r.name, enumLabel(fOf(t, 'supplierType'), r.supplier_type), r.contact, r.phone,
        enumLabel(fOf(t, 'settlementType'), r.settlement_type), r.address, r.mnemonic, enumLabel(fOf(t, 'status'), r.status),
      ]);
    }

    if (t.key === 'members') {
      const where = ['m.is_deleted=0', '(m.store_id=? OR m.store_id=0)'];
      const params: any[] = [storeId];
      if (kw) { where.push('(m.name LIKE ? OR m.phone LIKE ?)'); params.push(`%${kw}%`, `%${kw}%`); }
      const list = await this.db.query<any[]>(
        `SELECT m.*, l.name level_name FROM member m LEFT JOIN member_level l ON l.id=m.level_id
          WHERE ${where.join(' AND ')} ORDER BY m.id`, params,
      );
      return list.map((r) => [
        r.member_no, r.name, r.phone, enumLabel(fOf(t, 'gender'), r.gender),
        r.birthday ? this.dateOut(r.birthday) : '', r.card_no, r.level_name, enumLabel(fOf(t, 'status'), r.status),
      ]);
    }

    if (t.key === 'wholesale') {
      const where = ['w.is_deleted=0', '(w.store_id=? OR w.store_id=0)'];
      const params: any[] = [storeId];
      if (kw) { where.push('(w.name LIKE ? OR w.code LIKE ? OR w.phone LIKE ?)'); params.push(`%${kw}%`, `%${kw}%`, `%${kw}%`); }
      const list = await this.db.query<any[]>(
        `SELECT w.*, l.name level_name2 FROM wholesale_customer w LEFT JOIN wholesale_level l ON l.id=w.level_id
          WHERE ${where.join(' AND ')} ORDER BY w.id`, params,
      );
      return list.map((r) => [
        r.code, r.name, r.level_name2 || r.level, r.area, r.contact, r.phone, r.address, r.remark,
        enumLabel(fOf(t, 'status'), r.status),
      ]);
    }

    if (t.key === 'warehouses') {
      const where = ['w.is_deleted=0'];
      const params: any[] = [];
      if (kw) { where.push('(w.name LIKE ? OR w.code LIKE ?)'); params.push(`%${kw}%`, `%${kw}%`); }
      const list = await this.db.query<any[]>(
        `SELECT w.*, s.name store_name FROM warehouse w LEFT JOIN store s ON s.id=w.store_id
          WHERE ${where.join(' AND ')} ORDER BY w.id`, params,
      );
      return list.map((r) => [
        r.code, r.name, r.store_name, r.category, this.numOut(r.area), r.manager, r.phone, r.address,
        r.is_default ? '是' : '否', enumLabel(fOf(t, 'status'), r.status),
      ]);
    }

    if (t.key === 'stores') {
      const where = ['s.is_deleted=0'];
      const params: any[] = [];
      if (kw) { where.push('(s.name LIKE ? OR s.code LIKE ?)'); params.push(`%${kw}%`, `%${kw}%`); }
      const list = await this.db.query<any[]>(
        `SELECT * FROM store s WHERE ${where.join(' AND ')} ORDER BY s.code`, params,
      );
      return list.map((r) => [
        r.code, r.name, r.region, r.category, r.property, r.phone, r.address, r.supervisor, r.mnemonic,
        enumLabel(fOf(t, 'status'), r.status),
      ]);
    }

    // users
    const where = ['u.is_deleted=0'];
    const params: any[] = [];
    if (kw) { where.push('(u.username LIKE ? OR u.real_name LIKE ?)'); params.push(`%${kw}%`, `%${kw}%`); }
    const list = await this.db.query<any[]>(
      `SELECT u.*, s.name store_name FROM sys_user u LEFT JOIN store s ON s.id=u.store_id
        WHERE ${where.join(' AND ')} ORDER BY u.id`, params,
    );
    return list.map((r) => [
      r.username, r.real_name, '', r.phone, r.store_name,
      enumLabel(fOf(t, 'userType'), r.user_type), enumLabel(fOf(t, 'status'), r.status),
    ]);
  }

  // ---------------- 校验 / 导入 ----------------

  async check(key: string, content: string) {
    const t = findType(key);
    requirePerm(t.perm);
    const { rows, errors, dataRows } = await this.parse(t, content);
    return {
      type: t.key, typeName: t.name,
      total: dataRows,
      validCount: rows.length,
      errorCount: errors.length,
      errorRows: new Set(errors.map((e) => e.row)).size,
      errors: errors.slice(0, 100),
      preview: rows.slice(0, 8).map((r) => ({ row: r.row, label: r.label })),
    };
  }

  async importData(key: string, content: string) {
    const t = findType(key);
    requirePerm(t.perm);
    const { rows, errors } = await this.parse(t, content);
    if (!rows.length) {
      throw new BizException(Code.PARAM_ERROR, errors.length ? '没有可导入的有效数据，请先修正错误' : '文件里没有数据行');
    }

    let created = 0, updated = 0;
    const fail: RowError[] = [];
    for (const r of rows) {
      try {
        const isUpdate = await this.saveRow(t, r.values);
        if (isUpdate) updated += 1; else created += 1;
      } catch (e: any) {
        fail.push({ row: r.row, column: '', message: e?.message || '保存失败' });
      }
    }
    return {
      type: t.key, typeName: t.name,
      created, updated, failed: fail.length,
      skipInvalid: new Set(errors.map((e) => e.row)).size,
      errors: [...errors, ...fail].slice(0, 100),
      totalErrors: errors.length + fail.length,
    };
  }

  /** 解析 + 逐行校验；返回可导入行与错误清单 */
  private async parse(t: TypeDef, content: string) {
    const grid = parseCsv(content);
    if (!grid.length) throw new BizException(Code.PARAM_ERROR, '文件内容为空');
    if (grid.length < 2) throw new BizException(Code.PARAM_ERROR, '只有表头，没有数据行');

    const header = grid[0].map((h) => normHeader(h));
    const idx: Record<string, number> = {};
    t.fields.forEach((f) => {
      const i = header.findIndex((h) => h === normHeader(f.title));
      if (i >= 0) idx[f.key] = i;
    });
    // 必填列必须在表头里出现，否则整份文件无法导入
    const missing = t.fields.filter((f) => f.required && idx[f.key] == null).map((f) => f.title);
    if (missing.length) {
      throw new BizException(Code.PARAM_ERROR, `表头缺少必填列：${missing.join('、')}，请用下载的模板填写`);
    }

    const dicts = await this.loadDicts(t);
    const errors: RowError[] = [];
    const rows: ParsedRow[] = [];
    const seen = new Map<string, number>(); // 文件内重复检测
    let dataRows = 0;

    for (let r = 1; r < grid.length; r += 1) {
      const line = grid[r];
      const rowNo = r + 1;
      if (!line || line.every((c) => String(c).trim() === '')) continue;
      dataRows += 1;
      const values: Record<string, any> = {};
      let bad = false;
      for (const f of t.fields) {
        const raw = idx[f.key] == null ? '' : String(line[idx[f.key]] ?? '').trim();
        const res = this.parseField(f, raw, dicts);
        if (res.error) { errors.push({ row: rowNo, column: f.title, message: res.error }); bad = true; }
        else values[f.key] = res.value;
      }
      if (bad) continue;

      // 门店编码规则：总部固定 000，门店 001~999（纯数字，不用字母）
      if (t.key === 'stores' && values.code != null && !/^\d{3}$/.test(String(values.code))) {
        errors.push({ row: rowNo, column: '门店编码', message: '必须是 3 位数字，总部固定 000，门店 001~999' });
        continue;
      }

      // 文件内重复
      const uk = t.unique.map((k) => String(values[k] ?? '')).join('|');
      if (t.unique.length && uk.replace(/\|/g, '')) {
        const prev = seen.get(uk);
        if (prev) {
          errors.push({ row: rowNo, column: t.fields.find((f) => f.key === t.unique[0])?.title || '', message: `与第 ${prev} 行重复` });
          continue;
        }
        seen.set(uk, rowNo);
      }
      rows.push({ row: rowNo, values, label: this.label(t, values) });
    }
    return { rows, errors, dataRows };
  }

  private label(t: TypeDef, v: Record<string, any>): string {
    if (t.key === 'products') return `${v.name}（${v.barcode}）`;
    if (t.key === 'users') return `${v.realName}（${v.username}）`;
    if (t.key === 'categories') return v.parentName ? `${v.parentName} / ${v.name}` : v.name;
    return v.name || v.code || '';
  }

  private parseField(f: FieldDef, raw: string, dicts: Record<RefKind, Dict>): { value?: any; error?: string } {
    if (!raw) {
      if (f.required) return { error: '不能为空' };
      if (f.type === 'enum' && f.enumMap) return { value: this.defaultStatus(f) };
      return { value: null };
    }
    if (f.max && raw.length > f.max) return { error: `长度超过 ${f.max} 个字符` };

    switch (f.type) {
      case 'int':
      case 'num': {
        const s = raw.replace(/[¥￥,\s]/g, '');
        const n = Number(s);
        if (!Number.isFinite(n)) return { error: `「${raw}」不是有效数字` };
        if (n < 0) return { error: '不能为负数' };
        if (f.type === 'int' && !Number.isInteger(n)) return { error: '必须是整数' };
        return { value: n };
      }
      case 'date': {
        const m = raw.match(/^(\d{4})[-/年.]?(\d{1,2})[-/月.]?(\d{1,2})/);
        if (!m) return { error: `日期格式应为 1990-05-20，收到「${raw}」` };
        const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
        if (mo < 1 || mo > 12 || d < 1 || d > 31) return { error: `日期不合法「${raw}」` };
        const p = (n: number) => String(n).padStart(2, '0');
        return { value: `${y}-${p(mo)}-${p(d)}` };
      }
      case 'bool': {
        const yes = ['是', '1', 'y', 'yes', 'true', '有'];
        const no = ['否', '0', 'n', 'no', 'false', '无'];
        const s = raw.toLowerCase();
        if (yes.includes(s)) return { value: 1 };
        if (no.includes(s)) return { value: 0 };
        return { error: `请填「是」或「否」，收到「${raw}」` };
      }
      case 'enum': {
        const map = f.enumMap || {};
        if (map[raw] != null) return { value: map[raw] };
        // 允许直接填数字/代码
        const hit = Object.entries(map).find(([, v]) => String(v) === raw);
        if (hit) return { value: hit[1] };
        return { error: `只能是：${Object.keys(map).join(' / ')}` };
      }
      default: {
        if (f.ref) {
          const key = raw.toLowerCase();
          const id = dicts[f.ref]?.get(key);
          if (id == null) {
            return { error: `找不到${this.refName(f.ref)}「${raw}」，请先在对应档案里建好` };
          }
          return { value: { id, raw } };
        }
        return { value: raw };
      }
    }
  }

  private defaultStatus(f: FieldDef): any {
    const map = f.enumMap || {};
    if (map['启用'] != null) return map['启用'];
    if (map['正常'] != null) return map['正常'];
    return Object.values(map)[0];
  }

  private refName(k: RefKind): string {
    return { category: '类别', brand: '品牌', supplier: '供应商', unit: '单位', memberLevel: '会员等级', wholesaleLevel: '批发等级', store: '门店' }[k];
  }

  /** 引用字典：名称与编码都塞进同一个 map（小写），便于两种写法都能匹配 */
  private async loadDicts(t: TypeDef): Promise<Record<RefKind, Dict>> {
    const need = new Set<RefKind>();
    t.fields.forEach((f) => { if (f.ref) need.add(f.ref); });
    const storeId = currentStoreId();
    const out: any = {};

    if (need.has('category')) {
      const list = await this.db.query<any[]>(
        'SELECT id,code,name FROM product_category WHERE is_deleted=0 AND (store_id=? OR store_id=0)', [storeId],
      );
      out.category = this.toDict(list);
    }
    if (need.has('brand')) {
      out.brand = this.toDict(await this.db.query<any[]>('SELECT id,code,name FROM brand'));
    }
    if (need.has('supplier')) {
      out.supplier = this.toDict(await this.db.query<any[]>(
        'SELECT id,code,name FROM supplier WHERE (store_id=? OR store_id=0)', [storeId],
      ));
    }
    if (need.has('unit')) {
      out.unit = this.toDict(await this.db.query<any[]>('SELECT id,name FROM product_unit'));
    }
    if (need.has('memberLevel')) {
      out.memberLevel = this.toDict(await this.db.query<any[]>('SELECT id,name FROM member_level'));
    }
    if (need.has('wholesaleLevel')) {
      out.wholesaleLevel = this.toDict(await this.db.query<any[]>('SELECT id,name FROM wholesale_level'));
    }
    if (need.has('store')) {
      out.store = this.toDict(await this.db.query<any[]>('SELECT id,code,name FROM store WHERE is_deleted=0'));
    }
    return out;
  }

  private toDict(list: any[]): Dict {
    const m: Dict = new Map();
    for (const r of list) {
      if (r.name) m.set(String(r.name).trim().toLowerCase(), Number(r.id));
      if (r.code) m.set(String(r.code).trim().toLowerCase(), Number(r.id));
    }
    return m;
  }

  // ---------------- 落库 ----------------

  /** 返回 true 表示更新，false 表示新增 */
  private async saveRow(t: TypeDef, v: Record<string, any>): Promise<boolean> {
    const storeId = currentStoreId();
    switch (t.key) {
      case 'products': return this.saveProduct(v, storeId);
      case 'categories': return this.saveCategory(v, storeId);
      case 'brands': return this.saveBrand(v);
      case 'units': return this.saveUnit(v);
      case 'suppliers': return this.saveSupplier(v, storeId);
      case 'members': return this.saveMember(v, storeId);
      case 'wholesale': return this.saveWholesale(v, storeId);
      case 'warehouses': return this.saveWarehouse(v, storeId);
      case 'stores': return this.saveStore(v);
      default: return this.saveUser(v);
    }
  }

  private async saveProduct(v: any, storeId: number): Promise<boolean> {
    const exist = await this.db.one<any>(
      'SELECT id FROM product WHERE barcode=? AND is_deleted=0 LIMIT 1', [v.barcode],
    );
    const data: Record<string, any> = {
      name: v.name,
      spec: v.spec || null,
      category_id: v.categoryName?.id ?? null,
      brand_id: v.brandName?.id ?? null,
      supplier_id: v.supplierName?.id ?? null,
      unit_id: v.unitName?.id ?? null,
      sale_price: v.salePrice ?? 0,
      member_price: v.memberPrice ?? null,
      cost_price: v.costPrice ?? 0,
      purchase_factor: v.purchaseFactor ?? 1,
      delivery_factor: v.deliveryFactor ?? 1,
      wholesale_factor: v.wholesaleFactor ?? 1,
      shelf_life_days: v.shelfLifeDays ?? null,
      is_weigh: v.isWeigh ?? 0,
      status: v.status ?? 2,
      mnemonic: v.mnemonic || null,
      remark1: v.remark || null,
    };
    if (exist) {
      await this.db.execute(
        `UPDATE product SET ${Object.keys(data).map((k) => `${k}=?`).join(', ')}, updated_at=NOW() WHERE id=?`,
        [...Object.values(data), exist.id],
      );
      return true;
    }
    if (!data.unit_id) {
      const unit = await this.db.one<any>("SELECT id FROM product_unit WHERE name='个' LIMIT 1");
      if (unit) data.unit_id = unit.id;
    }
    await this.db.insert('product', {
      store_id: storeId,
      sku: v.sku || (await this.genSku()),
      barcode: v.barcode,
      ...data,
      is_deleted: 0,
    });
    return false;
  }

  private async genSku(): Promise<string> {
    for (let i = 0; i < 20; i += 1) {
      const sku = 'SK' + String(Date.now()).slice(-8) + String(Math.floor(Math.random() * 100)).padStart(2, '0');
      const dup = await this.db.one<any>('SELECT id FROM product WHERE sku=? LIMIT 1', [sku]);
      if (!dup) return sku;
    }
    return 'SK' + Date.now();
  }

  private async saveCategory(v: any, storeId: number): Promise<boolean> {
    const parentId = v.parentName?.id ?? 0;
    const exist = await this.db.one<any>(
      'SELECT id FROM product_category WHERE name=? AND parent_id=? AND is_deleted=0 AND (store_id=? OR store_id=0) LIMIT 1',
      [v.name, parentId, storeId],
    );
    const data: Record<string, any> = {
      code: v.code || null, name: v.name, parent_id: parentId, sort: v.sort ?? 0, status: v.status ?? 1,
    };
    if (exist) {
      await this.db.execute(
        `UPDATE product_category SET ${Object.keys(data).map((k) => `${k}=?`).join(', ')}, updated_at=NOW() WHERE id=?`,
        [...Object.values(data), exist.id],
      );
      return true;
    }
    // 导入时编码留空：按初始化设置的类别建码规则补号
    if (!data.code) {
      const cfg = await this.codes.settings();
      if (cfg.category.auto) data.code = await this.codes.next('category', { categoryId: parentId, storeId });
    }
    await this.db.insert('product_category', { store_id: storeId, ...data, is_deleted: 0 });
    return false;
  }

  private async saveBrand(v: any): Promise<boolean> {
    const exist = await this.db.one<any>('SELECT id FROM brand WHERE name=? LIMIT 1', [v.name]);
    const data = { code: v.code || null, name: v.name, status: v.status ?? 1 };
    if (exist) {
      await this.db.execute('UPDATE brand SET code=?, status=? WHERE id=?', [data.code, data.status, exist.id]);
      return true;
    }
    await this.db.insert('brand', data);
    return false;
  }

  private async saveUnit(v: any): Promise<boolean> {
    const exist = await this.db.one<any>('SELECT id FROM product_unit WHERE name=? LIMIT 1', [v.name]);
    if (exist) return true;
    await this.db.insert('product_unit', { name: v.name });
    return false;
  }

  private async saveSupplier(v: any, storeId: number): Promise<boolean> {
    const exist = await this.db.one<any>(
      'SELECT id FROM supplier WHERE name=? AND (store_id=? OR store_id=0) LIMIT 1', [v.name, storeId],
    );
    const data: Record<string, any> = {
      code: v.code || null, name: v.name, supplier_type: v.supplierType ?? 1,
      contact: v.contact || null, phone: v.phone || null, address: v.address || null,
      settlement_type: v.settlementType ?? 1, mnemonic: v.mnemonic || null, status: v.status ?? 1,
    };
    if (exist) {
      await this.db.execute(
        `UPDATE supplier SET ${Object.keys(data).map((k) => `${k}=?`).join(', ')} WHERE id=?`,
        [...Object.values(data), exist.id],
      );
      return true;
    }
    if (!data.code) {
      const cfg = await this.codes.settings();
      if (cfg.supplier.auto) data.code = await this.codes.next('supplier', { storeId });
    }
    await this.db.insert('supplier', { store_id: storeId, ...data });
    return false;
  }

  private async saveMember(v: any, storeId: number): Promise<boolean> {
    const exist = await this.db.one<any>('SELECT id FROM member WHERE phone=? AND is_deleted=0 LIMIT 1', [v.phone]);
    const data: Record<string, any> = {
      name: v.name, phone: v.phone, gender: v.gender ?? 0,
      birthday: v.birthday || null, card_no: v.cardNo || null,
      level_id: v.levelName?.id ?? null, status: v.status ?? 1,
    };
    if (exist) {
      await this.db.execute(
        `UPDATE member SET ${Object.keys(data).map((k) => `${k}=?`).join(', ')}, updated_at=NOW() WHERE id=?`,
        [...Object.values(data), exist.id],
      );
      return true;
    }
    await this.db.insert('member', {
      store_id: storeId,
      member_no: v.memberNo || `M${Date.now()}${Math.floor(Math.random() * 1000).toString().padStart(3, '0')}`,
      ...data,
      register_source: '批量导入',
      // 余额/积分只能由充值、消费流水产生
      balance: 0, points: 0, total_consumption: 0, is_deleted: 0,
    });
    return false;
  }

  private async saveWholesale(v: any, storeId: number): Promise<boolean> {
    const exist = await this.db.one<any>(
      'SELECT id FROM wholesale_customer WHERE code=? AND is_deleted=0 LIMIT 1', [v.code],
    );
    const data: Record<string, any> = {
      name: v.name, code: v.code,
      level: v.levelName?.raw || null, level_id: v.levelName?.id ?? null,
      area: v.area || null, contact: v.contact || null, phone: v.phone || null,
      address: v.address || null, remark: v.remark || null, status: v.status ?? 1,
    };
    if (exist) {
      await this.db.execute(
        `UPDATE wholesale_customer SET ${Object.keys(data).map((k) => `${k}=?`).join(', ')} WHERE id=?`,
        [...Object.values(data), exist.id],
      );
      return true;
    }
    if (!data.code) {
      const cfg = await this.codes.settings();
      if (cfg.customer.auto) data.code = await this.codes.next('customer', { area: String(v.area || ''), storeId });
    }
    await this.db.insert('wholesale_customer', { store_id: storeId, ...data, balance: 0, is_deleted: 0 });
    return false;
  }

  private async saveWarehouse(v: any, storeId: number): Promise<boolean> {
    const exist = await this.db.one<any>('SELECT id FROM warehouse WHERE code=? AND is_deleted=0 LIMIT 1', [v.code]);
    const targetStore = v.storeName?.id ?? storeId;
    const store = await this.db.one<any>('SELECT id,code FROM store WHERE id=?', [targetStore]);
    const data: Record<string, any> = {
      store_id: targetStore, name: v.name, code: v.code,
      // 总部（编码 000）建的是中心仓，门店建的是门店仓
      type: String(store?.code) === '000' ? 1 : 2,
      category: v.category || '常温仓', area: v.area ?? null, manager: v.manager || null,
      phone: v.phone || null, address: v.address || null, is_default: v.isDefault ?? 0, status: v.status ?? 1,
    };
    if (exist) {
      await this.db.execute(
        `UPDATE warehouse SET ${Object.keys(data).map((k) => `${k}=?`).join(', ')} WHERE id=?`,
        [...Object.values(data), exist.id],
      );
      return true;
    }
    await this.db.insert('warehouse', { ...data, is_deleted: 0 });
    return false;
  }

  /** 门店档案：编码 000 = 总部，001~999 = 门店；有销售记录只允许停用，导入不会删除 */
  private async saveStore(v: any): Promise<boolean> {
    const code = String(v.code || '').trim();
    const exist = await this.db.one<any>('SELECT id FROM store WHERE code=? LIMIT 1', [code]);
    const isHq = code === '000';
    const hq = isHq ? null : await this.db.one<any>(
      "SELECT id FROM store WHERE code='000' AND is_deleted=0 LIMIT 1",
    );
    const base = await this.db.one<any>('SELECT company_id FROM store LIMIT 1');
    const data: Record<string, any> = {
      code, name: v.name,
      type: isHq ? 1 : 2,
      parent_id: isHq ? null : (hq?.id ?? null),
      region: v.region || null, category: v.category || null, property: v.property || null,
      phone: v.phone || null, address: v.address || null, supervisor: v.supervisor || null,
      mnemonic: v.mnemonic || null, status: v.status ?? 1,
    };
    if (exist) {
      await this.db.execute(
        `UPDATE store SET ${Object.keys(data).map((k) => `${k}=?`).join(', ')} WHERE id=?`,
        [...Object.values(data), exist.id],
      );
      return true;
    }
    await this.db.insert('store', {
      ...data, company_id: base?.company_id ?? 1, use_flag: 1, is_deleted: 0,
    });
    return false;
  }

  private async saveUser(v: any): Promise<boolean> {
    const exist = await this.db.one<any>('SELECT id FROM sys_user WHERE username=? LIMIT 1', [v.username]);
    const storeId = v.storeName?.id ?? null;
    if (exist) {
      // 更新资料不改密码，避免导入把在用账号的密码覆盖掉
      await this.db.execute(
        'UPDATE sys_user SET real_name=?, phone=?, store_id=?, user_type=?, status=?, updated_at=NOW() WHERE id=?',
        [v.realName, v.phone || null, storeId, v.userType ?? 2, v.status ?? 1, exist.id],
      );
      return true;
    }
    const pwd = String(v.password || '123456');
    await this.db.insert('sys_user', {
      username: v.username,
      password: pwd.startsWith('$2') ? pwd : bcrypt.hashSync(pwd, 10),
      real_name: v.realName,
      phone: v.phone || null,
      store_id: storeId,
      user_type: v.userType ?? 2,
      status: v.status ?? 1,
      is_deleted: 0,
    });
    return false;
  }

  // ---------------- 小工具 ----------------

  private numOut(v: any): string {
    if (v == null || v === '') return '';
    const n = Number(v);
    if (!Number.isFinite(n)) return String(v);
    return Number.isInteger(n) ? String(n) : n.toFixed(2);
  }

  private dateOut(v: any): string {
    if (!v) return '';
    if (typeof v === 'string') return v.slice(0, 10);
    const d = new Date(v);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
}
