import { useState } from 'react'
import { Check, Loader2, Sparkles } from 'lucide-react'
import { DIFFICULTY_OPTIONS, type DifficultyTier } from '../lib/difficulty'
import { saveDifficultyPreference, skipOnboarding } from '../lib/auth'
import { toast } from '../lib/toast'

export default function OnboardingModal() {
  const [selected, setSelected] = useState<DifficultyTier>('intermediate')
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    if (busy) return
    setBusy(true)
    try {
      await saveDifficultyPreference(selected)
      toast('已为你定制推送难度，随时可在设置中调整')
    } catch (err) {
      toast(err instanceof Error ? err.message : '保存失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  const handleSkip = async () => {
    if (busy) return
    setBusy(true)
    try {
      await skipOnboarding()
    } catch (err) {
      toast(err instanceof Error ? err.message : '跳过失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="onboarding-backdrop" role="dialog" aria-modal="true" aria-label="选择每日推送难度">
      <div className="onboarding-card anim-in">
        <div className="onboarding-card__badge">
          <Sparkles size={14} aria-hidden />
          <span>个性化学习设置</span>
        </div>
        <h1 className="onboarding-card__title">选择适合你的推送难度</h1>
        <p className="onboarding-card__desc">
          每天 09:00 将按你选择的水平推送对应的短语与单词，后续可随时在「设置」或首页切换。
        </p>

        <div className="onboarding-options" role="radiogroup" aria-label="每日推送难度">
          {DIFFICULTY_OPTIONS.map((option) => {
            const active = selected === option.tier
            return (
              <button
                key={option.tier}
                type="button"
                role="radio"
                aria-checked={active}
                className={`onboarding-option${active ? ' is-active' : ''}`}
                disabled={busy}
                onClick={() => setSelected(option.tier)}
              >
                <div className="onboarding-option__head">
                  <div className="onboarding-option__titles">
                    <span className={`difficulty-pill is-${option.tier}`}>{option.cefr}</span>
                    <strong>{option.label}</strong>
                  </div>
                  <span className={`onboarding-option__check${active ? ' is-active' : ''}`} aria-hidden>
                    {active && <Check size={14} strokeWidth={2.5} />}
                  </span>
                </div>
                <p className="onboarding-option__summary">{option.summary}</p>
                <div className="onboarding-option__samples">
                  {option.samples.map((sample) => (
                    <span key={sample} className="onboarding-sample">{sample}</span>
                  ))}
                </div>
              </button>
            )
          })}
        </div>

        <div className="onboarding-actions">
          <button
            type="button"
            className="btn btn-primary btn-block btn-lg"
            disabled={busy}
            onClick={() => void submit()}
          >
            {busy ? <Loader2 size={16} className="spin" /> : '确认并开始学习'}
          </button>
          <button
            type="button"
            className="onboarding-skip"
            disabled={busy}
            onClick={() => void handleSkip()}
          >
            先跳过（默认中级 B1–B2）
          </button>
        </div>
      </div>
    </div>
  )
}
