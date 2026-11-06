import { copyFile, mkdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import sharp from 'sharp'

const here = path.dirname(fileURLToPath(import.meta.url))
const selected = path.join(here, 'concept-selected')
const publicRoot = path.resolve(here, '../../../web/public')
const artworkRoot = path.join(publicRoot, 'achievements/concept-20261106')
await mkdir(artworkRoot, { recursive: true })
const manifest = JSON.parse(await readFile(path.join(selected, 'manifest.json'), 'utf8'))
for (const item of manifest.assets) {
  await copyFile(path.join(selected, item.svg), path.join(artworkRoot, `${item.name}.svg`))
}
await copyFile(path.join(selected, manifest.brand_mark), path.join(artworkRoot, 'comeback.svg'))
for (const size of [180, 192, 512]) {
  await copyFile(path.join(selected, `icons/app-icon-${size}.png`),
    path.join(publicRoot, `icons/app-20261106-${size}.png`))
}
await copyFile(path.join(selected, manifest.app_icon), path.join(publicRoot, 'icons/app-20261106.svg'))

// Maskable icons need more breathing room than the regular square design export.
const foreground = await sharp(path.join(selected, manifest.brand_mark)).resize(390, 390).png().toBuffer()
await sharp({ create: { width: 512, height: 512, channels: 3, background: '#9bf1cd' } })
  .composite([{ input: foreground, left: 61, top: 61 }]).flatten({ background: '#9bf1cd' }).png()
  .toFile(path.join(publicRoot, 'icons/app-20261106-maskable-512.png'))
console.log('Published 21 concept SVGs, brand fallback, vector icon and four dated PWA icons. Legacy resources unchanged.')
