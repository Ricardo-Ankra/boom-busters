import { readdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Writes src/fonts/google-fonts.json (decision 491): every Google Fonts
 * family that @remotion/google-fonts knows, under Google's own name, with
 * the upright weights it serves and whether it is monospaced. Families
 * without a Latin subset are left out: the films are in English.
 *
 * Run after bumping @remotion/google-fonts:
 *   pnpm --filter @boom-busters/compositions fonts:catalog
 */

interface FontInfo {
  fontFamily: string
  url: string
  subsets: string[]
  fonts: Record<string, Record<string, unknown>>
}

const require = createRequire(import.meta.url)
const here = path.dirname(fileURLToPath(import.meta.url))
const cjs = path.join(
  path.dirname(require.resolve('@remotion/google-fonts/package.json')),
  'dist',
  'cjs',
)
const SKIP = new Set(['index', 'base', 'from-info'])
const MONO = /\b(Mono|Code)\b|Courier|Inconsolata|Cousine|Anonymous Pro|Cutive Mono|Nova Mono/

const fonts: [string, number[], 1?][] = []
for (const file of readdirSync(cjs)) {
  if (!file.endsWith('.js') || SKIP.has(file.slice(0, -3))) continue
  const mod = require(path.join(cjs, file)) as { getInfo?: () => FontInfo }
  if (typeof mod.getInfo !== 'function') continue
  const info = mod.getInfo()
  const upright = info.fonts['normal']
  if (!info.subsets.includes('latin') || !upright) continue
  const weights = Object.keys(upright)
    .map(Number)
    .filter((weight) => Number.isInteger(weight))
    .sort((a, b) => a - b)
  if (weights.length === 0) continue
  // Google's own name, from the family's CSS URL: Remotion renames a few
  // ("Source Serif Four" is "Source Serif 4"), and the CSS API wants Google's.
  const match = /[?&]family=([^:&]+)/.exec(info.url)
  const family = match?.[1] ? decodeURIComponent(match[1].replace(/\+/g, ' ')) : info.fontFamily
  fonts.push(MONO.test(family) ? [family, weights, 1] : [family, weights])
}
fonts.sort((a, b) => a[0].localeCompare(b[0]))

const out = path.join(here, '..', 'src', 'fonts', 'google-fonts.json')
writeFileSync(out, JSON.stringify(fonts) + '\n')
process.stdout.write(`wrote ${fonts.length} families to ${out}\n`)
