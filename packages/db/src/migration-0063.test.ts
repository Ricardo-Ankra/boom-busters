import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Migration 0063 removes what the line-up replaced: the four columns a
 * thumbnail carried for the old approve step, and the three draft keys that
 * held a master's title options. It adds nothing, so `drizzle-kit generate`
 * needs no answer to a created-or-renamed question.
 */

const migration = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), '../drizzle/0063_line_up_cleanup.sql'),
  'utf8',
)
const statements = migration
  .split('--> statement-breakpoint')
  .map((s) => s.trim())
  .filter((s) => s.length > 0)

describe('migration 0063', () => {
  it('drops the four columns', () => {
    for (const column of ['title', 'approved_at', 'result', 'watch_time_share']) {
      expect(migration).toContain(`ALTER TABLE "thumbnails" DROP COLUMN "${column}"`)
    }
  })

  it('strips the three draft keys', () => {
    expect(migration).toContain(
      `UPDATE "publish_records" SET "metadata" = "metadata" - 'titleOptions' - 'titleScores' - 'titleSlotMisses';`,
    )
  })

  it('strips the keys only after the columns are dropped, in their own statement', () => {
    const drops = statements
      .map((s, i) => (s.includes('DROP COLUMN') ? i : -1))
      .filter((i) => i >= 0)
    const update = statements.findIndex((s) => s.startsWith('UPDATE "publish_records"'))
    expect(drops).toHaveLength(4)
    expect(update).toBeGreaterThan(Math.max(...drops))
  })

  it('adds nothing', () => {
    expect(migration).not.toMatch(/ADD COLUMN/i)
    expect(migration).not.toMatch(/CREATE TABLE/i)
  })
})
