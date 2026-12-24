import { expect, test, type Locator, type Page } from '@playwright/test'
import { mockApp } from './fixtures'

const MOBILE_VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 360, height: 800 },
]

async function assertNoHorizontalOverflow(page: Page) {
  const ok = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
  expect(ok).toBe(true)
}

async function assertInRightHalf(locator: Locator, viewportWidth: number, ratio = 0.55) {
  await expect(locator).toBeVisible()
  const box = await locator.boundingBox()
  expect(box).not.toBeNull()
  expect(box!.x + box!.width / 2).toBeGreaterThan(viewportWidth * ratio)
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewportWidth + 1)
  return box!
}

async function assertFavThenPlayOnRight(
  fav: Locator,
  play: Locator,
  viewportWidth: number,
  ratio = 0.55,
) {
  const favBox = await assertInRightHalf(fav, viewportWidth, ratio)
  const playBox = await assertInRightHalf(play, viewportWidth, ratio)
  expect(playBox.x).toBeGreaterThan(favBox.x)
  expect(playBox.x).toBeGreaterThanOrEqual(favBox.x + favBox.width - 1)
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

async function mockCampEndpoints(page: Page, stepsDone: string[] = []) {
  const enrollment = {
    status: 'active',
    channel: 'free',
    destination: 'Tokyo',
    depart_window: '1m',
    level: 'basic',
    current_day: 1,
    completed_days: 0,
    start_date: '2026-12-20',
    expires_on: '2026-12-27',
    days_left: 7,
    today_done: false,
    today_steps_done: stepsDone,
    makeup_used: false,
    makeup_available: false,
    unlock_all: false,
    baseline: { speak_avg: 80, listen_pct: 100, score: 86, scenes_ready: 1, scenes_total: 7 },
    final: {
      score: 88,
      level: 'excellent',
      dims: { task: 92, intel: 86, resp: 85, fluency: 88 },
      weak_items: [
        { id: 'w1', day: 1, en: 'Could I switch to a window seat?', zh: '能帮我换成靠窗座位吗？' },
      ],
    },
    finished_at: null,
  }

  await page.route('**/api/v1/camp/**', async (route) => {
    const req = route.request()
    const pathname = new URL(req.url()).pathname.replace('/api/v1/camp', '')
    const json = (data: unknown, st = 200) => route.fulfill({ status: st, json: data })

    if (pathname === '/me') return json({ visible: true, camps: [{ ...campMeta, enrollment }] })
    if (pathname === '/travel/home') {
      return json({ camp: campMeta, enrollment, days: [], days_left: 7, makeup_available: false, rules_zh: [] })
    }
    if (pathname === '/travel/days/0') {
      return json({
        camp: campMeta,
        day: 0,
        enrollment: { ...enrollment, status: 'onboarding', current_day: 0 },
        steps_done: ['goal', 'baseline_speak', 'baseline_listen'],
        progress: { steps_done: ['goal', 'baseline_speak', 'baseline_listen'] },
        day_completed: false,
        content: {
          day: 0,
          title: '开营',
          icon: '🎒',
          subtitle: '目标卡 · 6 句救命句',
          can_do: '熟记 6 句救命表达',
          destinations: [{ key: 'Tokyo', label_zh: '东京' }],
          depart_windows: [{ key: '1m', label_zh: '1 个月内' }],
          lifesavers: [
            { id: 'ls1', en: 'Could you say that again, please?', zh: '能再说一遍吗？', when_zh: '没听懂时' },
            { id: 'ls2', en: 'Could you speak more slowly?', zh: '能说慢一点吗？', when_zh: '语速太快时' },
          ],
          baseline_speaking: [],
          baseline_listening: [],
        },
      })
    }
    if (pathname === '/travel/days/1') {
      return json({
        camp: campMeta,
        day: 1,
        enrollment,
        steps_done: stepsDone,
        progress: { steps_done: stepsDone },
        day_completed: false,
        content: {
          day: 1,
          title: '机场：值机、安检、登机',
          icon: '✈️',
          subtitle: '值机 · 选座',
          can_do: '独立完成值机选座',
          review_items: [
            { id: 'ls1', en: 'Could you speak more slowly, please?', zh: '能说慢一点吗？', hint_zh: '听不清时' },
          ],
          expressions: [
            {
              id: 'd1e1',
              en: 'Could I have a [[window]] seat, please?',
              zh: '能给我一个[[靠窗]]座位吗？',
              function_zh: '值机选座时',
              slot: { token: 'window', options: ['window', 'aisle'], options_zh: ['靠窗', '靠过道'] },
              example: 'Could I have a window seat, please?',
              tip_zh: 'aisle 中 s 不发音。',
              replies: [
                { en: 'Window or aisle?', zh: '靠窗还是靠过道？' },
              ],
            },
          ],
          listening: [],
          speaking: [],
          roleplay: {
            ai_role: '机场值机员',
            user_role: '旅客',
            setting: '值机柜台',
            opening_line: 'Hi!',
            tasks: [{ id: 't1', label_zh: '完成值机' }],
            lifesaver_hint: '听不清可说 Could you say that again?',
          },
          checkin_task: { prompt_zh: '完成值机', suggested: ['check in'] },
        },
      })
    }
    if (pathname === '/travel/roleplay/start') {
      return json({
        session_id: 'rp-ergo-1',
        opening: 'Hi!',
        tasks: [{ id: 't1', label_zh: '完成值机' }],
        max_user_turns: 4,
        lifesaver_hint: '听不清可说 Could you say that again?',
      })
    }
    if (pathname === '/travel/report') {
      return json({
        camp: campMeta,
        enrollment: { ...enrollment, status: 'finished', completed_days: 7, finished_at: '2026-12-23T15:21:00Z' },
        baseline: enrollment.baseline,
        final: enrollment.final,
        day_scores: Array.from({ length: 7 }, (_, i) => ({ day: i + 1, title: `Day ${i + 1}`, icon: '🎯', score: 88, completed: true })),
        retake_allowed: false,
        reward_granted: true,
        certificate: {
          score: 88,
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
        emergency: [{ id: 'em1', en: 'I need help right now.', zh: '我现在需要帮助。' }],
        lifesavers: [{ id: 'ls1', en: 'Could you speak slowly?', zh: '能说慢一点吗？', when_zh: '听不清时' }],
        days: [{ day: 1, title: '机场值机', icon: '🛫', expressions: [{ id: 'e1', en: 'Window seat, please.', zh: '请给我靠窗位。', tip_zh: '' }] }],
      })
    }
    return json({ ok: true })
  })
}

for (const vp of MOBILE_VIEWPORTS) {
  test.describe(`mobile right-hand controls @ ${vp.width}x${vp.height}`, () => {
    test.use({ viewport: vp })

    test('LearnSession phrase & word exposure, recall, and weak-row report keep controls on right', async ({ page }) => {
      await mockApp(page, { wordStage4: true })

      // Phrase exposure
      await page.goto('/learn/1/phrase')
      const mainActions = page.locator('.learn-card__actions')
      await assertFavThenPlayOnRight(mainActions.locator('.fav-star'), mainActions.locator('.speak-btn'), vp.width, 0.58)
      const exActions = page.locator('.learn-card__ex-actions')
      const exStar = exActions.locator('.sentence-fav-btn')
      const exSpeak = exActions.locator('.speak-btn')
      await assertFavThenPlayOnRight(exStar, exSpeak, vp.width, 0.58)
      await assertNoHorizontalOverflow(page)
      await exStar.click()
      await expect(exStar).toHaveAttribute('aria-pressed', 'true')

      // Phrase recall (self-grade flipped) — miss once to verify report weak-row controls too
      await expect(page.locator('.focus-actions button')).toBeEnabled()
      await page.locator('.focus-actions button').click()
      const revealBtn = page.getByRole('button', { name: '揭示答案', exact: true })
      let missedOnce = false
      for (let step = 0; step < 5; step++) {
        if (await revealBtn.isVisible()) break
        if (!missedOnce) {
          missedOnce = true
          await page.locator('.opt').nth(1).click()
        } else {
          await page.locator('.opt').first().click()
        }
        await page.getByRole('button', { name: '确认', exact: true }).click()
        await page.getByRole('button', { name: '继续', exact: true }).click()
      }
      await revealBtn.click()
      const recallActions = page.locator('.learn-card__actions')
      await assertFavThenPlayOnRight(recallActions.locator('.fav-star'), recallActions.locator('.speak-btn'), vp.width, 0.58)
      await page.getByRole('button', { name: '记住了', exact: true }).click()

      // Report weak-row example keeps favorite + speak on right
      const weakRowToggle = page.locator('.learn-weak-row__toggle').first()
      if (await weakRowToggle.count()) {
        await weakRowToggle.click()
        const weakExample = page.locator('.learn-weak-row__example').first()
        if (await weakExample.count()) {
          await assertFavThenPlayOnRight(
            weakExample.locator('.sentence-fav-btn'),
            weakExample.locator('.speak-btn'),
            vp.width,
            0.55,
          )
        }
      }
      await assertNoHorizontalOverflow(page)

      // Word exposure & spelling recall
      await page.goto('/learn/1/word')
      const wordMain = page.locator('.learn-card__actions')
      await assertFavThenPlayOnRight(wordMain.locator('.fav-star'), wordMain.locator('.speak-btn'), vp.width, 0.58)
      const wordEx = page.locator('.learn-card__ex-actions')
      if (await wordEx.count()) {
        await assertFavThenPlayOnRight(wordEx.locator('.sentence-fav-btn'), wordEx.locator('.speak-btn'), vp.width, 0.58)
      }
      await expect(page.locator('.focus-actions button')).toBeEnabled()
      await page.locator('.focus-actions button').click()
      for (let stage = 0; stage < 2; stage++) {
        await page.locator('.opt').first().click()
        await page.getByRole('button', { name: '确认', exact: true }).click()
        await page.getByRole('button', { name: '继续', exact: true }).click()
      }
      await expect(page.getByText('拼出这个单词')).toBeVisible()
      await assertInRightHalf(page.locator('.learn-card__actions .speak-btn'), vp.width, 0.58)
      await assertNoHorizontalOverflow(page)
    })

    test('CampPhrasebook, CampReport, CampOnboarding lifesavers, and CampDay steps place controls on right', async ({ page }) => {
      await mockApp(page)
      await mockCampEndpoints(page, [])

      // Phrasebook: emergency, lifesavers, day expressions
      await page.goto('/camp/travel/phrasebook')
      for (const phrase of ['I need help right now.', 'Could you speak slowly?', 'Window seat, please.']) {
        const row = page.locator('.row', { hasText: phrase }).first()
        await assertFavThenPlayOnRight(row.locator('.sentence-fav-btn'), row.locator('.speak-btn'), vp.width, 0.55)
      }
      await assertNoHorizontalOverflow(page)

      // Report: weak items
      await page.goto('/camp/travel/report')
      const weakRow = page.locator('.camp-card--flat.row', { hasText: 'Could I switch to a window seat?' }).first()
      await assertFavThenPlayOnRight(weakRow.locator('.sentence-fav-btn'), weakRow.locator('.speak-btn'), vp.width, 0.55)
      await assertNoHorizontalOverflow(page)

      // Onboarding step 4 lifesavers
      await page.goto('/camp/travel/start')
      const lsRow = page.locator('.camp-card--flat.row', { hasText: 'Could you say that again, please?' }).first()
      await assertInRightHalf(lsRow.locator('.speak-btn'), vp.width, 0.55)
      await assertNoHorizontalOverflow(page)

      // CampDay ReviewStep revealed
      await page.goto('/camp/travel/day/1')
      await page.getByRole('button', { name: '想好了，翻看答案' }).click()
      const reviewCard = page.locator('.camp-card')
      await assertFavThenPlayOnRight(
        reviewCard.locator('.sentence-fav-btn'),
        reviewCard.locator('.speak-btn'),
        vp.width,
        0.55,
      )
      await assertNoHorizontalOverflow(page)

      // CampDay ExpressionStep replies
      await page.unroute('**/api/v1/camp/**')
      await mockCampEndpoints(page, ['review'])
      await page.goto('/camp/travel/day/1')
      const replyRow = page.locator('.camp-tip-box--reply .row', { hasText: 'Window or aisle?' }).first()
      await assertFavThenPlayOnRight(replyRow.locator('.sentence-fav-btn'), replyRow.locator('.speak-btn'), vp.width, 0.55)
      await assertNoHorizontalOverflow(page)

      // CampDay RoleplayStep short AI bubble
      await page.unroute('**/api/v1/camp/**')
      await mockCampEndpoints(page, ['review', 'learn', 'listen', 'speak'])
      await page.goto('/camp/travel/day/1')
      const bubbleActions = page.locator('.camp-bubble--ai .camp-bubble__actions').first()
      await assertFavThenPlayOnRight(
        bubbleActions.locator('.sentence-fav-btn'),
        bubbleActions.locator('button').last(),
        vp.width,
        0.55,
      )
      await assertNoHorizontalOverflow(page)
    })

    test('ConversationHistory, Vocab list rows, and Detail WordRow accents keep controls on right', async ({ page }) => {
      await mockApp(page)
      await page.route('**/api/v1/conversation/history/hist-ergo-1', (route) => route.fulfill({
        json: {
          session_id: 'hist-ergo-1',
          provider: 'qwen',
          mode: 'free',
          scenario: null,
          started_at: '2026-12-24T10:00:00Z',
          ended_at: '2026-12-24T10:03:00Z',
          duration_seconds: 180,
          transcript_status: 'ready',
          message_count: 1,
          messages: [
            { role: 'agent', text: 'Hi!', interrupted: false },
          ],
        },
      }))
      await page.route('**/api/v1/conversation/history/hist-ergo-1/recap', (route) => route.fulfill({
        json: { status: 'missing', payload: null, retryable: false, error_code: null },
      }))

      await page.goto('/conversation/history/hist-ergo-1')
      const msgActions = page.locator('.conversation-history-message--agent .conversation-history-message__actions').first()
      await assertFavThenPlayOnRight(
        msgActions.locator('.sentence-fav-btn'),
        msgActions.locator('.speak-btn'),
        vp.width,
        0.55,
      )
      await assertNoHorizontalOverflow(page)

      // Vocab sentence rows
      await page.goto('/vocab?type=sentence')
      const sentenceActions = page.locator('.vocab-list-row__actions').first()
      await assertFavThenPlayOnRight(
        sentenceActions.locator('.sentence-fav-btn'),
        sentenceActions.locator('.speak-btn'),
        vp.width,
        0.55,
      )
      await assertNoHorizontalOverflow(page)

      // Vocab phrase rows
      await page.goto('/vocab?type=phrase')
      const phraseActions = page.locator('.vocab-list-row__actions').first()
      await assertFavThenPlayOnRight(
        phraseActions.locator('.fav-star'),
        phraseActions.locator('.speak-btn'),
        vp.width,
        0.55,
      )
      await assertNoHorizontalOverflow(page)

      // Detail WordRow UK/US accents
      await page.goto('/detail/1')
      await page.getByRole('button', { name: /单词 ·/ }).click()
      const accents = page.locator('.word-row__accents').first()
      await expect(accents).toBeVisible()
      await assertInRightHalf(accents, vp.width, 0.55)
      await assertNoHorizontalOverflow(page)
    })
  })
}
