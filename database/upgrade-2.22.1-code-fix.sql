-- ============================================================
-- 米粒收银系统 2.22.1 补丁（建码规则 / 商品身份模型）
-- 在 2.22 主脚本 upgrade-2.22-init-code.sql 之后执行，可重复执行
-- ============================================================

-- 1) 条码默认允许重复：商品唯一性改由「商品编码(SKU)」保证
--    国际条码本身会重复（同码不同规格/包装），旧库若被设成不允许，这里统一打开
INSERT INTO sys_config (store_id, config_key, config_value, remark)
VALUES (0, 'productBarcodeDuplicate', 'true', '条码允许重复（2.22 起唯一性由商品编码保证）')
ON DUPLICATE KEY UPDATE config_value = 'true',
  remark = '条码允许重复（2.22 起唯一性由商品编码保证）';

-- 2) 「商品编码允许重复」开关已下线（编码固定唯一、必填），清掉历史配置项
DELETE FROM sys_config WHERE config_key = 'productSkuDuplicate';
