'use client'

import * as React from 'react'
import { useRouter } from 'next/navigation'
import type { Notice } from '@boom-busters/schemas'
import { Check, Clapperboard, Loader2, PenLine, Save } from 'lucide-react'
import { ConfirmButton } from '@/components/confirm-button'
import { Notices } from '@/components/notices'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { formatRuntime, overShortLength, shortLengthMessage } from '@/lib/short-length'
import type { ShortCardModel } from '@/lib/shorts-review'
import {
  requestShortRender,
  setShortCaptions,
  setShortEnding,
  setShortRelatedLink,
  updateShortDetails,
} from './shorts-actions'
import { advanceToPublish } from './publish-actions'
import { planShortsAgain } from './talking-points-actions'
import { RestartRunButton, useAction } from './project-controls'
import { PointStudio } from './point-studio'
import { TeaserStudio } from './teaser-studio'

/**
 * The Shorts screen (build spec section 11.3): a card grid — vertical 9:16
 * player, segment source line, ending toggle, editable title + description,
 * render state, and the related-link checklist chip. The chip is
 * bookkeeping, not a gate (decision 226): the Studio act it records is only
 * possible once the Short is ON YouTube, so the Publish screen reminds on
 * scheduled cards instead of refusing to schedule.
 *
 * There is no gate here. The human curates the cards — retitle, re-end,
 * re-render, tick the chip — and the publish decision happens per item on
 * the Publish screen (M7.7).
 */

export function ShortsScreen({
  projectId,
  shorts,
  live,
  canAdvance = false,
  teaserNotices = [],
  openStudioId = null,
  pointNotices = [],
  pointSetNotices = [],
  pointTitles = {},
  replanBlocked = null,
}: {
  projectId: string
  shorts: ShortCardModel[]
  live: boolean
  /** True while the project is ON the shorts stage with nothing running. */
  canAdvance?: boolean
  /**
   * The `teaser` notices (decision 293): what a repair trimmed in the teaser
   * script, or why the teaser was skipped. On the Teaser card, or where it
   * would be when there is none.
   */
  teaserNotices?: readonly Notice[]
  /**
   * The `short` notices of the point Shorts: repairs and dropped pictures on a
   * card (subjectId is the Short's id, or its point's id), and why a point was
   * skipped (the point's id, with no card).
   */
  pointNotices?: readonly Notice[]
  /**
   * The point Short whose studio the address asks for. Only that card carries
   * the full studio model (the cards stay light), so opening one writes it to
   * the address and the page reads again.
   */
  openStudioId?: string | null
  /** The `points` notices: what the talking points' proposal said, still on show after approval. */
  pointSetNotices?: readonly Notice[]
  /** The approved points' titles by id, to name a skipped point. */
  pointTitles?: Readonly<Record<string, string>>
  /** Why the point Shorts cannot be planned again; null when they can. */
  replanBlocked?: string | null
}) {
  const { act, busy } = useAction()
  const router = useRouter()
  const [studioId, setStudioId] = React.useState<string | null>(openStudioId)
  const studioShort = shorts.find((short) => short.id === studioId) ?? null
  const openStudio = (next: string | null) => {
    const wasPoint = shorts.find((entry) => entry.id === studioId)?.kind === 'point'
    const willBePoint = shorts.find((entry) => entry.id === next)?.kind === 'point'
    setStudioId(next)
    // A point studio is read by the page, from the address; any other studio is
    // all on the card already.
    if (wasPoint || willBePoint) {
      router.replace(`/projects/${projectId}?stage=shorts${willBePoint ? `&studio=${next}` : ''}`, {
        scroll: false,
      })
    }
  }
  const hasTeaser = shorts.some((short) => short.kind === 'teaser')
  // The stage's own re-run builds only what is missing (decision 225), so a
  // missing teaser is built from where it would be, on the same terms as the
  // re-run button below (decision 294).
  const canBuildTeaser = canAdvance && !hasTeaser
  // A point's notices go on its card; a point with no card (skipped, or still
  // building) has them listed by its title, so its reason is never lost.
  const cardIds = new Set(shorts.flatMap((short) => [short.id, short.pointId ?? short.id]))
  const cardNotices = (short: ShortCardModel): Notice[] =>
    pointNotices.filter(
      (notice) => notice.subjectId === short.id || notice.subjectId === short.pointId,
    )
  const unplaced = new Map<string, Notice[]>()
  for (const notice of pointNotices) {
    if (notice.subjectId === null || cardIds.has(notice.subjectId)) continue
    unplaced.set(notice.subjectId, [...(unplaced.get(notice.subjectId) ?? []), notice])
  }
  return (
    <div className="flex flex-col gap-4">
      {pointSetNotices.length > 0 ? (
        <section
          aria-label="Talking points notes"
          className="flex flex-col gap-2 rounded-[8px] border border-[var(--color-border)] p-3"
        >
          <h2 className="text-[14px] font-semibold">Talking points</h2>
          <Notices notices={pointSetNotices} />
        </section>
      ) : null}
      {[...unplaced].map(([pointId, list]) => (
        <section
          key={pointId}
          aria-label="Point without a Short"
          className="flex flex-col gap-2 rounded-[8px] border border-[var(--color-border)] p-3"
        >
          <h2 className="text-[14px] font-semibold">{pointTitles[pointId] ?? 'A talking point'}</h2>
          <p className="text-[13px] text-[var(--color-text-secondary)]">This point has no Short.</p>
          <Notices notices={list} />
        </section>
      ))}
      {/* No Teaser card to carry them: the notices say why where it would be. */}
      {!hasTeaser && (teaserNotices.length > 0 || canBuildTeaser) ? (
        <section
          aria-label="Teaser"
          className="flex flex-col gap-2 rounded-[8px] border border-[var(--color-border)] p-3"
        >
          <h2 className="text-[14px] font-semibold">Teaser</h2>
          {teaserNotices.length > 0 ? (
            <Notices notices={teaserNotices} />
          ) : (
            <p className="text-[13px] text-[var(--color-text-secondary)]">
              There is no teaser yet.
            </p>
          )}
          {canBuildTeaser ? (
            <div>
              <RestartRunButton
                projectId={projectId}
                stage="shorts"
                label="Build the teaser"
                confirmLabel="Build it"
                consequence={
                  'Your excerpts are kept exactly as curated. The run writes, voices and cuts a ' +
                  'teaser, then starts its render: one script call, its narration and one render.'
                }
              />
            </div>
          ) : null}
        </section>
      ) : null}
      <section aria-label="Shorts" className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
        {shorts.map((short) => (
          <ShortCard
            key={short.id}
            short={short}
            live={live}
            notices={
              short.kind === 'teaser'
                ? teaserNotices
                : short.kind === 'point'
                  ? cardNotices(short)
                  : []
            }
            studioOpen={short.id === studioId}
            onToggleStudio={() => openStudio(studioId === short.id ? null : short.id)}
          />
        ))}
      </section>

      {/* The teaser studio (decision 227): full width below the grid — a
          card cell is too narrow for a script worth editing. */}
      {studioShort?.kind === 'point' && !studioShort.studio ? (
        <p role="status" className="text-[13px] text-[var(--color-text-secondary)]">
          {studioShort.point
            ? 'Opening the Short studio…'
            : 'This Short’s record could not be read, so it cannot be opened here.'}
        </p>
      ) : studioShort?.kind === 'point' ? (
        // The point Short studio (design 6): a point card opens it; the key
        // resets its edits when the stored script changes under it.
        <PointStudio
          key={`${studioShort.id}:${studioShort.studio?.phases.flatMap((block) => block.paragraphs.map((paragraph) => paragraph.text)).join('¶') ?? ''}`}
          short={studioShort}
          live={live}
          onClose={() => openStudio(null)}
        />
      ) : studioShort ? (
        <TeaserStudio
          key={`${studioShort.id}:${studioShort.teaser?.beats.map((beat) => beat.text).join('¶') ?? ''}`}
          short={studioShort}
          live={live}
          onClose={() => setStudioId(null)}
        />
      ) : null}
      {/* The one way to replace a point Short. The current ones are removed only
          once a new set is approved, so the confirmation says so. */}
      {shorts.some((short) => short.kind === 'point') ? (
        <section className="flex flex-wrap items-center gap-3 rounded-[8px] border border-[var(--color-border)] p-3">
          <ConfirmButton
            label="Plan these Shorts again"
            confirmLabel="Plan again"
            confirmVariant="primary"
            consequence={
              'The current Shorts stay until you approve new talking points, and are then ' +
              'removed. Proposing a new set costs one script call.'
            }
            disabled={replanBlocked !== null || busy}
            onConfirm={() => act(() => planShortsAgain(projectId), 'Proposing new talking points')}
          />
          {replanBlocked ? (
            <p className="text-[13px] text-[var(--color-text-secondary)]">{replanBlocked}</p>
          ) : null}
        </section>
      ) : null}
      {/* The handover. Not a gate — no run waits on curation — so the button
          moves the stage itself. The cards stay reachable from the rail. */}
      {canAdvance ? (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[var(--color-border)] p-3">
          <p className="text-[13px] text-[var(--color-text-secondary)]">
            Done curating? Scheduling — slots, titles, thumbnails — happens on the Publish screen.
            Un-rendered Shorts can still be rendered from here afterwards.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {/* Re-entry is additive, never destructive: curated cards are
                kept exactly as edited, and only what is missing — a teaser,
                new candidates — gets built (decision 225). Without this the
                curation state had no way to run the stage at all: the header
                deliberately shows no restart while there is something to
                curate, and the only path was a detour through Publish. */}
            <RestartRunButton
              projectId={projectId}
              stage="shorts"
              label="Run the shorts stage again"
              consequence={
                'Your cards are kept exactly as curated. The run re-marks nothing that exists — ' +
                'it only builds what is missing, such as the teaser, and starts its render.'
              }
            />
            <Button
              variant="primary"
              busy={busy}
              onClick={() =>
                void act(() => advanceToPublish(projectId), 'On to the Publish screen')
              }
            >
              Continue to Publish
            </Button>
          </div>
        </section>
      ) : null}
    </div>
  )
}

/** A point's type as a card badge: "forensic-breakdown" reads "Forensic breakdown". */
function pointTypeLabel(type: string): string {
  const words = type.replace(/-/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

function fmtClock(ms: number): string {
  const totalSec = Math.round(ms / 1000)
  return `${Math.floor(totalSec / 60)}:${String(totalSec % 60).padStart(2, '0')}`
}

interface RenderPoll {
  status: NonNullable<ShortCardModel['render']>['status']
  progressPct: number
  outputUrl?: string
  error: { message?: string } | null
}

/**
 * The same 2-second poll the preview screen's render cards use: poll while
 * in flight, one fetch when done — the playable URL only exists on the poll
 * response, freshly presigned. Resets when the card's render changes.
 */
function useShortRenderPoll(render: ShortCardModel['render']) {
  const renderId = render?.id
  const [poll, setPoll] = React.useState<RenderPoll | null>(null)
  const [polledId, setPolledId] = React.useState(renderId)
  if (polledId !== renderId) {
    setPolledId(renderId)
    setPoll(null)
  }

  const current = (polledId === renderId ? poll : null) ?? render
  const inFlight =
    current !== null &&
    current !== undefined &&
    ['queued', 'invoking', 'rendering', 'qc'].includes(current.status)
  const needsUrl = current?.status === 'done' && poll?.outputUrl === undefined

  React.useEffect(() => {
    if (!renderId || (!inFlight && !needsUrl)) return
    let cancelled = false
    const tick = async () => {
      try {
        const response = await fetch(`/api/renders/${renderId}/progress`)
        if (!response.ok || cancelled) return
        setPoll((await response.json()) as RenderPoll)
      } catch {
        // A missed poll is the next poll's problem.
      }
    }
    void tick()
    if (!inFlight) return
    const timer = window.setInterval(() => void tick(), 2000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [renderId, inFlight, needsUrl])

  return { current, poll, inFlight }
}

function ShortCard({
  short,
  live,
  notices = [],
  studioOpen = false,
  onToggleStudio,
}: {
  short: ShortCardModel
  live: boolean
  /** This card's notices: the teaser's, on the Teaser card (decision 293). */
  notices?: readonly Notice[]
  studioOpen?: boolean
  onToggleStudio?: () => void
}) {
  const { act, busy, pressed } = useAction()
  const [title, setTitle] = React.useState(short.title)
  const [description, setDescription] = React.useState(short.description)
  const { current, poll, inFlight } = useShortRenderPoll(short.render)
  // Decision 499: the same number requestShortRender checks.
  const format = short.format ?? undefined
  const overLength = short.kind === 'point' && overShortLength(short.durationMs, format)

  const dirty = title !== short.title || description !== short.description
  const failed = current?.status === 'failed'
  const done = current?.status === 'done'
  const segmentLine =
    short.kind === 'teaser'
      ? 'Teaser · its own narration, cut over the board' +
        (short.durationMs !== null ? ` · ${fmtClock(short.durationMs)}` : '')
      : short.kind === 'point'
        ? 'Point Short · its own narration, cut from the long form' +
          (short.durationMs !== null ? ` · ${fmtClock(short.durationMs)}` : '')
        : `${short.chapterTitle ?? 'Unknown chapter'} · ¶${short.fromParagraph + 1}` +
          (short.toParagraph !== short.fromParagraph ? `–${short.toParagraph + 1}` : '') +
          (short.durationMs !== null ? ` · ${fmtClock(short.durationMs)}` : '')

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-[14px]">
          <Clapperboard aria-hidden className="h-4 w-4" />
          <span className="truncate">{short.title}</span>
          {short.kind === 'teaser' ? <Badge tone="accent">Teaser</Badge> : null}
          {short.point ? (
            <Badge tone="accent">
              {/* A study's stored type is a filler, never one of the four. */}
              {short.format === 'study' ? 'Study' : pointTypeLabel(short.point.type)}
            </Badge>
          ) : null}
          {inFlight ? (
            <span className="ml-auto flex items-center gap-1.5 text-[12px] font-normal text-[var(--color-text-muted)]">
              <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />
              Rendering{current && current.progressPct > 0 ? ` ${current.progressPct}%` : '…'}
            </span>
          ) : null}
        </CardTitle>
        <p className="text-[12px] text-[var(--color-text-muted)]">{segmentLine}</p>
        {short.point ? (
          <div className="flex flex-col gap-1 text-[12px] text-[var(--color-text-secondary)]">
            <p>
              Full video covers:{' '}
              {short.point.bridgeChapterTitles.length > 0
                ? short.point.bridgeChapterTitles.join(', ')
                : 'no chapter named'}
            </p>
            <p>
              {short.point.findings === 0
                ? 'No rule book findings'
                : `${short.point.findings} rule book finding${short.point.findings === 1 ? '' : 's'}`}
            </p>
            {short.point.scriptBehind ? (
              <p className="text-[var(--color-warning)]">
                Written from an earlier script. Open the studio to rebuild it.
              </p>
            ) : null}
            {short.point.notes.map((note, index) => (
              <p key={index} className="text-[var(--color-warning)]">
                {note}
              </p>
            ))}
          </div>
        ) : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {/* The 9:16 player — the finished file, or an honest placeholder. */}
        <div className="mx-auto aspect-[9/16] w-full max-w-[240px] overflow-hidden rounded-[8px] border border-[var(--color-border)] bg-black">
          {done && poll?.outputUrl ? (
            <video
              data-testid={`short-video-${short.id}`}
              src={poll.outputUrl}
              controls
              playsInline
              className="h-full w-full object-contain"
            />
          ) : (
            <div className="flex h-full items-center justify-center p-4 text-center text-[12px] text-[var(--color-text-muted)]">
              {inFlight
                ? 'Rendering…'
                : failed
                  ? 'The render failed.'
                  : short.render === null
                    ? 'Not rendered yet.'
                    : 'Fetching the file…'}
            </div>
          )}
        </div>

        {failed ? (
          <p className="text-[13px] text-[var(--color-danger)]">
            The render failed: {current?.error?.message ?? 'no reason recorded'}
          </p>
        ) : null}

        <Notices notices={notices} />

        {/* The teaser's own workbench (decision 227): script, voice and cut
            in one place, opened below the grid where there is room. */}
        {short.kind === 'teaser' && onToggleStudio ? (
          <Button variant="outline" onClick={onToggleStudio}>
            <PenLine aria-hidden className="h-4 w-4" />
            {studioOpen ? 'Close the teaser studio' : 'Open the teaser studio'}
          </Button>
        ) : null}

        {/* The point Short's own workbench (design 6): script, voice and
            shots in one place, opened below the grid. */}
        {short.kind === 'point' && onToggleStudio ? (
          <Button variant="outline" onClick={onToggleStudio}>
            <PenLine aria-hidden className="h-4 w-4" />
            {studioOpen ? 'Close the Short studio' : 'Open the Short studio'}
          </Button>
        ) : null}

        {/* Editable metadata — a labelled Save, not a silent autosave: the
            title is publish copy, and saving it should feel like an act. */}
        <label className="flex flex-col gap-1 text-[12px] text-[var(--color-text-secondary)]">
          Title
          <Input value={title} maxLength={100} onChange={(event) => setTitle(event.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-[12px] text-[var(--color-text-secondary)]">
          Description
          <textarea
            value={description}
            rows={3}
            onChange={(event) => setDescription(event.target.value)}
            className="rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-[13px] text-[var(--color-text-primary)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
          />
        </label>
        {dirty ? (
          <Button
            variant="outline"
            busy={pressed === 'save'}
            disabled={busy}
            onClick={() =>
              void act(
                () => updateShortDetails(short.id, { title, description }),
                'Short updated',
                'save',
              )
            }
          >
            <Save aria-hidden className="h-4 w-4" />
            Save title & description
          </Button>
        ) : null}

        {/* A point Short always ends on its own last line, no end card (the
            render forces it), so it has no ending to choose. Only a Short with
            no format loops that line back into the hook. */}
        {short.kind === 'point' ? (
          <p className="text-[12px] text-[var(--color-text-secondary)]">
            {short.format === null
              ? 'Ends on a loop back to the hook'
              : 'Ends on its last line, with no end card'}
          </p>
        ) : (
          <>
            {/* The ending toggle. Switching makes the current render a render of
              something else, so it carries that consequence when one exists. */}
            <div className="flex items-center gap-2">
              <span className="text-[12px] text-[var(--color-text-secondary)]">Ending</span>
              {(['loop', 'cta'] as const).map((ending) =>
                short.ending === ending ? (
                  <Button key={ending} variant="primary" disabled className="capitalize">
                    {ending === 'cta' ? 'CTA' : 'Loop'}
                  </Button>
                ) : short.render !== null && !failed ? (
                  <ConfirmButton
                    key={ending}
                    label={ending === 'cta' ? 'CTA' : 'Loop'}
                    confirmLabel={`Switch to ${ending === 'cta' ? 'CTA' : 'loop'}`}
                    consequence="The current render is of the other ending and will need re-rendering."
                    confirmVariant="primary"
                    busy={pressed === `ending-${ending}`}
                    disabled={busy}
                    onConfirm={() =>
                      act(
                        () => setShortEnding(short.id, ending),
                        'Ending changed',
                        `ending-${ending}`,
                      )
                    }
                  />
                ) : (
                  <Button
                    key={ending}
                    variant="outline"
                    className="capitalize"
                    busy={pressed === `ending-${ending}`}
                    disabled={busy}
                    onClick={() =>
                      void act(
                        () => setShortEnding(short.id, ending),
                        'Ending changed',
                        `ending-${ending}`,
                      )
                    }
                  >
                    {ending === 'cta' ? 'CTA' : 'Loop'}
                  </Button>
                ),
              )}
            </div>
          </>
        )}

        {/* Burned-in captions (decision 326), the ending's twin: part of the
            picture, so switching makes the current render a render of the
            other setting. */}
        <div className="flex items-center gap-2">
          <span className="text-[12px] text-[var(--color-text-secondary)]">Captions</span>
          {([true, false] as const).map((on) => {
            const label = on ? 'On' : 'Off'
            const key = `captions-${label.toLowerCase()}`
            const change = () =>
              act(() => setShortCaptions(short.id, on), on ? 'Captions on' : 'Captions off', key)
            return short.captions === on ? (
              <Button key={key} variant="primary" disabled aria-label={`Captions ${label}`}>
                {label}
              </Button>
            ) : short.render !== null && !failed ? (
              <ConfirmButton
                key={key}
                label={label}
                confirmLabel={on ? 'Turn captions on' : 'Turn captions off'}
                consequence="The current render has the other captions setting and will need re-rendering."
                confirmVariant="primary"
                busy={pressed === key}
                disabled={busy}
                onConfirm={change}
              />
            ) : (
              <Button
                key={key}
                variant="outline"
                aria-label={`Captions ${label}`}
                busy={pressed === key}
                disabled={busy}
                onClick={() => void change()}
              >
                {label}
              </Button>
            )
          })}
        </div>

        {/* An excerpt the rebuilt master can no longer serve (decision 300):
            no render to offer, and the way out is the stage's own re-run. */}
        {short.stale ? (
          <p className="text-[13px] text-[var(--color-warning)]">
            This excerpt was cut from an earlier script: its narration is no longer in the master.
            Run the Shorts stage again to cut fresh ones.
          </p>
        ) : null}

        {/* A point Short over the rule book's longest runtime (decision 500):
            the plain Render gives way to Render anyway, the owner's word. */}
        {overLength && short.durationMs !== null && !inFlight ? (
          <p className="text-[13px] text-[var(--color-warning)]">
            {shortLengthMessage(short.durationMs, format)}
          </p>
        ) : null}

        {/* Render / re-render — the card's spend decision. */}
        {!inFlight && !short.stale ? (
          <ConfirmButton
            label={
              (overLength ? 'Render anyway' : short.render === null ? 'Render' : 'Render again') +
              (live ? ` · est. $${short.estimatedCostUsd.toFixed(2)}` : ' (mock)')
            }
            confirmLabel="Start the render"
            consequence={
              (overLength && short.durationMs !== null
                ? `Renders it at ${formatRuntime(short.durationMs)}, longer than a Short should run. `
                : '') +
              (live
                ? `Renders this Short on Remotion Lambda for about $${short.estimatedCostUsd.toFixed(2)}.`
                : 'Mock mode: the bookkeeping runs; no Lambda is invoked and nothing is spent.')
            }
            confirmVariant="primary"
            busy={pressed === 'render'}
            disabled={busy}
            onConfirm={() =>
              act(
                () => requestShortRender(short.id, overLength ? { overLength: true } : {}),
                'Render requested',
                'render',
              )
            }
          />
        ) : null}

        {/* The related-link checklist chip (spec section 11.3, softened by
            decision 226): a human act in YouTube Studio, recorded here —
            and reminded about on the Publish screen once the Short is up. */}
        <button
          type="button"
          aria-pressed={short.relatedLinkChecked}
          aria-busy={pressed === 'related-link' || undefined}
          disabled={busy}
          onClick={() =>
            void act(
              () => setShortRelatedLink(short.id, !short.relatedLinkChecked),
              short.relatedLinkChecked ? 'Unticked' : 'Related link recorded',
              'related-link',
            )
          }
          className={
            'flex min-h-[40px] items-center gap-2 rounded-[8px] border px-3 py-2 text-left text-[13px] ' +
            (short.relatedLinkChecked
              ? 'border-[var(--color-success)] text-[var(--color-success)]'
              : 'border-[var(--color-border)] text-[var(--color-text-secondary)]')
          }
        >
          <Check aria-hidden className="h-4 w-4" />
          {short.relatedLinkChecked
            ? 'Related video link set in Studio'
            : 'Set related video link in Studio → mark done'}
        </button>
      </CardContent>
    </Card>
  )
}
