-- =====================================================================
-- v1.13.2 会员第三方渠道快照（多通道）
--
-- 背景：以前会员档案只有一组 taimi_* 字段，只能存太米一家的积分/余额。
--       接入鲸有米（OEM 太米）后，同一个会员可能两家都有账，一组字段不够放，
--       列表行也没法同时显示「太米 120 分 / 鲸有米 80 分」。
--
-- 做法：按 (member_id, channel_code) 一行的快照表，渠道编码与付款方式/台账同口径
--       （TAIMI / JINGYOUMI），以后接美团、抖音只加行，不再改表结构。
--       member.taimi_* 保留不动，太米同步成功时继续回写，老页面与收银台读到的还是值。
--
-- 幂等：可重复执行。
-- =====================================================================

CREATE TABLE IF NOT EXISTS `member_channel_snapshot` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `member_id` INT NOT NULL COMMENT '会员 id（member.id）',
  `channel_code` VARCHAR(32) NOT NULL COMMENT '渠道编码：TAIMI / JINGYOUMI / 以后 MEITUAN 等',
  `ext_member_id` VARCHAR(64) DEFAULT NULL COMMENT '对方平台的会员 id',
  `ext_name` VARCHAR(64) DEFAULT NULL COMMENT '对方平台上的会员名',
  `points` INT NOT NULL DEFAULT 0 COMMENT '对方平台剩余积分',
  `balance` DECIMAL(12,2) NOT NULL DEFAULT 0.00 COMMENT '对方平台余额（元）',
  `sync_status` TINYINT NOT NULL DEFAULT 0 COMMENT '0 未同步 1 成功 2 失败',
  `sync_msg` VARCHAR(255) DEFAULT NULL COMMENT '失败原因（成功时置空）',
  `synced_at` DATETIME DEFAULT NULL COMMENT '最近一次同步时间',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_member_channel` (`member_id`, `channel_code`),
  KEY `idx_channel` (`channel_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='会员在各第三方积分渠道的快照（手动同步写入）';

-- 把历史上已经同步过太米的会员迁到新表，避免列表「太米 X 分」突然全空
INSERT INTO `member_channel_snapshot`
  (`member_id`, `channel_code`, `points`, `balance`, `sync_status`, `sync_msg`, `synced_at`)
SELECT `id`, 'TAIMI', IFNULL(`taimi_points`, 0), IFNULL(`taimi_balance`, 0),
       IFNULL(`taimi_sync_status`, 1), `taimi_sync_msg`, `taimi_synced_at`
  FROM `member`
 WHERE `is_deleted` = 0 AND `taimi_synced_at` IS NOT NULL
ON DUPLICATE KEY UPDATE
  `points` = VALUES(`points`),
  `balance` = VALUES(`balance`),
  `sync_status` = VALUES(`sync_status`),
  `sync_msg` = VALUES(`sync_msg`),
  `synced_at` = VALUES(`synced_at`);
