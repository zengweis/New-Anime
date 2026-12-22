<?php
declare(strict_types=1);

namespace App\Controller;

use App\Core\Auth;
use App\Core\Request;
use App\Core\Response;
use App\Service\WatchService;

/**
 * 一起看房间接口（支持登录用户与分享链接游客）。
 */
final class WatchController
{
    /** POST /api/watch/rooms —— 创建房间 {episode_id, password?}（仅登录用户） */
    public function create(array $args): void
    {
        $u = Auth::requireUser();
        try {
            $room = WatchService::create(
                (int) $u['id'],
                Request::int('episode_id'),
                Request::str('password')
            );
        } catch (\InvalidArgumentException $e) {
            Response::fail($e->getMessage());
        }
        Response::ok($room, '房间已创建');
    }

    /** GET /api/watch/rooms/{id}/info —— 登录用户或分享链接/游客令牌可读 */
    public function info(array $args): void
    {
        $id = (int) ($args['id'] ?? 0);
        $user = Auth::user();
        if ($user === null) {
            $guest = Auth::watchGuest($id);
            if ($guest === null) {
                $share = Request::str('share_token');
                if ($share === '') {
                    Response::error('请通过分享链接进入房间', 401);
                }
                try {
                    $room = WatchService::info($id);
                } catch (\InvalidArgumentException $e) {
                    Response::fail($e->getMessage());
                    return;
                }
                if (!hash_equals((string) $room['share_token'], $share)) {
                    Response::error('分享链接无效', 403);
                }
                Response::ok($room);
                return;
            }
        }
        try {
            Response::ok(WatchService::info($id));
        } catch (\InvalidArgumentException $e) {
            Response::fail($e->getMessage());
        }
    }

    /** POST /api/watch/rooms/{id}/join ?? ?????????????????? */
    public function join(array $args): void
    {
        $id = (int) ($args['id'] ?? 0);
        $password = Request::str('password');
        $user = Auth::user();

        if ($user === null) {
            $guest = Auth::watchGuest($id);
            if ($guest !== null) {
                try {
                    Response::ok(WatchService::info($id));
                } catch (\InvalidArgumentException $e) {
                    Response::fail($e->getMessage());
                }
                return;
            }
            $share = Request::str('share_token');
            if ($share === '') {
                Response::error('???????????', 401);
            }
            try {
                $room = WatchService::info($id);
            } catch (\InvalidArgumentException $e) {
                Response::fail($e->getMessage());
                return;
            }
            if (!hash_equals((string) $room['share_token'], $share)) {
                Response::error('??????', 403);
            }
            try {
                $room = WatchService::join($id, $password);
            } catch (\InvalidArgumentException $e) {
                Response::fail($e->getMessage());
                return;
            }
            $issued = Auth::issueWatchGuest($id);
            $room['guest_token'] = $issued['token'];
            Response::ok($room);
            return;
        }

        try {
            Response::ok(WatchService::join($id, $password));
        } catch (\InvalidArgumentException $e) {
            Response::fail($e->getMessage());
        }
    }

    /** GET /api/watch/guest-session —— 网关校验游客令牌 */
    public function guestSession(array $args): void
    {
        $guest = Auth::parseWatchGuest(Request::token());
        if ($guest === null) {
            Response::error('游客会话无效或已过期', 401);
        }
        $gid = (int) $guest['gid'];
        Response::ok([
            'room_id' => (int) $guest['rid'],
            'user' => [
                'id'       => $gid,
                'username' => 'guest_' . $gid,
                'nickname' => (string) ($guest['nick'] ?? ('游客' . $gid)),
                'guest'    => true,
            ],
        ]);
    }

    /** GET /api/watch/rooms/{id}/messages —— 房间聊天记录 */
    public function messages(array $args): void
    {
        $id = (int) ($args['id'] ?? 0);
        if (Auth::user() === null && Auth::watchGuest($id) === null) {
            Response::error('未登录或游客会话无效', 401);
        }
        try {
            WatchService::info($id);
        } catch (\InvalidArgumentException $e) {
            Response::fail($e->getMessage());
        }
        Response::ok(['list' => WatchService::messages($id, 50)]);
    }

    /** POST /api/watch/rooms/{id}/chat —— 网关写入聊天（共享密钥头校验） */
    public function chat(array $args): void
    {
        self::requireKey();
        $id = (int) ($args['id'] ?? 0);
        try {
            WatchService::info($id);
            $row = WatchService::appendMessage(
                $id,
                Request::int('user_id', 0),
                Request::str('content'),
                Request::int('kind', 0)
            );
        } catch (\InvalidArgumentException $e) {
            Response::fail($e->getMessage());
        }
        Response::ok($row);
    }

    /** POST /api/watch/rooms/{id}/state —— 网关节流回写状态（共享密钥头校验） */
    public function saveState(array $args): void
    {
        self::requireKey();
        $id = (int) ($args['id'] ?? 0);
        WatchService::saveState($id, [
            'position_sec' => (float) Request::input('position_sec', 0),
            'playing'      => Request::bool('playing', false),
            'rate'         => (float) Request::input('rate', 1),
            'state_seq'    => Request::int('state_seq', 0),
            'state_at_ms'  => Request::input('state_at_ms', null),
            'episode_id'   => Request::int('episode_id', 0),
            'owner_id'     => Request::int('owner_id', 0),
            'closed'       => Request::bool('closed', false),
        ]);
        Response::ok(null, 'ok');
    }

    private static function requireKey(): void
    {
        $key = (string) Request::header('X-Watch-Key');
        $expected = substr(hash('sha256', (string) cfg('secret')), 0, 32);
        if ($key === '' || !hash_equals($expected, $key)) {
            Response::error('forbidden', 403);
        }
    }
}
