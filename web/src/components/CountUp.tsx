import { useEffect, useState } from 'react'

const prefersReducedMotion = () =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** 数字滚动（结算页大数字用）；reduced-motion 时直接呈现终值 */
export default function CountUp({
  to,
  duration = 1100,
  suffix = '',
}: {
  to: number
  duration?: number
  suffix?: string
}) {
  const [value, setValue] = useState(() => (prefersReducedMotion() ? to : 0))

  useEffect(() => {
    let raf = 0
    const t0 = performance.now()
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / duration)
      setValue(Math.round(to * (1 - Math.pow(1 - p, 3))))
      if (p < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [to, duration])

  if (prefersReducedMotion()) {
    return (
      <>
        {to}
        {suffix}
      </>
    )
  }
  return (
    <>
      {value}
      {suffix}
    </>
  )
}
