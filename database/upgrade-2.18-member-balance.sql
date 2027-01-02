-- =====================================================================
-- 升级 2.18：会员储值余额改为「流水账」口径
--   1. 余额变动一律写 member_account_log（account_type=1），正数=充值/退回，负数=消费/扣减
--   2. member.balance 只作为流水汇总的快照，不再用 balance=balance± 的加减写法
--   3. 本脚本把「历史余额与流水对不上」的会员补一条期初结转流水，保证 余额 = 流水汇总
-- 可重复执行：只有差额 > 0.005 才补，补完再跑不会再插。
-- =====================================================================

INSERT INTO member_account_log
  (store_id, member_id, account_type, change_type, amount, points, times,
   balance_after, points_after, related_no, remark, operator_id, created_at)
SELECT
  m.store_id,
  m.id,
  1,
  9,                                        -- 9 = 期初结转
  ROUND(m.balance - IFNULL((
    SELECT SUM(l.amount) FROM member_account_log l
    WHERE l.member_id = m.id AND l.account_type = 1
  ), 0), 2),
  NULL, NULL,
  m.balance,                                -- 结转后余额即当前余额
  NULL,
  CONCAT('QC', m.id),
  '期初余额结转（储值改流水账）',
  NULL,
  NOW()
FROM member m
WHERE m.is_deleted = 0
  AND ABS(m.balance - IFNULL((
    SELECT SUM(l.amount) FROM member_account_log l
    WHERE l.member_id = m.id AND l.account_type = 1
  ), 0)) > 0.005;

-- 结转后核对：应为 0 行
-- SELECT m.id, m.name, m.balance,
--        IFNULL((SELECT SUM(l.amount) FROM member_account_log l
--                WHERE l.member_id=m.id AND l.account_type=1),0) ledger
-- FROM member m
-- WHERE m.is_deleted=0 AND ABS(m.balance - IFNULL((SELECT SUM(l.amount) FROM member_account_log l
--        WHERE l.member_id=m.id AND l.account_type=1),0)) > 0.005;
