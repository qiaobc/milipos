-- ============================================================
-- 2.8 调价单多标识改价（零售价 / 会员价 / 进价 / 最低售价）
-- 幂等脚本：可重复执行（MariaDB 10.5 支持 ADD COLUMN IF NOT EXISTS）
-- ============================================================

ALTER TABLE price_change
  ADD COLUMN IF NOT EXISTS price_flags varchar(64) NOT NULL DEFAULT '' COMMENT '改价标识，逗号分隔 retail,member,cost,min';

ALTER TABLE price_change_item
  ADD COLUMN IF NOT EXISTS old_retail decimal(12,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS new_retail decimal(12,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS old_member decimal(12,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS new_member decimal(12,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS old_cost decimal(12,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS new_cost decimal(12,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS old_min decimal(12,2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS new_min decimal(12,2) DEFAULT NULL;

-- 老单据回填改价标识
UPDATE price_change SET price_flags = CASE price_type
    WHEN 1 THEN 'retail' WHEN 2 THEN 'member' WHEN 3 THEN 'member'
    WHEN 4 THEN 'member' WHEN 5 THEN 'member' WHEN 6 THEN 'cost' ELSE 'retail' END
  WHERE price_flags = '' OR price_flags IS NULL;

UPDATE price_change_item i JOIN price_change p ON p.id = i.change_id
   SET i.old_retail = i.old_price, i.new_retail = i.new_price
 WHERE p.price_flags = 'retail' AND i.new_retail IS NULL;
UPDATE price_change_item i JOIN price_change p ON p.id = i.change_id
   SET i.old_member = i.old_price, i.new_member = i.new_price
 WHERE p.price_flags = 'member' AND i.new_member IS NULL;
UPDATE price_change_item i JOIN price_change p ON p.id = i.change_id
   SET i.old_cost = i.old_price, i.new_cost = i.new_price
 WHERE p.price_flags = 'cost' AND i.new_cost IS NULL;

-- 盘点差异单：复用 inventory:check 权限，无需新增权限记录
