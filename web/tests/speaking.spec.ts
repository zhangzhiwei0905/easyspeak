import { expect, test, type Page } from '@playwright/test'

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

const categories = categoryNames.map(([key, title], index) => ({
  id: index + 1,
  key,
  title,
  description: index === 0 ? '租房、家务、日程和日常沟通' : `${title}下的真实日常表达`,
  version: 1,
  status: index === 0 ? 'available' : 'preparing',
  available: index === 0,
  published_count: index === 0 ? 24 : index === 1 ? 15 : 0,
  required_count: 20,
  progress: {
    practiced_count: index === 0 ? 7 : 0,
    published_count: index === 0 ? 24 : index === 1 ? 15 : 0,
    new_count: index === 0 ? 17 : index === 1 ? 15 : 0,
  },
}))

const prompt = {
  prompt_id: 1,
  sequence: 1,
  chinese_text: '你明天下午三点方便吗？',
  communicative_intent: '礼貌确认对方明天下午是否有空。',
  reference_answers: ['Does three tomorrow afternoon work for you?'],
  key_language: ['work for you'],
  difficulty: 'basic',
  subscene_tags: ['约时间'],
  register: 'polite',
  version: 1,
}

const session = {
  session_id: '11111111-1111-4111-8111-111111111111',
  category: {
    id: 1,
    key: 'life',
    title: '生活场景',
    description: categories[0].description,
    version: 1,
  },
  scene: {
    scene_id: 1,
    slug: 'life',
    title: '生活场景',
    description: categories[0].description,
    setting: '日常交流',
    user_role: '表达者',
    counterpart_role: '交流对象',
    register: '自然口语',
    difficulty: 'mixed',
    communicative_goal: categories[0].description,
    objectives: [],
    version: 1,
  },
  current_sequence: 1,
  total_sequences: 10,
  status: 'in_progress',
  prompt,
  attempt: null,
  summary: null,
  summary_status: null,
  summary_model: null,
}

const attempt = {
  attempt_id: '22222222-2222-4222-8222-222222222222',
  sequence: 1,
  transcript: 'Are you free at three tomorrow afternoon?',
  feedback: {
    score: 91,
    verdict: 'excellent',
    dimension_scores: {
      semantic_accuracy: 29,
      grammar: 23,
      expression_flow: 18,
      naturalness: 14,
      context_fit: 7,
    },
    corrected_translation: 'Does three tomorrow afternoon work for you?',
    most_natural_version: 'Does three tomorrow afternoon work for you?',
    alternative_versions: ['Are you free tomorrow at three?'],
    diagnoses: [{
      original: 'Are you free at three tomorrow afternoon?',
      issue_type: 'collocation',
      problem_zh: '原表达语义正确，可以保留；work for you 更像母语者约时间时的口语。',
      contrast: null,
    }],
    overall_comment_zh: '原表达语义正确、礼貌得体。work for you 会让约时间听起来更自然。',
    retry_focus: '试试用 Does ... work for you? 来确认时间。',
  },
  evaluator: { model: 'deepseek-chat', is_deepseek: true },
  can_advance: true,
  created_at: '2026-11-20T10:00:00Z',
}

async function mockSpeaking(
  page: Page,
  options: {
    accessCode?: string
    recoverAttempt?: boolean
    chunkDelayMs?: number
    emitEmptyAudio?: boolean
    attemptStatus?: number
    attemptDetail?: { code: string; message: string }
  } = {},
) {
  const calls: string[] = []
  let attemptRequests = 0
  await page.addInitScript(({ accessCode, chunkDelayMs, emitEmptyAudio }) => {
    localStorage.setItem('easyspeak_token', 'speaking-test-token')
    if (accessCode) localStorage.setItem('easyspeak_access_code', accessCode)
    const fakeGetUserMedia = async () => ({
      getTracks: () => [{ stop() {} }],
    })
    if (navigator.mediaDevices) {
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
        configurable: true,
        value: fakeGetUserMedia,
      })
    }
    Object.defineProperty(MediaDevices.prototype, 'getUserMedia', {
      configurable: true,
      value: fakeGetUserMedia,
    })
    class FakeMediaRecorder {
      static isTypeSupported() { return true }
      state = 'inactive'
      mimeType = 'audio/webm'
      ondataavailable: ((event: { data: Blob }) => void) | null = null
      onstop: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor() {}
      start() {
        this.state = 'recording'
        if (!emitEmptyAudio) {
          setTimeout(() => this.ondataavailable?.({ data: new Blob(['voice'], { type: 'audio/webm' }) }), chunkDelayMs)
        }
      }
      stop() {
        if (this.state === 'inactive') return
        this.state = 'inactive'
        this.onstop?.()
      }
    }
    Object.defineProperty(window, 'MediaRecorder', { configurable: true, value: FakeMediaRecorder })
  }, {
    accessCode: options.accessCode ?? '',
    chunkDelayMs: options.chunkDelayMs ?? 20,
    emitEmptyAudio: options.emitEmptyAudio ?? false,
  })
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname.replace('/api/v1', '')
    calls.push(`${route.request().method()} ${path}`)
    const json = (data: unknown, status = 200) => route.fulfill({ status, json: data })
    if (path === '/auth/me') return json({ authenticated: true, openid: 'test-user' })
    if (path === '/auth/web-login') return json({ token: 'recovered-token' })
    if (path === '/speaking/categories') return json({ categories })
    if (path === '/speaking/sessions' && route.request().method() === 'POST') return json(session)
    if (path === `/speaking/sessions/${session.session_id}`) return json(session)
    if (path.endsWith('/attempts')) {
      attemptRequests += 1
      if (options.recoverAttempt && attemptRequests === 1) {
        return json({ detail: 'expired token' }, 401)
      }
      if (options.attemptStatus && options.attemptStatus >= 400) {
        return json({ detail: options.attemptDetail ?? 'failed' }, options.attemptStatus)
      }
      return json(attempt)
    }
    if (path.endsWith('/advance')) {
      return json({
        ...session,
        current_sequence: 2,
        prompt: {
          ...prompt,
          prompt_id: 2,
          sequence: 2,
          chinese_text: '我今晚可能会晚一点回家。',
          subscene_tags: ['日程'],
          register: 'casual',
        },
      })
    }
    if (path.endsWith('/playback')) {
      return route.fulfill({ status: 200, contentType: 'audio/mpeg', body: Buffer.from([0x49, 0x44, 0x33, 0, 0, 0]) })
    }
    return json({ detail: `Unhandled fixture: ${path}` }, 404)
  })
  return calls
}

test('records one prompt, shows immediate feedback and advances', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  const calls = await mockSpeaking(page)
  await page.goto('/practice/speaking')
  await expect(page.getByRole('heading', { name: '口语翻译', exact: true })).toBeVisible()
  await expect(
    page.locator('li').filter({ hasText: '旅行出行' }).getByText('题库准备中'),
  ).toBeVisible()
  await expect(page.getByText('已练 7 / 题库 24')).toBeVisible()
  await page.getByRole('button', { name: /开始/ }).click()
  await expect(page.getByText('你明天下午三点方便吗？')).toBeVisible()

  await page.getByRole('button', { name: '开始录音' }).click()
  await expect(page.getByRole('button', { name: '停止录音' })).toBeVisible()
  await page.getByRole('button', { name: '停止录音' }).click()

  await expect(page.getByText('91', { exact: true })).toBeVisible()
  await expect(
    page.locator('.speaking-transcript p').getByText('Are you free at three tomorrow afternoon?'),
  ).toBeVisible()
  await expect(page.getByText('评价模型：DeepSeek')).toBeVisible()
  const feedbackLayout = await page.evaluate(() => {
    const feedback = document.querySelector('.speaking-feedback')?.getBoundingClientRect()
    const actions = document.querySelector('.speaking-actions')?.getBoundingClientRect()
    return {
      feedbackBottom: feedback?.bottom ?? 0,
      actionsTop: actions?.top ?? 0,
    }
  })
  expect(feedbackLayout.feedbackBottom).toBeLessThanOrEqual(feedbackLayout.actionsTop + 1)
  await page.screenshot({ path: testInfo.outputPath('speaking-feedback-1440.png'), fullPage: true, animations: 'disabled' })
  expect(calls.some((call) => call === 'POST /speaking/sessions/11111111-1111-4111-8111-111111111111/attempts')).toBe(true)
  await page.getByRole('button', { name: '播放最自然表达' }).click()
  await expect.poll(
    () => calls.some((call) => call === 'POST /speaking/attempts/22222222-2222-4222-8222-222222222222/playback'),
  ).toBe(true)

  await page.getByRole('button', { name: '下一句' }).click()
  await expect(page.getByText('我今晚可能会晚一点回家。')).toBeVisible()
  await expect(page.getByText('第 2 句')).toBeVisible()
})

test('speaking upload silently refreshes an expired session', async ({ page }) => {
  const calls = await mockSpeaking(page, { accessCode: 'saved-code', recoverAttempt: true })
  await page.goto('/practice/speaking')
  await page.getByRole('button', { name: /开始/ }).click()
  await page.getByRole('button', { name: '开始录音' }).click()
  await page.getByRole('button', { name: '停止录音' }).click()
  await expect(page.getByText('91', { exact: true })).toBeVisible()
  expect(calls.filter((call) => call === 'POST /speaking/sessions/11111111-1111-4111-8111-111111111111/attempts')).toHaveLength(2)
  expect(calls).toContain('POST /auth/web-login')
  await expect.poll(() => page.evaluate(() => localStorage.getItem('easyspeak_token'))).toBe('recovered-token')
})

test('completed round renders deterministic summary and continues the same category', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('easyspeak_token', 'speaking-test-token'))
  const calls: string[] = []
  const completed = {
    ...session,
    category: {
      ...session.category,
      key: 'work',
      title: '职场商务',
      description: '同事沟通、会议、请假和工作安排',
    },
    scene: {
      ...session.scene,
      slug: 'work',
      title: '职场商务',
      description: '同事沟通、会议、请假和工作安排',
    },
    current_sequence: 10,
    status: 'completed',
    prompt: null,
    attempt: null,
    summary_status: 'failed',
    summary_model: null,
    summary: {
      score: 84,
      dimension_scores: {
        semantic_accuracy: 26,
        grammar: 21,
        expression_flow: 16,
        naturalness: 12,
        context_fit: 9,
      },
      strengths: ['信息完整，句子组织稳定。'],
      recurring_problems: ['情态动词出现了 3 次'],
      recap_prompts: [
        { sequence: 2, chinese_text: '这个方案今天能发给我吗？', score: 72 },
        { sequence: 8, chinese_text: '我明天上午可能需要请半天假。', score: 74 },
      ],
      narrative_status: 'fallback',
    },
  }
  const continued = {
    ...session,
    session_id: '33333333-3333-4333-8333-333333333333',
    category: completed.category,
    scene: completed.scene,
    current_sequence: 1,
    status: 'in_progress',
    summary_status: null,
    summary: null,
  }
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '')
    calls.push(`${route.request().method()} ${path}`)
    const json = (data: unknown) => route.fulfill({ status: 200, json: data })
    if (path === '/auth/me') return json({ authenticated: true, openid: 'test-user' })
    if (path === '/speaking/sessions' && route.request().method() === 'POST') return json(continued)
    if (path === `/speaking/sessions/${session.session_id}`) return json(completed)
    if (path === `/speaking/sessions/${continued.session_id}`) return json(continued)
    return json({})
  })
  await page.goto(`/practice/speaking/${session.session_id}`)
  await expect(page.getByRole('heading', { name: '职场商务', exact: true })).toBeVisible()
  await expect(page.getByText('84', { exact: true })).toBeVisible()
  await expect(page.getByText('我明天上午可能需要请半天假。')).toBeVisible()
  await expect(page.getByRole('button', { name: '重试讲解' })).toBeVisible()
  await page.getByRole('button', { name: /继续练本类 10 句/ }).click()
  expect(calls).toContain('POST /speaking/sessions')
  await expect(page).toHaveURL(`/practice/speaking/${continued.session_id}`)
})

test('speaking pages have no horizontal overflow at supported widths', async ({ page }, testInfo) => {
  await mockSpeaking(page)
  for (const width of [360, 390, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/practice/speaking')
    await expect(page.getByRole('heading', { name: '口语翻译', exact: true })).toBeVisible()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow, `overflow at ${width}px`).toBeLessThanOrEqual(1)
    if (width === 360 || width === 1440) {
      await page.screenshot({
        path: testInfo.outputPath(`speaking-hub-${width}.png`),
        fullPage: true,
        animations: 'disabled',
      })
    }
  }
})

test('starts recording instantly, supports cancel, and submits for scoring', async ({ page }) => {
  await mockSpeaking(page, { chunkDelayMs: 220 })
  await page.goto(`/practice/speaking/${session.session_id}`)
  await page.getByRole('button', { name: '开始录音' }).click()
  await expect(page.getByRole('button', { name: '停止录音' })).toBeVisible()
  await expect(page.getByRole('button', { name: '取消录音' })).toBeVisible()
  await page.getByRole('button', { name: '取消录音' }).click()
  await expect(page.getByRole('button', { name: '开始录音' })).toBeVisible()

  await page.getByRole('button', { name: '开始录音' }).click()
  await expect(page.getByRole('button', { name: '停止录音' })).toBeVisible()
  await page.waitForTimeout(320)
  await page.getByRole('button', { name: '停止录音' }).click()
  await expect(page.getByText('91', { exact: true })).toBeVisible()
})

test('reports empty audio instead of silently dropping chunks', async ({ page }) => {
  const calls = await mockSpeaking(page, { emitEmptyAudio: true })
  await page.goto(`/practice/speaking/${session.session_id}`)
  await page.getByRole('button', { name: '开始录音' }).click()
  await expect(page.getByRole('button', { name: '停止录音' })).toBeVisible({ timeout: 2500 })
  await page.getByRole('button', { name: '停止录音' }).click()
  await expect(page.getByRole('alert')).toContainText('没有录到声音')
  expect(calls.some((call) => call.endsWith('/attempts'))).toBe(false)
})

test('hides retry evaluation button on 422 empty_transcript and keeps it on 502', async ({ page }) => {
  await mockSpeaking(page, {
    attemptStatus: 422,
    attemptDetail: { code: 'empty_transcript', message: '没有识别到英文内容，请重录' },
  })
  await page.goto(`/practice/speaking/${session.session_id}`)
  await page.getByRole('button', { name: '开始录音' }).click()
  await expect(page.getByRole('button', { name: '停止录音' })).toBeVisible()
  await page.getByRole('button', { name: '停止录音' }).click()
  await expect(page.getByRole('alert')).toContainText('没有识别到英文内容，请重录')
  await expect(page.getByRole('button', { name: '重试评价' })).toHaveCount(0)

  await page.unrouteAll()
  await mockSpeaking(page, {
    attemptStatus: 502,
    attemptDetail: { code: 'stt_failed', message: '语音转写失败，请重试' },
  })
  await page.goto(`/practice/speaking/${session.session_id}`)
  await page.getByRole('button', { name: '开始录音' }).click()
  await expect(page.getByRole('button', { name: '停止录音' })).toBeVisible()
  await page.getByRole('button', { name: '停止录音' }).click()
  await expect(page.getByRole('alert')).toContainText('语音转写失败，请重试')
  await expect(page.getByRole('button', { name: '重试评价' })).toBeVisible()
})

test('supports text input submission, feedback, playback, mode persistence, and retry rules', async ({ page }) => {
  await mockSpeaking(page)
  const capturedBodies: string[] = []
  await page.route('**/api/v1/speaking/sessions/*/attempts', async (route) => {
    capturedBodies.push(route.request().postData() ?? '')
    return route.fulfill({
      status: 200,
      json: {
        ...attempt,
        input_mode: 'text',
        transcript: 'Does three tomorrow afternoon work for you?',
      },
    })
  })

  await page.goto(`/practice/speaking/${session.session_id}`)
  await page.getByRole('tablist', { name: '作答方式' }).getByRole('tab', { name: '文字输入' }).click()
  const input = page.getByRole('textbox', { name: '输入英文翻译' })
  await expect(input).toBeVisible()
  await input.fill('Does three tomorrow afternoon work for you?')
  await page.getByRole('button', { name: '提交评价' }).click()

  await expect(page.getByText('91', { exact: true })).toBeVisible()
  await expect(page.locator('.speaking-transcript__mode')).toHaveText('文字输入')
  await expect(page.locator('.speaking-transcript p')).toHaveText('Does three tomorrow afternoon work for you?')
  await expect(page.getByRole('button', { name: '重新输入' })).toBeVisible()
  expect(capturedBodies[0]).toContain('name="text"')
  expect(capturedBodies[0]).not.toContain('name="audio"')

  // Advancing keeps text mode active and clears previous input.
  await page.getByRole('button', { name: '下一句' }).click()
  await expect(page.getByText('我今晚可能会晚一点回家。')).toBeVisible()
  await expect(page.getByRole('textbox', { name: '输入英文翻译' })).toHaveValue('')

  // 422 hides retry button; 502 keeps retry button in text mode.
  await page.unroute('**/api/v1/speaking/sessions/*/attempts')
  await page.route('**/api/v1/speaking/sessions/*/attempts', (route) =>
    route.fulfill({ status: 422, json: { detail: { code: 'not_english', message: '请用英文完成这句翻译' } } }))
  await page.getByRole('textbox', { name: '输入英文翻译' }).fill('今天有点晚')
  await page.getByRole('button', { name: '提交评价' }).click()
  await expect(page.getByRole('alert')).toContainText('请用英文完成这句翻译')
  await expect(page.getByRole('button', { name: '重试评价' })).toHaveCount(0)

  await page.unroute('**/api/v1/speaking/sessions/*/attempts')
  await page.route('**/api/v1/speaking/sessions/*/attempts', (route) =>
    route.fulfill({ status: 502, json: { detail: { code: 'evaluator_failed', message: '评价生成失败，请重试' } } }))
  await page.getByRole('textbox', { name: '输入英文翻译' }).fill('I might come home late tonight.')
  await page.getByRole('button', { name: '提交评价' }).click()
  await expect(page.getByRole('alert')).toContainText('评价生成失败，请重试')
  await expect(page.getByRole('button', { name: '重试评价' })).toBeVisible()
})

test('speaking text mode has no horizontal overflow at supported widths', async ({ page }) => {
  await mockSpeaking(page)
  for (const width of [360, 390, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(`/practice/speaking/${session.session_id}`)
    await page.getByRole('tablist', { name: '作答方式' }).getByRole('tab', { name: '文字输入' }).click()
    await expect(page.getByRole('textbox', { name: '输入英文翻译' })).toBeVisible()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow, `text mode overflow at ${width}px`).toBeLessThanOrEqual(1)
  }
})
