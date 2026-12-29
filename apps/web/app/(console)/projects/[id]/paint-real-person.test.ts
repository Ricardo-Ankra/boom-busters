// @vitest-environment node

import {
  createCase,
  createChannel,
  createProjectFromCase,
  createScriptVersion,
  dismissCastMember,
  getShotSlot,
  insertCastMember,
  listCastMembers,
  listShotSlots,
  replaceShotList,
  requireTestDatabase,
  saveChapter,
  setCastPhotos,
  setProjectDirection,
  setSlotRefusal,
  setSlotResolution,
  setVisualsPhase,
  updateSlotBrief,
} from '@boom-busters/db'
import { mockDirectorsBook } from '@boom-busters/providers'
import { DEFAULT_SETTINGS, defaultFormat, EMPTY_BIBLE } from '@boom-busters/schemas'
import type { CastMode, StillBrief } from '@boom-busters/schemas'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as CastPortraits from '@/lib/cast-portraits'
import type * as Storage from '@/lib/storage'
import { db } from '@/lib/db'
import { depictedFrom } from '@/lib/still-prompt'
import { prepareStill, stillScopeForProject } from '@/lib/visual-assets'
import { visualsReviewModel } from '@/lib/visuals-review'
import { filmPeopleFor } from '@/lib/withheld'
import { paintRealPersonAction } from './visuals-actions'

/**
 * "Paint <name> as a cast member" (decision 589) against the test database.
 * The session, Inngest, R2 and the portrait generator are stand-ins.
 */

vi.mock('@/auth', () => ({ auth: async () => ({ user: { email: 'owner@example.com' } }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
const inngest = vi.hoisted(() => ({ send: vi.fn() }))
vi.mock('@/inngest/client', () => ({
  inngest: { send: (...args: unknown[]) => inngest.send(...args) },
}))
vi.mock('@/inngest/lib/still-batches', () => ({ batchService: vi.fn() }))
const storage = vi.hoisted(() => ({ configured: true }))
vi.mock('@/lib/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof Storage>()),
  storageConfigured: () => storage.configured,
  putObject: async (key: string) => ({ key }),
  deleteObject: async () => undefined,
  presignGet: async (key: string) => `https://r2.example/${key}`,
}))
const portraits = vi.hoisted(() => ({ generate: vi.fn() }))
vi.mock('@/lib/cast-portraits', async (importOriginal) => ({
  ...(await importOriginal<typeof CastPortraits>()),
  generatePortraitCandidates: portraits.generate,
}))

const NAME = 'Thomas Gilovich'
const ASKED = `A real portrait or lecture picture of ${NAME}, plain and factual.`
const PORTRAIT = {
  sourceUrl: `data:image/png;base64,${Buffer.from('a-portrait').toString('base64')}`,
  width: 1024,
  height: 1024,
}
const PHOTO = {
  r2Key: 'k',
  contentHash: 'c'.repeat(64),
  mimeType: 'image/png' as const,
  width: 1,
  height: 1,
  view: 'front' as const,
  origin: 'generated' as const,
}

const describeDb = requireTestDatabase() ? describe : describe.skip

describeDb('painting a held real person (decision 589)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('MOCK_PROVIDERS', '1')
    storage.configured = true
    inngest.send.mockResolvedValue(undefined)
    portraits.generate.mockResolvedValue([PORTRAIT])
  })

  async function film(options: { castMode?: CastMode; prompt?: string } = {}) {
    const prompt = options.prompt ?? ASKED
    const channel = await createChannel(db, {
      name: 'Paint a person',
      handle: null,
      slug: `paint-${Math.random().toString(36).slice(2, 10)}`,
      settings: DEFAULT_SETTINGS,
      bible: {
        ...EMPTY_BIBLE,
        language: 'en',
        medium: 'painting',
        castMode: options.castMode ?? 'invented',
        formats: [defaultFormat('Main')],
      },
    })
    const kase = await createCase(db, {
      title: 'Embarrassing',
      category: 'collapse',
      channelId: channel.id,
    })
    const project = await createProjectFromCase(db, { caseId: kase.id, title: 'Embarrassing' })
    await setProjectDirection(db, project.id, {
      ...mockDirectorsBook({ caseTitle: 'Embarrassing', chapterCount: 1 }),
      characters: [],
      principals: ['Dr. Thomas Gilovich', 'Kenneth Savitsky'].map((name) => ({
        name,
        role: 'psychologist who ran the study',
        depiction: 'archival-only' as const,
        identityString: 'Archival photographs only.',
        guardrail: 'None.',
      })),
    })
    const script = await createScriptVersion(db, project.id)
    const chapter = await saveChapter(db, {
      scriptId: script.id,
      index: 0,
      title: 'One',
      contentMd: 'Gilovich ran it.',
      estRuntimeSec: 6,
    })
    const brief: StillBrief = {
      type: 'still',
      coversText: 'Gilovich ran it.',
      description: prompt,
      shotSize: 'medium',
      motion: { kind: 'static' },
      transition: 'cut',
      prompt,
    }
    await replaceShotList(db, project.id, [
      { chapterId: chapter.id, index: 0, type: 'still', brief, startMs: 0, durationMs: 6000 },
    ])
    const [slot] = await listShotSlots(db, project.id)
    await setSlotResolution(db, slot!.id, { candidates: [], status: 'placeholder' })
    await setSlotRefusal(db, slot!.id, {
      reason: `${NAME} is a real person, and this film never draws them`,
      at: new Date().toISOString(),
      withheld: true,
    })
    await setVisualsPhase(db, project.id, 'board')
    return { projectId: project.id, slotId: slot!.id, brief }
  }

  const paintable = async (projectId: string) =>
    (await visualsReviewModel(db, projectId))!.chapters.flatMap((chapter) => chapter.slots)[0]!
      .paintable

  it('casts and paints them as a real person, rewrites the shot and fetches it', async () => {
    const { projectId, slotId } = await film()
    expect((await filmPeopleFor(projectId)).withheld).toEqual([NAME, 'Kenneth Savitsky'])
    expect(await paintable(projectId)).toMatchObject({ name: NAME, hasPortrait: false })

    expect(await paintRealPersonAction(projectId, slotId)).toEqual({ ok: true })

    const [member] = await listCastMembers(db, projectId)
    expect(member).toMatchObject({
      name: NAME,
      kind: 'real',
      role: 'psychologist who ran the study',
      identityString: 'psychologist who ran the study, an adult in everyday professional clothing',
    })
    expect(member!.photos).toHaveLength(1)
    const slot = await getShotSlot(db, slotId)
    expect(slot).toMatchObject({ refusal: null, brief: { depicts: [NAME] } })
    expect((slot!.brief as StillBrief).prompt).not.toMatch(/real portrait/)
    expect(inngest.send).toHaveBeenCalledTimes(1)
    // Nobody else is let through.
    expect((await filmPeopleFor(projectId)).withheld).toEqual(['Kenneth Savitsky'])
  })

  it('fetches nothing while the plan is still being reviewed', async () => {
    const { projectId, slotId } = await film()
    await setVisualsPhase(db, projectId, 'plan')
    expect(await paintRealPersonAction(projectId, slotId)).toEqual({ ok: true })
    expect((await getShotSlot(db, slotId))?.refusal).toBeNull()
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('leaves out a second held person instead of casting them too', async () => {
    const { projectId, slotId } = await film({ prompt: `${NAME} and Kenneth Savitsky at a desk.` })
    expect(await paintRealPersonAction(projectId, slotId)).toEqual({ ok: true })
    expect((await listCastMembers(db, projectId)).map((member) => member.name)).toEqual([NAME])
    const brief = (await getShotSlot(db, slotId))!.brief as StillBrief
    expect(brief.depicts).toEqual([NAME])
    expect(brief.prompt).not.toContain('Savitsky')
  })

  it('keeps the shot held when the portrait fails, and a second press finishes it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { projectId, slotId, brief } = await film()
    portraits.generate.mockRejectedValueOnce(new Error('The model is busy.'))
    const failed = await paintRealPersonAction(projectId, slotId)
    expect(failed.ok).toBe(false)
    expect(failed.error).toContain('The model is busy.')
    expect(await getShotSlot(db, slotId)).toMatchObject({ refusal: { withheld: true }, brief })
    expect((await filmPeopleFor(projectId)).withheld).toContain(NAME)

    expect(await paintRealPersonAction(projectId, slotId)).toEqual({ ok: true })
    expect(await listCastMembers(db, projectId)).toHaveLength(1)
  })

  it('brings back someone the owner had removed from the cast', async () => {
    const { projectId, slotId } = await film()
    const member = await insertCastMember(db, { projectId, name: NAME, role: 'psychologist' })
    await dismissCastMember(db, member.id)
    expect(await paintRealPersonAction(projectId, slotId)).toEqual({ ok: true })
    expect((await listCastMembers(db, projectId))[0]!.photos).toHaveLength(1)
  })

  it('uses the name the cast has, so the portrait travels with the shot', async () => {
    const { projectId, slotId } = await film()
    const member = await insertCastMember(db, {
      projectId,
      name: `Dr. ${NAME}`,
      role: 'psychologist',
      identityString: 'Archival photographs only.',
    })
    expect(await paintRealPersonAction(projectId, slotId)).toEqual({ ok: true })
    const cast = await listCastMembers(db, projectId)
    expect(cast).toHaveLength(1)
    // Never painted from "archival photographs only".
    expect(cast[0]!.identityString).toBe('psychologist, an adult in everyday professional clothing')
    const brief = (await getShotSlot(db, slotId))!.brief as StillBrief
    expect(depictedFrom(brief, cast).map((shown) => shown.id)).toEqual([member.id])
  })

  it('casts the person alone when the cast has them in a group', async () => {
    const { projectId, slotId } = await film()
    const group = await insertCastMember(db, {
      projectId,
      name: `${NAME} and Kenneth Savitsky`,
      role: 'psychologists',
    })
    await setCastPhotos(db, group.id, [PHOTO])
    // One portrait is not the face of two people.
    expect((await filmPeopleFor(projectId)).withheld).toEqual([NAME, 'Kenneth Savitsky'])
    expect(await paintRealPersonAction(projectId, slotId)).toEqual({ ok: true })
    expect((await filmPeopleFor(projectId)).withheld).toEqual(['Kenneth Savitsky'])
  })

  it('sends no still that names a painted person without listing them', async () => {
    const { projectId, brief } = await film()
    const member = await insertCastMember(db, { projectId, name: NAME, role: 'psychologist' })
    await setCastPhotos(db, member.id, [PHOTO])
    const scope = await stillScopeForProject(projectId)
    const lectern = { ...brief, prompt: 'Gilovich at a lectern.' }
    await expect(prepareStill(lectern, scope)).rejects.toThrow('does not list')
    const listed = await prepareStill({ ...lectern, depicts: [NAME] }, scope)
    expect(listed.castNames).toEqual([NAME])
  })

  it('buys no second portrait for someone already painted', async () => {
    const { projectId, slotId } = await film()
    const member = await insertCastMember(db, { projectId, name: NAME, role: 'psychologist' })
    await setCastPhotos(db, member.id, [PHOTO])
    expect(await paintable(projectId)).toMatchObject({ name: NAME, hasPortrait: true })
    expect(await paintRealPersonAction(projectId, slotId)).toEqual({ ok: true })
    expect(portraits.generate).not.toHaveBeenCalled()
  })

  it('leaves a shot alone that was edited while the portrait was painted', async () => {
    const { projectId, slotId, brief } = await film()
    const edited = { ...brief, prompt: 'An empty lecture hall.' }
    portraits.generate.mockImplementationOnce(async () => {
      await updateSlotBrief(db, slotId, edited)
      return [PORTRAIT]
    })
    expect((await paintRealPersonAction(projectId, slotId)).error).toContain('left as it is')
    expect((await getShotSlot(db, slotId))?.brief).toEqual(edited)
    expect(inngest.send).not.toHaveBeenCalled()
  })

  it('changes nothing with nowhere to keep a portrait', async () => {
    const { projectId, slotId } = await film()
    storage.configured = false
    expect((await paintRealPersonAction(projectId, slotId)).ok).toBe(false)
    expect(await listCastMembers(db, projectId)).toHaveLength(0)
  })

  it('stays held in a real-cast film, photographed or not', async () => {
    const { projectId, slotId } = await film({ castMode: 'real' })
    const member = await insertCastMember(db, { projectId, name: NAME, role: 'psychologist' })
    await setCastPhotos(db, member.id, [PHOTO])
    expect((await filmPeopleFor(projectId)).withheld).toContain(NAME)
    expect(await paintable(projectId)).toBeNull()
    expect((await paintRealPersonAction(projectId, slotId)).ok).toBe(false)
  })
})
