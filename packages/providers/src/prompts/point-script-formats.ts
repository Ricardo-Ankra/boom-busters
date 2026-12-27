import { shortPhaseWindows, shortRulesFor } from '@boom-busters/schemas'
import type { BibleInUse, ReadingLevel, ShortFormat } from '@boom-busters/schemas'
import { readingRule, scriptRules } from './script'
import { STORY_HOOK_RULES, shortHookFormulas } from './short-hooks'
import { shortTellingRules } from './short-telling'

/**
 * The writer's instructions for a point Short of each format: a story keeps the
 * five beats and the hook formulas, a study tells one piece of research. A
 * Short with no format is written from the prompt in `point-script.ts`.
 */

export const STUDY_OPENING_RULES = `- It makes a stranger want to hear the rest. Lead with whichever is strangest in this study: the test itself, what the researchers needed to find out and why, or the most shocking thing that happened. An opening that only describes the set-up is not enough: "Students watched thirteen teachers and said how warm they seemed" gives nobody a reason to stay.
- One or two sentences, 30 words at most in all.
- A statement, or a question. A question must be one the Short answers.
- It names who was involved and what they saw or did, so it makes sense to someone who knows nothing.
- It says what was judged, never only that it was measured: "Their impressions of that teacher closely matched those of the students who'd had them all semester", never "Their scores matched". The opening never says score, scores, scored, ratings, accuracy or correlation, and speaks no decimal such as "point seven six".
- It never opens on a date, a researcher's name or a journal.
- Never "reportedly", "allegedly", "roughly", "approximately" or "according to" in the opening. Where a fact needs its source, make the source the subject or give it in a later part.
- It never claims more than the study found. A single study's finding is told as what happened in it, not as a law about people.`

export const STUDY_MODEL_SCRIPT = `Strangers watched a teacher for thirty seconds with the sound off. Their impressions of that teacher closely matched those of the students who'd had them all semester.

Two Harvard psychologists wanted to know how much a first glance really tells you. So in 1993 they filmed thirteen teachers, each taking a real class, and cut every hour down to three ten-second clips.

They played the clips on mute to undergraduates with no training in judging teachers, and asked how warm and how competent each one seemed.

You'd expect that to be guesswork. But the teachers the strangers scored highest were, by and large, the ones whose own students scored them highest. And it wasn't just good looks, because allowing for those barely changed the match.

So when you meet someone new and feel you already have a read on them, you may be picking up something real. But it's how they come across, not proof of what they're like.`

/** The last part of each format, said the same way to the writer and to a rewrite. */
export const STUDY_LAST_PART = `what the result says about the viewer. It ends on a full sentence that would make sense if the video stopped there. It never leads into the opening, never names the full video, the film, the channel, a link, a comment or the description, and asks for nothing.`

export const STORY_LAST_LINE = `the last thing heard, on a complete sentence. It closes the story. It may echo the opening, as a whole sentence of its own. It never names the full video, the channel, a link, a comment or the description, and asks for nothing.`

/** What both formats hold to, after the film's rules and over them. */
function shortOwnRules(format: ShortFormat, readingLevel: ReadingLevel | undefined): string {
  const study = format === 'study'
  return `The rules before "The Short you are writing" were written for the films. Use them for how a sentence is told. Where these disagree with the Short's own rules, the Short's own rules win: they are everything from "The Short you are writing" on. In particular:
- The length and the phases are the ones given here. A Short has no chapters, outline, hand-off, withholding or close. Where a rule above speaks of a film or a chapter, read it as this Short when it is about how a sentence is told, and drop it when it is about how a film is built. The chapters in the message are source material only.
- No stage directions: write nothing in square brackets, neither [pause] nor a tone of voice. Punctuation is the only pacing.
- Invent no scene, and never borrow the film's own running scene, the everyday moment it opens on and returns to.${
    study
      ? `
  The last part may speak to the viewer about their own life in general words, as the model script does. That is not the summing-up banned above.
- The ban above on rhetorical questions does not cover an opening question the Short answers.
- A finding keeps its standing and is told as what happened in that study, never as settled for everyone. Saying who ran the study is always allowed, whatever the rule on naming sources says. Neither needs a sentence of its own about what is unproven.`
      : `
  A last line that echoes the opening is not the summing-up banned above.`
  }
- No correlation figure is spoken at all, whatever a rule above says about saying one. Say how closely two things matched, in words. A percentage may be said in a form people can picture ("about seven times in ten").${
    readingRule(readingLevel) === ''
      ? ''
      : `
- The reading level's sentence limits still apply. The app does not measure this Short by chapter, so ignore the sentence that says it does.`
  }

Whatever else:
- Nothing is mentioned before it is introduced: no clips, group, person, deal or meeting the Short has not set up itself.
- The opening makes sense alone, to someone who knows nothing about the film.
- The last line is a complete sentence. It never stops part-way.
- Facts come from the chapters and the claims in the message, and from nowhere else; where a rule above says the dossier, it means these. The claims may fill in who someone was, what they were asked and how it was set up. Never add a number, an event or a reaction they do not give.
- The words never ask for a subscribe, a like, a comment or a click, and never name the full video, the channel, a link or the description.`
}

function length(format: ShortFormat): string {
  const rules = shortRulesFor(format)
  return `one vertical Short of about ${Math.round(rules.runtimeTargetMs / 1000)} seconds, ${rules.wordsMin} to ${rules.wordsMax} words in all`
}

function studyInstructions(): string {
  const windows = shortPhaseWindows('study')
  const { labels } = shortRulesFor('study')
  const part = (phase: keyof typeof windows): string =>
    `${labels[phase]} (${windows[phase]}), phase "${phase}"`
  return `Write the narration for ${length('study')}, about one study: the talking point in the message. Tell that one study. A second is mentioned only if the first cannot be understood without it.

One paragraph per phase, in this order:
1. ${part('hook')}: the shocking claim, the test or the question that makes a stranger want the answer, clear on its own, by the opening rules below. Open on the point's opening draft unless it breaks one. No greeting, no channel name, no "in this video".
2. ${part('stakes')}: what the researchers wanted to find out and why, and how they set it up.
3. ${part('delivery')}: who took part, what they saw or did, and what they were asked.
4. ${part('resolution')}: what anyone would expect, then the result, joined by but.
5. ${part('bridge')}: ${STUDY_LAST_PART}

## The opening
${STUDY_OPENING_RULES}
Where a passage of the channel's sets the scene before the result, these rules win.

## The telling
- The researchers' names are optional. "Two Harvard psychologists" is enough; a name earns its place only when it helps.
- A result says which people it was about. Where two groups' answers showed different things, never merge them.
- A later part may say who was scored highest, once the test has said what was being scored.

## The model script
This is the telling to copy: one study set up, tested and brought home in the five parts. Copy how it is told, and never copy its subject or its wording. If your study is the same one, take every fact from your own chapters and claims and tell it afresh.
Copy its order and how much it explains; the sentence rules above still apply to your own words.

${STUDY_MODEL_SCRIPT}`
}

function storyInstructions(bible: BibleInUse): string {
  const windows = shortPhaseWindows('story')
  return `Write the narration for ${length('story')}, about the talking point in the message. It pays off its own question. A Short this length holds one point and one turn: when the material runs long, leave a beat out of the delivery rather than squeezing every sentence.

One paragraph per phase, in this order:
1. HOOK (${windows.hook}), phase "hook": one sentence or two. The first is the hook formula's first beat and follows the hook rules below; a second, if you use one, says who or what the first is about. Open on the point's hook draft unless it breaks a hook rule. No greeting, no channel name, no "in this video".
2. STAKES (${windows.stakes}), phase "stakes": any later beats of the hook formula, then why it matters: the cost, the paradox, who stood to lose.
3. DELIVERY (${windows.delivery}), phase "delivery": the substance, with "but" and "then" turns rather than "and".
4. RESOLUTION (${windows.resolution}), phase "resolution": the answer to the hook's promise, in plain words. Pay it off; do not withhold it.
5. LAST LINE (${windows.bridge}), phase "bridge": ${STORY_LAST_LINE}

The hook rules and formulas, which the HOOK paragraph follows:
${STORY_HOOK_RULES}${shortHookFormulas(bible)}

Where a passage of the channel's sets the scene before the result, the hook rules win. The first sentence keeps its 4 to 9 words whatever a rule above says about sentence length.`
}

/**
 * The system prompt of a formatted Short, ready for `fillSlots`: the film's
 * telling rules, then the Short's own, then the limits and the answer's shape.
 */
export function formattedShortSystem(input: {
  bible: BibleInUse
  format: ShortFormat
  readingLevel?: ReadingLevel
  /** The limits and the JSON shape, shared with a Short of no format. */
  answer: string
}): string {
  const { bible, format, readingLevel, answer } = input
  const instructions = format === 'study' ? studyInstructions() : storyInstructions(bible)
  return `You are writing a Short, a video of about a minute that stands on its own. The channel's telling rules come first and the Short's own job follows them, under "The Short you are writing".

${shortTellingRules({ bible, format, ...(readingLevel ? { readingLevel } : {}) })}${scriptRules(bible)}

## The Short you are writing

${instructions}

## The Short's own rules

${shortOwnRules(format, readingLevel)}
- Each paragraph carries the chapterIndex whose part of the story it draws from, so the edit can show that chapter's visuals behind it.

${answer}`
}
