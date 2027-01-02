-- 1.21.0 门店档案：让「允许零售 / 允许出入库 / 允许配送」真正生效
--
-- 这三个开关以前只是存在表里、没有任何业务逻辑读取；本次接进：
--   允许零售   → 收银台开单（关掉后该门店不能开单）
--   允许出入库 → 采购入库 / 其他出入库 / 库存盘点
--   允许配送   → 向总部发起要货（同时按「要货时段」校验）
--
-- 存量门店这几列多为 0，如果直接上线会把收银和入库全拦死，
-- 所以这里统一打开一次，保持升级前后行为一致；需要限制的由商户在门店档案里手动关。
-- 本脚本可重复执行（只补 0，不动已经是 1 的）。

UPDATE store SET allow_retail=1   WHERE allow_retail=0;
UPDATE store SET allow_inout=1    WHERE allow_inout=0;
UPDATE store SET allow_delivery=1 WHERE allow_delivery=0;
