import { and, asc, desc, eq, inArray, ne, or, sql } from 'drizzle-orm'
import type { Database } from './client'
import { GroundedResearchSchema } from '@boom-busters/schemas'
import type { GroundedResearch, LegalStatus, Series } from '@boom-busters/schemas'
import { chapters, claimRefs, claimSupports, claims, dossiers, scripts } from './schema'
import type { ClaimConfidence, ClaimRow, ClaimSourceType, ClaimSupportRow } from './schema'

/**
 * Dossier and claims queries (build spec sections 5, 7.1 and 11.3).
 *
 * The rule that matters most in this file is the approval blocker: a dossier
 * cannot be approved while any claim is still `unverified` and not
 * quarantined. That is not a UI nicety — it is the mechanism that stops
 * unsourced assertions reaching a script, and it is enforced here, server-side,
 * so a disabled button is never the only thing preventing it.
 */

/** One supporting quote for a claim, located in its document when `found`. */
export interface DraftSupportInput {
  documentId: string
  rank: number
  quote: string
  found: boolean
  offset: number | null
  locatorSeconds: number | null
}

export interface DraftClaimInput {
  text: string
  sourceUrl?: string | null
  sourceType: ClaimSourceType
  confidence: ClaimConfidence
  legalStatus?: LegalStatus
  legalStatusDate?: string | null
  legalStatusDocumentId?: string | null
  evidenceStatus?: string | null
  evidenceDocumentId?: string | null
  series?: Series | null
  supports?: readonly DraftSupportInput[]
}

export interface DossierWithClaims {
  id: string
  projectId: string
  contentMd: string
  approvedAt: Date | null
  claims: ClaimRow[]
  research: GroundedResearch | null
  /** Each claim's supporting quotes by claim id, in rank order. */
  supports: Record<string, ClaimSupportRow[]>
  createdAt: Date
  updatedAt: Date
}

/**
 * Write the dossier and its claims, replacing anything already there.
 *
 * `dossiers` is unique per project, so a re-run after a change request updates
 * in place rather than accumulating drafts. The claims are replaced wholesale
 * because a claim's identity is its text, and a revised research pass produces
 * a different set — trying to merge them would silently keep a claim the new
 * research dropped.
 */
export async function saveDossier(
  db: Database,
  input: {
    projectId: string
    contentMd: string
    claims: readonly DraftClaimInput[]
    /** `null` clears any earlier research; leaving it out does too. */
    research?: GroundedResearch | null
  },
): Promise<DossierWithClaims> {
  /**
   * Every save is a new version, and the bump happens in the same statement as
   * the write.
   *
   * Only the runner and the reviser call this, and each call is a completed
   * research pass that replaces the markdown *and* every claim beneath it — so
   * there is no such thing as a save that leaves the dossier unchanged.
   * Comparing content to decide whether to bump would miss the case that
   * matters most: identical prose over a different set of claims.
   *
   * Doing it in the `set` rather than as a read-then-write means two concurrent
   * saves cannot both read version 3 and both write 4. Gaps are fine — nothing
   * counts versions, everything compares them.
   */
  // One transaction: a support or legal-status document that does not exist
  // fails the insert, and the previous dossier and its claims must survive that.
  await db.transaction(async (tx) => {
    const [dossier] = await tx
      .insert(dossiers)
      .values({
        projectId: input.projectId,
        contentMd: input.contentMd,
        research: input.research ?? null,
      })
      .onConflictDoUpdate({
        target: dossiers.projectId,
        set: {
          contentMd: input.contentMd,
          research: input.research ?? null,
          version: sql`${dossiers.version} + 1`,
          updatedAt: new Date(),
        },
      })
      .returning()

    await tx.delete(claims).where(eq(claims.dossierId, dossier!.id))

    if (input.claims.length > 0) {
      const inserted = await tx
        .insert(claims)
        .values(
          input.claims.map((claim) => ({
            dossierId: dossier!.id,
            text: claim.text,
            sourceUrl: claim.sourceUrl ?? null,
            sourceType: claim.sourceType,
            confidence: claim.confidence,
            legalStatus: claim.legalStatus ?? 'none',
            legalStatusDate: claim.legalStatusDate ?? null,
            legalStatusDocumentId: claim.legalStatusDocumentId ?? null,
            evidenceStatus: claim.evidenceStatus ?? null,
            evidenceDocumentId: claim.evidenceDocumentId ?? null,
            series: claim.series ?? null,
          })),
        )
        .returning({ id: claims.id })

      // `returning` keeps the order of the values, so row i is claim i. The old
      // supports went with the old claims (cascade); these belong to the new ones.
      const supports = input.claims.flatMap((claim, index) =>
        (claim.supports ?? []).map((support) => ({ ...support, claimId: inserted[index]!.id })),
      )
      if (supports.length > 0) await tx.insert(claimSupports).values(supports)
    }
  })

  return (await getDossier(db, input.projectId))!
}

export async function getDossier(
  db: Database,
  projectId: string,
): Promise<DossierWithClaims | undefined> {
  const [dossier] = await db
    .select()
    .from(dossiers)
    .where(eq(dossiers.projectId, projectId))
    .limit(1)

  if (!dossier) return undefined

  const rows = await db
    .select()
    .from(claims)
    .where(eq(claims.dossierId, dossier.id))
    // Unverified first — spec section 11.3 floats them to the top, because
    // they are the only rows that block approval.
    .orderBy(
      sql`case ${claims.confidence} when 'unverified' then 0 when 'single_source' then 1 else 2 end`,
      asc(claims.createdAt),
    )

  const supports: Record<string, ClaimSupportRow[]> = {}
  if (rows.length > 0) {
    const supportRows = await db
      .select()
      .from(claimSupports)
      .where(
        inArray(
          claimSupports.claimId,
          rows.map((row) => row.id),
        ),
      )
      .orderBy(asc(claimSupports.rank))
    for (const support of supportRows) {
      ;(supports[support.claimId] ??= []).push(support)
    }
  }

  return { ...dossier, claims: rows, research: readResearch(dossier.research), supports }
}

/**
 * The stored research through its schema, so a dossier written before a field
 * existed reads with that field's default (an entity saved before people were
 * resolved has `people: []`). The column is raw jsonb; a value the schema
 * refuses is returned as stored rather than lost.
 */
function readResearch(stored: GroundedResearch | null): GroundedResearch | null {
  if (stored === null) return null
  const parsed = GroundedResearchSchema.safeParse(stored)
  return parsed.success ? parsed.data : stored
}

/** Several claims, by id. The board reads a chapter's cited articles at once. */
export async function getClaims(db: Database, ids: readonly string[]): Promise<ClaimRow[]> {
  if (ids.length === 0) return []
  return db
    .select()
    .from(claims)
    .where(inArray(claims.id, [...ids]))
}

/** One claim, by id. What a headline slot reads its article URL from. */
export async function getClaim(db: Database, claimId: string): Promise<ClaimRow | undefined> {
  const [row] = await db.select().from(claims).where(eq(claims.id, claimId)).limit(1)
  return row
}

export async function setClaimQuarantined(
  db: Database,
  claimId: string,
  quarantined: boolean,
): Promise<ClaimRow | undefined> {
  const [row] = await db
    .update(claims)
    .set({ quarantined, updatedAt: new Date() })
    .where(eq(claims.id, claimId))
    .returning()

  return row
}

/**
 * The human has checked a claim against its source and is standing behind it.
 *
 * Requires a source URL, because "verified" without one is just a stronger way
 * of saying unverified. The UI collects the URL when it is missing.
 */
export async function verifyClaim(
  db: Database,
  claimId: string,
  input: { sourceUrl: string; sourceType: ClaimSourceType; confidence: ClaimConfidence },
): Promise<ClaimRow | undefined> {
  const [row] = await db
    .update(claims)
    .set({
      sourceUrl: input.sourceUrl,
      sourceType: input.sourceType,
      confidence: input.confidence,
      updatedAt: new Date(),
    })
    .where(eq(claims.id, claimId))
    .returning()

  return row
}

/**
 * Point a claim at the exact article it came from (decision 280), leaving its
 * type and confidence as they are. The headline card sets it when the dossier
 * could only name the outlet's front page.
 */
export async function setClaimSourceUrl(
  db: Database,
  claimId: string,
  sourceUrl: string,
): Promise<ClaimRow | undefined> {
  const [row] = await db
    .update(claims)
    .set({ sourceUrl, updatedAt: new Date() })
    .where(eq(claims.id, claimId))
    .returning()

  return row
}

export async function updateClaimText(
  db: Database,
  claimId: string,
  text: string,
): Promise<ClaimRow | undefined> {
  const [row] = await db
    .update(claims)
    .set({ text, updatedAt: new Date() })
    .where(eq(claims.id, claimId))
    .returning()

  return row
}

/**
 * Claims that still block approval: unverified and not quarantined.
 *
 * Spec section 11.3: "Approve blocked while any `unverified` claim is neither
 * verified (user flips it to sourced after checking) nor quarantined."
 */
export async function blockingClaims(db: Database, projectId: string): Promise<ClaimRow[]> {
  const [dossier] = await db
    .select({ id: dossiers.id })
    .from(dossiers)
    .where(eq(dossiers.projectId, projectId))
    .limit(1)

  if (!dossier) return []

  return db
    .select()
    .from(claims)
    .where(
      and(
        eq(claims.dossierId, dossier.id),
        eq(claims.confidence, 'unverified'),
        eq(claims.quarantined, false),
      ),
    )
}

/**
 * The claims the script may be written from: everything not quarantined.
 *
 * Spec section 7.2 feeds the scripting steps "only non-quarantined claims".
 * Enforced here rather than in the prompt builder, so there is exactly one
 * place a quarantined claim could leak from and it is this query.
 */
export async function scriptableClaims(db: Database, projectId: string): Promise<ClaimRow[]> {
  const [dossier] = await db
    .select({ id: dossiers.id })
    .from(dossiers)
    .where(eq(dossiers.projectId, projectId))
    .limit(1)

  if (!dossier) return []

  return db
    .select()
    .from(claims)
    .where(and(eq(claims.dossierId, dossier.id), eq(claims.quarantined, false)))
    .orderBy(asc(claims.createdAt))
}

/**
 * The claims a Short's writer may use beside its chapters: those the latest
 * script's source chapters cite, plus every other claim of the project that
 * shares a source with one of them, so the writer can say who someone was or
 * what they were asked. Never the whole project's, which would let another
 * study or deal in, and never an unverified or quarantined one.
 *
 * Oldest first, then by id: a parked bridge run builds the request again, and
 * it has to come out the same.
 */
export async function shortWriterClaims(
  db: Database,
  projectId: string,
  chapterIndexes: readonly number[],
): Promise<ClaimRow[]> {
  if (chapterIndexes.length === 0) return []
  const [script] = await db
    .select({ id: scripts.id })
    .from(scripts)
    .where(eq(scripts.projectId, projectId))
    .orderBy(desc(scripts.version))
    .limit(1)
  if (!script) return []

  const usable = and(ne(claims.confidence, 'unverified'), eq(claims.quarantined, false))
  const cited = await db
    .select({ id: claims.id, sourceUrl: claims.sourceUrl })
    .from(chapters)
    .innerJoin(claimRefs, eq(claimRefs.chapterId, chapters.id))
    .innerJoin(claims, eq(claims.id, claimRefs.claimId))
    .where(
      and(eq(chapters.scriptId, script.id), inArray(chapters.index, [...chapterIndexes]), usable),
    )
  if (cited.length === 0) return []

  const ids = cited.map((claim) => claim.id)
  const sources = cited.flatMap((claim) => (claim.sourceUrl ? [claim.sourceUrl] : []))
  const rows = await db
    .select({ claim: claims })
    .from(claims)
    .innerJoin(dossiers, eq(dossiers.id, claims.dossierId))
    .where(
      and(
        eq(dossiers.projectId, projectId),
        usable,
        or(inArray(claims.id, ids), inArray(claims.sourceUrl, sources)),
      ),
    )
    .orderBy(asc(claims.createdAt), asc(claims.id))
  return rows.map((row) => row.claim)
}

/** Most quotes the self-check sees per claim, and the longest one it sees. */
const SELF_CHECK_QUOTES_PER_CLAIM = 2
const SELF_CHECK_QUOTE_LENGTH = 200

/**
 * The verified source quotes behind each claim, for the script's self-check:
 * found quotes only, in rank order, two at most, each cut to 200 characters.
 * A claim with none has no entry.
 */
export async function claimQuotes(
  db: Database,
  claimIds: readonly string[],
): Promise<Map<string, string[]>> {
  const byClaim = new Map<string, string[]>()
  if (claimIds.length === 0) return byClaim

  const rows = await db
    .select({ claimId: claimSupports.claimId, quote: claimSupports.quote })
    .from(claimSupports)
    .where(and(inArray(claimSupports.claimId, [...claimIds]), eq(claimSupports.found, true)))
    .orderBy(asc(claimSupports.claimId), asc(claimSupports.rank))

  for (const row of rows) {
    const quotes = byClaim.get(row.claimId) ?? []
    if (quotes.length >= SELF_CHECK_QUOTES_PER_CLAIM) continue
    quotes.push(row.quote.slice(0, SELF_CHECK_QUOTE_LENGTH))
    byClaim.set(row.claimId, quotes)
  }
  return byClaim
}

/**
 * Stamp the approval, and start the revision count again.
 *
 * Each approval bounds what the revisions before it spent, and changes asked
 * for after it are a new review (design decision 7), so the reviser's limit
 * counts from the last approval rather than over the project's whole life.
 */
export async function markDossierApproved(db: Database, projectId: string): Promise<void> {
  await db
    .update(dossiers)
    .set({ approvedAt: new Date(), revisions: 0, updatedAt: new Date() })
    .where(eq(dossiers.projectId, projectId))
}

/** Counts for the gate card: "18 claims · 3 unsourced · 2 quarantined". */
export interface ClaimCounts {
  total: number
  unverified: number
  quarantined: number
  blocking: number
}

export function countClaims(rows: readonly ClaimRow[]): ClaimCounts {
  return {
    total: rows.length,
    unverified: rows.filter((c) => c.confidence === 'unverified').length,
    quarantined: rows.filter((c) => c.quarantined).length,
    blocking: rows.filter((c) => c.confidence === 'unverified' && !c.quarantined).length,
  }
}

/** Increment and return the revision count — the reviser's round number. */
export async function bumpDossierRevisions(db: Database, projectId: string): Promise<number> {
  const [row] = await db
    .update(dossiers)
    .set({ revisions: sql`${dossiers.revisions} + 1`, updatedAt: new Date() })
    .where(eq(dossiers.projectId, projectId))
    .returning({ revisions: dossiers.revisions })

  return row?.revisions ?? 1
}
