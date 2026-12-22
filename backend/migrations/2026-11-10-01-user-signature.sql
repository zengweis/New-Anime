-- 用户个人主页：个性签名
--
-- 个人主页（/user/{id}）需要展示「个人签名」，原 user 表只有 nickname/avatar，
-- 没有可自由填写的短文本字段，这里补一个。
--
-- 长度取 200：签名是单行短语，不需要 TEXT；200 字符足够写一句话，
-- 也避免有人往里灌大段内容把主页撑变形。
-- 允许 NULL 表示未填写，前端据此显示「这个人很懒，什么都没写」。

ALTER TABLE `user`
  ADD COLUMN `signature` VARCHAR(200) DEFAULT NULL COMMENT '个性签名' AFTER `avatar`;
