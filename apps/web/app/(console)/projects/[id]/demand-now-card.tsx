'use client'

import * as React from 'react'
import { useRouter } from 'next/navigation'
import { recheckNudge, recheckVerdict } from '@boom-busters/schemas'
import type { VerdictState } from '@boom-busters/schemas'
import { Check, TriangleAlert, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { ConfirmButton } from '@/components/confirm-button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { demandNowRows } from '@/lib/demand-now'
import type { DemandNowModel } from '@/lib/demand-now'
import { recheckDemandAction } from './demand-actions'

/**
 * The Demand now card on the publish screen: the research's demand and field
 * figures beside a fresh VidIQ re-check, with the same two verdict lines the
 * case panel uses. The re-check is a paid action behind a ConfirmButton.
 */

const STATES: Record<VerdictState, { Icon: LucideIcon; word: string; tone: string }> = {
  ok: { Icon: Check, word: 'OK', tone: 'text-[var(--color-success)]' },
  warn: { Icon: TriangleAlert, word: 'Warning', tone: 'text-[var(--color-warning)]' },
  bad: { Icon: X, word: 'Problem', tone: 'text-[var(--color-danger)]' },
}

/** A day as `13 Nov`, fixed to UTC so the server and the browser agree. */
function dayLabel(moment: string): string {
  return new Date(moment).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })
}

export function DemandNowCard({ projectId, model }: { projectId: string; model: DemandNowModel }) {
  const router = useRouter()
  const [now] = React.useState(() => new Date())
  const [busy, setBusy] = React.useState(false)
  const [note, setNote] = React.useState<{ text: string; error: boolean } | null>(null)

  const latest = model.checks[0] ?? null
  // A published video, or a project with nothing to re-check, has nothing to be nudged toward.
  const nudge =
    model.published || model.target === null
      ? null
      : recheckNudge({
          researchedAt: model.then.researchedAt,
          latestCheckAt: latest?.checkedAt ?? null,
          now,
        })

  const run = async () => {
    setBusy(true)
    try {
      const result = await recheckDemandAction(projectId)
      if (result.ok) {
        setNote({ text: result.message ?? 'Demand re-checked.', error: false })
        router.refresh()
      } else {
        setNote({ text: result.error ?? 'That did not work.', error: true })
      }
    } catch {
      setNote({
        text: 'The re-check did not finish. Reload to see whether it was saved before trying again.',
        error: true,
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Demand now</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {nudge ? <p className="text-[13px] text-[var(--color-warning)]">{nudge}</p> : null}

        <div>
          <ConfirmButton
            label="Re-check demand"
            confirmLabel="Re-check now"
            consequence="About 10 VidIQ credits."
            confirmVariant="primary"
            busy={busy}
            disabled={busy || model.target === null}
            onConfirm={run}
          />
          {model.target === null ? (
            <p className="mt-1.5 text-[13px] text-[var(--color-text-secondary)]">
              This project&apos;s research has no target keyword.
            </p>
          ) : null}
        </div>

        {note ? (
          <p
            role={note.error ? 'alert' : 'status'}
            className={`text-[13px] ${note.error ? 'text-[var(--color-danger)]' : 'text-[var(--color-text-secondary)]'}`}
          >
            {note.text}
          </p>
        ) : null}

        {latest ? (
          <>
            <table className="w-full text-left text-[13px]">
              <thead>
                <tr className="text-[var(--color-text-secondary)]">
                  <th scope="col" className="py-1 pr-3 font-semibold">
                    <span className="sr-only">Measure</span>
                  </th>
                  <th scope="col" className="py-1 pr-3 font-semibold">
                    Then ({dayLabel(model.then.researchedAt)})
                  </th>
                  <th scope="col" className="py-1 font-semibold">
                    Now ({dayLabel(latest.checkedAt)})
                  </th>
                </tr>
              </thead>
              <tbody>
                {demandNowRows(model.then, latest).map((row) => (
                  <tr key={row.label} className="border-t border-[var(--color-border)]">
                    <th scope="row" className="py-1.5 pr-3 font-medium">
                      {row.label}
                    </th>
                    <td className="py-1.5 pr-3 tabular-nums">{row.then}</td>
                    <td className="py-1.5 tabular-nums">{row.now}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {model.then.keyword?.market === undefined ? (
              <p className="text-[12px] text-[var(--color-text-muted)]">
                Research did not measure US searches, so Then shows worldwide figures only.
              </p>
            ) : null}

            <ul className="flex flex-col gap-1">
              {recheckVerdict(latest, model.thresholds).map((line) => {
                const { Icon, word, tone } = STATES[line.state]
                return (
                  <li key={line.check} className="flex items-center gap-2.5 text-[13px]">
                    <Icon aria-hidden className={`size-4 shrink-0 ${tone}`} />
                    <span className="sr-only">{word}</span>
                    <span className="text-[var(--color-text-secondary)]">{line.reason}</span>
                  </li>
                )
              })}
            </ul>

            {model.topic ? (
              <p className="text-[12px] text-[var(--color-text-muted)]">
                {`Research judged demand on the topic's ${model.topic.terms} ${model.topic.terms === 1 ? 'term' : 'terms'} (~${Math.round(model.topic.searches).toLocaleString('en-US')} a month); the re-check measures the target keyword alone.`}
              </p>
            ) : null}

            {latest.skipped.map((entry) => (
              <p key={entry} className="text-[13px] text-[var(--color-text-secondary)]">
                Skipped: {entry}
              </p>
            ))}
          </>
        ) : null}
      </CardContent>
    </Card>
  )
}
