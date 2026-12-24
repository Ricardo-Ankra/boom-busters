'use client'

import * as React from 'react'
import { CalendarClock, Check, Loader2, RefreshCw } from 'lucide-react'
import { ConfirmButton } from '@/components/confirm-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { kindLabel } from '@/lib/line-up-model'
import type { PublishItemModel, PublishModel, PublishRecordProp } from '@/lib/publish-review'
import {
  PUBLISH_STATUS_LABELS,
  PUBLISH_STATUS_TONES,
  publishStatusInFlight,
  type PublishStatus,
} from '@/lib/publish-status'
import { CohesionPanel } from './cohesion-panel'
import { RetentionOverlay } from './retention-overlay'
import { DemandNowCard } from './demand-now-card'
import { SearchReportCard } from './search-report-card'
import {
  markProjectDone,
  publishNow,
  refreshAnalytics,
  requestLinkCommentAction,
  reschedulePublish,
  retryPublish,
  schedulePublish,
  unlinkPublishRecord,
} from './publish-actions'
import { MasterPanel } from './master-panel'
import { setShortRelatedLink } from './shorts-actions'
import { ShortEditor } from './short-editor'
import { useAction } from './project-controls'

/**
 * The Publish screen (build spec section 11.3): a week calendar built from
 * the Publishing settings' default slots, the selected item's editor (the
 * master's panel with its test kit and four numbered sections, or a Short's
 * editor), status chips through draft→uploading→scheduled→live, and mapped
 * errors with a retry.
 *
 * Scheduling is click-first — select an item, press the slot's own button —
 * with drag-to-slot layered on top, because the E2E suite asserts no action
 * needs anything but a visible button (spec section 13).
 */

const DAYS_SHOWN = 14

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

/** The likenesses that are real people: the label's list less the invented ones. */
function realLikenesses(item: PublishItemModel): string[] {
  return item.syntheticLikenesses.filter((name) => !item.inventedPeople.includes(name))
}

function keyOf(item: PublishItemModel): string {
  return `${item.targetType}:${item.targetId}`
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

/** Statuses from the upload onward: the video exists on YouTube, so the master's test kit applies. */
const UPLOADED_STATUSES: ReadonlySet<string> = new Set([
  'uploading',
  'uploaded',
  'scheduled',
  'live',
])

/** The item card's first button: what it opens, and that it is open. */
function cardButtonLabel(item: PublishItemModel, isSelected: boolean): string {
  if (item.targetType === 'master') {
    const afterUpload = UPLOADED_STATUSES.has(item.record?.status ?? 'draft')
    if (afterUpload) return isSelected ? 'Test kit open' : 'Open the test kit'
    return isSelected ? 'Titles and thumbnails open' : 'Open titles and thumbnails'
  }
  if (movable(item)) return isSelected ? 'Pick a new slot below' : 'Move the slot or edit the text'
  return isSelected ? 'Editing' : 'Edit metadata'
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
  // The first item that can still be scheduled; when none can, the master (a
  // published project opens on its test kit); with no master, nothing.
  const [selectedKey, setSelectedKey] = React.useState<string | null>(() => {
    const first =
      model.items.find(schedulable) ?? model.items.find((item) => item.targetType === 'master')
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
  // Moments other projects on the channel hold (decision 568): one channel,
  // one video per moment, so these slots offer nothing here.
  const takenElsewhere = new Map(model.channelTaken.map((taken) => [taken.iso, taken]))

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

      {model.demandNow !== null ? (
        <DemandNowCard projectId={projectId} model={model.demandNow} />
      ) : null}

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
                {realLikenesses(item).length > 0 ? (
                  <p className="text-[12px] text-[var(--color-text-secondary)]">
                    {`AI likenesses of real people (${realLikenesses(item).join(', ')}).`}
                  </p>
                ) : null}
                {item.inventedPeople.length > 0 ? (
                  <p className="text-[12px] text-[var(--color-text-secondary)]">
                    {`AI-generated invented people (${item.inventedPeople.join(', ')}).`}
                  </p>
                ) : null}
                {item.syntheticLikenesses.length > 0 ? (
                  <p className="text-[12px] text-[var(--color-text-secondary)]">
                    The altered-content label is set on upload.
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
                    {/* A scheduled Short's title is Studio's to edit; its slot and
                        its description are still ours: selecting it opens the
                        editor and arms the calendar's Move-here buttons below. A master opens on
                        its test kit once it is on YouTube, else on its titles
                        and thumbnails. */}
                    {cardButtonLabel(item, isSelected)}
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
                {isSelected && item.targetType === 'master' && movable(item) ? (
                  <p className="text-[12px] text-[var(--color-text-secondary)]">
                    Pick a new slot below to move it.
                  </p>
                ) : null}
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
                {/* Decision 538: the documentary link posted as a comment on the Short. */}
                {item.targetType === 'short' && item.record?.youtubeVideoId ? (
                  <LinkCommentLine
                    videoId={item.record.youtubeVideoId}
                    status={item.record.linkCommentStatus}
                    error={item.record.linkCommentError}
                    busy={busy}
                    pressed={pressed === `link-comment-${item.targetId}`}
                    onRequest={() =>
                      void act(
                        () => requestLinkCommentAction(item.targetId),
                        'The link comment is queued',
                        `link-comment-${item.targetId}`,
                      )
                    }
                  />
                ) : null}
              </CardContent>
            </Card>
          )
        })}
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* The item editor                                                     */}
      {/* ------------------------------------------------------------------ */}
      {selected && selected.targetType === 'master' ? (
        <MasterPanel key={selectedKey} item={selected} model={model} live={live} />
      ) : selected ? (
        <ShortEditor key={selectedKey} item={selected} model={model} live={live} />
      ) : null}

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
            timezone. Select an item, then press its slot — or drag the card onto one. A slot
            another project on this channel holds shows as taken.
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
                  const elsewhere = occupant ? undefined : takenElsewhere.get(slot.iso)
                  const fits = selected !== null && slotKindFor(selected) === slot.kind
                  // A slot occupied by the SELECTED draft still offers its
                  // button: a runner refusal (or a failed event send) leaves
                  // the record draft-with-slot, and re-pressing the same slot
                  // is how the upload is asked for again once it is fixed.
                  const offerable =
                    (!occupant || occupant === selected) &&
                    !elsewhere &&
                    selected !== null &&
                    fits &&
                    schedulable(selected)
                  // The already-on-YouTube counterpart: an empty slot offers
                  // to MOVE the selected scheduled item here. Its own current
                  // slot offers nothing — there is nowhere to move to.
                  const moveOfferable =
                    !occupant && !elsewhere && selected !== null && fits && movable(selected)
                  return (
                    <div
                      key={slot.iso}
                      onDragOver={(event) => {
                        if (!occupant && !elsewhere) event.preventDefault()
                      }}
                      onDrop={(event) => {
                        event.preventDefault()
                        const dropped = event.dataTransfer.getData('text/boom-busters-item')
                        const item = model.items.find((candidate) => keyOf(candidate) === dropped)
                        if (!item || occupant || elsewhere || slotKindFor(item) !== slot.kind)
                          return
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
                      {elsewhere ? (
                        <>
                          <p className="truncate text-[12px] text-[var(--color-text-secondary)]">
                            Taken by {elsewhere.projectTitle}
                          </p>
                          {elsewhere.targetType === 'short' ? (
                            <p className="truncate text-[11px] text-[var(--color-text-muted)]">
                              {elsewhere.label}
                            </p>
                          ) : null}
                        </>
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
                      ) : !occupant && !elsewhere ? (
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
              const takenThere = valid ? takenElsewhere.get(at!.toISOString()) : undefined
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
                    disabled={!valid || takenThere !== undefined || mode === null || busy}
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
                  ) : takenThere ? (
                    <p className="text-[11px] text-[var(--color-text-muted)]">
                      {takenThere.projectTitle} already has a video going out at this moment. Pick
                      another time.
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
 * Decision 538: one line and at most one button for a Short's link comment,
 * by status. Pending has no button: the runner posts it once the Short and
 * the documentary are both public.
 */
function LinkCommentLine({
  videoId,
  status,
  error,
  busy,
  pressed,
  onRequest,
}: {
  videoId: string
  status: PublishRecordProp['linkCommentStatus']
  error: string | null | undefined
  busy: boolean
  pressed: boolean
  onRequest: () => void
}) {
  if (status === 'pending') {
    return (
      <p className="text-[12px] text-[var(--color-text-secondary)]">
        The link comment posts once this Short and the documentary are both public.
      </p>
    )
  }
  if (status === 'posted') {
    return (
      <p className="flex flex-wrap items-center gap-x-3 text-[12px] text-[var(--color-text-secondary)]">
        Link comment posted. Pin it on the Short in YouTube Studio.
        <a
          href={`https://studio.youtube.com/video/${videoId}/comments`}
          target="_blank"
          rel="noreferrer noopener"
          className="-my-[11px] py-[11px] text-[var(--color-accent-text)] underline"
        >
          Open in Studio
        </a>
      </p>
    )
  }
  return (
    <div className="flex flex-col gap-2">
      {status === 'failed' && error ? (
        <p className="text-[12px] text-[var(--color-danger)]">{error}</p>
      ) : null}
      <div>
        <Button variant="outline" busy={pressed} disabled={busy} onClick={onRequest}>
          {status === 'failed' ? 'Try again' : 'Post link comment'}
        </Button>
      </div>
    </div>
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
