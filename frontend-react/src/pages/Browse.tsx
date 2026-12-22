/**
 * 番剧库：筛选 + 分页。
 *
 * URL 是唯一状态源（和旧版一致）—— 筛选条件都写进 query，
 * 这样刷新、分享、前进后退都能还原，也让「首页搜索框」能直接跳进来。
 */
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { contentApi } from '../api/endpoints'
import type { Anime, AnimeMeta } from '../api/types'
import { AnimeCard } from '../components/AnimeCard'
import { Button, Empty, Loading } from '../components/ui'
import { SEASON_OPTIONS } from '../lib/format'
import { useAuth } from '../store/auth'
import { useToast } from '../store/toast'

const PER_PAGE = 30

interface Filters {
  keyword: string
  year: string
  season: string
  order: string
  fav: boolean
  page: number
}

function readFilters(params: URLSearchParams): Filters {
  return {
    keyword: params.get('keyword') || '',
    year: params.get('year') || '',
    season: params.get('season') || '',
    order: params.get('order') || 'updated',
    fav: params.get('fav') === '1',
    page: Number(params.get('page')) || 1,
  }
}

function toQuery(f: Filters): Record<string, string> {
  const q: Record<string, string> = {}
  if (f.keyword) q.keyword = f.keyword
  if (f.year) q.year = f.year
  if (f.season) q.season = f.season
  if (f.order && f.order !== 'updated') q.order = f.order
  if (f.fav) q.fav = '1'
  if (f.page > 1) q.page = String(f.page)
  return q
}

export default function Browse() {
  const { user } = useAuth()
  const { toastErr } = useToast()
  const [params, setParams] = useSearchParams()

  const filters = useMemo(() => readFilters(params), [params])

  // 输入框是「草稿态」，只有点应用/回车才写进 URL
  const [keywordDraft, setKeywordDraft] = useState(filters.keyword)
  const [list, setList] = useState<Anime[]>([])
  const [total, setTotal] = useState(0)
  const [pages, setPages] = useState(1)
  const [meta, setMeta] = useState<AnimeMeta>({ years: [] })
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setKeywordDraft(filters.keyword)
  }, [filters.keyword])

  useEffect(() => {
    let cancelled = false
    setLoading(true)

    contentApi
      .animes({
        keyword: filters.keyword,
        year: filters.year,
        season: filters.season,
        order: filters.order,
        fav: filters.fav ? 1 : '',
        page: filters.page,
        per_page: PER_PAGE,
      })
      .then((d) => {
        if (cancelled) return
        setList(d.list || [])
        setTotal(d.total || 0)
        setPages(d.pages || 1)
      })
      .catch((e) => !cancelled && toastErr(e))
      .finally(() => !cancelled && setLoading(false))

    return () => {
      cancelled = true
    }
  }, [filters, toastErr])

  useEffect(() => {
    contentApi
      .meta()
      .then(setMeta)
      .catch(() => {
        /* 年份列表拿不到不影响主流程 */
      })
  }, [])

  function apply(patch: Partial<Filters>) {
    const next = { ...filters, ...patch }
    setParams(toQuery(next), { replace: false })
  }

  // 页码窗口：始终最多 5 个，且尽量让当前页居中
  const pageList = useMemo(() => {
    const cur = filters.page
    let start = Math.max(1, cur - 2)
    const end = Math.min(pages, start + 4)
    start = Math.max(1, end - 4)
    const out: number[] = []
    for (let i = start; i <= end; i++) out.push(i)
    return out
  }, [filters.page, pages])

  return (
    <div className="wrap page">
      <div className="between mb-14">
        <h1>番剧库</h1>
        <span className="small muted-3">共 {total} 部</span>
      </div>

      {/* 筛选条 */}
      <div className="card card-tight mb-14">
        <div className="wrapflex">
          <input
            className="input input-sm"
            style={{ width: 210 }}
            placeholder="搜索标题 / 原名"
            value={keywordDraft}
            onChange={(e) => setKeywordDraft(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && apply({ keyword: keywordDraft, page: 1 })}
          />

          <select
            className="select input-sm"
            style={{ width: 116 }}
            value={filters.year}
            onChange={(e) => apply({ year: e.target.value, page: 1 })}
          >
            <option value="">全部年份</option>
            {meta.years.map((y) => (
              <option key={y.year} value={y.year}>
                {y.year} ({y.count})
              </option>
            ))}
          </select>

          <select
            className="select input-sm"
            style={{ width: 108 }}
            value={filters.season}
            onChange={(e) => apply({ season: e.target.value, page: 1 })}
          >
            <option value="">全部季度</option>
            {SEASON_OPTIONS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>

          <select
            className="select input-sm"
            style={{ width: 116 }}
            value={filters.order}
            onChange={(e) => apply({ order: e.target.value, page: 1 })}
          >
            <option value="updated">最近更新</option>
            <option value="year">按年份</option>
            <option value="title">按标题</option>
            <option value="hot">按集数</option>
          </select>

          {user && (
            <label className="check">
              <input
                type="checkbox"
                checked={filters.fav}
                onChange={(e) => apply({ fav: e.target.checked, page: 1 })}
              />
              只看我的追番
            </label>
          )}

          <div className="spacer" />
          <Button size="sm" onClick={() => apply({ keyword: keywordDraft, page: 1 })}>
            应用
          </Button>
        </div>
      </div>

      {loading ? (
        <Loading />
      ) : (
        <>
          {list.length > 0 ? (
            <div className="grid">
              {list.map((a) => (
                <AnimeCard key={a.id} anime={a} />
              ))}
            </div>
          ) : (
            <Empty title="没有匹配的番剧" desc="换个筛选条件试试" />
          )}

          {pages > 1 && (
            <div className="pager">
              <button
                className="btn btn-sm"
                disabled={filters.page <= 1}
                onClick={() => apply({ page: filters.page - 1 })}
              >
                上一页
              </button>
              {pageList.map((p) => (
                <button
                  key={p}
                  className={`btn btn-sm${p === filters.page ? ' on' : ''}`}
                  onClick={() => apply({ page: p })}
                >
                  {p}
                </button>
              ))}
              <button
                className="btn btn-sm"
                disabled={filters.page >= pages}
                onClick={() => apply({ page: filters.page + 1 })}
              >
                下一页
              </button>
              <span className="info">
                {filters.page} / {pages}
              </span>
            </div>
          )}
        </>
      )}
    </div>
  )
}
