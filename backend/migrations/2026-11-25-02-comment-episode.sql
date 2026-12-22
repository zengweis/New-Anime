-- ---------------------------------------------------------------------------
-- 评论区（修正：改为挂在 episode 上，不是 anime）
--
-- 需求变更为「每集下面有评论」，所以评论的主体是剧集而非番剧。
--     · 一级评论 + 楼中楼回复（parent_id 自关联，只两层）
--     · 软删除（status=9）
--     · 不做审核，写入即可见
--
-- 这个迁移把上一版的 comment 表重建为 episode 维度。
-- 由于上一版只在测试站存在、且只有我造的几条测试数据，直接 DROP 重建最干净。
-- 生产库从未应用过上一版，不受影响。
-- ---------------------------------------------------------------------------
DROP TABLE IF EXISTS `comment_like`;
DROP TABLE IF EXISTS `comment`;

CREATE TABLE IF NOT EXISTS `comment` (
  `id`         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `episode_id` INT UNSIGNED NOT NULL COMMENT '所属剧集（评论挂在「这一集」下面）',
  `user_id`    INT UNSIGNED NOT NULL,
  `parent_id`  INT UNSIGNED DEFAULT NULL COMMENT '回复的目标评论；NULL 表示一级评论',
  `content`    VARCHAR(2000) NOT NULL COMMENT '正文，纯文本（入库前已剥离 HTML）',
  `like_count` INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '点赞数（冗余计数，避免每次 COUNT）',
  `status`     TINYINT NOT NULL DEFAULT 0 COMMENT '0正常 9已删除（软删）',
  `ip`         VARCHAR(45) DEFAULT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_episode_time` (`episode_id`, `status`, `created_at`),
  KEY `idx_parent` (`parent_id`),
  KEY `idx_user` (`user_id`),
  CONSTRAINT `fk_comment_episode` FOREIGN KEY (`episode_id`)
    REFERENCES `episode` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_comment_user` FOREIGN KEY (`user_id`)
    REFERENCES `user` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='剧集评论';

-- ---------------------------------------------------------------------------
-- 评论点赞
-- 主键 (user_id, comment_id) 天然防重复点赞。
-- 不建外键：评论软删/用户注销时，点赞记录保留，like_count 由业务层维护。
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `comment_like` (
  `user_id`    INT UNSIGNED NOT NULL,
  `comment_id` INT UNSIGNED NOT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`user_id`,`comment_id`),
  KEY `idx_comment` (`comment_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='评论点赞';
