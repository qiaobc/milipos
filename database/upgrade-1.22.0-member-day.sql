-- ============================================================
-- 1.22.0 会员日（会员类别上一套「会员日」权益）
-- 1) member_category 加会员日开关、每周/每月日期、会员日折扣、会员日积分倍数
-- 2) 语义：
--    member_day_enabled     1=这套会员类别有会员日 0=没有
--    member_day_weekdays    每周哪几天算会员日，1=周一 … 7=周日，逗号分隔（如 3 或 1,3）
--    member_day_monthdays   每月哪几号算会员日，逗号分隔（如 8,18,28）
--    member_day_discount    会员日折扣率（85=8.5 折），0 = 沿用日常折扣率
--    member_day_price_level 会员日按哪个会员价档（1/2/3），0 = 沿用日常档位
--    member_day_points_multiple 会员日积分倍数（2 = 2 倍），1 = 不额外加倍（走积分规则的会员日倍数）
-- 说明：MySQL 5.7 没有 ADD COLUMN IF NOT EXISTS，本文件按「全新执行一次」写；
--       服务端自迁移 migrate1220() 会先查 information_schema 再逐条执行，可重复跑。
-- ============================================================

ALTER TABLE `member_category`
  ADD COLUMN `member_day_enabled` tinyint(4) NOT NULL DEFAULT 0 COMMENT '1=有会员日 0=没有',
  ADD COLUMN `member_day_weekdays` varchar(20) NOT NULL DEFAULT '' COMMENT '每周会员日 1=周一…7=周日，逗号分隔',
  ADD COLUMN `member_day_monthdays` varchar(64) NOT NULL DEFAULT '' COMMENT '每月会员日 1,15,28',
  ADD COLUMN `member_day_discount` decimal(5,2) NOT NULL DEFAULT '0.00' COMMENT '会员日折扣率 85=8.5折，0=沿用日常',
  ADD COLUMN `member_day_price_level` tinyint(4) NOT NULL DEFAULT 0 COMMENT '会员日会员价档位 0=沿用日常',
  ADD COLUMN `member_day_points_multiple` decimal(6,2) NOT NULL DEFAULT '1.00' COMMENT '会员日积分倍数 2=2倍';

-- 会员日打折要能看到是谁打的：订单里落一份会员日快照，事后对账不用猜
ALTER TABLE `sales_order`
  ADD COLUMN `member_day_tag` varchar(50) NOT NULL DEFAULT '' COMMENT '命中的会员日标记（如 周三会员日 / 每月18日会员日）',
  ADD COLUMN `member_day_points_multiple` decimal(6,2) NOT NULL DEFAULT '1.00' COMMENT '本单积分倍数快照';
