<?php
declare(strict_types=1);

namespace App\Controller\AdminController;

use App\Core\Request;
use App\Core\Response;
use App\Core\Setting;
use App\Service\FetchService;
use App\Service\Qbittorrent;
use App\Service\SyncService;

/**
 * 后台下载器与同步控制。
 */
final class DownloadController
{
    /** GET /api/admin/torrents */
    public function torrents(): void
    {
        try {
            $qb   = new Qbittorrent();
            $list = $qb->torrents((string) Setting::get('qb_category', 'anime'));
            $info = $qb->transfer();
            $ver  = $qb->version();
        } catch (\Throwable $e) {
            Response::fail('无法连接 qBittorrent：' . $e->getMessage());
        }

        $out = [];
        foreach ($list as $t) {
            $out[] = [
                'hash'       => (string) ($t['hash'] ?? ''),
                'name'       => (string) ($t['name'] ?? ''),
                'size'       => (int) ($t['size'] ?? 0),
                'progress'   => round((float) ($t['progress'] ?? 0) * 100, 1),
                'state'      => (string) ($t['state'] ?? ''),
                'state_cn'   => Qbittorrent::stateLabel((string) ($t['state'] ?? '')),
                'done'       => Qbittorrent::isFinished($t),
                'dlspeed'    => (int) ($t['dlspeed'] ?? 0),
                'upspeed'    => (int) ($t['upspeed'] ?? 0),
                'eta'        => (int) ($t['eta'] ?? 0),
                'save_path'  => (string) ($t['save_path'] ?? ''),
                'added_on'   => (int) ($t['added_on'] ?? 0),
                'num_seeds'  => (int) ($t['num_seeds'] ?? 0),
            ];
        }
        usort($out, static fn($a, $b) => $b['added_on'] <=> $a['added_on']);

        Response::ok([
            'list'     => $out,
            'version'  => $ver,
            'transfer' => $info,
            'paused'   => false,
        ]);
    }

    /** POST /api/admin/torrents/action */
    public function torrentAction(): void
    {
        $action = Request::str('action');
        $hashes = Request::input('hashes', []);
        if (!is_array($hashes) || !$hashes) {
            Response::fail('请选择任务');
        }
        $hashes = array_slice(array_map('strval', $hashes), 0, 200);

        $qb = new Qbittorrent();
        $ok = match ($action) {
            'pause'  => $qb->pause($hashes),
            'resume' => $qb->resume($hashes),
            'delete' => $qb->delete($hashes, Request::bool('delete_files')),
            default  => false,
        };

        $ok ? Response::ok(null, '操作成功') : Response::fail('操作失败，请检查 qBittorrent');
    }

    /** POST /api/admin/torrents/pause-finished —— 把已完成任务全部暂停（省上行流量） */
    public function pauseFinished(): void
    {
        try {
            $r = SyncService::pauseFinished();
        } catch (\Throwable $e) {
            Response::fail('暂停失败：' . $e->getMessage());
        }

        if ($r['paused'] === 0 && $r['failed'] === 0) {
            Response::ok($r, '没有正在做种的已完成任务（已暂停 ' . $r['skipped'] . ' 个）');
        }
        if ($r['failed'] > 0) {
            Response::fail(sprintf('暂停失败 %d 个，请检查 qBittorrent', $r['failed']));
        }
        Response::ok($r, sprintf('已暂停 %d 个任务的做种', $r['paused']));
    }

    /** POST /api/admin/sync —— 手动触发下载完成同步 */
    public function sync(): void
    {
        $t0 = microtime(true);
        $r  = (new SyncService())->run();
        FetchService::logJob('sync_manual', empty($r['errors']), (int) $r['episodes'], '手动同步', (int) ((microtime(true) - $t0) * 1000));

        Response::ok($r, sprintf(
            '扫描 %d 个任务，新增 %d 集',
            $r['torrents'],
            $r['episodes']
        ));
    }

    /** POST /api/admin/sync/refresh —— 重算番剧集数 */
    public function refreshAll(): void
    {
        $n = (new SyncService())->refreshAll();
        Response::ok(['count' => $n], "已重算 {$n} 部番剧");
    }
}
