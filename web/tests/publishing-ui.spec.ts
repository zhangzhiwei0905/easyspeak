import { test, expect, type Page } from '@playwright/test'
import { content, mockApp } from './fixtures'

async function mockCoverImages(page: Page) {
  const pixel = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  )
  await page.route('**/api/v1/daily/revision-image/**', (route) => route.fulfill({ contentType: 'image/png', body: pixel }))
  await page.route('**/api/v1/daily/category-image/**', (route) => route.fulfill({ contentType: 'image/png', body: pixel }))
}

for (const width of [390, 1440]) {
  test(`admin reviews full content and sees exact Shanghai generation times at ${width}px`, async ({ page }, testInfo) => {
    await mockApp(page)
    await mockCoverImages(page)
    await page.setViewportSize({ width, height: 950 })
    await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'isolated-test-key'))
    let status = 'pending'
    const revision = () => ({
      id: 'revision1', date: '2099-11-07', status, created_at: '2026-11-06T08:00:05Z',
      theme_zh: '咖啡馆与寒暄', generation_time_source: 'generation_job',
      generation_started_at: '2026-11-06T08:00:00Z', generation_finished_at: '2026-11-06T08:00:05Z',
      generation_duration_ms: 5000, generation_model: 'test-model', generation_kind: 'autofill',
      generation_status: 'done', original_stored_at: null,
      category: 'life', cover_status: 'done',
      cover_started_at: '2026-11-06T08:00:06Z', cover_finished_at: '2026-11-06T08:00:12Z',
      cover_duration_ms: 6000, cover_model: 'test-image-model', cover_error: null,
      cover_image_url: `/api/v1/daily/revision-image/revision1/${'a'.repeat(64)}.webp`,
      effective_cover_url: `/api/v1/daily/revision-image/revision1/${'a'.repeat(64)}.webp`,
      reviewed_at: status === 'pending' ? null : '2026-11-06T08:05:10Z',
      released_at: null, release_at: '2099-11-07T01:00:00Z', rejection_reason: null, content_id: null,
    })
    const actions: string[] = []
    const requests: string[] = []
    await page.route('**/api/v1/admin/**', (route) => {
      const url = new URL(route.request().url())
      requests.push(url.pathname)
      if (url.pathname.endsWith('/content/inventory')) return route.fulfill({ json: { items: [], available_count: 0, missing_count: 1 } })
      if (url.pathname.endsWith('/content/revisions')) return route.fulfill({ json: { items: [revision()], total: 1 } })
      if (url.pathname.endsWith('/content/revisions/revision1')) return route.fulfill({ json: { ...revision(), content } })
      if (url.pathname.endsWith('/publish')) {
        status = 'approved'
        actions.push('publish')
        return route.fulfill({ json: revision() })
      }
      if (url.pathname.endsWith('/reject')) {
        status = 'rejected'
        actions.push(url.searchParams.get('reason') ?? '')
        return route.fulfill({ json: revision() })
      }
      return route.fulfill({ status: 404, json: { detail: 'unexpected admin request' } })
    })
    await page.goto('/admin')
    await expect(page.getByRole('heading', { name: '内容审核', exact: true })).toBeVisible()
    await expect(page.locator('.admin-review__row')).toContainText('课程生成完成：2026-11-06 16:00:05')
    await expect(page.locator('.admin-review__row')).toContainText('封面生成完成：2026-11-06 16:00:12')
    await expect(page.locator('.admin-review__row')).toContainText('咖啡馆与寒暄')
    await expect(page.getByText('生成记录', { exact: true })).toHaveCount(0)
    expect(requests.some((path) => path.endsWith('/generate/jobs'))).toBe(false)
    await page.getByRole('button', { name: '查看并审核' }).click()
    const dialog = page.getByRole('dialog', { name: '审核生成内容' })
    await expect(dialog).toContainText('咖啡馆与寒暄')
    await expect(dialog).toContainText('2099-11-07 09:00:00')
    await expect(dialog).toContainText('The barista remembers my order.')
    await expect(dialog).toContainText('2026-11-06 16:00:00')
    await expect(dialog).toContainText('2026-11-06 16:00:05')
    await expect(dialog).toContainText('5 秒')
    await expect(dialog).toContainText('test-model')
    await expect(dialog).toContainText('test-image-model')
    await expect(dialog).toContainText('课程生成开始')
    await expect(dialog).toContainText('封面生成开始')
    await expect(dialog.locator('.admin-review__cover-image')).toHaveAttribute('src', /revision-image/)
    await expect(dialog).toContainText('自动补货')
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath(`review-${width}.png`), animations: 'disabled' })
    await dialog.getByRole('button', { name: '审核通过并发布' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.locator('.admin-review__row')).toContainText('已审批未发布')
    expect(actions).toEqual(['publish'])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.getByRole('button', { name: '查看内容', exact: true }).click()
    await expect(dialog.getByRole('button', { name: '撤回发布' })).toBeDisabled()
    await dialog.getByLabel('撤回原因').fill('撤回重新检查')
    await dialog.getByRole('button', { name: '撤回发布' }).click()
    await expect(dialog).toBeHidden()
    expect(actions).toEqual(['publish', '撤回重新检查'])

    status = 'pending'
    await page.getByRole('button', { name: '刷新审核列表' }).click()
    await page.getByRole('button', { name: '查看并审核' }).click()
    await expect(dialog.getByRole('button', { name: '驳回', exact: true })).toBeDisabled()
    await dialog.getByLabel('驳回原因').fill('例句需要修改')
    await dialog.getByRole('button', { name: '驳回', exact: true }).click()
    await expect(dialog).toBeHidden()
    expect(actions).toEqual(['publish', '撤回重新检查', '例句需要修改'])
  })
}

for (const width of [390, 1440]) {
  test(`legacy review labels original storage time separately from migration at ${width}px`, async ({ page }, testInfo) => {
    await mockApp(page)
    await page.setViewportSize({ width, height: 950 })
    await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'isolated-test-key'))
    const revision = {
      id: 'legacy', date: '2026-11-13', theme_zh: '图书馆', status: 'pending',
      created_at: '2026-11-06T02:41:51Z', generation_time_source: 'legacy_content',
      original_stored_at: '2026-11-06T00:56:08Z', generation_started_at: null,
      generation_finished_at: null, reviewed_at: null, released_at: null,
      release_at: '2026-11-13T01:00:00Z', rejection_reason: null, content_id: 62,
    }
    await page.route('**/api/v1/admin/**', (route) => {
      const pathname = new URL(route.request().url()).pathname
      if (pathname.endsWith('/content/inventory')) return route.fulfill({ json: { items: [], available_count: 1, missing_count: 0 } })
      if (pathname.endsWith('/content/revisions')) return route.fulfill({ json: { items: [revision], total: 1 } })
      if (pathname.endsWith('/content/revisions/legacy')) return route.fulfill({ json: { ...revision, content: { ...content, theme_zh: '图书馆' } } })
      return route.fulfill({ status: 404, json: { detail: 'unexpected admin request' } })
    })
    await page.goto('/admin')
    await expect(page.locator('.admin-review__row')).toContainText('原始入库：2026-11-06 08:56:08')
    await expect(page.locator('.admin-review__row')).not.toContainText('10:41:51')
    await page.getByRole('button', { name: '查看并审核' }).click()
    const dialog = page.getByRole('dialog', { name: '审核生成内容' })
    await expect(dialog).toContainText('原始入库时间')
    await expect(dialog).toContainText('2026-11-06 08:56:08')
    await expect(dialog).toContainText('草稿创建时间')
    await expect(dialog).toContainText('2026-11-06 10:41:51')
    await expect(dialog).toContainText('未保留原始生成记录')
    await expect(dialog).toContainText('暂无生成记录')
    await expect(dialog.locator('.admin-review__cover-status')).toContainText('未生成')
    await expect(dialog.getByText('生成完成', { exact: true })).toHaveCount(0)
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    await page.screenshot({ path: testInfo.outputPath(`review-legacy-${width}.png`), animations: 'disabled' })
  })
}

test('admin retries a failed revision cover and stops polling when done', async ({ page }) => {
  await mockApp(page)
  await mockCoverImages(page)
  await page.setViewportSize({ width: 390, height: 950 })
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'isolated-test-key'))
  let phase = 'failed'
  let detailRequests = 0
  let runningReads = 0
  let retries = 0
  const revision = () => ({
    id: 'cover-retry', date: '2099-11-08', status: 'pending', created_at: '2026-11-06T08:00:05Z',
    theme_zh: '酒店入住', category: 'travel', generation_time_source: 'generation_job',
    generation_started_at: '2026-11-06T08:00:00Z', generation_finished_at: '2026-11-06T08:00:05Z',
    generation_duration_ms: 5000, generation_model: 'test-model', generation_kind: 'preview',
    generation_status: 'done', original_stored_at: null,
    cover_status: phase,
    cover_started_at: '2026-11-06T08:00:06Z',
    cover_finished_at: phase === 'running' ? null : '2026-11-06T08:00:12Z',
    cover_duration_ms: phase === 'running' ? null : 6000,
    cover_model: 'test-image-model', cover_error: phase === 'failed' ? '图像服务暂时不可用' : null,
    cover_image_url: phase === 'done' ? `/api/v1/daily/revision-image/cover-retry/${'b'.repeat(64)}.webp` : null,
    effective_cover_url: phase === 'done'
      ? `/api/v1/daily/revision-image/cover-retry/${'b'.repeat(64)}.webp`
      : '/api/v1/daily/category-image/travel',
    reviewed_at: null, released_at: null, release_at: '2099-11-08T01:00:00Z',
    rejection_reason: null, content_id: null,
  })
  await page.route('**/api/v1/admin/**', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname.endsWith('/content/inventory')) return route.fulfill({ json: { items: [], available_count: 0, missing_count: 1 } })
    if (url.pathname.endsWith('/content/revisions/cover-retry/image/retry')) {
      retries += 1
      phase = 'running'
      return route.fulfill({ json: { job_id: 'cover-job-2', status: 'running' } })
    }
    if (url.pathname.endsWith('/content/revisions/cover-retry')) {
      detailRequests += 1
      if (phase === 'running') {
        runningReads += 1
        if (runningReads > 1) phase = 'done'
      }
      return route.fulfill({ json: { ...revision(), content } })
    }
    if (url.pathname.endsWith('/content/revisions')) return route.fulfill({ json: { items: [revision()], total: 1 } })
    return route.fulfill({ status: 404, json: { detail: 'unexpected admin request' } })
  })
  await page.goto('/admin')
  await page.getByRole('button', { name: '查看并审核' }).click()
  const dialog = page.getByRole('dialog', { name: '审核生成内容' })
  const retry = dialog.getByRole('button', { name: '重试生成封面' })
  await expect(retry).toBeVisible()
  await expect(dialog.getByRole('button', { name: '审核通过并发布' })).toBeEnabled()
  await expect(dialog.locator('.admin-review__cover-image')).toHaveAttribute('src', /category-image/)
  await retry.click()
  await expect(dialog.locator('.admin-review__cover-status')).toContainText('生成中')
  await expect(dialog.locator('.admin-review__cover-status')).toContainText('已生成', { timeout: 7000 })
  await expect(dialog.locator('.admin-review__cover-image')).toHaveAttribute('src', /revision-image/)
  await expect(retry).toHaveCount(0)
  expect(retries).toBe(1)
  const settledRequests = detailRequests
  await page.waitForTimeout(3500)
  expect(detailRequests).toBe(settledRequests)
})

test('rejected revision shows the cover failure without another paid retry', async ({ page }) => {
  await mockApp(page)
  await mockCoverImages(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'isolated-test-key'))
  const revision = {
    id: 'rejected-cover', date: '2099-11-08', status: 'rejected', created_at: '2026-11-06T08:00:05Z',
    theme_zh: '酒店入住', category: 'travel', generation_time_source: 'unknown',
    cover_status: 'failed', cover_error: '图像服务暂时不可用',
    cover_started_at: '2026-11-06T08:00:06Z', cover_finished_at: '2026-11-06T08:00:12Z',
    effective_cover_url: '/api/v1/daily/category-image/travel',
    reviewed_at: '2026-11-06T08:05:00Z', released_at: null, release_at: '2099-11-08T01:00:00Z',
    rejection_reason: '课程需要调整', content_id: null,
  }
  await page.route('**/api/v1/admin/**', (route) => {
    const pathname = new URL(route.request().url()).pathname
    if (pathname.endsWith('/content/inventory')) return route.fulfill({ json: { items: [], available_count: 0, missing_count: 1 } })
    if (pathname.endsWith('/content/revisions')) return route.fulfill({ json: { items: [revision], total: 1 } })
    if (pathname.endsWith('/content/revisions/rejected-cover')) return route.fulfill({ json: { ...revision, content } })
    return route.fulfill({ status: 404, json: { detail: 'unexpected admin request' } })
  })
  await page.goto('/admin')
  await page.getByRole('button', { name: '查看内容', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '审核生成内容' })
  await expect(dialog.locator('.admin-review__cover-status')).toContainText('生成失败')
  await expect(dialog.getByRole('button', { name: '重试生成封面' })).toHaveCount(0)
})

for (const timezoneId of ['UTC', 'Asia/Shanghai', 'America/Los_Angeles']) {
  test.describe(`business date in ${timezoneId}`, () => {
    test.use({ timezoneId })
    test('home and review use Shanghai dates independently of the device timezone', async ({ page }) => {
      await page.clock.install({ time: new Date('2026-11-06T16:00:00Z') })
      const calls = await mockApp(page)
      await page.goto('/')
      await expect(page.getByLabel('当前日期')).toContainText('11月7日')
      await page.getByRole('button', { name: '前一天' }).click()
      await expect.poll(() => calls.some((call) => call.path === '/daily/date/2026-11-06')).toBe(true)
      await page.goto('/practice/review')
      await expect(page.locator('.cal__title')).toHaveText('2026年11月')
    })
  })
}
