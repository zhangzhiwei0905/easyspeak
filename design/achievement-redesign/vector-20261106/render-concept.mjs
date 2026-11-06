import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import sharp from 'sharp'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), 'concept-selected')
const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'))
for (const item of manifest.assets) {
  await sharp(path.join(root, item.svg)).resize(480).png()
    .toFile(path.join(root, 'png', `${item.name}.png`))
}
for (const size of [1024, 512, 192, 180, 96, 64, 48, 32]) {
  await sharp(path.join(root, 'icons/app-icon.svg')).resize(size)
    .flatten({ background: '#9bf1cd' }).png()
    .toFile(path.join(root, 'icons', `app-icon-${size}.png`))
}
await sharp(path.join(root, 'collection-board.svg')).png()
  .toFile(path.join(root, 'collection-board.png'))
console.log(`Rendered ${manifest.assets.length} selected concept stickers, eight icon sizes and the vector board.`)
