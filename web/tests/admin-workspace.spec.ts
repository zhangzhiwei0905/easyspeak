import { test, expect, type Page } from '@playwright/test'
import { content, mockApp } from './fixtures'

async function workspace(page: Page) {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'workspace-test'))
  const state = { enabled: true, phase: 'failed', retries: 0, toggleFails: false, retryFails: false }
  const calls: { path: string; query: URLSearchParams }[] = []
  const categories = [
    { key: 'life', label: '生活场景' }, { key: 'travel', label: '旅行出行' }, { key: 'education', label: '学习教育' },
  ]
  const lessons = Array.from({ length: 25 }, (_, index) => ({
    id: index + 1, date: index === 24 ? '2026-11-07' : `2026-10-${String(index + 1).padStart(2, '0')}`,
    theme_zh: `课程 ${index + 1}`, theme_en: `Course ${index + 1}`,
    category: categories[index % 3].key, category_zh: categories[index % 3].label,
    state: index % 2 ? 'public' : 'hidden', phrase_count: 10, word_count: 20,
    publication_state: index % 2 ? 'published' : index === 24 ? 'approved' : 'pending',
    release_at: index === 24 ? '2026-11-07T01:00:00Z' : `2026-10-${String(index + 1).padStart(2, '0')}T01:00:00Z`,
    reviewed_at: index === 24 ? '2026-11-06T03:42:10Z' : null,
  })).reverse()
  const revision = {
    id: 'priority', date: '2026-11-07', theme_zh: '酒店入住', status: 'pending',
    created_at: '2026-11-06T01:00:00Z', generation_time_source: 'generation_job',
    generation_started_at: '2026-11-06T00:00:00Z', generation_finished_at: '2026-11-06T00:01:00Z',
    release_at: '2026-11-07T01:00:00Z', reviewed_at: null, released_at: null, content_id: 1,
  }
  const approvedRevision = {
    ...revision, id: 'approved', date: '2026-11-14', theme_zh: '音乐演出', status: 'approved',
    release_at: '2026-11-14T01:00:00Z', reviewed_at: '2026-11-11T02:48:26Z', content_id: null,
  }
  const revisions = [revision, approvedRevision]
  await page.route('**/api/v1/admin/**', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    calls.push({ path, query: url.searchParams })
    const json = (data: unknown, status = 200) => route.fulfill({ status, json: data })
    if (path.endsWith('/autofill')) {
      if (request.method() === 'PUT') {
        if (state.toggleFails) return json({ detail: '保存开关失败' }, 503)
        state.enabled = request.postDataJSON().enabled
      }
      return json({ enabled: state.enabled, running: false, runway_days: 7, missing_count: 50, last_run: null, last_result: null })
    }
    if (path.endsWith('/content/revisions')) {
      const status = url.searchParams.get('status')
      const matching = status === 'active'
        ? revisions.filter((item) => item.status === 'pending' || item.status === 'approved')
        : status ? revisions.filter((item) => item.status === status) : revisions
      return json({ items: matching, total: matching.length, page: 1 })
    }
    if (path.endsWith('/content/revisions/priority')) return json({ ...revision, content })
    if (path.endsWith('/content/categories')) return json(categories)
    if (path.endsWith('/content/library')) {
      const query = (url.searchParams.get('q') ?? '').toLowerCase()
      const category = url.searchParams.get('category')
      const visibility = url.searchParams.get('state')
      const publication = url.searchParams.get('publication_state')
      const matching = lessons.filter((item) =>
        (!category || item.category === category) && (!visibility || item.state === visibility)
        && (!publication || item.publication_state === publication)
        && (!query || `${item.theme_zh} ${item.theme_en} ${item.date}`.toLowerCase().includes(query)))
      const size = Number(url.searchParams.get('size') ?? 10)
      const pages = Math.max(1, Math.ceil(matching.length / size))
      const page = Math.min(Number(url.searchParams.get('page') ?? 1), pages)
      return json({ items: matching.slice((page - 1) * size, page * size), total: matching.length, page, size, pages })
    }
    if (/\/content\/day\//.test(path)) {
      const day = lessons.find((item) => path.endsWith(item.date))!
      return json({ ...content, id: day.id, date: day.date, theme_zh: day.theme_zh, theme_en: day.theme_en,
        publication_state: day.publication_state, release_at: day.release_at, reviewed_at: day.reviewed_at })
    }
    if (path.endsWith('/generate/issues')) return json({
      items: state.phase === 'done' ? [] : [{
        id: state.phase === 'failed' ? 'failed-job' : 'retry-job',
        date: '2026-11-14', kind: 'regenerate', model: 'test-model',
        status: state.phase, started_at: '2026-11-06T00:00:00Z',
        finished_at: state.phase === 'failed' ? '2026-11-06T00:01:00Z' : null,
        error: state.phase === 'failed' ? 'ProviderError: 上游请求超时' : null,
        retry_of: state.phase === 'running' ? 'failed-job' : null,
      }],
      total: state.phase === 'done' ? 0 : 1, page: 1, pages: 1,
      failed_count: state.phase === 'failed' ? 1 : 0, running_count: state.phase === 'running' ? 1 : 0,
    })
    if (path.endsWith('/retry')) {
      state.retries += 1
      if (state.retryFails) return json({ detail: '重试启动失败' }, 503)
      state.phase = 'running'
      return json({ job_id: 'retry-job', status: 'running' })
    }
    return json({ detail: 'unexpected workspace request' }, 404)
  })
  return { state, calls }
}

test('review is the default view, with a simple persistent autofill switch and no gaps', async ({ page }) => {
  const { state, calls } = await workspace(page)
  await page.goto('/admin')
  await expect(page.getByRole('tab', { name: '内容审核', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByLabel('审核状态')).toHaveValue('active')
  await expect(page.getByRole('switch', { name: '自动补货' })).toHaveAttribute('aria-checked', 'true')
  await expect(page.locator('body')).not.toContainText('缺口')
  await expect(page.locator('body')).not.toContainText('缺内容')
  await expect(page.getByRole('button', { name: '立即补货' })).toHaveCount(0)
  const pendingRow = page.locator('.admin-review__row').filter({ hasText: '酒店入住' })
  await expect(pendingRow).toContainText('生成完成：2026-11-06 08:01:00')
  await expect(pendingRow).toContainText('2026-11-07 09:00:00')
  await page.getByRole('switch', { name: '自动补货' }).click()
  await expect(page.getByRole('switch', { name: '自动补货' })).toHaveAttribute('aria-checked', 'false')
  expect(state.enabled).toBe(false)
  await page.reload()
  await expect(page.getByRole('switch', { name: '自动补货' })).toHaveAttribute('aria-checked', 'false')
  expect(calls.some((call) => call.path.endsWith('/content/inventory'))).toBe(false)
  state.toggleFails = true
  await page.getByRole('switch', { name: '自动补货' }).click()
  await expect(page.getByText('保存开关失败')).toBeVisible()
  await expect(page.getByRole('switch', { name: '自动补货' })).toHaveAttribute('aria-checked', 'false')
})

test('review defaults to pending and approved work while retaining exact status filters', async ({ page }) => {
  const { calls } = await workspace(page)
  await page.goto('/admin')
  await expect(page.getByLabel('审核状态')).toHaveValue('active')
  await expect(page.locator('.admin-review__row')).toHaveCount(2)
  await expect(page.locator('.admin-review__row').filter({ hasText: '音乐演出' })).toContainText('已审批未发布')
  await expect(page.locator('.admin-review__row').filter({ hasText: '音乐演出' })).toContainText('2026-11-14 09:00:00')
  expect(calls.some((call) => call.path.endsWith('/content/revisions') && call.query.get('status') === 'active')).toBe(true)
  await page.getByLabel('审核状态').selectOption('approved')
  await expect(page.locator('.admin-review__row')).toHaveCount(1)
  await expect(page.locator('.admin-review__row')).toContainText('音乐演出')
  await page.getByLabel('审核状态').selectOption('pending')
  await expect(page.locator('.admin-review__row')).toHaveCount(1)
  await expect(page.locator('.admin-review__row')).toContainText('酒店入住')
})

test('content library paginates, searches and preserves theme filters after editing', async ({ page }) => {
  const { calls } = await workspace(page)
  await page.goto('/admin?view=library')
  await expect(page.getByLabel('审批与发布状态')).toHaveCount(0)
  await expect(page.locator('.admin-library__table thead')).not.toContainText('状态')
  await expect(page.locator('.admin-library__table tbody tr')).toHaveCount(10)
  await page.getByRole('button', { name: '内容库分页下一页' }).click()
  await expect(page.locator('.admin-library__table tbody tr')).toHaveCount(10)
  await page.getByRole('button', { name: '内容库分页下一页' }).click()
  await expect(page.locator('.admin-library__table tbody tr')).toHaveCount(5)
  await page.reload()
  await expect(page.locator('.admin-library__table tbody tr')).toHaveCount(5)
  await page.getByLabel('大主题', { exact: true }).selectOption('travel')
  await expect(page).not.toHaveURL(/lib_page=/)
  await expect(page.locator('.admin-library__table tbody tr')).toHaveCount(8)
  const input = page.getByRole('textbox', { name: '搜索课程内容' })
  await input.dispatchEvent('compositionstart', { bubbles: true })
  await input.fill('课程')
  await input.press('Enter')
  await expect(page).not.toHaveURL(/lib_q=/)
  await input.dispatchEvent('compositionend', { bubbles: true, data: '课程' })
  await page.getByRole('textbox', { name: '搜索课程内容' }).fill('Course 20')
  await page.getByRole('button', { name: '搜索内容', exact: true }).click()
  await expect(page.locator('.admin-library__table tbody tr')).toHaveCount(1)
  await page.getByRole('button', { name: '管理 课程 20', exact: true }).click()
  await expect(page.locator('.admin-day__theme')).toHaveText('课程 20')
  await page.getByRole('button', { name: '返回', exact: true }).last().click()
  await expect(page.getByLabel('大主题', { exact: true })).toHaveValue('travel')
  await expect(page.getByRole('textbox', { name: '搜索课程内容' })).toHaveValue('Course 20')
  await expect(page.locator('.admin-library__table tbody tr')).toHaveCount(1)
  await page.getByRole('textbox', { name: '搜索课程内容' }).fill('没有这门课')
  await page.getByRole('button', { name: '搜索内容', exact: true }).click()
  await expect(page.getByText('没有符合条件的内容')).toBeVisible()
  await page.getByRole('button', { name: '清空内容搜索' }).click()
  await expect(page.locator('.admin-library__table tbody tr')).toHaveCount(8)
  await page.getByLabel('大主题', { exact: true }).selectOption('')
  await page.getByLabel('每页课程数').selectOption('20')
  await expect(page.locator('.admin-library__table tbody tr')).toHaveCount(20)
  await page.reload()
  await expect(page.getByLabel('每页课程数')).toHaveValue('20')
  await expect(page.locator('.admin-library__table tbody tr')).toHaveCount(20)
  expect(calls.filter((call) => call.path.endsWith('/content/library')).every((call) =>
    !call.query.has('state') && !call.query.has('publication_state'))).toBe(true)
})

test('content library ignores legacy status params while the day editor retains release metadata', async ({ page }) => {
  const { calls } = await workspace(page)
  await page.goto('/admin?view=library&lib_status=approved&lib_state=hidden')
  const row = page.locator('.admin-library__table tbody tr').filter({ hasText: '课程 25' })
  await expect(row).toBeVisible()
  await expect(row).not.toContainText('已审批未发布')
  await expect(row).not.toContainText('2026-11-07 09:00:00')
  await page.getByRole('button', { name: '管理 课程 25', exact: true }).click()
  await expect(page.locator('.admin-day__head')).toContainText('已审批未发布')
  await expect(page.locator('.admin-day__head')).toContainText('2026-11-07 09:00:00')
  await page.getByRole('button', { name: '返回', exact: true }).last().click()
  await expect(page.getByLabel('审批与发布状态')).toHaveCount(0)
  expect(calls.filter((call) => call.path.endsWith('/content/library')).every((call) =>
    !call.query.has('state') && !call.query.has('publication_state'))).toBe(true)
})

test('navigation clears a selected day before switching admin sections', async ({ page }) => {
  await workspace(page)
  await page.goto('/admin?view=library')
  await page.getByRole('button', { name: '管理 课程 20', exact: true }).click()
  await expect(page.locator('.admin-day__theme')).toHaveText('课程 20')

  await page.getByRole('tab', { name: '用户管理' }).click()
  await page.getByRole('tab', { name: '内容管理' }).click()
  await expect(page.locator('.admin-day__theme')).toHaveCount(0)
  await expect(page.locator('.admin-library')).toBeVisible()

  await page.getByRole('button', { name: '管理 课程 20', exact: true }).click()
  await page.getByRole('tab', { name: '封面素材' }).click()
  await expect(page.locator('.admin-day__theme')).toHaveCount(0)
})

test('generation failures show error details and retry without publishing', async ({ page }) => {
  const { state } = await workspace(page)
  await page.goto('/admin?view=issues')
  await expect(page.getByText('ProviderError: 上游请求超时')).toBeVisible()
  await page.getByRole('button', { name: '查看 2026-11-14 错误详情' }).click()
  const dialog = page.getByRole('dialog', { name: '生成错误详情' })
  await expect(dialog).toContainText('2026-11-14')
  await expect(dialog).toContainText('test-model')
  await expect(dialog).toContainText('2026-11-06 08:01:00')
  await expect(dialog.locator('pre')).toHaveText('ProviderError: 上游请求超时')
  await dialog.getByRole('button', { name: '重新生成' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('重试中', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '重新生成', exact: true })).toBeDisabled()
  expect(state.retries).toBe(1)
  state.phase = 'done'
  await page.getByRole('button', { name: '刷新生成异常' }).click()
  await expect(page.getByText('暂无生成异常')).toBeVisible()
})

test('a failed retry request leaves the error detail available for another attempt', async ({ page }) => {
  const { state } = await workspace(page)
  state.retryFails = true
  await page.goto('/admin?view=issues')
  await page.getByRole('button', { name: '查看 2026-11-14 错误详情' }).click()
  const dialog = page.getByRole('dialog', { name: '生成错误详情' })
  await dialog.getByRole('button', { name: '重新生成' }).click()
  await expect(dialog.getByText('重试启动失败')).toBeVisible()
  await expect(dialog.locator('pre')).toContainText('上游请求超时')
  state.retryFails = false
  await dialog.getByRole('button', { name: '重新生成' }).click()
  await expect(dialog).toBeHidden()
  expect(state.retries).toBe(2)
})

for (const width of [360, 390, 768, 1440]) {
  for (const theme of ['light', 'dark']) {
    test(`admin workspace stays bounded at ${width}px in ${theme}`, async ({ page }, testInfo) => {
      await workspace(page)
      await page.setViewportSize({ width, height: 950 })
      await page.addInitScript((value) => localStorage.setItem('easyspeak_theme', value), theme)
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.goto('/admin')
      for (const [tab, region] of [['内容审核', '.admin-review'], ['内容库', '.admin-library'], ['生成异常', '.admin-issues']]) {
        await page.getByRole('tab', { name: tab, exact: true }).click()
        await expect(page.locator(region)).toBeVisible()
        await expect(page.locator('.admin-list-loading')).toHaveCount(0)
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
        await page.screenshot({ path: testInfo.outputPath(`${tab}-${theme}-${width}.png`), animations: 'disabled', fullPage: true })
      }
    })
  }
}
