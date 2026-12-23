import type { Page } from '@playwright/test'
import { todayStr } from '../src/lib/format'

const TODAY = todayStr()

export const phrases = [
  ['For here or to go?', '堂食还是带走？'],
  ["I'm good.", '我不用了，谢谢。'],
  ['Could I get a refill?', '可以帮我续杯吗？'],
  ['Is this seat taken?', '这个座位有人吗？'],
  ['Keep the change.', '不用找零了。'],
  ["What's your go-to order?", '你通常点什么？'],
  ['Can I have the menu?', '能给我看看菜单吗？'],
  ['Nice talking to you.', '很高兴和你聊天。'],
].map(([phrase, meaning], index) => ({
  id: index + 1, content_id: 1, phrase, meaning, explanation: '在咖啡馆点单和寒暄时，用自然的表达回应。',
  examples: [{ en: `${phrase} To go, please.`, cn: '堂食还是带走？带走，谢谢。' }],
  source: '场景编写', sort_order: index,
}))
export const words = [
  ['barista', '咖啡师'], ['espresso', '浓缩咖啡'], ['americano', '美式咖啡'], ['decaf', '无咖啡因咖啡'],
  ['refill', '续杯'], ['caffeine', '咖啡因'], ['blend', '拼配'], ['receipt', '收据'],
  ['counter', '柜台'], ['regular', '常客'], ['brew', '冲泡'], ['oat', '燕麦'],
  ['flavor', '风味'], ['froth', '奶泡'], ['takeaway', '外带'], ['hangout', '常去的地方'],
].map(([word, meaning], index) => ({
  id: index + 1, content_id: 1, word, meaning, phonetic: index === 0 ? '/bəˈriːstə/' : '/ˈkɒfi/',
  part_of_speech: 'n.', example: 'The barista remembers my order.', example_cn: '咖啡师记得我点的饮品。',
  usage_note: '源自意大利语，指专业制作咖啡的人。', context_meanings: [{ context: '咖啡馆', meaning }],
  sort_order: index,
}))
export const content = {
  id: 1, date: '2026-10-30', theme_zh: '咖啡馆与寒暄', theme_en: 'Coffee & Small Talk', category: 'life',
  category_zh: '生活场景', introduction: '从一杯咖啡开始，把点单与寒暄说得更自然。',
  practice_tips: '把今天的表达带进真实对话。', phrases, words, status: 'published',
}
export const choice = {
  question_id: 1, question_type: 'word_meaning_choice', interaction_type: 'choice',
  prompt: 'barista 是什么意思？',
  options: [{ key: 'A', text: '咖啡师', is_answer: true }, { key: 'B', text: '服务员', is_answer: false }, { key: 'C', text: '厨师', is_answer: false }, { key: 'D', text: '收银员', is_answer: false }],
  accepted_answers: ['咖啡师'], explanation: 'barista 指专业制作咖啡的人。', item_type: 'word', tts_text: 'barista',
}
export const reorder = {
  question_id: 1, question_type: 'phrase_reorder', interaction_type: 'reorder',
  prompt: '请拼出“堂食还是带走？”',
  options: ['For', 'here', 'or', 'to', 'go?'].map((text, index) => ({ key: String(index), text })),
  accepted_answers: ['For here or to go?'], item_type: 'phrase', tts_text: 'For here or to go?',
}
export const review = {
  id: 1, item_type: 'word', text: 'barista', phonetic: '/bəˈriːstə/', meaning: '咖啡师', examples: [],
  explanation: '专业制作咖啡的人。', source: null, part_of_speech: 'n.', next_review_at: null,
  review_quizzes: [choice],
}

/** GET /quota/me 默认额度：12:30 余额（赠送 15 分钟，已用 2:30） */
export const quotaMe = {
  balance_seconds: 750, gifted_seconds: 900, consumed_seconds: 150, gift_minutes: 15,
  transactions: [
    { id: 2, kind: 'consume', amount_seconds: -150, balance_after: 750, note: null, created_at: '2026-11-08T02:30:00' },
    { id: 1, kind: 'grant', amount_seconds: 900, balance_after: 900, note: '内测赠送', created_at: '2026-11-01T00:00:00' },
  ],
}

/** GET /checkin/me: 7-day ladder with today's reward still available. */
export const checkinMe = {
  today: TODAY, checked_in: false, streak_day: 1, reward_seconds: 300,
  days: [300, 360, 420, 480, 540, 600, 900].map((reward, index) => ({
    day: index + 1, reward_seconds: reward, checked: false, today: index === 0,
  })),
  next_reward_seconds: 360, reward_days: 7, checked_in_days: [],
}

function dateBefore(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() - days)
  return date.toISOString().slice(0, 10)
}

const checkedInThisWeek = [
  { date: dateBefore(TODAY, 1), streak_day: 1, reward_seconds: 300 },
  { date: TODAY, streak_day: 2, reward_seconds: 360 },
]

export async function mockApp(page: Page, options: { auth?: boolean; failReport?: boolean; failReview?: boolean; emptyQuiz?: boolean; historicalLearn?: boolean; phraseStage4?: boolean; wordStage4?: boolean; todayDone?: boolean; alreadyCompleted?: boolean; beforeRelease?: boolean } = {}) {
  const calls: { path: string; body: unknown }[] = []
  const favoriteWords = [...words, ...Array.from({ length: 85 }, (_, index) => ({
    ...words[0], id: index + 17, word: index === 84 ? 'serendipity' : `practice${index + 17}`, meaning: '学习记录',
  }))]
  const savedWords = new Set(favoriteWords.map((word) => word.id))
  const savedPhrases = new Set(phrases.map((phrase) => phrase.id))
  const savedDictWords = new Set<string>()
  const normalizeSentence = (raw: string) =>
    raw.trim().replace(/\s+/g, ' ').replace(/[’‘]/g, "'").replace(/[“”]/g, '"').toLowerCase()
  let nextSentenceId = 3
  const savedSentences: Array<{
    id: number
    text: string
    translation: string | null
    note: string | null
    source_type: string
    source_label: string | null
    created_at: string
  }> = [
    {
      id: 1,
      text: 'The barista remembers my order.',
      translation: '咖啡师记得我点的饮品。',
      note: 'barista',
      source_type: 'learn_example',
      source_label: '单词例句',
      created_at: '2026-12-23T08:00:00Z',
    },
    {
      id: 2,
      text: 'Does three tomorrow afternoon work for you?',
      translation: '你明天下午三点方便吗？',
      note: '原表达：Are you free at three tomorrow afternoon?',
      source_type: 'speaking',
      source_label: '口语翻译 · 地道表达',
      created_at: '2026-12-23T09:00:00Z',
    },
  ]
  let sessionSettled = false
  let activeCall: { session_id: string; provider: string } | null = null
  let conversationPreferences = {
    correction_mode: 'immersive',
    show_translation_toggle: true,
    translation_enabled: false,
  }
  // Bootstrap is overridden by individual provider tests; observe that external API fixture too.
  page.on('response', async (response) => {
    if (!response.url().endsWith('/api/v1/conversation/sessions') || response.status() !== 200) return
    try { activeCall = await response.json() } catch { /* A cancelled test request has no body. */ }
  })
  let reportFailures = options.failReport ? 1 : 0
  let reviewFailures = options.failReview ? 1 : 0
  if (options.auth !== false) await page.addInitScript(() => {
    localStorage.setItem('easyspeak_token', 'local-browser-test')
  })
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname.replace('/api/v1', '')
    const body = (request.method() === 'POST' || request.method() === 'PUT') && request.postData()
      ? request.postDataJSON()
      : undefined
    calls.push({ path, body })
    const json = (data: unknown, status = 200) => route.fulfill({ status, json: data })
    if (path === '/auth/web-login') return json({ token: 'test-token', openid: 'test-user', is_new_user: false })
    if (path === '/auth/me') return json({ authenticated: true, openid: 'sms:181****8678' })
    if (path.startsWith('/daily/category-image/')) return json({ detail: 'not generated' }, 404)
    if (path === '/auth/sms/send') return json({ ok: true, registered: false })
    if (path === '/auth/sms/login') return json({ token: 'test-token', openid: `sms:${body?.phone ?? ''}`, phone: body?.phone ?? '', is_new_user: true })
    if (path === '/dict/lookup') {
      const w = (url.searchParams.get('word') ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
      if (!w || w.length > 64 || !/^[a-z][a-z'-]*(?: [a-z][a-z'-]*){0,5}$/.test(w)) {
        return json({ detail: '请选择 1–6 个英文单词或短语' }, 422)
      }
      if (w.includes(' ')) {
        return json({
          word: w,
          phonetic: null,
          translation: [`短语释义：${w}`],
          favorited: savedDictWords.has(w),
        })
      }
      return json({ word: w, phonetic: '/bəˈriːstə/', translation: ['n. 咖啡师', '（咖啡馆）制作咖啡的人'], favorited: savedDictWords.has(w) })
    }
    if (path === '/favorites/ids') return json({
      phrases: [...savedPhrases],
      words: [...savedWords],
      dict_words: [...savedDictWords],
      sentences: savedSentences.map((item) => normalizeSentence(item.text)),
    })
    if (path === '/favorites/sentences' && request.method() === 'POST') {
      const payload = (body ?? {}) as {
        text?: string
        translation?: string | null
        note?: string | null
        source_type?: string | null
        source_label?: string | null
      }
      const cleaned = (payload.text ?? '').trim().replace(/\s+/g, ' ')
      if (!cleaned) return json({ detail: '句子内容不能为空' }, 422)
      const norm = normalizeSentence(cleaned)
      const existing = savedSentences.find((item) => normalizeSentence(item.text) === norm)
      if (existing) {
        if (!existing.translation && payload.translation) existing.translation = payload.translation
        if (!existing.note && payload.note) existing.note = payload.note
        if (!existing.source_label && payload.source_label) existing.source_label = payload.source_label
        return json({ ok: true, favorited: true, item: existing })
      }
      const created = {
        id: nextSentenceId++,
        text: cleaned,
        translation: payload.translation ?? null,
        note: payload.note ?? null,
        source_type: payload.source_type ?? 'manual',
        source_label: payload.source_label ?? null,
        created_at: new Date().toISOString(),
      }
      savedSentences.unshift(created)
      return json({ ok: true, favorited: true, item: created })
    }
    if (path === '/favorites/sentences' && request.method() === 'DELETE') {
      const norm = normalizeSentence(url.searchParams.get('text') ?? '')
      const idx = savedSentences.findIndex((item) => normalizeSentence(item.text) === norm)
      if (idx >= 0) savedSentences.splice(idx, 1)
      return json({ ok: true, favorited: false })
    }
    if (path.startsWith('/favorites/sentences/') && request.method() === 'DELETE') {
      const sentenceId = Number(path.split('/')[3] ?? 0)
      const idx = savedSentences.findIndex((item) => item.id === sentenceId)
      if (idx >= 0) savedSentences.splice(idx, 1)
      return json({ ok: true, favorited: false })
    }
    if (path === '/favorites/dict' && request.method() === 'POST') {
      savedDictWords.add((url.searchParams.get('word') ?? '').toLowerCase())
      return json({ ok: true, favorited: true, dict_word_id: 90001 })
    }
    if (path.startsWith('/favorites/dict/') && request.method() === 'DELETE') {
      savedDictWords.delete(decodeURIComponent(path.split('/')[3] ?? '').toLowerCase())
      return json({ ok: true, favorited: false })
    }
    if (path === '/favorites' && request.method() === 'GET') {
      const number = Number(url.searchParams.get('page') ?? 1)
      if (url.searchParams.get('type') === 'sentence') {
        return json({
          items: savedSentences.slice((number - 1) * 100, number * 100),
          total: savedSentences.length,
          page: number,
          size: 100,
          pages: Math.ceil(savedSentences.length / 100),
        })
      }
      if (url.searchParams.get('type') === 'word') {
        const pool = [
          ...favoriteWords.filter((word) => savedWords.has(word.id)),
          ...[...savedDictWords].map((word, index) => ({
            id: 90001 + index, content_id: 0, word, phonetic: '/bəˈriːstə/', part_of_speech: null,
            meaning: 'n. 咖啡师', example: null, example_cn: null, usage_note: null,
            context_meanings: [], sort_order: 0, source: 'dict',
          })),
        ]
        return json({ items: pool.slice((number - 1) * 100, number * 100), total: pool.length, page: number, size: 100, pages: Math.ceil(pool.length / 100) })
      }
      const pool = phrases.filter((phrase) => savedPhrases.has(phrase.id))
      return json({ items: pool.slice((number - 1) * 100, number * 100), total: pool.length, page: number, size: 100, pages: Math.ceil(pool.length / 100) })
    }
    if (path.startsWith('/favorites/') && request.method() === 'DELETE') {
      const [, , type, id] = path.split('/')
      ;(type === 'word' ? savedWords : savedPhrases).delete(Number(id))
      return json({ ok: true })
    }
    if (path === '/favorites' && request.method() === 'POST') {
      ;(url.searchParams.get('item_type') === 'word' ? savedWords : savedPhrases).add(Number(url.searchParams.get('item_id')))
      return json({ ok: true })
    }
    if (path === '/daily/today' && options.beforeRelease) return json({
      content: null,
      progress: { phrases_total: 0, phrases_learned: 0, words_total: 0, words_learned: 0 },
      review: { due_count: 0 },
      tomorrow: { theme_zh: '城市漫步', theme_en: 'A Walk in the City', category_zh: '旅行出行' },
      today_preview: {
        theme_zh: '咖啡馆与寒暄',
        theme_en: 'Coffee & Small Talk',
        category_zh: '生活场景',
        difficulty: 'intermediate',
        cefr_level: 'B1-B2',
      },
      availability: 'before_release',
      release_at: '2026-11-06T01:00:00Z',
    })
    if (path === '/daily/today' || path.startsWith('/daily/date/')) return json({
      content,
      progress: options.todayDone
        ? { phrases_total: 8, phrases_learned: 8, words_total: 16, words_learned: 16 }
        : { phrases_total: 8, phrases_learned: 4, words_total: 16, words_learned: 8 },
      review: { due_count: 12 }, tomorrow: { theme_zh: '城市漫步', theme_en: 'A Walk in the City', category_zh: '旅行出行' },
      availability: 'available',
      release_at: '2026-11-06T01:00:00Z',
    })
    if (path === '/daily/content/1') return json(content)
    if (path === '/daily/list') return json({ items: [
      { ...content, phrase_count: 8, word_count: 16 },
      { ...content, id: 2, date: '2026-10-29', theme_zh: '城市漫步', theme_en: 'A Walk in the City', category: 'travel', phrase_count: 8, word_count: 16 },
      { ...content, id: 3, date: '2026-10-28', theme_zh: '工作中的交流', theme_en: 'Conversations at Work', category: 'work', phrase_count: 8, word_count: 16 },
    ], page: 1, pages: 1, total: 3, size: 10 })
    if (path === '/daily/categories' || path === '/quiz/categories') return json([
      { key: 'life', label: '生活场景', content_count: 3, question_count: 15 },
      { key: 'travel', label: '旅行出行', content_count: 2, question_count: 10 },
    ])
    if (path === '/daily/calendar') return json([])
    if (path === '/daily/search') return json({ query: url.searchParams.get('q'), themes: [], phrases: [{ ...phrases[0], theme: content.theme_zh, date: content.date }], words: [] })
    if (path === '/learn/session') {
      const type = body.learn_type
      const stage4 = options.phraseStage4 && type === 'phrase'
        ? { type: 'word_select', prompt: '堂食还是带走？', word_tiles: ['maybe', 'really', 'For', 'here', 'or', 'to', 'go?'], correct_phrase: 'For here or to go?' }
        : options.wordStage4 && type === 'word'
          ? { type: 'letter_select', prompt: '咖啡师', word_tiles: ['b', 'a', 'r', 'i', 's', 't', 'a', 'x', 'k'], correct_phrase: 'barista' }
          : undefined
      const item = type === 'word' ? { ...words[0], type } : {
        ...phrases[0], type, example_en: phrases[0].examples[0].en, example_cn: phrases[0].examples[0].cn,
      }
      return json({
        session_id: 'test-session', learn_type: type, theme_zh: content.theme_zh, theme_en: content.theme_en,
        total_items: 1, batch_size: 1,
        content_date: options.historicalLearn ? '2020-01-01' : undefined,
        already_completed: !!options.alreadyCompleted,
        items: [{ ...item, stage2_quiz: { question: '选择正确释义', options: choice.options, answer: 'A' },
          stage3_quiz: { question: '在咖啡馆工作的专业人员是？', options: choice.options, answer: 'A' },
          ...(stage4 ? { stage4_quiz: stage4 } : {}) }],
      })
    }
    if (path === '/learn/progress') return json({ ok: true })
    if (path === '/learn/draft') {
      if (request.method() === 'GET') {
        return json({ draft: null, saved_at_ms: null, already_completed: false })
      }
      if (request.method() === 'PUT') {
        return json({ status: 'ok', saved_at_ms: body?.saved_at_ms ?? Date.now() })
      }
      if (request.method() === 'DELETE') {
        return json({ status: 'ok' })
      }
    }
    if (path === '/learn/report') {
      if (reportFailures-- > 0) return json({ detail: '暂时无法保存报告' }, 503)
      return json({ study_streak: 7, total_study_days: 24, daily_completed: true, message: '已保存',
        check_in: { checked_in: true, streak_day: 2, reward_seconds: 360,
          next_reward_seconds: 420, reward_days: 7 } })
    }
    if (path === '/review/overview') return json({
      due_count: 12, today_review_count: 12,
      memory_summary: { forgetting_count: 4, consolidating_count: 8, mastered_count: 24, new_count: 16 },
      calendar_dates: Array.from({ length: 31 }, (_, index) => ({
        date: `2026-10-${String(index + 1).padStart(2, '0')}`, has_content: index < 30, learned: index > 22,
        reviewed: index > 22 ? 6 : 0, reviewed_count: 6, avg_mastery: 3, review_phrase_count: 2,
        review_word_count: 4, forgot_count: 1, fuzzy_count: 1, remembered_count: 2, solid_count: 2,
        first_pass_rate: 75, theme_zh: content.theme_zh, phrase_count: 8, word_count: 16,
      })),
    })
    if (path === '/review/due') return json({ items: [review] })
    if (path === '/review/complete') {
      if (reviewFailures-- > 0) return json({ detail: '保存失败' }, 503)
      return json({ ok: true })
    }
    if (path === '/review/progress/summary') return json({
      study_streak: 7, total_study_days: 24, total_phrases: 80, total_words: 160, mastered_phrases: 48,
      mastered_words: 96, total_quiz: 128, avg_accuracy: 82, active_streak_days: 7,
      last_active_date: '2026-10-30', today_activity: { learn_sessions: 2, review_items: 12, quiz_answers: 10 }, streak_sources: [],
    })
    if (path === '/user/achievements') return json({ achievements: [
      { id: 'week', name: '持续一周', icon: '7', desc: '', category_zh: '坚持', unlocked: true, progress: 7, target: 7, suffix: '天' },
      { id: 'words', name: '百词积累', icon: '100', desc: '', category_zh: '积累', unlocked: false, progress: 40, target: 100, suffix: '词' },
    ] })
    if (path === '/feedback/unread') return json({
      unread_count: 0, unread_threads: 0, latest_feedback_id: null,
      latest_status: null, latest_reward_seconds: 0, latest_preview: null, latest_at: null,
    })
    if (path === '/checkin/me') return json(options.todayDone
      ? { ...checkinMe, checked_in: true, streak_day: 2, reward_seconds: 360,
          next_reward_seconds: 420,
          days: checkinMe.days.map((day) => ({ ...day, checked: day.day <= 2, today: false })),
          checked_in_days: checkedInThisWeek }
      : checkinMe)
    if (path === '/checkin/reminder-plan') return json({
      settings: {
        reminder_enabled: false,
        morning_reminder_enabled: true,
        reminder_time: '09:00',
        evening_nudge_enabled: true,
        evening_nudge_time: '20:30',
        ai_practice_reminder_enabled: true,
        guide_completed: false,
      },
      today: TODAY,
      checked_in_today: !!options.todayDone,
      streak_day: options.todayDone ? 2 : 1,
      consecutive_checkin_days: options.todayDone ? 2 : 1,
      days_since_last_checkin: options.todayDone ? 0 : 1,
      practiced_ai_today: false,
      reward_seconds: options.todayDone ? 360 : 300,
      next_reward_seconds: options.todayDone ? 420 : 360,
      days: [{ date: TODAY, theme_zh: content.theme_zh, category_zh: content.category_zh, is_today: true }],
    })
    if (path === '/checkin/reminder-sync') return json({ status: 'ok', scheduled_count: 0 })
    if (path === '/user/reminder-settings') {
      if (request.method() === 'PUT') return json(request.postDataJSON())
      return json({
        reminder_enabled: false,
        morning_reminder_enabled: true,
        reminder_time: '09:00',
        evening_nudge_enabled: true,
        evening_nudge_time: '20:30',
        ai_practice_reminder_enabled: true,
        guide_completed: false,
      })
    }
    if (path === '/conversation/scenarios') return json({
      supports_topic_mode: false,
      learner_difficulty: 'intermediate',
      learner_cefr: 'B1-B2',
      learner_difficulty_label: '中级',
      today: null,
      recent: [],
    })
    if (path === '/conversation/preferences') {
      if (request.method() === 'PUT') {
        conversationPreferences = { ...conversationPreferences, ...(body ?? {}) }
      }
      return json(conversationPreferences)
    }
    if (/^\/conversation\/sessions\/[^/]+\/connected$/.test(path)) {
      const sid = path.split('/')[3]
      return json({
        session_id: sid,
        connected_at: '2026-12-16T00:00:00Z',
        session_limit_seconds: 600,
        wrap_after_seconds: 540,
        wrap_at: '2026-12-16T00:09:00Z',
        server_managed: activeCall?.provider === 'qwen' || activeCall?.provider === 'gemini',
      })
    }
    if (/^\/conversation\/sessions\/[^/]+\/wrap-cue$/.test(path)) {
      const sid = path.split('/')[3]
      return json({
        session_id: sid,
        cue_id: `${sid}:wrap:v1`,
        source: activeCall?.provider === 'qwen' || activeCall?.provider === 'gemini' ? 'server' : 'client',
        instruction: activeCall?.provider === 'qwen' || activeCall?.provider === 'gemini'
          ? null
          : '[[EASYESPEAK_WRAP_CUE]] Wrap up naturally and say goodbye.',
        already_sent: false,
        wrap_policy_version: 'conv-wrap-2026-12-v1',
      })
    }
    if (/^\/conversation\/sessions\/[^/]+\/hints$/.test(path)) {
      return json({
        anchor_message_id: body?.anchor_message_id ?? 'a-1',
        hints: [
          {
            main: 'I usually walk around the park after dinner.',
            zh: '晚饭后我通常会去公园走一走',
            chunks: ['walk around the park', 'after dinner'],
            starter: 'I usually...',
          },
          {
            main: 'Sometimes I listen to a short podcast to relax.',
            zh: '有时我会听一小段播客放松一下',
            chunks: ['listen to a short podcast', 'to relax'],
            starter: 'Sometimes I...',
          },
        ],
        source: 'model',
        fallback_used: false,
        expires_in_seconds: 120,
      })
    }
    if (/^\/conversation\/sessions\/[^/]+\/translations$/.test(path)) {
      const sid = path.split('/')[3]
      const items = Array.isArray(body?.items) ? body.items : []
      return json({
        session_id: sid,
        target_lang: 'zh-CN',
        items: items.map((item: { message_id: string; text: string }) => ({
          message_id: item.message_id,
          status: 'ready',
          translation: `译文：${item.text}`,
        })),
        error_code: null,
      })
    }
    if (/^\/conversation\/sessions\/[^/]+\/audio-diagnostics$/.test(path)) {
      return json({ accepted: true })
    }
    if (/^\/conversation\/sessions\/[^/]+\/recap$/.test(path)) {
      return json({ status: 'insufficient', payload: null, retryable: false, error_code: null })
    }
    if (/^\/conversation\/sessions\/[^/]+\/recap\/retry$/.test(path)) {
      return json({ status: 'pending', payload: null, retryable: false, error_code: null })
    }
    if (path === '/quiz/stats') return json({ total_answered: 128, total_correct: 105, accuracy: 82, streak_days: 7, weekly_answered: 30, weekly_goal: 50, weekly_percent: 60, wrong_count: 4, by_type: [] })
    if (path === '/quiz/generate') return json(options.emptyQuiz ? [] : [choice, reorder])
    if (path === '/quiz/submit') return json({ total: body.answers.length, correct: body.answers.length, accuracy: 100, details: [] })
    if (path === '/quota/me') return json(sessionSettled
      ? { ...quotaMe, balance_seconds: 685, consumed_seconds: 215 }
      : quotaMe)
    if (path === '/quota/redeem') return json({ balance_seconds: 2550, added_seconds: 1800 })
    if (path === '/conversation/sessions/active') return json({
      session_id: activeCall?.session_id ?? null, provider: activeCall?.provider ?? null, start_attempt_id: null,
      application_state: activeCall ? 'active' : 'none', transport_state: 'unconfirmed', settlement_state: 'pending',
    })
    if (path === '/conversation/sessions/terminate') {
      const stopped = activeCall
      activeCall = null
      return json({ session_id: body.session_id ?? stopped?.session_id ?? null,
        start_attempt_id: body.start_attempt_id ?? null, provider: stopped?.provider ?? null,
        application_state: 'revoked', transport_state: 'unconfirmed', settlement_state: 'pending' })
    }
    if (path === '/conversation/session-end' || /^\/conversation\/sessions\/[^/]+\/end$/.test(path)) {
      sessionSettled = true
      return json({ session_id: path.split('/')[3], provider: 'elevenlabs', duration_source: 'provider',
        status: 'settled', consumed_seconds: 65, verified: true, balance_seconds: 685 })
    }
    if (path === '/app/release-notes') return json({ min_version: '0.27.7', current_version: null, items: [] })
    if (path === '/app/downloads') return json({
      android: { url: 'https://easyspeak.amazingzz.xyz/downloads/easyspeak-latest.apk', latest_version: '0.28.3', notes: '', channel: 'apk' },
      ios: { url: 'https://testflight.apple.com/join/Cn6PTJf7', latest_version: '0.28.3', notes: '', channel: 'testflight' },
    })
    if (path === '/tts') return route.fulfill({ contentType: 'audio/wav', body: silentWave() })
    if (path === '/camp/me') return json({ visible: false, camps: [] })
    return json({ detail: `Unhandled fixture: ${path}` }, 404)
  })
  return calls
}

function silentWave() {
  const wave = Buffer.alloc(44 + 800)
  wave.write('RIFF', 0); wave.writeUInt32LE(wave.length - 8, 4)
  wave.write('WAVEfmt ', 8); wave.writeUInt32LE(16, 16)
  wave.writeUInt16LE(1, 20); wave.writeUInt16LE(1, 22)
  wave.writeUInt32LE(8000, 24); wave.writeUInt32LE(16000, 28)
  wave.writeUInt16LE(2, 32); wave.writeUInt16LE(16, 34)
  wave.write('data', 36); wave.writeUInt32LE(800, 40)
  return wave
}
