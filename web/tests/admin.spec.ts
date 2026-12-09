import { test, expect } from '@playwright/test'
import { LATEST_CHANGELOG } from '../src/lib/changelog'
import { mockApp } from './fixtures'

/** 后台「用户管理」「语音对话」「课程批量审核」核心交互测试。 */

const usersPayload = {
  total: 2,
  items: [
    {
      user_id: 'sms:18162628678', openid: 'sms:181****8678', phone: '18162628678',
      account_type: 'sms', account_label: 'sms:181****8678', balance_seconds: 1234,
      nickname: 'Alice', created_at: '2026-11-02T10:00:00',
      study_streak: 3, total_study_days: 5, last_study_date: '2026-11-03',
      learned_items: 10, avg_mastery: 4, learn_sessions: 1, learn_seconds: 551,
      last_learn_at: '2026-11-03T06:38:01', quiz_answers: 8, last_quiz_at: null,
      review_count: 3, achievements: 2,
    },
    {
      user_id: 'web_owner', openid: 'web_owner', phone: null,
      account_type: 'web', account_label: 'web_owner', balance_seconds: 0,
      nickname: '', created_at: '2026-10-27T08:00:00',
      study_streak: 0, total_study_days: 0, last_study_date: null,
      learned_items: 0, avg_mastery: null, learn_sessions: 0, learn_seconds: 0,
      last_learn_at: null, quiz_answers: 0, last_quiz_at: null,
      review_count: 0, achievements: 0,
    },
  ],
}

test('admin voice panel switches active provider with single-select cards and disables unready providers', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  let policy = { provider: 'elevenlabs', enabled_providers: ['elevenlabs'] }
  const saved: typeof policy[] = []
  await page.route('**/api/v1/admin/conversation/config', (route) => {
    if (route.request().method() === 'PUT') {
      policy = route.request().postDataJSON()
      saved.push(policy)
    }
    return route.fulfill({ json: { ...policy, source: 'database', providers: {
      elevenlabs: { ready: true, model: 'agent-1' },
      qwen: { ready: true, model: 'qwen3.8-omni-flash-realtime', region: 'cn-beijing' },
      fish_audio: { ready: false, model: 'live3' },
    } } })
  })
  await page.goto('/admin')
  await page.getByRole('tab', { name: '语音对话' }).click()
  const panel = page.getByRole('region', { name: '语音对话供应商' })
  await expect(panel.getByRole('radio', { name: /ElevenLabs/ })).toHaveAttribute('aria-checked', 'true')
  await expect(panel.getByRole('radio', { name: /Fish Audio/ })).toBeDisabled()
  await expect(panel.getByRole('button', { name: '当前已生效' })).toBeDisabled()

  await panel.getByRole('radio', { name: /Qwen/ }).click()
  const switchBtn = panel.getByRole('button', { name: '切换为 Qwen' })
  await expect(switchBtn).toBeEnabled()
  await switchBtn.click()
  await expect(panel.getByRole('status')).toContainText('已切换为 Qwen')
  expect(saved).toEqual([{ provider: 'qwen', enabled_providers: ['qwen'] }])
})

test('admin content review supports batch approve and batch reject', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  let items = [
    {
      id: 'rev-1', date: '2026-12-01', status: 'pending', theme_zh: '机场安检', theme_en: 'Airport Security',
      category: 'travel', category_zh: '旅行出行', phrase_count: 4, word_count: 6,
      created_at: '2026-11-30T10:00:00Z', reviewed_at: null, released_at: null,
      release_at: '2026-12-01T01:00:00Z', rejection_reason: null, content_id: null,
    },
    {
      id: 'rev-2', date: '2026-12-02', status: 'pending', theme_zh: '咖啡点单', theme_en: 'Ordering Coffee',
      category: 'life', category_zh: '生活场景', phrase_count: 3, word_count: 5,
      created_at: '2026-11-30T10:05:00Z', reviewed_at: null, released_at: null,
      release_at: '2026-12-02T01:00:00Z', rejection_reason: null, content_id: null,
    },
  ]
  const batchCalls: Array<{ ids: string[]; action: string; reason?: string }> = []
  await page.route('**/api/v1/admin/autofill', (route) => route.fulfill({ json: { enabled: true, running: false, runway_days: 7, missing_count: 0, last_run: null, last_result: null } }))
  await page.route('**/api/v1/admin/generate/issues**', (route) => route.fulfill({ json: { items: [], total: 0, page: 1, pages: 1, size: 1, failed_count: 0, running_count: 0 } }))
  await page.route('**/api/v1/admin/content/revisions**', (route) => (
    route.fulfill({ json: { items, total: items.length, page: 1 } })
  ))
  await page.route('**/api/v1/admin/content/revisions/batch-review', (route) => {
    const body = route.request().postDataJSON()
    batchCalls.push(body)
    items = items.filter((item) => !body.ids.includes(item.id))
    return route.fulfill({
      json: { action: body.action, updated_count: body.ids.length, updated: [], failed_count: 0, failed: [] },
    })
  })

  await page.goto('/admin')
  await expect(page.getByText('4 短语 · 6 单词')).toBeVisible()
  await page.getByLabel('全选本页待审核').check()
  await expect(page.getByText('已选 2 / 2 篇')).toBeVisible()
  await page.getByRole('button', { name: '批量通过并发布' }).click()
  await expect.poll(() => batchCalls.length).toBe(1)
  expect(batchCalls[0]).toEqual({ ids: ['rev-1', 'rev-2'], action: 'publish' })
  await expect(page.getByText('暂无审核记录')).toBeVisible()
})

test('admin content review displays cross-model audit report, replacement diff, and revert', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))

  let reverted = false
  const makeRevisedItem = () => ({
    id: 'rev-rev',
    date: '2026-12-08',
    difficulty: 'intermediate',
    cefr_level: 'B1-B2',
    status: 'pending',
    theme_zh: '机场安检',
    theme_en: 'Airport Security',
    category: 'travel',
    category_zh: '旅行出行',
    phrase_count: 1,
    word_count: 1,
    created_at: '2026-12-07T08:00:00Z',
    reviewed_at: null,
    released_at: null,
    release_at: '2026-12-08T01:00:00Z',
    rejection_reason: null,
    content_id: null,
    generation_model: 'qwen3.5-plus',
    audit_status: reverted ? 'reverted' : 'revised',
    audit: {
      id: 'audit-1',
      revision_id: 'rev-rev',
      auditor_model: 'gemini-4-neon-high',
      generator_model: 'qwen3.5-plus',
      verdict: reverted ? 'reverted' : 'revised',
      overall_score: 72,
      post_revision_score: reverted ? null : 93,
      dimension_scores: {
        topic_relevance: 80,
        difficulty_fit: 65,
        authenticity: 74,
        quiz_readiness: 70,
        accuracy: 71,
      },
      summary: reverted ? '管理员已恢复替换前原稿' : '原稿第1条短语偏基础，已替换为地道B2表达。',
      cross_tier_note: '中级与初级层次清晰。',
      replaced_phrase_count: reverted ? 0 : 1,
      replaced_word_count: 0,
      replacements_preview: reverted ? [] : [
        { kind: 'phrase', index: 0, before: 'take off shoes', after: 'declare at customs' },
      ],
      can_revert: !reverted,
      created_at: '2026-12-07T09:00:00Z',
      phrase_reviews: [
        {
          index: 0,
          original_text: 'take off shoes',
          action: 'replace',
          score: 62,
          estimated_cefr: 'A2',
          issues: ['difficulty_too_low'],
          comment: '偏基础且缺少交际语境',
          replace_reason: '替换为更贴合 B2 安检沟通的高频表达',
          before: {
            phrase: 'take off shoes',
            meaning: '脱鞋',
            explanation: '过安检脱鞋',
            examples: [{ en: 'Please take off shoes here.', cn: '请在这里脱鞋。' }],
            source: '场景编写',
          },
        },
      ],
      word_reviews: [
        {
          index: 0,
          original_text: 'confiscate',
          action: 'keep',
          score: 90,
          estimated_cefr: 'B2',
          issues: [],
          comment: '精准贴合安检语境',
          replace_reason: '',
        },
      ],
    },
    content: {
      date: '2026-12-08',
      difficulty: 'intermediate',
      cefr_level: 'B1-B2',
      theme_zh: '机场安检',
      theme_en: 'Airport Security',
      category: 'travel',
      category_zh: '旅行出行',
      introduction: 'Intro',
      practice_tips: 'Tips',
      phrases: [
        reverted
          ? {
            phrase: 'take off shoes',
            meaning: '脱鞋',
            explanation: '过安检脱鞋',
            examples: [{ en: 'Please take off shoes here.', cn: '请在这里脱鞋。' }],
            source: '场景编写',
          }
          : {
            phrase: 'declare at customs',
            meaning: '向海关申报',
            explanation: '入境申报携带物品的地道表达。',
            examples: [{ en: 'Remember to declare at customs if you carry gifts.', cn: '携带礼物记得向海关申报。' }],
            source: '场景编写',
          },
      ],
      words: [
        {
          word: 'confiscate',
          phonetic: '/ˈkɒnfɪskeɪt/',
          part_of_speech: 'v.',
          meaning: '没收',
          example: 'Officers may confiscate prohibited liquids.',
          example_cn: '安检员可能会没收违禁液体。',
          usage_note: '常用于安检与官方场景',
          context_meanings: [{ context: '机场安检', meaning: '依法扣留违禁品' }],
        },
      ],
    },
  })

  const makeFlagItem = () => ({
    id: 'rev-flag',
    date: '2026-12-09',
    difficulty: 'advanced',
    cefr_level: 'C1-C2',
    status: 'pending',
    theme_zh: '商业谈判',
    theme_en: 'Business Negotiation',
    category: 'work',
    category_zh: '职场商务',
    phrase_count: 10,
    word_count: 10,
    created_at: '2026-12-07T08:10:00Z',
    reviewed_at: null,
    released_at: null,
    release_at: '2026-12-09T01:00:00Z',
    rejection_reason: null,
    content_id: null,
    audit_status: 'flag',
    audit: {
      id: 'audit-2',
      revision_id: 'rev-flag',
      auditor_model: 'gemini-4-neon-high',
      generator_model: 'qwen3.5-plus',
      verdict: 'flag',
      overall_score: 51,
      post_revision_score: null,
      dimension_scores: {
        topic_relevance: 55,
        difficulty_fit: 45,
        authenticity: 52,
        quiz_readiness: 50,
        accuracy: 53,
      },
      summary: '严重偏离 C1-C2 定位，建议驳回重生成。',
      cross_tier_note: '',
      replaced_phrase_count: 0,
      replaced_word_count: 0,
      can_revert: false,
      created_at: '2026-12-07T09:05:00Z',
    },
  })

  let revertCalls = 0
  await page.route('**/api/v1/admin/autofill', (route) => route.fulfill({ json: { enabled: true, running: false, runway_days: 7, missing_count: 0, last_run: null, last_result: null } }))
  await page.route('**/api/v1/admin/generate/issues**', (route) => route.fulfill({ json: { items: [], total: 0, page: 1, pages: 1, size: 1, failed_count: 0, running_count: 0 } }))
  await page.route('**/api/v1/admin/content/revisions**', (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/rev-rev/audit/revert')) {
      revertCalls += 1
      reverted = true
      return route.fulfill({ json: makeRevisedItem() })
    }
    if (url.pathname.endsWith('/rev-rev')) {
      return route.fulfill({ json: makeRevisedItem() })
    }
    const filterAudit = url.searchParams.get('audit_state')
    const all = [makeRevisedItem(), makeFlagItem()]
    const filtered = filterAudit ? all.filter((item) => item.audit_status === filterAudit) : all
    return route.fulfill({ json: { items: filtered, total: filtered.length, page: 1 } })
  })

  await page.goto('/admin')
  await expect(page.getByText('AI 已精修（换 1 条）· 72 → 93分')).toBeVisible()
  await expect(page.getByText('AI 预警 · 51分')).toBeVisible()

  // Pill bar filters outer date-theme cards by audit_state
  const auditBar = page.getByRole('group', { name: 'AI 审计筛选' })
  await auditBar.getByRole('button', { name: 'AI 预警' }).click()
  await expect(page.getByText('商业谈判')).toBeVisible()
  await expect(page.getByText('机场安检')).toHaveCount(0)

  await auditBar.getByRole('button', { name: 'AI 已精修' }).click()
  await expect(page.getByText('机场安检')).toBeVisible()

  // Click outer date-theme card to open the day focus review modal
  await page.locator('.admin-day-card[data-date="2026-12-08"] .admin-day-card__title-btn').click()
  const dialog = page.getByRole('dialog', { name: '单日内容聚焦审核' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('原稿第1条短语偏基础，已替换为地道B2表达。')).toBeVisible()

  // Click replacement quick chip inside modal -> switches directly to 替换对比 tab
  await dialog.getByRole('button', { name: /take off shoes.*declare at customs/ }).click()
  const drawer = dialog.getByRole('region', { name: '草稿详情与替换对比' })
  await expect(drawer).toBeVisible()
  await expect(drawer.getByRole('tab', { name: '替换对比 (1)' })).toHaveAttribute('aria-selected', 'true')
  await expect(drawer.getByText('替换前原稿', { exact: true })).toBeVisible()
  await expect(drawer.getByText('declare at customs', { exact: true })).toBeVisible()

  // Switch to 短语 tab and check inline AI comment
  await drawer.getByRole('tab', { name: '短语 (1)' }).click()
  await expect(drawer.getByText('AI 评语：偏基础且缺少交际语境')).toBeVisible()

  await dialog.getByRole('button', { name: '恢复替换前原稿' }).click()
  await expect.poll(() => revertCalls).toBe(1)
  await expect(drawer.getByText('1. take off shoes')).toBeVisible()
})

test('admin courses workspace has zero horizontal overflow on 375px mobile viewport', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  await page.setViewportSize({ width: 375, height: 812 })
  const mobRevision = {
    id: 'rev-mob', date: '2026-12-09', difficulty: 'intermediate', cefr_level: 'B1-B2',
    status: 'pending', theme_zh: '机场安检', theme_en: 'Airport Security',
    category: 'travel', category_zh: '旅行出行', phrase_count: 10, word_count: 10,
    created_at: '2026-12-07T00:00:00Z', reviewed_at: null, released_at: null,
    release_at: '2026-12-09T01:00:00Z', rejection_reason: null, content_id: null,
    generation_model: 'qwen3.5-plus', audit_status: 'revised',
    audit: {
      id: 'a1', revision_id: 'rev-mob', auditor_model: 'gemini-4-neon-high',
      generator_model: 'qwen3.5-plus', verdict: 'revised', overall_score: 76, post_revision_score: 92,
      dimension_scores: { topic_relevance: 80, difficulty_fit: 72, authenticity: 78, quiz_readiness: 74, accuracy: 76 },
      summary: '已优化一条低质表达并对齐难度。', cross_tier_note: '',
      replaced_phrase_count: 1, replaced_word_count: 0,
      replacements_preview: [{ kind: 'phrase', index: 0, before: 'take off shoes', after: 'declare at customs' }],
      can_revert: true, created_at: '2026-12-07T01:00:00Z',
    },
  }
  await page.route('**/api/v1/admin/autofill', (route) => route.fulfill({ json: { enabled: true, running: false, runway_days: 4, missing_count: 0, last_run: null, last_result: null } }))
  await page.route('**/api/v1/admin/generate/issues**', (route) => route.fulfill({ json: { items: [], total: 0, page: 1, pages: 1, size: 1, failed_count: 0, running_count: 0 } }))
  await page.route('**/api/v1/admin/content/categories', (route) => route.fulfill({ json: [{ key: 'travel', label: '旅行出行' }] }))
  await page.route('**/api/v1/admin/content/library**', (route) => route.fulfill({
    json: {
      items: [{
        id: 1, date: '2026-12-07', difficulty: 'intermediate', cefr_level: 'B1-B2',
        theme_zh: '机场安检与行李申报沟通', theme_en: 'Airport Security & Customs',
        category: 'travel', category_zh: '旅行出行', state: 'public',
        publication_state: 'published', release_at: '2026-12-07T01:00:00Z',
        reviewed_at: '2026-12-06T12:00:00Z', phrase_count: 10, word_count: 10,
      }],
      total: 1, page: 1, size: 10, pages: 1,
    },
  }))
  await page.route('**/api/v1/admin/content/revisions**', (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/rev-mob')) {
      return route.fulfill({
        json: {
          ...mobRevision,
          content: {
            date: '2026-12-09',
            difficulty: 'intermediate',
            cefr_level: 'B1-B2',
            theme_zh: '机场安检',
            theme_en: 'Airport Security',
            category: 'travel',
            category_zh: '旅行出行',
            introduction: 'Intro',
            practice_tips: 'Tips',
            phrases: [
              {
                phrase: 'declare at customs',
                meaning: '向海关申报',
                explanation: '入境申报表达',
                examples: [{ en: 'Declare gifts at customs.', cn: '申报礼物。' }],
                source: '场景编写',
              },
            ],
            words: [],
          },
        },
      })
    }
    return route.fulfill({ json: { items: [mobRevision], total: 1, page: 1 } })
  })

  await page.goto('/admin')
  await expect(page.getByText('AI 已精修（换 1 条）· 76 → 92分')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)

  await page.getByRole('button', { name: '聚焦审核', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '单日内容聚焦审核' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('已优化一条低质表达并对齐难度。')).toBeVisible()
  expect(await dialog.locator('.admin-day-focus-modal').evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)

  await dialog.getByRole('button', { name: '关闭内容审核弹框' }).click()
  await expect(dialog).toBeHidden()

  await page.getByRole('tab', { name: '内容库' }).click()
  await expect(page.getByText('机场安检与行李申报沟通')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
})

test('admin sidebar lists grouped sections and users tab supports search and detail drawer', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  await page.route('**/api/v1/admin/users', (route) => route.fulfill({ json: usersPayload }))

  await page.goto('/admin')
  await expect(page.locator('.admin-sidebar__nav').getByRole('tab')).toHaveText([
    '每日课程', '口语题库', '大类封面',
    '用户管理', '学习漏斗', '用户反馈', '兑换码', '异常监控',
    '语音对话', 'AI 模型与提示词', '热更新发布', '版本日志',
  ])
  await page.getByRole('tab', { name: '用户管理' }).click()

  await expect(page.getByText('共 2 位注册用户')).toBeVisible()
  const rows = page.locator('.admin-users__table tbody tr')
  await expect(rows).toHaveCount(2)

  const active = rows.first()
  await expect(active).toContainText('18162628678')
  await expect(active).toContainText('短信账号')
  await expect(active).toContainText('20 分 34 秒')
  await expect(active).toContainText('2026-11-02 18:00:00')
  await expect(active).toContainText('2026-11-03')

  // 点击详情弹窗查看全部学习指标
  await active.getByRole('button', { name: /查看用户 18162628678 详情/ }).click()
  const detailDialog = page.getByRole('dialog', { name: '用户详情' })
  await expect(detailDialog).toBeVisible()
  await expect(detailDialog).toContainText('9 分 11 秒')
  await detailDialog.getByRole('button', { name: '关闭用户详情' }).click()
  await expect(detailDialog).toHaveCount(0)

  // 搜索过滤
  await page.getByRole('textbox', { name: '搜索用户' }).fill('web_owner')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('web_owner')
  await expect(rows.first().locator('td').nth(1)).toContainText('历史未知')
  await expect(rows.first().locator('td').nth(2)).toContainText('0 分 0 秒')
  await expect(rows.first().locator('td').nth(4)).toContainText('—')
})

test('admin users tab handles empty list', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  await page.route('**/api/v1/admin/users', (route) => route.fulfill({ json: { total: 0, items: [] } }))

  await page.goto('/admin')
  await page.getByRole('tab', { name: '用户管理' }).click()
  await expect(page.getByText('还没有注册用户')).toBeVisible()
})

test('admin can cancel or permanently delete a test user', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  let deleteUrl = ''
  let deleted = false
  let listCalls = 0
  await page.route('**/api/v1/admin/users**', (route) => {
    if (route.request().method() === 'DELETE') {
      deleteUrl = route.request().url()
      deleted = true
      return route.fulfill({
        json: { status: 'ok', user_id: 'sms:18162628678', deleted_rows: 6, redeem_links_cleared: 1 },
      })
    }
    listCalls += 1
    return route.fulfill({
      json: deleted
        ? { total: 1, items: [usersPayload.items[1]] }
        : usersPayload,
    })
  })

  await page.goto('/admin')
  await page.getByRole('tab', { name: '用户管理' }).click()
  const rows = page.locator('.admin-users__table tbody tr')
  await rows.first().getByRole('button', { name: /删除用户/ }).click()
  await expect(page.getByRole('dialog')).toContainText('18162628678')
  await page.getByRole('button', { name: '取消' }).click()
  expect(deleteUrl).toBe('')

  await rows.first().getByRole('button', { name: /删除用户/ }).click()
  await page.getByRole('button', { name: '永久删除' }).click()

  await expect.poll(() => deleteUrl).not.toBe('')
  expect(decodeURIComponent(new URL(deleteUrl).pathname)).toBe('/api/v1/admin/users/sms:18162628678')
  await expect(page.getByText('已删除用户 18162628678')).toBeVisible()
  await expect.poll(() => listCalls).toBeGreaterThan(1)
  await expect(rows).toHaveCount(1)
})

test('admin user deletion surfaces an active conversation conflict', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  await page.route('**/api/v1/admin/users**', (route) => {
    if (route.request().method() === 'DELETE') {
      return route.fulfill({
        status: 409,
        json: { detail: '该用户有进行中的 AI 对话，请先结束对话后再删除' },
      })
    }
    return route.fulfill({ json: usersPayload })
  })

  await page.goto('/admin')
  await page.getByRole('tab', { name: '用户管理' }).click()
  await page.locator('.admin-users__table tbody tr').first().getByRole('button', { name: /删除用户/ }).click()
  await page.getByRole('button', { name: '永久删除' }).click()

  await expect(page.getByText('该用户有进行中的 AI 对话，请先结束对话后再删除')).toBeVisible()
  await expect(page.locator('.admin-users__table tbody tr')).toHaveCount(2)
})

test('admin sidebar shows new user count badge and clears it after viewing Users tab', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  let markedSeen = 0
  await page.route('**/api/v1/admin/users/new-summary', (route) => route.fulfill({
    json: { total: 2, new_count: markedSeen ? 0 : 1, today_count: 1, last_seen_at: '2026-11-01T00:00:00+00:00' },
  }))
  await page.route('**/api/v1/admin/users/mark-seen', (route) => {
    markedSeen += 1
    return route.fulfill({ json: { last_seen_at: '2026-12-01T01:20:00+00:00', new_count: 0 } })
  })
  await page.route('**/api/v1/admin/users', (route) => route.fulfill({
    json: {
      total: 2,
      new_count: 1,
      today_count: 1,
      last_seen_at: '2026-11-01T00:00:00+00:00',
      items: [
        { ...usersPayload.items[0], is_new: true },
        { ...usersPayload.items[1], is_new: false },
      ],
    },
  }))

  await page.goto('/admin')
  const usersTab = page.locator('.admin-sidebar__nav').getByRole('tab', { name: /用户管理/ })
  await expect(usersTab.locator('.admin-nav-badge')).toHaveText('+1')

  await usersTab.click()
  await expect(page.getByText('自上次查看以来新增 1 位注册用户')).toBeVisible()
  await expect(page.locator('.admin-users__table tbody tr.is-new-user')).toHaveCount(1)
  await expect(page.locator('.admin-users__table tbody tr.is-new-user')).toContainText('新注册')
  await expect.poll(() => markedSeen).toBe(1)
  await expect(usersTab.locator('.admin-nav-badge')).toHaveCount(0)

  // 可一键筛选只看新注册用户
  await page.getByRole('button', { name: '只看新注册 (1)' }).click()
  await expect(page.locator('.admin-users__table tbody tr')).toHaveCount(1)
  await expect(page.locator('.admin-users__table tbody tr').first()).toContainText('18162628678')
  await page.getByRole('button', { name: '查看全部用户' }).click()
  await expect(page.locator('.admin-users__table tbody tr')).toHaveCount(2)
})

test('admin can adjust user conversation quota directly and sees uninitialized notice', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))

  let items = [
    { ...usersPayload.items[0], quota_initialized: true },
    { ...usersPayload.items[1], quota_initialized: false },
  ]
  const adjustCalls: Array<{ url: string; body: { mode: string; seconds: number; note?: string } }> = []

  await page.route('**/api/v1/admin/users', (route) => route.fulfill({
    json: { total: items.length, items },
  }))
  await page.route('**/api/v1/admin/users/*/quota', (route) => {
    const body = route.request().postDataJSON()
    adjustCalls.push({ url: route.request().url(), body })
    const targetId = decodeURIComponent(new URL(route.request().url()).pathname.split('/').slice(-2, -1)[0])
    const prev = items.find((u) => u.user_id === targetId)?.balance_seconds ?? 0
    const nextBalance = body.mode === 'delta' ? prev + body.seconds : body.seconds
    items = items.map((u) => (
      u.user_id === targetId
        ? { ...u, balance_seconds: nextBalance, quota_initialized: true }
        : u
    ))
    return route.fulfill({
      json: {
        user_id: targetId,
        previous_balance_seconds: prev,
        delta_seconds: nextBalance - prev,
        balance_seconds: nextBalance,
        gifted_seconds: 1500,
        transaction_id: 99,
      },
    })
  })

  await page.goto('/admin')
  await page.getByRole('tab', { name: '用户管理' }).click()

  // 未初始化额度账户的用户，点调额时应展示懒赠送说明
  await page.getByRole('button', { name: '调整用户 web_owner 额度' }).click()
  const quotaDialog = page.getByRole('dialog', { name: '调整 AI 对话额度' })
  await expect(quotaDialog).toBeVisible()
  await expect(quotaDialog.getByRole('note')).toContainText('尚未触发新手 15 分钟懒赠送')
  await quotaDialog.getByRole('button', { name: '取消' }).click()
  await expect(quotaDialog).toHaveCount(0)

  // 已初始化用户：增减 / 直接设为 / 超扣校验与提交
  await page.getByRole('button', { name: '调整用户 18162628678 额度' }).click()
  await expect(quotaDialog).toBeVisible()
  await expect(quotaDialog).toContainText('20 分 34 秒')

  await quotaDialog.getByRole('button', { name: '+15 分' }).click()
  await expect(quotaDialog).toContainText('调整后余额：35 分 34 秒')

  await quotaDialog.getByRole('button', { name: '直接设为' }).click()
  await quotaDialog.getByLabel('目标分钟数').fill('0')
  await expect(quotaDialog).toContainText('调整后余额：0 分 0 秒')

  await quotaDialog.getByRole('button', { name: '增减时长' }).click()
  await quotaDialog.getByLabel(/调整分钟数/).fill('-30')
  await expect(quotaDialog).toContainText('扣减超出当前余额')
  await expect(quotaDialog.getByRole('button', { name: '确认调整' })).toBeDisabled()

  await quotaDialog.getByRole('button', { name: '+15 分' }).click()
  await quotaDialog.getByLabel('备注（选填）').fill('内测补偿')
  await quotaDialog.getByRole('button', { name: '确认调整' }).click()

  await expect.poll(() => adjustCalls.length).toBe(1)
  expect(decodeURIComponent(new URL(adjustCalls[0].url).pathname)).toBe('/api/v1/admin/users/sms:18162628678/quota')
  expect(adjustCalls[0].body).toEqual({ mode: 'delta', seconds: 900, note: '内测补偿' })

  await expect(quotaDialog).toHaveCount(0)
  await expect(page.getByText('已将 18162628678 余额调整为 35 分 34 秒')).toBeVisible()
  await expect(page.locator('.admin-users__table tbody tr').first()).toContainText('35 分 34 秒')
})

test('admin users dashboard displays KPIs, switches 14-day trend tabs, filters users, and stays bounded on mobile', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => {
    localStorage.setItem('easyspeak_admin_key', 'test-key')
    localStorage.setItem('easyspeak_theme', 'dark')
  })

  const dashboard = {
    as_of_date: '2026-12-04',
    checkin_date: '2026-12-04',
    total_users: 2,
    new_today: 1,
    new_yesterday: 0,
    new_7d: 1,
    new_30d: 2,
    checked_in_today: 1,
    checked_in_yesterday: 1,
    checked_in_7d_users: 1,
    total_checkin_users: 1,
    active_today: 1,
    active_yesterday: 1,
    active_7d: 2,
    streak_2_plus_users: 1,
    streak_3_plus_users: 1,
    streak_7_plus_users: 0,
    max_active_streak: 5,
    daily_trend: Array.from({ length: 14 }, (_, idx) => {
      const day = 21 + idx
      const dateStr = day <= 30 ? `2026-11-${day}` : `2026-12-0${day - 30}`
      return {
        date: dateStr,
        new_users: idx === 13 ? 1 : idx === 6 ? 2 : 0,
        checkins: idx === 13 ? 1 : idx === 12 ? 3 : 0,
        active_users: idx === 13 ? 2 : idx === 12 ? 4 : 1,
      }
    }),
  }

  await page.route('**/api/v1/admin/users', (route) => route.fulfill({
    json: {
      ...usersPayload,
      today_count: 1,
      dashboard,
      items: [
        {
          ...usersPayload.items[0],
          registered_today: true,
          checked_in_today: true,
          checkin_days: 5,
          active_streak_days: 5,
          active_today: true,
          active_7d: true,
        },
        {
          ...usersPayload.items[1],
          registered_today: false,
          checked_in_today: false,
          checkin_days: 0,
          active_streak_days: 0,
          active_today: false,
          active_7d: true,
        },
      ],
    },
  }))

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/admin')
  await page.getByRole('tab', { name: '用户管理' }).click()

  const board = page.getByRole('region', { name: '用户运营看板' })
  await expect(board).toBeVisible()
  await expect(board).toContainText('新增注册')
  await expect(board).toContainText('+1')
  await expect(board).toContainText('完成打卡')
  await expect(board).toContainText('累计打卡 1 人（50%）')
  await expect(board).toContainText('连续在学习')
  await expect(board).toContainText('当前最长连续 5 天')
  await expect(board).toContainText('活跃学习')
  await expect(board).toContainText('近 7 日活跃率 100%')

  // 切换 14 天趋势指标页签
  await expect(board).toContainText('峰值 2 人（11-27）')
  await board.getByRole('tab', { name: '完成打卡' }).click()
  await expect(board).toContainText('峰值 3 人（12-03）')
  await board.getByRole('tab', { name: '活跃学习' }).click()
  await expect(board).toContainText('峰值 4 人（12-03）')

  // 点击 KPI 卡片与快捷筛选条过滤表格
  const rows = page.locator('.admin-users__table tbody tr')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('今日已打卡')
  await expect(rows.first()).toContainText('连续 5 天')

  await board.getByRole('button', { name: /完成打卡/ }).click()
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('18162628678')

  await page.getByRole('group', { name: '用户状态筛选' }).getByRole('button', { name: '全部' }).click()
  await expect(rows).toHaveCount(2)

  await page.getByRole('group', { name: '用户状态筛选' }).getByRole('button', { name: '连续 ≥2 天' }).click()
  await expect(rows).toHaveCount(1)

  await page.getByRole('group', { name: '用户状态筛选' }).getByRole('button', { name: '近 7 日活跃' }).click()
  await expect(rows).toHaveCount(2)

  // 详情弹窗展示打卡状态与当前连续天数
  await rows.first().getByRole('button', { name: /查看用户 18162628678 详情/ }).click()
  const detailDialog = page.getByRole('dialog', { name: '用户详情' })
  await expect(detailDialog).toContainText('当前连续学习')
  await expect(detailDialog).toContainText('5 天')
  await expect(detailDialog).toContainText('今日打卡')
  await expect(detailDialog).toContainText('已打卡')
  await detailDialog.getByRole('button', { name: '关闭用户详情' }).click()

  // 360px 窄屏深色模式下看板和趋势图不发生整页横向溢出
  await page.setViewportSize({ width: 360, height: 800 })
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow).toBeLessThanOrEqual(0)
})

test('admin sidebar displays pending feedback count badge and updates when handled', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  let pendingCount = 2
  let unreadCount = 1

  await page.route('**/api/v1/admin/feedback/summary', (route) => route.fulfill({
    json: { pending_count: pendingCount, unread_admin_count: unreadCount },
  }))
  await page.route('**/api/v1/admin/feedback?*', (route) => route.fulfill({
    json: {
      items: pendingCount ? [{
        id: 11,
        openid: 'sms:13800138000',
        account_type: 'sms',
        account_label: '138****8000',
        phone: '13800138000',
        content: '希望能提示反馈数量',
        image_urls: [],
        status: 'pending',
        reward_seconds: 0,
        admin_note: null,
        messages: [],
        user_unread_count: 0,
        admin_unread_count: unreadCount,
        last_sender_role: 'user',
        last_message_at: '2026-12-04T09:00:00Z',
        created_at: '2026-12-04T09:00:00Z',
        reviewed_at: null,
      }] : [],
      total: pendingCount,
      pending_count: pendingCount,
      unread_admin_count: unreadCount,
      page: 1,
      page_size: 20,
      reward_minutes: 10,
    },
  }))
  await page.route('**/api/v1/admin/feedback/11/accept', (route) => {
    pendingCount = 0
    unreadCount = 0
    return route.fulfill({
      json: {
        added_seconds: 600,
        balance_seconds: 1200,
        item: {
          id: 11,
          openid: 'sms:13800138000',
          account_type: 'sms',
          account_label: '138****8000',
          phone: '13800138000',
          content: '希望能提示反馈数量',
          image_urls: [],
          status: 'accepted',
          reward_seconds: 600,
          admin_note: null,
          messages: [],
          user_unread_count: 1,
          admin_unread_count: 0,
          last_sender_role: 'admin',
          last_message_at: '2026-12-04T09:05:00Z',
          created_at: '2026-12-04T09:00:00Z',
          reviewed_at: '2026-12-04T09:05:00Z',
        },
      },
    })
  })

  await page.goto('/admin')
  const feedbackTab = page.locator('.admin-sidebar__nav').getByRole('tab', { name: /用户反馈/ })
  await expect(feedbackTab.locator('.admin-nav-badge--feedback')).toHaveText('2')

  await feedbackTab.click()
  await expect(page.getByText('希望能提示反馈数量')).toBeVisible()
  await page.getByRole('button', { name: '采纳并赠送 10 分钟' }).click()
  await expect(feedbackTab.locator('.admin-nav-badge--feedback')).toHaveCount(0)
})

test('admin can write notes, preview modal, publish pending OTA draft, and rollback', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))

  let releaseState: {
    ota: Record<string, unknown> | null
    pending_ota: Record<string, unknown> | null
    previous_ota: Record<string, unknown> | null
    android: null
    ios: Record<string, unknown>
  } = {
    ota: {
      version: '0.27.6',
      url: 'https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.6.zip',
      sha256: 'b'.repeat(64),
      size_bytes: 3702781,
      min_native_version: '0.26.1',
      min_native_build: 4,
      notes: '0.27.6 说明',
      mandatory: false,
      published_at: '2026-12-04T09:10:00+00:00',
    },
    pending_ota: {
      version: '0.27.7',
      url: 'https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.7.zip',
      sha256: 'a'.repeat(64),
      size_bytes: 3712000,
      min_native_version: '0.26.1',
      min_native_build: 4,
      notes: '',
      mandatory: false,
      published_at: null,
    },
    previous_ota: null,
    android: null,
    ios: {
      latest_version: '0.26.1',
      latest_build: 4,
      min_version: '0.26.1',
      min_build: 4,
      url: 'https://testflight.apple.com/join/Cn6PTJf7',
      sha256: null,
      notes: 'TestFlight 原生底座',
      force_update: false,
    },
  }
  let publishedPayload: Record<string, unknown> | null = null
  let rollbackCalls = 0

  await page.route('**/api/v1/admin/app-release', async (route) => {
    if (route.request().method() === 'PUT') {
      releaseState = route.request().postDataJSON() as typeof releaseState
      return route.fulfill({ json: releaseState })
    }
    return route.fulfill({ json: releaseState })
  })
  await page.route('**/api/v1/admin/app-release/ota/publish', async (route) => {
    publishedPayload = route.request().postDataJSON() as Record<string, unknown>
    const promoted = {
      ...(releaseState.pending_ota ?? {}),
      ...publishedPayload,
      published_at: '2026-12-04T10:15:00+00:00',
    }
    releaseState = {
      ...releaseState,
      previous_ota: releaseState.ota,
      ota: promoted,
      pending_ota: null,
    }
    return route.fulfill({ json: releaseState })
  })
  await page.route('**/api/v1/admin/app-release/ota/rollback', async (route) => {
    rollbackCalls += 1
    releaseState = {
      ...releaseState,
      ota: releaseState.previous_ota,
      previous_ota: null,
    }
    return route.fulfill({ json: releaseState })
  })

  await page.goto('/admin')
  await page.locator('.admin-sidebar__nav').getByRole('tab', { name: '热更新发布' }).click()

  const pendingCard = page.getByRole('region', { name: '待发布热更新草稿' })
  await expect(pendingCard).toBeVisible()
  await expect(pendingCard).toContainText('v0.27.7')
  // 没填用户日志前不能直接发布
  await expect(pendingCard.getByRole('button', { name: '正式发布热更新' })).toBeDisabled()

  const notesArea = pendingCard.getByLabel(/面向用户的更新日志/)
  await notesArea.fill('- 优化移动端长按选词体验\n- 统一各页面左上角返回按钮')

  await pendingCard.getByRole('button', { name: '预览用户弹窗' }).click()
  const previewDialog = page.getByRole('dialog', { name: '发现新版本' })
  await expect(previewDialog).toBeVisible()
  await expect(previewDialog).toContainText('v0.27.7')
  await expect(previewDialog).toContainText('优化移动端长按选词体验')
  await expect(previewDialog).toContainText('统一各页面左上角返回按钮')
  await previewDialog.getByRole('button', { name: '关闭预览' }).first().click()
  await expect(previewDialog).toHaveCount(0)

  await pendingCard.getByRole('button', { name: '正式发布热更新' }).click()
  await page.getByRole('button', { name: '确认正式发布' }).click()
  await expect.poll(() => Boolean(publishedPayload)).toBe(true)
  expect(publishedPayload?.notes).toBe('- 优化移动端长按选词体验\n- 统一各页面左上角返回按钮')

  // 草稿卡片消失，当前线上变为 v0.27.7，并出现回滚 v0.27.6 按钮
  await expect(pendingCard).toHaveCount(0)
  const liveCard = page.getByRole('region', { name: '当前线上生效热更新' })
  await expect(liveCard).toContainText('v0.27.7')
  await liveCard.getByRole('button', { name: '回滚至 v0.27.6' }).click()
  await page.getByRole('button', { name: '确认回滚' }).click()
  await expect.poll(() => rollbackCalls).toBe(1)
  await expect(liveCard).toContainText('v0.27.6')
})

test('admin changelog stays gated on live ota version until pending OTA is published', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  let releaseConfig = {
    ota: {
      version: '0.27.7',
      url: 'https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-0.27.7.zip',
      sha256: 'a'.repeat(64),
      size_bytes: 3709301,
      min_native_version: '0.26.1',
      min_native_build: 4,
      notes: '- v0.27.7 线上说明',
      mandatory: false,
      published_at: '2026-12-04T10:39:33+00:00',
    },
    pending_ota: {
      version: LATEST_CHANGELOG.version,
      url: `https://easyspeak.amazingzz.xyz/downloads/ota/easyspeak-ota-${LATEST_CHANGELOG.version}.zip`,
      sha256: 'b'.repeat(64),
      size_bytes: 3715000,
      min_native_version: '0.26.1',
      min_native_build: 4,
      notes: '',
      mandatory: false,
      published_at: null,
    },
    previous_ota: null,
    ios: null,
    android: null,
  }
  await page.route('**/api/v1/admin/app-release', async (route) => route.fulfill({ json: releaseConfig }))
  await page.route('**/api/v1/admin/app-release/ota/publish', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}') as { notes: string; mandatory?: boolean }
    releaseConfig = {
      ...releaseConfig,
      previous_ota: releaseConfig.ota,
      ota: {
        ...releaseConfig.pending_ota,
        notes: body.notes,
        mandatory: Boolean(body.mandatory),
        published_at: '2026-12-04T13:00:00+00:00',
      },
      pending_ota: null as unknown as typeof releaseConfig.pending_ota,
    }
    return route.fulfill({ json: releaseConfig })
  })

  await page.goto('/admin')
  await page.locator('.admin-sidebar__nav').getByRole('tab', { name: '版本日志' }).click()

  const notice = page.locator('.changelog-pending-notice')
  await expect(notice).toBeVisible()
  await expect(notice).toContainText(`待发布版本 v${LATEST_CHANGELOG.version}`)
  await expect(page.locator('.changelog-item__ver').first()).toHaveText('v0.27.7')

  await notice.getByRole('button', { name: '前往热更新发布' }).click()
  const pendingCard = page.getByRole('region', { name: '待发布热更新草稿' })
  await expect(pendingCard).toContainText(`v${LATEST_CHANGELOG.version}`)
  await pendingCard.getByLabel(/面向用户的更新日志/).fill('- 修复 iOS 对话麦克风启动失败')
  await pendingCard.getByRole('button', { name: '正式发布热更新' }).click()
  await page.getByRole('button', { name: '确认正式发布' }).click()
  await expect(pendingCard).toHaveCount(0)

  await page.locator('.admin-sidebar__nav').getByRole('tab', { name: '版本日志' }).click()
  await expect(page.locator('.changelog-pending-notice')).toHaveCount(0)
  await expect(page.locator('.changelog-item__ver').first()).toHaveText(`v${LATEST_CHANGELOG.version}`)
})

test('admin users shows registration/study platforms, AI conversation duration, and platform filters', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))

  await page.route('**/api/v1/admin/users', (route) => route.fulfill({
    json: {
      total: 3,
      dashboard: {
        as_of_date: '2026-12-06',
        checkin_date: '2026-12-06',
        total_users: 3,
        new_today: 1,
        new_yesterday: 0,
        new_7d: 2,
        new_30d: 3,
        checked_in_today: 1,
        checked_in_yesterday: 1,
        checked_in_7d_users: 2,
        total_checkin_users: 2,
        active_today: 2,
        active_yesterday: 1,
        active_7d: 3,
        streak_2_plus_users: 1,
        streak_3_plus_users: 1,
        streak_7_plus_users: 0,
        max_active_streak: 4,
        register_platform_counts: { ios: 1, android: 1, web: 0, unknown: 1 },
        study_platform_counts: { ios: 1, android: 1, web: 1 },
        total_conversation_seconds: 570,
        conversation_users: 2,
        daily_trend: [],
      },
      items: [
        {
          ...usersPayload.items[0],
          register_platform: 'ios',
          last_study_platform: 'ios',
          study_platforms: ['ios', 'web'],
          conversation_seconds: 450,
          conversation_sessions: 3,
        },
        {
          ...usersPayload.items[1],
          user_id: 'email:abc123',
          openid: 'email:abc123',
          email: 'a@example.com',
          account_type: 'email',
          account_label: 'a@example.com',
          balance_seconds: 780,
          register_platform: 'android',
          last_study_platform: 'android',
          study_platforms: ['android'],
          conversation_seconds: 120,
          conversation_sessions: 1,
        },
        {
          ...usersPayload.items[1],
          user_id: 'sms:13900000000',
          openid: 'sms:139****0000',
          phone: '13900000000',
          register_platform: null,
          last_study_platform: null,
          study_platforms: [],
          conversation_seconds: 0,
          conversation_sessions: 0,
        },
      ],
    },
  }))

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/admin')
  await page.getByRole('tab', { name: '用户管理' }).click()

  const strip = page.getByLabel('端来源与 AI 对话统计')
  await expect(strip).toBeVisible()
  await expect(strip).toContainText('注册来源端')
  await expect(strip).toContainText('iOS 1')
  await expect(strip).toContainText('Android 1')
  await expect(strip).toContainText('历史未知 1')
  await expect(strip).toContainText('9 分 30 秒')
  await expect(strip).toContainText('2 人使用')

  const rows = page.locator('.admin-users__table tbody tr')
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(0).locator('td').nth(1)).toContainText('iOS')
  await expect(rows.nth(0).locator('td').nth(1)).toContainText('Web')
  await expect(rows.nth(0).locator('td').nth(2)).toContainText('已用 7 分 30 秒 · 3 次')
  await expect(rows.nth(2).locator('td').nth(1)).toContainText('历史未知')
  await expect(rows.nth(2).locator('td').nth(1)).toContainText('暂无记录')

  // Quick filter by platform and AI conversation
  const filterGroup = page.getByRole('group', { name: '用户状态筛选' })
  await filterGroup.getByRole('button', { name: 'Web', exact: true }).click()
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('18162628678')

  await filterGroup.getByRole('button', { name: '用过 AI 对话', exact: true }).click()
  await expect(rows).toHaveCount(2)

  await filterGroup.getByRole('button', { name: '全部', exact: true }).click()
  await expect(rows).toHaveCount(3)

  // Detail modal displays registration/study platforms & AI conversation duration
  await rows.first().getByRole('button', { name: /查看用户 18162628678 详情/ }).click()
  const detailDialog = page.getByRole('dialog', { name: '用户详情' })
  await expect(detailDialog).toContainText('注册来源端')
  await expect(detailDialog).toContainText('最近学习端')
  await expect(detailDialog).toContainText('学习使用端')
  await expect(detailDialog).toContainText('iOS、Web')
  await expect(detailDialog).toContainText('AI 对话使用时长')
  await expect(detailDialog).toContainText('7 分 30 秒（3 次）')
  await detailDialog.getByRole('button', { name: '关闭用户详情' }).click()

  // Mobile 360px has no horizontal overflow
  await page.setViewportSize({ width: 360, height: 800 })
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow).toBeLessThanOrEqual(0)
})

test('admin daily review focuses 3-tier final push content with AI scores, deduplicates active tiers, and shows 4-step audit progress', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))

  const targetDate = '2026-12-12'
  const baseRevision = (id: string, difficulty: 'beginner' | 'intermediate' | 'advanced', cefr: string, status: 'pending' | 'approved', createdAt: string, score: number, phrase: string, word: string, verdict: 'pass' | 'revised' = 'pass') => ({
    id,
    date: targetDate,
    difficulty,
    cefr_level: cefr,
    status,
    theme_zh: '机场安检',
    theme_en: 'Airport Security',
    category: 'travel',
    category_zh: '旅行出行',
    introduction: `围绕${cefr}场景练习机场安检沟通。`,
    phrase_count: 1,
    word_count: 1,
    phrases_preview: [{ index: 0, phrase, meaning: '向海关申报', source: '场景编写' }],
    words_preview: [{ index: 0, word, part_of_speech: 'v.', phonetic: '/test/', meaning: '没收' }],
    created_at: createdAt,
    reviewed_at: status === 'approved' ? createdAt : null,
    released_at: null,
    release_at: '2026-12-12T01:00:00Z',
    rejection_reason: null,
    content_id: null,
    audit_status: verdict,
    audit: {
      id: `audit-${id}`,
      revision_id: id,
      auditor_model: 'claude-sonnet-4-5',
      generator_model: 'qwen3.5-plus',
      verdict,
      overall_score: verdict === 'revised' ? 74 : score,
      post_revision_score: score,
      dimension_scores: {
        topic_relevance: score,
        difficulty_fit: verdict === 'revised' ? 70 : score,
        authenticity: score,
        quiz_readiness: score,
        accuracy: score,
      },
      summary: `${cefr} 档整体贴合机场安检主题。`,
      cross_tier_note: '三档难度递进自然。',
      replaced_phrase_count: verdict === 'revised' ? 1 : 0,
      replaced_word_count: 0,
      replacements_preview: verdict === 'revised'
        ? [{ kind: 'phrase', index: 0, before: 'take off shoes', after: phrase }]
        : [],
      can_revert: verdict === 'revised',
      created_at: createdAt,
    },
  })

  const nextDate = '2026-12-13'
  const nextDayRevision = {
    id: 'rev-coffee',
    date: nextDate,
    difficulty: 'intermediate' as const,
    cefr_level: 'B1-B2',
    status: 'pending' as const,
    theme_zh: '咖啡点单',
    theme_en: 'Ordering Coffee',
    category: 'life',
    category_zh: '生活场景',
    introduction: '练习在精品咖啡馆点单与备注偏好。',
    phrase_count: 1,
    word_count: 1,
    phrases_preview: [{ index: 0, phrase: 'oat milk latte', meaning: '燕麦奶拿铁', source: '场景编写' }],
    words_preview: [{ index: 0, word: 'decaf', part_of_speech: 'adj.', phonetic: '/ˈdiːkæf/', meaning: '低因的' }],
    created_at: '2026-12-07T09:30:00Z',
    reviewed_at: null,
    released_at: null,
    release_at: '2026-12-13T01:00:00Z',
    rejection_reason: null,
    content_id: null,
    audit_status: 'pass' as const,
    audit: {
      id: 'audit-coffee',
      revision_id: 'rev-coffee',
      auditor_model: 'claude-sonnet-4-5',
      generator_model: 'qwen3.5-plus',
      verdict: 'pass' as const,
      overall_score: 91,
      post_revision_score: 91,
      dimension_scores: { topic_relevance: 92, difficulty_fit: 90, authenticity: 92, quiz_readiness: 90, accuracy: 91 },
      summary: '咖啡点单贴近日常生活。',
      cross_tier_note: '',
      replaced_phrase_count: 0,
      replaced_word_count: 0,
      replacements_preview: [],
      can_revert: false,
      created_at: '2026-12-07T09:35:00Z',
    },
  }

  // Intentionally include an older approved duplicate for intermediate to verify defensive deduplication keeps only the newest canonical item
  const revisionsPayload = [
    baseRevision('rev-beg', 'beginner', 'A1-A2', 'pending', '2026-12-07T08:00:00Z', 90, 'show your passport', 'boarding'),
    baseRevision('rev-int-old', 'intermediate', 'B1-B2', 'approved', '2026-12-07T07:00:00Z', 80, 'old approved phrase', 'oldword'),
    baseRevision('rev-int-new', 'intermediate', 'B1-B2', 'pending', '2026-12-07T09:00:00Z', 93, 'declare at customs', 'confiscate', 'revised'),
    baseRevision('rev-adv', 'advanced', 'C1-C2', 'approved', '2026-12-07T08:30:00Z', 94, 'expedite screening', 'contraband'),
    nextDayRevision,
  ]

  let pollCount = 0
  await page.route('**/api/v1/admin/autofill', (route) => route.fulfill({ json: { enabled: true, running: false, runway_days: 7, missing_count: 0, last_run: null, last_result: null } }))
  await page.route('**/api/v1/admin/generate/issues**', (route) => route.fulfill({ json: { items: [], total: 0, page: 1, pages: 1, size: 1, failed_count: 0, running_count: 0 } }))
  await page.route('**/api/v1/admin/content/revisions**', (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/rev-int-new')) {
      const item = revisionsPayload.find((r) => r.id === 'rev-int-new')!
      return route.fulfill({
        json: {
          ...item,
          audit: {
            ...item.audit,
            phrase_reviews: [
              {
                index: 0,
                original_text: 'take off shoes',
                action: 'replace',
                score: 70,
                estimated_cefr: 'A2',
                issues: ['difficulty_too_low'],
                comment: '偏基础',
                replace_reason: '替换为更地道 B1-B2 海关申报表达',
                before: {
                  phrase: 'take off shoes',
                  meaning: '脱鞋',
                  explanation: '过安检脱鞋',
                  examples: [{ en: 'Please take off shoes.', cn: '请脱鞋。' }],
                  source: '场景编写',
                },
              },
            ],
            word_reviews: [],
          },
          content: {
            date: targetDate,
            difficulty: 'intermediate',
            cefr_level: 'B1-B2',
            theme_zh: '机场安检',
            theme_en: 'Airport Security',
            category: 'travel',
            category_zh: '旅行出行',
            introduction: item.introduction,
            practice_tips: '跟读海关申报例句。',
            phrases: [
              {
                phrase: 'declare at customs',
                meaning: '向海关申报',
                explanation: '入境申报高频表达',
                examples: [{ en: 'Declare gifts at customs.', cn: '向海关申报礼物。' }],
                source: '场景编写',
              },
            ],
            words: [
              {
                word: 'confiscate',
                phonetic: '/ˈkɒnfɪskeɪt/',
                part_of_speech: 'v.',
                meaning: '没收',
                example: 'Officers may confiscate liquids.',
                example_cn: '安检人员可能没收液体。',
                usage_note: '正式用语',
                context_meanings: [],
              },
            ],
          },
        },
      })
    }
    if (url.pathname.endsWith('/rev-coffee')) {
      return route.fulfill({
        json: {
          ...nextDayRevision,
          content: {
            date: nextDate,
            difficulty: 'intermediate',
            cefr_level: 'B1-B2',
            theme_zh: '咖啡点单',
            theme_en: 'Ordering Coffee',
            category: 'life',
            category_zh: '生活场景',
            introduction: nextDayRevision.introduction,
            practice_tips: '注意连读点单节奏。',
            phrases: [
              {
                phrase: 'oat milk latte',
                meaning: '燕麦奶拿铁',
                explanation: '植物奶饮品常见说法',
                examples: [{ en: 'Can I get an iced oat milk latte?', cn: '可以来一杯冰燕麦奶拿铁吗？' }],
                source: '场景编写',
              },
            ],
            words: [
              {
                word: 'decaf',
                phonetic: '/ˈdiːkæf/',
                part_of_speech: 'adj.',
                meaning: '低因的',
                example: 'I prefer decaf after 4 p.m.',
                example_cn: '我下午四点后偏爱低因咖啡。',
                usage_note: '口语常缩写',
                context_meanings: [],
              },
            ],
          },
        },
      })
    }
    return route.fulfill({ json: { items: revisionsPayload, total: revisionsPayload.length, page: 1 } })
  })
  await page.route('**/api/v1/admin/ai/providers', (route) => route.fulfill({ json: { items: [] } }))
  await page.route(`**/api/v1/admin/content/day/${targetDate}/audit-preview`, (route) => route.fulfill({
    json: {
      date: targetDate,
      theme_zh: '机场安检',
      theme_en: 'Airport Security',
      category_zh: '旅行出行',
      available_count: 3,
      tiers: [
        { difficulty: 'beginner', cefr_level: 'A1-A2', exists: true, source_kind: 'pending_revision', status: 'pending', target_id: 'rev-beg', revision_id: 'rev-beg', content_id: null, theme_zh: '机场安检', theme_en: 'Airport Security', category: 'travel', category_zh: '旅行出行', phrase_count: 10, word_count: 10, audit_status: 'pass', audit: null },
        { difficulty: 'intermediate', cefr_level: 'B1-B2', exists: true, source_kind: 'pending_revision', status: 'pending', target_id: 'rev-int-new', revision_id: 'rev-int-new', content_id: null, theme_zh: '机场安检', theme_en: 'Airport Security', category: 'travel', category_zh: '旅行出行', phrase_count: 10, word_count: 10, audit_status: 'revised', audit: null },
        { difficulty: 'advanced', cefr_level: 'C1-C2', exists: true, source_kind: 'approved_revision', status: 'approved', target_id: 'rev-adv', revision_id: 'rev-adv', content_id: null, theme_zh: '机场安检', theme_en: 'Airport Security', category: 'travel', category_zh: '旅行出行', phrase_count: 10, word_count: 10, audit_status: 'pass', audit: null },
      ],
      resolved_provider: { provider_id: 'p1', provider_name: 'Claude', protocol: 'anthropic', model: 'claude-sonnet-4-5', api_key_set: true, source: 'prompt_binding' },
    },
  }))
  await page.route(`**/api/v1/admin/content/day/${targetDate}/ai-audit`, (route) => route.fulfill({
    json: { job_id: 'audit-job-1', status: 'running', date: targetDate, model: 'claude-sonnet-4-5', provider_name: 'Claude', protocol: 'anthropic' },
  }))
  await page.route('**/api/v1/admin/generate/job/audit-job-1', (route) => {
    pollCount += 1
    if (pollCount <= 1) {
      return route.fulfill({
        json: {
          id: 'audit-job-1',
          kind: 'content_audit',
          date: targetDate,
          model: 'claude-sonnet-4-5',
          status: 'running',
          progress: 52,
          stage: 'streaming',
          stage_label: '第 3/4 步 · 并发生成五维评分与低质词条精修方案（已完成 1/3 档）…',
          tier_progress: {
            beginner: { difficulty: 'beginner', state: 'done', progress: 100, label: '已完成 · 90分', verdict: 'pass', score_text: '90分' },
            intermediate: { difficulty: 'intermediate', state: 'streaming', progress: 64, label: '生成评分与精修方案 (64%)' },
            advanced: { difficulty: 'advanced', state: 'thinking', progress: 24, label: '深度推理与跨档比对中…' },
          },
          started_at: '2026-12-07T09:00:00Z',
          finished_at: null,
          duration_ms: null,
          summary: '',
          result: null,
          error: null,
        },
      })
    }
    return route.fulfill({
      json: {
        id: 'audit-job-1',
        kind: 'content_audit',
        date: targetDate,
        model: 'claude-sonnet-4-5',
        status: 'done',
        progress: 100,
        stage: 'done',
        stage_label: '审计完成 · 已审核 3 档',
        started_at: '2026-12-07T09:00:00Z',
        finished_at: '2026-12-07T09:00:20Z',
        duration_ms: 20000,
        summary: '已审核 3 档',
        result: {
          date: targetDate,
          run_id: 'run-1',
          auditor_model: 'claude-sonnet-4-5',
          provider_id: 'p1',
          provider_name: 'Claude',
          protocol: 'anthropic',
          audited_count: 3,
          staged_draft_count: 0,
          items: [
            {
              revision_id: 'rev-adv',
              difficulty: 'advanced',
              cefr_level: 'C1-C2',
              source_kind: 'approved_revision',
              staged_new_draft: false,
              reopened_for_review: true,
              verdict: 'revised',
              overall_score: 76,
              post_revision_score: 94,
              dimension_scores: { topic_relevance: 82, difficulty_fit: 72, authenticity: 80, quiz_readiness: 78, accuracy: 80 },
              summary: '高级档已原位精修为单一待审版本。',
              cross_tier_note: '三档层次清晰。',
              replaced_phrase_count: 1,
              replaced_word_count: 0,
              replacements_preview: [{ kind: 'phrase', index: 0, before: 'go fast', after: 'expedite screening' }],
            },
          ],
        },
        error: null,
      },
    })
  })

  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/admin')

  // Outer list shows compact date-theme cards, deduplicated to strictly 3 tier chips on 2026-12-12
  const dayCards = page.locator('.admin-day-card')
  await expect(dayCards).toHaveCount(2)
  const targetCard = page.locator(`.admin-day-card[data-date="${targetDate}"]`)
  await expect(targetCard).toBeVisible()
  await expect(targetCard.locator('.admin-day-tier-chip')).toHaveCount(3)
  await expect(targetCard).not.toContainText('最终推送内容')

  // Outer date-theme search filters by theme or date and clears back
  const searchInput = page.getByLabel('按日期或主题筛选')
  await searchInput.fill('咖啡')
  await expect(dayCards).toHaveCount(1)
  await expect(dayCards.first()).toContainText('咖啡点单')
  await searchInput.fill(targetDate)
  await expect(dayCards).toHaveCount(1)
  await expect(dayCards.first()).toContainText('机场安检')
  await page.getByRole('button', { name: '清空日期或主题筛选' }).click()
  await expect(dayCards).toHaveCount(2)

  // Click outer date-theme card -> opens DayReviewFocusModal focusing all 3 tiers of that day
  await targetCard.locator('.admin-day-card__title-btn').click()
  const focusDialog = page.getByRole('dialog', { name: '单日内容聚焦审核' })
  await expect(focusDialog).toBeVisible()
  await expect(focusDialog.locator('.admin-review__card')).toHaveCount(3)
  await expect(focusDialog).not.toContainText('old approved phrase')

  // Inline final push content preview for all 3 tiers is immediately visible in modal overview
  await expect(focusDialog).toContainText('show your passport')
  await expect(focusDialog).toContainText('declare at customs')
  await expect(focusDialog).toContainText('expedite screening')
  await expect(focusDialog).toContainText('最终推送内容')

  // Switch to a single tier inside modal and return to 3-tier overview
  const tierTabs = focusDialog.getByRole('tablist', { name: `${targetDate} 三档难度聚焦` })
  await tierTabs.getByRole('tab', { name: /中级/ }).click()
  await expect(focusDialog.getByRole('region', { name: '草稿详情与替换对比' })).toContainText('declare at customs')
  await tierTabs.getByRole('tab', { name: /三档总览/ }).click()
  await expect(focusDialog.locator('.admin-review__card')).toHaveCount(3)

  // Switch between dates inside the modal, then back to 2026-12-12
  await focusDialog.getByLabel('切换审核日期与主题').selectOption(nextDate)
  await expect(focusDialog).toContainText('咖啡点单')
  await expect(focusDialog).toContainText('oat milk latte')
  await focusDialog.getByRole('button', { name: '上一日课程' }).click()
  await expect(focusDialog).toContainText('机场安检')

  // Trigger AI day audit from inside focus modal -> opens AdminDayAuditModal stacked on top
  await focusDialog.getByRole('button', { name: 'AI 审核本日' }).click()
  const auditDialog = page.getByRole('dialog', { name: 'AI 按日联合审计' })
  await expect(auditDialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(focusDialog).toBeVisible()
  await auditDialog.getByRole('button', { name: '开始三档联合 AI 审核' }).click()
  await expect(auditDialog).toContainText('第 3/4 步 · 并发生成五维评分与低质词条精修方案（已完成 1/3 档）')
  await expect(auditDialog).toContainText('深度推理与跨档比对中')
  await expect(auditDialog).toContainText('已原位更新并转回待审批')
})

test('admin review today shortcut focuses today modal and auto-advances pending tiers on publish', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-12T04:00:00Z') })
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))

  const todayDate = '2026-12-12'
  let begStatus: 'pending' | 'approved' = 'pending'
  let intStatus: 'pending' | 'approved' = 'pending'

  const makeItem = (id: string, difficulty: 'beginner' | 'intermediate', cefr: string, phrase: string, status: 'pending' | 'approved') => ({
    id,
    date: todayDate,
    difficulty,
    cefr_level: cefr,
    status,
    theme_zh: '机场安检',
    theme_en: 'Airport Security',
    category: 'travel',
    category_zh: '旅行出行',
    introduction: `围绕${cefr}练习。`,
    phrase_count: 1,
    word_count: 0,
    phrases_preview: [{ index: 0, phrase, meaning: '安检表达', source: '场景编写' }],
    words_preview: [],
    created_at: '2026-12-11T08:00:00Z',
    reviewed_at: status === 'approved' ? '2026-12-12T03:00:00Z' : null,
    released_at: null,
    release_at: '2026-12-12T01:00:00Z',
    rejection_reason: null,
    content_id: null,
    audit_status: 'pass' as const,
    audit: {
      id: `audit-${id}`,
      revision_id: id,
      auditor_model: 'claude-sonnet-4-5',
      generator_model: 'qwen3.5-plus',
      verdict: 'pass' as const,
      overall_score: 91,
      post_revision_score: 91,
      dimension_scores: { topic_relevance: 92, difficulty_fit: 90, authenticity: 92, quiz_readiness: 90, accuracy: 91 },
      summary: `${cefr} 档符合定位。`,
      cross_tier_note: '',
      replaced_phrase_count: 0,
      replaced_word_count: 0,
      replacements_preview: [],
      can_revert: false,
      created_at: '2026-12-11T09:00:00Z',
      phrase_reviews: [],
      word_reviews: [],
    },
  })

  await page.route('**/api/v1/admin/autofill', (route) => route.fulfill({ json: { enabled: true, running: false, runway_days: 7, missing_count: 0, last_run: null, last_result: null } }))
  await page.route('**/api/v1/admin/generate/issues**', (route) => route.fulfill({ json: { items: [], total: 0, page: 1, pages: 1, size: 1, failed_count: 0, running_count: 0 } }))
  await page.route('**/api/v1/admin/content/revisions**', (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/rev-today-beg/publish')) {
      begStatus = 'approved'
      return route.fulfill({ json: makeItem('rev-today-beg', 'beginner', 'A1-A2', 'show passport', begStatus) })
    }
    if (url.pathname.endsWith('/rev-today-beg')) {
      const base = makeItem('rev-today-beg', 'beginner', 'A1-A2', 'show passport', begStatus)
      return route.fulfill({
        json: {
          ...base,
          content: {
            date: todayDate,
            difficulty: 'beginner',
            cefr_level: 'A1-A2',
            theme_zh: '机场安检',
            theme_en: 'Airport Security',
            category: 'travel',
            category_zh: '旅行出行',
            introduction: base.introduction,
            practice_tips: 'Tips',
            phrases: [{ phrase: 'show passport', meaning: '出示护照', explanation: '基础表达', examples: [{ en: 'Show your passport.', cn: '出示护照。' }], source: '场景编写' }],
            words: [],
          },
        },
      })
    }
    if (url.pathname.endsWith('/rev-today-int')) {
      const base = makeItem('rev-today-int', 'intermediate', 'B1-B2', 'declare at customs', intStatus)
      return route.fulfill({
        json: {
          ...base,
          content: {
            date: todayDate,
            difficulty: 'intermediate',
            cefr_level: 'B1-B2',
            theme_zh: '机场安检',
            theme_en: 'Airport Security',
            category: 'travel',
            category_zh: '旅行出行',
            introduction: base.introduction,
            practice_tips: 'Tips',
            phrases: [{ phrase: 'declare at customs', meaning: '向海关申报', explanation: '中级表达', examples: [{ en: 'Declare at customs.', cn: '向海关申报。' }], source: '场景编写' }],
            words: [],
          },
        },
      })
    }
    const items = [
      makeItem('rev-today-beg', 'beginner', 'A1-A2', 'show passport', begStatus),
      makeItem('rev-today-int', 'intermediate', 'B1-B2', 'declare at customs', intStatus),
    ]
    return route.fulfill({ json: { items, total: items.length, page: 1 } })
  })

  await page.goto('/admin')
  const todayCard = page.locator(`.admin-day-card[data-date="${todayDate}"]`)
  await expect(todayCard).toContainText('今日')

  await page.getByRole('button', { name: '聚焦审核今日' }).click()
  const focusDialog = page.getByRole('dialog', { name: '单日内容聚焦审核' })
  await expect(focusDialog).toBeVisible()
  await expect(focusDialog).toContainText('show passport')
  await expect(focusDialog).toContainText('declare at customs')

  // Open beginner tier deep view and publish -> auto-advances to intermediate pending tier
  const tierTabs = focusDialog.getByRole('tablist', { name: `${todayDate} 三档难度聚焦` })
  await tierTabs.getByRole('tab', { name: /初级/ }).click()
  await expect(focusDialog.getByRole('region', { name: '草稿详情与替换对比' })).toContainText('show passport')
  await focusDialog.getByRole('button', { name: '通过并发布' }).click()

  await expect(tierTabs.getByRole('tab', { name: /中级/ })).toHaveAttribute('aria-selected', 'true')
  await expect(focusDialog.getByRole('region', { name: '草稿详情与替换对比' })).toContainText('declare at customs')
})

test('admin users shows reminder preferences and recent two notifications while hiding content when notifications are disabled', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))

  await page.route('**/api/v1/admin/users', (route) => route.fulfill({
    json: {
      total: 2,
      dashboard: {
        as_of_date: '2026-12-08',
        checkin_date: '2026-12-08',
        total_users: 2,
        new_today: 0,
        new_yesterday: 0,
        new_7d: 2,
        new_30d: 2,
        checked_in_today: 1,
        checked_in_yesterday: 1,
        checked_in_7d_users: 1,
        total_checkin_users: 1,
        active_today: 1,
        active_yesterday: 1,
        active_7d: 2,
        streak_2_plus_users: 1,
        streak_3_plus_users: 1,
        streak_7_plus_users: 0,
        max_active_streak: 4,
        register_platform_counts: { ios: 1, android: 1, web: 0, unknown: 0 },
        study_platform_counts: { ios: 1, android: 1, web: 0 },
        total_conversation_seconds: 300,
        conversation_users: 1,
        reminder_enabled_users: 1,
        daily_trend: [],
      },
      items: [
        {
          ...usersPayload.items[0],
          register_platform: 'ios',
          reminder_settings: {
            reminder_enabled: true,
            morning_reminder_enabled: true,
            evening_nudge_enabled: true,
            evening_nudge_time: '21:15',
            ai_practice_reminder_enabled: true,
            permission_state: 'granted',
          },
          recent_notifications: [
            {
              kind: 'morning_theme',
              title: '今日新主题：机场值机',
              body: '今日 5 个地道口语表达已解锁，花 3 分钟开启今天的学习吧。',
              sent_at: '2026-12-08T01:00:00+00:00',
              platform: 'ios',
            },
            {
              kind: 'ai_practice',
              title: '今日打卡已完成，来场 AI 场景实战？',
              body: '趁热用刚学的「酒店入住」地道表达和 AI 开口聊 2 分钟。',
              sent_at: '2026-12-07T13:15:00+00:00',
              platform: 'ios',
            },
          ],
        },
        {
          ...usersPayload.items[1],
          register_platform: 'android',
          reminder_settings: {
            reminder_enabled: false,
            morning_reminder_enabled: true,
            evening_nudge_enabled: true,
            evening_nudge_time: '20:30',
            ai_practice_reminder_enabled: false,
            permission_state: 'denied',
          },
          recent_notifications: [
            {
              kind: 'morning_theme',
              title: '已关闭通知用户的旧消息绝不应展示',
              body: '此内容必须隐藏',
              sent_at: '2026-12-06T01:00:00+00:00',
              platform: 'android',
            },
          ],
        },
      ],
    },
  }))

  await page.goto('/admin')
  await page.getByRole('tab', { name: '用户管理' }).click()

  const rows = page.locator('.admin-users__table tbody tr')
  await expect(rows).toHaveCount(2)

  // User 1 (notifications enabled): shows preferences + 2 most recent notifications with kind styling and tooltip
  const rowEnabled = rows.nth(0)
  await expect(rowEnabled).toContainText('已开启')
  await expect(rowEnabled).toContainText('09:00 主题')
  await expect(rowEnabled).toContainText('打卡 21:15')
  await expect(rowEnabled).toContainText('AI 实战')
  await expect(rowEnabled).toContainText('今日新主题：机场值机')
  await expect(rowEnabled).toContainText('今日打卡已完成，来场 AI 场景实战？')
  await expect(rowEnabled.locator('.admin-notif-item.is-morning_theme')).toHaveAttribute('title', /今日新主题：机场值机/)
  await expect(rowEnabled.locator('.admin-notif-item.is-ai_practice')).toBeVisible()

  // User 2 (notifications disabled): shows 已关闭通知 and NEVER shows notification contents
  const rowDisabled = rows.nth(1)
  await expect(rowDisabled).toContainText('已关闭通知')
  await expect(rowDisabled).not.toContainText('已关闭通知用户的旧消息绝不应展示')
  await expect(rowDisabled).not.toContainText('此内容必须隐藏')

  // Detail modal also hides notification content for disabled user and shows full 2 items with 最新/上一条 badges for enabled user
  await rowDisabled.getByRole('button', { name: /详情/ }).click()
  const detailDialog = page.getByRole('dialog', { name: '用户详情' })
  await expect(detailDialog).toContainText('已关闭通知')
  await expect(detailDialog).not.toContainText('已关闭通知用户的旧消息绝不应展示')
  await detailDialog.getByRole('button', { name: '关闭用户详情' }).click()

  await rowEnabled.getByRole('button', { name: /详情/ }).click()
  await expect(detailDialog).toContainText('已开启（21:15）')
  await expect(detailDialog.locator('.admin-notif-item__seq').nth(0)).toHaveText('最新')
  await expect(detailDialog.locator('.admin-notif-item__seq').nth(1)).toHaveText('上一条')
  await expect(detailDialog).toContainText('今日新主题：机场值机')
  await expect(detailDialog).toContainText('趁热用刚学的「酒店入住」地道表达和 AI 开口聊 2 分钟。')
  await detailDialog.getByRole('button', { name: '关闭用户详情' }).click()

  // Quick filter chip 已开通知 filters to enabled users only
  await page.locator('.admin-users__filters').getByRole('button', { name: '已开通知' }).click()
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('18162628678')

  // Verify 375px mobile viewport has zero horizontal page overflow
  await page.setViewportSize({ width: 375, height: 812 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
})

test('admin users shows empty notification hints by system permission state', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))

  await page.route('**/api/v1/admin/users', (route) => route.fulfill({
    json: {
      total: 3,
      dashboard: {
        as_of_date: '2026-12-08',
        checkin_date: '2026-12-08',
        total_users: 3,
        new_today: 0,
        new_yesterday: 0,
        new_7d: 3,
        new_30d: 3,
        checked_in_today: 1,
        checked_in_yesterday: 1,
        checked_in_7d_users: 1,
        total_checkin_users: 1,
        active_today: 1,
        active_yesterday: 1,
        active_7d: 3,
        streak_2_plus_users: 0,
        streak_3_plus_users: 0,
        streak_7_plus_users: 0,
        max_active_streak: 1,
        register_platform_counts: { ios: 2, android: 1, web: 0, unknown: 0 },
        study_platform_counts: { ios: 2, android: 1, web: 0 },
        total_conversation_seconds: 0,
        conversation_users: 0,
        reminder_enabled_users: 3,
        daily_trend: [],
      },
      items: [
        {
          ...usersPayload.items[0],
          user_id: 'user-prompt',
          openid: 'sms:181****0001',
          phone: '18100000001',
          reminder_settings: {
            reminder_enabled: true,
            morning_reminder_enabled: true,
            evening_nudge_enabled: true,
            evening_nudge_time: '20:30',
            ai_practice_reminder_enabled: true,
            permission_state: 'prompt',
          },
          recent_notifications: [],
        },
        {
          ...usersPayload.items[0],
          user_id: 'user-granted',
          openid: 'sms:181****0002',
          phone: '18100000002',
          reminder_settings: {
            reminder_enabled: true,
            morning_reminder_enabled: true,
            evening_nudge_enabled: true,
            evening_nudge_time: '21:00',
            ai_practice_reminder_enabled: true,
            permission_state: 'granted',
          },
          recent_notifications: [],
        },
        {
          ...usersPayload.items[0],
          user_id: 'user-denied',
          openid: 'sms:181****0003',
          phone: '18100000003',
          reminder_settings: {
            reminder_enabled: true,
            morning_reminder_enabled: true,
            evening_nudge_enabled: true,
            evening_nudge_time: '21:30',
            ai_practice_reminder_enabled: true,
            permission_state: 'denied',
          },
          recent_notifications: [],
        },
      ],
    },
  }))

  await page.goto('/admin')
  await page.getByRole('tab', { name: '用户管理' }).click()

  const rows = page.locator('.admin-users__table tbody tr')
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(0)).toContainText('待客户端更新同步')
  await expect(rows.nth(1)).toContainText('暂无已送达通知（等待下次到点）')
  await expect(rows.nth(2)).toContainText('系统权限未开启，无法送达')

  const detailDialog = page.getByRole('dialog', { name: '用户详情' })
  await rows.nth(0).getByRole('button', { name: /详情/ }).click()
  await expect(detailDialog).toContainText('待客户端打开热更新后同步，或尚未到首次提醒时间。')
  await detailDialog.getByRole('button', { name: '关闭用户详情' }).click()

  await rows.nth(1).getByRole('button', { name: /详情/ }).click()
  await expect(detailDialog).toContainText('暂无已送达的通知记录（等待下次到点自动记录）。')
  await detailDialog.getByRole('button', { name: '关闭用户详情' }).click()

  await rows.nth(2).getByRole('button', { name: /详情/ }).click()
  await expect(detailDialog).toContainText('系统通知权限未开启，无法向设备发送通知。')
  await detailDialog.getByRole('button', { name: '关闭用户详情' }).click()

  await page.setViewportSize({ width: 375, height: 812 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
})

test('admin users shows client native and OTA versions, update badges, detail KPIs, and version quick filters', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))

  await page.route('**/api/v1/admin/users', (route) => route.fulfill({
    json: {
      total: 4,
      dashboard: {
        as_of_date: '2026-12-09',
        checkin_date: '2026-12-09',
        total_users: 4,
        new_today: 0,
        new_yesterday: 0,
        new_7d: 4,
        new_30d: 4,
        checked_in_today: 1,
        checked_in_yesterday: 1,
        checked_in_7d_users: 2,
        total_checkin_users: 2,
        active_today: 2,
        active_yesterday: 1,
        active_7d: 3,
        streak_2_plus_users: 1,
        streak_3_plus_users: 0,
        streak_7_plus_users: 0,
        max_active_streak: 2,
        register_platform_counts: { ios: 1, android: 1, web: 1, unknown: 1 },
        study_platform_counts: { ios: 1, android: 1, web: 1 },
        total_conversation_seconds: 0,
        conversation_users: 0,
        reminder_enabled_users: 1,
        app_version: '0.28.9',
        latest_ota_version: '0.28.9',
        latest_ios_native: '0.28.2 (8)',
        latest_android_native: '0.28.2 (8)',
        outdated_native_users: 1,
        outdated_ota_users: 1,
        daily_trend: [],
      },
      items: [
        {
          ...usersPayload.items[0],
          user_id: 'u-ios-latest',
          openid: 'sms:181****1111',
          phone: '18100001111',
          register_platform: 'ios',
          study_platforms: ['ios'],
          client_version: {
            last_platform: 'ios',
            native_platform: 'ios',
            native_version: '0.28.2',
            native_build: 8,
            native_latest: true,
            target_native_version: '0.28.2',
            target_native_build: 8,
            ota_version: '0.28.9',
            ota_latest: true,
            target_ota_version: '0.28.9',
            web_version: null,
            updated_at: '2026-12-09T01:30:00+00:00',
          },
        },
        {
          ...usersPayload.items[1],
          user_id: 'u-and-outdated',
          openid: 'sms:181****2222',
          phone: '18100002222',
          register_platform: 'android',
          study_platforms: ['android'],
          client_version: {
            last_platform: 'android',
            native_platform: 'android',
            native_version: '0.28.1',
            native_build: 7,
            native_latest: false,
            target_native_version: '0.28.2',
            target_native_build: 8,
            ota_version: '0.28.7',
            ota_latest: false,
            target_ota_version: '0.28.9',
            web_version: null,
            updated_at: '2026-12-09T01:20:00+00:00',
          },
        },
        {
          ...usersPayload.items[0],
          user_id: 'u-web-old',
          openid: 'sms:181****3333',
          phone: '18100003333',
          register_platform: 'web',
          study_platforms: ['web'],
          client_version: {
            last_platform: 'web',
            native_platform: null,
            native_version: null,
            native_build: null,
            native_latest: null,
            ota_version: null,
            ota_latest: null,
            target_ota_version: '0.28.9',
            web_version: '0.28.8',
            updated_at: '2026-12-09T01:10:00+00:00',
          },
        },
        {
          ...usersPayload.items[1],
          user_id: 'u-unreported',
          openid: 'sms:181****4444',
          phone: '18100004444',
          register_platform: null,
          study_platforms: [],
          client_version: null,
        },
      ],
    },
  }))

  await page.goto('/admin')
  await page.getByRole('tab', { name: '用户管理' }).click()
  await expect(page.locator('.admin-users__table thead')).toContainText('端来源与版本')

  const rows = page.locator('.admin-users__table tbody tr')
  await expect(rows).toHaveCount(4)

  await expect(rows.nth(0)).toContainText('0.28.2 (8)')
  await expect(rows.nth(0)).toContainText('v0.28.9')
  await expect(rows.nth(0).locator('.admin-version-pill.is-latest')).toHaveCount(2)

  await expect(rows.nth(1)).toContainText('0.28.1 (7)')
  await expect(rows.nth(1)).toContainText('v0.28.7')
  await expect(rows.nth(1).locator('.admin-version-pill.is-outdated')).toHaveCount(2)

  await expect(rows.nth(2)).toContainText('网页')
  await expect(rows.nth(2)).toContainText('v0.28.8')
  await expect(rows.nth(2)).toContainText('旧版')

  await expect(rows.nth(3)).toContainText('待上报')

  // Quick filters: 底座待更新 & OTA 待更新
  const filters = page.locator('.admin-users__filters')
  await filters.getByRole('button', { name: '底座待更新' }).click()
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('18100002222')

  await filters.getByRole('button', { name: 'OTA 待更新' }).click()
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('18100002222')

  await filters.getByRole('button', { name: '全部' }).click()
  await expect(rows).toHaveCount(4)

  // Search by version string
  await page.getByLabel('搜索用户').fill('0.28.1')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('18100002222')
  await page.getByLabel('清空用户搜索').click()

  // Detail modal KPIs show exact native/OTA status
  await rows.nth(1).getByRole('button', { name: /详情/ }).click()
  const detailDialog = page.getByRole('dialog', { name: '用户详情' })
  await expect(detailDialog).toContainText('客户端底座')
  await expect(detailDialog).toContainText('Android 0.28.1 (7)（待更新）')
  await expect(detailDialog).toContainText('OTA 热更新')
  await expect(detailDialog).toContainText('v0.28.7（待更新至 v0.28.9）')
  await expect(detailDialog).toContainText('版本上报时间')
  await detailDialog.getByRole('button', { name: '关闭用户详情' }).click()

  await page.setViewportSize({ width: 375, height: 812 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
})

test('admin funnel tab renders conversion steps, dropoffs, daily table and user journey without 375px overflow', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  await page.route('**/api/v1/admin/users', (route) => route.fulfill({ json: usersPayload }))
  await page.route('**/api/v1/admin/users/*/learning-journey', (route) => route.fulfill({
    json: {
      user_id: 'sms:18162628678',
      registered_at: '2026-12-08T01:00:00Z',
      onboarding_completed_at: '2026-12-08T01:05:00Z',
      difficulty: 'intermediate',
      first_lesson_at: '2026-12-08T02:00:00Z',
      lessons_completed: 1,
      checkins: 1,
      last_active_at: '2026-12-09T03:00:00Z',
      last_stop: {
        business_date: '2026-12-09',
        learn_type: 'phrase',
        phase: 'quiz',
        item_index: 3,
        item_total: 20,
        at: '2026-12-09T03:00:00Z',
      },
      problems: [
        {
          error_code: 'browser.audio.playback_failed',
          stage: 'ios_sfx_decode',
          reason: '浏览器音频播放失败',
          count: 2,
          last_at: '2026-12-09T02:58:00Z',
        },
      ],
      timeline: [
        {
          at: '2026-12-09T03:00:00Z',
          kind: 'funnel',
          event: 'lesson_exited',
          fields: { learn_type: 'phrase', phase: 'quiz', item_index: 3, item_total: 20 },
        },
      ],
    },
  }))
  await page.route('**/api/v1/admin/funnel/summary*', (route) => route.fulfill({
    json: {
      days: Number(new URL(route.request().url()).searchParams.get('days') || '7'),
      tracking_since: '2026-12-09',
      cohort_steps: [
        { key: 'registered', label: '注册', count: 10 },
        { key: 'onboarded', label: '完成引导', count: 8 },
        { key: 'home_viewed', label: '进入首页', count: 7 },
        { key: 'lesson_started', label: '开始短语课', count: 5 },
        { key: 'entered_quiz', label: '进入测验', count: 4 },
        { key: 'entered_recall', label: '进入回忆', count: 3 },
        { key: 'lesson_completed', label: '完成短语课', count: 3 },
        { key: 'checked_in', label: '获得打卡', count: 3 },
        { key: 'd1_retained', label: '次日回访', count: 1 },
      ],
      activity_steps: [
        { key: 'home_viewed', label: '进入首页', count: 15 },
        { key: 'lesson_started', label: '开始短语课', count: 9 },
        { key: 'entered_quiz', label: '进入测验', count: 7 },
        { key: 'entered_recall', label: '进入回忆', count: 5 },
        { key: 'lesson_completed', label: '完成短语课', count: 5 },
        { key: 'checked_in', label: '获得打卡', count: 5 },
        { key: 'd1_retained', label: '次日回访', count: 2 },
      ],
      dropoffs: [
        { learn_type: 'phrase', phase: 'quiz', position: '重试', users: 2 },
      ],
      daily: [
        { date: '2026-12-09', home_viewed: 15, lesson_started: 9, lesson_completed: 5, checkins: 5 },
      ],
    },
  }))

  await page.goto('/admin')
  await page.getByRole('tab', { name: '学习漏斗' }).click()
  await expect(page.locator('#admin-funnel-title')).toHaveText('学习漏斗')
  await expect(page.locator('.admin-funnel')).toContainText('埋点自 2026-12-09 起采集')
  await expect(page.locator('.admin-funnel')).toContainText('新注册用户漏斗')
  await expect(page.locator('.admin-funnel')).toContainText('重试')

  await page.setViewportSize({ width: 375, height: 812 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)

  await page.getByRole('tab', { name: '用户管理' }).click()
  await page.locator('.admin-users__table tbody tr').first().getByRole('button', { name: /详情/ }).click()
  const detailDialog = page.getByRole('dialog', { name: '用户详情' })
  await expect(detailDialog).toContainText('学习轨迹')
  await expect(detailDialog).toContainText('停在：12-09 短语课 · 测验 4/20')
  await expect(detailDialog).toContainText('iOS 用户听不到答对/答错音效')
})
