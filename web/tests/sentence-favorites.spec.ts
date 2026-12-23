import { expect, test } from '@playwright/test'
import { mockApp } from './fixtures'

test('collection page displays renamed title, description, three tabs, source filter, search, and detail card', async ({ page }) => {
  await mockApp(page)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/vocab?type=sentence')

  await expect(page.getByRole('heading', { name: '收藏夹' })).toBeVisible()
  await expect(page.getByText('这里放着你收藏的单词、短语和常用表述，随时翻看与跟读。')).toBeVisible()
  await expect(page.getByRole('button', { name: '短语', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '单词', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '常用表述', exact: true })).toHaveAttribute('aria-pressed', 'true')

  // Source filter appears when multiple source groups exist
  const filterGroup = page.getByRole('group', { name: '按来源筛选' })
  await expect(filterGroup).toBeVisible()
  await filterGroup.getByRole('button', { name: /口语翻译/ }).click()
  await expect(page.locator('.vocab-list-row')).toHaveCount(1)
  await expect(page.locator('.vocab-list-row')).toContainText('Does three tomorrow afternoon work for you?')

  await filterGroup.getByRole('button', { name: /全部/ }).click()
  await expect(page.locator('.vocab-list-row')).toHaveCount(2)

  // Search filters by note/translation/text
  await page.getByRole('textbox', { name: '搜索收藏的内容' }).fill('咖啡师')
  await expect(page.locator('.vocab-list-row')).toHaveCount(1)
  await page.getByRole('button', { name: '清空搜索', exact: true }).click()

  // Detail card opens when selecting a row
  await page.getByRole('button', { name: '查看 Does three tomorrow afternoon work for you?' }).click()
  const detail = page.locator('.vocab-detail-pane .sentence-card')
  await expect(detail).toBeVisible()
  await expect(detail).toContainText('口语翻译 · 地道表达')
  await expect(detail).toContainText('你明天下午三点方便吗？')
  await expect(detail).toContainText('原表达：Are you free at three tomorrow afternoon?')

  // Unstar removes row from list
  await detail.getByRole('button', { name: '取消收藏这句表述' }).click()
  await expect(page.locator('.vocab-list-row')).toHaveCount(1)
})

test('mobile sentence detail back button returns to list cleanly', async ({ page }) => {
  await mockApp(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/vocab?type=sentence')

  await page.getByRole('button', { name: '查看 Does three tomorrow afternoon work for you?' }).click()
  await expect(page.locator('.vocab-detail-pane .sentence-card')).toBeVisible()
  await page.getByRole('button', { name: '返回收藏夹' }).click()
  await expect(page.locator('.vocab-list-pane')).toBeVisible()
})

test('favoriting an example sentence in PhraseCard syncs to /vocab?type=sentence and survives reload', async ({ page }) => {
  await mockApp(page)
  await page.goto('/detail/1')

  const firstPhrase = page.locator('.phrase-card').first()
  await firstPhrase.getByRole('button', { name: '展开', exact: true }).click()
  const star = firstPhrase.locator('.vocab-example .sentence-fav-btn').first()
  await expect(star).toHaveAttribute('aria-pressed', 'false')
  await star.click()
  await expect(star).toHaveAttribute('aria-pressed', 'true')

  await page.goto('/vocab?type=sentence')
  await expect(page.getByRole('button', { name: '查看 For here or to go? To go, please.', exact: true })).toBeVisible()
})

test('favoriting AI sentence in Speaking feedback persists into collection and rolls back on failure', async ({ page }) => {
  await mockApp(page)
  const sessionId = '11111111-1111-4111-8111-111111111111'
  await page.route(`**/api/v1/speaking/sessions/${sessionId}`, (route) => route.fulfill({
    json: {
      session_id: sessionId,
      category: { id: 1, key: 'life', title: '生活场景', description: '日常沟通', version: 1 },
      scene: {
        scene_id: 1, slug: 'life', title: '生活场景', description: '日常沟通',
        setting: '日常交流', user_role: '表达者', counterpart_role: '交流对象',
        register: '自然口语', difficulty: 'mixed', communicative_goal: '日常沟通', objectives: [], version: 1,
      },
      current_sequence: 1,
      total_sequences: 10,
      status: 'in_progress',
      prompt: {
        prompt_id: 1, sequence: 1, chinese_text: '我能坐这儿吗？',
        communicative_intent: '礼貌询问座位', reference_answers: ['Is this seat taken?'],
        key_language: ['seat taken'], difficulty: 'basic', subscene_tags: ['咖啡馆'], register: 'polite', version: 1,
      },
      attempt: {
        attempt_id: '22222222-2222-4222-8222-222222222222',
        sequence: 1,
        input_mode: 'text',
        transcript: 'Can I sit here?',
        feedback: {
          score: 88,
          verdict: 'good',
          dimension_scores: { semantic_accuracy: 28, grammar: 23, expression_flow: 17, naturalness: 13, context_fit: 7 },
          corrected_translation: 'Can I take this seat?',
          most_natural_version: 'Mind if I grab this seat?',
          alternative_versions: ['Is anyone sitting here?'],
          diagnoses: [],
          overall_comment_zh: 'Mind if I grab this seat? 更像母语者的自然说法。',
          retry_focus: '尝试更轻松的问法。',
        },
        evaluator: { model: 'kimi-k3.2-flash', is_deepseek: false },
        can_advance: true,
        created_at: '2026-12-23T10:00:00Z',
      },
      summary: null,
      summary_status: null,
      summary_model: null,
    },
  }))

  await page.goto(`/practice/speaking/${sessionId}`)
  const naturalBlock = page.locator('.speaking-copy-block').filter({ hasText: '最自然表达' })
  const naturalStar = naturalBlock.locator('.sentence-fav-btn')
  await expect(naturalStar).toHaveAttribute('aria-pressed', 'false')
  await naturalStar.click()
  await expect(naturalStar).toHaveAttribute('aria-pressed', 'true')

  // Failure rollback on alternative block
  await page.route('**/api/v1/favorites/sentences', (route) => route.fulfill({ status: 503, json: { detail: '不可用' } }))
  const altBlock = page.locator('.speaking-copy-block').filter({ hasText: '替代表达 1' })
  const altStar = altBlock.locator('.sentence-fav-btn')
  await altStar.click()
  await expect(page.locator('.toast')).toContainText('收藏操作失败')
  await expect(altStar).toHaveAttribute('aria-pressed', 'false')

  await page.goto('/vocab?type=sentence')
  await expect(page.getByRole('button', { name: '查看 Mind if I grab this seat?', exact: true })).toBeVisible()
})

for (const width of [320, 360, 375, 768, 1024, 1440]) {
  test(`collection sentence view has no horizontal overflow at ${width}px`, async ({ page }) => {
    await mockApp(page)
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/vocab?type=sentence')
    await expect(page.locator('.vocab-tabs')).toBeVisible()
    await expect(page.locator('.vocab-list-row').first()).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBeTruthy()
  })
}
