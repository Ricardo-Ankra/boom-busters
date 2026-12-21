'use client'

import { Maximize2 } from 'lucide-react'
import * as React from 'react'
import { useRouter } from 'next/navigation'
import {
  MAX_SET_PLATES,
  parseOccupants,
  SET_OCCUPANTS_TEXT_MAX,
  SET_VIEW_REQUESTS,
} from '@boom-busters/schemas'
import type { ProjectSet, SetPlateView, SetViewRequest, SlotCandidate } from '@boom-busters/schemas'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input, Label, Select } from '@/components/ui/input'
import { useToast } from '@/components/ui/toast'
import { ConfirmButton } from '@/components/confirm-button'
import { CandidateLightbox, candidateThumb } from '@/components/candidate-media'
import { readImageSize, toUploadableImage } from '@/lib/client-image'
import {
  addSetAction,
  addSetPlateFromUrlAction,
  buildSetSheetAction,
  restoreSetsFromBookAction,
  chooseSetPlateAction,
  createSetPlateUploadAction,
  finaliseSetPlateAction,
  generateOccupiedViewAction,
  generateSetPlateAction,
  redraftSetLayoutAction,
  removeSetAction,
  removeSetPlateAction,
  updateSetAction,
  type ActionResult,
} from './set-actions'

/**
 * The Set card (decision 264): the rooms this film returns to, and the
 * producer's reference plates of them. `cast-card.tsx` with different nouns:
 * a room needs the same treatment a face does, so the same room reads as the
 * same room across every still that shows it.
 *
 * Sets arrive by themselves: each draft of the Director's Book adds every
 * named location with a look line (decision 264, mirroring decision 253
 * (j)). The card opens itself while any set is still without a plate,
 * because the plate is the one thing only the producer can supply, or the
 * one plate the producer can ask the model to invent from the look alone.
 *
 * Plates go browser -> R2 on a presigned PUT, the same "Upload own" shape as
 * the cast's photos, and can also arrive by web address or by generation:
 * `generateSetPlateAction` returns candidates from the look alone and stores
 * nothing until `chooseSetPlateAction` picks one. The candidates are shown
 * the way the visual board shows a slot's (`components/candidate-media`):
 * the same strip, the same full-size Preview, the same click to choose.
 */

/** What each generated view is called on the card (decision 275). */
const VIEW_REQUEST_LABELS: Record<SetViewRequest, string> = {
  north: "North, the first plate's view",
  east: 'East',
  south: 'South, the reverse',
  west: 'West',
  detail: 'Detail, close on the furniture',
}

/** A generated batch and the view asked for each candidate, which decides the view a chosen plate records. */
interface CandidateBatch {
  list: SlotCandidate[]
  views: SetPlateView[]
  /** The batch is for the set's occupied view (decision 549): a pick replaces it and never counts against the plate cap. */
  occupied?: boolean
}

/** The caption under each plate: the direction it shows, or "Other" when nobody said. */
const VIEW_LABELS: Record<SetPlateView, string> = {
  north: 'North',
  east: 'East',
  south: 'South',
  west: 'West',
  detail: 'Detail',
  other: 'Other',
}

export interface SetCardProps {
  projectId: string
  sets: readonly ProjectSet[]
  /** Presigned GET per plate content hash; absent in mock storage. */
  plateUrls: Readonly<Record<string, string>>
  /** What Generate a plate will spend on the routed stills model, in USD. */
  plateEstimateUsd: number
  /**
   * What another view of each plated set will spend, by set id. It carries
   * the set's plates, so it may take the reference route, which on fal costs
   * more than the plain one. Falls back to `plateEstimateUsd`.
   */
  viewEstimatesUsd?: Readonly<Record<string, number>>
  /**
   * What the occupied view of each set with occupants and a plate will spend,
   * by set id (decision 549). It is a still conditioned on the north plate that
   * buys a plate's count of images, so it is priced on that route.
   */
  occupiedEstimatesUsd?: Readonly<Record<string, number>>
  /** What "Build the set" will spend on the routed set-sheet model, in USD (decision 275). */
  sheetEstimateUsd?: number
  /** Sets removed that the Director's Book still names (decision 291). */
  restorable?: readonly string[]
}

/** `run` results a wider shape than `ActionResult` can carry, such as the candidates a generate call returns. */
type ActResult = ActionResult & {
  candidates?: SlotCandidate[]
  layout?: string
  views?: SetPlateView[]
}
type Act = (
  key: string,
  run: () => Promise<ActResult>,
  success: string,
  onOk?: (result: ActResult) => void,
) => Promise<void>

export function SetCard({
  projectId,
  sets,
  plateUrls,
  plateEstimateUsd,
  viewEstimatesUsd = {},
  occupiedEstimatesUsd = {},
  sheetEstimateUsd,
  restorable = [],
}: SetCardProps) {
  const router = useRouter()
  const { toast } = useToast()
  const [busy, setBusy] = React.useState<string | null>(null)
  const [open, setOpen] = React.useState(
    sets.length === 0 || sets.some((set) => set.plates.length === 0),
  )
  const unplated = sets.filter((set) => set.plates.length === 0).length
  // Held here, not in each row, so hiding the sets does not throw away
  // candidates that were paid for. Keyed by set id.
  const [candidates, setCandidates] = React.useState<Record<string, CandidateBatch>>({})
  // Candidates already added as plates this session. A live candidate is
  // also recognised by its storage key (see `isAdded`); a mock one is not.
  const [added, setAdded] = React.useState<ReadonlySet<string>>(new Set())

  const act: Act = React.useCallback(
    async (key, run, success, onOk) => {
      setBusy(key)
      try {
        const result = await run()
        if (result.ok) {
          toast({ title: success })
          onOk?.(result)
          router.refresh()
        } else {
          toast({ title: 'That did not work', description: result.error, variant: 'error' })
        }
      } catch {
        toast({
          title: 'That did not work',
          description: 'The request never reached the server. Try again.',
          variant: 'error',
        })
      } finally {
        setBusy(null)
      }
    },
    [router, toast],
  )

  return (
    <Card aria-label="Sets">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle>Sets</CardTitle>
          <CardDescription>
            The rooms this film returns to. Every location the Director&apos;s Book names is added
            here with a look line when it is drafted; add any it missed, remove any it should not
            show. Reference plates keep the same room the same room across every generated still of
            it.
          </CardDescription>
          {unplated > 0 ? (
            <p className="mt-2 text-[12px] text-[var(--color-warning)]" role="status">
              {unplated === 1
                ? '1 set still needs a plate.'
                : `${unplated} sets still need a plate.`}
            </p>
          ) : null}
          {restorable.length > 0 ? (
            <p className="mt-2 text-[12px] text-[var(--color-text-secondary)]">
              Removed, but still in the Director&apos;s Book: {restorable.join(', ')}.
            </p>
          ) : null}
          {/* Restore was read as the only way on (decision 550): say where new sets come from. */}
          {restorable.length > 0 ? (
            <p className="mt-1 text-[12px] text-[var(--color-text-secondary)]">
              Restore brings back the same sets. For new ones, press Redraft with a new cast and
              sets on the Direction card.
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {restorable.length > 0 ? (
            <Button
              variant="outline"
              disabled={busy !== null}
              onClick={() =>
                void act(
                  'restore',
                  () => restoreSetsFromBookAction(projectId),
                  `Restored ${restorable.length} ${restorable.length === 1 ? 'set' : 'sets'} from the book. ` +
                    `Press Re-plan shot list for the plan to use ${restorable.length === 1 ? 'it' : 'them'}.`,
                )
              }
            >
              Restore {restorable.length} {restorable.length === 1 ? 'set' : 'sets'} from the book
            </Button>
          ) : null}
          {sets.length > 0 ? (
            <Button variant="outline" onClick={() => setOpen((value) => !value)}>
              {open ? 'Hide sets' : 'Edit sets'}
            </Button>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        {!open ? (
          <ul aria-label="Set list" className="flex flex-wrap gap-3">
            {sets.map((set) => (
              <li key={set.id} className="flex items-center gap-2">
                <SetThumbnail set={set} plateUrls={plateUrls} />
                <span className="text-[13px]">
                  {set.name}
                  {set.plates.length === 0 ? (
                    <span className="text-[var(--color-text-muted)]"> · no plate yet</span>
                  ) : (
                    <span className="text-[var(--color-text-muted)]">
                      {' '}
                      · {set.plates.length} {set.plates.length === 1 ? 'plate' : 'plates'}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <>
            {sets.map((set) => (
              <SetRow
                key={set.id}
                set={set}
                plateUrls={plateUrls}
                plateEstimateUsd={
                  set.plates.length > 0
                    ? (viewEstimatesUsd[set.id] ?? plateEstimateUsd)
                    : plateEstimateUsd
                }
                occupiedEstimateUsd={occupiedEstimatesUsd[set.id] ?? plateEstimateUsd}
                sheetEstimateUsd={sheetEstimateUsd}
                busy={busy}
                act={act}
                batch={candidates[set.id] ?? null}
                onBatch={(batch) =>
                  setCandidates((current) => {
                    const next = { ...current }
                    if (batch === null) delete next[set.id]
                    else next[set.id] = batch
                    return next
                  })
                }
                added={added}
                onAdded={(id) => setAdded((current) => new Set(current).add(id))}
              />
            ))}
            <AddSet projectId={projectId} busy={busy} act={act} />
          </>
        )}
      </CardContent>
    </Card>
  )
}

function SetThumbnail({
  set,
  plateUrls,
}: {
  set: ProjectSet
  plateUrls: Readonly<Record<string, string>>
}) {
  const first = set.plates[0]
  const url = first ? plateUrls[first.contentHash] : undefined
  const initials = set.name
    .split(/\s+/)
    .map((part) => part[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase()
  return url ? (
    <img
      src={url}
      alt={set.name}
      className="h-10 w-10 rounded-md object-cover"
      width={40}
      height={40}
    />
  ) : (
    <span
      aria-hidden
      className="grid h-10 w-10 place-items-center rounded-md bg-[var(--color-surface-2)] text-[12px]"
    >
      {initials}
    </span>
  )
}

function SetRow({
  set,
  plateUrls,
  plateEstimateUsd,
  occupiedEstimateUsd,
  sheetEstimateUsd,
  busy,
  act,
  batch,
  onBatch,
  added,
  onAdded,
}: {
  set: ProjectSet
  plateUrls: Readonly<Record<string, string>>
  plateEstimateUsd: number
  occupiedEstimateUsd: number
  sheetEstimateUsd?: number
  busy: string | null
  act: Act
  batch: CandidateBatch | null
  onBatch: (batch: CandidateBatch | null) => void
  added: ReadonlySet<string>
  onAdded: (candidateId: string) => void
}) {
  const [name, setName] = React.useState(set.name)
  const [look, setLook] = React.useState(set.look)
  const [layout, setLayout] = React.useState(set.layout)
  // The server drafts the inventory after the first plate lands (Task 3), so
  // a changed stored value replaces the field.
  React.useEffect(() => setLayout(set.layout), [set.layout])
  const [occupants, setOccupants] = React.useState(set.occupants)
  React.useEffect(() => setOccupants(set.occupants), [set.occupants])
  const occupiedInputRef = React.useRef<HTMLInputElement | null>(null)
  // The occupied view (decision 549) is offered once there are saved
  // occupants to draw; generating it also needs the north plate it is built on.
  const hasOccupants = parseOccupants(set.occupants).length > 0
  const hasNorth = set.plates.some((plate) => plate.view === 'north')
  // The first plate is always the north view; after that the default is the
  // view a set with one plate most lacks.
  const [view, setView] = React.useState<SetViewRequest>('south')
  const plated = set.plates.length > 0
  const candidates = batch?.list ?? null
  const [plateUrl, setPlateUrl] = React.useState('')
  // Which candidate the Preview shows, or null when it is closed.
  const [previewIndex, setPreviewIndex] = React.useState<number | null>(null)
  const inputRef = React.useRef<HTMLInputElement | null>(null)
  const rowBusy = busy !== null && busy.startsWith(set.id)
  /** Whether another plate would fit: the one condition every way in shares. */
  const room = set.plates.length < MAX_SET_PLATES
  // An occupied-view batch replaces the stored view, so the plate cap does not apply to it.
  const occupiedBatch = batch?.occupied === true
  const canAdd = occupiedBatch || room
  const isAdded = (candidate: SlotCandidate): boolean =>
    added.has(candidate.id) ||
    [...set.plates, ...(set.occupiedPlate ? [set.occupiedPlate] : [])].some(
      (plate) => candidate.r2Key?.endsWith(`/${plate.contentHash}.png`) === true,
    )
  const choose = (candidate: SlotCandidate, index: number) =>
    act(
      `${set.id}:choose`,
      () =>
        chooseSetPlateAction({
          setId: set.id,
          r2Key: candidate.r2Key ?? null,
          sourceUrl: candidate.sourceUrl,
          width: candidate.width ?? 0,
          height: candidate.height ?? 0,
          ...(occupiedBatch ? { occupied: true } : {}),
          ...(!occupiedBatch && batch?.views[index] ? { view: batch.views[index] } : {}),
        }),
      occupiedBatch ? 'Occupied view saved' : 'Plate added',
      () => onAdded(candidate.id),
    )

  const upload = async (picked: File, occupied = false): Promise<ActionResult> => {
    // An AVIF becomes a JPEG before anything else happens, so the hash, the
    // upload and the recorded plate all describe the file the models will
    // actually be given (decision 266).
    const ready = await toUploadableImage(picked)
    if (!ready.ok) return ready
    const file = ready.file

    const bytes = new Uint8Array(await file.arrayBuffer())
    const digest = await crypto.subtle.digest('SHA-256', bytes)
    const contentHash = Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')

    const created = await createSetPlateUploadAction({
      setId: set.id,
      mimeType: file.type,
      fileSize: file.size,
      contentHash,
      ...(occupied ? { occupied: true } : {}),
    })
    if (!created.ok || !created.url) return created

    const put = await fetch(created.url, {
      method: 'PUT',
      body: file,
      headers: { 'Content-Type': file.type },
    })
    if (!put.ok) {
      return { ok: false, error: `Storage refused the upload (${put.status}). Try again.` }
    }

    const size = await readImageSize(file)
    return finaliseSetPlateAction({
      setId: set.id,
      mimeType: file.type,
      contentHash,
      width: size.width,
      height: size.height,
      ...(occupied ? { occupied: true } : {}),
    })
  }

  return (
    <section
      aria-label={set.name}
      className="space-y-3 rounded-md border border-[var(--color-border)] p-3"
    >
      <div className="space-y-1">
        <Label htmlFor={`set-${set.id}-name`}>Name</Label>
        <Input
          id={`set-${set.id}-name`}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </div>

      <div className="space-y-1">
        <Label htmlFor={`set-${set.id}-look`}>Look</Label>
        <textarea
          id={`set-${set.id}-look`}
          rows={3}
          value={look}
          onChange={(event) => setLook(event.target.value)}
          className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] p-2 text-[13px]"
        />
      </div>

      <div className="space-y-1">
        <Label htmlFor={`set-${set.id}-layout`}>Room inventory</Label>
        <textarea
          id={`set-${set.id}-layout`}
          rows={6}
          maxLength={1500}
          value={layout}
          onChange={(event) => setLayout(event.target.value)}
          placeholder={
            'North wall: …\nEast wall: …\nSouth wall: …\nWest wall: …\nCentre: …\nLight: …'
          }
          className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] p-2 font-mono text-[12px]"
        />
        <p className="text-[12px] text-[var(--color-text-muted)]">
          One line per wall, then Centre and Light. It travels with every shot in this room, so
          walls no plate shows stay the same.
        </p>
        {set.plates.length > 0 && set.layout.trim() === '' ? (
          <p className="text-[12px] text-[var(--color-text-muted)]" role="status">
            No inventory yet; write it, or press Redraft from plate.
          </p>
        ) : null}
        {set.plates.length > 0 ? (
          <ConfirmButton
            variant="outline"
            busy={rowBusy}
            label="Redraft from plate"
            confirmLabel="Replace the inventory"
            consequence="It is drafted again from the first plate, and your edits to it are lost."
            onConfirm={() =>
              act(
                `${set.id}:layout`,
                () => redraftSetLayoutAction(set.id),
                'Inventory redrafted',
                (result) => setLayout(result.layout ?? layout),
              )
            }
          />
        ) : null}
      </div>

      <div className="space-y-2">
        <p className="text-[12px] text-[var(--color-text-muted)]">
          Reference plates
          {set.plates.length === 0 ? (
            <span className="text-[var(--color-warning)]">
              {' '}
              · none yet; stills of {set.name} are drawn from the look alone until one is added
            </span>
          ) : null}
        </p>
        <ul aria-label={`${set.name} plates`} className="flex flex-wrap gap-3">
          {set.plates.map((plate) => {
            const url = plateUrls[plate.contentHash]
            return (
              <li key={plate.contentHash} className="w-28 space-y-1">
                {url ? (
                  <img
                    src={url}
                    alt={`${set.name}, ${VIEW_LABELS[plate.view].toLowerCase()} view`}
                    className="h-28 w-28 rounded-md object-cover"
                    width={112}
                    height={112}
                  />
                ) : (
                  <div className="grid h-28 w-28 place-items-center rounded-md bg-[var(--color-surface-2)] text-[12px]">
                    {VIEW_LABELS[plate.view]}
                  </div>
                )}
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] text-[var(--color-text-muted)]">
                    {VIEW_LABELS[plate.view]}
                  </span>
                  <Button
                    variant="ghost"
                    disabled={rowBusy}
                    aria-label={`Remove ${VIEW_LABELS[plate.view].toLowerCase()} plate of ${set.name}`}
                    onClick={() =>
                      act(
                        `${set.id}:plate`,
                        () =>
                          removeSetPlateAction({ setId: set.id, contentHash: plate.contentHash }),
                        'Plate removed',
                      )
                    }
                  >
                    Remove
                  </Button>
                </div>
              </li>
            )
          })}
          {room ? (
            <li className="w-28 space-y-1">
              <Button
                variant="outline"
                className="h-28 w-28"
                disabled={rowBusy}
                onClick={() => inputRef.current?.click()}
              >
                Add plate
              </Button>
              <input
                ref={inputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/avif,.avif"
                className="hidden"
                aria-label={`Upload a plate of ${set.name}`}
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ''
                  if (!file) return
                  void act(`${set.id}:upload`, () => upload(file), 'Plate added')
                }}
              />
            </li>
          ) : null}
        </ul>
        {room ? (
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[240px] flex-1 space-y-1">
              <Label htmlFor={`set-${set.id}-url`}>Or paste an image address</Label>
              <Input
                id={`set-${set.id}-url`}
                value={plateUrl}
                placeholder="https://example.com/room.jpg"
                onChange={(event) => setPlateUrl(event.target.value)}
              />
            </div>
            <Button
              variant="outline"
              disabled={rowBusy || plateUrl.trim() === ''}
              onClick={() =>
                void act(
                  `${set.id}:url`,
                  async () => {
                    const result = await addSetPlateFromUrlAction({
                      setId: set.id,
                      url: plateUrl,
                    })
                    if (result.ok) setPlateUrl('')
                    return result
                  },
                  'Plate added',
                )
              }
            >
              Add from address
            </Button>
          </div>
        ) : null}
        <p className="text-[12px] text-[var(--color-text-muted)]">
          Up to two plates travel with every still shot in this room.
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor={`set-${set.id}-occupants`}>Occupants</Label>
        <textarea
          id={`set-${set.id}-occupants`}
          rows={4}
          maxLength={SET_OCCUPANTS_TEXT_MAX}
          value={occupants}
          onChange={(event) => setOccupants(event.target.value)}
          placeholder={'the father: 50s, grey beard, cardigan\nthe mother: 40s, dark hair, apron'}
          className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] p-2 font-mono text-[12px]"
        />
        <p className="text-[12px] text-[var(--color-text-muted)]">
          One person per line: who they are, then a colon, then how they look. At most four. People
          who appear in other rooms belong in the cast.
        </p>
        <Button
          variant="outline"
          disabled={rowBusy || occupants === set.occupants}
          onClick={() =>
            void act(
              `${set.id}:occupants`,
              () => updateSetAction(set.id, { occupants }),
              'Occupants saved',
            )
          }
        >
          Save occupants
        </Button>
      </div>

      {hasOccupants ? (
        <div className="space-y-2" role="group" aria-label={`${set.name} occupied view`}>
          <p className="text-[12px] text-[var(--color-text-muted)]">
            Occupied view
            {set.occupiedPlate ? null : (
              <span className="text-[var(--color-warning)]">
                {' '}
                · none yet; shots that show the occupants have no faces to copy until there is one
              </span>
            )}
          </p>
          {set.occupiedPlate ? (
            <div className="w-28 space-y-1">
              {plateUrls[set.occupiedPlate.contentHash] ? (
                <img
                  src={plateUrls[set.occupiedPlate.contentHash]}
                  alt={`${set.name}, occupied view`}
                  className="h-28 w-28 rounded-md object-cover"
                  width={112}
                  height={112}
                />
              ) : (
                <div className="grid h-28 w-28 place-items-center rounded-md bg-[var(--color-surface-2)] text-[12px]">
                  Occupied view
                </div>
              )}
              <span className="text-[11px] text-[var(--color-text-muted)]">Occupied view</span>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {hasNorth ? (
              <Button
                variant="outline"
                disabled={rowBusy}
                onClick={() =>
                  void act(
                    `${set.id}:occupied`,
                    () => generateOccupiedViewAction(set.id),
                    'Candidates ready',
                    (result) =>
                      onBatch({ list: result.candidates ?? [], views: [], occupied: true }),
                  )
                }
              >
                {`${set.occupiedPlate ? 'Replace occupied view' : 'Generate occupied view'} · ≈$${occupiedEstimateUsd.toFixed(2)}`}
              </Button>
            ) : null}
            <Button
              variant="outline"
              disabled={rowBusy}
              onClick={() => occupiedInputRef.current?.click()}
            >
              Upload occupied view
            </Button>
            <input
              ref={occupiedInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/avif,.avif"
              className="hidden"
              aria-label={`Upload an occupied view of ${set.name}`}
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (!file) return
                void act(
                  `${set.id}:occupied-upload`,
                  () => upload(file, true),
                  'Occupied view saved',
                )
              }}
            />
          </div>
          {hasNorth ? null : (
            <p className="text-[12px] text-[var(--color-text-muted)]">
              Generate or upload the north view first; the occupied view is drawn from it.
            </p>
          )}
        </div>
      ) : null}

      {candidates !== null && candidates.length > 0 ? (
        <div className="space-y-2">
          <p className="text-[12px] text-[var(--color-text-muted)]">
            {occupiedBatch
              ? 'Click one to keep it as the occupied view, or Preview them full size first.'
              : 'Click one to add it as a plate, or Preview them full size first.'}
            {canAdd ? null : (
              <span className="text-[var(--color-warning)]">
                {' '}
                {set.name} holds {MAX_SET_PLATES} plates; remove one to add another.
              </span>
            )}
          </p>
          <div
            className="flex flex-wrap gap-2"
            role="list"
            aria-label={`${set.name} candidate plates`}
          >
            {candidates.map((candidate, index) => {
              const thumb = candidateThumb(candidate)
              const done = isAdded(candidate)
              return (
                <button
                  key={candidate.id}
                  type="button"
                  role="listitem"
                  aria-label={done ? `Plate ${index + 1} added` : `Choose plate ${index + 1}`}
                  disabled={done || !canAdd || rowBusy}
                  onClick={() => void choose(candidate, index)}
                  title={candidate.summary}
                  className={`relative flex h-[104px] w-[168px] flex-col overflow-hidden rounded-[8px] border-2 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] ${
                    done
                      ? 'border-[var(--color-accent)]'
                      : 'border-[var(--color-border)] hover:border-[var(--color-border-strong)]'
                  }`}
                >
                  {thumb ? (
                    // Plain <img> on purpose: data: and presigned sources,
                    // which next/image can neither optimise nor allowlist.
                    <img
                      src={thumb}
                      alt={candidate.summary ?? candidate.id}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center bg-[var(--color-background)] p-2 text-center text-[11px] text-[var(--color-text-muted)]">
                      {candidate.summary ?? candidate.id}
                    </span>
                  )}
                  {batch?.views[index] ? (
                    <span className="absolute bottom-1 left-1 rounded-[4px] bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                      {VIEW_LABELS[batch.views[index]!]}
                    </span>
                  ) : null}
                  {done ? (
                    <span className="absolute right-1 bottom-1 rounded-[4px] bg-[var(--color-accent)] px-1.5 py-0.5 text-[10px] font-semibold text-white">
                      Added
                    </span>
                  ) : null}
                </button>
              )
            })}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setPreviewIndex(0)}>
              <Maximize2 aria-hidden />
              Preview
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setPreviewIndex(null)
                onBatch(null)
              }}
            >
              Clear candidates
            </Button>
          </div>
          {previewIndex !== null ? (
            <CandidateLightbox
              label={`Preview: ${set.name} candidate plates`}
              caption={set.name}
              candidates={candidates}
              index={Math.min(previewIndex, candidates.length - 1)}
              onIndexChange={setPreviewIndex}
              onClose={() => setPreviewIndex(null)}
              isChosen={isAdded}
              chooseLabel={occupiedBatch ? 'Keep as the occupied view' : 'Add as a plate'}
              chosenLabel={occupiedBatch ? 'Kept as the occupied view' : 'Added as a plate'}
              chooseDisabled={!canAdd}
              onChoose={(candidate) => void choose(candidate, candidates.indexOf(candidate))}
              busy={rowBusy}
            />
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          disabled={rowBusy}
          onClick={() => {
            const patch: { name?: string; look?: string; layout?: string } = {}
            if (name !== set.name) patch.name = name
            if (look !== set.look) patch.look = look
            if (layout !== set.layout) patch.layout = layout
            void act(
              `${set.id}:save`,
              () => updateSetAction(set.id, patch),
              `${name.trim() || set.name} saved`,
            )
          }}
        >
          Save
        </Button>
        {room ? (
          // Shown before the first plate too, greyed out, so the views are
          // visible from the start and the reason they are not yet offered is
          // on screen rather than discovered (decision 274).
          <Select
            aria-label={`View of the next generated plate of ${set.name}`}
            aria-describedby={plated ? undefined : `set-${set.id}-view-hint`}
            value={plated ? view : 'north'}
            disabled={!plated}
            onChange={(event) => setView(event.target.value as SetViewRequest)}
          >
            {SET_VIEW_REQUESTS.map((option) => (
              <option key={option} value={option}>
                {VIEW_REQUEST_LABELS[option]}
              </option>
            ))}
          </Select>
        ) : null}
        {room ? (
          <Button
            variant="outline"
            disabled={rowBusy}
            onClick={() => {
              const asked: SetViewRequest = plated ? view : 'north'
              void act(
                `${set.id}:generate`,
                () => generateSetPlateAction(set.id, asked),
                'Candidates ready',
                (result) => {
                  const list = result.candidates ?? []
                  onBatch({ list, views: list.map(() => asked) })
                },
              )
            }}
          >
            {`${plated ? 'Generate a view' : 'Generate a plate'} · ≈$${plateEstimateUsd.toFixed(2)}`}
          </Button>
        ) : null}
        {plated ? (
          <Button
            variant="outline"
            disabled={rowBusy}
            onClick={() =>
              void act(
                `${set.id}:sheet`,
                () => buildSetSheetAction(set.id),
                'Four views ready',
                (result) => onBatch({ list: result.candidates ?? [], views: result.views ?? [] }),
              )
            }
          >
            {`Build the set · ≈$${(sheetEstimateUsd ?? 0).toFixed(2)}`}
          </Button>
        ) : null}
        <ConfirmButton
          variant="outline"
          busy={rowBusy}
          label="Remove set"
          confirmLabel={`Remove ${set.name}`}
          consequence="Its plates are deleted and a redraft of the Director's Book will not add it back. Stills already generated are kept."
          onConfirm={() => act(`${set.id}:remove`, () => removeSetAction(set.id), 'Set removed')}
        />
      </div>
      {room && !plated ? (
        <p id={`set-${set.id}-view-hint`} className="text-[12px] text-[var(--color-text-muted)]">
          Add a plate first, then build the set from it.
        </p>
      ) : null}
    </section>
  )
}

function AddSet({ projectId, busy, act }: { projectId: string; busy: string | null; act: Act }) {
  const [name, setName] = React.useState('')
  const [look, setLook] = React.useState('')
  return (
    <form
      aria-label="Add a set"
      className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
      onSubmit={(event) => {
        event.preventDefault()
        void act(
          'add',
          async () => {
            const result = await addSetAction(projectId, { name, look })
            if (result.ok) {
              setName('')
              setLook('')
            }
            return result
          },
          `${name.trim()} added to the sets`,
        )
      }}
    >
      <div className="space-y-1">
        <Label htmlFor="set-new-name">Name</Label>
        <Input
          id="set-new-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="The trading floor"
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="set-new-look">Look</Label>
        <Input
          id="set-new-look"
          value={look}
          onChange={(event) => setLook(event.target.value)}
          placeholder="Glass walls, dual monitors, city view at dusk"
        />
      </div>
      <Button
        type="submit"
        variant="outline"
        disabled={busy !== null || !name.trim() || !look.trim()}
      >
        Add set
      </Button>
    </form>
  )
}
