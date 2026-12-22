<?php
declare(strict_types=1);

namespace App\Controller;

use App\Core\Auth;
use App\Core\Request;
use App\Core\Response;
use App\Service\MessageService;

/**
 * 站内信接口：用户侧读信/标已读/删除 + 管理员批量发送与发送记录。
 */
final class MessageController
{
    /** GET /api/me/messages?page=1&per_page=20 */
    public function index(array $args): void
    {
        $u = Auth::requireUser();
        Response::ok(MessageService::listForUser(
            (int) $u['id'],
            Request::int('page', 1),
            Request::int('per_page', MessageService::PAGE_SIZE)
        ));
    }

    /** GET /api/me/messages/unread-count */
    public function unreadCount(array $args): void
    {
        $u = Auth::requireUser();
        Response::ok(['count' => MessageService::unreadCount((int) $u['id'])]);
    }

    /** POST /api/me/messages/{id}/read */
    public function read(array $args): void
    {
        $id = (int) ($args['id'] ?? 0);
        $u  = Auth::requireUser();
        if ($id <= 0 || !MessageService::markRead($id, (int) $u['id'])) {
            Response::fail('站内信不存在');
        }
        Response::ok(null, '已标为已读');
    }

    /** POST /api/me/messages/read-all */
    public function readAll(array $args): void
    {
        $u = Auth::requireUser();
        $n = MessageService::markAllRead((int) $u['id']);
        Response::ok(['updated' => $n], '已全部标为已读');
    }

    /** DELETE /api/me/messages/{id} */
    public function delete(array $args): void
    {
        $id = (int) ($args['id'] ?? 0);
        $u  = Auth::requireUser();
        if ($id <= 0 || !MessageService::delete($id, (int) $u['id'])) {
            Response::fail('站内信不存在');
        }
        Response::ok(null, '已删除');
    }

    /** GET /api/admin/messages?page=1&per_page=20 */
    public function adminIndex(array $args): void
    {
        Auth::requireAdmin();
        Response::ok(MessageService::adminBatches(
            Request::int('page', 1),
            Request::int('per_page', 20)
        ));
    }

    /** POST /api/admin/messages —— 批量发送站内信 */
    public function adminSend(array $args): void
    {
        $u = Auth::requireAdmin();

        $target = Request::str('target', 'all');
        $raw    = Request::input('usernames', []);
        if (is_string($raw)) {
            $usernames = preg_split('/[\s,，;；]+/u', $raw) ?: [];
        } elseif (is_array($raw)) {
            $usernames = array_map('strval', $raw);
        } else {
            $usernames = [];
        }

        try {
            $r = MessageService::sendAdmin(
                (int) $u['id'],
                Request::str('title'),
                Request::str('content'),
                $target === 'users' ? 'users' : 'all',
                $usernames
            );
        } catch (\InvalidArgumentException $e) {
            Response::fail($e->getMessage());
        }

        Response::ok($r, '站内信已发送');
    }
}
