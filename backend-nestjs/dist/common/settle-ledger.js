"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.addSettleLedger = addSettleLedger;
const decimal_js_1 = __importDefault(require("decimal.js"));
async function addSettleLedger(tx, p) {
    const { storeId, partyType, partyId } = p;
    await tx.execute(`INSERT INTO settle_account (store_id, party_type, party_id, balance, updated_at)
     VALUES (?,?,?,0.00,NOW())
     ON DUPLICATE KEY UPDATE id=id`, [storeId, partyType, partyId]);
    const acc = await tx.one('SELECT id, balance FROM settle_account WHERE store_id=? AND party_type=? AND party_id=? FOR UPDATE', [storeId, partyType, partyId]);
    const balance = new decimal_js_1.default(acc?.balance ?? 0).add(p.amount).toDecimalPlaces(2);
    await tx.execute('UPDATE settle_account SET balance=?, updated_at=NOW() WHERE id=?', [balance.toString(), acc.id]);
    await tx.insert('settle_ledger', {
        store_id: storeId, party_type: partyType, party_id: partyId,
        change_type: p.changeType, amount: p.amount.toString(), balance_after: balance.toString(),
        related_no: p.relatedNo, remark: p.remark ?? null,
        statement_no: p.statementNo ?? null, created_at: new Date(),
    });
    return balance;
}
//# sourceMappingURL=settle-ledger.js.map