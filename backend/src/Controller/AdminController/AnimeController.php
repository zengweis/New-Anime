<?php
declare(strict_types=1);

namespace App\Controller\AdminController;

use App\Core\Database;
use App\Core\Request;
use App\Core\Response;
use App\Core\S3;
use App\Core\Setting;
use App\Service\MatchEngine;
use App\Service\MediaProbe;
use App\Service\Qbittorrent;
use App\Service\TitleParser;

/**
 * 后台番剧管理。
 */
final class AnimeController
{
    /** GET /api/admin/animes */
    public function animes(): void
    {
        $page = max(1, Request::int('page', 1));
        $per  = min(100, max(1, Request::int('per_page', 30)));
        $off  = ($page - 1) * $per;
        $kw   = Request::str('keyword');

        $where = '1=1';
        $bind  = [];
        if ($kw !== '') {
            $where .= ' AND (`title` LIKE :kw OR `title_cn` LIKE :kw OR `alias` LIKE :kw)';
            $bind['kw'] = '%' . $kw . '%';
        }

        $total = (int) Database::val("SELECT COUNT(*) FROM `anime` WHERE {$where}", $bind);
        $rows  = Database::all(
            "SELECT a.*,
                    (SELECT COUNT(*) FROM `match_rule` r WHERE r.`anime_id` = a.`id`) AS `rule_count`,
                    -- 用 DISTINCT ep_no：同一集的多个版本（不同字幕组/片源）只算一集
                    (SELECT COUNT(DISTINCT e.`ep_no`) FROM `episode` e WHERE e.`anime_id` = a.`id`) AS `real_eps`
             FROM `anime` a WHERE {$where}
             ORDER BY a.`id` DESC LIMIT {$per} OFFSET {$off}",
            $bind
        );

        foreach ($rows as &$r) {
            $r['id']         = (int) $r['id'];
            $r['rule_count'] = (int) $r['rule_count'];
            $r['real_eps']   = (int) $r['real_eps'];
        }
        unset($r);

        Response::ok(['list' => $rows, 'total' => $total, 'page' => $page, 'per_page' => $per]);
    }

    /** POST /api/admin/animes */
    public function createAnime(): void
    {
        $title = Request::str('title');
        if ($title === '') {
            Response::fail('标题不能为空');
        }
        $year = Request::int('year', 0) ?: null;

        if (Database::val('SELECT 1 FROM `anime` WHERE `title` = :t AND `year` <=> :y', ['t' => $title, 'y' => $year]) !== null) {
            Response::fail('同名同年的番剧已存在');
        }

        $id = Database::insert('anime', [
            'title'    => $title,
            'title_cn' => Request::str('title_cn') ?: null,
            'alias'    => Request::str('alias') ?: null,
            'cover'    => Request::str('cover') ?: null,
            'year'     => $year,
            'season'   => Request::int('season', 0) ?: null,
            'summary'  => Request::str('summary') ?: null,
            'status'   => Request::int('status', 0),
        ]);

        MatchEngine::flush();
        Response::ok(['id' => $id], '番剧已创建');
    }

    /** PUT /api/admin/animes/{id} */
    public function updateAnime(array $args): void
    {
        $id = (int) ($args['id'] ?? 0);
        if (Database::val('SELECT 1 FROM `anime` WHERE `id` = :id', ['id' => $id]) === null) {
            Response::notFound('番剧不存在');
        }

        $data = [];
        foreach (['title', 'title_cn', 'alias', 'cover', 'summary'] as $k) {
            if (Request::input($k) !== null) {
                $data[$k] = Request::str($k) ?: null;
            }
        }
        // 只有显式传了才更新，否则局部更新会把 year/season 清空
        foreach (['year', 'season'] as $k) {
            if (Request::input($k) !== null) {
                $data[$k] = Request::int($k, 0) ?: null;
            }
        }
        if (Request::input('status') !== null) {
            $data['status'] = Request::int('status', 0);
        }

        if ($data) {
            Database::update('anime', $data, '`id` = :id', ['id' => $id]);
        }
        Response::ok(null, '已保存');
    }

    /** DELETE /api/admin/animes/{id} */
    public function deleteAnime(array $args): void
    {
        $id = (int) ($args['id'] ?? 0);
        // episode 由外键 CASCADE 一并清理
        Database::run('DELETE FROM `anime` WHERE `id` = :id', ['id' => $id]);
        Database::run('DELETE FROM `match_rule` WHERE `anime_id` = :id', ['id' => $id]);
        Database::run('DELETE FROM `user_favorite` WHERE `anime_id` = :id', ['id' => $id]);
        MatchEngine::flush();
        Response::ok(null, '已删除');
    }

    /** GET /api/admin/animes/{id}/episodes —— 该番剧已入库的集数 */
    public function animeEpisodes(array $args): void
    {
        $id = (int) ($args['id'] ?? 0);
        if (Database::val('SELECT 1 FROM `anime` WHERE `id` = :id', ['id' => $id]) === null) {
            Response::notFound('番剧不存在');
        }

        $rows = Database::all(
            'SELECT `id`,`ep_no`,`title`,`file_path`,`file_size`,`resolution`,`vcodec`,`acodec`,`subgroup`,
                    `remux_path`,`views`,`created_at`,
                    `s3_key`,`s3_size`,`s3_status`,`s3_err`,`s3_purged_at`,`s3_remote_only`,`s3_attempts`
             FROM `episode` WHERE `anime_id` = :id
             ORDER BY `ep_no` ASC, `id` ASC',
            ['id' => $id]
        );

        foreach ($rows as &$r) {
            $r['id']        = (int) $r['id'];
            $r['ep_no']     = (float) $r['ep_no'];
            $r['file_size'] = (int) $r['file_size'];
            $r['views']     = (int) $r['views'];

            $remux = (string) ($r['remux_path'] ?? '');
            $orig  = (string) ($r['file_path'] ?? '');
            $s3k   = (string) ($r['s3_key'] ?? '');

            // 本地是否还有可播文件（remux 产物或原始文件任一存在即可）
            $r['local'] = ($remux !== '' && is_file($remux)) || ($orig !== '' && is_file($orig));

            // 「已优化」要按**实际会被发送出去的文件**判断，而不是本地文件在不在：
            // 上传后本地被删，发出去的是远端对象（remux 产物 MP4），
            // 若还按本地判断就会把一个已优化的集显示成「原始」。
            if ($r['local']) {
                $r['remuxed'] = $remux !== '' && is_file($remux);
            } elseif ($s3k !== '') {
                $r['remuxed'] = MediaProbe::isNativeContainer(basename($s3k))
                    && ($orig === '' || !MediaProbe::isNativeContainer(basename($orig)));
            } else {
                $r['remuxed'] = false;
            }

            $r['s3_key']         = ($r['s3_key'] ?? '') !== '' ? (string) $r['s3_key'] : null;
            $r['s3_size']        = (int) $r['s3_size'];
            $r['s3_status']      = (int) $r['s3_status'];
            $r['s3_attempts']    = (int) $r['s3_attempts'];
            $r['s3_remote_only'] = (int) $r['s3_remote_only'] === 1;
            $r['s3_purged']      = ($r['s3_purged_at'] ?? null) !== null;

            // 存储位置：remote=只有远程 / both=本地+远程 / local=只有本地
            $r['storage'] = $r['local'] ? ($r['s3_key'] !== null ? 'both' : 'local') : 'remote';

            unset($r['remux_path'], $r['file_path'], $r['s3_purged_at']);
        }
        unset($r);

        Response::ok([
            'list'         => $rows,
            's3_enabled'   => S3::enabled(),
            'delete_local' => Setting::get('s3_delete_local', '1') === '1',
        ]);
    }

    /** POST /api/admin/animes/{id}/backfill —— 手动补录磁力链接 */
    public function backfillAnime(array $args): void
    {
        $animeId = (int) ($args['id'] ?? 0);
        if (Database::val('SELECT 1 FROM `anime` WHERE `id` = :id', ['id' => $animeId]) === null) {
            Response::notFound('番剧不存在');
        }

        $magnet = trim(Request::str('magnet'));
        if ($magnet === '' || stripos($magnet, 'magnet:') !== 0) {
            Response::fail('请输入合法的磁力链接（magnet:?xt=urn:btih:...）');
        }

        // 标题：优先取用户填写的，否则从磁力 dn= 参数解
        $title = trim(Request::str('title'));
        if ($title === '') {
            $title = self::magnetTitle($magnet);
        }
        if ($title === '') {
            Response::fail('无法从磁力链接识别标题，请手动填写标题');
        }

        $hash = TitleParser::infohashFromMagnet($magnet);
        if ($hash === null) {
            Response::fail('磁力链接里没有有效的 btih infohash');
        }

        $parsed     = TitleParser::parse($title);
        $epNo       = $parsed['ep_no'];
        $subgroup   = $parsed['subgroup'];
        $resolution = $parsed['resolution'];
        $lang       = $parsed['subtitle_lang'];

        // 同一 infohash 已存在则复用条目，只修正归属
        $item = Database::one(
            'SELECT `id` FROM `rss_item` WHERE `infohash` = :h OR `torrent_hash` = :h ORDER BY `id` DESC LIMIT 1',
            ['h' => $hash]
        );

        if ($item === null) {
            $itemId = (int) Database::insert('rss_item', [
                'guid'          => 'backfill:' . $hash,
                'title'         => mb_substr($title, 0, 500),
                'magnet'        => $magnet,
                'infohash'      => $hash,
                'subgroup'      => $subgroup !== null ? mb_substr($subgroup, 0, 100) : null,
                'ep_no'         => $epNo,
                'resolution'    => $resolution,
                'subtitle_lang' => $lang,
                'anime_id'      => $animeId,
            ]);
        } else {
            $itemId = (int) $item['id'];
            Database::update('rss_item', ['anime_id' => $animeId], '`id` = :id', ['id' => $itemId]);
        }

        // 显式加种，不套护栏
        $category = (string) Setting::get('qb_category', 'anime');
        $qb       = new Qbittorrent();
        $qb->ensureCategory($category);
        $r = $qb->add($magnet, (string) Setting::get('download_root', '/data/downloads/anime'), $category);

        Database::update('rss_item', [
            'status'       => $r['ok'] ? 1 : 4,
            'torrent_hash' => $r['hash'],
            'infohash'     => $r['hash'] !== null ? $r['hash'] : $hash,
            'message'      => mb_substr($r['msg'], 0, 480),
            'added_at'     => $r['ok'] ? date('Y-m-d H:i:s') : null,
        ], '`id` = :id', ['id' => $itemId]);

        Response::ok([
            'item_id'   => $itemId,
            'hash'      => $hash,
            'title'     => $title,
            'ep_no'     => $epNo,
            'ok'        => $r['ok'],
            'duplicate' => $r['duplicate'] ?? false,
            'msg'       => $r['msg'],
        ], $r['ok'] ? '已提交下载' : ('补录失败：' . $r['msg']));
    }

    /** 从磁力链接的 dn= 参数解出标题 */
    private static function magnetTitle(string $magnet): string
    {
        if (preg_match('/[?&]dn=([^&]+)/i', $magnet, $m)) {
            return trim((string) rawurldecode($m[1]));
        }
        return '';
    }
}
