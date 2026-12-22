import { channelForProject } from '@boom-busters/db'
import { imageLookOf, styleKeyOf } from '@boom-busters/schemas'
import { db } from '@/lib/db'

/**
 * The style a film's portraits are drawn under now: its frozen bible's picture
 * and line, as `styleKeyOf` writes them. Null on a photograph channel, where a
 * portrait carries no key.
 */
export async function portraitStyleKey(projectId: string): Promise<string | null> {
  const { bible } = await channelForProject(db, projectId)
  return styleKeyOf(imageLookOf(bible))
}
