/** 后台「干扰项」tab 的预热按钮：触发任务 → 轮询 → 提示结果。 */
import { test, expect } from '@playwright/test'
import { mockApp } from './fixtures'

const day = {
  id: 1, date: '2026-11-06', theme_zh: '餐厅用餐', theme_en: 'Dining Out',
  category: 'life', category_zh: '生活场景', introduction: null, practice_tips: null,
  status: 'published', publication_state: 'published', release_at: '2026-11-06T01:00:00Z',
  reviewed_at: null, image_url: null, effective_image_url: null, phrases: [], words: [],
}

test('distractor tab prewarm button runs the job and reports coverage', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  const calls: string[] = []
  let prewarmCalls = 0
  await page.route('**/api/v1/admin/**', (route) => {
    const path = new URL(route.request().url()).pathname
    const json = (data: unknown, status = 200) => route.fulfill({ status, json: data })
    calls.push(path)
    if (path.endsWith('/autofill')) return json({ enabled: true, running: false, runway_days: 7, missing_count: 0, last_run: null, last_result: null })
    if (path.endsWith('/content/revisions')) return json({ items: [], total: 0, page: 1 })
    if (path.endsWith('/content/categories')) return json([{ key: 'life', label: '生活场景' }])
    if (path.endsWith('/content/library/days')) {
      return json({
        items: [{
          date: day.date,
          theme_zh: day.theme_zh,
          theme_en: day.theme_en,
          category: 'life',
          category_zh: day.category_zh,
          introduction: '',
          image_url: null,
          effective_image_url: null,
          tier_count: 1,
          total_phrases: 10,
          total_words: 20,
          tiers: [{
            id: 1,
            difficulty: 'intermediate',
            cefr_level: 'B1-B2',
            theme_zh: day.theme_zh,
            theme_en: day.theme_en,
            introduction: '',
            state: 'public',
            publication_state: 'published',
            release_at: day.release_at,
            reviewed_at: null,
            phrase_count: 10,
            word_count: 20,
            matched: true,
            phrases_preview: [],
            words_preview: [],
          }],
        }],
        total: 1, total_items: 1, page: 1, size: 10, pages: 1,
      })
    }
    if (/\/content\/day\/2026-11-06$/.test(path)) return json(day)
    if (path.endsWith('/admin/distractors')) return json({ items: [], total: 0, page: 1 })
    if (path.endsWith('/distractors/prewarm')) {
      prewarmCalls += 1
      return json({ job_id: 'pw1', status: 'running' })
    }
    if (path.endsWith('/generate/job/pw1')) {
      return json({ id: 'pw1', kind: 'distractor', date: day.date, model: 'm', status: 'done',
        progress: 100, summary: '干扰项已预热 28/28', result: { questions: 28, ready: 28 }, error: null })
    }
    return json({})
  })

  await page.goto('/admin')
  await page.getByRole('tab', { name: '内容库' }).click()
  await page.getByRole('button', { name: `管理 ${day.theme_zh}` }).click()
  await page.getByRole('button', { name: /干扰项/ }).click()

  await expect(page.getByText('这天还没有干扰项缓存')).toBeVisible()
  await page.getByRole('button', { name: '预热干扰项' }).click()
  await expect.poll(() => prewarmCalls).toBe(1)
  await expect(page.getByText('干扰项已预热 28/28')).toBeVisible({ timeout: 8000 })
  expect(calls.some((path) => path.endsWith('/generate/job/pw1'))).toBe(true)
})