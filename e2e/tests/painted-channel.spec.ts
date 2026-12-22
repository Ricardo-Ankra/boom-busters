import type { Database } from '@boom-busters/db'
import { expect, test, type Page } from '@playwright/test'
import { channelPath, signIn } from './fixtures'

/**
 * A painted channel with an invented cast and a recurring character (painted
 * medium design, 2026-12-10), driven through visible labelled buttons on a
 * channel of its own.
 *
 * The channel is created here, from a complete bible (the first channel's),
 * and dropped before and after the run, so the shared fixture channels are
 * never edited: other specs read them.
 *
 * R2 is blank on purpose in this suite (playwright.config.ts), so nothing here
 * can store a picture. That rules out choosing a candidate and seeding the
 * character into a film's cast; both are proven by the database tests
 * (`channel-character-actions.test.ts` for Use this one, `cast-seed` in
 * `apps/web/lib` for the film's copy and its channel tag). Drawing is pressed
 * for real and asserted as the honest refusal for lack of storage.
 *
 * No Inngest runs here either, so the board is written straight to the
 * database the way global setup writes the first channel's, from a project the
 * channel's saved bible froze; everything after it is read through the screens.
 *
 * Runs in order within this file (workers: 1): later tests need the state the
 * earlier ones leave.
 */
test.describe.configure({ mode: 'serial' })
test.setTimeout(180_000)

const SLUG = 'e2e-painted'
const NAME = 'Painted Channel'
const PROJECT_TITLE = 'A painted film with no stock (E2E)'
const bibleTab = channelPath('/settings?tab=bible', SLUG)
const brandKitTab = channelPath('/settings?tab=brand-kit', SLUG)

async function withDb<T>(work: (db: Database, channelId: string | null) => Promise<T>): Promise<T> {
  const { createDb } = await import('@boom-busters/db')
  const { e2eDatabaseUrl } = await import('../database')
  const connection = createDb(e2eDatabaseUrl(), { max: 1 })
  try {
    const [row] = await connection.sql<{ id: string }[]>`
      select id from channels where slug = ${SLUG}`
    return await work(connection.db, row?.id ?? null)
  } finally {
    await connection.sql.end({ timeout: 5 })
  }
}

/** Drops the channel and everything hanging off it; the foreign keys restrict, so order matters. */
async function dropChannel(): Promise<void> {
  const { createDb } = await import('@boom-busters/db')
  const { e2eDatabaseUrl } = await import('../database')
  const connection = createDb(e2eDatabaseUrl(), { max: 1 })
  try {
    const slug = SLUG
    await connection.sql`delete from projects where channel_id in (select id from channels where slug = ${slug})`
    await connection.sql`delete from cases where channel_id in (select id from channels where slug = ${slug})`
    await connection.sql`delete from channel_characters where channel_id in (select id from channels where slug = ${slug})`
    await connection.sql`delete from vidiq_credits where channel_id in (select id from channels where slug = ${slug})`
    await connection.sql`delete from bible_drafts where channel_id in (select id from channels where slug = ${slug})`
    await connection.sql`update channels set current_bible_id = null where slug = ${slug}`
    await connection.sql`delete from channel_bibles where channel_id in (select id from channels where slug = ${slug})`
    await connection.sql`delete from youtube_connections where channel_id in (select id from channels where slug = ${slug})`
    await connection.sql`delete from channels where slug = ${slug}`
  } finally {
    await connection.sql.end({ timeout: 5 })
  }
}

/** Puts a stand-in picture on the channel's character, or takes it off, so a draw has a source to read. */
async function setCharacterReference(on: boolean): Promise<void> {
  const { createDb } = await import('@boom-busters/db')
  const { e2eDatabaseUrl } = await import('../database')
  const connection = createDb(e2eDatabaseUrl(), { max: 1 })
  try {
    const reference = on
      ? JSON.stringify({
          r2Key: 'boom-busters/channels/none/characters/none/reference/stand-in.png',
          contentHash: 'a'.repeat(64),
          mimeType: 'image/png',
          width: 800,
          height: 1000,
          view: 'front',
          origin: 'uploaded',
        })
      : null
    await connection.sql`update channel_characters set reference = ${reference}::jsonb where channel_id in (select id from channels where slug = ${SLUG})`
  } finally {
    await connection.sql.end({ timeout: 5 })
  }
}

async function createPaintedChannel(): Promise<void> {
  await dropChannel()
  await withDb(async (db) => {
    const { createChannel } = await import('@boom-busters/db')
    const { DEFAULT_SETTINGS, FIRST_CHANNEL_BIBLE } = await import('@boom-busters/schemas')
    await createChannel(db, {
      name: NAME,
      handle: null,
      slug: SLUG,
      settings: DEFAULT_SETTINGS,
      bible: FIRST_CHANNEL_BIBLE,
    })
  })
}

async function openCard(page: Page, label: string): Promise<void> {
  const summary = page.locator('summary').filter({ hasText: label })
  const details = page.locator('details').filter({ has: summary })
  if ((await details.getAttribute('open')) === null) await summary.click()
}

async function save(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Saved as a new version').first()).toBeVisible({ timeout: 15_000 })
}

test.beforeAll(async () => {
  await createPaintedChannel()
})

test.afterAll(async () => {
  await dropChannel()
})

test.beforeEach(async ({ page }) => {
  await signIn(page)
})

test.describe('a painted channel', () => {
  test('Medium Painting and Cast Invented save, and the painted style line appears', async ({
    page,
  }) => {
    await page.goto(bibleTab)
    await openCard(page, 'Look')
    await page.getByRole('button', { name: 'Edit Look', exact: true }).click()

    // Under Photograph there is no painted line to write.
    await expect(page.getByLabel('Painted style')).toHaveCount(0)

    await page.getByLabel('Cast', { exact: true }).selectOption('invented')
    await page.getByLabel('Medium', { exact: true }).selectOption('painting')
    await expect(page.getByLabel('Painted style')).toBeVisible()
    await page.getByRole('button', { name: 'Done editing Look', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled({
      timeout: 15_000,
    })
    await save(page)
    await expect(page.getByText('Version 2 is what the channel runs on.')).toBeVisible({
      timeout: 15_000,
    })

    // It persisted: reopened, the saved values read back.
    await page.goto(bibleTab)
    await openCard(page, 'Look')
    await expect(page.getByText('Painting', { exact: true })).toBeVisible()
    await expect(page.getByText('Invented characters', { exact: true })).toBeVisible()
  })

  test('the primary format saves an opening pace of 90 / 2.5 / 4, and 181 is refused', async ({
    page,
  }) => {
    await page.goto(bibleTab)
    await openCard(page, 'Formats')
    await page.getByRole('button', { name: 'Edit Formats', exact: true }).click()

    const window = page.getByLabel('Opening window (seconds)')
    const opening = page.getByLabel('Opening shot length (seconds)')
    const body = page.getByLabel('Body shot length (seconds)')

    // Past the window's ceiling a plain range message appears beside the field.
    await expect(async () => {
      await window.fill('181')
      await expect(
        page.getByRole('alert').filter({ hasText: /Enter a number from 0 to 180/ }),
      ).toBeVisible({
        timeout: 3_000,
      })
    }).toPass({ timeout: 20_000 })
    await expect(async () => {
      await window.fill('90')
      await opening.fill('2.5')
      await body.fill('4')
      await expect(window).toHaveValue('90')
      await expect(opening).toHaveValue('2.5')
      await expect(body).toHaveValue('4')
    }).toPass({ timeout: 20_000 })
    await page.getByRole('button', { name: 'Done editing Formats', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled({
      timeout: 15_000,
    })
    await save(page)
    await expect(page.getByText('Version 3 is what the channel runs on.')).toBeVisible({
      timeout: 15_000,
    })
    await expect(page.getByText('2.5 s shots for the first 90 s')).toBeVisible()
  })

  test('the recurring character is created on its card, and Draw candidates says what is missing', async ({
    page,
  }) => {
    await page.goto(bibleTab)
    await openCard(page, 'Look')
    const card = page.getByRole('region', { name: 'Recurring character' })
    await expect(card.getByText('This channel has no recurring character yet.')).toBeVisible()

    await card.getByRole('button', { name: 'Add character' }).click()
    // The picture can be chosen in the form itself, before the character exists.
    await expect(card.getByRole('button', { name: 'Upload picture' })).toBeVisible()
    await card.getByLabel('Name', { exact: true }).fill('Mara')
    // The role is the card's own (decision 533): there is no field to fill.
    await expect(card.getByLabel('Role', { exact: true })).toHaveCount(0)
    await card
      .getByLabel('Look', { exact: true })
      .fill('A woman in her thirties, dark hair tied back, a grey wool coat.')
    await card.getByRole('button', { name: 'Save character' }).click()
    await expect(card.getByText('Mara', { exact: true })).toBeVisible({ timeout: 15_000 })

    // R2 is blank in this suite: the draw is refused in words, nothing is drawn.
    await card.getByRole('button', { name: 'Draw candidates' }).click()
    await expect(page.getByText('Photo uploads need R2 configured').first()).toBeVisible({
      timeout: 15_000,
    })
    await expect(card.getByRole('button', { name: /^Use candidate/ })).toHaveCount(0)

    // A picture of the character goes the same way without storage: refused in words.
    await expect(card.getByRole('button', { name: 'Upload picture' })).toBeVisible()
    await card.getByLabel('Picture of Mara').setInputFiles({
      name: 'mara.png',
      mimeType: 'image/png',
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    })
    await expect(page.getByText('Could not upload the picture').first()).toBeVisible({
      timeout: 15_000,
    })
  })

  test('the Look card offers the style picture buttons, and says in words why nothing is stored', async ({
    page,
  }) => {
    await page.goto(bibleTab)
    await openCard(page, 'Look')
    await expect(
      page.getByRole('button', { name: 'Upload style picture', exact: true }),
    ).toBeVisible()
    const draw = page.getByRole('button', { name: /^Draw style scenes/ })
    await expect(draw).toBeVisible()
    await expect(draw).toContainText('est. $0.42')
    await expect(page.getByRole('button', { name: 'Remove style picture' })).toHaveCount(0)
    await expect(
      page.getByText(
        "Every portrait, set and still on this channel is drawn in this picture's style. Use a scene with no people in it.",
      ),
    ).toBeVisible()

    // The character has no picture yet, so there is nothing to draw from.
    await draw.click()
    await expect(
      page.getByRole('alert').filter({
        hasText: 'Upload a style picture or a picture of the recurring character first.',
      }),
    ).toBeVisible({ timeout: 15_000 })

    // With a picture of the character on file there is a source, and R2 is blank:
    // the draw is refused for lack of storage, in words, and nothing is drawn.
    await setCharacterReference(true)
    try {
      await page.goto(bibleTab)
      await openCard(page, 'Look')
      await page.getByRole('button', { name: /^Draw style scenes/ }).click()
      await expect(
        page.getByRole('alert').filter({ hasText: 'Picture uploads need R2 configured' }),
      ).toBeVisible({ timeout: 15_000 })
      await expect(page.getByRole('button', { name: 'Use this one' })).toHaveCount(0)
    } finally {
      await setCharacterReference(false)
    }

    // An upload goes the same way: refused in words at the first step.
    await page.goto(bibleTab)
    await openCard(page, 'Look')
    await page.getByLabel('Style picture file').setInputFiles({
      name: 'style.png',
      mimeType: 'image/png',
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    })
    await expect(
      page.getByRole('alert').filter({ hasText: 'Picture uploads need R2 configured' }),
    ).toBeVisible({ timeout: 15_000 })
  })

  test('the Brand Kit tab offers the painted theme card and the Graphic ground, and Paper sticks', async ({
    page,
  }) => {
    await page.goto(brandKitTab)
    await expect(page.getByText('Match the painted look', { exact: true })).toBeVisible()
    const ground = page.getByLabel('Graphic ground', { exact: true })
    await expect(ground).toBeVisible()
    await expect(ground).toHaveValue('flat')

    await ground.selectOption('paper')
    await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible({ timeout: 15_000 })

    await page.goto(brandKitTab)
    await expect(page.getByLabel('Graphic ground', { exact: true })).toHaveValue('paper')
  })

  test('Propose says a picture of the character is needed first, with no storage', async ({
    page,
  }) => {
    await page.goto(brandKitTab)
    await page.getByRole('button', { name: /^Propose \(from about \$/ }).click()
    await expect(page.getByText('Upload a picture of the recurring character first.')).toBeVisible({
      timeout: 15_000,
    })
    await expect(page.getByRole('button', { name: 'Apply', exact: true })).toHaveCount(0)
  })

  test('a board on this channel offers no stock format on any slot', async ({ page }) => {
    // The project freezes the channel's saved bible (painting, invented), so
    // the project is made now, after the saves above.
    const projectId = await withDb(async (db, channelId) => {
      if (!channelId) throw new Error('the painted channel was not created')
      const {
        createCase,
        createProjectFromCase,
        saveDossier,
        createScriptVersion,
        saveChapter,
        replaceShotList,
        listShotSlots,
        setSlotResolution,
        setProjectStage,
        setVisualsPhase,
      } = await import('@boom-busters/db')

      const kase = await createCase(db, {
        channelId,
        title: PROJECT_TITLE,
        category: 'collapse',
        angle: 'A painted case, so the board has something to show.',
      })
      const project = await createProjectFromCase(db, { caseId: kase.id, title: PROJECT_TITLE })
      await saveDossier(db, {
        projectId: project.id,
        contentMd: '# Research for the painted board.',
        claims: [],
      })
      const script = await createScriptVersion(db, project.id)
      const text = 'You open the door and the room is empty. Nothing in it moves.'
      const chapter = await saveChapter(db, {
        scriptId: script.id,
        index: 0,
        title: 'The empty room',
        contentMd: text,
        estRuntimeSec: 12,
      })
      const common = { motion: { kind: 'static' as const }, transition: 'cut' as const }
      await replaceShotList(db, project.id, [
        {
          chapterId: chapter.id,
          index: 0,
          type: 'still',
          brief: {
            type: 'still',
            ...common,
            coversText: 'You open the door and the room is empty.',
            description: 'A doorway onto an empty room.',
            prompt: 'A doorway onto an empty room at dusk, painted.',
          },
          startMs: 0,
          durationMs: 6000,
        },
        {
          chapterId: chapter.id,
          index: 1,
          type: 'still',
          brief: {
            type: 'still',
            ...common,
            coversText: 'Nothing in it moves.',
            description: 'A still room, dust in the light.',
            prompt: 'Dust hanging in a shaft of light, painted.',
          },
          startMs: 6000,
          durationMs: 6000,
        },
      ])
      for (const slot of await listShotSlots(db, project.id)) {
        await setSlotResolution(db, slot.id, {
          candidates: [],
          status: 'resolved',
          answered: { brief: slot.brief, route: slot.route },
        })
      }
      await setProjectStage(db, project.id, { stage: 'visuals', stageStatus: 'awaiting_review' })
      await setVisualsPhase(db, project.id, 'board')
      return project.id
    })

    await page.goto(`/projects/${projectId}`)
    await expect(page.getByRole('list', { name: 'Filmstrip' })).toBeVisible({ timeout: 30_000 })

    // Every slot's format group offers the painted formats and never stock.
    const groups = page.getByRole('group', { name: 'Slot format' })
    await expect(groups.first()).toBeVisible()
    for (const group of await groups.all()) {
      await expect(group.getByRole('button', { name: 'AI image' })).toBeVisible()
      await expect(group.getByRole('button', { name: /^stock$/i })).toHaveCount(0)
    }
    await expect(page.getByRole('button', { name: /^stock$/i })).toHaveCount(0)
  })
})
