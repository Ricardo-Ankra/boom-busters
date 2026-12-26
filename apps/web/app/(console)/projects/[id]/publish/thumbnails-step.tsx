'use client'

import * as React from 'react'
import { Loader2 } from 'lucide-react'
import { TEST_TYPE_LABELS, VARIANTS_MAX } from '@boom-busters/schemas'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/cn'
import type { TitlePlaceProp } from '@/lib/line-up-model'
import { makeSetLabel } from '@/lib/publish-bar'
import type { ThumbnailProp } from '@/lib/publish-review'
import { addAsVariant, moveVariantFirstAction } from '../line-up-actions'
import { removeThumbnailAction } from '../thumbnail-actions'
import { ThumbnailUploader } from '../thumbnail-upload'
import { takeTitleOutAction } from '../title-actions'
import { usePress } from './action-bar'
import { didNotFinish, PictureTools, RepairButton } from './picture-tools'
import { Folded, Note, PartHeading } from './step'
import type { StepProps } from './step'
import { placeLabel, variantRole } from './title-list'
import { useTyping } from './typing'

/** Step 2 of a film: up to three titles with their pictures, and the pictures in no pair. */
export function ThumbnailsStep(props: StepProps) {
  const { item, view } = props
  const record = item.record
  const lineUp = record?.lineUp ?? null
  const places = lineUp?.places ?? []
  const done = view.steps.find(({ id }) => id === 'thumbnails')?.done === true

  return (
    <section aria-label="Thumbnails" className="flex flex-col gap-6">
      <SetNotes {...props} />
      {places.length === 0 ? (
        <Note>Each title you choose gets a picture of its own.</Note>
      ) : (
        <Pairs {...props} />
      )}
      {lineUp?.testType ? (
        <Note>This is a {TEST_TYPE_LABELS[lineUp.testType].toLowerCase()} test.</Note>
      ) : null}
      {lineUp?.heldResults ? (
        <Note>Changing the pairs clears the result recorded for the earlier upload.</Note>
      ) : null}
      {/* While the title on the video has no picture, the bar offers this. */}
      {done ? <MorePictures {...props} /> : null}
      <SparePictures {...props} />
      <OwnThumbnail {...props} />
    </section>
  )
}

/** What the last set run had to say. */
export function SetNotes({ item }: Pick<StepProps, 'item'>) {
  const note = item.record?.thumbnailSetNote
  if (!note && !item.styleReferencesLeftOut) return null
  return (
    <div className="flex flex-col gap-1">
      {note ? <p className="text-[13px] text-[var(--color-warning)]">{note}</p> : null}
      {item.styleReferencesLeftOut ? (
        <Note>Reference thumbnails were left out: {item.styleReferencesLeftOut} takes none.</Note>
      ) : null}
    </div>
  )
}

export function MorePictures({ item, runner, disabled, label }: StepProps & { label?: string }) {
  const press = usePress()
  const record = item.record
  if (item.freePictures === 0) return null
  const making = record?.planning || record?.thumbnails.some((pack) => pack.inFlight)
  return (
    <div>
      <Button
        variant="outline"
        busy={runner.pressed === 'make-set'}
        disabled={disabled || making || record?.text.job?.running}
        onClick={() => press('make-set')}
      >
        {label ?? makeSetLabel(item.freePictures)}
      </Button>
    </div>
  )
}

export function OwnThumbnail({ item, runner, disabled }: StepProps) {
  const full = item.freePictures === 0
  return (
    <Folded label="Use my own picture">
      {full ? <Note>All three pictures are held. Take one out or remove one first.</Note> : null}
      <ThumbnailUploader item={item} act={runner.act} disabled={disabled || full} />
    </Folded>
  )
}

/** The box that says whose tools are open: one set at a time. */
const toolsBox = (videoKey: string) => `tools:${videoKey}`

/** The pairs side by side, with the open pair's tools under them. `extra` adds to each card. */
export function Pairs({
  extra,
  ...props
}: StepProps & { extra?: (place: TitlePlaceProp, pack: ThumbnailProp | null) => React.ReactNode }) {
  const { item, view } = props
  const typing = useTyping()
  const record = item.record
  const places = record?.lineUp?.places ?? []
  const packOf = (place: TitlePlaceProp) =>
    place.kind === 'pair'
      ? (record?.thumbnails.find((pack) => pack.id === place.thumbnailId) ?? null)
      : null
  const box = toolsBox(view.key)
  const openId = typing.box(box)
  const open = places.find((place) => place.kind === 'pair' && place.variantId === openId)
  const openPack = open ? packOf(open) : null
  const openVariant = record?.lineUp?.variants.find((variant) => variant.id === openId) ?? null

  return (
    <div className="flex flex-col gap-4">
      <div className="grid [grid-template-columns:repeat(auto-fill,minmax(min(100%,220px),1fr))] gap-3">
        {places.map((place) => {
          const pack = packOf(place)
          const id = place.kind === 'pair' ? place.variantId : null
          return (
            <PairCard
              key={id ?? place.titleId}
              {...props}
              place={place}
              pack={pack}
              toolsOpen={id !== null && id === openId}
              onTools={(on) => typing.setBox(box, on && id !== null ? id : undefined)}
            >
              {extra?.(place, pack)}
            </PairCard>
          )
        })}
      </div>
      {open && openPack ? (
        <PictureTools
          key={openId}
          {...props}
          pack={openPack}
          variant={openVariant}
          role={
            openVariant && record?.lineUp?.phase !== 'open'
              ? variantRole(openVariant)
              : placeLabel(open.place)
          }
        />
      ) : null}
    </div>
  )
}

function Picture({ pack, alt }: { pack: ThumbnailProp | null; alt: string }) {
  return pack?.url ? (
    // A presigned R2 URL, not an optimisable asset: plain img.
    <img
      src={pack.url}
      alt={alt}
      className="aspect-video w-full rounded-[4px] border border-[var(--color-border)] object-cover"
    />
  ) : (
    <span className="flex aspect-video w-full items-center justify-center rounded-[4px] border border-dashed border-[var(--color-border-strong)] text-[13px] text-[var(--color-text-secondary)]">
      {pack?.hasImage ? 'Stored' : 'No picture yet'}
    </span>
  )
}

/** How a picture is doing: being made, stopped short, or what to look at in it. */
function PictureState({ pack }: { pack: ThumbnailProp }) {
  return (
    <>
      {pack.inFlight ? (
        <span>
          <Badge tone="muted">
            <Loader2 aria-hidden className="animate-spin motion-reduce:animate-none" />
            Being made
          </Badge>
        </span>
      ) : null}
      {didNotFinish(pack) ? (
        <p className="text-[13px] text-[var(--color-danger)]">
          {pack.state === 'failed' && pack.error ? pack.error : 'This did not finish.'}
        </p>
      ) : null}
      {pack.warnings.map((warning) => (
        <p key={warning} className="text-[13px] text-[var(--color-warning)]">
          {warning}
        </p>
      ))}
    </>
  )
}

const CARD = 'flex min-w-0 flex-col gap-2 rounded-[8px] border p-3'

export function PairCard({
  place,
  pack,
  toolsOpen,
  onTools,
  children,
  ...props
}: StepProps & {
  place: TitlePlaceProp
  pack: ThumbnailProp | null
  toolsOpen: boolean
  onTools: (open: boolean) => void
  children?: React.ReactNode
}) {
  const { item, runner, disabled } = props
  const { act, pressed } = runner
  const lineUp = item.record?.lineUp
  const variant =
    place.kind === 'pair' ? lineUp?.variants.find(({ id }) => id === place.variantId) : undefined
  // Once a test has ended the winner is on the video, whichever place it holds.
  const role = variant && lineUp?.phase !== 'open' ? variantRole(variant) : placeLabel(place.place)
  // A pair on YouTube, or in a test, has nothing left to change.
  const fixed = variant?.locked === true && pack?.locked === true
  const first = lineUp?.places[0]
  const open = lineUp?.phase === 'open'
  const making =
    place.kind === 'waiting' &&
    (item.record?.planning ||
      item.record?.thumbnails.some((other) => !other.inLineUp && other.inFlight))
  const { titleId } = place

  return (
    <article
      aria-label={role}
      className={cn(
        CARD,
        role === placeLabel(0)
          ? 'border-[var(--color-accent-text)]'
          : 'border-[var(--color-border)]',
      )}
    >
      <span className="text-[13px] font-semibold text-[var(--color-text-primary)]">{role}</span>
      <Picture pack={pack} alt={`Thumbnail for ${place.title}`} />
      <p className="text-[13px] break-words text-[var(--color-text-primary)]">{place.title}</p>
      {pack ? <PictureState pack={pack} /> : null}
      {making ? <Note>Its picture is being made.</Note> : null}
      {variant?.warnings
        .filter((warning) => !pack?.warnings.includes(warning))
        .map((warning) => (
          <p key={warning} className="text-[13px] text-[var(--color-warning)]">
            {warning}
          </p>
        ))}
      <div className="mt-auto flex flex-wrap gap-2 pt-1">
        {pack ? <RepairButton {...props} pack={pack} /> : null}
        {pack && !fixed ? (
          <Button
            variant={toolsOpen ? 'selected' : 'outline'}
            aria-expanded={toolsOpen}
            aria-label={`${toolsOpen ? 'Close' : 'Change picture'}: ${role}`}
            onClick={() => onTools(!toolsOpen)}
          >
            {toolsOpen ? 'Close' : 'Change picture'}
          </Button>
        ) : null}
        {place.kind === 'pair' && open && place.place > 0 ? (
          <Button
            variant="outline"
            aria-label={`Put on the video: ${place.title}`}
            busy={pressed === `first-${place.variantId}`}
            disabled={disabled}
            onClick={() =>
              void act(
                () => moveVariantFirstAction(place.variantId),
                'It goes on the video',
                `first-${place.variantId}`,
              )
            }
          >
            Put on the video
          </Button>
        ) : null}
        {place.kind === 'waiting' ? (
          <>
            {place.place > 0 && first?.kind === 'pair' ? (
              <Button
                variant="outline"
                className="h-auto min-h-10 whitespace-normal"
                busy={pressed === `borrow-${titleId}`}
                disabled={disabled}
                onClick={() =>
                  void act(
                    () => addAsVariant(item.targetId, { titleId }),
                    'Only the titles are tested against each other',
                    `borrow-${titleId}`,
                  )
                }
              >
                Use the picture that is on the video
              </Button>
            ) : null}
            <Button
              variant="ghost"
              aria-label={`Take this title out: ${place.title}`}
              busy={pressed === `out-${titleId}`}
              disabled={disabled}
              onClick={() =>
                void act(() => takeTitleOutAction(titleId), 'Title taken out', `out-${titleId}`)
              }
            >
              Take this title out
            </Button>
          </>
        ) : null}
        {children}
      </div>
    </article>
  )
}

/** Pictures in no pair: use one, repair it, or put it away. */
export function SparePictures(props: StepProps) {
  const { item, view, runner, disabled } = props
  const { act, pressed } = runner
  const typing = useTyping()
  const record = item.record
  const spare = (record?.thumbnails ?? []).filter((pack) => !pack.inLineUp)
  if (spare.length === 0) return null

  const places = record?.lineUp?.places ?? []
  const waits = places.filter((place) => place.kind === 'waiting')
  const full = places.length >= VARIANTS_MAX && waits.length === 0
  const phase = record?.lineUp?.phase
  const closed = phase === 'testing' || phase === 'tested'
  // A title that waits takes the picture; the one it was made for comes first.
  const titleFor = (pack: ThumbnailProp) =>
    (waits.find((place) => place.titleId === pack.pairedTitleId) ?? waits[0])?.titleId
  const box = toolsBox(view.key)
  const openPack = spare.find((pack) => pack.id === typing.box(box))

  return (
    <section aria-label="Not in use" className="flex flex-col gap-3">
      <div>
        <PartHeading>Not in use</PartHeading>
        {full ? <Note>Three pairs are in use. Take one out first.</Note> : null}
      </div>
      <ul className="grid [grid-template-columns:repeat(auto-fill,minmax(min(100%,220px),1fr))] gap-3">
        {spare.map((pack, index) => {
          const name = pack.pairedTitle ?? (pack.headline || `picture ${index + 1}`)
          const titleId = titleFor(pack)
          const toolsOpen = openPack?.id === pack.id
          return (
            <li key={pack.id} className={cn(CARD, 'border-[var(--color-border)]')}>
              <Picture pack={pack} alt={`Not in use: ${name}`} />
              {pack.pairedTitle ? (
                <p className="text-[13px] break-words text-[var(--color-text-secondary)]">
                  Made for: {pack.pairedTitle}
                </p>
              ) : null}
              <PictureState pack={pack} />
              <div className="mt-auto flex flex-wrap gap-2 pt-1">
                <RepairButton {...props} pack={pack} />
                <Button
                  variant="outline"
                  aria-label={`Use this picture: ${name}`}
                  busy={pressed === `use-${pack.id}`}
                  disabled={disabled || full || closed || pack.state !== 'ready' || !pack.hasImage}
                  onClick={() =>
                    void act(
                      () =>
                        addAsVariant(item.targetId, {
                          thumbnailId: pack.id,
                          ...(titleId ? { titleId } : {}),
                        }),
                      'Picture in use',
                      `use-${pack.id}`,
                    )
                  }
                >
                  Use this picture
                </Button>
                {pack.locked ? null : (
                  <>
                    <Button
                      variant={toolsOpen ? 'selected' : 'ghost'}
                      aria-expanded={toolsOpen}
                      aria-label={`${toolsOpen ? 'Close' : 'Change picture'}: ${name}`}
                      onClick={() => typing.setBox(box, toolsOpen ? undefined : pack.id)}
                    >
                      {toolsOpen ? 'Close' : 'Change picture'}
                    </Button>
                    <Button
                      variant="ghost"
                      aria-label={`Remove: ${name}`}
                      busy={pressed === `remove-${pack.id}`}
                      disabled={disabled || pack.inFlight}
                      onClick={() =>
                        void act(
                          () => removeThumbnailAction(pack.id),
                          'Picture removed',
                          `remove-${pack.id}`,
                        )
                      }
                    >
                      Remove
                    </Button>
                  </>
                )}
              </div>
            </li>
          )
        })}
      </ul>
      {openPack ? (
        <PictureTools
          key={openPack.id}
          {...props}
          pack={openPack}
          variant={null}
          role="Not in use"
        />
      ) : null}
    </section>
  )
}
