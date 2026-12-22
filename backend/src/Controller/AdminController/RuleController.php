<?php
declare(strict_types=1);

namespace App\Controller\AdminController;

use App\Core\Database;
use App\Core\Request;
use App\Core\Response;
use App\Service\AutoDownloader;
use App\Service\MatchEngine;
use App\Service\TitleParser;

/**
 * 后台匹配规则管理与历史条目回填。
 */
final class RuleController
{
    /** GET /api/admin/rules */
    public function rules(): void
    {
        $animeId = Request::int('anime_id', 0);
        $sql = 'SELECT r.*, a.`title` AS `anime_title`, a.`title_cn` AS `anime_title_cn`
                FROM `match_rule` r JOIN `anime` a ON a.`id` = r.`anime_id`';
        $bind = [];
        if ($animeId > 0) {
            $sql .= ' WHERE r.`anime_id` = :aid';
            $bind['aid'] = $animeId;
        }
        $sql .= ' ORDER BY r.`priority` DESC, r.`id` DESC LIMIT 500';

        Response::ok(['list' => Database::all($sql, $bind)]);
    }

    /** POST /api/admin/rules */
    public function createRule(): void
    {
        $animeId = Request::int('anime_id');
        $pattern = Request::str('pattern');
        $flags   = Request::str('flags') ?: 'iu';
        $epCap   = Request::int('ep_capture', 1);
        $autoDl  = Request::bool('auto_download', true);

        if ($animeId <= 0 || Database::val('SELECT 1 FROM `anime` WHERE `id` = :id', ['id' => $animeId]) === null) {
            Response::fail('请选择所属番剧');
        }
        if (($err = MatchEngine::validate($pattern, $flags)) !== null) {
            Response::fail($err);
        }

        $cap = max(0, min(9, $epCap));
        $id = Database::insert('match_rule', [
            'anime_id'      => $animeId,
            'pattern'       => $pattern,
            'flags'         => $flags,
            'ep_capture'    => $cap,
            'priority'      => Request::int('priority', 10),
            'enabled'       => Request::bool('enabled', true) ? 1 : 0,
            'auto_download' => $autoDl ? 1 : 0,
        ]);

        MatchEngine::flush();

        // 新规则的典型场景是「给已抓到的条目补归类」，所以立刻回填一次
        $back = self::backfill($id, $animeId, $pattern, $flags, $cap);

        // 归类完立刻开下，免得条目堆在「待处理」里还得手动点
        $dl = $autoDl ? (new AutoDownloader())->downloadForAnime($animeId) : null;

        Response::ok([
            'id'         => $id,
            'backfilled' => $back,
            'auto_download' => $autoDl,
            'download'   => $dl,
        ], self::ruleSaveMsg($back, $autoDl, $dl));
    }

    /**
     * 规则保存后的提示语。
     *
     * @param int       $back   回填条目数
     * @param bool|null $autoDl null=本次未涉及下载（如只改优先级），不提示
     * @param array|null $dl    加种统计
     */
    private static function ruleSaveMsg(int $back, ?bool $autoDl, ?array $dl): string
    {
        $parts = [];
        if ($back > 0) {
            $parts[] = "归类了 {$back} 条历史条目";
        }
        if ($dl !== null) {
            $parts[] = self::downloadMsg($dl);
        } elseif ($autoDl === false) {
            $parts[] = '未开启自动下载，可稍后手动下载';
        }
        return '规则已保存' . ($parts ? '，' . implode('，', $parts) : '');
    }

    /** 加种统计 → 人话 */
    private static function downloadMsg(array $dl): string
    {
        $parts = [];
        if (($n = (int) ($dl['added'] ?? 0)) > 0) {
            $parts[] = "已加种 {$n} 条";
        }
        if (($n = (int) ($dl['blocked'] ?? 0)) > 0) {
            $parts[] = "跳过 {$n} 条";
        }
        if (($n = (int) ($dl['failed'] ?? 0)) > 0) {
            $parts[] = "失败 {$n} 条";
        }
        return $parts ? implode('，', $parts) : '没有待下载的条目';
    }

    /** POST /api/admin/rules/{id}/download —— 手动下载该规则命中的待处理条目 */
    public function downloadRule(array $args): void
    {
        $ruleId = (int) ($args['id'] ?? 0);
        $animeId = AutoDownloader::ruleAnimeId($ruleId);
        if ($animeId === null) {
            Response::notFound('规则不存在');
        }

        $dl = (new AutoDownloader())->downloadForAnime($animeId);

        Response::ok($dl, self::downloadMsg($dl));
    }

    /** PUT /api/admin/rules/{id} */
    public function updateRule(array $args): void
    {
        $id = (int) ($args['id'] ?? 0);
        if (Database::val('SELECT 1 FROM `match_rule` WHERE `id` = :id', ['id' => $id]) === null) {
            Response::notFound('规则不存在');
        }

        $patternChanged = false;
        $data = [];
        if (Request::input('pattern') !== null) {
            $pattern = Request::str('pattern');
            $flags   = Request::str('flags') ?: 'iu';
            if (($err = MatchEngine::validate($pattern, $flags)) !== null) {
                Response::fail($err);
            }
            $data['pattern'] = $pattern;
            $data['flags']   = $flags;
            $patternChanged  = true;
        }
        foreach (['ep_capture', 'priority'] as $k) {
            if (Request::input($k) !== null) {
                $data[$k] = Request::int($k, 0);
            }
        }
        // 布尔字段单独走 bool()：Request::int(true) 会因 is_numeric 判定失败而变成 0
        foreach (['enabled', 'auto_download'] as $k) {
            if (Request::input($k) !== null) {
                $data[$k] = Request::bool($k) ? 1 : 0;
            }
        }

        if ($data) {
            Database::update('match_rule', $data, '`id` = :id', ['id' => $id]);
        }
        MatchEngine::flush();

        // 改了匹配条件就重跑一次：回填历史条目 + （若开启自动下载）立刻开下。
        // 只改优先级/开关时不触发，避免误加种。
        $back = 0;
        $dl   = null;
        $autoDl = null; // null = 本次不改匹配条件，不提下载
        if ($patternChanged) {
            $rule = Database::one(
                'SELECT `anime_id`, `pattern`, `flags`, `ep_capture`, `auto_download` FROM `match_rule` WHERE `id` = :id',
                ['id' => $id]
            );
            if ($rule !== null) {
                $animeId = (int) $rule['anime_id'];
                $back = self::backfill($id, $animeId, (string) $rule['pattern'], (string) $rule['flags'], (int) $rule['ep_capture']);
                $autoDl = (int) $rule['auto_download'] === 1;
                if ($autoDl) {
                    $dl = (new AutoDownloader())->downloadForAnime($animeId);
                }
            }
        }

        Response::ok([
            'id'         => $id,
            'backfilled' => $back,
            'download'   => $dl,
        ], self::ruleSaveMsg($back, $autoDl, $dl));
    }

    /** DELETE /api/admin/rules/{id} */
    public function deleteRule(array $args): void
    {
        Database::run('DELETE FROM `match_rule` WHERE `id` = :id', ['id' => (int) ($args['id'] ?? 0)]);
        MatchEngine::flush();
        Response::ok(null, '已删除');
    }

    /**
     * POST /api/admin/rules/preview —— 可视化筛选台的核心接口。
     * 拿最近 N 条 RSS 条目，实时显示正则命中情况。
     */
    public function previewRule(): void
    {
        $pattern = (string) Request::input('pattern', '');
        $flags   = Request::str('flags') ?: 'iu';
        $limit   = Request::int('limit', 200);
        $epCap   = Request::int('ep_capture', 1);

        try {
            $r = MatchEngine::preview($pattern, $flags, $limit, $epCap);
        } catch (\Throwable $e) {
            Response::fail($e->getMessage());
        }

        // 同时给出「如果保存，会命中哪些番剧」的提示
        $r['hint'] = $r['hit'] === 0
            ? '当前正则没有命中任何条目，试试放宽条件'
            : sprintf('命中 %d / %d 条', $r['hit'], $r['total']);

        Response::ok($r);
    }

    /** POST /api/admin/rules/suggest —— 依据真实标题生成正则草稿 */
    public function suggestRule(): void
    {
        $title = Request::str('title');
        if ($title === '') {
            Response::fail('请提供标题');
        }
        $s = MatchEngine::suggest($title);
        $s['preview'] = MatchEngine::preview($s['pattern'], 'iu', 200, 1);
        $s['preview']['items'] = array_slice($s['preview']['items'], 0, 50);
        Response::ok($s);
    }

    /** 用新规则回填历史条目（同时登记 matched_rule_id，便于后续按规则追责/下载） */
    public static function backfill(int $ruleId, int $animeId, string $pattern, string $flags, int $epCap): int
    {
        $re = MatchEngine::compile($pattern, $flags);
        if ($re === null) {
            return 0;
        }
        $rows = Database::all(
            'SELECT `id`,`title` FROM `rss_item` WHERE `anime_id` IS NULL ORDER BY `pub_date` DESC LIMIT 1000'
        );
        $n = 0;
        foreach ($rows as $r) {
            if (!preg_match($re, (string) $r['title'], $m)) {
                continue;
            }
            $ep = ($epCap > 0 && isset($m[$epCap]) && is_numeric($m[$epCap]))
                ? (float) $m[$epCap]
                : TitleParser::epNo((string) $r['title']);
            Database::update('rss_item', [
                'anime_id'        => $animeId,
                'matched_rule_id' => $ruleId,
                'ep_no'           => $ep,
            ], '`id` = :id', ['id' => (int) $r['id']]);
            $n++;
        }
        return $n;
    }
}
