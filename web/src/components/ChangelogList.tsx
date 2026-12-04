import { useEffect, useState } from 'react'
import { History, Rocket } from 'lucide-react'
import { adminApi } from '../lib/adminApi'
import { APP_CHANGELOG } from '../lib/changelog'
import { compareSemver } from '../lib/releaseNotes'
import type { AdminAppReleaseConfig } from '../types/admin'

/** Full release history for the administrator-only system settings panel, gated by live OTA version when configured. */
export default function ChangelogList({
  onOpenAppRelease,
}: {
  onOpenAppRelease?: () => void
}) {
  const [releaseConfig, setReleaseConfig] = useState<AdminAppReleaseConfig | null>(null)

  useEffect(() => {
    let cancelled = false
    adminApi
      .get<AdminAppReleaseConfig>('/admin/app-release')
      .then((cfg) => {
        if (!cancelled) setReleaseConfig(cfg)
      })
      .catch(() => {
        /* Unmocked or offline test environments fall back cleanly to APP_CHANGELOG. */
      })
    return () => {
      cancelled = true
    }
  }, [])

  const liveOtaVersion = releaseConfig?.ota?.version?.trim() || null
  const visibleEntries = liveOtaVersion
    ? APP_CHANGELOG.filter((entry) => compareSemver(entry.version, liveOtaVersion) <= 0)
    : APP_CHANGELOG
  const unpublishedCodeEntry = liveOtaVersion
    ? APP_CHANGELOG.find((entry) => compareSemver(entry.version, liveOtaVersion) > 0) ?? null
    : null
  const pendingVersion = releaseConfig?.pending_ota?.version?.trim() || unpublishedCodeEntry?.version || null

  return (
    <section className="card card--md changelog-card" aria-labelledby="admin-changelog-title">
      <div className="admin-form__head">
        <span className="row" style={{ gap: 8 }}>
          <History size={16} aria-hidden />
          <span id="admin-changelog-title">更新日志</span>
        </span>
        <span className="hint">共 {visibleEntries.length} 个版本</span>
      </div>
      {liveOtaVersion && pendingVersion && (
        <div className="changelog-pending-notice" role="status">
          <div className="changelog-pending-notice__text">
            <strong>待发布版本 v{pendingVersion}：</strong>
            当前代码已部署但尚未正式推送给用户；前往「热更新发布」填写用户更新日志并点击「正式发布热更新」后，此处与设置页将同步更新为 v{pendingVersion}。
          </div>
          {onOpenAppRelease && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={onOpenAppRelease}
            >
              <Rocket size={14} aria-hidden /> 前往热更新发布
            </button>
          )}
        </div>
      )}
      <div className="changelog-list">
        {visibleEntries.map((entry) => (
          <article className="changelog-item" key={entry.version}>
            <div className="changelog-item__head">
              <span className="changelog-item__ver">v{entry.version}</span>
              <span className="changelog-item__date">{entry.date}</span>
            </div>
            <div className="changelog-item__summary">{entry.summary}</div>
          </article>
        ))}
      </div>
    </section>
  )
}
