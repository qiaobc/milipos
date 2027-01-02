-- 融合POS（新萤火虫 · 聪明付云平台）对接 —— 与旧聪明付通道完全独立
-- 2026-12-21

CREATE TABLE IF NOT EXISTS `fusion_config` (
  `id`          TINYINT      NOT NULL DEFAULT 1,
  `program_id`  VARCHAR(64)  NOT NULL DEFAULT '' COMMENT '应用ID（客户经理分配）',
  `app_secret`  VARCHAR(128) NOT NULL DEFAULT '' COMMENT '应用密钥',
  `agent_id`    VARCHAR(64)  NOT NULL DEFAULT '' COMMENT '合作商ID',
  `brand_id`    VARCHAR(32)  NOT NULL DEFAULT 'FusionPOS' COMMENT '设备类型ID',
  `api_base`    VARCHAR(128) NOT NULL DEFAULT 'https://api.congmingpay.com' COMMENT '平台域名',
  `pay_channel` VARCHAR(32)  NOT NULL DEFAULT 'jucai' COMMENT '实际出款通道：jucai/congmingpay',
  `mode`        VARCHAR(16)  NOT NULL DEFAULT 'demo' COMMENT 'demo/production',
  `enabled`     TINYINT      NOT NULL DEFAULT 0 COMMENT '1=对外接口启用',
  `updated_at`  DATETIME     NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='融合POS 接口配置（单行 id=1）';

INSERT INTO `fusion_config` (`id`) VALUES (1)
ON DUPLICATE KEY UPDATE `id`=`id`;

CREATE TABLE IF NOT EXISTS `fusion_order` (
  `id`               BIGINT       NOT NULL AUTO_INCREMENT,
  `order_id`         VARCHAR(64)  NOT NULL COMMENT '平台订单号',
  `shop_id`          VARCHAR(64)  NOT NULL DEFAULT '' COMMENT '平台门店号',
  `short_key`        VARCHAR(64)  NOT NULL DEFAULT '' COMMENT '款台/终端号',
  `sn`               VARCHAR(64)  NOT NULL DEFAULT '' COMMENT '设备序列号',
  `money`            DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '订单金额（元）',
  `body`             VARCHAR(128) NOT NULL DEFAULT '' COMMENT '商品说明',
  `auth_code_tail`   VARCHAR(8)   NOT NULL DEFAULT '' COMMENT '付款码后 4 位（不存全码）',
  `pay_status`       VARCHAR(16)  NOT NULL DEFAULT 'paying' COMMENT 'success/paying/fail',
  `pay_fail_msg`     VARCHAR(255) NOT NULL DEFAULT '',
  `transaction_id`   VARCHAR(64)  NULL COMMENT '商户订单号（返回给平台）',
  `channel_trade_no` VARCHAR(64)  NULL COMMENT '渠道交易号',
  `time_end`         VARCHAR(20)  NULL COMMENT 'yyyyMMddHHmmss',
  `upstream_channel` VARCHAR(32)  NOT NULL DEFAULT '' COMMENT '上游通道码',
  `upstream_trade_no` VARCHAR(64) NULL COMMENT '上游交易号',
  `raw`              MEDIUMTEXT   NULL COMMENT '原始请求',
  `created_at`       DATETIME     NULL,
  `updated_at`       DATETIME     NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_order_id` (`order_id`),
  KEY `idx_txn` (`transaction_id`),
  KEY `idx_channel_trade` (`channel_trade_no`),
  KEY `idx_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='融合POS 收款台账（不写销售单）';

CREATE TABLE IF NOT EXISTS `fusion_refund` (
  `id`                    BIGINT        NOT NULL AUTO_INCREMENT,
  `refund_order_id`       VARCHAR(64)   NOT NULL COMMENT '平台退款单号',
  `order_id`              VARCHAR(64)   NOT NULL COMMENT '原订单号',
  `money`                 DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `refund_status`         VARCHAR(16)   NOT NULL DEFAULT 'refunding' COMMENT 'success/refunding/fail',
  `refund_fail_msg`       VARCHAR(255)  NOT NULL DEFAULT '',
  `refund_transaction_id` VARCHAR(64)   NULL COMMENT '退款流水号（返回给平台）',
  `refund_time`           VARCHAR(20)   NULL,
  `raw`                   MEDIUMTEXT    NULL,
  `created_at`            DATETIME      NULL,
  `updated_at`            DATETIME      NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_refund_no` (`refund_order_id`),
  KEY `idx_order` (`order_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='融合POS 退款台账';

CREATE TABLE IF NOT EXISTS `fusion_event` (
  `id`         BIGINT     NOT NULL AUTO_INCREMENT,
  `type`       VARCHAR(32) NOT NULL DEFAULT '' COMMENT 'auth_callback 等',
  `payload`    MEDIUMTEXT  NULL,
  `created_at` DATETIME    NULL,
  PRIMARY KEY (`id`),
  KEY `idx_type_time` (`type`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='融合POS 平台事件（授权回调等）';

-- 后台菜单权限：复用「系统设置」权限码 pos:settings（融合POS 页挂在设置区）
