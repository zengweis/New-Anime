/**
 * 后台：弹幕管理。
 *
 * 业务上不做审核（写入即可见），这里只提供三件事：
 *   ① 按集/状态/关键词查
 *   ② 勾选批量删除（软删，可恢复，误点不会丢数据）
 *   ③ 导入已有的弹幕文件（B 站 XML 或 JSON）
 *
 * 单集弹幕量通常在几百到几千条，所以分页 50 条 + 关键词搜索就够用，
 * 不做时间轴可视化预览（那是另一个量级的工程）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { adminApi } from '../../api/endpoints'
import type { DanmakuAdminItem, DanmakuEpisodeOption } from '../../api/endpoints'
import { Alert, Button, Field, Loading, PageHead, Tag } from '../../components/ui'
import { formatDanmakuClock, formatTime } from '../../lib/format'
import { useToast } from '../../store/toast'

const PER = 50
const MAX_IMPORT_BYTES = 1024 * 1024

function episodeLabelOf(e: DanmakuEpisodeOption): string {
  const name = e.title_cn || e.anime_title || ''
  return `#${e.id} ${name} 第 ${e.ep_no} 集（${e.alive} 条）`
}

export default function Danmaku() {
  const { toast, toastErr } = useToast()

  const [episodes, setEpisodes] = useState<DanmakuEpisodeOption[]>([])
  const [list, setList] = useState<DanmakuAdminItem[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)

  const [filterEpisode, setFilterEpisode] = useState(0)
  const [filterStatus, setFilterStatus] = useState('0')
  const [keyword, setKeyword] = useState('')
  const [selected, setSelected] = useState<number[]>([])

  const pages = useMemo(() => Math.max(1, Math.ceil(total / PER)), [total])

  const loadEpisodes = useCallback(async () => {
    try {
      const d = await adminApi.danmakuEpisodes()
      setEpisodes(d?.list || [])
    } catch (e) {
      toastErr(e)
    }
  }, [toastErr])

  const load = useCallback(async () => {
    setLoading(true)
    setSelected([])
    try {
      const d = await adminApi.danmaku({
        episode_id: filterEpisode || undefined,
        status: filterStatus,
        kw: keyword.trim() || undefined,
        page,
        per: PER,
      })
      setList(d?.list || [])
      setTotal(Number(d?.total) || 0)
    } catch (e) {
      toastErr(e)
      setList([])
      setTotal(0)
    }
    setLoading(false)
  }, [filterEpisode, filterStatus, keyword, page, toastErr])

  useEffect(() => {
    void loadEpisodes()
  }, [loadEpisodes])

  useEffect(() => {
    void load()
  }, [load])

  function search() {
    setPage(1)
  }

  const allChecked = list.length > 0 && selected.length === list.length

  async function removeSelected() {
    if (!selected.length) return
    if (!window.confirm(`删除选中的 ${selected.length} 条弹幕？（软删除，可在「已删除」里恢复）`))
      return
    setBusy(true)
    try {
      const r = await adminApi.danmakuDelete(selected)
      toast(`已删除 ${r?.deleted ?? 0} 条`)
      await Promise.all([load(), loadEpisodes()])
    } catch (e) {
      toastErr(e)
    }
    setBusy(false)
  }

  async function restoreSelected() {
    if (!selected.length) return
    setBusy(true)
    try {
      const r = await adminApi.danmakuRestore(selected)
      toast(`已恢复 ${r?.restored ?? 0} 条`)
      await Promise.all([load(), loadEpisodes()])
    } catch (e) {
      toastErr(e)
    }
    setBusy(false)
  }

  async function removeOne(d: DanmakuAdminItem) {
    setBusy(true)
    try {
      await adminApi.danmakuDelete([d.id])
      toast('已删除')
      await Promise.all([load(), loadEpisodes()])
    } catch (e) {
      toastErr(e)
    }
    setBusy(false)
  }

  async function restoreOne(d: DanmakuAdminItem) {
    setBusy(true)
    try {
      await adminApi.danmakuRestore([d.id])
      toast('已恢复')
      await Promise.all([load(), loadEpisodes()])
    } catch (e) {
      toastErr(e)
    }
    setBusy(false)
  }

  // ---------------- 导入 ----------------
  const [importEpisode, setImportEpisode] = useState(0)
  const [importFile, setImportFile] = useState<{ name: string; size: number; text: string } | null>(
    null
  )
  const [importBusy, setImportBusy] = useState(false)
  const [importResult, setImportResult] = useState<{ ok: boolean; msg: string } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]
    if (!f) return
    setImportResult(null)

    if (f.size > MAX_IMPORT_BYTES) {
      toastErr(
        `文件 ${(f.size / 1024 / 1024).toFixed(1)}MB 超过 1MB 上限（nginx 默认 body 限制）。` +
          '请用命令行导入：php bin/danmaku_import.php ' +
          `${importEpisode || filterEpisode || '<集id>'} <文件>`
      )
      e.target.value = ''
      return
    }

    // 直接读成文本传给后端 —— 后端两种格式都认（B 站 XML / JSON）
    setImportFile({ name: f.name, size: f.size, text: await f.text() })
    e.target.value = ''
  }

  async function doImport() {
    const epId = importEpisode || filterEpisode
    if (!epId) {
      toastErr('请先选择导入到哪一集')
      return
    }
    if (!importFile) {
      toastErr('请先选择文件')
      return
    }

    setImportBusy(true)
    setImportResult(null)
    try {
      const r = await adminApi.danmakuImport(epId, importFile.text)
      setImportResult({ ok: true, msg: `导入完成：写入 ${r?.inserted ?? 0} 条` })
      toast(`导入完成：写入 ${r?.inserted ?? 0} 条`)
      setImportFile(null)
      setFilterEpisode(Number(epId))
      await Promise.all([load(), loadEpisodes()])
    } catch (e) {
      const msg = e instanceof Error ? e.message : '导入失败'
      setImportResult({ ok: false, msg })
      toastErr(e)
    }
    setImportBusy(false)
  }

  return (
    <div>
      <PageHead
        title="弹幕"
        desc="站内用户发的弹幕写入即可见（不做审核）。这里可以按集查看、批量删除，或把已有的弹幕文件导入到某一集。删除是软删，可在「已删除」里恢复。"
        right={
          <Button
            size="sm"
            onClick={() => {
              void loadEpisodes()
              void load()
            }}
          >
            刷新
          </Button>
        }
      />

      {/* 筛选 */}
      <div className="card card-tight mb-14">
        <div className="row-gap" style={{ flexWrap: 'wrap', gap: 10 }}>
          <select
            className="select input-sm"
            style={{ maxWidth: 320 }}
            value={filterEpisode}
            onChange={(e) => {
              setFilterEpisode(Number(e.target.value))
              search()
            }}
          >
            <option value={0}>全部剧集</option>
            {episodes.map((e) => (
              <option key={e.id} value={e.id}>
                {episodeLabelOf(e)}
              </option>
            ))}
          </select>

          <select
            className="select input-sm"
            style={{ width: 130 }}
            value={filterStatus}
            onChange={(e) => {
              setFilterStatus(e.target.value)
              search()
            }}
          >
            <option value="0">正常</option>
            <option value="9">已删除</option>
            <option value="all">全部状态</option>
          </select>

          <input
            className="input input-sm"
            style={{ maxWidth: 240 }}
            type="text"
            placeholder="搜索弹幕内容"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && search()}
          />
          <Button size="sm" onClick={search}>
            查询
          </Button>
          <span className="grow" />
          <span className="small muted-3 nowrap">共 {total} 条</span>
        </div>
      </div>

      {/* 批量操作 */}
      <div className="row-gap mb-14" style={{ flexWrap: 'wrap', gap: 10 }}>
        <Button
          size="sm"
          variant="danger"
          disabled={busy || !selected.length}
          onClick={() => void removeSelected()}
        >
          删除所选（{selected.length}）
        </Button>
        <Button
          size="sm"
          disabled={busy || !selected.length}
          onClick={() => void restoreSelected()}
        >
          恢复所选
        </Button>
        <span className="grow" />
        <Button size="sm" disabled={page <= 1} onClick={() => setPage(Math.max(1, page - 1))}>
          上一页
        </Button>
        <span className="small muted-3 nowrap">
          {page} / {pages}
        </span>
        <Button
          size="sm"
          disabled={page >= pages}
          onClick={() => setPage(Math.min(pages, page + 1))}
        >
          下一页
        </Button>
      </div>

      {loading ? (
        <Loading />
      ) : (
        <div className="card card-tight mb-14">
          {list.length > 0 ? (
            <div className="table-scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th style={{ width: 40 }}>
                      <input
                        type="checkbox"
                        checked={allChecked}
                        onChange={(e) => setSelected(e.target.checked ? list.map((d) => d.id) : [])}
                      />
                    </th>
                    <th style={{ width: 70 }}>时间</th>
                    <th>内容</th>
                    <th style={{ width: 130 }}>发送者</th>
                    <th style={{ width: 80 }}>来源</th>
                    <th style={{ width: 70 }}>状态</th>
                    <th style={{ width: 150 }}>发送于</th>
                    <th style={{ width: 90 }} />
                  </tr>
                </thead>
                <tbody>
                  {list.map((d) => (
                    <tr key={d.id}>
                      <td>
                        <input
                          type="checkbox"
                          checked={selected.includes(d.id)}
                          onChange={() =>
                            setSelected((prev) =>
                              prev.includes(d.id) ? prev.filter((x) => x !== d.id) : [...prev, d.id]
                            )
                          }
                        />
                      </td>
                      <td className="muted-3 nowrap">{formatDanmakuClock(d.t_ms)}</td>
                      <td className="break" style={{ minWidth: 220 }}>
                        {d.text}
                      </td>
                      <td className="small nowrap">
                        {d.nickname || d.username || '（用户已删除）'}
                        <span className="muted-3"> #{d.user_id}</span>
                      </td>
                      <td className="small muted-3">{d.source === 'import' ? '导入' : '站内'}</td>
                      <td>
                        <Tag kind={d.status === 9 ? 'err' : 'ok'}>
                          {d.status === 9 ? '已删除' : '正常'}
                        </Tag>
                      </td>
                      <td className="nowrap muted-3 small">{formatTime(d.created_at)}</td>
                      <td className="right nowrap">
                        {d.status !== 9 ? (
                          <Button
                            size="sm"
                            variant="danger"
                            disabled={busy}
                            onClick={() => void removeOne(d)}
                          >
                            删除
                          </Button>
                        ) : (
                          <Button size="sm" disabled={busy} onClick={() => void restoreOne(d)}>
                            恢复
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty">
              <div className="big">没有符合条件的弹幕</div>
              <div className="small muted-3 mt-8">
                可以在下面导入一份弹幕文件试试，或换个筛选条件。
              </div>
            </div>
          )}
        </div>
      )}

      {/* 导入 */}
      <div className="card card-tight">
        <h3>导入弹幕</h3>
        <div className="small muted-3 mt-8">
          支持 B 站 XML（<code>&lt;d p="秒,模式,字号,颜色,…"&gt;文本&lt;/d&gt;</code>）与 JSON
          （<code>[[秒, 模式, 颜色, 文本], …]</code>）。导入的弹幕记在你（管理员）名下，
          来源标为「导入」。单文件上限 1MB；更大的文件用
          <code>php bin/danmaku_import.php &lt;集id&gt; &lt;文件&gt;</code>。
        </div>

        <div className="row-gap mt-14" style={{ flexWrap: 'wrap', gap: 10 }}>
          <select
            className="select input-sm"
            style={{ maxWidth: 320 }}
            value={importEpisode}
            onChange={(e) => setImportEpisode(Number(e.target.value))}
          >
            <option value={0}>选择目标剧集…</option>
            {episodes.map((e) => (
              <option key={e.id} value={e.id}>
                {episodeLabelOf(e)}
              </option>
            ))}
          </select>

          <input
            ref={fileInputRef}
            type="file"
            accept=".xml,.json,text/xml,application/json"
            style={{ display: 'none' }}
            onChange={(e) => void onFile(e)}
          />
          <Button size="sm" onClick={() => fileInputRef.current?.click()}>
            选择文件
          </Button>

          {importFile && (
            <span className="small muted-3">
              {importFile.name}（{(importFile.size / 1024).toFixed(1)} KB）
            </span>
          )}

          <Button
            size="sm"
            variant="primary"
            disabled={importBusy || !importFile}
            onClick={() => void doImport()}
          >
            {importBusy ? '导入中…' : '开始导入'}
          </Button>
        </div>

        {importResult && (
          <div className="mt-14">
            <Alert kind={importResult.ok ? 'ok' : 'danger'}>{importResult.msg}</Alert>
          </div>
        )}

        <div className="form-grid mt-14">
          <Field label="提示">
            <div className="tiny muted-3">
              导入前请确认目标剧集正确。重复导入同一份文件会产生重复弹幕，目前没有去重。
            </div>
          </Field>
        </div>
      </div>
    </div>
  )
}
