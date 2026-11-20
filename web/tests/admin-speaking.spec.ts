import { expect, test, type Page } from '@playwright/test'
import { mockApp } from './fixtures'

const categoryNames = [
  ['life', '生活场景'],
  ['travel', '旅行出行'],
  ['work', '职场商务'],
  ['social', '社交关系'],
  ['shopping', '购物消费'],
  ['health', '医疗健康'],
  ['education', '学习教育'],
  ['communication', '电话邮件'],
  ['emergency', '紧急情况'],
  ['entertainment', '文化娱乐'],
] as const

type JobStatus = 'running' | 'done' | 'failed'

type Question = {
  id: number
  category: { id: number; key: string; title: string }
  sequence: number
  chinese_text: string
  communicative_intent: string
  reference_answers: string[]
  key_language: string[]
  difficulty: 'basic' | 'intermediate' | 'advanced'
  subscene_tags: string[]
  register: 'casual' | 'neutral' | 'polite' | 'formal'
  status: 'legacy' | 'pending' | 'published' | 'rejected' | 'disabled'
  source: 'legacy' | 'ai'
  source_job_id: string | null
  version: number
  rejection_reason: string | null
  reviewed_at: string | null
  published_at: string | null
  created_at: string | null
  updated_at: string | null
}

const pendingQuestion: Question = {
  id: 501,
  category: { id: 1, key: 'life', title: '生活场景' },
  sequence: 1,
  chinese_text: '你明天下午三点方便吗？',
  communicative_intent: '礼貌确认对方明天下午是否有空。',
  reference_answers: ['Does three tomorrow afternoon work for you?'],
  key_language: ['work for you'],
  difficulty: 'basic',
  subscene_tags: ['约时间'],
  register: 'polite',
  status: 'pending',
  source: 'ai',
  source_job_id: 'seed-job',
  version: 1,
  rejection_reason: null,
  reviewed_at: null,
  published_at: null,
  created_at: '2026-11-20T01:00:00Z',
  updated_at: '2026-11-20T01:00:00Z',
}

const secondPendingQuestion: Question = {
  ...pendingQuestion,
  id: 502,
  sequence: 2,
  chinese_text: '我今晚可能会晚一点回家。',
  communicative_intent: '提前告诉家人自己会晚归。',
  reference_answers: ["I might be home a little late tonight."],
  key_language: ['be home late'],
  subscene_tags: ['家庭日程'],
  register: 'neutral',
}

function cloneQuestion(question: Question): Question {
  return {
    ...question,
    category: { ...question.category },
    reference_answers: [...question.reference_answers],
    key_language: [...question.key_language],
    subscene_tags: [...question.subscene_tags],
  }
}

function makeJob(
  id: string,
  status: JobStatus,
  options: {
    retryOf?: string | null
    error?: string | null
    progress?: number
    categoryKey?: string
    categoryId?: number
  } = {},
) {
  return {
    id,
    category_id: options.categoryId ?? 1,
    category_key: options.categoryKey ?? 'life',
    focus: null,
    requested_count: 20,
    status,
    model: 'deepseek-chat',
    progress: options.progress ?? (status === 'running' ? 35 : 100),
    started_at: '2026-11-20T01:00:00Z',
    finished_at: status === 'running' ? null : '2026-11-20T01:01:00Z',
    duration_ms: status === 'running' ? null : 60000,
    result: status === 'done' ? { candidate_count: 20, prompt_ids: [503] } : null,
    error: options.error ?? null,
    retry_of: options.retryOf ?? null,
  }
}

async function mockSpeakingAdmin(
  page: Page,
  options: {
    initialJob?: 'done' | 'failed'
    progressSequence?: number[]
    parallelGeneration?: boolean
  } = {},
) {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'speaking-admin-test'))
  const state = {
    counts: Object.fromEntries(categoryNames.map(([key], index) => [
      key,
      {
        pending: key === 'life' ? 2 : 0,
        published: key === 'life' ? 19 : index === 1 ? 12 : 0,
      },
    ])),
    questions: [pendingQuestion, secondPendingQuestion].map(cloneQuestion),
    calls: [] as { method: string; path: string; query: URLSearchParams; body: unknown }[],
    pollCounts: {} as Record<string, number>,
    generationFocus: [] as string[],
    retryCalls: 0,
  }

  const job = (
    id: string,
    status: JobStatus,
    retryOf: string | null = null,
    error: string | null = null,
    progress?: number,
    categoryKey = 'life',
  ) => {
    const request = state.calls.find((call) => call.path.endsWith(`/generate/jobs/${id}`))
    return {
      ...makeJob(id, status, {
        retryOf,
        error,
        progress,
        categoryKey,
        categoryId: categoryKey === 'travel' ? 2 : 1,
      }),
      focus: request?.body && typeof request.body === 'object' && 'focus' in request.body
        ? String((request.body as { focus?: string }).focus ?? '')
        : null,
    }
  }

  const categoryResponse = () => ({
    categories: categoryNames.map(([key, title], index) => {
      const counts = state.counts[key as keyof typeof state.counts]
      return {
        id: index + 1,
        key,
        title,
        description: `${title}下的真实日常表达`,
        version: 1,
        enabled: true,
        pending_count: counts.pending,
        published_count: counts.published,
        rejected_count: 0,
        disabled_count: 0,
        legacy_count: 0,
        required_count: 20,
        ready: counts.published >= 20,
      }
    }),
  })

  await page.route('**/api/v1/admin/speaking/**', async (route) => {
    const request = route.request()
    const method = request.method()
    const url = new URL(request.url())
    const path = url.pathname.replace('/api/v1', '')
    let body: unknown
    try {
      body = method === 'GET' ? undefined : request.postDataJSON()
    } catch {
      body = undefined
    }
    state.calls.push({ method, path, query: url.searchParams, body })
    const json = (data: unknown, status = 200) => route.fulfill({ status, json: data })

    if (path === '/admin/speaking/categories' && method === 'GET') {
      return json(categoryResponse())
    }

    if (path === '/admin/speaking/questions' && method === 'GET') {
      const category = url.searchParams.get('category')
      const status = url.searchParams.get('status')
      const query = (url.searchParams.get('q') ?? '').toLowerCase()
      const matching = state.questions.filter((question) => (
        (!category || question.category.key === category)
        && (!status || question.status === status)
        && (!query || `${question.chinese_text} ${question.communicative_intent}`.toLowerCase().includes(query))
      ))
      return json({
        items: matching,
        total: matching.length,
        page: 1,
        pages: 1,
        size: Number(url.searchParams.get('size') ?? 10),
      })
    }

    if (path === '/admin/speaking/questions/batch-review' && method === 'POST') {
      const payload = body as {
        ids: number[]
        action: 'publish' | 'reject'
        reason?: string
      }
      const ids = [...new Set(payload.ids)]
      const questions = ids.map((id) => (
        state.questions.find((question) => question.id === id)
      ))
      if (questions.some((question) => question?.status !== 'pending')) {
        return json({ detail: { code: 'invalid_question_status' } }, 409)
      }
      for (const question of questions) {
        if (!question) continue
        question.status = payload.action === 'publish' ? 'published' : 'rejected'
        question.rejection_reason = payload.action === 'reject'
          ? (payload.reason ?? '').trim()
          : null
        question.reviewed_at = '2026-11-20T02:10:00Z'
        question.published_at = payload.action === 'publish'
          ? '2026-11-20T02:10:00Z'
          : null
        question.updated_at = '2026-11-20T02:10:00Z'
        state.counts.life.pending -= 1
        if (payload.action === 'publish') state.counts.life.published += 1
      }
      return json({
        action: payload.action,
        updated_count: ids.length,
        question_ids: ids,
      })
    }

    if (/^\/admin\/speaking\/questions\/\d+$/.test(path) && method === 'PUT') {
      const id = Number(path.split('/').at(-1))
      const current = state.questions.find((question) => question.id === id)
      if (!current) return json({ detail: 'question not found' }, 404)
      const update = body as Partial<Question>
      Object.assign(current, update, {
        status: ['published', 'rejected'].includes(current.status) ? 'pending' : current.status,
        rejection_reason: null,
        reviewed_at: null,
        version: current.version + 1,
        updated_at: '2026-11-20T02:00:00Z',
      })
      return json(current)
    }

    if (/^\/admin\/speaking\/questions\/\d+\/publish$/.test(path) && method === 'POST') {
      const id = Number(path.split('/')[4])
      const current = state.questions.find((question) => question.id === id)
      if (!current) return json({ detail: 'question not found' }, 404)
      const wasPublished = current.status === 'published'
      current.status = 'published'
      current.reviewed_at = '2026-11-20T02:05:00Z'
      current.published_at = '2026-11-20T02:05:00Z'
      current.updated_at = '2026-11-20T02:05:00Z'
      if (!wasPublished) {
        state.counts.life.pending -= 1
        state.counts.life.published += 1
      }
      return json(current)
    }

    if (/^\/admin\/speaking\/questions\/\d+\/reject$/.test(path) && method === 'POST') {
      const id = Number(path.split('/')[4])
      const current = state.questions.find((question) => question.id === id)
      if (!current) return json({ detail: 'question not found' }, 404)
      current.status = 'rejected'
      current.rejection_reason = (body as { reason: string }).reason
      current.reviewed_at = '2026-11-20T02:06:00Z'
      current.updated_at = '2026-11-20T02:06:00Z'
      state.counts.life.pending -= 1
      return json(current)
    }

    if (path === '/admin/speaking/categories/life/generate' && method === 'POST') {
      state.generationFocus.push(String((body as { focus?: string } | undefined)?.focus ?? ''))
      return json({ job: job('job-1', 'running', null, null, 35) })
    }

    if (
      options.parallelGeneration
      && path === '/admin/speaking/categories/travel/generate'
      && method === 'POST'
    ) {
      state.generationFocus.push(String((body as { focus?: string } | undefined)?.focus ?? ''))
      return json({ job: job('travel-job-1', 'running', null, null, 40, 'travel') })
    }

    if (path === '/admin/speaking/generate/jobs/job-1' && method === 'GET') {
      const pollCount = (state.pollCounts['job-1'] ?? 0) + 1
      state.pollCounts['job-1'] = pollCount
      if (options.parallelGeneration) {
        return json(job('job-1', 'running', null, null, 50))
      }
      if (options.initialJob === 'failed') {
        return json(job('job-1', 'failed', null, '模型返回格式错误'))
      }
      const nextProgress = options.progressSequence?.[pollCount - 1]
      if (nextProgress !== undefined) {
        return json(job('job-1', 'running', null, null, nextProgress))
      }
      state.counts.life.pending += 20
      state.questions.unshift({
        ...pendingQuestion,
        id: 503,
        sequence: 3,
        chinese_text: '补题后新增的待审核题目。',
        source_job_id: 'job-1',
      })
      return json(job('job-1', 'done'))
    }

    if (
      options.parallelGeneration
      && path === '/admin/speaking/generate/jobs/travel-job-1'
      && method === 'GET'
    ) {
      state.pollCounts['travel-job-1'] = (state.pollCounts['travel-job-1'] ?? 0) + 1
      return json(job('travel-job-1', 'running', null, null, 60, 'travel'))
    }

    if (path === '/admin/speaking/generate/jobs/job-1/retry' && method === 'POST') {
      state.retryCalls += 1
      return json({ job: job('job-2', 'running', 'job-1') })
    }

    if (path === '/admin/speaking/generate/jobs/job-2' && method === 'GET') {
      state.pollCounts['job-2'] = (state.pollCounts['job-2'] ?? 0) + 1
      state.counts.life.pending += 20
      return json(job('job-2', 'done', 'job-1'))
    }

    return json({ detail: { message: `Unhandled speaking admin fixture: ${method} ${path}` } }, 404)
  })

  return state
}

async function openSpeakingAdmin(page: Page) {
  await page.goto('/admin')
  await page.getByRole('tab', { name: '口语题库', exact: true }).click()
  await expect(page.locator('.speaking-admin')).toBeVisible()
}

test('admin shows all categories, tracks the 20-question gate and polls AI generation', async ({ page }) => {
  const state = await mockSpeakingAdmin(page, { progressSequence: [55, 82] })
  await openSpeakingAdmin(page)

  const categoryTabs = page.getByRole('tablist', { name: '口语分类' }).getByRole('tab')
  await expect(categoryTabs).toHaveCount(10)
  await expect(categoryTabs.first()).toContainText('生活场景')
  await expect(categoryTabs.first()).toContainText('题库 19/20')
  await expect(categoryTabs.nth(1)).toContainText('题库 12/20')
  await expect(categoryTabs.last()).toContainText('文化娱乐')
  await expect(categoryTabs.last()).toContainText('题库 0/20')
  await expect(page.getByRole('tablist', { name: '口语分类' })).not.toContainText('已开放')

  await page.getByPlaceholder('如：租房、约时间、邻里沟通').fill('约时间和邻里沟通')
  await page.getByRole('button', { name: 'AI 补 20 道候选题' }).click()
  await expect(page.getByText('AI 正在生成并校验候选题')).toBeVisible()
  const progress = page.getByRole('progressbar', { name: 'AI 生成进度' })
  const progressLabel = page.locator('.speaking-admin__job-progress')
  await expect(progress).toBeVisible()
  await expect(progress).toHaveAttribute('aria-valuenow', '35')
  await expect(progressLabel.getByText('35%')).toBeVisible()
  await expect(progress).toHaveAttribute('aria-valuenow', '55', { timeout: 3000 })
  await expect(progressLabel.getByText('55%')).toBeVisible()
  await expect(progress).toHaveAttribute('aria-valuenow', '82', { timeout: 3000 })
  await expect(progressLabel.getByText('82%')).toBeVisible()
  await expect(page.getByText('已生成 20 道', { exact: true })).toBeVisible({ timeout: 6000 })
  await expect(page.getByText('已生成 20 道待审核题')).toBeVisible()
  await expect(page.getByText('补题后新增的待审核题目。')).toBeVisible()
  expect(state.generationFocus).toEqual(['约时间和邻里沟通'])
  expect(state.pollCounts['job-1']).toBeGreaterThan(0)
})

test('admin retries a failed generation job without creating candidates prematurely', async ({ page }) => {
  const state = await mockSpeakingAdmin(page, { initialJob: 'failed' })
  await openSpeakingAdmin(page)
  await page.getByRole('button', { name: 'AI 补 20 道候选题' }).click()
  await expect(
    page.locator('.speaking-admin__job').getByText('模型返回格式错误', { exact: true }),
  ).toBeVisible({ timeout: 6000 })
  expect(state.counts.life.pending).toBe(2)

  await page.getByRole('button', { name: '重试补题' }).click()
  await expect.poll(() => state.retryCalls).toBe(1)
  await expect(page.getByText('已生成 20 道', { exact: true })).toBeVisible({ timeout: 6000 })
  expect(state.counts.life.pending).toBe(22)
  await expect.poll(() => state.pollCounts['job-2']).toBeGreaterThan(0)
})

test('admin can start generation in another category while the first is running', async ({ page }) => {
  const state = await mockSpeakingAdmin(page, { parallelGeneration: true })
  await openSpeakingAdmin(page)

  await page.getByRole('button', { name: 'AI 补 20 道候选题' }).click()
  await expect(page.getByRole('progressbar', { name: 'AI 生成进度' })).toHaveAttribute(
    'aria-valuenow',
    '50',
  )
  await expect.poll(() => state.pollCounts['job-1']).toBeGreaterThan(0)

  await page.getByRole('tab', { name: /旅行出行/ }).click()
  const generateButton = page.getByRole('button', { name: 'AI 补 20 道候选题' })
  await expect(generateButton).toBeEnabled()
  await generateButton.click()

  await expect.poll(() => (
    state.calls.some((call) => (
      call.path === '/admin/speaking/categories/travel/generate'
      && call.method === 'POST'
    ))
  )).toBe(true)
  await expect(page.getByRole('progressbar', { name: 'AI 生成进度' })).toHaveAttribute(
    'aria-valuenow',
    '60',
  )
  await expect.poll(() => state.pollCounts['job-1']).toBeGreaterThan(1)

  await page.getByRole('tab', { name: /生活场景/ }).click()
  await expect(page.getByRole('progressbar', { name: 'AI 生成进度' })).toHaveAttribute(
    'aria-valuenow',
    '50',
  )
  await expect(generateButton).toBeDisabled()
})

test('admin edits and publishes a candidate, then rejects another with a required reason', async ({ page }) => {
  const state = await mockSpeakingAdmin(page)
  await openSpeakingAdmin(page)

  await page.getByRole('button', { name: `编辑 ${pendingQuestion.chinese_text}` }).click()
  const dialog = page.getByRole('dialog', { name: '题目详情' })
  await expect(dialog).toBeVisible()
  const chinese = dialog.getByLabel('中文原句')
  await chinese.fill('你明天下午四点方便吗？')
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect.poll(() => state.calls.filter((call) => call.method === 'PUT').length).toBe(1)
  await dialog.getByRole('button', { name: '审核通过' }).click()
  await expect(dialog).toBeHidden()
  await expect.poll(() => state.questions.find((question) => question.id === 501)?.status).toBe('published')
  expect(state.counts.life.published).toBe(20)

  await page.getByRole('button', { name: `编辑 ${secondPendingQuestion.chinese_text}` }).click()
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '驳回', exact: true }).click()
  await expect(dialog.getByText('请填写驳回原因')).toBeVisible()
  await dialog.getByLabel('驳回原因（驳回时必填）').fill('中文表达不够自然，请换一个日常说法。')
  await dialog.getByRole('button', { name: '驳回', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect.poll(() => state.questions.find((question) => question.id === 502)?.status).toBe('rejected')
  await expect(page.getByText('中文表达不够自然，请换一个日常说法。')).toBeVisible()
})

test('admin batch publishes all pending questions on the current page', async ({ page }) => {
  const state = await mockSpeakingAdmin(page)
  await openSpeakingAdmin(page)

  await page.getByRole('checkbox', { name: '选择本页待审核' }).check()
  await expect(page.getByText('已选 2 题', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '批量通过' }).click()

  await expect.poll(() => (
    state.calls.find((call) => call.path === '/admin/speaking/questions/batch-review')?.body
  )).toEqual({
    ids: [501, 502],
    action: 'publish',
  })
  await expect(page.getByText('已批量发布 2 道题')).toBeVisible()
  await expect.poll(() => (
    state.questions.filter((question) => question.status === 'published').length
  )).toBe(2)
  expect(state.counts.life.pending).toBe(0)
  expect(state.counts.life.published).toBe(21)
  await expect(page.getByText('已选 2 题', { exact: true })).toBeHidden()
})

test('admin batch rejects selected questions with one required reason', async ({ page }) => {
  const state = await mockSpeakingAdmin(page)
  await openSpeakingAdmin(page)

  await page.getByRole('checkbox', {
    name: `选择 ${secondPendingQuestion.chinese_text}`,
  }).check()
  await expect(page.getByText('已选 1 题', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '批量驳回' }).click()
  await page.getByRole('button', { name: '确认驳回' }).click()
  await expect(page.getByText('请填写批量驳回原因')).toBeVisible()
  expect(
    state.calls.some((call) => call.path === '/admin/speaking/questions/batch-review'),
  ).toBe(false)

  await page.getByLabel('批量驳回原因').fill('这些句子不够贴近日常口语，请统一重写。')
  await page.getByRole('button', { name: '确认驳回' }).click()
  await expect.poll(() => (
    state.calls.find((call) => call.path === '/admin/speaking/questions/batch-review')?.body
  )).toEqual({
    ids: [502],
    action: 'reject',
    reason: '这些句子不够贴近日常口语，请统一重写。',
  })
  await expect(page.getByText('已批量驳回 1 道题')).toBeVisible()
  expect(state.questions.find((question) => question.id === 502)?.status).toBe('rejected')
  expect(state.questions.find((question) => question.id === 501)?.status).toBe('pending')
  expect(state.counts.life.pending).toBe(1)
})

test('speaking admin stays bounded across supported widths', async ({ page }, testInfo) => {
  await mockSpeakingAdmin(page)
  await openSpeakingAdmin(page)
  await page.getByRole('checkbox', { name: '选择本页待审核' }).check()
  await page.getByRole('button', { name: '批量驳回' }).click()
  await expect(page.getByLabel('批量驳回原因')).toBeVisible()
  for (const width of [360, 390, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 950 })
    await expect(page.locator('.speaking-admin')).toBeVisible()
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow, `overflow at ${width}px`).toBeLessThanOrEqual(1)
    if (width === 360 || width === 1440) {
      await page.screenshot({
        path: testInfo.outputPath(`admin-speaking-${width}.png`),
        fullPage: true,
        animations: 'disabled',
      })
    }
  }
})
