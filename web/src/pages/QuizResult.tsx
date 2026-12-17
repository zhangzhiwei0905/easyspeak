import { useLocation, useNavigate } from 'react-router-dom'
import type { QuizQuestion, QuizResult } from '../types/api'
import { backTo } from '../lib/navigation'
import { clearAllQuizDrafts } from '../lib/quizStorage'
import QuizResultBoard from '../components/QuizResultBoard'

interface QuizResultLocationState {
  result?: QuizResult
  mode?: string
  category?: string
  count?: number
  from?: string
  durationSeconds?: number
  questions?: QuizQuestion[]
}

export default function QuizResult() {
  const location = useLocation()
  return <QuizResultView key={location.key} />
}

function QuizResultView() {
  const navigate = useNavigate()
  const location = useLocation()
  const state = location.state as QuizResultLocationState | null
  const result = state?.result
  const wrongCount = result
    ? (result.details.length > 0
      ? result.details.filter((d) => !d.correct).length
      : Math.max(0, result.total - result.correct))
    : 0

  const handleReplay = () => {
    const mode = !state?.mode || state.mode === 'lightning' ? 'random' : state.mode
    const category = state?.category
    const count = state?.count
    clearAllQuizDrafts()
    navigate(
      `/quiz-play?mode=${mode}${count ? `&count=${count}` : ''}${category ? `&category=${category}` : ''}`,
      { state: state?.from ? { from: state.from } : undefined, replace: true },
    )
  }

  const handleRetryWrongs = () => {
    clearAllQuizDrafts()
    navigate('/quiz-play?mode=wrong_review', {
      state: { from: state?.from ?? '/practice/quiz' },
      replace: true,
    })
  }

  return (
    <QuizResultBoard
      variant="quiz"
      navTitle="测验结果"
      navFallback="/practice/quiz"
      result={result}
      durationSeconds={state?.durationSeconds}
      questions={state?.questions}
      actions={(
        <>
          <button type="button" className="btn btn-primary btn-block btn-lg" onClick={handleReplay}>
            再来一轮
          </button>
          {wrongCount > 0 && state?.mode !== 'wrong_review' && (
            <button type="button" className="btn btn-outline btn-block" onClick={handleRetryWrongs}>
              错题再练 ({wrongCount})
            </button>
          )}
          <button
            type="button"
            className="btn btn-outline btn-block"
            onClick={() => backTo(navigate, location, '/practice/quiz')}
          >
            返回测验中心
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-block"
            onClick={() => backTo(navigate, location, '/')}
          >
            回首页
          </button>
        </>
      )}
    />
  )
}
