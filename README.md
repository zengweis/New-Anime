# NewAnimeSYS

自建番剧收集与播放系统。系统从 dmhy RSS 获取条目，按管理后台配置的规则匹配并交给 qBittorrent 下载；下载完成后同步剧集、处理媒体和字幕，并通过网页播放。对象存储（S3/R2）、用户、弹幕和管理后台也由本项目提供。
readme破ai写的，我比较懒，详细看我博客吧tsunako.fun

站点：<https://www.acgn.help>

## 功能概览

- RSS 源管理、标题解析、正则规则匹配和自动加种
- qBittorrent 下载同步、媒体探测、MP4 remux 和字幕抽取
- 浏览器播放（MP4 原生直通 / MKV 前端解封装回退）、播放进度、收藏、历史记录
- 弹幕发布、审核与导入（XML/JSON）
- 用户注册验证、邀请码、邮件队列和管理后台
- S3 兼容对象存储上传、远程播放、任务监控和本地文件清理
- 文本字幕抽取、位图字幕（PGS）渲图与 OCR
- 许愿墙（用户提需求，管理员标记解决）

## 技术栈

| 部分 | 技术 |
| --- | --- |
| 前端 | React 18、React Router 6、TypeScript、Vite 6、playsvideo（MKV 回退播放） |
| 后端 | PHP 8.5，无框架；自有 Controller / Service / Core 分层 |
| 数据库 | MySQL 8.0+（实测 8.0.46） |
| Web 服务 | nginx 1.24+、PHP-FPM |
| 下载 | qBittorrent Web API（实测 v4.6.3） |
| 媒体 | ffmpeg / ffprobe（实测 6.1.1） |
| 对象存储 | S3 兼容（Cloudflare R2 已验证） |
| 后台任务 | PHP 常驻进程，由 systemd 管理 |

后端不使用 Composer，`src/bootstrap.php` 内置 `spl_autoload_register` 完成 `App\*` 到 `src/*` 的映射。

PHP 必需扩展：`pdo_mysql`、`curl`、`mbstring`、`openssl`（SMTP over SSL 用）。

CLI 侧还依赖：`pcntl`、`posix`（daemon 的信号处理与优雅退出）。

按启用功能额外需要：`ffmpeg` / `ffprobe`（probe、remux、字幕抽取）；位图字幕 OCR 需要 `tesseract` 与 Python 虚拟环境（本项目实测 `venv-ocr` + `pgsrip`）。

## 目录结构

```text
backend/
  config/       本地配置模板与配置文件
  migrations/   全量 schema 和增量 SQL 迁移
  public/       index.php（API）、stream.php（视频流）、subtitle.php（字幕）
  src/
    Controller/ Anime · Me · Auth · AdminSetting · Danmaku · Health
    Controller/AdminController/  Overview · Anime · Wish · Rule · Feed · Item · Download · Storage · Episode
    Service/    RSS、匹配、下载、同步、媒体、字幕、S3 等业务逻辑
    Core/       数据库、路由、认证、设置、日志、HTTP、S3 等基础能力
    bootstrap.php  自动加载 + 配置装载（所有入口先 require 它）
  bin/          守护进程、迁移、抓取、诊断和维护命令
  storage/      logs/（按日分文件）、cache/
frontend-react/ React + TypeScript 前端源码（构建产物输出到 dist/）
frontend/dist/  nginx 实际站点根目录
/data/downloads/anime/   视频源文件与 remux/ 产物
/data/anime-subs/        字幕抽取产物（VTT / 图片字幕）
deploy/         nginx、systemd、依赖准备和前端部署脚本
watch-gateway/  一起看实时同步网关（Node.js + ws）
```

## 系统结构与数据流

```mermaid
flowchart LR
    RSS[dmhy RSS] --> Fetch[FetchService]
    Fetch --> Items[(MySQL: rss_item)]
    Items --> Match[MatchEngine / AutoDownloader]
    Match --> QB[qBittorrent]
    QB --> Sync[SyncService]
    Sync --> Episodes[(MySQL: anime / episode)]
    Episodes --> Media[ffprobe / remux / 字幕处理]
    Media --> Local[本地媒体文件]
    Media --> S3[S3 / R2 可选]
    Browser[浏览器 React SPA] --> Nginx[nginx]
    Nginx --> API[PHP API]
    API --> Episodes
    Nginx -->|X-Accel-Redirect| Local
    API --> S3
```

**播放请求不经过 PHP 传输字节**：`stream.php` 校验令牌后只返回 `X-Accel-Redirect` 头，由 nginx 零拷贝发文件并支持 `Range`；本地已清理而存在 `s3_key` 时，302 跳转到对象存储（`s3_url_mode` 决定公开直链还是限时签名链接）。

`backend/bin/daemon.php` 以独立计时器周期运行 8 类后台任务：RSS 抓取（`fetch_interval_min`，默认 30 分钟）、下载同步 120s、邮件 60s、字幕抽取 120s、remux 120s、S3 上传 120s、完成停种 60s、位图字幕 60s。间隔均可用 `--interval-*` 参数覆盖。

默认采用**并行调度**：主进程只做计时，每个任务 fork 出独立子进程执行（同一任务不会重叠；字幕抽取与位图字幕回收共用一条车道，避免同时写 `episode_subtitle`）。长任务（上传 / remux / OCR 起进程）不会再阻塞同步、抓取或停种。加 `--serial` 可切回单进程串行模式（排障用）；缺少 `pcntl` 扩展时自动退化为串行。前端 API 路由由 `backend/public/index.php` 注册；视频和字幕分别由 `stream.php`、`subtitle.php` 提供。

> 修改 `src/Service/` 或 `src/Core/` 下的代码后，必须 `systemctl restart anime-daemon`，否则常驻进程仍在跑旧代码。

## 本地开发

### 前端

```bash
cd frontend-react
npm ci        # 仓库内有 package-lock.json（lockfileVersion 3）
npm run dev
```

Vite 默认在 `http://localhost:5173` 启动，并将 `/api` 和 `/stream` 转发到 `http://127.0.0.1:8000`。本地运行时需要准备可处理这些路径的后端 Web 服务；项目提供的 nginx 配置示例见 `deploy/nginx-anime.conf`。**开发代理只配了 `/api` 和 `/stream`**，字幕路径（`/subtitle/*`）若要在本地调试，需自行加入 `vite.config.js` 的 `proxy` 或 Web 服务配置中。

注意 `package.json` 对 `mediabunny`（playsvideo 的依赖）使用了 `overrides` 指向固定 commit，安装时需能访问 GitHub；国内网络可改用镜像并保留 lock 文件。

构建静态文件：

```bash
npm run build
```

构建产物位于 `frontend-react/dist/`。生产环境中 nginx 实际指向的是 `/opt/anime-new/frontend/dist`，部署时需把产物复制过去（`deploy/build_frontend.sh` 已包含这一步）。`index.html` 被设为 `no-cache`，带内容 hash 的 `/assets/*` 才是长缓存，因此每次重建后旧页面不会白屏。

### 后端配置

在 `backend/` 目录执行：

```bash
cp config/config.example.php config/config.php
```

编辑 `config/config.php`，填写数据库连接和随机 `secret`。不要将真实配置或密钥提交到版本库。生产环境应关闭 `debug`。

`config.php` 的顶层键只有 5 个：`db`（host/port/name/user/pass/charset）、`secret`、`debug`、`timezone`、`cors`。**其余业务参数不在这里**，而是存在数据库 `setting` 表（键值对），由管理后台「设置」页维护，例如 `download_root`、`qb_url`、`min_resolution`、`hourly_add_limit`、`s3_*`、`smtp_*`、`subs_*`。

`secret` 变更会让所有已登录用户立即掉线（令牌签名密钥）。部署时建议 `chown www-data:www-data` 并将权限设为 `640`，因为 PHP-FPM 与 daemon 均以 `www-data` 运行。

## 数据库初始化与升级

首次建库：

```bash
cd backend
php bin/install.php
```

`install.php` 会自动执行 `CREATE DATABASE IF NOT EXISTS`，再导入 `migrations/schema.sql` 创建完整表结构（19 张表），最后逐表打印行数。连接的账号需要有建库与建表权限。已有数据库升级使用：

```bash
php bin/migrate.php --list
php bin/migrate.php
```

`schema.sql` 是全量建库文件，当前 `migrations/` 中的历史迁移改动已合并在内。新库建好后，先把这些历史迁移登记为基线，再创建管理员：

```bash
php bin/migrate.php --baseline=2026-09-12
php bin/migrate.php --baseline=2026-09-20
php bin/migrate.php --baseline=2026-09-21
php bin/migrate.php --baseline=2026-09-24
php bin/migrate.php --list      # 应显示 0 个待执行
php bin/init_admin.php <用户名> <邮箱> <密码>
```

`--baseline` 的参数是**文件名前缀**，用 `str_starts_with` 匹配，因此一个日期前缀会覆盖该日期下的全部迁移。当前共 17 个迁移文件，四个前缀正好覆盖：`2026-09-12`（8 个）、`2026-09-20`（2 个）、`2026-09-21`（6 个）、`2026-09-24`（1 个，danmaku）。

`--baseline` 只登记迁移状态，不会运行 SQL；未来新增迁移时，只对全量 schema 已经包含的历史迁移建立基线，新迁移照常用 `php bin/migrate.php` 执行。

## 数据模型与接口

数据表分六组，共 19 张：

| 分组 | 表 |
| --- | --- |
| 内容 | `anime` · `episode` · `episode_subtitle` |
| 采集 | `rss_feed` · `rss_item` · `match_rule` |
| 用户 | `user` · `email_token` · `invite_code` · `mail_queue` |
| 个人 | `user_favorite` · `user_history` · `play_view` |
| 互动 | `danmaku` · `wish` |
| 系统 | `setting` · `job_log` · `s3_task` · `schema_migration` |

`episode` 是流水线状态中枢，一条记录承载探测（`vcodec`/`acodec`/`pix_fmt`/`resolution`/`sub_tracks`）、remux（`remux_path`/`remux_err`）、字幕（`sub_extract_at`/`sub_extract_err`）与 S3（`s3_key`/`s3_status`/`s3_purged_at`/`s3_remote_only`/`s3_attempts`）四组字段，各后台任务只更新自己那一组。

`setting` 是 `k`/`v` 两列键值表（不是 `key`/`value`），由 `Core\Setting` 读写，`Setting::int()` / `Setting::bool()` 提供类型化取值。

API 分三段，由 `Core\Router` 的分组包裹权限：

| 权限 | 路由 |
| --- | --- |
| 公开 | `/api/health` · `/api/home` · `/api/animes` · `/api/animes/meta` · `/api/animes/{id}` · `/api/episodes/{id}` · `/api/episodes/{id}/subtitles` · `/api/episodes/{id}/danmaku` · `/api/search` · `/api/wishes` |
| 注册 / 登录 | `/api/auth/{config,register,login,verify-email,resend-verify,forgot-password,reset-password}` |
| user | `/api/auth/{me,change-password}` · `/api/me/*` · `POST /api/episodes/{id}/subtitles/extract` · `POST /api/episodes/{id}/danmaku` · `POST /api/wishes` |
| admin | `/api/admin/{overview,logs,animes,rules,feeds,items,torrents,sync,settings,s3/*,users,invites,mails,wishes,danmaku}` |

鉴权使用 HMAC-SHA256 无状态令牌（`body.sig` 两段式，7 天有效），请求头 `Authorization: Bearer` 或查询参数 `?token=` 双通道——后者是为了让 PotPlayer / VLC 等外部播放器能直接打开 `/stream/{id}`。每次校验都会回查数据库，所以封禁与角色变更即时生效。

## 部署

生产部署示例以单机 nginx + PHP-FPM + MySQL + qBittorrent + systemd 为主。nginx 配置在 `deploy/nginx-anime.conf` 和 `deploy/nginx-site.conf`，常驻进程单元在 `deploy/anime-daemon.service`。

两份 nginx 示例的分工：`nginx-anime.conf` 是 IP / 默认站点的纯 HTTP 版（`server_name _`），`nginx-site.conf` 是域名站点版。生产实际使用的 `anime-new` 站点由后者演进而来，额外包含：

- 80 端口只保留 `/.well-known/acme-challenge/`，其余请求 301 跳 HTTPS
- 443 端口 TLS + HTTP/2、HSTS 等安全头
- `/api/`、`/stream/`、`/subtitle/` 三组 FastCGI 入口与 `internal` 的 `/protected/` alias
- `index.html` 强制 `no-cache`，带 hash 的静态资源 `immutable` 7 天

`deploy/build_frontend.sh` 是面向现有服务器目录的发布脚本，使用 `/opt/anime-new/frontend-react`、`/opt/anime-new/frontend/dist` 和 `/opt/nodejs/bin` 等固定路径；在其他环境部署前应先调整路径（若 node 已在 `PATH` 中，把 `NODE_BIN` 指向其所在目录即可）。脚本每次都会跑 `npm install --include=dev`，因为「跳过安装」会导致 `package.json` 新增依赖永远装不上；构建完会重写 `dist/` 并把属主改为 `www-data`。

媒体下载目录和 S3 参数由管理后台设置（`setting` 表）及后端配置共同控制。媒体目录需同时可读于 nginx（发文件）和可写入于 `www-data`（daemon 下载/remux）。

## 常用命令

以下 PHP 命令均从 `backend/` 目录运行：

| 用途 | 命令 |
| --- | --- |
| 启动后台任务 | `php bin/daemon.php`（可加 `--interval-fetch=1800` 等覆盖间隔） |
| 手动抓取全部 RSS 源 | `php bin/fetch_rss.php` |
| 抓取指定源并限制加种数 | `php bin/fetch_rss.php <feed_id> <limit>` |
| 同步 qBittorrent 下载 | `php bin/sync_downloads.php` |
| 初始化默认订阅源 | `php bin/seed.php`（幂等，默认不开自动下载） |
| 检查管理员账号 | `php bin/check_admin.php <用户名> [密码]` |
| 创建 / 重置管理员 | `php bin/init_admin.php <用户名> <邮箱> <密码>` |
| 查看迁移状态 | `php bin/migrate.php --list` |
| 探测剧集编码信息 | `php bin/probe_episodes.php` |
| 修复历史 infohash | `php bin/repair_infohash.php`（Base32 → 40 位 hex） |
| 消费邮件队列 | `php bin/send_mail.php [数量]`（默认 30 封） |
| S3 自检与运维 | `php bin/s3_upload.php test\|check-public\|stat\|pending\|push\|purge\|ls\|retry` |
| 查看字幕抽取队列 | `php bin/extract_subs.php --list` |
| 位图字幕处理 | `php bin/ocr_subs.php`（形态由 `subs_bitmap_mode` 决定） |
| 导入弹幕 | `php bin/danmaku_import.php <episodeId> <file.xml\|json>` |
| 部署后全链路自检 | `php bin/smoke.php` |

生产环境通常由 systemd 托管 daemon；修改服务代码后需 `systemctl restart anime-daemon`。日志目录为 `backend/storage/logs/`，按类型和日期分文件（`daemon.log`、`fetch-YYYY-MM-DD.log`、`autodl-*.log`、`s3-*.log`、`danmaku-*.log`、`auth-*.log`）。

## 端到端验收

| 脚本 | 作用 | 隔离要求 |
| --- | --- | --- |
| `bin/smoke.php` | 部署后自检，把整条链路挨个看一下 | 可在生产只读跑 |
| `bin/e2e.php [baseUrl]` | 带鉴权的 HTTP 端到端：鉴权闸门 → 公开接口 → 管理接口 → 写操作闭环 → 跨权限拒绝 | 需测试库 |
| `bin/e2e_s3.php` | S3 逻辑验收，会修改测试配置 | **测试桶** |
| `bin/e2e_s3_live.php [baseUrl] [--size=MB]` | 用后台现有配置打真实对象存储，`--size=40` 可跨过 8MB 分片阈值 | **测试桶** |

`e2e.php` 的写操作自带清理，不会留脏数据；`e2e_s3` 系列会动真实配置与对象存储。请只在隔离的测试数据库、测试文件目录和测试桶中运行，并先阅读脚本开头的说明。

## 相关文档

- [架构说明](./ARCHITECTURE.md)：部署结构、业务流程、数据模型和设计决策。该文档停留在 v1（2026-09-14），尚未覆盖后续新增的 S3/R2 存储、弹幕、位图字幕与 OCR；具体功能以源码和迁移文件为准。
- [前端构建脚本](./deploy/build_frontend.sh)
- [nginx 配置示例](./deploy/nginx-anime.conf)
- [数据库全量结构](./backend/migrations/schema.sql)

## 已知限制

- **单机架构**：无冗余，主机故障即全站不可用；视频与 Web 同机，带宽受单机限制。
- **播放依赖客户端 HEVC 硬解**：主通路是原生 `<video>` 播 MP4（HEVC Main10 依赖 Chrome 硬件解码）；Firefox / Chromium 无 HEVC 时回退到 playsvideo 前端解封装，体验较差。
- **磁盘水位无自动清理**：本地文件由 S3 上传后清理，但字幕产物（尤其图片字幕）与 remux 中间文件仍会累积，目前只有总览页告警。
- **邮件依赖第三方 SMTP**：需维护发信地址与授权码。
- **文件属主影响清理**：若媒体文件由 root 创建，`www-data` 的 daemon 无法 `unlink`，会导致本地文件残留而任务记录已标记完成。
