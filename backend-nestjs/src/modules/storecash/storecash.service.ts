import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DbService } from '../../infra/db';
import { SequenceService } from '../../infra/sequence';
import { BizException, Code } from '../../common/result';
import { assertStoreAccess, currentStoreId, currentUser, requirePerm } from '../../common/context';
import { todayYmd } from '../../common/datetime';
import { FinService } from '../fin/fin.service';
import { FIN_BIZ, FIN_DIRECTION, LedgerEntry, dayOf, periodOf, toCents, fromCents } from '../fin/fin-rules';

/**
 * 现金侧单据：门店存款单（store_deposit）+ 门店收支单（store_cash_bill）。
 *
 * 管什么：
 * - 收银员当天的现金交上来、店长/财务去银行存，这一进一出要有单据，还要和账务中心对得上；
 * - 门店日常的水电费、房租、办公用品、废品收入这类零散进出，单独立单，不掺进营业额。
 *
 * 权责分离（1.51.0）：录入/查看用 finance:ledger，审核/反审核用 finance:cash:audit，
 * 作废用 finance:cash:void。三个码分开是因为单库连锁下门店自己既能开单又能审单等于没有复核；
 * 权限断言写在 service 里而不是只挂控制器——「新建时勾同时审核」（confirm=1）会绕过控制器，
 * 从 service 拦才没有后门。
 *
 * 记账口径（全部落 fin_ledger，账户维度统一）：
 * - 存款单审核 → 现金账户流出 + 银行账户流入，两条账；反审核用 FinService.reverse 红冲。
 * - 收支单审核 → 收入：对应账户流入；支出：对应账户流出；同样一条账，反审核红冲。
 * - 单据未审核不落账（status=0、posted=0），已经落账的单据不能改金额，只能反审核后改。
 *
 * 总收对账：按「门店 + 日期」把 fin_ledger 里现金账户的进出摊开，
 * 应存现金（销售现金 + 营业外收入 − 退款 − 营业外支出）与已存现金（存款单）逐日比对，
 * 差额不为 0 的那天就是要查的日子（收银少交、存款漏登、支出没走单据都在这上面露出来）。
 */
@Injectable()
export class StoreCashService {
  constructor(
    private db: DbService,
    private seq: SequenceService,
    private fin: FinService,
  ) {}

  /** 门店数据范围：总部勾「全部门店」时不按门店过滤，其余按当前门店隔离 */
  private storeScope(allStores?: boolean, storeId?: number): { clause: string; params: any[] } {
    const want = Number(storeId || 0) || currentStoreId();
    if (allStores && currentUser().isHeadquarters) return { clause: '1=1', params: [] };
    // 总部账号没选门店时 currentStoreId() 是 0，绑 0 会永远空一屏，这里放开全部门店
    if (currentUser().isHeadquarters && !want) return { clause: '1=1', params: [] };
    // 查询串里的 storeId 是客户端给的，门店账号传别家店的 id 就能把过滤条件改成别家；
    // 这里必须先过归属校验，再拿它去拼 WHERE（实测未拦截时门店2 账号能读门店1 的总收对账）。
    if (want > 0) this.assertDocStore(want);
    return { clause: 't.store_id=?', params: [want] };
  }

  /**
   * 单据级门店归属校验（单库连锁必备）。
   * 所有门店共用一套库，store_id 隔离全靠代码挡：列表走 storeScope 没问题，
   * 但详情 / 保存 / 审核 / 反审核 / 作废都是「按 id 取一行」，不校验就等于
   * 拿着别店的单据 id 也能读、能改、能审、能作废，所以取到行后一律过一遍。
   */
  private assertDocStore(storeId: any): void {
    assertStoreAccess(Number(storeId || 0));
  }

  /**
   * 记账时间：日期取单据业务日期，时分秒取当前时刻。
   * 不能直接用 new Date()：补录历史单时 period 按单据日期归档、occurred_at 却落在审核当天，
   * 月报（按 period）和总收对账（按 DATE(occurred_at)）就成了两个日子，跨月差额永远消不掉。
   */
  private docAt(businessDay: any): Date {
    const day = dayOf(businessDay);
    const now = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    return new Date(`${day}T${p(now.getHours())}:${p(now.getMinutes())}:${p(now.getSeconds())}`);
  }

  private pageArgs(page?: number, size?: number) {
    const p = page && page > 0 ? page : 1;
    const s = size && size > 0 ? size : 20;
    return { page: p, size: Math.min(s, 200), offset: (p - 1) * Math.min(s, 200) };
  }

  /** 金额归一：必须是正数、最多两位小数；返回分，避免浮点误差 */
  private amountCents(raw: any, label = '金额'): number {
    const cents = toCents(raw);
    if (!cents || cents <= 0) throw new BizException(Code.PARAM_ERROR, `${label}必须大于 0`);
    return cents;
  }

  /**
   * 反审核后再次审核时，必须先把上一轮的账「复活」，否则新账写不进去。
   *
   * 坑：fin_ledger 的唯一键是 biz_type+biz_no+line_no，反审核只是把原行 status 置 2
   * （再补一条 REVERSAL 红字），行本身还在。这样单据重新审核时 INSERT IGNORE 会撞唯一键，
   * 新账被静默丢掉——账面看着"审核成功了"，其实一分钱没记。
   * 所以这里先把红字行作废、把原行 status 改回 1，账就回到反审核之前的状态；
   * 首次审核时这两条 UPDATE 匹配不到行，不影响正常记账。
   */
  private async reviveLedger(bizType: string, bizNo: string) {
    await this.db.execute(
      `UPDATE fin_ledger SET status=2 WHERE biz_type=? AND biz_no LIKE ? AND status=1`,
      ['REVERSAL', `${bizNo}-R%`],
    );
    await this.db.execute(
      `UPDATE fin_ledger SET status=1, reverse_id=NULL WHERE biz_type=? AND biz_no=? AND status=2`,
      [bizType, bizNo],
    );
  }

  // ============================================================
  // 门店存款单
  // ============================================================

  /** 存款单列表（门店、日期区间、状态、关键字，分页） */
  async listDeposits(q: any = {}) {
    const scope = this.storeScope(q.allStores, q.storeId);
    const where = [scope.clause, 't.is_deleted=0'];
    const params: any[] = [...scope.params];
    if (q.startDate) { where.push('t.deposit_date>=?'); params.push(q.startDate); }
    if (q.endDate) { where.push('t.deposit_date<=?'); params.push(q.endDate); }
    if (q.status !== undefined && q.status !== null && q.status !== '') {
      where.push('t.status=?'); params.push(Number(q.status));
    }
    if (q.keyword) {
      where.push('(t.deposit_no LIKE ? OR t.bank_account LIKE ? OR t.handler LIKE ? OR t.remark LIKE ?)');
      const k = `%${q.keyword}%`; params.push(k, k, k, k);
    }
    const w = where.join(' AND ');
    const { page, size, offset } = this.pageArgs(Number(q.page), Number(q.size));
    const total = Number((await this.db.one<any>(`SELECT COUNT(*) n FROM store_deposit t WHERE ${w}`, params))?.n || 0);
    const rows = await this.db.query<any[]>(
      `SELECT t.id, t.deposit_no AS depositNo, t.store_id AS storeId, s.name AS storeName,
              DATE_FORMAT(t.deposit_date,'%Y-%m-%d') AS depositDate, t.amount, t.deposit_way AS depositWay,
              t.bank_name AS bankName, t.bank_account AS bankAccount, t.handler, t.handover,
              t.status, t.posted, t.remark, DATE_FORMAT(t.created_at,'%Y-%m-%d %H:%i') AS createdAt,
              DATE_FORMAT(t.audited_at,'%Y-%m-%d %H:%i') AS auditedAt
         FROM store_deposit t LEFT JOIN store s ON s.id=t.store_id
        WHERE ${w} ORDER BY t.deposit_date DESC, t.id DESC LIMIT ? OFFSET ?`,
      [...params, size, offset],
    );
    return { list: rows, total, page, size };
  }

  async depositDetail(id: number) {
    const r = await this.db.one<any>(
      `SELECT t.id, t.deposit_no AS depositNo, t.store_id AS storeId, s.name AS storeName,
              DATE_FORMAT(t.deposit_date,'%Y-%m-%d') AS depositDate, t.amount, t.deposit_way AS depositWay,
              t.bank_name AS bankName, t.bank_account AS bankAccount, t.handler, t.handover,
              t.status, t.posted, t.remark, DATE_FORMAT(t.created_at,'%Y-%m-%d %H:%i') AS createdAt,
              DATE_FORMAT(t.audited_at,'%Y-%m-%d %H:%i') AS auditedAt
         FROM store_deposit t LEFT JOIN store s ON s.id=t.store_id WHERE t.id=? AND t.is_deleted=0`, [id],
    );
    if (!r) throw new BizException(Code.PARAM_ERROR, '存款单不存在');
    this.assertDocStore(r.storeId);
    return r;
  }

  /**
   * 新建 / 修改存款单。
   * 已审核（status=1）或已作废（status=2）的单据不允许改金额，只能先反审核；
   * 这里直接拦住，避免出现「台账按审核时的金额记、单据上是另一个金额」。
   */
  async saveDeposit(body: any) {
    const id = Number(body.id || 0);
    const cents = this.amountCents(body.amount, '存款金额');
    const date = String(body.depositDate || '').slice(0, 10) || todayYmd();
    const way = Number(body.depositWay || 1);
    const payload = {
      amount: fromCents(cents),
      deposit_date: date,
      deposit_way: [1, 2, 3].includes(way) ? way : 1,
      bank_name: String(body.bankName || '').slice(0, 100),
      bank_account: String(body.bankAccount || '').slice(0, 64),
      handler: String(body.handler || '').slice(0, 50),
      handover: String(body.handover || '').slice(0, 50),
      remark: String(body.remark || '').slice(0, 200),
    };
    if (id) {
      const row = await this.db.one<any>('SELECT * FROM store_deposit WHERE id=? AND is_deleted=0', [id]);
      if (!row) throw new BizException(Code.PARAM_ERROR, '存款单不存在');
      this.assertDocStore(row.store_id);
      if (Number(row.status) !== 0) throw new BizException(Code.PARAM_ERROR, '已审核或已作废的单据不能修改，请先反审核');
      await this.db.execute(
        `UPDATE store_deposit SET amount=?, deposit_date=?, deposit_way=?, bank_name=?, bank_account=?,
                handler=?, handover=?, remark=? WHERE id=?`,
        [payload.amount, payload.deposit_date, payload.deposit_way, payload.bank_name,
         payload.bank_account, payload.handler, payload.handover, payload.remark, id],
      );
      return { id };
    }
    const storeId = Number(body.storeId || 0) || currentStoreId();
    if (!storeId) throw new BizException(Code.PARAM_ERROR, '请先选择门店，再录存款单');
    // 报文里指定的门店是客户端给的：门店账号传别家店 id 就能把单子建到别家账上
    // （实测门店2 账号用 storeId=1 成功建出存款单），建单前必须过归属校验。
    this.assertDocStore(storeId);
    const no = this.seq.orderNo(storeId, 'CK');
    const user = currentUser();
    const res: any = await this.db.execute(
      `INSERT INTO store_deposit (deposit_no, store_id, deposit_date, amount, deposit_way, bank_name,
              bank_account, handler, handover, status, posted, remark, created_by)
       VALUES (?,?,?,?,?,?,?,?,?,0,0,?,?)`,
      [no, storeId, payload.deposit_date, payload.amount, payload.deposit_way, payload.bank_name,
       payload.bank_account, payload.handler, payload.handover, payload.remark, Number((user as any)?.id || 0) || null],
    );
    const newId = Number(res?.insertId || 0);
    // 勾了「同时审核」就顺手过账，和采购入库单的习惯保持一致
    if (body.confirm) {
      await this.auditDeposit(newId);
      return { id: newId, depositNo: no, audited: true };
    }
    return { id: newId, depositNo: no, audited: false };
  }

  /**
   * 审核存款单：现金账户流出、银行账户流入，各记一条账。
   * 幂等：posted=1 的单据直接返回，不会二次记账。
   */
  async auditDeposit(id: number) {
    requirePerm('finance:cash:audit', '现金单据审核');
    const row = await this.db.one<any>('SELECT * FROM store_deposit WHERE id=? AND is_deleted=0', [id]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '存款单不存在');
    this.assertDocStore(row.store_id);
    if (Number(row.status) === 2) throw new BizException(Code.PARAM_ERROR, '单据已作废，不能审核');
    if (Number(row.status) === 1 && Number(row.posted) === 1) return { id, posted: true, repeat: true };
    const cents = toCents(row.amount);
    if (cents <= 0) throw new BizException(Code.PARAM_ERROR, '存款金额必须大于 0');
    const at = this.docAt(row.deposit_date);
    const day = dayOf(at);
    const entries: LedgerEntry[] = [
      {
        storeId: Number(row.store_id || 0), bizType: FIN_BIZ.STORE_DEPOSIT, bizNo: String(row.deposit_no),
        bizId: Number(row.id), lineNo: 1, account: 'CASH', direction: FIN_DIRECTION.OUT,
        amount: fromCents(cents), channel: 'cash', period: periodOf(day), occurredAt: at,
        remark: `门店存款 ${row.deposit_no}`.slice(0, 200),
      },
      {
        storeId: Number(row.store_id || 0), bizType: FIN_BIZ.STORE_DEPOSIT, bizNo: String(row.deposit_no),
        bizId: Number(row.id), lineNo: 2, account: 'BANK', direction: FIN_DIRECTION.IN,
        amount: fromCents(cents), channel: 'bank', period: periodOf(day), occurredAt: at,
        remark: `门店存款进银行 ${row.bank_account || ''}`.slice(0, 200),
      },
    ];
    await this.reviveLedger(FIN_BIZ.STORE_DEPOSIT, String(row.deposit_no));
    await this.fin.post(entries, false);
    await this.db.execute(
      'UPDATE store_deposit SET status=1, posted=1, audited_by=?, audited_at=NOW() WHERE id=?',
      [Number((currentUser() as any)?.id || 0) || null, id],
    );
    return { id, posted: true };
  }

  /** 反审核：红冲账务流水，单据退回待审核，可再改金额 */
  async cancelDeposit(id: number) {
    requirePerm('finance:cash:audit', '现金单据反审核');
    const row = await this.db.one<any>('SELECT * FROM store_deposit WHERE id=? AND is_deleted=0', [id]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '存款单不存在');
    this.assertDocStore(row.store_id);
    if (Number(row.status) !== 1) throw new BizException(Code.PARAM_ERROR, '只有已审核的单据需要反审核');
    await this.fin.reverse(FIN_BIZ.STORE_DEPOSIT, String(row.deposit_no), '存款单反审核');
    await this.db.execute('UPDATE store_deposit SET status=0, posted=0, audited_at=NULL WHERE id=?', [id]);
    return { id, posted: false };
  }

  /** 作废：只有待审核单据能作废；已审核的先反审核 */
  async voidDeposit(id: number) {
    requirePerm('finance:cash:void', '现金单据作废');
    const row = await this.db.one<any>('SELECT * FROM store_deposit WHERE id=? AND is_deleted=0', [id]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '存款单不存在');
    this.assertDocStore(row.store_id);
    if (Number(row.status) === 1) throw new BizException(Code.PARAM_ERROR, '已审核的单据要先反审核再作废');
    await this.db.execute('UPDATE store_deposit SET status=2 WHERE id=?', [id]);
    return { id };
  }

  // ============================================================
  // 门店收支单
  // ============================================================

  async listBills(q: any = {}) {
    const scope = this.storeScope(q.allStores, q.storeId);
    const where = [scope.clause, 't.is_deleted=0'];
    const params: any[] = [...scope.params];
    if (q.startDate) { where.push('t.bill_date>=?'); params.push(q.startDate); }
    if (q.endDate) { where.push('t.bill_date<=?'); params.push(q.endDate); }
    if (q.billType) { where.push('t.bill_type=?'); params.push(Number(q.billType)); }
    if (q.status !== undefined && q.status !== null && q.status !== '') {
      where.push('t.status=?'); params.push(Number(q.status));
    }
    if (q.keyword) {
      where.push('(t.bill_no LIKE ? OR t.item_name LIKE ? OR t.party LIKE ? OR t.remark LIKE ?)');
      const k = `%${q.keyword}%`; params.push(k, k, k, k);
    }
    const w = where.join(' AND ');
    const { page, size, offset } = this.pageArgs(Number(q.page), Number(q.size));
    const total = Number((await this.db.one<any>(`SELECT COUNT(*) n FROM store_cash_bill t WHERE ${w}`, params))?.n || 0);
    const rows = await this.db.query<any[]>(
      `SELECT t.id, t.bill_no AS billNo, t.store_id AS storeId, s.name AS storeName,
              DATE_FORMAT(t.bill_date,'%Y-%m-%d') AS billDate, t.bill_type AS billType, t.item_name AS itemName,
              t.amount, t.pay_way AS payWay, t.party, t.handler, t.status, t.posted, t.remark,
              DATE_FORMAT(t.created_at,'%Y-%m-%d %H:%i') AS createdAt,
              DATE_FORMAT(t.audited_at,'%Y-%m-%d %H:%i') AS auditedAt
         FROM store_cash_bill t LEFT JOIN store s ON s.id=t.store_id
        WHERE ${w} ORDER BY t.bill_date DESC, t.id DESC LIMIT ? OFFSET ?`,
      [...params, size, offset],
    );
    return { list: rows, total, page, size };
  }

  async billDetail(id: number) {
    const r = await this.db.one<any>(
      `SELECT t.id, t.bill_no AS billNo, t.store_id AS storeId, s.name AS storeName,
              DATE_FORMAT(t.bill_date,'%Y-%m-%d') AS billDate, t.bill_type AS billType, t.item_name AS itemName,
              t.amount, t.pay_way AS payWay, t.party, t.handler, t.status, t.posted, t.remark,
              DATE_FORMAT(t.created_at,'%Y-%m-%d %H:%i') AS createdAt,
              DATE_FORMAT(t.audited_at,'%Y-%m-%d %H:%i') AS auditedAt
         FROM store_cash_bill t LEFT JOIN store s ON s.id=t.store_id WHERE t.id=? AND t.is_deleted=0`, [id],
    );
    if (!r) throw new BizException(Code.PARAM_ERROR, '收支单不存在');
    this.assertDocStore(r.storeId);
    return r;
  }

  async saveBill(body: any) {
    const id = Number(body.id || 0);
    const cents = this.amountCents(body.amount, '收支金额');
    const type = Number(body.billType || 2);
    if (![1, 2].includes(type)) throw new BizException(Code.PARAM_ERROR, '收支类型只能是收入或支出');
    const item = String(body.itemName || '').trim();
    if (!item) throw new BizException(Code.PARAM_ERROR, '请填写收支项目');
    const date = String(body.billDate || '').slice(0, 10) || todayYmd();
    const way = Number(body.payWay || 1);
    const payload = {
      amount: fromCents(cents),
      bill_date: date,
      bill_type: type,
      item_name: item.slice(0, 50),
      pay_way: [1, 2, 3].includes(way) ? way : 1,
      party: String(body.party || '').slice(0, 100),
      handler: String(body.handler || '').slice(0, 50),
      remark: String(body.remark || '').slice(0, 200),
    };
    if (id) {
      const row = await this.db.one<any>('SELECT * FROM store_cash_bill WHERE id=? AND is_deleted=0', [id]);
      if (!row) throw new BizException(Code.PARAM_ERROR, '收支单不存在');
      this.assertDocStore(row.store_id);
      if (Number(row.status) !== 0) throw new BizException(Code.PARAM_ERROR, '已审核或已作废的单据不能修改，请先反审核');
      await this.db.execute(
        `UPDATE store_cash_bill SET bill_date=?, bill_type=?, item_name=?, amount=?, pay_way=?,
                party=?, handler=?, remark=? WHERE id=?`,
        [payload.bill_date, payload.bill_type, payload.item_name, payload.amount, payload.pay_way,
         payload.party, payload.handler, payload.remark, id],
      );
      return { id };
    }
    const storeId = Number(body.storeId || 0) || currentStoreId();
    if (!storeId) throw new BizException(Code.PARAM_ERROR, '请先选择门店，再录收支单');
    // 同 saveDeposit：报文门店必须先过归属校验，否则门店能往别家账上记收支
    this.assertDocStore(storeId);
    const no = this.seq.orderNo(storeId, 'SZ');
    const res: any = await this.db.execute(
      `INSERT INTO store_cash_bill (bill_no, store_id, bill_date, bill_type, item_name, amount, pay_way,
              party, handler, status, posted, remark, created_by)
       VALUES (?,?,?,?,?,?,?,?,?,0,0,?,?)`,
      [no, storeId, payload.bill_date, payload.bill_type, payload.item_name, payload.amount, payload.pay_way,
       payload.party, payload.handler, payload.remark, Number((currentUser() as any)?.id || 0) || null],
    );
    const newId = Number(res?.insertId || 0);
    if (body.confirm) {
      await this.auditBill(newId);
      return { id: newId, billNo: no, audited: true };
    }
    return { id: newId, billNo: no, audited: false };
  }

  /** 审核收支单：收入记对应账户流入，支出记流出；一条单一条账 */
  async auditBill(id: number) {
    requirePerm('finance:cash:audit', '现金单据审核');
    const row = await this.db.one<any>('SELECT * FROM store_cash_bill WHERE id=? AND is_deleted=0', [id]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '收支单不存在');
    this.assertDocStore(row.store_id);
    if (Number(row.status) === 2) throw new BizException(Code.PARAM_ERROR, '单据已作废，不能审核');
    if (Number(row.status) === 1 && Number(row.posted) === 1) return { id, posted: true, repeat: true };
    const cents = toCents(row.amount);
    if (cents <= 0) throw new BizException(Code.PARAM_ERROR, '收支金额必须大于 0');
    const at = this.docAt(row.bill_date);
    const day = dayOf(at);
    const isIncome = Number(row.bill_type) === 1;
    // 付款方式只有三个选项：1 现金 2 银行 3 其他。
    // 以前把「其他」（微信、扫码、代付这类）当成现金记，应存现金被污染、对账永远对不平；
    // 现在走 OTHER 通道，不进现金应存口径，需要看时在账务中心按「其他通道」查。
    const payWay = Number(row.pay_way) === 2 ? 2 : Number(row.pay_way) === 3 ? 3 : 1;
    const account = payWay === 2 ? 'BANK' : payWay === 3 ? 'OTHER' : 'CASH';
    const entries: LedgerEntry[] = [{
      storeId: Number(row.store_id || 0),
      bizType: isIncome ? FIN_BIZ.STORE_INCOME : FIN_BIZ.STORE_EXPENSE,
      bizNo: String(row.bill_no), bizId: Number(row.id), lineNo: 1,
      account, direction: isIncome ? FIN_DIRECTION.IN : FIN_DIRECTION.OUT,
      amount: fromCents(cents), channel: payWay === 1 ? 'cash' : payWay === 2 ? 'bank' : 'other',
      period: periodOf(day), occurredAt: at,
      remark: `${isIncome ? '门店收入' : '门店支出'} ${row.item_name || ''}`.slice(0, 200),
    }];
    await this.reviveLedger(isIncome ? FIN_BIZ.STORE_INCOME : FIN_BIZ.STORE_EXPENSE, String(row.bill_no));
    await this.fin.post(entries, false);
    await this.db.execute(
      'UPDATE store_cash_bill SET status=1, posted=1, audited_by=?, audited_at=NOW() WHERE id=?',
      [Number((currentUser() as any)?.id || 0) || null, id],
    );
    return { id, posted: true };
  }

  async cancelBill(id: number) {
    requirePerm('finance:cash:audit', '现金单据反审核');
    const row = await this.db.one<any>('SELECT * FROM store_cash_bill WHERE id=? AND is_deleted=0', [id]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '收支单不存在');
    this.assertDocStore(row.store_id);
    if (Number(row.status) !== 1) throw new BizException(Code.PARAM_ERROR, '只有已审核的单据需要反审核');
    await this.fin.reverse(
      Number(row.bill_type) === 1 ? FIN_BIZ.STORE_INCOME : FIN_BIZ.STORE_EXPENSE,
      String(row.bill_no), '收支单反审核',
    );
    await this.db.execute('UPDATE store_cash_bill SET status=0, posted=0, audited_at=NULL WHERE id=?', [id]);
    return { id, posted: false };
  }

  async voidBill(id: number) {
    requirePerm('finance:cash:void', '现金单据作废');
    const row = await this.db.one<any>('SELECT * FROM store_cash_bill WHERE id=? AND is_deleted=0', [id]);
    if (!row) throw new BizException(Code.PARAM_ERROR, '收支单不存在');
    this.assertDocStore(row.store_id);
    if (Number(row.status) === 1) throw new BizException(Code.PARAM_ERROR, '已审核的单据要先反审核再作废');
    await this.db.execute('UPDATE store_cash_bill SET status=2 WHERE id=?', [id]);
    return { id };
  }

  // ============================================================
  // 总收对账（按日把「该收的现金」和「已存的现金」对起来）
  // ============================================================

  /**
   * 总收对账：数据全部取自账务流水（fin_ledger），按日聚合。
   * - 应存现金 = 现金账户流入（销售现金 + 营业外收入）− 现金账户流出（退款 + 营业外支出）
   * - 已存现金 = 存款单落账的现金流出（STORE_DEPOSIT 的 CASH 行）
   * - 差额 = 应存 − 已存：为正说明钱还在店里没存，为负说明存款单多登了
   */
  async reconcile(q: any = {}) {
    const startDate = String(q.startDate || todayYmd()).slice(0, 10);
    const endDate = String(q.endDate || startDate).slice(0, 10);
    const storeId = Number(q.storeId || 0) || currentStoreId();
    const allStores = q.allStores === true || q.allStores === 'true' || q.allStores === '1';
    // 这里不能复用 storeScope()：它的条件写的是 t.store_id，而本查询的主表别名是 l，
    // 之前直接拼进去报 Unknown column 't.store_id'，对账整页 500。
    const hqAll = (allStores && currentUser().isHeadquarters) || (currentUser().isHeadquarters && !storeId);
    const where = ['l.account=?', 'l.status=1', 'l.occurred_at >= ? AND l.occurred_at < DATE_ADD(?, INTERVAL 1 DAY)'];
    const params: any[] = ['CASH', startDate, endDate];
    // 查询串里的 storeId 是客户端给的：门店账号传别家店 id 就能把对账条件换成别家
    // （实测未拦截时门店2 账号能读到门店1 的总收对账），所以先校验归属再拼条件。
    if (!hqAll && storeId) { this.assertDocStore(storeId); where.push('l.store_id=?'); params.push(storeId); }

    const rows = await this.db.query<any[]>(
      `SELECT DATE(l.occurred_at) AS day, l.biz_type AS bizType, l.direction AS direction, SUM(l.amount) AS amt
         FROM fin_ledger l
        WHERE ${where.join(' AND ')}
        GROUP BY day, l.biz_type, l.direction ORDER BY day`,
      params,
    );

    const dayMap = new Map<string, { day: string; saleCash: number; refundCash: number; income: number; expense: number; deposited: number }>();
    for (const r of rows) {
      const day = dayOf(r.day);
      const cur = dayMap.get(day) || { day, saleCash: 0, refundCash: 0, income: 0, expense: 0, deposited: 0 };
      const cents = toCents(r.amt);
      const biz = String(r.bizType || '');
      const dir = Number(r.direction);
      if (biz === FIN_BIZ.SALE_PAY && dir === FIN_DIRECTION.IN) cur.saleCash += cents;
      else if (biz === FIN_BIZ.SALE_REFUND && dir === FIN_DIRECTION.OUT) cur.refundCash += cents;
      else if (biz === FIN_BIZ.STORE_INCOME && dir === FIN_DIRECTION.IN) cur.income += cents;
      else if (biz === FIN_BIZ.STORE_EXPENSE && dir === FIN_DIRECTION.OUT) cur.expense += cents;
      else if (biz === FIN_BIZ.STORE_DEPOSIT && dir === FIN_DIRECTION.OUT) cur.deposited += cents;
      dayMap.set(day, cur);
    }

    const list = Array.from(dayMap.values()).sort((a, b) => (a.day < b.day ? 1 : -1)).map((d) => {
      // 应存 = 销售现金 − 退款 + 营业外收入 − 营业外支出
      const should = d.saleCash - d.refundCash + d.income - d.expense;
      const diff = should - d.deposited;
      return {
        day: d.day,
        saleCash: fromCents(d.saleCash),
        refundCash: fromCents(d.refundCash),
        income: fromCents(d.income),
        expense: fromCents(d.expense),
        shouldDeposit: fromCents(should),
        deposited: fromCents(d.deposited),
        diff: fromCents(diff),
        ok: diff === 0,
      };
    });

    const total = (key: 'saleCash' | 'refundCash' | 'income' | 'expense' | 'shouldDeposit' | 'deposited' | 'diff') =>
      fromCents(list.reduce((s, r: any) => s + toCents(r[key]), 0));
    return {
      startDate, endDate,
      list,
      summary: {
        saleCash: total('saleCash'), refundCash: total('refundCash'),
        income: total('income'), expense: total('expense'),
        shouldDeposit: total('shouldDeposit'), deposited: total('deposited'), diff: total('diff'),
        badDays: list.filter((r) => !r.ok).length,
      },
    };
  }
}
