<?php
declare(strict_types=1);

namespace App\Controller;

use App\Core\Auth;
use App\Core\Request;
use App\Core\Response;
use App\Service\CommentService;

/**
 * 剧集评论接口。
 *
 * 读：公开（未登录也能看评论区，只是不能发/赞）。
 * 写：必须登录。user_id 落库，能追到是谁发的。
 */
final class CommentController
{
    /** GET /api/episodes/{id}/comments?page=1&per_page=20 */
    public function index(array $args): void
    {
        $episodeId = (int) ($args['id'] ?? 0);
        if ($episodeId <= 0) {
            Response::fail('缺少剧集 id');
        }

        $uid = (int) (Auth::id() ?? 0);
        $data = CommentService::listByEpisode(
            $episodeId,
            Request::int('page', 1),
            Request::int('per_page', CommentService::PAGE_SIZE),
            $uid
        );

        Response::ok($data);
    }

    /** GET /api/comments/{id}/replies —— 展开某条评论的全部回复 */
    public function replies(array $args): void
    {
        $id = (int) ($args['id'] ?? 0);
        if ($id <= 0) {
            Response::fail('缺少评论 id');
        }

        $uid = (int) (Auth::id() ?? 0);
        Response::ok(['list' => CommentService::replies($id, $uid)]);
    }

    /** POST /api/episodes/{id}/comments —— 发评论或回复 */
    public function create(array $args): void
    {
        $episodeId = (int) ($args['id'] ?? 0);
        $u = Auth::requireUser();

        $parent = Request::input('parent_id');
        $parentId = $parent === null || $parent === '' ? null : (int) $parent;

        try {
            $r = CommentService::create(
                $episodeId,
                (int) $u['id'],
                Request::str('content'),
                $parentId,
                Request::ip()
            );
        } catch (\InvalidArgumentException $e) {
            Response::fail($e->getMessage());
        }

        Response::ok($r, $parentId === null ? '评论已发布' : '回复已发布');
    }

    /**
     * DELETE /api/comments/{id} —— 删除评论（软删）。
     *
     * 作者可删自己的；管理员可删任何人的。两条规则都在 Service 里判断，
     * 这里只负责把「是否管理员」从鉴权结果透传下去。
     */
    public function delete(array $args): void
    {
        $id = (int) ($args['id'] ?? 0);
        $u  = Auth::requireUser();

        $r = CommentService::delete($id, (int) $u['id'], Auth::isAdmin());

        $r['ok'] ? Response::ok(null, $r['msg']) : Response::fail($r['msg']);
    }

    /** POST /api/comments/{id}/like —— 点赞 / 取消点赞 */
    public function like(array $args): void
    {
        $id = (int) ($args['id'] ?? 0);
        $u = Auth::requireUser();

        try {
            $r = CommentService::toggleLike($id, (int) $u['id']);
        } catch (\InvalidArgumentException $e) {
            Response::fail($e->getMessage());
        }

        Response::ok($r, $r['liked'] ? '已点赞' : '已取消');
    }
}
