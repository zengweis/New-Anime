-- 用户个人主页：自定义主页封面（横幅图）
--
-- 个人主页顶部本来就有一条 150px 的横幅，此前是固定的蓝色渐变，
-- 用户无法自定义。这里加一列存图片直链，前端有值就用它做 background-image，
-- 为空则回退到默认渐变 —— 因此历史用户不需要任何数据回填。
--
-- 长度与 avatar 保持一致（500），同样是外链；校验放在 UserController 里统一做，
-- 库里只保证「要么是合法 URL，要么 NULL」。

ALTER TABLE `user`
  ADD COLUMN `banner` VARCHAR(500) DEFAULT NULL COMMENT '个人主页封面图地址' AFTER `signature`;
