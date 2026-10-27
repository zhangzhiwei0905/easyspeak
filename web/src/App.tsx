import { useEffect, useState } from 'react'
import { BrowserRouter, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { ensureAuth, onGateChange } from './lib/auth'
import AccessGate from './components/AccessGate'
import TabBar from './components/TabBar'
import Home from './pages/Home'
import Library from './pages/Library'
import Review from './pages/Review'
import Quiz from './pages/Quiz'
import Profile from './pages/Profile'
import Detail from './pages/Detail'
import PhraseDetail from './pages/PhraseDetail'
import WordList from './pages/WordList'
import Search from './pages/Search'
import QuizPlay from './pages/QuizPlay'
import QuizResult from './pages/QuizResult'
import LearnSession from './pages/LearnSession'
import Settings from './pages/Settings'

function TabLayout() {
  return (
    <>
      <Outlet />
      <TabBar />
    </>
  )
}

function Shell() {
  const [gate, setGate] = useState(true)
  const location = useLocation()

  useEffect(() => {
    ensureAuth()
    return onGateChange(setGate)
  }, [])

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [location.pathname])

  if (gate) return <AccessGate />

  return (
    <Routes>
      <Route element={<TabLayout />}>
        <Route path="/" element={<Home />} />
        <Route path="/library" element={<Library />} />
        <Route path="/review" element={<Review />} />
        <Route path="/quiz" element={<Quiz />} />
        <Route path="/profile" element={<Profile />} />
      </Route>
      <Route path="/detail/:contentId" element={<Detail />} />
      <Route path="/phrase/:phraseId" element={<PhraseDetail />} />
      <Route path="/words/:contentId" element={<WordList />} />
      <Route path="/search" element={<Search />} />
      <Route path="/quiz-play" element={<QuizPlay />} />
      <Route path="/quiz-result" element={<QuizResult />} />
      <Route path="/learn/:contentId/:learnType" element={<LearnSession />} />
      <Route path="/settings" element={<Settings />} />
      <Route path="*" element={<Home />} />
    </Routes>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <Shell />
    </BrowserRouter>
  )
}
