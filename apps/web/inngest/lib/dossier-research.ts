import { createHash } from 'node:crypto'
import { budgetGateData } from './gates'
import {
  countClaims,
  findResearchDocumentsByUrl,
  insertResearchDocumentIfAbsent,
  listDossierDocuments,
  linkDossierDocument,
  normaliseDocumentUrl,
  type ClaimCounts,
  type ClaimRow,
  type Database,
  type DraftClaimInput,
} from '@boom-busters/db'
import {
  buildAnswersRequest,
  buildBriefRequest,
  buildClaimsRequest,
  buildScenesRequest,
  buildSupportCheckRequest,
  citationLine,
  crossrefQuery,
  estimateTokens,
  foldText,
  groundResearch,
  mockAnswers,
  mockBrief,
  mockClaims,
  mockScenes,
  mockSupportCheck,
  matchCrossref,
  looksLikeReferenceList,
  mockProvidersEnabled,
  parseAnswers,
  parseBrief,
  parseClaims,
  parseScenes,
  parseSupportCheck,
  quoteFound,
  renderCorpus,
  titlePart,
  truncateAtParagraph,
  withNote,
} from '@boom-busters/providers'
import type {
  CorpusDocument,
  CrossrefWork,
  LLMTaskRequest,
  PassPart,
  Repair,
} from '@boom-busters/providers'
import { videoIdFromUrl } from '@boom-busters/providers/vidiq'
import {
  RESEARCH_PROFILES,
  RESEARCH_PROFILE_KEYS,
  type ResearchProfileKey,
  type SearchBrief,
} from '@boom-busters/schemas'
import type {
  BibleInUse,
  CaseBrief,
  GroundedClaim,
  GroundedResearch,
  ResearchAnswer,
  ResearchAnswers,
  ResearchClaim,
  ResearchEntity,
  Scene,
  SupportCheck,
} from '@boom-busters/schemas'
import {
  BudgetExceededError,
  DOCUMENT_TIERS,
  DOSSIER_DOCUMENT_TOKENS,
  UNVERIFIED_CLAIM_WARNING_RATIO,
  isRetriable,
  serialiseError,
} from '@boom-busters/schemas'
import { NonRetriableError } from 'inngest'
import { answerOrStop, callForAnswer } from '@/lib/answer'
import type { Answer, AnswerComplete } from '@/lib/answer'
import { completeForProject } from '@/lib/answer-call'
import {
  applySupportVerdicts,
  checkResearchWording,
  citesPaper,
  claimsToCheck,
  crossrefCandidate,
  doiSupport,
  splitSeries,
  withCrossrefName,
} from './dossier-checks'
import type { Steps } from './steps'

/**
 * The four research passes over the gathered corpus, then the grounding that
 * checks every citation, shared by `dossier-runner` and `dossier-reviser` so a
 * revision is researched exactly the way the first pass was.
 *
 * Everything crossing a step boundary here is plain JSON. Inngest serialises
 * step return values, so an `Error` instance does not survive the trip: it
 * arrives as a shapeless object that `instanceof` will not recognise. The
 * budget gate is therefore passed as `budgetGateData()`, the same plain record
 * the Needs-you card renders from.
 *
 * Each pass is one answer on `callForAnswer` (decision 293): a refused or
 * cut-off pass is asked once more, and what the parser trimmed or dropped
 * travels beside the value as `repairs`, for the notice the save step writes.
 * The claims and answers passes run as two such answers each (`PARTS`).
 */

export interface CaseContext {
  title: string
  category: string
  angle: string | null
  demandNotes: string | null
  /** The case's subject and people, as `replayedCase` reads them from load-case. */
  subject: string
  people: readonly string[]
  /** The case's VidIQ brief, or null for a case never researched there. */
  searchBrief?: SearchBrief | null
}

/**
 * The case's own competitor links, then the brief's outlier videos as watch
 * links, each video once: an outlier the case already lists is not added again.
 */
export function withOutlierLinks(
  links: readonly { url: string }[],
  brief: SearchBrief | null | undefined,
): { url: string }[] {
  const seen = new Set(links.flatMap((link) => videoIdFromUrl(link.url) ?? []))
  const added: { url: string }[] = []
  for (const outlier of brief?.outliers ?? []) {
    // VidIQ's text: only a real YouTube id becomes a link.
    if (!/^[A-Za-z0-9_-]{11}$/.test(outlier.videoId) || seen.has(outlier.videoId)) continue
    seen.add(outlier.videoId)
    added.push({ url: `https://www.youtube.com/watch?v=${outlier.videoId}` })
  }
  return [...links, ...added]
}

/** How the corpus split at the gather: what the passes read, and what they did not. */
export interface CorpusCounts {
  read: number
  unread: number
  failed: number
}

export interface ResearchResult {
  research: GroundedResearch
  claims: GroundedClaim[]
  /**
   * What the passes and the grounding repaired (decision 293), in pass order,
   * for the notice on the dossier review. Never missing here: each pass's
   * list is read with a default, since a run parked before the deploy
   * replays results without one.
   */
  repairs: Repair[]
  /**
   * What the support, wording and Crossref checks changed or noted, claim by
   * claim, kept apart from `repairs` so the save step can give each changed
   * claim a notice of its own (`checkNotices`) and none is cut off.
   */
  checkRepairs: Repair[]
  /** Set when a cap would be crossed; the caller parks on the budget gate. */
  budgetGate?: Record<string, unknown>
}

type Guarded<T> =
  { ok: true; value: T; repairs?: Repair[] } | { ok: false; gate: Record<string, unknown> }

/**
 * How many steps the claims and answers passes each run as. One step writing
 * forty quoted claims took up to 319 s in the first live back-test, over the
 * 300 s an Inngest step has; half the output per step brings each inside it.
 */
const PARTS = 2

/**
 * The support check (spec 1.2) ships switched off (owner decision 2026-12-04).
 * A live sample on the 64-claim embarrassing-moments dossier trimmed 34 claims.
 * It fixed the invented "Albert Modigliani named the trait ..." and removed
 * several added interpretations, but most trims stripped attribution the script
 * needs ("In Kleck and Strenta's 1980 study, volunteers ... reported" became
 * "Volunteers perceived ..."; "Savitsky, Epley and Gilovich found" lost every
 * name) and reworded for nothing ("put on" became "throw on", "Thomas Gilovich"
 * became "Tom Gilovich"). It is retuned later as its own change; until then no
 * `research-support-*` step runs. `deps.supportCheck` overrides it in tests.
 */
export const SUPPORT_CHECK_ENABLED = false

/** The support check's share of claims per step, as the other passes split. */
const SUPPORT_CLAIMS_PER_PART = 40

/** Crossref gets this long in one step; the rest are noted as not checked. A step may run 300 s. */
const CROSSREF_STEP_MS = 200_000

const NOT_CHECKED = 'the paper was not checked against Crossref'

/**
 * Stores a Crossref record as a scholarly document, and gives back the id and
 * text of the row at its URL: the new record's, or a row already there.
 */
export type SaveDocument = (input: {
  url: string
  title: string
  text: string
}) => Promise<{ id: string; text: string }>

/** Links a stored Crossref record to the project's corpus, adding it without touching the rest. */
export type LinkDocument = (link: { documentId: string; rank: null; tier: number }) => Promise<void>

/** A linker for `projectId`: one row, never replacing the project's other links. */
export function crossrefDocumentLinker(db: Database, projectId: string): LinkDocument {
  return (link) => linkDossierDocument(db, projectId, link)
}

/**
 * A saver writing to `db`: the record is a `scholarly` research document,
 * keyed by its DOI URL and marked `meta.source: 'crossref'`. A row already at
 * that URL is never written over: a gathered page there (a psych case leads
 * its source links with doi.org links) keeps its full text for every project
 * sharing it, and is handed back for the caller to cite only if it prints the
 * citation.
 */
export function crossrefDocumentSaver(db: Database): SaveDocument {
  return async ({ url: given, title, text }) => {
    const url = normaliseDocumentUrl(given)
    const [existing] = await findResearchDocumentsByUrl(db, [url])
    if (existing) return { id: existing.id, text: existing.text }
    // Never an upsert: a gather writing the same URL meanwhile keeps its row.
    const row = await insertResearchDocumentIfAbsent(db, {
      url,
      finalUrl: url,
      httpStatus: 200,
      fetchedAt: new Date(),
      contentType: 'text/plain',
      kind: 'scholarly',
      tier: DOCUMENT_TIERS.scholarly,
      title,
      publishedAt: null,
      text,
      textHash: createHash('sha256').update(text).digest('hex'),
      tokens: estimateTokens(text),
      archivedUrl: null,
      truncated: false,
      failure: null,
      meta: { source: 'crossref' },
    })
    return { id: row.id, text: row.text }
  }
}

/** Whether a stored row is a Crossref record the checks wrote, not a page the gather fetched. */
export function isCrossrefRecord(row: { meta: unknown }): boolean {
  const meta = row.meta
  return (
    typeof meta === 'object' &&
    meta !== null &&
    (meta as { source?: unknown }).source === 'crossref'
  )
}

/**
 * `count` items numbered 1..count as `parts` contiguous ranges, inclusive,
 * the earlier ranges one longer where the count does not divide evenly. Fewer
 * ranges when there are fewer items than parts, so no part is asked about
 * nothing, and none for no items.
 */
export function splitRange(count: number, parts: number): { from: number; to: number }[] {
  const ranges = Math.max(0, Math.min(count, parts))
  const out: { from: number; to: number }[] = []
  let from = 1
  for (let at = 0; at < ranges; at++) {
    const size = Math.floor(count / ranges) + (at < count % ranges ? 1 : 0)
    out.push({ from, to: from + size - 1 })
    from += size
  }
  return out
}

/**
 * A pass run as one step per range, in order, each step's value kept apart
 * with the part that wrote it, for the caller to merge. A budget gate from
 * any part stops the rest, as it stops the passes after a gated one. Repairs
 * keep part order.
 */
async function inParts<T>(
  ranges: readonly { from: number; to: number }[],
  step: (part: PassPart) => Promise<Guarded<T>>,
): Promise<Guarded<{ part: PassPart; value: T }[]>> {
  const values: { part: PassPart; value: T }[] = []
  const repairs: Repair[] = []
  for (const [at, range] of ranges.entries()) {
    const part = { index: at + 1, of: ranges.length, ...range }
    const result = await step(part)
    if (!result.ok) return result
    values.push({ part, value: result.value })
    // Read with a default, as every pass's repairs are (spec 5.1).
    repairs.push(...(result.repairs ?? []))
  }
  return { ok: true, value: values, repairs }
}

/**
 * `BudgetExceededError` is caught here rather than thrown, because throwing it
 * into Inngest's retry machinery would retry a call the guard has already
 * refused, four more times, to be refused four more times.
 *
 * Everything else the taxonomy calls non-retriable is re-thrown as
 * `NonRetriableError` (spec section 7): retrying is for a provider having a
 * bad minute, not a way to argue with a schema.
 *
 * The answer itself comes from the helper (decision 293): at most two calls,
 * then `answerOrStop` stops the stage with the reason as a `NonRetriableError`.
 * That is not a `PipelineError`, so `isRetriable` passes it on unchanged.
 */
async function guarded<T>(what: string, ask: () => Promise<Answer<T>>): Promise<Guarded<T>> {
  try {
    const answer = await ask()
    const value = answerOrStop(answer, what)
    return { ok: true, value, repairs: answer.ok ? (answer.repairs ?? []) : [] }
  } catch (error) {
    if (error instanceof BudgetExceededError) return { ok: false, gate: budgetGateData(error) }
    if (!isRetriable(error)) {
      throw new NonRetriableError(
        error instanceof Error ? error.message : String(error),
        error instanceof Error ? { cause: error } : {},
      )
    }
    throw error
  }
}

export async function researchDossier(
  steps: Steps,
  input: {
    projectId: string
    caseContext: CaseContext
    /** Distinguishes step ids across revisions, which must not memoise. */
    round: number
    note?: string | undefined
    entity: ResearchEntity
    /** The research profile the case was started under; it decides the evidence axis. */
    profile: ResearchProfileKey
    /** The read documents in rank order: a citation's number is its position here. */
    documents: readonly CorpusDocument[]
    corpus: CorpusCounts
  },
  deps: {
    complete?: AnswerComplete
    mocked?: boolean
    /** The project's frozen bible, read inside each step that builds a request, never carried between steps. */
    bible: () => Promise<BibleInUse>
    /** Stores a paper Crossref matched; by default into the app's database. */
    saveDocument?: SaveDocument
    /** Links that record to the dossier; by default into the app's database. */
    linkDocument?: LinkDocument
    /** The fetch Crossref is asked with; a test passes a stub. */
    fetchImpl?: typeof fetch
    /** Whether the support check runs; `SUPPORT_CHECK_ENABLED` by default. */
    supportCheck?: boolean
  },
): Promise<ResearchResult> {
  const { caseContext, round, note, documents } = input
  const profile = RESEARCH_PROFILES[input.profile]
  const mocked = deps.mocked ?? mockProvidersEnabled()
  const complete = deps.complete ?? completeForProject(input.projectId)
  const corpus = renderCorpus(documents)
  // Every pass, not only the brief: a note about the claims is lost if only
  // the brief hears it (spec 5.5).
  const noted = (request: LLMTaskRequest) => (note ? withNote(request, note) : request)
  const stopped = (gate: Record<string, unknown>): ResearchResult => ({
    ...empty(input.entity, input.corpus),
    budgetGate: gate,
  })

  const brief = await steps.run(
    `research-brief-${round}`,
    async (): Promise<Guarded<CaseBrief> & { split?: boolean }> => {
      const result: Guarded<CaseBrief> = mocked
        ? { ok: true, value: mockBrief(caseContext) }
        : await guarded('The research brief could not be written', async () =>
            callForAnswer({
              request: noted(buildBriefRequest(caseContext, corpus, await deps.bible())),
              parse: parseBrief,
              complete,
            }),
          )
      return { ...result, split: true }
    },
  )
  if (!brief.ok) return stopped(brief.gate)

  // A brief stored before the claims and answers passes were split has no
  // `split` mark. Its run (one parked at the gate across the deploy) stored
  // one step per pass, so it replays those ids: new part ids would call the
  // model again for results the stored grounding then ignores.
  const split = brief.split === true
  const parts = split ? PARTS : 1
  const stepId = (pass: 'claims' | 'answers', part: PassPart) =>
    split ? `research-${pass}-${round}-${part.index}` : `research-${pass}-${round}`

  const scenes = await steps.run(
    `research-scenes-${round}`,
    async (): Promise<Guarded<Scene[]>> => {
      if (mocked) return { ok: true, value: mockScenes() }
      return guarded('The scenes could not be written', async () =>
        callForAnswer({
          request: noted(buildScenesRequest(caseContext, corpus, brief.value, await deps.bible())),
          parse: parseScenes,
          complete,
        }),
      )
    },
  )
  if (!scenes.ok) return stopped(scenes.gate)

  // Each part owns the claims whose first support lies in its share of the
  // documents, so the parts rarely overlap; what overlap there is goes below.
  const claimParts = await inParts(splitRange(documents.length, parts), (part) =>
    steps.run(stepId('claims', part), async (): Promise<Guarded<ResearchClaim[]>> => {
      // The mock claims cite every mock document, so the first part has them all.
      if (mocked) return { ok: true, value: part.index === 1 ? mockClaims() : [] }
      return guarded('The claims could not be extracted', async () =>
        callForAnswer({
          request: noted(
            buildClaimsRequest(
              caseContext,
              corpus,
              brief.value,
              scenes.value,
              part,
              await deps.bible(),
            ),
          ),
          parse: (text, repair) => parseClaims(text, repair, profile),
          complete,
        }),
      )
    }),
  )
  if (!claimParts.ok) return stopped(claimParts.gate)
  // A later part's claims minus any an earlier part already wrote: a claim
  // whose first support was misnumbered can come back from both.
  const [firstClaims = [], ...laterClaims] = claimParts.value.map(({ value }) => value)
  const claims = laterClaims.reduce(
    (merged, next) => [...merged, ...dedupeAgainst(merged, next)],
    firstClaims,
  )
  // An empty part is an answer; an empty pass is not. A dossier with no claim
  // would reach the gate with nothing blocking Approve and nothing to script
  // from, so the stage stops, worded as `guarded` words a pass that failed so
  // the notice reads alike.
  if (claims.length === 0 && !mocked) {
    throw new NonRetriableError(
      'The claims could not be extracted: no part found a claim in the documents',
    )
  }

  // Pass 4 (decision 201): the brief's own open questions, answered from the
  // documents, split by question. No step when the brief raised none: there
  // is nothing to spend on.
  const answerParts = await inParts(splitRange(brief.value.openQuestions.length, parts), (part) =>
    steps.run(stepId('answers', part), async (): Promise<Guarded<ResearchAnswers>> => {
      if (mocked) {
        // Each part answers only its own questions, as a real part is told to.
        const mock = mockAnswers(brief.value)
        const own = (index: number | undefined) =>
          index !== undefined && index >= part.from && index <= part.to
        return {
          ok: true,
          value: {
            answers: mock.answers.filter((answer) => own(answer.index)),
            claims: part.index === 1 ? mock.claims : [],
          },
        }
      }
      return guarded('The open questions could not be answered', async () =>
        callForAnswer({
          request: noted(
            buildAnswersRequest(
              caseContext,
              corpus,
              brief.value,
              scenes.value,
              part,
              await deps.bible(),
            ),
          ),
          parse: (text, repair) => parseAnswers(text, repair, profile),
          complete,
        }),
      )
    }),
  )
  if (!answerParts.ok) return stopped(answerParts.gate)
  const answers: ResearchAnswers = {
    answers: answerParts.value.flatMap(({ part, value }) =>
      value.answers.map((answer) => placeable(answer, part)),
    ),
    claims: answerParts.value.flatMap(({ value }) => value.claims),
  }

  // Read with a default: a run parked before the deploy replays step results
  // stored without `repairs` (spec 5.1).
  const passRepairs: Repair[] = [
    ...(brief.repairs ?? []),
    ...(scenes.repairs ?? []),
    ...(claimParts.repairs ?? []),
    ...(answerParts.repairs ?? []),
  ]

  // Grounding folds every document once and searches it for every quote, so it
  // runs in a step of its own: a replay reads the result instead of redoing it.
  const grounded = await steps.run(`research-ground-${round}`, async () => {
    const repairs: Repair[] = []
    const result = groundResearch(
      {
        entity: input.entity,
        brief: brief.value,
        scenes: scenes.value,
        // Facts surfaced while answering join the claim list, minus any the
        // claims pass already extracted: the model repeats itself often enough
        // that the review would otherwise show one assertion as two rows.
        claims: [...claims, ...dedupeAgainst(claims, answers.claims)],
        answers: answers.answers,
        documents,
        corpus: input.corpus,
        profile,
      },
      (repair) => {
        repairs.push(repair)
      },
    )
    // `checks` marks a grounding the support, wording and Crossref checks follow.
    return { ...result, repairs, checks: true as boolean | undefined }
  })

  // A grounding stored without the mark belongs to a run parked at the gate
  // before the checks were deployed. Its replay must not run them: they would
  // call the model, Crossref and the database for real on an approved dossier
  // before the memoised save. It keeps the dossier it was approved on.
  if (grounded.checks !== true) {
    return {
      research: grounded.research,
      claims: grounded.claims,
      repairs: [...passRepairs, ...(grounded.repairs ?? [])],
      checkRepairs: [],
    }
  }

  // Support check (spec 1.2): one call per up to 40 claims with a found quote.
  // Switched off, it asks about no claim, so no step runs at all.
  const checked = (deps.supportCheck ?? SUPPORT_CHECK_ENABLED) ? claimsToCheck(grounded.claims) : []
  const kinds = new Map(documents.map((doc) => [doc.id, doc.kind]))
  const listing = new Map<string, boolean>()
  const isReferenceList = (doc: CorpusDocument) => {
    let flag = listing.get(doc.id)
    if (flag === undefined) {
      flag = looksLikeReferenceList(doc.text)
      listing.set(doc.id, flag)
    }
    return flag
  }
  const supportParts = await inParts(
    splitRange(checked.length, Math.ceil(checked.length / SUPPORT_CLAIMS_PER_PART)),
    (part) =>
      steps.run(
        `research-support-${round}-${part.index}`,
        async (): Promise<Guarded<SupportCheck>> => {
          const own = checked.slice(part.from - 1, part.to).map((at) => grounded.claims[at]!)
          if (mocked) {
            return { ok: true, value: mockSupportCheck(own.map((_, i) => ({ n: i + 1 }))) }
          }
          const printed = own.map((claim, i) => ({
            n: i + 1,
            // Without the series line: its points need only be in the document, not the quote.
            text: splitSeries(claim).head,
            quotes: claim.supports.flatMap((support) => {
              const doc = documents.find((d) => d.id === support.documentId)
              if (!support.found || !doc) return []
              return [
                {
                  text: support.quote,
                  kind: doc.kind,
                  referenceList: isReferenceList(doc),
                  title: doc.title,
                  publishedAt: doc.publishedAt,
                  url: doc.url,
                },
              ]
            }),
          }))
          return guarded('The support check could not be made', async () =>
            callForAnswer({
              // Not `noted`: the owner's note is about the dossier, not about checking a claim.
              request: buildSupportCheckRequest({ bible: await deps.bible(), claims: printed }),
              parse: (text, repair) => parseSupportCheck(text, repair, printed.length),
              complete,
            }),
          )
        },
      ),
  )
  if (!supportParts.ok) return stopped(supportParts.gate)
  const verdicts = supportParts.value.flatMap(({ part, value }) =>
    value.verdicts.map((verdict) => ({ ...verdict, n: verdict.n + part.from - 1 })),
  )
  const supported = applySupportVerdicts(grounded.claims, checked, verdicts)

  // Name and number check (1.3), in code. Before Crossref, so a name Crossref
  // supplies is not then stripped: the DOI support's citation line prints it.
  const worded = await steps.run(`research-wording-${round}`, async () =>
    checkResearchWording(supported.claims, grounded.research, documents),
  )

  let final: { claims: GroundedClaim[]; research: GroundedResearch; repairs: Repair[] } = {
    claims: worded.claims,
    research: worded.research,
    repairs: [],
  }
  if (input.profile === 'science' && !mocked) {
    final = await steps.run(`research-crossref-${round}`, async () => {
      const save = deps.saveDocument ?? (await defaultSaveDocument())
      const link = deps.linkDocument ?? (await defaultLinkDocument(input.projectId))
      const repairs: Repair[] = []
      const queried = new Map<string, CrossrefWork[]>()
      /** Per DOI: the row at its link, and whether this step has linked it to the dossier. */
      const stored = new Map<string, { id: string; text: string; linked: boolean }>()
      const deadline = Date.now() + CROSSREF_STEP_MS
      const claims: GroundedClaim[] = []
      for (const [at, claim] of worded.claims.entries()) {
        const candidate = crossrefCandidate(claim, kinds)
        if (!candidate) {
          claims.push(claim)
          continue
        }
        const field = `claim ${at + 1}`
        let work: CrossrefWork | null = null
        let record: { id: string; text: string; linked: boolean } | null = null
        try {
          if (Date.now() > deadline) throw new Error('Crossref ran out of time')
          const key = `${candidate.surname}|${candidate.year}|${candidate.quote}`
          let works = queried.get(key)
          if (!works) {
            works = await crossrefQuery(
              {
                surname: candidate.surname,
                year: candidate.year,
                titleWords: titlePart(candidate.quote).slice(0, 200),
              },
              deps.fetchImpl,
            )
            queried.set(key, works)
          }
          work = matchCrossref(candidate, works)
          if (work) {
            record = stored.get(work.doi) ?? null
            if (!record) {
              const saved = await save({
                url: `https://doi.org/${work.doi}`,
                title: work.title,
                text: citationLine(work),
              })
              record = { ...saved, linked: false }
              stored.set(work.doi, record)
            }
            if (!record.linked && quoteFound(record.text, citationLine(work)).found) {
              // The review screen finds a support's source in the dossier's corpus.
              await link({ documentId: record.id, rank: null, tier: DOCUMENT_TIERS.scholarly })
              record.linked = true
            }
          }
        } catch (error) {
          // A Crossref outage is expected; a database failure must not pass in silence.
          console.error('[dossier] crossref check failed', serialiseError(error))
          work = null
        }
        if (!work) {
          if (citesPaper(claim, kinds))
            repairs.push({ action: 'noted', field, reason: NOT_CHECKED })
          claims.push(claim)
          continue
        }
        const text = withCrossrefName(claim.text, work, candidate.surname)
        if (text !== claim.text) {
          repairs.push({ action: 'corrected', field, from: claim.text, to: text })
        }
        const line = citationLine(work)
        const cited = record ? quoteFound(record.text, line) : { found: false, offset: null }
        if (!record || !cited.found) {
          // A gathered page at the DOI link that does not print the citation: a
          // support on it would claim a quote its text does not hold.
          repairs.push({
            action: 'noted',
            field,
            reason: `Crossref matched the paper at https://doi.org/${work.doi}, but the page stored there does not print its citation, so it was not added as a support`,
          })
          claims.push({ ...claim, text })
          continue
        }
        const documentId = record.id
        // The paper's record is a support the claim can be traced to. Confidence
        // stays as grounding set it: a DOI record is the same work as the paper
        // or reference page it confirms, not an independent publisher.
        const added = claim.supports.some((s) => s.documentId === documentId)
          ? claim.supports
          : [...claim.supports, doiSupport(claim, work, documentId, line, cited.offset ?? 0)]
        claims.push({ ...claim, text, supports: added })
      }
      return { claims, research: worded.research, repairs }
    })
  }

  return {
    research: final.research,
    claims: final.claims,
    repairs: [...passRepairs, ...grounded.repairs, ...(supportParts.repairs ?? [])],
    checkRepairs: [...supported.repairs, ...worded.repairs, ...final.repairs],
  }
}

async function defaultLinkDocument(projectId: string): Promise<LinkDocument> {
  const { db } = await import('@/lib/db')
  return crossrefDocumentLinker(db, projectId)
}

/** The app's own database, imported on first use so the research code does not open it unasked. */
async function defaultSaveDocument(): Promise<SaveDocument> {
  const { db } = await import('@/lib/db')
  return crossrefDocumentSaver(db)
}

const fold = (text: string) => foldText(text).folded

/**
 * An answer numbered outside its part's questions answered one it was not
 * given, or numbered its own list from 1. Either way the number would place
 * it under the wrong question, so it is dropped and the renderer places the
 * answer by its question text instead.
 */
function placeable(answer: ResearchAnswer, part: PassPart): ResearchAnswer {
  if (answer.index === undefined || (answer.index >= part.from && answer.index <= part.to)) {
    return answer
  }
  const { index, ...rest } = answer
  void index
  return rest
}

/** Claims from a later call minus the ones an earlier call already produced. */
function dedupeAgainst(existing: readonly ResearchClaim[], candidates: readonly ResearchClaim[]) {
  const seen = new Set(existing.map((claim) => fold(claim.text)))
  return candidates.filter((claim) => {
    const key = fold(claim.text)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function empty(entity: ResearchEntity, corpus: CorpusCounts): Omit<ResearchResult, 'budgetGate'> {
  return {
    research: {
      entity,
      brief: {
        currentStatus: null,
        summary: '',
        turningPoint: '',
        cast: [],
        toldAlready: [],
        openQuestions: [],
      },
      scenes: [],
      answers: [],
      corpus,
    },
    claims: [],
    repairs: [],
    checkRepairs: [],
  }
}

export interface LoadedCorpus {
  documents: CorpusDocument[]
  corpus: CorpusCounts
}

/**
 * The stop when nothing could be read. Four passes over an empty corpus would
 * spend on a dossier with nothing to cite, so the stage fails and says why.
 */
export const EMPTY_CORPUS_MESSAGE =
  'No documents could be gathered for this case. Add competitor links or check the case title.'

/**
 * A project's corpus as the passes read it. The rows keep their whole text and
 * nothing on them records the cut, so the per-document cap the ranker budgeted
 * with is applied again here; without it one long filing would blow the
 * corpus budget the ranking was built to hold.
 */
export async function loadCorpus(db: Database, projectId: string): Promise<LoadedCorpus> {
  const rows = await listDossierDocuments(db, projectId)
  const ranked = rows
    .flatMap((row) => (row.rank === null ? [] : [{ row, rank: row.rank }]))
    .sort((a, b) => a.rank - b.rank)
  const failed = rows.filter((row) => row.failure !== null).length

  return {
    documents: ranked.map(({ row }) => ({
      id: row.id,
      url: row.url,
      kind: row.kind,
      title: row.title,
      publishedAt: row.publishedAt,
      text: truncateAtParagraph(row.text, DOSSIER_DOCUMENT_TOKENS).text,
      archivedUrl: row.archivedUrl,
      httpStatus: row.httpStatus,
    })),
    // A Crossref record the checks linked is a citation, not a page the gather left unread.
    corpus: {
      read: ranked.length,
      unread: rows.filter(
        (row) => row.rank === null && row.failure === null && !isCrossrefRecord(row),
      ).length,
      failed,
    },
  }
}

/** The grounded claims as rows: a support's URLs are its document's, so they stay there. */
export function toDraftClaims(claims: readonly GroundedClaim[]): DraftClaimInput[] {
  return claims.map((claim) => ({
    text: claim.text,
    sourceUrl: claim.sourceUrl,
    sourceType: claim.sourceType,
    confidence: claim.confidence,
    legalStatus: claim.legalStatus,
    legalStatusDate: claim.legalStatusDate,
    legalStatusDocumentId: claim.legalStatusDocumentId,
    series: claim.series,
    evidenceStatus: claim.evidence?.status ?? null,
    evidenceDocumentId: claim.evidence?.documentId ?? null,
    supports: claim.supports.map((support) => ({
      documentId: support.documentId,
      rank: support.rank,
      quote: support.quote,
      found: support.found,
      offset: support.offset,
      locatorSeconds: support.locatorSeconds,
    })),
  }))
}

/**
 * Whether every claim's primary support rests on a document that was really
 * fetched: a 2xx answer, or a Wayback copy. A claim with no support fails it.
 * Returns how many claims do not, so the gate can say why it parked.
 */
export function unfetchedClaims(
  claims: readonly GroundedClaim[],
  documents: readonly Pick<CorpusDocument, 'id' | 'httpStatus'>[],
): number {
  const status = new Map(documents.map((doc) => [doc.id, doc.httpStatus]))
  return claims.filter((claim) => {
    const primary = claim.supports[0]
    if (!primary) return true
    if (primary.archivedUrl !== null) return false
    const code = status.get(primary.documentId) ?? null
    return code === null || code < 200 || code > 299
  }).length
}

/** The gate's counts: the saved rows' claim counts, and how many rest on an unfetched page. */
export function gateCounts(
  rows: readonly ClaimRow[],
  claims: readonly GroundedClaim[],
  documents: readonly Pick<CorpusDocument, 'id' | 'httpStatus'>[],
): ClaimCounts & { unfetched: number } {
  return { ...countClaims(rows), unfetched: unfetchedClaims(claims, documents) }
}

/**
 * Whether a replayed `load-case` result was stored before the corpus existed:
 * it has no `competitorLinks`. Takes `object` so the check is not narrowed
 * away by today's type, which always has the key.
 */
export function predatesCorpus(loaded: object): boolean {
  return !('competitorLinks' in loaded)
}

/**
 * The case subject and people of a replayed `load-case` result. One stored
 * before cases had a subject has neither, and the case title stands in, as
 * the gather was searched with it then. The keys are typed `unknown` so a
 * key today's type always carries is still checked. One stored before
 * research profiles has none and reads as the investigation.
 */
export function replayedCase(stored: {
  title: string
  subject?: unknown
  people?: unknown
  sourceLinks?: unknown
  researchProfile?: unknown
}): {
  subject: string
  people: string[]
  sourceLinks: { url: string }[]
  researchProfile: ResearchProfileKey
} {
  return {
    researchProfile:
      RESEARCH_PROFILE_KEYS.find((key) => key === stored.researchProfile) ?? 'investigation',
    subject:
      typeof stored.subject === 'string' && stored.subject.trim() !== ''
        ? stored.subject
        : stored.title,
    people: Array.isArray(stored.people)
      ? stored.people.filter((name): name is string => typeof name === 'string')
      : [],
    sourceLinks: Array.isArray(stored.sourceLinks) ? (stored.sourceLinks as { url: string }[]) : [],
  }
}

/** Who the dossier is about, as the gate names them (design decision 8). */
export interface GateSubject {
  subject: string
  people: readonly string[]
  /** No company among Wikipedia's top hits for the subject (decision 3). */
  unresolved: boolean
  /** The bible's singular noun for a subject ("company", "topic"); blank prints no brackets. */
  noun: string
}

/**
 * The gate's subject, from the entity the gather resolved. An entity stored
 * before it carried a subject or people takes the case's own.
 */
export function gateSubject(
  entity: Partial<ResearchEntity>,
  fallback: { subject: string; people: readonly string[]; noun: string },
): GateSubject {
  const people = entity.people?.map((person) => person.name) ?? []
  return {
    subject: entity.subject ?? fallback.subject,
    people: people.length > 0 ? people : fallback.people,
    unresolved: entity.unresolved === true,
    noun: fallback.noun,
  }
}

function subjectLine(who: GateSubject): string {
  if (who.unresolved) return "Subject not found on Wikipedia: check the case's Subject"
  const noun = who.noun.trim()
  const subject = noun === '' ? who.subject : `${who.subject} (${noun})`
  return [`Subject: ${subject}`, ...who.people].join(', ')
}

/** The one-line context the gate card shows (spec sections 7 and 11.3). */
export function gateSummary(
  counts: { total: number; unverified: number; quarantined: number; unfetched?: number },
  corpus: CorpusCounts,
  who: GateSubject,
): string {
  const parts = [subjectLine(who), `Dossier ready · ${counts.total} claims`]

  if (counts.unverified > 0) parts.push(`${counts.unverified} unsourced`)
  if (counts.quarantined > 0) parts.push(`${counts.quarantined} quarantined`)
  if (counts.unfetched !== undefined && counts.unfetched > 0) {
    parts.push(`${counts.unfetched} resting on a document that was not fetched`)
  }

  if (counts.total > 0 && counts.unverified / counts.total > UNVERIFIED_CLAIM_WARNING_RATIO) {
    // Saying so at the gate beats handing over forty amber rows in silence.
    parts.push('research quality is poor — consider re-running')
  }

  parts.push(
    `${corpus.read} documents read, ${corpus.unread} gathered not read, ${corpus.failed} could not be fetched`,
  )

  return parts.join(' · ')
}
