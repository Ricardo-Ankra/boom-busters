import type { BibleInUse, ReadingLevel, ShortFormat } from '@boom-busters/schemas'
import { ATTRIBUTION_RULE, houseStyle, passageExamples, readingRule } from './script'
import { SCRIPT_CRAFT_SCIENCE } from './script-craft'

/**
 * The film's telling rules, as a Short's writer reads them. The Short writer
 * had the script rules and the hook block only, so its scripts came out
 * clipped and short of context. How a film is built (chapters, withholding,
 * the opening's first minute) is left out; where a rule taken from a film
 * still disagrees with a Short, the Short's own prompt says which wins.
 */

/** One "## " section of a craft text, heading included, so a Short can take that part alone. */
export function craftSection(craft: string, heading: string): string {
  const section = craft.split(/^(?=## )/m).find((part) => part.split('\n')[0] === `## ${heading}`)
  if (section === undefined) throw new Error(`the craft text has no section "${heading}"`)
  return section.trim()
}

/**
 * Returned with the bible's markers unfilled, as `houseStyle` returns them: the
 * request builder fills the whole prompt once.
 */
export function shortTellingRules(input: {
  bible: BibleInUse
  format: ShortFormat
  readingLevel?: ReadingLevel
}): string {
  const study = input.format === 'study'
  return [
    houseStyle(input.bible.bible, { explains: study }),
    // `houseStyle` leaves this out for a telling that explains; an ALLEGED
    // claim is attributed in a Short of either kind.
    study ? ATTRIBUTION_RULE : '',
    readingRule(input.readingLevel),
    passageExamples(input.bible),
    study ? `\n\n${craftSection(SCRIPT_CRAFT_SCIENCE, "In the viewer's words")}` : '',
  ].join('')
}
