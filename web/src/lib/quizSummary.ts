import type { Achievement, QuizQuestion, QuizResultItem } from '../types/api'
import { quizTypeMeta } from './format'
import { achievementProgress } from './achievementTiers'

export interface QuizEnrichedDetail extends QuizResultItem {
  num: number
  typeLabel: string
  typeTone: 'default' | 'listen' | 'reorder'
  ttsText: string | null
  meaningText: string | null
  explainLines: string[]
}

export interface QuizTypeBreakdown {
  type: string
  label: string
  correct: number
  total: number
  accuracy: number
  badge?: '优势项' | '薄弱项'
}

export interface QuizComputedSummary {
  enriched: QuizEnrichedDetail[]
  maxStreak: number
  phraseStats: { correct: number; total: number }
  wordStats: { correct: number; total: number }
  byType: QuizTypeBreakdown[]
  diagnosis: string
}

export function isPhraseQuestionType(type: string): boolean {
  return type.startsWith('phrase_') || type === 'meaning_to_phrase_choice'
}

function normalizeText(value?: string | null): string | null {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

export function computeQuizSummary(
  details: QuizResultItem[],
  questions?: QuizQuestion[],
  options?: { context?: 'quiz' | 'review' },
): QuizComputedSummary {
  const context = options?.context ?? 'quiz'
  const questionMap = new Map<string, QuizQuestion>()
  questions?.forEach((q) => {
    const key = `${q.question_type}:${q.question_id}`
    if (!questionMap.has(key)) questionMap.set(key, q)
  })

  let curStreak = 0
  let maxStreak = 0
  const phraseStats = { correct: 0, total: 0 }
  const wordStats = { correct: 0, total: 0 }
  const typeMap = new Map<string, { label: string; correct: number; total: number }>()

  const enriched: QuizEnrichedDetail[] = details.map((detail, index) => {
    const key = `${detail.question_type}:${detail.question_id}`
    const fallbackQ = questions?.[index]
    const matchedQ = questionMap.get(key)
      ?? (fallbackQ && fallbackQ.question_id === detail.question_id && fallbackQ.question_type === detail.question_type
        ? fallbackQ
        : undefined)

    const meta = quizTypeMeta(detail.question_type)
    const ttsText = normalizeText(detail.tts_text) ?? normalizeText(matchedQ?.tts_text) ?? null
    const meaningText = normalizeText(detail.meaning) ?? normalizeText(matchedQ?.meaning) ?? null

    const seen = new Set<string>()
    const exclude = new Set<string>(
      [meaningText, normalizeText(detail.correct_answer)].filter((v): v is string => !!v),
    )
    const explainLines: string[] = []
    for (const candidate of [detail.explanation, matchedQ?.explanation, detail.hint, matchedQ?.hint]) {
      const normalized = normalizeText(candidate)
      if (!normalized || seen.has(normalized) || exclude.has(normalized)) continue
      seen.add(normalized)
      explainLines.push(normalized)
    }

    if (detail.correct) {
      curStreak += 1
      if (curStreak > maxStreak) maxStreak = curStreak
    } else {
      curStreak = 0
    }

    if (isPhraseQuestionType(detail.question_type)) {
      phraseStats.total += 1
      if (detail.correct) phraseStats.correct += 1
    } else {
      wordStats.total += 1
      if (detail.correct) wordStats.correct += 1
    }

    const typeBucket = typeMap.get(detail.question_type) ?? {
      label: meta.label,
      correct: 0,
      total: 0,
    }
    typeBucket.total += 1
    if (detail.correct) typeBucket.correct += 1
    typeMap.set(detail.question_type, typeBucket)

    return {
      ...detail,
      num: index + 1,
      typeLabel: meta.label,
      typeTone: meta.tone,
      ttsText,
      meaningText,
      explainLines,
    }
  })

  const rawByType: QuizTypeBreakdown[] = [...typeMap.entries()].map(([type, bucket]) => ({
    type,
    label: bucket.label,
    correct: bucket.correct,
    total: bucket.total,
    accuracy: bucket.total > 0 ? Math.round((bucket.correct / bucket.total) * 100) : 0,
  }))

  const weakCandidates = rawByType.filter((item) => item.total > item.correct && item.accuracy < 70)
  const lowestWeakAcc = weakCandidates.length > 0
    ? Math.min(...weakCandidates.map((item) => item.accuracy))
    : null

  const byType: QuizTypeBreakdown[] = rawByType.map((item) => {
    if (item.accuracy === 100 && item.total >= 2) {
      return { ...item, badge: '优势项' }
    }
    if (lowestWeakAcc !== null && item.total > item.correct && item.accuracy < 70 && item.accuracy === lowestWeakAcc) {
      return { ...item, badge: '薄弱项' }
    }
    return item
  })

  const diagnosis = buildDiagnosis(details.length, phraseStats, wordStats, byType, maxStreak, context)

  return {
    enriched,
    maxStreak,
    phraseStats,
    wordStats,
    byType,
    diagnosis,
  }
}

function buildDiagnosis(
  total: number,
  phraseStats: { correct: number; total: number },
  wordStats: { correct: number; total: number },
  byType: QuizTypeBreakdown[],
  maxStreak: number,
  context: 'quiz' | 'review' = 'quiz',
): string {
  if (total === 0) return ''

  const totalCorrect = byType.reduce((sum, item) => sum + item.correct, 0)
  if (totalCorrect === total) {
    if (context === 'review') {
      const streakNote = maxStreak >= 5 ? `，且最高连对 x${maxStreak}` : ''
      const balanceNote = phraseStats.total > 0 && wordStats.total > 0
        ? '短语与单词都已通过本轮检验，'
        : '本轮检验全部通过，'
      return `本轮 ${total} 题全部一次答对${streakNote}，${balanceNote}已进入下一复习周期，可随时去「随机测验」或「场景实战」继续巩固。`
    }
    const streakNote = maxStreak >= 5 ? `且最高连对 x${maxStreak}，` : ''
    const balanceNote = phraseStats.total > 0 && wordStats.total > 0
      ? '短语与单词基础都很扎实，'
      : ''
    return `本轮 ${total} 题全部一次答对${streakNote ? `，${streakNote}` : '，'}${balanceNote}可以挑战更高题量或进入「场景实战」开口运用。`
  }

  const weakTypes = byType.filter((item) => item.badge === '薄弱项')
  const fallbackWeakTypes = weakTypes.length > 0
    ? weakTypes
    : byType.filter((item) => item.total > item.correct).sort((a, b) => a.accuracy - b.accuracy).slice(0, 2)
  const strongTypes = byType.filter((item) => item.badge === '优势项').slice(0, 2)
  const weakLabels = fallbackWeakTypes.map((item) => `「${item.label}」`).join('、')
  const strongLabels = strongTypes.map((item) => `「${item.label}」`).join('、')

  if (context === 'review') {
    if (phraseStats.total > 0 && wordStats.total > 0) {
      const phrasePct = Math.round((phraseStats.correct / phraseStats.total) * 100)
      const wordPct = Math.round((wordStats.correct / wordStats.total) * 100)
      if (phrasePct >= wordPct + 15 && weakLabels) {
        return `短语复习表现较稳（${phrasePct}%），但${weakLabels}失分更集中（单词正确率 ${wordPct}%），错题已安排在明天优先复查，建议先看下方释义与发音。`
      }
      if (wordPct >= phrasePct + 15 && weakLabels) {
        return `单词复习表现较稳（${wordPct}%），但${weakLabels}仍有卡壳（短语正确率 ${phrasePct}%），错题已安排在明天优先复查，建议多听例句语境。`
      }
    }
    if (strongLabels && weakLabels) {
      return `${strongLabels}表现稳定，主要丢分集中在${weakLabels}，建议先展开下方错题辨析回顾易混点，错题将在明天安排再次复习。`
    }
    if (weakLabels) {
      return `本轮复习错题主要集中在${weakLabels}，建议结合下方释义与发音逐题回顾，错题将在明天安排再次复习。`
    }
    return `本轮答对 ${totalCorrect}/${total} 题，展开下方错题辨析确认易混点后，错题将在明天安排再次复习。`
  }

  if (phraseStats.total > 0 && wordStats.total > 0) {
    const phrasePct = Math.round((phraseStats.correct / phraseStats.total) * 100)
    const wordPct = Math.round((wordStats.correct / wordStats.total) * 100)
    if (phrasePct >= wordPct + 15 && weakLabels) {
      return `短语题掌握较稳（${phrasePct}%），但${weakLabels}失分更集中（单词正确率 ${wordPct}%），建议结合释义和发音复盘后点「错题再练」巩固。`
    }
    if (wordPct >= phrasePct + 15 && weakLabels) {
      return `单词识别表现很稳（${wordPct}%），但${weakLabels}仍有卡壳（短语正确率 ${phrasePct}%），建议多听例句语境后进行错题再练。`
    }
  }

  if (strongLabels && weakLabels) {
    return `${strongLabels}表现稳定，主要丢分集中在${weakLabels}，建议先展开对应题目的辨析提示，再点击「错题再练」集中清空。`
  }
  if (weakLabels) {
    return `本次错题主要集中在${weakLabels}，建议结合释义辨析与发音再看一遍，随后用「错题再练」巩固记忆。`
  }
  return `本轮答对 ${totalCorrect}/${total} 题，展开下方错题辨析确认易混点后，可一键再练错题巩固。`
}

export function selectNextQuizAchievements(
  achievements: Achievement[],
  unlockedIds: Set<string>,
  context: 'quiz' | 'review' = 'quiz',
): Achievement[] {
  return achievements
    .filter((a) => !a.unlocked && !unlockedIds.has(a.id) && achievementProgress(a) !== null)
    .sort((a, b) => {
      const aPreferred = context === 'review'
        ? (a.category === 'word' || a.category === 'phrase' || a.category === 'streak' || a.category === 'learning' ? 1 : 0)
        : (a.category === 'quiz' || a.category === 'quiz_accuracy' ? 1 : 0)
      const bPreferred = context === 'review'
        ? (b.category === 'word' || b.category === 'phrase' || b.category === 'streak' || b.category === 'learning' ? 1 : 0)
        : (b.category === 'quiz' || b.category === 'quiz_accuracy' ? 1 : 0)
      if (aPreferred !== bPreferred) return bPreferred - aPreferred
      const aPct = achievementProgress(a)?.percent ?? 0
      const bPct = achievementProgress(b)?.percent ?? 0
      return bPct - aPct
    })
    .slice(0, 2)
}
