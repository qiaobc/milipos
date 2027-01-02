-- ============================================================
-- V1.10.0 后台网页登录会话表
-- 用途：后台账号在别处再次登录时，给操作员一个「你的账号已在另一处登录」的提示
--       （只提示，不拦登录、不踢已在线的人；操作员若发现不是本人可自行改密码）
-- 作用范围：仅 Web 后台。Windows 收银台 / 安卓收款机是直接登录，不写这张表、不受影响。
-- 幂等：可重复执行
-- ============================================================

CREATE TABLE IF NOT EXISTS `sys_web_session` (
  `id`             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id`        INT             NOT NULL COMMENT '账号ID（sys_user.id）',
  `sid`            VARCHAR(48)     NOT NULL COMMENT '会话号，写进 JWT 的 sid 字段',
  `username`       VARCHAR(64)              DEFAULT NULL COMMENT '登录账号',
  `real_name`      VARCHAR(64)              DEFAULT NULL COMMENT '姓名',
  `ip`             VARCHAR(64)              DEFAULT NULL COMMENT '登录 IP',
  `ua`             VARCHAR(255)             DEFAULT NULL COMMENT '浏览器 User-Agent',
  `login_at`       DATETIME        NOT NULL COMMENT '登录时间',
  `last_active_at` DATETIME        NOT NULL COMMENT '最后活动时间',
  `logout_at`      DATETIME                 DEFAULT NULL COMMENT '退出时间，NULL=未正常退出',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_sid` (`sid`),
  KEY `idx_user_login` (`user_id`, `login_at`),
  KEY `idx_user_open` (`user_id`, `logout_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='后台网页登录会话（重复登录提示用，收银台不写）';
