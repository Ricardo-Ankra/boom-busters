import {
  castHasChannelCharacter,
  channelForProject,
  forgetRemovedCast,
  forgetRemovedSets,
  getActiveChannelCharacter,
  getLatestScript,
  getProject,
  listCastMembers,
  listRemovedCastForBook,
  listSetsForBook,
  retypeShotSlot,
  scriptableClaims,
  seedCastFromChannelCharacter,
  seedCastFromCharacters,
  seedCastFromPrincipals,
  seedSetsFromLocations,
  setProjectDirection,
  updateCastMember,
  updateSlotBrief,
} from '@boom-busters/db'
import type { NewShotSlot } from '@boom-busters/db'
import {
  bannedWordsFor,
  buildDirectorsBookRequest,
  claimsTheViewer,
  buildShotRepairRequest,
  mockDirectorsBook,
  mockProvidersEnabled,
  mockShotList,
  parseDirectorsBook,
  parseShotRepairAnswers,
  withoutBannedWords,
} from '@boom-busters/providers'
import type {
  BookProtagonist,
  DirectionCastInput,
  DirectionChapterInput,
  DirectionRemovedCastInput,
  DirectionSetInput,
  LLMTaskRequest,
  Repair,
  ScriptClaim,
} from '@boom-busters/providers'
import {
  bookPredatesInventedCast,
  castPhotoExtension,
  claimCarriesArticle,
  claimCarriesPost,
  craftFindings,
  DirectorsBookSchema,
  findingContext,
  keepGraphicDesign,
  filmIsDocumentary,
  openingPaceOf,
  resolvePlannedBrief,
  ShotBriefSchema,
} from '@boom-busters/schemas'
import type {
  BibleInUse,
  CraftFinding,
  DirectorsBook,
  LogoIndex,
  CastMode,
  Medium,
  PlannedSlot,
  ShotBrief,
} from '@boom-busters/schemas'
import { NonRetriableError } from 'inngest'
import { requireCompleteBible } from './channel'
import { z } from 'zod'
import { answerOrStop, callForAnswer } from '@/lib/answer'
import { BRIDGE_HOLD_MS, BRIDGE_STEP_BUDGET_MS, completeForProject } from '@/lib/answer-call'
import { db } from '@/lib/db'
import { callLlm } from '@/lib/llm'
import { recordRepairs } from '@/lib/notices'
import { planChapterWith } from '@/lib/plan-chapter'
import { chapterStartSeconds } from '@/lib/plan-shared'
import { castPhotoKey, copyObject, storageConfigured } from '@/lib/storage'
import type { StepBridgeJob } from './bridge-jobs'
import { plannedToRows, promptParagraphs, type TimedParagraph } from './shot-list'
import { toScriptClaim } from '@/lib/script-claim'

export { chapterShotListRequest } from '@/lib/plan-chapter'

/**
 * The craft findings over a whole film, stored or just planned (decision 277).
 * The plan screen lists these as its per-slot notes, and the plan summaries
 * and the Fix button read them here, so none of them can count differently.
 * `slots[finding.slotIndex].row` is the index into `rows` a finding is about.
 */
export function planFindings(input: {
  rows: readonly { brief: unknown; chapterId: string; reuseOfSlotId?: string | null }[]
  chapters: readonly { id: string }[]
  direction: DirectorsBook | null
  /**
   * Optional because a run parked for days replays the setup it saved then,
   * and a setup saved before decision 277 carries no cast list (decision
   * 279). Missing, no person is looked for; the rest of the check still runs.
   */
  cast?: readonly { name: string; photographed: boolean }[]
  /** `occupants` is optional: a setup saved before set occupants carries none. */
  sets: readonly { name: string; occupants?: string }[]
  /** The film's medium, for the banned words; absent (a setup saved before it existed) is a photograph. */
  medium?: Medium | undefined
  /** Whose people the film draws; absent (a setup saved before it existed), nobody real is cast. */
  castMode?: CastMode | undefined
}): {
  findings: CraftFinding[]
  slots: { row: number; brief: ShotBrief; chapterId: string }[]
} {
  const labels = new Map(
    input.chapters.map((chapter, index) => [chapter.id, `chapter ${index + 1}`]),
  )
  const slots = input.rows.flatMap((row, index) => {
    const parsed = ShotBriefSchema.safeParse(row.brief)
    return parsed.success
      ? [
          {
            row: index,
            brief: parsed.data,
            chapterId: row.chapterId,
            linked: row.reuseOfSlotId != null,
          },
        ]
      : []
  })
  const findings = craftFindings(
    slots.map((slot) => ({
      brief: slot.brief,
      chapter: labels.get(slot.chapterId),
      linked: slot.linked,
    })),
    findingContext({
      direction: input.direction,
      cast: input.cast ?? [],
      sets: input.sets,
      bannedWords: bannedWordsFor(input.medium ?? 'photograph'),
      painted: input.medium === 'painting',
      castMode: input.castMode,
    }),
  )
  return {
    findings,
    slots: slots.map(({ row, brief, chapterId }) => ({ row, brief, chapterId })),
  }
}

/**
 * The Director's Book and per-chapter planning, shared by the visuals-runner
 * and the visuals-replanner (decision 252). Both loop over chapters and call
 * `planChapterSlots` inside their own Inngest steps, so a chapter stays the
 * unit of retry and of spend, and neither function owns a copy of the logic.
 */

/**
 * The same split the voice stage uses for paragraphs (decision 202): blank
 * lines separate them, and a block that is nothing but a bracketed narration
 * tag is not a paragraph.
 */
function splitParagraphs(contentMd: string): string[] {
  return contentMd
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0 && !/^\[[^\]]+\]$/.test(block))
}

/**
 * Only the tension fields, read leniently. The full `OutlineSchema` is the
 * drafting contract (two to twenty chapters, word targets); an outline that
 * fails it for an unrelated reason must not cost the book its central
 * question, because these lines are hints, never requirements.
 */
const tension = z.string().trim().min(1).max(500).optional().catch(undefined)
const OutlineTensionSchema = z
  .object({
    centralQuestion: tension,
    chapters: z.array(z.object({ question: tension, withhold: tension }).loose()).catch([]),
  })
  .loose()

/**
 * How a book is drafted. `fresh` is the redraft that starts the cast and the
 * sets over (decision 550): the book is not told what the producer removed,
 * and once it is stored the removals are forgotten, so everything it names is
 * cast and built as new.
 */
export interface DraftOptions {
  fresh?: boolean
}

export async function loadDirectionInputs(
  projectId: string,
  options: DraftOptions = {},
): Promise<{
  caseTitle: string
  centralQuestion: string | undefined
  chapters: DirectionChapterInput[]
  claims: ScriptClaim[]
  /** The project's cast (decision 253): each becomes a likeness principal. */
  cast: DirectionCastInput[]
  /**
   * Exact names of cast members who have a reference photograph. The shot
   * list needs them (decision 253, amended): their prompts must name them
   * and carry no physical description, because the photograph is the
   * likeness and a written description argues with it.
   */
  photographed: string[]
  /** Every set the project holds, live and removed (decision 535), for the book to reuse by name. */
  sets: DirectionSetInput[]
  /** The people the producer removed (decision 536), for the book to name exactly if it needs them. */
  removedCast: DirectionRemovedCastInput[]
}> {
  const project = await getProject(db, projectId)
  if (!project) throw new NonRetriableError(`Project ${projectId} no longer exists`)
  const script = await getLatestScript(db, projectId)
  if (!script || script.chapters.length === 0) {
    throw new NonRetriableError('There is no script to direct. Approve a script and voice first.')
  }
  const outline = OutlineTensionSchema.safeParse(script.script.outline ?? {})
  const outlineChapters = outline.success ? outline.data.chapters : []

  const chapters: DirectionChapterInput[] = script.chapters.map((chapter, index) => ({
    title: chapter.title,
    paragraphs: splitParagraphs(chapter.contentMd),
    question: outlineChapters[index]?.question,
    withhold: outlineChapters[index]?.withhold,
  }))

  const claims = (await scriptableClaims(db, projectId)).map((claim) => toScriptClaim(claim))
  const members = await listCastMembers(db, projectId)
  const cast = members.map((member) => ({
    name: member.name,
    role: member.role,
    identityString: member.identityString,
    kind: member.kind,
  }))
  const photographed = members
    .filter((member) => member.photos.length > 0)
    .map((member) => member.name)
  return {
    caseTitle: project.title,
    centralQuestion: outline.success ? outline.data.centralQuestion : undefined,
    // (An outline with no chapters array still yields its central question.)
    chapters,
    claims,
    cast,
    photographed,
    // A redraft that starts over is told only what is still on the cards.
    sets: await listSetsForBook(db, projectId, { removed: !options.fresh }),
    removedCast: options.fresh ? [] : await listRemovedCastForBook(db, projectId),
  }
}

/**
 * Invented channels cast the book's characters; real ones its principals
 * (spec section 4). Never both.
 */
async function seedCast(
  projectId: string,
  castMode: 'real' | 'invented' | undefined,
  book: DirectorsBook,
): Promise<void> {
  if (castMode === 'invented') {
    await seedCastFromCharacters(db, projectId, book.characters)
    await reroleFormerProtagonists(projectId, book)
  } else await seedCastFromPrincipals(db, projectId, book.principals)
}

/**
 * Cast members whose stored role still claims the viewer while the book has
 * given them another (decision 544): Helen kept "The protagonist, the 'you' of
 * the narration" after a redraft made the channel's character the viewer. The
 * Cast card and the next draft read the stored role, so it takes the book's.
 * Every other role is the producer's and is left as it is.
 */
async function reroleFormerProtagonists(projectId: string, book: DirectorsBook): Promise<void> {
  const roles = new Map(
    book.characters.map((character) => [character.name.trim().toLowerCase(), character.role]),
  )
  for (const member of await listCastMembers(db, projectId)) {
    if (member.kind !== 'invented' || member.channelCharacterId) continue
    const role = roles.get(member.name.trim().toLowerCase())
    if (!role || role === member.role) continue
    if (claimsTheViewer(member.role) && !claimsTheViewer(role)) {
      await updateCastMember(db, member.id, { role })
    }
  }
}

/**
 * Copy the channel's recurring character into a new film's cast, before the
 * book is drafted, so the book is told the protagonist is already cast.
 *
 * Only for an invented-cast film (the caller checks the project's frozen
 * bible); a real-cast film never gets it. The character is read as it is
 * now, so a film seeded earlier keeps the copy it has. Nothing happens when
 * the channel has no character, when it has no front photo, or when R2 is not
 * configured (a copy needs the bucket, and a missing one must not fail the book).
 *
 * Order, so a retry after a partial copy is safe: first ask whether this
 * cast already holds the character (by id or name, live or dismissed) and stop
 * if so; only then copy each photo to its content-hash key under the film
 * (the same bytes land on the same key, so a repeat copy is harmless); only
 * after every copy succeeds insert the member. A crash between the copies and
 * the insert leaves stray objects and no member, and the next run redoes both.
 */
export async function seedChannelCharacter(projectId: string, channelId: string): Promise<void> {
  if (!storageConfigured()) {
    console.warn(
      `[direction] ${projectId}: no storage configured; the channel character is skipped`,
    )
    return
  }
  const character = await getActiveChannelCharacter(db, channelId)
  if (!character || !character.photos.some((photo) => photo.view === 'front')) return
  if (await castHasChannelCharacter(db, projectId, character)) return
  const photos = []
  for (const photo of character.photos) {
    const r2Key = castPhotoKey({
      projectId,
      contentHash: photo.contentHash,
      ext: castPhotoExtension(photo.mimeType),
    })
    await copyObject(photo.r2Key, r2Key)
    photos.push({ ...photo, r2Key, origin: 'generated' as const })
  }
  await seedCastFromChannelCharacter(db, projectId, character, photos)
}

/**
 * Draft the book (one call, or the mock) and store it. Replaces whatever was
 * there. Every named principal the book introduces is then added to the cast
 * with its role, identity string and guardrail (decision 253 (j)), so the
 * producer's remaining job is the photograph; members already present, and
 * anyone the producer removed, are left as they are.
 */
export async function draftDirectorsBook(
  projectId: string,
  /**
   * The step's bridge job (decision 524): the book's answer takes four minutes
   * and more, and with its cut-off retry ran past Vercel's 300 s, so the call
   * goes to the bridge as a job and a step still waiting hands back
   * `BridgeAnswerPending` for a later step to collect. Absent, the call is
   * held to the step as before.
   */
  bridgeJob?: StepBridgeJob,
  /**
   * `fresh` starts the cast and the sets over (decision 550). The removals are
   * forgotten only after the new book is stored: a redraft that stops keeps
   * the old book, and the old book's names must stay removed with it. Only
   * the channel's character is forgotten first, since the book has to be told
   * its protagonist before it is written. Every call of one redraft sends the
   * same request, so a bridge job collected across steps reads one answer.
   */
  options: DraftOptions = {},
): Promise<DirectorsBook> {
  const inputs = await loadDirectionInputs(projectId, options)
  // Read here, inside the step that drafts, never from an earlier step's output.
  // The gate sits before the mock branch.
  const frozen = requireCompleteBible(await channelForProject(db, projectId))
  // An invented film opens with the channel's recurring character already cast,
  // so the book is told the protagonist and the cast it reads carries them.
  let cast = inputs.cast
  let protagonist: BookProtagonist | undefined
  if (frozen.bible.castMode === 'invented') {
    // A removed channel character is never seeded again; starting over
    // forgets that removal, so the film gets its viewer back with its photos.
    if (options.fresh) await forgetRemovedCast(db, projectId, 'channel-character')
    await seedChannelCharacter(projectId, frozen.channelId)
    const members = await listCastMembers(db, projectId)
    const channelMember = members.find((member) => member.channelCharacterId)
    if (channelMember) {
      protagonist = {
        name: channelMember.name,
        role: channelMember.role,
        identityString: channelMember.identityString,
        guardrail: channelMember.guardrail,
      }
      cast = members.map((member) => ({
        name: member.name,
        role: member.role,
        identityString: member.identityString,
        kind: member.kind,
      }))
    }
  }
  let book: DirectorsBook
  let repairs: Repair[] | undefined
  if (mockProvidersEnabled()) {
    book = mockDirectorsBook({
      caseTitle: inputs.caseTitle,
      chapterCount: inputs.chapters.length,
      cast,
      castMode: frozen.bible.castMode,
      ...(protagonist ? { protagonist: protagonist.name } : {}),
      sets: inputs.sets,
      removedCast: inputs.removedCast,
    })
  } else {
    // At most two calls (decision 292): the parser trims a fixable overrun,
    // a cut-off is asked once more at double the budget, a refusal once more
    // with its reason; then the stage stops with the reason, never a blind retry.
    const answer = await callForAnswer({
      request: buildDirectorsBookRequest({
        ...inputs,
        cast,
        bible: frozen,
        ...(protagonist ? { protagonist } : {}),
      }),
      // The channel's character is placed first and never cut (decision 544).
      parse: (text, note) =>
        parseDirectorsBook(text, inputs.chapters.length, note, frozen.bible.castMode, protagonist),
      complete: completeForProject(projectId, {}, bridgeJob),
    })
    book = answerOrStop(answer, "The director's book could not be drafted")
    repairs = answer.ok ? answer.repairs : undefined
  }
  await setProjectDirection(db, projectId, book)
  // What the repair trimmed, on the Direction card; a book that needed none
  // retires the last book's notice (decision 293). Written here, inside the
  // step that drafted it, so nothing new crosses a step boundary.
  await recordRepairs({ projectId, subject: 'direction', subjectId: null }, repairs)
  // Starting over (decision 550): with the new book stored, nothing remembers
  // who and what the producer removed, so the seeders below add every name the
  // book writes, a name a removed row carried included.
  if (options.fresh) {
    await forgetRemovedCast(db, projectId)
    await forgetRemovedSets(db, projectId)
  }
  await seedCast(projectId, frozen.bible.castMode, book)
  // The book's locations are the film's sets, exactly as its principals are
  // the film's cast (decision 264). Seeded once; the producer's removals stick.
  await seedSetsFromLocations(db, projectId, book.locations)
  return book
}

/**
 * The stored book when it parses (the owner may have edited it on the plan
 * screen, and a re-run of the stage must not throw that away); a fresh draft
 * otherwise, and for a real-cast book the project's invented bible has
 * outgrown (`bookPredatesInventedCast`).
 */
export async function loadOrDraftDirectorsBook(
  projectId: string,
  bridgeJob?: StepBridgeJob,
): Promise<DirectorsBook> {
  const project = await getProject(db, projectId)
  const stored = DirectorsBookSchema.safeParse(project?.direction)
  if (!stored.success) return draftDirectorsBook(projectId, bridgeJob)
  // A book drafted before the cast or the sets existed still names the
  // film's people and rooms, and a re-run of the stage is the only time the
  // runner reads it again (decision 265). Both seeders skip what is there
  // and what the producer removed, so this is free when nothing changed.
  // Only the cast mode is read: a stored book never needed a complete bible to be reused.
  const { bible } = await channelForProject(db, projectId)
  // A project moved onto an invented-cast bible after its book was drafted
  // holds a book of real likenesses and no characters: draft it again, so the
  // film gets its characters and their portraits instead of real faces.
  if (bookPredatesInventedCast(bible.castMode, stored.data)) {
    console.warn(`[direction] ${projectId}: the stored book predates the invented cast; redrafting`)
    return draftDirectorsBook(projectId, bridgeJob)
  }
  await seedCast(projectId, bible.castMode, stored.data)
  await seedSetsFromLocations(db, projectId, stored.data.locations)
  return stored.data
}

/**
 * A name for each call one step makes (the shot list as a bridge job): the
 * call's purpose, numbered from the second time the same purpose comes up in
 * the step. The calls come in the same order whenever the step runs again,
 * because every earlier answer comes back from the bridge unchanged, so a
 * call has the same label, and so the same job, on every execution.
 */
export function jobLabels(): (purpose: string) => string {
  const seen = new Map<string, number>()
  return (purpose) => {
    const slug = purpose.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '')
    const n = (seen.get(slug) ?? 0) + 1
    seen.set(slug, n)
    return n === 1 ? slug : `${slug}-${n}`
  }
}

/**
 * One chapter's slots, planned and converted to rows. Throws
 * `BudgetExceededError` through; the caller decides whether that parks the
 * stage or fails the side job.
 */
export async function planChapterSlots(input: {
  projectId: string
  caseTitle: string
  chapter: { id: string; title: string; number: number }
  paragraphs: readonly TimedParagraph[]
  /**
   * The claim list IN PROMPT ORDER: its positions are the numbers the model
   * cites, and its source types decide which claims may back a headline card.
   */
  claims: readonly ScriptClaim[]
  direction: DirectorsBook | null
  /** Cast members with a reference photograph (decision 253, amended). */
  photographed?: readonly string[]
  /** The name of the channel's recurring character, if the film's cast holds one. */
  protagonist?: string
  /** The project's sets (decision 264), threaded exactly like `photographed`. */
  sets?: readonly { name: string; look: string; layout?: string }[]
  /**
   * The logo library (decision 268, Plan B): titles name the marks in the
   * prompt and the mock; ids resolve a graphic's "logo" to its asset. Gathered
   * by the caller, since this function reads no table of its own.
   */
  logos?: readonly LogoIndex[]
  /**
   * The step's bridge job: every model call goes to the bridge as a job of its
   * own, and one the bridge is still writing throws `BridgeAnswerPending` for
   * the step to hand back. Absent, each call is held to the step as before
   * (the board's replan, which runs synchronously).
   */
  bridgeJob?: StepBridgeJob
}): Promise<{
  rows: NewShotSlot[]
  rejected: number
  /** Why each dropped slot went, malformed ones first (2026-12-17). */
  dropped: string[]
}> {
  // One read for the chapter, before any mock branch: every request this step builds shares it.
  const frozen = await channelForProject(db, input.projectId)
  const bible = requireCompleteBible(frozen)
  const shotHold = frozen.format.shotHold
  // The fast opening comes from the same frozen format; where this chapter starts is
  // the film's clock at its first paragraph, read from the timed paragraphs it was handed.
  const opening = openingPaceOf(frozen.format)
  const bodyShotSeconds = frozen.format.bodyShotSeconds
  const paragraphs = promptParagraphs(input.paragraphs, input.chapter.id)
  if (paragraphs.length === 0) return { rows: [], rejected: 0, dropped: [] }

  let slots: PlannedSlot[]
  // Slots the model planned but that could not be used (malformed shapes,
  // charts citing claims that do not exist) are dropped and counted rather
  // than fatal: a gap on the board is repairable from a card.
  let dropped: string[] = []
  if (mockProvidersEnabled()) {
    slots = mockShotList({
      paragraphs,
      claimCount: input.claims.length,
      claimTexts: input.claims.map((claim) => claim.text),
      logoTitles: input.logos?.map((logo) => logo.title),
      shotHold,
      opening,
      chapterStartSeconds: chapterStartSeconds(input.paragraphs, input.chapter.id),
      newsClaimRefs: input.claims
        .map((claim, at) => (claimCarriesArticle(claim) ? at + 1 : 0))
        .filter((ref) => ref > 0),
      socialClaimRefs: input.claims
        .map((claim, at) => (claimCarriesPost(claim) ? at + 1 : 0))
        .filter((ref) => ref > 0),
    }).slots
  } else {
    // The first ask and the brief repair are the ledger's plain rows; the
    // automatic timing repair ('stretch') and the retries are named on theirs.
    const label = jobLabels()
    const job = input.bridgeJob
    const planned = await planChapterWith(
      (request, purpose) =>
        callLlm(request, {
          projectId: input.projectId,
          channelId: bible.channelId,
          ...(purpose === 'plan' || purpose === 'repair' ? {} : { purpose }),
          ...(job
            ? {
                bridgeJob: {
                  scope: `${job.scope}:${label(purpose)}`,
                  holdMs: BRIDGE_HOLD_MS,
                  deadline: job.startedAt + BRIDGE_STEP_BUDGET_MS,
                },
              }
            : {}),
        }),
      {
        ...input,
        bible,
        shotHold,
        opening,
        bodyShotSeconds,
        documentary: filmIsDocumentary(frozen.format.intent, bible.bible),
      },
    )
    if (!planned) return { rows: [], rejected: 0, dropped: [] }
    dropped = planned.dropped
    slots = planned.slots
  }

  const conversion = plannedToRows({
    chapterId: input.chapter.id,
    planned: slots,
    paragraphs: input.paragraphs,
    claims: input.claims,
    logos: input.logos,
    medium: bible.bible.medium,
  })
  return {
    rows: conversion.rows,
    rejected: dropped.length + conversion.rejected.length,
    dropped: [...dropped, ...conversion.rejected.map((entry) => entry.reason)],
  }
}

/**
 * The Fix button's rewrite of stored briefs (decision 271): one call for one
 * chapter's flagged slots, `auto` and `manual` findings both, because pressing
 * the button is the producer's consent to what the automatic pass would not
 * spend on alone. A stock brief may come back as a still only when its target
 * is cleared for it (`mayBecomeStill`, the rule behind the button's "N become
 * stills"); nothing else may change type. Each accepted replacement is stored with `updateSlotBrief`, or
 * with `retypeShotSlot` when stock became a still (the type column and the
 * brief move together, and the old candidates clear), so a slot pre-fetched
 * for its old brief owes a fetch for its new one. Returns the slots it
 * rewrote and, for each one it kept, why (decision 277), so the Fix button
 * can say per slot what happened.
 *
 * The producer asked for the fix and must hear when it did not happen: a
 * refused or cut-off answer gets one retry, then every slot is kept with the
 * reason (decision 292). Mock mode makes no call and rewrites
 * nothing.
 */
export async function rewriteStoredBriefs(input: {
  projectId: string
  /** The project's frozen bible, read by the caller inside the step that builds `request`. */
  bible: BibleInUse
  request: LLMTaskRequest
  targets: readonly {
    id: string
    brief: ShotBrief
    problems: readonly string[]
    /** Whether this stock slot may come back as a generated still. */
    mayBecomeStill: boolean
  }[]
  claims: readonly ScriptClaim[]
  logos: readonly LogoIndex[]
}): Promise<{ rewritten: string[]; kept: { id: string; reason: string }[] }> {
  if (input.targets.length === 0 || mockProvidersEnabled()) return { rewritten: [], kept: [] }
  const originals = input.targets.map((target) => ({
    type: target.brief.type,
    coversText: target.brief.coversText,
    mayBecomeStill: target.mayBecomeStill,
  }))
  const answer = await callForAnswer({
    request: buildShotRepairRequest(
      input.request,
      input.targets.map((target) => ({ brief: target.brief, problems: target.problems })),
      { allowStockToStill: true, bible: input.bible },
    ),
    parse: (text) => parseShotRepairAnswers(text, originals, { allowStockToStill: true }),
    complete: completeForProject(input.projectId),
  })
  // Two answers it could not use (decision 292): every slot is kept, and the
  // Fix report says why, rather than a blind retry of the same request.
  if (!answer.ok) {
    return {
      rewritten: [],
      kept: input.targets.map((target) => ({
        id: target.id,
        reason: `the repair answer could not be used: ${answer.issue}`,
      })),
    }
  }
  const answers = answer.value
  const rewritten: string[] = []
  const kept: { id: string; reason: string }[] = []
  for (const [at, target] of input.targets.entries()) {
    const planned = answers[at]
    if (!planned || 'kept' in planned) {
      kept.push({ id: target.id, reason: planned?.kept ?? 'no answer came back for it' })
      continue
    }
    const stored = resolvePlannedBrief(
      withoutBannedWords(planned.brief),
      input.claims,
      input.logos,
      {
        medium: input.bible.bible.medium,
      },
    )
    if (!stored) {
      kept.push({ id: target.id, reason: 'the answer cited figures the dossier does not hold' })
      continue
    }
    // A rewrite changes a graphic's words, never its design (decision 289).
    const withDesign = keepGraphicDesign(target.brief, stored)
    if (withDesign.type === target.brief.type) await updateSlotBrief(db, target.id, withDesign)
    else await retypeShotSlot(db, target.id, withDesign.type, withDesign)
    rewritten.push(target.id)
  }
  return { rewritten, kept }
}
