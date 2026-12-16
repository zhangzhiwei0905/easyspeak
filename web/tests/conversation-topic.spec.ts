import { test, expect } from '@playwright/test'
import { mockApp } from './fixtures'
import { fakeAudioAndRelay } from './realtime-fixtures'

const scenariosPayload = {
  supports_topic_mode: true,
  learner_difficulty: 'intermediate',
  learner_cefr: 'B1-B2',
  learner_difficulty_label: '中级',
  today: {
    content_id: 1,
    date: '2026-12-07',
    theme_zh: '咖啡馆与寒暄',
    theme_en: 'Coffee & Small Talk',
    category: 'life',
    category_zh: '生活场景',
    difficulty: 'intermediate',
    cefr_level: 'B1-B2',
    learner_difficulty: 'intermediate',
    learner_cefr: 'B1-B2',
    learner_difficulty_label: '中级',
    introduction: '从一杯咖啡开始，把点单与寒暄说得更自然。',
    target_phrases: [
      { id: 1, phrase: 'For here or to go?', meaning: '堂食还是带走？' },
      { id: 2, phrase: 'Could I get a refill?', meaning: '可以帮我续杯吗？' },
    ],
    target_words: [{ id: 1, word: 'barista', meaning: '咖啡师' }],
  },
  recent: [
    {
      content_id: 1,
      date: '2026-12-07',
      theme_zh: '咖啡馆与寒暄',
      theme_en: 'Coffee & Small Talk',
      category: 'life',
      category_zh: '生活场景',
      difficulty: 'intermediate',
      cefr_level: 'B1-B2',
      learner_difficulty: 'intermediate',
      learner_cefr: 'B1-B2',
      learner_difficulty_label: '中级',
      introduction: '从一杯咖啡开始，把点单与寒暄说得更自然。',
      target_phrases: [
        { id: 1, phrase: 'For here or to go?', meaning: '堂食还是带走？' },
        { id: 2, phrase: 'Could I get a refill?', meaning: '可以帮我续杯吗？' },
      ],
      target_words: [{ id: 1, word: 'barista', meaning: '咖啡师' }],
    },
    {
      content_id: 2,
      date: '2026-12-06',
      theme_zh: '机场值机',
      theme_en: 'Airport Check-in',
      category: 'travel',
      category_zh: '旅行出行',
      difficulty: 'intermediate',
      cefr_level: 'B1-B2',
      learner_difficulty: 'intermediate',
      learner_cefr: 'B1-B2',
      learner_difficulty_label: '中级',
      introduction: '在机场柜台顺利完成值机和托运。',
      target_phrases: [
        { id: 10, phrase: 'window seat', meaning: '靠窗座位' },
      ],
      target_words: [{ id: 10, word: 'boarding', meaning: '登机' }],
    },
  ],
}

test('dual-mode conversation switches topic/free, highlights matched phrases, and keeps vendor names hidden', async ({ page }) => {
  await mockApp(page)
  await fakeAudioAndRelay(page)
  const startPayloads: Record<string, unknown>[] = []

  await page.route('**/api/v1/conversation/providers', (route) => route.fulfill({
    json: { available: true, default_provider: 'gemini', providers: ['gemini'], history_view: 'unified' },
  }))
  await page.route('**/api/v1/conversation/scenarios', (route) => route.fulfill({ json: scenariosPayload }))
  await page.route('**/api/v1/conversation/sessions', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    startPayloads.push(body)
    return route.fulfill({
      json: {
        version: 1,
        session_id: 'topic-sess-1',
        provider: 'gemini',
        mode: body.mode,
        scenario: body.mode === 'topic' ? scenariosPayload.recent.find((s) => s.content_id === body.content_id) : null,
        balance_seconds: 900,
        session_limit_seconds: 600,
        connection: {
          type: 'gemini_relay',
          path: '/api/v1/conversation/relay',
          ticket: 'topic-ticket-1',
          expires_at: '2099-01-01T00:00:00Z',
        },
      },
    })
  })

  await page.goto('/conversation')

  // Default to 场景实战 with level badge and target phrases
  await expect(page.getByRole('tab', { name: '场景实战' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('heading', { name: '咖啡馆与寒暄' })).toBeVisible()
  await expect(page.getByText('按中级 B1-B2 适配')).toBeVisible()
  await expect(page.getByText(/ElevenLabs|Qwen|Fish Audio|Gemini|供应商/)).toHaveCount(0)

  // Switch topic from recent list and verify anchored dropdown sits directly below trigger
  const switchBtn = page.getByRole('button', { name: /切换主题/ })
  await switchBtn.click()
  const picker = page.locator('.scenario-picker')
  await expect(picker).toBeVisible()
  const triggerBox = await switchBtn.boundingBox()
  const pickerBox = await picker.boundingBox()
  expect(triggerBox).not.toBeNull()
  expect(pickerBox).not.toBeNull()
  expect(pickerBox!.y).toBeGreaterThanOrEqual(triggerBox!.y + triggerBox!.height)
  expect(pickerBox!.y - (triggerBox!.y + triggerBox!.height)).toBeLessThanOrEqual(24)
  await page.keyboard.press('Escape')
  await expect(picker).toHaveCount(0)
  await switchBtn.click()
  await page.getByRole('button', { name: /机场值机/ }).click()
  await expect(page.getByRole('heading', { name: '机场值机' })).toBeVisible()

  // Switch to 自由对话 and back to 场景实战
  await page.getByRole('tab', { name: '自由对话' }).click()
  await expect(page.getByText('围绕任意日常话题自由交流')).toBeVisible()
  await page.getByRole('tab', { name: '场景实战' }).click()

  // Start call and verify payload
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect.poll(() => startPayloads.length).toBe(1)
  expect(startPayloads[0]).toMatchObject({ mode: 'topic', content_id: 2 })
  expect(startPayloads[0]).not.toHaveProperty('provider')

  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'audioTest').sent.length)).toBe(1)
  await page.evaluate(() => Reflect.get(window, 'audioTest').socket.event({ type: 'ready' }))
  await expect(page.getByRole('button', { name: /目标表达 0\/1/ })).toBeVisible()

  // Simulate user saying the target phrase and verify live hit counter updates
  await page.evaluate(() => {
    Reflect.get(window, 'audioTest').socket.event({
      type: 'transcript',
      role: 'user',
      item_id: 'u-1',
      text: 'Could I have a window seat please?',
      final: true,
    })
  })
  await expect(page.getByRole('button', { name: /目标表达 1\/1/ })).toBeVisible()
  await page.getByRole('button', { name: /目标表达 1\/1/ }).click()
  await expect(page.locator('.scenario-bar__pill.is-hit')).toContainText('window seat')

  await page.getByRole('button', { name: '结束对话' }).click()
  await expect(page.getByText(/用出 1\/1 个今日表达/)).toBeVisible()
})

test('conversation history renders scenario and free mode badges', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/conversation/providers', (route) => route.fulfill({
    json: { available: true, default_provider: 'gemini', providers: ['gemini'], history_view: 'unified' },
  }))
  await page.route('**/api/v1/conversation/history*', (route) => route.fulfill({
    json: {
      items: [
        {
          session_id: 's1',
          provider: 'gemini',
          mode: 'topic',
          scenario: { content_id: 1, date: '2026-12-07', theme_zh: '咖啡馆与寒暄', theme_en: 'Coffee' },
          started_at: '2026-12-07T02:00:00Z',
          ended_at: '2026-12-07T02:02:00Z',
          duration_seconds: 120,
          transcript_status: 'ready',
          message_count: 4,
        },
        {
          session_id: 's2',
          provider: 'gemini',
          mode: 'free',
          scenario: null,
          started_at: '2026-12-06T02:00:00Z',
          ended_at: '2026-12-06T02:01:00Z',
          duration_seconds: 60,
          transcript_status: 'ready',
          message_count: 2,
        },
      ],
      total: 2,
      page: 1,
      size: 20,
      pages: 1,
    },
  }))

  await page.goto('/conversation/history')
  await expect(page.getByText('场景实战 · 咖啡馆与寒暄')).toBeVisible()
  await expect(page.getByText('自由对话')).toBeVisible()
})
