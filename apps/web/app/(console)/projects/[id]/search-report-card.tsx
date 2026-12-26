'use client'

import * as React from 'react'
import { useRouter } from 'next/navigation'
import {
  CHECKPOINTS,
  holdSec,
  normaliseTerm,
  OUTCOME_COPY,
  REPORT_LAG_DAYS,
} from '@boom-busters/schemas'
import type { BaselineBasis, Checkpoint, SearchReport } from '@boom-busters/schemas'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import type { SearchReportsModel } from '@/lib/publish-review'
import { AskButton } from './publish/action-bar'
import type { StepProps } from './publish/step'
import {
  addTermToKeywordsAction,
  checkRankAction,
  dismissTermAction,
} from './search-report-actions'

/**
 * The Search report card on the publish screen: what YouTube search did for
 * the master, frozen at day 7, 28 and 90, or live as of the latest snapshot.
 * The live view judges nothing, so it carries no verdict. Every action is a
 * visible labelled button.
 */

/** VidIQ's price for the one search a rank check buys. */
const RANK_CREDITS = 5
const DAY_MS = 86_400_000

type View = Checkpoint | 'latest'

const number = (n: number): string => n.toLocaleString('en-US')
const percent = (ratio: number): string => `${Math.round(ratio * 100)}%`
const one = (n: number): string => (Math.round(n * 10) / 10).toLocaleString('en-US')

/** A day as the rest of the screen words it, fixed so the server and browser agree. */
function dayLabel(moment: Date | string): string {
  return new Date(moment).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

/** The day a checkpoint's report is fetched: publish day, plus N, plus the lag. */
function dueLabel(publishedAt: string | null | undefined, checkpoint: Checkpoint): string {
  if (!publishedAt) return 'Not due yet'
  const published = new Date(publishedAt)
  const start = Date.UTC(
    published.getUTCFullYear(),
    published.getUTCMonth(),
    published.getUTCDate(),
  )
  return `Due ${dayLabel(new Date(start + (checkpoint + REPORT_LAG_DAYS) * DAY_MS))}`
}

function basisWords(baseline: { basis: BaselineBasis; count?: number | undefined }): string {
  const { basis, count } = baseline
  if (basis === 'band') {
    return count === undefined
      ? 'against videos of similar length'
      : `against ${count} videos of similar length`
  }
  if (basis === 'channel') {
    return count === undefined
      ? 'against all earlier videos'
      : `against all ${count} earlier videos`
  }
  return "against this video's own average"
}

function rankWords(keyword: string, position: number | null): string {
  return position === null
    ? `Not in the top 10 for ${keyword}`
    : `Ranked ${position} for ${keyword}`
}

/** Why a frozen report has no day-28 rank, in plain words. */
function rankSkippedWords(reason: string): string {
  if (reason === 'credit cap') return 'Rank not checked: the monthly VidIQ credit cap was reached'
  if (reason === 'rank check failed') return 'Rank not checked: the check failed'
  if (reason === 'too late for a day-28 rank') {
    return 'Rank not checked: the report was made too late for a day-28 rank'
  }
  return `Rank not checked: ${reason}`
}

const GROUPS = [
  { bucket: 'target', title: 'The target' },
  { bucket: 'researched', title: 'Researched terms' },
  { bucket: 'unresearched', title: 'Unresearched terms' },
  { bucket: 'unmatched', title: 'Not matched to the research' },
] as const

export function SearchReportCard({
  projectId,
  reports,
  live,
  runner,
  disabled,
}: Pick<StepProps, 'live' | 'runner' | 'disabled'> & {
  projectId: string
  reports: SearchReportsModel
}) {
  const router = useRouter()
  const frozenAt = (checkpoint: Checkpoint) =>
    reports.frozen.find((report) => report.checkpoint === checkpoint)
  const [view, setView] = React.useState<View>(() => (frozenAt(28) ? 28 : 'latest'))
  const [busy, setBusy] = React.useState<string | null>(null)
  const [notes, setNotes] = React.useState<Record<string, { text: string; error: boolean }>>({})
  const [hidden, setHidden] = React.useState<ReadonlySet<string>>(new Set())
  const [fresh, setFresh] = React.useState<{ keyword: string; position: number | null } | null>(
    null,
  )

  if (reports.live === null && reports.frozen.length === 0) return null

  const report = view === 'latest' ? reports.live : (frozenAt(view) ?? null)
  const dismissed = new Set(reports.dismissed)
  const keyOf = (term: string) => normaliseTerm(term, reports.language).join(' ')
  const isHidden = (term: string) => dismissed.has(keyOf(term)) || hidden.has(keyOf(term))

  const runAdd = async (term: string) => {
    setBusy(`add:${term}`)
    try {
      const result = await addTermToKeywordsAction(projectId, term)
      setNotes((prev) => ({
        ...prev,
        [term]: result.ok
          ? { text: result.message ?? 'Added.', error: false }
          : { text: result.error ?? 'That did not work.', error: true },
      }))
      if (result.ok) router.refresh()
    } finally {
      setBusy(null)
    }
  }

  const runDismiss = async (term: string) => {
    setBusy(`dismiss:${term}`)
    try {
      const result = await dismissTermAction(projectId, term)
      if (result.ok) {
        setHidden((prev) => new Set(prev).add(keyOf(term)))
        router.refresh()
      } else {
        setNotes((prev) => ({
          ...prev,
          [term]: { text: result.error ?? 'That did not work.', error: true },
        }))
      }
    } finally {
      setBusy(null)
    }
  }

  const runRank = () =>
    runner.act(
      async () => {
        const result = await checkRankAction(projectId)
        if (!result.ok || result.keyword === undefined) {
          return { ok: false, error: result.error ?? 'That did not work.' }
        }
        setFresh({ keyword: result.keyword, position: result.position ?? null })
        return { ok: true }
      },
      'Rank checked',
      'check-rank',
    )

  const verdict = (() => {
    if (view !== 'latest') {
      if (!report) return null
      return OUTCOME_COPY[report.outcome]
    }
    return reports.frozen.length === 0
      ? { label: 'Too early to judge', advice: 'The live numbers are shown meanwhile.' }
      : {
          label: 'Live numbers, not a verdict',
          advice: 'These run from the publish day to today. The frozen days carry the verdicts.',
        }
  })()

  return (
    <Card>
      <CardHeader>
        <CardTitle>Search report</CardTitle>
        <CardDescription>
          What YouTube search did for this video, at day 7, 28 and 90 after it went public.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Report day">
          {CHECKPOINTS.map((checkpoint) => {
            const frozen = frozenAt(checkpoint)
            return (
              <Button
                key={checkpoint}
                variant={view === checkpoint ? 'selected' : 'outline'}
                aria-pressed={view === checkpoint}
                disabled={!frozen}
                title={frozen ? undefined : dueLabel(reports.publishedAt, checkpoint)}
                onClick={() => setView(checkpoint)}
              >
                {`Day ${checkpoint}`}
              </Button>
            )
          })}
          <Button
            variant={view === 'latest' ? 'selected' : 'outline'}
            aria-pressed={view === 'latest'}
            onClick={() => setView('latest')}
          >
            Latest
          </Button>
        </div>

        {report === null ? (
          <p className="text-[13px] text-[var(--color-text-muted)]">
            There are no search numbers for this view yet.
          </p>
        ) : (
          <ReportBody
            report={report}
            verdict={verdict}
            frozenView={view !== 'latest'}
            isHidden={isHidden}
            notes={notes}
            busy={busy}
            onAdd={(term) => void runAdd(term)}
            onDismiss={(term) => void runDismiss(term)}
          />
        )}

        <div className="flex flex-col gap-2 border-t border-[var(--color-border)] pt-3">
          <RankBlock
            report={report}
            reports={reports}
            fresh={fresh}
            live={live}
            runner={runner}
            disabled={disabled || busy !== null}
            onCheck={runRank}
          />
        </div>
      </CardContent>
    </Card>
  )
}

function ReportBody({
  report,
  verdict,
  frozenView,
  isHidden,
  notes,
  busy,
  onAdd,
  onDismiss,
}: {
  report: SearchReport
  verdict: { label: string; advice: string } | null
  frozenView: boolean
  isHidden: (term: string) => boolean
  notes: Record<string, { text: string; error: boolean }>
  busy: string | null
  onAdd: (term: string) => void
  onDismiss: (term: string) => void
}) {
  const holdBase = report.baselines.searchHoldSec.value
  const held = (hold: number | null): boolean =>
    holdBase !== null && hold !== null && hold >= report.thresholds.holdRatio * holdBase
  const overallHold = (() => {
    let views = 0
    let seconds = 0
    for (const bucket of Object.values(report.buckets)) {
      if (bucket.holdSec === null) continue
      views += bucket.views
      seconds += bucket.views * bucket.holdSec
    }
    return views > 0 ? seconds / views : null
  })()
  const muted = 'text-[12px] text-[var(--color-text-muted)]'

  return (
    <>
      <div className="flex flex-col gap-1">
        {verdict ? (
          <>
            <p className="text-[15px] font-semibold text-[var(--color-text-primary)]">
              {verdict.label}
            </p>
            <p className="text-[13px] text-[var(--color-text-secondary)]">{verdict.advice}</p>
          </>
        ) : null}
        <p className={muted}>
          {`${report.range.start} to ${report.range.end} · ${number(report.views)} views`}
          {report.matching === 'deterministic-only'
            ? ' · The terms were matched by words only, because the model call failed.'
            : null}
        </p>
      </div>

      <div className="flex flex-col gap-1">
        <p className="text-[13px] text-[var(--color-text-primary)]">
          {report.searchShare === null
            ? 'Search share: not known yet'
            : `Search share: ${percent(report.searchShare)} (${number(report.searchViews)} of ${number(report.views)} views)`}
        </p>
        {report.targetKeyword ? (
          <p className={muted}>{`Target keyword: ${report.targetKeyword}`}</p>
        ) : (
          <p className={muted}>This video has no researched target keyword.</p>
        )}
      </div>

      {GROUPS.map(({ bucket, title }) => {
        const rows = report.terms.filter((row) => row.bucket === bucket && !isHidden(row.term))
        if (rows.length === 0) return null
        return (
          <div key={bucket} className="flex flex-col gap-1.5">
            <p className="text-[12px] font-semibold text-[var(--color-text-secondary)]">
              {title}
              <span className="font-normal text-[var(--color-text-muted)]">
                {` · ${number(report.buckets[bucket].views)} views`}
                {report.buckets[bucket].holdSec === null
                  ? ''
                  : ` · ${number(Math.round(report.buckets[bucket].holdSec as number))} s hold`}
              </span>
            </p>
            <ul className="flex flex-col gap-1.5">
              {rows.map((row) => {
                const hold = holdSec(row.views, row.minutes)
                const offer = frozenView && bucket === 'unresearched' && held(hold)
                const note = notes[row.term]
                return (
                  <li
                    key={row.term}
                    className="flex flex-col gap-1 rounded-[8px] border border-[var(--color-border)] p-2"
                  >
                    <p className="text-[13px] text-[var(--color-text-primary)]">
                      <span className="font-medium">{row.term}</span>
                      <span className="text-[var(--color-text-muted)]">
                        {` · ${number(row.views)} views`}
                        {hold === null ? '' : ` · ${number(Math.round(hold))} s hold`}
                      </span>
                    </p>
                    {row.reason ? <p className={muted}>{row.reason}</p> : null}
                    {offer ? (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="outline"
                          busy={busy === `add:${row.term}`}
                          disabled={busy !== null}
                          onClick={() => onAdd(row.term)}
                        >
                          Add to channel keywords
                        </Button>
                        <Button
                          variant="ghost"
                          busy={busy === `dismiss:${row.term}`}
                          disabled={busy !== null}
                          onClick={() => onDismiss(row.term)}
                        >
                          Not for us
                        </Button>
                      </div>
                    ) : null}
                    {note ? (
                      <p
                        role={note.error ? 'alert' : 'status'}
                        className={
                          note.error
                            ? 'text-[12px] text-[var(--color-danger)]'
                            : 'text-[12px] text-[var(--color-text-secondary)]'
                        }
                      >
                        {note.text}
                      </p>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          </div>
        )
      })}
      <p className={muted}>
        YouTube lists the top 25 search terms and hides rare ones, so the terms here are not all of
        the search views.
      </p>

      <div className="flex flex-col gap-1.5">
        <p className="text-[12px] font-semibold text-[var(--color-text-secondary)]">Delivery</p>
        <DeliveryRow
          label="Search hold (search viewers)"
          value={overallHold === null ? 'not known yet' : `${number(Math.round(overallHold))} s`}
          baseline={
            holdBase === null
              ? null
              : `${number(Math.round(holdBase))} s, ${basisWords(report.baselines.searchHoldSec)}`
          }
        />
        <DeliveryRow
          label="Early drop (all viewers)"
          value={report.earlyDrop === null ? 'not known yet' : percent(report.earlyDrop)}
          baseline={
            report.baselines.earlyDrop.value === null || report.baselines.earlyDrop.basis === 'own'
              ? null
              : `${percent(report.baselines.earlyDrop.value)}, ${basisWords(report.baselines.earlyDrop)}`
          }
        />
        <DeliveryRow
          label="Subscribers per 1,000 views (whole video)"
          value={
            report.engagement.subscribersPer1k === null
              ? 'not known yet'
              : one(report.engagement.subscribersPer1k)
          }
          baseline={
            report.baselines.subscribersPer1k.value === null ||
            report.baselines.subscribersPer1k.basis === 'own'
              ? null
              : `${one(report.baselines.subscribersPer1k.value)}, ${basisWords(report.baselines.subscribersPer1k)}`
          }
        />
        <DeliveryRow
          label="Likes per 1,000 views (whole video)"
          value={
            report.engagement.likesPer1k === null
              ? 'not known yet'
              : one(report.engagement.likesPer1k)
          }
          baseline={null}
        />
        <DeliveryRow
          label="Comments per 1,000 views (whole video)"
          value={
            report.engagement.commentsPer1k === null
              ? 'not known yet'
              : one(report.engagement.commentsPer1k)
          }
          baseline={null}
        />
      </div>
    </>
  )
}

function DeliveryRow({
  label,
  value,
  baseline,
}: {
  label: string
  value: string
  baseline: string | null
}) {
  return (
    <p className="text-[13px] text-[var(--color-text-primary)]">
      {`${label}: ${value}`}
      {baseline ? (
        <span className="text-[var(--color-text-muted)]">{` · baseline ${baseline}`}</span>
      ) : null}
    </p>
  )
}

function RankBlock({
  report,
  reports,
  fresh,
  live,
  runner,
  disabled,
  onCheck,
}: Pick<StepProps, 'live' | 'runner' | 'disabled'> & {
  report: SearchReport | null
  reports: SearchReportsModel
  fresh: { keyword: string; position: number | null } | null
  onCheck: () => Promise<boolean>
}) {
  const target = report?.targetKeyword ?? reports.live?.targetKeyword ?? null
  const latestCheck = reports.rankChecks[0]
  const frozenRank = report?.rank
    ? { keyword: report.rank.keyword, position: report.rank.position }
    : null
  const current = fresh ?? frozenRank
  // Without a frozen or fresh rank the newest manual check stands in, dated.
  const manual = current === null && latestCheck ? latestCheck : null
  const skipped = fresh === null && report && !report.rank ? (report.rankSkipped ?? null) : null

  return (
    <>
      {skipped !== null ? (
        <p className="text-[13px] text-[var(--color-text-primary)]">{rankSkippedWords(skipped)}</p>
      ) : null}
      {skipped !== null && current === null && manual === null ? null : (
        <p className="text-[13px] text-[var(--color-text-primary)]">
          {current
            ? rankWords(current.keyword, current.position)
            : manual
              ? `Latest manual check, ${dayLabel(manual.checkedAt)}: ${rankWords(manual.keyword, manual.position)}`
              : 'Rank: not checked yet'}
        </p>
      )}
      {target ? (
        <div className="flex flex-wrap items-center gap-2">
          <AskButton
            live={live}
            runner={runner}
            press="check-rank"
            sentence={`VidIQ searches YouTube for "${target}" for ${RANK_CREDITS} VidIQ credits and says where this video stands.`}
            confirmLabel="Check it"
            disabled={disabled}
            run={onCheck}
          >
            Check where it ranks
          </AskButton>
        </div>
      ) : null}
      {reports.rankChecks.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {reports.rankChecks.map((check) => (
            <li
              key={`${check.checkedAt}-${check.keyword}`}
              className="text-[12px] text-[var(--color-text-muted)]"
            >
              {`${dayLabel(check.checkedAt)} · ${rankWords(check.keyword, check.position)}`}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  )
}
