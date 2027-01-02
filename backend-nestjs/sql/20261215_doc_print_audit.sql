-- 2026-12-15 单据打印要素 + 已审核单据禁止删除
-- 1) 采购入库单：记录审核人账号（打印工号用）
ALTER TABLE purchase_receipt ADD COLUMN audit_by_id BIGINT NULL COMMENT '审核人ID';

-- 2) 采购退货单：记录制单人 + 打印次数
ALTER TABLE purchase_return ADD COLUMN operator_id BIGINT NULL COMMENT '制单人ID';
ALTER TABLE purchase_return ADD COLUMN print_count INT DEFAULT 0 COMMENT '打印次数';

-- 3) 历史数据回填：已审核单据按姓名匹配审核人账号
UPDATE purchase_receipt pr JOIN sys_user u ON u.real_name = pr.audit_by
SET pr.audit_by_id = u.id
WHERE pr.audit_by_id IS NULL AND pr.audit_by IS NOT NULL;

-- 说明：若字段已存在，可跳过对应 ALTER 语句（执行前请先备份数据库）
