import { useEffect, useRef, useState } from 'react'
import { Check, Loader2 } from 'lucide-react'
import {
  DIFFICULTY_OPTIONS,
  LEARNING_SCENARIOS,
  SURVEY_VERSION,
  type DifficultyTier,
  type LearningScenarioId,
} from '../lib/difficulty'
import { saveDifficultyPreference, skipOnboarding } from '../lib/auth'
import { trackFunnel } from '../lib/funnel'
import { toast } from '../lib/toast'

type SampleTheme = 'daily' | 'work'

interface SampleCardItem {
  tier: DifficultyTier
  cefr: string
  label: string
  phrases: Array<{ en: string; zh: string; ex: string }>
  words: string
}

const SAMPLE_SETS: Record<SampleTheme, SampleCardItem[]> = {
  daily: [
    {
      tier: 'beginner',
      cefr: 'A1–A2',
      label: '初级 · 简单直白，张嘴就能说',
      phrases: [
        { en: 'get together', zh: '聚一聚', ex: "Let's get together for coffee this Sunday." },
        { en: 'up to you', zh: '你来定 / 随你', ex: "Pizza or noodles? It's up to you." },
      ],
      words: 'weekend（周末）· nearby（附近的）· order（点餐）',
    },
    {
      tier: 'intermediate',
      cefr: 'B1–B2',
      label: '中级 · 自然地道，告别中式表达',
      phrases: [
        { en: 'catch up', zh: '聚聚叙旧 / 聊聊近况', ex: "It's been ages — let's catch up over dinner soon." },
        { en: 'play it by ear', zh: '到时候再看 / 见机行事', ex: "We don't need a strict plan — let's play it by ear." },
      ],
      words: 'cozy（温馨舒适）· flexible（灵活的）· recommend（推荐）',
    },
    {
      tier: 'advanced',
      cefr: 'C1–C2',
      label: '高级 · 细腻传神，母语级语感',
      phrases: [
        { en: 'take a rain check', zh: '这次去不了，改天补约', ex: "I'm swamped tonight — mind if I take a rain check on dinner?" },
        { en: 'off the beaten path', zh: '小众不落俗套的好去处', ex: "Let's skip the crowded spots and try somewhere off the beaten path." },
      ],
      words: 'spontaneous（随性即兴的）· unwind（彻底放松）· ambiance（环境氛围）',
    },
  ],
  work: [
    {
      tier: 'beginner',
      cefr: 'A1–A2',
      label: '初级 · 简单清楚，把事说明白',
      phrases: [
        { en: 'quick update', zh: '简短同步一下', ex: "Here's a quick update on our plan." },
        { en: 'take a look', zh: '看一下', ex: 'Could you take a look at this file?' },
      ],
      words: 'meeting（会议）· plan（计划）· report（报告）',
    },
    {
      tier: 'intermediate',
      cefr: 'B1–B2',
      label: '中级 · 流畅稳妥的职场沟通',
      phrases: [
        { en: 'on the same page', zh: '信息对齐 / 达成一致', ex: "Let's make sure we're on the same page before we start." },
        { en: 'push back', zh: '推迟 / 往后延', ex: 'We may need to push back the launch until next Friday.' },
      ],
      words: 'deadline（截止日期）· feedback（反馈）· priority（优先级）',
    },
    {
      tier: 'advanced',
      cefr: 'C1–C2',
      label: '高级 · 委婉博弈与精准表达',
      phrases: [
        { en: "play devil's advocate", zh: '故意唱反调帮忙挑刺', ex: "Let me play devil's advocate — are we sure this timeline is realistic?" },
        { en: 'read between the lines', zh: '听出弦外之音', ex: "Reading between the lines, the client isn't ready to commit just yet." },
      ],
      words: 'consensus（共识）· trade-off（权衡取舍）· feasible（可行的）',
    },
  ],
}

export default function OnboardingModal({
  onComplete,
}: {
  onComplete?: (tier: DifficultyTier) => void
} = {}) {
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [scenes, setScenes] = useState<LearningScenarioId[]>([])
  const [sampleTheme, setSampleTheme] = useState<SampleTheme>('daily')
  const [chosenSampleTier, setChosenSampleTier] = useState<DifficultyTier>('intermediate')
  const [selected, setSelected] = useState<DifficultyTier>('intermediate')
  const [busy, setBusy] = useState(false)
  const cardRef = useRef<HTMLDivElement>(null)
  const viewedTracked = useRef(false)

  useEffect(() => {
    if (viewedTracked.current) return
    viewedTracked.current = true
    trackFunnel('onboarding_viewed', { metadata: { step: 1 } })
  }, [])

  useEffect(() => {
    cardRef.current?.scrollTo({ top: 0 })
  }, [step])

  const toggleScene = (id: LearningScenarioId) => {
    setScenes((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  const chooseSample = (tier: DifficultyTier) => {
    setChosenSampleTier(tier)
    setSelected(tier)
  }

  const submit = async () => {
    if (busy) return
    setBusy(true)
    try {
      await saveDifficultyPreference(selected, {
        learningScenarios: scenes,
        surveyVersion: SURVEY_VERSION,
      })
      trackFunnel('onboarding_completed', { metadata: { difficulty: selected } })
      toast('已为你初始化每日推送难度，后续可在设置中修改')
      onComplete?.(selected)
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
      <div ref={cardRef} className="onboarding-card anim-in">
        <div className="onboarding-progress">
          <div className="onboarding-progress__meta">
            <span className="onboarding-progress__tag">EasySpeak 个性化分级推送 · 约 20 秒</span>
            <span className="onboarding-progress__step">{step} / 3</span>
          </div>
          <div className="onboarding-progress__track" aria-hidden>
            <div className="onboarding-progress__fill" style={{ width: `${(step / 3) * 100}%` }} />
          </div>
        </div>

        {step === 1 && (
          <div className="onboarding-step">
            <h1 className="onboarding-card__title">你平时最希望在哪类场景用上英语？</h1>
            <p className="onboarding-card__desc">
              可多选（有助于了解用户画像，不限制你收到的主题类型）
            </p>

            <div className="onboarding-scenes" role="group" aria-label="学习场景多选">
              {LEARNING_SCENARIOS.map((scene) => {
                const active = scenes.includes(scene.id)
                return (
                  <button
                    key={scene.id}
                    type="button"
                    aria-pressed={active}
                    className={`onboarding-scene${active ? ' is-active' : ''}`}
                    disabled={busy}
                    onClick={() => toggleScene(scene.id)}
                  >
                    <span className="onboarding-scene__body">
                      <strong>{scene.title}</strong>
                      <span>{scene.desc}</span>
                    </span>
                    <span className={`onboarding-scene__check${active ? ' is-active' : ''}`} aria-hidden>
                      {active && <Check size={13} strokeWidth={2.8} />}
                    </span>
                  </button>
                )
              })}
            </div>

            <div className="onboarding-footer">
              <button
                type="button"
                className="onboarding-skip"
                disabled={busy}
                onClick={() => void handleSkip()}
              >
                先跳过，默认中级
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => setStep(2)}
              >
                下一步：看看表达难度
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="onboarding-step">
            <div className="onboarding-step2-head">
              <h1 className="onboarding-card__title">读一读，哪组表达最符合你？</h1>
              <div className="onboarding-theme-switch" role="tablist" aria-label="试读主题">
                <button
                  type="button"
                  role="tab"
                  aria-selected={sampleTheme === 'daily'}
                  className={sampleTheme === 'daily' ? 'is-active' : undefined}
                  disabled={busy}
                  onClick={() => setSampleTheme('daily')}
                >
                  日常生活
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sampleTheme === 'work'}
                  className={sampleTheme === 'work' ? 'is-active' : undefined}
                  disabled={busy}
                  onClick={() => setSampleTheme('work')}
                >
                  职场会议
                </button>
              </div>
            </div>
            <p className="onboarding-card__desc">
              不用刻意考试，点选「读起来最顺手、又能学到一点新东西」的那一组：
            </p>

            <div className="onboarding-options" role="radiogroup" aria-label="表达难度试读">
              {SAMPLE_SETS[sampleTheme].map((item) => {
                const active = chosenSampleTier === item.tier
                return (
                  <button
                    key={item.tier}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`onboarding-option onboarding-sample-card${active ? ' is-active' : ''}`}
                    disabled={busy}
                    onClick={() => chooseSample(item.tier)}
                  >
                    <div className="onboarding-option__head">
                      <div className="onboarding-option__titles">
                        <span className={`difficulty-pill is-${item.tier}`}>{item.cefr}</span>
                        <strong>{item.label}</strong>
                      </div>
                      <span className={`onboarding-option__check${active ? ' is-active' : ''}`} aria-hidden>
                        {active && <Check size={14} strokeWidth={2.5} />}
                      </span>
                    </div>
                    <div className="onboarding-sample-card__phrases">
                      {item.phrases.map((ph) => (
                        <div key={ph.en} className="onboarding-sample-card__phrase">
                          <div>
                            <strong>{ph.en}</strong>
                            <span> — {ph.zh}</span>
                          </div>
                          <div className="onboarding-sample-card__ex">{ph.ex}</div>
                        </div>
                      ))}
                      <div className="onboarding-sample-card__words">词汇参考：{item.words}</div>
                    </div>
                  </button>
                )
              })}
            </div>

            <div className="onboarding-footer">
              <button
                type="button"
                className="btn btn-outline"
                disabled={busy}
                onClick={() => setStep(1)}
              >
                上一步
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => setStep(3)}
              >
                查看我的推荐等级
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="onboarding-step">
            <h1 className="onboarding-card__title">确认你的每日推送难度</h1>
            <p className="onboarding-card__desc">
              根据刚才的选择为你推荐以下档位，你也可以直接切换成任意难度：
            </p>

            <div className="onboarding-options" role="radiogroup" aria-label="每日推送难度">
              {DIFFICULTY_OPTIONS.map((option) => {
                const active = selected === option.tier
                const recommended = chosenSampleTier === option.tier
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
                        {recommended && <span className="onboarding-rec-badge">测评推荐</span>}
                      </div>
                      <span className={`onboarding-option__check${active ? ' is-active' : ''}`} aria-hidden>
                        {active && <Check size={14} strokeWidth={2.5} />}
                      </span>
                    </div>
                    <p className="onboarding-option__summary">{option.summary}</p>
                  </button>
                )
              })}
            </div>

            <div className="onboarding-rules">
              <div className="onboarding-rules__title">生效规则说明</div>
              <ul>
                <li>首次填写确认后立即初始化偏好；之后可在「设置」随时修改。</li>
                <li>修改完成后，将从<strong>次日 09:00</strong>起按新难度为你推送每日课程。</li>
                <li>若部分历史日期暂未生成该难度版本，系统会自动展示可用版本确保不断档。</li>
              </ul>
            </div>

            <div className="onboarding-footer">
              <button
                type="button"
                className="btn btn-outline"
                disabled={busy}
                onClick={() => setStep(2)}
              >
                上一步
              </button>
              <button
                type="button"
                className="btn btn-primary onboarding-footer__grow"
                disabled={busy}
                onClick={() => void submit()}
              >
                {busy ? <Loader2 size={16} className="spin" /> : '确认并完成设置'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}