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
        phrase: 'catch up',
        meaning: '叙叙旧；了解近况；赶上进度',
        example: "Let's catch up over lunch this week!",
        s2Wrong: ['突然打断别人', '抓紧时间离开', '取消原本计划'],
        s3Prompt: '好久不见的朋友想约饭「聊聊最近怎么样」：',
        s3Wrong: ['give up', 'show off', 'put away'],
        tiles: ['up', 'down', 'catch', 'give'],
        answerTiles: ['catch', 'up'],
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
        phrase: 'touch base',
        meaning: '碰个头；简短沟通一下进展',
        example: "Let's touch base tomorrow morning.",
        s2Wrong: ['彻底放弃方案', '触碰底线原则', '回到原点重来'],
        s3Prompt: '和同事约定「明早简短同步一下进展」：',
        s3Wrong: ['hit the roof', 'miss the boat', 'break the ice'],
        tiles: ['base', 'hit', 'touch', 'ground'],
        answerTiles: ['touch', 'base'],
      },
      {
        id: 'trial-a2',
        phrase: 'on the same page',
        meaning: '达成共识；想法一致',
        example: 'Want to make sure we are on the same page.',
        s2Wrong: ['在看同一份文件', '各自坚持己见', '重新排版页面'],
        s3Prompt: '会议结束前确认「大家理解一致、没有歧义」：',
        s3Wrong: ['out of line', 'behind the scenes', 'off the record'],
        tiles: ['page', 'the', 'book', 'on', 'same'],
        answerTiles: ['on', 'the', 'same', 'page'],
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
