-- ---------------------------------------------------------------------------
-- 一起看：房间与房间内聊天
-- 同步状态热数据由 watch-gateway 内存持有，这里只做持久化快照。
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `watch_room` (
  `id`            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `owner_id`      INT UNSIGNED NOT NULL,
  `episode_id`    INT UNSIGNED NOT NULL,
  `password_hash` VARCHAR(255) DEFAULT NULL COMMENT '为空表示无需密码',
  `position_sec`  DECIMAL(10,3) NOT NULL DEFAULT 0,
  `playing`       TINYINT NOT NULL DEFAULT 0,
  `rate`          DECIMAL(4,2) NOT NULL DEFAULT 1.00,
  `state_seq`     BIGINT NOT NULL DEFAULT 0,
  `state_at`      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `closed`        TINYINT NOT NULL DEFAULT 0,
  `created_at`    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at`    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_owner` (`owner_id`),
  KEY `idx_closed` (`closed`, `updated_at`),
  CONSTRAINT `fk_watch_room_owner` FOREIGN KEY (`owner_id`)
    REFERENCES `user` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='一起看房间';

CREATE TABLE IF NOT EXISTS `watch_room_message` (
  `id`         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `room_id`    BIGINT UNSIGNED NOT NULL,
  `user_id`    INT UNSIGNED NOT NULL,
  `kind`       TINYINT NOT NULL DEFAULT 0 COMMENT '0聊天 1系统',
  `content`    VARCHAR(500) NOT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_room` (`room_id`, `id`),
  CONSTRAINT `fk_watch_msg_room` FOREIGN KEY (`room_id`)
    REFERENCES `watch_room` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='一起看房间聊天';
