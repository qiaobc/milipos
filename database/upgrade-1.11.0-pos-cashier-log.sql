-- =============================================================
--  V1.11.0 收银操作日志（2026-12-24）
--  收银台（Windows / 安卓）把「挂单、取单、丢弃挂单、删除商品行、改价、
--  改数量、单品打折、整单打折、手工赠送、权限授权放行、退款…」这些
--  容易被动手脚的动作上报到后台，后台「收银操作日志」单独一个菜单可查。
--
--  幂等：log_no 唯一索引，客户端补传 / 重试都不会写重。
--  金额：库内一律【分】，避免浮点；展示时再换算。
--  可重复执行：IF NOT EXISTS，已有表则跳过。
-- =============================================================

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS `pos_cashier_log` (
  `id`                 bigint unsigned NOT NULL AUTO_INCREMENT,
  `log_no`             varchar(40)     NOT NULL                COMMENT '客户端日志号（幂等键）',
  `store_id`           int             NOT NULL DEFAULT 0      COMMENT '门店（收银台令牌所属门店）',
  `device_no`          varchar(40)     NOT NULL DEFAULT ''     COMMENT '收银机设备号',
  `cashier_code`       varchar(40)     NOT NULL DEFAULT ''     COMMENT '收银员账号',
  `cashier_name`       varchar(60)     NOT NULL DEFAULT ''     COMMENT '收银员姓名',
  `ticket_no`          varchar(40)     NOT NULL DEFAULT ''     COMMENT '小票号',
  `order_no`           varchar(40)     NOT NULL DEFAULT ''     COMMENT '单号',
  `type`               varchar(16)     NOT NULL DEFAULT ''     COMMENT '大类 hold/pay/member/user/shift/auth/bill',
  `action`             varchar(40)     NOT NULL DEFAULT ''     COMMENT '动作码 line.price 等',
  `action_name`        varchar(60)     NOT NULL DEFAULT ''     COMMENT '动作中文名',
  `risk`               tinyint         NOT NULL DEFAULT 0      COMMENT '0 正常 1 关注 2 高危',
  `sku`                varchar(40)     NOT NULL DEFAULT ''     COMMENT '商品编码',
  `barcode`            varchar(60)     NOT NULL DEFAULT ''     COMMENT '条码',
  `goods_name`         varchar(120)    NOT NULL DEFAULT ''     COMMENT '商品名称',
  `qty_before`         decimal(12,3)   NOT NULL DEFAULT 0      COMMENT '变更前数量',
  `qty_after`          decimal(12,3)   NOT NULL DEFAULT 0      COMMENT '变更后数量',
  `price_before_cents` int             NOT NULL DEFAULT 0      COMMENT '变更前单价（分）',
  `price_after_cents`  int             NOT NULL DEFAULT 0      COMMENT '变更后单价（分）',
  `total_before_cents` int             NOT NULL DEFAULT 0      COMMENT '变更前本单合计（分）',
  `total_after_cents`  int             NOT NULL DEFAULT 0      COMMENT '变更后本单合计（分）',
  `diff_cents`         int             NOT NULL DEFAULT 0      COMMENT '影响金额（分）：正数=少收/让利',
  `detail`             varchar(500)    NOT NULL DEFAULT ''     COMMENT '一句话说明',
  `extra`              mediumtext      NULL                     COMMENT '原始明细 JSON（整单快照等）',
  `log_at`             datetime        NULL                     COMMENT '动作发生时间',
  `ip`                 varchar(45)     NOT NULL DEFAULT ''     COMMENT '上报来源 IP',
  `created_at`         datetime        NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '入库时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_log_no` (`log_no`),
  KEY `idx_store_at` (`store_id`, `log_at`),
  KEY `idx_at` (`log_at`),
  KEY `idx_action` (`action`),
  KEY `idx_risk` (`risk`),
  KEY `idx_order` (`order_no`),
  KEY `idx_cashier` (`cashier_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='收银台操作日志（挂单/取单/删行/改价/折扣等）';
