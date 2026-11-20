import { expect, test, type Page } from '@playwright/test'

const scene = {
  id: 1,
  slug: 'hotel-check-in',
  title: '酒店入住',
  description: '向前台办理入住，确认房型、楼层和安静房间需求。',
  difficulty: 'basic',
  setting: '酒店大堂前台',
  communicative_goal: '完成入住登记。',
  prompt_count: 10,
}

const prompt = {
  prompt_id: 1,
  sequence: 1,
  chinese_text: '你好，我有预订。姓名是王明。',
  communicative_intent: '向酒店前台说明自己已有预订并报出姓名。',
  reference_answers: ['Hello, I have a reservation under Wang Ming.'],
  key_language: ['reservation'],
}

const session = {
  session_id: '11111111-1111-4111-8111-111111111111',
  scene: {
    scene_id: 1,
    slug: scene.slug,
    title: scene.title,
    description: scene.description,
    setting: scene.setting,
    user_role: '刚到酒店的住客',
    counterpart_role: '酒店前台工作人员',
    register: '礼貌、简洁的日常口语',
    difficulty: 'basic',
    communicative_goal: scene.communicative_goal,
    objectives: ['说明预订姓名与入住需求'],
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
  transcript: 'Hello, I have a booking under Wang Ming.',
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
    corrected_translation: 'Hello, I have a reservation under Wang Ming.',
    most_natural_version: "Hi, I have a reservation under the name Wang Ming.",
    alternative_versions: ['Hello, the reservation is under Wang Ming.'],
    diagnoses: [{
      original: 'I have a booking',
      issue_type: 'word_choice',
      problem_zh: 'booking 可以理解，但酒店前台更常用 reservation。',
      contrast: null,
    }],
    overall_comment_zh: '信息完整，句意清楚。把 booking 换成 reservation 会更贴合酒店场景。',
    retry_focus: '记住酒店入住场景里的 reservation。',
  },
  evaluator: { model: 'deepseek-chat', is_deepseek: true },
  can_advance: true,
  created_at: '2026-11-20T10:00:00Z',
}

async function mockSpeaking(
  page: Page,
  options: { accessCode?: string; recoverAttempt?: boolean } = {},
) {
  const calls: string[] = []
  let attemptRequests = 0
  await page.addInitScript(({ accessCode }) => {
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
        setTimeout(() => this.ondataavailable?.({ data: new Blob(['voice'], { type: 'audio/webm' }) }), 20)
      }
      stop() {
        if (this.state === 'inactive') return
        this.state = 'inactive'
        this.onstop?.()
      }
    }
    Object.defineProperty(window, 'MediaRecorder', { configurable: true, value: FakeMediaRecorder })
  }, { accessCode: options.accessCode ?? '' })
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname.replace('/api/v1', '')
    calls.push(`${route.request().method()} ${path}`)
    const json = (data: unknown, status = 200) => route.fulfill({ status, json: data })
    if (path === '/auth/me') return json({ authenticated: true, openid: 'test-user' })
    if (path === '/auth/web-login') return json({ token: 'recovered-token' })
    if (path === '/speaking/scenes') return json({ scenes: [scene] })
    if (path === '/speaking/sessions' && route.request().method() === 'POST') return json(session)
    if (path === `/speaking/sessions/${session.session_id}`) return json(session)
    if (path.endsWith('/attempts')) {
      attemptRequests += 1
      if (options.recoverAttempt && attemptRequests === 1) {
        return json({ detail: 'expired token' }, 401)
      }
      return json(attempt)
    }
    if (path.endsWith('/advance')) {
      return json({
        ...session,
        current_sequence: 2,
        prompt: { ...prompt, prompt_id: 2, sequence: 2, chinese_text: '我想办理入住。' },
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
  await expect(page.getByRole('heading', { name: '情景翻译', exact: true })).toBeVisible()
  await page.getByRole('button', { name: /开始/ }).click()
  await expect(page.getByText('你好，我有预订。姓名是王明。')).toBeVisible()

  await page.getByRole('button', { name: '开始录音' }).click()
  await expect(page.getByRole('button', { name: '停止录音' })).toBeVisible()
  await page.getByRole('button', { name: '停止录音' }).click()

  await expect(page.getByText('91', { exact: true })).toBeVisible()
  await expect(page.getByText('Hello, I have a booking under Wang Ming.')).toBeVisible()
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
  await expect(page.getByText('我想办理入住。')).toBeVisible()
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

test('completed scene renders deterministic summary and recap prompts', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('easyspeak_token', 'speaking-test-token'))
  const completed = {
    ...session,
    scene: { ...session.scene, title: '机场问路' },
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
        { sequence: 2, chinese_text: '我想办理入住。', score: 72 },
        { sequence: 8, chinese_text: '如果方便的话，我想要一个安静一点的房间。', score: 74 },
      ],
      narrative_status: 'fallback',
    },
  }
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '')
    const json = (data: unknown) => route.fulfill({ status: 200, json: data })
    if (path === '/auth/me') return json({ authenticated: true, openid: 'test-user' })
    if (path === `/speaking/sessions/${session.session_id}`) return json(completed)
    return json({})
  })
  await page.goto(`/practice/speaking/${session.session_id}`)
  await expect(page.getByRole('heading', { name: '机场问路', exact: true })).toBeVisible()
  await expect(page.getByText('84', { exact: true })).toBeVisible()
  await expect(page.getByText('如果方便的话，我想要一个安静一点的房间。')).toBeVisible()
  await expect(page.getByRole('button', { name: '重试讲解' })).toBeVisible()
})

test('speaking pages have no horizontal overflow at supported widths', async ({ page }, testInfo) => {
  await mockSpeaking(page)
  for (const width of [360, 390, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/practice/speaking')
    await expect(page.getByRole('heading', { name: '情景翻译', exact: true })).toBeVisible()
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
