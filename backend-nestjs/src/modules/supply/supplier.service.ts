/**
 * 供应商档案域（SRP 拆分第一刀，1.54.16）。
 *
 * 管什么：供应商档案的增删改查、归属门店（总部 / 门店专属）、经营方式变更核验、
 *         证照图片上传与删除、供应商维护日志。关键表：supplier、supplier_license、
 *         supplier_log、product_store_supplier。
 * 不管什么：采购订单、入库、退货、库存台账全在 supply.service.ts；
 *          这里只在「经营方式变更核验」和「删除前校验」时**只读**地数一下它们有没有数据。
 *
 * 拆分来由：原来这些都挤在 supply.service.ts（3915 行 103 个方法）里，
 * 改一条供应商字段得在 4000 行里翻，回归面太大。这一段是耦合最低的一块，先拆出来。
 */
import { Injectable } from '@nestjs/common';
import { mkdirSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { DbService } from '../../infra/db';
import { CodeService } from '../../infra/code';
import { currentStoreId, currentUser, assertStoreAccess } from '../../common/context';
import { BizException, Code } from '../../common/result';

@Injectable()
export class SupplierService {
  constructor(
    private db: DbService,
    private codes: CodeService,
  ) {}

  /**
   * 全量供应商（供商品档案 / 验收入库等下拉选择使用，不分页）。
   * 门店供应商规则：总部供应商（store_id=0）全部门店可用，门店供应商只有本门店可用。
   * storeId 由调用方按「单据上的门店」传入；不传则按当前登录门店。
   */
  async listSuppliers(storeIdParam?: number) {
    const isHq = !!currentUser().isHeadquarters;
    const myStore = currentStoreId();
    const want = Number(storeIdParam || 0);
    // 门店账号只能取自己门店；总部账号可以按传入门店取（0 = 只看总部供应商）
    const target = isHq ? (want > 0 ? want : (myStore || 0)) : myStore;
    const rows = await this.db.query<any[]>(
      `SELECT s.id,s.name,s.code,s.region,s.mnemonic,s.contact,s.phone,s.address,s.bank_account,s.settlement_type,s.supplier_type,s.joint_deduct,s.status,s.store_id,
              st.name store_name,
              (SELECT COUNT(*) FROM product p WHERE p.supplier_id=s.id AND p.is_deleted=0) product_count
       FROM supplier s LEFT JOIN store st ON st.id=s.store_id
       WHERE (s.store_id=? OR s.store_id=0) AND s.status=1
       ORDER BY (s.store_id>0), s.id`,
      [target],
    );
    return rows.map((r) => this.supplierVO(r));
  }

  /** 供应商档案分页查询（真分页 + 关键词检索 + 类型筛选） */
  async listSuppliersPaged(keyword?: string, page = 1, size = 20, supplierType?: number) {
    const isHq = !!currentUser().isHeadquarters;
    const storeId = currentStoreId();
    // 总部账号看全部（总部 + 各门店专属）；门店账号只看总部 + 本门店
    const where = [isHq ? '1=1' : '(s.store_id=? OR s.store_id=0)', 's.status=1'];
    const params: any[] = isHq ? [] : [storeId];
    if (keyword) {
      where.push('(s.name LIKE ? OR s.code LIKE ? OR s.mnemonic LIKE ? OR s.contact LIKE ? OR s.phone LIKE ?)');
      const k = `%${keyword}%`;
      params.push(k, k, k, k, k);
    }
    if (supplierType) {
      where.push('s.supplier_type=?');
      params.push(supplierType);
    }
    const w = where.join(' AND ');
    const total = (await this.db.one<any>(`SELECT COUNT(*) c FROM supplier s WHERE ${w}`, params)).c;
    const rows = await this.db.query<any[]>(
      `SELECT s.*, st.name store_name,
              (SELECT COUNT(*) FROM product p WHERE p.supplier_id=s.id AND p.is_deleted=0) product_count,
              (SELECT COUNT(*) FROM supplier_license l WHERE l.supplier_id=s.id) license_count
       FROM supplier s LEFT JOIN store st ON st.id=s.store_id
       WHERE ${w} ORDER BY s.store_id>0, s.id LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
    return { records: rows.map((r) => this.supplierVO(r)), total: Number(total), page, size };
  }

  /** 经营方式：1购销（买断） 2代销 3联营 4租赁 */
  private supplierTypeTexts = ['', '购销', '代销', '联营', '租赁'];
  private normalizeSupplierType(v: any): number {
    const n = Number(v);
    return n >= 1 && n <= 4 ? n : 1;
  }

  private supplierVO(r: any) {
    const type = this.normalizeSupplierType(r.supplier_type);
    const scopedStoreId = Number(r.store_id || 0);
    return {
      id: r.id, name: r.name, code: r.code ?? undefined, region: r.region ?? undefined,
      mnemonic: r.mnemonic ?? undefined, contact: r.contact ?? undefined,
      phone: r.phone ?? undefined, address: r.address ?? undefined,
      // 归属：0 = 总部供应商（全部门店可用），>0 = 某门店专属供应商
      storeId: scopedStoreId,
      storeName: scopedStoreId > 0 ? (r.store_name || `门店${scopedStoreId}`) : '总部',
      storeScope: scopedStoreId > 0 ? 'store' : 'hq',
      mobile: r.mobile ?? undefined, email: r.email ?? undefined, fax: r.fax ?? undefined,
      zipcode: r.zipcode ?? undefined,
      purchaseCycle: Number(r.purchase_cycle || 0), deliveryDays: Number(r.delivery_days || 0),
      settleDay: Number(r.settle_day || 0), settleDays: Number(r.settle_days || 0),
      jointPromoDeduct: r.joint_promo_deduct != null ? Number(r.joint_promo_deduct) : 0,
      bankName: r.bank_name ?? undefined, bankOwner: r.bank_owner ?? undefined,
      cashBankName: r.cash_bank_name ?? undefined, cashBankAccount: r.cash_bank_account ?? undefined,
      taxNo: r.tax_no ?? undefined, licenseNo: r.license_no ?? undefined,
      bankAccount: r.bank_account ?? undefined, settlementType: r.settlement_type,
      settlementText: ['', '现结', '月结', '代销'][r.settlement_type] || '现结',
      supplierType: type, supplierTypeText: this.supplierTypeTexts[type] || '购销',
      jointDeduct: r.joint_deduct != null ? Number(r.joint_deduct) : undefined,
      productCount: Number(r.product_count || 0),
      licenseCount: Number(r.license_count || 0),
      status: r.status,
    };
  }

  /** 结算信息 / 基础信息等档案字段统一映射 */
  private supplierFields(body: any) {
    const num = (v: any, d = 0) => (v === '' || v == null || isNaN(Number(v)) ? d : Number(v));
    return {
      mobile: body.mobile || null,
      email: body.email || null,
      fax: body.fax || null,
      zipcode: body.zipcode || null,
      purchase_cycle: num(body.purchaseCycle),
      delivery_days: num(body.deliveryDays),
      settle_day: num(body.settleDay),
      settle_days: num(body.settleDays),
      joint_promo_deduct: num(body.jointPromoDeduct),
      bank_name: body.bankName || null,
      bank_owner: body.bankOwner || null,
      cash_bank_name: body.cashBankName || null,
      cash_bank_account: body.cashBankAccount || null,
      tax_no: body.taxNo || null,
      license_no: body.licenseNo || null,
    };
  }

  /**
   * 供应商归属：0 = 总部供应商（全部门店可用），>0 = 某门店专属供应商（只有该门店可用）。
   * 总部账号可以指定任意门店；门店账号只能建本门店的专属供应商。
   */
  private async resolveSupplierScope(body: any, fallbackStoreId = 0): Promise<number> {
    const isHq = !!currentUser().isHeadquarters;
    const myStore = currentStoreId();
    if (!isHq) return myStore > 0 ? myStore : 0;
    const want = body?.storeId === '' || body?.storeId == null ? fallbackStoreId : Number(body.storeId);
    const sid = Number.isFinite(want) && want > 0 ? want : 0;
    if (sid > 0) {
      // 总部用 X-Store-Id 切了店时只能在切的那家建专属供应商，不能绕开上下文直接指门店
      assertStoreAccess(sid);
      const st = await this.db.one<any>('SELECT id FROM store WHERE id=? AND is_deleted=0', [sid]);
      if (!st) throw new BizException(Code.PARAM_ERROR, '归属门店不存在');
    }
    return sid;
  }

  async createSupplier(body: any) {
    if (!body?.name?.trim()) throw new BizException(Code.PARAM_ERROR, '供应商名称不能为空');
    const scopeStoreId = await this.resolveSupplierScope(body, 0);
    // 供应商编码：留空且开了自动生成就按建码规则发号
    let code = String(body?.code ?? '').trim();
    if (!code) {
      const cfg = await this.codes.settings();
      if (cfg.supplier.auto) code = await this.codes.next('supplier', { storeId: currentStoreId() });
    }
    const id = await this.db.insert('supplier', {
      store_id: scopeStoreId,
      name: body.name.trim(),
      code: code || null,
      supplier_type: this.normalizeSupplierType(body.supplierType),
      joint_deduct: Number(body.jointDeduct || 0),
      region: body.region ?? null,
      mnemonic: body.mnemonic ?? null,
      contact: body.contact ?? null,
      phone: body.phone ?? null,
      address: body.address ?? null,
      bank_account: body.bankAccount ?? null,
      settlement_type: body.settlementType ?? 1,
      status: 1,
      ...this.supplierFields(body),
    });
    await this.addSupplierLog(id, '新增', `新增供应商「${body.name.trim()}」，经营方式：${this.supplierTypeTexts[this.normalizeSupplierType(body.supplierType)]}`);
    return { id };
  }

  /** 取供应商：总部账号可见全部；门店账号只见总部供应商 + 本门店专属供应商 */
  private async supplierRowFor(id: number) {
    const isHq = !!currentUser().isHeadquarters;
    const row = await this.db.one<any>(
      'SELECT id,name,code,supplier_type,store_id FROM supplier WHERE id=?', [id],
    );
    if (!row) return null;
    const sid = Number(row.store_id || 0);
    if (sid === 0 || isHq) return row;
    return Number(currentStoreId()) === sid ? row : null;
  }

  async updateSupplier(id: number, body: any) {
    const old = await this.supplierRowFor(id);
    if (!old) throw new BizException(Code.PARAM_ERROR, '供应商不存在');
    if (!body?.name?.trim()) throw new BizException(Code.PARAM_ERROR, '供应商名称不能为空');
    const code = String(body.code || '').trim();
    if (code) {
      const dup = await this.db.one<any>('SELECT id FROM supplier WHERE code=? AND id<>?', [code, id]);
      if (dup) throw new BizException(Code.PARAM_ERROR, '供应商编码已存在');
    }
    const newType = this.normalizeSupplierType(body.supplierType);
    const oldType = Number(old.supplier_type || 1);
    // 经营方式只允许在建档时随便选；建档后要改，必须先过「库存 / 商品 / 未完成单据」核验
    if (newType !== oldType) {
      const check = await this.bizModeCheck(id);
      if (!check.canChange) {
        const bad = check.items.filter((i) => !i.pass).map((i) => i.text).join('；');
        throw new BizException(Code.PARAM_ERROR,
          `经营方式已锁定：${bad}。请先处理完这些数据，再点「核验并变更」修改经营方式`);
      }
    }
    // 归属门店：总部账号可在「总部 / 指定门店」之间调整；门店账号不能改
    const isHq = !!currentUser().isHeadquarters;
    const scopeStoreId = isHq
      ? await this.resolveSupplierScope(body, Number(old.store_id || 0))
      : Number(old.store_id || 0);
    await this.db.update('supplier', id, {
      name: body.name.trim(), code: code || null, region: body.region || null,
      supplier_type: newType,
      store_id: scopeStoreId,
      joint_deduct: Number(body.jointDeduct || 0),
      mnemonic: body.mnemonic || null, contact: body.contact || null, phone: body.phone || null,
      address: body.address || null, bank_account: body.bankAccount || null,
      settlement_type: body.settlementType ?? 1, status: body.status ?? 1,
      ...this.supplierFields(body),
    });
    if (newType !== oldType) {
      await this.addSupplierLog(id, '变更经营方式',
        `${this.supplierTypeTexts[oldType] || '-'} → ${this.supplierTypeTexts[newType] || '-'}（已核验商品与库存）`);
    } else {
      await this.addSupplierLog(id, '修改', '修改供应商档案信息');
    }
    return { id };
  }

  /** 经营方式变更核验：商品 / 库存 / 在途单据 / 未结清单据 全清空才允许改 */
  async bizModeCheck(id: number) {
    const sup = await this.supplierRowFor(id);
    if (!sup) throw new BizException(Code.PARAM_ERROR, '供应商不存在');
    const one = async (sql: string) => Number(((await this.db.one<any>(sql, [id])) || {}).c || 0);
    const [productCount, stockCount, poCount, receiptCount, returnCount] = await Promise.all([
      one('SELECT COUNT(*) c FROM product p WHERE p.supplier_id=? AND p.is_deleted=0'),
      one(`SELECT COUNT(DISTINCT i.product_id) c FROM inventory i JOIN product p ON p.id=i.product_id
           WHERE p.supplier_id=? AND p.is_deleted=0 AND ABS(i.quantity)>0.0005`),
      one('SELECT COUNT(*) c FROM purchase_order WHERE supplier_id=? AND status IN (1,2)'),
      one('SELECT COUNT(*) c FROM purchase_receipt WHERE supplier_id=? AND status<>2 AND IFNULL(void_status,0)=0'),
      one('SELECT COUNT(*) c FROM purchase_return WHERE supplier_id=? AND status<>2'),
    ]);
    const items = [
      { key: 'product', label: '关联商品', count: productCount, pass: productCount === 0,
        text: productCount ? `还有 ${productCount} 个商品挂在该供应商下` : '无关联商品',
        hint: '点下面「去转供应商单」把这批商品批量转到别家，或直接删除这些商品' },
      { key: 'stock', label: '库存', count: stockCount, pass: stockCount === 0,
        text: stockCount ? `还有 ${stockCount} 个商品有库存未清` : '无库存',
        hint: '先做盘点 / 退货 / 调拨，把该供应商商品的库存清零（转供应商单也要求库存为 0）' },
      { key: 'po', label: '采购订单', count: poCount, pass: poCount === 0,
        text: poCount ? `${poCount} 张采购订单未完成（待审核 / 部分入库）` : '无未完成采购订单',
        hint: '把订单入库完或取消掉' },
      { key: 'receipt', label: '采购入库单', count: receiptCount, pass: receiptCount === 0,
        text: receiptCount ? `${receiptCount} 张入库单未审核` : '无未审核入库单',
        hint: '审核或删除这些入库单' },
      { key: 'return', label: '采购退货单', count: returnCount, pass: returnCount === 0,
        text: returnCount ? `${returnCount} 张退货单未生效` : '无未完成退货单',
        hint: '审核或删除这些退货单' },
    ];
    return {
      supplierId: Number(id), supplierName: sup.name, code: sup.code,
      currentType: Number(sup.supplier_type || 1),
      currentTypeText: this.supplierTypeTexts[Number(sup.supplier_type || 1)] || '购销',
      items, canChange: items.every((i) => i.pass),
    };
  }

  /** 上传根目录：backend-nestjs/uploads（与 main.ts 的静态目录一致） */
  private uploadRoot() { return join(__dirname, '..', '..', '..', 'uploads'); }

  private licTypeTexts = ['', '营业执照', '生产许可', '食品经营许可', '税务登记', '质检报告', '其他'];

  /** mysql2 会把 datetime 转成 Date，序列化出去是 ISO 带时区，这里统一成「年-月-日 时:分:秒」 */
  private fmtDt(v: any): string {
    if (!v) return '';
    const d = v instanceof Date ? v : new Date(v);
    if (isNaN(d.getTime())) return String(v);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  private licenseVO(r: any) {
    return {
      id: r.id, supplierId: r.supplier_id, licType: Number(r.lic_type || 1),
      licTypeText: this.licTypeTexts[Number(r.lic_type || 1)] || '其他',
      title: r.title || '', path: '/uploads/' + r.file_path,
      mime: r.mime, fileSize: Number(r.file_size || 0), rawSize: Number(r.raw_size || 0),
      width: Number(r.width || 0), height: Number(r.height || 0),
      uploadedBy: r.uploaded_by || '', createdAt: this.fmtDt(r.created_at),
    };
  }

  async listSupplierLicenses(supplierId: number) {
    await this.assertSupplier(supplierId);
    const rows = await this.db.query<any[]>(
      'SELECT * FROM supplier_license WHERE supplier_id=? ORDER BY lic_type, id DESC', [supplierId]);
    return rows.map((r) => this.licenseVO(r));
  }

  /**
   * 保存证照图片：前端已按 1600px / jpeg 0.82 压缩过，这里再兜一层大小与类型校验。
   * 存储路径 uploads/supplier/<供应商编码或 S{id}>/<类型>-<时间戳>.jpg —— 目录按编码分（好找好备份），文件名带时间戳（不覆盖历史）
   */
  async saveSupplierLicense(supplierId: number, body: any) {
    const sup = await this.assertSupplier(supplierId);
    const dataUrl = String(body?.dataUrl || '');
    const m = /^data:(image\/(?:jpeg|jpg|png|webp));base64,(.+)$/i.exec(dataUrl);
    if (!m) throw new BizException(Code.PARAM_ERROR, '只支持 JPG / PNG / WEBP 图片');
    const buf = Buffer.from(m[2], 'base64');
    if (!buf.length) throw new BizException(Code.PARAM_ERROR, '图片内容为空');
    if (buf.length > 2 * 1024 * 1024) throw new BizException(Code.PARAM_ERROR, '压缩后仍超过 2MB，请换一张更小的图片');
    const rawSize = Number(body?.rawSize || buf.length);
    if (rawSize > 2 * 1024 * 1024) throw new BizException(Code.PARAM_ERROR, '原图超过 2MB，请压缩后再传');
    const licType = [1, 2, 3, 4, 5, 6].includes(Number(body?.licType)) ? Number(body.licType) : 6;
    const ext = /png/i.test(m[1]) ? 'png' : /webp/i.test(m[1]) ? 'webp' : 'jpg';
    const dirName = String(sup.code || '').trim().replace(/[^A-Za-z0-9_-]/g, '_').replace(/^_+|_+$/g, '') || `S${supplierId}`;
    const stamp = new Date();
    const p2 = (n: number) => String(n).padStart(2, '0');
    const fileBase = `lic${licType}-${stamp.getFullYear()}${p2(stamp.getMonth() + 1)}${p2(stamp.getDate())}`
      + `-${p2(stamp.getHours())}${p2(stamp.getMinutes())}${p2(stamp.getSeconds())}-${Math.random().toString(36).slice(2, 6)}`;
    const relDir = join('supplier', dirName);
    const absDir = join(this.uploadRoot(), relDir);
    mkdirSync(absDir, { recursive: true });
    const relPath = join(relDir, `${fileBase}.${ext}`).replace(/\\/g, '/');
    writeFileSync(join(this.uploadRoot(), relPath), buf);
    const id = await this.db.insert('supplier_license', {
      supplier_id: supplierId, lic_type: licType,
      title: String(body?.title || '').trim() || this.licTypeTexts[licType],
      file_path: relPath, mime: m[1], file_size: buf.length, raw_size: rawSize,
      width: Number(body?.width || 0), height: Number(body?.height || 0),
      uploaded_by: currentUser()?.realName || currentUser()?.username || '',
    });
    const saved = await this.db.one<any>('SELECT * FROM supplier_license WHERE id=?', [id]);
    await this.addSupplierLog(supplierId, '上传证照',
      `${this.licTypeTexts[licType]}：${saved.title}（${(buf.length / 1024).toFixed(0)}KB，原图 ${(rawSize / 1024).toFixed(0)}KB）`);
    return this.licenseVO(saved);
  }

  /** 只删 uploads/supplier/ 下的文件，库里路径被改坏也不会删到别处 */
  private removeLicFile(filePath: any) {
    const rel = String(filePath || '').replace(/\\/g, '/');
    if (!rel.startsWith('supplier/')) return;
    const root = this.uploadRoot();
    const abs = join(root, rel);
    if (!abs.startsWith(join(root, 'supplier'))) return;
    try { rmSync(abs, { force: true }); } catch (e) { /* 文件已不在就算了 */ }
  }

  async deleteSupplierLicense(supplierId: number, licenseId: number) {
    await this.assertSupplier(supplierId);
    const row = await this.db.one<any>(
      'SELECT * FROM supplier_license WHERE id=? AND supplier_id=?', [licenseId, supplierId]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '证照不存在');
    await this.db.execute('DELETE FROM supplier_license WHERE id=?', [licenseId]);
    this.removeLicFile(row.file_path);
    await this.addSupplierLog(supplierId, '删除证照',
      `${this.licTypeTexts[Number(row.lic_type || 6)] || '其他'}：${row.title || ''}`);
    return { id: licenseId };
  }

  async listSupplierLogs(supplierId: number) {
    await this.assertSupplier(supplierId);
    const rows = await this.db.query<any[]>(
      'SELECT id,action,detail,operator,created_at FROM supplier_log WHERE supplier_id=? ORDER BY id DESC LIMIT 100',
      [supplierId]);
    return rows.map((r) => ({
      id: r.id, action: r.action, detail: r.detail || '', operator: r.operator || '', createdAt: this.fmtDt(r.created_at),
    }));
  }

  private async assertSupplier(supplierId: number) {
    // 可见性统一走 supplierRowFor：总部账号可见全部，门店账号只见总部 + 本门店专属
    const sup = await this.supplierRowFor(supplierId);
    if (!sup) throw new BizException(Code.PARAM_ERROR, '供应商不存在');
    return sup;
  }

  private async addSupplierLog(supplierId: number, action: string, detail: string) {
    try {
      await this.db.insert('supplier_log', {
        supplier_id: supplierId, action, detail: String(detail || '').slice(0, 500),
        operator: currentUser()?.realName || currentUser()?.username || '',
      });
    } catch (e) { /* 记录日志失败不影响主流程 */ }
  }

  async deleteSupplier(id: number) {
    const sup = await this.supplierRowFor(id);
    if (!sup) throw new BizException(Code.PARAM_ERROR, '供应商不存在');
    const used = await this.db.one<any>('SELECT id FROM purchase_order WHERE supplier_id=? LIMIT 1', [id]);
    if (used) throw new BizException(Code.PARAM_ERROR, '该供应商已有采购单据，不能删除');
    const linked = await this.db.one<any>('SELECT id FROM product WHERE supplier_id=? AND is_deleted=0 LIMIT 1', [id]);
    if (linked) throw new BizException(Code.PARAM_ERROR, '该供应商已关联商品，不能删除');
    const inbound = await this.db.one<any>(
      'SELECT id FROM purchase_receipt WHERE supplier_id=? LIMIT 1', [id],
    ).catch(() => null);
    if (inbound) throw new BizException(Code.PARAM_ERROR, '该供应商已有入库单，不能删除');
    const ret = await this.db.one<any>(
      'SELECT id FROM purchase_return WHERE supplier_id=? LIMIT 1', [id],
    ).catch(() => null);
    if (ret) throw new BizException(Code.PARAM_ERROR, '该供应商已有退货单，不能删除');
    // 证照文件与维护记录跟着供应商一起清掉，不留孤儿数据
    const lics = await this.db.query<any[]>(
      'SELECT file_path FROM supplier_license WHERE supplier_id=?', [id]);
    await this.db.execute('DELETE FROM supplier_license WHERE supplier_id=?', [id]);
    await this.db.execute('DELETE FROM supplier_log WHERE supplier_id=?', [id]);
    // 门店供应商记录一并清掉，避免商品档案里挂着已删除的供应商
    await this.db.execute('DELETE FROM product_store_supplier WHERE supplier_id=?', [id]).catch(() => null);
    await this.db.execute('DELETE FROM supplier WHERE id=?', [id]);
    for (const l of lics) this.removeLicFile(l.file_path);
    return { id };
  }
}
