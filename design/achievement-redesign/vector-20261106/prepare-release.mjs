import { execFileSync } from 'node:child_process'
import { copyFile, cp, mkdir, mkdtemp, readFile, readdir, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const base = 'b733ac2'
const overlay = [
  'web/index.html',
  'web/vite.config.ts',
  'web/src/lib/achievementTiers.ts',
  'web/src/components/Achievements.tsx',
  'web/src/components/AccessGate.tsx',
  'web/src/components/TabBar.tsx',
  'web/src/demo/achievements.tsx',
  'web/src/demo/learning-experience.tsx',
  'web/src/demo/playful/App.tsx',
]
const stage = await mkdtemp(path.join(tmpdir(), 'easyspeak-resource-release-'))
const archive = path.join(stage, 'baseline.tar')
execFileSync('git', ['archive', '--format=tar', '--output', archive, base, 'web'], { cwd: root })
execFileSync('tar', ['-xf', archive, '-C', stage])
for (const name of overlay) {
  await copyFile(path.join(root, name), path.join(stage, name))
}
await cp(path.join(root, 'web/public/achievements/concept-20261106'),
  path.join(stage, 'web/public/achievements/concept-20261106'), { recursive: true })
for (const name of ['180.png', '192.png', '512.png', 'maskable-512.png', '.svg']) {
  const file = name === '.svg' ? 'app-20261106.svg' : `app-20261106-${name}`
  await copyFile(path.join(root, 'web/public/icons', file), path.join(stage, 'web/public/icons', file))
}
await symlink(path.join(root, 'node_modules'), path.join(stage, 'node_modules'))
await mkdir(path.join(stage, 'web/node_modules'))
// Keep compiler build state and Vite config caches private to this build.
for (const name of (await readdir(path.join(root, 'web/node_modules')))
  .filter(name => !name.startsWith('.') || name === '.bin')) {
  await symlink(path.join(root, 'web/node_modules', name), path.join(stage, 'web/node_modules', name))
}
const evidence = {
  baseline: execFileSync('git', ['rev-parse', base], { cwd: root, encoding: 'utf8' }).trim(),
  stage, overlay, resources: ['web/public/achievements/concept-20261106', 'web/public/icons/app-20261106*'],
  excludedWorkingTreeFiles: execFileSync('git', ['diff', '--name-only'], { cwd: root, encoding: 'utf8' })
    .trim().split('\n').filter(name => name && !overlay.includes(name)),
  baselineEntryMatchesLocalDist: (await readFile(path.join(root, 'web/dist/index.html'), 'utf8'))
    .includes('/assets/index-Baa-YegE.js'),
}
await writeFile(path.join(stage, 'resource-build.json'), JSON.stringify(evidence, null, 2) + '\n')
console.log(JSON.stringify(evidence, null, 2))
