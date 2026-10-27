import { useLocation } from 'react-router-dom'
import type { PhraseOut } from '../types/api'
import Navbar from '../components/Navbar'
import { EmptyState } from '../components/States'
import SpeakButton from '../components/SpeakButton'

/** 短语详情：数据由来源页通过 location.state 传入（与小程序 eventChannel 对应） */
export default function PhraseDetail() {
  const location = useLocation()
  const phrase = (location.state as { phrase?: PhraseOut } | null)?.phrase

  if (!phrase)
    return (
      <div className="page page-full">
        <Navbar title="短语详情" />
        <EmptyState title="数据缺失" desc="请从内容详情页重新进入" />
      </div>
    )

  return (
    <div className="page page-full">
      <Navbar title="短语详情" />

      <div className="learn-card">
        <div className="learn-card__en">{phrase.phrase}</div>
        <SpeakButton text={phrase.phrase} size={16} />
        <div className="learn-card__zh">{phrase.meaning || phrase.explanation}</div>
      </div>

      {phrase.explanation && (
        <div className="card" style={{ borderRadius: 'var(--r-md)' }}>
          <div className="word-row__label">讲解</div>
          <div style={{ fontSize: 'var(--fs-caption)', lineHeight: 1.6 }}>{phrase.explanation}</div>
        </div>
      )}

      {phrase.examples.length > 0 && (
        <>
          <div className="section-title">例句</div>
          {phrase.examples.map((ex, i) => (
            <div className="card" key={i} style={{ borderRadius: 'var(--r-md)', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
                <div className="grow serif" style={{ fontSize: 15, lineHeight: 1.5 }}>{ex.en}</div>
                <SpeakButton text={ex.en} size={14} />
              </div>
              <div className="muted" style={{ fontSize: 13 }}>{ex.cn}</div>
            </div>
          ))}
        </>
      )}

      {phrase.source && (
        <div className="hint" style={{ textAlign: 'center', fontSize: 11.5 }}>
          出处：{phrase.source}
        </div>
      )}
    </div>
  )
}
