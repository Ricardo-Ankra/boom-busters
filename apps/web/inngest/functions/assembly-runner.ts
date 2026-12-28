import {
  getAsset,
  getProject,
  channelForProject,
  chapterMarkingForProject,
  getSocialPosts,
  insertTimeline,
  latestScriptParagraphSources,
  latestTimeline,
  listCastMembers,
  listMusicBeds,
  listShotSlots,
  listVoiceTakes,
  logoById,
  setProjectStage,
  setTimelineKey,
} from '@boom-busters/db'
import type { AssetRow } from '@boom-busters/db'
import { mockProvidersEnabled } from '@boom-busters/providers'
import { referencePhotos } from '@boom-busters/schemas'
import {
  drawsNumberedCard,
  newId,
  parseEventData,
  resolveBrandKit,
  serialiseError,
  ShotBriefSchema,
  timelineDurationMs,
  TranscribeResultSchema,
  ValidationError,
} from '@boom-busters/schemas'
import type { ArticleMetadata, SocialPostRecord, WordTiming } from '@boom-busters/schemas'
import { SOCIAL_FRAMES } from '@boom-busters/compositions/social'
import {
  assemblyCaptionStyle,
  compileTimelineWithReport,
  PARAGRAPH_GAP_MS,
} from '@boom-busters/timeline'
import { NonRetriableError } from 'inngest'
import { articleForClaim } from '@/lib/article-source'
import { db } from '@/lib/db'
import { brokerCallbackUrl, submitMediaJob } from '@/lib/broker'
import { ingestSlotStock, needsStockIngest } from '@/lib/stock-ingest'
import { storageConfigured, putObject } from '@/lib/storage'
import { inngest } from '../client'
import { events } from '../events'
import { closeReviewGate, markStageFailed, openReviewGate, type GateContext } from '../lib/gates'
import {
  assembleCaptions,
  chapterCardPictures,
  evenlySpacedWords,
  narrationPlan,
  pickMusicBed,
  readingHoldSummary,
  slotPlan,
  timelineKey,
} from '../lib/assembly'
import {
  assemblyOtherSteps,
  batchParagraphs,
  perSlotStepsFit,
  stepSlots,
  TRANSCRIBE_BATCH,
  transcribePerParagraphFits,
} from '../lib/slot-steps'
import { codeLogoLibraryFor } from '../lib/logo-library'
import { RESOLUTION_STEP_SLOTS } from '../lib/shot-list'
import { cardCodesFor } from '@/lib/card-exemplars'
import { recordCardNotes } from '@/lib/notices'

/**
 * assembly-runner (build spec section 7.5).
 *
 * `gate/visuals.approved` → alignment (stored ElevenLabs timings when a
 * take has them — free; media-utils Whisper otherwise; evenly-spaced mock
 * timings in mock-provider mode) → snap to script → compile → validate →
 * timeline stored by key → Gate 5a.
 *
 * Gate 5a ALWAYS parks: whether the cut works is a judgment made in the
 * preview player, and the render button (M6.8) is the real spend decision.
 * Approving the preview triggers the render-runner; this function's wait
 * closes the gate so the pipeline's bookkeeping matches.
 */

const FUNCTION_ID = 'assembly-runner'

/** How long one chapter's whisper transcription may take, generously. */
const TRANSCRIBE_TIMEOUT = '30m'

export const assemblyRunner = inngest.createFunction(
  {
    id: FUNCTION_ID,
    name: 'Assembly',
    retries: 4,
    // One live run per project: a duplicate trigger cancels the run it
    // duplicates rather than stacking beside it (decision 233, amended).
    singleton: { key: 'event.data.projectId', mode: 'cancel' },
    cancelOn: [
      {
        event: 'project/cancelled',
        if: 'async.data.projectId == event.data.projectId',
      },
    ],
    onFailure: async ({ event }) => {
      const projectId = event.data.event.data['projectId']
      if (typeof projectId !== 'string') return
      await markStageFailed(
        { inngestRunId: '', functionId: FUNCTION_ID, projectId },
        serialiseError(event.data.error),
      )
    },
    triggers: [events.visualsApproved],
  },
  async ({ event, step, runId }) => {
    const { projectId } = parseEventData('gate/visuals.approved', event.data)
    const ctx: GateContext = { inngestRunId: runId, functionId: FUNCTION_ID, projectId }

    // -----------------------------------------------------------------------
    // Load everything the compiler needs
    // -----------------------------------------------------------------------

    const setup = await step.run('load-assembly', async () => {
      const project = await getProject(db, projectId)
      if (!project) throw new NonRetriableError(`Project ${projectId} no longer exists`)

      await setProjectStage(db, projectId, { stage: 'assembly', stageStatus: 'running' })

      const sources = await latestScriptParagraphSources(db, projectId)
      const takes = await listVoiceTakes(db, projectId)
      const plan = narrationPlan({ chapters: sources.chapters, takes })

      const slots = await listShotSlots(db, projectId)
      const assetIds = [
        ...new Set(slots.map((slot) => slot.chosenAssetId).filter((id): id is string => !!id)),
      ]
      const assets: [string, AssetRow][] = []
      for (const id of assetIds) {
        const asset = await getAsset(db, id)
        if (asset) assets.push([id, asset])
      }

      const { settings, name, handle, format } = await channelForProject(db, projectId)
      const beds = await listMusicBeds(db)
      const brand = resolveBrandKit(settings, { name, handle })

      return {
        plan,
        slots,
        assets,
        brand,
        // How a later chapter's start is marked, read live like the Shorts flag
        // (ruling 18, decision 459), and the title `title` marking shows
        // (decision 457). A rename after this step does not reach the running film.
        chapterMarking: await chapterMarkingForProject(db, projectId),
        filmTitle: project.title,
        // The format's pause between paragraphs, read inside this step.
        paragraphPauseMs: format.paragraphPauseMs,
        // The channel's default bed, read inside this step like the rest.
        music: pickMusicBed(beds, settings.music.defaultBedId),
      }
    })

    if (setup.plan.missing.length > 0) {
      const first = setup.plan.missing[0]!
      await step.run('missing-narration', () =>
        markStageFailed(ctx, {
          message:
            `${setup.plan.missing.length} paragraph(s) have no usable take — first: ` +
            `"${first.chapterTitle}" paragraph ${first.paragraphIndex + 1}. Re-run the voice ` +
            'stage before assembling.',
        }),
      )
      return { projectId, outcome: 'failed' as const }
    }

    // -----------------------------------------------------------------------
    // Stock ingestion: chosen candidates become our bytes, never hotlinks
    // -----------------------------------------------------------------------

    const mocked = mockProvidersEnabled()

    // Provider download URLs expire (Pixabay's within a day), so the
    // timeline may only ever reference bytes in R2 (spec section 8.2). One
    // step per slot: each download is retried and checkpointed on its own,
    // and a failure skips that slot instead of hotlinking a dying URL.
    const untimedParagraphs = setup.plan.paragraphs.filter(
      (paragraph) => !(paragraph.timings && paragraph.timings.length > 0),
    )
    const stockSlots = setup.slots.filter(needsStockIngest)
    const stockPerSlot = perSlotStepsFit(
      stockSlots.length,
      assemblyOtherSteps({ untimedParagraphs: untimedParagraphs.length }),
    )
    const stockSteps = stockPerSlot
      ? stockSlots.length
      : Math.ceil(stockSlots.length / RESOLUTION_STEP_SLOTS)
    const ingested: Record<string, { r2Key: string; assetId?: string; previewR2Key?: string }> = {}
    const unusable: Record<string, string> = {}
    if (!mocked && storageConfigured()) {
      // A step a slot while that fits under the step limit with this run's other
      // steps, eight a step otherwise (`stepSlots`, `perSlotStepsFit`). Every
      // input is the memoised load's: the stock slots and the untimed paragraphs.
      const settled = await stepSlots(
        (id, fn) => step.run(id, fn) as never,
        stockSlots,
        'ingest-stock',
        {
          perSlot: stockPerSlot,
          run: (slot) => ingestSlotStock(slot),
        },
      )
      for (const { slot, outcome } of settled) {
        if (outcome.ok) {
          ingested[slot.id] = {
            r2Key: outcome.r2Key,
            ...(outcome.assetId !== undefined ? { assetId: outcome.assetId } : {}),
            ...(outcome.previewR2Key !== undefined ? { previewR2Key: outcome.previewR2Key } : {}),
          }
        } else unusable[slot.id] = outcome.reason
      }
    }

    // The board rows were loaded before ingestion wrote keys back; patch
    // the in-memory copies so the compiler sees what the DB now holds.
    const slotsWithBytes = setup.slots.map((slot) => {
      const hit = ingested[slot.id]
      if (!hit) return slot
      return {
        ...slot,
        chosenAssetId: hit.assetId ?? slot.chosenAssetId,
        candidates: slot.candidates.map((candidate) =>
          candidate['chosen'] === true
            ? {
                ...candidate,
                r2Key: hit.r2Key,
                ...(hit.assetId !== undefined ? { assetId: hit.assetId } : {}),
                ...(hit.previewR2Key !== undefined ? { previewR2Key: hit.previewR2Key } : {}),
              }
            : candidate,
        ),
      }
    })

    // -----------------------------------------------------------------------
    // Alignment: stored timings are free; whisper covers the rest
    // -----------------------------------------------------------------------
    const aligned: ((typeof setup.plan.paragraphs)[number] & { words: WordTiming[] })[] = []
    const toWords = (words: { text: string; startMs: number; endMs: number }[]): WordTiming[] =>
      words.map((word) => ({ text: word.text, startMs: word.startMs, endMs: word.endMs }))

    // Past the step limit, whisper takes `TRANSCRIBE_BATCH` takes a job, two
    // steps a batch, and the words are matched back by each take's key.
    const batchedWords = new Map<string, WordTiming[]>()
    if (
      !mocked &&
      untimedParagraphs.length > 0 &&
      !transcribePerParagraphFits(untimedParagraphs.length, stockSteps)
    ) {
      for (const [n, batch] of batchParagraphs(untimedParagraphs, TRANSCRIBE_BATCH).entries()) {
        const jobId = await step.run(`transcribe-batch-${n}`, async () => {
          const id = newId<'run'>()
          await submitMediaJob({
            kind: 'transcribe',
            jobId: id,
            projectId,
            callbackUrl: brokerCallbackUrl(),
            audioS3Keys: batch.map((paragraph) => paragraph.r2Key),
          })
          return id
        })

        const completion = await step.waitForEvent(`transcribe-batch-wait-${n}`, {
          event: 'media/job.completed',
          timeout: TRANSCRIBE_TIMEOUT,
          if: `async.data.jobId == "${jobId}"`,
        })

        let failure: string | null = null
        if (!completion || completion.data.ok !== true) {
          failure =
            `Whisper transcription ${completion ? 'failed' : 'timed out'} for batch ${n + 1}` +
            (completion?.data.error ? `: ${completion.data.error}` : '.')
        } else {
          const parsedResult = TranscribeResultSchema.parse(completion.data.result)
          if ('words' in parsedResult) {
            failure = `Whisper transcription for batch ${n + 1} answered one transcript for a batch of takes (contract error).`
          } else {
            for (const paragraph of batch) {
              const hit = parsedResult.results.find((r) => r.audioS3Key === paragraph.r2Key)
              if (!hit) {
                failure =
                  `Whisper transcription for batch ${n + 1} returned no result for ` +
                  `"${paragraph.chapterTitle}" paragraph ${paragraph.paragraphIndex + 1}.`
                break
              }
              batchedWords.set(paragraph.r2Key, toWords(hit.words))
            }
          }
        }

        if (failure !== null) {
          const message = failure
          await step.run(`transcribe-batch-failed-${n}`, () => markStageFailed(ctx, { message }))
          return { projectId, outcome: 'failed' as const }
        }
      }
    }

    for (const paragraph of setup.plan.paragraphs) {
      if (paragraph.timings && paragraph.timings.length > 0) {
        aligned.push({ ...paragraph, words: paragraph.timings })
        continue
      }

      if (mocked) {
        // Mock-provider mode: deterministic evenly-spaced words, so CI
        // exercises the same snap/offset path live audio does.
        const words = await step.run(
          `mock-align-${paragraph.chapterId}-${paragraph.paragraphIndex}`,
          () => evenlySpacedWords(paragraph.text, paragraph.durationMs),
        )
        aligned.push({ ...paragraph, words })
        continue
      }

      const batched = batchedWords.get(paragraph.r2Key)
      if (batched) {
        aligned.push({ ...paragraph, words: batched })
        continue
      }

      // Live: one whisper job per take, matched back by jobId.
      const jobId = await step.run(
        `transcribe-submit-${paragraph.chapterId}-${paragraph.paragraphIndex}`,
        async () => {
          const id = newId<'run'>()
          await submitMediaJob({
            kind: 'transcribe',
            jobId: id,
            projectId,
            callbackUrl: brokerCallbackUrl(),
            audioS3Key: paragraph.r2Key,
          })
          return id
        },
      )

      const completion = await step.waitForEvent(
        `transcribe-wait-${paragraph.chapterId}-${paragraph.paragraphIndex}`,
        {
          event: 'media/job.completed',
          timeout: TRANSCRIBE_TIMEOUT,
          if: `async.data.jobId == "${jobId}"`,
        },
      )

      if (!completion || completion.data.ok !== true) {
        await step.run(`transcribe-failed-${paragraph.chapterId}-${paragraph.paragraphIndex}`, () =>
          markStageFailed(ctx, {
            message:
              `Whisper transcription ${completion ? 'failed' : 'timed out'} for ` +
              `"${paragraph.chapterTitle}" paragraph ${paragraph.paragraphIndex + 1}` +
              (completion?.data.error ? `: ${completion.data.error}` : '.'),
          }),
        )
        return { projectId, outcome: 'failed' as const }
      }

      const parsedResult = TranscribeResultSchema.parse(completion.data.result)
      const words = toWords(
        'words' in parsedResult ? parsedResult.words : (parsedResult.results[0]?.words ?? []),
      )
      aligned.push({ ...paragraph, words })
    }

    // -----------------------------------------------------------------------
    // Snap, compile, validate, store
    // -----------------------------------------------------------------------

    const compiled = await step.run('compile-timeline', async () => {
      const captions = assembleCaptions(aligned)

      // The cited articles, read once and embedded whole (decision 257). By
      // now every one of these is a stored record; `articleForClaim` reads it
      // rather than the page.
      const articles = new Map<string, ArticleMetadata>()
      for (const row of slotsWithBytes) {
        if (row.type !== 'headline') continue
        const brief = ShotBriefSchema.safeParse(row.brief)
        if (!brief.success || brief.data.type !== 'headline') continue
        const article = await articleForClaim(brief.data.sourceClaimId)
        if (article) articles.set(brief.data.sourceClaimId, article)
      }

      // The marks every graphic draws, read once by asset id (decision 268).
      const logos = new Map<string, { r2Key: string; width: number; height: number }>()
      for (const row of slotsWithBytes) {
        const brief = ShotBriefSchema.safeParse(row.brief)
        if (!brief.success || brief.data.type !== 'graphic') continue
        for (const element of brief.data.scene?.elements ?? []) {
          if (element.kind !== 'logo' || !element.assetId || logos.has(element.assetId)) continue
          const asset = await logoById(db, element.assetId)
          if (asset?.width && asset.height) {
            logos.set(asset.id, { r2Key: asset.r2Key, width: asset.width, height: asset.height })
          }
        }
      }
      // Every mark in the library by title, for the designs written as code
      // (decision 295): the code reads `props.logos[title]`, and nothing in
      // it says which titles, so the whole library rides along. The first
      // mark stored under a title wins, in `listLogos` order.
      const logoLibrary = await codeLogoLibraryFor(projectId)
      const { channelId } = await channelForProject(db, projectId)

      // Everything a social slot needs (decision 284): the posts it quotes by
      // address, the owner's uploaded avatar/media by asset id, and the cast
      // photo standing in for an avatar nobody uploaded, by lower-case handle.
      const socialPostUrls = new Set<string>()
      const socialAssetIds = new Set<string>()
      for (const row of slotsWithBytes) {
        const brief = ShotBriefSchema.safeParse(row.brief)
        if (!brief.success || brief.data.type !== 'social') continue
        socialPostUrls.add(brief.data.postUrl)
        if (brief.data.avatarAssetId) socialAssetIds.add(brief.data.avatarAssetId)
        if (brief.data.mediaAssetId) socialAssetIds.add(brief.data.mediaAssetId)
      }

      const socialPosts = new Map<string, SocialPostRecord>()
      if (socialPostUrls.size > 0) {
        for (const post of await getSocialPosts(db, [...socialPostUrls])) {
          socialPosts.set(post.url, post)
        }
      }

      const socialImages = new Map<string, { r2Key: string }>()
      for (const assetId of socialAssetIds) {
        const asset = await getAsset(db, assetId)
        if (asset) socialImages.set(assetId, { r2Key: asset.r2Key })
      }

      const castAvatars = new Map<string, { r2Key: string }>()
      if (socialPostUrls.size > 0) {
        for (const member of await listCastMembers(db, projectId)) {
          if (!member.xHandle) continue
          const photo = referencePhotos(member, 1)[0]
          if (photo) castAvatars.set(member.xHandle, { r2Key: photo.r2Key })
        }
      }

      const plan = slotPlan({
        slots: slotsWithBytes,
        assetsById: new Map(setup.assets),
        unusable,
        articles,
        logos,
        logoLibrary,
        social: {
          posts: socialPosts,
          images: socialImages,
          castAvatars,
          brand: setup.brand,
          // Both frames the card is drawn in: the master and the Short.
          frames: SOCIAL_FRAMES,
        },
      })

      // Burned-in captions start off on the long form (decision 326); a
      // re-assembly keeps whatever the owner last chose on the preview.
      const style = assemblyCaptionStyle((await latestTimeline(db, projectId))?.json)

      try {
        // Read inside this step: a run parked before the deploy replays old
        // step results, so nothing here may come from outside it.
        const cards = await cardCodesFor(db, channelId, {
          marking: setup.chapterMarking ?? 'cards',
          numberedCards: drawsNumberedCard(setup.brand.look.chapterCardVariant),
        })
        const { timeline, readingHold } = compileTimelineWithReport({
          brand: setup.brand,
          paragraphs: setup.plan.paragraphs,
          slots: plan.slots,
          music: setup.music,
          captions: { words: captions.words, style },
          // A run parked at load-assembly before decision 457 replays a setup
          // without these; the channel default keeps its cards.
          chapterMarking: setup.chapterMarking ?? 'cards',
          filmTitle: setup.filmTitle ?? '',
          // A setup replayed from before the format's pause has none: 700.
          paragraphPauseMs: setup.paragraphPauseMs ?? PARAGRAPH_GAP_MS,
          cardCode: {
            ...(cards.chapter ? { chapter: cards.chapter } : {}),
            ...(cards.title ? { title: cards.title } : {}),
          },
          chapterPictures: chapterCardPictures({
            slots: slotsWithBytes,
            assetsById: new Map(setup.assets),
            unusable,
          }),
          // The film ends on the channel's follow card (decision 482).
          ...(setup.brand.identity?.name
            ? { closingCard: { channelName: setup.brand.identity.name } }
            : {}),
        })
        return {
          ok: true as const,
          timeline,
          gaps: captions.gaps.length,
          skipped: plan.skipped,
          readingHold,
          cardNotes: cards.notes,
          slots: plan.slots.length,
        }
      } catch (error) {
        if (error instanceof ValidationError) {
          return { ok: false as const, message: error.message }
        }
        throw error
      }
    })

    if (!compiled.ok) {
      await step.run('compile-failed', () =>
        markStageFailed(ctx, {
          message: `The timeline would not compile: ${compiled.message}`,
        }),
      )
      return { projectId, outcome: 'failed' as const }
    }

    const stored = await step.run('store-timeline', async () => {
      const row = await insertTimeline(db, {
        projectId,
        json: compiled.timeline,
        // The key is versioned; write the row first to learn the version
        // would be circular, so compute it the same way insertTimeline does
        // — from the row we get back.
        s3Key: '',
      })
      const key = timelineKey(projectId, row.version)
      if (storageConfigured()) {
        await putObject(key, Buffer.from(JSON.stringify(compiled.timeline)), 'application/json')
      }
      await setTimelineKey(db, row.id, key)
      // Said on the project, not only in the gate's one-line summary, and
      // retired by the next assembly that skips nothing (decision 577).
      await recordCardNotes(projectId, compiled.cardNotes ?? [])
      return { version: row.version, key }
    })

    // -----------------------------------------------------------------------
    // Gate 5a — always parks; the preview player is the judgment seat
    // -----------------------------------------------------------------------

    // No automatic draft here (it existed briefly, decision 158, and was
    // withdrawn by decision 162): the live player carries moderation now,
    // and the draft is an explicit button on the preview screen.

    const runtimeSec = Math.round(timelineDurationMs(compiled.timeline) / 1000)
    await step.run('open-gate', () =>
      openReviewGate(ctx, {
        stage: 'preview',
        projectStage: 'assembly',
        summary:
          `Preview ready · v${stored.version} · ${Math.floor(runtimeSec / 60)}m${String(
            runtimeSec % 60,
          ).padStart(2, '0')}s · ${compiled.slots} slots` +
          (compiled.skipped.length > 0 ? ` · ${compiled.skipped.length} skipped` : '') +
          readingHoldSummary(compiled.readingHold, compiled.cardNotes) +
          (compiled.gaps > 0 ? ` · ${compiled.gaps} caption QC gap(s)` : ''),
      }),
    )

    const approval = await step.waitForEvent('await-preview-gate', {
      event: 'gate/preview.approved',
      timeout: '30d',
      if: 'async.data.projectId == event.data.projectId',
    })

    if (!approval) {
      await step.run('gate-timed-out', () =>
        markStageFailed(ctx, { message: 'The preview gate went 30 days without a decision.' }),
      )
      return { projectId, outcome: 'gate-timeout' as const }
    }

    await step.run('close-gate', () =>
      closeReviewGate(ctx, { stage: 'preview', nextStage: 'assembly' }),
    )

    return {
      projectId,
      outcome: 'approved' as const,
      timelineVersion: stored.version,
      runtimeSec,
    }
  },
)
