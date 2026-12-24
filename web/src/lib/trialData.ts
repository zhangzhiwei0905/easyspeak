import { activityStorageKey } from './activityStorage'
import { type DifficultyTier } from './difficulty'

export type TrialStage = 'exposure' | 's2' | 's3' | 's4'

export interface TrialPhraseItem {
  id: string
  phrase: string
  ttsText?: string
  meaning: string
  example: string
  s2Wrong: [string, string, string]
  s3Prompt: string
  s3Wrong: [string, string, string]
  tiles: string[]
  answerTiles: string[]
}

export interface TrialTierPack {
  tier: DifficultyTier
  cefr: string
  label: string
  items: [TrialPhraseItem, TrialPhraseItem, TrialPhraseItem]
}

export interface TrialQuizOption {
  key: 'A' | 'B' | 'C' | 'D'
  text: string
  isAnswer: boolean
}

export const TRIAL_EXPOSURE_MS = 500
const TRIAL_DISMISSED_KEY = 'trial-dismissed-v1'

export const TRIAL_PACKS: Record<DifficultyTier, TrialTierPack> = {
  beginner: {
    tier: 'beginner',
    cefr: 'A1–A2',
    label: '初级',
    items: [
      {
        id: 'trial-b1',
        phrase: 'How much is it?',
        meaning: '这个多少钱？',
        example: 'Excuse me, how much is it?',
        s2Wrong: ['洗手间在哪里？', '几点关门？', '可以刷卡吗？'],
        s3Prompt: '结账前你想问商品价格，最自然的英文表达是？',
        s3Wrong: ['How long is it?', 'What time is it?', 'Where is it?'],
        tiles: ['much', 'very', 'is', 'How', 'many', 'it?'],
        answerTiles: ['How', 'much', 'is', 'it?'],
      },
      {
        id: 'trial-b2',
        phrase: 'Can I get…?',
        ttsText: 'Can I get',
        meaning: '我能点/拿一个……吗？',
        example: 'Can I get an iced Americano?',
        s2Wrong: ['我可以离开了吗？', '我需要找零吗？', '我可以坐这里吗？'],
        s3Prompt: '在咖啡店点单时说「我要一杯冰美式」，最常用的开头是？',
        s3Wrong: ['Do I give…?', 'May I sell…?', 'Should I take…?'],
        tiles: ['get', 'do', 'Can', '…?', 'give', 'I'],
        answerTiles: ['Can', 'I', 'get', '…?'],
      },
      {
        id: 'trial-b3',
        phrase: "I'm just looking.",
        meaning: '我先随便看看。',
        example: "Thanks, I'm just looking.",
        s2Wrong: ['我马上就买单。', '我正在找店员。', '我只想要这个。'],
        s3Prompt: '店员问你需要什么帮助时，礼貌表示「我先看看」：',
        s3Wrong: ["I'm just leaving.", "I'm only buying.", "I'm already done."],
        tiles: ['looking.', 'only', "I'm", 'buying', 'just'],
        answerTiles: ["I'm", 'just', 'looking.'],
      },
    ],
  },
  intermediate: {
    tier: 'intermediate',
    cefr: 'B1–B2',
    label: '中级',
    items: [
      {
        id: 'trial-i1',
        phrase: 'grab a coffee',
        meaning: '顺便买杯咖啡；一起喝杯咖啡',
        example: "Let's grab a coffee before the meeting.",
        s2Wrong: ['把咖啡端走', '赶时间去开会', '讨论工作细节'],
        s3Prompt: '约同事会前「一起买杯咖啡顺便聊两句」：',
        s3Wrong: ['catch a coffee', 'hold a coffee', 'drop a coffee'],
        tiles: ['coffee', 'catch', 'grab', 'the', 'a'],
        answerTiles: ['grab', 'a', 'coffee'],
      },
      {
        id: 'trial-i2',
        phrase: 'run late',
        meaning: '要迟到了；进度延误',
        example: "Sorry, I'm running a bit late.",
        s2Wrong: ['跑得很快', '加班到很晚', '提前出发'],
        s3Prompt: '发消息告诉朋友「我可能要迟到几分钟」：',
        s3Wrong: ['walk late', 'stay early', 'arrive fast'],
        tiles: ['late', 'walk', 'run', 'soon'],
        answerTiles: ['run', 'late'],
      },
      {
        id: 'trial-i3',
        phrase: 'call it a day',
        meaning: '今天就到这儿；收工',
        example: "We've done enough today — let's call it a day.",
        s2Wrong: ['打电话约时间', '请一天假', '记下今天的日期'],
        s3Prompt: '忙完一整天想对同事说「今天就先到这儿、收工吧」：',
        s3Wrong: ['make it a day', 'take a day off', 'spend the day'],
        tiles: ['day', 'call', 'make', 'it', 'a', 'the'],
        answerTiles: ['call', 'it', 'a', 'day'],
      },
    ],
  },
  advanced: {
    tier: 'advanced',
    cefr: 'C1–C2',
    label: '高级',
    items: [
      {
        id: 'trial-a1',
        phrase: 'cut to the chase',
        meaning: '直奔主题；少绕弯子',
        example: "We're short on time, so let's cut to the chase.",
        s2Wrong: ['突然中断对话', '急着追赶进度', '削减一半预算'],
        s3Prompt: '会议时间紧迫，想请大家「少绕弯子、直奔主题」：',
        s3Wrong: ['beat around the bush', 'miss the boat', 'break the ice'],
        tiles: ['chase', 'cut', 'run', 'to', 'the', 'a'],
        answerTiles: ['cut', 'to', 'the', 'chase'],
      },
      {
        id: 'trial-a2',
        phrase: 'bite the bullet',
        meaning: '硬着头皮去做；咬牙面对',
        example: "Let's bite the bullet and have that tough conversation today.",
        s2Wrong: ['一时冲动犯错', '彻底放弃计划', '把话吞回肚里'],
        s3Prompt: '明知这件事很棘手，还是决定「咬牙面对、硬着头皮去做」：',
        s3Wrong: ['dodge the issue', 'pull the plug', 'miss the mark'],
        tiles: ['bullet', 'take', 'bite', 'the', 'a'],
        answerTiles: ['bite', 'the', 'bullet'],
      },
      {
        id: 'trial-a3',
        phrase: 'a ballpark figure',
        meaning: '大概的数字；粗略估算',
        example: 'Can you give me a ballpark figure for the budget?',
        s2Wrong: ['精确到小数点', '最终审批结果', '球场座位数量'],
        s3Prompt: '客户问预算时你先要「一个大概的数量级」：',
        s3Wrong: ['a crystal ball', 'a silver lining', 'a blind spot'],
        tiles: ['figure', 'number', 'a', 'the', 'ballpark'],
        answerTiles: ['a', 'ballpark', 'figure'],
      },
    ],
  },
}

const OPTION_KEYS: Array<'A' | 'B' | 'C' | 'D'> = ['A', 'B', 'C', 'D']

export function getTrialQuizOptions(
  item: TrialPhraseItem,
  stage: 's2' | 's3',
  itemIdx: number,
): TrialQuizOption[] {
  const correctText = stage === 's2' ? item.meaning : item.phrase
  const wrongs = stage === 's2' ? item.s2Wrong : item.s3Wrong
  const correctPos = (itemIdx + (stage === 's2' ? 1 : 2)) % 4
  const options: Array<{ text: string; isAnswer: boolean }> = []
  let wrongCursor = 0
  for (let i = 0; i < 4; i += 1) {
    if (i === correctPos) {
      options.push({ text: correctText, isAnswer: true })
    } else {
      options.push({ text: wrongs[wrongCursor] ?? '', isAnswer: false })
      wrongCursor += 1
    }
  }
  return options.map((opt, idx) => ({
    key: OPTION_KEYS[idx],
    text: opt.text,
    isAnswer: opt.isAnswer,
  }))
}

export function isTrialDismissed(): boolean {
  if (typeof localStorage === 'undefined') return false
  try {
    return localStorage.getItem(activityStorageKey(TRIAL_DISMISSED_KEY)) === '1'
  } catch {
    return false
  }
}

export function markTrialDismissed(): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(activityStorageKey(TRIAL_DISMISSED_KEY), '1')
  } catch {
    /* ignore storage errors */
  }
}
