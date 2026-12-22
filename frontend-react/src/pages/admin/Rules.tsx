/**
 * 后台：匹配规则。
 *
 * 三段：选番 → 写正则并测试 → 保存（可顺带归类历史条目并加种）。
 * 关键细节：`editingId` 非 0 时保存走 PUT，否则会多出一条重复规则、重复触发下载。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { adminApi } from '../../api/endpoints'
import type { Anime, MatchRule, RulePreview } from '../../api/types'
import { Alert, Button, PageHead, Tag } from '../../components/ui'
import { useToast } from '../../store/toast'

/** 把后端的加种统计拼成人话 */
function dlSummary(d?: { added?: number; blocked?: number; failed?: number }): string {
  if (!d) return ''
  const bits: string[] = []
  if (d.added) bits.push(`加种 ${d.added} 条`)
  if (d.blocked) bits.push(`跳过 ${d.blocked} 条`)
  if (d.failed) bits.push(`失败 ${d.failed} 条`)
  return bits.join('，')
}

export default function Rules() {
  const { toast, toastErr } = useToast()

  // ---------------- 番剧选择 ----------------
  const [keyword, setKeyword] = useState('')
  const [options, setOptions] = useState<Anime[]>([])
  const [picked, setPicked] = useState<Anime | null>(null)
  const [showList, setShowList] = useState(false)

  const searchAnime = useCallback(async () => {
    try {
      const d = await adminApi.animes({ keyword: keyword.trim(), per_page: 20 })
      setOptions(d.list || [])
    } catch (e) {
      toastErr(e)
    }
  }, [keyword, toastErr])

  useEffect(() => {
    void searchAnime()
    // 只在首次挂载时拉一遍列表
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ---------------- 规则表单 ----------------
  const [pattern, setPattern] = useState('')
  const [flags, setFlags] = useState('iu')
  const [epCapture, setEpCapture] = useState(1)
  const [priority, setPriority] = useState(10)
  const [autoDownload, setAutoDownload] = useState(true)
  const [result, setResult] = useState<RulePreview | null>(null)
  const [previewLimit, setPreviewLimit] = useState(500)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)

  const [rules, setRules] = useState<MatchRule[]>([])
  const [busyRuleId, setBusyRuleId] = useState(0)
  /** >0 表示正在改这条规则，保存走 PUT */
  const [editingId, setEditingId] = useState(0)

  const hitItems = useMemo(() => (result?.items || []).filter((it) => it.matched), [result])

  const loadRules = useCallback(async () => {
    if (!picked) return
    try {
      const d = await adminApi.rules({ anime_id: picked.id })
      setRules(d.list || [])
    } catch {
      /* 忽略 */
    }
  }, [picked])

  useEffect(() => {
    void loadRules()
  }, [loadRules])

  function pick(a: Anime) {
    setPicked(a)
    setShowList(false)
    setKeyword(a.title_cn || a.title)
    setEditingId(0)
  }

  // 输入框被改成一个不匹配已选番剧的名字时，视为「重新选番」
  useEffect(() => {
    if (picked && keyword !== (picked.title_cn || picked.title)) {
      setPicked(null)
      setRules([])
      setEditingId(0)
    }
  }, [keyword, picked])

  async function test() {
    if (!pattern.trim()) {
      toast('请先填写正则', 'err')
      return
    }
    setTesting(true)
    try {
      setResult(
        await adminApi.previewRule({
          pattern,
          flags,
          ep_capture: epCapture,
          limit: Math.max(1, Math.min(2000, Number(previewLimit) || 500)),
        })
      )
    } catch (e) {
      setResult(null)
      toastErr(e)
    }
    setTesting(false)
  }

  async function save() {
    if (!picked) {
      toast('请先选择所属番剧', 'err')
      return
    }
    if (!pattern.trim()) {
      toast('请填写正则', 'err')
      return
    }
    setSaving(true)
    try {
      const body = {
        pattern,
        flags,
        ep_capture: epCapture,
        priority,
        enabled: 1,
        auto_download: autoDownload ? 1 : 0,
      }
      // 载入已有规则后再保存 → 更新而非新建（否则会多出一条重复规则，重复触发下载）
      const r = editingId
        ? await adminApi.updateRule(editingId, body)
        : await adminApi.createRule({ ...body, anime_id: picked.id })

      const bits = [editingId ? '规则已更新' : '规则已保存']
      if (r?.backfilled && r.backfilled > 0) bits.push(`归类 ${r.backfilled} 条历史条目`)
      if (editingId || r?.auto_download) {
        bits.push(dlSummary(r?.download) || '没有待下载的条目')
      } else {
        bits.push('未开启自动下载')
      }
      toast(bits.join('，'))
      setEditingId(0)
      await loadRules()
    } catch (e) {
      toastErr(e)
    }
    setSaving(false)
  }

  async function downloadRule(r: MatchRule) {
    setBusyRuleId(r.id)
    try {
      const d = await adminApi.downloadRule(r.id)
      toast(dlSummary(d) || '没有待下载的条目')
      await loadRules()
    } catch (e) {
      toastErr(e)
    }
    setBusyRuleId(0)
  }

  async function delRule(r: MatchRule) {
    if (!window.confirm(`删除规则「${r.pattern}」？`)) return
    try {
      await adminApi.deleteRule(r.id)
      toast('已删除')
      await loadRules()
    } catch (e) {
      toastErr(e)
    }
  }

  function useRule(r: MatchRule) {
    setPattern(r.pattern)
    setFlags(r.flags || 'iu')
    setEpCapture(Number(r.ep_capture) || 0)
    setPriority(Number(r.priority) || 10)
    setAutoDownload(Number(r.auto_download ?? 1) === 1)
    setEditingId(Number(r.id) || 0)
    void test()
  }

  function newRule() {
    setEditingId(0)
    setPattern('')
    setResult(null)
  }

  // ---------------- 从标题生成草稿 ----------------
  const [suggestFrom, setSuggestFrom] = useState('')
  const [suggesting, setSuggesting] = useState(false)

  async function suggest() {
    if (!suggestFrom.trim()) {
      toast('请粘贴一条 RSS 标题', 'err')
      return
    }
    setSuggesting(true)
    try {
      const d = await adminApi.suggestRule(suggestFrom.trim())
      setPattern(d.pattern)
      if (d.preview) setResult(d.preview)
      toast('已生成正则草稿，可继续微调')
    } catch (e) {
      toastErr(e)
    }
    setSuggesting(false)
  }

  return (
    <div>
      <PageHead
        title="匹配规则"
        desc="为每部番写正则。保存时立刻归类历史条目，并按开关把命中条目加种到 qBittorrent；已有规则可用「下载命中」手动补下。"
      />

      {/* 番剧选择 */}
      <div className="card mb-14">
        <div className="field" style={{ position: 'relative', maxWidth: 460 }}>
          <label className="label">
            选择番剧<span className="req">*</span>
          </label>
          <input
            className="input"
            placeholder="搜索番剧名"
            value={keyword}
            onFocus={() => setShowList(true)}
            onChange={(e) => setKeyword(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void searchAnime()}
          />

          {showList && options.length > 0 && (
            <div
              className="card card-tight"
              style={{
                position: 'absolute',
                top: '100%',
                left: 0,
                right: 0,
                zIndex: 30,
                marginTop: 4,
                maxHeight: 300,
                overflow: 'auto',
              }}
            >
              {options.map((a) => (
                <div
                  key={a.id}
                  className="clickable"
                  style={{ padding: '6px 8px', borderRadius: 6 }}
                  onClick={() => pick(a)}
                >
                  <div className="small">{a.title_cn || a.title}</div>
                  <div className="tiny muted-3">
                    {a.year || '—'} · {a.real_eps || 0} 集 · {a.rule_count || 0} 条规则
                  </div>
                </div>
              ))}
            </div>
          )}

          {picked && (
            <div className="tiny muted-3 mt-8">
              已选：{picked.title_cn || picked.title}（#{picked.id}）
            </div>
          )}
        </div>

        {rules.length > 0 && (
          <>
            <div className="divider" />
            <div className="small muted mb-8">已有规则</div>
            <div className="stack-s">
              {rules.map((r) => (
                <div key={r.id} className="row-gap" style={{ justifyContent: 'space-between' }}>
                  <span className="mono break grow">{r.pattern}</span>
                  <div className="row-gap" style={{ flex: 'none' }}>
                    <Tag kind="mute">捕获组 {r.ep_capture}</Tag>
                    <Tag kind="mute">优先级 {r.priority}</Tag>
                    <Tag kind={(r.hits || 0) > 0 ? 'ok' : 'mute'}>命中 {r.hits}</Tag>
                    <Tag kind={Number(r.auto_download ?? 1) === 1 ? 'ok' : 'mute'}>
                      {Number(r.auto_download ?? 1) === 1 ? '自动下载' : '仅归类'}
                    </Tag>
                    <Button
                      size="sm"
                      disabled={busyRuleId === r.id}
                      onClick={() => void downloadRule(r)}
                    >
                      {busyRuleId === r.id ? '加种中…' : '下载命中'}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => useRule(r)}>
                      {editingId === r.id ? '编辑中' : '载入'}
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => void delRule(r)}>
                      删除
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {/* 正则编辑 */}
      <div className="card mb-14">
        <div className="card-head">
          <div>
            <h3>{editingId ? '编辑规则' : '新建规则'}</h3>
            <div className="sub">
              {editingId
                ? `正在修改规则 #${editingId}，保存后立即生效`
                : '支持 /.../iu 写法，也可直接写裸正则'}
            </div>
          </div>
          {editingId > 0 && (
            <Button size="sm" variant="ghost" onClick={newRule}>
              改为新建
            </Button>
          )}
        </div>

        <div className="row-gap" style={{ flexWrap: 'wrap' }}>
          <input
            className="input input-mono grow"
            style={{ minWidth: 240 }}
            placeholder="例：桜都字幕组.*某番剧.*\[(\d+)\]"
            value={pattern}
            onChange={(e) => setPattern(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void test()}
          />
          <input
            className="input input-mono"
            style={{ width: 62 }}
            title="修饰符"
            placeholder="iu"
            value={flags}
            onChange={(e) => setFlags(e.target.value)}
          />
          <select
            className="select input-sm"
            style={{ width: 128 }}
            title="集号所在捕获组"
            value={epCapture}
            onChange={(e) => setEpCapture(Number(e.target.value))}
          >
            <option value={0}>集号：自动猜</option>
            {[1, 2, 3, 4].map((n) => (
              <option key={n} value={n}>
                集号：捕获组 {n}
              </option>
            ))}
          </select>
          <select
            className="select input-sm"
            style={{ width: 108 }}
            title="优先级"
            value={priority}
            onChange={(e) => setPriority(Number(e.target.value))}
          >
            {[5, 10, 20, 30].map((n) => (
              <option key={n} value={n}>
                优先级 {n}
              </option>
            ))}
          </select>
          <label className="check" title="保存后立即把命中条目加进 qBittorrent 下载队列">
            <input
              type="checkbox"
              checked={autoDownload}
              onChange={(e) => setAutoDownload(e.target.checked)}
            />
            保存后自动下载命中条目
          </label>
          <Button disabled={testing} onClick={() => void test()}>
            {testing ? '测试中…' : '测试'}
          </Button>
          <Button variant="primary" disabled={saving} onClick={() => void save()}>
            {saving ? '保存中…' : editingId ? '保存修改' : '保存规则'}
          </Button>
        </div>

        <div className="divider" />

        <div className="row-gap" style={{ flexWrap: 'wrap' }}>
          <input
            className="input grow"
            style={{ minWidth: 240 }}
            placeholder="不确定怎么写？粘贴一条真实 RSS 标题，自动生成草稿"
            value={suggestFrom}
            onChange={(e) => setSuggestFrom(e.target.value)}
          />
          <Button size="sm" disabled={suggesting} onClick={() => void suggest()}>
            {suggesting ? '生成中…' : '生成草稿'}
          </Button>
        </div>
      </div>

      {/* 命中结果 */}
      <div className="card">
        <div className="card-head">
          <div>
            <h3>命中预览</h3>
            <div className="sub">最近 {previewLimit} 条 RSS 条目，仅展示命中的</div>
          </div>
          <div className="row-gap">
            <input
              className="input input-sm"
              style={{ width: 88 }}
              type="number"
              min={1}
              max={2000}
              title="预览的 RSS 条目数，改后点「测试」生效"
              value={previewLimit}
              onChange={(e) => setPreviewLimit(Number(e.target.value))}
            />
            {result && (
              <Tag kind={result.hit > 0 ? 'ok' : 'warn'}>
                命中 {result.hit} / {result.total}
              </Tag>
            )}
          </div>
        </div>

        {!result ? (
          <div className="empty">
            <div className="big">还没有测试结果</div>
            <div>填写正则后点「测试」，这里会实时显示哪些条目会被命中</div>
          </div>
        ) : (
          <>
            {result.hint && (
              <Alert kind={result.hit > 0 ? 'brand' : 'warn'}>{result.hint}</Alert>
            )}

            <div style={{ maxHeight: '60vh', overflow: 'auto', marginTop: 14 }}>
              {hitItems.map((it, i) => (
                <div key={it.id} className="regex-row hit">
                  <span className="idx">{i + 1}</span>
                  <span className="tt">{it.title}</span>
                  <span className="cap">
                    {it.ep_no ? <Tag kind="ok">集 {it.ep_no}</Tag> : null}
                    {it.captures.map((c, ci) => (
                      <Tag key={ci} kind="mute">
                        ${ci + 1}={c}
                      </Tag>
                    ))}
                  </span>
                </div>
              ))}
              {!hitItems.length && (
                <div className="empty">
                  <div className="big">没有命中的条目</div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
