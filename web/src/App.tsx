import { Suspense, lazy, useEffect, useRef, useState } from 'react'
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { isTabRootPath, useNavigationHistoryTracker } from './lib/navigation'
import {
  ensureAuth,
  getAuthProfile,
  getGateReason,
  hasOptimisticSession,
  onAuthProfileChange,
  onGateChange,
} from './lib/auth'
import { isExplicitLoginPending, storage } from './lib/api'
import { ensureFavoritesLoaded } from './lib/favorites'
import { refreshFeedbackUnread } from './lib/feedbackNotifications'
import AccessGate from './components/AccessGate'
import CampPromoModal from './components/CampPromoModal'
import FeedbackReplyBanner from './components/FeedbackReplyBanner'
import NotificationGuideModal from './components/NotificationGuideModal'
import OnboardingModal from './components/OnboardingModal'
import TrialLessonModal from './components/TrialLessonModal'
import TabBar from './components/TabBar'
import { LoadingDots } from './components/States'
import Home from './pages/Home'
import type { DifficultyTier } from './lib/difficulty'
import { stopAudio } from './lib/audio'
import { initMobileUpdater } from './lib/mobileUpdater'
import { maybeOpenNotificationGuideOnLaunch, syncReminderSchedule } from './lib/reminders'
import { isTrialDismissed, markTrialDismissed } from './lib/trialData'
import AppStatus from './components/AppStatus'

const Library = lazy(() => import('./pages/Library'))
const Review = lazy(() => import('./pages/Review'))
const Quiz = lazy(() => import('./pages/Quiz'))
const Profile = lazy(() => import('./pages/Profile'))
const AchievementWall = lazy(() => import('./pages/AchievementWall'))
const Detail = lazy(() => import('./pages/Detail'))
const PhraseDetail = lazy(() => import('./pages/PhraseDetail'))
const WordList = lazy(() => import('./pages/WordList'))
const Search = lazy(() => import('./pages/Search'))
const QuizPlay = lazy(() => import('./pages/QuizPlay'))
const QuizResult = lazy(() => import('./pages/QuizResult'))
const LearnSession = lazy(() => import('./pages/LearnSession'))
const Vocab = lazy(() => import('./pages/Vocab'))
const Settings = lazy(() => import('./pages/Settings'))
const Admin = __MOBILE_BUILD__ ? null : lazy(() => import('./pages/Admin'))
const Conversation = lazy(() => import('./pages/Conversation'))
const ConversationHistory = lazy(() =>
  import('./pages/ConversationHistory').then((m) => ({ default: m.ConversationHistory })),
)
const ConversationHistoryDetail = lazy(() =>
  import('./pages/ConversationHistory').then((m) => ({ default: m.ConversationHistoryDetail })),
)
const Recharge = lazy(() => import('./pages/Recharge'))
const Speaking = lazy(() => import('./pages/Speaking'))
const SpeakingSessionPage = lazy(() =>
  import('./pages/Speaking').then((m) => ({ default: m.SpeakingSessionPage })),
)
const CampList = lazy(() => import('./pages/CampList'))
const CampLanding = lazy(() => import('./pages/CampLanding'))
const CampOnboarding = lazy(() => import('./pages/CampOnboarding'))
const CampHome = lazy(() => import('./pages/CampHome'))
const CampDay = lazy(() => import('./pages/CampDay'))
const CampReport = lazy(() => import('./pages/CampReport'))
const CampPhrasebook = lazy(() => import('./pages/CampPhrasebook'))

function RouteFallback() {
  return (
    <div className="page">
      <LoadingDots />
    </div>
  )
}

function TabLayout() {
  return (
    <div className="app-shell">
      <TabBar />
      <a className="skip-link" href="#main-content">跳到主要内容</a>
      <main className="app-main" id="main-content" data-scroll-root="true">
        <FeedbackReplyBanner />
        <Suspense fallback={<RouteFallback />}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  )
}

function ViewportLayout() {
  return (
    <div className="viewport-shell">
      <div className="viewport-scroll" data-scroll-root="true">
        <Suspense fallback={<RouteFallback />}>
          <Outlet />
        </Suspense>
      </div>
    </div>
  )
}

function BootSplash() {
  return (
    <div className="boot-splash" role="status" aria-label="正在启动 EasySpeak">
      <img
        className="gate__logo gate__logo--art"
        src="/icons/app-20261106-192.png"
        width="68"
        height="68"
        alt=""
      />
      <div className="boot-splash__title">EasySpeak</div>
      <div className="boot-splash__desc">正在恢复学习状态…</div>
    </div>
  )
}

function Shell() {
  const initialOptimistic = hasOptimisticSession()
  const initialLegacyRestoring = !initialOptimistic && !!storage.getAccessCode() && !isExplicitLoginPending()
  const [gate, setGate] = useState(!initialOptimistic)
  const [authReady, setAuthReady] = useState(!initialLegacyRestoring)
  const [authValidating, setAuthValidating] = useState(initialOptimistic || initialLegacyRestoring)
  const [gateNotice, setGateNotice] = useState<string | null>(() => getGateReason())
  const [needsOnboarding, setNeedsOnboarding] = useState(() => getAuthProfile().needsOnboarding)
  const [activeTrialTier, setActiveTrialTier] = useState<DifficultyTier | null>(null)
  const [startupChecksDone, setStartupChecksDone] = useState(false)
  const location = useLocation()
  const navigate = useNavigate()
  const locationRef = useRef(location)
  const needsOnboardingRef = useRef(needsOnboarding)
  const activeTrialTierRef = useRef(activeTrialTier)

  useEffect(() => {
    locationRef.current = location
    needsOnboardingRef.current = needsOnboarding
    activeTrialTierRef.current = activeTrialTier
  })

  useNavigationHistoryTracker()

  useEffect(() => {
    const onNativeNav = (event: Event) => {
      const route = (event as CustomEvent<{ route?: string }>).detail?.route
      if (!route) return
      const current = locationRef.current
      const currentFull = `${current.pathname}${current.search}`
      if (route === currentFull) return
      const targetPath = route.split('?')[0]
      navigate(route, { replace: isTabRootPath(targetPath) && isTabRootPath(current.pathname) })
    }
    window.addEventListener('easyspeak:navigate', onNativeNav)
    return () => window.removeEventListener('easyspeak:navigate', onNativeNav)
  }, [navigate])

  useEffect(() => {
    let active = true
    const unsubscribe = onGateChange((needed, authenticated) => {
      setGate(needed)
      setGateNotice(needed ? getGateReason() : null)
      if (needed) {
        setActiveTrialTier(null)
        setStartupChecksDone(false)
      }
      // A current explicit session retires an obsolete, possibly hanging startup check.
      if (authenticated) {
        setAuthReady(true)
        setAuthValidating(false)
      }
    }, { emitInitial: false })
    const unsubscribeProfile = onAuthProfileChange((profile) => {
      setNeedsOnboarding(profile.needsOnboarding)
    })
    void ensureAuth().finally(() => {
      if (active) {
        setAuthReady(true)
        setAuthValidating(false)
      }
    })
    return () => {
      active = false
      unsubscribe()
      unsubscribeProfile()
    }
  }, [])

  useEffect(() => {
    let active = true
    if (authReady && !authValidating && !gate) {
      void ensureFavoritesLoaded()
      void refreshFeedbackUnread(true)
      if (!locationRef.current.pathname.startsWith('/admin')) {
        const fallbackTimer = window.setTimeout(() => {
          if (active) setStartupChecksDone(true)
        }, 2500)
        void syncReminderSchedule()
          .then((plan) => {
            if (
              !needsOnboardingRef.current
              && !activeTrialTierRef.current
              && !locationRef.current.pathname.startsWith('/admin')
            ) {
              maybeOpenNotificationGuideOnLaunch(plan)
            }
          })
          .catch(() => {})
          .finally(() => {
            window.clearTimeout(fallbackTimer)
            if (active) setStartupChecksDone(true)
          })
      } else {
        setStartupChecksDone(true)
      }
    } else {
      setStartupChecksDone(false)
    }
    return () => {
      active = false
    }
  }, [authReady, authValidating, gate, needsOnboarding, activeTrialTier])

  useEffect(() => {
    if (!authReady || authValidating || gate) return
    const handleResume = () => {
      if (document.visibilityState === 'visible') {
        void refreshFeedbackUnread(false)
        if (!locationRef.current.pathname.startsWith('/admin')) {
          void syncReminderSchedule()
        }
      }
    }
    window.addEventListener('focus', handleResume)
    document.addEventListener('visibilitychange', handleResume)
    return () => {
      window.removeEventListener('focus', handleResume)
      document.removeEventListener('visibilitychange', handleResume)
    }
  }, [authReady, authValidating, gate])

  useEffect(() => {
    window.scrollTo(0, 0)
    document.querySelectorAll<HTMLElement>('[data-scroll-root="true"]').forEach((el) => {
      el.scrollTop = 0
      el.scrollLeft = 0
    })
    stopAudio()
  }, [location.pathname])

  // 登录门盖住除 /admin 外的所有路由：管理员后台凭 admin key 直接进入，不要求用户登录
  const isAdminPath = location.pathname.startsWith('/admin')
  if (!authReady && !isAdminPath) {
    return (
      <div className="viewport-shell">
        <div className="viewport-scroll" data-scroll-root="true">
          <BootSplash />
        </div>
      </div>
    )
  }
  if (gate && !isAdminPath) {
    return (
      <div className="viewport-shell">
        <div className="viewport-scroll" data-scroll-root="true">
          <AccessGate notice={gateNotice} />
        </div>
      </div>
    )
  }

  return (
    <>
      {needsOnboarding && !isAdminPath && (
        <OnboardingModal
          onComplete={(tier) => {
            if (!isTrialDismissed()) setActiveTrialTier(tier)
          }}
        />
      )}
      {!needsOnboarding && activeTrialTier && !isAdminPath && (
        <TrialLessonModal
          tier={activeTrialTier}
          onClose={() => {
            markTrialDismissed()
            setActiveTrialTier(null)
          }}
          onStartFormal={(contentId) => {
            markTrialDismissed()
            setActiveTrialTier(null)
            navigate(contentId ? `/learn/${contentId}/phrase` : '/')
          }}
        />
      )}
      {!needsOnboarding && !activeTrialTier && !isAdminPath && <NotificationGuideModal />}
      {!needsOnboarding && !activeTrialTier && !isAdminPath && <CampPromoModal ready={startupChecksDone} />}
      <Suspense fallback={<RouteFallback />}>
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
            <Route path="/practice/camp" element={<CampList />} />
          </Route>
          <Route element={<ViewportLayout />}>
            <Route path="/quiz-result" element={<QuizResult />} />
            <Route path="/camp/:slug/start" element={<CampOnboarding />} />
            <Route path="/camp/:slug/onboarding" element={<CampOnboarding />} />
            <Route path="/camp/:slug/home" element={<CampHome />} />
            <Route path="/camp/:slug/report" element={<CampReport />} />
            <Route path="/camp/:slug/phrasebook" element={<CampPhrasebook />} />
            {/* 后台内容管理仅存在于网页端；App 构建中 __MOBILE_BUILD__ 为 true，整块被 tree-shake */}
            {!__MOBILE_BUILD__ && Admin && <Route path="/admin" element={<Admin />} />}
          </Route>
          <Route path="/quiz-play" element={<QuizPlay />} />
          <Route path="/learn/:contentId/:learnType" element={<LearnSession />} />
          <Route path="/camp/:slug" element={<CampLanding />} />
          <Route path="/camp/:slug/day/:day" element={<CampDay />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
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
