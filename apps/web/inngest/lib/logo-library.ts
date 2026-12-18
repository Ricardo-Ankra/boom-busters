import { channelForProject, listLogos } from '@boom-busters/db'
import { codeLogoLibrary } from '@boom-busters/schemas'
import { db } from '@/lib/db'

/**
 * Every mark in the channel's library by title, for the designs written as
 * code (decision 295): the code reads `props.logos[title]`, and nothing in it
 * says which titles, so the whole library rides along. The first mark stored
 * under a title wins, in `listLogos` order.
 */
export async function codeLogoLibraryFor(
  projectId: string,
): Promise<Map<string, { r2Key: string; width: number; height: number }>> {
  const logoLibrary = new Map<string, { r2Key: string; width: number; height: number }>()
  const { channelId } = await channelForProject(db, projectId)
  for (const [title, asset] of codeLogoLibrary(await listLogos(db, channelId))) {
    logoLibrary.set(title, { r2Key: asset.r2Key, width: asset.width, height: asset.height })
  }
  return logoLibrary
}
