import {
  claimTake,
  createCase,
  createChannel,
  createProjectFromCase,
  createScriptVersion,
  mockVoiceTakeKey,
  saveChapter,
  setProjectVoiceSpeed,
  storeTakeAudio,
} from '@boom-busters/db'
import type { Database } from '@boom-busters/db'
import {
  DEFAULT_SETTINGS,
  EMPTY_BIBLE,
  defaultFormat,
  takeIdempotencyKey,
} from '@boom-busters/schemas'
import { voiceKeyFacts } from '@/lib/voice-identity'

/**
 * A project with a script, one paragraph per entry of `takeSpeeds`, and a
 * current take for each stored at that speed. The takes carry the fingerprint
 * the review screen expects, so nothing reads as stale and the voice gate has
 * no blocker but the speed. The caller deletes the project.
 */
export async function narratedProject(
  db: Database,
  input: { formatSpeed: number; projectSpeed: number | null; takeSpeeds: number[] },
) {
  const channel = await createChannel(db, {
    name: 'Narrated',
    handle: null,
    slug: `narrated-${Math.random().toString(36).slice(2, 8)}`,
    settings: DEFAULT_SETTINGS,
    bible: { ...EMPTY_BIBLE, formats: [{ ...defaultFormat(), voiceSpeed: input.formatSpeed }] },
  })
  const kase = await createCase(db, { channelId: channel.id, title: 'N', category: 'con' })
  const created = await createProjectFromCase(db, { caseId: kase.id, title: 'Narrated project' })
  const projectId = created.id
  if (input.projectSpeed !== null) {
    await setProjectVoiceSpeed(db, projectId, input.projectSpeed, { resped: false })
  }

  const texts = input.takeSpeeds.map((_, index) => `Paragraph number ${index + 1} is here.`)
  const script = await createScriptVersion(db, projectId)
  const chapter = await saveChapter(db, {
    scriptId: script.id,
    index: 0,
    title: 'One',
    contentMd: texts.join('\n\n'),
    estRuntimeSec: 10,
  })

  const takeIds: string[] = []
  for (const [paragraphIndex, speed] of input.takeSpeeds.entries()) {
    const claimed = await claimTake(db, {
      projectId,
      chapterId: chapter.id,
      paragraphIndex,
      idempotencyKey: takeIdempotencyKey({
        projectId,
        chapterId: chapter.id,
        paragraphIndex,
        text: texts[paragraphIndex]!,
        ...voiceKeyFacts(DEFAULT_SETTINGS.tts),
      }),
      provider: DEFAULT_SETTINGS.tts.provider,
      voiceId: DEFAULT_SETTINGS.tts.voiceId,
      builtFromScriptVersion: script.version,
    })
    const key = mockVoiceTakeKey(claimed.take.id)
    await storeTakeAudio(db, claimed.take.id, {
      r2Key: key,
      durationMs: Math.round(3000 / speed),
      costUsd: 0,
      waveform: [0.5],
      speed,
      source: { r2Key: key, durationMs: 3000, timings: null },
    })
    takeIds.push(claimed.take.id)
  }

  return { projectId, chapterId: chapter.id, takeIds }
}
