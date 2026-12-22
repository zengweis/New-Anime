<?php
declare(strict_types=1);

namespace App\Controller\AdminController;

use App\Controller\AdminController\RuleController;
use App\Core\Database;
use App\Core\Request;
use App\Core\Response;
use App\Service\AutoDownloader;
use App\Service\MatchEngine;

/**
 * 后台 RSS 条目管理。
 */
final class ItemController
{
    /** GET /api/admin/items */
    public function items(): void
    {
        $page   = max(1, Request::int('page', 1));
        $per    = min(100, max(1, Request::int('per_page', 50)));
        $off    = ($page - 1) * $per;
        $status = Request::int('status', -1);
        $unmatched = Request::bool('unmatched');
        $kw     = Request::str('keyword');

        $where = ['1=1'];
        $bind  = [];
        if ($status >= 0) {
            $where[] = 'i.`status` = :st';
            $bind['st'] = $status;
        }
        if ($unmatched) {
            $where[] = 'i.`anime_id` IS NULL';
        }
        if ($kw !== '') {
            $where[] = 'i.`title` LIKE :kw';
            $bind['kw'] = '%' . $kw . '%';
        }
        $whereSql = implode(' AND ', $where);

        $total = (int) Database::val("SELECT COUNT(*) FROM `rss_item` i WHERE {$whereSql}", $bind);
        $rows  = Database::all(
            "SELECT i.`id`, i.`title`, i.`subgroup`, i.`ep_no`, i.`resolution`, i.`subtitle_lang`,
                    i.`status`, i.`message`, i.`anime_id`, i.`torrent_hash`, i.`pub_date`, i.`created_at`,
                    i.`magnet` IS NOT NULL AS `has_magnet`,
                    i.`matched_rule_id`,
                    a.`title_cn` AS `anime_title_cn`, a.`title` AS `anime_title`
             FROM `rss_item` i
             LEFT JOIN `anime` a ON a.`id` = i.`anime_id`
             WHERE {$whereSql}
             ORDER BY i.`pub_date` DESC, i.`id` DESC
             LIMIT {$per} OFFSET {$off}",
            $bind
        );

        foreach ($rows as &$r) {
            $r['id']         = (int) $r['id'];
            $r['status']     = (int) $r['status'];
            $r['status_cn']  = self::itemStatusCn($r['status']);
            $r['has_magnet'] = (bool) $r['has_magnet'];
        }
        unset($r);

        Response::ok(['list' => $rows, 'total' => $total, 'page' => $page, 'per_page' => $per]);
    }

    /** POST /api/admin/items/{id}/download */
    public function downloadItem(array $args): void
    {
        $id = (int) ($args['id'] ?? 0);
        $r  = (new AutoDownloader())->downloadOne($id);
        $r['ok'] ? Response::ok($r, $r['msg']) : Response::fail($r['msg']);
    }

    /** POST /api/admin/items/{id}/ignore */
    public function ignoreItem(array $args): void
    {
        $id = (int) ($args['id'] ?? 0);
        Database::update('rss_item', ['status' => 3, 'message' => '手动忽略'], '`id` = :id', ['id' => $id]);
        Response::ok(null, '已忽略');
    }

    /** POST /api/admin/items/{id}/assign —— 手动指派番剧 */
    public function assignItem(array $args): void
    {
        $id      = (int) ($args['id'] ?? 0);
        $animeId = Request::int('anime_id');
        if (Database::val('SELECT 1 FROM `anime` WHERE `id` = :id', ['id' => $animeId]) === null) {
            Response::fail('番剧不存在');
        }
        $epNo = Request::input('ep_no');
        $data = ['anime_id' => $animeId, 'status' => 0];
        if ($epNo !== null && $epNo !== '') {
            $data['ep_no'] = (float) $epNo;
        }
        Database::update('rss_item', $data, '`id` = :id', ['id' => $id]);
        Response::ok(null, '已指派');
    }

    /** POST /api/admin/items/quick-create —— 从条目一键建番 + 建规则 */
    public function quickCreate(): void
    {
        $title    = Request::str('title');
        $titleCn  = Request::str('title_cn');
        $year     = Request::int('year', 0) ?: null;
        $season   = Request::int('season', 0) ?: null;
        $cover    = Request::str('cover') ?: null;
        $pattern  = Request::str('pattern');
        $epCap    = Request::int('ep_capture', 1);
        $itemId   = Request::int('item_id', 0);

        if ($title === '' && $titleCn === '') {
            Response::fail('请填写番剧名称');
        }
        if ($pattern !== '' && ($err = MatchEngine::validate($pattern, 'iu')) !== null) {
            Response::fail($err);
        }

        $main = $titleCn !== '' ? $titleCn : $title;

        $exist = Database::one(
            'SELECT `id` FROM `anime` WHERE `title` = :t AND `year` <=> :y LIMIT 1',
            ['t' => $main, 'y' => $year]
        );

        $animeId = $exist !== null
            ? (int) $exist['id']
            : Database::insert('anime', [
                'title'    => $main,
                'title_cn' => $titleCn ?: null,
                'alias'    => $title !== '' && $title !== $main ? $title : null,
                'cover'    => $cover,
                'year'     => $year,
                'season'   => $season,
                'status'   => 0,
            ]);

        $ruleId = null;
        $autoDl = Request::bool('auto_download', true);
        if ($pattern !== '') {
            $ruleId = Database::insert('match_rule', [
                'anime_id'      => $animeId,
                'pattern'       => $pattern,
                'flags'         => 'iu',
                'ep_capture'    => max(0, min(9, $epCap)),
                'priority'      => 10,
                'enabled'       => 1,
                'auto_download' => $autoDl ? 1 : 0,
            ]);
        }

        if ($itemId > 0) {
            Database::update('rss_item', [
                'anime_id'        => $animeId,
                'matched_rule_id' => $ruleId,
                'status'          => 0,
            ], '`id` = :id', ['id' => $itemId]);
        }

        MatchEngine::flush();

        // 立刻回填已抓到的历史条目，并（若开启）直接开下
        $back = 0;
        $dl   = null;
        if ($ruleId !== null) {
            $back = RuleController::backfill($ruleId, $animeId, $pattern, 'iu', max(0, min(9, $epCap)));
            if ($autoDl) {
                $dl = (new AutoDownloader())->downloadForAnime($animeId);
            }
        }

        Response::ok([
            'anime_id' => $animeId,
            'rule_id'  => $ruleId,
            'backfilled' => $back,
            'auto_download' => $autoDl,
            'download' => $dl,
        ], $back > 0 ? "已创建番剧，并归类了 {$back} 条历史条目" : '已创建番剧');
    }

    /** POST /api/admin/items/batch-download */
    public function batchDownload(): void
    {
        $ids = Request::input('ids', []);
        if (!is_array($ids) || !$ids) {
            Response::fail('请选择条目');
        }
        $dl = new AutoDownloader();
        $ok = 0;
        $fail = 0;
        foreach (array_slice($ids, 0, 50) as $id) {
            $r = $dl->downloadOne((int) $id);
            $r['ok'] ? $ok++ : $fail++;
        }
        Response::ok(['ok' => $ok, 'fail' => $fail], "成功 {$ok} 个，失败 {$fail} 个");
    }

    private static function itemStatusCn(int $s): string
    {
        return match ($s) {
            0 => '待处理',
            1 => '已加种',
            2 => '已入库',
            3 => '已忽略',
            4 => '失败',
            default => '未知',
        };
    }
}
