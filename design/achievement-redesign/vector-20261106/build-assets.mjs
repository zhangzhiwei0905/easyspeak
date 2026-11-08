import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import sharp from 'sharp'

const root = path.dirname(fileURLToPath(import.meta.url))
const C = {
  ink: '#252b3a', violet: '#6434df', mint: '#9bf1cd',
  yellow: '#ffd05b', pink: '#ff78c5', paper: '#fffdf5',
  white: '#ffffff', lilac: '#f1ebff', muted: '#59657c',
}
const esc = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
const p = (d, fill = 'none', width = 6, stroke = C.ink) =>
  `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"/>`
const rect = (x, y, w, h, r, fill, width = 6) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${C.ink}" stroke-width="${width}"/>`
const circle = (x, y, r, fill, width = 6) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${C.ink}" stroke-width="${width}"/>`
const g = (content, transform = '') => `<g${transform ? ` transform="${transform}"` : ''}>${content}</g>`
const star = (x, y, size = 15, fill = C.yellow) =>
  g(p('M0 -18 Q3 -3 18 0 Q3 3 0 18 Q-3 3 -18 0 Q-3 -3 0 -18Z', fill, 4), `translate(${x} ${y}) scale(${size / 18})`)
const check = (x, y, size = 1, color = C.ink) =>
  g(p('M-12 0 -3 9 15 -11', 'none', 7, color), `translate(${x} ${y}) scale(${size})`)
const flower = (x, y, s = 1) => g(
  p('M0 -10 C-19 -32 -35 -8 -18 3 C-42 13 -22 38 -6 20 C3 43 30 26 16 9 C40 -1 23 -28 7 -15 C6 -20 2 -18 0 -10Z', C.pink, 5)
  + circle(0, 5, 8, C.yellow, 4), `translate(${x} ${y}) scale(${s})`)
const leaf = (x, y, flip = false, s = 1) => g(
  p('M0 0 C-28 2 -42 -12 -40 -34 C-13 -33 1 -20 0 0Z', C.mint, 5)
  + p('M-24 -20 0 0', 'none', 4), `translate(${x} ${y}) scale(${flip ? -s : s} ${s})`)

function svg(body, name, size = 240) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 240 240" fill="none" stroke-linecap="round" stroke-linejoin="round" role="img" aria-labelledby="title"><title id="title">${esc(name)}</title>${body}</svg>\n`
}

function book(level) {
  const bottom = 'M40 110 Q78 94 120 118 Q160 94 200 110 L200 187 Q160 176 120 200 Q80 176 40 187Z'
  let art = level >= 2
    ? p('M49 168 194 168 194 207 49 207Z', C.ink)
      + p('M42 166 189 166 189 198 42 198Z', level === 3 ? C.pink : C.yellow)
      + p('M55 185H179', 'none', 4)
    : ''
  art += g(p(bottom, C.ink), 'translate(5 6)')
    + p(bottom, C.mint)
    + p('M46 98 Q80 90 120 112 Q158 90 194 98 L194 176 Q157 171 120 192 Q83 171 46 176Z', C.white)
    + p('M120 112V192')
    + p('M61 119 Q83 119 103 129 M61 136 Q82 136 101 145 M138 129 Q157 119 178 119 M140 145 Q158 136 178 136', 'none', 4)
    + p('M151 103 169 99 169 133 160 128 151 137Z', C.yellow, 4)
  if (level === 1) art += p('M120 111V79', 'none', 5) + leaf(120, 85, false, .8)
  if (level >= 2) art += p('M120 110V59', 'none', 5) + leaf(120, 82) + leaf(120, 68, true, .85)
  if (level === 3) art += p('M158 94V62', 'none', 5) + flower(159, 43, .72) + star(59, 66, 12)
  return art
}

function flame() {
  return p('M120 54 C123 79 145 84 148 112 C159 108 165 97 165 88 C192 119 191 155 168 178 C147 201 104 201 81 178 C59 156 62 132 80 110 C82 128 91 132 96 134 C84 104 99 79 120 54Z', C.pink)
    + p('M125 124 C125 141 142 143 145 157 C148 173 138 184 123 184 C106 184 96 174 100 160 C104 147 116 138 125 124Z', C.yellow, 5)
}

function streak(level) {
  if (level === 1) return g(flame(), 'translate(-2 -1)') + star(178, 60, 12)
  if (level === 2) {
    return g(rect(48, 57, 149, 147, 16, C.ink), 'translate(5 5)')
      + rect(43, 52, 149, 147, 16, C.white)
      + p('M43 93H192 M76 41V66 M159 41V66')
      + g(flame(), 'translate(39 62) scale(.65)')
      + circle(68, 76, 3, C.violet, 0) + circle(168, 76, 3, C.violet, 0)
  }
  let art = ''
  if (level === 4) {
    art += circle(120, 111, 76, C.yellow, 5)
      + p('M120 17V28 M50 38 59 47 M20 107H32 M210 107H222 M184 38 193 29', 'none', 5)
  }
  art += p('M99 64V48 Q99 26 120 26 Q141 26 141 48V64', 'none', 6)
    + rect(68, 66, 105, 129, 20, C.ink)
    + rect(62, 60, 105, 129, 20, C.white)
    + g(flame(), 'translate(31 63) scale(.7)')
    + p('M62 91H167 M64 175H165', 'none', 5)
    + rect(58, 55, 113, 18, 7, level === 4 ? C.violet : C.mint, 5)
    + rect(58, 186, 113, 19, 7, level === 4 ? C.violet : C.mint, 5)
  return art
}

function letterCard(x, y, fill, letter, rotation = 0) {
  const glyph = letter === 'A'
    ? p('M23 68 41 27 59 68 M30 53H52', 'none', 7)
    : letter === 'B'
      ? p('M25 27V68 H42 Q61 68 61 57 Q61 47 42 47 H25 M25 27H41 Q58 27 58 37 Q58 47 41 47', 'none', 7)
      : p('M59 34 Q45 20 31 33 Q15 49 31 64 Q45 77 59 63', 'none', 7)
  return g(rect(5, 6, 82, 99, 12, C.ink, 5) + rect(0, 0, 82, 99, 12, fill, 5) + glyph,
    `translate(${x} ${y}) rotate(${rotation} 41 50)`)
}

function words(level) {
  if (level === 1) return letterCard(74, 76, C.mint, 'A', -10) + star(170, 59, 18)
  if (level === 2) return letterCard(43, 77, C.yellow, 'B', -14)
    + letterCard(113, 67, C.mint, 'A', 9) + star(92, 46, 12)
  return letterCard(40, 53, C.yellow, 'B', -14)
    + letterCard(115, 48, C.pink, 'C', 12)
    + letterCard(79, 112, C.mint, 'A', -3)
    + star(188, 174, 13)
}

function bubble(x, y, fill, mirror = false, scale = 1) {
  const shape = 'M20 0H102 Q120 0 120 20V62 Q120 82 100 82H55L22 104V82H20 Q0 82 0 62V20 Q0 0 20 0Z'
  const content = g(p(shape, C.ink, 5), 'translate(5 6)') + p(shape, fill, 5)
  return g(content, `translate(${x} ${y}) scale(${mirror ? -scale : scale} ${scale})`)
}

function phrases(level) {
  if (level === 1) return bubble(57, 72, C.mint)
    + p('M87 113H145 M87 130H123', 'none', 5) + star(174, 56, 14)
  if (level === 2) return bubble(174, 43, C.lilac, true, .84)
    + p('M101 73H144', 'none', 5, C.violet)
    + bubble(69, 111, C.mint, false, .85)
    + p('M95 145H147 M95 160H126', 'none', 5)
  return bubble(150, 36, C.lilac, true, .78)
    + p('M83 64H123', 'none', 5, C.violet)
    + bubble(70, 111, C.mint, false, .9)
    + p('M99 147H151 M99 163H128', 'none', 5)
    + p('M174 117V75', 'none', 5) + leaf(175, 111, true, .6)
    + flower(174, 55, .93)
}

function notebook(fill = C.white) {
  return rect(65, 58, 107, 140, 12, C.ink, 5)
    + rect(59, 52, 107, 140, 12, fill, 5)
    + p('M82 43V64 M110 43V64 M139 43V64', 'none', 7)
    + p('M77 149H145 M77 166H127', 'none', 4)
    + circle(112, 108, 23, C.mint, 4) + check(111, 108, .85)
}

function pencil(x, y, rotate = 28) {
  return g(p('M0 0H19V85L9.5 106 0 85Z', C.yellow, 5)
    + p('M0 19H19 M0 85H19 M9.5 22V80', 'none', 4)
    + p('M6 99 9.5 106 13 99Z', C.ink, 1), `translate(${x} ${y}) rotate(${rotate})`)
}

function quiz(level) {
  let art = ''
  if (level >= 2) art += g(rect(57, 53, 108, 141, 12, C.lilac, 5), 'rotate(-13 110 125)')
  art += notebook()
  if (level === 1) art += pencil(180, 75, 23)
  if (level === 2) art += pencil(180, 77, 23) + star(190, 47, 12)
  if (level === 3) art += p('M154 151 184 151 196 202 174 193 157 209Z', C.pink, 5)
    + circle(169, 144, 30, C.yellow, 5) + check(168, 144, 1)
    + star(190, 51, 14)
  return art
}

function accuracy() {
  return circle(119, 130, 70, C.ink, 5)
    + circle(113, 124, 70, C.yellow, 5)
    + circle(113, 124, 48, C.white, 5)
    + circle(113, 124, 26, C.mint, 5)
    + p('M113 124 174 63', 'none', 9, C.ink)
    + p('M162 55 163 38 188 31 184 55 201 55 191 79 170 77 149 98 139 88 161 66Z', C.violet, 5)
}

function comeback() {
  return rect(61, 53, 128, 148, 16, C.ink, 5)
    + rect(55, 47, 128, 148, 16, C.white, 5)
    + p('M68 147H170V182H68Z', C.mint, 0)
    + p('M83 147A36 36 0 0 1 155 147Z', C.yellow, 5)
    + p('M119 88V99 M78 105 87 114 M158 105 151 113', 'none', 5)
    + p('M119 61V181 M69 147H169', 'none', 5)
    + p('M55 47 93 65V208L55 190Z', C.lilac, 5)
    + circle(80, 130, 3, C.violet, 0) + star(190, 48, 13)
}

function brandMark(monochrome = false) {
  const bubblePath = 'M80 64H161Q188 64 188 91V138Q188 164 161 164H112L77 189V163Q52 161 52 137V91Q52 64 80 64Z'
  return g(p(bubblePath, C.ink, 6), 'translate(5 6)')
    + p(bubblePath, C.white, 6)
    + p('M94 112H147C147 92 126 84 110 94C91 105 91 129 106 140C118 149 136 145 145 137', 'none', 10)
    + star(184, 65, 20, monochrome ? C.white : C.yellow)
}

const definitions = [
  ['learning-1', 'first_learn', '翻开第一页', '累计学习 1 次', 'learning', 1, book(1)],
  ['learning-10', 'learn_10', '渐入佳境', '累计学习 10 次', 'learning', 10, book(2)],
  ['learning-30', 'learn_30', '知识成林', '累计学习 30 次', 'learning', 30, book(3)],
  ['streak-3', 'streak_3', '小小火光', '连续学习 3 天', 'streak', 3, streak(1)],
  ['streak-7', 'streak_7', '温暖一周', '连续学习 7 天', 'streak', 7, streak(2)],
  ['streak-14', 'streak_14', '日日有光', '连续学习 14 天', 'streak', 14, streak(3)],
  ['streak-30', 'streak_30', '一月长明', '连续学习 30 天', 'streak', 30, streak(4)],
  ['word-10', 'word_10', '拾起新词', '掌握 10 个单词', 'word', 10, words(1)],
  ['word-50', 'word_50', '词语渐丰', '掌握 50 个单词', 'word', 50, words(2)],
  ['word-100', 'word_100', '百词成诗', '掌握 100 个单词', 'word', 100, words(3)],
  ['phrase-10', 'phrase_10', '一句心意', '掌握 10 个短语', 'phrase', 10, phrases(1)],
  ['phrase-30', 'phrase_30', '聊得自然', '掌握 30 个短语', 'phrase', 30, phrases(2)],
  ['phrase-50', 'phrase_50', '言语生花', '掌握 50 个短语', 'phrase', 50, phrases(3)],
  ['quiz-20', 'quiz_20', '初有把握', '累计答题 20 道', 'quiz', 20, quiz(1)],
  ['quiz-100', 'quiz_100', '心中有数', '累计答题 100 道', 'quiz', 100, quiz(2)],
  ['quiz-500', 'quiz_500', '稳稳向前', '累计答题 500 道', 'quiz', 500, quiz(3)],
  ['quiz-accuracy', 'quiz_accuracy', '认真又准确', '答题 ≥20 道 · 正确率 ≥80%', 'quiz', 80, accuracy()],
  ['comeback', null, '欢迎归来', '补充素材 · 无新增发奖门槛', 'comeback', null, comeback()],
]
const assets = definitions.map(([file, id, name, description, category, target, art]) => ({
  file, id, name, description, category, target, art,
}))

await mkdir(path.join(root, 'badges'), { recursive: true })
await mkdir(path.join(root, 'icons'), { recursive: true })
await mkdir(path.join(root, 'png'), { recursive: true })
for (const item of assets) {
  const source = svg(item.art, item.name)
  await writeFile(path.join(root, 'badges', `${item.file}.svg`), source)
  await sharp(Buffer.from(source)).resize(480, 480).png().toFile(path.join(root, 'png', `${item.file}.png`))
}
const iconSource = svg(rect(0, 0, 240, 240, 0, C.mint, 0) + brandMark(), 'EasySpeak App Icon', 1024)
await writeFile(path.join(root, 'icons/app-icon.svg'), iconSource)
await writeFile(path.join(root, 'icons/brand-mark.svg'), svg(brandMark(), 'EasySpeak Brand Mark'))
await writeFile(path.join(root, 'icons/brand-mark-mono.svg'), svg(brandMark(true), 'EasySpeak Monochrome Mark'))
for (const size of [1024, 512, 192, 180, 96, 64, 48, 32]) {
  await sharp(Buffer.from(iconSource)).resize(size, size).flatten({ background: C.mint }).png()
    .toFile(path.join(root, `icons/app-icon-${size}.png`))
}
await writeFile(path.join(root, 'manifest.json'), JSON.stringify({
  version: '2026-11-06', name: 'EasySpeak / Playful Paper',
  palette: C,
  badges: assets.map(({ art, file, ...item }) => ({ ...item, svg: `badges/${file}.svg`, png: `png/${file}.png` })),
  categoryBases: {
    learning: 'badges/learning-1.svg', streak: 'badges/streak-3.svg',
    word: 'badges/word-10.svg', phrase: 'badges/phrase-10.svg',
    quiz: 'badges/quiz-20.svg', quiz_accuracy: 'badges/quiz-accuracy.svg',
    comeback: 'badges/comeback.svg',
  },
  appIcon: 'icons/app-icon.svg',
}, null, 2) + '\n')

const text = (x, y, value, size = 20, color = C.ink, weight = 400, anchor = 'start') =>
  `<text x="${x}" y="${y}" font-family="PingFang SC,Arial,sans-serif" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" fill="${color}">${esc(value)}</text>`
const line = (y) => `<path d="M64 ${y}H1436" stroke="#cdc9d6" stroke-width="1"/>`
let board = `<rect width="1500" height="1730" fill="${C.paper}"/>`
board += rect(64, 64, 230, 230, 46, C.mint, 0)
  + g(brandMark(), 'translate(64 64) scale(.958333)')
  + text(338, 97, 'EASYSPEAK / PLAYFUL PAPER', 16, C.violet, 700)
  + text(334, 166, '每天一点，慢慢发光。', 42, C.ink, 700)
  + text(338, 211, '成就收藏与 App 图标 · 矢量设计提案', 22, C.muted)
  + text(338, 263, '墨色描边  /  平面色块  /  轻快的成长感', 17, C.muted)
for (const [i, color] of [C.violet, C.mint, C.yellow, C.pink, C.ink].entries()) {
  board += rect(1128 + i * 60, 76, 44, 44, 8, color, 2)
}
for (const [index, size] of [64, 48, 32].entries()) {
  const x = 1130 + index * 106
  board += rect(x, 178 + 64 - size, size, size, size * .2, C.mint, 0)
    + g(brandMark(), `translate(${x} ${178 + 64 - size}) scale(${size / 240})`)
    + text(x + size / 2, 269, `${size}px`, 14, C.muted, 400, 'middle')
}
board += line(326)
const groups = [
  ['learning', '01', '学习成长', '翻开书页，让知识生长。'],
  ['streak', '02', '连续打卡', '从小小火光，到一月长明。'],
  ['word', '03', '单词掌握', '把陌生的词，变成熟悉的表达。'],
  ['phrase', '04', '短语表达', '从一句心意，到言语生花。'],
  ['quiz', '05', '认真练习', '每一次练习，都积累一点把握。'],
]
for (const [index, [category, number, name, subtitle]] of groups.entries()) {
  const y = 348 + index * 238
  board += text(64, y + 45, number, 15, C.violet, 700)
    + text(64, y + 83, name, 25, C.ink, 600)
    + text(64, y + 115, subtitle, 15, C.muted)
  assets.filter(item => item.category === category).forEach((item, i) => {
    const x = 388 + i * 260
    board += g(item.art, `translate(${x} ${y - 7}) scale(.68)`)
      + text(x + 82, y + 183, item.name, 19, C.ink, 600, 'middle')
      + text(x + 82, y + 210, item.description, 13, C.muted, 400, 'middle')
  })
  board += line(y + 231)
}
board += text(64, 1610, '一套素材，连接日常练习与长期收藏。', 23, C.ink, 600)
  + text(64, 1646, '17 枚正式成就  ·  1 枚归来扩展素材  ·  独立 SVG 源文件  ·  透明背景', 16, C.muted)
  + g(comeback(), 'translate(1160 1556) scale(.5)')
  + text(1320, 1609, '欢迎归来', 18, C.ink, 600)
  + text(1320, 1638, '扩展素材', 14, C.muted)
const boardSource = `<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="1730" viewBox="0 0 1500 1730" stroke-linecap="round" stroke-linejoin="round">${board}</svg>`
await writeFile(path.join(root, 'collection-board.svg'), boardSource)
await sharp(Buffer.from(boardSource)).png().toFile(path.join(root, 'collection-board.png'))

const tiles = assets.map(item => `<a class="asset" href="badges/${item.file}.svg" target="_blank" rel="noopener">
  <img src="badges/${item.file}.svg" alt="${esc(item.name)}" width="160" height="160">
  <strong>${esc(item.name)}</strong><span>${esc(item.description)}</span>
</a>`).join('\n')
const html = `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>EasySpeak · 成就矢量素材</title>
<style>
@font-face{font-family:Host;src:url("../../../web/public/fonts/playful/host-grotesk.ttf")}
*{box-sizing:border-box}body{margin:0;background:${C.paper};color:${C.ink};font-family:Host,"PingFang SC",sans-serif;letter-spacing:0}
main{max-width:1220px;margin:auto;padding:40px 28px}header{display:flex;align-items:center;gap:32px;padding:12px 0 36px;border-bottom:1px solid #cdc9d6}
header>img{width:144px;height:144px;border-radius:28px}h1{font-size:32px;margin:8px 0 12px}p{line-height:1.7;color:${C.muted};margin:0}
.eyebrow{font-size:13px;color:${C.violet};font-weight:700}.links{display:flex;gap:20px;flex-wrap:wrap;margin-top:18px}a{color:${C.violet};text-underline-offset:4px}
.toolbar{display:flex;justify-content:space-between;align-items:center;gap:20px;margin:30px 0 20px;flex-wrap:wrap}h2{font-size:21px;margin:0}
.toolbar label{display:flex;align-items:center;gap:8px;font-size:14px}input{accent-color:${C.violet}}
.grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px}.asset{display:flex;flex-direction:column;align-items:center;text-decoration:none;color:inherit;background:white;border:2px solid ${C.ink};border-radius:8px;padding:16px 8px 22px;box-shadow:3px 3px 0 ${C.ink}}
.asset img{width:160px;max-width:100%;height:160px;object-fit:contain}.asset strong{font-size:17px}.asset span{font-size:12px;color:${C.muted};margin-top:7px;text-align:center}
.asset:hover{border-color:${C.violet}}:focus-visible{outline:3px solid ${C.violet};outline-offset:5px}
body.locked .asset img{filter:grayscale(1);opacity:.5}body.dark{background:#121318;color:#f0ecf7}body.dark .asset{background:#202229;border-color:#625b70}body.dark .asset span,body.dark p{color:#b9b2c5}
body.dark .links a,body.dark .eyebrow{color:#c6aeff}body.dark.locked .asset img{opacity:.7}body.dark footer{color:#b9b2c5}
footer{padding:32px 0 0;font-size:13px;color:${C.muted}}
@media(max-width:760px){main{padding:24px 20px}.grid{grid-template-columns:repeat(2,minmax(0,1fr))}header{gap:18px}header>img{width:84px;height:84px;border-radius:18px}h1{font-size:23px}.eyebrow{font-size:11px}.links{gap:12px;font-size:13px}.asset img{height:126px;width:126px}.asset strong{font-size:15px}.asset span{font-size:11px}}
@media(max-width:420px){header{align-items:flex-start;flex-wrap:wrap}header>img{width:72px;height:72px}.grid{gap:12px}.asset{padding-inline:5px}}
</style>
<main><header><img src="icons/app-icon-192.png" alt="EasySpeak 新版 App 图标"><div><p class="eyebrow">EASYSPEAK / PLAYFUL PAPER</p><h1>每天一点，慢慢发光。</h1><p>成就收藏与 App 图标 · 2026.11.06</p><nav class="links"><a href="collection-board.svg" target="_blank" rel="noopener">完整矢量图板</a><a href="icons/app-icon.svg" target="_blank" rel="noopener">App 图标 SVG</a><a href="icons/app-icon-1024.png" download>App 图标 PNG</a><a href="easyspeak-vector-assets.zip" download>下载素材包</a></nav></div></header>
<div class="toolbar"><h2>成就收藏</h2><label><input id="locked" type="checkbox">未点亮状态</label><label><input id="dark" type="checkbox">深色背景</label></div>
<div class="grid">${tiles}</div><footer>17 枚现有成就 + 1 枚归来扩展素材。设计预览，未替换应用资源。</footer></main>
<script>for(const id of ['locked','dark'])document.getElementById(id).addEventListener('change',event=>document.body.classList.toggle(id,event.target.checked));</script></html>`
await writeFile(path.join(root, 'index.html'), html)

// Check the shipped metadata against the backend source without importing its dependencies.
const backend = await readFile(path.resolve(root, '../../../backend/app/utils/achievements.py'), 'utf8')
const existingIds = [...backend.matchAll(/"id":\s*"([^"]+)"/g)].map(match => match[1])
const deliveredIds = assets.filter(item => item.id).map(item => item.id)
if (existingIds.length !== deliveredIds.length || existingIds.some(id => !deliveredIds.includes(id))) {
  throw new Error('Asset IDs no longer match the existing achievement catalog')
}
console.log(`Wrote ${assets.length} SVG badges, 3 brand vectors, 8 icon PNG sizes, preview and catalog. All ${existingIds.length} achievement IDs matched.`)
