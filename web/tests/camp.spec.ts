import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, expect, type Page } from '@playwright/test'
import { mockApp } from './fixtures'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SCREENSHOT_DIR = path.resolve(__dirname, '../../design/travel-camp-demo/screenshots')

function buildMockDay0() {
  return {
    day: 0,
    title: '开营',
    icon: '🎒',
    subtitle: '目标卡 · 5 分钟基线测评 · 6 句救命句',
    can_do: '设定旅行目标，测出当前起点，并熟记 6 句万能救命表达。',
    destinations: [
      { key: 'London', label_zh: '伦敦' },
      { key: 'Tokyo', label_zh: '东京' },
      { key: 'undecided', label_zh: '还没确定' },
    ],
    depart_windows: [
      { key: '1m', label_zh: '1 个月内' },
      { key: '3m', label_zh: '3 个月内' },
    ],
    lifesavers: [
      { id: 'ls1', en: "Sorry, I don't understand. Could you say that again?", zh: '不好意思，我没听懂，能再说一遍吗？', when_zh: '没听懂时' },
      { id: 'ls2', en: 'Could you speak more slowly, please?', zh: '能说慢一点吗？', when_zh: '语速太快时' },
    ],
    baseline_speaking: [
      { id: 'bs1', scene_zh: '机场值机', zh_prompt: '我想办理去伦敦的航班值机。', intent: '值机', reference: ["I'd like to check in for the flight to London."] },
    ],
    baseline_listening: [
      { id: 'bl1', audio_en: 'Your flight is delayed by two hours.', question_zh: '航班怎么了？', options_zh: ['延误两小时', '准点起飞', '取消了'], answer: 0, explain_zh: 'delayed by two hours' },
    ],
  }
}

function buildMockDay1() {
  return {
    day: 1,
    title: '机场：值机、安检、登机',
    icon: '✈️',
    subtitle: '值机 · 选座 · 托运 · 延误广播',
    can_do: '能独立办完值机、选座、托运行李，听懂延误与登机口变更广播的关键信息。',
    review_items: [
      { id: 'ls1', en: "Sorry, I don't understand. Could you say that again?", zh: '不好意思，我没听懂，能再说一遍吗？', hint_zh: '没听懂时' },
    ],
    expressions: [
      {
        id: 'd1e4',
        en: 'Could I have a [[window]] seat, please?',
        zh: '能给我一个[[靠窗]]座位吗？',
        function_zh: '值机选座时',
        slot: { token: 'window', options: ['window', 'aisle', 'front-row'], options_zh: ['靠窗', '靠过道', '前排'] },
        example: 'Could I have a window seat, please?',
        tip_zh: 'aisle 的 s 不发音，读作 /aɪl/。',
        replies: [
          { en: 'Window or aisle?', zh: '靠窗还是靠过道？' },
          { en: "Sure, I've put you in 24A.", zh: '好的，给您安排了 24A。' },
        ],
      },
    ],
    listening: [
      {
        id: 'd1l3',
        audio_en: 'Your flight is delayed by two hours. Boarding starts at eight forty.',
        question_zh: '现在几点开始登机？',
        options_zh: ['6:40', '8:40', '8:14'],
        answer: 1,
        explain_zh: 'eight forty = 8:40。',
      },
    ],
    speaking: [
      {
        id: 'd1s4',
        kind: 'variant',
        zh_prompt: '你想坐得方便走动，跟值机员要一个靠过道的座位。',
        intent: '请求靠过道座位',
        reference: ['Could I have an aisle seat, please?'],
        hints: ['关键词：aisle seat', '句首：Could I have an…', '参考：Could I have an aisle seat, please?'],
      },
    ],
    roleplay: {
      ai_role: '机场值机柜台工作人员',
      user_role: '前往伦敦的旅客',
      setting: '伦敦航班值机柜台',
      opening_line: 'Good morning! Where are you flying today?',
      tasks: [
        { id: 't1', label_zh: '完成值机并选靠窗座位' },
        { id: 't2', label_zh: '突发：问清延误后新登机时间' },
      ],
      complication: { after_user_turn: 1, instruction_en: 'Delay', label_zh: '航班延误 2 小时' },
      lifesaver_hint: '听不清时可用 Could you say that again?',
    },
    checkin_task: {
      prompt_zh: '用 30 秒模拟值机并确认登机口。',
      suggested: ['check in', 'window seat', 'gate'],
    },
  }
}

async function setupCampMocks(
  page: Page,
  opts: { visible?: boolean; enrolled?: boolean; activeDay1?: boolean; roleplayFailFirst?: boolean } = {},
) {
  const funnelEvents: Array<{ event: string; metadata?: Record<string, unknown> }> = []
  let enrolled = Boolean(opts.enrolled || opts.activeDay1)
  let status: 'onboarding' | 'active' | 'finished' = opts.activeDay1 ? 'active' : 'onboarding'
  let destination = 'London'
  let departWindow = '1m'
  let roleplayFailOnce = Boolean(opts.roleplayFailFirst)
  let day1Done = false
  const day1StepsDone = new Set<string>()

  await page.route('**/api/v1/learn/funnel-events', async (route) => {
    const body = route.request().postDataJSON() as { events?: Array<{ event: string; metadata?: Record<string, unknown> }> }
    if (Array.isArray(body?.events)) funnelEvents.push(...body.events)
    await route.fulfill({ status: 202, json: { accepted: body?.events?.length ?? 0 } })
  })

  await page.route('**/api/v1/camp/**', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const pathName = url.pathname.replace('/api/v1/camp', '')
    const json = (data: unknown, st = 200) => route.fulfill({ status: st, json: data })

    const makeEnrollment = () => {
      if (!enrolled) return null
      return {
        status,
        channel: 'free',
        destination,
        depart_window: departWindow,
        level: 'basic',
        current_day: status === 'onboarding' ? 0 : 1,
        completed_days: day1Done ? 1 : 0,
        start_date: '2026-12-17',
        expires_on: '2026-12-23',
        days_left: 7,
        today_done: day1Done,
        today_steps_done: [...day1StepsDone],
        makeup_used: false,
        makeup_available: false,
        unlock_all: false,
        baseline: status === 'active' ? { speak_avg: 82, listen_pct: 100, score: 89, scenes_ready: 1, scenes_total: 7 } : null,
        final: null,
        finished_at: null,
      }
    }

    if (pathName === '/me') {
      if (!opts.visible) return json({ visible: false, camps: [] })
      return json({
        visible: true,
        camps: [{
          slug: 'travel',
          title: '出国旅行 7 天打卡营',
          subtitle: '7 天搞定 7 个关键场景',
          price_cents: 0,
          original_price_cents: 990,
          enrollment: makeEnrollment(),
        }],
      })
    }
    if (!opts.visible) return json({ detail: 'not found' }, 404)

    if (pathName === '/travel') {
      return json({
        slug: 'travel',
        title: '出国旅行 7 天打卡营',
        subtitle: '7 天，每天约 15 分钟，独立搞定出国旅行的 7 个关键场景',
        content_version: 'travel-v1',
        price_cents: 0,
        original_price_cents: 990,
        window_days: 7,
        makeup_extend_days: 3,
        syllabus: [
          { day: 0, title: '开营', icon: '🎒', subtitle: '目标卡 · 基线测评', can_do: '' },
          { day: 1, title: '机场：值机、安检、登机', icon: '✈️', subtitle: '值机 · 选座', can_do: '' },
        ],
        steps_overview: [
          { key: 'review', title: '复习昨日', minutes: 2, desc: '' },
          { key: 'learn', title: '学新表达', minutes: 5, desc: '' },
          { key: 'listen', title: '听力辨认', minutes: 3, desc: '' },
          { key: 'speak', title: '开口翻译', minutes: 3, desc: '' },
          { key: 'roleplay', title: 'AI 角色扮演', minutes: 3, desc: '' },
          { key: 'checkin', title: '打卡输出', minutes: 1, desc: '' },
        ],
        rules_zh: ['7 天内完成 7 课即可结营'],
        fit_zh: ['1–6 个月内有出国计划'],
        not_fit_zh: ['零基础'],
        enrollment: makeEnrollment(),
      })
    }
    if (pathName === '/travel/enroll') {
      enrolled = true
      status = 'onboarding'
      return json({ enrollment: makeEnrollment() })
    }
    if (pathName === '/travel/onboarding') {
      const body = req.postDataJSON() as { destination?: string; depart_window?: string } | null
      if (body?.destination) destination = body.destination
      if (body?.depart_window) departWindow = body.depart_window
      return json({ enrollment: makeEnrollment() })
    }
    if (pathName === '/travel/home') {
      return json({
        enrollment: makeEnrollment(),
        destinations: [
          { key: 'London', label_zh: '伦敦' },
          { key: 'Tokyo', label_zh: '东京' },
          { key: 'undecided', label_zh: '还没确定' },
        ],
        depart_windows: [
          { key: '1m', label_zh: '1 个月内' },
          { key: '3m', label_zh: '3 个月内' },
        ],
        days: [
          { day: 0, title: '开营', icon: '🎒', subtitle: '目标卡 · 基线测评', can_do: '', state: 'done', steps_done: ['goal'], total_steps: 4, score: 89, completed_at: '2026-12-17T00:00:00Z' },
          { day: 1, title: '机场：值机、安检、登机', icon: '✈️', subtitle: '值机 · 选座 · 托运', can_do: '', state: day1Done ? 'done' : 'today', steps_done: [...day1StepsDone], total_steps: 6, score: day1Done ? 90 : null, completed_at: day1Done ? '2026-12-17T01:00:00Z' : null },
          { day: 2, title: '入境与市内交通', icon: '🛂', subtitle: '入境问答 · 买票', can_do: '', state: 'locked', steps_done: [], total_steps: 6, score: null, completed_at: null },
        ],
        expires_on: '2026-12-23',
        days_left: 7,
        makeup_available: false,
        rules_zh: ['7 天内完成 7 课即可结营'],
      })
    }
    if (pathName === '/travel/days/0') {
      return json({
        enrollment: makeEnrollment(),
        content: buildMockDay0(),
        progress: { day: 0, steps: {}, steps_done: [], completed_at: null, score: null, attempts: {} },
        retake_allowed: false,
      })
    }
    if (pathName === '/travel/days/1') {
      return json({
        enrollment: makeEnrollment(),
        content: buildMockDay1(),
        progress: { day: 1, steps: {}, steps_done: [...day1StepsDone], completed_at: null, score: null, attempts: {} },
        retake_allowed: false,
      })
    }
    if (pathName.startsWith('/travel/days/1/steps/')) {
      const step = pathName.split('/').pop()!
      day1StepsDone.add(step)
      return json({ day: 1, step, steps_done: [...day1StepsDone] })
    }
    if (pathName === '/travel/speak') {
      const formStr = req.postData() ?? ''
      const isCheckin = formStr.includes('name="step"\r\n\r\ncheckin') || formStr.includes('checkin')
      if (isCheckin) {
        return json({
          attempt_id: 2,
          day: 1,
          step: 'checkin',
          item_id: 'checkin',
          score: 88,
          hint_level: 0,
          skipped: false,
          transcript: "I'd like to check in and have a window seat at gate 12.",
          input_mode: 'text',
          feedback: {
            score: 88,
            corrected_expression: "I'd like to check in and have a window seat, please.",
            model_expression: "Good morning, I'd like to check in for my flight to London. Could I have a window seat, please?",
            comment_zh: '核心信息完整，语气很礼貌。',
            highlights_zh: ['关键词完整', '礼貌自然'],
            matched_keywords: ['check in', 'window seat', 'gate'],
            suggested_count: 3,
          },
        })
      }
      return json({
        attempt_id: 1,
        day: 1,
        step: 'speak',
        item_id: 'd1s4',
        score: 85,
        hint_level: 1,
        skipped: false,
        transcript: 'Could I have an aisle seat, please?',
        input_mode: 'text',
        feedback: {
          score: 85,
          verdict: 'good',
          dimension_scores: { semantic_accuracy: 28, grammar: 22, expression_flow: 18, naturalness: 13, context_fit: 9 },
          corrected_translation: 'Could I have an aisle seat, please?',
          most_natural_version: 'Could I have an aisle seat, please?',
          alternative_versions: [],
          diagnoses: [],
          overall_comment_zh: '表达非常清楚礼貌！',
          retry_focus: '',
        },
      })
    }
    if (pathName === '/travel/roleplay/start') {
      return json({
        session_id: 'rp-1',
        day: 1,
        opening: 'Good morning! Where are you flying today?',
        tasks: [
          { id: 't1', label_zh: '完成值机并选靠窗座位' },
          { id: 't2', label_zh: '突发：问清延误后新登机时间' },
        ],
        lifesaver_hint: '听不清时可用 Could you say that again?',
        max_user_turns: 12,
      })
    }
    if (pathName === '/travel/roleplay/rp-1/turn') {
      if (roleplayFailOnce) {
        roleplayFailOnce = false
        return json({ detail: { code: 'roleplay_ai_failed', message: 'AI 暂时没有回应，请重试' } }, 502)
      }
      return json({
        reply: 'Sure! Your flight is delayed to 8:40 at Gate 12.',
        transcript: "I'd like to check in for London and have a window seat.",
        input_mode: 'text',
        tasks: { t1: true, t2: true },
        complication_fired: true,
        complication_label: '航班延误 2 小时',
        lifesaver_used: false,
        user_turns: 1,
        ended: true,
      })
    }
    if (pathName === '/travel/roleplay/rp-1/finish') {
      day1StepsDone.add('roleplay')
      return json({
        session_id: 'rp-1',
        passed: true,
        tasks: { t1: true, t2: true },
        score: 90,
        corrections: [{ said: 'Window', better: 'Could I have a window seat, please?', why_zh: '用完整句更自然' }],
        rescue_zh: '突发延误应对得很及时',
      })
    }
    if (pathName === '/travel/days/1/checkin') {
      day1Done = true
      day1StepsDone.add('checkin')
      const checkinFeedback = {
        score: 88,
        corrected_expression: "I'd like to check in and have a window seat, please.",
        model_expression: "Good morning, I'd like to check in for my flight to London. Could I have a window seat, please?",
        comment_zh: '核心信息完整，语气很礼貌。',
        highlights_zh: ['关键词完整', '礼貌自然'],
      }
      return json({
        completed: true,
        finished: false,
        reward_seconds: 0,
        score: 90,
        checkin_feedback: checkinFeedback,
        checkin_transcript: "I'd like to check in and have a window seat at gate 12.",
        day_summary: {
          day: 1,
          title: '机场：值机、安检、登机',
          subtitle: '值机 · 选座 · 托运 · 延误广播',
          can_do: '能独立办完值机、选座、托运行李，听懂延误与登机口变更广播的关键信息。',
          expressions_count: 1,
          core_expressions: [
            { id: 'd1e4', en: 'Could I have a window seat, please?', zh: '能给我一个靠窗座位吗？' },
          ],
          step_scores: { review: 90, listen: 100, speak: 85, roleplay: 90, checkin: 88 },
          completed_days: 1,
          total_days: 7,
        },
        enrollment: makeEnrollment(),
      })
    }
    return json({ detail: `Unhandled camp path: ${pathName}` }, 404)
  })

  return { funnelEvents }
}

test('1. invisible user sees no camp entry on Home and no tab in Practice', async ({ page }) => {
  await mockApp(page)
  await setupCampMocks(page, { visible: false })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await expect(page.locator('.push-card')).toBeVisible()
  await expect(page.locator('.camp-entry')).toHaveCount(0)

  await page.goto('/practice/review')
  await expect(page.locator('.practice-tabs')).toBeVisible()
  await expect(page.locator('.practice-tabs')).not.toContainText('训练营')
})

test('2 & 6. allowlisted user sees launch promo modal, pinned-to-top ad, enrolls into Day0, and emits funnel events', async ({ page }) => {
  await mockApp(page)
  const { funnelEvents } = await setupCampMocks(page, { visible: true, enrolled: false })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')

  // Launch modal automatically pushes active camp on arrival without pricing text
  const promoModal = page.locator('.camp-promo-modal')
  await expect(promoModal).toBeVisible()
  await expect(promoModal).toContainText('出国旅行 7 天打卡营')
  await expect(promoModal).toContainText('免费开放参与')
  await expect(promoModal).not.toContainText('¥')
  await expect(promoModal).not.toContainText('原价')
  await expect(promoModal.getByRole('button', { name: /立即免费参与/ })).toBeVisible()

  // Dismissing popup leaves pinned card visible at the very top of Home (above WeeklyCheckIn & push-card)
  await promoModal.getByRole('button', { name: '稍后再看' }).click()
  await expect(promoModal).toHaveCount(0)

  const entry = page.locator('.camp-entry--ad')
  await expect(entry).toBeVisible()
  await expect(entry).toContainText('免费开放参与')
  await expect(entry).not.toContainText('¥')
  await expect(entry).not.toContainText('原价')

  const [entryBox, weeklyBox, pushBox] = await Promise.all([
    entry.boundingBox(),
    page.locator('.home-weekly').boundingBox(),
    page.locator('.push-card').boundingBox(),
  ])
  expect(entryBox).not.toBeNull()
  expect(weeklyBox).not.toBeNull()
  expect(pushBox).not.toBeNull()
  expect(entryBox!.y).toBeLessThan(weeklyBox!.y)
  expect(entryBox!.y).toBeLessThan(pushBox!.y)

  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await expect.poll(() => funnelEvents.map((e) => e.event)).toEqual(
    expect.arrayContaining(['camp_ad_viewed', 'camp_ad_dismissed']),
  )

  // Reloading same day does not repeat popup, while pinned card stays at top
  await page.reload()
  await expect(page.locator('.camp-entry--ad')).toBeVisible()
  await expect(page.locator('.camp-promo-modal')).toHaveCount(0)
  await entry.screenshot({ path: path.join(SCREENSHOT_DIR, '01-home-ad-390.png') })

  await entry.getByRole('button', { name: /免费参与/ }).click()
  await expect(page).toHaveURL(/\/camp\/travel/)
  await expect(page.getByText('7 天旅程课纲')).toBeVisible()
  await expect(page.locator('.camp-sticky-foot')).not.toContainText('¥')
  await expect(page.locator('.camp-sticky-foot')).not.toContainText('原价')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02-landing-390.png') })

  await page.getByRole('button', { name: /立即免费参与/ }).click()
  await expect(page).toHaveURL(/\/camp\/travel\/start/)
  await expect(page.getByText('你要去哪里？')).toBeVisible()
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03-onboarding-390.png') })

  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await expect.poll(() => funnelEvents.map((e) => e.event)).toEqual(
    expect.arrayContaining(['camp_ad_viewed', 'camp_ad_dismissed', 'camp_ad_clicked', 'camp_landing_viewed', 'camp_enroll_clicked']),
  )
})

test('3 & 4. active user sees Day1 entry and completes Day1 6-step flow including slot, hint ladder, 502 retry and checkin', async ({ page }) => {
  const ttsRequests: string[] = []
  page.on('request', (req) => {
    if (req.url().includes('/api/v1/tts')) {
      ttsRequests.push(decodeURIComponent(req.url()))
    }
  })
  await mockApp(page)
  await setupCampMocks(page, { visible: true, activeDay1: true, roleplayFailFirst: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')

  await expect(page.locator('.camp-entry')).toContainText('DAY 1/7')
  await page.goto('/camp/travel/home')
  await expect(page.getByText('旅程路线')).toBeVisible()
  await expect(page.getByText('营期剩余 7 天')).toBeVisible()
  await expect(page.getByText('7 天内完成即可结营')).toBeVisible()
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, '04-camp-home-390.png') })

  await page.goto('/camp/travel/day/1')

  // Step 1: Review
  await page.getByRole('button', { name: '想好了，翻看答案' }).click()
  await page.getByRole('button', { name: '记得' }).click()

  // Step 2: Expressions + slot switch syncs both EN and ZH
  await expect(page.locator('.camp-slot')).toHaveText('window')
  await expect(page.locator('.camp-slot-zh')).toHaveText('靠窗')
  await page.getByRole('button', { name: 'aisle', exact: true }).click()
  await expect(page.locator('.camp-slot')).toHaveText('aisle')
  await expect(page.locator('.camp-slot-zh')).toHaveText('靠过道')
  await expect(page.getByText('能给我一个靠过道座位吗？')).toBeVisible()
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05-day1-expression-390.png') })
  await page.getByRole('button', { name: /学完了，去听力辨认/ }).click()

  // Step 3: Listening
  await page.getByRole('button', { name: '8:40', exact: true }).click()
  await page.getByRole('button', { name: /继续下一步/ }).click()

  // Step 4: Speaking with hint ladder + text mode
  await page.getByRole('button', { name: /卡住了？看提示/ }).click()
  await expect(page.getByText('关键词：aisle seat')).toBeVisible()
  await page.getByRole('button', { name: /切换打字模式/ }).click()
  await page.getByLabel('输入英文表达').fill('Could I have an aisle seat, please?')
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, '06-day1-speak-390.png') })
  await page.getByRole('button', { name: '提交打分' }).click()
  await expect(page.getByText('85')).toBeVisible()
  await page.getByRole('button', { name: /完成口语练习/ }).click()

  // Step 5: Roleplay optimistic user bubble, 502 retry without duplicate, and AI TTS
  await page.getByRole('button', { name: /切换打字/ }).click()
  const roleplayInput = page.getByLabel('角色扮演回复输入')
  await roleplayInput.fill("I'd like to check in for London and have a window seat.")
  await roleplayInput.press('Enter')
  await expect(roleplayInput).toHaveValue('')
  await expect(page.locator('.camp-bubble--me')).toHaveCount(1)
  await expect(page.locator('.camp-bubble--me')).toContainText("I'd like to check in for London and have a window seat.")
  await expect(page.getByText('AI 暂时没有回应，请重试')).toBeVisible()
  await page.getByRole('button', { name: /重试这一轮/ }).click()
  await expect(page.getByText(/对话通关/)).toBeVisible()
  await expect(page.locator('.camp-bubble--me')).toHaveCount(1)
  await expect(page.locator('.camp-bubble--ai')).toHaveCount(2)
  await expect(page.locator('.camp-bubble--ai').last()).toContainText('Gate 12')
  expect(ttsRequests.some((u) => u.includes('Your flight is delayed to 8:40 at Gate 12'))).toBe(true)
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, '07-day1-roleplay-390.png') })
  await page.getByRole('button', { name: /继续下一步/ }).click()

  // Step 6: Checkin AI evaluation -> confirmation -> celebration effects & daily summary
  await page.getByRole('button', { name: /切换打字打卡/ }).click()
  await page.getByLabel('打卡输出文本').fill("I'd like to check in and have a window seat at gate 12.")
  await page.getByRole('button', { name: /提交并由 AI 评分/ }).click()
  await expect(page.getByText('AI 打卡评分')).toBeVisible()
  await expect(page.getByText('88 分')).toBeVisible()
  await expect(page.getByText(/更地道示范表述/)).toBeVisible()
  await page.getByRole('button', { name: /生成今日打卡结果/ }).click()
  await expect(page.locator('.confetti')).toBeVisible()
  await expect(page.getByText('🎉 Day 1 打卡成功')).toBeVisible()
  await expect(page.getByText('📋 今日内容总结')).toBeVisible()
  await expect(page.getByText('Could I have a window seat, please?', { exact: true })).toBeVisible()
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, '08-day1-checkin-390.png') })
})

function buildCampAdminAnalyticsMock(total = 2) {
  return {
    days: 14,
    total,
    new_count: 0,
    today_count: 0,
    last_seen_at: '2026-12-17T00:00:00+00:00',
    dashboard: {
      as_of_date: '2026-12-17',
      checkin_date: '2026-12-17',
      total_users: total,
      new_today: 0,
      new_yesterday: 0,
      new_7d: total,
      new_30d: total,
      checked_in_today: 0,
      checked_in_yesterday: 0,
      checked_in_7d_users: 0,
      total_checkin_users: 0,
      active_today: 0,
      active_yesterday: 0,
      active_7d: 0,
      streak_2_plus_users: 0,
      streak_3_plus_users: 0,
      streak_7_plus_users: 0,
      max_active_streak: 0,
      register_platform_counts: { ios: 0, android: 0, web: 0, unknown: total },
      study_platform_counts: { ios: 0, android: 0, web: 0 },
      total_conversation_seconds: 0,
      conversation_users: 0,
      reminder_enabled_users: 0,
      app_version: '0.29.9',
      latest_ota_version: '0.29.9',
      latest_ios_native: '0.29.9 (9)',
      latest_android_native: '0.29.9 (9)',
      outdated_native_users: 0,
      outdated_ota_users: 0,
      daily_trend: [],
    },
    survey_summary: {
      total_users: total,
      completed_count: 0,
      skipped_count: 0,
      pending_count: total,
      difficulty_counts: { beginner: 0, intermediate: 0, advanced: 0 },
      scenario_counts: { daily: 0, work: 0, drama: 0, study: 0, habit: 0 },
    },
    retention_cohorts: [],
    activity_breakdown: { active_today: 0, active_7d_only: 0, dormant: total },
    streak_breakdown: { zero: total, one: 0, two_to_six: 0, seven_plus: 0 },
    version_health: { latest: 0, outdated_native: 0, outdated_ota: 0, pending_report: total },
    quota_buckets: { uninitialized: 0, zero: 0, low: 0, mid: total, high: 0 },
  }
}

test('5. Admin camp panel renders inside user management with search, progress drawer and settings', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'workspace-test'))
  const studentQueries: string[] = []
  const allStudents = [
    {
      openid: 'sms:13800008678',
      openid_masked: 'sms:138****8678',
      nickname: '旅行测试8678',
      account_label: '138****8678',
      account_type: 'sms',
      phone: '13800008678',
      channel: 'free',
      enrolled_at: '2026-12-17T01:00:00Z',
      destination: 'Tokyo',
      destination_zh: '东京',
      level: 'basic',
      status: 'active',
      completed_days: 1,
      day0_completed: true,
      current_day: 2,
      current_day_steps_done: 2,
      current_day_steps_total: 6,
      days_summary: [
        { day: 0, status: 'completed', steps_done: 4, steps_total: 4, score: 78 },
        { day: 1, status: 'completed', steps_done: 6, steps_total: 6, score: 88 },
        { day: 2, status: 'in_progress', steps_done: 2, steps_total: 6, score: null },
        { day: 3, status: 'not_started', steps_done: 0, steps_total: 6, score: null },
        { day: 4, status: 'not_started', steps_done: 0, steps_total: 6, score: null },
        { day: 5, status: 'not_started', steps_done: 0, steps_total: 6, score: null },
        { day: 6, status: 'not_started', steps_done: 0, steps_total: 6, score: null },
        { day: 7, status: 'not_started', steps_done: 0, steps_total: 3, score: null },
      ],
      unlock_all: false,
      expires_on: '2026-12-26',
      last_active_at: '2026-12-17T02:00:00Z',
      baseline_score: 78,
      final_score: null,
      final_level: null,
    },
    {
      openid: 'email:alice@example.com',
      openid_masked: 'email:alice@example.com',
      nickname: '安家学员Alice',
      account_label: 'al***@example.com',
      account_type: 'email',
      email: 'alice@example.com',
      channel: 'redeem',
      enrolled_at: '2026-12-17T01:30:00Z',
      destination: 'Sydney',
      destination_zh: '悉尼',
      level: 'advanced',
      status: 'onboarding',
      completed_days: 0,
      day0_completed: false,
      current_day: 0,
      current_day_steps_done: 1,
      current_day_steps_total: 4,
      days_summary: [
        { day: 0, status: 'in_progress', steps_done: 1, steps_total: 4, score: null },
      ],
      unlock_all: false,
      expires_on: '2026-12-27',
      last_active_at: '2026-12-17T02:10:00Z',
      baseline_score: null,
      final_score: null,
      final_level: null,
    },
  ]
  await page.route('**/api/v1/admin/**', async (route) => {
    const url = new URL(route.request().url())
    const p = url.pathname
    const json = (data: unknown) => route.fulfill({ json: data })
    if (p.endsWith('/ai/config')) return json({ provider: 'deepseek', api_key: '***' })
    if (p.endsWith('/feedback/summary') || p.endsWith('/feedback/unread-summary')) return json({ pending_count: 0, unread_admin_count: 0 })
    if (p.endsWith('/users/new-summary')) return json({ new_count: 0 })
    if (p.endsWith('/users/analytics')) return json(buildCampAdminAnalyticsMock(2))
    if (p.endsWith('/camp/overview')) {
      return json({
        funnel: [
          { key: 'camp_ad_viewed', label: '广告曝光', count: 5 },
          { key: 'enrolled', label: '报名成功', count: 2 },
        ],
        by_channel: { free: 1, redeem: 1, admin: 0 },
        daily: [{ date: '2026-12-17', enrolls: 2, checkins: 1 }],
        codes: { total: 10, used: 1 },
        totals: { enrolled: 2, finished: 0, passed: 0, orders: 2 },
      })
    }
    if (p.endsWith('/camp/students')) {
      const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
      studentQueries.push(q)
      const items = q
        ? allStudents.filter((s) => `${s.nickname} ${s.openid} ${s.account_label} ${s.phone ?? ''} ${s.email ?? ''} ${s.destination_zh}`.toLowerCase().includes(q))
        : allStudents
      return json({ total: items.length, all_total: allStudents.length, page: 1, size: 20, pages: 1, items })
    }
    if (p.includes('/camp/students/')) {
      return json({
        user: { openid: 'sms:13800008678', openid_masked: 'sms:138****8678', nickname: '旅行测试8678', account_label: '138****8678', account_type: 'sms', phone: '13800008678' },
        summary: {
          completed_days: 1,
          day0_completed: true,
          current_day: 2,
          total_steps_done: 12,
          total_steps: 43,
          total_attempts: 1,
          total_roleplays: 1,
          avg_day_score: 88,
          days_left: 9,
        },
        enrollment: { id: 1, status: 'active', channel: 'free', destination: 'Tokyo', destination_zh: '东京', depart_window: '1m', level: 'basic', start_date: '2026-12-17', expires_on: '2026-12-26', makeup_used: false, unlock_all: false, baseline: { score: 78 }, final: null, finished_at: null, last_active_at: null, created_at: null },
        days: [{
          day: 1,
          title: '机场',
          steps: { review: { done_at: '2026-12-17T01:05:00Z' }, learn: { done_at: '2026-12-17T01:10:00Z' } },
          steps_detail: [
            { key: 'review', label: '复习巩固', done: true, done_at: '2026-12-17T01:05:00Z', score: null },
            { key: 'learn', label: '核心表达', done: true, done_at: '2026-12-17T01:10:00Z', score: null },
            { key: 'listen', label: '听力辨认', done: false, done_at: null, score: null },
          ],
          steps_done: 2,
          steps_total: 3,
          status: 'in_progress',
          unlocked: true,
          attempt_count: 1,
          roleplay_count: 1,
          started_at: '2026-12-17T01:00:00Z',
          completed_at: null,
          score: 88,
        }],
        attempts: [{
          id: 1,
          day: 1,
          step: 'speak',
          step_label: '情景口语',
          item_id: 'd1s1',
          prompt_zh: '告诉工作人员你想办理去东京的航班值机。',
          correct: true,
          score: 88,
          hint_level: 0,
          skipped: false,
          transcript: "I'd like to check in for the flight to Tokyo.",
          input_mode: 'text',
          created_at: '2026-12-17T01:15:00Z',
        }],
        roleplays: [{
          id: 'rp-1',
          day: 1,
          status: 'completed',
          turns: [{ role: 'ai', text: 'Passport please.', at: '2026-12-17T01:18:00Z' }],
          tasks: { '递上护照': true, '选靠窗座': false },
          complication_fired: false,
          lifesaver_used: false,
          user_turns: 2,
          passed: true,
          result: { score: 90, corrections: [] },
          created_at: '2026-12-17T01:18:00Z',
          ended_at: '2026-12-17T01:20:00Z',
        }],
        funnel_timeline: [{ event: 'camp_ad_viewed', at: '2026-12-17T01:00:00Z', metadata: { day: 1, source: 'home' } }],
      })
    }
    if (p.endsWith('/camp/settings')) {
      return json({
        enabled: true,
        public: false,
        allowlist: '8678',
        slug: 'travel',
        title: '出国旅行 7 天打卡营',
        price_cents: 0,
        original_price_cents: 990,
        content_version: 'travel-v1',
      })
    }
    return json({})
  })

  await page.setViewportSize({ width: 1280, height: 844 })
  await page.goto('/admin')
  await page.getByRole('tab', { name: '用户管理' }).click()
  await page.getByRole('tablist', { name: '用户管理视图' }).getByRole('tab', { name: '训练营' }).click()
  await expect(page.getByText('近 30 天转化漏斗')).toBeVisible()
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, '09-admin-overview.png') })

  // Typing in search switches straight to 学员 and filters via ?q=...
  const campSearch = page.getByRole('textbox', { name: '搜索训练营学员' })
  await campSearch.fill('alice')
  await expect(page.getByText('安家学员Alice')).toBeVisible()
  await expect(page.getByText('旅行测试8678')).toHaveCount(0)
  await expect.poll(() => studentQueries.includes('alice')).toBe(true)

  await page.getByRole('button', { name: '清空学员搜索' }).click()
  await expect(page.getByText('旅行测试8678')).toBeVisible()
  await expect(page.getByText('安家学员Alice')).toBeVisible()

  await page.getByRole('button', { name: '查看 旅行测试8678 学习进度' }).click()
  const drawer = page.getByRole('dialog', { name: '学员详情' })
  await expect(drawer.getByRole('button', { name: /解锁全部天数/ })).toBeVisible()
  await expect(drawer.getByText('核心表达')).toBeVisible()
  await expect(drawer.getByText('听力辨认')).toBeVisible()
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, '10-admin-student-drawer.png') })

  await drawer.getByRole('tab', { name: /作答记录/ }).click()
  await expect(drawer.getByText('告诉工作人员你想办理去东京的航班值机。')).toBeVisible()
  await drawer.getByRole('tab', { name: /角色扮演/ }).click()
  await expect(drawer.getByText('递上护照')).toBeVisible()
  await drawer.getByRole('tab', { name: /埋点轨迹/ }).click()
  await expect(drawer.getByText('看到训练营广告')).toBeVisible()
  await drawer.getByRole('button', { name: '关闭详情' }).click()

  await page.getByRole('tab', { name: '设置' }).click()
  await expect(page.getByLabel(/白名单/)).toHaveValue('8678')
})

test('6. undecided destination, top-left back navigation without loops, and slow playback rate', async ({ page }) => {
  await page.addInitScript(() => {
    const rates: number[] = []
    ;(window as unknown as { __recordedPlaybackRates?: number[] }).__recordedPlaybackRates = rates
    const desc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'playbackRate')
    if (desc?.set && desc?.get) {
      Object.defineProperty(HTMLMediaElement.prototype, 'playbackRate', {
        configurable: true,
        get() {
          return desc.get!.call(this)
        },
        set(v: number) {
          rates.push(v)
          desc.set!.call(this, v)
        },
      })
    }
  })
  await mockApp(page)
  await setupCampMocks(page, { visible: true, enrolled: true })
  await page.setViewportSize({ width: 390, height: 844 })

  // Direct visit to onboarding (status=onboarding, empty app history):
  // can select "还没确定" and top-left back exits cleanly to "/" instead of looping via CampHome.
  await page.goto('/camp/travel/start')
  const undecidedBtn = page.getByRole('button', { name: '还没确定' })
  await expect(undecidedBtn).toBeVisible()
  await undecidedBtn.click()
  await expect(undecidedBtn).toHaveClass(/is-active/)

  await page.getByRole('button', { name: '返回' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.locator('.push-card')).toBeVisible()

  // Switch to active Day 1 user and test Day -> Home -> "/" navigation and slow playbackRate
  await setupCampMocks(page, { visible: true, activeDay1: true })
  await page.goto('/')
  await expect(page.locator('.camp-entry')).toBeVisible()
  await page.locator('.camp-entry').getByRole('button', { name: '营地路线' }).click()
  await expect(page).toHaveURL(/\/camp\/travel\/home/)

  await page.getByRole('button', { name: /机场：值机、安检、登机/ }).click()
  await expect(page).toHaveURL(/\/camp\/travel\/day\/1/)

  // Advance to ListeningStep
  await page.getByRole('button', { name: '想好了，翻看答案' }).click()
  await page.getByRole('button', { name: '记得' }).click()
  await page.getByRole('button', { name: /学完了，去听力辨认/ }).click()

  await page.getByRole('button', { name: '慢速重播' }).click()
  await expect.poll(async () =>
    page.evaluate(() => (window as unknown as { __recordedPlaybackRates?: number[] }).__recordedPlaybackRates ?? []),
  ).toContain(0.72)

  await page.getByRole('button', { name: '正常速度播放' }).click()
  await expect.poll(async () =>
    page.evaluate(() => {
      const r = (window as unknown as { __recordedPlaybackRates?: number[] }).__recordedPlaybackRates ?? []
      return r[r.length - 1]
    }),
  ).toBe(1)

  // Exit Day 1 to CampHome, then click top-left back -> cleanly returns to "/" (never back into Day 1)
  await page.getByRole('button', { name: '退出今日学习' }).click()
  await expect(page).toHaveURL(/\/camp\/travel\/home/)
  await page.getByRole('button', { name: '返回' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.locator('.push-card')).toBeVisible()
})

test('7. Admin AI call logs panel displays summary, status-specific errors and detail dialog', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'workspace-test'))
  const logs = [
    {
      id: 102,
      created_at: '2026-12-17T09:10:00Z',
      scene: 'camp_roleplay_turn',
      provider_id: 'p1',
      provider_name: 'Gemini',
      protocol: 'gemini',
      model: 'gemini-3.8-flash',
      stream: false,
      status: 'error',
      duration_ms: 1840,
      prompt_preview: '[system] Roleplay examiner prompt preview...',
      error_preview: 'ProviderError: 模型返回空内容（finish_reason=MAX_TOKENS）',
    },
    {
      id: 101,
      created_at: '2026-12-17T09:08:00Z',
      scene: 'camp_checkin_eval',
      provider_id: 'p1',
      provider_name: 'Gemini',
      protocol: 'gemini',
      model: 'gemini-3.8-flash',
      stream: false,
      status: 'success',
      duration_ms: 920,
      prompt_preview: '[user] Window seat please.',
      error_preview: null,
    },
  ]

  await page.route('**/api/v1/admin/**', async (route) => {
    const url = new URL(route.request().url())
    const p = url.pathname
    const json = (data: unknown) => route.fulfill({ json: data })
    if (p.endsWith('/ai/config')) return json({ provider: 'gemini', api_key: '***' })
    if (p.endsWith('/feedback/unread-summary')) return json({ pending_count: 0, unread_admin_count: 0 })
    if (p.endsWith('/users/new-summary')) return json({ new_count: 0 })
    if (p.endsWith('/ai/call-logs')) {
      return json({
        summary: {
          total_calls: 2,
          success_count: 1,
          error_count: 1,
          success_rate: 50.0,
          avg_duration_ms: 1380,
          models: ['gemini-3.8-flash'],
          scenes: ['camp_checkin_eval', 'camp_roleplay_turn'],
        },
        items: logs,
        total: 2,
        page: 1,
        pages: 1,
        size: 20,
      })
    }
    if (p.endsWith('/ai/call-logs/102')) {
      return json({
        ...logs[0],
        prompt_text: '[system]\nRoleplay examiner full prompt\n\n---\n\n[user]\nWhere is gate 12?',
        error_log: 'ProviderError: 模型返回空内容（finish_reason=MAX_TOKENS）',
      })
    }
    if (p.endsWith('/ai/call-logs/101')) {
      return json({
        ...logs[1],
        prompt_text: '[user]\nWindow seat please.',
        error_log: null,
      })
    }
    return json({})
  })

  await page.setViewportSize({ width: 1280, height: 844 })
  await page.goto('/admin')
  await page.getByRole('tab', { name: 'AI 调用记录' }).click()
  await expect(page.getByRole('heading', { name: 'AI 调用记录' })).toBeVisible()
  await expect(page.getByText('成功率 50%')).toBeVisible()
  await expect(page.getByText('平均耗时 1.38 s')).toBeVisible()
  await expect(page.getByText('ProviderError: 模型返回空内容（finish_reason=MAX_TOKENS）')).toBeVisible()

  // Open failed row detail -> shows both error log and full prompt
  await page.getByRole('button', { name: '查看详情' }).first().click()
  await expect(page.getByRole('dialog').getByText('失败日志')).toBeVisible()
  await expect(page.getByText('Where is gate 12?')).toBeVisible()
  await page.getByRole('button', { name: '关闭调用详情' }).click()

  // Open success row detail -> no error log, only full prompt
  await page.getByRole('button', { name: '查看详情' }).nth(1).click()
  await expect(page.getByRole('dialog').getByText('调用成功，无错误日志。')).toBeVisible()
  await expect(page.getByRole('dialog').getByText('Window seat please.')).toBeVisible()
})

test('8. CampList renders Coming Soon episodes and Ep2 landing preview without enroll action', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/camp/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname.replace('/api/v1/camp', '')
    const json = (data: unknown) => route.fulfill({ json: data })
    if (pathname === '/me') {
      return json({
        visible: true,
        camps: [
          {
            slug: 'travel',
            episode: 1,
            icon: '✈️',
            title: '出国旅行 7 天打卡营',
            short_title: '出国旅行',
            eyebrow_en: 'TRAVEL CAMP',
            subtitle: '7 天搞定出国旅行关键场景',
            level_tag: 'A2–B1',
            price_cents: 0,
            original_price_cents: 990,
            price_configured: true,
            release_status: 'public',
            can_enroll: true,
            preview_only: false,
            highlights_zh: ['Day 1 机场值机'],
            enrollment: null,
          },
          {
            slug: 'living',
            episode: 2,
            icon: '🏠',
            title: '海外生活安家 7 天打卡营',
            short_title: '海外生活安家',
            eyebrow_en: 'LIVING CAMP',
            subtitle: '落地第一周搞定租房、开户、办事与报修',
            level_tag: 'A2–B1',
            price_cents: 990,
            original_price_cents: 1990,
            price_configured: false,
            release_status: 'coming_soon',
            can_enroll: false,
            preview_only: true,
            highlights_zh: ['Day 1 看房租房：约看与问条件', 'Day 2 签约入住：条款与交接'],
            enrollment: null,
          },
        ],
      })
    }
    if (pathname === '/living') {
      return json({
        slug: 'living',
        episode: 2,
        icon: '🏠',
        title: '海外生活安家 7 天打卡营',
        short_title: '海外生活安家',
        eyebrow_en: 'LIVING CAMP',
        subtitle: '落地第一周搞定租房、开户、办事与报修',
        level_tag: 'A2–B1',
        content_version: 'living-v1',
        price_cents: 990,
        original_price_cents: 1990,
        price_configured: false,
        release_status: 'coming_soon',
        can_enroll: false,
        preview_only: true,
        window_days: 7,
        makeup_extend_days: 3,
        disclaimer_zh: '合规提示：本营仅训练英文沟通表达，不提供法律或移民建议。',
        next_camp: {
          slug: 'social',
          episode: 3,
          icon: '💬',
          title: '日常社交破冰 7 天打卡营',
          short_title: '日常社交破冰',
          level_tag: 'A2–B1',
          release_status: 'coming_soon',
          can_enroll: false,
          preview_only: true,
        },
        syllabus: [
          { day: 0, title: '开营', icon: '📦', subtitle: '安家目标卡 · 基线测评', can_do: '' },
          { day: 1, title: '看房租房：约看与问条件', icon: '🔑', subtitle: '约看房 · 押金与材料', can_do: '' },
        ],
        steps_overview: [{ key: 'learn', title: '学新表达', minutes: 5, desc: '' }],
        rules_zh: ['7 天内完成全部任务即可结营'],
        fit_zh: ['即将赴海外长住的学员'],
        not_fit_zh: ['零基础学员'],
        enrollment: null,
      })
    }
    return json({})
  })

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/practice/camp')
  const soonSection = page.getByRole('region', { name: '敬请期待训练营' })
  await expect(soonSection).toBeVisible()
  await expect(soonSection).toContainText('海外生活安家 7 天打卡营')
  await expect(soonSection).toContainText('敬请期待')
  await expect(soonSection).not.toContainText('待定价')
  await expect(soonSection).not.toContainText('¥')

  await soonSection.getByRole('button', { name: /查看 7 天课表/ }).click()
  await expect(page).toHaveURL(/\/camp\/living/)
  await expect(page.getByText('合规提示：本营仅训练英文沟通表达')).toBeVisible()
  await expect(page.getByRole('button', { name: /敬请期待 · 返回列表/ })).toBeVisible()
  await expect(page.locator('.camp-sticky-foot')).not.toContainText('¥')
  await expect(page.locator('.camp-sticky-foot')).not.toContainText('原价')
  await expect(page.getByRole('button', { name: /免费参与|免费领取/ })).toHaveCount(0)
})

test('9. Ended timed-free camp landing hides pricing, skips promo popup, and opens redeem modal', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/camp/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname.replace('/api/v1/camp', '')
    const json = (data: unknown) => route.fulfill({ json: data })
    if (pathname === '/me') {
      return json({
        visible: true,
        camps: [{
          slug: 'living',
          episode: 2,
          icon: '🏠',
          title: '海外生活安家 7 天打卡营',
          short_title: '海外生活安家',
          eyebrow_en: 'LIVING CAMP',
          subtitle: '落地第一周搞定租房、开户、办事与报修',
          level_tag: 'A2–B1',
          price_cents: 990,
          original_price_cents: 1990,
          price_configured: true,
          free_open_mode: 'timed',
          free_open_start_at: '2026-12-20T01:00:00Z',
          free_open_end_at: '2026-12-23T01:00:00Z',
          free_window_state: 'ended',
          free_enroll_available: false,
          release_status: 'public',
          can_enroll: true,
          preview_only: false,
          enrollment: null,
        }],
      })
    }
    if (pathname === '/living') {
      return json({
        slug: 'living',
        episode: 2,
        icon: '🏠',
        title: '海外生活安家 7 天打卡营',
        short_title: '海外生活安家',
        eyebrow_en: 'LIVING CAMP',
        subtitle: '落地第一周搞定租房、开户、办事与报修',
        level_tag: 'A2–B1',
        content_version: 'living-v1',
        price_cents: 990,
        original_price_cents: 1990,
        price_configured: true,
        free_open_mode: 'timed',
        free_open_start_at: '2026-12-20T01:00:00Z',
        free_open_end_at: '2026-12-23T01:00:00Z',
        free_window_state: 'ended',
        free_enroll_available: false,
        release_status: 'public',
        can_enroll: true,
        preview_only: false,
        window_days: 7,
        makeup_extend_days: 3,
        syllabus: [{ day: 0, title: '开营', icon: '📦', subtitle: '安家目标卡', can_do: '' }],
        steps_overview: [{ key: 'learn', title: '学新表达', minutes: 5, desc: '' }],
        rules_zh: ['7 天完成即可结营'],
        fit_zh: ['准备长住海外的学员'],
        not_fit_zh: ['零基础'],
        enrollment: null,
      })
    }
    return json({})
  })

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await expect(page.locator('.camp-promo-modal')).toHaveCount(0)
  await expect(page.locator('.camp-entry--ad')).toContainText('限时免费已结束')
  await expect(page.locator('.camp-entry--ad')).not.toContainText('¥')

  await page.goto('/camp/living')
  await expect(page.locator('.camp-sticky-foot')).toContainText('限时免费已结束')
  await expect(page.locator('.camp-sticky-foot')).not.toContainText('¥')
  await expect(page.locator('.camp-sticky-foot')).not.toContainText('原价')
  await page.getByRole('button', { name: /使用兑换码加入/ }).click()
  await expect(page.getByText('使用训练营兑换码')).toBeVisible()
})

test('9b. Scheduled future camp shows opening time preview without pricing', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/camp/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname.replace('/api/v1/camp', '')
    const json = (data: unknown) => route.fulfill({ json: data })
    if (pathname === '/me') {
      return json({
        visible: true,
        camps: [{
          slug: 'living',
          episode: 2,
          icon: '🏠',
          title: '海外生活安家 7 天打卡营',
          short_title: '海外生活安家',
          eyebrow_en: 'LIVING CAMP',
          subtitle: '落地第一周搞定租房、开户、办事与报修',
          level_tag: 'A2–B1',
          price_cents: 990,
          original_price_cents: 1990,
          price_configured: true,
          free_open_mode: 'timed',
          free_open_start_at: '2026-12-28T01:00:00Z',
          free_open_end_at: '2026-12-31T01:00:00Z',
          free_window_state: 'scheduled',
          free_enroll_available: false,
          release_status: 'public',
          can_enroll: false,
          preview_only: true,
          enrollment: null,
        }],
      })
    }
    if (pathname === '/living') {
      return json({
        slug: 'living',
        episode: 2,
        icon: '🏠',
        title: '海外生活安家 7 天打卡营',
        short_title: '海外生活安家',
        eyebrow_en: 'LIVING CAMP',
        subtitle: '落地第一周搞定租房、开户、办事与报修',
        level_tag: 'A2–B1',
        content_version: 'living-v1',
        price_cents: 990,
        original_price_cents: 1990,
        price_configured: true,
        free_open_mode: 'timed',
        free_open_start_at: '2026-12-28T01:00:00Z',
        free_open_end_at: '2026-12-31T01:00:00Z',
        free_window_state: 'scheduled',
        free_enroll_available: false,
        release_status: 'public',
        can_enroll: false,
        preview_only: true,
        window_days: 7,
        makeup_extend_days: 3,
        syllabus: [{ day: 0, title: '开营', icon: '📦', subtitle: '安家目标卡', can_do: '' }],
        steps_overview: [{ key: 'learn', title: '学新表达', minutes: 5, desc: '' }],
        rules_zh: ['7 天完成即可结营'],
        fit_zh: ['准备长住海外的学员'],
        not_fit_zh: ['零基础'],
        enrollment: null,
      })
    }
    return json({})
  })

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/practice/camp')
  const soonSection = page.getByRole('region', { name: '敬请期待训练营' })
  await expect(soonSection).toContainText('即将开放')
  await expect(soonSection).toContainText('12月28日 09:00 开放')
  await expect(soonSection).not.toContainText('¥')

  await soonSection.getByRole('button', { name: /查看 7 天课表/ }).click()
  await expect(page.locator('.camp-sticky-foot')).toContainText('将于 12月28日 09:00 开放参与')
  await expect(page.locator('.camp-sticky-foot')).not.toContainText('¥')
})

test('10. Admin camp panel switches episodes and saves timed 3-day free window + release status', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'workspace-test'))
  let savedSettingsPayload: Record<string, unknown> | null = null
  let livingFreeMode = 'redeem_only'
  let livingFreeStart: string | null = null
  let livingFreeEnd: string | null = null
  let livingRelease = 'coming_soon'

  await page.route('**/api/v1/admin/**', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const p = url.pathname
    const slug = url.searchParams.get('slug') || 'travel'
    const json = (data: unknown) => route.fulfill({ json: data })
    if (p.endsWith('/ai/config')) return json({ provider: 'deepseek', api_key: '***' })
    if (p.endsWith('/feedback/summary') || p.endsWith('/feedback/unread-summary')) return json({ pending_count: 0, unread_admin_count: 0 })
    if (p.endsWith('/users/new-summary')) return json({ new_count: 0 })
    if (p.endsWith('/users/analytics')) return json(buildCampAdminAnalyticsMock(2))
    if (p.endsWith('/camp/catalog')) {
      return json({
        items: [
          {
            slug: 'travel',
            episode: 1,
            icon: '✈️',
            title: '出国旅行 7 天打卡营',
            short_title: '出国旅行',
            subtitle: '出国旅行 7 场景',
            level_tag: 'A2–B1',
            content_version: 'travel-v1',
            settings: { slug: 'travel', enabled: true, public: true, coming_soon: false, release_status: 'public', allowlist: '8678', price_cents: 0, original_price_cents: 990, price_configured: true, free_open_mode: 'always_free', free_window_state: 'always_free', free_enroll_available: true },
            stats: { students_total: 2, active_students: 2, finished_students: 0, orders_total: 2, codes_total: 10, codes_used: 1, codes_unused: 9 },
          },
          {
            slug: 'living',
            episode: 2,
            icon: '🏠',
            title: '海外生活安家 7 天打卡营',
            short_title: '海外生活安家',
            subtitle: '租房开户报修',
            level_tag: 'A2–B1',
            disclaimer_zh: '仅训练语言沟通，不提供法律建议。',
            content_version: 'living-v1',
            settings: { slug: 'living', enabled: true, public: livingRelease === 'public', coming_soon: livingRelease === 'coming_soon', release_status: livingRelease, allowlist: '', price_cents: 990, original_price_cents: 1990, price_configured: true, free_open_mode: livingFreeMode, free_open_start_at: livingFreeStart, free_open_end_at: livingFreeEnd, free_window_state: livingFreeMode === 'timed' ? 'scheduled' : 'redeem_only', free_enroll_available: false },
            stats: { students_total: 0, active_students: 0, finished_students: 0, orders_total: 0, codes_total: 0, codes_used: 0, codes_unused: 0 },
          },
        ],
      })
    }
    if (p.endsWith('/camp/overview')) {
      return json({
        slug,
        funnel: [{ key: 'camp_ad_viewed', label: '广告曝光', count: slug === 'travel' ? 5 : 0 }],
        by_channel: { free: 0, redeem: 0, admin: 0 },
        daily: [],
        codes: { total: 0, used: 0 },
        totals: { enrolled: 0, finished: 0, passed: 0, orders: 0 },
      })
    }
    if (p.endsWith('/camp/settings')) {
      if (req.method() === 'PUT') {
        const body = JSON.parse(req.postData() || '{}') as Record<string, unknown>
        savedSettingsPayload = body
        livingFreeMode = String(body.free_open_mode ?? livingFreeMode)
        livingFreeStart = body.free_open_start_at ? String(body.free_open_start_at) : null
        livingFreeEnd = body.free_open_end_at ? String(body.free_open_end_at) : null
        livingRelease = String(body.release_status ?? livingRelease)
        return json({
          slug: 'living',
          episode: 2,
          icon: '🏠',
          title: '海外生活安家 7 天打卡营',
          short_title: '海外生活安家',
          enabled: livingRelease !== 'hidden',
          public: livingRelease === 'public',
          coming_soon: livingRelease === 'coming_soon',
          release_status: livingRelease,
          allowlist: String(body.allowlist || ''),
          price_cents: 990,
          original_price_cents: 1990,
          price_configured: true,
          free_open_mode: livingFreeMode,
          free_open_start_at: livingFreeStart,
          free_open_end_at: livingFreeEnd,
          free_window_state: livingFreeMode === 'timed' ? 'scheduled' : 'redeem_only',
          free_enroll_available: false,
          content_version: 'living-v1',
        })
      }
      return json({
        slug,
        episode: slug === 'living' ? 2 : 1,
        icon: slug === 'living' ? '🏠' : '✈️',
        title: slug === 'living' ? '海外生活安家 7 天打卡营' : '出国旅行 7 天打卡营',
        enabled: true,
        public: slug === 'travel' || livingRelease === 'public',
        coming_soon: slug === 'living' && livingRelease === 'coming_soon',
        release_status: slug === 'living' ? livingRelease : 'public',
        allowlist: slug === 'travel' ? '8678' : '',
        price_cents: slug === 'living' ? 990 : 0,
        original_price_cents: slug === 'living' ? 1990 : 990,
        price_configured: true,
        free_open_mode: slug === 'living' ? livingFreeMode : 'always_free',
        free_open_start_at: slug === 'living' ? livingFreeStart : null,
        free_open_end_at: slug === 'living' ? livingFreeEnd : null,
        content_version: slug === 'living' ? 'living-v1' : 'travel-v1',
      })
    }
    return json({})
  })

  await page.setViewportSize({ width: 1280, height: 844 })
  await page.goto('/admin')
  await page.getByRole('tab', { name: '用户管理' }).click()
  await page.getByRole('tablist', { name: '用户管理视图' }).getByRole('tab', { name: '训练营' }).click()
  const ep2Card = page.getByRole('option', { name: /海外生活安家/ })
  await expect(ep2Card).toBeVisible()
  await ep2Card.click()

  await page.getByRole('tab', { name: '设置' }).click()
  await expect(page.getByText('建议定价')).toHaveCount(0)
  await expect(page.getByText('当前售价')).toHaveCount(0)
  await page.locator('input[name="camp_free_open_mode"][value="timed"]').check()
  await page.getByLabel('开放开始时间').fill('2026-12-28T09:00')
  await page.getByRole('button', { name: '设为开始后 3 天' }).click()
  await page.locator('input[name="camp_release_status"][value="public"]').check()
  await page.getByRole('button', { name: '保存设置' }).click()

  await expect.poll(() => savedSettingsPayload).toMatchObject({
    slug: 'living',
    release_status: 'public',
    free_open_mode: 'timed',
    free_open_start_at: '2026-12-28T01:00:00Z',
    free_open_end_at: '2026-12-31T01:00:00Z',
  })
})

test('11. desktop launch promo modal navigates to camp and keeps card pinned to top of Home', async ({ page }) => {
  await mockApp(page)
  const { funnelEvents } = await setupCampMocks(page, { visible: true, enrolled: false })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/')

  const promoModal = page.locator('.camp-promo-modal')
  await expect(promoModal).toBeVisible()
  await promoModal.getByRole('button', { name: /立即免费参与/ }).click()
  await expect(page).toHaveURL(/\/camp\/travel\?source=popup/)

  // Returning to Home keeps card pinned above push-card without repeating modal
  await page.getByRole('button', { name: '返回' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.locator('.camp-promo-modal')).toHaveCount(0)

  const entry = page.locator('.camp-entry--ad')
  await expect(entry).toBeVisible()
  const [entryBox, pushBox] = await Promise.all([
    entry.boundingBox(),
    page.locator('.push-card').boundingBox(),
  ])
  expect(entryBox).not.toBeNull()
  expect(pushBox).not.toBeNull()
  expect(entryBox!.y).toBeLessThan(pushBox!.y)

  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  const popupEvents = funnelEvents.filter((e) => e.metadata?.source === 'popup').map((e) => e.event)
  expect(popupEvents).toEqual(expect.arrayContaining(['camp_ad_viewed', 'camp_ad_clicked']))
})

test('12. onboarding camp status prompts completion modal and active camp stays pinned without modal', async ({ page }) => {
  await mockApp(page)
  await setupCampMocks(page, { visible: true, enrolled: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')

  const promoModal = page.locator('.camp-promo-modal')
  await expect(promoModal).toBeVisible()
  await expect(promoModal).toContainText('还差一步，开启你的 7 天打卡营')
  await promoModal.getByRole('button', { name: /立即完成开营/ }).click()
  await expect(page).toHaveURL(/\/camp\/travel\/start/)

  // Active Day 1 user: no popup on mobile or desktop, pinned above push-card
  await setupCampMocks(page, { visible: true, activeDay1: true })
  for (const vp of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(vp)
    await page.goto('/')
    await expect(page.locator('.camp-promo-modal')).toHaveCount(0)
    const entry = page.locator('.camp-entry')
    await expect(entry).toBeVisible()
    const [entryBox, pushBox] = await Promise.all([
      entry.boundingBox(),
      page.locator('.push-card').boundingBox(),
    ])
    expect(entryBox).not.toBeNull()
    expect(pushBox).not.toBeNull()
    expect(entryBox!.y).toBeLessThan(pushBox!.y)
  }
})

function buildLongSilentWav(durationSec = 2, sampleRate = 8000): Buffer {
  const dataBytes = durationSec * sampleRate * 2
  const buf = Buffer.alloc(44 + dataBytes)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(buf.length - 8, 4)
  buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataBytes, 40)
  return buf
}

test('13. ListeningStep auto-plays by default, toggles pause/stop cleanly, prefetches next item, and stops on answer', async ({ page }) => {
  await mockApp(page)
  await setupCampMocks(page, { visible: true, activeDay1: true })

  const ttsRequests: string[] = []
  const longWav = buildLongSilentWav(2)
  await page.route('**/api/v1/camp/travel/days/1', async (route) => {
    const day1 = buildMockDay1()
    day1.listening.push({
      id: 'd1l4',
      audio_en: 'Please take off your belt and place your laptop in the tray.',
      question_zh: '安检时需要做什么？',
      options_zh: ['脱下皮带并取出笔记本电脑', '出示登机牌和护照', '托运行李箱'],
      answer: 0,
      explain_zh: 'take off your belt and place your laptop in the tray。',
    })
    await route.fulfill({
      status: 200,
      json: {
        enrollment: {
          status: 'active',
          channel: 'free',
          destination: 'London',
          depart_window: '1m',
          level: 'basic',
          current_day: 1,
          completed_days: 0,
          start_date: '2026-12-17',
          expires_on: '2026-12-23',
          days_left: 7,
          today_done: false,
          today_steps_done: ['review', 'learn'],
          makeup_used: false,
          makeup_available: false,
          unlock_all: false,
          baseline: null,
          final: null,
          finished_at: null,
        },
        content: day1,
        progress: { day: 1, steps: {}, steps_done: ['review', 'learn'], completed_at: null, score: null, attempts: {} },
        retake_allowed: false,
      },
    })
  })
  await page.route('**/api/v1/tts*', async (route) => {
    ttsRequests.push(decodeURIComponent(route.request().url()))
    await route.fulfill({ status: 200, contentType: 'audio/wav', body: longWav })
  })

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/camp/travel/day/1')

  // First item auto-plays and second item is prefetched
  const pauseNormalBtn = page.getByRole('button', { name: '暂停正常速度播放' })
  await expect(pauseNormalBtn).toBeVisible()
  await expect(pauseNormalBtn).toHaveClass(/is-playing/)
  await expect(pauseNormalBtn).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.camp-listen-wave')).toBeVisible()
  await expect.poll(() => ttsRequests.some((u) => u.includes('Please take off your belt'))).toBe(true)

  // Clicking pause stops playback cleanly
  await pauseNormalBtn.click()
  const playNormalBtn = page.getByRole('button', { name: '正常速度播放' })
  await expect(playNormalBtn).toBeVisible()
  await expect(playNormalBtn).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('.camp-listen-wave')).toHaveCount(0)

  // Slow replay switches slow button into pause state, and pausing does NOT double-increment count
  await page.getByRole('button', { name: '慢速重播' }).click()
  const pauseSlowBtn = page.getByRole('button', { name: '暂停慢速播放' })
  await expect(pauseSlowBtn).toBeVisible()
  await expect(pauseSlowBtn).toHaveClass(/is-playing/)
  await expect(pauseSlowBtn).toHaveAttribute('aria-pressed', 'true')
  await pauseSlowBtn.click()
  await expect(page.getByRole('button', { name: '慢速重播' })).toBeVisible()
  await expect(page.getByText('已慢速重播 1 次（每次 -2 分）')).toBeVisible()

  // Restart normal playback then answer -> playback stops automatically
  await playNormalBtn.click()
  await expect(pauseNormalBtn).toBeVisible()
  await page.getByRole('button', { name: '8:40', exact: true }).click()
  await expect(playNormalBtn).toBeVisible()
  await expect(page.locator('.camp-listen-wave')).toHaveCount(0)

  // Advance to second item -> auto-plays immediately
  await page.getByRole('button', { name: '下一题' }).click()
  await expect(page.getByText('安检时需要做什么？')).toBeVisible()
  await expect(pauseNormalBtn).toBeVisible()
  await expect(pauseNormalBtn).toHaveClass(/is-playing/)
})

test('14. Camp instant voice recorder reuses warm stream, cancels cleanly, and shows staged AI progress across steps', async ({ page }) => {
  await page.addInitScript(() => {
    const state = { gumCalls: 0, trackStops: 0, startedCount: 0 }
    Object.assign(window, { __campMicTest: state })
    const fakeGetUserMedia = async () => {
      state.gumCalls += 1
      const track = {
        readyState: 'live',
        enabled: true,
        stop() {
          this.readyState = 'ended'
          state.trackStops += 1
        },
      }
      return {
        getTracks: () => [track],
        getAudioTracks: () => [track],
      }
    }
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
        state.startedCount += 1
      }
      stop() {
        if (this.state === 'inactive') return
        this.state = 'inactive'
        this.ondataavailable?.({ data: new Blob(['voice-bytes'], { type: 'audio/webm' }) })
        this.onstop?.()
      }
    }
    Object.defineProperty(window, 'MediaRecorder', { configurable: true, value: FakeMediaRecorder })
  })

  await mockApp(page)
  await setupCampMocks(page, { visible: true, activeDay1: true })

  let speakCalls = 0
  let roleplayTurnCalls = 0

  await page.route('**/api/v1/camp/travel/days/1', async (route) => {
    await route.fulfill({
      status: 200,
      json: {
        enrollment: {
          status: 'active',
          channel: 'free',
          destination: 'London',
          depart_window: '1m',
          level: 'basic',
          current_day: 1,
          completed_days: 0,
          start_date: '2026-12-17',
          expires_on: '2026-12-23',
          days_left: 7,
          today_done: false,
          today_steps_done: ['review', 'learn', 'listen'],
          makeup_used: false,
          makeup_available: false,
          unlock_all: false,
          baseline: null,
          final: null,
          finished_at: null,
        },
        content: buildMockDay1(),
        progress: { day: 1, steps: {}, steps_done: ['review', 'learn', 'listen'], completed_at: null, score: null, attempts: {} },
        retake_allowed: false,
      },
    })
  })

  await page.route('**/api/v1/camp/travel/speak', async (route) => {
    speakCalls += 1
    const formStr = route.request().postData() ?? ''
    const isCheckin = formStr.includes('checkin')
    await new Promise((r) => setTimeout(r, 450))
    if (isCheckin) {
      await route.fulfill({
        status: 200,
        json: {
          attempt_id: 2,
          day: 1,
          step: 'checkin',
          item_id: 'checkin',
          score: 88,
          hint_level: 0,
          skipped: false,
          transcript: "I'd like to check in and have a window seat at gate 12.",
          input_mode: 'voice',
          feedback: {
            score: 88,
            corrected_expression: "I'd like to check in and have a window seat, please.",
            model_expression: "Good morning, I'd like to check in for my flight to London. Could I have a window seat, please?",
            comment_zh: '核心信息完整，语气很礼貌。',
            highlights_zh: ['关键词完整', '礼貌自然'],
            matched_keywords: ['check in', 'window seat', 'gate'],
            suggested_count: 3,
          },
        },
      })
      return
    }
    await route.fulfill({
      status: 200,
      json: {
        attempt_id: 1,
        day: 1,
        step: 'speak',
        item_id: 'd1s4',
        score: 85,
        hint_level: 0,
        skipped: false,
        transcript: 'Could I have an aisle seat, please?',
        input_mode: 'voice',
        feedback: {
          score: 85,
          verdict: 'good',
          dimension_scores: { semantic_accuracy: 28, grammar: 22, expression_flow: 18, naturalness: 13, context_fit: 9 },
          corrected_translation: 'Could I have an aisle seat, please?',
          most_natural_version: 'Could I have an aisle seat, please?',
          alternative_versions: [],
          diagnoses: [],
          overall_comment_zh: '表达非常清楚礼貌！',
          retry_focus: '',
        },
      },
    })
  })

  await page.route('**/api/v1/camp/travel/roleplay/rp-1/turn', async (route) => {
    roleplayTurnCalls += 1
    await new Promise((r) => setTimeout(r, 450))
    const isFirst = roleplayTurnCalls === 1
    await route.fulfill({
      status: 200,
      json: {
        reply: isFirst ? 'Sure! What seat do you prefer?' : 'Got it! Gate 12 opens at 8:40.',
        transcript: isFirst ? 'I want to check in for London.' : 'A window seat please.',
        input_mode: 'voice',
        tasks: { t1: true, t2: !isFirst },
        complication_fired: !isFirst,
        complication_label: !isFirst ? '航班延误 2 小时' : null,
        lifesaver_used: false,
        user_turns: roleplayTurnCalls,
        ended: !isFirst,
      },
    })
  })

  await page.route('**/api/v1/camp/travel/roleplay/rp-1/finish', async (route) => {
    await new Promise((r) => setTimeout(r, 450))
    await route.fulfill({
      status: 200,
      json: {
        session_id: 'rp-1',
        passed: true,
        tasks: { t1: true, t2: true },
        score: 90,
        corrections: [{ said: 'Window', better: 'Could I have a window seat, please?', why_zh: '用完整句更自然' }],
        rescue_zh: '突发延误应对得很及时',
      },
    })
  })

  await page.setViewportSize({ width: 360, height: 800 })
  await page.goto('/camp/travel/day/1')

  // SpeakStep: starts recording immediately and cancel discards without API call
  await page.getByRole('button', { name: '开始录音' }).click()
  await expect(page.getByRole('button', { name: '结束录音' })).toBeVisible({ timeout: 500 })
  await expect(page.getByRole('button', { name: '取消录音' })).toBeVisible()
  await page.getByRole('button', { name: '取消录音' }).click()
  await expect(page.getByRole('button', { name: '开始录音' })).toBeVisible()
  expect(speakCalls).toBe(0)

  // SpeakStep: re-record reuses warm stream and displays AI progress with estimate & stages
  await page.getByRole('button', { name: '开始录音' }).click()
  await expect(page.getByRole('button', { name: '结束录音' })).toBeVisible({ timeout: 500 })
  expect(await page.evaluate(() => Reflect.get(window, '__campMicTest').gumCalls)).toBe(1)
  await page.getByRole('button', { name: '结束录音' }).click()
  const speakProgress = page.locator('.camp-ai-progress')
  await expect(speakProgress).toBeVisible()
  await expect(speakProgress).toContainText('预计约 5–10 秒')
  await expect(speakProgress).toContainText('已用')
  await expect(speakProgress).toContainText('语音转文字')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
  await expect(page.getByText('85')).toBeVisible()
  await page.getByRole('button', { name: /完成口语练习/ }).click()

  // RoleplayStep: 2 consecutive voice turns reuse the same warm stream (gumCalls: 2 total)
  await expect(page.getByRole('button', { name: '按住或点击说话' })).toBeVisible()
  await page.getByRole('button', { name: '按住或点击说话' }).click()
  await expect(page.getByRole('button', { name: '发送语音' })).toBeVisible({ timeout: 500 })
  await page.getByRole('button', { name: '发送语音' }).click()
  const rpTurnProgress = page.locator('.camp-ai-progress--compact')
  await expect(rpTurnProgress).toBeVisible()
  await expect(rpTurnProgress).toContainText('预计约 4–9 秒')
  await expect(rpTurnProgress).toContainText('语音转文字')
  await expect(page.getByText('Sure! What seat do you prefer?')).toBeVisible()

  await page.getByRole('button', { name: '按住或点击说话' }).click()
  await expect(page.getByRole('button', { name: '发送语音' })).toBeVisible({ timeout: 500 })
  expect(await page.evaluate(() => Reflect.get(window, '__campMicTest').gumCalls)).toBe(2)
  await page.getByRole('button', { name: '发送语音' }).click()
  const rpFinishProgress = page.locator('.camp-ai-progress')
  await expect(rpFinishProgress).toBeVisible()
  await expect(rpFinishProgress).toContainText('回顾对话')
  await expect(page.getByText(/对话通关/)).toBeVisible()
  await page.getByRole('button', { name: /继续下一步/ }).click()

  // CheckinStep: voice progress & warm stream release when evalResult arrives; desktop overflow check
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('button', { name: '开始打卡录音' }).click()
  await expect(page.getByRole('button', { name: '结束并提交评分' })).toBeVisible({ timeout: 500 })
  await page.getByRole('button', { name: '结束并提交评分' }).click()
  const checkinProgress = page.locator('.camp-ai-progress')
  await expect(checkinProgress).toBeVisible()
  await expect(checkinProgress).toContainText('预计约 5–12 秒')
  await expect(checkinProgress).toContainText('语音转文字')
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
  await expect(page.getByText('AI 打卡评分')).toBeVisible()
  const finalMicStats = await page.evaluate(() => Reflect.get(window, '__campMicTest'))
  expect(finalMicStats.gumCalls).toBe(3)
  expect(finalMicStats.trackStops).toBeGreaterThanOrEqual(3)
})

test('9. roleplay task checklist stays pinned above scrolling dialogue at 390px and 1440px', async ({ page }) => {
  await mockApp(page)
  await setupCampMocks(page, { visible: true, activeDay1: true })

  let turnSeq = 0
  await page.route('**/api/v1/camp/travel/days/1', async (route) => {
    await route.fulfill({
      status: 200,
      json: {
        enrollment: {
          status: 'active',
          channel: 'free',
          destination: 'London',
          depart_window: '1m',
          level: 'basic',
          current_day: 1,
          completed_days: 0,
          start_date: '2026-12-17',
          expires_on: '2026-12-23',
          days_left: 7,
          today_done: false,
          today_steps_done: ['review', 'learn', 'listen', 'speak'],
          makeup_used: false,
          makeup_available: false,
          unlock_all: false,
          baseline: null,
          final: null,
          finished_at: null,
        },
        content: buildMockDay1(),
        progress: { day: 1, steps: {}, steps_done: ['review', 'learn', 'listen', 'speak'], completed_at: null, score: null, attempts: {} },
        retake_allowed: false,
      },
    })
  })
  await page.route('**/api/v1/camp/travel/roleplay/rp-1/turn', async (route) => {
    turnSeq += 1
    await route.fulfill({
      status: 200,
      json: {
        reply: `Turn ${turnSeq} reply: Sure, let me confirm your flight to London and boarding gate details. Please double-check your passport and baggage tag.`,
        transcript: `Turn ${turnSeq}: I would like a window seat and boarding time confirmation, please.`,
        input_mode: 'text',
        tasks: { t1: turnSeq >= 3, t2: false },
        complication_fired: false,
        complication_label: null,
        lifesaver_used: false,
        user_turns: turnSeq,
        ended: false,
      },
    })
  })

  for (const vp of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    turnSeq = 0
    await page.setViewportSize(vp)
    await page.goto('/camp/travel/day/1')

    const header = page.locator('.camp-day-head')
    const tasksCard = page.locator('.camp-roleplay__tasks')
    const chatLog = page.locator('.camp-chat-log')
    const composer = page.locator('.camp-roleplay__composer')

    await expect(tasksCard).toBeVisible()
    await expect(tasksCard).toContainText('任务清单（全部达成即通关）')
    await expect(chatLog).toBeVisible()
    await expect(composer).toBeVisible()

    const headBoxInitial = (await header.boundingBox())!
    const tasksBoxInitial = (await tasksCard.boundingBox())!
    expect(tasksBoxInitial.y).toBeGreaterThanOrEqual(headBoxInitial.y + headBoxInitial.height - 1)
    expect(tasksBoxInitial.y - (headBoxInitial.y + headBoxInitial.height)).toBeLessThan(20)

    await page.getByRole('button', { name: /切换打字/ }).click()
    const input = page.getByLabel('角色扮演回复输入')
    for (let i = 1; i <= 8; i++) {
      await input.fill(`Message ${i}: Could I have a window seat and gate info please?`)
      await input.press('Enter')
      await expect(page.locator('.camp-bubble--ai')).toHaveCount(i + 1)
    }

    const overflowMetrics = await page.evaluate(() => {
      const log = document.querySelector<HTMLElement>('.camp-chat-log')!
      return {
        chatOverflow: log.scrollHeight > log.clientHeight,
        rootOverflow: document.documentElement.scrollHeight <= window.innerHeight + 1,
        windowScrollY: window.scrollY,
      }
    })
    expect(overflowMetrics.chatOverflow).toBe(true)
    expect(overflowMetrics.rootOverflow).toBe(true)
    expect(overflowMetrics.windowScrollY).toBe(0)

    const tasksBoxAfterTurns = (await tasksCard.boundingBox())!
    expect(Math.abs(tasksBoxAfterTurns.y - tasksBoxInitial.y)).toBeLessThanOrEqual(1)

    await chatLog.evaluate((el) => { el.scrollTop = 0 })
    const tasksBoxTopScroll = (await tasksCard.boundingBox())!
    expect(Math.abs(tasksBoxTopScroll.y - tasksBoxInitial.y)).toBeLessThanOrEqual(1)

    await chatLog.evaluate((el) => { el.scrollTop = el.scrollHeight })
    const tasksBoxBottomScroll = (await tasksCard.boundingBox())!
    expect(Math.abs(tasksBoxBottomScroll.y - tasksBoxInitial.y)).toBeLessThanOrEqual(1)

    const chatBox = (await chatLog.boundingBox())!
    const composerBox = (await composer.boundingBox())!
    expect(chatBox.y).toBeGreaterThanOrEqual(tasksBoxBottomScroll.y + tasksBoxBottomScroll.height - 1)
    expect(chatBox.y + chatBox.height).toBeLessThanOrEqual(composerBox.y + 1)
    expect(composerBox.y + composerBox.height).toBeLessThanOrEqual(vp.height + 1)
  }
})

test('16. ExpressionStep auto-plays cards, camp buttons show loading/playing states, ListeningStep auto-plays after async transition and plays correct/wrong SFX', async ({ page }) => {
  const sfxPlayed: string[] = []
  await page.addInitScript(() => {
    const plays: string[] = []
    Object.assign(window, { __campSfxPlays: plays })
    const origPlay = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      const src = this.currentSrc || this.src || ''
      if (src.includes('/audio/')) {
        plays.push(src)
        this.dispatchEvent(new Event('playing'))
        window.setTimeout(() => this.dispatchEvent(new Event('ended')), 20)
        return Promise.resolve()
      }
      return origPlay.call(this)
    }
  })

  await mockApp(page)
  await setupCampMocks(page, { visible: true, activeDay1: true })

  const ttsRequests: string[] = []
  const longWav = buildLongSilentWav(2)
  let delayNextTts = false
  let releaseDelayedTts: (() => void) | null = null

  await page.route('**/api/v1/camp/travel/days/1', async (route) => {
    const day1 = buildMockDay1()
    day1.expressions.push({
      id: 'd1e5',
      en: 'Where is the boarding gate?',
      zh: '登机口在哪里？',
      function_zh: '询问登机口',
      slot: undefined as unknown as typeof day1.expressions[0]['slot'],
      example: 'Excuse me, where is the boarding gate for London?',
      tip_zh: '注意 boarding gate 连读。',
      replies: [{ en: 'Gate 24, straight ahead.', zh: '24 号登机口，直走。' }],
    })
    day1.listening.push({
      id: 'd1l4',
      audio_en: 'Please take off your belt and place your laptop in the tray.',
      question_zh: '安检时需要做什么？',
      options_zh: ['脱下皮带并取出笔记本电脑', '出示登机牌和护照', '托运行李箱'],
      answer: 0,
      explain_zh: 'take off your belt and place your laptop in the tray。',
    })
    await route.fulfill({
      status: 200,
      json: {
        enrollment: {
          status: 'active',
          channel: 'free',
          destination: 'London',
          depart_window: '1m',
          level: 'basic',
          current_day: 1,
          completed_days: 0,
          start_date: '2026-12-17',
          expires_on: '2026-12-23',
          days_left: 7,
          today_done: false,
          today_steps_done: ['review'],
          makeup_used: false,
          makeup_available: false,
          unlock_all: false,
          baseline: null,
          final: null,
          finished_at: null,
        },
        content: day1,
        progress: { day: 1, steps: {}, steps_done: ['review'], completed_at: null, score: null, attempts: {} },
        retake_allowed: false,
      },
    })
  })
  await page.route('**/api/v1/camp/travel/days/1/steps/learn', async (route) => {
    await new Promise((r) => setTimeout(r, 150))
    await route.fulfill({ status: 200, json: { day: 1, step: 'learn', steps_done: ['review', 'learn'] } })
  })
  await page.route('**/api/v1/tts*', async (route) => {
    const decoded = decodeURIComponent(route.request().url())
    ttsRequests.push(decoded)
    if (delayNextTts && decoded.includes('Excuse me, where is the boarding gate')) {
      delayNextTts = false
      await new Promise<void>((resolve) => {
        releaseDelayedTts = resolve
      })
    }
    await route.fulfill({ status: 200, contentType: 'audio/wav', body: longWav })
  })

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/camp/travel/day/1')

  // Part 2 (ExpressionStep) auto-plays first card on mount
  await expect(page.getByText('核心表达卡 1/2')).toBeVisible()
  await expect.poll(() => ttsRequests.some((u) => u.includes('Could I have a window seat, please?'))).toBe(true)

  // Advancing to card 2 auto-plays card 2
  await page.getByRole('button', { name: '下一张' }).click()
  await expect(page.getByText('核心表达卡 2/2')).toBeVisible()
  await expect.poll(() => ttsRequests.some((u) => u.includes('Where is the boarding gate?'))).toBe(true)

  // Clicking "听例句" while TTS is delayed shows loading state, then playing state, then stops on re-click
  delayNextTts = true
  const exampleBtn = page.getByRole('button', { name: /听例句/ })
  await exampleBtn.click()
  await expect(page.getByRole('button', { name: /加载中/ })).toHaveClass(/is-loading/)
  await expect(page.getByRole('button', { name: /加载中/ })).toHaveAttribute('aria-busy', 'true')
  await expect.poll(() => Boolean(releaseDelayedTts)).toBe(true)
  releaseDelayedTts!()
  const playingExampleBtn = page.getByRole('button', { name: /播放中/ })
  await expect(playingExampleBtn).toHaveClass(/is-playing/)
  await expect(playingExampleBtn).toHaveAttribute('aria-pressed', 'true')
  await playingExampleBtn.click()
  await expect(page.getByRole('button', { name: /听例句/ })).toBeVisible()

  // Advance from ExpressionStep -> ListeningStep with async submitStep delay -> auto-plays item 1
  await page.getByRole('button', { name: '学完了，去听力辨认' }).click()
  await expect(page.getByText('听对方回复选下一步 · 1/2')).toBeVisible()
  await expect.poll(() => ttsRequests.some((u) => u.includes('Your flight is delayed by two hours'))).toBe(true)

  // Choose correct answer -> plays correct SFX
  await page.getByRole('button', { name: '8:40', exact: true }).click()
  await expect.poll(async () => {
    const plays = await page.evaluate(() => (window as unknown as { __campSfxPlays: string[] }).__campSfxPlays)
    sfxPlayed.splice(0, sfxPlayed.length, ...plays)
    return plays.some((u) => u.includes('/audio/correct-20261110.mp3'))
  }).toBe(true)

  // Next item -> choose wrong answer -> plays wrong SFX
  await page.getByRole('button', { name: '下一题' }).click()
  await expect(page.getByText('安检时需要做什么？')).toBeVisible()
  await page.getByRole('button', { name: '出示登机牌和护照', exact: true }).click()
  await expect.poll(async () => {
    const plays = await page.evaluate(() => (window as unknown as { __campSfxPlays: string[] }).__campSfxPlays)
    return plays.some((u) => u.includes('/audio/error-20261106.mp3'))
  }).toBe(true)
})

test('14. Finished camp hides home card and limits practice/routes to read-only report and phrasebook', async ({ page }) => {
  await mockApp(page)
  const finishedEnrollment = {
    status: 'finished',
    channel: 'free',
    destination: 'Tokyo',
    depart_window: '1m',
    level: 'basic',
    current_day: 7,
    completed_days: 7,
    start_date: '2026-12-17',
    expires_on: '2026-12-23',
    days_left: 0,
    today_done: true,
    today_steps_done: ['weak_review', 'final', 'checkin'],
    makeup_used: false,
    makeup_available: false,
    unlock_all: false,
    baseline: { score: 55, scenes_ready: 2 },
    final: {
      task: 100, intel: 75, resp: 85, fluency: 85, total: 88, level: 'excellent',
      scenes_ready: 7, scenes_total: 7, weak_items: [],
    },
    finished_at: '2026-12-23T15:21:09Z',
  }
  const campMeta = {
    slug: 'travel',
    episode: 1,
    icon: '✈️',
    title: '出国旅行 7 天口语打卡营',
    short_title: '出国旅行',
    eyebrow_en: 'TRAVEL CAMP',
    subtitle: '7 天搞定值机、入境、点餐与突发应对',
    level_tag: 'A2–B1',
    context_label_zh: '目的地',
    phrasebook_title_zh: '旅行随身句卡',
    price_cents: 0,
    original_price_cents: 990,
    price_configured: true,
    release_status: 'public',
    can_enroll: true,
    preview_only: false,
  }
  await page.route('**/api/v1/camp/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname.replace('/api/v1/camp', '')
    const json = (data: unknown, status = 200) => route.fulfill({ status, json: data })
    if (pathname === '/me') return json({ visible: true, camps: [{ ...campMeta, enrollment: finishedEnrollment }] })
    if (pathname === '/travel') return json({ ...campMeta, window_days: 7, makeup_extend_days: 3, syllabus: [], steps_overview: [], rules_zh: [], fit_zh: [], not_fit_zh: [], enrollment: finishedEnrollment })
    if (pathname === '/travel/home') {
      return json({
        camp: campMeta,
        enrollment: finishedEnrollment,
        destinations: [{ key: 'Tokyo', label_zh: '东京' }],
        depart_windows: [{ key: '1m', label_zh: '1 个月内' }],
        days: Array.from({ length: 8 }, (_, day) => ({
          day,
          title: day === 0 ? '开营' : `第 ${day} 天`,
          icon: '🎯',
          subtitle: `场景 ${day}`,
          can_do: '',
          state: 'done',
          steps_done: [],
          total_steps: 6,
          score: 88,
          completed_at: '2026-12-23T15:21:09Z',
        })),
        expires_on: '2026-12-23',
        days_left: 0,
        makeup_available: false,
        rules_zh: [],
      })
    }
    if (pathname === '/travel/days/0' || pathname === '/travel/days/1') {
      return json({ detail: { code: 'camp_finished', message: '本训练营已结营，无法重新学习，可查看成绩单与随身句卡' } }, 403)
    }
    if (pathname === '/travel/report') {
      return json({
        camp: campMeta,
        enrollment: finishedEnrollment,
        baseline: finishedEnrollment.baseline,
        final: finishedEnrollment.final,
        day_scores: Array.from({ length: 7 }, (_, i) => ({ day: i + 1, title: `Day ${i + 1}`, icon: '🎯', score: 88, completed: true })),
        retake_allowed: false,
        reward_granted: true,
        certificate: {
          nickname: 'Alice',
          date: '2026-12-23',
          level: 'excellent',
          destination: 'Tokyo',
          destination_zh: '东京',
          context_label_zh: '目的地',
          camp_title: campMeta.title,
        },
      })
    }
    if (pathname === '/travel/phrasebook') {
      return json({
        camp: campMeta,
        enrollment_status: 'finished',
        destination: 'Tokyo',
        destination_zh: '东京',
        lifesavers: [{ id: 'ls1', en: 'Could you speak slowly?', zh: '能说慢一点吗？', when_zh: '听不清时' }],
        emergency: [{ id: 'em1', en: 'I need help.', zh: '我需要帮助。' }],
        days: [{ day: 1, title: '机场值机', icon: '🛫', expressions: [{ id: 'e1', en: 'Window seat, please.', zh: '请给我靠窗位。', tip_zh: '' }] }],
      })
    }
    return json({})
  })

  await page.setViewportSize({ width: 390, height: 844 })

  // 1. Home renders NO camp entry/progress card
  await page.goto('/')
  await expect(page.locator('.camp-entry')).toHaveCount(0)

  // 2. Practice center shows finished record with report & phrasebook only (no 进入营地)
  await page.goto('/practice/camp')
  const finishedCard = page.getByLabel('出国旅行 7 天口语打卡营结营记录')
  await expect(finishedCard).toBeVisible()
  await expect(finishedCard).toContainText('已结营')
  await expect(finishedCard).toContainText('结营得分 88 分')
  await expect(page.getByRole('button', { name: /进入营地/ })).toHaveCount(0)

  // 3. Report & phrasebook navigation work, no retake button
  await finishedCard.getByRole('button', { name: /查看成绩单/ }).click()
  await expect(page).toHaveURL(/\/camp\/travel\/report/)
  await expect(page.getByRole('button', { name: /重测/ })).toHaveCount(0)
  await page.getByRole('button', { name: /打开旅行随身句卡/ }).click()
  await expect(page).toHaveURL(/\/camp\/travel\/phrasebook/)
  await expect(page.getByText('Window seat, please.')).toBeVisible()
  await expect(page.getByRole('button', { name: '查看结营成绩单' })).toBeVisible()

  // 4. Direct /camp/travel/home is read-only with zero clickable Day 1..7 buttons and no goal editor
  await page.goto('/camp/travel/home')
  await expect(page.getByRole('region', { name: '结营学习记录' })).toBeVisible()
  await expect(page.locator('.camp-route button')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '修改训练营目标' })).toHaveCount(0)
  await expect(page.getByText(/基础版|进阶版/)).toHaveCount(0)

  // 5. Direct /camp/travel/day/1 shows graduation locked view
  await page.goto('/camp/travel/day/1')
  await expect(page.getByRole('heading', { name: '本训练营已结营' })).toBeVisible()
  await expect(page.getByRole('button', { name: '查看成绩单' })).toBeVisible()
  await expect(page.getByRole('button', { name: '随身句卡' })).toBeVisible()

  // 6. Direct /camp/travel and /camp/travel/start redirect to /camp/travel/report
  await page.goto('/camp/travel')
  await expect(page).toHaveURL(/\/camp\/travel\/report/)
  await page.goto('/camp/travel/start')
  await expect(page).toHaveURL(/\/camp\/travel\/report/)
})

test('15. Onboarding omits basic/advanced split and allows editing city and time during onboarding and on active CampHome', async ({ page }) => {
  await mockApp(page)
  await setupCampMocks(page, { visible: true, enrolled: true })
  await page.setViewportSize({ width: 390, height: 844 })

  const onboardingPayloads: Array<Record<string, unknown>> = []
  page.on('request', (req) => {
    if (req.url().includes('/api/v1/camp/travel/onboarding') && req.method() === 'POST') {
      onboardingPayloads.push(req.postDataJSON() as Record<string, unknown>)
    }
  })

  // 1. Onboarding Step 0 omits level selection
  await page.goto('/camp/travel/start')
  await expect(page.getByText('你要去哪里？')).toBeVisible()
  await expect(page.getByText('选择难度')).toHaveCount(0)
  await expect(page.getByText('基础版')).toHaveCount(0)
  await expect(page.getByText('进阶版')).toHaveCount(0)

  await page.getByRole('button', { name: '伦敦' }).click()
  await page.getByRole('button', { name: '1 个月内' }).click()
  await page.getByRole('button', { name: '下一步：基线口语测评' }).click()

  // 2. Onboarding Step 1 allows returning to Step 0 to edit city and time
  await expect(page.getByText('伦敦 · 1 个月内')).toBeVisible()
  await page.getByRole('button', { name: '修改目标' }).click()
  await page.getByRole('button', { name: '东京' }).click()
  await page.getByRole('button', { name: '3 个月内' }).click()
  await page.getByRole('button', { name: '下一步：基线口语测评' }).click()
  await expect(page.getByText('东京 · 3 个月内')).toBeVisible()
  expect(onboardingPayloads.at(-1)).toEqual({ destination: 'Tokyo', depart_window: '3m' })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)

  // 3. Active CampHome allows editing city & window in modal and omits level labels
  await page.unroute('**/api/v1/camp/**')
  await setupCampMocks(page, { visible: true, activeDay1: true })
  await page.goto('/camp/travel/home')
  await expect(page.getByText(/基础版|进阶版/)).toHaveCount(0)
  await expect(page.getByText('目的地：伦敦 · 1 个月内')).toBeVisible()

  await page.getByRole('button', { name: '修改训练营目标' }).click()
  const dialog = page.getByRole('dialog', { name: '修改训练营目标' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '东京' }).click()
  await dialog.getByRole('button', { name: '3 个月内' }).click()
  await dialog.getByRole('button', { name: '保存修改' }).click()

  await expect(dialog).toBeHidden()
  await expect(page.getByText('目的地：东京 · 3 个月内')).toBeVisible()
  expect(onboardingPayloads.at(-1)).toEqual({ destination: 'Tokyo', depart_window: '3m' })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
})
