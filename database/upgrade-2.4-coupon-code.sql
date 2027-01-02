-- 升级 2.4：优惠券券码池（打印券 / 纸质兑换券）+ 按供应商范围
-- 背景：兑换券是「消费结束后按促销活动打印出来的纸质券」，下次消费输券号核销，
--       所以券需要先批量生成唯一券号（可带密码防盗用），印在券面上。
-- 执行：mysql --host=127.0.0.1 --port=3307 --user=root --password=admin -D jsh_pos < upgrade-2.4-coupon-code.sql
-- 本脚本可重复执行（列不存在才加）。

SET @db = DATABASE();

-- ---------- 1. coupon 增加券码制相关列 ----------
SET @s = IF((SELECT COUNT(*) FROM information_schema.columns
             WHERE table_schema=@db AND table_name='coupon' AND column_name='code_mode')=0,
  'ALTER TABLE `coupon` ADD COLUMN `code_mode` tinyint(4) NOT NULL DEFAULT 1 COMMENT ''1会员领取 2券码制（打印券）''',
  'DO 0');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = IF((SELECT COUNT(*) FROM information_schema.columns
             WHERE table_schema=@db AND table_name='coupon' AND column_name='need_password')=0,
  'ALTER TABLE `coupon` ADD COLUMN `need_password` tinyint(4) NOT NULL DEFAULT 0 COMMENT ''1核销需输入密码''',
  'DO 0');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = IF((SELECT COUNT(*) FROM information_schema.columns
             WHERE table_schema=@db AND table_name='coupon' AND column_name='code_prefix')=0,
  'ALTER TABLE `coupon` ADD COLUMN `code_prefix` varchar(8) NOT NULL DEFAULT '''' COMMENT ''券号前缀''',
  'DO 0');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = IF((SELECT COUNT(*) FROM information_schema.columns
             WHERE table_schema=@db AND table_name='coupon' AND column_name='code_len')=0,
  'ALTER TABLE `coupon` ADD COLUMN `code_len` int(11) NOT NULL DEFAULT 10 COMMENT ''券号随机位数''',
  'DO 0');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

SET @s = IF((SELECT COUNT(*) FROM information_schema.columns
             WHERE table_schema=@db AND table_name='coupon' AND column_name='password_len')=0,
  'ALTER TABLE `coupon` ADD COLUMN `password_len` int(11) NOT NULL DEFAULT 4 COMMENT ''密码位数''',
  'DO 0');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- ---------- 2. 券码池 ----------
CREATE TABLE IF NOT EXISTS `coupon_code` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `coupon_id` bigint(20) NOT NULL,
  `store_id` bigint(20) NOT NULL DEFAULT '0' COMMENT '0=全部门店',
  `batch_no` varchar(32) NOT NULL DEFAULT '' COMMENT '生成批次号',
  `code` varchar(32) NOT NULL COMMENT '券号',
  `password` varchar(16) DEFAULT NULL COMMENT '核销密码（可选）',
  `status` tinyint(4) NOT NULL DEFAULT '1' COMMENT '1未核销 2已核销 3已作废 4已过期',
  `member_id` bigint(20) DEFAULT NULL COMMENT '核销时绑定的会员',
  `start_at` datetime DEFAULT NULL,
  `expire_at` datetime DEFAULT NULL,
  `used_at` datetime DEFAULT NULL,
  `order_id` bigint(20) DEFAULT NULL,
  `order_no` varchar(40) DEFAULT NULL,
  `used_store_id` bigint(20) DEFAULT NULL,
  `remark` varchar(200) DEFAULT NULL,
  `created_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_coupon_code_code` (`code`),
  KEY `idx_coupon_code_coupon` (`coupon_id`),
  KEY `idx_coupon_code_batch` (`batch_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='优惠券券码池（打印券）';

-- ---------- 3. 订单记录核销的是哪张券码 ----------
SET @s = IF((SELECT COUNT(*) FROM information_schema.columns
             WHERE table_schema=@db AND table_name='sales_order' AND column_name='coupon_code_id')=0,
  'ALTER TABLE `sales_order` ADD COLUMN `coupon_code_id` bigint(20) DEFAULT NULL COMMENT ''核销的券码ID（打印券）''',
  'DO 0');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

-- ---------- 4. 权限沿用 member:coupon（券码不单独开权限） ----------
-- 无新增权限；生成/作废券码按 member:coupon 控制。
