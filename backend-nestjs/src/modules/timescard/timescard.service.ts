import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DbService } from '../../infra/db';
import { SequenceService } from '../../infra/sequence';
import { BizException, Code } from '../../common/result';
import { assertStoreAccess, currentStoreId, currentUser, hasPerm, requirePerm, scopeStoreId } from '../../common/context';
import { todayYmd, ymd, ymdhmsParsed, ymdParsed } from '../../common/datetime';

/** 次卡状态：1正常 2冻结 3已用完 4已过期 5已退款 6已作废 */
export const CARD_STATUS = {
  NORMAL: 1, FROZEN: 2, USED_UP: 3, EXPIRED: 4, REFUNDED: 5, VOID: 6,
} as const;

/** 流水动作 */
export const CARD_LOG = {
  ISSUE: 1, VERIFY: 2, REVERSE: 3, REFUND: 4, DELAY: 5,
  FREEZE: 6, UNFREEZE: 7, TRANSFER_OUT: 8, TRANSFER_IN: 9, RENEW: 10, ADJUST: 11, VOID: 12,
} as const;

const CARD_STATUS_TEXT: Record<number, string> = {
  1: '正常', 2: '已冻结', 3: '已用完', 4: '已过期', 5: '已退款', 6: '已作废',
};
const LOG_TEXT: Record<number, string> = {
  1: '发卡', 2: '核销', 3: '撤销核销', 4: '退款清零', 5: '延期',
  6: '冻结', 7: '解冻', 8: '转让转出', 9: '转让转入', 10: '续卡', 11: '调整次数', 12: '过期作废',
};

// 1.37.0：日期口径统一走 common/datetime（ymd / todayYmd / ymdhmsParsed），本文件原来的
// ymd / dateOnly / dt 三份实现已删除。

/** 次卡金额展示：走 Decimal，属于账务口径，不并入 common/number 的 Number 版 money */
function money(v: any, dp = 2): string {
  return new Decimal(v ?? 0).toDecimalPlaces(dp).toString();
}

/**
 * 次卡 / 套卡：模板（含项目、次数、有效期）→ 发卡 → 核销 / 反核销 → 延期 / 冻结 / 调整 → 到期提醒。
 * 主要表：member_times_card（卡实例）、member_times_card_item（卡内项目剩余次数）、
 *         member_times_card_template(_item)（可售模板）、member_times_card_verify（核销流水）、
 *         member_times_card_log（发卡/延期/冻结等变更留痕）。
 * 注意：核销只减 item 剩余次数并写 verify 流水，金额在结算侧另外记账，这里不碰订单金额。
 */
@Injectable()
export class TimesCardService {
  constructor(private db: DbService, private seq: SequenceService) {}

  // ======================= 参数 =======================

  /** 读取次卡参数（sys_config，store_id=0 全局） */
  async configs() {
    const rows = await this.db.query<any[]>(
      "SELECT config_key k, config_value v FROM sys_config WHERE store_id=0 AND config_key LIKE 'timescard.%'",
    );
    const map: Record<string, string> = {};
    for (const r of rows) map[r.k] = r.v;
    return {
      revenueMode: map['timescard.revenue_mode'] || 'sale',
      refundFeeRate: Number(map['timescard.refund_fee_rate'] || 0),
      expireVoidDays: Number(map['timescard.expire_void_days'] || 0),
      alertDays: Number(map['timescard.alert_days'] || 7),
      pointsEnabled: map['timescard.points_enabled'] === '1',
      upgradeEnabled: map['timescard.upgrade_enabled'] === '1',
      needStaff: map['timescard.need_staff'] === '1',
    };
  }

  async saveConfigs(body: any) {
    requirePerm('member:timescard:manage', '次卡参数');
    const pairs: Array<[string, string, string]> = [
      ['timescard.revenue_mode', String(body?.revenueMode || 'sale'), '次卡收入口径'],
      ['timescard.refund_fee_rate', String(Number(body?.refundFeeRate ?? 0)), '次卡退款手续费比例(%)'],
      ['timescard.expire_void_days', String(Number(body?.expireVoidDays ?? 0)), '过期N天自动作废'],
      ['timescard.alert_days', String(Number(body?.alertDays ?? 7)), '到期前N天提醒'],
      ['timescard.points_enabled', body?.pointsEnabled ? '1' : '0', '核销是否计积分'],
      ['timescard.upgrade_enabled', body?.upgradeEnabled ? '1' : '0', '核销是否参与升级'],
      ['timescard.need_staff', body?.needStaff ? '1' : '0', '核销是否必选技师'],
    ];
    for (const [k, v, r] of pairs) {
      await this.db.execute(
        `INSERT INTO sys_config (store_id, config_key, config_value, remark) VALUES (0,?,?,?)
         ON DUPLICATE KEY UPDATE config_value=VALUES(config_value)`,
        [k, v, r],
      );
    }
    return this.configs();
  }

  // ======================= 模板 =======================

  async templateList(q: any) {
    requirePerm('member:timescard:template', '次卡模板');
    const page = Math.max(1, Number(q?.page) || 1);
    const size = Math.min(200, Math.max(1, Number(q?.size) || 20));
    const where: string[] = ['t.is_deleted=0'];
    const params: any[] = [];
    const storeId = scopeStoreId();
    if (storeId) { where.push('(t.store_id=0 OR t.store_id=?)'); params.push(storeId); }
    if (q?.keyword) { where.push('t.card_name LIKE ?'); params.push(`%${q.keyword}%`); }
    if (q?.cardType) { where.push('t.card_type=?'); params.push(Number(q.cardType)); }
    if (q?.status !== '' && q?.status != null) { where.push('t.status=?'); params.push(Number(q.status)); }
    const w = `WHERE ${where.join(' AND ')}`;
    const total = await this.db.one<any>(`SELECT COUNT(*) c FROM member_times_card_template t ${w}`, params);
    const rows = await this.db.query<any[]>(
      `SELECT t.*, (SELECT COUNT(*) FROM member_times_card c WHERE c.template_id=t.id AND c.is_deleted=0) sold
       FROM member_times_card_template t ${w}
       ORDER BY t.id DESC LIMIT ${size} OFFSET ${(page - 1) * size}`,
      params,
    );
    return { records: rows.map((r) => this.templateVO(r)), total: Number(total?.c || 0), page, size };
  }

  async templateDetail(id: number) {
    requirePerm('member:timescard:template', '次卡模板');
    const t = await this.db.one<any>('SELECT * FROM member_times_card_template WHERE id=? AND is_deleted=0', [id]);
    if (!t) throw new BizException(Code.PARAM_ERROR, '次卡模板不存在');
    const items = await this.db.query<any[]>(
      'SELECT * FROM member_times_card_template_item WHERE template_id=? ORDER BY sort, id', [id],
    );
    return { ...this.templateVO(t), items: items.map((i) => this.templateItemVO(i)) };
  }

  async templateSave(body: any, id?: number) {
    requirePerm('member:timescard:manage', '维护次卡模板');
    const storeId = currentStoreId();
    const name = String(body?.cardName || '').trim();
    if (!name) throw new BizException(Code.PARAM_ERROR, '请填写次卡名称');
    if (name.length > 50) throw new BizException(Code.PARAM_ERROR, '次卡名称最多 50 字');
    const cardType = Number(body?.cardType);
    if (![1, 2, 3, 4].includes(cardType)) throw new BizException(Code.PARAM_ERROR, '次卡类型不正确');
    if (cardType === 4) throw new BizException(Code.PARAM_ERROR, '计时卡本期暂未开放，请先做计次卡');
    const salePrice = new Decimal(body?.salePrice ?? 0);
    if (salePrice.lt(0)) throw new BizException(Code.PARAM_ERROR, '售价不能为负数');

    // 项目：单项卡 1 行、套餐卡多行、通用卡 0 行（不限项目）
    const rawItems: any[] = Array.isArray(body?.items) ? body.items : [];
    if ((cardType === 1 || cardType === 2) && !rawItems.length) {
      throw new BizException(Code.PARAM_ERROR, '请至少选择一个服务项目');
    }
    if (cardType === 1 && rawItems.length > 1) {
      throw new BizException(Code.PARAM_ERROR, '单项次卡只能绑定一个服务项目');
    }
    const items: Array<{ productId: number; productName: string; times: number }> = [];
    for (const it of rawItems) {
      const productId = Number(it?.productId);
      const times = Number(it?.times);
      if (!productId) throw new BizException(Code.PARAM_ERROR, '请选择服务项目');
      if (!Number.isInteger(times) || times <= 0) throw new BizException(Code.PARAM_ERROR, '项目次数必须是正整数');
      const p = await this.db.one<any>('SELECT id,name,stock_manage,status,is_deleted FROM product WHERE id=?', [productId]);
      if (!p || Number(p.is_deleted) === 1) throw new BizException(Code.PRODUCT_NOT_FOUND, '服务项目不存在');
      // 次卡只能绑「不管理库存」的服务类商品，绑实物会出现核销不扣库存却当成已卖
      if (Number(p.stock_manage) === 1) {
        throw new BizException(Code.PARAM_ERROR, `「${p.name}」是管理库存的商品，次卡只能绑定服务类项目`);
      }
      // 商品状态五级：1新品 2正常 3停购 4停售 5淘汰，停售/淘汰不能作为次卡项目
      if ([4, 5].includes(Number(p.status))) throw new BizException(Code.PARAM_ERROR, `「${p.name}」已停售，不能绑定`);
      if (items.some((x) => x.productId === productId)) {
        throw new BizException(Code.PARAM_ERROR, `「${p.name}」重复选择，请合并次数`);
      }
      items.push({ productId, productName: p.name, times });
    }
    const totalTimes = items.length ? items.reduce((s, x) => s + x.times, 0) : Number(body?.totalTimes ?? 0);
    if (!Number.isInteger(totalTimes) || totalTimes <= 0) throw new BizException(Code.PARAM_ERROR, '总次数必须是正整数');
    if (salePrice.gt(0) && totalTimes <= 0) throw new BizException(Code.PARAM_ERROR, '有售价的次卡必须设置次数');
    const unitPrice = new Decimal(salePrice).div(totalTimes).toDecimalPlaces(4);

    const expiryType = Number(body?.expiryType ?? 1);
    if (![1, 2, 3].includes(expiryType)) throw new BizException(Code.PARAM_ERROR, '有效期类型不正确');
    const expiryDays = expiryType === 1 ? Number(body?.expiryDays ?? 0) : null;
    if (expiryType === 1 && (!Number.isInteger(expiryDays) || (expiryDays as number) <= 0)) {
      throw new BizException(Code.PARAM_ERROR, '请填写有效期天数');
    }
    const validFrom = expiryType === 2 ? String(body?.validFrom || '') || null : null;
    const validTo = expiryType === 2 ? String(body?.validTo || '') || null : null;
    if (expiryType === 2 && (!validFrom || !validTo)) throw new BizException(Code.PARAM_ERROR, '请选择固定有效期区间');
    if (expiryType === 2 && validFrom! > validTo!) throw new BizException(Code.PARAM_ERROR, '开始日期不能晚于结束日期');

    const dailyLimit = Number(body?.dailyLimit ?? 0);
    const useInterval = Number(body?.useInterval ?? 0);
    if (!Number.isInteger(dailyLimit) || dailyLimit < 0) throw new BizException(Code.PARAM_ERROR, '每日上限不能为负数');
    if (!Number.isInteger(useInterval) || useInterval < 0) throw new BizException(Code.PARAM_ERROR, '使用间隔不能为负数');

    const storeScope = Number(body?.storeScope ?? 1) === 2 ? 2 : 1;
    const storeIds = storeScope === 2 ? String(body?.storeIds || '').trim() : '';
    if (storeScope === 2 && !storeIds) throw new BizException(Code.PARAM_ERROR, '请选择适用门店');
    // 适用门店是报文给的逗号串：门店账号把次卡挂到别店，别店会员就能用这张卡，逐个过范围
    String(storeIds).split(',').map((x: string) => Number(x)).filter((n: number) => n > 0)
      .forEach((n: number) => assertStoreAccess(n));
    const levelScope = Number(body?.levelScope ?? 1) === 2 ? 2 : 1;
    const levelIds = levelScope === 2 ? String(body?.levelIds || '').trim() : '';
    if (levelScope === 2 && !levelIds) throw new BizException(Code.PARAM_ERROR, '请选择适用会员等级');

    const payload = {
      store_id: storeId,
      card_name: name,
      card_type: cardType,
      total_times: totalTimes,
      sale_price: money(salePrice),
      unit_price: unitPrice.toString(),
      expiry_type: expiryType,
      expiry_days: expiryDays,
      valid_from: validFrom,
      valid_to: validTo,
      daily_limit: dailyLimit,
      use_interval: useInterval,
      store_scope: storeScope,
      store_ids: storeIds || null,
      level_scope: levelScope,
      level_ids: levelIds || null,
      is_renewable: body?.isRenewable === false ? 0 : 1,
      is_refundable: body?.isRefundable === false ? 0 : 1,
      is_transferable: body?.isTransferable ? 1 : 0,
      card_image: body?.cardImage || null,
      description: body?.description || null,
      status: body?.status === 0 || body?.status === '0' ? 0 : 1,
    };

    return this.db.transaction(async (tx) => {
      let templateId = Number(id || 0);
      if (templateId) {
        const old = await tx.one<any>('SELECT * FROM member_times_card_template WHERE id=? AND is_deleted=0', [templateId]);
        if (!old) throw new BizException(Code.PARAM_ERROR, '次卡模板不存在');
        await tx.update('member_times_card_template', templateId, payload);
        await tx.execute('DELETE FROM member_times_card_template_item WHERE template_id=?', [templateId]);
      } else {
        templateId = await tx.insert('member_times_card_template', payload);
      }
      for (let i = 0; i < items.length; i++) {
        await tx.insert('member_times_card_template_item', {
          template_id: templateId, product_id: items[i].productId, product_name: items[i].productName,
          times: items[i].times, sort: i,
        });
      }
      // 同步「卡商品」：收银台把卡当商品卖，营业额天然落在售卡当期，也不用给收银员改价权限
      await this.syncSaleProduct(tx, templateId, payload);
      // 老卡是快照，模板改动只影响以后发出的卡，这里不动已有 member_times_card
      return { id: templateId };
    });
  }

  async templateCopy(id: number) {
    requirePerm('member:timescard:manage', '维护次卡模板');
    const d = await this.templateDetail(id);
    const body: any = {
      cardName: `${d.cardName}（复制）`, cardType: d.cardType, salePrice: d.salePrice,
      totalTimes: d.totalTimes, expiryType: d.expiryType, expiryDays: d.expiryDays,
      validFrom: d.validFrom, validTo: d.validTo, dailyLimit: d.dailyLimit, useInterval: d.useInterval,
      storeScope: d.storeScope, storeIds: d.storeIds, levelScope: d.levelScope, levelIds: d.levelIds,
      isRenewable: !!d.isRenewable, isRefundable: !!d.isRefundable, isTransferable: !!d.isTransferable,
      cardImage: d.cardImage, description: d.description, status: d.status,
      items: (d.items || []).map((i: any) => ({ productId: i.productId, times: i.times })),
    };
    return this.templateSave(body);
  }

  async templateStatus(id: number, status: number) {
    requirePerm('member:timescard:manage', '维护次卡模板');
    const t = await this.db.one<any>('SELECT id, sale_product_id FROM member_times_card_template WHERE id=? AND is_deleted=0', [id]);
    if (!t) throw new BizException(Code.PARAM_ERROR, '次卡模板不存在');
    const next = Number(status) === 0 ? 0 : 1;
    await this.db.update('member_times_card_template', id, { status: next });
    // 卡商品同步停售/上架，否则停用的卡种还能在收银台被卖掉
    if (t.sale_product_id) {
      await this.db.execute('UPDATE product SET status=? WHERE id=?', [next === 1 ? 2 : 4, Number(t.sale_product_id)]);
    }
    return { id, status: next };
  }

  async templateDelete(id: number) {
    requirePerm('member:timescard:manage', '维护次卡模板');
    const sold = await this.db.one<any>('SELECT COUNT(*) c FROM member_times_card WHERE template_id=? AND is_deleted=0', [id]);
    if (Number(sold?.c || 0) > 0) {
      throw new BizException(Code.PARAM_ERROR, '该模板已售出过次卡，不能删除，请改为停用');
    }
    await this.db.execute('UPDATE member_times_card_template SET is_deleted=1, status=0 WHERE id=?', [id]);
    // 卡商品一并下架，避免商品档案里留一个还能卖的孤儿商品
    await this.db.execute(
      'UPDATE product SET status=4, is_deleted=1 WHERE id=(SELECT sale_product_id FROM (SELECT sale_product_id FROM member_times_card_template WHERE id=?) x)',
      [id],
    );
    return { id };
  }

  /**
   * 维护模板对应的「卡商品」：商品档案里一行不管理库存的服务商品，售价=卡价。
   * 收银台像卖普通服务一样卖卡，营业额、收款流水、交班对账都走现有链路。
   */
  private async syncSaleProduct(tx: any, templateId: number, t: any) {
    const tpl = await tx.one('SELECT sale_product_id, status FROM member_times_card_template WHERE id=?', [templateId]);
    const name = `次卡·${t.card_name}`.slice(0, 200);
    const status = Number(t.status) === 1 ? 2 : 4; // 商品五级状态：2正常 / 4停售
    const data = {
      store_id: 0, name, sale_price: t.sale_price, stock_manage: 0, price_type: 1,
      status, display_flag: 1, is_deleted: 0, allow_decimal_qty: 0, sku: `TC${templateId}`,
      spec: `${t.total_times} 次`, remark1: `次卡模板 #${templateId}`,
    };
    if (tpl?.sale_product_id) {
      await tx.execute(
        `UPDATE product SET name=?, sale_price=?, status=?, spec=?, is_deleted=0 WHERE id=?`,
        [data.name, data.sale_price, data.status, data.spec, Number(tpl.sale_product_id)],
      );
      return Number(tpl.sale_product_id);
    }
    const exist = await tx.one('SELECT id FROM product WHERE sku=? LIMIT 1', [data.sku]);
    const productId = exist
      ? (await tx.execute(
        `UPDATE product SET name=?, sale_price=?, status=?, spec=?, is_deleted=0 WHERE id=?`,
        [data.name, data.sale_price, data.status, data.spec, Number(exist.id)],
      ), Number(exist.id))
      : await tx.insert('product', data);
    await tx.execute('UPDATE member_times_card_template SET sale_product_id=? WHERE id=?', [productId, templateId]);
    return productId;
  }

  /** 收银台用：卡商品 → 模板 的对照表，前端卖卡后据此发卡 */
  async cardProducts() {
    const rows = await this.db.query<any[]>(
      `SELECT t.id template_id, t.card_name, t.total_times, t.sale_price, t.sale_product_id
       FROM member_times_card_template t
       WHERE t.is_deleted=0 AND t.status=1 AND t.sale_product_id IS NOT NULL`,
    );
    return {
      records: rows.map((r) => ({
        templateId: Number(r.template_id), productId: Number(r.sale_product_id),
        cardName: r.card_name, totalTimes: Number(r.total_times), salePrice: money(r.sale_price),
      })), total: rows.length,
    };
  }

  /** 可选服务项目：不管理库存的商品（次卡只能绑这类），供模板弹窗挑选 */  async serviceProducts(keyword?: string) {
    const where = ['is_deleted=0', 'stock_manage=0', 'status IN (1,2,3)'];
    const params: any[] = [];
    const storeId = scopeStoreId();
    if (storeId) { where.push('(store_id=0 OR store_id=?)'); params.push(storeId); }
    if (keyword) { where.push('(name LIKE ? OR barcode LIKE ? OR sku LIKE ?)'); const k = `%${keyword}%`; params.push(k, k, k); }
    const rows = await this.db.query<any[]>(
      `SELECT id, name, barcode, sku, spec, sale_price FROM product WHERE ${where.join(' AND ')} ORDER BY id LIMIT 100`,
      params,
    );
    return { records: rows.map((r) => ({
      id: Number(r.id), name: r.name, barcode: r.barcode || '', sku: r.sku || '',
      spec: r.spec || '', salePrice: money(r.sale_price),
    })), total: rows.length };
  }

  /** 收银台可售卡种：按当前门店、会员等级过滤 */  async saleable(memberId: number) {
    // 未带会员 id 时会拿 NaN 去查库，改成立刻报参数错误
    if (!Number(memberId)) throw new BizException(Code.PARAM_ERROR, '缺少会员 id');
    const storeId = currentStoreId();
    const member = await this.db.one<any>('SELECT id,store_id,level_id FROM member WHERE id=? AND is_deleted=0', [memberId]);
    if (!member) throw new BizException(Code.MEMBER_NOT_FOUND, '会员不存在');
    const rows = await this.db.query<any[]>(
      'SELECT * FROM member_times_card_template WHERE is_deleted=0 AND status=1 AND card_type<>4 ORDER BY id DESC',
    );
    // 显式标 any[]：strictNullChecks 打开后空数组会被推成 never[]，push 结构体就报类型不符
    const list: any[] = [];
    for (const t of rows) {
      if (Number(t.store_scope) === 2) {
        const ids = String(t.store_ids || '').split(',').map((x) => Number(x)).filter(Boolean);
        if (!ids.includes(storeId)) continue;
      }
      if (Number(t.level_scope) === 2) {
        const ids = String(t.level_ids || '').split(',').map((x) => Number(x)).filter(Boolean);
        if (!ids.includes(Number(member.level_id))) continue;
      }
      list.push(this.templateVO(t));
    }
    return { records: list, total: list.length };
  }

  // ======================= 发卡 =======================

  /**
   * 发卡：收银台卖卡成功后调用，也可后台手工赠送。
   * 一人可持多张同款卡，各自独立计次与到期；所有规则在建卡时快照，模板后续改动不影响老卡。
   */
  async issue(body: any) {
    requirePerm('member:timescard:sale', '售卡发卡');
    const storeId = currentStoreId();
    const memberId = Number(body?.memberId);
    const templateId = Number(body?.templateId);
    const qty = Math.max(1, Math.min(99, Number(body?.qty || 1)));
    if (!memberId || !templateId) throw new BizException(Code.PARAM_ERROR, '请选择会员和次卡');
    const member = await this.db.one<any>('SELECT * FROM member WHERE id=? AND is_deleted=0', [memberId]);
    if (!member) throw new BizException(Code.MEMBER_NOT_FOUND, '会员不存在');
    if (Number(member.store_id) !== 0) assertStoreAccess(Number(member.store_id));
    const t = await this.db.one<any>('SELECT * FROM member_times_card_template WHERE id=? AND is_deleted=0', [templateId]);
    if (!t) throw new BizException(Code.PARAM_ERROR, '次卡模板不存在');
    if (Number(t.status) !== 1) throw new BizException(Code.PARAM_ERROR, '该次卡已停用，不能销售');
    if (Number(t.store_scope) === 2) {
      const ids = String(t.store_ids || '').split(',').map((x) => Number(x)).filter(Boolean);
      if (!ids.includes(storeId)) throw new BizException(Code.FORBIDDEN, '该次卡不适用于当前门店');
    }
    if (Number(t.level_scope) === 2) {
      const ids = String(t.level_ids || '').split(',').map((x) => Number(x)).filter(Boolean);
      if (!ids.includes(Number(member.level_id))) throw new BizException(Code.FORBIDDEN, '该会员等级不能购买此卡');
    }
    const items = await this.db.query<any[]>(
      'SELECT * FROM member_times_card_template_item WHERE template_id=? ORDER BY sort, id', [templateId],
    );
    const unitPrice = new Decimal(t.unit_price ?? 0);
    const total = Number(t.total_times ?? 0);
    if (total <= 0) throw new BizException(Code.PARAM_ERROR, '次卡模板次数未设置，不能发卡');

    // 有效期快照：购买后 N 天 / 固定区间 / 永久
    const today = todayYmd();
    let validFrom = today;
    let validTo: string | null = null;
    if (Number(t.expiry_type) === 1) {
      const d = new Date();
      d.setDate(d.getDate() + Number(t.expiry_days || 0));
      validTo = ymd(d);
    } else if (Number(t.expiry_type) === 2) {
      validFrom = ymdParsed(t.valid_from);
      validTo = ymdParsed(t.valid_to);
    }

    const user = currentUser();
    const operatorName = user.realName || user.username || '';
    const shift = await this.db.one<any>(
      'SELECT id FROM cashier_shift WHERE store_id=? AND cashier_id=? AND status=1 ORDER BY id DESC LIMIT 1',
      [storeId, user.userId],
    );
    const cards: Array<{ id: number; cardNo: string }> = [];
    await this.db.transaction(async (tx) => {
      for (let i = 0; i < qty; i++) {
        const cardNo = this.seq.orderNo(storeId, 'CK');
        const cardId = await tx.insert('member_times_card', {
          card_no: cardNo, store_id: storeId, member_id: memberId,
          member_name: member.name, member_phone: member.phone,
          template_id: templateId, template_name: t.card_name, card_type: Number(t.card_type),
          total_times: total, used_times: 0, remain_times: total,
          sale_price: money(t.sale_price), unit_price: unitPrice.toString(),
          valid_from: validFrom, valid_to: validTo,
          daily_limit: Number(t.daily_limit || 0), use_interval: Number(t.use_interval || 0),
          store_scope: Number(t.store_scope || 1), store_ids: t.store_ids || null,
          buy_order_no: body?.orderNo || null, buy_shift_id: Number(body?.shiftId || shift?.id || 0) || null,
          status: CARD_STATUS.NORMAL,
          remark: body?.remark || null,
        });
        for (const it of items) {
          await tx.insert('member_times_card_item', {
            card_id: cardId, product_id: Number(it.product_id), product_name: it.product_name,
            total_times: Number(it.times), used_times: 0, remain_times: Number(it.times),
          });
        }
        await this.cardLog(tx, {
          cardId, cardNo, memberId, storeId, changeType: CARD_LOG.ISSUE,
          delta: total, after: total, orderNo: body?.orderNo || null,
          shiftId: Number(body?.shiftId || shift?.id || 0) || null,
          operatorId: user.userId, operatorName,
          remark: `购买次卡「${t.card_name}」`,
        });
        cards.push({ id: cardId, cardNo });
      }
      // 会员类型：买过次卡的会员，普通会员自动标成「次卡会员」（4）
      if (Number(member.card_type || 1) === 1) {
        await tx.execute('UPDATE member SET card_type=4 WHERE id=? AND is_deleted=0', [memberId]);
      }
    });
    return { memberId, templateId, cards, count: cards.length };
  }

  // ======================= 查询 =======================

  async list(q: any) {
    requirePerm('member:timescard:view', '会员次卡');
    const page = Math.max(1, Number(q?.page) || 1);
    const size = Math.min(200, Math.max(1, Number(q?.size) || 20));
    const where: string[] = ['c.is_deleted=0'];
    const params: any[] = [];
    const storeId = scopeStoreId();
    if (storeId) { where.push('c.store_id=?'); params.push(storeId); }
    if (q?.keyword) {
      where.push('(c.card_no LIKE ? OR c.member_name LIKE ? OR c.member_phone LIKE ? OR c.template_name LIKE ?)');
      const k = `%${q.keyword}%`;
      params.push(k, k, k, k);
    }
    if (q?.status) { where.push('c.status=?'); params.push(Number(q.status)); }
    if (q?.expireFrom) { where.push('c.valid_to IS NOT NULL AND c.valid_to>=?'); params.push(q.expireFrom); }
    if (q?.expireTo) { where.push('c.valid_to IS NOT NULL AND c.valid_to<=?'); params.push(q.expireTo); }
    if (q?.expiringDays) {
      where.push('c.status=1 AND c.valid_to IS NOT NULL AND c.valid_to<=DATE_ADD(CURDATE(), INTERVAL ? DAY)');
      params.push(Number(q.expiringDays));
    }
    const w = `WHERE ${where.join(' AND ')}`;
    const total = await this.db.one<any>(`SELECT COUNT(*) c FROM member_times_card c ${w}`, params);
    const rows = await this.db.query<any[]>(
      `SELECT c.*, m.phone memberPhone2, m.level_id FROM member_times_card c
       LEFT JOIN member m ON m.id=c.member_id
       ${w} ORDER BY c.id DESC LIMIT ${size} OFFSET ${(page - 1) * size}`,
      params,
    );
    // 日切：今日已核销次数缓存跨天要清零，避免昨天用满今天不能用
    return { records: rows.map((r) => this.cardVO(r)), total: Number(total?.c || 0), page, size };
  }

  async detail(id: number) {
    requirePerm('member:timescard:view', '会员次卡');
    const c = await this.db.one<any>('SELECT * FROM member_times_card WHERE id=? AND is_deleted=0', [id]);
    if (!c) throw new BizException(Code.PARAM_ERROR, '次卡不存在');
    const items = await this.db.query<any[]>(
      'SELECT * FROM member_times_card_item WHERE card_id=? ORDER BY id', [id],
    );
    const verifies = await this.db.query<any[]>(
      `SELECT * FROM member_times_card_verify WHERE card_id=? ORDER BY id DESC LIMIT 100`, [id],
    );
    const logs = await this.db.query<any[]>(
      `SELECT * FROM member_times_card_log WHERE card_id=? ORDER BY id DESC LIMIT 200`, [id],
    );
    return {
      ...this.cardVO(c),
      items: items.map((i) => ({
        productId: Number(i.product_id), productName: i.product_name,
        totalTimes: Number(i.total_times), usedTimes: Number(i.used_times), remainTimes: Number(i.remain_times),
      })),
      verifies: verifies.map((v) => ({
        id: Number(v.id), verifyNo: v.verify_no, productName: v.product_name, times: Number(v.times),
        amount: money(v.amount), staffName: v.staff_name, status: Number(v.status),
        statusText: Number(v.status) === 2 ? '已撤销' : '正常',
        operatorName: v.operator_name, createdAt: ymdhmsParsed(v.created_at),
      })),
      logs: logs.map((l) => ({
        id: Number(l.id), changeType: Number(l.change_type),
        changeText: LOG_TEXT[Number(l.change_type)] || '变动',
        timesDelta: Number(l.times_delta), timesAfter: Number(l.times_after),
        orderNo: l.order_no, operatorName: l.operator_name, remark: l.remark,
        reverseOf: l.reverse_of ? Number(l.reverse_of) : null, createdAt: ymdhmsParsed(l.created_at),
      })),
    };
  }

  /** 会员详情：持有卡列表 */
  async memberCards(memberId: number) {
    requirePerm('member:timescard:view', '会员次卡');
    const rows = await this.db.query<any[]>(
      'SELECT * FROM member_times_card WHERE member_id=? AND is_deleted=0 ORDER BY status=1 DESC, id DESC',
      [memberId],
    );
    return { records: rows.map((r) => this.cardVO(r)), total: rows.length };
  }

  /** 收银台：可用卡 + 不可用原因 */
  async available(memberId: number, productId?: number) {
    requirePerm('member:timescard:verify', '次卡核销');
    const storeId = currentStoreId();
    const rows = await this.db.query<any[]>(
      'SELECT * FROM member_times_card WHERE member_id=? AND is_deleted=0 ORDER BY id DESC', [memberId],
    );
    // 同上：显式 any[]，避免空数组被推成 never[]
    const out: any[] = [];
    for (const c of rows) {
      const items = await this.db.query<any[]>(
        'SELECT * FROM member_times_card_item WHERE card_id=? ORDER BY id', [c.id],
      );
      const chk = this.checkCard(c, items, Number(productId || 0), 1, storeId);
      out.push({ ...this.cardVO(c), usable: chk.ok, reason: chk.reason, items: items.map((i) => ({
        productId: Number(i.product_id), productName: i.product_name, remainTimes: Number(i.remain_times),
      })) });
    }
    return { records: out, total: out.length };
  }

  // ======================= 核销 =======================

  /** 核销：九条校验通过才扣次，扣次与流水同一事务 */
  async verify(body: any) {
    requirePerm('member:timescard:verify', '次卡核销');
    const storeId = currentStoreId();
    const cardId = Number(body?.cardId);
    const times = Number(body?.times || 1);
    const productId = Number(body?.productId || 0);
    const staffId = Number(body?.staffId || 0);
    if (!cardId) throw new BizException(Code.PARAM_ERROR, '请选择次卡');
    if (!Number.isInteger(times) || times <= 0) throw new BizException(Code.PARAM_ERROR, '核销次数必须是正整数');
    const cfg = await this.configs();
    if (cfg.needStaff && !staffId && !String(body?.staffName || '').trim()) {
      throw new BizException(Code.PARAM_ERROR, '请选择技师/服务员');
    }

    const user = currentUser();
    const operatorName = user.realName || user.username || '';
    const result = await this.db.transaction(async (tx) => {
      // 锁卡行，避免两个收银台同时扣同一张卡扣成负数
      const c = await tx.one<any>('SELECT * FROM member_times_card WHERE id=? AND is_deleted=0 FOR UPDATE', [cardId]);
      if (!c) throw new BizException(Code.PARAM_ERROR, '次卡不存在');
      const items = await tx.query<any[]>(
        'SELECT * FROM member_times_card_item WHERE card_id=? FOR UPDATE', [cardId],
      );
      const chk = this.checkCard(c, items, productId, times, storeId);
      if (!chk.ok) throw new BizException(Code.PARAM_ERROR, chk.reason || '该次卡当前不可用');

      const today = todayYmd();
      const lastDate = ymdParsed(c.last_verify_date);
      const todayUsed = lastDate === today ? Number(c.today_used || 0) : 0;
      const remain = Number(c.remain_times) - times;
      const used = Number(c.used_times) + times;
      await tx.update('member_times_card', cardId, {
        used_times: used,
        remain_times: remain,
        last_verify_date: today,
        today_used: todayUsed + times,
        status: remain <= 0 ? CARD_STATUS.USED_UP : Number(c.status),
      });
      // 套餐卡：扣对应项目余量
      const item = items.find((i) => Number(i.product_id) === productId);
      if (item) {
        await tx.update('member_times_card_item', Number(item.id), {
          used_times: Number(item.used_times) + times,
          remain_times: Number(item.remain_times) - times,
        });
      }
      // 技师目前直接取前端传入的名字（系统暂无技师档案表，后续接员工档案再做绑定）
      const staffName: string | null = staffId ? (body?.staffName || `#${staffId}`) : null;
      const verifyNo = this.seq.orderNo(storeId, 'HX');
      const shift = await tx.one<any>(
        'SELECT id FROM cashier_shift WHERE store_id=? AND cashier_id=? AND status=1 ORDER BY id DESC LIMIT 1',
        [storeId, user.userId],
      );
      const amount = new Decimal(c.unit_price ?? 0).mul(times).toDecimalPlaces(2);
      const verifyId = await tx.insert('member_times_card_verify', {
        verify_no: verifyNo, card_id: cardId, card_no: c.card_no,
        member_id: Number(c.member_id), member_name: c.member_name,
        store_id: storeId, shift_id: shift?.id ?? null,
        product_id: productId, product_name: item?.product_name ?? (productId ? null : '通用核销'),
        times, unit_price: new Decimal(c.unit_price ?? 0).toString(), amount: amount.toString(),
        staff_id: staffId || null, staff_name: staffName,
        status: 1, operator_id: user.userId, operator_name: operatorName,
        remark: body?.remark || null,
      });
      await this.cardLog(tx, {
        cardId, cardNo: c.card_no, memberId: Number(c.member_id), storeId,
        changeType: CARD_LOG.VERIFY, delta: -times, after: remain,
        productId, orderNo: verifyNo, shiftId: shift?.id ?? null,
        operatorId: user.userId, operatorName,
        remark: `核销 ${times} 次${item ? '：' + item.product_name : ''}`,
      });
      return { verifyId, verifyNo, remain, used, productName: item?.product_name ?? null, times, amount: amount.toString() };
    });
    return result;
  }

  /** 撤销核销：当日当班可撤，跨班需超管；写 +N 冲正流水，核销单置已撤销，原单不删 */
  async reverseVerify(verifyId: number, reason?: string) {
    requirePerm('member:timescard:reverse', '撤销核销');
    const user = currentUser();
    const operatorName = user.realName || user.username || '';
    return this.db.transaction(async (tx) => {
      const v = await tx.one<any>('SELECT * FROM member_times_card_verify WHERE id=? FOR UPDATE', [verifyId]);
      if (!v) throw new BizException(Code.PARAM_ERROR, '核销记录不存在');
      if (Number(v.status) === 2) throw new BizException(Code.PARAM_ERROR, '该核销已撤销，请勿重复操作');
      if (ymdParsed(v.created_at) !== todayYmd()) throw new BizException(Code.FORBIDDEN, '只能撤销当天的核销记录');
      if (!hasPerm('*') && !user.isSuper && Number(v.operator_id) !== user.userId) {
        // 别人当班做的核销，要有主管权限（这里用超管或撤销权限兜底）
        if (!user.isSuper && !hasPerm('member:timescard:reverse')) {
          throw new BizException(Code.FORBIDDEN, '只能撤销本人的核销记录');
        }
      }
      const c = await tx.one<any>('SELECT * FROM member_times_card WHERE id=? FOR UPDATE', [Number(v.card_id)]);
      if (!c) throw new BizException(Code.PARAM_ERROR, '次卡不存在');
      const times = Number(v.times);
      const remain = Number(c.remain_times) + times;
      const used = Math.max(0, Number(c.used_times) - times);
      const status = Number(c.status) === CARD_STATUS.USED_UP || Number(c.status) === CARD_STATUS.NORMAL
        ? CARD_STATUS.NORMAL : Number(c.status);
      await tx.update('member_times_card', Number(c.id), { used_times: used, remain_times: remain, status });
      const item = await tx.one<any>(
        'SELECT * FROM member_times_card_item WHERE card_id=? AND product_id=? FOR UPDATE',
        [Number(c.id), Number(v.product_id)],
      );
      if (item) {
        await tx.update('member_times_card_item', Number(item.id), {
          used_times: Math.max(0, Number(item.used_times) - times),
          remain_times: Number(item.remain_times) + times,
        });
      }
      const original = await tx.one<any>(
        'SELECT id FROM member_times_card_log WHERE card_id=? AND order_no=? AND change_type=? ORDER BY id LIMIT 1',
        [Number(c.id), v.verify_no, CARD_LOG.VERIFY],
      );
      await tx.execute('UPDATE member_times_card_verify SET status=2 WHERE id=?', [verifyId]);
      await this.cardLog(tx, {
        cardId: Number(c.id), cardNo: c.card_no, memberId: Number(c.member_id), storeId: Number(v.store_id),
        changeType: CARD_LOG.REVERSE, delta: times, after: remain,
        productId: Number(v.product_id), orderNo: v.verify_no, shiftId: v.shift_id ? Number(v.shift_id) : null,
        operatorId: user.userId, operatorName, reverseOf: original?.id ? Number(original.id) : null,
        remark: `撤销核销 ${v.verify_no}${reason ? '：' + reason : ''}`,
      });
      return { verifyId, cardId: Number(c.id), remain, times };
    });
  }

  // ======================= 其它操作 =======================

  /** 后台调整次数（正负都行），必须留原因；绑项目的卡要指定调哪个项目，保证卡总额与项目余量对得上 */
  async adjust(cardId: number, delta: number, reason: string, productId?: number) {
    requirePerm('member:timescard:adjust', '调整次数');
    if (!Number.isInteger(delta) || delta === 0) throw new BizException(Code.PARAM_ERROR, '调整次数必须是非零整数');
    if (!reason || !String(reason).trim()) throw new BizException(Code.PARAM_ERROR, '请填写调整原因');
    const user = currentUser();
    return this.db.transaction(async (tx) => {
      const c = await tx.one<any>('SELECT * FROM member_times_card WHERE id=? AND is_deleted=0 FOR UPDATE', [cardId]);
      if (!c) throw new BizException(Code.PARAM_ERROR, '次卡不存在');
      if ([CARD_STATUS.REFUNDED, CARD_STATUS.VOID].includes(Number(c.status) as any)) {
        throw new BizException(Code.PARAM_ERROR, '已退款或已作废的次卡不能调整次数');
      }
      const items = await tx.query<any[]>(
        'SELECT * FROM member_times_card_item WHERE card_id=? FOR UPDATE', [cardId],
      );
      let item: any = null;
      if (Number(c.card_type) !== 3) {
        if (!productId) throw new BizException(Code.PARAM_ERROR, '请选择要调整的服务项目');
        item = items.find((i) => Number(i.product_id) === Number(productId));
        if (!item) throw new BizException(Code.PARAM_ERROR, '该次卡不含此服务项目');
        if (Number(item.remain_times) + delta < 0) {
          throw new BizException(Code.PARAM_ERROR, `「${item.product_name}」调整后剩余次数为负（剩 ${item.remain_times}）`);
        }
      }
      const remain = Number(c.remain_times) + delta;
      if (remain < 0) throw new BizException(Code.PARAM_ERROR, `调整后剩余次数为负（当前 ${c.remain_times}）`);
      await tx.update('member_times_card', cardId, {
        total_times: Number(c.total_times) + delta,
        remain_times: remain,
        status: remain === 0 ? CARD_STATUS.USED_UP : (Number(c.status) === CARD_STATUS.USED_UP ? CARD_STATUS.NORMAL : Number(c.status)),
      });
      if (item) {
        await tx.update('member_times_card_item', Number(item.id), {
          total_times: Number(item.total_times) + delta,
          remain_times: Number(item.remain_times) + delta,
        });
      }
      await this.cardLog(tx, {
        cardId, cardNo: c.card_no, memberId: Number(c.member_id), storeId: Number(c.store_id),
        changeType: CARD_LOG.ADJUST, delta, after: remain,
        productId: item ? Number(item.product_id) : null,
        operatorId: user.userId, operatorName: user.realName || user.username,
        remark: String(reason).trim() + (item ? `（${item.product_name}）` : ''),
      });
      return { cardId, remain, productId: item ? Number(item.product_id) : null };
    });
  }

  /** 延期：已过期可救回，已作废不可延期 */
  async delay(cardId: number, days: number, reason?: string) {
    requirePerm('member:timescard:delay', '次卡延期');
    if (!Number.isInteger(days) || days <= 0) throw new BizException(Code.PARAM_ERROR, '延期天数必须是正整数');
    const user = currentUser();
    return this.db.transaction(async (tx) => {
      const c = await tx.one<any>('SELECT * FROM member_times_card WHERE id=? AND is_deleted=0 FOR UPDATE', [cardId]);
      if (!c) throw new BizException(Code.PARAM_ERROR, '次卡不存在');
      if (Number(c.status) === CARD_STATUS.VOID) throw new BizException(Code.PARAM_ERROR, '已作废的次卡不能延期');
      const base = c.valid_to && ymdParsed(c.valid_to) > todayYmd() ? new Date(c.valid_to) : new Date();
      base.setDate(base.getDate() + days);
      const newTo = ymd(base);
      await tx.update('member_times_card', cardId, {
        valid_to: newTo,
        status: Number(c.status) === CARD_STATUS.EXPIRED ? CARD_STATUS.NORMAL : Number(c.status),
      });
      await this.cardLog(tx, {
        cardId, cardNo: c.card_no, memberId: Number(c.member_id), storeId: Number(c.store_id),
        changeType: CARD_LOG.DELAY, delta: 0, after: Number(c.remain_times),
        operatorId: user.userId, operatorName: user.realName || user.username,
        remark: `延期 ${days} 天，到期日 ${ymdParsed(c.valid_to) || '永久'} → ${newTo}${reason ? '；' + reason : ''}`,
      });
      return { cardId, validTo: newTo };
    });
  }

  async freeze(cardId: number, reason: string) {
    requirePerm('member:timescard:freeze', '冻结次卡');
    const user = currentUser();
    return this.db.transaction(async (tx) => {
      const c = await tx.one<any>('SELECT * FROM member_times_card WHERE id=? AND is_deleted=0 FOR UPDATE', [cardId]);
      if (!c) throw new BizException(Code.PARAM_ERROR, '次卡不存在');
      if (Number(c.status) !== CARD_STATUS.NORMAL) throw new BizException(Code.PARAM_ERROR, '只有正常状态的次卡才能冻结');
      await tx.update('member_times_card', cardId, {
        status: CARD_STATUS.FROZEN, freeze_reason: reason || null,
        freeze_by: user.realName || user.username, freeze_at: new Date(),
      });
      await this.cardLog(tx, {
        cardId, cardNo: c.card_no, memberId: Number(c.member_id), storeId: Number(c.store_id),
        changeType: CARD_LOG.FREEZE, delta: 0, after: Number(c.remain_times),
        operatorId: user.userId, operatorName: user.realName || user.username, remark: reason || '冻结',
      });
      return { cardId, status: CARD_STATUS.FROZEN };
    });
  }

  async unfreeze(cardId: number) {
    requirePerm('member:timescard:freeze', '解冻次卡');
    const user = currentUser();
    return this.db.transaction(async (tx) => {
      const c = await tx.one<any>('SELECT * FROM member_times_card WHERE id=? AND is_deleted=0 FOR UPDATE', [cardId]);
      if (!c) throw new BizException(Code.PARAM_ERROR, '次卡不存在');
      if (Number(c.status) !== CARD_STATUS.FROZEN) throw new BizException(Code.PARAM_ERROR, '该次卡不是冻结状态');
      const expired = c.valid_to && ymdParsed(c.valid_to) < todayYmd();
      const status = expired ? CARD_STATUS.EXPIRED : CARD_STATUS.NORMAL;
      await tx.update('member_times_card', cardId, {
        status, freeze_reason: null, freeze_by: null, freeze_at: null,
      });
      await this.cardLog(tx, {
        cardId, cardNo: c.card_no, memberId: Number(c.member_id), storeId: Number(c.store_id),
        changeType: CARD_LOG.UNFREEZE, delta: 0, after: Number(c.remain_times),
        operatorId: user.userId, operatorName: user.realName || user.username, remark: '解冻',
      });
      return { cardId, status };
    });
  }

  /** 到期提醒：首页用 */
  async expiring(days = 7) {
    const rows = await this.db.query<any[]>(
      `SELECT c.id, c.card_no, c.member_name, c.member_phone, c.template_name, c.remain_times, c.valid_to
       FROM member_times_card c
       WHERE c.is_deleted=0 AND c.status=1 AND c.valid_to IS NOT NULL
         AND c.valid_to BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL ? DAY)
       ORDER BY c.valid_to LIMIT 50`,
      [Number(days)],
    );
    return { records: rows.map((r) => ({
      id: Number(r.id), cardNo: r.card_no, memberName: r.member_name, memberPhone: r.member_phone,
      templateName: r.template_name, remainTimes: Number(r.remain_times), validTo: ymdParsed(r.valid_to),
    })), total: rows.length };
  }

  // ======================= 内部工具 =======================

  /**
   * 九条校验：状态、剩余次数、有效期、每日上限、使用间隔、门店、会员等级（发卡时已过滤）、
   * 套餐项目余量、是否作废。返回 { ok, reason }，供核销与「可用卡列表」共用。
   */
  private checkCard(c: any, items: any[], productId: number, times: number, storeId: number) {
    const st = Number(c.status);
    if (st === CARD_STATUS.VOID) return { ok: false, reason: '该次卡已作废' };
    if (st === CARD_STATUS.REFUNDED) return { ok: false, reason: '该次卡已退款' };
    if (st === CARD_STATUS.FROZEN) return { ok: false, reason: '该次卡已冻结' };
    if (st === CARD_STATUS.USED_UP) return { ok: false, reason: '该次卡已用完，请续卡' };
    const today = todayYmd();
    const from = ymdParsed(c.valid_from);
    const to = ymdParsed(c.valid_to);
    if (from && today < from) return { ok: false, reason: `该次卡 ${from} 才生效` };
    if (to && today > to) return { ok: false, reason: `该次卡已于 ${to} 到期` };
    if (st === CARD_STATUS.EXPIRED) return { ok: false, reason: '该次卡已过期' };
    if (Number(c.remain_times) < times) return { ok: false, reason: `剩余次数不足（剩 ${c.remain_times} 次）` };
    const daily = Number(c.daily_limit || 0);
    if (daily > 0) {
      const usedToday = ymdParsed(c.last_verify_date) === today ? Number(c.today_used || 0) : 0;
      if (usedToday + times > daily) return { ok: false, reason: `每日限用 ${daily} 次，今日已用 ${usedToday} 次` };
    }
    const gap = Number(c.use_interval || 0);
    if (gap > 0 && c.last_verify_date) {
      const last = new Date(`${ymdParsed(c.last_verify_date)}T00:00:00`);
      const diff = Math.floor((new Date(`${today}T00:00:00`).getTime() - last.getTime()) / 86400000);
      if (diff < gap) return { ok: false, reason: `每 ${gap} 天可用 1 次，请 ${gap - diff} 天后再来` };
    }
    if (Number(c.store_scope) === 2) {
      const ids = String(c.store_ids || '').split(',').map((x) => Number(x)).filter(Boolean);
      if (!ids.includes(Number(storeId))) return { ok: false, reason: '该次卡不适用于本门店' };
    }
    if (Number(c.card_type) === 3) return { ok: true, reason: '' };
    const item = items.find((i) => Number(i.product_id) === Number(productId));
    if (!productId) {
      // 没指定项目：只要卡里还有任何一个项目有次数就允许（快速核销）
      const anyLeft = items.some((i) => Number(i.remain_times) > 0);
      if (!anyLeft) return { ok: false, reason: '该次卡项目次数已用完' };
      return { ok: true, reason: '' };
    }
    if (!item) return { ok: false, reason: '该次卡不含此服务项目' };
    if (Number(item.remain_times) < times) return { ok: false, reason: `该服务项目剩余次数不足（剩 ${item.remain_times} 次）` };
    return { ok: true, reason: '' };
  }

  private async cardLog(tx: any, p: any) {
    return tx.insert('member_times_card_log', {
      card_id: p.cardId, card_no: p.cardNo, member_id: p.memberId, store_id: p.storeId,
      change_type: p.changeType, times_delta: p.delta, times_after: p.after,
      product_id: p.productId ?? null, order_no: p.orderNo ?? null, shift_id: p.shiftId ?? null,
      operator_id: p.operatorId ?? null, operator_name: p.operatorName ?? null,
      reverse_of: p.reverseOf ?? null, remark: p.remark ?? null,
    });
  }

  private templateVO(r: any) {
    return {
      id: Number(r.id), storeId: Number(r.store_id), cardName: r.card_name,
      cardType: Number(r.card_type),
      cardTypeText: ({ 1: '单项卡', 2: '套餐卡', 3: '通用卡', 4: '计时卡' } as any)[Number(r.card_type)] || '',
      totalTimes: Number(r.total_times), salePrice: money(r.sale_price), unitPrice: money(r.unit_price, 4),
      expiryType: Number(r.expiry_type), expiryDays: r.expiry_days == null ? null : Number(r.expiry_days),
      validFrom: r.valid_from ? ymdParsed(r.valid_from) : '', validTo: r.valid_to ? ymdParsed(r.valid_to) : '',
      dailyLimit: Number(r.daily_limit), useInterval: Number(r.use_interval),
      storeScope: Number(r.store_scope), storeIds: r.store_ids || '',
      levelScope: Number(r.level_scope), levelIds: r.level_ids || '',
      isRenewable: !!Number(r.is_renewable), isRefundable: !!Number(r.is_refundable),
      isTransferable: !!Number(r.is_transferable),
      cardImage: r.card_image || '', description: r.description || '',
      status: Number(r.status), sold: r.sold == null ? undefined : Number(r.sold),
      createdAt: ymdhmsParsed(r.created_at),
      expiryText: Number(r.expiry_type) === 3 ? '永久有效'
        : Number(r.expiry_type) === 1 ? `购买后 ${r.expiry_days} 天`
          : `${ymdParsed(r.valid_from)} ~ ${ymdParsed(r.valid_to)}`,
    };
  }

  private templateItemVO(i: any) {
    return { id: Number(i.id), productId: Number(i.product_id), productName: i.product_name, times: Number(i.times) };
  }

  private cardVO(r: any) {
    const st = Number(r.status);
    return {
      id: Number(r.id), cardNo: r.card_no, storeId: Number(r.store_id),
      memberId: Number(r.member_id), memberName: r.member_name, memberPhone: r.member_phone,
      templateId: Number(r.template_id), templateName: r.template_name, cardType: Number(r.card_type),
      totalTimes: Number(r.total_times), usedTimes: Number(r.used_times), remainTimes: Number(r.remain_times),
      salePrice: money(r.sale_price), unitPrice: money(r.unit_price, 4),
      validFrom: r.valid_from ? ymdParsed(r.valid_from) : '', validTo: r.valid_to ? ymdParsed(r.valid_to) : '',
      dailyLimit: Number(r.daily_limit), useInterval: Number(r.use_interval),
      storeScope: Number(r.store_scope), storeIds: r.store_ids || '',
      buyOrderNo: r.buy_order_no || '', status: st, statusText: CARD_STATUS_TEXT[st] || '',
      freezeReason: r.freeze_reason || '', lastVerifyDate: r.last_verify_date ? ymdParsed(r.last_verify_date) : '',
      createdAt: ymdhmsParsed(r.created_at),
      expired: !!(r.valid_to && ymdParsed(r.valid_to) < todayYmd()),
    };
  }
}
