import { getDossier } from '@boom-busters/db'
import { sceneLines } from '@boom-busters/providers'
import { db } from '@/lib/db'

/**
 * What the dossier holds that a script may state: the scene lines, and the
 * cast's names and roles, each as one line of text. One read.
 */
export async function dossierSources(
  projectId: string,
): Promise<{ scenes: string[]; cast: string[] }> {
  const dossier = await getDossier(db, projectId)
  if (!dossier) return { scenes: [], cast: [] }
  return {
    scenes: sceneLines({ research: dossier.research, contentMd: dossier.contentMd }),
    cast: (dossier.research?.brief.cast ?? []).map((person) => `${person.name}, ${person.role}`),
  }
}

/**
 * The dossier's scenes, read inside the step or action that builds the request.
 * A project with no dossier has none.
 */
export async function scenesForProject(projectId: string): Promise<string[]> {
  return (await dossierSources(projectId)).scenes
}
