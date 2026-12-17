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
  const tierDefs = [
    { difficulty: 'beginner' as const, cefr_level: 'A1-A2' },
    { difficulty: 'intermediate' as const, cefr_level: 'B1-B2' },
    { difficulty: 'advanced' as const, cefr_level: 'C1-C2' },
  ]
  const lessons = Array.from({ length: 25 }, (_, index) => {
    const date = index === 24 ? '2026-11-07' : `2026-10-${String(index + 1).padStart(2, '0')}`
    const cat = categories[index % 3]
    const pubState = index % 2 ? 'published' : index === 24 ? 'approved' : 'pending'
    const releaseAt = index === 24 ? '2026-11-07T01:00:00Z' : `2026-10-${String(index + 1).padStart(2, '0')}T01:00:00Z`
    const reviewedAt = index === 24 ? '2026-11-06T03:42:10Z' : null
    return {
      date,
      theme_zh: `课程 ${index + 1}`,
      theme_en: `Course ${index + 1}`,
      category: cat.key,
      category_zh: cat.label,
      introduction: `第 ${index + 1} 天主题导语。`,
      image_url: null,
      effective_image_url: null,
      tier_count: 3,
      total_phrases: 18,
      total_words: 18,
      tiers: tierDefs.map((td, tierIdx) => ({
        id: index * 10 + tierIdx + 1,
        difficulty: td.difficulty,
        cefr_level: td.cefr_level,
        theme_zh: `课程 ${index + 1}`,
        theme_en: `Course ${index + 1}`,
        introduction: `第 ${index + 1} 天（${td.cefr_level}）导语。`,
        state: (index % 2 ? 'public' : 'hidden') as 'public' | 'hidden',
        publication_state: pubState,
        release_at: releaseAt,
        reviewed_at: reviewedAt,
        phrase_count: 6,
        word_count: 6,
        matched: true,
        phrases_preview: Array.from({ length: 6 }, (_, pIdx) => ({
          phrase: td.difficulty === 'advanced' && pIdx === 0 && index === 19
            ? 'expedite screening'
            : `phrase-${index + 1}-${td.difficulty}-${pIdx + 1}`,
          meaning: `短语释义 ${pIdx + 1}`,
        })),
        words_preview: Array.from({ length: 6 }, (_, wIdx) => ({
          word: `word-${index + 1}-${td.difficulty}-${wIdx + 1}`,
          part_of_speech: 'n.',
          meaning: `单词释义 ${wIdx + 1}`,
        })),
      })),
    }
  }).reverse()

  const revision = {
    id: 'priority', date: '2026-11-07', difficulty: 'intermediate', cefr_level: 'B1-B2',
    theme_zh: '酒店入住', category: 'travel', category_zh: '旅行出行', status: 'pending',
    created_at: '2026-11-06T01:00:00Z', generation_time_source: 'generation_job',
    generation_started_at: '2026-11-06T00:00:00Z', generation_finished_at: '2026-11-06T00:01:00Z',
    release_at: '2026-11-07T01:00:00Z', reviewed_at: null, released_at: null, content_id: 1,
    audit_status: 'pass',
    audit: {
      id: 'a-priority', revision_id: 'priority', auditor_model: 'gemini-4-neon',
      generator_model: 'qwen3.5-plus', verdict: 'pass', overall_score: 90, post_revision_score: 90,
      dimension_scores: { topic_relevance: 90, difficulty_fit: 90, authenticity: 90, quiz_readiness: 90, accuracy: 90 },
      summary: '内容贴合酒店场景。', cross_tier_note: '', replaced_phrase_count: 0, replaced_word_count: 0,
      can_revert: false, created_at: '2026-11-06T01:30:00Z',
    },
  }
  const approvedRevision = {
    id: 'approved', date: '2026-11-14', difficulty: 'intermediate', cefr_level: 'B1-B2',
    theme_zh: '音乐演出', category: 'life', category_zh: '生活场景', status: 'approved',
    created_at: '2026-11-11T01:00:00Z',
    release_at: '2026-11-14T01:00:00Z', reviewed_at: '2026-11-11T02:48:26Z', released_at: null, content_id: null,
    audit_status: 'unaudited',
    audit: null,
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
      const auditState = url.searchParams.get('audit_state')
      let matching = status === 'active'
        ? revisions.filter((item) => item.status === 'pending' || item.status === 'approved')
        : status ? revisions.filter((item) => item.status === status) : revisions
      if (auditState === 'passed') {
        matching = matching.filter((item) => item.audit_status === 'pass' || item.audit_status === 'revised')
      } else if (auditState === 'pending_audit') {
        matching = matching.filter((item) => item.audit_status === 'unaudited' || item.audit_status === 'reverted')
      } else if (auditState) {
        matching = matching.filter((item) => item.audit_status === auditState)
      }
      return json({ items: matching, total: matching.length, page: 1 })
    }
    if (path.endsWith('/content/revisions/priority')) return json({ ...revision, content })
    if (path.endsWith('/content/categories')) return json(categories)
    if (path.endsWith('/content/library/days')) {
      const query = (url.searchParams.get('q') ?? '').trim().toLowerCase()
      const category = url.searchParams.get('category')
      const difficulty = url.searchParams.get('difficulty')
      const matchingDays = lessons
        .map((day) => {
          if (category && day.category !== category) return null
          const structuralTiers = difficulty
            ? day.tiers.filter((tier) => tier.difficulty === difficulty)
            : day.tiers
          if (structuralTiers.length === 0) return null
          if (!query) {
            return {
              ...day,
              tier_count: structuralTiers.length,
              tiers: structuralTiers.map((tier) => ({ ...tier, matched: true })),
            }
          }
          const annotatedTiers = structuralTiers.map((tier) => {
            const hit = `${day.theme_zh} ${day.theme_en} ${day.date}`.toLowerCase().includes(query)
              || tier.phrases_preview.some((p) => `${p.phrase} ${p.meaning}`.toLowerCase().includes(query))
              || tier.words_preview.some((w) => `${w.word} ${w.meaning}`.toLowerCase().includes(query))
            return { ...tier, matched: hit }
          })
          if (!annotatedTiers.some((tier) => tier.matched)) return null
          return {
            ...day,
            tier_count: annotatedTiers.length,
            tiers: annotatedTiers,
          }
        })
        .filter((day): day is NonNullable<typeof day> => day !== null)
      const size = Number(url.searchParams.get('size') ?? 10)
      const pages = Math.max(1, Math.ceil(matchingDays.length / size))
      const page = Math.min(Number(url.searchParams.get('page') ?? 1), pages)
      const pageItems = matchingDays.slice((page - 1) * size, page * size)
      const totalItems = matchingDays.reduce((acc, day) => acc + day.tiers.filter((t) => t.matched).length, 0)
      return json({ items: pageItems, total: matchingDays.length, total_items: totalItems, page, size, pages })
    }
    if (/\/content\/day\//.test(path)) {
      const day = lessons.find((item) => path.endsWith(item.date))!
      const tier = day.tiers[1] ?? day.tiers[0]
      return json({
        ...content,
        id: tier.id,
        date: day.date,
        difficulty: tier.difficulty,
        cefr_level: tier.cefr_level,
        available_difficulties: day.tiers.map((t) => t.difficulty),
        theme_zh: day.theme_zh,
        theme_en: day.theme_en,
        publication_state: tier.publication_state,
        release_at: tier.release_at,
        reviewed_at: tier.reviewed_at,
      })
    }
    if (path.endsWith('/replace-theme-preview')) {
      return json({
        date: '2026-11-07',
        can_replace: true,
        blocked_reason: null,
        guard_stats: { live_tiers: 0, learn_sessions: 0, learn_drafts: 0, referenced_items: 0 },
        theme_zh: revision.theme_zh,
        theme_en: 'Hotel Check-in',
        category: revision.category,
        category_zh: revision.category_zh,
        tiers: [
          { difficulty: 'beginner', cefr_level: 'A1-A2', exists: false, source_kind: 'missing', status: 'missing', phrase_count: 0, word_count: 0 },
          { difficulty: 'intermediate', cefr_level: 'B1-B2', exists: true, source_kind: 'pending_revision', status: 'pending', phrase_count: 10, word_count: 10 },
          { difficulty: 'advanced', cefr_level: 'C1-C2', exists: false, source_kind: 'missing', status: 'missing', phrase_count: 0, word_count: 0 },
        ],
        categories,
        resolved_provider: { provider_id: 'default', provider_name: 'Amazingzz', model: 'gpt-6.2-sol', api_key_set: true },
        running_job_id: null,
      })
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
  const statusGroup = page.getByRole('group', { name: '评审状态筛选' })
  await expect(statusGroup.getByRole('button', { name: '待处理' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('switch', { name: '自动补货' })).toHaveAttribute('aria-checked', 'true')
  await expect(page.locator('body')).not.toContainText('缺口')
  await expect(page.locator('body')).not.toContainText('缺内容')
  await expect(page.getByRole('button', { name: '立即补货' })).toHaveCount(0)
  const pendingRow = page.locator('.admin-day-row').filter({ hasText: '酒店入住' })
  await expect(pendingRow).toContainText('待补全 1/3')
  await expect(pendingRow).toContainText('AI 评审通过')
  await expect(pendingRow).toContainText('待评审')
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
  const statusGroup = page.getByRole('group', { name: '评审状态筛选' })
  await expect(statusGroup.getByRole('button', { name: '待处理' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.admin-day-row')).toHaveCount(2)
  await expect(page.locator('.admin-day-row').filter({ hasText: '音乐演出' })).toContainText('已评审未发布')
  await expect(page.locator('.admin-day-row').filter({ hasText: '音乐演出' })).toContainText('待 AI 评审')
  expect(calls.some((call) => call.path.endsWith('/content/revisions') && call.query.get('status') === 'active')).toBe(true)

  await statusGroup.getByRole('button', { name: '已评审未发布' }).click()
  await expect(page.locator('.admin-day-row')).toHaveCount(1)
  await expect(page.locator('.admin-day-row')).toContainText('音乐演出')

  await statusGroup.getByRole('button', { name: '待评审' }).click()
  await expect(page.locator('.admin-day-row')).toHaveCount(1)
  await expect(page.locator('.admin-day-row')).toContainText('酒店入住')
})

test('content library aggregates by date, switches tiers, expands entries, searches and preserves theme filters after editing', async ({ page }) => {
  const { calls } = await workspace(page)
  await page.goto('/admin?view=library')
  await expect(page.getByLabel('审批与发布状态')).toHaveCount(0)
  await expect(page.locator('.admin-lib-day')).toHaveCount(10)
  await expect(page.locator('.admin-lib-day').first()).toContainText('课程 25')
  await expect(page.locator('.admin-lib-day').first().getByRole('tab')).toHaveCount(3)

  // Switch difficulty tier inside the first day card & toggle full entry expansion
  const firstDay = page.locator('.admin-lib-day').first()
  await firstDay.getByRole('tab', { name: /高级/ }).click()
  await expect(firstDay).toContainText('phrase-25-advanced-1')
  await firstDay.getByRole('button', { name: /展开全部词条/ }).click()
  await expect(firstDay).toContainText('phrase-25-advanced-6')
  await firstDay.getByRole('button', { name: '收起词条' }).click()
  await expect(firstDay).not.toContainText('phrase-25-advanced-6')

  await page.getByRole('button', { name: '内容库分页下一页' }).click()
  await expect(page.locator('.admin-lib-day')).toHaveCount(10)
  await page.getByRole('button', { name: '内容库分页下一页' }).click()
  await expect(page.locator('.admin-lib-day')).toHaveCount(5)
  await page.reload()
  await expect(page.locator('.admin-lib-day')).toHaveCount(5)

  await page.getByLabel('大主题', { exact: true }).selectOption('travel')
  await expect(page).not.toHaveURL(/lib_page=/)
  await expect(page.locator('.admin-lib-day')).toHaveCount(8)

  const input = page.getByRole('textbox', { name: '搜索课程内容' })
  await input.dispatchEvent('compositionstart', { bubbles: true })
  await input.fill('课程')
  await input.press('Enter')
  await expect(page).not.toHaveURL(/lib_q=/)
  await input.dispatchEvent('compositionend', { bubbles: true, data: '课程' })

  await page.getByRole('textbox', { name: '搜索课程内容' }).fill('expedite screening')
  await page.getByRole('button', { name: '搜索内容', exact: true }).click()
  await expect(page.locator('.admin-lib-day')).toHaveCount(1)
  await expect(page.locator('.admin-lib-day').first().getByRole('tab', { name: /高级/ })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.admin-lib-day').first()).toContainText('expedite screening')

  await page.getByRole('button', { name: '管理 课程 20', exact: true }).click()
  await expect(page.locator('.admin-day__theme')).toHaveText('课程 20')
  await page.getByRole('button', { name: '返回', exact: true }).last().click()
  await expect(page.getByLabel('大主题', { exact: true })).toHaveValue('travel')
  await expect(page.getByRole('textbox', { name: '搜索课程内容' })).toHaveValue('expedite screening')
  await expect(page.locator('.admin-lib-day')).toHaveCount(1)

  await page.getByRole('textbox', { name: '搜索课程内容' }).fill('没有这门课')
  await page.getByRole('button', { name: '搜索内容', exact: true }).click()
  await expect(page.getByText('没有符合条件的内容')).toBeVisible()
  await page.getByRole('button', { name: '清空内容搜索' }).click()
  await expect(page.locator('.admin-lib-day')).toHaveCount(8)

  await page.getByLabel('大主题', { exact: true }).selectOption('')
  await page.getByLabel('每页天数').selectOption('20')
  await expect(page.locator('.admin-lib-day')).toHaveCount(20)
  await page.reload()
  await expect(page.getByLabel('每页天数')).toHaveValue('20')
  await expect(page.locator('.admin-lib-day')).toHaveCount(20)
  expect(calls.filter((call) => call.path.endsWith('/content/library/days')).every((call) =>
    !call.query.has('state') && !call.query.has('publication_state'))).toBe(true)
})

test('content library ignores legacy status params while the day editor retains release metadata', async ({ page }) => {
  const { calls } = await workspace(page)
  await page.goto('/admin?view=library&lib_status=approved&lib_state=hidden')
  const card = page.locator('.admin-lib-day').filter({ hasText: '课程 25' })
  await expect(card).toBeVisible()
  await expect(card).not.toContainText('已评审未发布')
  await expect(card).not.toContainText('2026-11-07 09:00:00')
  await page.getByRole('button', { name: '管理 课程 25', exact: true }).click()
  await expect(page.locator('.admin-day__head')).toContainText('已评审未发布')
  await expect(page.locator('.admin-day__head')).toContainText('2026-11-07 09:00:00')
  await page.getByRole('button', { name: '返回', exact: true }).last().click()
  await expect(page.getByLabel('审批与发布状态')).toHaveCount(0)
  expect(calls.filter((call) => call.path.endsWith('/content/library/days')).every((call) =>
    !call.query.has('state') && !call.query.has('publication_state'))).toBe(true)
})

test('navigation clears a selected day before switching admin sections', async ({ page }) => {
  await workspace(page)
  await page.goto('/admin?view=library')
  await page.getByRole('button', { name: '管理 课程 20', exact: true }).click()
  await expect(page.locator('.admin-day__theme')).toHaveText('课程 20')

  await page.getByRole('tab', { name: '用户管理' }).click()
  await page.getByRole('tab', { name: '每日课程' }).click()
  await expect(page.locator('.admin-day__theme')).toHaveCount(0)
  await expect(page.locator('.admin-library')).toBeVisible()

  await page.getByRole('button', { name: '管理 课程 20', exact: true }).click()
  await page.getByRole('tab', { name: '大类封面' }).click()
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

test('issue retry displays synchronous live progress stages until completion and stays bounded at 360px', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 900 })
  const { state } = await workspace(page)
  let pollCount = 0
  await page.route('**/api/v1/admin/generate/job/retry-job', async (route) => {
    pollCount += 1
    if (pollCount === 1) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'retry-job',
          kind: 'regenerate',
          date: '2026-11-14',
          difficulty: 'intermediate',
          model: 'gpt-6.2-sol',
          provider_name: 'Amazingzz',
          status: 'running',
          progress: 22,
          stage: 'thinking',
          stage_label: '模型深度思考中…',
          started_at: new Date().toISOString(),
          finished_at: null,
          duration_ms: null,
          summary: '',
          result: null,
          error: null,
          retry_of: 'failed-job',
        }),
      })
    }
    if (pollCount === 2) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'retry-job',
          kind: 'regenerate',
          date: '2026-11-14',
          difficulty: 'intermediate',
          model: 'gpt-6.2-sol',
          provider_name: 'Amazingzz',
          status: 'running',
          progress: 68,
          stage: 'streaming',
          stage_label: '正在流式生成课程内容（已接收 4200 字）…',
          started_at: new Date().toISOString(),
          finished_at: null,
          duration_ms: null,
          summary: '',
          result: null,
          error: null,
          retry_of: 'failed-job',
        }),
      })
    }
    state.phase = 'done'
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'retry-job',
        kind: 'regenerate',
        date: '2026-11-14',
        difficulty: 'intermediate',
        model: 'gpt-6.2-sol',
        provider_name: 'Amazingzz',
        status: 'done',
        progress: 100,
        stage: 'done',
        stage_label: '待审核 10 短语 / 10 单词',
        started_at: new Date(Date.now() - 4000).toISOString(),
        finished_at: new Date().toISOString(),
        duration_ms: 4000,
        summary: '待审核 10 短语 / 10 单词',
        result: { date: '2026-11-14' },
        error: null,
        retry_of: 'failed-job',
      }),
    })
  })

  await page.goto('/admin?view=issues')
  await page.getByRole('button', { name: '重新生成', exact: true }).click()

  const progressBar = page.getByRole('progressbar')
  await expect(progressBar).toBeVisible()
  await expect(page.getByText('模型深度思考中…')).toBeVisible()
  await expect(page.getByText('22%')).toBeVisible()
  await expect(page.getByText(/已耗时 \d+s/)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)

  await expect(page.getByText('正在流式生成课程内容（已接收 4200 字）…')).toBeVisible({ timeout: 5000 })
  await expect(page.getByText('68%')).toBeVisible()

  await expect(page.getByText('暂无生成异常')).toBeVisible({ timeout: 5000 })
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

test('admin replace-theme modal supports row + focus triggers, Esc nesting, validation, live 3-tier progress, and refresh', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'workspace-test'))

  const categories = [
    { key: 'travel', label: '旅行出行' },
    { key: 'work', label: '职场商务' },
    { key: 'life', label: '生活场景' },
  ]
  let currentThemeZh = '机场值机'
  let currentThemeEn = 'Airport Check-in'
  let currentCat = 'travel'
  let currentCatZh = '旅行出行'
  let postCount = 0
  let lastPostBody: Record<string, unknown> | null = null
  let pollCount = 0

  await page.route('**/api/v1/admin/**', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const path = url.pathname
    const json = (data: unknown, status = 200) => route.fulfill({ status, json: data })

    if (path.endsWith('/autofill')) {
      return json({ enabled: true, running: false, runway_days: 4, missing_count: 0, last_run: null, last_result: null })
    }
    if (path.endsWith('/generate/issues')) {
      return json({ items: [], total: 0, failed_count: 0, running_count: 0, page: 1, pages: 1 })
    }
    if (path.endsWith('/content/categories')) return json(categories)
    if (path.endsWith('/content/revisions')) {
      const items = [
        {
          id: 'rev-beg-1', date: '2026-12-20', difficulty: 'beginner', cefr_level: 'A1-A2',
          theme_zh: currentThemeZh, theme_en: currentThemeEn, category: currentCat, category_zh: currentCatZh,
          status: 'pending', created_at: '2026-12-16T08:00:00Z', release_at: '2026-12-20T01:00:00Z',
          reviewed_at: null, released_at: null, audit_status: 'unaudited', audit: null, phrase_count: 10, word_count: 10,
        },
        {
          id: 'rev-int-1', date: '2026-12-20', difficulty: 'intermediate', cefr_level: 'B1-B2',
          theme_zh: currentThemeZh, theme_en: currentThemeEn, category: currentCat, category_zh: currentCatZh,
          status: 'pending', created_at: '2026-12-16T08:00:00Z', release_at: '2026-12-20T01:00:00Z',
          reviewed_at: null, released_at: null, audit_status: 'unaudited', audit: null, phrase_count: 10, word_count: 10,
        },
        {
          id: 'rev-adv-1', date: '2026-12-20', difficulty: 'advanced', cefr_level: 'C1-C2',
          theme_zh: currentThemeZh, theme_en: currentThemeEn, category: currentCat, category_zh: currentCatZh,
          status: 'pending', created_at: '2026-12-16T08:00:00Z', release_at: '2026-12-20T01:00:00Z',
          reviewed_at: null, released_at: null, audit_status: 'unaudited', audit: null, phrase_count: 10, word_count: 10,
        },
      ]
      return json({ items, total: 3, page: 1 })
    }
    if (path.endsWith('/content/revisions/rev-int-1')) {
      return json({
        id: 'rev-int-1', date: '2026-12-20', difficulty: 'intermediate', cefr_level: 'B1-B2',
        theme_zh: currentThemeZh, theme_en: currentThemeEn, category: currentCat, category_zh: currentCatZh,
        status: 'pending', created_at: '2026-12-16T08:00:00Z', release_at: '2026-12-20T01:00:00Z',
        audit_status: 'unaudited', audit: null, phrase_count: 10, word_count: 10,
        content: {
          theme_zh: currentThemeZh, theme_en: currentThemeEn, category: currentCat, category_zh: currentCatZh,
          introduction: '导语', practice_tips: '建议', phrases: [], words: [],
        },
      })
    }
    if (path.endsWith('/replace-theme-preview')) {
      return json({
        date: '2026-12-20',
        can_replace: true,
        blocked_reason: null,
        guard_stats: { live_tiers: 0, learn_sessions: 0, learn_drafts: 0, referenced_items: 0 },
        theme_zh: currentThemeZh,
        theme_en: currentThemeEn,
        category: currentCat,
        category_zh: currentCatZh,
        tiers: [
          { difficulty: 'beginner', cefr_level: 'A1-A2', exists: true, source_kind: 'pending_revision', status: 'pending', phrase_count: 10, word_count: 10 },
          { difficulty: 'intermediate', cefr_level: 'B1-B2', exists: true, source_kind: 'pending_revision', status: 'pending', phrase_count: 10, word_count: 10 },
          { difficulty: 'advanced', cefr_level: 'C1-C2', exists: true, source_kind: 'pending_revision', status: 'pending', phrase_count: 10, word_count: 10 },
        ],
        categories,
        resolved_provider: { provider_id: 'default', provider_name: 'Amazingzz', model: 'qwen-plus', api_key_set: true },
        running_job_id: null,
      })
    }
    if (path.endsWith('/replace-theme') && req.method() === 'POST') {
      postCount += 1
      lastPostBody = req.postDataJSON() as Record<string, unknown>
      return json({ job_id: 'replace-job-1', status: 'running', date: '2026-12-20', mode: lastPostBody.mode, model: 'qwen-plus', provider_name: 'Amazingzz' })
    }
    if (path.endsWith('/generate/job/replace-job-1')) {
      pollCount += 1
      if (pollCount === 1) {
        return json({
          id: 'replace-job-1',
          kind: 'replace_theme',
          date: '2026-12-20',
          model: 'qwen-plus',
          provider_name: 'Amazingzz',
          status: 'running',
          progress: 52,
          stage: 'siblings_generating',
          stage_label: '第 3/4 步 · 新主题「线上站会同步」已锁定，并发生成初级与高级…',
          tier_progress: {
            intermediate: { state: 'done', progress: 100, label: '已锁定「线上站会同步」' },
            beginner: { state: 'running', progress: 45, label: '正在按新主题生成…' },
            advanced: { state: 'running', progress: 60, label: '正在按新主题生成…' },
          },
          started_at: new Date().toISOString(),
          finished_at: null,
          duration_ms: null,
          summary: '',
          result: null,
          error: null,
        })
      }
      currentThemeZh = '线上站会同步'
      currentThemeEn = 'Daily Standup Sync'
      currentCat = 'work'
      currentCatZh = '职场商务'
      return json({
        id: 'replace-job-1',
        kind: 'replace_theme',
        date: '2026-12-20',
        model: 'qwen-plus',
        provider_name: 'Amazingzz',
        status: 'done',
        progress: 100,
        stage: 'done',
        stage_label: '已替换为「线上站会同步」（三档待评审）',
        started_at: new Date(Date.now() - 3000).toISOString(),
        finished_at: new Date().toISOString(),
        duration_ms: 3000,
        summary: '已替换为「线上站会同步」（三档待评审）',
        result: {
          date: '2026-12-20',
          mode: 'custom',
          previous_theme_zh: '机场值机',
          previous_theme_en: 'Airport Check-in',
          theme_zh: '线上站会同步',
          theme_en: 'Daily Standup Sync',
          category: 'work',
          category_zh: '职场商务',
          cover_started: true,
          cover_job_id: 'cov-job-1',
          tiers: [
            { difficulty: 'beginner', cefr_level: 'A1-A2', revision_id: 'new-b', status: 'pending', phrase_count: 10, word_count: 10 },
            { difficulty: 'intermediate', cefr_level: 'B1-B2', revision_id: 'new-i', status: 'pending', phrase_count: 10, word_count: 10 },
            { difficulty: 'advanced', cefr_level: 'C1-C2', revision_id: 'new-a', status: 'pending', phrase_count: 10, word_count: 10 },
          ],
        },
        error: null,
      })
    }
    return json({ detail: 'unexpected route' }, 404)
  })

  await page.goto('/admin')
  const row = page.locator('.admin-day-row').filter({ hasText: '机场值机' })
  await expect(row).toBeVisible()

  // 1) Row trigger opens modal & Esc closes it cleanly
  await page.getByRole('button', { name: '替换主题 2026-12-20' }).click()
  const replaceDialog = page.getByRole('dialog', { name: '替换当日主题' })
  await expect(replaceDialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(replaceDialog).toBeHidden()

  // 2) Focus modal header trigger opens replace modal above focus modal, and Esc preserves focus modal
  await page.getByRole('button', { name: '查看 2026-12-20 审核详情' }).click()
  const focusDialog = page.getByRole('dialog', { name: '单日内容聚焦审核' })
  await expect(focusDialog).toBeVisible()
  await focusDialog.getByRole('button', { name: '替换主题' }).click()
  await expect(replaceDialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(replaceDialog).toBeHidden()
  await expect(focusDialog).toBeVisible()

  // 3) Re-open from focus modal, test custom validation, then submit & observe 3-tier progress and completion diff
  await focusDialog.getByRole('button', { name: '替换主题' }).click()
  await replaceDialog.getByRole('tab', { name: '自定义指定主题' }).click()
  await replaceDialog.getByRole('textbox', { name: '中文新主题' }).fill('太')
  await replaceDialog.getByRole('button', { name: '开始替换主题' }).click()
  await expect(replaceDialog.getByRole('alert')).toContainText('2-30 字')
  expect(postCount).toBe(0)

  await replaceDialog.getByLabel('所属大类').selectOption('work')
  await replaceDialog.getByRole('textbox', { name: '中文新主题' }).fill('线上站会同步')
  await replaceDialog.getByRole('button', { name: '开始替换主题' }).click()

  expect(postCount).toBe(1)
  expect(lastPostBody).toEqual({ mode: 'custom', category: 'work', theme_zh: '线上站会同步' })
  await expect(replaceDialog.getByText('52%')).toBeVisible()
  await expect(replaceDialog.getByText('已锁定「线上站会同步」')).toBeVisible()

  const resultRegion = replaceDialog.getByRole('region', { name: '替换主题完成结果' })
  await expect(resultRegion).toBeVisible({ timeout: 5000 })
  await expect(resultRegion).toContainText('机场值机')
  await expect(resultRegion).toContainText('线上站会同步')
  await replaceDialog.getByRole('button', { name: '查看新草稿' }).click()
  await expect(replaceDialog).toBeHidden()
  await expect(page.locator('.admin-day-row').filter({ hasText: '线上站会同步' })).toBeVisible()
})

for (const width of [390, 1440]) {
  for (const theme of ['light', 'dark']) {
    test(`admin replace-theme modal blocked state fits ${width}px in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.addInitScript((value) => localStorage.setItem('easyspeak_theme', value), theme)
      await mockApp(page)
      await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'workspace-test'))

      await page.route('**/api/v1/admin/**', async (route) => {
        const path = new URL(route.request().url()).pathname
        const json = (data: unknown) => route.fulfill({ json: data })
        if (path.endsWith('/autofill')) return json({ enabled: true, running: false, runway_days: 4, missing_count: 0, last_run: null, last_result: null })
        if (path.endsWith('/generate/issues')) return json({ items: [], total: 0, failed_count: 0, running_count: 0, page: 1, pages: 1 })
        if (path.endsWith('/content/categories')) return json([{ key: 'life', label: '生活场景' }])
        if (path.endsWith('/content/revisions')) {
          return json({
            items: [{
              id: 'rev-locked', date: '2026-12-17', difficulty: 'intermediate', cefr_level: 'B1-B2',
              theme_zh: '咖啡点单', category: 'life', category_zh: '生活场景', status: 'released',
              created_at: '2026-12-16T00:00:00Z', release_at: '2026-12-17T01:00:00Z',
              audit_status: 'pass', audit: null, phrase_count: 10, word_count: 10,
            }],
            total: 1, page: 1,
          })
        }
        if (path.endsWith('/replace-theme-preview')) {
          return json({
            date: '2026-12-17',
            can_replace: false,
            blocked_reason: '该日期课程已有学员学习、收藏或测验记录，为保护学习数据不支持整日替换主题',
            guard_stats: { live_tiers: 3, learn_sessions: 2, learn_drafts: 0, referenced_items: 1 },
            theme_zh: '咖啡点单',
            theme_en: 'Ordering Coffee',
            category: 'life',
            category_zh: '生活场景',
            tiers: [
              { difficulty: 'beginner', cefr_level: 'A1-A2', exists: true, source_kind: 'published_content', status: 'released', phrase_count: 10, word_count: 10 },
              { difficulty: 'intermediate', cefr_level: 'B1-B2', exists: true, source_kind: 'published_content', status: 'released', phrase_count: 10, word_count: 10 },
              { difficulty: 'advanced', cefr_level: 'C1-C2', exists: true, source_kind: 'published_content', status: 'released', phrase_count: 10, word_count: 10 },
            ],
            categories: [{ key: 'life', label: '生活场景' }],
            resolved_provider: { provider_id: 'default', provider_name: 'Amazingzz', model: 'qwen-plus', api_key_set: true },
            running_job_id: null,
          })
        }
        return json({})
      })

      await page.goto('/admin')
      await page.getByRole('group', { name: '评审状态筛选' }).getByRole('button', { name: '已发布' }).click()
      await page.getByRole('button', { name: '替换主题 2026-12-17' }).click()
      const dialog = page.getByRole('dialog', { name: '替换当日主题' })
      await expect(dialog).toBeVisible()
      await expect(dialog.getByRole('alert')).toContainText('不支持整日替换主题')
      await expect(dialog.getByRole('button', { name: '开始替换主题' })).toHaveCount(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
    })
  }
}
