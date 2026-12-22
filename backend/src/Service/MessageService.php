<?php
declare(strict_types=1);

namespace App\Service;

use App\Core\Database;

/**
 * 站内信。
 *
 * 两类消息：
 *   · 管理员批量发送（kind='admin'），同批共享 batch_id，后台按批次统计已读
 *   · 系统通知（如评论被点赞，kind='like'），用 ref_type/ref_id 去重避免反复开关赞刷屏
 * 所有用户侧操作都带 user_id 条件，防止越权读/删别人的信。
 */
final class MessageService
{
    public const PAGE_SIZE = 20;
    public const MAX_TITLE = 120;
    public const MAX_CONTENT = 5000;

    // ==================================================================
    //  用户侧
    // ==================================================================

    public static function unreadCount(int $userId): int
    {
        return (int) Database::val(
            'SELECT COUNT(*) FROM `message` WHERE `user_id` = :u AND `is_read` = 0',
            ['u' => $userId]
        );
    }

    /** @return array{list:array,total:int,page:int,per_page:int,unread:int} */
    public static function listForUser(int $userId, int $page = 1, int $perPage = self::PAGE_SIZE): array
    {
        $page    = max(1, $page);
        $perPage = max(1, min(50, $perPage));
        $offset  = ($page - 1) * $perPage;

        $total = (int) Database::val(
            'SELECT COUNT(*) FROM `message` WHERE `user_id` = :u',
            ['u' => $userId]
        );

        $rows = Database::all(
            'SELECT m.`id`, m.`kind`, m.`title`, m.`content`, m.`link`, m.`is_read`,
                    m.`read_at`, m.`created_at`, m.`sender_id`,
                    u.`username` AS `sender_username`, u.`nickname` AS `sender_nickname`
             FROM `message` m
             LEFT JOIN `user` u ON u.`id` = m.`sender_id`
             WHERE m.`user_id` = :u
             ORDER BY m.`id` DESC
             LIMIT ' . $perPage . ' OFFSET ' . $offset,
            ['u' => $userId]
        );

        $list = [];
        foreach ($rows as $r) {
            $senderId = (int) $r['sender_id'];
            $list[] = [
                'id'         => (int) $r['id'],
                'kind'       => (string) $r['kind'],
                'title'      => (string) $r['title'],
                'content'    => (string) $r['content'],
                'link'       => $r['link'] !== null && $r['link'] !== '' ? (string) $r['link'] : null,
                'is_read'    => (int) $r['is_read'] === 1,
                'read_at'    => $r['read_at'],
                'created_at' => $r['created_at'],
                'sender'     => $senderId > 0 ? [
                    'id'       => $senderId,
                    'username' => (string) ($r['sender_username'] ?? ''),
                    'nickname' => (string) ($r['sender_nickname'] ?: ($r['sender_username'] ?? '')),
                ] : null,
            ];
        }

        return [
            'list'     => $list,
            'total'    => $total,
            'page'     => $page,
            'per_page' => $perPage,
            'unread'   => self::unreadCount($userId),
        ];
    }

    public static function markRead(int $id, int $userId): bool
    {
        $row = Database::one(
            'SELECT `id`,`is_read` FROM `message` WHERE `id` = :m AND `user_id` = :u LIMIT 1',
            ['m' => $id, 'u' => $userId]
        );
        if ($row === null) {
            return false;
        }
        if ((int) $row['is_read'] === 0) {
            Database::run(
                'UPDATE `message` SET `is_read` = 1, `read_at` = NOW() WHERE `id` = :m AND `user_id` = :u',
                ['m' => $id, 'u' => $userId]
            );
        }
        return true;
    }

    public static function markAllRead(int $userId): int
    {
        return Database::run(
            'UPDATE `message` SET `is_read` = 1, `read_at` = NOW() WHERE `user_id` = :u AND `is_read` = 0',
            ['u' => $userId]
        )->rowCount();
    }

    public static function delete(int $id, int $userId): bool
    {
        return Database::run(
            'DELETE FROM `message` WHERE `id` = :m AND `user_id` = :u',
            ['m' => $id, 'u' => $userId]
        )->rowCount() > 0;
    }

    // ==================================================================
    //  系统通知
    // ==================================================================

    /**
     * 评论被点赞时给作者发一条通知。
     * 自己赞自己不通知；同一个人对同一条评论反复点/取消只保留一条未读。
     */
    public static function notifyLike(int $commentId, int $likerId): void
    {
        $c = Database::one(
            'SELECT c.`id`, c.`user_id`, c.`content`, c.`episode_id`, c.`status`,
                    e.`ep_no`,
                    a.`title` AS `anime_title`, a.`title_cn` AS `anime_title_cn`
             FROM `comment` c
             JOIN `episode` e ON e.`id` = c.`episode_id`
             JOIN `anime` a ON a.`id` = e.`anime_id`
             WHERE c.`id` = :c LIMIT 1',
            ['c' => $commentId]
        );
        if ($c === null || (int) $c['status'] !== 0) {
            return;
        }

        $ownerId = (int) $c['user_id'];
        if ($ownerId <= 0 || $ownerId === $likerId) {
            return;
        }

        $dup = Database::val(
            "SELECT 1 FROM `message`
             WHERE `user_id` = :u AND `sender_id` = :s AND `kind` = 'like'
               AND `ref_type` = 'comment' AND `ref_id` = :r AND `is_read` = 0
             LIMIT 1",
            ['u' => $ownerId, 's' => $likerId, 'r' => $commentId]
        );
        if ($dup !== null) {
            return;
        }

        $liker = Database::one(
            'SELECT `username`,`nickname` FROM `user` WHERE `id` = :id LIMIT 1',
            ['id' => $likerId]
        );
        $likerName = $liker !== null
            ? (string) ($liker['nickname'] ?: $liker['username'])
            : '有人';

        $epNo = (float) $c['ep_no'];
        $epStr = $epNo <= 0
            ? '合集'
            : '第 ' . (floor($epNo) === $epNo ? (string) (int) $epNo : rtrim(rtrim(number_format($epNo, 1, '.', ''), '0'), '.')) . ' 集';
        $animeTitle = (string) ($c['anime_title_cn'] ?: $c['anime_title']);
        $excerpt = (string) $c['content'];
        if (mb_strlen($excerpt) > 60) {
            $excerpt = mb_substr($excerpt, 0, 60) . '…';
        }

        Database::insert('message', [
            'user_id'    => $ownerId,
            'sender_id'  => $likerId,
            'kind'       => 'like',
            'title'      => '你的评论收到了新的点赞',
            'content'    => $likerName . ' 赞了你在《' . $animeTitle . '》' . $epStr . '下的评论：' . $excerpt,
            'link'       => '/play/' . (int) $c['episode_id'],
            'ref_type'   => 'comment',
            'ref_id'     => $commentId,
        ]);
    }

    // ==================================================================
    //  管理员侧
    // ==================================================================

    /**
     * 批量发送站内信。
     *
     * @param array<int,string> $usernames target='users' 时的接收用户名列表
     * @return array{batch_id:string,recipient_count:int}
     * @throws \InvalidArgumentException
     */
    public static function sendAdmin(
        int $senderId,
        string $title,
        string $content,
        string $target = 'all',
        array $usernames = []
    ): array {
        $title   = trim($title);
        $content = str_replace(["\r\n", "\r"], "\n", trim($content));

        if ($title === '') {
            throw new \InvalidArgumentException('标题不能为空');
        }
        if (mb_strlen($title) > self::MAX_TITLE) {
            throw new \InvalidArgumentException('标题最长 ' . self::MAX_TITLE . ' 个字');
        }
        if ($content === '') {
            throw new \InvalidArgumentException('正文不能为空');
        }
        if (mb_strlen($content) > self::MAX_CONTENT) {
            throw new \InvalidArgumentException('正文最长 ' . self::MAX_CONTENT . ' 个字');
        }

        if ($target === 'users') {
            $names = [];
            foreach ($usernames as $n) {
                $n = trim((string) $n);
                if ($n !== '') {
                    $names[$n] = true;
                }
            }
            $names = array_keys($names);
            if (!$names) {
                throw new \InvalidArgumentException('请填写接收用户的用户名');
            }
            $ph   = implode(',', array_fill(0, count($names), '?'));
            $rows = Database::all("SELECT `id`,`username` FROM `user` WHERE `username` IN ($ph)", $names);
            $found = [];
            foreach ($rows as $r) {
                $found[(string) $r['username']] = (int) $r['id'];
            }
            $missing = array_values(array_diff($names, array_keys($found)));
            if ($missing) {
                throw new \InvalidArgumentException('用户不存在：' . implode('、', array_slice($missing, 0, 10)));
            }
            $userIds = array_values(array_unique(array_values($found)));
        } else {
            $rows = Database::all('SELECT `id` FROM `user` WHERE `status` = 1');
            $userIds = array_values(array_unique(array_map(static fn(array $r): int => (int) $r['id'], $rows)));
        }

        if (!$userIds) {
            throw new \InvalidArgumentException('没有可发送的用户');
        }

        $batchId = bin2hex(random_bytes(16));
        $pdo     = Database::pdo();
        Database::beginTransaction();
        try {
            foreach (array_chunk($userIds, 400) as $chunk) {
                $ph   = implode(',', array_fill(0, count($chunk), '(?,?,?,?,?,?)'));
                $sql  = 'INSERT INTO `message` (`user_id`,`sender_id`,`batch_id`,`kind`,`title`,`content`) VALUES ' . $ph;
                $vals = [];
                foreach ($chunk as $uid) {
                    $vals[] = $uid;
                    $vals[] = $senderId;
                    $vals[] = $batchId;
                    $vals[] = 'admin';
                    $vals[] = $title;
                    $vals[] = $content;
                }
                $st = $pdo->prepare($sql);
                $st->execute($vals);
            }
            Database::commit();
        } catch (\Throwable $e) {
            Database::rollback();
            throw $e;
        }

        return ['batch_id' => $batchId, 'recipient_count' => count($userIds)];
    }

    /**
     * 后台发送记录（按 batch_id 聚合）。
     *
     * @return array{list:array,total:int,page:int,per_page:int,stats:array{sent:int,read:int}}
     */
    public static function adminBatches(int $page = 1, int $perPage = 20): array
    {
        $page    = max(1, $page);
        $perPage = max(1, min(100, $perPage));
        $offset  = ($page - 1) * $perPage;

        $total = (int) Database::val(
            'SELECT COUNT(DISTINCT `batch_id`) FROM `message` WHERE `batch_id` IS NOT NULL'
        );

        $statsRow = Database::one(
            'SELECT COUNT(*) AS `sent`, COALESCE(SUM(`is_read` = 1), 0) AS `read_count`
             FROM `message` WHERE `batch_id` IS NOT NULL'
        );
        $stats = [
            'sent' => (int) ($statsRow['sent'] ?? 0),
            'read' => (int) ($statsRow['read_count'] ?? 0),
        ];

        $rows = Database::all(
            "SELECT `batch_id`, `sender_id`, MIN(`created_at`) AS `created_at`,
                    COUNT(*) AS `recipient_count`, COALESCE(SUM(`is_read` = 1), 0) AS `read_count`
             FROM `message`
             WHERE `batch_id` IS NOT NULL
             GROUP BY `batch_id`, `sender_id`
             ORDER BY MAX(`id`) DESC
             LIMIT $perPage OFFSET $offset"
        );

        if (!$rows) {
            return ['list' => [], 'total' => $total, 'page' => $page, 'per_page' => $perPage, 'stats' => $stats];
        }

        $batches = array_map(static fn(array $r): string => (string) $r['batch_id'], $rows);
        $ph      = implode(',', array_fill(0, count($batches), '?'));
        $first   = Database::all(
            "SELECT m.`batch_id`, m.`title`, m.`content`
             FROM `message` m
             JOIN (
               SELECT `batch_id`, MIN(`id`) AS `mid`
               FROM `message` WHERE `batch_id` IN ($ph)
               GROUP BY `batch_id`
             ) t ON t.`mid` = m.`id`",
            $batches
        );
        $meta = [];
        foreach ($first as $f) {
            $meta[(string) $f['batch_id']] = [
                'title'   => (string) $f['title'],
                'content' => (string) $f['content'],
            ];
        }

        $senderIds = array_values(array_unique(array_filter(
            array_map(static fn(array $r): int => (int) $r['sender_id'], $rows)
        )));
        $senders = [];
        if ($senderIds) {
            $ph2 = implode(',', array_fill(0, count($senderIds), '?'));
            foreach (Database::all("SELECT `id`,`username`,`nickname` FROM `user` WHERE `id` IN ($ph2)", $senderIds) as $u) {
                $senders[(int) $u['id']] = (string) ($u['nickname'] ?: $u['username']);
            }
        }

        $list = [];
        foreach ($rows as $r) {
            $bid = (string) $r['batch_id'];
            $sid = (int) $r['sender_id'];
            $list[] = [
                'batch_id'        => $bid,
                'title'           => $meta[$bid]['title'] ?? '—',
                'content'         => $meta[$bid]['content'] ?? '',
                'sender_id'       => $sid,
                'sender_name'     => $senders[$sid] ?? ($sid > 0 ? '管理员' : '系统'),
                'recipient_count' => (int) $r['recipient_count'],
                'read_count'      => (int) $r['read_count'],
                'created_at'      => $r['created_at'],
            ];
        }

        return [
            'list'     => $list,
            'total'    => $total,
            'page'     => $page,
            'per_page' => $perPage,
            'stats'    => $stats,
        ];
    }
}
