import { test, expect } from '@playwright/test'
import { APP_CHANGELOG, LATEST_CHANGELOG } from '../src/lib/changelog'
import { mockApp } from './fixtures'

test('current release notes describe v0.29.22 timed free-open camps and clean redeem flow', () => {
  expect(APP_CHANGELOG[0]).toBe(LATEST_CHANGELOG)
  expect(LATEST_CHANGELOG.version).toBe('0.29.22')
  expect(LATEST_CHANGELOG.date).toBe('2026-12-26 09:01:11')
  expect(LATEST_CHANGELOG.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['定时免费开放', 'free_open_mode', '兑换对话额度', '联系客服购买', 'ES-', 'CAMP-', 'Admin 路由', '检查更新']) {
    expect(LATEST_CHANGELOG.summary).toContain(change)
  }
})

test('historical 0.29.21 release notes describe v0.29.21 adaptive typewriter live translation', () => {
  const v02921 = APP_CHANGELOG.find((entry) => entry.version === '0.29.21')
  expect(v02921?.date).toBe('2026-12-26 00:05:28')
  expect(v02921?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['自适应逐字打字机', 'LiveTranslationText', '120ms', 'extract_prefetch_segment', 'prewarm_provider_connection', '4.5s']) {
    expect(v02921?.summary).toContain(change)
  }
})

test('historical 0.29.20 release notes describe v0.29.20 live streaming conversation translation', () => {
  const v02920 = APP_CHANGELOG.find((entry) => entry.version === '0.29.20')
  expect(v02920?.date).toBe('2026-12-25 15:16:02')
  expect(v02920?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['按句抢跑', '纯文本流式', 'LiveTranslationPipeline', 'translation_pref', '1.8s REST', '数据库译文缓存', '自动回填']) {
    expect(v02920?.summary).toContain(change)
  }
})

test('historical 0.29.19 release notes describe v0.29.19 self-service account deletion and admin churn analytics', () => {
  const v02919 = APP_CHANGELOG.find((entry) => entry.version === '0.29.19')
  expect(v02919?.date).toBe('2026-12-25 14:43:28')
  expect(v02919?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['注销账号', 'POST /api/v1/user/account/delete', 'account_deletions', '注销记录', '反馈填写率', '回流重注', '隐私政策']) {
    expect(v02919?.summary).toContain(change)
  }
})

test('historical 0.29.18 release notes describe v0.29.18 camp goal editor and remove basic/advanced split', () => {
  const v02918 = APP_CHANGELOG.find((entry) => entry.version === '0.29.18')
  expect(v02918?.date).toBe('2026-12-25 08:52:32')
  expect(v02918?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['修改目标', '基础版 / 进阶版', 'CampHome', 'CampOnboardingRequest.level', '不丢失基线进度', '结营态保持只读']) {
    expect(v02918?.summary).toContain(change)
  }
})

test('historical 0.29.17 release notes describe v0.29.17 mobile right-hand playback and favorite ergonomics', () => {
  const v02917 = APP_CHANGELOG.find((entry) => entry.version === '0.29.17')
  expect(v02917?.date).toBe('2026-12-24 19:00:35')
  expect(v02917?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['右手拇指', '左收藏、右播放', '36px', '随身句卡', '角色扮演', 'VocabularyCard']) {
    expect(v02917?.summary).toContain(change)
  }
})

test('historical 0.29.16 release notes describe v0.29.16 camp finished state fix and read-only graduation flow', () => {
  const v02916 = APP_CHANGELOG.find((entry) => entry.version === '0.29.16')
  expect(v02916?.date).toBe('2026-12-24 11:03:09')
  expect(v02916?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['grant_camp_completion_reward', '首页不再展示', '只读结营记录', '查看成绩单', '随身句卡', 'camp_finished']) {
    expect(v02916?.summary).toContain(change)
  }
})

test('historical 0.29.15 release notes describe v0.29.15 unified activity definition, streak and achievement sync', () => {
  const v02915 = APP_CHANGELOG.find((entry) => entry.version === '0.29.15')
  expect(v02915?.date).toBe('2026-12-24 10:25:19')
  expect(v02915?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['7 类行为', '打卡营', '口语翻译', 'AI 实时对话', 'last_active_date', '幂等回填脚本']) {
    expect(v02915?.summary).toContain(change)
  }
})

test('historical 0.29.14 release notes describe v0.29.14 translation 429 fix, distractor routing and generic scene routing', () => {
  const v02914 = APP_CHANGELOG.find((entry) => entry.version === '0.29.14')
  expect(v02914?.date).toBe('2026-12-24 09:34:42')
  expect(v02914?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['429', '请求过快，请稍后重试', 'hard_distractor', '4096', '场景模型路由', '批量配置']) {
    expect(v02914?.summary).toContain(change)
  }
})

test('historical 0.29.13 release notes describe v0.29.13 trial lesson phrase tier alignment', () => {
  const v02913 = APP_CHANGELOG.find((entry) => entry.version === '0.29.13')
  expect(v02913?.date).toBe('2026-12-24 09:00:26')
  expect(v02913?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['新手体验课', 'call it a day', 'cut to the chase', 'bite the bullet', 'B1–B2', 'C1–C2']) {
    expect(v02913?.summary).toContain(change)
  }
})

test('historical 0.29.12 release notes describe v0.29.12 onboarding difficulty assessment samples', () => {
  const v02912 = APP_CHANGELOG.find((entry) => entry.version === '0.29.12')
  expect(v02912?.date).toBe('2026-12-23 23:37:39')
  expect(v02912?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['日常生活', '职场会议', 'A1–A2', 'B1–B2', 'C1–C2', '难度倒挂']) {
    expect(v02912?.summary).toContain(change)
  }
})

test('historical 0.29.11 release notes describe v0.29.11 collection rename and sentence favorites', () => {
  const v02911 = APP_CHANGELOG.find((entry) => entry.version === '0.29.11')
  expect(v02911?.date).toBe('2026-12-23 23:13:46')
  expect(v02911?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['收藏夹', '常用表述', 'favorite_sentences', '口语翻译', '打卡营', 'AI 实时对话']) {
    expect(v02911?.summary).toContain(change)
  }
})

test('historical 0.29.10 release notes describe v0.29.10 admin camp merge, speaking text input and Kimi temperature compatibility', () => {
  const v02910 = APP_CHANGELOG.find((entry) => entry.version === '0.29.10')
  expect(v02910?.date).toBe('2026-12-23 18:02:28')
  expect(v02910?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['用户管理', '学员搜索', '文字输入', 'kimi-k*', '自动回退缓存']) {
    expect(v02910?.summary).toContain(change)
  }
})

test('historical 0.29.9 release notes describe v0.29.9 camp mobile card polish and confetti layering', () => {
  const v0299 = APP_CHANGELOG.find((entry) => entry.version === '0.29.9')
  expect(v0299?.date).toBe('2026-12-23 12:02:29')
  expect(v0299?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['关闭按钮重叠', '左移避让', '彩纸动画被实心卡片遮挡', '层叠层级']) {
    expect(v0299?.summary).toContain(change)
  }
})

test('historical 0.29.8 release notes describe v0.29.8 dynamic TTS streaming, camp autoplay/SFX, button states and review counter', () => {
  const v0298 = APP_CHANGELOG.find((entry) => entry.version === '0.29.8')
  expect(v0298?.date).toBe('2026-12-23 08:56:01')
  expect(v0298?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['eleven_v4_turbo 流式透传', '后台异步写入', '核心表达卡', '正误音效', '加载转圈', '今日已复习 X 项']) {
    expect(v0298?.summary).toContain(change)
  }
})

test('historical 0.29.7 release notes describe v0.29.7 ElevenLabs Bella v4/v4_turbo TTS, period fix and OSS cache', () => {
  const v0297 = APP_CHANGELOG.find((entry) => entry.version === '0.29.7')
  expect(v0297?.date).toBe('2026-12-22 19:48:58')
  expect(v0297?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['Bella', 'eleven_v4', 'eleven_v4_turbo', '误删陈述句末尾句号', '阿里云 OSS', '并发请求合并']) {
    expect(v0297?.summary).toContain(change)
  }
})

test('historical 0.29.6 release notes describe v0.29.6 Ark thinking-off, Gemini audit proxy fix and evaluator resilience', () => {
  const v0296 = APP_CHANGELOG.find((entry) => entry.version === '0.29.6')
  expect(v0296?.date).toBe('2026-12-22 17:07:09')
  expect(v0296?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['火山方舟', '关闭深度思考', '绕过代理', '独立思考开关', '无损归一化', '套用分层推荐']) {
    expect(v0296?.summary).toContain(change)
  }
})

test('historical 0.29.5 release notes describe v0.29.5 admin voice prompt manager and duplex brevity defaults', () => {
  const v0295 = APP_CHANGELOG.find((entry) => entry.version === '0.29.5')
  expect(v0295?.date).toBe('2026-12-22 15:37:14')
  expect(v0295?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['15 项对话提示词配置', 'gemini-live-duplex-1', '完整拼接效果实时预览', '≤25–30 英文词', '静音防脑补自说自话', '切回英文']) {
    expect(v0295?.summary).toContain(change)
  }
})

test('historical 0.29.4 release notes describe v0.29.4 camp roleplay pinned task card and global scroll bounds', () => {
  const v0294 = APP_CHANGELOG.find((entry) => entry.version === '0.29.4')
  expect(v0294?.date).toBe('2026-12-22 10:49:39')
  expect(v0294?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['任务清单', '固定在顶部', '独立容器内滚动', '安全区', '滚动条始终不超出上下边界']) {
    expect(v0294?.summary).toContain(change)
  }
})

test('historical 0.29.3 release notes describe v0.29.3 review lookup, 30d skip mastery, double-click submit, paced review and offline ECDICT', () => {
  const v0293 = APP_CHANGELOG.find((entry) => entry.version === '0.29.3')
  expect(v0293?.date).toBe('2026-12-21 20:17:55')
  expect(v0293?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['ECDICT', '已掌握 · 30天', '撤销', '双击选项', '负载均衡', '15/20/30']) {
    expect(v0293?.summary).toContain(change)
  }
})

test('historical 0.29.2 release notes describe v0.29.2 speakerphone barge-in, duplex fix and Android hardware AEC', () => {
  const v0292 = APP_CHANGELOG.find((entry) => entry.version === '0.29.2')
  expect(v0292?.date).toBe('2026-12-21 17:26:00')
  expect(v0292?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['thinking_level', '打断', 'MODE_IN_COMMUNICATION', '硬件回声消除', 'gemini-live-1', '防回声门控']) {
    expect(v0292?.summary).toContain(change)
  }
})

test('historical 0.29.1 release notes describe v0.29.1 gemini live 1, duplex full-duplex, per-user routing and UX upgrades', () => {
  const v0291 = APP_CHANGELOG.find((entry) => entry.version === '0.29.1')
  expect(v0291?.date).toBe('2026-12-21 15:32:38')
  expect(v0291?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['即时秒录', 'gemini-live-1', 'gemini-live-duplex-1', '定向灰度', '深度复盘', '并行预热']) {
    expect(v0291?.summary).toContain(change)
  }
})

test('historical 0.29.0 release notes describe v0.29.0 cross-platform media audio channel, mute compliance and volume hints', () => {
  const v0290 = APP_CHANGELOG.find((entry) => entry.version === '0.29.0')
  expect(v0290?.date).toBe('2026-12-21 11:30:32')
  expect(v0290?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['媒体播放通道', '暂停后台音乐', '静音/振动开关', '媒体音量为 0', '兜底提示']) {
    expect(v0290?.summary).toContain(change)
  }
})

test('historical 0.28.37 release notes describe v0.28.37 camp listening autoplay, instant recording and AI progress', () => {
  const v02837 = APP_CHANGELOG.find((entry) => entry.version === '0.28.37')
  expect(v02837?.date).toBe('2026-12-21 09:40:45')
  expect(v02837?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['自动播放', '暂停', '即时收音', '热流复用', '预计耗时', '当前分析环节']) {
    expect(v02837?.summary).toContain(change)
  }
})

test('historical 0.28.36 release notes describe v0.28.36 camp launch promo modal and top-pinned home card', () => {
  const v02836 = APP_CHANGELOG.find((entry) => entry.version === '0.28.36')
  expect(v02836?.date).toBe('2026-12-18 16:37:21')
  expect(v02836?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['活动推送弹窗', '置顶', '未开营', '横向排布']) {
    expect(v02836?.summary).toContain(change)
  }
})

test('historical 0.28.35 release notes describe v0.28.35 8-episode camps, coming-soon preview, admin pricing and review UI', () => {
  const v02835 = APP_CHANGELOG.find((entry) => entry.version === '0.28.35')
  expect(v02835?.date).toBe('2026-12-18 12:43:08')
  expect(v02835?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['8 期', '敬请期待', '自由定价', '内容审核']) {
    expect(v02835?.summary).toContain(change)
  }
})

test('historical 0.28.34 release notes describe v0.28.34 Gemini/OpenAI image generation and JSON mode hardening', () => {
  const v02834 = APP_CHANGELOG.find((entry) => entry.version === '0.28.34')
  expect(v02834?.date).toBe('2026-12-18 10:44:54')
  expect(v02834?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['gemini-nano-banana-3', 'gpt-image-2.5-sunburst', 'json_mode', 'glm-5.3-flash']) {
    expect(v02834?.summary).toContain(change)
  }
})

test('historical 0.28.33 release notes describe v0.28.33 AI thinking switch, httpx pooling, and scene routing', () => {
  const v02833 = APP_CHANGELOG.find((entry) => entry.version === '0.28.33')
  expect(v02833?.date).toBe('2026-12-18 09:05:52')
  expect(v02833?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['深度思考', 'thinkingBudget', 'httpx', '长连接池', '场景模型路由', 'glm-5.3-flash']) {
    expect(v02833?.summary).toContain(change)
  }
})

test('historical 0.28.32 release notes describe v0.28.32 camp check-in AI eval, 7-day window, and admin AI call logs', () => {
  const v02832 = APP_CHANGELOG.find((entry) => entry.version === '0.28.32')
  expect(v02832?.date).toBe('2026-12-17 19:02:24')
  expect(v02832?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['AI 评分', '庆祝特效', '今日内容总结', '7 天', 'AI 调用记录', '错误日志']) {
    expect(v02832?.summary).toContain(change)
  }
})

test('historical 0.28.31 release notes describe v0.28.31 AI stability and interactive chat improvements', () => {
  const v02831 = APP_CHANGELOG.find((entry) => entry.version === '0.28.31')
  expect(v02831?.date).toBe('2026-12-17 17:22:37')
  expect(v02831?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['响应稳定性', '立即上屏', '自动播放', '同步翻译']) {
    expect(v02831?.summary).toContain(change)
  }
})

test('historical 0.28.30 release notes describe v0.28.30 slow TTS and navigation improvements', () => {
  const v02830 = APP_CHANGELOG.find((entry) => entry.version === '0.28.30')
  expect(v02830?.date).toBe('2026-12-17 16:26:09')
  expect(v02830?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['慢速语音播放', '随机分布', '返回导航', '安全区']) {
    expect(v02830?.summary).toContain(change)
  }
})

test('historical 0.28.29 release notes describe v0.28.29 staged rollout and analytics improvements', () => {
  const v02829 = APP_CHANGELOG.find((entry) => entry.version === '0.28.29')
  expect(v02829?.date).toBe('2026-12-17 15:10:56')
  expect(v02829?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['灰度功能开关', '运营埋点', '兑换码']) {
    expect(v02829?.summary).toContain(change)
  }
})

test('historical 0.28.28 release notes describe v0.28.28 mobile feedback safe-area and keyboard scroll fixes', () => {
  const v02828 = APP_CHANGELOG.find((entry) => entry.version === '0.28.28')
  expect(v02828?.date).toBe('2026-12-17 14:03:28')
  expect(v02828?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of [
    'FeedbackReplyBanner',
    '安全区',
    '电池栏',
    'UserFeedbackSheet',
    '16px',
    'visualViewport',
    '滚动条',
  ]) {
    expect(v02828?.summary).toContain(change)
  }
})

test('historical 0.28.27 release notes describe v0.28.27 Gemini provider proxy routing', () => {
  const v02827 = APP_CHANGELOG.find((entry) => entry.version === '0.28.27')
  expect(v02827?.date).toBe('2026-12-17 11:43:42')
  expect(v02827?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of [
    'Gemini',
    'generativelanguage.googleapis.com',
    'GEMINI_PROXY',
    'SSE',
    '[redacted]',
    '1200',
  ]) {
    expect(v02827?.summary).toContain(change)
  }
})

test('historical 0.28.26 release notes describe v0.28.26 admin replace-theme workflow', () => {
  const v02826 = APP_CHANGELOG.find((entry) => entry.version === '0.28.26')
  expect(v02826?.date).toBe('2026-12-17 11:06:37')
  expect(v02826?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of [
    '内容审核',
    '替换主题',
    'AI 自动换新主题',
    '自定义指定主题',
    '待评审',
    'day_theme_replace_guard',
    '409',
  ]) {
    expect(v02826?.summary).toContain(change)
  }
})

test('historical 0.28.25 release notes describe v0.28.25 pre-release home simplification, single-question review rotation, and full review result board', () => {
  const v02825 = APP_CHANGELOG.find((entry) => entry.version === '0.28.25')
  expect(v02825?.date).toBe('2026-12-17 09:31:21')
  expect(v02825?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of [
    '09:00',
    '今日主题预览',
    '本周打卡',
    '回顾昨日',
    '去复习',
    '100 题',
    '题型',
    'QuizResultBoard',
    '错题',
  ]) {
    expect(v02825?.summary).toContain(change)
  }
})

test('historical 0.28.24 release notes describe simplified settings page and reminder modal', () => {
  const v02824 = APP_CHANGELOG.find((entry) => entry.version === '0.28.24')
  expect(v02824?.date).toBe('2026-12-16 20:31:00')
  expect(v02824?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of [
    '设置页',
    'AI 对话纠错方式',
    'AI 译文',
    '打卡提醒',
    '对话框',
    '退出登录',
  ]) {
    expect(v02824?.summary).toContain(change)
  }
})

test('historical 0.28.23 release notes describe dual-layer conversation recap, spoken upgrades, and poster fixes', () => {
  const v02823 = APP_CHANGELOG.find((entry) => entry.version === '0.28.23')
  expect(v02823?.date).toBe('2026-12-16 19:37:59')
  expect(v02823?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of [
    '双层',
    '你的原话',
    '地道升级',
    '实用词汇',
    '1080×1350',
    'open_mic',
  ]) {
    expect(v02823?.summary).toContain(change)
  }
})

test('historical 0.28.22 release notes describe conversation audio stability, preferences, hints, translation, wrap-up, and recap cards', () => {
  const v02822 = APP_CHANGELOG.find((entry) => entry.version === '0.28.22')
  expect(v02822?.date).toBe('2026-12-16 18:49:13')
  expect(v02822?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of [
    '防回声',
    '沉浸畅聊',
    '实时教练',
    '提示',
    'AI 译文',
    '复盘卡',
    '1080×1350',
  ]) {
    expect(v02822?.summary).toContain(change)
  }
})

test('historical 0.28.21 release notes describe review interleaving, random quiz upgrade, check-in debrief, and topic picker', () => {
  const v02821 = APP_CHANGELOG.find((entry) => entry.version === '0.28.21')
  expect(v02821?.date).toBe('2026-12-16 11:15:52')
  expect(v02821?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of [
    '跨词条',
    '随机出题',
    '10 / 20 / 50',
    '测验结算',
    '打卡完成',
    '趁热微巩固',
    '切换主题',
  ]) {
    expect(v02821?.summary).toContain(change)
  }
})

test('historical 0.28.20 release notes describe 04:00 late-night streak cutoff alignment', () => {
  const v02820 = APP_CHANGELOG.find((entry) => entry.version === '0.28.20')
  expect(v02820?.date).toBe('2026-12-15 09:22:00')
  expect(v02820?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of [
    '04:00',
    'active_streak_days',
    '00:00–03:59',
    'last_study_date',
    'PostgreSQL',
    '复习月历',
  ]) {
    expect(v02820?.summary).toContain(change)
  }
})

test('historical 0.28.19 release notes describe Bark admin notification rollout', () => {
  const v02819 = APP_CHANGELOG.find((entry) => entry.version === '0.28.19')
  expect(v02819?.date).toBe('2026-12-14 14:06:50')
  expect(v02819?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of [
    'Bark',
    '注册',
    '打卡',
    '脱敏',
    '审核测试账号',
    '系统配置 → Bark 通知',
    '一键测试推送',
  ]) {
    expect(v02819?.summary).toContain(change)
  }
})

test('historical 0.28.18 release notes describe known-mastery audio reset and button responsiveness fix', () => {
  const v02818 = APP_CHANGELOG.find((entry) => entry.version === '0.28.18')
  expect(v02818?.date).toBe('2026-12-14 10:19:06')
  expect(v02818?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of [
    '已掌握',
    '撤销',
    'useAnswerAudio.cancel()',
    'LearnSession',
    'submitQuiz',
    'Playwright',
  ]) {
    expect(v02818?.summary).toContain(change)
  }
})

test('historical 0.28.17 release notes describe spaced review formal scope, stateless queue, learning journey, and completion SFX', () => {
  const v02817 = APP_CHANGELOG.find((entry) => entry.version === '0.28.17')
  expect(v02817?.date).toBe('2026-12-11 15:14:44')
  expect(v02817?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of [
    '已正式学习',
    'review_excluded',
    '继续复习',
    'activity_id',
    '学习轨迹',
    'ReviewLog',
    'completion-20261209.mp3',
    'iOS',
  ]) {
    expect(v02817?.summary).toContain(change)
  }
})

test('historical 0.28.16 release notes describe unified synchronous AI live progress bars', () => {
  const v02816 = APP_CHANGELOG.find((entry) => entry.version === '0.28.16')
  expect(v02816?.date).toBe('2026-12-11 09:58:12')
  expect(v02816?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of [
    '实时进度条',
    'on_thinking',
    'AIJobProgress',
    '生成异常',
    '预热干扰项',
    '重试生成封面',
    '口语题库',
  ]) {
    expect(v02816?.summary).toContain(change)
  }
})

test('historical 0.28.15 release notes describe admin AI provider management, model discovery, and retry model resolution', () => {
  const v02815 = APP_CHANGELOG.find((entry) => entry.version === '0.28.15')
  expect(v02815?.date).toBe('2026-12-11 08:56:09')
  expect(v02815?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of [
    'AI 模型与提示词',
    '默认模型',
    'POST /api/v1/admin/ai/providers/models',
    'iPhone 风格滑动开关',
    'image.provider_id',
    '生成异常',
    '重新生成',
  ]) {
    expect(v02815?.summary).toContain(change)
  }
})

test('historical 0.28.14 release notes describe conclusion-first admin content review and date-aggregated library', () => {
  const v02814 = APP_CHANGELOG.find((entry) => entry.version === '0.28.14')
  expect(v02814?.date).toBe('2026-12-10 16:22:54')
  expect(v02814?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of [
    '内容审核',
    '内容生成',
    'AI 评审通过',
    '待评审',
    '已评审未发布',
    '内容库',
    'GET /api/v1/admin/content/library/days',
  ]) {
    expect(v02814?.summary).toContain(change)
  }
})

test('historical 0.28.13 release notes retain iOS direct APNs push, feedback reply push, and removal of iOS local notifications', () => {
  const v02813 = APP_CHANGELOG.find((entry) => entry.version === '0.28.13')
  expect(v02813?.date).toBe('2026-12-10 10:21:59')
  expect(v02813?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of [
    'APNs',
    'HTTP/2',
    'user_push_tokens',
    '反馈',
    '/settings?feedback=',
    'Android',
  ]) {
    expect(v02813?.summary).toContain(change)
  }
})

test('historical 0.28.12 release notes describe redesigned admin users analytics, merged learning funnel, and customizable table', () => {
  const v02812 = APP_CHANGELOG.find((entry) => entry.version === '0.28.12')
  expect(v02812?.date).toBe('2026-12-09 20:06:24')
  expect(v02812?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of [
    '用户管理',
    '学习漏斗',
    '运营分析 / 学习漏斗 / 用户列表',
    'GET /api/v1/admin/users/analytics',
    'ECharts',
    'D1/D3/D7',
    'GET /api/v1/admin/users',
    '16 项自定义列',
    '用户详情抽屉',
  ]) {
    expect(v02812?.summary).toContain(change)
  }
})

test('historical 0.28.11 release notes describe phrase check-in, 0.5s/450ms pacing, trial lesson, diagnostics and funnel', () => {
  const v02811 = APP_CHANGELOG.find((entry) => entry.version === '0.28.11')
  expect(v02811?.date).toBe('2026-12-09 16:49:44')
  expect(v02811?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['短语学习即可获得每日打卡', '0.5 秒', '450ms', '体验课', '问题聚合', '学习漏斗', '学习轨迹']) {
    expect(v02811?.summary).toContain(change)
  }
})

test('historical 0.28.10 release notes describe Nano Banana 3 achievement icons and SFX v3 completion audio', () => {
  const v02810 = APP_CHANGELOG.find((entry) => entry.version === '0.28.10')
  expect(v02810?.date).toBe('2026-12-09 14:08:35')
  expect(v02810?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['Nano Banana 3', '19 枚', 'WebP', 'ElevenLabs SFX v3', '晨光满格打卡', 'completion-20261209.mp3']) {
    expect(v02810?.summary).toContain(change)
  }
})

test('historical 0.28.9 release notes retain friendly theme intro notifications, cross-platform dedupe, and client version tracking', () => {
  const v0289 = APP_CHANGELOG.find((entry) => entry.version === '0.28.9')
  expect(v0289?.date).toBe('2026-12-09 10:39:06')
  expect(v0289?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['主题简介', 'Android', 'iOS', '兜底去重', '底座', 'OTA', 'Web', '用户管理']) {
    expect(v0289?.summary).toContain(change)
  }
})

test('historical 0.28.8 release notes retain reminder sync isolation, delivered backfill, AI suppression, cross-device draft sync, and known button fix', () => {
  const v0288 = APP_CHANGELOG.find((entry) => entry.version === '0.28.8')
  expect(v0288?.date).toBe('2026-12-08 21:12:15')
  expect(v0288?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['队列隔离', 'delivered_items', 'AI 场景对话', '跨端同步', '已掌握', '最近两条通知']) {
    expect(v0288?.summary).toContain(change)
  }
})

test('historical 0.28.7 release notes retain notification preference guide, priority reminders, and admin user notification insights', () => {
  const v0287 = APP_CHANGELOG.find((entry) => entry.version === '0.28.7')
  expect(v0287?.date).toBe('2026-12-08 19:08:30')
  for (const change of ['每日学习提醒', '09:00', 'AI 场景实战', '系统通知设置', '用户管理', '两条通知']) {
    expect(v0287?.summary).toContain(change)
  }
})

test('historical 0.28.6 release notes retain admin daily review date-theme selector and focus modal', () => {
  const v0286 = APP_CHANGELOG.find((entry) => entry.version === '0.28.6')
  expect(v0286?.date).toBe('2026-12-08 14:49:30')
  for (const change of ['日期 - 主题', '聚焦审核今日', '单日内容聚焦审核', '三档总览', '替换对比', '375px']) {
    expect(v0286?.summary).toContain(change)
  }
})

test('historical 0.28.5 release notes retain same-day audit target pinning and UK/US IPA prompt relaxation', () => {
  const v0285 = APP_CHANGELOG.find((entry) => entry.version === '0.28.5')
  expect(v0285?.date).toBe('2026-12-08 11:16:00')
  for (const change of ['target_date', '同一目标日', '09:00', '18:00', '英式 IPA', '美式 IPA']) {
    expect(v0285?.summary).toContain(change)
  }
})

test('historical 0.28.4 release notes retain learn continuation, known mastery, web download modal, late-night 04:00 cutoff, and clean back navigation', () => {
  const v0284 = APP_CHANGELOG.find((entry) => entry.version === '0.28.4')
  expect(v0284?.date).toBe('2026-12-08 10:10:00')
  for (const change of ['继续单词打卡', '已掌握', 'TestFlight', '700ms', '04:00', '返回栈']) {
    expect(v0284?.summary).toContain(change)
  }
})

test('historical 0.28.3 release notes retain 3-tier daily review workbench, parallel AI audit, and active draft deduplication', () => {
  const v0283 = APP_CHANGELOG.find((entry) => entry.version === '0.28.3')
  expect(v0283?.date).toBe('2026-12-07 17:40:00')
  for (const change of ['每日课程', '最终推送内容', '三档', 'asyncio.gather', 'on_thinking', '已审批未发布']) {
    expect(v0283?.summary).toContain(change)
  }
})

test('historical 0.28.2 release notes retain Gemini Live burst buffering, VAD echo gating, and iOS AudioContext isolation', () => {
  const v0282 = APP_CHANGELOG.find((entry) => entry.version === '0.28.2')
  expect(v0282?.date).toBe('2026-12-07 16:16:00')
  for (const change of ['Gemini Live', 'input_overload', 'VAD', '回声门控', 'AudioContext', 'play-and-record']) {
    expect(v0282?.summary).toContain(change)
  }
})

test('historical 0.28.1 release notes retain iOS audio fix, Monday weekly check-in reset, and OS notification auto-prompt', () => {
  const v0281 = APP_CHANGELOG.find((entry) => entry.version === '0.28.1')
  expect(v0281?.date).toBe('2026-12-07 12:42:45')
  for (const change of ['AudioContext', 'AVAudioSession', '每周一', '连续学习', '系统级通知权限', '09:00']) {
    expect(v0281?.summary).toContain(change)
  }
})

test('historical 0.28.0 release notes retain scenario conversation, native check-in reminders, and LA fallback', () => {
  const v0280 = APP_CHANGELOG.find((entry) => entry.version === '0.28.0')
  expect(v0280?.date).toBe('2026-12-07 11:09:42')
  for (const change of ['场景实战', '自由对话', '打卡提醒', '晚间连胜守护', '09:00', '洛杉矶']) {
    expect(v0280?.summary).toContain(change)
  }
})

test('historical 0.27.15 release notes retain multi-protocol AI providers, prompt model binding, and day-level AI audit', () => {
  const v02715 = APP_CHANGELOG.find((entry) => entry.version === '0.27.15')
  expect(v02715?.date).toBe('2026-12-07 09:38:48')
  for (const change of ['AI 模型与提示词', 'ai_providers', 'openai_responses', 'prompt.content_audit', '按天粒度', 'Antigravity']) {
    expect(v02715?.summary).toContain(change)
  }
})

test('historical 0.27.14 release notes retain redesigned admin content review and mobile overflow fix', () => {
  const v02714 = APP_CHANGELOG.find((entry) => entry.version === '0.27.14')
  expect(v02714?.date).toBe('2026-12-07 08:40:10')
  for (const change of ['内容审核', '横向溢出', 'AI 审计状态胶囊', '替换速览芯片', '行内展开', '移动端 OTA']) {
    expect(v02714?.summary).toContain(change)
  }
})

test('historical 0.27.13 release notes retain cross-model content audit workflow and UI', () => {
  const v02713 = APP_CHANGELOG.find((entry) => entry.version === '0.27.13')
  expect(v02713?.date).toBe('2026-12-06 22:18:32')
  for (const change of ['内容审核', '跨模型内容交叉审计', 'content_revision_audits', 'prompt.content_audit', '五维评分', '恢复替换前原稿']) {
    expect(v02713?.summary).toContain(change)
  }
})

test('historical 0.27.12 release notes retain user platform tracking and AI conversation duration', () => {
  const v02712 = APP_CHANGELOG.find((entry) => entry.version === '0.27.12')
  expect(v02712?.date).toBe('2026-12-06 21:38:32')
  for (const change of ['用户管理', 'X-Client-Platform', '注册来源端', '学习使用端', 'AI 对话', '历史未知']) {
    expect(v02712?.summary).toContain(change)
  }
})

test('historical 0.27.11 release notes retain speaking STT eng normalization and recorder readiness fix', () => {
  const v02711 = APP_CHANGELOG.find((entry) => entry.version === '0.27.11')
  expect(v02711?.date).toBe('2026-12-05 12:38:36')
  for (const change of ['口语翻译', 'Scribe v3', 'eng', '就绪等待', '尾音缓冲', '音量条']) {
    expect(v02711?.summary).toContain(change)
  }
})

test('historical 0.27.10 release notes retain speaking practice enablement and generation idle-tx fix', () => {
  const v02710 = APP_CHANGELOG.find((entry) => entry.version === '0.27.10')
  expect(v02710?.date).toBe('2026-12-05 12:12:40')
  for (const change of ['口语翻译', '__SPEAKING_ENABLED__', '自动补货', 'idle_in_transaction_session_timeout', '只读事务', '口语题库']) {
    expect(v02710?.summary).toContain(change)
  }
})

test('historical 0.27.9 release notes retain iOS capture audioSession fix and publish-gated release logs', () => {
  const v0279 = APP_CHANGELOG.find((entry) => entry.version === '0.27.9')
  expect(v0279?.date).toBe('2026-12-04 21:00:54')
  for (const change of ['InvalidStateError', 'play-and-record', 'capacitor://localhost', '当前版本', '版本日志', '正式发布']) {
    expect(v0279?.summary).toContain(change)
  }
})

test('historical 0.27.8 release notes retain clickable version OTA release notes from v0.27.7', () => {
  const v0278 = APP_CHANGELOG.find((entry) => entry.version === '0.27.8')
  expect(v0278?.date).toBe('2026-12-04 18:49:19')
  for (const change of ['当前版本', '版本更新记录', 'v0.27.7', '热更新日志', '/api/v1/app/release-notes', '草稿', '回滚']) {
    expect(v0278?.summary).toContain(change)
  }
})

test('historical 0.27.7 release notes retain feedback counts, staged OTA changelog flow, touch word lookup, and unified navbar', () => {
  const v0277 = APP_CHANGELOG.find((entry) => entry.version === '0.27.7')
  expect(v0277?.date).toBe('2026-12-04 18:09:09')
  for (const change of ['用户反馈', '数字角标', '草稿暂存', '预览弹窗', '长按选词', '左上角返回按钮']) {
    expect(v0277?.summary).toContain(change)
  }
})

test('historical 0.27.6 release notes retain admin isolated voice test sandbox and editable Gemini prompt', () => {
  const v0276 = APP_CHANGELOG.find((entry) => entry.version === '0.27.6')
  expect(v0276?.date).toBe('2026-12-04 17:01:13')
  for (const change of ['隔离试测', '对线上用户无感知', '不扣减用户额度', '3 分钟', 'Gemini Live 系统提示词', '草稿提示词']) {
    expect(v0276?.summary).toContain(change)
  }
})

test('historical 0.27.5 release notes retain Gemini 4 Live backend relay provider', () => {
  const v0275 = APP_CHANGELOG.find((entry) => entry.version === '0.27.5')
  expect(v0275?.date).toBe('2026-12-04 16:12:10')
  for (const change of ['Gemini 4 Live', 'gemini-4-live', 'GEMINI_LIVE_THINKING_LEVEL', '代理', '对话原文复盘', '语音对话']) {
    expect(v0275?.summary).toContain(change)
  }
})

test('historical 0.27.4 release notes retain optimistic boot, today cache, weak-network UX, and 401 handling', () => {
  const v0274 = APP_CHANGELOG.find((entry) => entry.version === '0.27.4')
  expect(v0274?.date).toBe('2026-12-04 15:09:59')
  for (const change of ['0ms', '手机验证码', '今日学习', '本地快照缓存', '骨架屏', '弱网', '一键重试', '401']) {
    expect(v0274?.summary).toContain(change)
  }
})

test('historical 0.27.3 release notes retain feedback dialogue, performance, independent tabs, and mobile audio fix', () => {
  const v0273 = APP_CHANGELOG.find((entry) => entry.version === '0.27.3')
  expect(v0273?.date).toBe('2026-12-04 14:30:42')
  for (const change of ['持续多轮对话', '上传图片', '未读通知', '自定义赠送', '路由懒加载', '独立 Tab', '手机端', 'AudioContext']) {
    expect(v0273?.summary).toContain(change)
  }
})

test('historical 0.27.2 release notes retain multi-word phrase, conjunction, and hyphenated lookup', () => {
  const v0272 = APP_CHANGELOG.find((entry) => entry.version === '0.27.2')
  expect(v0272?.date).toBe('2026-12-04 11:45:50')
  for (const change of ['多词短语', '连字符词', '查释义', '左右扩词', '生词本']) {
    expect(v0272?.summary).toContain(change)
  }
})

test('historical 0.27.1 release notes retain admin users API performance optimization', () => {
  const v0271 = APP_CHANGELOG.find((entry) => entry.version === '0.27.1')
  expect(v0271?.date).toBe('2026-12-04 10:39:52')
  for (const change of ['用户管理', 'N+1 查询', '批量分组聚合 SQL', '线程池执行']) {
    expect(v0271?.summary).toContain(change)
  }
})

test('historical 0.27.0 release notes retain admin users operational dashboard and 14-day trends', () => {
  const v0270 = APP_CHANGELOG.find((entry) => entry.version === '0.27.0')
  expect(v0270?.date).toBe('2026-12-04 09:33:57')
  for (const change of ['用户运营看板', '新增注册', '完成打卡', '连续学习', '近 14 天趋势']) {
    expect(v0270?.summary).toContain(change)
  }
})

test('historical 0.26.2 release notes retain asyncio/PostgreSQL deadlock hardening and lock timeouts', () => {
  const v0262 = APP_CHANGELOG.find((entry) => entry.version === '0.26.2')
  expect(v0262?.date).toBe('2026-12-04 09:00:25')
  for (const change of ['高并发', '自死锁', '线程池执行', '8 秒锁等待超时', '25 秒空闲事务超时']) {
    expect(v0262?.summary).toContain(change)
  }
})

test('historical 0.26.1 release notes retain self-hosted mobile OTA updater and native update check', () => {
  const v0261 = APP_CHANGELOG.find((entry) => entry.version === '0.26.1')
  expect(v0261?.date).toBe('2026-12-03 21:03:49')
  for (const change of ['自托管热更新', 'SHA-256 校验', '自动回退', 'Android 应用内 APK', '检查更新', 'update-check']) {
    expect(v0261?.summary).toContain(change)
  }
})

test('historical 0.26.0 release notes retain 3-step level survey, unified SFX loudness, next-day difficulty schedule, and review date grouping', () => {
  const v026 = APP_CHANGELOG.find((entry) => entry.version === '0.26.0')
  expect(v026?.date).toBe('2026-12-03 20:24:37')
  for (const change of ['三步英语水平与学习场景问卷', '问卷回收率', '默认响度', '次日 09:00', '自动回退', '日期分组', '复用同主题封面']) {
    expect(v026?.summary).toContain(change)
  }
})

test('historical 0.25.0 release notes retain audio volume/mute, email OTP, and 3-tier difficulty', () => {
  const v025 = APP_CHANGELOG.find((entry) => entry.version === '0.25.0')
  expect(v025?.date).toBe('2026-12-03 19:28:15')
  for (const change of ['声音设置', '静音键联动', '邮箱验证码登录/注册', '推送难度', 'A1–A2', 'B1–B2', 'C1–C2', 'CEFR 难度徽标']) {
    expect(v025?.summary).toContain(change)
  }
})

test('historical 0.24.0 release notes describe admin direct quota adjustment', () => {
  const quotaRelease = APP_CHANGELOG.find((entry) => entry.version === '0.24.0')
  expect(quotaRelease?.date).toBe('2026-12-02 17:00:34')
  for (const change of ['直接调整用户的 AI 对话额度', '增减时长', '直接设定目标余额', '超扣拦截', '管理员调整流水', '新手 15 分钟懒赠送']) {
    expect(quotaRelease?.summary).toContain(change)
  }
})

test('historical 0.23.1 release notes retain admin new-user count badge and highlight', () => {
  const newUsersRelease = APP_CHANGELOG.find((entry) => entry.version === '0.23.1')
  expect(newUsersRelease?.date).toBe('2026-12-01 09:40:00')
  for (const change of ['新注册用户数量提醒', '新增用户角标', '只看新注册', '今日累计新增人数', '已读水位']) {
    expect(newUsersRelease?.summary).toContain(change)
  }
})

test('historical 0.23.0 release notes retain admin console redesign, batch review, and hidden voice provider', () => {
  const adminRelease = APP_CHANGELOG.find((entry) => entry.version === '0.23.0')
  expect(adminRelease?.date).toBe('2026-11-30 21:00:00')
  for (const change of ['左侧分组导航', '批量通过/驳回', '用户管理支持搜索与详情抽屉', '语音对话供应商与底层模型名对普通用户彻底隐藏', '单选卡片切换']) {
    expect(adminRelease?.summary).toContain(change)
  }
})

test('historical 0.22.2 release notes retain two-step SMS login with +86 prefix and 6-box OTP page', () => {
  const smsRelease = APP_CHANGELOG.find((entry) => entry.version === '0.22.2')
  expect(smsRelease?.date).toBe('2026-11-30 19:45:00')
  for (const change of ['+86', '6 格验证码输入页', '逐位跳格', '重新发送', '返回修改手机号']) {
    expect(smsRelease?.summary).toContain(change)
  }
})

test('historical 0.22.1 release notes retain dedicated single-phone review login support', () => {
  const reviewRelease = APP_CHANGELOG.find((entry) => entry.version === '0.22.1')
  expect(reviewRelease?.date).toBe('2026-11-30 17:54:30')
  for (const change of ['单号绑定', '专用测试手机号', '固定 6 位验证码', '跳过真实短信通道', '不影响其他注册用户']) {
    expect(reviewRelease?.summary).toContain(change)
  }
})

test('historical 0.22.0 release notes retain user feedback reward and simplified settings footer', () => {
  const feedbackRelease = APP_CHANGELOG.find((entry) => entry.version === '0.22.0')
  expect(feedbackRelease?.date).toBe('2026-11-27 11:32:30')
  for (const change of ['意见反馈', '用户管理 → 用户反馈', '增加 10 分钟 AI 语音对话时长', '精简设置页底部页脚', '不再展示构建时间']) {
    expect(feedbackRelease?.summary).toContain(change)
  }
})

test('historical 0.21.3 release notes retain dynamic non-duplicate sub-theme generation', () => {
  const dynamicRelease = APP_CHANGELOG.find((entry) => entry.version === '0.21.3')
  expect(dynamicRelease?.date).toBe('2026-11-27 09:38:30')
  for (const change of ['小主题去重机制', '10 个固定大类轮转', '自拟全新细分场景', '硬校验防重名', '细分重命名']) {
    expect(dynamicRelease?.summary).toContain(change)
  }
})

test('historical 0.21.2 release notes retain compact weekly check-in visual polish', () => {
  const compactRelease = APP_CHANGELOG.find((entry) => entry.version === '0.21.2')
  expect(compactRelease?.date).toBe('2026-11-27 08:53:00')
  for (const change of ['精简底部重复文案', '连接轨与 7 个圆形状态节点', '已打卡、今天、漏打和未来日期', '平板端改为单行横向卡片', '桌面端融入右侧栏顶部', '签到奖励与 7 天轮次规则保持不变']) {
    expect(compactRelease?.summary).toContain(change)
  }
})

test('historical 0.21.1 release notes retain segmented weekly check-in progress', () => {
  const segmentedRelease = APP_CHANGELOG.find((entry) => entry.version === '0.21.1')
  expect(segmentedRelease?.date).toBe('2026-11-26 16:30:41')
  for (const change of ['首页「本周打卡」样式缺失', '7 段进度条', '已完成、今天、漏打和未来日期', '星期标签与进度条对齐', '本周已领分钟数', '今日待领或已到账奖励', '7 天轮次提示']) {
    expect(segmentedRelease?.summary).toContain(change)
  }
})

test('historical 0.21.0 release notes retain daily learning check-in rewards', () => {
  const checkInRelease = APP_CHANGELOG.find((entry) => entry.version === '0.21.0')
  expect(checkInRelease?.date).toBe('2026-11-26 15:31:57')
  for (const change of ['完成当天全部短语和单词', '5、6、7、8、9、10、15 分钟', '第 8 天重新从 5 分钟开始', '断一天从第 1 天重算', '没有手动签到或补签', '历史内容不补发', '周一至周日的打卡条', '本周已领分钟数和今日待领奖励', '与 7 天奖励轮次分开呈现', '本轮进度、已到账奖励和下一档预告']) {
    expect(checkInRelease?.summary).toContain(change)
  }
})

test('historical 0.20.1 release notes retain parallel speaking generation', () => {
  const parallelRelease = APP_CHANGELOG.find((entry) => entry.version === '0.20.1')
  expect(parallelRelease?.date).toBe('2026-11-20 16:10:36')
  for (const change of ['按分类独立跟踪', '切换分类后可立即启动', '多个分类可以同时生成', '进度、完成和失败状态']) {
    expect(parallelRelease?.summary).toContain(change)
  }
})

test('historical 0.17.1 release notes retain the mobile oral conversation layout', () => {
  const conversationLayout = APP_CHANGELOG.find((entry) => entry.version === '0.17.1')
  expect(conversationLayout?.date).toBe('2026-11-18 17:01:59')
  for (const change of ['剩余对话时长和语音供应商', '双方原文', '静音和结束按钮并排', '确认结束后可以先回看本次原文', '供应商设置和额度规则不变']) {
    expect(conversationLayout?.summary).toContain(change)
  }
})

test('historical 0.17.0 release notes retain provider choice and model-attributed transcript history', () => {
  const providerRelease = APP_CHANGELOG.find((entry) => entry.version === '0.17.0')
  expect(providerRelease?.date).toBe('2026-11-18 14:22:52')
  for (const change of ['管理员已启用', 'ElevenLabs、Qwen 或 Fish Audio', '通话中不会切换', '可核实的模型', '双方文字', '不新增录音或补采历史文本', '原有额度规则不变']) {
    expect(providerRelease?.summary).toContain(change)
  }
})

test('historical 0.16.1 release notes retain content review and library changes', () => {
  const workspaceRelease = APP_CHANGELOG.find((entry) => entry.version === '0.16.1')
  expect(workspaceRelease?.date).toBe('2026-11-13 16:05:21')
  for (const change of ['待处理', '未审批', '已审批未发布', '定时开放前', '各个审核状态', '移除重复的审批状态筛选和状态列', '搜索、大主题、分页与课程管理', '单日编辑器']) {
    expect(workspaceRelease?.summary).toContain(change)
  }
})

test('historical 0.13.0 release notes retain unified memory rollout and preservation', () => {
  const memoryRelease = APP_CHANGELOG.find((entry) => entry.version === '0.13.0')
  expect(memoryRelease?.date).toBe('2026-11-11 18:48:00')
  for (const change of ['学习、测验、复习统一', '上海日期', '1、3、7、15、30 天', '通过 15 天检查', '答错、跳过或提前揭示', '同日改对与提前练习', '今日计划与待巩固', '一致的已掌握口径', '跨日和重复提交', '历史已掌握', '原复习日期', '永久成就', '稳定分散计划', '备份、历史迁移与核对', '默认不自动导入或启用', '冻结新写入', '兼容读取', '不恢复旧调度器']) {
    expect(memoryRelease?.summary).toContain(change)
  }
})

test('historical 0.12.0 release notes retain all seven feedback and cumulative study improvements', () => {
  const feedbackRelease = APP_CHANGELOG.find((entry) => entry.version === '0.12.0')
  expect(feedbackRelease?.version).toBe('0.12.0')
  // 上海时区版本化 Web 发布标识；API 实际激活时刻另行记录。
  expect(feedbackRelease?.date).toBe('2026-11-10 23:40:40')
  expect(feedbackRelease?.date).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  for (const change of ['多枚新成就等宽并排', '小屏自动换行', '单枚详情与汇总查看', '支持 Enter', '拼写提交与继续分步处理', '输入法、长按和弹窗不误推进', '自评等级仍需明确选择', '成功保存后播放一次完成音效', '历史结果不重播', '播放失败不阻塞', '各题型作答后展示', '中文释义', '与解释和正确答案区分', '缺失时不捏造', '复习完成图标、标题与说明统一居中', '移除“已答对”计数', '题号、进度和连对提示', '累计学习 N 天', '连续学习、已掌握、累计答题', '小屏两列、宽屏四列', '不将测验单独计为学习天数', '仍待人工验证']) {
    expect(feedbackRelease?.summary).toContain(change)
  }
})

test('historical 0.11.1 release notes retain trimmed feedback and immediate narration', () => {
  const trimmedRelease = APP_CHANGELOG.find((entry) => entry.version === '0.11.1')
  expect(trimmedRelease?.date).toBe('2026-11-10 19:41:59')
  for (const change of ['答对音效末尾的多余静音', '自然收尾', '1.32 秒', '0.98 秒', '单词或短语读音', '不额外停顿', '不重叠播放', '快速继续排队', '退出取消', '播放失败恢复', '版本化地址', 'PWA 预缓存']) {
    expect(trimmedRelease?.summary).toContain(change)
  }
})

test('historical 0.11.0 release notes retain ultimate achievement and permanent collection', () => {
  const ultimateRelease = APP_CHANGELOG.find((entry) => entry.version === '0.11.0')
  expect(ultimateRelease?.date).toBe('2026-11-10 18:54:16')
  for (const change of ['终极成就「满载星光」', '原有 17 项成就', '自动解锁', '同步授予', '永久计入', '自动补发', '不因断签或指标变化重新锁定', '终极成就专区', '收集进度', '个人页成就预览', '星光奖杯徽章']) {
    expect(ultimateRelease?.summary).toContain(change)
  }
})

test('historical 0.10.1 release notes retain learning feedback and lookup polish', () => {
  const feedbackRelease = APP_CHANGELOG.find((entry) => entry.version === '0.10.1')
  expect(feedbackRelease?.date).toBe('2026-11-10 17:37:27')
  for (const change of ['音效结束后立即衔接目标发音', '快速继续', '对错提示改为题内布局', '不再遮挡选项和操作栏', '成就名称恢复普通文字', '点击成就图标', '查看成就', '全部成就', '完整动画', '双击选词查询释义', '单击学习文本保持无操作']) {
    expect(feedbackRelease?.summary).toContain(change)
  }
})

test('historical 0.6.0 release notes retain account stop and fresh restart limits', () => {
  const accountStopRelease = APP_CHANGELOG.find((entry) => entry.version === '0.6.0')
  expect(accountStopRelease?.date).toBe('2026-11-10 09:38:00')
  for (const change of ['账户级发现与定向结束', '明确结束后需再次点击开始', '管理员当前选择的服务', '持久保留取消记录', '凭据尚未返回', '迟到回调不会影响新对话', '账户结束确认不等于传输已关闭或用量结算已完成', '本机 ElevenLabs 连接通过 SDK 断开', '其他设备的物理连接关闭尚未确认', '仍可能重叠', '不承诺供应商停止计费、完整用量或费用节省']) {
    expect(accountStopRelease?.summary).toContain(change)
  }
})

test('historical 0.5.1 release notes retain bounded Qwen playback without claiming live acceptance', () => {
  const playbackRelease = APP_CHANGELOG.find((entry) => entry.version === '0.5.1')
  // 上海时区的后端容器实际激活时刻，与历史发布证据一致。
  expect(playbackRelease?.date).toBe('2026-11-09 17:33:57')
  for (const change of ['普通快速生成音频突发', '对话断开', '30 秒', '1,024 个音源', '打断时清空排队音频', '麦克风持续采集', '服务端传输上限、练习时长与额度结算不变', '默认仍为 ElevenLabs', '真实双向对话、设备体验、打断后续聊与费用验证尚未通过', '不承诺音质或供应商费用节省']) {
    expect(playbackRelease?.summary).toContain(change)
  }
})

test('historical release notes retain Qwen limits, authentication fixes and earlier changes', () => {
  const qwenRelease = APP_CHANGELOG.find((entry) => entry.version === '0.5.0')
  // 0.5.0 的真实激活时刻保持不变；更早条目保留原日期格式。
  expect(qwenRelease?.date).toBe('2026-11-09 16:32:33')
  for (const change of ['管理员', 'ElevenLabs 或 Qwen', '默认仍为 ElevenLabs', '仅影响新对话', '后端中继', '打断', '静音', '双方转写', '练习时长与额度结算', '最长 10 分钟', '上下文移除仍有限制', '真人语音与设备体验待验证', '不承诺音质或精确费用节省']) {
    expect(qwenRelease?.summary).toContain(change)
  }
  for (const change of ['旧访问码', '重复登录请求', '练习中心和个人页加载失败', '旧请求或登录动画状态阻塞']) {
    expect(qwenRelease?.summary).toContain(change)
  }
  const coversPerformanceRelease = APP_CHANGELOG.find((entry) => entry.version === '0.4.1')
  expect(coversPerformanceRelease?.date).toBe('2026-11-08 20:04:59')
  for (const change of ['封面素材', '并发探测', '复用连接', '0.4 秒', '毫秒级', '立即刷新']) {
    expect(coversPerformanceRelease?.summary).toContain(change)
  }
  const quotaRelease = APP_CHANGELOG.find((entry) => entry.version === '0.4.0')
  for (const change of ['按秒额度', '15 分钟内测赠送', '充值与兑换码记录', '移除多余发布标记', '打卡与成就动画', '新版成就插画', '准备状态与等待耗时', '取消和原地重试', '本机草稿与联网状态', '旧请求覆盖新题目']) {
    expect(quotaRelease?.summary).toContain(change)
  }
  const distractorRelease = APP_CHANGELOG.find((entry) => entry.version === '0.3.7')
  for (const change of ['发布时自动预热', '干扰项', '首刷零等待', '重试', '白名单校验误杀']) {
    expect(distractorRelease?.summary).toContain(change)
  }
  const coversRelease = APP_CHANGELOG.find((entry) => entry.version === '0.3.6')
  for (const change of ['封面素材', '套用大类默认图', 'WebP', '长缓存']) {
    expect(coversRelease?.summary).toContain(change)
  }
  const vocabRelease = APP_CHANGELOG.find((entry) => entry.version === '0.3.5')
  for (const change of ['默认选中', '登录', '浮层', 'wan2.7-image-pro', 'OSS', '上传自定义封面']) {
    expect(vocabRelease?.summary).toContain(change)
  }
  const vocabAuthRelease = APP_CHANGELOG.find((entry) => entry.version === '0.3.4')
  for (const change of ['09:00', '不可打卡', '干扰项', '已发布内容', '默认浅色', '深色', '双方转写', '自动滚动', '例句默认折起']) {
    expect(vocabAuthRelease?.summary).toContain(change)
  }
  const publicationRelease = APP_CHANGELOG.find((entry) => entry.version === '0.3.3')
  for (const change of ['未审批', '已审批未发布', '已发布', '定时开放时间']) {
    expect(publicationRelease?.summary).toContain(change)
  }
  const workspaceRelease = APP_CHANGELOG.find((entry) => entry.version === '0.3.2')
  for (const change of ['开放时间升序', '分页', '大主题', '生成异常']) {
    expect(workspaceRelease?.summary).toContain(change)
  }
  const generationRelease = APP_CHANGELOG.find((entry) => entry.version === '0.3.1')
  for (const change of ['生成时间', '内容审核', '原始入库时间', '移除独立生成记录区']) {
    expect(generationRelease?.summary).toContain(change)
  }
  const learningRelease = APP_CHANGELOG.find((entry) => entry.version === '0.3.0')
  for (const change of ['顺序发音', '收藏同步', '上海时间', '管理员审核', '09:00', '测验错题不再加入当日复习']) {
    expect(learningRelease?.summary).toContain(change)
  }
  const previous = APP_CHANGELOG.find((entry) => entry.version === '0.2.0')
  expect(previous).toBeDefined()
  for (const change of ['输入法搜索重复', '单击查词与收藏', '学习流程不再触发查词', '口语转写']) {
    expect(previous?.summary).toContain(change)
  }
  expect(new Set(APP_CHANGELOG.map((entry) => entry.version)).size).toBe(APP_CHANGELOG.length)
})

for (const width of [390, 1440]) {
  test(`ordinary Settings only shows the current release version at ${width}px`, async ({ page }) => {
    await mockApp(page)
    await page.route('**/api/v1/health', (route) => route.fulfill({
      json: { status: 'ok', version: LATEST_CHANGELOG.version },
    }))
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/settings')
    await expect(page.getByText('当前版本', { exact: true })).toBeVisible()
    await expect(page.locator('.changelog-current-version')).toHaveText(`v${LATEST_CHANGELOG.version}`)
    await expect(page.locator('.changelog-item')).toHaveCount(0)
    await expect(page.getByText('更新日志', { exact: true })).toHaveCount(0)
    await expect(page.locator('.version-info')).toContainText('EasySpeak')
    await expect(page.locator('.version-info')).toContainText('Made for English Learners')
    await expect(page.locator('.version-info')).not.toContainText('构建')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
  })
}

test('administrator system settings show the complete release history', async ({ page }) => {
  await mockApp(page)
  await page.addInitScript(() => localStorage.setItem('easyspeak_admin_key', 'test-key'))
  await page.route('**/api/v1/admin/conversation/config', (route) => route.fulfill({
    json: {
      provider: 'elevenlabs',
      source: 'database',
      providers: {
        elevenlabs: { ready: true },
        qwen: { ready: true, model: 'qwen3.8-omni-flash-realtime', region: 'cn-beijing' },
      },
    },
  }))
  await page.route('**/api/v1/admin/ai/config', (route) => route.fulfill({
    json: {
      base_url: 'https://relay.example.com/v1',
      model: 'test-model',
      temperature: 0.8,
      api_key_set: true,
      api_key_preview: 'sk-****test',
      sources: { api_key: 'database' },
      prompts: [],
      image: {
        base_url: '',
        model: '',
        size: '',
        api_key_set: false,
        api_key_preview: '',
        enabled: false,
        sources: { base_url: 'inherit', api_key: 'inherit' },
      },
    },
  }))

  await page.goto('/admin')
  await page.getByRole('tab', { name: '版本日志' }).click()
  await expect(page.locator('.changelog-item')).toHaveCount(APP_CHANGELOG.length)
  const latest = page.locator('.changelog-item').first()
  await expect(latest.locator('.changelog-item__ver')).toHaveText(`v${LATEST_CHANGELOG.version}`)
  await expect(latest.locator('.changelog-item__date')).toHaveText(LATEST_CHANGELOG.date)
  await expect(latest.locator('.changelog-item__summary')).toHaveText(LATEST_CHANGELOG.summary)
})
