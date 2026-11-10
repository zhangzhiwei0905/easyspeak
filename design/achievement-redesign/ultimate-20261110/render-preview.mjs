import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const root = path.dirname(fileURLToPath(import.meta.url))
const production = path.resolve(root, '../../../web/public/achievements/concept-20261106')
const escape = (value) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
const text = (x, y, value, size = 20, fill = '#252735', weight = 500, anchor = 'start') =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" font-weight="${weight}" text-anchor="${anchor}">${escape(value)}</text>`
const art = async (file, x, y, size) => {
  const data = (await fs.readFile(file)).toString('base64')
  return `<image x="${x}" y="${y}" width="${size}" height="${size}" href="data:image/svg+xml;base64,${data}"/>`
}
const current = [
  ['learning-4.svg', '知识成林'], ['streak-4.svg', '一月长明'],
  ['word-4.svg', '百词成诗'], ['phrase-4.svg', '言语生花'],
  ['quiz-4.svg', '稳稳向前'], ['quiz-accuracy.svg', '认真又准确'],
]
const pieces = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="1250" viewBox="0 0 1440 1250">',
  '<rect width="1440" height="1250" fill="#fffdf5"/>',
  '<g font-family="PingFang SC, Noto Sans CJK SC, sans-serif">',
  text(72, 63, 'EASYSPEAK / ULTIMATE ACHIEVEMENT', 17, '#6434df', 700),
  text(72, 126, '把每一份坚持，汇成你的光。', 44, '#252735', 700),
  text(1368, 62, '设计预览 · 尚未接入应用', 16, '#6a7183', 500, 'end'),
  '<path d="M72 163H1368" stroke="#dddbe5" stroke-width="2"/>',
  await art(path.join(root, 'ultimate.svg'), 96, 180, 448),
  '<rect x="662" y="235" width="112" height="32" rx="16" fill="#e9ddfc"/>',
  text(718, 257, '终极收藏', 16, '#6434df', 700, 'middle'),
  text(660, 337, '满载星光', 66, '#252735', 700),
  text(664, 389, '每一份坚持，都汇成了你的光。', 25, '#62677b'),
  text(664, 466, '17 / 17', 44, '#6434df', 700),
  text(664, 507, '解锁其余全部 17 项成就后获得', 22),
  text(664, 553, '明黄星杯 × 紫色绶带 × 薄荷月桂', 18, '#73798b'),
  '<path d="M72 657H1368" stroke="#dddbe5" stroke-width="2"/>',
  text(72, 706, '同一个收藏系列，更特别的一枚。', 27, '#252735', 700),
  text(1368, 705, '以下为当前应用的真实徽章', 16, '#73798b', 500, 'end'),
]
for (const [i, [file, name]] of current.entries()) {
  const x = 86 + i * 214
  pieces.push(await art(path.join(production, file), x, 742, 182))
  pieces.push(text(x + 91, 947, name, 21, '#252735', 600, 'middle'))
}
pieces.push(
  '<path d="M72 991H1368" stroke="#dddbe5" stroke-width="2"/>',
  text(72, 1034, '实际尺寸检查', 18, '#62677b', 600),
  await art(path.join(root, 'ultimate.svg'), 94, 1068, 64),
  await art(path.join(root, 'ultimate.svg'), 226, 1050, 96),
  '<rect x="396" y="1044" width="112" height="112" rx="18" fill="#252735"/>',
  await art(path.join(root, 'ultimate.svg'), 404, 1052, 96),
  text(126, 1181, '64 px', 16, '#73798b', 500, 'middle'),
  text(274, 1181, '96 px', 16, '#73798b', 500, 'middle'),
  text(452, 1181, '深色背景', 16, '#73798b', 500, 'middle'),
  text(662, 1085, '保持一致', 20, '#252735', 700),
  text(662, 1123, '圆润深色描边 · 白色贴纸边 · 淡紫偏移阴影', 20, '#62677b'),
  text(662, 1161, '同系列七色调色板 · 透明底 · 可编辑路径 SVG', 20, '#62677b'),
  '</g></svg>',
)
await fs.writeFile(path.join(root, 'comparison.svg'), pieces.join('\n'))
await sharp(Buffer.from(pieces.join('\n'))).png().toFile(path.join(root, 'comparison.png'))
console.log('Created comparison.svg and comparison.png using six current production badges.')
