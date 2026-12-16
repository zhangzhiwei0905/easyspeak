import type { ConversationRecapPayload } from '../../types/api'
import {
  drawPill,
  drawStickerCard,
  measurePillWidth,
  roundedRectPath,
} from './layout'
import {
  BUBBLE_PALETTE,
  CARD_FONT_FAMILY,
  CARD_HEIGHT,
  CARD_INNER_WIDTH,
  CARD_PAD_BOTTOM,
  CARD_PAD_X,
  CARD_PAD_TOP,
  CARD_WIDTH,
  buildRecapFilename,
  expressionTagLabel,
  formatRecapDuration,
  variantBadgeLabel,
  type RenderedRecapCard,
} from './model'
import { findHighlightRanges, wrapText } from './text'

function drawDecorBackground(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = BUBBLE_PALETTE.cream
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT)

  // Soft decorative geometric bubbles inspired by the 01-bubble demo.
  const bubbles: { x: number; y: number; r: number; color: string; alpha: number }[] = [
    { x: 980, y: 120, r: 120, color: BUBBLE_PALETTE.mint, alpha: 0.35 },
    { x: 86, y: 270, r: 74, color: BUBBLE_PALETTE.amber, alpha: 0.35 },
    { x: 960, y: 1090, r: 95, color: BUBBLE_PALETTE.pink, alpha: 0.24 },
    { x: 110, y: 1190, r: 62, color: BUBBLE_PALETTE.violet, alpha: 0.12 },
  ]
  for (const b of bubbles) {
    ctx.save()
    ctx.globalAlpha = b.alpha
    ctx.fillStyle = b.color
    ctx.beginPath()
    ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }
}

function drawHighlightedTextBlock(
  ctx: CanvasRenderingContext2D,
  lines: string[],
  x: number,
  startY: number,
  lineHeight: number,
  font: string,
  color: string,
  highlights: string[],
  highlightColor: string,
): number {
  ctx.save()
  ctx.font = font
  ctx.textBaseline = 'top'
  let y = startY
  for (const line of lines) {
    const ranges = findHighlightRanges(line, highlights)
    for (const range of ranges) {
      const prefixW = ctx.measureText(line.slice(0, range.start)).width
      const spanW = ctx.measureText(line.slice(range.start, range.end)).width
      ctx.fillStyle = highlightColor
      roundedRectPath(ctx, x + prefixW - 4, y + lineHeight * 0.56, spanW + 8, lineHeight * 0.34, 6)
      ctx.fill()
    }
    ctx.fillStyle = color
    ctx.fillText(line, x, y)
    y += lineHeight
  }
  ctx.restore()
  return y
}

function drawSimpleTextBlock(
  ctx: CanvasRenderingContext2D,
  lines: string[],
  x: number,
  startY: number,
  lineHeight: number,
  font: string,
  color: string,
): number {
  ctx.save()
  ctx.font = font
  ctx.fillStyle = color
  ctx.textBaseline = 'top'
  let y = startY
  for (const line of lines) {
    ctx.fillText(line, x, y)
    y += lineHeight
  }
  ctx.restore()
  return y
}

async function waitForFonts(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts?.ready) return
  await Promise.race([
    document.fonts.ready.then(() => undefined).catch(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, 350)),
  ])
}

async function canvasToBlobAndUrl(canvas: HTMLCanvasElement): Promise<{ blob: Blob; dataUrl: string }> {
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((out) => resolve(out), 'image/png')
  })
  const dataUrl = canvas.toDataURL('image/png')
  if (blob) return { blob, dataUrl }
  const binary = atob(dataUrl.split(',')[1] || '')
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return { blob: new Blob([bytes], { type: 'image/png' }), dataUrl }
}

export async function renderRecapCard(payload: ConversationRecapPayload): Promise<RenderedRecapCard> {
  await waitForFonts()
  const canvas = document.createElement('canvas')
  canvas.width = CARD_WIDTH
  canvas.height = CARD_HEIGHT
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D context unavailable')

  drawDecorBackground(ctx)

  const x = CARD_PAD_X
  const footerTop = CARD_HEIGHT - CARD_PAD_BOTTOM - 56
  let cursorY = CARD_PAD_TOP

  // Header badge row.
  const badgeFont = `700 22px ${CARD_FONT_FAMILY}`
  const metaFont = `600 21px ${CARD_FONT_FAMILY}`
  const mainBadgeW = drawPill(ctx, {
    x,
    y: cursorY,
    label: variantBadgeLabel(payload.variant),
    fill: BUBBLE_PALETTE.violet,
    textColor: BUBBLE_PALETTE.paper,
    borderColor: BUBBLE_PALETTE.outline,
    font: badgeFont,
    height: 46,
    padX: 22,
  })

  const durationText = formatRecapDuration(payload.duration_seconds)
  const rightLabels = [payload.date, durationText].filter(Boolean)
  let rightX = CARD_WIDTH - CARD_PAD_X
  for (let i = rightLabels.length - 1; i >= 0; i--) {
    const label = rightLabels[i]
    const w = measurePillWidth(ctx, label, metaFont, 18)
    rightX -= w
    if (rightX > x + mainBadgeW + 14) {
      drawPill(ctx, {
        x: rightX,
        y: cursorY,
        label,
        fill: i === 0 ? BUBBLE_PALETTE.mintSoft : BUBBLE_PALETTE.amberSoft,
        textColor: BUBBLE_PALETTE.ink,
        borderColor: BUBBLE_PALETTE.outline,
        font: metaFont,
        height: 44,
        padX: 18,
      })
      rightX -= 10
    }
  }
  cursorY += 66

  // Mode / scenario subtitle line.
  const themeText = payload.mode === 'topic' && payload.theme
    ? `场景实战 · ${payload.theme}`
    : payload.correction_mode === 'coach'
      ? '自由对话 · 实时教练模式'
      : '自由对话 · 沉浸畅聊模式'
  ctx.save()
  ctx.font = `700 24px ${CARD_FONT_FAMILY}`
  ctx.fillStyle = BUBBLE_PALETTE.muted
  ctx.textBaseline = 'top'
  ctx.fillText(themeText, x + 2, cursorY)
  ctx.restore()
  cursorY += 44

  const padInner = 34
  const contentWidth = CARD_INNER_WIDTH - padInner * 2

  if (payload.variant === 'coach' && payload.coach) {
    // 1. Comparison bubble: You said -> Better
    const labelFont = `700 21px ${CARD_FONT_FAMILY}`
    const saidFont = `600 27px ${CARD_FONT_FAMILY}`
    const betterFont = `800 34px ${CARD_FONT_FAMILY}`
    const noteFont = `500 23px ${CARD_FONT_FAMILY}`

    ctx.font = saidFont
    const saidWrap = wrapText(ctx, payload.coach.you_said, contentWidth, 3)
    ctx.font = betterFont
    const betterWrap = wrapText(ctx, payload.coach.better, contentWidth, 3)
    ctx.font = noteFont
    const noteWrap = wrapText(ctx, payload.coach.note, contentWidth, 3)

    const cardH =
      padInner * 2
      + 42 + saidWrap.lines.length * 38 + 18
      + 42 + betterWrap.lines.length * 46 + 14
      + noteWrap.lines.length * 32

    drawStickerCard(ctx, x, cursorY, CARD_INNER_WIDTH, cardH, {
      fill: BUBBLE_PALETTE.paper,
      tail: true,
    })

    let innerY = cursorY + padInner
    drawPill(ctx, {
      x: x + padInner,
      y: innerY,
      label: '你刚才说',
      fill: BUBBLE_PALETTE.pinkSoft,
      borderColor: BUBBLE_PALETTE.outline,
      font: labelFont,
      height: 36,
      padX: 16,
    })
    innerY += 46
    innerY = drawSimpleTextBlock(ctx, saidWrap.lines, x + padInner, innerY, 38, saidFont, BUBBLE_PALETTE.muted)
    innerY += 16

    drawPill(ctx, {
      x: x + padInner,
      y: innerY,
      label: '更自然表达',
      fill: BUBBLE_PALETTE.mint,
      borderColor: BUBBLE_PALETTE.outline,
      font: labelFont,
      height: 36,
      padX: 16,
    })
    innerY += 46
    innerY = drawHighlightedTextBlock(
      ctx,
      betterWrap.lines,
      x + padInner,
      innerY,
      46,
      betterFont,
      BUBBLE_PALETTE.ink,
      payload.headline.highlights || [],
      BUBBLE_PALETTE.mint,
    )
    innerY += 10
    drawSimpleTextBlock(ctx, noteWrap.lines, x + padInner, innerY, 32, noteFont, BUBBLE_PALETTE.muted)
    cursorY += cardH + 34
  } else if (payload.variant === 'light') {
    const tagFont = `700 21px ${CARD_FONT_FAMILY}`
    const quoteFont = `600 26px ${CARD_FONT_FAMILY}`
    const enFont = `800 35px ${CARD_FONT_FAMILY}`
    const zhFont = `500 24px ${CARD_FONT_FAMILY}`

    const baseQuote = payload.light?.based_on || ''
    ctx.font = quoteFont
    const quoteWrap = baseQuote ? wrapText(ctx, `“${baseQuote}”`, contentWidth, 2) : { lines: [], truncated: false }
    ctx.font = enFont
    const enWrap = wrapText(ctx, payload.headline.en, contentWidth, 3)
    ctx.font = zhFont
    const zhWrap = wrapText(ctx, payload.headline.zh, contentWidth, 2)

    const cardH =
      padInner * 2
      + 46
      + (quoteWrap.lines.length ? quoteWrap.lines.length * 36 + 14 : 0)
      + enWrap.lines.length * 46
      + 12
      + zhWrap.lines.length * 34

    drawStickerCard(ctx, x, cursorY, CARD_INNER_WIDTH, cardH, {
      fill: BUBBLE_PALETTE.paper,
      tail: true,
    })
    let innerY = cursorY + padInner
    drawPill(ctx, {
      x: x + padInner,
      y: innerY,
      label: '今天开口迈出了这一步',
      fill: BUBBLE_PALETTE.amber,
      borderColor: BUBBLE_PALETTE.outline,
      font: tagFont,
      height: 38,
      padX: 16,
    })
    innerY += 50
    if (quoteWrap.lines.length) {
      innerY = drawSimpleTextBlock(ctx, quoteWrap.lines, x + padInner, innerY, 36, quoteFont, BUBBLE_PALETTE.muted)
      innerY += 14
    }
    innerY = drawHighlightedTextBlock(
      ctx,
      enWrap.lines,
      x + padInner,
      innerY,
      46,
      enFont,
      BUBBLE_PALETTE.ink,
      payload.headline.highlights || [],
      BUBBLE_PALETTE.mint,
    )
    innerY += 10
    drawSimpleTextBlock(ctx, zhWrap.lines, x + padInner, innerY, 34, zhFont, BUBBLE_PALETTE.muted)
    cursorY += cardH + 34
  } else {
    // 'full' & 'open_mic' hero speech bubble
    const tagFont = `700 21px ${CARD_FONT_FAMILY}`
    const enFont = `800 38px ${CARD_FONT_FAMILY}`
    const zhFont = `500 24px ${CARD_FONT_FAMILY}`

    ctx.font = enFont
    const enWrap = wrapText(ctx, payload.headline.en, contentWidth, 3)
    ctx.font = zhFont
    const zhWrap = wrapText(ctx, payload.headline.zh, contentWidth, 2)

    const cardH = padInner * 2 + 48 + enWrap.lines.length * 48 + 12 + zhWrap.lines.length * 34
    drawStickerCard(ctx, x, cursorY, CARD_INNER_WIDTH, cardH, {
      fill: payload.variant === 'open_mic' ? BUBBLE_PALETTE.violetSoft : BUBBLE_PALETTE.paper,
      tail: true,
    })

    let innerY = cursorY + padInner
    drawPill(ctx, {
      x: x + padInner,
      y: innerY,
      label: payload.variant === 'open_mic' ? '热身顺口句' : '今日核心表达',
      fill: payload.variant === 'open_mic' ? BUBBLE_PALETTE.mint : BUBBLE_PALETTE.amber,
      borderColor: BUBBLE_PALETTE.outline,
      font: tagFont,
      height: 38,
      padX: 16,
    })
    innerY += 52
    innerY = drawHighlightedTextBlock(
      ctx,
      enWrap.lines,
      x + padInner,
      innerY,
      48,
      enFont,
      BUBBLE_PALETTE.ink,
      payload.headline.highlights || [],
      BUBBLE_PALETTE.mint,
    )
    innerY += 10
    drawSimpleTextBlock(ctx, zhWrap.lines, x + padInner, innerY, 34, zhFont, BUBBLE_PALETTE.muted)
    cursorY += cardH + 34
  }

  // Secondary cards bounded strictly above footerTop.
  if (payload.variant === 'open_mic' && payload.starters.length) {
    const numFont = `800 20px ${CARD_FONT_FAMILY}`
    const stEnFont = `700 28px ${CARD_FONT_FAMILY}`
    const stZhFont = `500 22px ${CARD_FONT_FAMILY}`

    for (let i = 0; i < Math.min(3, payload.starters.length); i++) {
      const starter = payload.starters[i]
      ctx.font = stEnFont
      const enWrap = wrapText(ctx, starter.en, contentWidth - 70, 2)
      ctx.font = stZhFont
      const zhWrap = wrapText(ctx, starter.zh, contentWidth - 70, 1)
      const h = 24 * 2 + enWrap.lines.length * 36 + 8 + zhWrap.lines.length * 30
      if (cursorY + h > footerTop - 16) break
      drawStickerCard(ctx, x, cursorY, CARD_INNER_WIDTH, h, {
        fill: BUBBLE_PALETTE.paper,
        radius: 22,
        shadowOffset: 5,
      })
      drawPill(ctx, {
        x: x + 26,
        y: cursorY + 26,
        label: `0${i + 1}`,
        fill: i === 0 ? BUBBLE_PALETTE.amber : i === 1 ? BUBBLE_PALETTE.mint : BUBBLE_PALETTE.pinkSoft,
        borderColor: BUBBLE_PALETTE.outline,
        font: numFont,
        height: 38,
        padX: 14,
      })
      const textX = x + 98
      let iy = cursorY + 24
      iy = drawSimpleTextBlock(ctx, enWrap.lines, textX, iy, 36, stEnFont, BUBBLE_PALETTE.ink)
      iy += 6
      drawSimpleTextBlock(ctx, zhWrap.lines, textX, iy, 30, stZhFont, BUBBLE_PALETTE.muted)
      cursorY += h + 18
    }
  } else {
    const exprTagFont = `700 19px ${CARD_FONT_FAMILY}`
    const exprEnFont = `700 29px ${CARD_FONT_FAMILY}`
    const exprZhFont = `500 22px ${CARD_FONT_FAMILY}`

    for (let i = 0; i < Math.min(2, payload.expressions.length); i++) {
      const expr = payload.expressions[i]
      ctx.font = exprEnFont
      const enWrap = wrapText(ctx, expr.en, contentWidth, 2)
      ctx.font = exprZhFont
      const zhWrap = wrapText(ctx, expr.zh, contentWidth, 2)
      const h = 24 * 2 + 40 + enWrap.lines.length * 38 + 6 + zhWrap.lines.length * 30
      if (cursorY + h > footerTop - 16) break
      drawStickerCard(ctx, x, cursorY, CARD_INNER_WIDTH, h, {
        fill: i === 0 ? BUBBLE_PALETTE.mintSoft : BUBBLE_PALETTE.paper,
        radius: 24,
        shadowOffset: 5,
      })
      let iy = cursorY + 24
      drawPill(ctx, {
        x: x + 28,
        y: iy,
        label: expressionTagLabel(expr.source_type),
        fill: expr.source_type === 'scene' ? BUBBLE_PALETTE.amber : BUBBLE_PALETTE.paper,
        borderColor: BUBBLE_PALETTE.outline,
        font: exprTagFont,
        height: 32,
        padX: 14,
      })
      iy += 42
      iy = drawSimpleTextBlock(ctx, enWrap.lines, x + 28, iy, 38, exprEnFont, BUBBLE_PALETTE.ink)
      iy += 6
      drawSimpleTextBlock(ctx, zhWrap.lines, x + 28, iy, 30, exprZhFont, BUBBLE_PALETTE.muted)
      cursorY += h + 18
    }

    if (payload.next_try) {
      const nextEnFont = `700 27px ${CARD_FONT_FAMILY}`
      const nextZhFont = `500 22px ${CARD_FONT_FAMILY}`
      ctx.font = nextEnFont
      const enWrap = wrapText(ctx, payload.next_try.en, contentWidth, 2)
      ctx.font = nextZhFont
      const zhWrap = wrapText(ctx, payload.next_try.zh, contentWidth, 2)
      const h = 22 * 2 + 38 + enWrap.lines.length * 36 + 6 + zhWrap.lines.length * 30
      if (cursorY + h <= footerTop - 12) {
        drawStickerCard(ctx, x, cursorY, CARD_INNER_WIDTH, h, {
          fill: BUBBLE_PALETTE.violetSoft,
          radius: 24,
          shadowOffset: 5,
        })
        let iy = cursorY + 22
        drawPill(ctx, {
          x: x + 28,
          y: iy,
          label: '下次试着说',
          fill: BUBBLE_PALETTE.violet,
          textColor: BUBBLE_PALETTE.paper,
          borderColor: BUBBLE_PALETTE.outline,
          font: exprTagFont,
          height: 32,
          padX: 14,
        })
        iy += 40
        iy = drawSimpleTextBlock(ctx, enWrap.lines, x + 28, iy, 36, nextEnFont, BUBBLE_PALETTE.ink)
        iy += 6
        drawSimpleTextBlock(ctx, zhWrap.lines, x + 28, iy, 30, nextZhFont, BUBBLE_PALETTE.muted)
        cursorY += h + 16
      }
    } else if (payload.note) {
      const noteFont = `600 23px ${CARD_FONT_FAMILY}`
      ctx.font = noteFont
      const noteWrap = wrapText(ctx, payload.note, contentWidth, 2)
      const h = 22 * 2 + noteWrap.lines.length * 32
      if (cursorY + h <= footerTop - 12) {
        drawStickerCard(ctx, x, cursorY, CARD_INNER_WIDTH, h, {
          fill: BUBBLE_PALETTE.amberSoft,
          radius: 22,
          shadowOffset: 5,
        })
        drawSimpleTextBlock(ctx, noteWrap.lines, x + 28, cursorY + 22, 32, noteFont, BUBBLE_PALETTE.ink)
      }
    }
  }

  // Footer brand bar (no raw URLs or QR).
  ctx.save()
  ctx.strokeStyle = BUBBLE_PALETTE.borderMuted
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(x, footerTop)
  ctx.lineTo(CARD_WIDTH - CARD_PAD_X, footerTop)
  ctx.stroke()

  ctx.font = `800 26px ${CARD_FONT_FAMILY}`
  ctx.fillStyle = BUBBLE_PALETTE.violet
  ctx.textBaseline = 'middle'
  ctx.fillText('EasySpeak · 每日英语口语', x, footerTop + 32)

  const motto = '开口说英语，每天进步一点点'
  ctx.font = `600 21px ${CARD_FONT_FAMILY}`
  ctx.fillStyle = BUBBLE_PALETTE.muted
  const mottoW = ctx.measureText(motto).width
  ctx.fillText(motto, CARD_WIDTH - CARD_PAD_X - mottoW, footerTop + 32)
  ctx.restore()

  const { blob, dataUrl } = await canvasToBlobAndUrl(canvas)
  return {
    blob,
    dataUrl,
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    filename: buildRecapFilename(payload),
    payload,
  }
}
