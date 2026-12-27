import {
  BANNED_WORDS,
  LONG_CHAPTER_WORDS,
  LONG_SCRIPT_WORDS,
  OUTLINE_BEAT_MAX,
  OutlineSchema,
  SelfCheckSchema,
  SHORTS_CANDIDATES_MAX,
  SHORTS_HOOK_MAX,
  SHORTS_SENTENCE_MAX,
  ShortsCandidatesSchema,
  TEASER_PARAGRAPH_MAX,
  TEASER_PARAGRAPH_MIN,
  TEASER_PARAGRAPHS_MAX,
  TEASER_PARAGRAPHS_MIN,
  TEASER_TITLE_MAX,
  TEASER_TITLE_MIN,
  TeaserScriptSchema,
  ValidationError,
  claimCarriesArticle,
  CLOSE_WORDS,
  chapterTargetWords,
  claimCarriesPost,
  countWords,
  filmIsDocumentary,
  openingBudget,
  readingTarget,
  researchProfileOf,
  scriptTargetWords,
  searchBriefLine,
  splitSentences,
} from '@boom-busters/schemas'
import type {
  BibleInUse,
  ChannelBible,
  IntroLinePlacement,
  LegalStatus,
  Outline,
  OutlineChapter,
  ResearchProfile,
  ReadingLevel,
  ResearchProfileKey,
  SearchBrief,
  SelfCheck,
  ShortsCandidate,
  TeaserScript,
} from '@boom-busters/schemas'
import { z } from 'zod'
import { channelRulesBlock, exampleEntriesBlock, fillSlots, literalBibleText, noun } from './bible'
import { formatIssues, parseJsonCompletion } from './json'
import { capList, dropItems, ignoreRepairs, overLimit, trimField } from './repair'
import type { Note } from './repair'
import { SCRIPT_CRAFT, SCRIPT_CRAFT_CALM, SCRIPT_CRAFT_SCIENCE } from './script-craft'
import { sceneList } from './script-scenes'
import { OUTLINE_THINKING_TOKENS, outputBudget, SCRIPT_THINKING_TOKENS } from '../llm/types'
import type { LLMTaskRequest } from '../llm/types'

/**
 * The script stage's prompts (build spec section 7.2): outline → chapters
 * drafted sequentially → self-check → Shorts-candidate marking.
 *
 * The rule threaded through all of them is that the script may only assert
 * what the dossier's claims support. Chapters are drafted against a numbered
 * claim list, and the self-check pass reads the same list back to find the
 * sentences that went beyond it.
 */

export interface ScriptClaim {
  id: string
  text: string
  sourceUrl: string | null
  confidence: string
  /**
   * The claim's legal status. Only an accusation carries a marker: `alleged`
   * prints ALLEGED and `ruled` prints RULED. `none`, a plain fact, and an
   * absent value print nothing, so the writer does not hedge a plain fact.
   */
  legal?: LegalStatus
  /**
   * The kind of source behind the claim. Only a `major_outlet` claim with a
   * surviving URL can back a headline shot (decision 257), so the claim list
   * marks those and the runner enforces it.
   */
  sourceType?: string
  /**
   * What the research profile says about the claim's evidence, in the profile's
   * script wording (for example "ONE STUDY"). Absent for a profile with no
   * evidence axis, and for a claim stored without one.
   */
  standing?: string
  /**
   * The claim's verified source quotes. Only the self-check prints them, so the
   * writer's claim list stays as it was.
   */
  quotes?: string[]
}

function legalMarker(legal: LegalStatus | undefined): string {
  if (legal === 'alleged') return ' — ALLEGED, not ruled'
  if (legal === 'ruled') return ' — RULED'
  return ''
}

/**
 * The claim list every drafting and checking prompt sees.
 *
 * Numbered so the self-check pass can refer to a claim by id without the model
 * having to reproduce a 26-character ULID correctly — which it will not do
 * reliably, and a mistyped id silently drops a claim reference.
 */
export function claimList(claims: readonly ScriptClaim[]): string {
  if (claims.length === 0) return 'No claims survived review. Do not assert any specific facts.'

  return claims.map((claim, index) => claimLine(claim, index)).join('\n')
}

/** One claim's numbered line; the single place a claim's line is built. */
function claimLine(claim: ScriptClaim, index: number): string {
  return (
    `[${index + 1}] (id: ${claim.id}) ${claim.text}` +
    `${legalMarker(claim.legal)}` +
    `${claim.confidence === 'unverified' ? ' — UNVERIFIED' : ''}` +
    `${claim.standing ? ` — ${claim.standing}` : ''}` +
    `${claimCarriesArticle(claim) ? ' — NEWS ARTICLE' : ''}` +
    `${claimCarriesPost(claim) ? ' (X POST)' : ''}`
  )
}

/**
 * Which facts name their source aloud. The Mistral film said "according to" 19
 * times in 2,460 words, 12 of them "according to news reports" over funding
 * rounds nobody disputes: the ownership brief asked for attribution on every
 * claim, and the channel's saved hedging rules predate the claim markers and
 * ask for "reportedly" on anything no court has ruled on. This rule says which
 * facts are attributed and the hedging rules keep the wording, so a saved
 * bible does not have to change first. A science film keeps its own rule: who
 * ran a study is part of the finding.
 */
export const ATTRIBUTION_RULE = `

When a source is named aloud. This decides WHICH facts name a source; the rules above decide only the wording of the ones that do, whatever they say about claims no court has ruled on.
- Name the source aloud for exactly these: a claim marked ALLEGED; an opinion, a judgement or a forecast; what a person or an organisation says about itself or about a rival; a figure somebody estimated, surveyed or ranked.
- Every other claim is a fact of the record: a founding, a deal, a price, an appointment, a launch, a dated event. State it plainly, with no source and no hedge. The app lists the sources in the description.
- A source named aloud has a name. Never "according to news reports", "reports say", "media reports" or "sources say": they name nobody, and the listener hears doubt about a fact that has none.
- A named source goes where it is lightest, once per passage. Never open two sentences in a row with one.`

/**
 * The "written for the ear" block exists because the script's only consumer
 * is a text-to-speech voice (ElevenLabs Eleven v3), whose levers are the
 * words, the punctuation, and bracketed narration tags. Scripting guidance —
 * contractions, short sentences, punctuation as pacing — is drafting advice,
 * so it belongs here, at drafting time, rather than being applied paragraph
 * by paragraph in review after the audio came out wrong.
 *
 * The "Sound like a person" block distils github.com/harshaneel/humanize
 * (MIT) down to the levers that survive being read aloud: the banned
 * vocabulary, sentence-length burstiness, hedge surgery, asymmetric
 * contrast, one canonical name per referent, no scaffolding. Two of its
 * rules are deliberately NOT taken: em dashes stay (they are this
 * narrator's hesitation channel, not decoration), and the legal hedges
 * ("alleged", "reportedly") are mandatory here, not filler — a humanizer
 * that deleted them would walk defamation into a script.
 *
 * The "Spell it out" block (decision 557) answers the clipped drafts: our
 * chapters averaged 8.7 words a sentence with a connective in 4% of them,
 * where Veritasium and Hidden Brain run 14 to 17 words and 30 to 39%. Every
 * film, both channels: name who acted and on what, join a fact to its reason,
 * keep short sentences for the turn. Vivid wording of what a source says is
 * the writer's; a new fact never is.
 */
export function houseStyle(
  bible: ChannelBible,
  /**
   * `explains` is a film that builds an explanation (decision 555): the
   * viewer's own scene is the writer's to invent, and with `turnQuestion` a
   * chapter may ask one question aloud and answer it. Cause and effect share a
   * sentence in every film since decision 557.
   */
  options: {
    openingQuestion?: boolean
    explains?: boolean
    turnQuestion?: boolean
    /** A calm telling keeps the bible's own attribution wording. */
    calm?: boolean
  } = {},
): string {
  const audience = bible.audience.trim()
  const language = languageName(bible.language)
  const explaining = options.explains === true
  const turnQuestion = explaining && options.turnQuestion === true
  const questionException = options.openingQuestion
    ? turnQuestion
      ? "except the one that ends the opening and asks the film's central question, and one real question a chapter may ask aloud and then answer; "
      : "except the one that ends a documentary's opening and asks its central question; "
    : turnQuestion
      ? 'except one real question this chapter may ask aloud and then answer; '
      : ''
  return `You write narration for ${audience ? `${literalBibleText(audience)}, for ` : ''}a documentary channel about
[[example:script-channel-subject]]. The subjects are real ${literalBibleText(noun(bible, 'plural'))} and
living people.
${
  language
    ? `
Write every word of the narration in ${language}, whatever language the claims and these rules are in.
`
    : ''
}
Voice: ${literalBibleText(bible.narrationRegister)}. No rhetorical questions, ${questionException}no "buckle up", no
addressing the audience as "guys". Let the facts carry it.

Sound like a person, not a language model:
- Never write: ${BANNED_WORDS.map((word) => (word.includes(' ') ? `"${word}"` : word)).join(', ')}.
- Vary sentence length, and never three same-length sentences in a row:
  metronomic pacing is the loudest tell there is once it is read aloud. A row
  of short, clipped sentences is the same tell. Where one thing causes or
  explains another, keep both in one sentence.
- One canonical name per person or ${literalBibleText(noun(bible, 'singular'))}, then pronouns. Never [[example:script-elegant-variation]] — elegant
  variation is a tell, and it makes a listener work out who you mean. Where
  "they" or "it" could point at two people, groups or things, say the noun
  again: a listener cannot go back and check.
- The scenes are the dossier's: use them for what people did, wanted and said.
  The claims are the facts. A detail in neither is not yours to write. The
  wording is yours: say what the sources report vividly ("a room full of
  strangers", "in front of the whole board"), but never add a number, an
  event or a reaction they do not report.${
    explaining
      ? `
  The one thing you invent is the viewer's own everyday scene: second person,
  with no real person, figure, date or quote in it.`
      : ''
  }
- Make contrasts asymmetric. Never "not just X, it's Y", never a neatly
  balanced pair, never a drumbeat of exactly three parallel items.
- Cut empty hedges: "generally", "arguably", "in many cases", "some would
  say". Say the thing. The [[example:script-hedge-kind]] in the hard rules below are the
  opposite of empty and are never cut.
- No summing-up anywhere. A chapter ends on its last fact, not on a
  restatement or a moral, and no paragraph in its middle restates what the
  listener has already heard. The one exception is the film's close, which
  the final chapter's contract describes: a reading, an echo and an open
  thread, never a recap.${
    explaining
      ? `
  A return to the viewer's own scene is not a summing-up, and neither is the
  one stock-take sentence the craft rules give the film's middle chapter.`
      : ''
  }

Spell it out for the listener, who hears every sentence once:
- A sentence that carries a fact says who acted and what they acted on.
  Never leave the listener to supply either: not "they guessed half would
  notice", but "the students guessed half of the strangers would notice the
  T-shirt".
- Join a fact to its reason or its consequence with because, so, but or which
  meant, wherever the sources give the reason. A row of bare facts, one to a
  sentence with the reasons cut out, reads as a list, not a story.
- Short sentences are for the turn: the result, the reversal, the line that
  should land. Never one short sentence per fact.
- Explain a term, an organisation or a statistic in the sentence where it
  first appears.
- Make a figure easy to picture with the sources' own numbers: "twenty per
  cent, about one person in five". Never a new number.

Written for the ear, not the eye. Every word you write is read aloud by a
text-to-speech narrator, and punctuation is its pacing:
- A full stop is a beat; an em dash or ellipsis is a hesitation. Punctuate for
  how the sentence should be SPOKEN — and if the hesitation is not deliberate,
  it is a full stop.
- Use contractions where speech would ("it's", "they'd") — the narrator reads
  stiffly without them.
- Break any sentence you would have to take a breath in the middle of.
- Where the delivery needs a deliberate silence — before a reveal, after a
  number that should land — write [pause], or [long pause] for real weight,
  inside the sentence or between sentences of the paragraph. The narrator
  treats them as intent, not milliseconds. Never write a tag as its own
  paragraph: a paragraph is one voice take, and a take must contain spoken
  words — the silence between paragraphs already exists without a tag.
- Anything in square brackets is a stage direction the narrator acts on but
  never reads aloud. Direct the read inline where a line's delivery is the
  point: [sighs] before the resignation letter, [whispers] for the detail
  nobody said out loud, [exhales], or free-form direction like
  [grave, measured] or [emphasis on "never"]. A handful per chapter, placed
  where they earn their keep — the default register is even and unforced,
  and a script that gasps at everything gasps at nothing. A handful of tags
  per chapter, at most one every 120 words, and [long pause] at most once.
- Numbers, dates and abbreviations are read exactly as written: write
  [[example:script-read-aloud-numbers]].

${literalBibleText(bible.hedgingRules)}${explaining || options.calm === true ? '' : ATTRIBUTION_RULE}`
}

/** The channel's own script rules, protected so `fillSlots` leaves their text as typed. */
export const scriptRules = (inUse: BibleInUse): string =>
  literalBibleText(channelRulesBlock(inUse.bible, 'script'))

/**
 * The format's reading level as rules a writer can follow (decision 498):
 * sentence length, one idea a sentence, plain words, the point before its
 * source, no packed lists or asides. Empty without a level, so every request
 * of a format with none is unchanged. The app measures the result. Since
 * decision 557 the average is a floor as well as a ceiling, and a fact keeps
 * its reason in every film, not only an explaining one (decision 555).
 */
export function readingRule(level: ReadingLevel | undefined): string {
  const target = readingTarget(level)
  if (!target) return ''
  const [low, high] = target.averageWords
  return `

## Reading level

Write for a ${target.grade} reader: a Flesch Reading Ease of ${target.easeMin} to ${target.easeMax}. The app measures every chapter and sends back any sentence over ${target.sentenceCap} words.
- Sentences average ${low} to ${high} words, and none runs past ${target.sentenceCap}. A chapter that averages under ${low} reads as a list of facts: keep short sentences for the turn.
- One idea per sentence. Where a sentence would go on to a second idea after "and", "which" or a colon, end it and start a new one. A fact and its reason, a cause and its effect, an expectation and its result, and a contrast are each one idea: keep each in one sentence, joined by so, because or but.
- Everyday words: the short word over the long one. A technical term is explained in plain words where it first appears, in the same sentence or the next.
- The point first, then who found it. Never open a sentence with a source, a year and a list of names stacked before the verb.
- No list of three or more inside one sentence. Give each item its own sentence, or keep the strongest.
- No aside dropped between commas in the middle of a sentence. Give it a sentence of its own, or cut it.`
}

/**
 * The channel's own passages (decision 557), for every chapter: narration told
 * the way the owner wants it, so the writer copies the telling. Empty when the
 * bible has none, so every request of such a channel is unchanged by them.
 */
export const passageExamples = (inUse: BibleInUse): string =>
  exampleEntriesBlock(
    "The channel's own passages, for how a study or event is told. Copy how they are told: the scene before the result, who did what to whom, the reason joined to the fact. Never copy their subject, their facts or their wording",
    inUse.bible.passages,
  )

/** The channel's drafted hooks and openings, for the opening chapter's rules; empty when it has none. */
const openingExamples = (inUse: BibleInUse): string =>
  exampleEntriesBlock("The channel's own hooks, for the opening's first lines", inUse.bible.hooks) +
  exampleEntriesBlock(
    "The channel's own openings, for how the opening sets up a case",
    inUse.bible.openings,
  )

// ---------------------------------------------------------------------------
// Outline
// ---------------------------------------------------------------------------

/** A format's script playbook: tension (documentary craft) or calm (a telling to relax or sleep to). */
export type ScriptIntent = 'tension' | 'calm'

/** Whether a tension film on this bible builds an explanation rather than a plot (decision 497). */
const explains = (bible: { researchProfile?: ResearchProfileKey } | undefined): boolean =>
  bible?.researchProfile === 'science'

/** The opening's order in an explaining film (decision 555): the viewer first, then a result. */
const EXPLAINING_BEATS = `The opening chapter is the film's first minute, counted from its first word
wherever the chapter cut falls, in this order: the viewer's own moment in the
second person (the anchor scene: where they are, who is in front of them and
what they conclude, with its object said); then one result from the claims that
makes that moment strange, with what it means and never a detail of how the
study was run; within the first half minute the tension, what the viewer
believes about themselves set against what the result shows; one sentence of
promise, who the film is about and what the viewer will understand by its end;
then the film's central question in plain spoken words, which ends the opening
at the end of a paragraph inside its first minute; then the handover, where the
explanation starts unannounced. The opening states the result and withholds why
it happens. The opening chapter owns none of the claims it draws on: the chapter
that owns each one opens with one line of callback and narrates only the claims
it owns.`

/**
 * The craft file an intent selects; absent is tension. A tension format on a
 * science channel gets the science craft, whose spine is the explanation.
 */
export const craftFor = (
  intent: ScriptIntent | undefined,
  bible?: { researchProfile?: ResearchProfileKey },
): string =>
  intent === 'calm' ? SCRIPT_CRAFT_CALM : explains(bible) ? SCRIPT_CRAFT_SCIENCE : SCRIPT_CRAFT

/**
 * The opening chapter's rule. A tension film opens in four beats whatever its
 * format; the format's intro rule only decides voice and form inside them. A
 * calm telling lets the intro rule replace the default.
 */
const openingRule = (
  introRule: string | undefined,
  intent?: ScriptIntent,
  explaining = false,
): string => {
  const rule = introRule?.trim() ?? ''
  if (intent === 'calm') {
    return rule !== ''
      ? literalBibleText(rule)
      : `The opening chapter sets the scene: where and when the telling begins and who is
there, in plain, unhurried words. It glimpses no later moment and holds nothing back.`
  }
  if (explaining) {
    return rule !== ''
      ? `${EXPLAINING_BEATS}\n\nThis format's opening, which decides voice and register inside the beats: ${literalBibleText(rule)}`
      : EXPLAINING_BEATS
  }
  const beats = `The opening chapter is the film's first minute, in four beats, counted from its
first word wherever the chapter cut falls: a short first sentence that confirms
the click (the subject and what is at stake, with one concrete figure or
consequence from the claims); then at once, inside the first fifteen seconds, a
named person in one moment the claims or scenes record, where they are and what
they are doing or facing; within the first half minute the tension, two
claims set against each other; then the film's central question in plain
spoken words, which ends the opening at the end of a paragraph inside its first
minute; then the handover, where the story starts unannounced. The cold open
is a glimpse of the consequence, not the chapter: it states the outcome and its
figures and withholds how it happened. The opening chapter owns none of the claims of the
moment it glimpses: the chapter where the chronology returns to that moment
owns them, opens with one line of callback, and narrates only the claims it
owns.`
  return rule !== ''
    ? `${beats}\n\nThis format's opening, which decides voice and form inside the beats: ${literalBibleText(rule)}`
    : beats
}

/**
 * The format's fixed opening line for the outline: where the narrator speaks
 * it, so the opening is planned around it. Code places the line; the model
 * never writes it. Empty, not even a blank line, without one.
 */
function fixedOpeningRule(
  introLine: string | undefined,
  placement: IntroLinePlacement | undefined,
  intent?: ScriptIntent,
  wordsPerMinute?: number,
  explaining = false,
): string {
  const line = introLine?.trim() ?? ''
  if (line === '') return ''
  const quoted = `"${literalBibleText(line)}"`
  // A tension film speaks the line at the handover, after the opening's question, and it closes the opening chapter.
  if (intent !== 'calm') {
    const { openingWords } = openingBudget(wordsPerMinute)
    const beat = explaining
      ? "the viewer's moment, the result, the tension, the promise and the question"
      : 'the hook, the tension and the question'
    return `\n\nThe opening chapter ends on the film's central question, and a fixed line the channel wrote is spoken straight after it and closes that chapter: ${quoted}. Plan the question so that this line follows it naturally, and start the story with the next chapter's first sentence. So the first chapter is the opening alone: its "targetWords" is at most ${openingWords}, it narrates no claim in full, and its beat is ${beat}. The script itself never says the line or paraphrases it.`
  }
  return placement === 'after-opening'
    ? `\n\nThe opening chapter ends on a fixed line the channel wrote, spoken right after its last sentence: ${quoted}. Plan the opening so that this line follows it naturally, as the turn it leads to. The chapter itself never says the line or paraphrases it.`
    : `\n\nThe film's first words are a fixed line the channel wrote, spoken before the opening chapter: ${quoted}. The opening chapter follows it and never says it again.`
}

/**
 * The same line for the opening chapter's writer, as a message of its own;
 * null for any other chapter and without a line, so their requests are unchanged.
 */
function fixedOpeningBrief(
  chapterIndex: number,
  introLine: string | undefined,
  placement: IntroLinePlacement | undefined,
  intent?: ScriptIntent,
): string | null {
  const line = introLine?.trim() ?? ''
  if (chapterIndex !== 0 || line === '') return null
  if (intent !== 'calm') {
    return `The narrator speaks this fixed line straight after the opening's question: "${line}". It closes this chapter: end the chapter on the question, write nothing after it, and leave the story to start with the next chapter's first sentence. Write the question so the line follows it naturally. Never say the line yourself or paraphrase it.`
  }
  return placement === 'after-opening'
    ? `The narrator speaks this fixed line straight after your last sentence: "${line}". End the chapter so the line follows naturally: what you write is what it answers or points to. Never say the line yourself or paraphrase it.`
    : `The narrator speaks this fixed line just before your first sentence: "${line}". Never say it again or paraphrase it.`
}

/** Third-party search text as one quoted line, literal to `fillSlots`: it can neither start a line nor a bible marker. */
const quotedSearch = (text: string): string =>
  literalBibleText(JSON.stringify(searchBriefLine(text)))

/**
 * What the case's search brief adds to the outline's rules; nothing, not even a
 * blank line, without a brief. The keyword rules need a target keyword, the
 * subject rule only a subject.
 */
function outlineSearchRules(brief: SearchBrief | null | undefined): string {
  if (!brief) return ''
  const keyword = brief.targetKeyword ? quotedSearch(brief.targetKeyword.keyword) : null
  const subject = searchBriefLine(brief.subject) ? quotedSearch(brief.subject) : null
  const rules = [
    ...(keyword
      ? [`The central question is one a person searching ${keyword} would recognise as theirs.`]
      : []),
    ...(subject ? [`Name ${subject} in the first 30 seconds of narration.`] : []),
    ...(keyword
      ? [
          `The phrase ${keyword} may be spoken once where it is natural; never repeat it, or bend a sentence toward it, for search.`,
        ]
      : []),
  ]
  return rules.length > 0 ? `\n\n${rules.join('\n')}` : ''
}

/** The searched questions, one quoted line each, closing the dossier message; empty without any. */
function outlineSearchedQuestions(brief: SearchBrief | null | undefined): string {
  const questions = (brief?.searchedQuestions ?? [])
    .map((question) => searchBriefLine(question))
    .filter(Boolean)
  return questions.length > 0
    ? `\n\nSearched questions:\n${questions.map((q) => `- ${JSON.stringify(q)}`).join('\n')}`
    : ''
}

/**
 * How a long script is cut (spec section 8): chapters a thousand words or
 * under, so each one drafts, self-checks and shot-plans in one step and one
 * answer. Empty for any script the app allowed before runtimes rose past 60
 * minutes, so those prompts are unchanged.
 */
function chapterSizeRule(targetWords: number): string {
  if (targetWords <= LONG_SCRIPT_WORDS) return ''
  const chapters = Math.ceil(targetWords / LONG_CHAPTER_WORDS)
  return `, in chapters of about 800 to ${LONG_CHAPTER_WORDS.toLocaleString('en-US')} words each (about ${chapters} chapters)`
}

/**
 * The answer-token budget for an outline. A chapter's plan runs about 450
 * tokens (the beat, the tension fields, the claim numbers), and the flat 4,000
 * held about nine of them. A long script is cut in chapters of about a
 * thousand words, so the budget follows the chapter count; anything up to the
 * old limit keeps its 4,000.
 */
const OUTLINE_FLOOR_TOKENS = 4000
const OUTLINE_TOKENS_PER_CHAPTER = 450
const OUTLINE_FRAME_TOKENS = 1000

export function outlineAnswerTokens(targetWords: number): number {
  if (targetWords <= LONG_SCRIPT_WORDS) return OUTLINE_FLOOR_TOKENS
  const chapters = Math.ceil(targetWords / LONG_CHAPTER_WORDS)
  return Math.max(
    OUTLINE_FLOOR_TOKENS,
    chapters * OUTLINE_TOKENS_PER_CHAPTER + OUTLINE_FRAME_TOKENS,
  )
}

/**
 * What a tension outline plans for the film's first minute: the hook, the
 * tension and the claims behind the opening's figures. The opening is the
 * first `openingWords` words of the film, wherever the chapter cut falls.
 */
function openingPlanRules(wordsPerMinute?: number, explaining = false): string {
  const { openingWords } = openingBudget(wordsPerMinute)
  if (explaining) {
    return `"anchorScene" is the viewer's own everyday moment that the whole film explains, in one or two sentences: where they are, who is in front of them, and what they conclude or do there, with its object said ("decides he can't be trusted", never "decides"). It is the title's promise happening to the viewer. The opening sets it and every chapter returns to it. No real person, figure or date goes in it.

"opening" plans the film's first minute, the first ${openingWords} words, and is not a chapter. It opens on "anchorScene", then:
- "hook": the result that makes that moment strange: what one study found and what it means, with its figure when the viewer can picture it. Never a detail of how the study was run (a clip length, a sample size) standing in for what was found. It may rest on a single study, and then it carries a hedge of a few words ("in one study").
- "contradiction": the tension in one sentence: what the viewer believes about themselves set against what the result shows.
- "promise": one sentence saying who the film is about and what the viewer will understand by its end. Never a list of the chapters.
- "claims": the numbers of the at most three claims the opening's result and figures come from. They stay owned by the chapters that list them.
  The opening's claims carry no ALLEGED or UNVERIFIED marker.
The opening ends on "centralQuestion", asked aloud once, at the end of a paragraph.

"unmetPromise": read the case title as a promise to the viewer. When the claims cannot answer a part of it, name that part in one sentence. Otherwise an empty string. The film says so once, as its open thread, and never in the opening.

`
  }
  return `"opening" plans the film's first minute, the first ${openingWords} words, and is not a chapter:
- "hook": the first sentence's content: the subject and what is at stake, with
  one concrete figure or consequence from the claims. Never a date, a
  mechanism or background. Then, inside the first fifteen seconds, the moment
  the film opens on: the named person, where they are and what they are doing
  or facing, from one of the dossier's scenes.
- "contradiction": the tension in one sentence: two claims set against each
  other, the height against the fall or what people believe against what the
  record shows.
- "claims": the numbers of the at most three claims the opening's figures come
  from. They stay owned by the chapters that list them.
  The opening's claims carry no ALLEGED or UNVERIFIED marker, and name no single study as their only standing: choose claims that need no hedge.
The opening ends on "centralQuestion", asked aloud once, at the end of a paragraph.

`
}

export function buildOutlineRequest(input: {
  bible: BibleInUse
  caseTitle: string
  dossierMd: string
  claims: readonly ScriptClaim[]
  targetRuntimeMin: number
  /** The case's search brief, when it has one; absent or null changes nothing in the prompt. */
  searchBrief?: SearchBrief | null
  /** The rate the channel's voice speaks at (the project's format); 150 when absent. */
  wordsPerMinute?: number
  /** The format's intro rule: a calm telling's replaces the opening chapter's rule; a tension film's decides voice and form inside the four beats. */
  introRule?: string
  /** The format's intent; absent or 'tension' is the documentary playbook. */
  intent?: ScriptIntent
  /** The format's fixed opening and closing lines: their words count inside the budget. */
  introLine?: string
  outroLine?: string
  /** Where the fixed opening line is spoken; absent is "start". */
  introLinePlacement?: IntroLinePlacement
}): LLMTaskRequest {
  const calm = input.intent === 'calm'
  // An explaining film plans the viewer's anchor scene and what each step tells them about it.
  const explaining = !calm && explains(input.bible.bible)
  // The voice's words per minute, minus a little for pacing beats, minus the
  // fixed lines the owner wrote, which are part of the runtime and not the model's to write.
  const targetWords = scriptTargetWords(input.targetRuntimeMin, input)

  return {
    task: 'scripting',
    system: fillSlots(
      `${houseStyle(input.bible.bible, { openingQuestion: !calm, explains: explaining, turnQuestion: explaining, calm })}

${craftFor(input.intent, input.bible.bible)}${scriptRules(input.bible)}

Produce a chapter plan totalling about ${targetWords} words${chapterSizeRule(targetWords)}:
{"centralQuestion": string,
 "storylines": [string],${explaining ? '\n "anchorScene": string,\n "unmetPromise": string,' : ''}
 "close": {"answer": string, "echo": string, "openThread": string},${
   calm
     ? ''
     : explaining
       ? '\n "opening": {"hook": string, "contradiction": string, "promise": string, "claims": [number]},'
       : '\n "opening": {"hook": string, "contradiction": string, "claims": [number]},'
 }
 "chapters": [{"title": string, "storyline": string, "beat": string,
   "claims": [number], "question": string, "withhold": string,
   "reveals": string, "stakes": string, "constraints": string,${
     explaining ? '\n   "bringsHome": string,' : ''
   }
   "targetWords": number}]}

The close has its own allowance: the final chapter may carry up to ${CLOSE_WORDS} words more. Do not shrink the other chapters to make room for it.

The plan, per chapter:
- "beat": one to three sentences on what the chapter accomplishes. Never a
  list of facts: the facts are the claims it owns.
- "claims": the numbers of the claims this chapter narrates in full, from the
  claim list below. Every claim ${calm ? 'belongs' : 'the film tells belongs'} to exactly one chapter, the chapter
  where it lands hardest. A claim listed by two chapters stays with the first;
  the app drops the second listing. A chapter may still refer in a few words
  to a claim another chapter owns.${
    explaining
      ? `
  In this film a chapter owns at most five claims, the ones its step needs, and tells at most two studies in full: a study told properly, as a scene with its expectation and its result, takes three to six sentences. A claim no step needs is listed by no chapter: a method detail left out is better than a viewer crowded out.`
      : calm
        ? ''
        : `
  Fewer events, each told properly: a chapter owns no more claims than its words can tell as scenes, and an event told as a scene, with what people expected and what happened, takes three to six sentences. A claim no chapter has room for is listed by none.
  As a ceiling, one claim for every sixty of the chapter's "targetWords": a 400-word chapter owns six at most.
  A product name, a version number, a price list or a benchmark score earns its place only when the central question cannot be answered without it. A list of launches, rounds or deals in date order is not a chapter: keep the ones that changed something and leave the rest out.`
  }
${
  calm || explaining
    ? ''
    : `- "beat" also names the dossier scene the chapter is built on: a named person, a place, something they wanted or had to decide. Every chapter has at least one. Where the dossier's scenes carry a person's own words, plan at least three quotations across the film, in different chapters.
  When the film has a central person, one of the "storylines" is theirs: what they wanted, the choice they faced and what it cost, moving in every act.
`
}- "storyline": which of the film's "storylines" this chapter advances. Name
  two to four storylines for the film ([[example:script-storyline-examples]]). A
  chapter advances one and may touch the others in a few words; a storyline
  left untouched for two chapters returns in the next.
${
  calm
    ? `- "reveals": always an empty string. A calm telling withholds nothing.`
    : `- "reveals": the fact an earlier chapter withheld that this chapter reveals,
  if any. A withheld fact is revealed once.`
}
- "constraints": the wording limits for this chapter: which ALLEGED claims
  it narrates and the hedge each must carry; which figures are UNVERIFIED
  and must not appear; the film's single plain caveat sentence, if this is
  the chapter that carries it. Nothing else: a claim with no legal marker
  needs no attribution and no caveat. They shape the words and are never
  narrated. Put the dossier's corrections here, not in the beat.
  The film's one caveat lives in exactly one field: the "constraints" of the one chapter that carries it, and no other chapter repeats it.

${
  calm
    ? `The calm contract, per chapter:
- "question": an empty string. A calm chapter plants no question.
- "withhold": an empty string. A calm chapter holds nothing back.
- "stakes": what the chapter is about, in plain words: the people, place and
  period it takes up. Nothing is at risk and nothing escalates.
"centralQuestion" is one plain sentence saying what the whole telling is
about: a subject, not a puzzle. Each chapter takes up one thread, settles it
and rests; none is larger or more urgent than the last.`
    : `${openingPlanRules(input.wordsPerMinute, explaining)}The tension contract, per chapter:
- "question": the open question this chapter raises and must NOT answer; the
  next chapter answers it. The field is never narrated as a question: the
  chapter ends on a statement that makes it inevitable. The opening chapter's "question" is an empty string:
  the opening ends on "centralQuestion" itself, so the second chapter is never
  told to answer a question of the first.
- "withhold": the fact this chapter deliberately does not say, and which later
  chapter reveals it.${explaining ? " Never the result the opening's hook states." : ''}
${
  explains(input.bible.bible)
    ? `- "stakes": what this chapter's step of the explanation changes for the
  viewer: the part of their own experience it accounts for, or still cannot.
- "bringsHome": what this chapter's step tells the viewer about "anchorScene", in one or two sentences the chapter says to them in its return: the part of that moment the step accounts for. A different part in every chapter. An empty string for the opening chapter.
"centralQuestion" is the why the whole film exists to answer; only`
    : `- "stakes": what is concretely at risk while this chapter runs: people,
  money, dates.
"centralQuestion" is the one question the whole film exists to answer; only`
}
the final chapter answers it. Design the arc so each chapter's stakes are
larger or more personal than the last.`
}${outlineSearchRules(input.searchBrief)}

"close" is how the film ends, written as the final chapter's last paragraphs:
${
  calm
    ? `- "answer": the subject drawn together in plain words,
  [[example:script-close-hedge]], never framed as anyone's view.
- "echo": one image, place or phrase from the opening chapter that the
  ending returns to, so the telling ends where it began.
- "openThread": an empty string. The telling leaves nothing unresolved, and
  its last line settles.`
    : explaining
      ? `- "answer": the central question answered in plain words,
  [[example:script-close-hedge]], never framed as anyone's view.
- "openThread": the one thing nobody has tested yet, in one sentence in the viewer's words. When "unmetPromise" is not empty, it is that. An empty string when nothing is left open. It comes before the echo.
- "echo": "anchorScene" seen again with the explanation in hand: what the viewer can now see, or do differently, the next time that moment comes. It is the film's last lines.`
      : `- "answer": the central question answered in plain words,
  [[example:script-close-hedge]], never framed as anyone's view.
- "echo": one image, number or phrase from the opening chapter that the
  ending returns to, so the film closes the loop it opened.
- "openThread": the one thing still unresolved and what hangs on it for the
  people in the story, which is the last line. A status report ("some sites
  are still being built") is not a last line.`
}
The close is the one place the film says what it thinks. It is never a recap
of the chapters.

${openingRule(input.introRule, input.intent, explaining)}${fixedOpeningRule(input.introLine, input.introLinePlacement, input.intent, input.wordsPerMinute, explaining)}${openingExamples(input.bible)}`,
      input.bible,
    ),
    messages: [
      {
        role: 'user',
        content: `Case: ${input.caseTitle}\n\nDossier:\n${input.dossierMd}${outlineSearchedQuestions(input.searchBrief)}`,
      },
      { role: 'user', content: `Claims available:\n${claimList(input.claims)}` },
      { role: 'user', content: `Outline it for roughly ${input.targetRuntimeMin} minutes.` },
    ],
    maxTokens: outputBudget(outlineAnswerTokens(targetWords), OUTLINE_THINKING_TOKENS),
  }
}

/**
 * The outline as the model answered it, repaired before it is validated
 * (decision 296, in decision 293's mould): a beat over its limit is trimmed
 * at a sentence; a claim number listed by two chapters stays with the first
 * and the later listing is dropped, as is a number the claim list does not
 * have. Each repair is reported; none refuses the outline. `claimCount` is
 * the length of the list the prompt printed; without it any number is kept.
 */
export function parseOutline(
  text: string,
  note: Note = ignoreRepairs,
  claimCount?: number,
): Outline {
  const answer = parseJsonCompletion(text, LooseAnswer, 'outline')
  const parsed = OutlineSchema.safeParse(repairOutline(answer, note, claimCount))
  if (!parsed.success) {
    throw new ValidationError(
      `The model's outline did not match the expected shape: ${formatIssues(parsed.error)}`,
      { field: 'outline' },
    )
  }
  return parsed.data
}

function repairOutline(
  answer: Record<string, unknown>,
  note: Note,
  claimCount: number | undefined,
): unknown {
  const chapters = answer['chapters']
  if (!Array.isArray(chapters)) return answer
  // Claim number -> the 1-based chapter that listed it first.
  const owners = new Map<number, number>()
  // The opening chapter glimpses the moment the film returns to, so a claim
  // it lists that a later chapter also lists belongs to the later one:
  // claim number -> the first later chapter (1-based) that listed it.
  const glimpsed = new Map<number, number>()
  const opening = chapters[0]
  if (isRecord(opening) && Array.isArray(opening['claims'])) {
    const openingClaims = opening['claims']
    chapters.slice(1).forEach((later, offset) => {
      if (!isRecord(later) || !Array.isArray(later['claims'])) return
      for (const item of later['claims']) {
        if (typeof item === 'number' && openingClaims.includes(item) && !glimpsed.has(item)) {
          glimpsed.set(item, offset + 2)
        }
      }
    })
  }
  // The opening's own claims only need to be real claim numbers; they never
  // take a claim from, or give one to, a chapter.
  const planned = answer['opening']
  let repairedOpening: unknown = planned
  if (isRecord(planned) && Array.isArray(planned['claims'])) {
    repairedOpening = {
      ...planned,
      claims: capList(
        dropItems(
          planned['claims'],
          (item) => {
            if (typeof item !== 'number' || !Number.isInteger(item) || item < 1) {
              return 'not a claim number'
            }
            if (claimCount !== undefined && item > claimCount) {
              return `the claim list ends at ${claimCount}`
            }
            return null
          },
          (item) => `the opening's claim ${String(item)}`,
          note,
        ),
        3,
        "the opening's claims",
        note,
      ),
    }
  }
  // The question is blanked only when the opening survives the schema, which folds a misshapen one to absent.
  const hasOpening =
    isRecord(planned) && OutlineSchema.shape.opening.safeParse(repairedOpening).data !== undefined
  return {
    ...answer,
    ...(planned === undefined ? {} : { opening: repairedOpening }),
    chapters: chapters.map((chapter, at) => {
      if (!isRecord(chapter)) return chapter
      const label = `chapter ${at + 1}`
      const repaired: Record<string, unknown> = {
        ...chapter,
        beat: trimField(chapter['beat'], OUTLINE_BEAT_MAX, `${label}'s beat`, note),
      }
      // A planned opening ends on the central question, so the first chapter plants none of its own.
      if (
        at === 0 &&
        hasOpening &&
        typeof chapter['question'] === 'string' &&
        chapter['question'] !== ''
      ) {
        repaired['question'] = ''
        note({
          action: 'dropped',
          field: `${label}'s question`,
          reason: 'the opening asks the central question',
        })
      }
      if (Array.isArray(chapter['claims'])) {
        repaired['claims'] = dropItems(
          chapter['claims'],
          (item) => {
            if (typeof item !== 'number' || !Number.isInteger(item) || item < 1) {
              return 'not a claim number'
            }
            if (claimCount !== undefined && item > claimCount) {
              return `the claim list ends at ${claimCount}`
            }
            const later = glimpsed.get(item)
            if (at === 0 && later !== undefined) {
              return `glimpsed in the opening; owned by chapter ${later}`
            }
            const owner = owners.get(item)
            if (owner !== undefined && owner !== at + 1) return `already owned by chapter ${owner}`
            owners.set(item, at + 1)
            return null
          },
          (item) => `${label}'s claim ${String(item)}`,
          note,
        )
      } else if (chapter['claims'] !== undefined) {
        // The schema would fold this in silence; the owner should know the
        // chapter was planned with claims the app could not read.
        note({
          action: 'dropped',
          field: `${label}'s claims`,
          reason: 'not a list of claim numbers',
        })
        delete repaired['claims']
      }
      return repaired
    }),
  }
}

// ---------------------------------------------------------------------------
// Chapter drafting
// ---------------------------------------------------------------------------

/**
 * The dramatic contract one chapter drafts under (decision 216), composed
 * from whatever tension fields the outline carries — an outline written
 * before the fields existed still drafts, just without the contract lines.
 */
export function tensionContract(
  outline: Outline,
  chapterIndex: number,
  intent?: ScriptIntent,
  /**
   * `hasIntroLine`: the format's fixed opening line closes the opening chapter (decision 520).
   * `explains`: the film builds an explanation (decision 555), so the opening
   * starts on the viewer's anchor scene, every later chapter brings its step
   * home to it, and the close ends on the echo.
   */
  options: { wordsPerMinute?: number; hasIntroLine?: boolean; explains?: boolean } = {},
): string {
  if (intent === 'calm') return calmContract(outline, chapterIndex)
  const chapter = outline.chapters[chapterIndex]!
  const previous = chapterIndex > 0 ? outline.chapters[chapterIndex - 1] : undefined
  const explaining = options.explains === true
  const isFinal = chapterIndex === outline.chapters.length - 1
  const lines: string[] = []

  if (outline.centralQuestion) {
    lines.push(
      `- The film's central question, answered only in the final chapter: ` +
        outline.centralQuestion,
    )
  }
  const opening = chapterIndex === 0 ? outline.opening : undefined
  if (opening) {
    const { hookWords, openingWords } = openingBudget(options.wordsPerMinute)
    // An explaining film's result may rest on one study, said with a hedge of a few words.
    const attribution = explaining
      ? 'with no attribution beyond a hedge of a few words ("in one study")'
      : 'with no attribution'
    // A planned field often ends on its own full stop: the line supplies the punctuation.
    const bare = (field: string) => field.replace(/[.\s]+$/, '')
    const figures =
      opening.claims.length > 0
        ? ` The opening's figures come from claims ${opening.claims.map((claim) => `[${claim}]`).join(', ')}: state each figure, ${attribution}; the chapter that owns the claim tells it in full. A figure from an ALLEGED claim keeps its hedge, a study's figure keeps its standing, and an UNVERIFIED figure never appears in the opening.`
        : ''
    const start = explaining
      ? `- The opening, in this order. First the viewer's own moment, in the second person${outline.anchorScene ? `: ${bare(outline.anchorScene)}` : ''}; ` +
        `then, inside the first ${hookWords} words, the result that makes it strange: ${bare(opening.hook)}; ` +
        `then the tension: ${bare(opening.contradiction)}` +
        `${opening.promise ? `; then one sentence of promise: ${bare(opening.promise)}` : ''}. `
      : `- The opening: first sentence: ${opening.hook}; then, inside the first ${hookWords} words: ${opening.contradiction}. `
    lines.push(
      start +
        `The opening ends, inside the first ${openingWords} words and at the end of a paragraph, on the central question asked aloud; ` +
        (options.hasIntroLine === true
          ? `the channel's fixed opening line follows it and closes this chapter, so nothing comes after the question here, and the next chapter's first sentence starts the story without announcing it.${figures}`
          : `the next sentence starts the story without announcing it.${figures}`),
    )
  }
  if (chapter.stakes) lines.push(`- At stake in this chapter: ${chapter.stakes}`)
  if (explaining && chapterIndex > 0) {
    if (outline.anchorScene) {
      lines.push(`- The viewer's anchor scene, set in the opening: ${outline.anchorScene}`)
    }
    if (chapter.bringsHome) {
      lines.push(
        `- Bring it home. After this chapter's finding, return to the viewer's scene and say, in two to four sentences, ` +
          `what the finding means for that moment, naming what the viewer concluded there: ${chapter.bringsHome}` +
          // Decision 561: seven returns in one film all opened "Think of that Monday meeting".
          ` Never announce the return ("back to", "think of"), and begin it differently from every earlier return in the script so far.` +
          ` Once an earlier return has said the scene and the verdict in full, use a short handle or the one detail this step is about, and a short form of the verdict that keeps its object.`,
      )
    }
    if (outline.unmetPromise && !isFinal) {
      lines.push(
        `- The research does not cover part of the title: ${outline.unmetPromise} ` +
          `Never say so in this chapter: the close says it once.`,
      )
    }
  }
  if (previous?.question) {
    lines.push(`- Answer the question the previous chapter left open: ${previous.question}`)
  }
  if (chapter.question) {
    lines.push(
      `- Raise this question without asking it, and end the chapter on the statement that makes it inevitable. Do NOT answer it: the next chapter does. ` +
        chapter.question +
        // The question an explaining chapter may ask aloud is another one (decision 555).
        (explaining && chapterIndex > 0
          ? `\n  The one question this chapter may ask aloud is a different one: a question it answers in its very next sentence, in its body and never as its last sentence.`
          : ''),
    )
  }
  if (chapter.withhold) {
    lines.push(
      `- Withhold entirely (a later chapter reveals it; walk to its edge and stop): ` +
        chapter.withhold,
    )
  }
  if (chapter.reveals) {
    lines.push(
      `- Reveal here, for the first time, what an earlier chapter withheld: ${chapter.reveals}`,
    )
  }
  if (chapter.constraints) {
    lines.push(
      `- Wording limits for this chapter. They shape the words and are never narrated as sentences, ` +
        `except where they ask for one in so many words: ${chapter.constraints}`,
    )
  }
  // The film's close (decision 299): the final chapter's last paragraphs, and
  // the one place the recap ban yields. Earlier chapters still end on a turn.
  // An explaining film whose title outruns its research still says so once, planned close or not.
  const close: Outline['close'] =
    outline.close ?? (explaining && outline.unmetPromise ? {} : undefined)
  if (isFinal && close) {
    // An explaining film ends on the echo, the viewer's scene seen again; the open thread comes before it.
    // The part of the title the research does not cover is that thread: the strip tells the owner the film says it.
    const thread = outline.unmetPromise || close.openThread
    const beats = (
      explaining
        ? [
            close.answer ? `Answer, as this channel's reading: ${close.answer}` : null,
            thread ? `Open thread, one sentence in the viewer's words, said once: ${thread}` : null,
            close.echo ? `Echo, the film's last lines: ${close.echo}` : null,
          ]
        : [
            close.answer ? `Answer, as this channel's reading: ${close.answer}` : null,
            close.echo ? `Echo: ${close.echo}` : null,
            close.openThread ? `Open thread, the last line: ${close.openThread}` : null,
          ]
    ).filter((beat): beat is string => beat !== null)
    if (beats.length > 0) {
      lines.push(
        `- End the film with the close, as this chapter's last paragraphs, in this order. ` +
          `It says what the film thinks and closes the loop the opening chapter opened; it is ` +
          `never a recap of the chapters.\n  ${beats.join('\n  ')}`,
      )
    }
  }

  return lines.length > 0 ? `The tension contract for this chapter:\n${lines.join('\n')}` : ''
}

/**
 * The contract one chapter of a calm telling drafts under: what the telling
 * and the chapter are about, the wording limits, and, for the final chapter,
 * a close with no open thread. No question, withheld fact or reveal is ever
 * carried, even by an outline that has them.
 */
function calmContract(outline: Outline, chapterIndex: number): string {
  const chapter = outline.chapters[chapterIndex]!
  const lines: string[] = [
    `- Settle this chapter's own thread and let it rest. Plant no question, hold nothing back, and end on its last fact, said plainly.`,
  ]
  if (outline.centralQuestion) {
    lines.push(`- What the whole telling is about: ${outline.centralQuestion}`)
  }
  if (chapter.stakes) lines.push(`- This chapter is about: ${chapter.stakes}`)
  if (chapter.constraints) {
    lines.push(
      `- Wording limits for this chapter. They shape the words and are never narrated as sentences, ` +
        `except where they ask for one in so many words: ${chapter.constraints}`,
    )
  }
  const close = outline.close
  if (chapterIndex === outline.chapters.length - 1 && close) {
    const beats = [
      close.answer ? `Answer, as this channel's reading: ${close.answer}` : null,
      close.echo ? `Echo: ${close.echo}` : null,
    ].filter((beat): beat is string => beat !== null)
    if (beats.length > 0) {
      lines.push(
        `- End the telling with the close, as this chapter's last paragraphs, in this order. ` +
          `It says what the telling comes to and returns to where it began, and leaves no open ` +
          `thread: its last line settles. It is never a recap of the chapters.\n  ${beats.join('\n  ')}`,
      )
    }
  }
  return `The calm contract for this chapter:\n${lines.join('\n')}`
}

/**
 * Which claims this chapter narrates, which the listener has already heard,
 * and which are a later chapter's (decision 296). The numbers are the claim
 * list's, so the drafter needs no second list. Empty for an outline planned
 * before claims had homes: that script drafts as it did.
 */
export function ownershipBrief(
  outline: Outline,
  chapterIndex: number,
  /** The claim list's length, so the claims the outline placed nowhere can be named. */
  claimCount = 0,
  /** An explaining film (decision 555): a chapter's claims are material, not a checklist. */
  explaining = false,
  /** A calm telling keeps the bible's own attribution wording. */
  calm = false,
): string {
  if (!outline.chapters.some((chapter) => (chapter.claims?.length ?? 0) > 0)) return ''
  const numbers = (chapters: readonly OutlineChapter[]) =>
    chapters.flatMap((chapter) => chapter.claims ?? [])
  const list = (claims: number[]) =>
    claims.length > 0 ? claims.map((claim) => `[${claim}]`).join(', ') : 'none'
  const own = outline.chapters[chapterIndex]?.claims ?? []
  const told = numbers(outline.chapters.slice(0, chapterIndex))
  const opening = chapterIndex === 0 ? (outline.opening?.claims ?? []) : []
  // The opening's figures are stated in the opening, so the later-chapter line does not hold them back.
  const later = numbers(outline.chapters.slice(chapterIndex + 1)).filter(
    (claim) => !opening.includes(claim),
  )
  const placed = new Set(numbers(outline.chapters))
  const unplaced = Array.from({ length: claimCount }, (_, at) => at + 1).filter(
    (claim) => !placed.has(claim),
  )
  return [
    "Claim ownership for this chapter (the numbers are the claim list's):",
    explaining
      ? `- Yours to tell, once, with attribution. Tell the ones this chapter's step needs, and leave out a method detail the explanation does not need: ${list(own)}`
      : calm
        ? `- Narrate in full, once, with attribution: ${list(own)}`
        : `- Narrate in full, once. Name a source aloud only where the attribution rule asks for one: ${list(own)}`,
    `- Already told in an earlier chapter. The listener remembers: refer back in a few words at most, ` +
      `repeating no figure, date or attribution: ${list(told)}`,
    `- Owned by a later chapter. A glimpse or a hint in a few words at most; ` +
      `that chapter tells them in full: ${list(later)}`,
    ...(opening.length > 0
      ? [
          `- The opening's figures, from ${list(opening)}: state each figure in the opening ${
            explaining
              ? 'with no attribution beyond a hedge of a few words ("in one study")'
              : 'with no attribution'
          }; ` +
            `the chapter that owns the claim tells it in full. ` +
            `A figure from an ALLEGED claim keeps its hedge, a study's figure keeps its standing, ` +
            `and an UNVERIFIED figure never appears in the opening.`,
        ]
      : []),
    ...(unplaced.length > 0
      ? [
          explaining
            ? `- Left out by the outline, on purpose. Use one only where this chapter's step cannot be told without it, ` +
              `once in the film: ${list(unplaced)}`
            : // Decision 557: left out to give the told events room, not free to squeeze in.
              `- Left out by the outline, to give the events it kept room. Use one only where this chapter cannot be told without it, ` +
              `once in the film: ${list(unplaced)}`,
        ]
      : []),
  ].join('\n')
}

/**
 * Every chapter drafted so far, in full. The previous chapter's last two
 * sentences, which this replaced, told the drafter where to resume and
 * nothing about what had been said; it restated the ending and re-explained
 * the rest. A chapter is one voice take, so the words are exactly as stored.
 */
function scriptSoFar(
  previous: readonly { title: string; contentMd: string }[],
  bible: BibleInUse,
): string {
  if (previous.length === 0) return 'This is the opening chapter.'
  const text = previous
    .map((chapter, index) => `## ${index + 1}. ${chapter.title}\n\n${chapter.contentMd}`)
    .join('\n\n')
  return (
    `The script so far. The listener has just heard every word of it:\n\n${text}\n\n` +
    // Only the instruction is filled: the chapters above are narration, never a template.
    fillSlots(
      'Your first sentence moves the story forward. Never restate or paraphrase the ending ' +
        'above, and never re-introduce a person, [[example:script-subject-with-article]] or a figure it already introduced.',
      bible,
    )
  )
}

/** The English name of a language code; null for English and for no code, the code itself when it has no name. */
export function languageName(code: string): string | null {
  const tag = code.trim()
  if (!tag || tag.split(/[-_]/)[0]!.toLowerCase() === 'en') return null
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(tag) || tag
  } catch {
    return tag
  }
}

export function buildChapterRequest(input: {
  bible: BibleInUse
  caseTitle: string
  outline: Outline
  chapterIndex: number
  /** Every chapter drafted so far, in order, in full (decision 296). */
  previousChapters: readonly { title: string; contentMd: string }[]
  claims: readonly ScriptClaim[]
  /** The format's intent; absent or 'tension' is the documentary playbook. */
  intent?: ScriptIntent
  /** The dossier's scenes as plain lines, shown beside the claims. */
  scenes?: readonly string[]
  /** The format's fixed opening line and where it is spoken; told to the opening chapter only. */
  introLine?: string
  introLinePlacement?: IntroLinePlacement
  /** The rate the channel's voice speaks at (the format's); 150 when absent. It sizes the opening's minute. */
  wordsPerMinute?: number
  /** The format's reading level (decision 498); absent or "off" adds nothing. */
  readingLevel?: ReadingLevel
}): LLMTaskRequest {
  const chapter = input.outline.chapters[input.chapterIndex]!
  // The final chapter also carries the close, so its target is raised; an
  // opening chapter a fixed line closes is the opening alone (decision 520).
  const targetWords = chapterTargetWords(input.outline, input.chapterIndex, {
    intent: input.intent,
    wordsPerMinute: input.wordsPerMinute,
    hasIntroLine: (input.introLine?.trim() ?? '') !== '',
  })
  const fixedOpening = fixedOpeningBrief(
    input.chapterIndex,
    input.introLine,
    input.introLinePlacement,
    input.intent,
  )
  const outlineSummary = input.outline.chapters
    .map(
      (c, i) =>
        `${i + 1}. ${c.title}${c.storyline ? ` (${c.storyline})` : ''}` +
        `${i === input.chapterIndex ? '  <- writing this one' : ''}`,
    )
    .join('\n')
  const storylines = input.outline.storylines
    ? `Storylines: ${input.outline.storylines.join('; ')}\n\n`
    : ''
  // An explaining film: the viewer's scene, the return and a question at the turn (decision 555).
  const explaining = input.intent !== 'calm' && explains(input.bible.bible)
  const ownership = ownershipBrief(
    input.outline,
    input.chapterIndex,
    input.claims.length,
    explaining,
    input.intent === 'calm',
  )
  const contract = tensionContract(input.outline, input.chapterIndex, input.intent, {
    wordsPerMinute: input.wordsPerMinute,
    hasIntroLine: (input.introLine?.trim() ?? '') !== '',
    explains: explaining,
  })
  // Only a tension film's opening chapter may ask the question that ends the opening.
  const openingQuestion = input.chapterIndex === 0 && input.intent !== 'calm'

  return {
    task: 'scripting',
    system: fillSlots(
      `${houseStyle(input.bible.bible, { openingQuestion, explains: explaining, turnQuestion: input.chapterIndex > 0, calm: input.intent === 'calm' })}

${craftFor(input.intent, input.bible.bible)}${scriptRules(input.bible)}${readingRule(input.readingLevel)}

Write ONE chapter of narration as plain prose paragraphs. No headings, no
bullet points, no lists — the words are read aloud exactly as written, and
the bracketed narration tags the house style describes are the one thing in
the text that is direction rather than words. Place them inline as you draft.

Aim for about ${targetWords} words. Up to a quarter more is fine where the chapter needs it to land. Never pad to reach ${targetWords} and never drop a beat to stay under it.${input.chapterIndex === 0 ? openingExamples(input.bible) : ''}${passageExamples(input.bible)}`,
      input.bible,
    ),
    messages: [
      // Stable across every chapter of the script, so it is the cacheable
      // prefix: the claim list is the largest part of this prompt and it does
      // not change between chapters.
      {
        role: 'user',
        content: `Case: ${input.caseTitle}\n\nClaims:\n${claimList(input.claims)}\n\nScenes:\n${sceneList(input.scenes ?? [], filmIsDocumentary(input.intent, input.bible.bible))}`,
      },
      { role: 'user', content: `${storylines}Full outline:\n${outlineSummary}` },
      { role: 'user', content: scriptSoFar(input.previousChapters, input.bible) },
      ...(ownership ? [{ role: 'user' as const, content: ownership }] : []),
      ...(contract ? [{ role: 'user' as const, content: contract }] : []),
      ...(fixedOpening ? [{ role: 'user' as const, content: fixedOpening }] : []),
      { role: 'user', content: `Write "${chapter.title}". It must: ${chapter.beat}` },
    ],
    cacheablePrefixMessages: 1,
    // A truncated chapter reads as a chapter that stops mid-sentence.
    maxTokens: outputBudget(Math.round(targetWords * 2.2), SCRIPT_THINKING_TOKENS),
  }
}

export type ChapterRequestInput = Parameters<typeof buildChapterRequest>[0]

// ---------------------------------------------------------------------------
// Self-check
// ---------------------------------------------------------------------------

/**
 * The science reviewer's standing rule, built from the profile's own labels
 * and its review lists; empty for a profile that reviews no standing.
 */
export function standingRules(profile: ResearchProfile): string {
  const { evidence, review } = profile
  if (!review || !evidence) return ''
  const labelOf = (key: string): string =>
    evidence.statuses.find((status) => status.key === key)?.scriptLabel ?? key
  const orList = (labels: readonly string[]): string =>
    labels.length < 2
      ? (labels[0] ?? '')
      : `${labels.slice(0, -1).join(', ')} or ${labels[labels.length - 1]}`
  const flagged = orList([...review.standing.blocking, ...review.standing.advisory].map(labelOf))
  return `Standing, kind "overstated-standing". A claim marked ${orList(
    evidence.statuses.map((status) => status.scriptLabel),
  )} is narrated as that label says. A sentence that narrates a ${flagged} claim as settled, proven or beyond dispute gets this kind, with the claim's label as the first word of the message. A claim with no such label is outside this rule.`
}

/** The claim list with each claim's quotes indented under it; the self-check's view. */
function claimListWithQuotes(claims: readonly ScriptClaim[]): string {
  if (claims.every((claim) => !claim.quotes?.length)) return claimList(claims)
  return claims
    .map((claim, index) =>
      [
        claimLine(claim, index),
        ...(claim.quotes ?? []).map((quote) => `    quote: "${quote.replace(/\s+/g, ' ')}"`),
      ].join('\n'),
    )
    .join('\n')
}

export function buildSelfCheckRequest(input: {
  bible: BibleInUse
  chapterTitle: string
  contentMd: string
  claims: readonly ScriptClaim[]
  /** The dossier's scenes, printed as [S1], [S2]; absent prints "No scenes.". */
  scenes?: readonly string[]
  /** The format's intent; absent or 'tension' is the documentary playbook. */
  intent?: ScriptIntent
}): LLMTaskRequest {
  const standing = standingRules(researchProfileOf(input.bible.bible))
  return {
    task: 'editing',
    system: fillSlots(
      `You are the script's reviewer. You read ONE chapter ${
        input.intent === 'calm' ? 'of a calm telling ' : ''
      }against the claim list
and the scene list it was written from, and report only what breaks the
three rules below. You are not rewriting it, and you are not judging its
craft.

The text may contain bracketed narration tags — [pause], [long pause],
[sighs] and the like: direction for the narrator, not words. Ignore them
entirely; never flag one and never quote one in a sentence.

Grounding, kind "unsourced-claim". A sentence is unsourced when it states a
checkable specific (a figure, a date, a name, a quote, an event, an action
by a named real person) that neither the claim list nor the scene list
supports. A sentence may rest on a claim or on a scene.
A quote is an excerpt of its source. Only a name, figure or date that the quote prints differently is unsourced; one the quote does not print is not. A translation, or a number written with different separators, is the same fact. When you flag one, say in the message what the quote prints.
A scene marked (unplaced) supports no checkable specific.
Never unsourced: a transition, a characterisation, an image, the channel's reading, or a
generalisation nobody could check.${
        input.intent !== 'calm' && explains(input.bible.bible)
          ? "\nNever unsourced either: the viewer's own everyday scene, told in the second person. It is invented, and it names no real person." +
            // Decision 561: the scale is how a correlation reads, not a finding.
            '\nNever unsourced either: the scale a correlation runs on, said in plain words (one a perfect match, zero no match at all), and where the figure sits on it. That is how the number is read, not a finding.'
          : ''
      }
- Unsourced: "She checked her watch at 9.40." when no claim or scene has it;
  "Three hundred people were in the room."; "He said it would never work."
- Never unsourced: "It vanished."; "Nobody was ready for what came next.";
  "Every late order felt like a small betrayal."

Liability, two kinds. "missing-alleged": the sentence states as fact what a
claim marked ALLEGED accuses a named person or organisation of. A sentence
resting on a claim with no marker, or marked RULED, never gets this kind.
"unsupported-attribution": the sentence attributes an intent or an action
to a named person beyond what the claims and scenes support.

${standing}

The channel's own rules, which the writer followed:
${literalBibleText(input.bible.bible.hedgingRules)}

Quote the sentence EXACTLY as it appears, including its punctuation: it is
matched back to the text character for character. Report nothing twice;
a sentence gets its one worst kind.

{"warnings": [{"kind": string, "sentence": string, "message": string}]}
${scriptRules(input.bible)}`.replace(/\n{3,}/g, '\n\n'),
      input.bible,
    ),
    messages: [
      {
        role: 'user',
        content: `Claims:\n${claimListWithQuotes(input.claims)}\n\nScenes:\n${sceneList(input.scenes ?? [], filmIsDocumentary(input.intent, input.bible.bible))}`,
      },
      { role: 'user', content: `Chapter "${input.chapterTitle}":\n\n${input.contentMd}` },
    ],
    cacheablePrefixMessages: 1,
    maxTokens: outputBudget(8000),
  }
}

export function parseSelfCheck(text: string): SelfCheck {
  return parseJsonCompletion(text, SelfCheckSchema, 'self-check')
}

// ---------------------------------------------------------------------------
// Shorts candidates
// ---------------------------------------------------------------------------

/** The tension fields a Shorts marking can select by (decision 224). */
export interface ShortsTension {
  centralQuestion?: string | undefined
  chapters: readonly {
    index: number
    question?: string | undefined
    withhold?: string | undefined
  }[]
}

export function buildShortsRequest(input: {
  bible: BibleInUse
  chapters: readonly { index: number; title: string; contentMd: string }[]
  /** From the stored outline; absent for scripts written before it was kept. */
  tension?: ShortsTension
}): LLMTaskRequest {
  const tensionLines = input.tension
    ? [
        input.tension.centralQuestion
          ? `The whole film exists to answer: ${input.tension.centralQuestion}`
          : null,
        ...input.tension.chapters
          .filter((chapter) => chapter.question || chapter.withhold)
          .map(
            (chapter) =>
              `Chapter ${chapter.index}:` +
              (chapter.question ? ` drives on "${chapter.question}"` : '') +
              (chapter.withhold ? ` and withholds: ${chapter.withhold}` : ''),
          ),
      ].filter((line): line is string => line !== null)
    : []

  return {
    task: 'metadata',
    system: fillSlots(
      `Pick 4 segments from this script that would work as vertical
Shorts. A segment is 20-50 seconds of narration, roughly 50 to 125 words.

Each segment is a TEASER, not a summary. It funnels a scroller into the
full video, so:

- OPEN on the most arresting sentence available: a number that should not
  exist, a person doing something inexplicable, a flat contradiction. Never
  open on scene-setting or dates.
- END right BEFORE a reveal. The last sentence must sharpen a question, not
  answer one. If the chapter answers its question two sentences later, stop
  before those sentences.
- Never include the sentence that resolves the tension you opened with. A
  viewer who has the answer has no reason to click through.

Quote the first and last sentence of each segment EXACTLY as they appear.

{"candidates": [{"chapterIndex": number, "startSentence": string,
  "endSentence": string, "hookRationale": string}]}

Limits (the app checks them): at most ${SHORTS_CANDIDATES_MAX} candidates; "startSentence" and
"endSentence" at most ${SHORTS_SENTENCE_MAX} characters each; "hookRationale" at most
${SHORTS_HOOK_MAX} characters.${scriptRules(input.bible)}`,
      input.bible,
    ),
    messages: [
      {
        role: 'user',
        content: [
          tensionLines.length > 0
            ? `The questions each chapter drives on, and what it withholds — end segments
before these are answered:\n${tensionLines.join('\n')}\n`
            : null,
          input.chapters
            .map((c) => `## Chapter ${c.index} — ${c.title}\n\n${c.contentMd}`)
            .join('\n\n'),
        ]
          .filter((part): part is string => part !== null)
          .join('\n'),
      },
    ],
    maxTokens: outputBudget(3000),
  }
}

const LooseAnswer = z.looseObject({})

// Moved up from above `parseTeaser`, where Task 9 declared it: one
// declaration per module (a second `const isRecord` does not compile).
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Why a candidate's anchor sentences cannot be kept, or null when both fit. */
function anchorOverLimit(candidate: unknown): string | null {
  if (!isRecord(candidate)) return null
  for (const [key, what] of [
    ['startSentence', 'its start sentence'],
    ['endSentence', 'its end sentence'],
  ] as const) {
    const sentence = candidate[key]
    if (typeof sentence === 'string' && sentence.trim().length > SHORTS_SENTENCE_MAX) {
      return overLimit(what, SHORTS_SENTENCE_MAX)
    }
  }
  return null
}

/**
 * The marking as the model answered it, repaired before it is validated
 * (decision 293). A hook rationale over its limit is trimmed at a sentence. A
 * candidate whose start or end sentence runs over its limit is dropped and the
 * rest kept: those sentences are matched back to the chapter character for
 * character, so a cut one would anchor nowhere. More than ten keep the first
 * ten. Candidates are numbered as the model wrote them.
 */
function repairShortsCandidates(answer: Record<string, unknown>, note: Note): unknown {
  const candidates = answer['candidates']
  if (!Array.isArray(candidates)) return answer
  const trimmed = candidates.map((candidate, at) =>
    isRecord(candidate) && anchorOverLimit(candidate) === null
      ? {
          ...candidate,
          hookRationale: trimField(
            candidate['hookRationale'],
            SHORTS_HOOK_MAX,
            `candidate ${at + 1}'s hook`,
            note,
          ),
        }
      : candidate,
  )
  const kept = dropItems(trimmed, anchorOverLimit, (_, at) => `candidate ${at + 1}`, note)
  return {
    ...answer,
    candidates: capList(kept, SHORTS_CANDIDATES_MAX, 'Shorts candidates', note),
  }
}

export function parseShortsCandidates(text: string, note: Note = ignoreRepairs): ShortsCandidate[] {
  const answer = parseJsonCompletion(text, LooseAnswer, 'Shorts candidates')
  const parsed = ShortsCandidatesSchema.safeParse(repairShortsCandidates(answer, note))
  if (!parsed.success) {
    throw new ValidationError(
      `The model's Shorts candidates did not match the expected shape: ${formatIssues(parsed.error)}`,
      { field: 'Shorts candidates' },
    )
  }
  return parsed.data.candidates
}

// ---------------------------------------------------------------------------
// The teaser script (decision 225)
// ---------------------------------------------------------------------------

export function buildTeaserRequest(input: {
  bible: BibleInUse
  caseTitle: string
  chapters: readonly { index: number; title: string; contentMd: string }[]
  tension?: ShortsTension
}): LLMTaskRequest {
  const tensionBlock = input.tension
    ? [
        input.tension.centralQuestion
          ? `The film's central question, which the teaser must sharpen and NEVER answer: ${input.tension.centralQuestion}`
          : null,
        ...input.tension.chapters
          .filter((chapter) => chapter.withhold)
          .map((chapter) => `Chapter ${chapter.index} withholds: ${chapter.withhold}`),
      ].filter((line): line is string => line !== null)
    : []

  return {
    task: 'scripting',
    system: fillSlots(
      `Write a 25-40 second teaser narration (60-110 words total) for a
vertical Short that funnels viewers into the full video.

Structure, one paragraph per beat:
1. COLD OPEN: the single most arresting fact, mid-action, no preamble.
2-3. ESCALATION: one or two beats that raise what is at stake.
4. CLIFFHANGER: end on the sharpest open question. Do NOT answer it, and do
   not soften it with a summary.

Rules:
- Every fact must come from the script below. Invent nothing.
- Spoken register: short sentences, concrete nouns, numbers said plainly.
- No greetings, no "in this video", no channel talk. The end-card asks for
  the click; the words never do.
- Each paragraph carries the chapterIndex whose part of the story it draws
  from, so the edit can show that chapter's visuals behind it.

Limits (the app checks them): title ${TEASER_TITLE_MIN} to ${TEASER_TITLE_MAX} characters;
${TEASER_PARAGRAPHS_MIN} to ${TEASER_PARAGRAPHS_MAX} paragraphs, each ${TEASER_PARAGRAPH_MIN} to ${TEASER_PARAGRAPH_MAX} characters;
chapterIndex is the number of a chapter below, 0 to ${input.chapters.length - 1}.

Return exactly:
{"title": string, "paragraphs": [{"text": string, "chapterIndex": number}]}${scriptRules(input.bible)}`,
      input.bible,
    ),
    messages: [
      {
        role: 'user',
        content: [
          `Case: ${input.caseTitle}`,
          tensionBlock.length > 0 ? tensionBlock.join('\n') : null,
          input.chapters
            .map((c) => `## Chapter ${c.index} — ${c.title}\n\n${c.contentMd}`)
            .join('\n\n'),
        ]
          .filter((part): part is string => part !== null)
          .join('\n\n'),
      },
    ],
    maxTokens: outputBudget(1500, SCRIPT_THINKING_TOKENS),
  }
}

/**
 * The teaser as the model answered it, repaired before it is validated
 * (decision 293): the title trimmed at a word, each beat at a sentence, and
 * no more than five beats kept. A beat's chapter is a fact: one the film
 * does not have is refused, not dropped, because it would pull the wrong
 * chapter's visuals behind the words (spec 2.2).
 */
export function parseTeaser(
  text: string,
  chapterCount: number,
  note: Note = ignoreRepairs,
): TeaserScript {
  const raw = parseJsonCompletion(text, z.looseObject({}), 'teaser script')
  const beats = capList(raw['paragraphs'], TEASER_PARAGRAPHS_MAX, 'beats', note)
  const parsed = TeaserScriptSchema.safeParse({
    ...raw,
    title: trimField(raw['title'], TEASER_TITLE_MAX, 'the title', note),
    paragraphs: Array.isArray(beats)
      ? beats.map((beat, index) =>
          isRecord(beat)
            ? {
                ...beat,
                text: trimField(beat['text'], TEASER_PARAGRAPH_MAX, `beat ${index + 1}`, note),
              }
            : beat,
        )
      : beats,
  })
  if (!parsed.success) {
    throw new ValidationError(`The teaser script is malformed: ${formatIssues(parsed.error)}`, {
      field: 'teaser script',
    })
  }
  const stray = parsed.data.paragraphs.findIndex(
    (paragraph) => paragraph.chapterIndex >= chapterCount,
  )
  if (stray !== -1) {
    throw new ValidationError(
      `beat ${stray + 1} draws from chapter ${parsed.data.paragraphs[stray]!.chapterIndex}, ` +
        `but the chapters run 0 to ${chapterCount - 1}`,
      { field: 'teaser script' },
    )
  }
  return parsed.data
}

/** Deterministic, so mock runs and the E2E suite get a stable teaser. */
export function mockTeaser(
  chapters: readonly { index: number; title: string; contentMd: string }[],
): TeaserScript {
  const first = chapters[0]
  const last = chapters[chapters.length - 1] ?? first
  return {
    title: `What really happened: ${(first?.title ?? 'the case').slice(0, 60)}`,
    paragraphs: [
      {
        text: 'MOCK TEASER — this narration is a stand-in and must never be published.',
        chapterIndex: first?.index ?? 0,
      },
      {
        text: 'It escalates through the middle of the story without giving anything away.',
        chapterIndex: last?.index ?? 0,
      },
      {
        text: 'And it ends on the question the full video answers. What happened to the money?',
        chapterIndex: last?.index ?? 0,
      },
    ],
  }
}

/** The marking-relevant slice of an outline, shaped for `buildShortsRequest`. */
export function tensionFromOutline(outline: Outline): ShortsTension {
  return {
    centralQuestion: outline.centralQuestion,
    chapters: outline.chapters.map((chapter, index) => ({
      index,
      question: chapter.question,
      withhold: chapter.withhold,
    })),
  }
}

// ---------------------------------------------------------------------------
// Mock mode
// ---------------------------------------------------------------------------

export function mockOutline(targetRuntimeMin: number): Outline {
  const chapters = Math.max(2, Math.min(8, Math.round(targetRuntimeMin / 3)))
  const storylines = ['Mock storyline: the money', 'Mock storyline: the courts']

  return {
    centralQuestion: 'Mock central question — no provider designed an arc.',
    storylines,
    close: {
      answer: 'Mock answer to the central question.',
      echo: 'Mock echo of the opening.',
      openThread: 'Mock open thread.',
    },
    chapters: Array.from({ length: chapters }, (_, index) => ({
      title: `[mock] Chapter ${index + 1}`,
      beat: 'Placeholder beat produced in mock mode. Nothing was written by a provider.',
      storyline: storylines[index % 2]!,
      // Mock runs own no claims: the ownership brief is exercised by unit tests.
      claims: [],
      question: `Mock open question ${index + 1}`,
      withhold: `Mock withheld fact ${index + 1}`,
      ...(index > 0 ? { reveals: `Mock withheld fact ${index}` } : {}),
      stakes: `Mock stakes ${index + 1}`,
      constraints: 'Mock constraints: attribute every figure.',
      targetWords: 300,
    })),
  }
}

export function mockChapter(title: string): string {
  return (
    `MOCK NARRATION for "${title}". No provider was called and nothing here was ` +
    'written from the dossier. This paragraph exists so the pipeline has text to ' +
    'carry into the voice stage. It must never be narrated. ' +
    'A second sentence gives the self-check pass something to split on.'
  )
}

/**
 * Mock self-check output.
 *
 * It warns on the first sentence rather than returning clean. A mock that
 * always reports "no problems" would let the warning UI ship untested and
 * would teach the reviewer that the gutter is always empty.
 */
export function mockSelfCheck(contentMd: string): SelfCheck {
  const [first] = splitSentences(contentMd)

  return {
    warnings: first
      ? [
          {
            kind: 'unsourced-claim',
            sentence: first,
            message: 'Mock warning — nothing was checked against a claim.',
          },
        ]
      : [],
  }
}

export function mockShortsCandidates(
  chapters: readonly { index: number; contentMd: string }[],
): ShortsCandidate[] {
  return chapters.slice(0, 5).flatMap((chapter) => {
    const sentences = splitSentences(chapter.contentMd)
    const start = sentences[0]
    const end = sentences[sentences.length - 1]
    if (!start || !end) return []

    return [
      {
        chapterIndex: chapter.index,
        startSentence: start,
        endSentence: end,
        hookRationale: 'Mock candidate — no segment was actually evaluated.',
      },
    ]
  })
}

// ---------------------------------------------------------------------------
// Per-section regenerate (spec section 11.3)
// ---------------------------------------------------------------------------

/**
 * Rewrite one selected passage of a chapter.
 *
 * The whole chapter goes in as context but only the selection comes back, so
 * the model cannot quietly reword the paragraphs around it — the diff view
 * would then show changes the human never asked for, and reviewing those is
 * exactly the work the diff view exists to avoid.
 */
export function buildRegenerateRequest(input: {
  bible: BibleInUse
  chapterTitle: string
  contentMd: string
  selection: string
  note: string
  claims: readonly ScriptClaim[]
  /** The dossier's scenes, as the chapter pass reads them; absent reads as none. */
  scenes?: readonly string[]
  /** The format's intent; absent or 'tension' is the documentary playbook. */
  intent?: ScriptIntent
  /** The format's reading level (decision 498); absent or "off" adds nothing. */
  readingLevel?: ReadingLevel
}): LLMTaskRequest {
  return {
    task: 'editing',
    system: fillSlots(
      `${houseStyle(input.bible.bible, { explains: input.intent !== 'calm' && explains(input.bible.bible), calm: input.intent === 'calm' })}

${craftFor(input.intent, input.bible.bible)}${scriptRules(input.bible)}${readingRule(input.readingLevel)}

You are rewriting ONE passage of an existing chapter.

Return ONLY the rewritten passage as plain prose. No preamble, no quotes
around it, no explanation, no markdown fences. It is spliced back into the
chapter exactly as you return it.

Keep roughly the same length unless the instruction says otherwise.

Return the whole paragraph rewritten. Do not repeat any text from outside it.`,
      input.bible,
    ),
    messages: [
      {
        role: 'user',
        content: `Claims:\n${claimList(input.claims)}\n\nScenes:\n${sceneList(input.scenes ?? [], filmIsDocumentary(input.intent, input.bible.bible))}`,
      },
      {
        role: 'user',
        content: `Chapter "${input.chapterTitle}" for context:\n\n${input.contentMd}`,
      },
      {
        role: 'user',
        content: `Rewrite this passage:\n\n"${input.selection}"\n\nThe instruction: ${input.note}`,
      },
    ],
    cacheablePrefixMessages: 1,
    maxTokens: outputBudget(Math.round(countWords(input.selection) * 4)),
  }
}

/**
 * Mock regenerate. Returns visibly different text so the diff view has hunks
 * to render — a mock that echoed the selection back would produce an empty
 * diff and leave the accept/reject UI untested.
 */
export function mockRegeneratedSection(selection: string, note: string): string {
  return (
    `[mock regenerate — nothing was rewritten by a provider] ${selection} ` +
    `(the instruction was: ${note || 'none given'})`
  )
}
