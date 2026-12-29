import {
  channelForProject,
  getProject,
  latestScriptParagraphSources,
  listCastMembers,
  listLogos,
  listProjectSets,
  listVoiceTakes,
  scriptableClaims,
} from '@boom-busters/db'
import { DirectorsBookSchema } from '@boom-busters/schemas'
import { NonRetriableError } from 'inngest'
import { db } from '@/lib/db'
import { timedParagraphs } from './shot-list'
import { toScriptClaim } from '@/lib/script-claim'

/**
 * Everything a re-plan plans against, read once per run inside its own step:
 * the case, the stored book, the timed narration, the claims in prompt order,
 * the cast, the film's rooms and the logo library. Shared by the
 * visuals-replanner and the stretch-replanner, so a stretch is planned under
 * exactly the context the whole plan was.
 */
export async function loadPlanInputs(projectId: string) {
  const project = await getProject(db, projectId)
  if (!project) throw new NonRetriableError(`Project ${projectId} no longer exists`)
  const book = DirectorsBookSchema.safeParse(project.direction)
  const sources = await latestScriptParagraphSources(db, projectId)
  const takes = await listVoiceTakes(db, projectId)
  const claims = await scriptableClaims(db, projectId)
  const cast = await listCastMembers(db, projectId)
  // Loaded once for the whole re-plan: the shot-list prompt lists the
  // film's rooms, and the craft notes count how often each is used.
  const sets = await listProjectSets(db, projectId)
  // The logo library (decision 268, Plan B), threaded exactly like `sets`.
  const { channelId, format, bible } = await channelForProject(db, projectId)
  const logos = await listLogos(db, channelId)
  return {
    shotHold: format.shotHold,
    // The painted medium's banned words reach the craft notes through this (a setup
    // saved before it existed has none, and reads as a photograph).
    medium: bible.medium,
    // Whether a cast real person may be drawn (decision 589).
    castMode: bible.castMode,
    caseTitle: project.title,
    direction: book.success ? book.data : null,
    chapters: sources.chapters.map((chapter) => ({ id: chapter.id, title: chapter.title })),
    paragraphs: timedParagraphs({
      chapters: sources.chapters,
      takes,
      wordsPerMinute: format.wordsPerMinute,
    }),
    claims: claims.map((claim) => toScriptClaim(claim)),
    // Who the producer has photographed (decision 253, amended). Their
    // prompts name them and carry no physical description, because the
    // photograph is the likeness.
    photographed: cast.filter((member) => member.photos.length > 0).map((member) => member.name),
    // The channel's recurring character, if the film's cast holds one: the shot list
    // shows it only where the narration means "you".
    protagonist: cast.find((member) => member.channelCharacterId)?.name,
    // Every member, photographed or not (decision 271): the Fix button
    // weighs an unphotographed person as a manual finding.
    cast: cast.map((member) => ({
      name: member.name,
      photographed: member.photos.length > 0,
    })),
    // The film's rooms: named, described and inventoried for the
    // shot-list prompt (decision 275), and counted by the craft notes
    // below (decision 264).
    sets: sets.map(({ name, look, layout, occupants }) => ({ name, look, layout, occupants })),
    logos: logos.map((row) => ({
      id: row.id,
      title: row.title ?? '',
      width: row.width,
      height: row.height,
    })),
  }
}
