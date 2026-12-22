<?php
declare(strict_types=1);

namespace App\Service;

use App\Core\Database;
use App\Core\FileLock;
use App\Core\Setting;

/**
 * 服务端 remux：把 MKV 一次性 remux 成 MP4（ffmpeg -c copy，零转码），
 * 浏览器原生 <video> 播放，绕开前端解封装（playsvideo）的 segment 边界
 * 音频时间戳跳变导致的「音频隔几秒断 0.x 秒」问题。
 *
 * 为什么放服务端而不是前端 wasm（mkv-web 路线）：
 *   - mkv-web 用 ffmpeg.wasm 需要 SharedArrayBuffer，而 SharedArrayBuffer 强制
 *     HTTPS/localhost；本项目是 HTTP 裸 IP，COOP/COEP 头被 Chrome 直接忽略。
 *   - 服务端 ffmpeg 是同一个成熟 muxer，音频时间戳同样正确，但零 wasm 负担。
 *   - 实测 60s 片源 remux 仅 0.176s，整集 617MB 约 4s，纯磁盘 I/O，CPU 几乎为 0。
 *
 * 关键取舍：
 *   - `-c copy` 音视频都复制不重编码；HEVC 加 `-tag:v hvc1` 把参数集写进 hvcC
 *     box，否则 Chrome addSourceBuffer / 原生播放会因 hev1(in-band) 而识别失败。
 *   - 字幕不 remux（已经由 SubtitleService 抽成 WebVTT 单独分发）。
 *   - 结果按 episode_id 缓存，源文件 mtime 变了才重做。
 *   - flock 串行化，防止多个首次播放请求同时 remux 把磁盘打满。
 */
final class RemuxService
{
    /** 单集 remux 超时（秒）。617MB 约 4s，留足余量应对大文件或慢盘 */
    private const FFMPEG_TIMEOUT = 600;

    // ------------------------------------------------------------------
    // 路径
    // ------------------------------------------------------------------

    /** 下载根目录（与 stream.php / nginx /protected 保持一致） */
    public static function downloadRoot(): string
    {
        $r = trim((string) Setting::get('download_root', '/data/downloads/anime'));
        return rtrim(str_replace('\\', '/', $r), '/');
    }

    /** remux 产物根目录：{download_root}/remux */
    public static function root(): string
    {
        return self::downloadRoot() . '/remux';
    }

    public static function ffmpegBin(): string
    {
        $p = trim((string) Setting::get('ffmpeg_path', ''));
        return $p !== '' ? $p : 'ffmpeg';
    }

    private static function ensureRoot(): bool
    {
        $root = self::root();
        if (is_dir($root)) {
            return is_writable($root);
        }
        return @mkdir($root, 0775, true) || (is_dir($root) && is_writable($root));
    }

    /** 单集的 remux 目标文件 */
    public static function targetPath(int $episodeId): string
    {
        return self::root() . '/' . $episodeId . '.mp4';
    }

    // ------------------------------------------------------------------
    // remux
    // ------------------------------------------------------------------

    /**
     * remux 单集。幂等：源文件未变且已有 MP4 则直接返回。
     *
     * @return array{ok:bool,path:?string,reason:?string,error:?string,skipped:bool,busy:bool}
     */
    public static function remux(int $episodeId, bool $force = false): array
    {
        $ep = Database::one(
            'SELECT `id`,`file_path`,`vcodec`,`remux_path`,`duration` FROM `episode` WHERE `id` = :id LIMIT 1',
            ['id' => $episodeId]
        );
        if ($ep === null) {
            return self::result(false, null, 'episode_not_found', '剧集不存在');
        }

        $src = (string) $ep['file_path'];
        if ($src === '' || !is_file($src)) {
            self::mark($episodeId, null, '源文件不存在或已被删除');
            return self::result(false, null, 'file_missing', '源文件不存在或已被删除');
        }

        // 源本身就是浏览器原生容器（mp4/webm/mov）→ 无需 remux
        if (MediaProbe::isNativeContainer(basename($src))) {
            self::mark($episodeId, $src, null);
            return self::result(true, $src, 'native', null, true);
        }

        $dst = self::targetPath($episodeId);

        // 幂等：已有 MP4 且比源文件新，直接用
        if (!$force && is_file($dst) && (int) @filemtime($dst) >= (int) @filemtime($src)) {
            return self::result(true, $dst, 'cached', null, true);
        }

        if (!self::ensureRoot()) {
            $msg = 'remux 目录不可写：' . self::root();
            self::mark($episodeId, null, $msg);
            return self::result(false, null, 'root_unwritable', $msg);
        }

        // ---- 串行化：同一时刻只允许一路 remux ----
        $lockErr = null;
        $lock = FileLock::open(self::root() . '/.remux.lock', $lockErr);
        if ($lock === null) {
            return self::result(false, null, 'lock_unavailable', '无法创建锁文件：' . (string) $lockErr);
        }
        if (!flock($lock, LOCK_EX | LOCK_NB)) {
            fclose($lock);
            return self::result(false, null, 'busy', null, false, true);
        }

        try {
            // 拿到锁后再查一次：可能刚被别的请求 remux 完
            if (!$force && is_file($dst) && (int) @filemtime($dst) >= (int) @filemtime($src)) {
                return self::result(true, $dst, 'cached', null, true);
            }

            // 先写临时文件再原子改名，避免留下半截 MP4 被当成成品
            $tmp = $dst . '.tmp.' . getmypid();
            @unlink($tmp);

            $duration = (float) ($ep['duration'] ?? 0);
            if ($duration <= 0) {
                $duration = self::probeDuration($src);
            }
            $progress = [
                'episode_id'   => $episodeId,
                'status'       => 'running',
                'percent'      => 0,
                'out_time_sec' => 0,
                'duration_sec' => $duration > 0 ? $duration : 0,
                'started_at'   => time(),
                'updated_at'   => time(),
                'error'        => null,
            ];
            self::writeProgress($progress);

            $r = self::runFfmpeg($src, (string) $ep['vcodec'], $tmp, $progress);
            if (!$r['ok']) {
                @unlink($tmp);
                self::mark($episodeId, null, $r['error']);
                self::writeProgress(array_merge($progress, [
                    'status' => 'failed',
                    'updated_at' => time(),
                    'error' => $r['error'],
                ]));
                return self::result(false, null, 'remux_failed', $r['error']);
            }

            if (!@rename($tmp, $dst)) {
                @unlink($tmp);
                $msg = '无法落盘 remux 产物：' . $dst;
                self::mark($episodeId, null, $msg);
                self::writeProgress(array_merge($progress, [
                    'status' => 'failed',
                    'updated_at' => time(),
                    'error' => $msg,
                ]));
                return self::result(false, null, 'rename_failed', $msg);
            }

            self::mark($episodeId, $dst, null);
            self::writeProgress(array_merge($progress, [
                'status' => 'done',
                'percent' => 100,
                'updated_at' => time(),
                'error' => null,
            ]));
            return self::result(true, $dst, 'remuxed');
        } catch (\Throwable $e) {
            $msg = 'remux 异常：' . $e->getMessage();
            self::mark($episodeId, null, mb_substr($msg, 0, 200));
            self::writeProgress([
                'episode_id' => $episodeId,
                'status' => 'failed',
                'updated_at' => time(),
                'error' => mb_substr($msg, 0, 200),
            ]);
            return self::result(false, null, 'exception', $msg);
        } finally {
            @unlink($dst . '.tmp.' . getmypid());
            flock($lock, LOCK_UN);
            fclose($lock);
        }
    }

    private static function runFfmpeg(string $src, string $vcodec, string $dst, array &$progress): array
    {
        // 只 copy 不重编码；HEVC 强制 hvc1 tag（参数集进 hvcC box），
        // 否则 ffmpeg 默认输出 hev1(in-band)，Chrome 原生播放识别失败。
        $tag = in_array(strtolower($vcodec), ['hevc', 'h265'], true) ? ['-tag:v', 'hvc1'] : [];

        $cmd = 'timeout ' . self::FFMPEG_TIMEOUT
            . ' ' . escapeshellcmd(self::ffmpegBin())
            . ' -nostdin -v error -nostats -stats_period 0.5 -progress pipe:1 -y -i ' . escapeshellarg($src)
            . ' -map 0:v:0 -map 0:a:0?'
            . ' -c copy'
            . ($tag ? ' ' . implode(' ', array_map('escapeshellarg', $tag)) : '')
            // 临时文件扩展名不是 .mp4，必须显式 -f mp4 让 ffmpeg 选对 muxer
            . ' -f mp4 -movflags +faststart'
            . ' ' . escapeshellarg($dst)
            . ' 2>&1';

        $pipe = @popen($cmd, 'r');
        if (!is_resource($pipe)) {
            return ['ok' => false, 'error' => '无法启动 ffmpeg'];
        }

        $lastOutput = '';
        $lastError = '';
        while (($line = fgets($pipe)) !== false) {
            $line = trim($line);
            if ($line === '') {
                continue;
            }
            $lastOutput = $line;
            if (!preg_match('/^(frame|fps|stream_\d+_\d+_q|bitrate|total_size|out_time_us|out_time_ms|out_time|dup_frames|drop_frames|speed|progress)=/', $line)) {
                $lastError = $line;
            }
            if (str_starts_with($line, 'out_time_us=')) {
                $outTime = max(0, (float) substr($line, strlen('out_time_us=')) / 1_000_000);
                $progress['out_time_sec'] = $outTime;
                $duration = (float) ($progress['duration_sec'] ?? 0);
                if ($duration > 0) {
                    // 只有 FFmpeg 成功结束后才报告 100%，避免完成前进度条提前满格。
                    $progress['percent'] = min(99, round($outTime * 100 / $duration, 1));
                }
                $progress['updated_at'] = time();
                self::writeProgress($progress);
            }
        }

        $rc = @pclose($pipe);
        if ($rc !== 0 || !is_file($dst) || (int) @filesize($dst) === 0) {
            $error = $lastError !== '' ? $lastError : ($lastOutput !== '' ? $lastOutput : ('ffmpeg 退出码 ' . (int) $rc));
            return ['ok' => false, 'error' => mb_substr($error, 0, 200)];
        }
        return ['ok' => true, 'error' => null];
    }

    /** ffprobe 的 format.duration 用来把 FFmpeg 输出时间换算成百分比。 */
    private static function probeDuration(string $src): float
    {
        $cmd = sprintf(
            'timeout 20 %s -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 %s 2>/dev/null',
            escapeshellcmd(MediaProbe::bin()),
            escapeshellarg($src)
        );
        $raw = trim((string) @shell_exec($cmd));
        return is_numeric($raw) ? max(0, (float) $raw) : 0;
    }

    private static function progressFile(): string
    {
        return self::root() . '/.remux-progress.json';
    }

    /** 原子更新共享状态，供管理页轮询；进程异常退出时 API 可识别为 stale。 */
    private static function writeProgress(array $state): void
    {
        $path = self::progressFile();
        $tmp = $path . '.tmp.' . getmypid();
        $json = json_encode($state, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
        if (!is_string($json) || @file_put_contents($tmp, $json, LOCK_EX) === false) {
            @unlink($tmp);
            return;
        }
        if (!@rename($tmp, $path)) {
            @unlink($tmp);
        }
    }

    private static function readProgress(): ?array
    {
        $raw = @file_get_contents(self::progressFile());
        if (!is_string($raw) || $raw === '') {
            return null;
        }
        $state = json_decode($raw, true);
        return is_array($state) ? $state : null;
    }

    /** 管理页的当前 remux 项与排队列表。 */
    public static function monitor(int $limit = 30): array
    {
        $limit = max(1, min(100, $limit));
        $state = self::readProgress();
        $now = time();
        $active = null;
        $recent = null;
        $stateId = (int) ($state['episode_id'] ?? 0);
        $stateStatus = (string) ($state['status'] ?? '');
        $updatedAt = (int) ($state['updated_at'] ?? 0);

        if ($stateId > 0 && $stateStatus === 'running' && $updatedAt > 0 && $now - $updatedAt > 60) {
            $stateStatus = 'stale';
        }
        if ($stateId > 0 && ($stateStatus === 'running' || $stateStatus === 'stale')) {
            $active = self::monitorItem($stateId) ?? ['episode_id' => $stateId, 'anime_title' => ''];
            $active = $active + $state;
            $active['status'] = $stateStatus;
        } elseif ($stateId > 0 && $stateStatus === 'done' && $updatedAt > 0 && $now - $updatedAt <= 90) {
            $recent = self::monitorItem($stateId) ?? ['episode_id' => $stateId, 'anime_title' => ''];
            $recent = $recent + $state;
            $recent['status'] = 'done';
            $recent['percent'] = 100;
        }

        $where = '`remux_path` IS NULL AND `probe_at` IS NOT NULL AND `file_path` <> \'\' AND `s3_purged_at` IS NULL';
        $total = (int) Database::val('SELECT COUNT(*) FROM `episode` WHERE ' . $where);
        $rows = Database::all(
            'SELECT e.`id` AS `episode_id`,e.`ep_no`,e.`title`,e.`remux_err`,
                    COALESCE(NULLIF(a.`title_cn`, \'\'), a.`title`) AS `anime_title`
             FROM `episode` e JOIN `anime` a ON a.`id` = e.`anime_id`
             WHERE e.`remux_path` IS NULL AND e.`probe_at` IS NOT NULL
               AND e.`file_path` <> \'\' AND e.`s3_purged_at` IS NULL
             ORDER BY e.`id` DESC LIMIT ' . $limit
        );

        $queue = [];
        foreach ($rows as $row) {
            $id = (int) $row['episode_id'];
            if ($active !== null && $id === (int) $active['episode_id']) {
                continue;
            }
            $queue[] = [
                'episode_id' => $id,
                'anime_title' => (string) ($row['anime_title'] ?? ''),
                'ep_no' => (float) ($row['ep_no'] ?? 0),
                'title' => (string) ($row['title'] ?? ''),
                'status' => trim((string) ($row['remux_err'] ?? '')) !== '' ? 'retry' : 'queued',
                'percent' => 0,
                'error' => (string) ($row['remux_err'] ?? ''),
            ];
        }

        $activeIsQueued = $active !== null && in_array($active['status'], ['running', 'stale'], true);
        $queueTotal = max(0, $total - ($activeIsQueued ? 1 : 0));
        return [
            'active' => $active,
            'recent' => $recent,
            'queue' => $queue,
            'queue_total' => $queueTotal,
            'queue_remaining' => max(0, $queueTotal - count($queue)),
        ];
    }

    private static function monitorItem(int $episodeId): ?array
    {
        $row = Database::one(
            'SELECT e.`id` AS `episode_id`,e.`ep_no`,e.`title`,
                    COALESCE(NULLIF(a.`title_cn`, \'\'), a.`title`) AS `anime_title`
             FROM `episode` e JOIN `anime` a ON a.`id` = e.`anime_id`
             WHERE e.`id` = :id LIMIT 1',
            ['id' => $episodeId]
        );
        if ($row === null) {
            return null;
        }
        return [
            'episode_id' => (int) $row['episode_id'],
            'anime_title' => (string) ($row['anime_title'] ?? ''),
            'ep_no' => (float) ($row['ep_no'] ?? 0),
            'title' => (string) ($row['title'] ?? ''),
        ];
    }

    private static function mark(int $episodeId, ?string $path, ?string $err): void
    {
        Database::update('episode', [
            'remux_path' => $path,
            'remux_err'  => $err,
        ], '`id` = :id', ['id' => $episodeId]);
    }

    private static function result(
        bool $ok,
        ?string $path,
        ?string $reason = null,
        ?string $error = null,
        bool $skipped = false,
        bool $busy = false
    ): array {
        return [
            'ok'      => $ok,
            'path'    => $path,
            'reason'  => $reason,
            'error'   => $error,
            'skipped' => $skipped,
            'busy'    => $busy,
        ];
    }

    // ------------------------------------------------------------------
    // 取文件（供 HTTP 分发）与待处理
    // ------------------------------------------------------------------

    /**
     * 定位 remux 后的 MP4。路径必须在 remux 根目录内，防目录穿越。
     * 返回 null 表示没有可用的 MP4。
     */
    public static function mp4Path(int $episodeId): ?string
    {
        $row = Database::one(
            'SELECT `remux_path` FROM `episode` WHERE `id` = :id LIMIT 1',
            ['id' => $episodeId]
        );
        $path = $row !== null ? (string) $row['remux_path'] : '';
        if ($path === '' || !is_file($path)) {
            return null;
        }

        $real = realpath($path);
        $base = realpath(self::root());
        if ($real === false || $base === false || !str_starts_with($real, $base . DIRECTORY_SEPARATOR)) {
            return null;
        }
        return is_file($real) ? $real : null;
    }

    /**
     * 待 remux 的剧集：已探测、非原生容器、还没 remux。
     *
     * `s3_purged_at IS NULL` 这个条件不能少：本地文件上传到对象存储后被主动删除，
     * 但 remux_path / file_path 字符串是刻意保留的（清空会让这一集被重新排队）。
     * 如果 remux 曾经失败（remux_path 仍为 NULL），没有这个条件的话 daemon 会每轮
     * 都拿一个已经不存在的文件去跑 ffmpeg，stable 地失败并刷日志。
     */
    public static function pending(int $limit = 3): array
    {
        $limit = max(1, min(200, $limit));
        // 排除原生容器（mp4/m4v/webm/mov）：它们不需要 remux，
        // 以前会把它们也捞进来，虽然 remux() 会立刻短路返回 reason=native，
        // 但 daemon 会把这次空跑计进「remux 完成 N」，日志误导得很厉害。
        // 扩展名白名单必须与 MediaProbe::NATIVE_EXT 保持一致。
        return Database::all(
            'SELECT `id`,`file_path`,`vcodec`
             FROM `episode`
             WHERE `remux_path` IS NULL
               AND `probe_at` IS NOT NULL
               AND `file_path` <> \'\'
               AND `s3_purged_at` IS NULL
               AND LOWER(SUBSTRING_INDEX(`file_path`, \'.\', -1)) NOT IN (\'mp4\',\'m4v\',\'webm\',\'mov\')
             ORDER BY `id` DESC
             LIMIT ' . $limit
        );
    }

    /** 删掉某集的 remux 产物与记录 */
    public static function purge(int $episodeId): void
    {
        @unlink(self::targetPath($episodeId));
        Database::update('episode', [
            'remux_path' => null,
            'remux_err'  => null,
        ], '`id` = :id', ['id' => $episodeId]);
    }
}
