<?php
declare(strict_types=1);

namespace App\Controller\AdminController;

use App\Controller\AdminController\StorageController;
use App\Core\Database;
use App\Core\Request;
use App\Core\Response;
use App\Core\S3;
use App\Core\Setting;
use App\Service\SubtitleService;
use App\Service\SyncService;

/**
 * 后台单集删除。
 */
final class EpisodeController
{
    /**
     * DELETE /api/admin/episodes/{id} —— 删除单集
     *
     * 参数：
     *   delete_remote=1  同时删除对象存储里的对象
     *   delete_local=1   同时删除本地原始文件与 remux 产物
     *   delete_subtitles=1  同时清掉服务端抽取的字幕缓存目录
     *
     * 无论怎么删，DB 里的 episode 记录一定会被删（这是「删除这一集」的本义）。
     * 如果只想解除远端关联、保留记录，请用 s3/unlink。
     *
     * 安全要点：
     *   ① 删除本地文件前必须校验路径在下载根目录内 —— 否则给一个被篡改的
     *      相对路径（如 ../../etc/passwd）就能删掉系统文件；
     *   ② 远端删除失败不算致命：记录下来继续删本地与 DB，避免半途而废留下脏数据，
     *      但要把失败原因回传给前端让人知道；
     *   ③ 先删远端、再删本地、最后删 DB —— 反过来的话，中途失败会留下
     *      「DB 没了但对象还在」的孤儿对象，白白占存储还查不到。
     */
    public function deleteEpisode(array $args): void
    {
        $id = (int) ($args['id'] ?? 0);
        $ep = Database::one(
            'SELECT `id`,`anime_id`,`ep_no`,`title`,`file_path`,`remux_path`,
                    `s3_key`,`s3_status`,`s3_remote_only`
             FROM `episode` WHERE `id` = :id LIMIT 1',
            ['id' => $id]
        );
        if ($ep === null) {
            Response::notFound('剧集不存在');
        }

        $delRemote = Request::bool('delete_remote');
        $delLocal  = Request::bool('delete_local');
        $delSubs   = Request::bool('delete_subtitles');

        $animeId = (int) $ep['anime_id'];
        $notes    = [];
        $errors   = [];

        // ---------- 1) 远端对象 ----------
        if ($delRemote) {
            $key = trim((string) ($ep['s3_key'] ?? ''));
            if ($key === '') {
                $notes[] = '该集没有远端副本';
            } else {
                $up = StorageController::uploader();
                if ($up === null) {
                    $errors[] = '对象存储不可用，远端对象未删除：' . (S3::configHint() ?: '配置不完整');
                } elseif ($up->deleteObject($key)) {
                    $notes[] = '远端对象已删除';
                } else {
                    $errors[] = '远端对象删除失败（键：' . $key . '），请到对象存储控制台确认';
                }
            }
        }

        // ---------- 2) 本地文件 ----------
        if ($delLocal) {
            foreach ([
                'remux 产物' => (string) ($ep['remux_path'] ?? ''),
                '源文件'     => (string) $ep['file_path'],
            ] as $label => $path) {
                if ($path === '') {
                    continue;
                }
                $real = self::safeMediaPath($path);
                if ($real === null) {
                    // 路径不在下载根目录内：拒绝删除，只记录（可能是历史脏数据）
                    $errors[] = $label . '路径不在下载目录内，已跳过：' . $path;
                    continue;
                }
                if (!is_file($real)) {
                    continue; // 已经不在了，不算错误
                }
                if (@unlink($real)) {
                    $notes[] = $label . '已删除';
                } else {
                    $errors[] = $label . '删除失败（可能是权限问题）：' . $real;
                }
            }
        }

        // ---------- 3) 字幕缓存 ----------
        if ($delSubs) {
            try {
                SubtitleService::purge($id);
                $notes[] = '字幕缓存已清理';
            } catch (\Throwable $e) {
                $errors[] = '字幕缓存清理失败：' . $e->getMessage();
            }
        }

        // ---------- 4) DB 记录 ----------
        // 走到这里说明用户明确要删这一集，无论上面有没有失败都执行，
        // 否则会出现「点了删除但列表里还在」的困惑状态。
        Database::run('DELETE FROM `episode` WHERE `id` = :id', ['id' => $id]);

        // 集数缓存要跟着重算，否则首页/卡片上的「N 集」会立刻变成脏数据
        try {
            (new SyncService())->refreshAnime($animeId);
        } catch (\Throwable $e) {
            $errors[] = '集数统计刷新失败：' . $e->getMessage();
        }

        $msg = '已删除第 ' . rtrim(rtrim((string) $ep['ep_no'], '0'), '.') . ' 集';
        if ($notes) {
            $msg .= '（' . implode('，', $notes) . '）';
        }
        if ($errors) {
            $msg .= '，但有 ' . count($errors) . ' 项未完成';
        }

        Response::ok([
            'episode_id' => $id,
            'anime_id'   => $animeId,
            'notes'      => $notes,
            'errors'     => $errors,
        ], $msg);
    }

    /**
     * 把路径规范化为绝对路径，并校验它确实位于下载根目录之内。
     * 不在范围内（或本身是符号链接指向外部）返回 null。
     */
    private static function safeMediaPath(string $path): ?string
    {
        $root = (string) Setting::get('download_root', '/data/downloads/anime');
        $root = rtrim(str_replace('\\', '/', $root), '/');
        if ($root === '') {
            return null;
        }

        // realpath 会把 .. 与符号链接都解开，是防穿越的关键
        $realRoot = @realpath($root);
        $realPath = @realpath($path);
        if ($realRoot === false || $realPath === false) {
            return null;
        }

        $realRoot = rtrim(str_replace('\\', '/', $realRoot), '/');
        $realPath = str_replace('\\', '/', $realPath);

        // 必须严格在根目录之下（加 / 避免 /data/downloads/anime2 被误判为前缀匹配）
        if ($realPath === $realRoot || !str_starts_with($realPath, $realRoot . '/')) {
            return null;
        }
        return $realPath;
    }
}
