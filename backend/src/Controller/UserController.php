<?php
declare(strict_types=1);

namespace App\Controller;

use App\Core\Auth;
use App\Core\Database;
use App\Core\Request;
use App\Core\Response;

/**
 * 用户个人主页（公开）。
 *
 * 为什么单独一个 Controller 而不是塞进 MeController：
 *   MeController 的方法全部是 `Auth::requireUser()` 的「自己的数据」，
 *   语义是「我的」；而这里是**任何登录/未登录用户都能看的他人主页**，
 *   权限模型完全不同。混在一起最容易出的 bug 就是漏掉 requireUser 或
 *   误把别人的 email 一起吐出去。
 *
 * 隐私边界（刻意）：
 *   - 不返回 email、last_ip、reg_ip、password_hash、invite_code_id
 *   - 不返回 status（避免暴露「该账号被禁用」）
 *   - 只暴露：id / username / nickname / avatar / signature / banner / role / created_at
 */
final class UserController
{
    /**
     * GET /api/users/{id}
     *
     * 返回主页需要的全部数据：资料 + 统计 + 追番 + 观看历史。
     * 一次请求拿全，避免主页开三四个接口把首屏拖慢。
     */
    public function show(array $args): void
    {
        $uid = (int) ($args['id'] ?? 0);
        if ($uid <= 0) {
            Response::notFound('用户不存在');
        }

        $user = Database::one(
            'SELECT `id`,`username`,`nickname`,`avatar`,`signature`,`banner`,`role`,`created_at`
             FROM `user` WHERE `id` = :id AND `status` = 1 LIMIT 1',
            ['id' => $uid]
        );
        if ($user === null) {
            Response::notFound('用户不存在');
        }

        $user['id'] = (int) $user['id'];

        // 是不是本人？后面多处要用，先算一次
        $isSelf = (int) (Auth::id() ?? 0) === $uid;

        /*
         * email 只给本人看。
         * 主页从「/me 迁移过来」之后，账号设置（含邮箱展示）并在这一页，
         * 所以本人视角需要 email；但对外绝不能泄露，否则等于开放邮箱枚举。
         */
        if ($isSelf) {
            $user['email'] = (string) Database::val(
                'SELECT `email` FROM `user` WHERE `id` = :id',
                ['id' => $uid]
            );
        }

        // ---- 统计 ----
        $stats = [
            'favorites' => (int) Database::val(
                'SELECT COUNT(*) FROM `user_favorite` WHERE `user_id` = :u',
                ['u' => $uid]
            ),
            'watched' => (int) Database::val(
                'SELECT COUNT(*) FROM `user_history` WHERE `user_id` = :u',
                ['u' => $uid]
            ),
            'finished' => (int) Database::val(
                'SELECT COUNT(*) FROM `user_history` WHERE `user_id` = :u AND `finished` = 1',
                ['u' => $uid]
            ),
            'danmaku' => (int) Database::val(
                'SELECT COUNT(*) FROM `danmaku` WHERE `user_id` = :u AND `status` = 0',
                ['u' => $uid]
            ),
        ];

        // ---- 追番（与 /api/me/favorites 同构，前端可直接复用卡片组件）----
        $favorites = Database::all(
            'SELECT a.`id`, a.`title`, a.`title_cn`, a.`cover`, a.`year`, a.`season`,
                    a.`status`, a.`ep_count`, a.`last_ep`, a.`updated_at`,
                    COALESCE(h.`max_ep`, 0) AS `watched_ep`, f.`created_at` AS `fav_at`
             FROM `user_favorite` f
             JOIN `anime` a ON a.`id` = f.`anime_id`
             LEFT JOIN (
                 SELECT h2.`anime_id`, MAX(e2.`ep_no`) AS `max_ep`
                 FROM `user_history` h2
                 JOIN `episode` e2 ON e2.`id` = h2.`episode_id`
                 WHERE h2.`user_id` = :u2
                 GROUP BY h2.`anime_id`
             ) h ON h.`anime_id` = a.`id`
             WHERE f.`user_id` = :u
             ORDER BY a.`updated_at` DESC, f.`created_at` DESC
             LIMIT 60',
            ['u' => $uid, 'u2' => $uid]
        );

        foreach ($favorites as &$r) {
            $r['id']         = (int) $r['id'];
            $r['ep_count']   = (int) $r['ep_count'];
            $r['watched_ep'] = (float) $r['watched_ep'];
            $r['has_new']    = $r['last_ep'] !== null
                && (float) $r['last_ep'] > (float) $r['watched_ep'];
        }
        unset($r);

        // ---- 观看历史（只给最近 20 条，主页不需要无限翻）----
        $history = Database::all(
            'SELECT h.`episode_id`, h.`position_sec`, h.`duration_sec`, h.`finished`, h.`updated_at`,
                    e.`ep_no`,
                    a.`id` AS `anime_id`, a.`title`, a.`title_cn`, a.`cover`
             FROM `user_history` h
             JOIN `episode` e ON e.`id` = h.`episode_id`
             JOIN `anime` a ON a.`id` = h.`anime_id`
             WHERE h.`user_id` = :u
             ORDER BY h.`updated_at` DESC
             LIMIT 20',
            ['u' => $uid]
        );

        foreach ($history as &$r) {
            $r['episode_id'] = (int) $r['episode_id'];
            $r['anime_id']   = (int) $r['anime_id'];
            $r['ep_no']      = (float) $r['ep_no'];
            $r['percent']    = (int) $r['duration_sec'] > 0
                ? min(100, (int) round((int) $r['position_sec'] / (int) $r['duration_sec'] * 100))
                : 0;
        }
        unset($r);

        Response::ok([
            'user'      => $user,
            'stats'     => $stats,
            'favorites' => $favorites,
            'history'   => $history,
            'is_self'   => $isSelf,
        ]);
    }

    /**
     * PUT /api/me/profile
     *
     * 改自己的昵称 / 头像 / 签名 / 主页封面。放在 UserController 而不是 MeController，
     * 是因为它属于「用户资料」这一族；路径仍然是 /api/me/* 以保持语义。
     */
    public function updateProfile(): void
    {
        $u   = Auth::requireUser();
        $uid = (int) $u['id'];

        $patch = [];

        /*
         * 四个字段都遵循同一套「显式置空」约定：
         *   字段不存在      → 不动它（用户没改这一项）
         *   字段存在且为 '' → 清空（置 NULL，回到默认展示）
         *   字段存在且有值  → 更新
         *
         * 用 Request::input($k, null) 取原始值而不是 Request::str()：
         * 后者会把 '' 和「未传」都归一成 ''，导致用户永远删不掉已填的内容。
         */
        $nickname = Request::input('nickname', null);
        if ($nickname !== null) {
            $nickname = trim((string) $nickname);
            if (mb_strlen($nickname) > 64) {
                Response::fail('昵称不能超过 64 个字符');
            }
            $patch['nickname'] = $nickname === '' ? null : $nickname;
        }

        $avatar = Request::input('avatar', null);
        if ($avatar !== null) {
            $avatar = trim((string) $avatar);
            if ($avatar !== '') {
                if (!preg_match('#^https?://#i', $avatar)) {
                    Response::fail('头像必须是 http(s) 开头的图片地址');
                }
                if (mb_strlen($avatar) > 500) {
                    Response::fail('头像地址过长');
                }
            }
            $patch['avatar'] = $avatar === '' ? null : $avatar;
        }

        $banner = Request::input('banner', null);
        if ($banner !== null) {
            $banner = trim((string) $banner);
            if ($banner !== '') {
                if (!preg_match('#^https?://#i', $banner)) {
                    Response::fail('主页封面必须是 http(s) 开头的图片地址');
                }
                if (mb_strlen($banner) > 500) {
                    Response::fail('主页封面地址过长');
                }
            }
            $patch['banner'] = $banner === '' ? null : $banner;
        }

        $signature = Request::input('signature', null);
        if ($signature !== null) {
            $signature = trim((string) $signature);
            if (mb_strlen($signature) > 200) {
                Response::fail('签名不能超过 200 个字符');
            }
            $patch['signature'] = $signature === '' ? null : $signature;
        }

        if (!$patch) {
            Response::fail('没有要修改的内容');
        }

        Database::update('user', $patch, '`id` = :id', ['id' => $uid]);

        Response::ok(Auth::user(true), '资料已更新');
    }
}
