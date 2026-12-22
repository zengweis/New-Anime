/**
 * 后台：设置。
 *
 * 8 个分页，配置项都是「整表回传」，所以内部统一用一个 `Record<string,string>` 承载，
 * 布尔项只是把它折成 '0'/'1'。密码类字段回传掩码 `__SAVED__` 时后端跳过，不会覆盖。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { adminApi } from '../../api/endpoints'
import type { MailItem } from '../../api/endpoints'
import {
  Alert,
  Button,
  Field,
  Loading,
  PageHead,
  SwitchRow,
  Tag,
} from '../../components/ui'
import type { TagKind } from '../../components/ui'
import { formatSize, formatTime } from '../../lib/format'
import { useToast } from '../../store/toast'

const MASK = '__SAVED__'

const TABS = [
  { k: 'site', cn: '站点' },
  { k: 'register', cn: '注册' },
  { k: 'qb', cn: 'qBittorrent' },
  { k: 'download', cn: '下载策略' },
  { k: 'subs', cn: '字幕' },
  { k: 's3', cn: '对象存储' },
  { k: 'smtp', cn: '邮件 SMTP' },
  { k: 'mails', cn: '邮件队列' },
] as const

type TabKey = (typeof TABS)[number]['k']

const SUP_KEEP_CN: Record<string, string> = {
  primary: '只保留要处理的那一轨（约 17MB/集，磁盘可预期）',
  all: '保留全部语言轨（约 85MB/集，保住所有变体）',
  none: '处理完不留（最省磁盘，但无法重新处理）',
}

const URL_MODE_CN: Record<string, string> = {
  public: '公开直链（桶需允许公开读）',
  presigned: '预签名直链（桶可保持私有）',
}

const MAIL_KIND: Record<number, [string, TagKind]> = {
  0: ['待发送', 'warn'],
  1: ['已发送', 'ok'],
  2: ['失败', 'danger'],
}

export default function Settings() {
  const { toast, toastErr } = useToast()

  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [tab, setTab] = useState<TabKey>('site')
  const [settings, setSettings] = useState<Record<string, string>>({})

  // 邮件队列
  const [mails, setMails] = useState<MailItem[]>([])
  const [mailStat, setMailStat] = useState({ todo: 0, failed: 0 })
  const [mailLoading, setMailLoading] = useState(false)

  // SMTP 测试
  const [testTo, setTestTo] = useState('')
  const [testing, setTesting] = useState(false)
  const [testTrace, setTestTrace] = useState('')

  // S3
  const [s3Stats, setS3Stats] = useState<Record<string, number | string | null> | null>(null)
  const [s3Testing, setS3Testing] = useState(false)
  const [s3TestResult, setS3TestResult] = useState<{
    ok: boolean
    msg: string
    detail?: unknown
    base?: string
  } | null>(null)
  const [s3Busy, setS3Busy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const d = await adminApi.settings()
      setSettings(d.settings || {})
    } catch (e) {
      toastErr(e)
    }
    setLoading(false)
  }, [toastErr])

  useEffect(() => {
    void load()
  }, [load])

  const isOn = useCallback(
    (k: string) => {
      const v = settings[k]
      return v === '1' || v === 'true'
    },
    [settings]
  )

  function setValue(key: string, value: string) {
    setSettings((prev) => ({ ...prev, [key]: value }))
  }

  function toggle(key: string) {
    setValue(key, isOn(key) ? '0' : '1')
  }

  async function save() {
    setSaving(true)
    try {
      const d = await adminApi.saveSettings(settings)
      toast(`已保存 ${d?.saved?.length ?? 0} 项`)
      await load()
    } catch (e) {
      toastErr(e)
    }
    setSaving(false)
  }

  const loadS3Stats = useCallback(async () => {
    try {
      setS3Stats(await adminApi.s3Stats())
    } catch {
      setS3Stats(null)
    }
  }, [])

  async function testS3() {
    setS3Testing(true)
    setS3TestResult(null)
    try {
      const d = await adminApi.s3Test(true)
      setS3TestResult({ ok: true, msg: d?.msg || '连接正常', detail: d?.detail, base: d?.public_base })
      toast('连接测试通过')
    } catch (e) {
      setS3TestResult({
        ok: false,
        msg: e instanceof Error ? e.message : '连接失败',
      })
      toastErr(e)
    }
    setS3Testing(false)
  }

  async function pushS3Batch() {
    setS3Busy(true)
    try {
      const d = await adminApi.s3UploadBatch(Number(settings.s3_upload_limit) || 2)
      toast(d?.msg || '已处理')
      await loadS3Stats()
    } catch (e) {
      toastErr(e)
    }
    setS3Busy(false)
  }

  async function sendTest() {
    setTesting(true)
    setTestTrace('')
    try {
      const d = await adminApi.smtpTest(testTo.trim())
      setTestTrace((d?.trace || []).join('\n') || '发送成功')
      toast('测试邮件已发出')
    } catch (e) {
      setTestTrace(e instanceof Error ? e.message : '发送失败')
      toastErr(e)
    }
    setTesting(false)
  }

  const loadMails = useCallback(async () => {
    setMailLoading(true)
    try {
      const d = await adminApi.mails()
      setMails(d.list || [])
      setMailStat({ todo: d.todo || 0, failed: d.failed || 0 })
    } catch (e) {
      toastErr(e)
    }
    setMailLoading(false)
  }, [toastErr])

  async function retryMails() {
    try {
      const d = await adminApi.retryMails()
      toast(d?.msg || '已重置')
      await loadMails()
    } catch (e) {
      toastErr(e)
    }
  }

  function switchTab(k: TabKey) {
    setTab(k)
    if (k === 'mails') void loadMails()
    if (k === 's3') void loadS3Stats()
  }

  const mailKind = useMemo(() => MAIL_KIND, [])

  return (
    <div>
      <PageHead
        title="设置"
        desc="站点信息、注册开关、下载器连接、下载策略与发信配置。"
        right={
          tab !== 'mails' ? (
            <Button
              variant="primary"
              size="sm"
              disabled={saving || loading}
              onClick={() => void save()}
            >
              {saving ? '保存中…' : '保存设置'}
            </Button>
          ) : null
        }
      />

      <div className="seg mb-14">
        {TABS.map((t) => (
          <button
            key={t.k}
            className={`seg-item${tab === t.k ? ' on' : ''}`}
            onClick={() => switchTab(t.k)}
          >
            {t.cn}
          </button>
        ))}
      </div>

      {loading ? (
        <Loading />
      ) : (
        <>
          {/* ============ 站点 ============ */}
          {tab === 'site' && (
            <div className="card">
              <div className="stack">
                <div className="form-grid">
                  <Field label="站点名称" hint="显示在顶栏与页面标题">
                    <input
                      className="input"
                      placeholder="小橘动漫站"
                      value={settings.site_name || ''}
                      onChange={(e) => setValue('site_name', e.target.value)}
                    />
                  </Field>
                  <Field label="站点地址" hint="用于邮件里的验证链接，务必填外部可访问的地址">
                    <input
                      className="input input-mono"
                      placeholder="https://acgn.help"
                      value={settings.site_url || ''}
                      onChange={(e) => setValue('site_url', e.target.value)}
                    />
                  </Field>
                </div>

                <div className="divider" />

                {/* ---------- 全站背景图 ---------- */}
                <Field
                  label="全站背景图"
                  hint="填图片直链后全站生效；留空则使用默认浅色背景"
                >
                  <input
                    className="input input-mono"
                    placeholder="https://example.com/bg.jpg"
                    value={settings.site_bg_url || ''}
                    onChange={(e) => setValue('site_bg_url', e.target.value)}
                  />
                </Field>

                <Field
                  label="背景遮罩浓度"
                  hint="数值越大背景越淡、文字越清楚（0.3 ~ 1，建议 0.8 以上）"
                >
                  <div className="row-gap">
                    <input
                      className="input"
                      type="number"
                      min={0.3}
                      max={1}
                      step={0.02}
                      style={{ width: 110 }}
                      value={settings.site_bg_opacity || '0.82'}
                      onChange={(e) => setValue('site_bg_opacity', e.target.value)}
                    />
                    <input
                      type="range"
                      min={0.3}
                      max={1}
                      step={0.02}
                      style={{ flex: 1, maxWidth: 260 }}
                      value={Number(settings.site_bg_opacity) || 0.82}
                      onChange={(e) => setValue('site_bg_opacity', e.target.value)}
                    />
                  </div>
                </Field>

                {/* 实时预览：让管理员在保存前就能判断文字是否还看得清 */}
                {settings.site_bg_url ? (
                  <div className="field">
                    <label className="label">预览</label>
                    <div className="bg-preview">
                      <img
                        src={settings.site_bg_url}
                        alt=""
                        onError={(e) => {
                          ;(e.currentTarget as HTMLImageElement).style.display = 'none'
                        }}
                      />
                      <div
                        className="bg-preview-mask"
                        style={{ background: `rgba(246, 248, 251, ${Number(settings.site_bg_opacity) || 0.82})` }}
                      />
                      <div className="bg-preview-text">
                        <div className="bold">预览效果</div>
                        <div className="small muted">
                          正文会叠在这层遮罩之上。如果看不清文字，调高遮罩浓度。
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="tiny muted-3">填了图片地址后，这里会出现实时预览。</div>
                )}

                <div className="alert alert-brand">
                  背景图建议用 <b>1920×1080 以上</b>、色彩不过分杂乱的图（风景、纯色渐变都行）。
                  图片是外部直链，必须允许跨站引用，且建议开启 CDN 缓存，否则每次访问都要下载原图。
                </div>
              </div>
            </div>
          )}

          {/* ============ 注册 ============ */}
          {tab === 'register' && (
            <div className="card">
              <div className="stack">
                <SwitchRow
                  title="开放注册"
                  desc="关闭后注册页不可用，只能由管理员开号或邀请码注册"
                  checked={isOn('register_enabled')}
                  onChange={() => toggle('register_enabled')}
                />
                <div className="divider" />
                <SwitchRow
                  title="需要邀请码"
                  desc="开启后注册必须填写有效邀请码"
                  checked={isOn('register_invite')}
                  onChange={() => toggle('register_invite')}
                />
                <div className="divider" />
                <SwitchRow
                  title="验证邮箱"
                  desc="开启后注册会先进入「待验证邮箱」状态，点邮件链接才能登录"
                  checked={isOn('register_verify_email')}
                  onChange={() => toggle('register_verify_email')}
                />
                <div className="divider" />
                <SwitchRow
                  title="人工审核"
                  desc="开启后注册进入「待审核」，由管理员放行"
                  checked={isOn('register_need_approve')}
                  onChange={() => toggle('register_need_approve')}
                />
                <div className="divider" />
                <div className="field" style={{ maxWidth: 280 }}>
                  <label className="label">新用户默认角色</label>
                  <select
                    className="select"
                    value={settings.register_default_role || 'user'}
                    onChange={(e) => setValue('register_default_role', e.target.value)}
                  >
                    <option value="user">普通用户</option>
                    <option value="admin">管理员</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* ============ qBittorrent ============ */}
          {tab === 'qb' && (
            <div className="card">
              <div className="stack">
                <div className="form-grid">
                  <Field label="WebUI 地址">
                    <input
                      className="input input-mono"
                      placeholder="http://127.0.0.1:8080"
                      value={settings.qb_url || ''}
                      onChange={(e) => setValue('qb_url', e.target.value)}
                    />
                  </Field>
                  <Field label="用户名">
                    <input
                      className="input"
                      placeholder="admin"
                      value={settings.qb_user || ''}
                      onChange={(e) => setValue('qb_user', e.target.value)}
                    />
                  </Field>
                  <Field
                    label="密码"
                    hint="显示 __SAVED__ 表示已保存，留空即保持不变"
                  >
                    <input
                      className="input"
                      type="password"
                      placeholder={
                        settings.qb_pass === MASK ? '已保存（留空不修改）' : 'WebUI 密码'
                      }
                      value={settings.qb_pass || ''}
                      onChange={(e) => setValue('qb_pass', e.target.value)}
                    />
                  </Field>
                  <Field label="分类">
                    <input
                      className="input"
                      placeholder="anime"
                      value={settings.qb_category || ''}
                      onChange={(e) => setValue('qb_category', e.target.value)}
                    />
                  </Field>
                </div>

                <Field
                  label="下载保存根目录"
                  hint="同步导入时会从该目录下按种子名找视频文件"
                >
                  <input
                    className="input input-mono"
                    placeholder="/data/downloads/anime"
                    value={settings.download_root || ''}
                    onChange={(e) => setValue('download_root', e.target.value)}
                  />
                </Field>

                <div className="divider" />

                <SwitchRow
                  title="下载完成后暂停做种"
                  desc="已完成的任务会自动暂停，不再持续上传，省服务器上行流量。常驻进程每 60 秒检查一次（qBittorrent 没有「下载完成」事件回调，只能轮询），所以最多会多传一分钟。暂停不影响入库：已完成状态与文件读取都照常。"
                  checked={isOn('qb_pause_after_done')}
                  onChange={() => toggle('qb_pause_after_done')}
                />

                <Alert kind="brand">
                  qBittorrent 的 WebUI 需开启并允许本机访问；密码改动后请点右上角「保存设置」。
                  这些设置会被常驻进程每轮重新读取，<b>保存即生效，无需重启</b>。
                </Alert>
              </div>
            </div>
          )}

          {/* ============ 下载策略 ============ */}
          {tab === 'download' && (
            <div className="card">
              <div className="stack">
                <SwitchRow
                  title="同一片源去重"
                  desc="相同 infohash 的片源只下载一次；不同片源的同集视频会保留为可切换版本"
                  checked={isOn('dedupe_by_ep')}
                  onChange={() => toggle('dedupe_by_ep')}
                />
                <div className="divider" />
                <SwitchRow
                  title="定时自动抓取"
                  desc="常驻进程按间隔自动抓 RSS 并按规则加种"
                  checked={isOn('auto_fetch')}
                  onChange={() => toggle('auto_fetch')}
                />

                <Field
                  label="抓取间隔（分钟）"
                  hint="每隔多少分钟抓一次 RSS（默认 30）。保存即生效：常驻进程每轮重新读取该值，改完下一次循环就会按新间隔走，不用重启（日志里会打印「抓取间隔已动态调整」）"
                >
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={1440}
                    style={{ maxWidth: 320 }}
                    value={settings.fetch_interval_min || ''}
                    onChange={(e) => setValue('fetch_interval_min', e.target.value)}
                  />
                </Field>

                <div className="divider" />

                <div className="form-grid">
                  <Field label="全局最低画质" hint="低于该画质的种子会被丢弃">
                    <select
                      className="select"
                      value={settings.min_resolution || ''}
                      onChange={(e) => setValue('min_resolution', e.target.value)}
                    >
                      <option value="2160">2160P</option>
                      <option value="1080">1080P</option>
                      <option value="720">720P</option>
                      <option value="">不限</option>
                    </select>
                  </Field>
                  <Field label="每小时加种上限" hint="防止规则过宽时瞬间灌爆下载器">
                    <input
                      className="input"
                      type="number"
                      min={1}
                      max={500}
                      value={settings.hourly_add_limit || ''}
                      onChange={(e) => setValue('hourly_add_limit', e.target.value)}
                    />
                  </Field>
                  <Field label="视频扩展名" hint="逗号分隔，同步导入时用于识别正片文件">
                    <input
                      className="input input-mono"
                      placeholder="mp4,mkv,webm,avi,ts,m2ts"
                      value={settings.video_ext || ''}
                      onChange={(e) => setValue('video_ext', e.target.value)}
                    />
                  </Field>
                </div>
              </div>
            </div>
          )}

          {/* ============ 字幕 ============ */}
          {tab === 'subs' && (
            <div className="card">
              <div className="stack">
                <Field
                  label="位图字幕（PGS）怎么处理"
                  hint={
                    <>
                      有些片源（BD / WebRip 的 PGS 字幕）的内嵌字幕是<b>图片</b>而不是文字，
                      WebVTT 表达不了。<b>渲染成图片</b>是按它自带的时机、位置、调色板把原画渲成透明
                      PNG 叠在视频上 —— 100% 保真、样式特效全在，一轨约 1~2 分钟；
                      <b>OCR 成文本</b>可选中可搜索，但一轨十几分钟，且片头曲、特效字幕、画面标牌
                      会有错字。全程后台进行，不影响下载 / 上传。
                    </>
                  }
                >
                  <select
                    className="select"
                    style={{ maxWidth: 560 }}
                    value={settings.subs_bitmap_mode || 'image'}
                    onChange={(e) => setValue('subs_bitmap_mode', e.target.value)}
                  >
                    <option value="image">渲染成图片叠加在画面上（推荐）</option>
                    <option value="ocr">OCR 成文本字幕</option>
                    <option value="both">两者都做</option>
                    <option value="off">只保存 .sup，不转换</option>
                  </select>
                </Field>

                <div className="divider" />

                <Field
                  label="位图字幕原文件（.sup）保留策略"
                  hint="位图字幕抽不出文本，而「上传后删除本地」会把源文件删掉 —— .sup 是它唯一的原始副本。全部保留可以留住繁体/日文等其它轨，但更占磁盘。"
                >
                  <select
                    className="select"
                    style={{ maxWidth: 560 }}
                    value={settings.subs_sup_keep || 'primary'}
                    onChange={(e) => setValue('subs_sup_keep', e.target.value)}
                  >
                    {Object.entries(SUP_KEEP_CN).map(([k, cn]) => (
                      <option key={k} value={k}>
                        {cn}
                      </option>
                    ))}
                  </select>
                </Field>

                <div className="divider" />

                <div className="form-grid">
                  <Field label="图片格式" hint="字幕是带透明通道的纯色块，WebP 有损压缩肉眼无差">
                    <select
                      className="select"
                      value={settings.subs_img_format || 'webp'}
                      onChange={(e) => setValue('subs_img_format', e.target.value)}
                    >
                      <option value="webp">WebP（约 11MB/集）</option>
                      <option value="png">PNG（无损，约 35MB/集）</option>
                    </select>
                  </Field>
                  <Field label="WebP 质量" hint="90 肉眼无差；调低省磁盘，调高几乎无收益">
                    <input
                      className="input"
                      type="number"
                      min={50}
                      max={100}
                      value={settings.subs_img_quality || ''}
                      onChange={(e) => setValue('subs_img_quality', e.target.value)}
                    />
                  </Field>
                  <Field
                    label="相邻屏合并阈值"
                    hint="淡入 / 逐字动画会产生大量几乎相同的屏，差异低于该比例就并入上一屏。调大更省空间，调小更贴近原动画节奏"
                  >
                    <input
                      className="input"
                      inputMode="decimal"
                      value={settings.subs_img_threshold || ''}
                      onChange={(e) => setValue('subs_img_threshold', e.target.value)}
                    />
                  </Field>
                  <Field label="渲染用的 Python" hint="需含 pgsrip / cv2 / numpy">
                    <input
                      className="input input-mono"
                      placeholder="留空用 OCR 那个 venv"
                      value={settings.subs_py_bin || ''}
                      onChange={(e) => setValue('subs_py_bin', e.target.value)}
                    />
                  </Field>
                  <Field label="pgsrip 路径（OCR 程序）" hint="装在独立 venv 里，不污染主程序依赖">
                    <input
                      className="input input-mono"
                      placeholder="/opt/anime-new/venv-ocr/bin/pgsrip"
                      value={settings.subs_ocr_bin || ''}
                      onChange={(e) => setValue('subs_ocr_bin', e.target.value)}
                    />
                  </Field>
                  <Field label="tesseract 语言包目录" hint="需要 chi_sim / chi_tra（简体、繁体）">
                    <input
                      className="input input-mono"
                      placeholder="留空自动探测"
                      value={settings.subs_tessdata || ''}
                      onChange={(e) => setValue('subs_tessdata', e.target.value)}
                    />
                  </Field>
                  <Field label="ffmpeg 路径" hint="remux 与字幕抽取都靠它">
                    <input
                      className="input input-mono"
                      placeholder="留空用 PATH 里的 ffmpeg"
                      value={settings.ffmpeg_path || ''}
                      onChange={(e) => setValue('ffmpeg_path', e.target.value)}
                    />
                  </Field>
                </div>

                <Alert kind="warn">
                  两种产物的取舍：<b>图片叠加</b>保真但不可选中、不可搜索；
                  <b>OCR 文本</b>可选中可搜索，但正文对白质量良好、片头曲与特效字幕会有错字——
                  那些本身就是图形排版，OCR 无法还原。两者都开时播放页的字幕菜单里会同时出现。
                </Alert>

                <Alert kind="brand">
                  环境自检：<code>php bin/ocr_subs.php env</code>（两条路一起查）；
                  查看进度：<code>php bin/ocr_subs.php status</code>；
                  手工重渲某集：<code>php bin/ocr_subs.php render &lt;episodeId&gt;</code>
                </Alert>
              </div>
            </div>
          )}

          {/* ============ 对象存储 ============ */}
          {tab === 's3' && (
            <div className="card">
              <div className="stack">
                <SwitchRow
                  title="启用对象存储"
                  desc="开启后，下载完成（并 remux 好）的剧集会按下方策略上传到 S3 / R2"
                  checked={isOn('s3_enabled')}
                  onChange={() => toggle('s3_enabled')}
                />
                <div className="divider" />

                <div className="form-grid">
                  <Field
                    label="Endpoint"
                    hint={
                      <>
                        只填到主机名即可。<b>桶名请填下面的 Bucket 字段</b>；若末尾多带了
                        <code>/桶名</code>，系统会自动忽略并提示（不影响使用）
                      </>
                    }
                  >
                    <input
                      className="input input-mono"
                      placeholder="https://<account>.r2.cloudflarestorage.com"
                      value={settings.s3_endpoint || ''}
                      onChange={(e) => setValue('s3_endpoint', e.target.value)}
                    />
                  </Field>
                  <Field label="Region" hint="R2 固定填 auto">
                    <input
                      className="input input-mono"
                      placeholder="auto"
                      value={settings.s3_region || ''}
                      onChange={(e) => setValue('s3_region', e.target.value)}
                    />
                  </Field>
                  <Field label="Bucket">
                    <input
                      className="input input-mono"
                      placeholder="anime"
                      value={settings.s3_bucket || ''}
                      onChange={(e) => setValue('s3_bucket', e.target.value)}
                    />
                  </Field>
                  <Field label="对象键前缀" hint="文件会存到 {前缀}/{番剧ID}/{集数}-{文件名}">
                    <input
                      className="input input-mono"
                      placeholder="anime"
                      value={settings.s3_prefix || ''}
                      onChange={(e) => setValue('s3_prefix', e.target.value)}
                    />
                  </Field>
                  <Field label="Access Key ID">
                    <input
                      className="input input-mono"
                      placeholder="R2 API 令牌的 Access Key ID"
                      value={settings.s3_access_key || ''}
                      onChange={(e) => setValue('s3_access_key', e.target.value)}
                    />
                  </Field>
                  <Field
                    label="Secret Access Key"
                    hint="显示 __SAVED__ 表示已保存，留空即保持不变"
                  >
                    <input
                      className="input input-mono"
                      type="password"
                      placeholder={
                        settings.s3_secret_key === MASK
                          ? '已保存（留空不修改）'
                          : 'R2 API 令牌的 Secret'
                      }
                      value={settings.s3_secret_key || ''}
                      onChange={(e) => setValue('s3_secret_key', e.target.value)}
                    />
                  </Field>
                </div>

                <div className="divider" />

                <div className="form-grid">
                  <Field
                    label="公开访问基址"
                    hint="用于生成播放直链；R2 需在桶设置里开启 r2.dev 或绑定自定义域"
                  >
                    <input
                      className="input input-mono"
                      placeholder="https://pub-xxxx.r2.dev 或 https://cdn.example.com"
                      value={settings.s3_public_base || ''}
                      onChange={(e) => setValue('s3_public_base', e.target.value)}
                    />
                  </Field>
                  <Field
                    label="取址模式"
                    hint="下载（dl=1）场景始终走预签名，以便带上 attachment 语义"
                  >
                    <select
                      className="select"
                      value={settings.s3_url_mode || 'public'}
                      onChange={(e) => setValue('s3_url_mode', e.target.value)}
                    >
                      {Object.entries(URL_MODE_CN).map(([k, cn]) => (
                        <option key={k} value={k}>
                          {cn}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="每次上传并发" hint="常驻进程每轮最多上传几集，默认 2">
                    <input
                      className="input"
                      type="number"
                      min={1}
                      max={20}
                      value={settings.s3_upload_limit || ''}
                      onChange={(e) => setValue('s3_upload_limit', e.target.value)}
                    />
                  </Field>
                </div>

                <div className="divider" />

                <SwitchRow
                  title="自动上传"
                  desc="从 qBittorrent 同步入库后自动排队上传，无需人工点"
                  checked={isOn('s3_auto_upload')}
                  onChange={() => toggle('s3_auto_upload')}
                />
                <div className="divider" />
                <SwitchRow
                  title="上传后删除本地文件"
                  desc="远端大小校验通过后才删除，之后播放由对象存储直链提供。关闭则本地留副本，不省磁盘。"
                  checked={isOn('s3_delete_local')}
                  onChange={() => toggle('s3_delete_local')}
                />
                <div className="divider" />
                <SwitchRow
                  title="等 remux 完成再上传"
                  desc="开着传的是浏览器原生可播的 MP4；关闭会把原始 MKV 也传上去（HEVC 之外在 Chrome 里不能直接播）"
                  checked={isOn('s3_require_remux')}
                  onChange={() => toggle('s3_require_remux')}
                />

                <div className="divider" />

                <Field label="连接测试" hint="先点右上角「保存设置」再测试，否则用的是旧配置">
                  <div className="row-gap">
                    <Button disabled={s3Testing} onClick={() => void testS3()}>
                      {s3Testing ? '测试中…' : '测试读 + 写'}
                    </Button>
                    <Button variant="ghost" disabled={s3Busy} onClick={() => void pushS3Batch()}>
                      {s3Busy ? '处理中…' : '立即上传待传队列'}
                    </Button>
                  </div>
                </Field>

                {s3TestResult && (
                  <Alert kind={s3TestResult.ok ? 'brand' : 'warn'}>
                    <div className="bold">{s3TestResult.ok ? '连接成功' : '连接失败'}</div>
                    <div className="small">{s3TestResult.msg}</div>
                    {s3TestResult.base && (
                      <div className="tiny muted-3 mt-8">公开基址：{s3TestResult.base}</div>
                    )}
                    {s3TestResult.detail ? (
                      <div className="code-block mt-8">
                        {JSON.stringify(s3TestResult.detail, null, 2)}
                      </div>
                    ) : null}
                  </Alert>
                )}

                {s3Stats && (
                  <>
                    <div className="divider" />
                    <div className="small muted mb-8">用量概况</div>
                    <div className="row-gap" style={{ flexWrap: 'wrap' }}>
                      <Tag kind="ok">已上传 {s3Stats.uploaded}</Tag>
                      <Tag kind="mute">已省本地 {s3Stats.purged}</Tag>
                      <Tag kind="brand">仅远程 {s3Stats.remote_only}</Tag>
                      <Tag kind="warn">待上传 {s3Stats.queued}</Tag>
                      {!!s3Stats.failed && <Tag kind="danger">失败 {s3Stats.failed}</Tag>}
                      <Tag kind="mute">
                        远端占用 {formatSize(Number(s3Stats.remote_bytes) || 0)}
                      </Tag>
                      {s3Stats.disk_free !== null && s3Stats.disk_free !== undefined && (
                        <Tag kind="mute">
                          本地剩余 {formatSize(Number(s3Stats.disk_free))}
                        </Tag>
                      )}
                    </div>
                    {s3Stats.config_hint ? (
                      <div className="tiny mt-8" style={{ color: 'var(--warn)' }}>
                        {String(s3Stats.config_hint)}
                      </div>
                    ) : null}
                  </>
                )}

                <Alert kind="warn">
                  Cloudflare R2 需要三步：① 建桶；② 「Manage R2 API Tokens」建一个
                  <b>Object Read &amp; Write</b> 令牌，把 Access Key ID / Secret 填到上面；
                  ③ 桶设置里开启 r2.dev 子域或绑定自定义域，填到「公开访问基址」。
                  公开直链模式下任何拿到链接的人都能访问视频，介意的话把取址模式改成预签名。
                </Alert>
              </div>
            </div>
          )}

          {/* ============ SMTP ============ */}
          {tab === 'smtp' && (
            <div className="card">
              <div className="stack">
                <div className="form-grid">
                  <Field label="SMTP 主机">
                    <input
                      className="input input-mono"
                      placeholder="smtp.qq.com"
                      value={settings.smtp_host || ''}
                      onChange={(e) => setValue('smtp_host', e.target.value)}
                    />
                  </Field>
                  <Field label="端口">
                    <input
                      className="input"
                      type="number"
                      placeholder="465"
                      value={settings.smtp_port || ''}
                      onChange={(e) => setValue('smtp_port', e.target.value)}
                    />
                  </Field>
                  <Field label="加密方式">
                    <select
                      className="select"
                      value={settings.smtp_secure || 'ssl'}
                      onChange={(e) => setValue('smtp_secure', e.target.value)}
                    >
                      <option value="ssl">SSL（465）</option>
                      <option value="tls">STARTTLS（587）</option>
                      <option value="none">不加密（25）</option>
                    </select>
                  </Field>
                  <Field label="账号">
                    <input
                      className="input"
                      placeholder="noreply@example.com"
                      value={settings.smtp_user || ''}
                      onChange={(e) => setValue('smtp_user', e.target.value)}
                    />
                  </Field>
                  <Field label="密码 / 授权码">
                    <input
                      className="input"
                      type="password"
                      placeholder={
                        settings.smtp_pass === MASK ? '已保存（留空不修改）' : '授权码'
                      }
                      value={settings.smtp_pass || ''}
                      onChange={(e) => setValue('smtp_pass', e.target.value)}
                    />
                  </Field>
                  <Field label="发件人地址">
                    <input
                      className="input input-mono"
                      placeholder="noreply@example.com"
                      value={settings.smtp_from || ''}
                      onChange={(e) => setValue('smtp_from', e.target.value)}
                    />
                  </Field>
                  <Field label="发件人名称">
                    <input
                      className="input"
                      placeholder="小橘动漫站"
                      value={settings.smtp_from_name || ''}
                      onChange={(e) => setValue('smtp_from_name', e.target.value)}
                    />
                  </Field>
                </div>

                <div className="divider" />

                <Field label="发送测试邮件" hint="先点右上角「保存设置」再测试，否则用的是旧配置">
                  <div className="row-gap">
                    <input
                      className="input grow"
                      placeholder="收件邮箱，留空则发给自己"
                      value={testTo}
                      onChange={(e) => setTestTo(e.target.value)}
                    />
                    <Button disabled={testing} onClick={() => void sendTest()}>
                      {testing ? '发送中…' : '发送测试'}
                    </Button>
                  </div>
                </Field>

                {testTrace && <div className="code-block">{testTrace}</div>}

                <Alert kind="warn">
                  腾讯/QQ 邮箱需在后台开启 SMTP 并获取「授权码」当作密码；QQ 个人邮箱发件人地址须与账号一致。
                </Alert>
              </div>
            </div>
          )}

          {/* ============ 邮件队列 ============ */}
          {tab === 'mails' && (
            <div className="card card-tight">
              <div className="between mb-14">
                <div className="row-gap">
                  <Tag kind="warn">待发送 {mailStat.todo}</Tag>
                  <Tag kind="danger">失败 {mailStat.failed}</Tag>
                </div>
                <div className="row-gap">
                  <Button size="sm" variant="ghost" disabled={mailLoading} onClick={() => void loadMails()}>
                    刷新
                  </Button>
                  <Button
                    size="sm"
                    disabled={!mailStat.failed}
                    onClick={() => void retryMails()}
                  >
                    重投失败
                  </Button>
                </div>
              </div>

              {mailLoading ? (
                <Loading />
              ) : mails.length > 0 ? (
                <div className="table-scroll">
                  <table className="table">
                    <thead>
                      <tr>
                        <th style={{ width: 52 }}>ID</th>
                        <th>收件人</th>
                        <th>主题</th>
                        <th style={{ width: 84 }}>状态</th>
                        <th style={{ width: 58 }}>重试</th>
                        <th style={{ width: 132 }}>创建</th>
                        <th style={{ width: 132 }}>发送</th>
                      </tr>
                    </thead>
                    <tbody>
                      {mails.map((m) => {
                        const st = mailKind[m.status] || mailKind[0]
                        return (
                          <tr key={m.id}>
                            <td className="muted-3">{m.id}</td>
                            <td className="nowrap">{m.to_email}</td>
                            <td className="break" style={{ maxWidth: 320 }}>
                              {m.subject}
                              {m.error && (
                                <div className="tiny" style={{ color: 'var(--danger)' }}>
                                  {m.error}
                                </div>
                              )}
                            </td>
                            <td>
                              <Tag kind={st[1]}>{st[0]}</Tag>
                            </td>
                            <td>{m.retry || 0}</td>
                            <td className="nowrap muted-3 small">{formatTime(m.created_at)}</td>
                            <td className="nowrap muted-3 small">
                              {m.sent_at ? formatTime(m.sent_at) : '—'}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="empty">
                  <div className="big">邮件队列为空</div>
                  <div>注册验证、找回密码、审核通过的通知都会排队在这里发送</div>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}
