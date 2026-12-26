import type { GroundedResearch } from '@boom-busters/schemas'
import { unstop } from './dossier-render'

/** The marker a scene carries when the dossier could not find its quote. */
const UNPLACED = ' (unplaced)'

/** Opens a scene's source text, and tells the list that a line carries some. */
const SOURCE_TEXT_OPEN = ' Source text: «'

/** The most of a source's own words a scene line carries. */
const SOURCE_TEXT_MAX = 400

/**
 * The source's own words behind a scene, so the writer can let a person speak:
 * the Mistral dossier held 35 scenes with their source text and its script
 * quoted nobody, because no prompt but the self-check's ever printed one. Only
 * text the app found in the document is shown.
 */
const sourceText = (ref: { found: boolean; quote: string | null }): string => {
  const quote = ref.quote?.replace(/\s+/g, ' ').trim() ?? ''
  if (!ref.found || quote === '') return ''
  return `${SOURCE_TEXT_OPEN}${quote.length > SOURCE_TEXT_MAX ? `${quote.slice(0, SOURCE_TEXT_MAX - 1).trimEnd()}…` : quote}»`
}

/**
 * The dossier's scenes as plain lines, the one reading both the script's
 * drafter and its reviewer share so a scene number means the same to each.
 * The stored research wins; a dossier without it falls back to the Timeline
 * section of its markdown.
 */
export function sceneLines(dossier: {
  research: GroundedResearch | null
  contentMd: string
}): string[] {
  const scenes = dossier.research?.scenes ?? []
  if (scenes.length > 0) {
    return scenes.map(
      (scene) =>
        `${scene.when} — ${unstop(scene.what)} (${scene.who}). ${scene.why.trim()}` +
        sourceText(scene.ref) +
        // A scene whose quote was not found stays in the list marked, as the dossier renders it.
        (scene.ref.found ? '' : UNPLACED),
    )
  }
  const lines = dossier.contentMd.split(/\r?\n/)
  const start = lines.findIndex((line) => /^## Timeline\s*$/.test(line))
  if (start === -1) return []
  const out: string[] = []
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith('## ')) break
    if (!line.startsWith('- ')) continue
    // The marker is read first, so the source link that sits before it can be stripped.
    const unplaced = /\s*\(unplaced\)\s*$/.test(line)
    const text = line
      .slice(2)
      .replace(/\s*\(unplaced\)\s*$/, '')
      .replace(/\s*\(\[source\]\(.*\)\)\s*$/, '')
      .replace(/\*\*/g, '')
      .replace(/\*/g, '')
      .trim()
    if (text) out.push(unplaced ? `${text}${UNPLACED}` : text)
  }
  return out
}

/** How the source text beside a scene may be used; printed only when a scene carries some. */
export const SOURCE_TEXT_RULE = `Source text, between « and », is the source's own words. Where it prints, inside quotation marks, words a named person said or wrote, the narration may quote them: exactly as printed, in quotation marks, with the speaker named, at most about twenty words at a time. The rest of it is the journalist's sentence and is never presented as speech. Words printed in another language are paraphrased, never quoted.`

/** A scene line as it was before it carried its source text, which always ends the line. */
const withoutSourceText = (scene: string): string => {
  const at = scene.indexOf(SOURCE_TEXT_OPEN)
  return at === -1 ? scene : scene.slice(0, at)
}

/**
 * The scenes numbered S1, S2, so a scene stays apart from a claim number. Only
 * a documentary's writer is shown the sources' own words (decision 582).
 */
export function sceneList(given: readonly string[], documentary = false): string {
  if (given.length === 0) return 'No scenes.'
  const scenes = documentary ? given : given.map(withoutSourceText)
  const list = scenes.map((scene, at) => `[S${at + 1}] ${scene}`).join('\n')
  return scenes.some((scene) => scene.includes(SOURCE_TEXT_OPEN))
    ? `${list}\n\n${SOURCE_TEXT_RULE}`
    : list
}
