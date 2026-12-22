<?php
declare(strict_types=1);

/**
 * 常驻调度进程：抓取 / 同步 / 发信 / 字幕 / remux / 上传 / 暂停做种 / 位图字幕。
 *
 * 调度与执行分离：主进程按时间间隔 fork 子进程，每个子进程执行一项任务后退出。
 * 长任务（上传、remux、OCR 起进程等）不再阻塞同轮的其他任务。
 * 加 --serial 可切回单进程串行模式（排障用）。
 *
 *   php bin/daemon.php
 *   php bin/daemon.php --interval-fetch=1800 --interval-sync=120 --interval-mail=60
 *   php bin/daemon.php --serial
 */

if (PHP_SAPI !== 'cli') {
    exit("仅限命令行运行\n");
}

require __DIR__ . '/../src/bootstrap.php';

use App\Core\Database;
use App\Core\S3;
use App\Core\Setting;
use App\Service\FetchService;
use App\Service\MailService;
use App\Service\MediaProbe;
use App\Service\RemuxService;
use App\Service\S3Uploader;
use App\Service\SubtitleService;
use App\Service\SyncService;

date_default_timezone_set((string) cfg('timezone', 'Asia/Shanghai'));

$opt = getopt('', [
    'interval-fetch::', 'interval-sync::', 'interval-mail::', 'interval-subs::',
    'interval-remux::', 'interval-upload::', 'interval-pause::', 'interval-ocr::',
    'fetch-limit::', 'serial',
]);

// 抓取间隔：命令行显式指定就固定用它；否则**每轮从设置里重新读**，
// 这样在后台改「每隔多少分钟抓一次」立即生效，不必重启常驻进程。
$fetchOverride = isset($opt['interval-fetch']) ? max(60, (int) $opt['interval-fetch']) : null;
$iFetch = $fetchOverride ?? max(60, Setting::int('fetch_interval_min', 30) * 60);

$iSync  = max(20, (int) ($opt['interval-sync'] ?? 120));
$iMail  = max(20, (int) ($opt['interval-mail'] ?? 60));
$iSubs  = max(20, (int) ($opt['interval-subs'] ?? 120));
$iRemux = max(20, (int) ($opt['interval-remux'] ?? 120));
$iUp    = max(20, (int) ($opt['interval-upload'] ?? 120));
$iPause = max(20, (int) ($opt['interval-pause'] ?? 60));
$iOcr   = max(30, (int) ($opt['interval-ocr'] ?? 60));
$limit  = max(1, (int) ($opt['fetch-limit'] ?? 300));

// 串行模式：--serial 显式开启，或缺 pcntl_fork 时自动退化（行为与旧版一致）
$serial = isset($opt['serial']) || !function_exists('pcntl_fork') || !function_exists('pcntl_waitpid');

$running = true;

if (function_exists('pcntl_async_signals')) {
    pcntl_async_signals(true);
    $stop = static function (int $sig) use (&$running): void {
        $running = false;
        say("收到信号 {$sig}，将在当前任务结束后退出");
    };
    pcntl_signal(SIGTERM, $stop);
    pcntl_signal(SIGINT, $stop);
}

say(sprintf(
    '守护进程启动 pid=%d mode=%s · 抓取 %s · 同步 %ds · 发信 %ds · 字幕 %ds · remux %ds · 上传 %ds · 暂停做种 %ds · 位图OCR %ds',
    getmypid(),
    $serial ? 'serial' : 'parallel',
    $fetchOverride !== null ? $iFetch . 's' : $iFetch . 's(动态，读设置)',
    $iSync,
    $iMail,
    $iSubs,
    $iRemux,
    $iUp,
    $iPause,
    $iOcr
));

/** 包一层异常保护，单次任务失败不影响主循环 */
function task(string $name, callable $fn): void
{
    $t0 = microtime(true);
    try {
        $fn();
    } catch (Throwable $e) {
        say("[{$name}] 异常: " . $e->getMessage(), true);
    }
    $cost = (int) ((microtime(true) - $t0) * 1000);
    if ($cost > 3000) {
        say("[{$name}] 耗时 {$cost} ms");
    }
}

function say(string $msg, bool $err = false): void
{
    $line = sprintf("[%s] %s\n", date('Y-m-d H:i:s'), $msg);
    if ($err) {
        fwrite(STDERR, $line);
    } else {
        echo $line;
    }
    if (function_exists('fflush')) {
        @fflush($err ? STDERR : STDOUT);
    }
}

/**
 * 任务车道：同一车道同一时刻只允许一个子进程。
 *
 * bitmap（位图字幕回收）和 subs（字幕抽取）都会写 episode_subtitle 与字幕缓存目录，
 * 并发会出现「抽取刚 DELETE 完、回收刚好 INSERT」的竞态，所以两者共用 'subs' 车道。
 * 其余任务各自独立车道，可并行。
 */
function taskLane(string $task): string
{
    return in_array($task, ['bitmap', 'subs'], true) ? 'subs' : $task;
}

$last     = ['mail' => 0, 'sync' => 0, 'fetch' => 0, 'subs' => 0, 'remux' => 0, 'upload' => 0, 'pause' => 0, 'ocr' => 0];
$children = [];   // lane => ['pid' => int, 'task' => string, 'startedAt' => float]

$laneBusy = static function (string $task) use (&$children): bool {
    return isset($children[taskLane($task)]);
};

/** 回收已结束的子进程（WNOHANG：一次可回收多个） */
$reap = static function () use (&$children): void {
    while (true) {
        $pid = @pcntl_waitpid(-1, $status, WNOHANG);
        if ($pid <= 0) {
            break;
        }
        $found = null;
        foreach ($children as $lane => $c) {
            if ($c['pid'] === $pid) {
                $found = $lane;
                break;
            }
        }
        if ($found === null) {
            continue;
        }
        $c = $children[$found];
        unset($children[$found]);
        if (pcntl_wifexited($status)) {
            $code = pcntl_wexitstatus($status);
            if ($code !== 0) {
                say("[{$c['task']}] 子进程退出码 {$code}", true);
            }
        } elseif (pcntl_wifsignaled($status)) {
            say("[{$c['task']}] 子进程被信号 " . pcntl_wtermsig($status) . ' 终止', true);
        }
    }
};

/**
 * 启动一项任务：并行模式下 fork 子进程执行，主进程立即返回继续调度；
 * 串行模式下直接在当前进程执行。调用前应确认对应 lane 空闲。
 *
 * 关键：fork 前必须关闭父进程的 MySQL 连接（Database::reset）。PDO/mysqlnd 的连接
 * socket 在 fork 后会被父子共享，子进程退出时发送 COM_QUIT 会连带弄断父进程的连接，
 * 出现「MySQL server has gone away」。父进程下一轮查询时会自动重新连接。
 */
$spawn = static function (string $name, callable $fn) use (&$children, $serial): bool {
    $lane = taskLane($name);
    if (isset($children[$lane])) {
        return false;
    }
    if ($serial) {
        task($name, $fn);
        return true;
    }

    Database::reset();   // 关闭父进程连接，避免 fork 后共享 socket
    $pid = pcntl_fork();
    if ($pid === -1) {
        // fork 失败（进程数/内存限制）：退化为同步执行一次，任务不丢
        say("[{$name}] fork 失败，改为同步执行", true);
        task($name, $fn);
        return true;
    }

    if ($pid === 0) {
        // ---- 子进程 ----
        // 子进程里重新建立自己的数据库连接与配置快照，执行完直接退出。
        Database::reset();
        Setting::all(true);
        if (function_exists('cli_set_process_title')) {
            @cli_set_process_title('anime-daemon:' . $name);
        }
        task($name, $fn);
        exit(0);
    }

    $children[$lane] = ['pid' => $pid, 'task' => $name, 'startedAt' => microtime(true)];
    return true;
};

// 心跳文件：抓取默认 30 分钟才写一条日志，后台若用 daemon.log 的 mtime 判断存活会误报
// 「常驻进程已停」。每 60 秒写一次心跳，监控页读它即可。
$heartbeatFile = APP_ROOT . '/storage/logs/daemon.heartbeat';
$lastHeartbeat = 0;
$beat = static function () use ($heartbeatFile, &$lastHeartbeat): void {
    $now = time();
    if ($now - $lastHeartbeat < 60) {
        return;
    }
    $lastHeartbeat = $now;
    @file_put_contents($heartbeatFile, (string) $now);
};

while ($running) {
    $now = time();
    $beat();
    $reap();

    // ---- 每轮重新读一遍配置 ----
    // Setting 有进程内静态缓存，默认只查一次库；常驻进程里就会永远用启动那一刻的值，
    // 于是「改了设置必须重启」成了隐性规则。这里强制刷新，让后台改的设置立即生效
    // （抓取间隔、上传并发、S3 开关、删本地开关等等都受益）。
    // 一次 SELECT ~40 行的开销，相比 3 秒一轮的循环可以忽略。
    Setting::all(true);

    // 抓取间隔改为每轮按当前设置计算
    if ($fetchOverride === null) {
        $newFetch = max(60, Setting::int('fetch_interval_min', 30) * 60);
        if ($newFetch !== $iFetch) {
            say(sprintf(
                '抓取间隔已动态调整：%d 分钟 → %d 分钟（%ds → %ds），无需重启',
                (int) ($iFetch / 60),
                (int) ($newFetch / 60),
                $iFetch,
                $newFetch
            ));
            $iFetch = $newFetch;
        }
    }

    // 少量新邮件走快速通道：常规队列仍按 interval-mail 批量扫描，
    // retry > 0 的失败邮件不会因 3 秒循环被提前连续重试。
    if (!$laneBusy('mail')) {
        $newMailCount = count(Database::all(
            'SELECT `id` FROM `mail_queue` WHERE `status` = 0 AND `retry` = 0 LIMIT 51'
        ));
        if ($newMailCount > 0 && $newMailCount <= 50) {
            $spawn('mail', static function (): void {
                $r = MailService::processQueue(50, true);
                if ($r['sent'] > 0 || $r['failed'] > 0) {
                    say("发信（快速处理）成功 {$r['sent']} 失败 {$r['failed']} 剩余 {$r['remain']}");
                }
            });
            // 避免本轮刚失败的邮件被下面的常规扫描马上再次尝试。
            $last['mail'] = time();
        } elseif ($now - $last['mail'] >= $iMail) {
            $spawn('mail', static function (): void {
                $r = MailService::processQueue(50);
                if ($r['sent'] > 0 || $r['failed'] > 0) {
                    say("发信 成功 {$r['sent']} 失败 {$r['failed']} 剩余 {$r['remain']}");
                }
            });
            $last['mail'] = time();
        }
    }

    // 位图字幕（PGS）的后台处理：只负责「起进程」和「回收结果」，绝不在这里等它跑完。
    //   渲染图片  一轨 1000 个 display set 约 100 秒 CPU
    //   OCR 文本  一轨 600+ 条字幕逐条 tesseract，十几到几十分钟
    // 同步做都会把 remux / 上传 / 删本地 一起堵死，所以常驻进程只做调度。
    // 每轮最多起 1 个（2 核机器）。具体走哪种形态由 subs_bitmap_mode 决定。
    if (!$laneBusy('bitmap') && $now - $last['ocr'] >= $iOcr) {
        $spawn('bitmap', static function (): void {
            $r = SubtitleService::harvestBitmap(1);
            if ($r['spawned'] > 0) {
                say("位图字幕已排入后台处理（{$r['spawned']} 项）");
            }
            if ($r['imported'] > 0) {
                say("位图字幕产物已登记 {$r['imported']} 轨");
            }
        });
        $last['ocr'] = time();
    }

    // 下载完成后暂停做种：省上行流量。qB 没有「完成」回调，只能轮询；
    // 60 秒一轮，多传最多一分钟。关闭该设置时整段跳过，不发任何请求。
    if (!$laneBusy('pause') && $now - $last['pause'] >= $iPause) {
        $spawn('pause', static function (): void {
            if (!Setting::bool('qb_pause_after_done', false)) {
                return;
            }
            $r = SyncService::pauseFinished();
            if ($r['paused'] > 0) {
                say("已暂停 {$r['paused']} 个已完成任务的做种（省流量）");
            }
            if ($r['failed'] > 0) {
                say("  ! 暂停做种失败 {$r['failed']} 个", true);
            }
        });
        $last['pause'] = time();
    }

    // 上传到对象存储：排在 remux 之后，传的是浏览器原生可播的 MP4。
    // 上传校验通过后按设置删除本地文件（省磁盘）；未开启 S3 时整段跳过，零开销。
    // 大文件上传（分片 + 带宽）耗时以分钟计，所以限流到每轮 1~2 集。
    if (!$laneBusy('upload') && $now - $last['upload'] >= $iUp) {
        $spawn('upload', static function (): void {
            if (!S3::enabled() || Setting::get('s3_auto_upload', '1') !== '1') {
                return;
            }
            try {
                $up = new S3Uploader();
            } catch (\Throwable $e) {
                say('  ! 上传器初始化失败：' . $e->getMessage(), true);
                return;
            }

            $limit = max(1, (int) Setting::get('s3_upload_limit', 2));
            $pend  = S3Uploader::pending($limit);
            if (!$pend) {
                return;
            }

            $done = 0;
            $fail = 0;
            $bytes = 0;
            foreach ($pend as $r) {
                $res = $up->upload((int) $r['id']);
                if ($res['busy']) {
                    break; // 手动上传正在跑，下一轮再来
                }
                if ($res['ok']) {
                    $done++;
                    $bytes += $res['bytes'];
                } elseif ($res['reason'] !== 'waiting_remux' && $res['reason'] !== 'already_uploaded') {
                    $fail++;
                    if ($res['error']) {
                        say('  ! 上传 #' . $r['id'] . ' ' . $res['error'], true);
                    }
                }
            }
            if ($done || $fail) {
                say(sprintf(
                    '上传 完成 %d（%s）失败 %d',
                    $done,
                    $bytes > 0 ? round($bytes / 1048576, 1) . 'MB' : '0MB',
                    $fail
                ));
            }
        });
        $last['upload'] = time();
    }

    // remux：下载完就把 mkv 一次性转成 mp4（-c copy），播放时是原生直通。
    // 单集约 4 秒纯 I/O，单线程低优先级，积压也很快清空。
    if (!$laneBusy('remux') && $now - $last['remux'] >= $iRemux) {
        $spawn('remux', static function (): void {
            $pend = RemuxService::pending(3);
            if (!$pend) {
                return;
            }
            $done = 0;
            $fail = 0;
            foreach ($pend as $r) {
                $res = RemuxService::remux((int) $r['id']);
                if ($res['busy']) {
                    break;
                }
                if ($res['ok']) {
                    $done++;
                } else {
                    $fail++;
                    if ($res['error']) {
                        say('  ! remux #' . $r['id'] . ' ' . $res['error'], true);
                    }
                }
            }
            if ($done || $fail) {
                say(sprintf('remux 完成 %d 失败 %d', $done, $fail));
            }
        });
        $last['remux'] = time();
    }

    // 字幕预抽：下载完就抽好，用户点播放时是现成的，不必等。
    // 单集实测约 0.5 秒（只解封装、不解视频码），所以即使积压也很快清空。
    if (!$laneBusy('subs') && $now - $last['subs'] >= $iSubs) {
        $spawn('subs', static function (): void {
            // 先补探测：字幕轨数量得先由 ffprobe 读出来才知道有没有
            $unprobed = Database::all(
                'SELECT `id` FROM `episode`
                 WHERE `probe_at` IS NULL AND `file_path` <> \'\'
                 ORDER BY `id` DESC LIMIT 5'
            );
            foreach ($unprobed as $r) {
                MediaProbe::probeEpisode((int) $r['id']);
            }

            $pend = SubtitleService::pending(5);
            if (!$pend) {
                return;
            }

            $done = 0;
            $tracks = 0;
            $fail = 0;
            foreach ($pend as $r) {
                $res = SubtitleService::extract((int) $r['id']);
                if ($res['busy']) {
                    break; // 有别的抽取在跑，下一轮再来
                }
                if ($res['reason'] === 'extracted') {
                    $done++;
                    $tracks += count($res['tracks']);
                } elseif (!$res['ok'] && $res['reason'] !== 'no_subtitle_stream') {
                    $fail++;
                }
            }
            say(sprintf('字幕 抽取 %d 集 / %d 轨，失败 %d', $done, $tracks, $fail));
        });
        $last['subs'] = time();
    }

    if (!$laneBusy('sync') && $now - $last['sync'] >= $iSync) {
        $spawn('sync', static function (): void {
            $r = (new SyncService())->run();
            if ($r['episodes'] > 0 || $r['errors']) {
                say("同步 新入库 {$r['episodes']} 集（扫描 {$r['torrents']} 任务）");
                foreach ($r['errors'] as $e) {
                    say('  ! ' . $e, true);
                }
            }
        });
        $last['sync'] = time();
    }

    if (!$laneBusy('fetch') && $now - $last['fetch'] >= $iFetch) {
        $spawn('fetch', static function () use ($limit): void {
            $r = (new FetchService())->fetchAndDownload(null, $limit);
            $f = $r['fetch'];
            $a = $r['auto'];
            say(sprintf(
                '抓取 源%d 共%d 新增%d 过滤%d · 加种%d 跳过%d',
                $f['feeds'],
                $f['fetched'],
                $f['new'],
                $f['filtered'],
                $a['added'] ?? 0,
                $a['blocked'] ?? 0
            ));
        });
        $last['fetch'] = time();
    }

    sleep(3);
}

// 收到停止信号后不再派发新任务，等待在跑的子进程完成再退出，避免留下孤儿/僵尸进程
if ($children) {
    say('等待 ' . count($children) . ' 个子进程结束…');
    while ($children) {
        $reap();
        if ($children) {
            usleep(200000);
        }
    }
}

say('守护进程已退出');
exit(0);
