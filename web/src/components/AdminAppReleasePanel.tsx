import { useState } from 'react'
import { Download, Eye, RefreshCw, RotateCcw, Rocket, Save, Trash2 } from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import { useAdminApi } from '../hooks/useAdminApi'
import { formatDateTime } from '../lib/format'
import { toast as showToast } from '../lib/toast'
import { Confirm } from './Toast'
import { ErrorState, LoadingDots } from './States'
import MobileUpdateModal from './MobileUpdateModal'
import type { AdminAppReleaseConfig } from '../types/admin'

const MAX_RELEASE_NOTES_CHARS = 2000

interface PreviewTarget {
  kind: 'ota' | 'native'
  version: string
  notes: string
  mandatory: boolean
  platform?: 'ios' | 'android'
}

function formatBundleSize(sizeBytes?: number | null): string {
  if (!sizeBytes || sizeBytes <= 0) return '—'
  if (sizeBytes < 1024 * 1024) return `${(sizeBytes / 1024).toFixed(1)} KB`
  return `${(sizeBytes / (1024 * 1024)).toFixed(2)} MB`
}

export default function AdminAppReleasePanel() {
  const { data, loading, error, refresh } = useAdminApi<AdminAppReleaseConfig>(
    () => adminApi.get<AdminAppReleaseConfig>('/admin/app-release'),
    [],
  )

  const [pendingNotesDraft, setPendingNotesDraft] = useState<string | null>(null)
  const [pendingMinVersionDraft, setPendingMinVersionDraft] = useState<string | null>(null)
  const [pendingMinBuildDraft, setPendingMinBuildDraft] = useState<string | null>(null)
  const [pendingMandatoryDraft, setPendingMandatoryDraft] = useState<boolean | null>(null)

  const [otaNotesDraft, setOtaNotesDraft] = useState<string | null>(null)
  const [otaMinNativeVersionDraft, setOtaMinNativeVersionDraft] = useState<string | null>(null)
  const [otaMinNativeBuildDraft, setOtaMinNativeBuildDraft] = useState<string | null>(null)
  const [otaMandatoryDraft, setOtaMandatoryDraft] = useState<boolean | null>(null)

  const [iosNotesDraft, setIosNotesDraft] = useState<string | null>(null)
  const [iosForceDraft, setIosForceDraft] = useState<boolean | null>(null)
  const [androidNotesDraft, setAndroidNotesDraft] = useState<string | null>(null)
  const [androidForceDraft, setAndroidForceDraft] = useState<boolean | null>(null)

  const [saving, setSaving] = useState<string | null>(null)
  const [previewTarget, setPreviewTarget] = useState<PreviewTarget | null>(null)
  const [confirmAction, setConfirmAction] = useState<'publish' | 'discard' | 'rollback' | null>(null)

  const clearDrafts = () => {
    setPendingNotesDraft(null)
    setPendingMinVersionDraft(null)
    setPendingMinBuildDraft(null)
    setPendingMandatoryDraft(null)
    setOtaNotesDraft(null)
    setOtaMinNativeVersionDraft(null)
    setOtaMinNativeBuildDraft(null)
    setOtaMandatoryDraft(null)
    setIosNotesDraft(null)
    setIosForceDraft(null)
    setAndroidNotesDraft(null)
    setAndroidForceDraft(null)
  }

  const pendingOta = data?.pending_ota ?? null
  const ota = data?.ota ?? null
  const previousOta = data?.previous_ota ?? null
  const ios = data?.ios ?? null
  const android = data?.android ?? null

  const effectivePendingNotes = pendingNotesDraft ?? pendingOta?.notes ?? ''
  const effectivePendingMinVersion = pendingMinVersionDraft ?? pendingOta?.min_native_version ?? '0.26.1'
  const effectivePendingMinBuild = pendingMinBuildDraft ?? String(pendingOta?.min_native_build ?? 4)
  const effectivePendingMandatory = pendingMandatoryDraft ?? Boolean(pendingOta?.mandatory)
  const pendingDirty = Boolean(
    pendingOta && (
      effectivePendingNotes !== (pendingOta.notes ?? '')
      || effectivePendingMinVersion.trim() !== pendingOta.min_native_version
      || effectivePendingMinBuild.trim() !== String(pendingOta.min_native_build)
      || effectivePendingMandatory !== Boolean(pendingOta.mandatory)
    ),
  )

  const effectiveOtaNotes = otaNotesDraft ?? ota?.notes ?? ''
  const effectiveOtaMinNativeVersion = otaMinNativeVersionDraft ?? ota?.min_native_version ?? '0.26.1'
  const effectiveOtaMinNativeBuild = otaMinNativeBuildDraft ?? String(ota?.min_native_build ?? 4)
  const effectiveOtaMandatory = otaMandatoryDraft ?? Boolean(ota?.mandatory)
  const otaDirty = Boolean(
    ota && (
      effectiveOtaNotes !== (ota.notes ?? '')
      || effectiveOtaMinNativeVersion.trim() !== ota.min_native_version
      || effectiveOtaMinNativeBuild.trim() !== String(ota.min_native_build)
      || effectiveOtaMandatory !== Boolean(ota.mandatory)
    ),
  )

  const effectiveIosNotes = iosNotesDraft ?? ios?.notes ?? ''
  const effectiveIosForce = iosForceDraft ?? Boolean(ios?.force_update)
  const iosDirty = Boolean(
    ios && (effectiveIosNotes !== (ios.notes ?? '') || effectiveIosForce !== Boolean(ios.force_update)),
  )

  const effectiveAndroidNotes = androidNotesDraft ?? android?.notes ?? ''
  const effectiveAndroidForce = androidForceDraft ?? Boolean(android?.force_update)
  const androidDirty = Boolean(
    android && (effectiveAndroidNotes !== (android.notes ?? '') || effectiveAndroidForce !== Boolean(android.force_update)),
  )

  const parseBuildNumber = (raw: string): number | null => {
    const buildNum = Number.parseInt(raw.trim(), 10)
    if (!Number.isFinite(buildNum) || buildNum < 1) {
      showToast('最低原生构建号须为正整数')
      return null
    }
    return buildNum
  }

  const savePendingDraft = async () => {
    if (!data || !pendingOta || saving) return
    const minVer = effectivePendingMinVersion.trim()
    if (!minVer) {
      showToast('最低原生版本号不能为空')
      return
    }
    const buildNum = parseBuildNumber(effectivePendingMinBuild)
    if (buildNum === null) return
    setSaving('pending-save')
    try {
      await adminApi.put<AdminAppReleaseConfig>('/admin/app-release', {
        ...data,
        pending_ota: {
          ...pendingOta,
          min_native_version: minVer,
          min_native_build: buildNum,
          notes: effectivePendingNotes.trim(),
          mandatory: effectivePendingMandatory,
        },
      })
      clearDrafts()
      refresh()
      showToast('草稿说明已暂存（暂未对手机用户生效）')
    } catch (e) {
      showToast(e instanceof Error ? e.message : '暂存草稿失败，请重试')
    } finally {
      setSaving(null)
    }
  }

  const publishPending = async () => {
    if (!pendingOta || saving) return
    const cleanedNotes = effectivePendingNotes.trim()
    if (!cleanedNotes) {
      showToast('请填写面向用户的更新日志后再正式发布')
      return
    }
    const minVer = effectivePendingMinVersion.trim()
    if (!minVer) {
      showToast('最低原生版本号不能为空')
      return
    }
    const buildNum = parseBuildNumber(effectivePendingMinBuild)
    if (buildNum === null) return

    setConfirmAction(null)
    setSaving('pending-publish')
    try {
      await adminApi.post<AdminAppReleaseConfig>('/admin/app-release/ota/publish', {
        notes: cleanedNotes,
        min_native_version: minVer,
        min_native_build: buildNum,
        mandatory: effectivePendingMandatory,
      })
      clearDrafts()
      refresh()
      showToast(`热更新 v${pendingOta.version} 已正式发布，手机客户端即将收到更新`)
    } catch (e) {
      showToast(e instanceof Error ? e.message : '发布失败，请重试')
    } finally {
      setSaving(null)
    }
  }

  const discardPending = async () => {
    if (!pendingOta || saving) return
    setConfirmAction(null)
    setSaving('pending-discard')
    try {
      await adminApi.del<AdminAppReleaseConfig>('/admin/app-release/ota/pending')
      clearDrafts()
      refresh()
      showToast('已丢弃待发布热更新草稿')
    } catch (e) {
      showToast(e instanceof Error ? e.message : '操作失败，请重试')
    } finally {
      setSaving(null)
    }
  }

  const rollbackOta = async () => {
    if (!previousOta || saving) return
    setConfirmAction(null)
    setSaving('rollback')
    try {
      await adminApi.post<AdminAppReleaseConfig>('/admin/app-release/ota/rollback')
      clearDrafts()
      refresh()
      showToast(`已将热更新回滚至 v${previousOta.version}`)
    } catch (e) {
      showToast(e instanceof Error ? e.message : '回滚失败，请重试')
    } finally {
      setSaving(null)
    }
  }

  const saveOta = async () => {
    if (!data || !ota || saving) return
    const minVer = effectiveOtaMinNativeVersion.trim()
    if (!minVer) {
      showToast('最低原生版本号不能为空')
      return
    }
    const buildNum = parseBuildNumber(effectiveOtaMinNativeBuild)
    if (buildNum === null) return
    setSaving('ota')
    try {
      await adminApi.put<AdminAppReleaseConfig>('/admin/app-release', {
        ...data,
        ota: {
          ...ota,
          min_native_version: minVer,
          min_native_build: buildNum,
          notes: effectiveOtaNotes.trim(),
          mandatory: effectiveOtaMandatory,
        },
      })
      clearDrafts()
      refresh()
      showToast('线上热更新说明已保存')
    } catch (e) {
      showToast(e instanceof Error ? e.message : '保存失败，请重试')
    } finally {
      setSaving(null)
    }
  }

  const saveNative = async (platform: 'ios' | 'android') => {
    if (!data || saving) return
    const current = platform === 'ios' ? ios : android
    if (!current) return
    const notes = (platform === 'ios' ? effectiveIosNotes : effectiveAndroidNotes).trim()
    const force = platform === 'ios' ? effectiveIosForce : effectiveAndroidForce
    setSaving(platform)
    try {
      await adminApi.put<AdminAppReleaseConfig>('/admin/app-release', {
        ...data,
        [platform]: {
          ...current,
          notes,
          force_update: force,
        },
      })
      clearDrafts()
      refresh()
      showToast(`${platform === 'ios' ? 'iOS' : 'Android'} 客户端更新说明已保存`)
    } catch (e) {
      showToast(e instanceof Error ? e.message : '保存失败，请重试')
    } finally {
      setSaving(null)
    }
  }

  return (
    <section className="admin-panel" aria-label="热更新发布">
      <div className="admin-panel__head">
        <div>
          <h2 className="admin-panel__title">热更新发布</h2>
          <p className="admin-panel__sub">
            先上传草稿包 → 管理员编写用户更新日志并预览弹窗 → 点击「正式发布热更新」后才对手机用户生效
          </p>
        </div>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          onClick={() => {
            clearDrafts()
            refresh()
          }}
        >
          <RefreshCw size={14} /> 刷新
        </button>
      </div>

      {loading && !data && <LoadingDots />}
      {error && <ErrorState message={error} onRetry={refresh} />}

      {data && (
        <div className="admin-release-stack">
          {pendingOta && (
            <section className="card admin-release-card admin-release-card--pending" aria-label="待发布热更新草稿">
              <div className="admin-release-card__head">
                <div>
                  <h3 className="admin-card-title">
                    <Rocket size={16} aria-hidden /> 待发布热更新草稿
                  </h3>
                  <p className="muted" style={{ fontSize: 13 }}>
                    新包已上传且通过 SHA-256 校验，<strong>目前对线上用户完全不可见</strong>；填写下方更新日志并预览确认后即可一键正式发布。
                  </p>
                </div>
                <div className="admin-release-badges">
                  <span className="admin-release-status">待发布草稿</span>
                  <span className="admin-release-version">v{pendingOta.version}</span>
                </div>
              </div>

              <dl className="admin-release-facts">
                <div>
                  <dt>资源地址</dt>
                  <dd><code>{pendingOta.url}</code></dd>
                </div>
                <div>
                  <dt>包体积 / SHA-256</dt>
                  <dd>
                    {formatBundleSize(pendingOta.size_bytes)} · <code>{pendingOta.sha256.slice(0, 14)}…{pendingOta.sha256.slice(-8)}</code>
                  </dd>
                </div>
              </dl>

              <div className="admin-release-grid">
                <label className="admin-release-field">
                  <span>最低原生版本（min_native_version）</span>
                  <input
                    className="admin-input"
                    value={effectivePendingMinVersion}
                    onChange={(ev) => setPendingMinVersionDraft(ev.target.value)}
                    placeholder="例如 0.26.1"
                  />
                </label>
                <label className="admin-release-field">
                  <span>最低原生构建号（min_native_build）</span>
                  <input
                    className="admin-input"
                    type="number"
                    min={1}
                    value={effectivePendingMinBuild}
                    onChange={(ev) => setPendingMinBuildDraft(ev.target.value)}
                  />
                </label>
              </div>

              <label className="admin-release-check">
                <input
                  type="checkbox"
                  checked={effectivePendingMandatory}
                  onChange={(ev) => setPendingMandatoryDraft(ev.target.checked)}
                />
                <span>强制更新（弹窗不显示「稍后更新」，学习中也会提醒）</span>
              </label>

              <label className="admin-release-field">
                <div className="admin-release-field__head">
                  <span>面向用户的更新日志（正式发布必填，每行一条要点）</span>
                  <span className="muted" style={{ fontSize: 12 }}>
                    {effectivePendingNotes.length} / {MAX_RELEASE_NOTES_CHARS} 字
                  </span>
                </div>
                <textarea
                  className="admin-textarea admin-release-textarea"
                  rows={5}
                  maxLength={MAX_RELEASE_NOTES_CHARS}
                  value={effectivePendingNotes}
                  onChange={(ev) => setPendingNotesDraft(ev.target.value)}
                  placeholder={'示例：\n- 优化长按选词查释义体验，不再弹出系统查询框冲突\n- 统一各页面左上角返回按钮位置'}
                />
              </label>

              <div className="admin-release-actions admin-release-actions--split">
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={saving !== null}
                  onClick={() => setConfirmAction('discard')}
                >
                  <Trash2 size={14} /> 丢弃草稿
                </button>
                <div className="admin-release-actions__group">
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={saving !== null || !pendingDirty}
                    onClick={() => void savePendingDraft()}
                  >
                    <Save size={14} /> {saving === 'pending-save' ? '暂存中…' : '暂存草稿'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => setPreviewTarget({
                      kind: 'ota',
                      version: pendingOta.version,
                      notes: effectivePendingNotes,
                      mandatory: effectivePendingMandatory,
                    })}
                  >
                    <Eye size={14} /> 预览用户弹窗
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={saving !== null || !effectivePendingNotes.trim()}
                    onClick={() => setConfirmAction('publish')}
                  >
                    <Rocket size={14} /> {saving === 'pending-publish' ? '发布中…' : '正式发布热更新'}
                  </button>
                </div>
              </div>
            </section>
          )}

          <section className="card admin-release-card" aria-label="当前线上生效热更新">
            <div className="admin-release-card__head">
              <div>
                <h3 className="admin-card-title">
                  <Download size={16} aria-hidden /> 当前线上生效热更新
                </h3>
                <p className="muted" style={{ fontSize: 13 }}>
                  当前移动端 App 正在拉取的热更新版本与弹窗说明；可随时微调文案或回滚上一版。
                </p>
              </div>
              {ota && (
                <div className="admin-release-badges">
                  <span className="admin-release-status is-live">线上生效中</span>
                  <span className="admin-release-version">v{ota.version}</span>
                </div>
              )}
            </div>

            {!ota ? (
              <div className="admin-release-empty muted">
                当前尚无已生效的移动端 OTA 热更新包。通过部署脚本上传草稿（<code>python3 deploy/publish_ota.py ota --version X.Y.Z</code>）后，草稿会出现在上方卡片供填写日志与正式发布。
              </div>
            ) : (
              <>
                <dl className="admin-release-facts">
                  <div>
                    <dt>资源地址</dt>
                    <dd><code>{ota.url}</code></dd>
                  </div>
                  <div>
                    <dt>包体积 / SHA-256</dt>
                    <dd>
                      {formatBundleSize(ota.size_bytes)} · <code>{ota.sha256.slice(0, 14)}…{ota.sha256.slice(-8)}</code>
                    </dd>
                  </div>
                  <div>
                    <dt>发布时间</dt>
                    <dd>{ota.published_at ? formatDateTime(ota.published_at) : '—'}</dd>
                  </div>
                </dl>

                <div className="admin-release-grid">
                  <label className="admin-release-field">
                    <span>最低原生版本（min_native_version）</span>
                    <input
                      className="admin-input"
                      value={effectiveOtaMinNativeVersion}
                      onChange={(ev) => setOtaMinNativeVersionDraft(ev.target.value)}
                      placeholder="例如 0.26.1"
                    />
                  </label>
                  <label className="admin-release-field">
                    <span>最低原生构建号（min_native_build）</span>
                    <input
                      className="admin-input"
                      type="number"
                      min={1}
                      value={effectiveOtaMinNativeBuild}
                      onChange={(ev) => setOtaMinNativeBuildDraft(ev.target.value)}
                    />
                  </label>
                </div>

                <label className="admin-release-check">
                  <input
                    type="checkbox"
                    checked={effectiveOtaMandatory}
                    onChange={(ev) => setOtaMandatoryDraft(ev.target.checked)}
                  />
                  <span>强制更新（弹窗不显示「稍后更新」，学习中也会提醒）</span>
                </label>

                <label className="admin-release-field">
                  <div className="admin-release-field__head">
                    <span>当前线上更新日志（支持多行列表）</span>
                    <span className="muted" style={{ fontSize: 12 }}>
                      {effectiveOtaNotes.length} / {MAX_RELEASE_NOTES_CHARS} 字
                    </span>
                  </div>
                  <textarea
                    className="admin-textarea admin-release-textarea"
                    rows={4}
                    maxLength={MAX_RELEASE_NOTES_CHARS}
                    value={effectiveOtaNotes}
                    onChange={(ev) => setOtaNotesDraft(ev.target.value)}
                  />
                </label>

                {previousOta && (
                  <div className="admin-release-rollback">
                    <span>发现异常时可立即回退至上一已发布版本：<strong>v{previousOta.version}</strong></span>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={saving !== null}
                      onClick={() => setConfirmAction('rollback')}
                    >
                      <RotateCcw size={14} /> 回滚至 v{previousOta.version}
                    </button>
                  </div>
                )}

                <div className="admin-release-actions">
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => setPreviewTarget({
                      kind: 'ota',
                      version: ota.version,
                      notes: effectiveOtaNotes,
                      mandatory: effectiveOtaMandatory,
                    })}
                  >
                    <Eye size={14} /> 预览用户弹窗
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={saving !== null || !otaDirty}
                    onClick={() => void saveOta()}
                  >
                    <Save size={14} /> {saving === 'ota' ? '保存中…' : '保存线上说明'}
                  </button>
                </div>
              </>
            )}
          </section>

          {ios && (
            <section className="card admin-release-card" aria-label="iOS 原生客户端更新说明">
              <div className="admin-release-card__head">
                <div>
                  <h3 className="admin-card-title">iOS 原生版本说明</h3>
                  <p className="muted" style={{ fontSize: 13 }}>
                    最新原生版 v{ios.latest_version}（build {ios.latest_build}）· TestFlight / App Store
                  </p>
                </div>
                <span className="admin-release-version">v{ios.latest_version}</span>
              </div>
              <label className="admin-release-check">
                <input
                  type="checkbox"
                  checked={effectiveIosForce}
                  onChange={(ev) => setIosForceDraft(ev.target.checked)}
                />
                <span>强制要求升级原生客户端</span>
              </label>
              <label className="admin-release-field">
                <span>iOS 更新说明</span>
                <textarea
                  className="admin-textarea admin-release-textarea"
                  rows={3}
                  maxLength={MAX_RELEASE_NOTES_CHARS}
                  value={effectiveIosNotes}
                  onChange={(ev) => setIosNotesDraft(ev.target.value)}
                />
              </label>
              <div className="admin-release-actions">
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => setPreviewTarget({
                    kind: 'native',
                    platform: 'ios',
                    version: ios.latest_version,
                    notes: effectiveIosNotes,
                    mandatory: effectiveIosForce,
                  })}
                >
                  <Eye size={14} /> 预览弹窗
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={saving !== null || !iosDirty}
                  onClick={() => void saveNative('ios')}
                >
                  <Save size={14} /> {saving === 'ios' ? '保存中…' : '保存 iOS 说明'}
                </button>
              </div>
            </section>
          )}

          {android && (
            <section className="card admin-release-card" aria-label="Android 原生客户端更新说明">
              <div className="admin-release-card__head">
                <div>
                  <h3 className="admin-card-title">Android 原生版本说明</h3>
                  <p className="muted" style={{ fontSize: 13 }}>
                    最新原生版 v{android.latest_version}（build {android.latest_build}）
                  </p>
                </div>
                <span className="admin-release-version">v{android.latest_version}</span>
              </div>
              <label className="admin-release-check">
                <input
                  type="checkbox"
                  checked={effectiveAndroidForce}
                  onChange={(ev) => setAndroidForceDraft(ev.target.checked)}
                />
                <span>强制要求升级原生客户端</span>
              </label>
              <label className="admin-release-field">
                <span>Android 更新说明</span>
                <textarea
                  className="admin-textarea admin-release-textarea"
                  rows={3}
                  maxLength={MAX_RELEASE_NOTES_CHARS}
                  value={effectiveAndroidNotes}
                  onChange={(ev) => setAndroidNotesDraft(ev.target.value)}
                />
              </label>
              <div className="admin-release-actions">
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => setPreviewTarget({
                    kind: 'native',
                    platform: 'android',
                    version: android.latest_version,
                    notes: effectiveAndroidNotes,
                    mandatory: effectiveAndroidForce,
                  })}
                >
                  <Eye size={14} /> 预览弹窗
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={saving !== null || !androidDirty}
                  onClick={() => void saveNative('android')}
                >
                  <Save size={14} /> {saving === 'android' ? '保存中…' : '保存 Android 说明'}
                </button>
              </div>
            </section>
          )}
        </div>
      )}

      {previewTarget && (
        <MobileUpdateModal
          kind={previewTarget.kind}
          version={previewTarget.version}
          notes={previewTarget.notes}
          mandatory={previewTarget.mandatory}
          platform={previewTarget.platform}
          preview
          onConfirm={() => setPreviewTarget(null)}
          onDismiss={() => setPreviewTarget(null)}
        />
      )}

      {confirmAction === 'publish' && pendingOta && (
        <Confirm
          title={`确认正式发布热更新 v${pendingOta.version}？`}
          desc={
            <>
              发布后所有兼容的 iOS / Android 客户端在下次打开或切回前台时都会拉取该版本并弹出你编写的更新日志。
              {ota ? ` 原线上版本 v${ota.version} 将保留为可一键回滚版本。` : ''}
            </>
          }
          confirmText="确认正式发布"
          onConfirm={() => void publishPending()}
          onCancel={() => setConfirmAction(null)}
        />
      )}

      {confirmAction === 'discard' && pendingOta && (
        <Confirm
          title={`确认丢弃草稿 v${pendingOta.version}？`}
          desc="仅移除待发布草稿记录，不影响当前线上已发布版本。"
          confirmText="丢弃草稿"
          onConfirm={() => void discardPending()}
          onCancel={() => setConfirmAction(null)}
        />
      )}

      {confirmAction === 'rollback' && previousOta && (
        <Confirm
          title={`确认回滚至 v${previousOta.version}？`}
          desc="尚未更新的客户端将停止拉取当前版本，改为保持或使用上一版热更新包。"
          confirmText="确认回滚"
          onConfirm={() => void rollbackOta()}
          onCancel={() => setConfirmAction(null)}
        />
      )}
    </section>
  )
}
