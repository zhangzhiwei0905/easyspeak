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

type SampleTheme = 'drama' | 'work'

interface SampleCardItem {
  tier: DifficultyTier
  cefr: string
  label: string
  phrases: Array<{ en: string; zh: string; ex: string }>
  words: string
}

const SAMPLE_SETS: Record<SampleTheme, SampleCardItem[]> = {
  drama: [
    {
      tier: 'beginner',
      cefr: 'A1–A2',
      label: '初级 · 能直接开口的短表达',
      phrases: [
        { en: 'no spoilers', zh: '别剧透', ex: "No spoilers, please — I'm only on episode two." },
        { en: 'worth watching', zh: '值得一看', ex: 'This movie is really worth watching with your family.' },
      ],
      words: 'episode（一集）· plot（剧情）· ending（结局）',
    },
    {
      tier: 'intermediate',
      cefr: 'B1–B2',
      label: '中级 · 自然地道的剧评表达',
      phrases: [
        { en: 'suspend disbelief', zh: '暂时放下怀疑去沉浸剧情', ex: 'If you suspend disbelief for two hours, the film is a wild ride.' },
        { en: 'an ensemble cast', zh: '群戏阵容', ex: 'The show boasts an ensemble cast where every character shines.' },
      ],
      words: 'protagonist（主角）· foreshadowing（伏笔）· underrated（被低估）',
    },
    {
      tier: 'advanced',
      cefr: 'C1–C2',
      label: '高级 · 母语级犀利点评与修辞',
      phrases: [
        { en: 'jump the shark', zh: '剧集质量开始走下坡路', ex: 'Fans argue the series jumped the shark once the showrunner left.' },
        { en: 'live up to the hype', zh: '达到宣传造势的水准', ex: 'Critics ask whether the finale can live up to the hype.' },
      ],
      words: 'contrived（生硬拼凑）· nuanced（细腻有层次）· cathartic（酣畅淋漓）',
    },
  ],
  work: [
    {
      tier: 'beginner',
      cefr: 'A1–A2',
      label: '初级 · 简单清楚地说明白',
      phrases: [
        { en: 'on the same page', zh: '达成一致 / 同步情况', ex: 'Let us make sure everyone is on the same page before we start.' },
        { en: 'follow up on', zh: '跟进某事', ex: 'I will follow up on the client email tomorrow morning.' },
      ],
      words: 'agenda（议程）· schedule（日程）· deadline（截止日期）',
    },
    {
      tier: 'intermediate',
      cefr: 'B1–B2',
      label: '中级 · 稳妥流畅的职场沟通',
      phrases: [
        { en: 'meet someone halfway', zh: '各退一步 / 折中协商', ex: 'We can meet the supplier halfway on the delivery timeline.' },
        { en: 'put something on hold', zh: '暂时搁置', ex: 'Let us put the redesign on hold until Q2 budget is approved.' },
      ],
      words: 'deliverable（交付物）· bottleneck（瓶颈）· align（对齐）',
    },
    {
      tier: 'advanced',
      cefr: 'C1–C2',
      label: '高级 · 高阶协商与委婉博弈',
      phrases: [
        { en: "play devil's advocate", zh: '故意唱反调帮忙挑刺', ex: "Let me play devil's advocate and test our pricing assumption." },
        { en: 'read between the lines', zh: '听出弦外之音', ex: 'Reading between the lines, legal is hesitant to sign off today.' },
      ],
      words: 'caveat（限制条件）· leverage（筹码/撬动）· ambiguity（模糊地带）',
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
  const [sampleTheme, setSampleTheme] = useState<SampleTheme>('drama')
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
                  aria-selected={sampleTheme === 'drama'}
                  className={sampleTheme === 'drama' ? 'is-active' : undefined}
                  disabled={busy}
                  onClick={() => setSampleTheme('drama')}
                >
                  追剧聊剧情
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