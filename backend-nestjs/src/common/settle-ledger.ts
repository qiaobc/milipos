import Decimal from 'decimal.js';

/**
 * 往来台账写入口（供应商 / 门店 / 批发客户共用）。
 *
 * 余额不能靠「读上一行 balance_after 再相加」——两笔往来同时写入时会读到同一个基准，
 * 台账余额出现跳变或倒退。这里改为「余额表 + 行锁」：
 *   1) 先确保 settle_account 有这一行（唯一键 + ON DUPLICATE KEY，并发安全）
 *   2) FOR UPDATE 锁住余额行再累加
 *   3) 把结果同时写进余额表和流水 balance_after
 * 这样即使两台终端、两个进程同时记账，余额也是单调自洽的。
 */
export async function addSettleLedger(tx: any, p: {
  storeId: number;
  partyType: number;
  partyId: number;
  changeType: number;
  amount: Decimal;
  relatedNo: string;
  remark?: string | null;
  /** 结算单号（只有结算类流水才写） */
  statementNo?: string | null;
}): Promise<Decimal> {
  const { storeId, partyType, partyId } = p;
  await tx.execute(
    `INSERT INTO settle_account (store_id, party_type, party_id, balance, updated_at)
     VALUES (?,?,?,0.00,NOW())
     ON DUPLICATE KEY UPDATE id=id`,
    [storeId, partyType, partyId],
  );
  const acc = await tx.one(
    'SELECT id, balance FROM settle_account WHERE store_id=? AND party_type=? AND party_id=? FOR UPDATE',
    [storeId, partyType, partyId],
  );
  const balance = new Decimal(acc?.balance ?? 0).add(p.amount).toDecimalPlaces(2);
  await tx.execute(
    'UPDATE settle_account SET balance=?, updated_at=NOW() WHERE id=?',
    [balance.toString(), acc.id],
  );
  await tx.insert('settle_ledger', {
    store_id: storeId, party_type: partyType, party_id: partyId,
    change_type: p.changeType, amount: p.amount.toString(), balance_after: balance.toString(),
    related_no: p.relatedNo, remark: p.remark ?? null,
    statement_no: p.statementNo ?? null, created_at: new Date(),
  });
  return balance;
}
