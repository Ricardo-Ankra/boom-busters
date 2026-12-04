import { checkWording, describeRepairs, foldText, wordingSource } from '@boom-busters/providers'
import type { CorpusDocument, CrossrefWork, Repair, WordingSource } from '@boom-busters/providers'
import {
  DATE_WORDS,
  INSTITUTION_WORDS,
  NOTICE_MESSAGE_MAX,
  SENTENCE_START_WORDS,
  personNameSpans,
  plausibleGivenName,
} from '@boom-busters/schemas'
import type {
  DocumentKind,
  GroundedClaim,
  GroundedResearch,
  GroundedSupport,
  NewNotice,
  SupportCheck,
} from '@boom-busters/schemas'

/**
 * The pure parts of the three checks that follow quote grounding (spec
 * 2026-12-03, part 1): what a support-check verdict does to a claim, the name
 * and number check over claims, cast and scenes, and the Crossref candidate and
 * correction. The steps in `dossier-research.ts` call the models and the
 * network; everything here is plain data in, plain data out.
 */

const fold = (text: string): string => foldText(text.normalize('NFD')).folded

/** The note for a claim that falls to unverified: it is kept, so it is noted, not dropped. */
function fell(n: number, reason: string): Repair {
  return {
    action: 'noted',
    field: `claim ${n}`,
    reason: `its confidence fell to unverified: ${reason}`,
  }
}

/**
 * The checks' repairs as notices on the dossier review, one per changed claim
 * (or cast member, or scene) in the order they were first changed, so a long
 * list of trims is never cut off at the notice limit. A field whose changes
 * together run past the limit gets one notice per change.
 */
export function checkNotices(repairs: readonly Repair[]): NewNotice[] {
  const byField = new Map<string, Repair[]>()
  for (const repair of repairs) {
    const list = byField.get(repair.field) ?? []
    list.push(repair)
    byField.set(repair.field, list)
  }
  const notice = (list: readonly Repair[]): NewNotice => ({
    kind: list.some((repair) => repair.action === 'dropped') ? 'dropped' : 'trimmed',
    message: describeRepairs(list) ?? '',
  })
  return [...byField.values()].flatMap((list) => {
    const lines = list.map((repair) => describeRepairs([repair]) ?? '')
    return lines.join(' ').length <= NOTICE_MESSAGE_MAX
      ? [notice(list)]
      : list.map((repair) => notice([repair]))
  })
}

/** The claim indexes the support check is asked about: those with at least one found quote. */
export function claimsToCheck(claims: readonly GroundedClaim[]): number[] {
  return claims.flatMap((claim, at) => (claim.supports.some((s) => s.found) ? [at] : []))
}

/**
 * The support check's verdicts applied. `verdicts` are numbered by position in
 * `checked` (1-based), the list the requests printed. A claim without a verdict
 * keeps its text and is noted. The check was shown a figure claim's text
 * without its series line (`splitSeries`), so a trim is of that text and the
 * line goes back after it; a trim that changes nothing records nothing.
 */
export function applySupportVerdicts(
  claims: readonly GroundedClaim[],
  checked: readonly number[],
  verdicts: SupportCheck['verdicts'],
): { claims: GroundedClaim[]; repairs: Repair[] } {
  const out = claims.map((claim) => ({ ...claim }))
  const repairs: Repair[] = []
  const byNumber = new Map(verdicts.map((verdict) => [verdict.n, verdict]))
  checked.forEach((at, position) => {
    const claim = out[at]!
    const field = `claim ${at + 1}`
    const verdict = byNumber.get(position + 1)
    if (!verdict) {
      repairs.push({ action: 'noted', field, reason: 'the support check gave no verdict' })
    } else if (verdict.verdict === 'trimmed' && verdict.text !== undefined) {
      const { head, tail } = splitSeries(claim)
      if (verdict.text === head) return
      const text = verdict.text + tail
      repairs.push({ action: 'corrected', field, from: claim.text, to: text })
      claim.text = text
    } else if (verdict.verdict === 'unsupported') {
      claim.confidence = 'unverified'
      repairs.push(fell(at + 1, 'the support check found its quotes do not support it'))
    }
  })
  return { claims: out, repairs }
}

/**
 * A claim's text without the series line grounding appended (a label and its
 * "at" labels are the model's own words, not a statement to check), and that
 * line, to be put back. The tail keeps its leading space.
 */
export function splitSeries(claim: GroundedClaim): { head: string; tail: string } {
  if (!claim.series) return { head: claim.text, tail: '' }
  const at = claim.text.lastIndexOf(` ${claim.series.label} (`)
  return at > 0
    ? { head: claim.text.slice(0, at), tail: claim.text.slice(at) }
    : { head: claim.text, tail: '' }
}

/**
 * The name and number check (spec 1.3) over claims, cast and scenes. A claim is
 * checked against the pages its found quotes are on; a cast member or scene
 * against its ref document. A given name no page prints is dropped; a missing
 * surname or figure on a claim makes it unverified. A name or figure missing from
 * a cast member or scene leaves that field as written: there is no confidence
 * to lower.
 *
 * A name Crossref supplies later (1.5) is printed by the DOI support's own
 * citation line, so it is sourced; the check runs first so it is never stripped
 * in the same run.
 */
export function checkResearchWording(
  claims: readonly GroundedClaim[],
  research: GroundedResearch,
  documents: readonly CorpusDocument[],
): { claims: GroundedClaim[]; research: GroundedResearch; repairs: Repair[] } {
  const repairs: Repair[] = []
  const byId = new Map(documents.map((doc) => [doc.id, doc]))
  const folds = new Map<string, WordingSource>()
  const foldOf = (id: string): WordingSource | null => {
    const doc = byId.get(id)
    if (!doc) return null
    let source = folds.get(id)
    if (!source) {
      source = wordingSource(doc.text)
      folds.set(id, source)
    }
    return source
  }

  const checkedClaims = claims.map((claim, at) => {
    if (claim.confidence === 'unverified') return claim
    const ids = [...new Set(claim.supports.filter((s) => s.found).map((s) => s.documentId))]
    const sources = ids.flatMap((id) => foldOf(id) ?? [])
    if (sources.length === 0) return claim
    const { head, tail } = splitSeries(claim)
    const result = checkWording(head, sources)
    if (result.unverified !== null) {
      repairs.push(fell(at + 1, result.unverified))
      return { ...claim, confidence: 'unverified' as const }
    }
    if (result.changes.length === 0) return claim
    const text = result.text + tail
    repairs.push({ action: 'corrected', field: `claim ${at + 1}`, from: claim.text, to: text })
    return { ...claim, text }
  })

  /** `text` with its unprinted given names dropped, or as it was. */
  const fixed = (text: string, ref: { found: boolean; documentId: string | null } | null) => {
    if (!ref?.found || ref.documentId === null) return text
    const source = foldOf(ref.documentId)
    if (!source) return text
    const result = checkWording(text, [source])
    return result.unverified === null ? result.text : text
  }

  const cast = research.brief.cast.map((member, at) => {
    const next = { ...member }
    for (const key of ['name', 'role', 'wanted'] as const) {
      const to = fixed(member[key], member.ref)
      if (to !== member[key]) {
        repairs.push({ action: 'corrected', field: `cast ${at + 1} ${key}`, from: member[key], to })
        next[key] = to
      }
    }
    return next
  })

  const scenes = research.scenes.map((scene, at) => {
    const next = { ...scene }
    for (const key of ['who', 'what', 'why'] as const) {
      const to = fixed(scene[key], scene.ref)
      if (to !== scene[key]) {
        repairs.push({ action: 'corrected', field: `scene ${at + 1} ${key}`, from: scene[key], to })
        next[key] = to
      }
    }
    return next
  })

  return {
    claims: checkedClaims,
    research: { ...research, brief: { ...research.brief, cast }, scenes },
    repairs,
  }
}

// ---------------------------------------------------------------------------
// Crossref
// ---------------------------------------------------------------------------

export interface CrossrefCandidate {
  surname: string
  year: string
  /** The found quote the paper's title is compared against. */
  quote: string
}

const YEAR = /\b(1[5-9]\d\d|20\d\d)\b/
/** A sentence end: a stop and then a capital, so "A. (1968)" is not one. */
const SENTENCE_BREAK = /[.!?]\s+\p{Lu}/u
/** A capitalised word opening the text or a sentence. */
const SENTENCE_OPENER = /(?:^|[.!?]\s+)(\p{Lu}[\p{L}-]{2,})/gu

/**
 * The first name in `text` followed, within its sentence, by a four-digit year.
 * A surname that opens a sentence counts ("Modigliani named it in 1968", and a
 * reference entry "Modigliani, A. (1968)"), which the name spans leave out.
 */
export function citedAuthor(text: string): { surname: string; year: string } | null {
  const found: { surname: string; end: number }[] = []
  for (const span of personNameSpans(text)) {
    const surname = span.tokens.filter((t) => !INSTITUTION_WORDS.has(t.toLowerCase())).at(-1)
    if (surname) found.push({ surname, end: span.end })
  }
  for (const match of text.matchAll(SENTENCE_OPENER)) {
    const word = match[1]!
    const lower = word.toLowerCase()
    if (SENTENCE_START_WORDS.has(lower) || DATE_WORDS.has(lower)) continue
    found.push({ surname: word, end: match.index + match[0].length })
  }
  for (const { surname, end } of found.sort((a, b) => a.end - b.end)) {
    const after = text.slice(end, end + 100)
    const cut = SENTENCE_BREAK.exec(after)
    const year = YEAR.exec(cut ? after.slice(0, cut.index + 1) : after)?.[1]
    if (year) return { surname, year }
  }
  return null
}

/**
 * The paper a claim cites, if it cites one (spec 1.5): a name followed within the
 * sentence by a year in the claim's text, when a found quote carries both; else a
 * found quote on a scholarly document that itself names an author and a year.
 */
export function crossrefCandidate(
  claim: GroundedClaim,
  kinds: ReadonlyMap<string, DocumentKind>,
): CrossrefCandidate | null {
  const found = claim.supports.filter((s) => s.found)
  const cited = citedAuthor(claim.text)
  if (cited) {
    const quote = found.find(
      (s) => fold(s.quote).includes(fold(cited.surname)) && s.quote.includes(cited.year),
    )
    if (quote) return { ...cited, quote: quote.quote }
  }
  for (const support of found) {
    if (kinds.get(support.documentId) !== 'scholarly') continue
    const own = citedAuthor(support.quote)
    if (own) return { ...own, quote: support.quote }
  }
  return null
}

/** A quote that reads as a citation: a surname, then within a few words a year in brackets. */
const CITATION = /\p{Lu}[\p{L}'’-]+[^()]{0,60}\((?:1[5-9]\d\d|20\d\d)[a-z]?\)/u

/**
 * Whether a claim rests on a paper: a found quote on a scholarly document, or
 * one that reads as a citation ("Modigliani, A. (1968)", "Kleck (1968)"). Only
 * such a claim is noted when Crossref could not check it; a news claim that
 * merely names someone and a year says nothing about a paper.
 */
export function citesPaper(
  claim: GroundedClaim,
  kinds: ReadonlyMap<string, DocumentKind>,
): boolean {
  return claim.supports.some(
    (s) => s.found && (kinds.get(s.documentId) === 'scholarly' || CITATION.test(s.quote)),
  )
}

/** A full given name, not an initial: two or more letters, no stop. */
const FULL_GIVEN = /^[\p{L}][\p{L}'’-]+$/u

/**
 * `text` with each mention of `surname` given Crossref's given name: a wrong or
 * missing given name, and an initial in front of it, are replaced. Only when
 * Crossref prints a full given name (an initial is kept as the claim has it).
 */
export function withCrossrefName(text: string, work: CrossrefWork, surname: string): string {
  const author = work.authors.find((a) => fold(a.family) === fold(surname))
  const given = author?.given?.trim().split(/\s+/)[0]
  if (!given || !FULL_GIVEN.test(given)) return text
  const spans = personNameSpans(text)
  const mentions = [...text.matchAll(/\p{Lu}[\p{L}-]*/gu)].filter(
    (m) => fold(m[0]) === fold(surname),
  )
  let out = text
  for (const mention of mentions.reverse()) {
    let start = mention.index
    // A given name only counts when the name span holds it with the surname; a lone
    // sentence-opening surname has none, and a word before it is no given name.
    const span = spans.find((sp) => sp.starts.includes(start))
    if (span) {
      let k = span.starts.indexOf(start)
      while (k > 0 && plausibleGivenName(span.tokens[k - 1]!)) k--
      start = span.starts[k]!
    }
    // Only stand-alone initials, each followed by a space, directly in front:
    // "WWII. Modigliani" keeps its "I." and "the U.S. Modigliani" its "U.S.".
    const initials = /(?<![\p{L}\p{N}.])(?:\p{Lu}\.[^\S\n]+)+$/u.exec(text.slice(0, start))
    if (initials) start -= initials[0].length
    const end = mention.index + mention[0].length
    out = out.slice(0, start) + `${given} ${mention[0]}` + out.slice(end)
  }
  return out
}

/** The DOI support a Crossref match adds, after the claim's own supports. */
export function doiSupport(
  claim: GroundedClaim,
  work: CrossrefWork,
  documentId: string,
  line: string,
  /** Where the line sits in the stored row: 0 for a Crossref record, which is the line. */
  offset: number,
): GroundedSupport {
  return {
    documentId,
    rank: claim.supports.length + 1,
    quote: line,
    found: true,
    offset,
    locatorSeconds: null,
    url: `https://doi.org/${work.doi}`,
    archivedUrl: null,
  }
}
