-- 1.19.0 会员充值方案改造（储值方案设置）
-- 一条「充值方案」原来只有一个档位（充多少 / 送多少），现在改成：
--   规则名称 + 有效时间（长期 / 指定起止） + 适用门店 + 储值阶梯（多档） + 会员分类
--   + 储值说明 + 会员每月限储值次数 + 启用停用
-- 储值阶梯单独一张表，收银台点档位时按阶梯取金额与赠送。
-- 老数据不用手工处理：原来的「充多少」自动变成第一档（见文件末尾的迁移语句）。

ALTER TABLE member_recharge_rule
  ADD COLUMN valid_type tinyint(4) NOT NULL DEFAULT 0 COMMENT '有效时间 0长期 1指定时间',
  ADD COLUMN valid_start date DEFAULT NULL COMMENT '生效日期（valid_type=1）',
  ADD COLUMN valid_end date DEFAULT NULL COMMENT '失效日期（valid_type=1）',
  ADD COLUMN scope_type tinyint(4) NOT NULL DEFAULT 1 COMMENT '适用门店 1全部门店 2指定门店',
  ADD COLUMN scope_store_ids varchar(500) NOT NULL DEFAULT '' COMMENT '指定门店ID，逗号分隔',
  ADD COLUMN scope_category_type tinyint(4) NOT NULL DEFAULT 1 COMMENT '适用会员分类 1全部分类 2指定分类',
  ADD COLUMN scope_category_ids varchar(500) NOT NULL DEFAULT '' COMMENT '指定会员类别ID，逗号分隔',
  ADD COLUMN month_limit int(11) NOT NULL DEFAULT 0 COMMENT '每会员每月最多储值次数，0=不限';

ALTER TABLE member_recharge_rule MODIFY COLUMN remark varchar(200) DEFAULT NULL COMMENT '储值说明';

CREATE TABLE IF NOT EXISTS member_recharge_rule_tier (
  id bigint(20) NOT NULL AUTO_INCREMENT,
  rule_id bigint(20) NOT NULL,
  recharge_amount decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '这一档充多少（实收）',
  gift_amount decimal(12,2) NOT NULL DEFAULT '0.00' COMMENT '送多少金额',
  gift_points int(11) NOT NULL DEFAULT 0 COMMENT '送多少积分',
  sort int(11) NOT NULL DEFAULT 0 COMMENT '排序，小的在前',
  PRIMARY KEY (id),
  KEY idx_mrrt_rule (rule_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员充值方案-储值阶梯';

-- 充值单记下用的是哪个方案/哪一档，用于「每月限储值次数」统计与事后对账
ALTER TABLE member_recharge
  ADD COLUMN rule_id bigint(20) NOT NULL DEFAULT 0 COMMENT '充值方案ID，0=手工充值',
  ADD COLUMN tier_id bigint(20) NOT NULL DEFAULT 0 COMMENT '储值阶梯ID';

ALTER TABLE member_recharge ADD KEY idx_mr_rule_member (member_id, rule_id, created_at);

-- 老数据：每个方案原来的单档搬成第一档（已经有阶梯的跳过，重复跑不会翻倍）
INSERT INTO member_recharge_rule_tier (rule_id, recharge_amount, gift_amount, gift_points, sort)
SELECT r.id, r.recharge_amount, IFNULL(r.gift_amount, 0), IFNULL(r.gift_points, 0), 0
  FROM member_recharge_rule r
 WHERE NOT EXISTS (SELECT 1 FROM member_recharge_rule_tier t WHERE t.rule_id = r.id);
