import { DEMAND_CHECKS_MAX, DemandCheckSchema } from '@boom-busters/schemas'
import type { DemandCheck } from '@boom-busters/schemas'
import { eq, sql } from 'drizzle-orm'
import type { Database } from './client'
import { projects } from './schema'

/**
 * Puts a re-check at the front of the project's list and keeps the newest
 * `DEMAND_CHECKS_MAX`. One statement, so concurrent clicks cannot lose a check.
 * A stored value that is not a list starts a fresh one; an entry that no longer
 * reads is skipped when listing and falls off the end as new checks arrive.
 */
export async function addDemandCheck(
  db: Database,
  projectId: string,
  check: DemandCheck,
): Promise<void> {
  await db.execute(sql`
    update projects set demand_checks = (
      select coalesce(jsonb_agg(e order by ord), '[]'::jsonb)
      from jsonb_array_elements(
        jsonb_build_array(${JSON.stringify(check)}::jsonb) ||
        case when jsonb_typeof(demand_checks) = 'array' then demand_checks else '[]'::jsonb end
      ) with ordinality as t(e, ord)
      where ord <= ${DEMAND_CHECKS_MAX}
    ), updated_at = now()
    where id = ${projectId}
  `)
}

/** The project's re-checks, newest first; empty when none, unknown project or unreadable. */
export async function listDemandChecks(db: Database, projectId: string): Promise<DemandCheck[]> {
  const [row] = await db
    .select({ demandChecks: projects.demandChecks })
    .from(projects)
    .where(eq(projects.id, projectId))
  // Element by element, so one unreadable check hides only itself.
  const stored: unknown = row?.demandChecks
  return (Array.isArray(stored) ? stored : []).flatMap((entry: unknown) => {
    const parsed = DemandCheckSchema.safeParse(entry)
    return parsed.success ? [parsed.data] : []
  })
}
