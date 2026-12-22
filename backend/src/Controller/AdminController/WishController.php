<?php
declare(strict_types=1);

namespace App\Controller\AdminController;

use App\Core\Database;
use App\Core\Request;
use App\Core\Response;
use App\Core\Setting;

/**
 * 后台许愿墙管理。
 */
final class WishController
{
    /** GET /api/admin/wishes —— 许愿数据列表 */
    public function wishes(): void
    {
        $rows = Database::all(
            'SELECT w.`id`, w.`user_id`, w.`anime_name`, w.`note`, w.`status`, w.`result_note`, w.`created_at`, w.`updated_at`,
                    u.`username`, u.`nickname`
             FROM `wish` w JOIN `user` u ON u.`id` = w.`user_id`
             ORDER BY w.`status` ASC, w.`created_at` DESC
             LIMIT 500'
        );

        foreach ($rows as &$r) {
            $r['id']        = (int) $r['id'];
            $r['user_id']   = (int) $r['user_id'];
            $r['status']    = (int) $r['status'];
            $r['status_cn'] = match ((int) $r['status']) {
                1 => '已实现',
                2 => '实现中',
                3 => '暂无计划',
                default => '许愿中',
            };
        }
        unset($r);

        Response::ok(['list' => $rows, 'daily_limit' => (int) Setting::get('wish_daily_limit', '5')]);
    }

    /** POST /api/admin/wishes/{id}/resolve —— 标记许愿结果（0许愿中 1已实现 2实现中 3暂无计划） */
    public function resolveWish(array $args): void
    {
        $id = (int) ($args['id'] ?? 0);
        if (Database::val('SELECT 1 FROM `wish` WHERE `id` = :id', ['id' => $id]) === null) {
            Response::notFound('许愿不存在');
        }

        $status = Request::int('status', -1);
        if (!in_array($status, [0, 1, 2, 3], true)) {
            Response::fail('状态只能是：许愿中 / 已实现 / 实现中 / 暂无计划');
        }

        $note = Request::str('result_note');
        Database::update('wish', [
            'status'      => $status,
            'result_note' => $note !== '' ? $note : null,
        ], '`id` = :id', ['id' => $id]);

        Response::ok(null, '状态已更新');
    }

    /** DELETE /api/admin/wishes/{id} —— 删除愿望 */
    public function deleteWish(array $args): void
    {
        $id = (int) ($args['id'] ?? 0);
        Database::run('DELETE FROM `wish` WHERE `id` = :id', ['id' => $id]);
        Response::ok(null, '已删除');
    }

    /** POST /api/admin/wishes/limit —— 设置每账户每日许愿上限 */
    public function setWishLimit(): void
    {
        $limit = Request::int('limit', 5);
        if ($limit < 1 || $limit > 100) {
            Response::fail('每日上限需在 1-100 之间');
        }
        Setting::set('wish_daily_limit', (string) $limit);
        Response::ok(['daily_limit' => $limit], '每日许愿上限已更新');
    }
}
