import { test, expect } from '@playwright/test'
import { choice, mockApp, words, review } from './fixtures'
import { draftKey } from '../src/lib/learningPersistence'
import { activityStorageKey } from '../src/lib/activityStorage'

test('memoryActivity persists exact checkpoint before network, retries it, and never replaces a first answer', async ({ page }) => {
  await mockApp(page)
  await page.goto('/practice/quiz')
  const result = await page.evaluate(async () => {
    const moduleUrl = '/src/lib/memoryActivity.ts'
    const memory = await import(moduleUrl)
    const draft = memory.beginMemoryActivity({ version: 2, activity_id: 'durable-failure', source: 'quiz' }, [
      { item_type: 'word', item_id: 1, check_ids: ['first', 'second'] },
    ])
    memory.recordMemoryAnswer(draft, { check_id: 'first', answer: 'wrong' }, true)
    const before = localStorage.getItem(memory.activityStorageKey('memory:durable-failure'))
    const sent: unknown[] = []
    try { await memory.flushMemoryCheckpoints(draft, async (_path: string, body: unknown) => { sent.push(body); throw new Error('offline') }) } catch { /* Offline is intentional. */ }
    const recovered = memory.beginMemoryActivity(draft.context, draft.items)
    memory.recordMemoryAnswer(recovered, { check_id: 'first', answer: 'corrected' }, false)
    memory.recordMemoryAnswer(recovered, { check_id: 'second', answer: 'correct' }, false)
    const final = await memory.sealMemoryActivity(recovered, async (_path: string, body: unknown) => {
      sent.push(body); return { memory_results: [{ receipt_id: 42 }] }
    })
    const persisted = memory.readActivityValue('memory:durable-failure')
    const replay = await memory.sealMemoryActivity(recovered, async () => { throw new Error('must not POST acknowledged checkpoint') })
    return { before: JSON.parse(before!), sent, final, persisted, replay }
  })
  expect(result.before.checkpoints['word:1'].items[0].answers).toEqual([{ check_id: 'first', answer: 'wrong', revealed: false }])
  expect(result.sent).toHaveLength(2)
  expect(result.sent[0]).toEqual(result.sent[1])
  expect(result.final.items[0].answers).toBeUndefined()
  expect(result.final.items[0].receipt_id).toBe(42)
  expect(result.final.items[0].completion_answers.map((a: { answer: string }) => a.answer)).toEqual(['wrong', 'correct'])
  expect(result.persisted.final).toEqual(result.final)
  expect(result.replay).toEqual(result.final)
})

test('memoryActivity preserves old archive and scopes durable activity identities to authenticated subject', async ({ page }) => {
  await mockApp(page)
  await page.goto('/practice/quiz')
  const result = await page.evaluate(async () => {
    const moduleUrl = '/src/lib/memoryActivity.ts'
    const memory = await import(moduleUrl)
    const token = (sub: string) => `test.${btoa(JSON.stringify({ sub }))}.signature`
    localStorage.setItem('easyspeak_token', token('first-user'))
    const first = memory.activityRequest('quiz', { mode: 'random' })
    const replay = memory.activityRequest('quiz', { mode: 'changed' })
    memory.archiveActivity('request:quiz')
    const archived = Object.keys(localStorage).filter((key) => key.includes('request:quiz:archive:')).map((key) => JSON.parse(localStorage.getItem(key)!))
    const next = memory.activityRequest('quiz', { mode: 'random' })
    localStorage.setItem('easyspeak_token', token('second-user'))
    const isolated = memory.readActivityValue('request:quiz')
    return { first, replay, archived, next, isolated }
  })
  expect(result.replay).toEqual(result.first)
  expect(result.archived).toContainEqual(result.first)
  expect(result.next.activity_id).not.toBe(result.first.activity_id)
  expect(result.isolated).toBeNull()
})

test('QuizPlay v2 refresh and failed final save replay exact first-failure receipt envelope', async ({ page }) => {
  await mockApp(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = function () { setTimeout(() => this.dispatchEvent(new Event('ended')), 10); return Promise.resolve() }
    HTMLMediaElement.prototype.pause = function () { this.dispatchEvent(new Event('pause')) }
  })
  let issued = 0
  let checkpoints = 0
  const finals: unknown[] = []
  let persistedBeforePost = false
  await page.route('**/api/v1/quiz/generate', (route) => {
    issued++
    const body = route.request().postDataJSON()
    return route.fulfill({ json: [{ ...choice, check_id: 'quiz:0', memory_activity: { version: 2, source: 'quiz', activity_id: body.activity_id } }] })
  })
  await page.route('**/api/v1/memory/checkpoint', async (route) => {
    checkpoints++
    const body = route.request().postDataJSON()
    persistedBeforePost = await page.evaluate((id) => Object.entries(localStorage).some(([key, value]) => key.includes(`memory:${id}`) && value.includes('checkpoints')), body.activity_id)
    return route.fulfill({ json: { memory_results: [{ receipt_id: 51 }] } })
  })
  await page.route('**/api/v1/quiz/submit', (route) => {
    finals.push(route.request().postDataJSON())
    if (finals.length === 1) return route.fulfill({ status: 503, json: { detail: 'offline final' } })
    return route.fulfill({ json: { total: 1, correct: 0, accuracy: 0, details: [] } })
  })
  await page.goto('/quiz-play?mode=random')
  await page.locator('.opt').nth(1).click()
  await page.getByRole('button', { name: '确认答案', exact: true }).click()
  await expect.poll(() => checkpoints).toBe(1)
  await expect.poll(() => page.evaluate(() => Object.entries(localStorage).some(([key, value]) =>
    key.includes('memory:') && JSON.parse(value).receipts?.['word:1'] === 51))).toBe(true)
  const initialIssued = issued // React development StrictMode may issue the same stable request twice.
  await page.reload()
  await expect(page.locator('.feedback')).toBeVisible()
  expect(issued).toBe(initialIssued)
  await page.getByRole('button', { name: '查看结果', exact: true }).click()
  await expect(page.getByRole('button', { name: '重试交卷', exact: true })).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: '重试交卷', exact: true }).click()
  await expect(page).toHaveURL(/quiz-result/)
  expect(persistedBeforePost).toBe(true)
  expect(finals).toHaveLength(2)
  expect(finals[0]).toEqual(finals[1])
  expect(finals[0]).toMatchObject({ memory: { items: [{ receipt_id: 51, completion_answers: [{ check_id: 'quiz:0', answer: '服务员' }] }] } })
  expect(checkpoints).toBe(1)
})

async function recoveryMedia(page: import('@playwright/test').Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = function () { setTimeout(() => this.dispatchEvent(new Event('ended')), 10); return Promise.resolve() }
    HTMLMediaElement.prototype.pause = function () { this.dispatchEvent(new Event('pause')) }
    const sub = sessionStorage.getItem('recovery-subject')
    if (sub) localStorage.setItem('easyspeak_token', `test.${btoa(JSON.stringify({ sub }))}.signature`)
  })
}

for (const reload of [false, true]) test(`QuizPlay recovers original first history after page-write fault reload=${reload}`, async ({ page }) => {
  await mockApp(page)
  await recoveryMedia(page)
  await page.route('**/api/v1/quiz/generate', (route) => route.fulfill({ json: [{ ...choice, check_id: 'quiz:0', memory_activity: { version: 2, source: 'quiz', activity_id: route.request().postDataJSON().activity_id } }] }))
  await page.route('**/api/v1/memory/checkpoint', (route) => route.fulfill({ json: { memory_results: [{ receipt_id: 71 }] } }))
  const finals: any[] = []
  await page.route('**/api/v1/quiz/submit', (route) => { finals.push(route.request().postDataJSON()); return route.fulfill({ json: { total: 1, correct: 0, accuracy: 0, details: [] } }) })
  await page.goto('/quiz-play?mode=random')
  await page.locator('.opt').nth(1).click()
  await page.evaluate(() => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key.endsWith(':quiz:random:') && JSON.parse(value).submitted) {
        Storage.prototype.setItem = original
        throw new Error('injected page draft fault after memory write')
      }
      return original.call(this, key, value)
    }
  })
  await page.getByRole('button', { name: '确认答案', exact: true }).click()
  await expect(page.getByRole('button', { name: '重试交卷', exact: true })).toBeVisible()
  if (reload) {
    await page.reload()
    await expect(page.locator('.feedback')).toBeVisible()
    await page.getByRole('button', { name: '查看结果', exact: true }).click()
  } else await page.getByRole('button', { name: '重试交卷', exact: true }).click()
  await expect(page).toHaveURL(/quiz-result/)
  expect(finals).toHaveLength(1)
  expect(finals[0].answers).toEqual([{ question_id: 1, question_type: choice.question_type, answer: '服务员' }])
  expect(finals[0].memory.items[0].completion_answers[0].answer).toBe('服务员')
})

for (const pendingReport of [false, true]) test(`LearnSession isolates account-owned v2 recovery pendingReport=${pendingReport}`, async ({ page }) => {
  await mockApp(page)
  await recoveryMedia(page)
  const sessions: { subject: string; activity: string }[] = []
  const reports: any[] = []
  let failReport = true
  let progressCount = 0
  await page.route('**/api/v1/learn/session', async (route) => {
    const body = route.request().postDataJSON()
    const subject = await page.evaluate(() => sessionStorage.getItem('recovery-subject'))
    sessions.push({ subject: subject!, activity: body.activity_id })
    return route.fulfill({ json: { session_id: body.activity_id, learn_type: 'word', theme_zh: '测试', total_items: 1, batch_size: 1,
      memory_activity: { version: 2, source: 'learn', activity_id: body.activity_id },
      items: [{ ...words[0], type: 'word',
        stage2_quiz: { question: '选择正确释义', options: choice.options, answer: 'A' },
        stage3_quiz: { question: '咖啡师？', options: choice.options, answer: 'A' } }] } })
  })
  await page.route('**/api/v1/learn/progress', (route) => { progressCount++; return route.fulfill({ json: { ok: true } }) })
  await page.route('**/api/v1/learn/report', (route) => { reports.push(route.request().postDataJSON()); return route.fulfill({ status: failReport ? 503 : 200, json: failReport ? { detail: 'report offline' } : { ok: true, daily_completed: true } }) })
  await page.goto('/practice/quiz')
  const owner = async (sub: string) => page.evaluate((sub) => { sessionStorage.setItem('recovery-subject', sub); localStorage.setItem('easyspeak_token', `test.${btoa(JSON.stringify({ sub }))}.signature`) }, sub)
  await owner('account-A')
  await page.goto('/learn/1/word')
  await expect(page.locator('.focus-actions button')).toBeVisible()
  if (pendingReport) {
    await page.locator('.focus-actions button').click()
    for (let stage = 0; stage < 2; stage++) {
      await page.locator('.opt').first().click()
      await page.locator('.focus-actions button').click()
      await page.locator('.focus-actions button').click()
    }
    await page.getByRole('button', { name: '揭示答案', exact: true }).click()
    await page.getByRole('button', { name: '记住了', exact: true }).click()
    await expect.poll(() => reports.length).toBe(1)
  }
  const snapshot = await page.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([key]) => key.includes(':account-A:learn-'))))
  expect(Object.keys(snapshot).length).toBeGreaterThan(0)
  await owner('account-B')
  await page.goto('/practice/quiz')
  await page.goto('/learn/1/word')
  await expect(page.locator('.focus-actions button')).toBeVisible()
  expect(sessions.some((session) => session.subject === 'account-B')).toBe(true)
  const after = await page.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([key]) => key.includes(':account-A:learn-'))))
  expect(after).toEqual(snapshot)
  if (pendingReport) {
    failReport = false
    await owner('account-A')
    await page.goto('/practice/quiz')
    await page.goto('/learn/1/word')
    await page.getByRole('button', { name: /重试/ }).click()
    await expect(page.getByText('今日打卡完成', { exact: true })).toBeVisible()
    expect(progressCount).toBe(1)
    expect(reports).toHaveLength(2)
    expect(reports[1]).toEqual(reports[0])
  }
})

test('QuizPlay repairs previously sealed invalid history without changing evidence or losing the old body', async ({ page }) => {
  await mockApp(page)
  await recoveryMedia(page)
  await page.route('**/api/v1/quiz/generate', (route) => route.fulfill({ json: [{ ...choice, check_id: 'quiz:0', memory_activity: { version: 2, source: 'quiz', activity_id: route.request().postDataJSON().activity_id } }] }))
  await page.route('**/api/v1/memory/checkpoint', (route) => route.fulfill({ json: { memory_results: [{ receipt_id: 81 }] } }))
  const finals: any[] = []
  await page.route('**/api/v1/quiz/submit', (route) => { finals.push(route.request().postDataJSON()); return route.fulfill({ json: { total: 1, correct: 0, accuracy: 0, details: [] } }) })
  await page.goto('/quiz-play?mode=random')
  await page.locator('.opt').nth(1).click()
  await page.getByRole('button', { name: '确认答案', exact: true }).click()
  await expect(page.locator('.feedback')).toBeVisible()
  const oldMemory = await page.evaluate(async () => {
    const moduleUrl = '/src/lib/memoryActivity.ts'
    const memory = await import(moduleUrl)
    const draft = memory.readActivityValue('quiz:random:')
    const context = draft.questions[0].memory_activity
    const first = memory.readActivityValue(`memory:${context.activity_id}`)
    const envelope = await memory.sealMemoryActivity(first, async () => ({ memory_results: [{ receipt_id: 81 }] }), true)
    memory.persistActivityValue('quiz:random:', { ...draft, answers: [], finalBody: { answers: [], memory: envelope } })
    return envelope
  })
  await page.reload()
  await page.getByRole('button', { name: '重试交卷', exact: true }).click()
  await expect(page).toHaveURL(/quiz-result/)
  expect(finals).toHaveLength(1)
  expect(finals[0].answers).toEqual([{ question_id: 1, question_type: choice.question_type, answer: '服务员' }])
  expect(finals[0].memory).toEqual(oldMemory)
  expect(await page.evaluate(() => Object.entries(localStorage).some(([key, value]) => key.endsWith(':unreconciled-final') && JSON.parse(value).answers.length === 0))).toBe(true)
})

test('Learn persistence preserves global owner-bound and legacy-unassigned records without adopting v2', async ({ page }) => {
  await mockApp(page)
  await page.goto('/practice/quiz')
  const result = await page.evaluate(async () => {
    const moduleUrl = '/src/lib/learningPersistence.ts'
    const persistence = await import(moduleUrl)
    const oldKey = 'easyspeak_learn_result:999:word'
    const raw = JSON.stringify({ session: { memory_activity: { version: 2, activity_id: 'unassigned-v2' } }, progress: {}, report: {}, masteryResults: {}, attemptState: {} })
    localStorage.setItem(oldKey, raw)
    const blocked = persistence.readLearningResult(999, 'word')
    const entry = persistence.resolveLearnEntry(999, 0, null)
    const preserved = localStorage.getItem(oldKey)
    localStorage.setItem(oldKey, JSON.stringify({ progress: {}, report: {}, masteryResults: {}, attemptState: {} }))
    const legacy = persistence.readLearningResult(999, 'word')
    return { blocked, entry, preserved, raw, legacy }
  })
  expect(result.blocked).toBeNull()
  expect(result.entry.pendingSave).toBe(false)
  expect(result.preserved).toBe(result.raw)
  expect(result.legacy).not.toBeNull()
})

test('Review v2 clears legacy drafts, interleaves across items without advancing incomplete ones, and resumes remaining due items', async ({ page }) => {
  await mockApp(page)
  await recoveryMedia(page)
  await page.addInitScript(() => {
    localStorage.setItem('easyspeak_activity:v2:local:review', JSON.stringify({ mode: 'session', entries: [{ stale: true }] }))
    localStorage.setItem('easyspeak_activity:v2:local:request:review', JSON.stringify({ activity_id: 'stale-review' }))
  })
  const issued: string[] = []
  const finals: Array<{ item_type: string; item_id: number; memory?: { items?: Array<{ answers?: unknown[] }> } }> = []
  const completedKeys = new Set<string>()
  await page.route('**/api/v1/review/overview?*', (route) => route.fulfill({
    json: {
      due_count: 2 - completedKeys.size,
      today_review_count: 2,
      memory_summary: { forgetting_count: 2 - completedKeys.size, consolidating_count: 0, mastered_count: 4, new_count: 0 },
      calendar_dates: [],
    },
  }))
  await page.route('**/api/v1/review/due*', (route) => {
    const id = new URL(route.request().url()).searchParams.get('activity_id')!
    issued.push(id)
    const context = { version: 2, source: 'review', activity_id: id }
    const wordItem = {
      ...review,
      id: 1,
      item_type: 'word',
      text: 'barista',
      review_quizzes: [0, 1].map((index) => ({
        ...choice,
        question_id: 1 + index,
        prompt: `barista 第${index + 1}题`,
        check_id: `word:1:${index}`,
        memory_activity: context,
      })),
    }
    const phraseItem = {
      ...review,
      id: 2,
      item_type: 'phrase',
      text: 'For here or to go?',
      meaning: '堂食还是带走？',
      review_quizzes: [0, 1].map((index) => ({
        ...choice,
        question_id: 2 + index,
        question_type: 'phrase_meaning_choice',
        prompt: `For here or to go? 第${index + 1}题`,
        check_id: `phrase:2:${index}`,
        memory_activity: context,
      })),
    }
    const remainingItems = [
      ...(completedKeys.has('word:1') ? [] : [wordItem]),
      ...(completedKeys.has('phrase:2') ? [] : [phraseItem]),
    ]
    return route.fulfill({
      json: {
        memory_activity: context,
        items: remainingItems,
        total: remainingItems.length,
      },
    })
  })
  await page.route('**/api/v1/review/complete', (route) => {
    const body = route.request().postDataJSON()
    finals.push(body)
    if (finals.length === 1) {
      return route.fulfill({ status: 503, json: { detail: 'offline final' } })
    }
    completedKeys.add(`${body.item_type}:${body.item_id}`)
    return route.fulfill({ json: { updated: 1 } })
  })

  await page.goto('/practice/review')
  await expect(page.getByRole('button', { name: '开始复习', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '继续复习', exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => ({
    review: localStorage.getItem('easyspeak_activity:v2:local:review'),
    req: localStorage.getItem('easyspeak_activity:v2:local:request:review'),
  }))).toEqual({ review: null, req: null })

  await page.getByRole('button', { name: '开始复习', exact: true }).click()

  // Question 1: item A (1/2) — completing 1st stage must NOT submit /review/complete
  await expect(page.getByText('第 1 / 4 题 · 本词 1/2')).toBeVisible()
  const q1Prompt = (await page.locator('.quiz-card-main .prompt').textContent()) ?? ''
  const firstKey = q1Prompt.startsWith('barista') ? 'word:1' : 'phrase:2'
  const secondKey = firstKey === 'word:1' ? 'phrase:2' : 'word:1'
  await page.locator('.opt').first().click()
  await page.getByRole('button', { name: '提交答案', exact: true }).click()
  await page.getByRole('button', { name: '继续', exact: true }).click()
  expect(finals).toHaveLength(0)

  // Question 2: must switch to item B (1/2), never consecutive same item
  await expect(page.getByText('第 2 / 4 题 · 本词 1/2')).toBeVisible()
  const q2Prompt = (await page.locator('.quiz-card-main .prompt').textContent()) ?? ''
  expect(q2Prompt.startsWith(secondKey === 'word:1' ? 'barista' : 'For here or to go?')).toBe(true)
  await page.locator('.opt').first().click()
  await page.getByRole('button', { name: '提交答案', exact: true }).click()
  await page.getByRole('button', { name: '继续', exact: true }).click()
  expect(finals).toHaveLength(0)

  // Question 3: item A (2/2) — completing all stages submits /review/complete with 503 retry
  await expect(page.getByText('第 3 / 4 题 · 本词 2/2')).toBeVisible()
  const q3Prompt = (await page.locator('.quiz-card-main .prompt').textContent()) ?? ''
  expect(q3Prompt.startsWith(firstKey === 'word:1' ? 'barista' : 'For here or to go?')).toBe(true)
  await page.locator('.opt').first().click()
  await page.getByRole('button', { name: '提交答案', exact: true }).click()
  await page.getByRole('button', { name: '继续', exact: true }).click()
  await expect(page.getByRole('button', { name: '重试保存', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '重试保存', exact: true }).click()

  expect(finals).toHaveLength(2)
  expect(finals[1]).toEqual(finals[0])
  expect(finals[0].memory?.items?.[0]?.answers).toHaveLength(2)
  expect(`${finals[0].item_type}:${finals[0].item_id}`).toBe(firstKey)

  // Question 4: item B (2/2) is now shown — exit halfway before finishing item B
  await expect(page.getByText('第 4 / 4 题 · 本词 2/2')).toBeVisible()
  const q4Prompt = (await page.locator('.quiz-card-main .prompt').textContent()) ?? ''
  expect(q4Prompt.startsWith(secondKey === 'word:1' ? 'barista' : 'For here or to go?')).toBe(true)

  // Exit halfway: no "继续复习", remaining incomplete item loads on next "开始复习"
  await page.getByRole('button', { name: '退出复习', exact: true }).click()
  await expect(page.getByText('退出复习？')).toBeVisible()
  await page.getByRole('button', { name: '退出', exact: true }).click()

  await expect(page.getByRole('button', { name: '开始复习', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '继续复习', exact: true })).toHaveCount(0)
  await expect(page.locator('.practice-start')).toContainText('1项')

  await page.getByRole('button', { name: '开始复习', exact: true }).click()
  expect(new Set(issued).size).toBe(2)
  await expect(page.getByText('第 1 / 2 题 · 本词 1/2')).toBeVisible()
  await page.locator('.opt').first().click()
  await page.getByRole('button', { name: '提交答案', exact: true }).click()
  await page.getByRole('button', { name: '继续', exact: true }).click()

  await expect(page.getByText('第 2 / 2 题 · 本词 2/2')).toBeVisible()
  await page.locator('.opt').first().click()
  await page.getByRole('button', { name: '提交答案', exact: true }).click()
  await page.getByRole('button', { name: '继续', exact: true }).click()
  await expect(page.getByText('复习完成！', { exact: true })).toBeVisible()
})

test('Review interleaves 3 multi-question items without back-to-back repeats and waits until full item completion', async ({ page }) => {
  await mockApp(page)
  await recoveryMedia(page)
  const finals: Array<{ item_type: string; item_id: number }> = []
  await page.route('**/api/v1/review/overview?*', (route) => route.fulfill({
    json: {
      due_count: 3,
      today_review_count: 3,
      memory_summary: { forgetting_count: 3, consolidating_count: 0, mastered_count: 0, new_count: 0 },
      calendar_dates: [],
    },
  }))
  await page.route('**/api/v1/review/due*', (route) => {
    const id = new URL(route.request().url()).searchParams.get('activity_id')!
    const context = { version: 2, source: 'review', activity_id: id }
    const makeItem = (itemId: number, label: string) => ({
      ...review,
      id: itemId,
      item_type: 'word',
      text: label,
      review_quizzes: [0, 1].map((index) => ({
        ...choice,
        question_id: itemId * 10 + index,
        prompt: `${label}::${index}`,
        check_id: `word:${itemId}:${index}`,
        memory_activity: context,
      })),
    })
    return route.fulfill({
      json: {
        memory_activity: context,
        items: [makeItem(1, 'alpha'), makeItem(2, 'bravo'), makeItem(3, 'charlie')],
        total: 3,
      },
    })
  })
  await page.route('**/api/v1/review/complete', (route) => {
    finals.push(route.request().postDataJSON())
    return route.fulfill({ json: { updated: 1 } })
  })

  await page.goto('/practice/review')
  await page.getByRole('button', { name: '开始复习', exact: true }).click()

  const seenOrder: string[] = []
  for (let idx = 0; idx < 6; idx++) {
    await expect(page.getByText(`第 ${idx + 1} / 6 题`)).toBeVisible()
    const prompt = (await page.locator('.quiz-card-main .prompt').textContent()) ?? ''
    seenOrder.push(prompt.split('::')[0])
    await page.locator('.opt').first().click()
    await page.getByRole('button', { name: '提交答案', exact: true }).click()
    await page.getByRole('button', { name: '继续', exact: true }).click()
    if (idx < 3) {
      expect(finals).toHaveLength(0)
    }
  }

  for (let i = 1; i < seenOrder.length; i++) {
    expect(seenOrder[i]).not.toBe(seenOrder[i - 1])
  }
  expect(finals).toHaveLength(3)
  await expect(page.getByText('复习完成！', { exact: true })).toBeVisible()
})

// These imports intentionally execute in Playwright's Node discovery process, without Vite or localStorage.
test('Learn persistence and activity scope modules are safe to import outside the browser', () => {
  expect(typeof draftKey).toBe('function')
  expect(typeof activityStorageKey).toBe('function')
})
