-- 2026-12-19 顾客评价（自建评价 H5）
-- 小票二维码走「评价系统」时，扫开的 /review.html?no=单号&t=令牌 提交到这里
CREATE TABLE IF NOT EXISTS receipt_review (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  store_id BIGINT NOT NULL DEFAULT 0 COMMENT '门店',
  order_no VARCHAR(50) NOT NULL COMMENT '销售单号（一单一评）',
  score TINYINT NOT NULL DEFAULT 5 COMMENT '评分 1-5',
  tags VARCHAR(255) NOT NULL DEFAULT '' COMMENT '标签，逗号分隔',
  content VARCHAR(1000) NOT NULL DEFAULT '' COMMENT '文字评价',
  contact VARCHAR(64) NOT NULL DEFAULT '' COMMENT '联系方式（选填，不回显）',
  cashier VARCHAR(64) NOT NULL DEFAULT '' COMMENT '收银员（提交时快照）',
  amount DECIMAL(12,2) NOT NULL DEFAULT 0 COMMENT '本单实付',
  ip VARCHAR(64) NOT NULL DEFAULT '',
  ua VARCHAR(255) NOT NULL DEFAULT '',
  status TINYINT NOT NULL DEFAULT 1 COMMENT '1正常 0隐藏（差评刷屏/无效单）',
  reply VARCHAR(500) NOT NULL DEFAULT '' COMMENT '商家回复',
  reply_at DATETIME DEFAULT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_order_no (order_no),
  KEY idx_store_time (store_id, created_at),
  KEY idx_score (score)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='顾客评价（扫码评价）';

-- 权限：零售管理（parent 20）→ 顾客评价
INSERT INTO sys_permission (id, parent_id, name, code, type, path, icon, sort, status)
SELECT 10343, 20, '顾客评价', 'receipt:review', 2, '/receipt-reviews', NULL, 61, 1
WHERE NOT EXISTS (SELECT 1 FROM sys_permission WHERE code='receipt:review');

INSERT INTO sys_permission (id, parent_id, name, code, type, path, icon, sort, status)
SELECT 10344, 10343, '回复/隐藏评价', 'receipt:review:edit', 3, NULL, NULL, 1, 1
WHERE NOT EXISTS (SELECT 1 FROM sys_permission WHERE code='receipt:review:edit');
