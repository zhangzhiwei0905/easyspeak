import { useNavigate } from 'react-router-dom'
import { Flame, ChevronRight, Award } from 'lucide-react'
import { api } from '../lib/api'
import { useApi } from '../hooks/useApi'
import type { ProgressSummary, Achievement } from '../types/api'
import { storage } from '../lib/api'
import { LoadingDots } from '../components/States'

export default function Profile() {
  const navigate = useNavigate()
  const summary = useApi<ProgressSummary>(() => api.get<ProgressSummary>('/review/progress/summary'), [])
  const achievements = useApi<{ achievements: Achievement[] }>(
    () => api.get<{ achievements: Achievement[] }>('/user/achievements'),
    [],
  )

  const s = summary.data
  const openid = storage.getAccessCode() ? 'z' : 'e'
  const unlocked = achievements.data?.achievements.filter((a) => a.unlocked).length ?? 0

  const groups = (achievements.data?.achievements ?? []).reduce<Record<string, Achievement[]>>(
    (acc, a) => {
      ;(acc[a.category_zh] ||= []).push(a)
      return acc
    },
    {},
  )

  return (
    <div className="page">
      <div className="me-header">
        <span className="me-header__avatar">{openid.toUpperCase()}</span>
        <div>
          <div className="me-header__name">英语学习者</div>
          <div className="me-header__desc">每天进步一点点</div>
        </div>
      </div>

      {summary.loading && <LoadingDots />}

      {s && (
        <div className="card">
          <div className="section-title section-title--plain" style={{ fontSize: 14.5 }}>
            学习统计
          </div>
          <div className="stat-hero">
            <span className="stat-hero__icon">
              <Flame size={21} />
            </span>
            <div>
              <div className="muted" style={{ fontSize: 12 }}>连续学习</div>
              <div className="row" style={{ gap: 5 }}>
                <span className="stat-hero__val">{s.active_streak_days || s.study_streak}</span>
                <span className="muted" style={{ fontSize: 13 }}>天</span>
              </div>
              <div className="hint" style={{ fontSize: 11 }}>
                累计学习 {s.total_study_days} 天
              </div>
            </div>
          </div>
          <div className="stat-strip">
            <div className="stat-strip__cell">
              <div className="stat-strip__val">{s.mastered_phrases}</div>
              <div className="stat-strip__label">短语</div>
            </div>
            <div className="stat-strip__cell">
              <div className="stat-strip__val">{s.mastered_words}</div>
              <div className="stat-strip__label">单词</div>
            </div>
            <div className="stat-strip__cell">
              <div className="stat-strip__val">{s.total_quiz}</div>
              <div className="stat-strip__label">答题</div>
            </div>
            <div className="stat-strip__cell">
              <div className="stat-strip__val">
                {Math.round(s.avg_accuracy)}
                <span style={{ fontSize: 11 }}>%</span>
              </div>
              <div className="stat-strip__label">正确率</div>
            </div>
          </div>
        </div>
      )}

      {achievements.data && (
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <div className="section-title section-title--plain" style={{ fontSize: 14.5 }}>
              <Award size={16} /> 成就徽章
            </div>
            <span className="hint mono" style={{ fontSize: 12 }}>
              {unlocked}/{achievements.data.achievements.length}
            </span>
          </div>
          {Object.entries(groups).map(([cat, list]) => (
            <div key={cat} style={{ marginTop: 12 }}>
              <div className="hint" style={{ fontSize: 11, marginBottom: 4 }}>{cat}</div>
              <div className="ach-grid">
                {list.map((a) => (
                  <div key={a.id} className={`ach-cell${a.unlocked ? '' : ' is-locked'}`}>
                    <span className="ach-cell__icon">{a.icon}</span>
                    <div className="ach-cell__name">{a.name}</div>
                    <div className={`ach-cell__state${a.unlocked ? ' is-on' : ''}`}>
                      {a.unlocked ? '已解锁' : '未解锁'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <button className="setting-row" onClick={() => navigate('/settings')}>
        <span className="grow">设置</span>
        <ChevronRight size={17} className="hint" />
      </button>

      <div className="version-info">
        <b>EasySpeak Web</b> v1.0.0
        <br />
        Made for English Learners
      </div>
    </div>
  )
}
