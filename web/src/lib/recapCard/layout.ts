import { BUBBLE_PALETTE } from './model'

export function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

export interface StickerCardOptions {
  fill?: string
  stroke?: string
  lineWidth?: number
  radius?: number
  shadowOffset?: number
  shadowColor?: string
  tail?: boolean
}

export function drawStickerCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  opts: StickerCardOptions = {},
): void {
  const radius = opts.radius ?? 28
  const shadow = opts.shadowOffset ?? 6
  const stroke = opts.stroke ?? BUBBLE_PALETTE.outline
  const fill = opts.fill ?? BUBBLE_PALETTE.paper
  const lineWidth = opts.lineWidth ?? 3
  const shadowColor = opts.shadowColor ?? BUBBLE_PALETTE.outline

  ctx.save()
  roundedRectPath(ctx, x + shadow, y + shadow, w, h, radius)
  ctx.fillStyle = shadowColor
  ctx.fill()

  roundedRectPath(ctx, x, y, w, h, radius)
  ctx.fillStyle = fill
  ctx.fill()
  ctx.lineWidth = lineWidth
  ctx.strokeStyle = stroke
  ctx.stroke()

  if (opts.tail) {
    const tx = x + 46
    const ty = y + h
    ctx.beginPath()
    ctx.moveTo(tx, ty - 2)
    ctx.lineTo(tx - 6, ty + 20)
    ctx.lineTo(tx + 24, ty - 2)
    ctx.closePath()
    ctx.fillStyle = fill
    ctx.fill()
    ctx.beginPath()
    ctx.moveTo(tx, ty)
    ctx.lineTo(tx - 6, ty + 20)
    ctx.lineTo(tx + 24, ty)
    ctx.lineWidth = lineWidth
    ctx.strokeStyle = stroke
    ctx.lineJoin = 'round'
    ctx.stroke()
  }
  ctx.restore()
}

export interface PillOptions {
  x: number
  y: number
  label: string
  fill: string
  textColor?: string
  borderColor?: string
  font: string
  padX?: number
  height?: number
}

export function measurePillWidth(
  ctx: CanvasRenderingContext2D,
  label: string,
  font: string,
  padX = 20,
): number {
  ctx.save()
  ctx.font = font
  const width = Math.ceil(ctx.measureText(label).width) + padX * 2
  ctx.restore()
  return width
}

export function drawPill(ctx: CanvasRenderingContext2D, opts: PillOptions): number {
  const height = opts.height ?? 44
  const padX = opts.padX ?? 20
  ctx.save()
  ctx.font = opts.font
  const width = Math.ceil(ctx.measureText(opts.label).width) + padX * 2
  roundedRectPath(ctx, opts.x, opts.y, width, height, height / 2)
  ctx.fillStyle = opts.fill
  ctx.fill()
  if (opts.borderColor) {
    ctx.lineWidth = 2.5
    ctx.strokeStyle = opts.borderColor
    ctx.stroke()
  }
  ctx.fillStyle = opts.textColor ?? BUBBLE_PALETTE.ink
  ctx.textBaseline = 'middle'
  ctx.fillText(opts.label, opts.x + padX, opts.y + height / 2 + 1)
  ctx.restore()
  return width
}
