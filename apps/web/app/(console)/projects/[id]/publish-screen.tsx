'use client'

import * as React from 'react'
import { CalendarClock, Check, ImagePlus, Loader2, RefreshCw, Save, Sparkles } from 'lucide-react'
import {
  CHAPTER_GLOSS_MAX,
  composeDescription,
  formatTimestamp,
  splitHashtags,
  YOUTUBE_TAGS_MAX_CHARS,
  youtubeTagChars,
} from '@boom-busters/schemas'
import { ConfirmButton } from '@/components/confirm-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { unscoredDistinctTitles } from '@/lib/title-scores'
import type { PublishItemModel, PublishModel } from '@/lib/publish-review'
import { THUMB_MAX_BYTES, thumbnailDimensionError, thumbnailHint } from '@/lib/thumbnail-rules'
import {
  PUBLISH_STATUS_LABELS,
  PUBLISH_STATUS_TONES,
  publishStatusInFlight,
  type PublishStatus,
} from '@/lib/publish-status'
import { CohesionPanel } from './cohesion-panel'
import { RetentionOverlay } from './retention-overlay'
import { SearchReportCard } from './search-report-card'
import {
  generateDescription,
  generateTitles,
  markProjectDone,
  publishNow,
  refreshAnalytics,
  removeThumbnail,
  reschedulePublish,
  retryPublish,
  savePublishDraft,
  schedulePublish,
  scoreAllTitlesAction,
  unlinkPublishRecord,
  uploadThumbnail,
} from './publish-actions'
import { setShortRelatedLink } from './shorts-actions'
import { SLOT_LABEL } from '@/lib/line-up-model'
import { ThumbnailSet } from './thumbnail-set'
import { useAction } from './project-controls'

/**
 * The Publish screen (build spec section 11.3): a week calendar built from
 * the Publishing settings' default slots, an item editor (title picker,
 * description live preview with the auto-blocks, tags, thumbnail dropzone),
 * status chips through draft→uploading→scheduled→live, and mapped errors
 * with a retry.
 *
 * Scheduling is click-first — select an item, press the slot's own button —
 * with drag-to-slot layered on top, because the E2E suite asserts no action
 * needs anything but a visible button (spec section 13).
 */

const DAYS_SHOWN = 14

// Thumbnail limits and copy come from `lib/thumbnail-rules.ts`, shared with
// the server action; the action re-checks everything (decision 251).

interface SlotInstance {
  iso: string
  kind: 'longform' | 'short'
}

/**
 * The settings slots, materialised onto the next `DAYS_SHOWN` UTC days.
 * Weekday and time are stored in UTC (spec section 11.3); only the labels
 * are local.
 */
function upcomingDays(
  slots: PublishModel['slots'],
  now: Date,
): { dayIso: string; slots: SlotInstance[] }[] {
  const days: { dayIso: string; slots: SlotInstance[] }[] = []
  for (let offset = 0; offset < DAYS_SHOWN; offset += 1) {
    const day = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offset),
    )
    const instances: SlotInstance[] = []
    for (const slot of slots) {
      if (slot.weekday !== day.getUTCDay()) continue
      const [hours, minutes] = slot.timeUtc.split(':').map(Number)
      const at = new Date(day)
      at.setUTCHours(hours ?? 0, minutes ?? 0, 0, 0)
      if (at.getTime() <= now.getTime()) continue
      instances.push({ iso: at.toISOString(), kind: slot.kind })
    }
    instances.sort((a, b) => a.iso.localeCompare(b.iso))
    days.push({ dayIso: day.toISOString(), slots: instances })
  }
  return days
}

function keyOf(item: PublishItemModel): string {
  return `${item.targetType}:${item.targetId}`
}

/**
 * What the card's tag calls the item. The teaser and the excerpts are all
 * Shorts to YouTube, but they are different videos to schedule: the teaser
 * has its own narration, an excerpt is a slice of the full video.
 */
function kindLabel(item: PublishItemModel): string {
  if (item.targetType === 'master') return 'Full video'
  if (item.shortKind === 'point') return 'Point short'
  return item.shortKind === 'teaser' ? 'Teaser short' : 'Excerpt short'
}

/** A datetime-local field's value: the moment in the owner's own timezone. */
function toLocalInput(at: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return (
    `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}` +
    `T${pad(at.getHours())}:${pad(at.getMinutes())}`
  )
}

function slotKindFor(item: PublishItemModel): 'longform' | 'short' {
  return item.targetType === 'master' ? 'longform' : 'short'
}

/** Whether the item can be put on a slot for the first time right now. */
function schedulable(item: PublishItemModel): boolean {
  const status = item.record?.status ?? 'draft'
  return item.notReadyReason === null && (status === 'draft' || status === 'failed')
}

/**
 * Whether an already-scheduled item can be moved to a different slot. Only
 * `scheduled` qualifies: an upload in flight has no settled video to move
 * yet, and a live video has no moment left to move.
 */
function movable(item: PublishItemModel): boolean {
  return item.record?.status === 'scheduled' && Boolean(item.record.youtubeVideoId)
}

function StatusChip({ item }: { item: PublishItemModel }) {
  const status = (item.record?.status ?? 'draft') as PublishStatus
  return (
    <Badge tone={PUBLISH_STATUS_TONES[status]}>
      {publishStatusInFlight(status) ? <Loader2 aria-hidden className="animate-spin" /> : null}
      {PUBLISH_STATUS_LABELS[status]}
    </Badge>
  )
}

export function PublishScreen({
  projectId,
  model,
  live,
  canFinish = false,
  shortsOff = false,
}: {
  projectId: string
  model: PublishModel
  live: boolean
  /** True while the project is ON the publish stage with nothing running. */
  canFinish?: boolean
  /** The format makes no Shorts: their calendar slots show only if the project has Shorts. */
  shortsOff?: boolean
}) {
  const { act, busy, pressed } = useAction()
  const [selectedKey, setSelectedKey] = React.useState<string | null>(() => {
    const first = model.items.find(schedulable)
    return first ? keyOf(first) : null
  })
  const [now] = React.useState(() => new Date())
  const [customTime, setCustomTime] = React.useState('')

  const selected = model.items.find((item) => keyOf(item) === selectedKey) ?? null
  const master = model.items.find((item) => item.targetType === 'master')
  const masterCohesion = master?.cohesion ?? null

  // A point Short's suggested slot (design section 8) is put in the custom
  // time field when it is selected: a pre-fill, so the Schedule click is
  // still the owner's.
  const suggestedIso =
    selected !== null && schedulable(selected) ? (selected.suggestedPublishAtIso ?? null) : null
  React.useEffect(() => {
    if (suggestedIso) setCustomTime(toLocalInput(new Date(suggestedIso)))
  }, [selectedKey, suggestedIso])
  const hideShortSlots = shortsOff && !model.items.some((item) => item.targetType === 'short')
  const days = React.useMemo(
    () =>
      upcomingDays(
        hideShortSlots ? model.slots.filter((slot) => slot.kind !== 'short') : model.slots,
        now,
      ),
    [model.slots, hideShortSlots, now],
  )
  const scheduledAt = new Map(
    model.items
      .filter((item) => item.record?.publishAtIso && item.record.status !== 'failed')
      .map((item) => [item.record!.publishAtIso!, item]),
  )

  // `press` names the button that fired, for the spinner; the grid slots use
  // their iso, the custom-time control its own name.
  const schedule = (item: PublishItemModel, iso: string, press: string = iso) =>
    act(
      () => schedulePublish(item.targetType, item.targetId, iso),
      'Scheduled — the upload starts now',
      press,
    )

  // The same gesture as scheduling — select, press a slot — but the video is
  // already on YouTube, so this re-points its publish moment instead of
  // starting an upload.
  const move = (item: PublishItemModel, iso: string, press: string = iso) =>
    act(
      () => reschedulePublish(item.targetType, item.targetId, iso),
      'Moved — it goes public at the new time',
      press,
    )

  return (
    <section aria-label="Publish" className="flex flex-col gap-4">
      {!model.apiAuditPassed ? <AuditChecklist /> : null}

      {/* The numbers, once the master is live and the daily pass has seen
          it (M8) — first on the screen because after publish day this IS
          the screen. */}
      {model.analytics ? (
        <RetentionOverlay
          analytics={model.analytics}
          chapters={model.chapters}
          durationMs={model.masterDurationMs}
        />
      ) : null}

      <SearchReportCard projectId={projectId} reports={model.searchReports} />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[12px] text-[var(--color-text-muted)]">
          {model.uploadsToday} of {model.dailyUploadBudget} upload starts used in today&apos;s
          YouTube quota day (resets at midnight Pacific). Anything over the budget queues for
          tomorrow on its own.
        </p>
        {/* The analytics pass runs itself at 06:00 UTC; this asks for it NOW
            — the retry that was missing when a snapshot failed on a
            Google-side toggle (owner report, 2026-09-09). */}
        <Button
          variant="outline"
          busy={pressed === 'refresh-analytics'}
          disabled={busy}
          onClick={() =>
            void act(
              () => refreshAnalytics(projectId),
              'Analytics pass started',
              'refresh-analytics',
            )
          }
        >
          <RefreshCw aria-hidden className="h-4 w-4" />
          Refresh analytics now
        </Button>
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* The items                                                           */}
      {/* ------------------------------------------------------------------ */}
      <div className="grid gap-3 md:grid-cols-2">
        {model.items.map((item) => {
          const key = keyOf(item)
          const isSelected = key === selectedKey
          return (
            <Card
              key={key}
              draggable={schedulable(item) || movable(item)}
              onDragStart={(event) => {
                event.dataTransfer.setData('text/boom-busters-item', key)
                setSelectedKey(key)
              }}
              className={isSelected ? 'border-[var(--color-accent)]' : undefined}
            >
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-[14px]">
                  <span
                    className={
                      'shrink-0 rounded-[4px] border px-1.5 py-0.5 text-[10px] uppercase ' +
                      (item.shortKind === 'teaser'
                        ? 'border-[var(--color-accent)] text-[var(--color-accent)]'
                        : 'border-[var(--color-border)] text-[var(--color-text-muted)]')
                    }
                  >
                    {kindLabel(item)}
                  </span>
                  <span className="truncate">{item.record?.title ?? item.label}</span>
                  <span className="ml-auto">
                    <StatusChip item={item} />
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                {item.record?.publishAtIso ? (
                  <p className="text-[12px] text-[var(--color-text-secondary)]">
                    <CalendarClock aria-hidden className="mr-1 inline h-3.5 w-3.5" />
                    Goes public{' '}
                    <time suppressHydrationWarning>
                      {new Date(item.record.publishAtIso).toLocaleString()}
                    </time>
                    {item.record.youtubeVideoId ? ` · ${item.record.youtubeVideoId}` : ''}
                  </p>
                ) : null}
                {item.notReadyReason ? (
                  <p className="text-[12px] text-[var(--color-warning)]">{item.notReadyReason}</p>
                ) : null}
                {item.syntheticLikenesses.length > 0 ? (
                  <p className="text-[12px] text-[var(--color-text-secondary)]">
                    AI likenesses of real people ({item.syntheticLikenesses.join(', ')}): the
                    altered-content label is set on upload.
                  </p>
                ) : null}
                {item.record?.errorMessage ? (
                  <p className="text-[12px] text-[var(--color-danger)]">
                    {item.record.errorMessage}
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant={isSelected ? 'selected' : 'outline'}
                    onClick={() => setSelectedKey(key)}
                  >
                    {/* A scheduled item's metadata is Studio's to edit, but
                        its slot is still ours to move — selecting it arms the
                        calendar's Move-here buttons below. */}
                    {movable(item)
                      ? isSelected
                        ? 'Pick a new slot below'
                        : 'Move the slot'
                      : isSelected
                        ? 'Editing'
                        : 'Edit metadata'}
                  </Button>
                  {item.record?.status === 'failed' && item.record.publishAtIso ? (
                    <Button
                      variant="outline"
                      busy={pressed === `retry-${item.targetId}`}
                      disabled={busy}
                      onClick={() =>
                        void act(
                          () => retryPublish(item.targetType, item.targetId),
                          'Retrying the upload',
                          `retry-${item.targetId}`,
                        )
                      }
                    >
                      <RefreshCw aria-hidden className="h-4 w-4" />
                      Retry upload
                    </Button>
                  ) : null}
                  {/* The no-slot path (decision 226): upload immediately.
                      What "immediately public" means depends on the audit —
                      the consequence says which world this click lives in. */}
                  {schedulable(item) ? (
                    <ConfirmButton
                      label="Publish now"
                      confirmLabel={model.apiAuditPassed ? 'Upload and go public' : 'Upload it now'}
                      consequence={
                        !live
                          ? 'Mock mode: the bookkeeping runs; nothing reaches YouTube.'
                          : model.apiAuditPassed
                            ? 'Uploads immediately and goes public as soon as YouTube finishes processing. There is no scheduled moment to move afterwards.'
                            : 'Uploads immediately as private — until the API audit passes, you flip it public in YouTube Studio yourself.'
                      }
                      confirmVariant="primary"
                      busy={pressed === `now-${item.targetId}`}
                      disabled={busy}
                      onConfirm={() =>
                        act(
                          () => publishNow(item.targetType, item.targetId),
                          'The upload starts now',
                          `now-${item.targetId}`,
                        )
                      }
                    />
                  ) : null}
                  {/* The wrong-channel escape hatch (2026-09-10): forget the
                      upload so the item is schedulable again after a
                      reconnect. The stray video is deleted in Studio, by a
                      human, on the channel that holds it. */}
                  {item.record?.youtubeVideoId &&
                  (item.record.status === 'scheduled' ||
                    item.record.status === 'live' ||
                    item.record.status === 'failed') ? (
                    <ConfirmButton
                      label="Start over on YouTube"
                      confirmLabel="Forget this upload"
                      consequence={
                        'The app forgets this upload and the item becomes schedulable again. ' +
                        'The video itself stays on YouTube — delete it in Studio yourself.'
                      }
                      busy={pressed === `unlink-${item.targetId}`}
                      disabled={busy}
                      onConfirm={() =>
                        act(
                          () => unlinkPublishRecord(item.targetType, item.targetId),
                          'Upload forgotten — schedule it again below',
                          `unlink-${item.targetId}`,
                        )
                      }
                    />
                  ) : null}
                </div>
                {/* The related-link reminder (decision 226): the Studio act
                    only becomes possible once the Short is ON YouTube, so
                    the chip lives here, on the uploaded card, instead of
                    gating the upload. */}
                {item.targetType === 'short' &&
                item.relatedLinkChecked === false &&
                (item.record?.status === 'scheduled' || item.record?.status === 'live') ? (
                  <button
                    type="button"
                    aria-pressed={false}
                    aria-busy={pressed === `related-${item.targetId}` || undefined}
                    disabled={busy}
                    onClick={() =>
                      void act(
                        () => setShortRelatedLink(item.targetId, true),
                        'Related link recorded',
                        `related-${item.targetId}`,
                      )
                    }
                    className="flex min-h-[40px] items-center gap-2 rounded-[8px] border border-[var(--color-warning)] px-3 py-2 text-left text-[13px] text-[var(--color-warning)]"
                  >
                    <Check aria-hidden className="h-4 w-4" />
                    It is on YouTube now — set the related video link in Studio → mark done
                  </button>
                ) : null}
              </CardContent>
            </Card>
          )
        })}
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* The item editor                                                     */}
      {/* ------------------------------------------------------------------ */}
      {selected ? <ItemEditor key={selectedKey} item={selected} model={model} live={live} /> : null}

      {/* Where the keywords land in the master's copy: information only, above the calendar. */}
      {masterCohesion ? (
        <CohesionPanel
          report={masterCohesion}
          fit={master?.briefFit?.fit ?? null}
          casePillarKey={master?.briefFit?.casePillarKey ?? null}
          pillars={master?.briefFit?.pillars ?? []}
        />
      ) : null}

      {/* ------------------------------------------------------------------ */}
      {/* The calendar                                                        */}
      {/* ------------------------------------------------------------------ */}
      <Card>
        <CardHeader>
          <CardTitle className="text-[14px]">Schedule</CardTitle>
          <p className="text-[12px] text-[var(--color-text-muted)]">
            The next two weeks of your default slots (Settings → Publishing), shown in your
            timezone. Select an item, then press its slot — or drag the card onto one.
          </p>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-7">
            {days.map((day) => (
              <div
                key={day.dayIso}
                className="flex min-h-[72px] flex-col gap-1.5 rounded-[8px] border border-[var(--color-border)] p-2"
              >
                <p className="text-[11px] font-semibold text-[var(--color-text-secondary)]">
                  <time suppressHydrationWarning>
                    {new Date(day.dayIso).toLocaleDateString(undefined, {
                      weekday: 'short',
                      day: 'numeric',
                      month: 'short',
                      timeZone: 'UTC',
                    })}
                  </time>
                </p>
                {day.slots.map((slot) => {
                  const occupant = scheduledAt.get(slot.iso)
                  const fits = selected !== null && slotKindFor(selected) === slot.kind
                  // A slot occupied by the SELECTED draft still offers its
                  // button: a runner refusal (or a failed event send) leaves
                  // the record draft-with-slot, and re-pressing the same slot
                  // is how the upload is asked for again once it is fixed.
                  const offerable =
                    (!occupant || occupant === selected) &&
                    selected !== null &&
                    fits &&
                    schedulable(selected)
                  // The already-on-YouTube counterpart: an empty slot offers
                  // to MOVE the selected scheduled item here. Its own current
                  // slot offers nothing — there is nowhere to move to.
                  const moveOfferable = !occupant && selected !== null && fits && movable(selected)
                  return (
                    <div
                      key={slot.iso}
                      onDragOver={(event) => {
                        if (!occupant) event.preventDefault()
                      }}
                      onDrop={(event) => {
                        event.preventDefault()
                        const dropped = event.dataTransfer.getData('text/boom-busters-item')
                        const item = model.items.find((candidate) => keyOf(candidate) === dropped)
                        if (!item || occupant || slotKindFor(item) !== slot.kind) return
                        if (schedulable(item)) void schedule(item, slot.iso)
                        else if (movable(item)) void move(item, slot.iso)
                      }}
                      className="rounded-[6px] border border-dashed border-[var(--color-border)] p-1.5"
                    >
                      <p className="text-[11px] text-[var(--color-text-muted)]">
                        <time suppressHydrationWarning>
                          {new Date(slot.iso).toLocaleTimeString(undefined, {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </time>{' '}
                        · {slot.kind === 'longform' ? 'long-form' : 'Short'}
                      </p>
                      {occupant ? (
                        <p className="truncate text-[12px] text-[var(--color-success)]">
                          {occupant.record?.title ?? occupant.label}
                        </p>
                      ) : null}
                      {offerable ? (
                        <Button
                          variant="outline"
                          className="mt-1 w-full"
                          busy={pressed === slot.iso}
                          disabled={busy}
                          onClick={() => void schedule(selected!, slot.iso)}
                        >
                          {occupant === selected ? 'Start the upload again' : 'Schedule here'}
                        </Button>
                      ) : moveOfferable ? (
                        <Button
                          variant="outline"
                          className="mt-1 w-full"
                          busy={pressed === slot.iso}
                          disabled={busy}
                          onClick={() => void move(selected!, slot.iso)}
                        >
                          Move here
                        </Button>
                      ) : !occupant ? (
                        <p className="text-[11px] text-[var(--color-text-muted)]">
                          {selected === null
                            ? 'Select an item above'
                            : !fits
                              ? 'Wrong format for this slot'
                              : 'Not ready'}
                        </p>
                      ) : null}
                    </div>
                  )
                })}
                {day.slots.length === 0 ? (
                  <p className="text-[11px] text-[var(--color-text-muted)]">—</p>
                ) : null}
              </div>
            ))}
          </div>

          {/* Any moment at all (decision 226): the backend always accepted an
              arbitrary future timestamp — only this screen used to restrict
              the choice to the default slots. */}
          <div className="mt-3 flex flex-wrap items-end gap-2 rounded-[8px] border border-dashed border-[var(--color-border)] p-3">
            <label className="flex flex-col gap-1 text-[12px] text-[var(--color-text-secondary)]">
              Custom time — any moment, in your timezone
              <Input
                type="datetime-local"
                value={customTime}
                onChange={(event) => setCustomTime(event.target.value)}
                className="w-auto"
              />
            </label>
            {(() => {
              const at = customTime ? new Date(customTime) : null
              const valid = at !== null && !Number.isNaN(at.getTime()) && at.getTime() > Date.now()
              const mode =
                selected === null
                  ? null
                  : schedulable(selected)
                    ? ('schedule' as const)
                    : movable(selected)
                      ? ('move' as const)
                      : null
              return (
                <>
                  <Button
                    variant="outline"
                    busy={pressed === 'custom-time'}
                    disabled={!valid || mode === null || busy}
                    onClick={() => {
                      if (!valid || mode === null || selected === null) return
                      const iso = at!.toISOString()
                      void (mode === 'schedule'
                        ? schedule(selected, iso, 'custom-time')
                        : move(selected, iso, 'custom-time'))
                    }}
                  >
                    <CalendarClock aria-hidden className="h-4 w-4" />
                    {mode === 'move' ? 'Move to this time' : 'Schedule at this time'}
                  </Button>
                  {selected === null ? (
                    <p className="text-[11px] text-[var(--color-text-muted)]">
                      Select an item above first.
                    </p>
                  ) : suggestedIso && customTime === toLocalInput(new Date(suggestedIso)) ? (
                    <p className="text-[11px] text-[var(--color-text-muted)]">
                      Suggested: the next Short slot after the long-form video. Press Schedule to
                      confirm it.
                    </p>
                  ) : customTime !== '' && !valid ? (
                    <p className="text-[11px] text-[var(--color-text-muted)]">
                      Pick a moment ahead of now.
                    </p>
                  ) : null}
                </>
              )
            })()}
          </div>
        </CardContent>
      </Card>

      {/* The end of the pipeline (decision 226): publish → done is a human
          decision, like the shorts → publish handover — nothing can guess
          when the curation of slots is finished, so a button says it. */}
      {canFinish ? (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[var(--color-border)] p-3">
          <p className="text-[13px] text-[var(--color-text-secondary)]">
            Everything scheduled that you meant to schedule? Marking the project Done files it away
            — scheduled uploads keep running on their own.
          </p>
          <ConfirmButton
            label="Mark project as Done"
            confirmLabel="Mark it Done"
            consequence={
              'The project leaves the pipeline and shows under Done on the Projects list. ' +
              'Nothing is cancelled: scheduled uploads still run, and every screen stays ' +
              'reachable from the rail.'
            }
            confirmVariant="primary"
            busy={pressed === 'done'}
            disabled={busy}
            onConfirm={() => act(() => markProjectDone(projectId), 'Marked as Done', 'done')}
          />
        </section>
      ) : null}
    </section>
  )
}

/**
 * The private-until-audit checklist (build spec section 9): until the API
 * compliance audit passes, `publishAt` cannot be trusted to flip the video
 * public, so the screen says what the human still owns instead of
 * pretending.
 */
function AuditChecklist() {
  return (
    <Card className="border-[var(--color-warning)]">
      <CardHeader>
        <CardTitle className="text-[14px]">
          Until the YouTube API audit passes, going public is a manual step
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ol className="flex list-decimal flex-col gap-1 pl-5 text-[13px] text-[var(--color-text-secondary)]">
          <li>Scheduling here uploads the video as private — that part is automatic.</li>
          <li>The title, description, tags and thumbnail are set on it — also automatic.</li>
          <li>
            At the scheduled time, flip it to public in YouTube Studio. Mark the audit as passed in
            Settings → Publishing once Google approves, and this step disappears.
          </li>
        </ol>
      </CardContent>
    </Card>
  )
}

function ItemEditor({
  item,
  model,
  live,
}: {
  item: PublishItemModel
  model: PublishModel
  live: boolean
}) {
  const { act, busy, pressed } = useAction()
  const record = item.record
  const isMaster = item.targetType === 'master'
  // What is stored, as the editor's fields hold it. When the stored draft
  // changes underneath (a description was just written), the fields follow.
  const storedBody = record?.descriptionBody ?? model.hook
  const storedTags = (record?.tags ?? []).join(', ')
  const storedHashtags = (record?.hashtags ?? []).join(' ')
  // Glosses are stored by chapter id: one for a chapter the script no longer
  // has is never shown (decision 303, review).
  const storedGlosses = model.chapters.map((chapter) => record?.chapterGlosses[chapter.id] ?? '')
  const storedGlossesKey = storedGlosses.join('\u0000')
  const [title, setTitle] = React.useState(record?.title ?? item.label)
  const [body, setBody] = React.useState(storedBody)
  const [tags, setTags] = React.useState(storedTags)
  const [hashtags, setHashtags] = React.useState(storedHashtags)
  const [glosses, setGlosses] = React.useState(storedGlosses)
  React.useEffect(() => setBody(storedBody), [storedBody])
  React.useEffect(() => setTags(storedTags), [storedTags])
  React.useEffect(() => setHashtags(storedHashtags), [storedHashtags])
  React.useEffect(() => setGlosses(storedGlossesKey.split('\u0000')), [storedGlossesKey])
  const titleScores = record?.titleScores ?? {}
  const unscoredTitles = unscoredDistinctTitles(record?.titleOptions ?? [], titleScores).length
  const tagChars = youtubeTagChars(
    tags
      .split(',')
      .map((tag) => tag.trim())
      .filter((tag) => tag !== ''),
  )
  const fromVidiq = new Set((record?.searchTags ?? []).map((tag) => tag.toLowerCase()))
  const markedTags = tags
    .split(',')
    .map((tag) => tag.trim())
    .filter((tag) => tag !== '' && fromVidiq.has(tag.toLowerCase()))
  const fromChannel = new Set((record?.channelTags ?? []).map((tag) => tag.toLowerCase()))
  const channelMarked = tags
    .split(',')
    .map((tag) => tag.trim())
    .filter((tag) => tag !== '' && fromChannel.has(tag.toLowerCase()))
  const [thumbError, setThumbError] = React.useState<string | null>(null)
  const [uploadingThumb, setUploadingThumb] = React.useState(false)

  const preview = composeDescription({
    body,
    chapters: isMaster
      ? model.chapters.map((chapter, index) => ({ ...chapter, gloss: glosses[index] }))
      : [],
    sources: model.sources,
    musicAttribution: model.musicAttribution,
    ...(isMaster ? { footer: model.footer } : {}),
    hashtags: splitHashtags(hashtags),
    disclaimer: model.disclaimer,
  })

  const dirty =
    title !== (record?.title ?? item.label) ||
    body !== storedBody ||
    tags !== storedTags ||
    hashtags !== storedHashtags ||
    (isMaster && glosses.join('\u0000') !== storedGlossesKey)

  // An opening saved for an earlier script (decision 303): said here, where
  // it would be published, with the current opening one press away.
  const staleNote =
    // Shown until the opening is the current one: a typo fixed in a stale
    // opening does not make it current.
    record?.bodyStale && body.trim() !== model.hook.trim()
      ? record.bodyScriptVersion !== null
        ? `This opening was written for script v${record.bodyScriptVersion}; the film is now script v${model.scriptVersion}.`
        : `This opening was written before the current script; the film is now script v${model.scriptVersion}.`
      : null

  const onThumbFile = async (file: File | undefined) => {
    if (!file) return
    setThumbError(null)
    if (file.type !== 'image/png') {
      setThumbError('Only PNGs — export one from Canva.')
      return
    }
    if (file.size > THUMB_MAX_BYTES) {
      setThumbError('That file is over YouTube’s 2 MB thumbnail limit.')
      return
    }
    // Dimensions, when the browser can decode here; the server re-checks.
    if (typeof createImageBitmap === 'function') {
      try {
        const bitmap = await createImageBitmap(file)
        const { width, height } = bitmap
        bitmap.close()
        const tooSmall = thumbnailDimensionError(item.targetType, { width, height })
        if (tooSmall) {
          setThumbError(tooSmall)
          return
        }
      } catch {
        // Undecodable here is not proof of anything; the server decides.
      }
    }
    const formData = new FormData()
    formData.set('targetType', item.targetType)
    formData.set('targetId', item.targetId)
    formData.set('file', file)
    setUploadingThumb(true)
    try {
      await act(() => uploadThumbnail(formData), 'Thumbnail stored', 'upload-thumb')
    } finally {
      setUploadingThumb(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-[14px]">
          {kindLabel(item)}: {item.label}
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4 lg:grid-cols-2">
        <div className="flex flex-col gap-3">
          {/* Title picker: the generated options as radios, free edit beside. */}
          <div className="flex flex-col gap-1">
            <span className="text-[12px] text-[var(--color-text-secondary)]">Title</span>
            <Input value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} />
            <span className="text-[11px] text-[var(--color-text-muted)]">{title.length}/100</span>
          </div>

          {record && record.titleOptions.length > 0 ? (
            <fieldset className="flex flex-col gap-1.5">
              <legend className="text-[12px] text-[var(--color-text-secondary)]">
                Generated options
              </legend>
              {record.titleOptions.map((option) => (
                <label
                  key={option}
                  className="flex min-h-[40px] cursor-pointer items-center gap-2 rounded-[8px] border border-[var(--color-border)] px-3 py-1.5 text-[13px]"
                >
                  <input
                    type="radio"
                    name={`title-${item.targetId}`}
                    checked={title === option}
                    onChange={() => setTitle(option)}
                  />
                  <span>{option}</span>
                  {(record.titleSlotMisses[option] ?? []).length > 0 ? (
                    <span className="shrink-0 text-[12px] text-[var(--color-warning)]">
                      Missing:{' '}
                      {record.titleSlotMisses[option]!.map((slot) => SLOT_LABEL[slot]).join(', ')}
                    </span>
                  ) : null}
                  {option in titleScores ? (
                    <span className="ml-auto shrink-0 text-[12px] text-[var(--color-text-secondary)]">
                      {titleScores[option] === null
                        ? 'VidIQ gave no score'
                        : `VidIQ score ${titleScores[option]}`}
                    </span>
                  ) : null}
                </label>
              ))}
            </fieldset>
          ) : null}

          {record && record.titleScoreNote ? (
            <p className="text-[13px] text-[var(--color-warning)]">{record.titleScoreNote}</p>
          ) : null}

          {isMaster && model.hasSearchBrief && unscoredTitles > 0 ? (
            <ConfirmButton
              label={`Score all titles (about ${unscoredTitles * model.titleScoreCredits} credits)`}
              confirmLabel="Score them"
              consequence={`VidIQ scores ${unscoredTitles} title${unscoredTitles === 1 ? '' : 's'} at ${model.titleScoreCredits} credits each, against this month's cap.`}
              confirmVariant="primary"
              busy={pressed === 'score-titles'}
              disabled={busy}
              onConfirm={() =>
                act(
                  () => scoreAllTitlesAction(item.targetType, item.targetId),
                  'Titles scored',
                  'score-titles',
                )
              }
            />
          ) : null}

          {live ? (
            <ConfirmButton
              label={
                <>
                  <Sparkles aria-hidden className="h-4 w-4" />
                  Generate 8 title options
                </>
              }
              confirmLabel="Generate"
              consequence="One small model call — a fraction of a cent against the metadata task's budget."
              confirmVariant="primary"
              busy={pressed === 'titles'}
              disabled={busy}
              onConfirm={() =>
                act(
                  () => generateTitles(item.targetType, item.targetId),
                  'Titles generated',
                  'titles',
                )
              }
            />
          ) : (
            <Button
              variant="outline"
              busy={pressed === 'titles'}
              disabled={busy}
              onClick={() =>
                void act(
                  () => generateTitles(item.targetType, item.targetId),
                  'Titles generated',
                  'titles',
                )
              }
            >
              <Sparkles aria-hidden className="h-4 w-4" />
              Generate 8 title options (mock)
            </Button>
          )}

          {/* The search description (decision 303): one call writes the
              opening, the chapter notes, the hashtags and tags from the claim
              list and the film; every part stays editable below. */}
          {live ? (
            <ConfirmButton
              label={
                <>
                  <Sparkles aria-hidden className="h-4 w-4" />
                  Write a search description
                </>
              }
              confirmLabel="Write it"
              consequence="One small model call, a fraction of a cent. It replaces the opening, the chapter notes and the hashtags, and adds to the tags."
              confirmVariant="primary"
              busy={pressed === 'description'}
              disabled={busy}
              onConfirm={() =>
                act(
                  () => generateDescription(item.targetType, item.targetId),
                  'Search description written',
                  'description',
                )
              }
            />
          ) : (
            <Button
              variant="outline"
              busy={pressed === 'description'}
              disabled={busy}
              onClick={() =>
                void act(
                  () => generateDescription(item.targetType, item.targetId),
                  'Search description written',
                  'description',
                )
              }
            >
              <Sparkles aria-hidden className="h-4 w-4" />
              Write a search description (mock)
            </Button>
          )}

          {staleNote ? (
            <div className="flex flex-col gap-2 rounded-[8px] border border-[var(--color-warning)]/40 p-2">
              <p className="text-[13px] text-[var(--color-warning)]">{staleNote}</p>
              <Button variant="outline" disabled={busy} onClick={() => setBody(model.hook)}>
                Use the current opening
              </Button>
            </div>
          ) : null}

          <label className="flex flex-col gap-1 text-[12px] text-[var(--color-text-secondary)]">
            Description — your opening; chapters, sources and the disclaimer are appended
            <textarea
              value={body}
              rows={5}
              onChange={(e) => setBody(e.target.value)}
              className="rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-[13px] text-[var(--color-text-primary)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
            />
          </label>

          {isMaster && model.chapters.length > 0 ? (
            <fieldset className="flex flex-col gap-1.5">
              <legend className="text-[12px] text-[var(--color-text-secondary)]">
                Chapter notes for search, printed after each chapter title
              </legend>
              {model.chapters.map((chapter, index) => (
                <label
                  key={`${chapter.title}-${index}`}
                  className="flex flex-col gap-1 text-[12px] text-[var(--color-text-muted)]"
                >
                  {index === 0 ? '0:00' : formatTimestamp(chapter.startMs)} {chapter.title}
                  <Input
                    aria-label={`Search note for ${chapter.title}`}
                    value={glosses[index] ?? ''}
                    maxLength={CHAPTER_GLOSS_MAX}
                    onChange={(e) =>
                      setGlosses((current) =>
                        model.chapters.map((_, at) =>
                          at === index ? e.target.value : (current[at] ?? ''),
                        ),
                      )
                    }
                  />
                </label>
              ))}
            </fieldset>
          ) : null}

          <label className="flex flex-col gap-1 text-[12px] text-[var(--color-text-secondary)]">
            Hashtags, three at most, shown above the title
            <Input value={hashtags} onChange={(e) => setHashtags(e.target.value)} />
          </label>

          <label className="flex flex-col gap-1 text-[12px] text-[var(--color-text-secondary)]">
            Tags, comma-separated (max 60) · {tagChars}/{YOUTUBE_TAGS_MAX_CHARS} characters
            <Input value={tags} onChange={(e) => setTags(e.target.value)} />
          </label>
          {tagChars > YOUTUBE_TAGS_MAX_CHARS ? (
            <p role="alert" className="text-[12px] text-[var(--color-danger)]">
              Over YouTube&apos;s tag limit: a tag with a space counts its two quotes. Remove some
              before you schedule.
            </p>
          ) : null}
          {markedTags.length > 0 ? (
            <ul className="flex flex-wrap gap-1.5" aria-label="Tags that came from VidIQ">
              {markedTags.map((tag) => (
                <li key={tag}>
                  <Badge tone="muted">
                    {tag}
                    <span>from VidIQ</span>
                  </Badge>
                </li>
              ))}
            </ul>
          ) : null}

          {channelMarked.length > 0 ? (
            <ul className="flex flex-wrap gap-1.5" aria-label="Tags that came from the channel">
              {channelMarked.map((tag) => (
                <li key={tag}>
                  <Badge tone="muted">
                    {tag}
                    <span>Channel</span>
                  </Badge>
                </li>
              ))}
            </ul>
          ) : null}
          {(record?.channelTagsDropped ?? []).length > 0 ? (
            <p className="text-[12px] text-[var(--color-text-secondary)]">
              Left out to keep room: {(record?.channelTagsDropped ?? []).join(', ')}
            </p>
          ) : null}

          {dirty ? (
            <Button
              variant="outline"
              busy={pressed === 'save-draft'}
              disabled={busy}
              onClick={() =>
                void act(
                  () =>
                    savePublishDraft(item.targetType, item.targetId, {
                      title,
                      descriptionBody: body,
                      tags,
                      hashtags,
                      ...(isMaster
                        ? {
                            chapterGlosses: Object.fromEntries(
                              model.chapters.map((chapter, index) => [
                                chapter.id,
                                glosses[index] ?? '',
                              ]),
                            ),
                          }
                        : {}),
                    }),
                  'Draft saved',
                  'save-draft',
                )
              }
            >
              <Save aria-hidden className="h-4 w-4" />
              Save draft
            </Button>
          ) : null}

          {/* Thumbnails — required on masters, optional on Shorts (decision
              232). The strip's geometry is RESERVED: uploading changes
              pixels, never the panel's layout — the old grow-per-upload rows
              lurched the Schedule card ~100px per PNG (owner report,
              2026-09-10). */}
          <div className="flex flex-col gap-2">
            <span className="text-[12px] text-[var(--color-text-secondary)]">
              {thumbnailHint(item.targetType)}
            </span>
            <div
              data-testid="thumb-dropzone"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                void onThumbFile(e.dataTransfer.files[0])
              }}
              className="flex flex-col items-start gap-2 rounded-[8px] border border-dashed border-[var(--color-border)] p-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex">
                  <input
                    type="file"
                    accept="image/png"
                    className="sr-only"
                    onChange={(e) => {
                      void onThumbFile(e.target.files?.[0])
                      e.target.value = ''
                    }}
                  />
                  <span className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-[8px] border border-[var(--color-border)] px-3 py-2 text-[13px]">
                    {uploadingThumb ? (
                      <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
                    ) : (
                      <ImagePlus aria-hidden className="h-4 w-4" />
                    )}
                    Choose a PNG…
                  </span>
                </label>
                <a
                  href="https://www.canva.com/youtube-thumbnails/templates/"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-[8px] border border-[var(--color-border)] px-3 py-2 text-[13px] text-[var(--color-accent-text)]"
                >
                  Open the Canva thumbnail templates
                </a>
              </div>
              {thumbError ? (
                <p className="text-[12px] text-[var(--color-danger)]">{thumbError}</p>
              ) : null}
              {isMaster ? (
                <ThumbnailSet item={item} busy={busy} />
              ) : (
                <>
                  {/* The constant-height strip: tiles side by side, placeholder
                  when empty, so an upload swaps words for a tile at the same
                  height instead of growing the panel. The 109px is one tile:
                  45 image + 16 caption + a 40px button + the two 4px gaps
                  between them (re-derived for the 4px unit, decision 242). */}
                  <div className="flex min-h-[109px] w-full flex-wrap items-start gap-2">
                    {(record?.thumbs ?? []).length === 0 ? (
                      <p className="self-center text-[12px] text-[var(--color-text-muted)]">
                        No thumbnails stored yet.
                      </p>
                    ) : (
                      (record?.thumbs ?? []).map((thumb, index) => (
                        <div key={thumb.key} className="flex w-[100px] flex-col gap-1">
                          {thumb.url ? (
                            // A presigned R2 URL, not an optimisable asset — plain img.
                            <img
                              src={thumb.url}
                              alt={`Thumbnail ${index + 1}`}
                              className="h-[45px] w-[80px] rounded-[4px] border border-[var(--color-border)] object-cover"
                            />
                          ) : (
                            <span className="flex h-[45px] w-[80px] items-center justify-center rounded-[4px] border border-[var(--color-border)] text-[10px] text-[var(--color-text-muted)]">
                              PNG
                            </span>
                          )}
                          <span className="min-h-[16px] text-[11px] leading-[16px] whitespace-nowrap text-[var(--color-text-muted)]">
                            {index === 0 ? 'Set via the API' : 'Test & Compare'}
                          </span>
                          {/* No icon: the tile is 100px wide and the label is the
                          requirement (spec section 11.1), not the glyph. */}
                          <Button
                            variant="outline"
                            className="w-full px-2"
                            busy={pressed === `rm-${thumb.key}`}
                            disabled={busy}
                            onClick={() =>
                              void act(
                                () => removeThumbnail(item.targetType, item.targetId, thumb.key),
                                'Thumbnail removed',
                                `rm-${thumb.key}`,
                              )
                            }
                          >
                            Remove
                          </Button>
                        </div>
                      ))
                    )}
                  </div>
                  {/* Static, so it never appears/disappears under the cursor. */}
                  <p className="flex items-center gap-1.5 text-[12px] text-[var(--color-text-secondary)]">
                    <Check aria-hidden className="h-3.5 w-3.5" />
                    Only the first is set via the API — set up Test &amp; Compare with the others in
                    YouTube Studio yourself.
                  </p>
                </>
              )}
            </div>
          </div>
        </div>

        {/* The live preview: exactly what the schedule action will write. */}
        <div className="flex flex-col gap-1">
          <span className="text-[12px] text-[var(--color-text-secondary)]">
            Description preview · {preview.description.length}/5000
            {preview.droppedSources > 0
              ? ` · ${preview.droppedSources} source(s) trimmed to fit`
              : ''}
          </span>
          <pre className="max-h-[420px] overflow-auto rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] p-3 font-sans text-[12px] whitespace-pre-wrap text-[var(--color-text-secondary)]">
            {preview.description}
          </pre>
          {item.targetType === 'master' && model.chapters.length > 0 ? (
            <p className="text-[11px] text-[var(--color-text-muted)]">
              Chapter stamps come from the master timeline: first chapter at 0:00, last at{' '}
              {formatTimestamp(model.chapters[model.chapters.length - 1]!.startMs)}.
            </p>
          ) : null}
        </div>
      </CardContent>
    </Card>
  )
}
