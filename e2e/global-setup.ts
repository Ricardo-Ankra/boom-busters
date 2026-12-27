import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { e2eDatabaseUrl } from './database'

/**
 * Where locally rendered masters live for the suite. The web server is
 * started with RENDER_LOCAL_DIR pointing at the same directory
 * (playwright.config.ts), so the file route can serve what is seeded here.
 */
export const RENDER_ARTIFACTS_DIR = path.join(import.meta.dirname, '.artifacts')
export const RENDER_LOCAL_DIR = path.join(RENDER_ARTIFACTS_DIR, 'renders')

/**
 * The spec section 13 render: a real `renderMedia` of the 20-second fixture
 * on this machine instead of Lambda. It is the slowest thing the suite does
 * (a webpack bundle plus 600 frames of headless Chrome), so the mp4 is
 * cached across runs - delete e2e/.artifacts to force a fresh render.
 */
function renderFixtureMaster(): string {
  const cached = path.join(RENDER_ARTIFACTS_DIR, 'fixture-master.mp4')
  if (existsSync(cached)) return cached

  mkdirSync(RENDER_ARTIFACTS_DIR, { recursive: true })
  console.warn('[e2e setup] rendering the 20-second fixture master locally (renderMedia)...')
  const result = spawnSync(
    'pnpm',
    [
      '--filter',
      '@boom-busters/compositions',
      'exec',
      'tsx',
      'scripts/render-timeline.ts',
      '--fixture',
      // shell mode joins arguments without quoting, and this repo's own
      // path contains spaces ("Boom & Busters") - quote it ourselves.
      `"${cached}"`,
    ],
    // shell: pnpm is pnpm.cmd on Windows. Arguments are all literals.
    { cwd: path.join(import.meta.dirname, '..'), shell: true, stdio: 'inherit', timeout: 600_000 },
  )
  if (result.status !== 0 || !existsSync(cached)) {
    throw new Error(`the fixture render failed (exit ${result.status})`)
  }
  return cached
}

/** Named here and asserted on in `project-lifecycle.spec.ts`. */
export const QUEUED_PROJECT_TITLE = 'Just created, nothing mirrored yet (E2E)'
export const STOPPED_PROJECT_TITLE = 'Stopped, needs a way back (E2E)'
export const STALE_PROJECT_TITLE = 'Script written from an older dossier (E2E)'
export const BEYOND_RUNNERS_TITLE = 'Past the last runner we have built (E2E)'
export const NO_DOSSIER_TITLE = 'Script stage, no dossier to write from (E2E)'
export const DENSE_WARNINGS_TITLE = 'A chapter with every warning kind (E2E)'
/** A script self-checked and parked at its gate, for Script Studio's Recheck and fix. */
export const RECHECK_TITLE = 'Script waiting at its gate for a recheck (E2E)'
export const NARRATED_PROJECT_TITLE = 'Narration ready for review (E2E)'
export const FLAGGED_TAKE_TITLE = 'Narration with a flagged take (E2E)'
export const VISUAL_BOARD_TITLE = 'Visual board ready for review (E2E)'
/** The stretch re-plan board: a short headline sharing a sentence with its neighbour. */
export const STRETCH_BOARD_TITLE = 'Stretch re-plan board (E2E)'
/** The article the seeded headline card cites, and cannot read (decision 257). */
export const HEADLINE_ARTICLE_URL = 'https://financialrecord.example/2023/03/14/auditors'
export const VISUAL_PLAN_TITLE = 'Shot plan awaiting fetch (E2E)'
/** The plan board's graphic written as code (decision 295), and its title. */
export const CODED_GRAPHIC_TITLE = 'Four billion, counted (E2E)'
/**
 * Plain JS, which is its own compiled form, using only what the sandbox
 * hands it. Seeded straight into the brief: e2e has no Inngest, so the mock
 * designer never runs here.
 */
const CODED_GRAPHIC_SOURCE = [
  'function Graphic(props) {',
  '  const frame = Remotion.useCurrentFrame()',
  '  const { fps } = Remotion.useVideoConfig()',
  '  const rise = Remotion.spring({ frame, fps })',
  '  return React.createElement(',
  '    Remotion.AbsoluteFill,',
  "    { style: { alignItems: 'center', justifyContent: 'center' } },",
  '    React.createElement(',
  "      'div',",
  '      {',
  '        style: {',
  '          opacity: rise,',
  '          color: props.brand.colors.textPrimary,',
  '          fontFamily: props.brand.fonts.heading,',
  '          fontSize: 140,',
  '        },',
  '      },',
  "      'Four billion, raised',",
  '    ),',
  '  )',
  '}',
].join('\n')
export const PREVIEW_PROJECT_TITLE = 'Preview compiled, master rendered (E2E)'
export const PUBLISH_PROJECT_TITLE = 'Shorts cut, ready to publish (E2E)'
/** Ids of the seeded points end in 1, 2, 3 (a ULID has no I, L, O or U). */
export const PLAYBOOK_POINT_ID_PREFIX = '01E2EPNT00000000000000000'
/** Parked at the Shorts stage's talking points checkpoint (playbook Shorts design 3.3). */
export const PLAYBOOK_SHORTS_TITLE = 'Talking points waiting (E2E)'
/** A freshly compiled film: a timeline, no draft and no master (decision 295's server-render guard). */
export const FRESH_PREVIEW_TITLE = 'Preview compiled, nothing rendered (E2E)'

/**
 * Twenty-two warnings across the reviewer's kinds and one advisory kind
 * (18 blocking, 4 advisory), which is what the self-check really produces.
 *
 * Production's densest chapter carries 22; the kinds run `missing-alleged` 31,
 * `unsourced-claim` 18, `unsupported-attribution` 4. Fixtures with two clean
 * chapters never exercise the gutter at the density where it has to work.
 */
type WarningKind = 'unsourced-claim' | 'missing-alleged' | 'unsupported-attribution' | 'style'

function denseWarnings(): { kind: WarningKind; sentence: string; message: string }[] {
  const sentences = Array.from(
    { length: 22 },
    (_, index) => `Sentence ${index + 1} of the chapter, which the self-check took issue with.`,
  )

  return sentences.map((sentence, index) => {
    const kind: WarningKind =
      index % 5 === 4
        ? 'unsupported-attribution'
        : index % 5 === 3
          ? 'style'
          : index % 2 === 0
            ? 'missing-alleged'
            : 'unsourced-claim'
    return {
      kind,
      sentence,
      message:
        kind === 'missing-alleged'
          ? 'States as fact something no court has adjudicated.'
          : kind === 'unsourced-claim'
            ? 'No claim in the dossier supports this sentence.'
            : kind === 'style'
              ? 'The phrasing drifts from the channel house style.'
              : 'Attributes a statement to someone without a source for it.',
    }
  })
}

/**
 * Put the database into a known state before the suite runs.
 *
 * Without this the E2E suite inherits whatever the Inngest integration tests
 * left behind — a fixture project that is `done`, a ledger full of demo rows,
 * a run mirror with old events. Assertions written against "the fixture
 * project awaits review" would then pass or fail depending on test order,
 * which is the worst kind of flake.
 */
export default async function globalSetup(): Promise<void> {
  const url = e2eDatabaseUrl()

  const {
    createDb,
    createProjectFromCase,
    createScriptVersion,
    ensureRun,
    recordRunEvent,
    claimTake,
    flagTake,
    mockVoiceTakeKey,
    saveChapter,
    saveDossier,
    seed,
    storeTakeAudio,
    setChapterWarnings,
    setScriptStatus,
    setProjectStage,
    setRunStatus,
    truncateRunMirror,
    backdateProject,
    insertMusicBed,
    listMusicBeds,
    insertLogo,
    listLogos,
    removeLogo,
    FIXTURE_CASE_ID,
    FIXTURE_PROJECT_ID,
    articleSources,
    socialPosts,
    publishRecords,
    renders,
    timelines,
    deleteCasesExcept,
    deleteProjectsExcept,
    getChannelSettings,
    createChannel,
    ensureFirstChannel,
    recordChannelYoutubeVerify,
    saveChannelYoutubeConnection,
    updateChannelSettings,
    updateWorkspace,
  } = await import('@boom-busters/db')
  const { truncateLedger } = await import('@boom-busters/cost')
  const { DEFAULT_SETTINGS, EMPTY_BIBLE, FIRST_CHANNEL_ID, takeIdempotencyKey } =
    await import('@boom-busters/schemas')

  const connection = createDb(url, { max: 2 })
  try {
    await seed(connection.db)
    // Every console address now lives under /c/<slug>; the first channel
    // (boom-busters) must exist before the first request names it.
    await ensureFirstChannel(connection.db)
    // The first channel is connected to a mock YouTube account, so the
    // console reads as set up. MOCK_PROVIDERS keeps YouTube itself unreachable.
    const encryptionKey = process.env['SECRETS_ENCRYPTION_KEY']
    if (!encryptionKey) throw new Error('SECRETS_ENCRYPTION_KEY is not set for the E2E suite.')
    await saveChannelYoutubeConnection(connection.db, FIRST_CHANNEL_ID, {
      refreshToken: 'mock-refresh',
      encryptionKey,
      youtubeChannelId: 'UC-mock-first',
      youtubeChannelTitle: 'Boom & Busters (mock)',
    })
    await recordChannelYoutubeVerify(connection.db, FIRST_CHANNEL_ID, 'ok', 'UC-mock-first')
    // The second fixture channel: no connection, no cases, no logos, a blank
    // bible. channels.spec.ts fills its Channel tab (the bible stays
    // incomplete: the Bible tab sets the rest) and also creates and archives a
    // third, and bible.spec.ts drafts the second's bible, so both are dropped
    // and re-created every run.
    // Their dependants (the cases the spec adds) go first: the channel foreign
    // keys restrict. So do the bible versions: a project holds its version, and
    // the channel and its versions point at each other, so the pointer is
    // cleared before the versions go.
    for (const slug of ['e2e-second', 'third-channel']) {
      await connection.sql`delete from projects where channel_id in (select id from channels where slug = ${slug})`
      await connection.sql`delete from cases where channel_id in (select id from channels where slug = ${slug})`
      // vidiq_credits.channel_id restricts, so the ledger rows go before the channel.
      await connection.sql`delete from vidiq_credits where channel_id in (select id from channels where slug = ${slug})`
      await connection.sql`delete from bible_drafts where channel_id in (select id from channels where slug = ${slug})`
      await connection.sql`update channels set current_bible_id = null where slug = ${slug}`
      await connection.sql`delete from channel_bibles where channel_id in (select id from channels where slug = ${slug})`
      await connection.sql`delete from youtube_connections where channel_id in (select id from channels where slug = ${slug})`
      // The motion tables restrict too (spec 2026-11-04): a copied exemplar, a derivation or a verdict holds the channel.
      await connection.sql`delete from channel_exemplars where channel_id in (select id from channels where slug = ${slug})`
      await connection.sql`delete from motion_derivations where channel_id in (select id from channels where slug = ${slug})`
      await connection.sql`delete from motion_verdicts where channel_id in (select id from channels where slug = ${slug})`
      await connection.sql`delete from motion_references where channel_id in (select id from channels where slug = ${slug})`
      await connection.sql`delete from channels where slug = ${slug}`
    }
    await createChannel(connection.db, {
      name: 'Second Channel',
      handle: null,
      slug: 'e2e-second',
      settings: DEFAULT_SETTINGS,
      bible: EMPTY_BIBLE,
    })
    // Rows the previous run's tests created, before re-seeding leaves them
    // beside the fixture and every exact assertion starts matching twice.
    await deleteCasesExcept(connection.db, [FIXTURE_CASE_ID])
    // Including the projects seeded below, which hang off the fixture case and
    // so survive the line above. Two per run, accumulating silently, until a
    // title that should appear once appears four times.
    await deleteProjectsExcept(connection.db, [FIXTURE_PROJECT_ID])
    await truncateRunMirror(connection.db)
    await truncateLedger(connection.db)
    // Render bookkeeping leaks the same way the run mirror does: the
    // render-runner unit tests leave rows on the FIXTURE project (an
    // in-flight one puts the section 8.1 render caveat on the demo
    // fixture's Stop confirm), and `seed` does not clear them.
    await connection.db.delete(renders)
    await connection.db.delete(timelines)
    // Article records leak the same way, and worse: a record this suite types
    // into becomes `manual`, which the next run's seed is then forbidden to
    // overwrite (decision 257). Truncating is what makes the seed the truth.
    await connection.db.delete(articleSources)
    // A post record leaks the same way and for the same reason (decision
    // 284): a field this suite types by hand becomes `manual`, which the
    // seed below is then forbidden to overwrite, and the next run's post
    // card would start already fixed.
    await connection.db.delete(socialPosts)
    // publish_records is polymorphic — no FK, so nothing cascades it away.
    // The publish-runner unit tests stamp uploadStartedAt rows that would
    // otherwise count against this suite's daily-budget line.
    await connection.db.delete(publishRecords)
    // A project parked at a gate, as the runner would leave it: the project
    // row *and* a mirrored run waiting on it. Setting only the project row
    // would produce the stranded state the project screen deliberately
    // refuses to offer gate buttons for.
    await setProjectStage(connection.db, FIXTURE_PROJECT_ID, {
      stage: 'dossier',
      stageStatus: 'awaiting_review',
      inngestRunId: null,
    })
    const runId = await ensureRun(connection.db, {
      inngestRunId: '01E2ESETUP0000000000000001',
      functionName: 'demo-runner',
      projectId: FIXTURE_PROJECT_ID,
      stage: 'dossier',
    })
    await recordRunEvent(connection.db, {
      runId,
      kind: 'gate.opened',
      message: 'Demo dossier ready · 0 claims · nothing was actually researched',
      data: { gate: 'dossier' },
    })
    await setRunStatus(connection.db, runId, 'awaiting_gate')

    /**
     * A second project in the state every real project actually starts in:
     * `dossier`/`queued` with no run mirrored yet, because Inngest has been
     * handed `project/created` and has not picked it up in this millisecond.
     *
     * It exists because its absence let a serious bug ship. Every project test
     * drove the fixture above — parked at a gate, with a live run — so no test
     * ever loaded the first screen a human sees after making a project, and
     * nothing noticed that the screen offered them the M2 demo pipeline as its
     * only button.
     */
    await createProjectFromCase(connection.db, {
      caseId: FIXTURE_CASE_ID,
      title: QUEUED_PROJECT_TITLE,
    })

    /**
     * And a project that was stopped: cancelled, with no run left behind it.
     *
     * This is where a human lands after pressing Stop, and it used to be a dead
     * end — the screen's only button started the M2 demo pipeline. Seeded
     * rather than produced by driving Stop in a test, because stopping is now
     * refused unless Inngest accepts the event and this suite runs no Inngest.
     */
    const stopped = await createProjectFromCase(connection.db, {
      caseId: FIXTURE_CASE_ID,
      title: STOPPED_PROJECT_TITLE,
    })
    await setProjectStage(connection.db, stopped.id, {
      stage: 'dossier',
      stageStatus: 'cancelled',
    })

    /**
     * And a project whose script was written from research that has since been
     * replaced — built the way one really arises: research, script, re-research.
     *
     * `saveDossier` bumps `dossiers.version` on every save and
     * `createScriptVersion` stamps the version it read, so the second save is
     * what makes the script stale. Setting the columns by hand would test the
     * assertion rather than the mechanism.
     */
    const stale = await createProjectFromCase(connection.db, {
      caseId: FIXTURE_CASE_ID,
      title: STALE_PROJECT_TITLE,
    })
    await saveDossier(connection.db, {
      projectId: stale.id,
      contentMd: '# First pass\n\nThe research the script below was written from.',
      claims: [],
    })
    const staleScript = await createScriptVersion(connection.db, stale.id)
    await saveChapter(connection.db, {
      scriptId: staleScript.id,
      index: 0,
      title: 'Chapter written from the first pass',
      contentMd: 'Narration produced before the research was replaced.',
      estRuntimeSec: 60,
    })
    await saveDossier(connection.db, {
      projectId: stale.id,
      contentMd: '# Second pass\n\nThe research was re-run, so the script above is behind.',
      claims: [],
    })
    await setProjectStage(connection.db, stale.id, {
      stage: 'script',
      stageStatus: 'approved',
    })

    /**
     * Three more shapes, every one taken from the production database rather
     * than invented. Between them they are the states this suite kept missing.
     */

    // 1. A project past the last runner that exists. Production had one sitting
    //    at `voice`/`running` with no live run; M4 built the voice runner and
    //    M5 the visuals runner, so the same shape now lives at `assembly`. The
    //    state being tested is unchanged — a stage with no runner behind it,
    //    and a `running` column with nothing running — and it has to move
    //    whenever a milestone lands, because "past the last runner" is a
    //    moving target.
    const beyond = await createProjectFromCase(connection.db, {
      caseId: FIXTURE_CASE_ID,
      title: BEYOND_RUNNERS_TITLE,
    })
    await saveDossier(connection.db, {
      projectId: beyond.id,
      contentMd: '# Researched, scripted, and now waiting on a runner that does not exist yet.',
      claims: [],
    })
    const beyondScript = await createScriptVersion(connection.db, beyond.id)
    await saveChapter(connection.db, {
      scriptId: beyondScript.id,
      index: 0,
      title: 'Approved and handed onward',
      contentMd: 'The narration this project was approved with.',
      estRuntimeSec: 120,
    })
    await setProjectStage(connection.db, beyond.id, {
      stage: 'shorts',
      // `running` with nothing running — the exact combination that turned a
      // spinner for a day.
      stageStatus: 'running',
    })
    // Aged past the handoff grace window on purpose, so the header's honest
    // "marked running, but no run is behind it" state is what every test
    // sees, regardless of how soon after seeding it opens the page.
    await backdateProject(connection.db, beyond.id, new Date(Date.now() - 10 * 60_000))

    // 2. A project on the script stage with no dossier at all. Production has
    //    one, and re-running its script stage failed on `load-dossier` every
    //    time, because a script is written from a dossier's claims.
    const orphaned = await createProjectFromCase(connection.db, {
      caseId: FIXTURE_CASE_ID,
      title: NO_DOSSIER_TITLE,
    })
    await setProjectStage(connection.db, orphaned.id, {
      stage: 'script',
      stageStatus: 'failed',
    })

    // 3. A chapter at the warning density the self-check really produces.
    const dense = await createProjectFromCase(connection.db, {
      caseId: FIXTURE_CASE_ID,
      title: DENSE_WARNINGS_TITLE,
    })
    await saveDossier(connection.db, {
      projectId: dense.id,
      contentMd: '# The research behind a heavily flagged chapter.',
      claims: [],
    })
    const denseScript = await createScriptVersion(connection.db, dense.id)
    const denseChapter = await saveChapter(connection.db, {
      scriptId: denseScript.id,
      index: 0,
      title: 'Twenty-two warnings',
      contentMd: denseWarnings()
        .map((warning) => warning.sentence)
        .join(' '),
      estRuntimeSec: 180,
    })
    await setChapterWarnings(connection.db, denseChapter.id, denseWarnings())
    await setProjectStage(connection.db, dense.id, {
      stage: 'script',
      stageStatus: 'approved',
    })

    // 3b. A script at its gate as the runner leaves it: self-checked, the
    //     project awaiting review, and the script runner parked on the gate.
    const recheck = await createProjectFromCase(connection.db, {
      caseId: FIXTURE_CASE_ID,
      title: RECHECK_TITLE,
    })
    await saveDossier(connection.db, {
      projectId: recheck.id,
      contentMd: '# The research behind a script that can be rechecked.',
      claims: [],
    })
    const recheckScript = await createScriptVersion(connection.db, recheck.id)
    await saveChapter(connection.db, {
      scriptId: recheckScript.id,
      index: 0,
      title: 'The audit',
      contentMd: 'The auditors signed the accounts. Nobody asked where the cash sat.',
      estRuntimeSec: 20,
    })
    await setScriptStatus(connection.db, recheckScript.id, 'self_checked')
    await setProjectStage(connection.db, recheck.id, {
      stage: 'script',
      stageStatus: 'awaiting_review',
    })
    const recheckRunId = await ensureRun(connection.db, {
      inngestRunId: '01E2ESETUP00000000000RCHK0',
      functionName: 'script-runner',
      projectId: recheck.id,
      stage: 'script',
    })
    await setRunStatus(connection.db, recheckRunId, 'awaiting_gate')

    /**
     * 4 and 5. Narration, in the two states the voice gate cares about.
     *
     * Seeded through `claimTake`/`storeTakeAudio` rather than by inserting
     * rows, so the fixture exercises the idempotency key and the take
     * numbering the runner depends on. Nothing is written to R2: the takes
     * carry `mock://` keys and the audio route regenerates their bytes, which
     * is what lets the suite actually press Play.
     */
    const narratedText = [
      'The auditors signed the accounts for eighteen straight years.',
      'Nobody asked the obvious question about where the cash actually sat.',
      'By the time anyone did, the answer was that it had never existed.',
    ]

    async function narrate(
      title: string,
      options: { retakeFirst?: boolean; flagSecond?: boolean } = {},
    ): Promise<void> {
      const project = await createProjectFromCase(connection.db, {
        caseId: FIXTURE_CASE_ID,
        title,
      })
      await saveDossier(connection.db, {
        projectId: project.id,
        contentMd: '# The research the narration was ultimately read from.',
        claims: [],
      })
      const script = await createScriptVersion(connection.db, project.id)
      const chapter = await saveChapter(connection.db, {
        scriptId: script.id,
        index: 0,
        title: 'The audit that never happened',
        // Blank lines, because that is what `splitParagraphs` splits on.
        contentMd: narratedText.join('\n\n'),
        estRuntimeSec: 90,
      })

      for (const [paragraphIndex, text] of narratedText.entries()) {
        const key = takeIdempotencyKey({
          projectId: project.id,
          chapterId: chapter.id,
          paragraphIndex,
          text,
          voiceId: 'mock-narrator',
        })

        const claimed = await claimTake(connection.db, {
          projectId: project.id,
          chapterId: chapter.id,
          paragraphIndex,
          idempotencyKey: key,
          provider: 'elevenlabs',
          voiceId: 'mock-narrator',
          builtFromScriptVersion: script.version,
        })
        await storeTakeAudio(connection.db, claimed.take.id, {
          r2Key: mockVoiceTakeKey(claimed.take.id),
          durationMs: 6_000 + paragraphIndex * 1_500,
          costUsd: 0.0009,
          waveform: Array.from({ length: 32 }, (_, i) => (i * 7 + paragraphIndex * 11) % 100),
          speed: 1,
          source: {
            r2Key: mockVoiceTakeKey(claimed.take.id),
            durationMs: 6_000 + paragraphIndex * 1_500,
            timings: null,
          },
        })

        // A paragraph that was flagged and retaken, so the A/B toggle has
        // something real to compare.
        if (paragraphIndex === 0 && options.retakeFirst) {
          await flagTake(connection.db, claimed.take.id, 'Swallowed the word "eighteen".')
          const retake = await claimTake(connection.db, {
            projectId: project.id,
            chapterId: chapter.id,
            paragraphIndex,
            idempotencyKey: key,
            provider: 'elevenlabs',
            voiceId: 'mock-narrator',
            builtFromScriptVersion: script.version,
            takeNumber: 2,
          })
          await storeTakeAudio(connection.db, retake.take.id, {
            r2Key: mockVoiceTakeKey(retake.take.id),
            durationMs: 6_400,
            costUsd: 0.0009,
            waveform: Array.from({ length: 32 }, (_, i) => (i * 3 + 20) % 100),
            speed: 1,
            source: { r2Key: mockVoiceTakeKey(retake.take.id), durationMs: 6_400, timings: null },
          })
        }

        // A flag with no retake behind it: the state the gate must refuse on.
        if (paragraphIndex === 1 && options.flagSecond) {
          await flagTake(connection.db, claimed.take.id, 'Read the figure as a question.')
        }
      }

      await setProjectStage(connection.db, project.id, {
        stage: 'voice',
        stageStatus: 'awaiting_review',
      })
    }

    await narrate(NARRATED_PROJECT_TITLE, { retakeFirst: true })
    await narrate(FLAGGED_TAKE_TITLE, { flagSecond: true })

    /**
     * 6. A project parked at the visuals gate, board resolved — the M5 review
     * screen in the state the runner leaves it: a stock slot with scored
     * candidates and one chosen, a claim-sourced chart, a map, and one
     * placeholder so the gate must take the explicit "approve with 1
     * placeholder" wording. Thumbnails are inline SVG data URLs (the mock
     * adapters' own trick), so the strip renders with no storage behind it.
     */
    {
      const {
        replaceShotList,
        getShotSlot,
        listShotSlots,
        setSlotResolution,
        recordArticleSource,
        recordSocialPost,
        scriptableClaims,
        updateSlotBrief,
      } = await import('@boom-busters/db')
      const { normalisePostUrl } = await import('@boom-busters/schemas')

      // A post card (decision 284) for an invented X account: read, but
      // without a date, which is the card's own common real case (the
      // headline card's missing byline, told again for a post). Its text
      // is long enough that the card must offer an excerpt too, so the
      // board test below exercises both repairs before it is ready.
      const socialPostUrl = 'https://x.com/danaokafor/status/1700000000000000001'
      const socialPostKey = normalisePostUrl(socialPostUrl)
      if (socialPostKey === null) throw new Error('the seeded post address will not normalise')
      const socialPostText = [
        "1. The board was told for six years running that the reserve account held the full balance, right up until the week the auditors first asked to see the bank's own confirmation letter.",
        'This has been six months of asking simple questions and being handed answers that get more complicated every single time I ask them again.',
        'The escrow figure printed in the July filing does not match a single bank statement anyone inside this company has actually been shown, not one, not ever, not once.',
        'Staff kept getting paid on time every single month without fail, which tells you rather a lot about where the remaining money actually went first.',
        'None of this needed to happen at all. One honest phone call eighteen months ago would have fixed the whole matter quietly.',
        'I am done pretending this was ever about a paperwork error. Reading the numbers properly is not optional. More on this soon.',
      ].join('\n\n')

      const board = await createProjectFromCase(connection.db, {
        caseId: FIXTURE_CASE_ID,
        title: VISUAL_BOARD_TITLE,
      })
      await saveDossier(connection.db, {
        projectId: board.id,
        contentMd: '# The research the board below was planned from.',
        claims: [
          // One news-sourced claim, so the board can carry a headline card
          // (decision 257). Its article is seeded as a page that would not
          // answer, which is the path the card has to get right.
          {
            text: 'A newspaper reported that the escrow accounts had never existed.',
            sourceUrl: HEADLINE_ARTICLE_URL,
            sourceType: 'major_outlet',
            confidence: 'sourced',
          },
          // One claim sourced to a real X post (decision 284), whatever its
          // own sourceType: claimCarriesPost reads the address, not the
          // label.
          {
            text: 'An account claiming to be a former director said on X that the escrow account never held the full balance.',
            sourceUrl: socialPostUrl,
            sourceType: 'other',
            confidence: 'sourced',
          },
        ],
      })
      await recordSocialPost(connection.db, {
        url: socialPostKey,
        platform: 'x',
        postId: '1700000000000000001',
        handle: 'danaokafor',
        authorName: 'Dana Okafor',
        text: socialPostText,
        postedAt: null,
        endedWithMediaLink: false,
        provenance: { authorName: 'oembed', handle: 'oembed', text: 'oembed' },
        status: 'fetched',
        failureReason: null,
      })
      const boardScript = await createScriptVersion(connection.db, board.id)
      const boardChapter = await saveChapter(connection.db, {
        scriptId: boardScript.id,
        index: 0,
        title: 'The collapse on screen',
        contentMd: narratedText.join('\n\n'),
        estRuntimeSec: 90,
      })

      // Narration takes, so the scrubber has audio to play (mock:// keys).
      for (const [paragraphIndex, text] of narratedText.entries()) {
        const key = takeIdempotencyKey({
          projectId: board.id,
          chapterId: boardChapter.id,
          paragraphIndex,
          text,
          voiceId: 'mock-narrator',
        })
        const claimed = await claimTake(connection.db, {
          projectId: board.id,
          chapterId: boardChapter.id,
          paragraphIndex,
          idempotencyKey: key,
          provider: 'elevenlabs',
          voiceId: 'mock-narrator',
          builtFromScriptVersion: boardScript.version,
        })
        await storeTakeAudio(connection.db, claimed.take.id, {
          r2Key: mockVoiceTakeKey(claimed.take.id),
          durationMs: 6_000,
          costUsd: 0.0009,
          waveform: Array.from({ length: 32 }, (_, i) => (i * 5) % 100),
          speed: 1,
          source: { r2Key: mockVoiceTakeKey(claimed.take.id), durationMs: 6_000, timings: null },
        })
      }

      const thumb = (label: string, hue: number) =>
        `data:image/svg+xml;base64,${Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180">` +
            `<rect width="320" height="180" fill="hsl(${hue},18%,22%)"/>` +
            `<text x="160" y="95" font-family="monospace" font-size="14" fill="#ddd" text-anchor="middle">${label}</text></svg>`,
        ).toString('base64')}`

      const common = {
        motion: { kind: 'static' as const },
        transition: 'cut' as const,
      }

      await replaceShotList(connection.db, board.id, [
        {
          chapterId: boardChapter.id,
          index: 0,
          type: 'stock',
          brief: {
            type: 'stock',
            ...common,
            coversText: narratedText[0]!,
            description: 'Deserted open-plan office at dusk, cool blue grade.',
            query: 'empty office dusk',
            rejectionCriteria: ['no watermarks'],
          },
          startMs: 0,
          durationMs: 6000,
        },
        {
          chapterId: boardChapter.id,
          index: 1,
          type: 'chart',
          brief: {
            type: 'chart',
            ...common,
            coversText: narratedText[1]!,
            description: 'The nine-day share-price collapse, drawn on.',
            chartKind: 'line',
            series: [
              {
                label: 'Share price',
                unit: 'EUR',
                points: [
                  { x: '2020-06-17', y: 104.5 },
                  { x: '2020-06-22', y: 14.44 },
                  { x: '2020-06-26', y: 1.28 },
                ],
              },
            ],
            // A legal ULID matters: Crockford base32 has no I, L, O or U, and
            // an illegal one fails the brief schema — which the board would
            // faithfully render as the chart ERROR card instead of a chart.
            dataRefs: ['01E2EC000000000000000000AA'],
            takeaway: 'From 104 to 1.28 in nine days.',
            reveal: 'draw-on',
          },
          startMs: 6000,
          durationMs: 6000,
        },
        {
          chapterId: boardChapter.id,
          index: 2,
          type: 'map',
          brief: {
            type: 'map',
            ...common,
            coversText: narratedText[2]!,
            description: 'The money moves from Munich to Manila.',
            locations: [
              { label: 'Munich', lat: 48.14, lon: 11.58 },
              { label: 'Manila', lat: 14.6, lon: 120.98 },
            ],
            route: true,
          },
          startMs: 12000,
          durationMs: 6000,
        },
        {
          chapterId: boardChapter.id,
          index: 4,
          type: 'headline',
          brief: {
            type: 'headline',
            ...common,
            coversText: narratedText[1]!,
            description: 'The morning the story broke.',
            sourceClaimId: '',
          },
          startMs: 18000,
          durationMs: 6000,
        },
        {
          chapterId: boardChapter.id,
          index: 3,
          type: 'stock',
          brief: {
            type: 'stock',
            ...common,
            coversText: narratedText[2]!,
            description: 'A courtroom sketch nothing free will ever have.',
            query: 'courtroom nothing matches this',
            rejectionCriteria: [],
          },
          startMs: 12000,
          durationMs: 6000,
        },
        {
          chapterId: boardChapter.id,
          index: 5,
          type: 'social',
          brief: {
            type: 'social',
            ...common,
            coversText: narratedText[2]!,
            description: 'The post everyone screenshotted that morning.',
            sourceClaimId: '',
            postUrl: '',
          },
          startMs: 24000,
          durationMs: 6000,
        },
      ])

      const slots = await listShotSlots(connection.db, board.id)
      await setSlotResolution(connection.db, slots[0]!.id, {
        candidates: [
          {
            id: 'e2e-a1',
            provider: 'pexels',
            kind: 'image',
            sourceUrl: 'https://example.com/office-1.jpg',
            pageUrl: 'https://example.com/office-1',
            thumbUrl: thumb('office dusk 1', 210),
            licence: 'Pexels License',
            attributionText: 'Photo by Somebody on Pexels',
            score: 91,
            scoreReason: 'Subject and mood match the brief.',
            chosen: true,
          },
          {
            id: 'e2e-b2',
            provider: 'pixabay',
            kind: 'image',
            sourceUrl: 'https://example.com/office-2.jpg',
            thumbUrl: thumb('office dusk 2', 30),
            licence: 'Pixabay Content License',
            score: 55,
            scoreReason: 'Right subject, wrong era.',
          },
        ],
        status: 'resolved',
        answered: { brief: slots[0]!.brief, route: slots[0]!.route },
      })
      await setSlotResolution(connection.db, slots[1]!.id, {
        candidates: [],
        status: 'resolved',
        answered: { brief: slots[1]!.brief, route: slots[1]!.route },
      })
      await setSlotResolution(connection.db, slots[2]!.id, {
        candidates: [],
        status: 'resolved',
        answered: { brief: slots[2]!.brief, route: slots[2]!.route },
      })
      // The one nothing usable was found for — the explicit-wording case.
      await setSlotResolution(connection.db, slots[3]!.id, {
        candidates: [],
        status: 'placeholder',
      })

      /**
       * The headline card (decision 257), pointed at its claim and at an
       * article that was read but carried no byline: the common real case,
       * and the one whose repair the board has to make a small job.
       *
       * Deliberately RESOLVED. The empty-state path is covered by the unit
       * suite, and a card this run could move in or out of placeholder would
       * change the approve button's count under its neighbours on a retry.
       */
      const boardClaims = await scriptableClaims(connection.db, board.id)
      const newsClaim = boardClaims.find((claim) => claim.sourceType === 'major_outlet')
      const headlineSlot = slots.find((slot) => slot.type === 'headline')
      if (newsClaim && headlineSlot) {
        await updateSlotBrief(connection.db, headlineSlot.id, {
          ...(headlineSlot.brief as Record<string, unknown>),
          sourceClaimId: newsClaim.id,
        } as never)
        const rewritten = await getShotSlot(connection.db, headlineSlot.id)
        await setSlotResolution(connection.db, headlineSlot.id, {
          candidates: [],
          status: 'resolved',
          answered: { brief: rewritten?.brief, route: rewritten?.route },
        })
        await recordArticleSource(connection.db, {
          url: HEADLINE_ARTICLE_URL,
          outlet: 'The Financial Record',
          headline: 'Auditors cannot find the $1.9 billion the company says it holds',
          author: null,
          publishedAt: '2023-03-14',
          description: null,
          provenance: { outlet: 'og', headline: 'jsonld', publishedAt: 'jsonld' },
          status: 'fetched',
          failureReason: null,
        })
      }

      /**
       * The post card (decision 284), pointed at the X-sourced claim, its
       * post read but without a date (Read again fills it by hand, the same
       * common real case the headline card's missing byline already
       * covers). Deliberately RESOLVED, for the same reason as the headline
       * card above: whether this card still has something to fix does not
       * change the gate's placeholder count.
       */
      const socialClaim = boardClaims.find(
        (claim) => normalisePostUrl(claim.sourceUrl ?? '') === socialPostKey,
      )
      const socialSlot = slots.find((slot) => slot.type === 'social')
      if (socialClaim && socialSlot) {
        await updateSlotBrief(connection.db, socialSlot.id, {
          ...(socialSlot.brief as Record<string, unknown>),
          sourceClaimId: socialClaim.id,
          postUrl: socialPostKey,
        } as never)
        const rewritten = await getShotSlot(connection.db, socialSlot.id)
        await setSlotResolution(connection.db, socialSlot.id, {
          candidates: [],
          status: 'resolved',
          answered: { brief: rewritten?.brief, route: rewritten?.route },
        })
      }

      await setProjectStage(connection.db, board.id, {
        stage: 'visuals',
        stageStatus: 'awaiting_review',
      })
      // The runner stamps the phase in production (staged-visuals design);
      // this fixture is parked at the BOARD checkpoint, past the plan.
      const { setVisualsPhase } = await import('@boom-busters/db')
      await setVisualsPhase(connection.db, board.id, 'board')
      const boardRunId = await ensureRun(connection.db, {
        inngestRunId: '01E2ESETUP0000000000000002',
        functionName: 'visuals-runner',
        projectId: board.id,
        stage: 'visuals',
      })
      await recordRunEvent(connection.db, {
        runId: boardRunId,
        kind: 'gate.opened',
        message: 'Visual board ready · 4 slots · 3 resolved · 1 placeholder',
        data: { gate: 'visuals' },
      })
      await setRunStatus(connection.db, boardRunId, 'awaiting_gate')
    }

    /**
     * 6a. The stretch re-plan board (the stretch re-plan design): one chapter,
     * a 17-word paragraph that a headline and a stock shot share between them
     * (the headline is cut to "Other tallies went higher.", two seconds, which
     * the timing check flags), and a second paragraph with its own stock shot
     * that the re-plan must never touch. Takes carry word timings, 500 ms a
     * word, because the timing check reads them. Deliberately resolved: no
     * placeholder, so the gate's wording is not this fixture's concern.
     */
    {
      const {
        replaceShotList,
        getShotSlot,
        listShotSlots,
        setSlotResolution,
        scriptableClaims,
        updateSlotBrief,
        setVisualsPhase,
      } = await import('@boom-busters/db')

      const stretch = await createProjectFromCase(connection.db, {
        caseId: FIXTURE_CASE_ID,
        title: STRETCH_BOARD_TITLE,
      })
      await saveDossier(connection.db, {
        projectId: stretch.id,
        contentMd: '# The research the stretch board was planned from.',
        claims: [
          {
            text: 'CNBC reported that Holmes persuaded investors to put up 945 million.',
            sourceUrl: 'https://cnbc.example/2021/holmes-investors',
            sourceType: 'major_outlet',
            confidence: 'sourced',
          },
        ],
      })
      const stretchScript = await createScriptVersion(connection.db, stretch.id)
      const stretchParagraphs = [
        'Other tallies went higher. In 2021, CNBC reported that Holmes persuaded investors to put up 945 million.',
        'The company folded soon after. Nobody inside it was surprised.',
      ]
      const stretchChapter = await saveChapter(connection.db, {
        scriptId: stretchScript.id,
        index: 0,
        title: 'The tallies',
        contentMd: stretchParagraphs.join('\n\n'),
        estRuntimeSec: 20,
      })

      for (const [paragraphIndex, text] of stretchParagraphs.entries()) {
        const key = takeIdempotencyKey({
          projectId: stretch.id,
          chapterId: stretchChapter.id,
          paragraphIndex,
          text,
          voiceId: 'mock-narrator',
        })
        const claimed = await claimTake(connection.db, {
          projectId: stretch.id,
          chapterId: stretchChapter.id,
          paragraphIndex,
          idempotencyKey: key,
          provider: 'elevenlabs',
          voiceId: 'mock-narrator',
          builtFromScriptVersion: stretchScript.version,
        })
        const words = text.split(/\s+/)
        await storeTakeAudio(connection.db, claimed.take.id, {
          r2Key: mockVoiceTakeKey(claimed.take.id),
          durationMs: words.length * 500,
          costUsd: 0.0009,
          waveform: Array.from({ length: 32 }, (_, i) => (i * 5) % 100),
          timings: words.map((word, i) => ({
            text: word,
            startMs: i * 500,
            endMs: (i + 1) * 500,
          })),
          speed: 1,
          source: {
            r2Key: mockVoiceTakeKey(claimed.take.id),
            durationMs: words.length * 500,
            timings: words.map((word, i) => ({
              text: word,
              startMs: i * 500,
              endMs: (i + 1) * 500,
            })),
          },
        })
      }

      const stretchCommon = { motion: { kind: 'static' as const }, transition: 'cut' as const }
      await replaceShotList(connection.db, stretch.id, [
        {
          chapterId: stretchChapter.id,
          index: 0,
          type: 'headline',
          brief: {
            type: 'headline',
            ...stretchCommon,
            coversText: stretchParagraphs[0]!,
            description: 'The CNBC story on screen.',
            sourceClaimId: '',
          },
          startMs: 0,
          durationMs: 2_000,
        },
        {
          chapterId: stretchChapter.id,
          index: 1,
          type: 'stock',
          brief: {
            type: 'stock',
            ...stretchCommon,
            coversText:
              'In 2021, CNBC reported that Holmes persuaded investors to put up 945 million.',
            description: 'Investors around a boardroom table.',
            query: 'investors boardroom table',
            rejectionCriteria: [],
          },
          startMs: 2_000,
          durationMs: 6_500,
        },
        {
          chapterId: stretchChapter.id,
          index: 2,
          type: 'stock',
          brief: {
            type: 'stock',
            ...stretchCommon,
            coversText: stretchParagraphs[1]!,
            description: 'An empty office after the collapse.',
            query: 'empty office collapse',
            rejectionCriteria: [],
          },
          startMs: 8_500,
          durationMs: 6_000,
        },
      ])

      const stretchSlots = await listShotSlots(connection.db, stretch.id)
      const stretchClaim = (await scriptableClaims(connection.db, stretch.id)).find(
        (claim) => claim.sourceType === 'major_outlet',
      )
      const stretchHeadline = stretchSlots.find((slot) => slot.type === 'headline')
      if (!stretchClaim || !stretchHeadline)
        throw new Error('the stretch fixture lost its headline')
      await updateSlotBrief(connection.db, stretchHeadline.id, {
        ...(stretchHeadline.brief as Record<string, unknown>),
        sourceClaimId: stretchClaim.id,
      } as never)
      for (const slot of stretchSlots) {
        const current = await getShotSlot(connection.db, slot.id)
        await setSlotResolution(connection.db, slot.id, {
          candidates: [],
          status: 'resolved',
          answered: { brief: current?.brief, route: current?.route },
        })
      }

      await setProjectStage(connection.db, stretch.id, {
        stage: 'visuals',
        stageStatus: 'awaiting_review',
      })
      await setVisualsPhase(connection.db, stretch.id, 'board')
      const stretchRunId = await ensureRun(connection.db, {
        inngestRunId: '01E2ESETUP000000000000STRE',
        functionName: 'visuals-runner',
        projectId: stretch.id,
        stage: 'visuals',
      })
      await setRunStatus(connection.db, stretchRunId, 'awaiting_gate')
    }

    // Marks leak the same way renders, timelines and article sources do
    // above, and nothing had cleared them until now: `visuals-actions.test.ts`
    // (packages/db writes through the same TEST_DATABASE_URL) inserts a bare
    // "Wirecard AG" logo and never removes it, so a local run of that suite
    // before this one leaves a third mark behind. That is exactly what
    // turned up seeding this task's graphic slots. Every E2E-owned mark's
    // title ends "(E2E)" (every constant above does too); anything else here
    // is a stray from outside this suite.
    for (const stray of (await listLogos(connection.db, FIRST_CHANNEL_ID)).filter(
      (logo) => !logo.title?.endsWith('(E2E)'),
    )) {
      await removeLogo(connection.db, stray.id)
    }

    // Two marks (decision 268), on mock:// keys like the beds below: the tab
    // lists them, the watermark never draws them (mock storage has no bytes).
    // No length guard: `insertLogo` upserts on the channel's `contentHash`, so re-running
    // this every setup restores both titles even after a spec renamed one
    // and failed to revert it, the same guarantee `insertMusicBed` gets from
    // its own guard only by luck of the beds never being renamed. Seeded
    // here, ahead of the PLAN checkpoint below, so its graphic slot can read
    // the Wirecard mark's real id back with `findLogoByName` (Task 11).
    for (const [index, title] of [
      [1, 'Stability AI (E2E)'],
      [2, 'Wirecard AG (E2E)'],
    ] as const) {
      await insertLogo(connection.db, FIRST_CHANNEL_ID, {
        r2Key: `mock://logos/e2e-mark-${index}`,
        contentHash: `e2e-logo-${index}`,
        title,
        width: 1200,
        height: 400,
      })
    }

    /**
     * 6b. A project parked at the PLAN checkpoint (staged-visuals design):
     * the shot list written, NOTHING fetched, `visuals_phase='plan'` — the
     * state the runner leaves after shot-list generation. One still (the
     * paid kind, so the Fetch button carries a price) and one stock slot.
     *
     * Task 11 adds two graphic slots (decision 268, Plan B) to the same
     * board. A graphic is never owed a fetch: the scene is the payload, so
     * both are seeded already resolved (`setSlotResolution`, below) rather
     * than left `unresolved` like the still and the stock slot. One cites
     * the mark seeded above as `Wirecard AG (E2E)` and lands `resolved`; the
     * other names `Acme Capital (E2E)`, which the library does not hold, and
     * lands `placeholder`, the state that proves the board's
     * `Add logo for …` button and its dashed upload box.
     */
    {
      const { replaceShotList, setVisualsPhase, setSlotResolution, listShotSlots, findLogoByName } =
        await import('@boom-busters/db')

      const plan = await createProjectFromCase(connection.db, {
        caseId: FIXTURE_CASE_ID,
        title: VISUAL_PLAN_TITLE,
      })
      const planDossier = await saveDossier(connection.db, {
        projectId: plan.id,
        contentMd: '# The research this plan was made from.',
        // The one claim the graphic's figure cites (decision 268, Plan B):
        // `figureCitesClaim` compares digit groups only, so the bare "4"
        // here is what the $4bn figure below is checked against.
        claims: [
          {
            text: 'Wirecard raised $4 billion from investors before the fraud came to light.',
            sourceType: 'other',
            confidence: 'sourced',
          },
        ],
      })
      const fundingClaimId = planDossier.claims[0]!.id
      const wirecardLogo = await findLogoByName(
        connection.db,
        FIRST_CHANNEL_ID,
        'Wirecard AG (E2E)',
      )
      const planScript = await createScriptVersion(connection.db, plan.id)
      const planChapter = await saveChapter(connection.db, {
        scriptId: planScript.id,
        index: 0,
        title: 'The plan on paper',
        contentMd: narratedText.slice(0, 2).join('\n\n'),
        estRuntimeSec: 60,
      })

      await replaceShotList(connection.db, plan.id, [
        {
          chapterId: planChapter.id,
          index: 0,
          type: 'still',
          brief: {
            type: 'still',
            motion: { kind: 'static' as const },
            transition: 'cut' as const,
            coversText: narratedText[0]!,
            description: 'A boardroom nobody sits in any more.',
            prompt: 'Empty boardroom at dawn, painterly, muted palette.',
            set: 'Venture Capital Boardroom',
          },
          startMs: 0,
          durationMs: 6000,
        },
        {
          chapterId: planChapter.id,
          index: 1,
          type: 'stock',
          brief: {
            type: 'stock',
            motion: { kind: 'static' as const },
            transition: 'cut' as const,
            coversText: narratedText[1]!,
            description: 'Trading floor panic, archive mood.',
            query: 'trading floor panic',
            rejectionCriteria: [],
          },
          startMs: 6000,
          durationMs: 6000,
        },
        {
          // Resolved (decision 268, Plan B): the Wirecard mark is already in
          // the library, so this scene carries its assetId from the moment
          // it is seeded. That is the shape a real upload leaves behind, not
          // the `unresolved` a freshly planned slot starts at.
          chapterId: planChapter.id,
          index: 2,
          type: 'graphic',
          brief: {
            type: 'graphic',
            motion: { kind: 'static' as const },
            transition: 'cut' as const,
            coversText: 'It raised four billion dollars.',
            description: 'The raise, in one figure, beside the mark that backs it.',
            scene: {
              elements: [
                {
                  kind: 'text',
                  id: 't1',
                  cell: { col: 0, row: 0, colSpan: 12, rowSpan: 3 },
                  enter: { kind: 'fade', atMs: 0 },
                  content: 'Wirecard AG',
                  role: 'heading',
                  color: 'textPrimary',
                  align: 'start',
                },
                {
                  kind: 'figure',
                  align: 'start',
                  id: 'f1',
                  cell: { col: 0, row: 3, colSpan: 7, rowSpan: 6 },
                  enter: { kind: 'count', atMs: 300 },
                  value: '$4bn',
                  label: 'raised',
                  color: 'accent',
                  claimRef: fundingClaimId,
                },
                {
                  kind: 'logo',
                  id: 'l1',
                  cell: { col: 8, row: 3, colSpan: 4, rowSpan: 6 },
                  enter: { kind: 'rise', atMs: 200 },
                  entity: 'Wirecard AG (E2E)',
                  assetId: wirecardLogo!.id,
                },
                {
                  // Decision 290: a line that leaves at 3 s, so the card shows its steps.
                  kind: 'text',
                  id: 't2',
                  cell: { col: 0, row: 9, colSpan: 12, rowSpan: 2 },
                  enter: { kind: 'fade', atMs: 0 },
                  exit: { kind: 'fade', atMs: 3000 },
                  content: 'In one round',
                  role: 'body',
                  color: 'textSecondary',
                  align: 'start',
                },
              ],
            },
          },
          startMs: 12000,
          durationMs: 6000,
        },
        {
          // Placeholder (decision 268, Plan B): Acme Capital has no mark in
          // the library, so the scene names the entity and carries no
          // assetId. That is the state that proves the board's upload prompt.
          chapterId: planChapter.id,
          index: 3,
          type: 'graphic',
          brief: {
            type: 'graphic',
            motion: { kind: 'static' as const },
            transition: 'cut' as const,
            coversText: 'Acme Capital led the round.',
            description: 'The lead investor, named but not yet in the library.',
            scene: {
              elements: [
                {
                  kind: 'logo',
                  id: 'l1',
                  cell: { col: 0, row: 0, colSpan: 12, rowSpan: 12 },
                  enter: { kind: 'fade', atMs: 0 },
                  entity: 'Acme Capital (E2E)',
                },
              ],
            },
          },
          startMs: 18000,
          durationMs: 6000,
        },
        {
          // Decision 295: a graphic the designer wrote as code. Seeded
          // resolved, as a designed graphic with no mark to find lands; the
          // code is plain JS, so the source is its own compiled form.
          chapterId: planChapter.id,
          index: 4,
          type: 'graphic',
          brief: {
            type: 'graphic',
            motion: { kind: 'static' as const },
            transition: 'cut' as const,
            coversText: 'The money arrived in a single round.',
            description: 'The raise, as the designer wrote it.',
            intent: 'Four billion arrived at once.',
            intentClaimIds: [fundingClaimId],
            code: {
              version: 1 as const,
              source: CODED_GRAPHIC_SOURCE,
              compiled: CODED_GRAPHIC_SOURCE,
              title: CODED_GRAPHIC_TITLE,
              facts: [],
              words: [
                { text: 'The', atMs: 0 },
                { text: 'money', atMs: 300 },
                { text: 'arrived', atMs: 700 },
              ],
              durationMs: 6000,
            },
          },
          startMs: 24000,
          durationMs: 6000,
        },
      ])

      const planSlots = await listShotSlots(connection.db, plan.id)
      const resolvedGraphic = planSlots.find((slot) => slot.index === 2)!
      const placeholderGraphic = planSlots.find((slot) => slot.index === 3)!
      await setSlotResolution(connection.db, resolvedGraphic.id, {
        status: 'resolved',
        candidates: [],
        answered: { brief: resolvedGraphic.brief, route: resolvedGraphic.route },
      })
      await setSlotResolution(connection.db, placeholderGraphic.id, {
        status: 'placeholder',
        candidates: [],
      })
      const codedGraphic = planSlots.find((slot) => slot.index === 4)!
      await setSlotResolution(connection.db, codedGraphic.id, {
        status: 'resolved',
        candidates: [],
        answered: { brief: codedGraphic.brief, route: codedGraphic.route },
      })

      // Decision 264: one set with one plate, so the Set card starts
      // collapsed (every set has a plate) and the "sets" test opens it with
      // "Edit sets" rather than finding it already open.
      const { insertProjectSet, setSetPlates } = await import('@boom-busters/db')
      const planSet = await insertProjectSet(connection.db, {
        projectId: plan.id,
        name: 'Venture Capital Boardroom',
        look: 'Glass walls, a long table nobody has sat at in months, city light at dusk.',
      })
      await setSetPlates(connection.db, planSet.id, [
        {
          r2Key: `boom-busters/sets/${plan.id}/e2e-boardroom.jpg`,
          contentHash: 'e2e0000000000000000000000000000000000000000000000000000000000000',
          mimeType: 'image/jpeg',
          width: 1600,
          height: 900,
          view: 'north',
          origin: 'uploaded',
        },
      ])

      await setProjectStage(connection.db, plan.id, {
        stage: 'visuals',
        stageStatus: 'awaiting_review',
      })
      await setVisualsPhase(connection.db, plan.id, 'plan')
      const planRunId = await ensureRun(connection.db, {
        // 0004: 0003 belongs to the preview fixture below — `ensureRun`
        // upserts by inngestRunId, so a reused id STEALS that run row and
        // strands the other project outside its gate.
        inngestRunId: '01E2ESETUP0000000000000004',
        functionName: 'visuals-runner',
        projectId: plan.id,
        stage: 'visuals',
      })
      await recordRunEvent(connection.db, {
        runId: planRunId,
        kind: 'gate.opened',
        message: 'Shot plan ready · 4 slots · 1 still to generate · nothing fetched yet',
        data: { gate: 'visuals' },
      })
      await setRunStatus(connection.db, planRunId, 'awaiting_gate')
    }

    // Read before the reset: the merge replaces `brandKit.look` wholesale
    // (decision 268), so clearing `logoR2Key` below must carry the rest of
    // the current look forward rather than dropping it back to defaults.
    const settingsBeforeReset = await getChannelSettings(connection.db, FIRST_CHANNEL_ID)

    // The one monthly ceiling is the workspace's, not the channel's.
    await updateWorkspace(connection.db, {
      budgets: { monthlyCeilingUsd: 100, approvedOverage: null },
    })
    await updateChannelSettings(connection.db, FIRST_CHANNEL_ID, {
      // Own the image routing: the plan checkpoint quotes a price per still,
      // and a settings row left by a unit-test run would otherwise decide
      // which model that is. The shipped default (decision 264).
      modelRouting: {
        stills: { provider: 'google', model: 'gemini-3.1-flash-image' },
        stillsLikeness: null,
      },
      // A voice must be chosen for the stage to be runnable at all; the mock
      // adapter answers to any id, and this one says plainly what it is.
      tts: { provider: 'elevenlabs', voiceId: 'mock-narrator' },
      // No channel mark by default (decision 268): a previous run's "choose
      // as channel mark" click must not survive into this one, or the
      // watermark test would find a mark already chosen before it acts.
      brandKit: { look: { ...settingsBeforeReset.brandKit.look, logoR2Key: null } },
      // The shipped default (decision 302). A stored row keeps whatever an
      // earlier run or the Publishing tab left, and the budget line asserts it.
      publish: { dailyUploadBudget: 6 },
    })

    // Three beds, because the fixture install is "fully set up apart from
    // what no milestone has delivered yet" — and M6.4 delivered the music
    // library, so a bedless fixture would resurrect the setup strip on the
    // dashboard. mock:// keys: nothing in the suite plays them.
    if ((await listMusicBeds(connection.db)).length < 3) {
      for (const index of [1, 2, 3]) {
        await insertMusicBed(connection.db, {
          r2Key: `mock://music/e2e-bed-${index}`,
          contentHash: `e2e-music-${index}`,
          title: `Documentary tension 0${index} (E2E)`,
          licence: 'yt-audio-library',
          moodTags: ['tension'],
        })
      }
    }

    /**
     * 8. The preview screen (M6.8): a project parked at Gate 5a with a
     * compiled timeline, and a finished master beside it - QC card, playable
     * file and the "Render again" spend decision all on one screen. The
     * master is a REAL local render of the 20-second fixture (spec section
     * 13); the timeline is compiled by the real compiler from real seeded
     * takes, so the preview player resolves its narration through the
     * voice-audio route exactly as a mock assembly run would.
     */
    {
      const { compileTimeline } = await import('@boom-busters/timeline')
      const { getChannelSettings, insertRender, insertTimeline, setTimelineKey, updateRender } =
        await import('@boom-busters/db')
      const { resolveBrandKit } = await import('@boom-busters/schemas')

      const previewText = [
        'The auditors signed the accounts for eighteen straight years.',
        'By the time anyone asked, the money had never existed.',
      ]

      const preview = await createProjectFromCase(connection.db, {
        caseId: FIXTURE_CASE_ID,
        title: PREVIEW_PROJECT_TITLE,
      })
      await saveDossier(connection.db, {
        projectId: preview.id,
        contentMd: '# Research the preview timeline was cut from.',
        claims: [],
      })
      const previewScript = await createScriptVersion(connection.db, preview.id)

      const paragraphs: {
        chapterId: string
        chapterIndex: number
        chapterTitle: string
        paragraphIndex: number
        r2Key: string
        durationMs: number
      }[] = []
      const captionWords: {
        text: string
        startMs: number
        endMs: number
        timestampMs: number | null
        confidence: number | null
      }[] = []
      let clock = 0

      for (const [chapterIndex, text] of previewText.entries()) {
        const chapterTitle = chapterIndex === 0 ? 'The audit' : 'The collapse'
        const chapter = await saveChapter(connection.db, {
          scriptId: previewScript.id,
          index: chapterIndex,
          title: chapterTitle,
          contentMd: text,
          estRuntimeSec: 8,
        })
        const claimed = await claimTake(connection.db, {
          projectId: preview.id,
          chapterId: chapter.id,
          paragraphIndex: 0,
          idempotencyKey: takeIdempotencyKey({
            projectId: preview.id,
            chapterId: chapter.id,
            paragraphIndex: 0,
            text,
            voiceId: 'mock-narrator',
          }),
          provider: 'elevenlabs',
          voiceId: 'mock-narrator',
          builtFromScriptVersion: previewScript.version,
        })
        const durationMs = 7_000 + chapterIndex * 1_000
        await storeTakeAudio(connection.db, claimed.take.id, {
          r2Key: mockVoiceTakeKey(claimed.take.id),
          durationMs,
          costUsd: 0.0009,
          waveform: Array.from({ length: 32 }, (_, i) => (i * 5 + chapterIndex * 13) % 100),
          speed: 1,
          source: {
            r2Key: mockVoiceTakeKey(claimed.take.id),
            durationMs,
            timings: null,
          },
        })
        paragraphs.push({
          chapterId: chapter.id,
          chapterIndex,
          chapterTitle,
          paragraphIndex: 0,
          r2Key: mockVoiceTakeKey(claimed.take.id),
          durationMs,
        })
        // Evenly spaced words, the same shape mock alignment produces.
        const words = text.split(/\s+/)
        const per = durationMs / words.length
        for (const [wordIndex, word] of words.entries()) {
          captionWords.push({
            text: word,
            startMs: Math.round(clock + wordIndex * per),
            endMs: Math.round(clock + (wordIndex + 1) * per),
            timestampMs: null,
            confidence: null,
          })
        }
        clock += durationMs
      }

      const timeline = compileTimeline({
        brand: resolveBrandKit(await getChannelSettings(connection.db, FIRST_CHANNEL_ID)),
        paragraphs,
        slots: [
          {
            type: 'chart',
            startMs: 0,
            durationMs: paragraphs[0]!.durationMs,
            transition: 'cut',
            // Chart motion is owned by its reveal (decision 120).
            motion: { kind: 'static' },
            chart: {
              chartKind: 'line',
              series: [
                {
                  label: 'Share price',
                  unit: '\u20ac',
                  points: [
                    { x: 'Jun 17', y: 104.5 },
                    { x: 'Jun 22', y: 14.4 },
                    { x: 'Jun 26', y: 1.28 },
                  ],
                },
              ],
              dataRefs: ['01HQ00000000000000000000AA'],
              takeaway: 'Nine days. Ninety-nine percent gone.',
              reveal: 'draw-on',
            },
          },
          {
            type: 'map',
            startMs: paragraphs[0]!.durationMs,
            durationMs: paragraphs[1]!.durationMs,
            transition: 'dissolve',
            motion: { kind: 'static' },
            map: {
              locations: [
                { label: 'Munich', lat: 48.14, lon: 11.58 },
                { label: 'Manila', lat: 14.6, lon: 120.98 },
              ],
              route: true,
            },
          },
        ],
        music: null,
        captions: { words: captionWords, style: 'karaoke' },
        chapterMarking: 'cards',
        filmTitle: 'Fixture film',
      })

      const timelineRow = await insertTimeline(connection.db, {
        projectId: preview.id,
        json: timeline,
        s3Key: '',
      })
      await setTimelineKey(
        connection.db,
        timelineRow.id,
        `boom-busters/timelines/${preview.id}/v${timelineRow.version}.json`,
      )

      await setProjectStage(connection.db, preview.id, {
        stage: 'assembly',
        stageStatus: 'awaiting_review',
      })
      const previewRunId = await ensureRun(connection.db, {
        inngestRunId: '01E2ESETUP0000000000000003',
        functionName: 'assembly-runner',
        projectId: preview.id,
        stage: 'assembly',
      })
      await recordRunEvent(connection.db, {
        runId: previewRunId,
        kind: 'gate.opened',
        message: 'Preview ready \u00b7 v1 \u00b7 0m16s \u00b7 2 slots',
        data: { gate: 'preview' },
      })
      await setRunStatus(connection.db, previewRunId, 'awaiting_gate')

      // The finished master: the real 20-second fixture render, seeded as a
      // done renders row whose local:// key the file route serves.
      const master = renderFixtureMaster()
      const renderRow = await insertRender(connection.db, {
        projectId: preview.id,
        timelineVersion: timelineRow.version,
        kind: 'master',
        costUsd: '0',
      })
      mkdirSync(RENDER_LOCAL_DIR, { recursive: true })
      copyFileSync(master, path.join(RENDER_LOCAL_DIR, `${renderRow.id}.mp4`))
      await updateRender(connection.db, renderRow.id, {
        status: 'done',
        progressPct: 100,
        outputS3Key: `local://${renderRow.id}.mp4`,
        qcReport: { passed: true, integratedLufs: -14, issues: [] },
        startedAt: new Date(Date.now() - 3 * 60_000),
        completedAt: new Date(Date.now() - 60_000),
      })

      // A second film at the same gate with the same compiled timeline and
      // no render at all, so the stage defaults to the live preview and the
      // Player is rendered on the server by a fresh page load.
      const fresh = await createProjectFromCase(connection.db, {
        caseId: FIXTURE_CASE_ID,
        title: FRESH_PREVIEW_TITLE,
      })
      const freshTimeline = await insertTimeline(connection.db, {
        projectId: fresh.id,
        json: timeline,
        s3Key: '',
      })
      await setTimelineKey(
        connection.db,
        freshTimeline.id,
        `boom-busters/timelines/${fresh.id}/v${freshTimeline.version}.json`,
      )
      await setProjectStage(connection.db, fresh.id, {
        stage: 'assembly',
        stageStatus: 'awaiting_review',
      })
    }

    /**
     * 9. The publish flow (M7.7/M7.8): a project at the SHORTS stage with
     * everything the Publish screen composes from — three chapters (the
     * description's chapter block needs at least three stamps), a verified
     * sourced claim (the sources block), a compiled timeline, a finished
     * master, and two Shorts: one rendered with its related-link ticked
     * (schedulable), one unrendered (the not-ready reason). The spec drives
     * "Continue to Publish" itself — the handover is part of the flow under
     * test.
     */
    {
      const { compileTimeline } = await import('@boom-busters/timeline')
      const {
        getChannelSettings,
        insertRender,
        insertShort,
        insertTimeline,
        setTimelineKey,
        updateRender,
        updateShort,
      } = await import('@boom-busters/db')
      const { resolveBrandKit } = await import('@boom-busters/schemas')

      const publishText = [
        'The auditors signed the accounts for eighteen straight years.',
        'Nobody asked the obvious question about where the cash actually sat.',
        'By the time anyone did, the answer was that it had never existed.',
      ]
      const chapterTitles = ['The rise', 'The hole', 'The fall']

      const publish = await createProjectFromCase(connection.db, {
        caseId: FIXTURE_CASE_ID,
        title: PUBLISH_PROJECT_TITLE,
      })
      await saveDossier(connection.db, {
        projectId: publish.id,
        contentMd: '# Research behind the publishable master.',
        claims: [
          {
            text: 'The missing 1.9 billion euros never existed.',
            sourceUrl: 'https://example.com/e2e-ft-report',
            sourceType: 'major_outlet',
            confidence: 'sourced',
          },
        ],
      })
      const publishScript = await createScriptVersion(connection.db, publish.id)

      const paragraphs: {
        chapterId: string
        chapterIndex: number
        chapterTitle: string
        paragraphIndex: number
        r2Key: string
        durationMs: number
      }[] = []
      let clock = 0
      const slots: Parameters<typeof compileTimeline>[0]['slots'] = []
      let firstChapterId = ''

      for (const [chapterIndex, text] of publishText.entries()) {
        const chapter = await saveChapter(connection.db, {
          scriptId: publishScript.id,
          index: chapterIndex,
          title: chapterTitles[chapterIndex]!,
          contentMd: text,
          estRuntimeSec: 7,
        })
        if (chapterIndex === 0) firstChapterId = chapter.id
        const claimed = await claimTake(connection.db, {
          projectId: publish.id,
          chapterId: chapter.id,
          paragraphIndex: 0,
          idempotencyKey: takeIdempotencyKey({
            projectId: publish.id,
            chapterId: chapter.id,
            paragraphIndex: 0,
            text,
            voiceId: 'mock-narrator',
          }),
          provider: 'elevenlabs',
          voiceId: 'mock-narrator',
          builtFromScriptVersion: publishScript.version,
        })
        const durationMs = 6_000
        await storeTakeAudio(connection.db, claimed.take.id, {
          r2Key: mockVoiceTakeKey(claimed.take.id),
          durationMs,
          costUsd: 0.0009,
          waveform: Array.from({ length: 32 }, (_, i) => (i * 9 + chapterIndex * 7) % 100),
          speed: 1,
          source: {
            r2Key: mockVoiceTakeKey(claimed.take.id),
            durationMs,
            timings: null,
          },
        })
        paragraphs.push({
          chapterId: chapter.id,
          chapterIndex,
          chapterTitle: chapterTitles[chapterIndex]!,
          paragraphIndex: 0,
          r2Key: mockVoiceTakeKey(claimed.take.id),
          durationMs,
        })
        slots.push({
          type: 'map',
          startMs: clock,
          durationMs,
          transition: 'cut',
          motion: { kind: 'static' },
          map: {
            locations: [
              { label: 'Munich', lat: 48.14, lon: 11.58 },
              { label: 'Manila', lat: 14.6, lon: 120.98 },
            ],
            route: false,
          },
        })
        clock += durationMs
      }

      const publishTimeline = compileTimeline({
        brand: resolveBrandKit(await getChannelSettings(connection.db, FIRST_CHANNEL_ID)),
        paragraphs,
        slots,
        music: null,
        captions: { words: [], style: 'karaoke' },
        chapterMarking: 'cards',
        filmTitle: 'Fixture film',
      })
      const publishTimelineRow = await insertTimeline(connection.db, {
        projectId: publish.id,
        json: publishTimeline,
        s3Key: '',
      })
      await setTimelineKey(
        connection.db,
        publishTimelineRow.id,
        `boom-busters/timelines/${publish.id}/v${publishTimelineRow.version}.json`,
      )

      // The finished master (the cached 20-second fixture render again).
      const publishMaster = await insertRender(connection.db, {
        projectId: publish.id,
        timelineVersion: publishTimelineRow.version,
        kind: 'master',
        costUsd: '0',
      })
      copyFileSync(renderFixtureMaster(), path.join(RENDER_LOCAL_DIR, `${publishMaster.id}.mp4`))
      await updateRender(connection.db, publishMaster.id, {
        status: 'done',
        progressPct: 100,
        outputS3Key: `local://${publishMaster.id}.mp4`,
        qcReport: { passed: true, integratedLufs: -14, issues: [] },
        completedAt: new Date(Date.now() - 60_000),
      })

      // Short 1: rendered (the master's file as the honest mock stand-in,
      // decision 169) and related-link ticked — fully schedulable.
      const readyShort = await insertShort(connection.db, {
        projectId: publish.id,
        title: 'The auditors said yes for eighteen years (E2E)',
        segmentRef: { chapterId: firstChapterId, fromParagraph: 0, toParagraph: 0 },
      })
      const shortRender = await insertRender(connection.db, {
        projectId: publish.id,
        timelineVersion: publishTimelineRow.version,
        kind: 'short',
        shortId: readyShort.id,
        costUsd: '0',
      })
      copyFileSync(renderFixtureMaster(), path.join(RENDER_LOCAL_DIR, `${shortRender.id}.mp4`))
      await updateRender(connection.db, shortRender.id, {
        status: 'done',
        progressPct: 100,
        outputS3Key: `local://${shortRender.id}.mp4`,
        completedAt: new Date(Date.now() - 30_000),
      })
      await updateShort(connection.db, readyShort.id, {
        renderId: shortRender.id,
        relatedLinkChecked: true,
      })

      // Short 2: never rendered — the Publish screen must say so instead of
      // offering it a slot.
      await insertShort(connection.db, {
        projectId: publish.id,
        title: 'Where the cash never was (E2E)',
        segmentRef: { chapterId: firstChapterId, fromParagraph: 0, toParagraph: 0 },
      })

      await setProjectStage(connection.db, publish.id, {
        stage: 'shorts',
        stageStatus: 'awaiting_review',
      })
    }

    /**
     * A project parked at the playbook Shorts checkpoint: the long form is
     * finished (script with its outline, a master) and the stage waits at
     * phase `points` with proposal version 1. Three chapters, because a set
     * fails `talkingPointSetIssues` when one chapter leads more than two
     * points. No Inngest runs here, so the redo and the builds are seeded by
     * the spec as what the runners would have left (playbook-shorts.spec.ts).
     */
    {
      const { compileTimeline } = await import('@boom-busters/timeline')
      const {
        getChannelSettings,
        insertRender,
        insertTalkingPointSet,
        insertTimeline,
        setScriptOutline,
        setTimelineKey,
        updateRender,
      } = await import('@boom-busters/db')
      const { resolveBrandKit, talkingPointSetIssues } = await import('@boom-busters/schemas')

      const playbookText = [
        'The auditors signed the accounts for eighteen straight years.',
        'Nobody asked the obvious question about where the cash actually sat.',
        'By the time anyone did, the answer was that it had never existed.',
      ]
      const playbookChapters = ['The rise', 'The hole', 'The fall']

      const playbook = await createProjectFromCase(connection.db, {
        caseId: FIXTURE_CASE_ID,
        title: PLAYBOOK_SHORTS_TITLE,
      })
      await saveDossier(connection.db, {
        projectId: playbook.id,
        contentMd: '# Research behind the talking points.',
        claims: [],
      })
      const playbookScript = await createScriptVersion(connection.db, playbook.id)
      await setScriptOutline(connection.db, playbookScript.id, {
        chapters: playbookChapters.map((title) => ({
          title,
          beat: `${title}: what the auditors did, and what they never checked.`,
          targetWords: 900,
        })),
      })

      const playbookParagraphs: Parameters<typeof compileTimeline>[0]['paragraphs'] = []
      const playbookSlots: Parameters<typeof compileTimeline>[0]['slots'] = []
      let playbookClock = 0
      for (const [chapterIndex, text] of playbookText.entries()) {
        const chapter = await saveChapter(connection.db, {
          scriptId: playbookScript.id,
          index: chapterIndex,
          title: playbookChapters[chapterIndex]!,
          contentMd: text,
          estRuntimeSec: 7,
        })
        const claimed = await claimTake(connection.db, {
          projectId: playbook.id,
          chapterId: chapter.id,
          paragraphIndex: 0,
          idempotencyKey: takeIdempotencyKey({
            projectId: playbook.id,
            chapterId: chapter.id,
            paragraphIndex: 0,
            text,
            voiceId: 'mock-narrator',
          }),
          provider: 'elevenlabs',
          voiceId: 'mock-narrator',
          builtFromScriptVersion: playbookScript.version,
        })
        const durationMs = 6_000
        await storeTakeAudio(connection.db, claimed.take.id, {
          r2Key: mockVoiceTakeKey(claimed.take.id),
          durationMs,
          costUsd: 0.0009,
          waveform: Array.from({ length: 32 }, (_, i) => (i * 9 + chapterIndex * 7) % 100),
          speed: 1,
          source: {
            r2Key: mockVoiceTakeKey(claimed.take.id),
            durationMs,
            timings: null,
          },
        })
        playbookParagraphs.push({
          chapterId: chapter.id,
          chapterIndex,
          chapterTitle: playbookChapters[chapterIndex]!,
          paragraphIndex: 0,
          r2Key: mockVoiceTakeKey(claimed.take.id),
          durationMs,
        })
        playbookSlots.push({
          type: 'map',
          startMs: playbookClock,
          durationMs,
          transition: 'cut',
          motion: { kind: 'static' },
          map: {
            locations: [
              { label: 'Munich', lat: 48.14, lon: 11.58 },
              { label: 'Manila', lat: 14.6, lon: 120.98 },
            ],
            route: false,
          },
        })
        playbookClock += durationMs
      }

      const playbookTimeline = await insertTimeline(connection.db, {
        projectId: playbook.id,
        json: compileTimeline({
          brand: resolveBrandKit(await getChannelSettings(connection.db, FIRST_CHANNEL_ID)),
          paragraphs: playbookParagraphs,
          slots: playbookSlots,
          music: null,
          captions: { words: [], style: 'karaoke' },
          chapterMarking: 'cards',
          filmTitle: 'Fixture film',
        }),
        s3Key: '',
      })
      await setTimelineKey(
        connection.db,
        playbookTimeline.id,
        `boom-busters/timelines/${playbook.id}/v${playbookTimeline.version}.json`,
      )
      const playbookMaster = await insertRender(connection.db, {
        projectId: playbook.id,
        timelineVersion: playbookTimeline.version,
        kind: 'master',
        costUsd: '0',
      })
      copyFileSync(renderFixtureMaster(), path.join(RENDER_LOCAL_DIR, `${playbookMaster.id}.mp4`))
      await updateRender(connection.db, playbookMaster.id, {
        status: 'done',
        progressPct: 100,
        outputS3Key: `local://${playbookMaster.id}.mp4`,
        qcReport: { passed: true, integratedLufs: -14, issues: [] },
        completedAt: new Date(Date.now() - 60_000),
      })

      // Proposal version 1: three points, three different lead chapters, two
      // types. Ids are fixed so the spec can name them.
      const proposed = [
        {
          type: 'forensic-breakdown' as const,
          title: 'Eighteen clean audits',
          question: 'How did the auditors sign off eighteen years running?',
          payoff: 'They never tested the cash balances at all.',
          bridge: 'The long film walks through the year it all unravelled.',
          bridgeChapters: [2],
          sourceChapters: [0],
          hook: 'Eighteen years of clean accounts, and not one cash check.',
        },
        {
          type: 'contrarian-thesis' as const,
          title: 'The hole was never a theft',
          question: 'Was the missing money ever stolen in the first place?',
          payoff: 'It was never there, so nothing was taken.',
          bridge: 'The long film shows where the numbers came from.',
          bridgeChapters: [1],
          sourceChapters: [1],
          hook: 'You cannot steal a billion euros that never existed.',
        },
        {
          type: 'result-first' as const,
          title: 'The answer nobody wanted',
          question: 'What did the first person to ask about the cash find?',
          payoff: 'The accounts it sat in did not exist.',
          bridge: 'The long film follows the question to its end.',
          bridgeChapters: [0],
          sourceChapters: [2],
          hook: 'The cash was not missing. It was never anywhere.',
        },
      ].map((point, index) => ({
        ...point,
        hookFormula: '',
        // As the proposal runner records it for a film that does not explain.
        format: 'story' as const,
        id: `${PLAYBOOK_POINT_ID_PREFIX}${index + 1}`,
        order: index + 1,
      }))
      const issues = talkingPointSetIssues(proposed, playbookChapters.length)
      if (issues.length > 0) throw new Error(`the seeded talking points fail: ${issues.join('; ')}`)
      await insertTalkingPointSet(connection.db, {
        projectId: playbook.id,
        scriptVersion: playbookScript.version,
        points: proposed,
        note: null,
      })
      await setProjectStage(connection.db, playbook.id, {
        stage: 'shorts',
        stageStatus: 'awaiting_review',
        shortsPhase: 'points',
      })
    }
  } finally {
    await connection.sql.end({ timeout: 5 })
  }
}
