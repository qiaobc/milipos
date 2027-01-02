import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DbService } from '../../infra/db';
import { SequenceService } from '../../infra/sequence';
import { currentStoreId, currentUser, assertStoresAccess, storeScopeIds } from '../../common/context';
import { BizException, Code } from '../../common/result';
import { todayYmd, ymd, ymdhms } from '../../common/datetime';

/** 改价标识：key → product 表列 / 中文名 / 明细表列 */
export const PRICE_KINDS: Array<{ key: string; col: string; name: string; oldCol: string; newCol: string }> = [
  { key: 'retail', col: 'sale_price', name: '零售价', oldCol: 'old_retail', newCol: 'new_retail' },
  { key: 'member', col: 'member_price', name: '会员价', oldCol: 'old_member', newCol: 'new_member' },
  { key: 'cost', col: 'cost_price', name: '进价', oldCol: 'old_cost', newCol: 'new_cost' },
  { key: 'min', col: 'min_sale_price', name: '最低售价', oldCol: 'old_min', newCol: 'new_min' },
];
const STATUS_TEXT = ['待审核', '已审核', '已作废'];
const LEGACY_TYPE: Record<number, string> = { 1: 'retail', 2: 'member', 3: 'member', 4: 'member', 5: 'member', 6: 'cost' };

function kindMeta(key: string) {
  return PRICE_KINDS.find((k) => k.key === key);
}
/** 前端传数组或逗号串都认；老单据没有 price_flags 时按 price_type 推断 */
function normalizeFlags(input: any, legacyType?: any): string[] {
  let arr: string[] = [];
  if (Array.isArray(input)) arr = input.map((x) => String(x));
  else if (typeof input === 'string' && input.trim()) arr = input.split(',').map((x) => x.trim());
  arr = arr.filter((k) => !!kindMeta(k));
  if (!arr.length && legacyType != null) {
    const k = LEGACY_TYPE[Number(legacyType)];
    if (k) arr = [k];
  }
  return Array.from(new Set(arr));
}
function flagsText(flags: string[]): string {
  return flags.map((k) => kindMeta(k)?.name || k).join('、');
}

/**
 * 调价单：一次提交多个价格标识（零售价、会员价、进价、门店专属价……）的变更，审核后生效。
 * 流程：建单/改单 → 审核（写 store_product_price 或 product 表列）→ 作废；删除仅限未审核。
 * 主要表：price_change / price_change_item / price_change_store / store_product_price。
 * 注意：原价一律按当前商品档案回填（pricePreview），不信任前端传值；
 *      门店专属商品只改它所属门店，总部商品才改基准价。
 */
@Injectable()
export class PriceChangeService {
  constructor(private db: DbService, private seq: SequenceService) {}

  /**
   * 调价单是总部管理类单据：总部账号可以看/开任意门店的单据（列表不按顶部所选门店收窄），
   * 门店账号只能看/开本店。POS 的 X-Store-Id 仍然只影响收银取价，不影响这里。
   */
  private isHq(): boolean {
    return !!currentUser().isHeadquarters;
  }

  async list(q: any) {
    const user = currentUser();
    const where = ['p.is_deleted=0'];
    const params: any[] = [];
    if (!this.isHq()) {
      where.push('EXISTS (SELECT 1 FROM price_change_store x WHERE x.change_id=p.id AND x.store_id=?)');
      params.push(Number(user.storeId ?? 0));
    }
    if (q?.storeId) {
      where.push('EXISTS (SELECT 1 FROM price_change_store x WHERE x.change_id=p.id AND x.store_id=?)');
      params.push(Number(q.storeId));
    }
    if (q?.storeKeyword) {
      where.push(`EXISTS (SELECT 1 FROM price_change_store x JOIN store st2 ON st2.id=x.store_id
        WHERE x.change_id=p.id AND (st2.name LIKE ? OR st2.code LIKE ?))`);
      params.push(`%${String(q.storeKeyword)}%`, `%${String(q.storeKeyword)}%`);
    }
    if (q?.status !== undefined && q?.status !== '' && q?.status !== null) {
      where.push('p.status=?'); params.push(Number(q.status));
    }
    if (q?.priceFlag) { where.push('p.price_flags LIKE ?'); params.push(`%${String(q.priceFlag)}%`); }
    else if (q?.priceType) { where.push('p.price_type=?'); params.push(Number(q.priceType)); }
    if (q?.keyword) {
      where.push('(p.bill_no LIKE ? OR p.remark LIKE ?)');
      params.push(`%${q.keyword}%`, `%${q.keyword}%`);
    }
    // 单号、经办人单独查：查询面板给了独立输入框，不再逼人把单号塞进「单号/备注」
    if (q?.billNo) { where.push('p.bill_no LIKE ?'); params.push(`%${String(q.billNo)}%`); }
    if (q?.operator) { where.push('p.operator_name LIKE ?'); params.push(`%${String(q.operator)}%`); }
    // 商品维度查单：按单里的商品名称/条码倒查是哪张调价单改的
    if (q?.productKeyword) {
      const kw = `%${String(q.productKeyword)}%`;
      where.push(`EXISTS (SELECT 1 FROM price_change_item x WHERE x.change_id=p.id
        AND (x.product_name LIKE ? OR x.barcode LIKE ?))`);
      params.push(kw, kw);
    }
    // 类别查单含子类：选了「生鲜」也要能查到「生鲜/水果」下的商品
    if (q?.categoryId) {
      const catIds = await this.categoryWithChildren(Number(q.categoryId));
      if (catIds.length) {
        where.push(`EXISTS (SELECT 1 FROM price_change_item x JOIN product pr ON pr.id=x.product_id
          WHERE x.change_id=p.id AND pr.category_id IN (${catIds.map(() => '?').join(',')}))`);
        params.push(...catIds);
      }
    }
    if (q?.startDate) { where.push('p.bill_date>=?'); params.push(q.startDate); }
    if (q?.endDate) { where.push('p.bill_date<=?'); params.push(q.endDate); }
    const w = where.join(' AND ');
    const page = Number(q?.page) || 1;
    const size = Number(q?.size) || 20;
    const total = (await this.db.one<any>(
      `SELECT COUNT(*) c FROM price_change p WHERE ${w}`, params,
    )).c;
    const rows = await this.db.query<any[]>(
      `SELECT p.* FROM price_change p WHERE ${w} ORDER BY p.id DESC LIMIT ? OFFSET ?`,
      [...params, size, (page - 1) * size],
    );
    const storesMap = await this.storesOf(rows.map((r) => Number(r.id)));
    return { records: rows.map((r) => this.vo(r, storesMap.get(Number(r.id)))), total, page, size };
  }

  /**
   * 取某个商品类别连同其所有子类的 id。
   * 调价单按类别查单时，选「生鲜」要能查到「生鲜/水果」下的商品，所以一口气把子孙类别摊平。
   */
  private async categoryWithChildren(rootId: number): Promise<number[]> {
    if (!(rootId > 0)) return [];
    const all = await this.db.query<any[]>(
      'SELECT id, parent_id FROM product_category WHERE is_deleted=0',
    );
    const kids = new Map<number, number[]>();
    for (const r of all) {
      const pid = Number(r.parent_id) || 0;
      if (!kids.has(pid)) kids.set(pid, []);
      kids.get(pid)!.push(Number(r.id));
    }
    const out: number[] = [Number(rootId)];
    for (let i = 0; i < out.length; i++) {
      for (const c of kids.get(out[i]) || []) if (!out.includes(c)) out.push(c);
    }
    return out;
  }

  /** 批量取单据的适用门店（多选），左连接门店档案拿编码名称 */  private async storesOf(changeIds: number[]): Promise<Map<number, any[]>> {
    const map = new Map<number, any[]>();
    const ids = (changeIds || []).map((n) => Number(n)).filter((n) => n > 0);
    if (!ids.length) return map;
    const rows = await this.db.query<any[]>(
      `SELECT x.change_id, x.store_id, st.code, st.name FROM price_change_store x
       LEFT JOIN store st ON st.id=x.store_id
       WHERE x.change_id IN (${ids.map(() => '?').join(',')}) ORDER BY x.store_id`,
      ids,
    );
    for (const r of rows) {
      const k = Number(r.change_id);
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push({ id: Number(r.store_id), code: r.code || '', name: r.name || `门店${r.store_id}` });
    }
    return map;
  }

  /** 单据的适用门店ID列表；老单据没有明细门店时回落到单据头的 store_id */
  private async storeIdsOf(id: number, fallback?: any): Promise<number[]> {
    const m = await this.storesOf([id]);
    const list = (m.get(Number(id)) || []).map((s) => Number(s.id)).filter((n) => n > 0);
    if (list.length) return list;
    const fb = Number(fallback ?? 0);
    return fb > 0 ? [fb] : [];
  }

  /** 单据头：按门店数据范围取，跨门店单据总部也能打开 */
  private async head(id: number) {
    const head = await this.db.one<any>(
      `SELECT p.*, st.name store_name, st.code store_code FROM price_change p
       LEFT JOIN store st ON st.id=p.store_id WHERE p.id=? AND p.is_deleted=0`, [id],
    );
    if (!head) throw new BizException(Code.PARAM_ERROR, '调价单不存在');
    const storeIds = await this.storeIdsOf(id, head.store_id);
    head.store_ids = storeIds;
    if (!this.isHq() && !storeIds.includes(Number(currentUser().storeId ?? 0))) {
      throw new BizException(Code.FORBIDDEN, '该调价单不属于本门店');
    }
    return head;
  }

  /**
   * 写入口的门店归属校验（1.51.2）：改 / 审 / 作废 / 删 都只走这里。
   * 坑：head() 里只校验「这张单涉及的门店里有本店」，够用来拦住门店看别店的单，
   *     但拦不住门店账号去改一张总部下发、顺带包含本店的多店调价单——那等于门店
   *     借着「有本店」把整张单的价改到别的门店头上。所以写入一律要求整组归属。
   */
  private assertWritable(head: any): void {
    // 总部/超管开的是总部管理类单据，调价范围由单子上勾的门店决定，
    // 不能被顶部「当前门店」收窄（顶栏停在总部店、单子开给分店是最常见的用法）。
    // 机构数据权限（dataScope）仍然照管：超出范围的机构一律拦下。
    if (this.isHq()) {
      const scope = storeScopeIds();
      if (scope) {
        const bad = (head.store_ids as number[]).find((id) => !scope.includes(Number(id)));
        if (bad != null) throw new BizException(Code.FORBIDDEN, '该数据不在你的机构数据权限范围内');
      }
      return;
    }
    assertStoresAccess(head.store_ids as number[]);
  }

  /** 读取全局配置（sys_config 里 store_id=0 的值），没有配置时返回空串 */
  private async readCfg(key: string): Promise<string> {
    const row = await this.db.one<any>(
      'SELECT config_value FROM sys_config WHERE store_id=0 AND config_key=? LIMIT 1', [key],
    );
    return row && row.config_value != null ? String(row.config_value) : '';
  }

  async detail(id: number) {
    const head = await this.head(id);
    const stores = await this.storesOf([id]).then((m) => m.get(Number(id)) || []);
    const storeList = stores.length
      ? stores
      : (Number(head.store_id) > 0 ? [{ id: Number(head.store_id), code: head.store_code || '', name: head.store_name || `门店${head.store_id}` }] : []);
    const items = await this.db.query<any[]>(
      'SELECT * FROM price_change_item WHERE change_id=? ORDER BY id', [id],
    );
    const flags = normalizeFlags(head.price_flags, head.price_type);
    return {
      ...this.vo(head, storeList),
      items: items.map((r) => {
        const prices: Record<string, { old: number; new: number }> = {};
        for (const key of flags) {
          const f = kindMeta(key);
          if (!f) continue;
          prices[key] = {
            old: Number(r[f.oldCol] == null ? r.old_price : r[f.oldCol]) || 0,
            new: Number(r[f.newCol] == null ? r.new_price : r[f.newCol]) || 0,
          };
        }
        return {
          id: r.id,
          productId: r.product_id,
          productName: r.product_name,
          barcode: r.barcode,
          spec: r.spec,
          unitName: r.unit_name,
          prices,
          oldPrice: r.old_price,
          newPrice: r.new_price,
          diffAmount: r.diff_amount,
          remark: r.remark,
        };
      }),
      flags,
      priceFlags: flags,
      storeIds: storeList.map((s) => Number(s.id)),
      stores: storeList,
    };
  }

  /**
   * 单据适用门店（多选）：总部（含超管）可以勾任意多家门店，门店账号恒为本店。
   * 兼容只传单个 storeId 的老调用。
   */
  private async targetStores(input: any): Promise<number[]> {
    const user = currentUser();
    let arr: number[] = [];
    const raw = Array.isArray(input) ? input : (Array.isArray(input?.storeIds) ? input.storeIds : (input?.storeId != null ? [input.storeId] : []));
    arr = Array.from(new Set(raw.map((x: any) => Number(x)).filter((n: number) => Number.isFinite(n) && n > 0)));
    if (!this.isHq()) {
      const mine = Number(user.storeId ?? 0);
      if (!(mine > 0)) throw new BizException(Code.PARAM_ERROR, '当前账号没有绑定门店，不能开调价单');
      if (arr.some((n) => n !== mine)) throw new BizException(Code.FORBIDDEN, '只能给本门店开调价单');
      return [mine];
    }
    if (!arr.length) throw new BizException(Code.PARAM_ERROR, '请选择调价单适用的门店');
    const rows = await this.db.query<any[]>(
      `SELECT id FROM store WHERE is_deleted=0 AND id IN (${arr.map(() => '?').join(',')})`, arr,
    );
    const ok = new Set(rows.map((r) => Number(r.id)));
    const bad = arr.filter((n) => !ok.has(n));
    if (bad.length) throw new BizException(Code.PARAM_ERROR, `门店不存在：${bad.join('、')}`);
    return arr;
  }

  async create(body: any) {
    const storeIds = await this.targetStores(body);
    const storeId = storeIds[0];
    const flags = normalizeFlags(body?.flags ?? body?.priceFlags);
    if (!flags.length) throw new BizException(Code.PARAM_ERROR, '请先选择改价标识（零售价 / 会员价 / 进价 / 最低售价）');
    if (!body?.items?.length) throw new BizException(Code.PARAM_ERROR, '请先添加调价商品');
    const lines = await this.buildLines(body.items, flags, storeId, storeIds);
    const billDate = body?.billDate || todayYmd();
    const billNo = this.seq.orderNo(storeId, 'TJ');
    const user = currentUser();
    const id = await this.db.transaction(async (tx) => {
      const changeId = await tx.insert('price_change', {
        store_id: storeId, bill_no: billNo, bill_date: billDate,
        price_type: flags.includes('retail') ? 1 : (flags.includes('member') ? 2 : 6),
        price_flags: flags.join(','),
        status: 0, item_count: lines.length, operator_id: user.userId, operator_name: user.realName || user.username,
        remark: body.remark ?? null, created_at: new Date(),
      });
      for (const sid of storeIds) await tx.insert('price_change_store', { change_id: changeId, store_id: sid });
      for (const l of lines) await tx.insert('price_change_item', this.lineRow(changeId, storeId, l));
      return changeId;
    });
    return this.detail(id);
  }

  async update(id: number, body: any) {
    const head = await this.head(id);
    this.assertWritable(head);
    if (Number(head.status) !== 0) throw new BizException(Code.PARAM_ERROR, '只有待审核的调价单可以修改');
    const storeIds = (body?.storeIds || body?.storeId)
      ? await this.targetStores(body)
      : (head.store_ids as number[]);
    const storeId = storeIds[0];
    const flags = normalizeFlags(body?.flags ?? body?.priceFlags ?? head.price_flags, head.price_type);
    if (!flags.length) throw new BizException(Code.PARAM_ERROR, '请先选择改价标识');
    if (!body?.items?.length) throw new BizException(Code.PARAM_ERROR, '请先添加调价商品');
    const lines = await this.buildLines(body.items, flags, storeId, storeIds);
    await this.db.transaction(async (tx) => {
      await tx.execute('DELETE FROM price_change_item WHERE change_id=?', [id]);
      await tx.execute('DELETE FROM price_change_store WHERE change_id=?', [id]);
      await tx.execute(
        'UPDATE price_change SET store_id=?, bill_date=?, price_type=?, price_flags=?, item_count=?, remark=? WHERE id=?',
        [
          storeId,
          body?.billDate || ymd(head.bill_date),
          flags.includes('retail') ? 1 : (flags.includes('member') ? 2 : 6),
          flags.join(','), lines.length, body?.remark ?? null, id,
        ],
      );
      for (const sid of storeIds) await tx.insert('price_change_store', { change_id: id, store_id: sid });
      for (const l of lines) await tx.insert('price_change_item', this.lineRow(id, storeId, l));
    });
    return this.detail(id);
  }

  /**
   * 审核：新价对单据勾选的每家门店生效。
   * 共享商品（store_id=0）给每家门店各写一条门店价；门店专属商品只改自己那家那行。
   */
  async audit(id: number) {
    const head = await this.head(id);
    this.assertWritable(head);
    const storeIds = (head.store_ids as number[]).slice();
    if (Number(head.status) === 1) throw new BizException(Code.PARAM_ERROR, '该调价单已审核');
    if (Number(head.status) === 2) throw new BizException(Code.PARAM_ERROR, '该调价单已作废');
    if (!storeIds.length) throw new BizException(Code.PARAM_ERROR, '调价单没有适用门店，不能审核');
    const flags = normalizeFlags(head.price_flags, head.price_type);
    const items = await this.db.query<any[]>('SELECT * FROM price_change_item WHERE change_id=?', [id]);
    if (!items.length) throw new BizException(Code.PARAM_ERROR, '调价明细为空，不能审核');
    const user = currentUser();
    // 「审核后是否同步更新商品档案价」：设置中心 档案设置 → 类别与价格 里的两个参数控制。
    // 默认关闭，保持「共享商品只写门店价、不动别人家的价」的老口径；开启后按勾选的标识同时改档案价。
    const syncArchive = (await this.readCfg('priceChangeSyncArchive')) === 'true';
    const syncKinds = new Set(
      (await this.readCfg('priceChangeSyncKinds') || 'retail').split(',').map((s) => s.trim()).filter(Boolean),
    );
    await this.db.transaction(async (tx) => {
      // 会员价高于零售价的明细收集起来，审核完写进单据备注（1.54.3），不拦单
      const warnings: string[] = [];
      for (const storeId of storeIds) {
        for (const it of items) {
          const product = await tx.one<any>('SELECT id, store_id FROM product WHERE id=? AND is_deleted=0', [it.product_id]);
          if (!product) continue;
          const pairs: Array<{ key: string; col: string; val: string }> = [];
          for (const key of flags) {
            const f = kindMeta(key);
            if (!f) continue;
            const raw = it[f.newCol] == null ? it.new_price : it[f.newCol];
            pairs.push({ key, col: f.col, val: new Decimal(raw ?? 0).toFixed(2) });
          }
          if (!pairs.length) continue;
          // 1.54.3：审核后会员价高于零售价的，记一条提醒进单据备注。
          // 收银端已经按零售价兜底（会员不会买贵），但价格表本身还是倒挂的，
          // 下次调价要能看见根子在哪。只提示不拦单——调价单不能因为这种提醒被卡住。
          if (flags.includes('retail') || flags.includes('member')) {
            let cur: any = null;
            if (Number(product.store_id) > 0) {
              cur = await tx.one<any>('SELECT sale_price, member_price FROM product WHERE id=?', [it.product_id]);
            } else {
              cur = await tx.one<any>(
                'SELECT sale_price, member_price FROM store_product_price WHERE store_id=? AND product_id=?',
                [storeId, it.product_id],
              );
              // 这家门店还没单独定过价（直接按档案价卖）时，门店价表里没记录、某列也可能是 NULL。
              // 不回落到档案价的话 sale/member 会被当成 0，倒挂就判成不成立，提醒永远不出现（1.54.4）
              if (!cur || cur.sale_price == null || cur.member_price == null) {
                const arch = await tx.one<any>('SELECT sale_price, member_price FROM product WHERE id=?', [it.product_id]);
                cur = {
                  sale_price: cur?.sale_price ?? arch?.sale_price,
                  member_price: cur?.member_price ?? arch?.member_price,
                };
              }
            }
            const hitOf = (key: string) => pairs.find((p) => p.key === key);
            const retailHit = hitOf('retail');
            const memberHit = hitOf('member');
            const saleAfter = new Decimal(retailHit ? retailHit.val : (cur?.sale_price ?? 0));
            const memAfter = new Decimal(memberHit ? memberHit.val : (cur?.member_price ?? 0));
            if (saleAfter.gt(0) && memAfter.gt(0) && memAfter.gt(saleAfter)) {
              warnings.push(`商品 ${it.product_id} 会员价 ${memAfter.toFixed(2)} 高于零售价 ${saleAfter.toFixed(2)}，收银端按零售价卖`);
            }
          }
          if (Number(product.store_id) > 0) {
            // 门店专属商品：只改它所属那家门店
            if (Number(product.store_id) !== storeId) continue;
            await tx.execute(
              `UPDATE product SET ${pairs.map((p) => `${p.col}=?`).join(', ')}, updated_at=NOW() WHERE id=? AND is_deleted=0`,
              [...pairs.map((p) => p.val), it.product_id],
            );
          } else {
            // 共享商品：给这家门店写门店价，不动物业档案的全局价
            const cols = pairs.map((p) => p.col);
            const vals = pairs.map((p) => p.val);
            await tx.execute(
              `INSERT INTO store_product_price (store_id, product_id, ${cols.join(', ')}, source_bill_id, updated_by)
               VALUES (?, ?${cols.map(() => ', ?').join('')}, ?, ?)
               ON DUPLICATE KEY UPDATE ${cols.map((c) => `${c}=VALUES(${c})`).join(', ')},
                 source_bill_id=VALUES(source_bill_id), updated_by=VALUES(updated_by)`,
              [storeId, it.product_id, ...vals, id, user.userId],
            );
            // 开了「同步更新档案价」的话，同一批价格再写一份到商品档案（按勾选的标识过滤）
            const arch = pairs.filter((p) => syncArchive && syncKinds.has(p.key));
            if (arch.length) {
              await tx.execute(
                `UPDATE product SET ${arch.map((p) => `${p.col}=?`).join(', ')}, updated_at=NOW() WHERE id=? AND is_deleted=0`,
                [...arch.map((p) => p.val), it.product_id],
              );
            }
          }
        }
      }
      await tx.execute(
        'UPDATE price_change SET status=1, audit_user_id=?, audit_user_name=?, audit_time=NOW() WHERE id=?',
        [user.userId, user.realName || user.username, id],
      );
      // 倒挂提醒附在备注末尾，重复的不再重复写
      if (warnings.length) {
        const uniq = [...new Set(warnings)];
        const tip = `【价格提醒】${uniq.slice(0, 5).join('；')}${uniq.length > 5 ? ` 等 ${uniq.length} 条` : ''}`;
        await tx.execute(
          'UPDATE price_change SET remark=CONCAT(IFNULL(remark,""), ?) WHERE id=?',
          [`\n${tip}`, id],
        );
      }
    });
    return this.detail(id);
  }

  /** 作废：仅待审核状态 */
  async void(id: number) {
    const head = await this.head(id);
    this.assertWritable(head);
    if (Number(head.status) === 1) throw new BizException(Code.PARAM_ERROR, '已审核的调价单不能作废');
    const user = currentUser();
    await this.db.execute(
      'UPDATE price_change SET status=2, audit_user_id=?, audit_user_name=?, audit_time=NOW() WHERE id=?',
      [user.userId, user.realName || user.username, id],
    );
    return this.detail(id);
  }

  async remove(id: number) {
    const head = await this.head(id);
    this.assertWritable(head);
    if (Number(head.status) === 1) throw new BizException(Code.PARAM_ERROR, '已审核的调价单不能删除');
    await this.db.execute('UPDATE price_change SET is_deleted=1 WHERE id=?', [id]);
    return { id };
  }

  /** 换门店/换标识后重新取原价：多门店时按第一家（主门店）的当前生效价取，门店价优先 */
  async pricePreview(body: any) {
    const storeIds = await this.targetStores(body);
    const storeId = storeIds[0];
    const flags = normalizeFlags(body?.flags ?? body?.priceFlags);
    const ids = Array.isArray(body?.productIds) ? body.productIds.map((x: any) => Number(x)).filter(Boolean) : [];
    const list: any[] = [];
    if (!ids.length) return { storeId, storeIds, items: list };
    const rows = await this.db.query<any[]>(
      `SELECT id, name, barcode, spec, sale_price, member_price, cost_price, min_sale_price FROM product
       WHERE id IN (${ids.map(() => '?').join(',')}) AND is_deleted=0`, ids,
    );
    const ovRows = await this.db.query<any[]>(
      `SELECT * FROM store_product_price WHERE store_id=? AND product_id IN (${ids.map(() => '?').join(',')})`,
      [storeId, ...ids],
    );
    const ovMap = new Map<number, any>(ovRows.map((r) => [Number(r.product_id), r]));
    for (const r of rows) {
      const ov = ovMap.get(Number(r.id)) || {};
      const prices: Record<string, { old: number; new: number }> = {};
      for (const key of flags) {
        const f = kindMeta(key);
        if (!f) continue;
        const val = ov[f.col] != null ? ov[f.col] : r[f.col];
        prices[key] = { old: Number(val) || 0, new: Number(val) || 0 };
      }
      list.push({ productId: Number(r.id), prices });
    }
    return { storeId, storeIds, items: list };
  }

  /** 按当前商品档案价回填各标识原价，避免前端篡改 */
  private async buildLines(items: any[], flags: string[], storeId: number, storeIds?: number[]) {
    const lines: any[] = [];
    const seen = new Set<number>();
    const scope = Array.from(new Set([storeId, ...(storeIds || [])])).filter((n) => Number(n) > 0);
    for (const it of items) {
      const pid = Number(it?.productId);
      if (!pid) continue;
      if (seen.has(pid)) throw new BizException(Code.PARAM_ERROR, '同一商品不能重复调价');
      const p = await this.db.one<any>(
        `SELECT id, name, barcode, spec, sale_price, member_price, cost_price, min_sale_price, unit_id
           FROM product WHERE id=? AND is_deleted=0 AND (store_id=0${scope.length ? ' OR store_id IN (' + scope.map(() => '?').join(',') + ')' : ''})`,
        [pid, ...scope],
      );
      if (!p) throw new BizException(Code.PARAM_ERROR, `商品 ${pid} 不存在`);
      // 原价取「该门店当前生效价」：门店价优先，没有门店价才用商品档案基础价
      const ov = await this.db.one<any>(
        'SELECT * FROM store_product_price WHERE store_id=? AND product_id=?', [storeId, pid],
      );
      if (ov) {
        for (const f of PRICE_KINDS) if (ov[f.col] != null) p[f.col] = ov[f.col];
      }
      const prices: Record<string, { old: string; new: string }> = {};
      let diff = new Decimal(0);
      for (const key of flags) {
        const f = kindMeta(key);
        if (!f) continue;
        // prices[key] 既支持直接给数字，也支持 {old,new}（详情回填后再提交）
        const pv: any = it?.prices?.[key];
        let raw: any = pv;
        if (pv && typeof pv === 'object') raw = pv.new ?? pv.value ?? null;
        if (raw == null || raw === '') raw = it?.[`new_${key}`] ?? null;
        if (raw == null || raw === '') {
          throw new BizException(Code.PARAM_ERROR, `「${p.name}」的${f.name}新价格未填写`);
        }
        const nv = new Decimal(Number(raw));
        if (!nv.isFinite()) throw new BizException(Code.PARAM_ERROR, `「${p.name}」的${f.name}不是有效数字`);
        if (nv.lt(0)) throw new BizException(Code.PARAM_ERROR, `「${p.name}」的${f.name}不能为负数`);
        const old = new Decimal(p[f.col] ?? 0);
        prices[key] = { old: old.toFixed(2), new: nv.toFixed(2) };
        diff = diff.plus(nv.minus(old));
      }
      const unit = p.unit_id
        ? await this.db.one<any>('SELECT name FROM product_unit WHERE id=?', [p.unit_id])
        : null;
      lines.push({
        productId: pid, productName: p.name, barcode: p.barcode, spec: p.spec,
        unitName: unit?.name ?? null, prices, diffAmount: diff.toFixed(2), remark: it?.remark ?? null,
      });
      seen.add(pid);
    }
    if (!lines.length) throw new BizException(Code.PARAM_ERROR, '请先添加调价商品');
    return lines;
  }

  private lineRow(changeId: number, storeId: number, l: any) {
    const first = Object.keys(l.prices)[0];
    const row: any = {
      change_id: changeId, store_id: storeId, product_id: l.productId,
      product_name: l.productName, barcode: l.barcode, spec: l.spec, unit_name: l.unitName,
      old_price: first ? l.prices[first].old : '0.00',
      new_price: first ? l.prices[first].new : '0.00',
      diff_amount: l.diffAmount, remark: l.remark ?? null,
    };
    for (const f of PRICE_KINDS) {
      row[f.oldCol] = l.prices[f.key] ? l.prices[f.key].old : null;
      row[f.newCol] = l.prices[f.key] ? l.prices[f.key].new : null;
    }
    return row;
  }

  /**
   * 传秤 / 价签取数：调价单里需要下发的商品，直接给桌面工具（米粒传秤价签打印）用。
   * - 字段名用中文 key（条码/商品名称/零售价/会员价），工具端零转换；
   * - 价格口径：本单改了的标识取新价，没改的取商品档案当前价；
   * - 单位：称重商品给 kg，计件给 件，其余给档案单位或 个。
   */
  async scaleItems(id: number) {
    const head = await this.head(id);
    const flags = normalizeFlags(head.price_flags, head.price_type);
    const items = await this.db.query<any[]>(
      'SELECT * FROM price_change_item WHERE change_id=? ORDER BY id', [id],
    );
    if (!items.length) return [];
    const ids = items.map((r) => Number(r.product_id)).filter((n) => n > 0);
    const prodMap = new Map<number, any>();
    if (ids.length) {
      const rows = await this.db.query<any[]>(
        `SELECT id, sku, barcode, name, spec, origin, sale_price, member_price,
                is_weigh, price_type, packing_unit
           FROM product WHERE id IN (${ids.map(() => '?').join(',')})`,
        ids,
      );
      for (const r of rows) prodMap.set(Number(r.id), r);
    }
    const num = (v: any) => {
      const n = Number(v);
      return Number.isFinite(n) ? n : 0;
    };
    const unitOf = (p: any) => {
      if (Number(p?.is_weigh) === 1 || Number(p?.price_type) === 3) return 'kg';
      if (Number(p?.price_type) === 2) return '件';
      return String(p?.packing_unit || '').trim() || '个';
    };
    return items.map((r) => {
      const p = prodMap.get(Number(r.product_id)) || {};
      // 本单动了某个标识就用新价，否则沿用档案价
      const pick = (key: string, cur: number) => {
        if (!flags.includes(key)) return cur;
        const f = kindMeta(key);
        if (!f) return cur;
        const v = r[f.newCol] ?? r.new_price;
        return v == null ? cur : num(v);
      };
      const retail = pick('retail', num(p.sale_price ?? r.old_price));
      const member = pick('member', num(p.member_price));
      return {
        条码: String(r.barcode || p.barcode || ''),
        商品名称: String(r.product_name || p.name || ''),
        货号: String(p.sku || ''),
        规格: String(r.spec || p.spec || ''),
        单位: unitOf(p),
        产地: String(p.origin || ''),
        零售价: retail.toFixed(2),
        会员价: member.toFixed(2),
        按斤价: (retail / 2).toFixed(2),
        称重: Number(p.is_weigh) === 1 || Number(p.price_type) === 3,
      };
    });
  }

  /** 按单号（用户在手输框里填的那串）取传秤商品 */
  async scaleItemsByNo(no: string) {
    const key = String(no || '').trim();
    if (!key) throw new BizException(Code.PARAM_ERROR, '请输入调价单号');
    const row = await this.db.one<any>(
      'SELECT id FROM price_change WHERE bill_no=? AND is_deleted=0 LIMIT 1', [key],
    );
    if (!row) throw new BizException(Code.PARAM_ERROR, `没找到调价单 ${key}`);
    return this.scaleItems(Number(row.id));
  }

  private vo(r: any, stores?: any[]) {
    const flags = normalizeFlags(r.price_flags, r.price_type);
    const list = stores && stores.length
      ? stores
      : (Number(r.store_id) > 0 ? [{ id: Number(r.store_id), code: r.store_code ?? '', name: r.store_name ?? `门店${r.store_id}` }] : []);
    return {
      id: r.id,
      billNo: r.bill_no,
      billDate: ymd(r.bill_date),
      priceType: Number(r.price_type),
      priceFlags: flags,
      priceFlagsText: flagsText(flags),
      priceTypeName: flagsText(flags),
      flagCount: flags.length,
      storeId: Number(r.store_id),
      storeIds: list.map((s: any) => Number(s.id)),
      stores: list,
      storeCount: list.length,
      storeName: list.map((s: any) => s.name).join('、') || `门店${r.store_id}`,
      storeCode: list.map((s: any) => s.code).filter(Boolean).join(','),
      status: Number(r.status),
      statusName: STATUS_TEXT[Number(r.status)] ?? '未知',
      itemCount: Number(r.item_count || 0),
      operatorName: r.operator_name ?? null,
      auditUserName: r.audit_user_name ?? null,
      auditTime: ymdhms(r.audit_time),
      remark: r.remark ?? null,
      createdAt: ymdhms(r.created_at),
    };
  }
}
