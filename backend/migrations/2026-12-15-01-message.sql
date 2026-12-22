-- ---------------------------------------------------------------------------
-- 站内信
--
-- 两种来源：
--   · 管理员批量发送（kind='admin'，同一批共享 batch_id，便于后台统计已读）
--   · 系统通知（如评论收到点赞，kind='like'，用 ref_type/ref_id 去重）
-- 读/删都以 user_id 为准，避免越权操作别人的信。
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `message` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id`    INT UNSIGNED NOT NULL COMMENT '收件人',
  `sender_id`  INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '发件人，0=系统',
  `batch_id`   CHAR(32) DEFAULT NULL COMMENT '批量发送批次；单条通知为 NULL',
  `kind`       VARCHAR(20) NOT NULL DEFAULT 'system' COMMENT 'system/admin/like',
  `title`      VARCHAR(120) NOT NULL,
  `content`    TEXT NOT NULL,
  `link`       VARCHAR(255) DEFAULT NULL COMMENT '站内跳转链接',
  `ref_type`   VARCHAR(20) DEFAULT NULL COMMENT '关联对象类型，用于通知去重',
  `ref_id`     INT UNSIGNED DEFAULT NULL COMMENT '关联对象 id',
  `is_read`    TINYINT NOT NULL DEFAULT 0,
  `read_at`    DATETIME DEFAULT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_user_read` (`user_id`, `is_read`),
  KEY `idx_user_time` (`user_id`, `created_at`),
  KEY `idx_batch` (`batch_id`),
  CONSTRAINT `fk_message_user` FOREIGN KEY (`user_id`)
    REFERENCES `user` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='站内信';
