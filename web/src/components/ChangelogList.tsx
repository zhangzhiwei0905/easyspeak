import { History } from 'lucide-react'
import { APP_CHANGELOG } from '../lib/changelog'

/** Full release history for the administrator-only system settings panel. */
export default function ChangelogList() {
  return (
    <section className="card card--md changelog-card" aria-labelledby="admin-changelog-title">
      <div className="admin-form__head">
        <span className="row" style={{ gap: 8 }}>
          <History size={16} aria-hidden />
          <span id="admin-changelog-title">更新日志</span>
        </span>
        <span className="hint">共 {APP_CHANGELOG.length} 个版本</span>
      </div>
      <div className="changelog-list">
        {APP_CHANGELOG.map((entry) => (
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
