import { expect, test } from '@playwright/test'
import { content, mockApp } from './fixtures'

test('phrase cards support one-click popup expansion to multi-word phrases and reset', async ({ page }) => {
  await mockApp(page)
  await page.goto('/')
  await page.getByRole('button', { name: '展开', exact: true }).first().click()
  await page.locator('.word-lookup').filter({ hasText: /^For$/ }).first().click()

  const dialog = page.getByRole('dialog', { name: '词典 for', exact: true })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('咖啡师')

  // Expand right to "for here"
  await dialog.getByRole('button', { name: '向右扩展 here' }).click()
  const expandedDialog = page.getByRole('dialog', { name: '词典 for here', exact: true })
  await expect(expandedDialog).toBeVisible()
  await expect(expandedDialog).toContainText('短语释义：for here')

  // Favorite multi-word phrase
  await expandedDialog.getByRole('button', { name: '加入生词本' }).click()
  await expect(expandedDialog.getByRole('button', { name: '已在生词本' })).toBeVisible()

  // Reset back to original word
  await expandedDialog.getByRole('button', { name: '还原初始查词' }).click()
  await expect(page.getByRole('dialog', { name: '词典 for', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '关闭词典', exact: true }).click()
})

test('desktop LearnSession snaps hyphenated double-click and looks up dragged conjunction phrases', async ({ page }) => {
  await mockApp(page)
  await page.route('**/api/v1/learn/session', (route) => route.fulfill({
    json: {
      session_id: 'test-session',
      learn_type: 'phrase',
      theme_zh: content.theme_zh,
      theme_en: content.theme_en,
      total_items: 1,
      batch_size: 1,
      already_completed: false,
      items: [{
        ...content.phrases[0],
        type: 'phrase',
        phrase: 'Please check-in before boarding',
        example_en: 'Call me as soon as you land.',
        example_cn: '你一落地就给我打电话。',
        stage2_quiz: { question: '选择正确释义', options: [{ label: 'A', text: 'x' }, { label: 'B', text: 'y' }], answer: 'A' },
        stage3_quiz: { question: '选择正确释义', options: [{ label: 'A', text: 'x' }, { label: 'B', text: 'y' }], answer: 'A' },
      }],
    },
  }))

  await page.goto('/learn/1/phrase')
  const titleEl = page.locator('.learn-card__en')
  await expect(titleEl).toHaveText('Please check-in before boarding')

  // Double-clicking just the "check" half of "check-in" snaps to the full hyphenated token
  const checkBox = await titleEl.evaluate(() => {
    const node = document.querySelector('.learn-card__en')!.firstChild as Text
    const start = node.textContent!.indexOf('check-in')
    const r = document.createRange()
    r.setStart(node, start)
    r.setEnd(node, start + 5)
    const rect = r.getBoundingClientRect()
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
  })
  await page.mouse.dblclick(checkBox.x, checkBox.y)
  await expect(page.getByRole('dialog', { name: '词典 check-in', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '关闭词典', exact: true }).click()

  // Selecting multi-word conjunction "as soon as" shows floating lookup bubble
  const exEl = page.locator('.learn-card__ex .double-click-lookup')
  await expect(exEl).toHaveText('Call me as soon as you land.')
  await exEl.evaluate(() => {
    const node = document.querySelector('.learn-card__ex .double-click-lookup')!.firstChild as Text
    const text = node.textContent!
    const start = text.indexOf('as soon as')
    const range = document.createRange()
    range.setStart(node, start)
    range.setEnd(node, start + 'as soon as'.length)
    const sel = window.getSelection()!
    sel.removeAllRanges()
    sel.addRange(range)
  })
  await exEl.dispatchEvent('mouseup', { bubbles: true, detail: 1 })

  const bubble = page.getByRole('button', { name: '查询释义 as soon as', exact: true })
  await expect(bubble).toBeVisible()
  await bubble.click()

  const phraseDialog = page.getByRole('dialog', { name: '词典 as soon as', exact: true })
  await expect(phraseDialog).toBeVisible()
  await expect(phraseDialog).toContainText('短语释义：as soon as')
  await phraseDialog.getByRole('button', { name: '加入生词本' }).click()
  await expect(phraseDialog.getByRole('button', { name: '已在生词本' })).toBeVisible()
})

test.describe('mobile touch phrase lookup', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('mobile supports tap-to-expand phrases in detail and selection bubble in LearnSession', async ({ page }) => {
    await mockApp(page)
    await page.goto('/detail/1')
    const card = page.locator('.phrase-card').first()
    await card.getByRole('button', { name: '展开', exact: true }).tap()
    await card.locator('.word-lookup').filter({ hasText: /^here$/ }).first().tap()

    const dialog = page.getByRole('dialog', { name: '词典 here', exact: true })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: '向左扩展 For' }).tap()

    const phraseDialog = page.getByRole('dialog', { name: '词典 for here', exact: true })
    await expect(phraseDialog).toBeVisible()
    const box = await phraseDialog.boundingBox()
    expect(box?.x).toBeGreaterThanOrEqual(0)
    expect((box?.x || 0) + (box?.width || 0)).toBeLessThanOrEqual(390)
    await phraseDialog.getByRole('button', { name: '关闭词典' }).tap()

    // Custom touch lookup in LearnSession disables OS callout/selection and supports tap + touch drag
    await page.route('**/api/v1/learn/session', (route) => route.fulfill({
      json: {
        session_id: 'test-session-mobile',
        learn_type: 'phrase',
        theme_zh: content.theme_zh,
        theme_en: content.theme_en,
        total_items: 1,
        batch_size: 1,
        already_completed: false,
        items: [{
          ...content.phrases[0],
          type: 'phrase',
          phrase: 'Please check-in before boarding',
          example_en: 'Call me as soon as you land.',
          example_cn: '你一落地就给我打电话。',
          stage2_quiz: { question: '选择正确释义', options: [{ label: 'A', text: 'x' }, { label: 'B', text: 'y' }], answer: 'A' },
          stage3_quiz: { question: '选择正确释义', options: [{ label: 'A', text: 'x' }, { label: 'B', text: 'y' }], answer: 'A' },
        }],
      },
    }))

    await page.goto('/learn/1/phrase')
    const exEl = page.locator('.learn-card__ex .double-click-lookup')
    await expect(exEl).toHaveText('Call me as soon as you land.')
    const cssGuards = await exEl.evaluate((el) => {
      const style = getComputedStyle(el)
      return {
        userSelect: style.userSelect || (style as unknown as { webkitUserSelect?: string }).webkitUserSelect,
      }
    })
    expect(cssGuards.userSelect).toBe('none')

    // Single tap opens DictPopup cleanly without triggering native selection
    await exEl.locator('[data-lookup-idx="3"]').tap()
    const tapDialog = page.getByRole('dialog', { name: '词典 soon', exact: true })
    await expect(tapDialog).toBeVisible()
    await tapDialog.getByRole('button', { name: '关闭词典' }).tap()

    // Long-press on "as" + drag to second "as" selects "as soon as" via custom highlight without OS selection
    const points = await exEl.evaluate(() => {
      const start = document.querySelector('.learn-card__ex [data-lookup-idx="2"]')!.getBoundingClientRect()
      const end = document.querySelector('.learn-card__ex [data-lookup-idx="4"]')!.getBoundingClientRect()
      return {
        sx: start.left + start.width / 2,
        sy: start.top + start.height / 2,
        ex: end.left + end.width / 2,
        ey: end.top + end.height / 2,
      }
    })
    await exEl.evaluate((el, p) => {
      const startTarget = document.elementFromPoint(p.sx, p.sy)!
      const mkTouch = (x: number, y: number, target: Element) => new Touch({
        identifier: 1,
        target,
        clientX: x,
        clientY: y,
        pageX: x,
        pageY: y,
      })
      startTarget.dispatchEvent(new TouchEvent('touchstart', {
        bubbles: true,
        cancelable: true,
        touches: [mkTouch(p.sx, p.sy, startTarget)],
        targetTouches: [mkTouch(p.sx, p.sy, startTarget)],
        changedTouches: [mkTouch(p.sx, p.sy, startTarget)],
      }))
      ;(window as typeof window & { __touchSelectionTarget?: unknown }).__touchSelectionTarget = { startTarget, el, p }
    }, points)

    await page.waitForTimeout(280)
    await expect(exEl.locator('[data-lookup-idx="2"].is-selecting-word')).toHaveCount(1)

    await page.evaluate(() => {
      const { startTarget, p } = (window as typeof window & {
        __touchSelectionTarget: { startTarget: Element; p: { sx: number; sy: number; ex: number; ey: number } }
      }).__touchSelectionTarget
      const mkTouch = (x: number, y: number, target: Element) => new Touch({
        identifier: 1,
        target,
        clientX: x,
        clientY: y,
        pageX: x,
        pageY: y,
      })
      startTarget.dispatchEvent(new TouchEvent('touchmove', {
        bubbles: true,
        cancelable: true,
        touches: [mkTouch(p.ex, p.ey, startTarget)],
        targetTouches: [mkTouch(p.ex, p.ey, startTarget)],
        changedTouches: [mkTouch(p.ex, p.ey, startTarget)],
      }))
      startTarget.dispatchEvent(new TouchEvent('touchend', {
        bubbles: true,
        cancelable: true,
        touches: [],
        targetTouches: [],
        changedTouches: [mkTouch(p.ex, p.ey, startTarget)],
      }))
    })

    const learnDialog = page.getByRole('dialog', { name: '词典 as soon as', exact: true })
    await expect(learnDialog).toBeVisible()
    const nativeSelectedText = await page.evaluate(() => window.getSelection()?.toString() ?? '')
    expect(nativeSelectedText).toBe('')
    const learnBox = await learnDialog.boundingBox()
    expect(learnBox?.x).toBeGreaterThanOrEqual(0)
    expect((learnBox?.x || 0) + (learnBox?.width || 0)).toBeLessThanOrEqual(390)
  })
})
