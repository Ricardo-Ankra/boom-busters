'use client'

import * as React from 'react'
import { useRouter } from 'next/navigation'
import { Loader2, Save } from 'lucide-react'
import type { Notice, ShortPhase } from '@boom-busters/schemas'
import { Notices } from '@/components/notices'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { PointScriptCard, PointScriptsModel } from '@/lib/point-scripts-review'
import { formatRuntime } from '@/lib/short-length'
import { approvePointScripts, writePointScriptAgain } from './point-scripts-actions'
import { rewritePointScript, savePointScript } from './point-studio-actions'
import { useAction } from './project-controls'
import { ShortRewrite } from './short-rewrite'

/**
 * The scripts screen (study Shorts design): the Shorts stage is parked at phase
 * `scripts` and no voice or picture is bought until the owner approves. Every
 * script of the set is here in full, to edit or have rewritten. The page reads
 * itself again while scripts are being written, so what the owner has typed is
 * held here, above the cards, and only a stored change that matches it lets it
 * go.
 */

const AREA_CLASS =
  'w-full rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 ' +
  'text-[15px] leading-relaxed text-[var(--color-text-primary)] [field-sizing:content] outline-none ' +
  'focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]'

/** A paragraph as typed, with the stored words it was typed over. */
type Edit = { base: string; text: string }
type Edits = Record<string, Record<number, Edit>>

/** The save trims, so words that differ only at the ends are the same words. */
const sameWords = (a: string, b: string): boolean => a.trim() === b.trim()

/**
 * Once the stored words change, an edit that has been saved, or that never
 * changed anything, is let go. One still being typed stays.
 */
function withoutSaved(edits: Edits, cards: readonly PointScriptCard[]): Edits {
  let changed = false
  const kept: Edits = {}
  for (const [pointId, typed] of Object.entries(edits)) {
    const stored = cards.find((card) => card.pointId === pointId)?.paragraphs
    kept[pointId] = {}
    for (const [index, edit] of Object.entries(typed)) {
      const now = stored?.[Number(index)]?.text
      const moved = now !== undefined && now !== edit.base
      if (moved && (sameWords(edit.text, now) || sameWords(edit.text, edit.base))) changed = true
      else kept[pointId][Number(index)] = edit
    }
  }
  return changed ? kept : edits
}

const isDirty = (card: PointScriptCard, typed: Record<number, Edit> | undefined): boolean =>
  card.paragraphs.some((paragraph, index) => {
    const edit = typed?.[index]
    return edit !== undefined && !sameWords(edit.text, paragraph.text)
  })

export function PointScriptsScreen({
  projectId,
  model,
  live,
  notices = [],
}: {
  projectId: string
  model: PointScriptsModel
  live: boolean
  /** The `points` notices, and each point's `short` notices. */
  notices?: readonly Notice[]
}) {
  const router = useRouter()
  const { act, busy: approving, pressed } = useAction()
  const [edits, setEdits] = React.useState<Edits>({})

  React.useEffect(() => {
    setEdits((current) => withoutSaved(current, model.cards))
  }, [model.cards])

  React.useEffect(() => {
    if (!model.busy) return
    const timer = window.setInterval(() => router.refresh(), 2500)
    return () => window.clearInterval(timer)
  }, [model.busy, router])

  const ready = model.cards.filter((card) => card.state === 'ready').length
  const writing = model.busy || model.cards.some((card) => card.state === 'writing')
  const dirty = model.cards.some((card) => isDirty(card, edits[card.pointId]))

  return (
    <div className="flex flex-col gap-4">
      <Notices notices={notices.filter((notice) => notice.subject === 'points')} />

      <header className="flex flex-col gap-1">
        <h2 className="text-[16px] font-semibold">Scripts</h2>
        <p className="text-[13px] text-[var(--color-text-secondary)]">
          Read each script before its voice and pictures are bought. Edits are free.
        </p>
      </header>

      <section aria-label="Scripts" className="flex flex-col gap-3">
        {model.cards.map((card) => (
          <ScriptCard
            key={card.pointId}
            projectId={projectId}
            card={card}
            live={live}
            typed={edits[card.pointId]}
            onType={(index, base, text) =>
              setEdits((current) => ({
                ...current,
                [card.pointId]: { ...current[card.pointId], [index]: { base, text } },
              }))
            }
            notices={notices.filter(
              (notice) =>
                notice.subject === 'short' &&
                (notice.subjectId === card.pointId || notice.subjectId === card.shortId) &&
                // A failed card already says why.
                (card.state !== 'failed' || notice.kind === 'trimmed'),
            )}
          />
        ))}
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1 text-[13px]">
          {ready > 0 ? (
            <p className="font-mono tabular-nums">
              Estimated cost: ${model.estimateUsd.toFixed(2)} for the voice, pictures and build of{' '}
              {ready} {ready === 1 ? 'Short' : 'Shorts'} (estimate)
            </p>
          ) : (
            <p className="text-[var(--color-text-secondary)]">
              No script is ready, so nothing would be bought.
            </p>
          )}
          {writing ? (
            <p className="text-[12px] text-[var(--color-text-muted)]">
              Wait for every script to be written.
            </p>
          ) : dirty ? (
            <p className="text-[12px] text-[var(--color-text-muted)]">
              Save or undo your edits first.
            </p>
          ) : null}
        </div>
        <Button
          variant="primary"
          size="lg"
          disabled={approving || writing || dirty}
          busy={pressed === 'approve'}
          onClick={() =>
            void act(
              () => approvePointScripts(projectId),
              ready > 0 ? 'Building the Shorts' : 'Continued without them',
              'approve',
            )
          }
        >
          {ready > 0 ? 'Approve scripts' : 'Continue without these Shorts'}
        </Button>
      </div>
    </div>
  )
}

/** A paragraph's name: its label, numbered when the phase has more than one. */
function nameOf(
  labels: ReadonlyMap<ShortPhase, string>,
  all: readonly { phase: ShortPhase }[],
  index: number,
): string {
  const { phase } = all[index]!
  const label = labels.get(phase) ?? phase
  if (all.filter((other) => other.phase === phase).length < 2) return label
  return `${label} ${all.slice(0, index + 1).filter((other) => other.phase === phase).length}`
}

function ScriptCard({
  projectId,
  card,
  live,
  typed,
  onType,
  notices,
}: {
  projectId: string
  card: PointScriptCard
  live: boolean
  typed: Record<number, Edit> | undefined
  onType: (index: number, base: string, text: string) => void
  notices: readonly Notice[]
}) {
  const { act, busy, pressed } = useAction()
  const labels = new Map(card.paragraphs.map((paragraph) => [paragraph.phase, paragraph.label]))
  const stored = card.paragraphs.map(({ phase, text, chapterIndex }) => ({
    phase,
    text,
    chapterIndex,
  }))
  const texts = card.paragraphs.map((paragraph, index) => typed?.[index]?.text ?? paragraph.text)
  const dirty = isDirty(card, typed)
  const shortId = card.shortId

  return (
    <Card>
      <article aria-label={card.title}>
        <CardHeader className="flex flex-row flex-wrap items-baseline justify-between gap-2">
          <CardTitle className="text-[15px]">{card.title}</CardTitle>
          {card.state === 'ready' ? (
            <span className="font-mono text-[12px] text-[var(--color-text-muted)]">
              {card.words} words, about {formatRuntime(card.estimatedRuntimeMs)}
            </span>
          ) : null}
        </CardHeader>
        <CardContent className="flex flex-col gap-3 text-[13px]">
          {card.study === null ? null : (
            <p>
              <span className="font-medium text-[var(--color-text-secondary)]">Study: </span>
              {card.study}
            </p>
          )}
          <Notices notices={notices} />

          {card.state === 'writing' ? (
            <p role="status" className="flex items-center gap-1.5 text-[var(--color-text-muted)]">
              <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />
              Being written…
            </p>
          ) : null}

          {card.state === 'failed' ? (
            <>
              <p className="text-[var(--color-danger)]">{card.failure}</p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  busy={pressed === 'again'}
                  disabled={busy}
                  onClick={() =>
                    void act(
                      () => writePointScriptAgain(projectId, card.pointId),
                      'Writing it again',
                      'again',
                    )
                  }
                >
                  Write it again
                </Button>
                <p className="text-[12px] text-[var(--color-text-muted)]">
                  {live
                    ? 'One writer call and a first-listener check, a few cents.'
                    : 'Mock mode: no provider is called.'}
                </p>
              </div>
            </>
          ) : null}

          {card.state === 'ready' && shortId !== null ? (
            <>
              {card.overLength ? (
                <p className="text-[var(--color-warning)]">
                  This runs longer than a Short may run. Shorten it, or it will only render on
                  Render anyway.
                </p>
              ) : null}
              {card.coldRead?.state === 'skipped' ? (
                <p className="text-[var(--color-warning)]">The first-listener check did not run.</p>
              ) : null}
              {card.coldRead?.state === 'open' ? (
                <div className="flex flex-col gap-1 text-[var(--color-warning)]">
                  <p>A first-time listener may not follow:</p>
                  <ul className="list-disc pl-5">
                    {card.coldRead.open.map((item, index) => (
                      <li key={index}>{item}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {card.paragraphs.map((paragraph, index) => (
                <label key={index} className="flex flex-col gap-1">
                  <span className="text-[12px] font-semibold text-[var(--color-text-secondary)]">
                    {nameOf(labels, card.paragraphs, index)}
                  </span>
                  <textarea
                    value={texts[index] ?? ''}
                    rows={3}
                    maxLength={400}
                    onChange={(event) => onType(index, paragraph.text, event.target.value)}
                    className={AREA_CLASS}
                  />
                </label>
              ))}

              {dirty ? (
                <div>
                  <Button
                    variant="outline"
                    busy={pressed === 'save'}
                    disabled={busy}
                    onClick={() =>
                      void act(
                        () =>
                          savePointScript(
                            shortId,
                            stored.map((paragraph, index) => ({
                              ...paragraph,
                              text: texts[index] ?? '',
                            })),
                          ),
                        'Script saved',
                        'save',
                      )
                    }
                  >
                    <Save aria-hidden className="h-4 w-4" />
                    Save the script
                  </Button>
                </div>
              ) : null}

              <ShortRewrite
                current={stored}
                targets={stored.map((_, index) => nameOf(labels, stored, index))}
                labelOf={(_, index, all) => nameOf(labels, all, index)}
                live={live}
                held={
                  dirty
                    ? 'Save or undo your edits first: the rewrite works on the saved script.'
                    : null
                }
                rewrite={(note, target) => rewritePointScript(shortId, note, target)}
                accept={(paragraphs) => savePointScript(shortId, paragraphs)}
                savedToast="Rewrite saved"
              />
            </>
          ) : null}
        </CardContent>
      </article>
    </Card>
  )
}
