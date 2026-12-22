<?php
declare(strict_types=1);

namespace App\Service;

use App\Core\Database;

/**
 * 一起看房间。
 *
 * REST 负责房间创建/信息/密码校验；实时同步由 watch-gateway 负责，
 * 状态热数据保存在网关内存并节流落库到 watch_room。
 */
final class WatchService
{
    public const ROOM_DIGITS = 6;

    private static function shareToken(int $ownerId, int $roomId): string
    {
        return $ownerId . str_pad((string) $roomId, self::ROOM_DIGITS, '0', STR_PAD_LEFT);
    }

    private static function sharePath(int $ownerId, int $roomId): string
    {
        return '/share/watchroom/' . self::shareToken($ownerId, $roomId);
    }

    public static function parseShareToken(string $token): ?int
    {
        if (!preg_match('/^\d+$/', $token) || strlen($token) <= self::ROOM_DIGITS) {
            return null;
        }
        return (int) substr($token, -self::ROOM_DIGITS);
    }

    /** @return array<string,mixed> */
    private static function rowToRoom(array $r): array
    {
        $ownerId = (int) $r['owner_id'];
        $roomId  = (int) $r['id'];
        return [
            'id'             => $roomId,
            'owner_id'       => $ownerId,
            'episode_id'     => (int) $r['episode_id'],
            'has_password'   => $r['password_hash'] !== null && $r['password_hash'] !== '',
            'position_sec'   => (float) $r['position_sec'],
            'playing'        => (int) $r['playing'] === 1,
            'rate'           => (float) $r['rate'],
            'state_seq'      => (int) $r['state_seq'],
            'state_at'       => (string) $r['state_at'],
            'closed'         => (int) $r['closed'] === 1,
            'share_token'    => self::shareToken($ownerId, $roomId),
            'share_path'     => self::sharePath($ownerId, $roomId),
            'created_at'     => (string) $r['created_at'],
            'ep_no'          => $r['ep_no'] !== null ? (float) $r['ep_no'] : null,
            'ep_title'       => $r['ep_title'] ?? null,
            'anime_id'       => $r['anime_id'] !== null ? (int) $r['anime_id'] : null,
            'anime_title'    => $r['anime_title_cn'] ?? ($r['anime_title'] ?? null),
        ];
    }

    /** @return array<string,mixed>|null */
    public static function find(int $roomId): ?array
    {
        $r = Database::one(
            'SELECT w.*, e.`ep_no`, e.`title` AS `ep_title`, e.`anime_id`,
                    a.`title` AS `anime_title`, a.`title_cn` AS `anime_title_cn`
             FROM `watch_room` w
             JOIN `episode` e ON e.`id` = w.`episode_id`
             JOIN `anime` a ON a.`id` = e.`anime_id`
             WHERE w.`id` = :id LIMIT 1',
            ['id' => $roomId]
        );
        return $r === null ? null : self::rowToRoom($r);
    }

    /**
     * 创建房间。
     *
     * @return array<string,mixed>
     * @throws \InvalidArgumentException
     */
    public static function create(int $ownerId, int $episodeId, string $password = ''): array
    {
        if ($ownerId <= 0) {
            throw new \InvalidArgumentException('需要登录');
        }
        if ($episodeId <= 0) {
            throw new \InvalidArgumentException('缺少剧集');
        }
        $ep = Database::one('SELECT `id` FROM `episode` WHERE `id` = :e LIMIT 1', ['e' => $episodeId]);
        if ($ep === null) {
            throw new \InvalidArgumentException('剧集不存在');
        }

        $password = trim($password);
        if (mb_strlen($password) > 32) {
            throw new \InvalidArgumentException('房间密码最长 32 位');
        }
        $hash = $password !== '' ? password_hash($password, PASSWORD_BCRYPT, ['cost' => 10]) : null;

        $id = (int) Database::insert('watch_room', [
            'owner_id'      => $ownerId,
            'episode_id'    => $episodeId,
            'password_hash' => $hash,
        ]);

        return self::find($id) ?? [];
    }

    /**
     * 房间信息（不校验密码，供页面展示与判断是否需要密码）。
     *
     * @return array<string,mixed>
     * @throws \InvalidArgumentException
     */
    public static function info(int $roomId): array
    {
        $room = self::find($roomId);
        if ($room === null || $room['closed']) {
            throw new \InvalidArgumentException('房间不存在或已关闭');
        }
        return $room;
    }

    /**
     * 加入前校验密码，返回房间状态。
     *
     * @return array<string,mixed>
     * @throws \InvalidArgumentException
     */
    public static function join(int $roomId, string $password = ''): array
    {
        $room = self::info($roomId);
        if (!$room['has_password']) {
            return $room;
        }
        $row = Database::one('SELECT `password_hash` FROM `watch_room` WHERE `id` = :id LIMIT 1', ['id' => $roomId]);
        $hash = (string) ($row['password_hash'] ?? '');
        if ($hash === '' || !password_verify($password, $hash)) {
            throw new \InvalidArgumentException('房间密码错误');
        }
        return $room;
    }

    /**
     * 网关节流回写播放状态快照（供重启恢复 / 新连接首次读取）。
     */
    public static function saveState(int $roomId, array $s): void
    {
        if ($roomId <= 0) {
            return;
        }
        $position = max(0.0, (float) ($s['position_sec'] ?? 0));
        $rate     = (float) ($s['rate'] ?? 1.0);
        $playing  = !empty($s['playing']) ? 1 : 0;
        $seq      = max(0, (int) ($s['state_seq'] ?? 0));
        $episodeId = (int) ($s['episode_id'] ?? 0);
        $stateAt  = isset($s['state_at_ms']) && is_numeric($s['state_at_ms'])
            ? date('Y-m-d H:i:s', (int) floor(((int) $s['state_at_ms']) / 1000))
            : date('Y-m-d H:i:s');

        $sets = ['`position_sec` = :pos', '`playing` = :pl', '`rate` = :rt', '`state_seq` = :seq', '`state_at` = :sat', '`updated_at` = NOW()'];
        $bind = ['pos' => $position, 'pl' => $playing, 'rt' => $rate, 'seq' => $seq, 'sat' => $stateAt, 'id' => $roomId];
        if ($episodeId > 0) {
            $sets[] = '`episode_id` = :ep';
            $bind['ep'] = $episodeId;
        }
        $ownerId = (int) ($s['owner_id'] ?? 0);
        if ($ownerId > 0) {
            $sets[] = '`owner_id` = :own';
            $bind['own'] = $ownerId;
        }
        if (!empty($s['closed'])) {
            $sets[] = '`closed` = 1';
        }
        Database::run('UPDATE `watch_room` SET ' . implode(', ', $sets) . ' WHERE `id` = :id', $bind);
    }

    /** 房间近期聊天（最多 50 条，按时间正序） */
    public static function messages(int $roomId, int $limit = 50): array
    {
        $limit = max(1, min(100, $limit));
        $rows = Database::all(
            "SELECT m.`id`, m.`user_id`, m.`kind`, m.`content`, m.`created_at`,
                    u.`username`, u.`nickname`
             FROM `watch_room_message` m
             LEFT JOIN `user` u ON u.`id` = m.`user_id`
             WHERE m.`room_id` = :r
             ORDER BY m.`id` DESC LIMIT $limit",
            ['r' => $roomId]
        );
        $rows = array_reverse($rows);
        $out = [];
        foreach ($rows as $r) {
            $uid = (int) $r['user_id'];
            $isGuest = $uid >= 1000000000;
            $username = (string) ($r['username'] ?? '');
            $nickname = (string) ($r['nickname'] ?: ($r['username'] ?? ''));
            if ($isGuest && $username === '') {
                $username = 'guest_' . $uid;
                $nickname = '??' . str_pad((string) ($uid % 10000), 4, '0', STR_PAD_LEFT);
            }
            $out[] = [
                'id'         => (int) $r['id'],
                'kind'       => (int) $r['kind'],
                'content'    => (string) $r['content'],
                'created_at' => (string) $r['created_at'],
                'user'       => [
                    'id'       => $uid,
                    'username' => $username,
                    'nickname' => $nickname,
                    'guest'    => $isGuest,
                ],
            ];
        }
        return $out;
    }

    /** 写入一条房间聊天，返回落库后的记录 */
    /** 游客令牌仅能播放其房间当前番剧（含同番剧切集）的媒体 */
    public static function guestCanPlay(int $roomId, int $episodeId): bool
    {
        if ($roomId <= 0 || $episodeId <= 0) {
            return false;
        }
        $row = Database::one(
            'SELECT w.`closed`, e.`anime_id` AS `room_anime_id`, e2.`anime_id` AS `ep_anime_id`
             FROM `watch_room` w
             JOIN `episode` e ON e.`id` = w.`episode_id`
             JOIN `episode` e2 ON e2.`id` = :ep
             WHERE w.`id` = :r LIMIT 1',
            ['ep' => $episodeId, 'r' => $roomId]
        );
        return $row !== null
            && (int) $row['closed'] === 0
            && (int) $row['room_anime_id'] > 0
            && (int) $row['room_anime_id'] === (int) $row['ep_anime_id'];
    }

    public static function appendMessage(int $roomId, int $userId, string $content, int $kind = 0): array
    {
        $content = trim($content);
        if ($kind === 0) {
            $content = str_replace(["\r\n", "\r"], "\n", $content);
            if ($content === '') {
                throw new \InvalidArgumentException('消息不能为空');
            }
            if (mb_strlen($content) > 500) {
                $content = mb_substr($content, 0, 500);
            }
        }
        $id = (int) Database::insert('watch_room_message', [
            'room_id' => $roomId,
            'user_id' => $userId,
            'kind'    => $kind,
            'content' => $content,
        ]);
        $row = Database::one(
            'SELECT m.`id`, m.`content`, m.`created_at`, u.`username`, u.`nickname`
             FROM `watch_room_message` m LEFT JOIN `user` u ON u.`id` = m.`user_id`
             WHERE m.`id` = :id LIMIT 1',
            ['id' => $id]
        );
        $isGuest = $userId >= 1000000000;
        $username = (string) ($row['username'] ?? '');
        $nickname = (string) ($row['nickname'] ?: ($row['username'] ?? ''));
        if ($isGuest) {
            $username = 'guest_' . $userId;
            $nickname = '??' . str_pad((string) ($userId % 10000), 4, '0', STR_PAD_LEFT);
        }
        return [
            'id'         => $id,
            'kind'       => $kind,
            'content'    => (string) ($row['content'] ?? $content),
            'created_at' => (string) ($row['created_at'] ?? date('Y-m-d H:i:s')),
            'user'       => [
                'id'       => $userId,
                'username' => $username,
                'nickname' => $nickname,
                'guest'    => $isGuest,
            ],
        ];
    }
}
