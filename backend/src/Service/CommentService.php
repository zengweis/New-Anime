<?php
declare(strict_types=1);

namespace App\Service;

use App\Core\Database;

/**
 * 剧集评论。
 *
 * 粒度：**挂在 episode 上**（每集一个评论区），不是番剧维度。
 * 与弹幕的区别：
 *   · 弹幕随视频时间轴滚动，是「逐帧吐槽」，短、快
 *   · 评论挂在那一集下面，独立成块，长文、可回复、可点赞
 *
 * 结构：一级评论 + 楼中楼回复（只两层）。不做无限嵌套 —— 手机窄屏下深层
 * 缩进会把正文挤没，且查询复杂度陡增，收益远小于成本。
 *
 * 规则：
 *   · 读公开，写要登录
 *   · 不做审核，写入即可见；软删除（status=9）
 *   · 入库前剥离 HTML（与 DanmakuService::cleanText 同一套思路，防存储型 XSS）
 */
final class CommentService
{
    /** 正文长度上限（按字符数，不是字节） */
    public const MAX_LEN = 2000;

    /** 一级评论每页条数 */
    public const PAGE_SIZE = 20;

    /** 每条一级评论最多带出的回复数（超出显示「还有 N 条」） */
    public const REPLY_PREVIEW = 3;

    /** 单用户在同一集下的评论总量上限（含已删除，防刷） */
    public const MAX_PER_EPISODE = 100;

    /** 滑动窗口限速 */
    public const BURST_WINDOW = 60;
    public const BURST_MAX = 5;

    /** 相同内容在此窗口内不允许重复（秒） */
    public const DUP_WINDOW = 120;

    // ==================================================================
    //  文本处理
    // ==================================================================

    /**
     * 评论正文清洗。
     *
     * 比弹幕宽松一点：保留换行（长评需要分段），但仍剥离 HTML。
     * 顺序：strip_tags 处理完整标签 → 再去掉残留尖括号，防止分片拼接后重组标签。
     */
    public static function cleanContent(string $raw): string
    {
        $t = str_replace(["\r\n", "\r"], "\n", $raw);
        $t = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]+/u', '', $t) ?? $t;

        // 剥离 HTML（防存储型 XSS）
        $t = strip_tags($t);
        $t = str_replace(['<', '>'], '', $t);

        // 行尾空格去掉，连续空行压成一个
        $t = preg_replace("/[ \t]+$/mu", '', $t) ?? $t;
        $t = preg_replace("/\n{3,}/u", "\n\n", $t) ?? $t;

        return trim($t);
    }

    // ==================================================================
    //  读
    // ==================================================================

    /**
     * 某一集的评论列表（一级 + 回复预览）。
     *
     * @param int $uid 当前用户 id（0=未登录），用于标 is_mine / liked
     * @return array{list:array,total:int,page:int,per_page:int}
     */
    public static function listByEpisode(int $episodeId, int $page, int $perPage, int $uid = 0): array
    {
        $page    = max(1, $page);
        $perPage = max(1, min(50, $perPage));
        $offset  = ($page - 1) * $perPage;

        // 总数只算一级评论（回复跟着一级走，不单独分页）
        $total = (int) Database::val(
            'SELECT COUNT(*) FROM `comment`
             WHERE `episode_id` = :e AND `parent_id` IS NULL AND `status` = 0',
            ['e' => $episodeId]
        );

        $rows = Database::all(
            'SELECT c.`id`, c.`user_id`, c.`content`, c.`like_count`, c.`created_at`,
                    u.`username`, u.`nickname`, u.`avatar`
             FROM `comment` c
             JOIN `user` u ON u.`id` = c.`user_id`
             WHERE c.`episode_id` = :e AND c.`parent_id` IS NULL AND c.`status` = 0
             ORDER BY c.`created_at` DESC, c.`id` DESC
             LIMIT ' . $perPage . ' OFFSET ' . $offset,
            ['e' => $episodeId]
        );

        if (!$rows) {
            return ['list' => [], 'total' => $total, 'page' => $page, 'per_page' => $perPage];
        }

        $ids = array_map(static fn(array $r): int => (int) $r['id'], $rows);

        $counts   = self::replyCounts($ids);
        $previews = self::replyPreviews($ids, self::REPLY_PREVIEW);
        $liked    = self::likedIds($ids, $uid);

        $list = [];
        foreach ($rows as $r) {
            $id = (int) $r['id'];
            $list[] = [
                'id'          => $id,
                'content'     => (string) $r['content'],
                'like_count'  => (int) $r['like_count'],
                'created_at'  => $r['created_at'],
                'is_mine'     => $uid > 0 && (int) $r['user_id'] === $uid,
                'liked'       => isset($liked[$id]),
                'user'        => self::userBrief($r),
                'reply_count' => $counts[$id] ?? 0,
                'replies'     => $previews[$id] ?? [],
            ];
        }

        return [
            'list'     => $list,
            'total'    => $total,
            'page'     => $page,
            'per_page' => $perPage,
        ];
    }

    /**
     * 某条一级评论的全部回复（点击「展开」时调用）。
     *
     * @return array<int,array<string,mixed>>
     */
    public static function replies(int $commentId, int $uid = 0): array
    {
        $rows = Database::all(
            'SELECT c.`id`, c.`user_id`, c.`content`, c.`like_count`, c.`created_at`,
                    u.`username`, u.`nickname`, u.`avatar`
             FROM `comment` c
             JOIN `user` u ON u.`id` = c.`user_id`
             WHERE c.`parent_id` = :p AND c.`status` = 0
             ORDER BY c.`created_at` ASC, c.`id` ASC
             LIMIT 200',
            ['p' => $commentId]
        );

        $ids   = array_map(static fn(array $r): int => (int) $r['id'], $rows);
        $liked = self::likedIds($ids, $uid);

        $out = [];
        foreach ($rows as $r) {
            $out[] = [
                'id'         => (int) $r['id'],
                'content'    => (string) $r['content'],
                'like_count' => (int) $r['like_count'],
                'created_at' => $r['created_at'],
                'is_mine'    => $uid > 0 && (int) $r['user_id'] === $uid,
                'liked'      => isset($liked[(int) $r['id']]),
                'user'       => self::userBrief($r),
            ];
        }
        return $out;
    }

    /** 某集的评论总数（只算可见的一级评论） */
    public static function countByEpisode(int $episodeId): int
    {
        return (int) Database::val(
            'SELECT COUNT(*) FROM `comment`
             WHERE `episode_id` = :e AND `parent_id` IS NULL AND `status` = 0',
            ['e' => $episodeId]
        );
    }

    // ==================================================================
    //  写
    // ==================================================================

    /**
     * 发表评论或回复。
     *
     * @param int|null $parentId 回复目标；null 表示一级评论
     * @return array{id:int,parent_id:?int}
     * @throws \InvalidArgumentException 校验/限速不通过（消息可直接展示）
     */
    public static function create(
        int $episodeId,
        int $userId,
        string $rawContent,
        ?int $parentId = null,
        ?string $ip = null
    ): array {
        if (Database::val('SELECT 1 FROM `episode` WHERE `id` = :e', ['e' => $episodeId]) === null) {
            throw new \InvalidArgumentException('剧集不存在');
        }
        if ($userId <= 0) {
            throw new \InvalidArgumentException('需要登录才能评论');
        }

        $content = self::cleanContent($rawContent);
        if ($content === '') {
            throw new \InvalidArgumentException('评论内容不能为空');
        }
        if (mb_strlen($content) > self::MAX_LEN) {
            throw new \InvalidArgumentException('评论最长 ' . self::MAX_LEN . ' 个字');
        }

        // ---- 回复：目标必须存在、可见，且属于同一集 ----
        if ($parentId !== null) {
            $parent = Database::one(
                'SELECT `id`,`episode_id`,`parent_id`,`status` FROM `comment` WHERE `id` = :p LIMIT 1',
                ['p' => $parentId]
            );
            if ($parent === null || (int) $parent['status'] !== 0) {
                throw new \InvalidArgumentException('要回复的评论不存在或已删除');
            }
            if ((int) $parent['episode_id'] !== $episodeId) {
                throw new \InvalidArgumentException('评论不属于该剧集');
            }
            // 只做两层：回复一条回复时挂到它的一级评论下（保持楼层扁平）
            if ($parent['parent_id'] !== null) {
                $parentId = (int) $parent['parent_id'];
            }
        }

        self::guardRate($userId, $episodeId, $content);

        $id = (int) Database::insert('comment', [
            'episode_id' => $episodeId,
            'user_id'    => $userId,
            'parent_id'  => $parentId,
            'content'    => $content,
            'ip'         => $ip !== null && $ip !== '' ? mb_substr($ip, 0, 45) : null,
        ]);

        return ['id' => $id, 'parent_id' => $parentId];
    }

    /**
     * 删除评论（软删）。
     *
     * 权限规则：
     *   · 作者本人可以删自己的
     *   · **管理员可以删任何人的**（内容管理需要，否则恶意评论只能等作者自觉）
     * 两种情况都是软删（status=9），误删可由管理员改回 0。
     *
     * @param bool $isAdmin 调用方是否管理员（由 Controller 从鉴权结果传入）
     * @return array{ok:bool,msg:string}
     */
    public static function delete(int $commentId, int $userId, bool $isAdmin = false): array
    {
        $row = Database::one(
            'SELECT `id`,`user_id`,`status` FROM `comment` WHERE `id` = :c LIMIT 1',
            ['c' => $commentId]
        );
        if ($row === null) {
            return ['ok' => false, 'msg' => '评论不存在'];
        }

        $isOwner = (int) $row['user_id'] === $userId;
        if (!$isOwner && !$isAdmin) {
            return ['ok' => false, 'msg' => '只能删除自己的评论'];
        }

        if ((int) $row['status'] !== 0) {
            return ['ok' => true, 'msg' => '评论已删除'];
        }

        Database::run('UPDATE `comment` SET `status` = 9 WHERE `id` = :c', ['c' => $commentId]);

        return [
            'ok'  => true,
            'msg' => $isOwner ? '评论已删除' : '评论已被管理员删除',
        ];
    }

    /** 点赞 / 取消点赞。返回最新点赞数与状态。 */
    public static function toggleLike(int $commentId, int $userId): array
    {
        $row = Database::one(
            'SELECT `id`,`status` FROM `comment` WHERE `id` = :c LIMIT 1',
            ['c' => $commentId]
        );
        if ($row === null || (int) $row['status'] !== 0) {
            throw new \InvalidArgumentException('评论不存在或已删除');
        }

        // 先试删（取消赞），删到了就说明之前赞过
        $off = Database::run(
            'DELETE FROM `comment_like` WHERE `user_id` = :u AND `comment_id` = :c',
            ['u' => $userId, 'c' => $commentId]
        )->rowCount();

        if ($off > 0) {
            // GREATEST 兜住历史脏数据，避免计数变负
            Database::run(
                'UPDATE `comment` SET `like_count` = GREATEST(0, `like_count` - 1) WHERE `id` = :c',
                ['c' => $commentId]
            );
            $liked = false;
        } else {
            Database::run(
                'INSERT IGNORE INTO `comment_like` (`user_id`,`comment_id`) VALUES (:u, :c)',
                ['u' => $userId, 'c' => $commentId]
            );
            Database::run(
                'UPDATE `comment` SET `like_count` = `like_count` + 1 WHERE `id` = :c',
                ['c' => $commentId]
            );
            $liked = true;

            // 通知评论作者（自己赞自己不通知；通知失败不能影响点赞本身）
            try {
                MessageService::notifyLike($commentId, $userId);
            } catch (\Throwable $e) {
                \App\Core\Log::write('error', 'like notify failed', [
                    'comment_id' => $commentId,
                    'user_id'    => $userId,
                    'error'      => $e->getMessage(),
                ]);
            }
        }

        $cnt = (int) Database::val(
            'SELECT `like_count` FROM `comment` WHERE `id` = :c',
            ['c' => $commentId]
        );

        return ['liked' => $liked, 'like_count' => $cnt];
    }

    // ==================================================================
    //  护栏
    // ==================================================================

    /** @throws \InvalidArgumentException */
    private static function guardRate(int $userId, int $episodeId, string $content): void
    {
        // 1) 突发限速
        $burst = (int) Database::val(
            'SELECT COUNT(*) FROM `comment`
             WHERE `user_id` = :u AND `created_at` > NOW() - INTERVAL ' . self::BURST_WINDOW . ' SECOND',
            ['u' => $userId]
        );
        if ($burst >= self::BURST_MAX) {
            throw new \InvalidArgumentException(
                '发得太快了，' . self::BURST_WINDOW . ' 秒内最多 ' . self::BURST_MAX . ' 条'
            );
        }

        // 2) 单集总量上限（含已删除，避免「删了再刷」）
        $total = (int) Database::val(
            'SELECT COUNT(*) FROM `comment` WHERE `user_id` = :u AND `episode_id` = :e',
            ['u' => $userId, 'e' => $episodeId]
        );
        if ($total >= self::MAX_PER_EPISODE) {
            throw new \InvalidArgumentException(
                '你在这一集下的评论已达上限（' . self::MAX_PER_EPISODE . ' 条）'
            );
        }

        // 3) 重复内容
        $dup = Database::val(
            'SELECT 1 FROM `comment`
             WHERE `user_id` = :u AND `episode_id` = :e AND `content` = :c
               AND `created_at` > NOW() - INTERVAL ' . self::DUP_WINDOW . ' SECOND
             LIMIT 1',
            ['u' => $userId, 'e' => $episodeId, 'c' => $content]
        );
        if ($dup !== null) {
            throw new \InvalidArgumentException('你刚刚发过一样的评论');
        }
    }

    // ==================================================================
    //  内部工具
    // ==================================================================

    /** @return array<string,mixed> */
    private static function userBrief(array $r): array
    {
        return [
            'id'       => (int) $r['user_id'],
            'username' => (string) $r['username'],
            'nickname' => (string) ($r['nickname'] ?: $r['username']),
            'avatar'   => $r['avatar'] !== null && $r['avatar'] !== '' ? (string) $r['avatar'] : null,
        ];
    }

    /** @param array<int,int> $ids @return array<int,int> */
    private static function replyCounts(array $ids): array
    {
        if (!$ids) {
            return [];
        }
        $in = implode(',', array_map('intval', $ids));
        $rows = Database::all(
            "SELECT `parent_id`, COUNT(*) AS `n`
             FROM `comment`
             WHERE `parent_id` IN ($in) AND `status` = 0
             GROUP BY `parent_id`"
        );
        $out = [];
        foreach ($rows as $r) {
            $out[(int) $r['parent_id']] = (int) $r['n'];
        }
        return $out;
    }

    /**
     * 每条一级评论的前 N 条回复。
     *
     * 用一次查询取回所有 parent 的回复，再在 PHP 里按 parent_id 分组截断。
     * 不能每条评论查一次 —— 20 条一级评论就是 20 次数据库往返。
     *
     * @param array<int,int> $ids
     * @return array<int,array<int,array<string,mixed>>>
     */
    private static function replyPreviews(array $ids, int $per): array
    {
        if (!$ids) {
            return [];
        }
        $in = implode(',', array_map('intval', $ids));

        // 窗口函数按 parent 分区取前 N 条（MySQL 8 支持，项目最低要求已是 8.0）
        $rows = Database::all(
            "SELECT * FROM (
                SELECT c.`id`, c.`parent_id`, c.`user_id`, c.`content`, c.`like_count`, c.`created_at`,
                       u.`username`, u.`nickname`, u.`avatar`,
                       ROW_NUMBER() OVER (PARTITION BY c.`parent_id` ORDER BY c.`created_at` ASC, c.`id` ASC) AS `rn`
                FROM `comment` c
                JOIN `user` u ON u.`id` = c.`user_id`
                WHERE c.`parent_id` IN ($in) AND c.`status` = 0
            ) t WHERE t.`rn` <= $per"
        );

        $out = [];
        foreach ($rows as $r) {
            $pid = (int) $r['parent_id'];
            $out[$pid][] = [
                'id'         => (int) $r['id'],
                'content'    => (string) $r['content'],
                'like_count' => (int) $r['like_count'],
                'created_at' => $r['created_at'],
                'user'       => self::userBrief($r),
            ];
        }
        return $out;
    }

    /**
     * 当前用户已点赞的评论 id 集合。
     *
     * @param array<int,int> $ids
     * @return array<int,bool>
     */
    private static function likedIds(array $ids, int $uid): array
    {
        if ($uid <= 0 || !$ids) {
            return [];
        }
        $in = implode(',', array_map('intval', $ids));
        $rows = Database::all(
            "SELECT `comment_id` FROM `comment_like`
             WHERE `user_id` = :u AND `comment_id` IN ($in)",
            ['u' => $uid]
        );
        $out = [];
        foreach ($rows as $r) {
            $out[(int) $r['comment_id']] = true;
        }
        return $out;
    }
}
