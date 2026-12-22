<?php
declare(strict_types=1);

namespace App\Controller\AdminController;

use App\Core\Database;
use App\Core\Request;
use App\Core\Response;
use App\Service\FetchService;

/**
 * 后台 RSS 订阅源管理。
 */
final class FeedController
{
    /** GET /api/admin/feeds */
    public function feeds(): void
    {
        Response::ok(['list' => Database::all('SELECT * FROM `rss_feed` ORDER BY `id` ASC')]);
    }

    /** POST /api/admin/feeds */
    public function createFeed(): void
    {
        $name = Request::str('name');
        $url  = Request::str('url');
        if ($name === '' || $url === '') {
            Response::fail('名称和地址不能为空');
        }
        if (!preg_match('#^https?://#i', $url)) {
            Response::fail('RSS 地址必须是 http(s) 链接');
        }

        $id = Database::insert('rss_feed', [
            'name'       => $name,
            'url'        => $url,
            'enabled'    => Request::bool('enabled', true) ? 1 : 0,
            'auto_down'  => Request::bool('auto_down', true) ? 1 : 0,
            'filter_re'  => Request::str('filter_re') ?: null,
            'exclude_re' => Request::str('exclude_re') ?: null,
            'min_res'    => Request::str('min_res') ?: '1080',
        ]);
        Response::ok(['id' => $id], '订阅源已添加');
    }

    /** PUT /api/admin/feeds/{id} */
    public function updateFeed(array $args): void
    {
        $id = (int) ($args['id'] ?? 0);
        if (Database::val('SELECT 1 FROM `rss_feed` WHERE `id` = :id', ['id' => $id]) === null) {
            Response::notFound('订阅源不存在');
        }
        $data = [];
        foreach (['name', 'url', 'filter_re', 'exclude_re', 'min_res'] as $k) {
            if (Request::input($k) !== null) {
                $data[$k] = Request::str($k);
            }
        }
        foreach (['enabled', 'auto_down'] as $k) {
            if (Request::input($k) !== null) {
                $data[$k] = Request::bool($k) ? 1 : 0;
            }
        }
        if ($data) {
            Database::update('rss_feed', $data, '`id` = :id', ['id' => $id]);
        }
        Response::ok(null, '已保存');
    }

    /** DELETE /api/admin/feeds/{id} */
    public function deleteFeed(array $args): void
    {
        Database::run('DELETE FROM `rss_feed` WHERE `id` = :id', ['id' => (int) ($args['id'] ?? 0)]);
        Response::ok(null, '已删除');
    }

    /** POST /api/admin/feeds/fetch —— 手动抓取（可指定 id） */
    public function fetch(): void
    {
        $feedId = Request::int('feed_id', 0) ?: null;
        $t0 = microtime(true);

        try {
            $r = (new FetchService())->fetchAndDownload($feedId, 300);
        } catch (\Throwable $e) {
            Response::fail('抓取失败：' . $e->getMessage());
        }

        $cost = (int) ((microtime(true) - $t0) * 1000);
        FetchService::logJob('fetch_manual', true, (int) $r['fetch']['new'], '手动抓取', $cost);

        Response::ok($r, sprintf(
            '抓取 %d 条（新增 %d），自动加种 %d 个',
            $r['fetch']['fetched'],
            $r['fetch']['new'],
            $r['auto']['added'] ?? 0
        ));
    }
}
