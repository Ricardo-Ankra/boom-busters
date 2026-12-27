import type { BibleInUse } from '@boom-busters/schemas'
import { exampleEntriesBlock } from './bible'

/**
 * The rules a Short's first sentence is written to (decision 537): the first
 * sentence alone has to stop a viewer who is scrolling past. Shared by the
 * talking-points prompt (the `hook` field), the point-script prompt (the HOOK
 * phase) and the one-paragraph rewrite. `hookIssues` in the schemas package
 * checks the mechanical lines on a model's answer.
 */
export const SHORT_HOOK_RULES = `The first sentence alone has to stop a viewer who is scrolling past. Build the hook from one of the channel's Short hook formulas.
- The first sentence is 4 to 9 words: active voice, past tense, a concrete subject and a hard verb (paid, sold, left, hid, lost, signed).
- The strangest fact comes first. No setup: no date, no year, no "In 2023", no "Back in", no regulator or source stacked before the subject.
- Never "reportedly", "allegedly", "roughly", "approximately" or "according to" in the first sentence. Where a fact needs its source, make the source the subject in two or three words ("Prosecutors say", "A jury found") or give it in the second sentence. Never drop it.
- A hedge moves out of the first sentence, never out of the Short.
- At most one number in the first sentence, said round.
- The first sentence is a statement, never a question.
- The hook's promise is one the Short keeps before it ends.`

/** A story Short's hook rules: the same first sentence, and room to say who it is about. */
export const STORY_HOOK_RULES = `${SHORT_HOOK_RULES}
- The hook may take a second sentence, which says who or what the first is about.`

/** The formulas listed when the channel's Bible has none of its own. */
export const DEFAULT_SHORT_HOOK_FORMULAS = `- Three-beat contradiction: "X did A. Then B. C still happened."
- Who got paid: "Staff got nothing. The founder sold first."
- Number against number: "$47 billion in January. Dead by October."
- The loser who won: "The company died. Its founder bought a house."
- Consequence first: "Forty thousand lost their savings. It started with one spreadsheet."
- Their own words: "'Entirely independent,' he said. Nine months later, his biggest investor hired him."`

/** The channel's Short hook formulas, or the six defaults when it has none. */
export function shortHookFormulas(inUse: BibleInUse): string {
  const own = exampleEntriesBlock("The channel's Short hook formulas", inUse.bible.shortHooks)
  return own !== ''
    ? own
    : `\n\n## The channel's Short hook formulas\n\n${DEFAULT_SHORT_HOOK_FORMULAS}`
}

/** The rules and the formulas together, ready to follow a prompt's own lead-in. */
export const shortHookBlock = (inUse: BibleInUse): string =>
  `${SHORT_HOOK_RULES}${shortHookFormulas(inUse)}`

/** The loop rule for a Short's last paragraph (phase id `bridge`). */
export const SHORT_LOOP_RULE =
  "one sentence, the last thing heard. It closes the story and runs back into the hook: its last words lead straight into the hook's first sentence, so a replay sounds like one take. It never names the full video, the channel, a link, a comment or the description, and asks for nothing."
