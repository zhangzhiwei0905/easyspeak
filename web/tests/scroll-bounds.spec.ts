import { expect, test, type Page } from '@playwright/test'
import { mockApp } from './fixtures'

interface BoundsIssue {
  selector: string
  top: number
  bottom: number
  safeTop: number
  bottomLimit: number
}

async function mockCampRoutes(page: Page) {
  await page.route('**/api/v1/camp/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname.replace('/api/v1/camp', '')
    const json = (data: unknown) => route.fulfill({ json: data })
    const enrollment = {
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
    }
    if (pathname === '/me') {
      return json({
        visible: true,
        camps: [{
          slug: 'travel',
          title: '出国旅行 7 天打卡营',
          subtitle: '7 天搞定 7 个关键场景',
          price_cents: 0,
          original_price_cents: 990,
          enrollment,
        }],
      })
    }
    if (pathname === '/travel') {
      return json({
        slug: 'travel',
        title: '出国旅行 7 天打卡营',
        subtitle: '7 天，每天约 15 分钟，独立搞定出国旅行的 7 个关键场景',
        content_version: 'travel-v1',
        price_cents: 0,
        original_price_cents: 990,
        window_days: 7,
        makeup_extend_days: 3,
        syllabus: Array.from({ length: 7 }, (_, i) => ({
          day: i + 1,
          title: `Day ${i + 1} 场景演练`,
          icon: '✈️',
          subtitle: '核心表达与实战角色扮演',
          can_do: '能独立完成该场景对话',
        })),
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
        enrollment: null,
      })
    }
    if (pathname === '/travel/home') {
      return json({
        enrollment,
        destinations: [{ key: 'London', label_zh: '伦敦' }],
        depart_windows: [{ key: '1m', label_zh: '1 个月内' }],
        days: Array.from({ length: 7 }, (_, i) => ({
          day: i + 1,
          title: `Day ${i + 1} 场景`,
          icon: '✈️',
          subtitle: '核心表达与角色扮演',
          can_do: '',
          state: i === 0 ? 'today' : 'locked',
          steps_done: i === 0 ? ['review', 'learn', 'listen', 'speak'] : [],
          total_steps: 6,
          score: null,
          completed_at: null,
        })),
        expires_on: '2026-12-23',
        days_left: 7,
        makeup_available: false,
        rules_zh: ['7 天内完成 7 课即可结营'],
      })
    }
    if (pathname === '/travel/days/1') {
      return json({
        enrollment,
        content: {
          day: 1,
          title: '机场：值机、安检、登机',
          icon: '✈️',
          subtitle: '值机 · 选座',
          can_do: '能独立办完值机、选座、托运行李',
          roleplay: {
            ai_role: '值机员',
            user_role: '旅客',
            setting: '机场值机柜台',
            opening_line: 'Good morning! Where are you flying today?',
            tasks: [{ id: 't1', label_zh: '完成值机并选靠窗座位' }],
            complication: { after_user_turn: 1, instruction_en: 'Delay', label_zh: '航班延误' },
            lifesaver_hint: '听不清时可用 Could you say that again?',
          },
        },
        progress: { day: 1, steps: {}, steps_done: ['review', 'learn', 'listen', 'speak'], completed_at: null, score: null, attempts: {} },
        retake_allowed: false,
      })
    }
    if (pathname === '/travel/roleplay/start') {
      return json({
        session_id: 'rp-bounds',
        day: 1,
        opening: 'Good morning! Where are you flying today?',
        tasks: [{ id: 't1', label_zh: '完成值机并选靠窗座位' }, { id: 't2', label_zh: '确认登机口号' }],
        lifesaver_hint: '听不清时可用 Could you say that again?',
        max_user_turns: 12,
      })
    }
    return json({})
  })
}

async function mockAdminRoutes(page: Page) {
  await page.route('**/api/v1/admin/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname
    if (pathname.endsWith('/ai/config')) return route.fulfill({ json: { provider: 'gemini', api_key: '***' } })
    if (pathname.endsWith('/feedback/unread-summary')) return route.fulfill({ json: { pending_count: 0, unread_admin_count: 0 } })
    if (pathname.endsWith('/users/new-summary')) return route.fulfill({ json: { new_count: 0 } })
    return route.fulfill({ json: { items: [], total: 0, page: 1, pages: 1, size: 20 } })
  })
}

async function mockConversationSdk(page: Page) {
  await page.route('**/src/lib/elevenLabsConversation.ts*', async (route) => {
    const source = await page.request.get('/src/pages/Conversation.tsx')
    const reactPath = (await source.text()).match(/from "(\/node_modules\/\.vite\/deps\/react\.js[^"]*)"/)?.[1]
    if (!reactPath) throw new Error('Could not locate the app React module')
    await route.fulfill({
      contentType: 'application/javascript',
      body: `
        import React from ${JSON.stringify(reactPath)};
        const { useState, useRef, useCallback } = React;
        export function ConversationProvider({ children }) { return children; }
        export function useConversation(callbacks) {
          const callbacksRef = useRef(callbacks);
          callbacksRef.current = callbacks;
          const [status, setStatus] = useState('disconnected');
          const [isMuted, setMuted] = useState(false);
          const startSession = useCallback(() => {
            setMuted(false);
            setStatus('connected');
            callbacksRef.current.onConnect({ conversationId: 'bounds-conv' });
          }, []);
          const endSession = useCallback(() => {
            setStatus('disconnected');
            callbacksRef.current.onDisconnect({ reason: 'user' });
          }, []);
          window.voice = {
            message: (message, source, event_id) => callbacksRef.current.onMessage({ message, source, event_id }),
          };
          return { status, isMuted, isSpeaking: false, setMuted, startSession, endSession };
        }
      `,
    })
  })
  await page.route('**/api/v1/conversation/sessions', (route) => route.fulfill({
    json: {
      version: 1,
      session_id: 'bounds-conv',
      provider: 'elevenlabs',
      connection: { type: 'elevenlabs_webrtc', token: 'test-token', conversation_id: 'bounds-conv' },
      balance_seconds: 900,
      session_limit_seconds: 600,
    },
  }))
  await page.route('**/api/v1/conversation/sessions/terminate', (route) => route.fulfill({
    json: { session_id: 'bounds-conv', provider: 'elevenlabs', application_state: 'revoked', transport_state: 'confirmed', settlement_state: 'settled' },
  }))
}

async function assertScrollBounds(
  page: Page,
  contextLabel: string,
  safeInsets: { top: number; bottom: number } = { top: 0, bottom: 0 },
) {
  const result = await page.evaluate(({ safeTop, safeBottom }) => {
    const rootOverflowY = document.documentElement.scrollHeight - window.innerHeight
    const rootOverflowX = document.documentElement.scrollWidth - window.innerWidth
    const isDesktop = window.innerWidth >= 768
    const issues: BoundsIssue[] = []

    const isVisible = (el: Element | null): el is HTMLElement => {
      if (!(el instanceof HTMLElement)) return false
      const st = getComputedStyle(el)
      if (st.display === 'none' || st.visibility === 'hidden') return false
      const r = el.getBoundingClientRect()
      return r.width > 0 && r.height > 0
    }

    const tabbar = document.querySelector('.tabbar')
    const focusActions = document.querySelector('.focus-actions')
    const campFoot = document.querySelector('.camp-sticky-foot')
    const roleplayComposer = document.querySelector('.camp-roleplay__composer')
    const campHead = document.querySelector('.camp-day-head')
    const roleplayTasks = document.querySelector('.camp-roleplay__tasks')

    const scrollRootEl = Array.from(document.querySelectorAll<HTMLElement>('[data-scroll-root="true"]')).filter(isVisible)
    for (const el of scrollRootEl) {
      const r = el.getBoundingClientRect()
      const st = getComputedStyle(el)
      if (st.overflowY === 'hidden') continue
      let minTop = isDesktop ? 0 : safeTop
      let maxBottom = isDesktop ? window.innerHeight : window.innerHeight - safeBottom
      if (el.classList.contains('app-main') && !isDesktop && isVisible(tabbar)) {
        maxBottom = Math.min(maxBottom, tabbar.getBoundingClientRect().top)
      }
      if (el.classList.contains('focus-page__scroll') && isVisible(focusActions)) {
        maxBottom = Math.min(window.innerHeight, focusActions.getBoundingClientRect().top)
      }
      if (el.classList.contains('camp-scroll')) {
        minTop = Math.max(minTop, isVisible(campHead) ? campHead.getBoundingClientRect().bottom : safeTop)
        maxBottom = isVisible(campFoot) ? campFoot.getBoundingClientRect().top : window.innerHeight - safeBottom
      }
      if (r.top < minTop - 1 || r.bottom > maxBottom + 1) {
        issues.push({
          selector: el.className || el.tagName,
          top: Math.round(r.top * 10) / 10,
          bottom: Math.round(r.bottom * 10) / 10,
          safeTop: Math.round(minTop * 10) / 10,
          bottomLimit: Math.round(maxBottom * 10) / 10,
        })
      }
    }

    const chatLog = document.querySelector('.camp-chat-log')
    if (isVisible(chatLog)) {
      const r = chatLog.getBoundingClientRect()
      const minTop = isVisible(roleplayTasks) ? roleplayTasks.getBoundingClientRect().bottom : safeTop
      const maxBottom = isVisible(roleplayComposer) ? roleplayComposer.getBoundingClientRect().top : window.innerHeight - safeBottom
      if (r.top < minTop - 1 || r.bottom > maxBottom + 1) {
        issues.push({
          selector: '.camp-chat-log',
          top: Math.round(r.top * 10) / 10,
          bottom: Math.round(r.bottom * 10) / 10,
          safeTop: Math.round(minTop * 10) / 10,
          bottomLimit: Math.round(maxBottom * 10) / 10,
        })
      }
    }

    const transcript = document.querySelector('.conversation-transcript')
    if (isVisible(transcript)) {
      const r = transcript.getBoundingClientRect()
      const minTop = isDesktop ? 0 : safeTop
      const maxBottom = !isDesktop && isVisible(tabbar)
        ? tabbar.getBoundingClientRect().top
        : window.innerHeight - safeBottom
      if (r.top < minTop - 1 || r.bottom > maxBottom + 1) {
        issues.push({
          selector: '.conversation-transcript',
          top: Math.round(r.top * 10) / 10,
          bottom: Math.round(r.bottom * 10) / 10,
          safeTop: Math.round(minTop * 10) / 10,
          bottomLimit: Math.round(maxBottom * 10) / 10,
        })
      }
    }

    const awardsDialog = document.querySelector('.achievement-awards-dialog')
    const awardsContent = document.querySelector('.achievement-awards-dialog__content')
    if (isVisible(awardsDialog) && isVisible(awardsContent)) {
      const dr = awardsDialog.getBoundingClientRect()
      const cr = awardsContent.getBoundingClientRect()
      if (cr.top < dr.top - 1 || cr.bottom > dr.bottom + 1) {
        issues.push({
          selector: '.achievement-awards-dialog__content',
          top: Math.round(cr.top * 10) / 10,
          bottom: Math.round(cr.bottom * 10) / 10,
          safeTop: Math.round(dr.top * 10) / 10,
          bottomLimit: Math.round(dr.bottom * 10) / 10,
        })
      }
    }

    return { rootOverflowY, rootOverflowX, issues }
  }, { safeTop: safeInsets.top, safeBottom: safeInsets.bottom })

  expect(result.rootOverflowY, `${contextLabel} root scrollHeight overflow`).toBeLessThanOrEqual(1)
  expect(result.rootOverflowX, `${contextLabel} root scrollWidth overflow`).toBeLessThanOrEqual(1)
  expect(result.issues, `${contextLabel} container bounds issues`).toEqual([])
}

const ROUTES = [
  '/',
  '/library',
  '/practice/review',
  '/practice/quiz',
  '/practice/speaking',
  '/practice/camp',
  '/vocab',
  '/profile',
  '/settings',
  '/conversation',
  '/learn/1/phrase',
  '/quiz-play?mode=theme',
  '/camp/travel',
  '/camp/travel/home',
  '/camp/travel/day/1',
  '/admin',
] as const

const VIEWPORTS = [
  { name: '360x640', width: 360, height: 640, top: 0, bottom: 0 },
  { name: '390x844-safe', width: 390, height: 844, top: 59, bottom: 34 },
  { name: '768x1024', width: 768, height: 1024, top: 0, bottom: 0 },
  { name: '1440x900', width: 1440, height: 900, top: 0, bottom: 0 },
] as const

for (const vp of VIEWPORTS) {
  test(`scrollbars remain bounded across core routes at ${vp.name}`, async ({ page }) => {
    await mockApp(page)
    await mockCampRoutes(page)
    await mockAdminRoutes(page)
    await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'workspace-test'))
    await page.setViewportSize({ width: vp.width, height: vp.height })

    for (const route of ROUTES) {
      await page.goto(route)
      await page.waitForLoadState('domcontentloaded')
      if (vp.top > 0 || vp.bottom > 0) {
        await page.evaluate(({ top, bottom }) => {
          document.documentElement.style.setProperty('--sat', `${top}px`)
          document.documentElement.style.setProperty('--sab', `${bottom}px`)
        }, { top: vp.top, bottom: vp.bottom })
      }
      if (route === '/camp/travel/day/1') {
        await expect(page.locator('.camp-roleplay__tasks')).toBeVisible()
      } else if (route === '/camp/travel') {
        await expect(page.locator('.camp-sticky-foot')).toBeVisible()
      } else if (route === '/camp/travel/home') {
        await expect(page.locator('.camp-route')).toBeVisible()
      } else if (route === '/learn/1/phrase') {
        await expect(page.locator('.learn-card')).toBeVisible()
      } else if (route.startsWith('/quiz-play')) {
        await expect(page.locator('.quiz-card-main')).toBeVisible()
      } else if (route === '/admin') {
        await expect(page.locator('.admin-sidebar')).toBeVisible()
      } else {
        await expect(page.locator('.page')).toBeVisible()
      }
      await assertScrollBounds(page, `${vp.name} ${route}`, { top: vp.top, bottom: vp.bottom })
    }
  })
}

test('scrollbars remain bounded with FeedbackReplyBanner and active Conversation transcript', async ({ page }) => {
  await mockApp(page)
  await mockConversationSdk(page)
  await page.route('**/api/v1/feedback/unread', (route) => route.fulfill({
    json: {
      unread_count: 1,
      unread_threads: 1,
      latest_feedback_id: 1,
      latest_status: 'replied',
      latest_reward_seconds: 0,
      latest_preview: '管理员已回复你的反馈',
      latest_at: '2026-12-22T02:00:00Z',
    },
  }))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--sat', '59px')
    document.documentElement.style.setProperty('--sab', '34px')
  })
  await expect(page.locator('.feedback-reply-banner')).toBeVisible()
  await assertScrollBounds(page, '390x844-safe / + FeedbackReplyBanner', { top: 59, bottom: 34 })

  await page.goto('/conversation')
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--sat', '59px')
    document.documentElement.style.setProperty('--sab', '34px')
  })
  await page.getByRole('button', { name: '开始对话' }).click()
  await expect(page.locator('.conversation-transcript')).toBeVisible()
  await page.evaluate(() => {
    const voice = Reflect.get(window, 'voice')
    for (let i = 1; i <= 20; i++) {
      voice.message(`Line ${i}: enough text to make the transcript scroll cleanly inside bounds.`, i % 2 ? 'ai' : 'user', i)
    }
  })
  await expect(page.locator('.conversation-line')).toHaveCount(20)
  await assertScrollBounds(page, '390x844-safe /conversation active + banner', { top: 59, bottom: 34 })
  await page.getByRole('button', { name: '结束对话', exact: true }).click()
})

test('achievement awards dialog content scrolls strictly inside dialog frame on desktop', async ({ page }) => {
  await mockApp(page)
  const awards = Array.from({ length: 12 }, (_, i) => ({
    id: `award_${i + 1}`,
    name: `成就徽章 ${i + 1}`,
    desc: '完成阶段性学习目标，保持每日练习节奏。',
    category: 'learning',
    category_zh: '学习成长',
    icon: '',
    unlocked: true,
    unlocked_at: '2026-12-22T02:00:00Z',
    progress: 1,
    target: 1,
    suffix: '次',
  }))
  await page.route('**/api/v1/learn/progress', (route) => route.fulfill({
    json: { ok: true, achievement_feedback: { newly_unlocked: awards, daily_completed: true, active_streak_days: 5 } },
  }))
  await page.route('**/api/v1/learn/report', (route) => route.fulfill({
    json: { study_streak: 5, total_study_days: 5, daily_completed: true, message: '已保存' },
  }))

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/learn/1/word')
  await page.getByRole('button', { name: '继续', exact: true }).click()
  for (let stage = 0; stage < 2; stage++) {
    await page.locator('.opt').filter({ hasText: '咖啡师' }).click()
    await page.locator('.focus-actions button').click()
    await page.locator('.focus-actions button').click()
  }
  await page.getByRole('button', { name: '揭示答案', exact: true }).click()
  await page.getByRole('button', { name: '记住了', exact: true }).click()

  await expect(page.getByRole('button', { name: '查看成就', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '查看成就', exact: true }).click()
  const dialog = page.locator('.achievement-awards-dialog')
  await expect(dialog).toBeVisible()
  await assertScrollBounds(page, '1440x900 achievement-awards-dialog')
})
