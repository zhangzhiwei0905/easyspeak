import { useLocation } from 'react-router-dom'
import type { PhraseOut } from '../types/api'
import Navbar from '../components/Navbar'
import { EmptyState } from '../components/States'
import PhraseCard from '../components/PhraseCard'

/** 短语详情：数据由来源页通过 location.state 传入（与小程序 eventChannel 对应） */
export default function PhraseDetail() {
  const location = useLocation()
  const phrase = (location.state as { phrase?: PhraseOut } | null)?.phrase

  if (!phrase)
    return (
      <div className="page page-full">
        <Navbar title="短语详情" fallback="/library" />
        <EmptyState title="数据缺失" desc="请从内容详情页重新进入" />
      </div>
    )

  return (
    <div className="page page-full">
      <Navbar title="短语详情" fallback="/library" />

      <PhraseCard phrase={phrase} />
    </div>
  )
}
