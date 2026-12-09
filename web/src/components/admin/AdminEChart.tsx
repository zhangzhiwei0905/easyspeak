import { useEffect, useRef, useState } from 'react'
import * as echarts from 'echarts/core'
import {
  BarChart,
  LineChart,
  PieChart,
  type BarSeriesOption,
  type LineSeriesOption,
  type PieSeriesOption,
} from 'echarts/charts'
import {
  GridComponent,
  LegendComponent,
  TooltipComponent,
  type GridComponentOption,
  type LegendComponentOption,
  type TooltipComponentOption,
} from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'

echarts.use([
  LineChart,
  PieChart,
  BarChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  SVGRenderer,
])

export type AdminChartOption = echarts.ComposeOption<
  | LineSeriesOption
  | PieSeriesOption
  | BarSeriesOption
  | GridComponentOption
  | TooltipComponentOption
  | LegendComponentOption
>

export interface AdminChartPalette {
  isDark: boolean
  surface: string
  surfaceSubtle: string
  text: string
  textSecondary: string
  textMuted: string
  border: string
  primary: string
  violet: string
  emerald: string
  amber: string
  blue: string
  rose: string
  slate: string
}

function readThemePalette(): AdminChartPalette {
  const doc = document.documentElement
  const isDark = doc.dataset.theme === 'dark'
  const styles = getComputedStyle(doc)
  const cssVar = (name: string, fallback: string) => styles.getPropertyValue(name).trim() || fallback
  return {
    isDark,
    surface: cssVar('--color-surface', isDark ? '#1b1d23' : '#ffffff'),
    surfaceSubtle: cssVar('--color-card', isDark ? '#202229' : '#f7f5fc'),
    text: cssVar('--color-text-primary', isDark ? '#f0ecf7' : '#253044'),
    textSecondary: cssVar('--color-text-secondary', isDark ? '#b9b2c5' : '#59657c'),
    textMuted: cssVar('--color-text-hint', isDark ? '#918a9e' : '#6d7080'),
    border: cssVar('--color-border', isDark ? '#343640' : '#cdc9d6'),
    primary: cssVar('--color-primary', isDark ? '#c6aeff' : '#6434df'),
    violet: isDark ? '#a988ff' : '#6434df',
    emerald: isDark ? '#34d399' : '#109464',
    amber: isDark ? '#fbbf24' : '#d98218',
    blue: isDark ? '#60a5fa' : '#2d72d9',
    rose: isDark ? '#fb7185' : '#d13b5c',
    slate: isDark ? '#64748b' : '#94a3b8',
  }
}

export interface AdminChartClickEvent {
  name?: string
  seriesName?: string
  dataIndex?: number
  data?: unknown
}

export default function AdminEChart({
  buildOption,
  height,
  ariaLabel,
  onChartClick,
}: {
  buildOption: (palette: AdminChartPalette) => AdminChartOption
  height: number
  ariaLabel: string
  onChartClick?: (event: AdminChartClickEvent) => void
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<echarts.ECharts | null>(null)
  const clickHandlerRef = useRef(onChartClick)
  useEffect(() => {
    clickHandlerRef.current = onChartClick
  }, [onChartClick])

  const [themeTick, setThemeTick] = useState(0)

  useEffect(() => {
    const observer = new MutationObserver(() => {
      setThemeTick((t) => t + 1)
    })
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const chart = echarts.init(el, undefined, { renderer: 'svg' })
    chartRef.current = chart

    const onClick = (params: unknown) => {
      const p = (params && typeof params === 'object') ? (params as AdminChartClickEvent) : {}
      clickHandlerRef.current?.(p)
    }
    chart.on('click', onClick)

    const ro = new ResizeObserver(() => {
      chart.resize()
    })
    ro.observe(el)

    return () => {
      ro.disconnect()
      chart.off('click', onClick)
      chart.dispose()
      chartRef.current = null
    }
  }, [])

  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    const palette = readThemePalette()
    const reduceMotion = typeof window !== 'undefined'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const opt = buildOption(palette)
    chart.setOption(
      {
        animation: !reduceMotion,
        ...opt,
      },
      { notMerge: true },
    )
  }, [buildOption, themeTick])

  return (
    <div
      ref={containerRef}
      className="au-echart-box"
      style={{ height: `${height}px` }}
      role="img"
      aria-label={ariaLabel}
    />
  )
}
