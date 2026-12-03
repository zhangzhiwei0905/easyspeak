import { useEffect, useState } from 'react'
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { ensureAuth, getAuthProfile, onAuthProfileChange, onGateChange } from './lib/auth'
import { ensureFavoritesLoaded } from './lib/favorites'
import AccessGate from './components/AccessGate'
import OnboardingModal from './components/OnboardingModal'
import TabBar from './components/TabBar'
import Home from './pages/Home'
import Library from './pages/Library'
import Review from './pages/Review'
import Quiz from './pages/Quiz'
import Profile from './pages/Profile'
import AchievementWall from './pages/AchievementWall'
import Detail from './pages/Detail'
import PhraseDetail from './pages/PhraseDetail'
import WordList from './pages/WordList'
import Search from './pages/Search'
import QuizPlay from './pages/QuizPlay'
import QuizResult from './pages/QuizResult'
import LearnSession from './pages/LearnSession'
import Vocab from './pages/Vocab'
import Settings from './pages/Settings'
import Admin from './pages/Admin'
import Conversation from './pages/Conversation'
import { ConversationHistory, ConversationHistoryDetail } from './pages/ConversationHistory'
import Recharge from './pages/Recharge'
import { stopAudio } from './lib/audio'
import { initMobileUpdater } from './lib/mobileUpdater'
import AppStatus from './components/AppStatus'
import Speaking, { SpeakingSessionPage } from './pages/Speaking'

function TabLayout() {
  return (
    <div className="app-shell">
      <TabBar />
      <a className="skip-link" href="#main-content">跳到主要内容</a>
      <main className="app-main" id="main-content">
        <Outlet />
      </main>
    </div>
  )
}

function Shell() {
  const [gate, setGate] = useState(true)
  const [authReady, setAuthReady] = useState(false)
  const [needsOnboarding, setNeedsOnboarding] = useState(() => getAuthProfile().needsOnboarding)
  const location = useLocation()

  useEffect(() => {
    let active = true
    const unsubscribe = onGateChange((needed, authenticated) => {
      setGate(needed)
      // A current explicit session retires an obsolete, possibly hanging startup check.
      if (authenticated) setAuthReady(true)
    })
    const unsubscribeProfile = onAuthProfileChange((profile) => {
      setNeedsOnboarding(profile.needsOnboarding)
    })
    void ensureAuth().finally(() => {
      if (active) setAuthReady(true)
    })
    return () => {
      active = false
      unsubscribe()
      unsubscribeProfile()
    }
  }, [])

  useEffect(() => {
    if (authReady && !gate) void ensureFavoritesLoaded()
  }, [authReady, gate])

  useEffect(() => {
    window.scrollTo(0, 0)
    stopAudio()
  }, [location.pathname])

  // 登录门盖住除 /admin 外的所有路由：管理员后台凭 admin key 直接进入，不要求用户登录
  const isAdminPath = location.pathname.startsWith('/admin')
  if ((!authReady || gate) && !isAdminPath) return <AccessGate />

  return (
    <>
      {needsOnboarding && !isAdminPath && <OnboardingModal />}
      <Routes>
      <Route element={<TabLayout />}>
        <Route path="/" element={<Home />} />
        <Route path="/library" element={<Library />} />
        <Route path="/practice/review" element={<Review />} />
        <Route path="/practice/quiz" element={<Quiz />} />
        <Route path="/practice" element={<Navigate to="/practice/review" replace />} />
        <Route path="/review" element={<Navigate to="/practice/review" replace />} />
        <Route path="/quiz" element={<Navigate to="/practice/quiz" replace />} />
        <Route path="/profile" element={<Profile />} />
        <Route path="/achievement-wall" element={<AchievementWall />} />
        <Route path="/vocab" element={<Vocab />} />
        <Route path="/detail/:contentId" element={<Detail />} />
        <Route path="/phrase/:phraseId" element={<PhraseDetail />} />
        <Route path="/words/:contentId" element={<WordList />} />
        <Route path="/search" element={<Search />} />
        <Route path="/settings" element={<Settings />} />
        {__CONVERSATION_ENABLED__ && <Route path="/conversation" element={<Conversation />} />}
        {__CONVERSATION_ENABLED__ && <Route path="/conversation/history" element={<ConversationHistory />} />}
        {__CONVERSATION_ENABLED__ && <Route path="/conversation/history/:sessionId" element={<ConversationHistoryDetail />} />}
        {__CONVERSATION_ENABLED__ && <Route path="/recharge" element={<Recharge />} />}
        {__SPEAKING_ENABLED__ && <Route path="/practice/speaking" element={<Speaking />} />}
        {__SPEAKING_ENABLED__ && <Route path="/practice/speaking/:sessionId" element={<SpeakingSessionPage />} />}
      </Route>
      <Route path="/quiz-play" element={<QuizPlay />} />
      <Route path="/quiz-result" element={<QuizResult />} />
      <Route path="/learn/:contentId/:learnType" element={<LearnSession />} />
      {/* 后台内容管理仅存在于网页端；App 构建中 __MOBILE_BUILD__ 为 true，整块被 tree-shake */}
      {!__MOBILE_BUILD__ && <Route path="/admin" element={<Admin />} />}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </>
  )
}

export default function App() {
  useEffect(() => {
    initMobileUpdater()
  }, [])

  return (
    <BrowserRouter>
      <AppStatus />
      <Shell />
    </BrowserRouter>
  )
}
