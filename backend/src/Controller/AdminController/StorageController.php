<?php
declare(strict_types=1);

namespace App\Controller\AdminController;

use App\Core\Auth;
use App\Core\Database;
use App\Core\FileLock;
use App\Core\Request;
use App\Core\Response;
use App\Core\S3;
use App\Core\Setting;
use App\Service\RemuxService;
use App\Service\S3TaskLog;
use App\Service\S3Uploader;
use App\Service\SubtitleService;

/**
 * 后台对象存储（S3 / R2）与上传任务监控。
 */
final class StorageController
{
    /** GET /api/admin/s3/objects —— 拉取远程文件列表 */
    public function s3Objects(): void
    {
        $up = self::uploader();
        if ($up === null) {
            Response::fail(S3::configHint() ?: '对象存储不可用');
        }

        $prefix = Request::str('prefix');
        $token  = Request::str('cursor');
        $limit  = min(500, max(1, Request::int('limit', 100)));

        $r = $up->remoteList($prefix, $token !== '' ? $token : null, $limit);
        if (!$r['ok']) {
            Response::fail('拉取远程列表失败：' . $r['error']);
        }

        Response::ok([
            'list'      => $r['objects'],
            'cursor'    => $r['next'],
            'truncated' => $r['truncated'],
            'prefix'    => $prefix !== '' ? trim($prefix, '/') : S3::prefix(),
        ]);
    }

    /** POST /api/admin/s3/upload/{id} —— 手动上传单集 */
    public function s3Upload(array $args): void
    {
        $id = (int) ($args['id'] ?? 0);
        if (Database::val('SELECT 1 FROM `episode` WHERE `id` = :id', ['id' => $id]) === null) {
            Response::notFound('剧集不存在');
        }
        $up = self::uploader();
        if ($up === null) {
            Response::fail(S3::configHint() ?: '对象存储不可用');
        }

        // 手动上传视为明确意图，重试计数清零并强制重传
        Database::run('UPDATE `episode` SET `s3_attempts` = 0 WHERE `id` = :id', ['id' => $id]);

        $r = $up->upload($id, Request::bool('force', false));
        if ($r['busy']) {
            Response::fail('已有上传任务在进行，请稍后再试');
        }
        if (!$r['ok']) {
            Response::fail('上传失败：' . ($r['error'] ?: $r['reason']));
        }

        Response::ok($r, match ($r['reason']) {
            'already_uploaded', 'already_remote' => '该集已在远端，无需重复上传',
            'waiting_remux' => '等待 remux 完成后会自动上传',
            default => '上传完成' . ($r['purged']
                ? '，本地文件已删除'
                : (($r['purge_error'] ?? null) !== null
                    ? '，但本地文件未删除：' . $r['purge_error']
                    : '')),
        });
    }

    /** POST /api/admin/s3/upload-batch —— 上传待传队列 */
    public function s3UploadBatch(): void
    {
        $up = self::uploader();
        if ($up === null) {
            Response::fail(S3::configHint() ?: '对象存储不可用');
        }

        $limit = max(1, min(20, Request::int('limit', (int) Setting::get('s3_upload_limit', 2))));
        $pend  = S3Uploader::pending($limit);
        if (!$pend) {
            Response::ok(['done' => 0, 'failed' => 0, 'waiting' => 0], '没有待上传的剧集');
        }

        $done = 0;
        $fail = 0;
        $wait = 0;
        $noPurge = 0;
        $errs = [];
        foreach ($pend as $row) {
            $r = $up->upload((int) $row['id']);
            if ($r['busy']) {
                break;
            }
            if ($r['ok']) {
                $done++;
                if (!$r['purged'] && ($r['purge_error'] ?? null) !== null) {
                    $noPurge++;
                    $errs[] = '#' . $row['id'] . ' ' . $r['purge_error'];
                }
            } elseif ($r['reason'] === 'waiting_remux') {
                $wait++;
            } else {
                $fail++;
                if ($r['error']) {
                    $errs[] = '#' . $row['id'] . ' ' . $r['error'];
                }
            }
        }

        $msg = sprintf('上传完成 %d，失败 %d，等待 remux %d', $done, $fail, $wait);
        if ($noPurge > 0) {
            $msg .= sprintf('；有 %d 集本地文件未删除（磁盘未释放）', $noPurge);
        }
        Response::ok(
            ['done' => $done, 'failed' => $fail, 'waiting' => $wait, 'no_purge' => $noPurge, 'errors' => array_slice($errs, 0, 5)],
            $msg
        );
    }

    /** POST /api/admin/s3/unlink/{id} —— 解除某集的远端关联 */
    public function s3Unlink(array $args): void
    {
        $id = (int) ($args['id'] ?? 0);
        $row = Database::one(
            'SELECT `id`,`file_path`,`remux_path` FROM `episode` WHERE `id` = :id',
            ['id' => $id]
        );
        if ($row === null) {
            Response::notFound('剧集不存在');
        }

        // 解绑后这一集就得靠本地文件播。本地没有可播文件时必须拦住，
        // 否则用户点一下「解绑」这一集就永远播不了了。
        // 注意要同时判断两种情况：已上传后删了本地（file_path 还在但文件没了）、
        // 以及补档引用来的仅远程集（file_path 本来就是空串）。
        $hasLocal = false;
        foreach ([$row['remux_path'], $row['file_path']] as $p) {
            $p = (string) $p;
            if ($p !== '' && is_file($p)) {
                $hasLocal = true;
                break;
            }
        }
        if (!$hasLocal) {
            Response::fail('该集本地没有可播放的文件，解除关联后会无法播放；请先把文件取回本地');
        }

        S3Uploader::unlink($id);
        Response::ok(null, '已解除远端关联（远端对象未删除，本地文件保留）');
    }

    /** POST /api/admin/animes/{id}/backfill-remote —— 用远程对象补档 */
    public function backfillRemote(array $args): void
    {
        $animeId = (int) ($args['id'] ?? 0);
        if (Database::val('SELECT 1 FROM `anime` WHERE `id` = :id', ['id' => $animeId]) === null) {
            Response::notFound('番剧不存在');
        }
        $up = self::uploader();
        if ($up === null) {
            Response::fail(S3::configHint() ?: '对象存储不可用');
        }

        $keys = Request::input('keys');
        if (!is_array($keys)) {
            $one  = Request::str('key');
            $keys = $one !== '' ? [$one] : [];
        }
        $keys = array_values(array_filter(array_map(
            static fn($k): string => trim((string) $k),
            $keys
        ), static fn(string $k): bool => $k !== ''));
        if (!$keys) {
            Response::fail('请选择要补档的远程文件');
        }

        $ok = [];
        $failed = [];
        foreach ($keys as $k) {
            $r = $up->importRemote($animeId, $k, [
                'title'      => count($keys) === 1 ? Request::str('title') : '',
                'ep_no'      => count($keys) === 1 ? Request::str('ep_no') : '',
                'resolution' => count($keys) === 1 ? Request::str('resolution') : '',
            ]);
            if ($r['ok']) {
                $ok[] = ['key' => $k, 'episode_id' => $r['episode_id'], 'ep_no' => $r['ep_no']];
            } else {
                $failed[] = ['key' => $k, 'error' => $r['error']];
            }
        }

        $msg = sprintf('补档成功 %d 条', count($ok));
        if ($failed) {
            $msg .= '，失败 ' . count($failed) . ' 条';
        }
        Response::ok(['ok' => $ok, 'failed' => $failed], $msg);
    }

    /** GET /api/admin/animes/{id}/remote-candidates —— 该番剧可能对应的远程文件（按目录猜） */
    public function remoteCandidates(array $args): void
    {
        $animeId = (int) ($args['id'] ?? 0);
        $up = self::uploader();
        if ($up === null) {
            Response::fail(S3::configHint() ?: '对象存储不可用');
        }

        $prefix = Request::str('prefix');
        $r = $up->remoteList($prefix, null, min(200, max(1, Request::int('limit', 100))));
        if (!$r['ok']) {
            Response::fail('拉取远程列表失败：' . $r['error']);
        }

        Response::ok(['list' => $r['objects'], 'cursor' => $r['next'], 'truncated' => $r['truncated']]);
    }

    /** 构造上传器；未启用或配置不全返回 null */
    public static function uploader(): ?S3Uploader
    {
        if (!S3::enabled()) {
            return null;
        }
        try {
            return new S3Uploader();
        } catch (\Throwable) {
            return null;
        }
    }

    /**
     * GET /api/admin/s3/tasks
     *
     * 后台「上传任务」页的数据源。一次返回：
     *   - stats   汇总（进行中/排队/今日成功/今日失败/今日字节/远端占用/本地剩余/锁状态）
     *   - queue   待上传队列里「这一轮能传的」与「被门槛挡住的」分别是多少
     *   - list    任务历史（分页）
     */
    public function s3Tasks(): void
    {
        $status = Request::int('status', -1);
        $page   = max(1, Request::int('page', 1));
        $per    = min(100, max(5, Request::int('per_page', 30)));

        $data = S3TaskLog::list(
            in_array($status, [0, 1, 2], true) ? $status : -1,
            $page,
            $per
        );

        $stats = S3TaskLog::stats();
        $stats['usage']  = S3Uploader::stats();
        $stats['remux']  = RemuxService::monitor(30);

        // 队列口径：能传的 = pending()（含全部门槛），被挡的 = queued - 能传
        $ready = 0;
        if (S3::enabled()) {
            try {
                $ready = count(S3Uploader::pending(200));
            } catch (\Throwable) {
                $ready = 0;
            }
        }
        $stats['ready']   = $ready;
        $stats['blocked'] = max(0, (int) ($stats['usage']['queued'] ?? 0) - $ready);

        // 锁文件可用性：锁被别的用户占住会让任务**静默不跑**，所以放在监控页上
        $locks = [];
        foreach ([
            '字幕抽取' => SubtitleService::root() . '/.extract.lock',
            'remux'    => RemuxService::root() . '/.remux.lock',
            '上传'     => RemuxService::root() . '/.s3upload.lock',
        ] as $name => $path) {
            $d = FileLock::diagnose($path);
            $locks[] = ['name' => $name, 'path' => $d['path'], 'ok' => $d['ok'], 'note' => $d['note']];
        }
        $stats['locks'] = $locks;

        $stats['enabled']     = S3::enabled();
        $stats['config_hint'] = S3::configHint();
        $stats['auto_upload'] = Setting::get('s3_auto_upload', '1') === '1';
        $stats['delete_local'] = Setting::get('s3_delete_local', '1') === '1';
        $stats['daemon']      = self::daemonState();

        Response::ok($data + ['stats' => $stats]);
    }

    /** POST /api/admin/s3/tasks/retry/{id} —— 重试某条失败任务（重新排队该集） */
    public function s3TaskRetry(array $args): void
    {
        $taskId = (int) ($args['id'] ?? 0);
        $task = Database::one('SELECT * FROM `s3_task` WHERE `id` = :id LIMIT 1', ['id' => $taskId]);
        if ($task === null) {
            Response::notFound('任务不存在');
        }
        $epId = (int) ($task['episode_id'] ?? 0);
        if ($epId <= 0 || Database::val('SELECT 1 FROM `episode` WHERE `id` = :i', ['i' => $epId]) === null) {
            Response::fail('该任务对应的剧集已不存在，无法重试');
        }

        // 重置剧集的上传状态与尝试次数，让它重新进入队列
        Database::run(
            'UPDATE `episode`
                SET `s3_status` = 0, `s3_attempts` = 0, `s3_err` = NULL
              WHERE `id` = :id',
            ['id' => $epId]
        );

        // 立即尝试一次（手动触发，记 manual）
        $up = self::uploader();
        if ($up === null) {
            Response::ok(['queued' => true], '已重新排队（对象存储当前不可用，将在恢复后自动上传）');
        }
        $r = $up->upload($epId, true, false, 'manual', (string) (Auth::user()['username'] ?? ''));
        if ($r['busy']) {
            Response::ok(['queued' => true, 'busy' => true], '已重新排队：已有上传在进行，本集将在下一轮处理');
        }
        if (!$r['ok']) {
            Response::fail('重试失败：' . ($r['error'] ?: $r['reason']));
        }
        Response::ok($r, '重试成功' . ($r['purged'] ? '，本地文件已删除' : ''));
    }

    /** POST /api/admin/s3/tasks/clear —— 清理已完成的历史 */
    public function s3TaskClear(): void
    {
        $days = Request::int('days', 7);
        $n    = S3TaskLog::clearFinished($days);
        Response::ok(['count' => $n], "已清理 {$n} 条 {$days} 天前的成功记录");
    }

    /** daemon 是否在跑，以及最近的日志时间（监控页要能看出"任务为什么不动"） */
    private static function daemonState(): array
    {
        // 优先读心跳：抓取默认 30 分钟才写一条日志，只看 daemon.log 的 mtime
        // 会把正常运行中的进程误报成「已停止」。
        $beat = APP_ROOT . '/storage/logs/daemon.heartbeat';
        if (is_file($beat)) {
            $fresh = max(0, time() - (int) filemtime($beat));
            return ['log_fresh_seconds' => $fresh];
        }
        $log  = APP_ROOT . '/storage/logs/daemon.log';
        $mtime = is_file($log) ? (int) filemtime($log) : 0;
        return [
            'log_fresh_seconds' => $mtime > 0 ? max(0, time() - $mtime) : null,
        ];
    }
}
