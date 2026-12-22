/**
 * 账号设置面板 —— 从原 /me 页面的「账号安全」标签迁移过来。
 *
 * 只保留「展示型资料」的编辑（昵称 / 头像 / 签名 / 主页封面）与只读账号信息。
 * 修改密码已拆到独立二级页 /user/:id/password：
 * 它是最敏感的操作，不该和日常资料编辑挤在同一屏，也方便单独发链接。
 */
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { meApi } from '../../api/endpoints'
import type { UserProfile } from '../../api/types'
import { Button, Field } from '../../components/ui'
import { formatDate } from '../../lib/format'
import { useAuth } from '../../store/auth'
import { useToast } from '../../store/toast'

interface Props {
  profile: UserProfile
  /** 资料改成功后让父组件重新拉数据 */
  onSaved: () => void
}

export function AccountSettings({ profile, onSaved }: Props) {
  const { toast, toastErr } = useToast()
  const { reload } = useAuth()

  const u = profile.user

  // ---- 资料表单 ----
  const [nickname, setNickname] = useState(u.nickname || '')
  const [avatar, setAvatar] = useState(u.avatar || '')
  const [banner, setBanner] = useState(u.banner || '')
  const [signature, setSignature] = useState(u.signature || '')
  const [savingProfile, setSavingProfile] = useState(false)
  const [bannerErr, setBannerErr] = useState(false)

  async function saveProfile() {
    if (savingProfile) return
    setSavingProfile(true)
    try {
      await meApi.updateProfile({
        nickname: nickname.trim(),
        avatar: avatar.trim(),
        // 显式传空串 = 清空（后端据此把字段置 NULL）
        banner: banner.trim(),
        signature: signature.trim(),
      })
      toast('资料已更新')
      // 顶栏昵称/头像也要跟着变，所以刷新全局用户态
      await reload()
      onSaved()
    } catch (e) {
      toastErr(e)
    }
    setSavingProfile(false)
  }

  return (
    <div className="stack">
      {/* ---------- 资料编辑 ---------- */}
      <div className="card">
        <div className="card-head">
          <div>
            <h3>编辑资料</h3>
          </div>
        </div>

        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            void saveProfile()
          }}
        >
          <div className="form-grid">
            <Field label="昵称">
              <input
                className="input"
                placeholder={u.username}
                maxLength={64}
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
              />
            </Field>

            <Field label="头像地址">
              <input
                className="input input-mono"
                placeholder="https://example.com/avatar.jpg"
                maxLength={500}
                value={avatar}
                onChange={(e) => setAvatar(e.target.value)}
              />
            </Field>
          </div>

          <Field label="主页封面">
            <input
              className="input input-mono"
              placeholder="https://example.com/banner.jpg"
              maxLength={500}
              value={banner}
              onChange={(e) => {
                setBanner(e.target.value)
                setBannerErr(false)
              }}
            />
          </Field>

          {/* 封面是横条，用 150px 高的预览块，比例和主页上一致 */}
          {banner.trim() && (
            <div className="banner-preview">
              {bannerErr ? (
                <span className="tiny muted-3">预览加载失败，请检查图片链接</span>
              ) : (
                <img src={banner.trim()} alt="封面预览" onError={() => setBannerErr(true)} />
              )}
            </div>
          )}

          <Field label="个性签名">
            <textarea
              className="textarea"
              rows={3}
              maxLength={200}
              placeholder="写一句想说的话…"
              value={signature}
              onChange={(e) => setSignature(e.target.value)}
            />
          </Field>

          <div className="row-gap">
            <Button type="submit" variant="primary" disabled={savingProfile}>
              {savingProfile ? '保存中…' : '保存资料'}
            </Button>
          </div>
        </form>
      </div>

      {/* ---------- 安全（跳二级页） ---------- */}
      <div className="card">
        <div className="card-head">
          <div>
            <h3>账号安全</h3>
          </div>
        </div>
        <div className="row-gap" style={{ flexWrap: 'wrap' }}>
          <Link to={`/user/${u.id}/password`} className="btn">
            修改密码
          </Link>
        </div>
      </div>

      {/* ---------- 账号信息（只读） ---------- */}
      <div className="card">
        <div className="card-head">
          <h3>账号信息</h3>
        </div>
        <div className="stack-s">
          <div className="profile-kv">
            <span className="k">用户名</span>
            <span className="v mono">{u.username}</span>
          </div>
          <div className="profile-kv">
            <span className="k">邮箱</span>
            <span className="v">{u.email || '—'}</span>
          </div>
          <div className="profile-kv">
            <span className="k">UID</span>
            <span className="v mono">{u.id}</span>
          </div>
          <div className="profile-kv">
            <span className="k">角色</span>
            <span className="v">{u.role === 'admin' ? '管理员' : '普通用户'}</span>
          </div>
          <div className="profile-kv">
            <span className="k">注册于</span>
            <span className="v">{formatDate(u.created_at)}</span>
          </div>
        </div>
      </div>
    </div>
  )
}
