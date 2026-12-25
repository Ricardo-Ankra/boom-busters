'use client'

import * as React from 'react'
import { ImagePlus, Loader2, RefreshCw, Save, Sparkles } from 'lucide-react'
import { useRouter } from 'next/navigation'
import {
  HIGHLIGHT_MAX,
  IDEA_LABELS,
  VARIANTS_MAX,
  PICTURE_CHANGE_MAX,
  PICTURE_FRAMING_MAX,
  PICTURE_SUBJECT_MAX,
  THUMBNAIL_IDEAS,
  freePlaces,
  headlineHighlight,
  ownerBrief,
  SET_TITLE_CREDITS_MAX,
} from '@boom-busters/schemas'
import type { ThumbnailIdea } from '@boom-busters/schemas'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { PublishItemModel, PublishRecordProp, ThumbnailProp } from '@/lib/publish-review'
import { addAsVariant } from './line-up-actions'
import { useAction } from './project-controls'
import { THUMB_UPLOAD_TYPES, ThumbnailUploader, prepareThumbnailFile } from './thumbnail-upload'
import {
  changeThumbnailPicture,
  generateThumbnailSet,
  recomposeThumbnail,
  regenerateThumbnailPicture,
  removeThumbnailAction,
  saveThumbnail,
  switchThumbnailPicture,
  uploadThumbnailPicture,
} from './thumbnail-actions'

/**
 * A master's thumbnails on the Publish card (design 2026-11-28, 7.5): up to
 * three, each a picture with its paired title, painted and composed here. What
 * goes on the video is chosen in the line-up, not here. Masters only; a Short
 * keeps the plain upload strip.
 */

/** How often the route is re-read while a run is working. */
const POLL_MS = 3000

const HEADLINE_MAX = 60

const ALL_HELD =
  'All three thumbnails are held. Take one out of the line-up or remove an upload to generate more.'

const FIELD_CLASS =
  'rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-[13px] text-[var(--color-text-primary)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]'

/**
 * A field the owner can type in. It follows the saved value when that changes
 * and the owner has not touched the field; a refresh never overwrites typing.
 * Derived during render, not in an effect that resets state from props.
 */
function useDraft(saved: string): [string, (value: string) => void] {
  const [seen, setSeen] = React.useState(saved)
  const [value, setValue] = React.useState(saved)
  if (saved !== seen) {
    setSeen(saved)
    // Untouched (its trimmed text is what was saved) or just saved: show the saved text.
    if (value.trim() === seen || value.trim() === saved) setValue(saved)
  }
  return [value, setValue]
}

/**
 * Use my own picture… (decision 525): the owner's PNG or JPEG takes the painted
 * picture's place and the card's headline is set on it. A file input dressed as
 * a button, like the uploader's; the server re-checks the file.
 */
function OwnPictureButton({
  thumbnailId,
  disabled,
  act,
  pressed,
}: {
  thumbnailId: string
  disabled: boolean
  act: ReturnType<typeof useAction>['act']
  pressed: string | null
}) {
  const [error, setError] = React.useState<string | null>(null)
  const [note, setNote] = React.useState<string | null>(null)
  const [preparing, setPreparing] = React.useState(false)
  const key = `own-${thumbnailId}`

  const onFile = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    setNote(null)
    // A file over 2 MB is made smaller first (decision 526), which takes a moment.
    setPreparing(true)
    let prepared: Awaited<ReturnType<typeof prepareThumbnailFile>>
    try {
      prepared = await prepareThumbnailFile(file, 'master')
    } finally {
      setPreparing(false)
    }
    if (!prepared.ok) {
      setError(prepared.error)
      return
    }
    const formData = new FormData()
    formData.set('thumbnailId', thumbnailId)
    formData.set('file', prepared.file)
    const sent = await act(
      () => uploadThumbnailPicture(formData),
      'Setting the headline on your picture',
      key,
    )
    if (sent) setNote(prepared.note)
  }

  return (
    <>
      <label className={'inline-flex' + (disabled ? ' opacity-50' : '')}>
        <input
          type="file"
          accept={THUMB_UPLOAD_TYPES.join(',')}
          className="sr-only"
          disabled={disabled}
          onChange={(event) => {
            void onFile(event.target.files?.[0])
            event.target.value = ''
          }}
        />
        <span
          className={
            'inline-flex min-h-[40px] items-center gap-2 rounded-[8px] border border-[var(--color-border)] px-3 py-2 text-[13px]' +
            (disabled ? ' cursor-not-allowed' : ' cursor-pointer')
          }
        >
          {preparing || pressed === key ? (
            <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
          ) : (
            <ImagePlus aria-hidden className="h-4 w-4" />
          )}
          Use my own picture…
        </span>
      </label>
      {error ? <p className="w-full text-[12px] text-[var(--color-danger)]">{error}</p> : null}
      {note ? (
        <p className="w-full text-[12px] text-[var(--color-text-secondary)]">{note}</p>
      ) : null}
    </>
  )
}

function PackageCard({
  pack,
  index,
  targetId,
  open,
  ideaOpen,
  canAddVariant,
  locked,
  act,
  pressed,
  cast,
  dismissed,
}: {
  pack: ThumbnailProp
  index: number
  targetId: string
  /** The film's cast and the people removed from it: who a rewritten picture brief will show. */
  cast: PublishRecordProp['thumbnailCast']
  dismissed: PublishRecordProp['thumbnailDismissed']
  /** The card's controls are shown: the video is not uploading and this thumbnail is not locked. */
  open: boolean
  /** An uploaded thumbnail's idea label can be saved whenever the video is not uploading, locked or not. */
  ideaOpen: boolean
  /** The line-up has a free place and the video is not past the point of adding to it. */
  canAddVariant: boolean
  /** Another action or a run is working: buttons wait. */
  locked: boolean
  act: ReturnType<typeof useAction>['act']
  pressed: string | null
}) {
  const [headline, setHeadline] = useDraft(pack.headline)
  const [highlight, setHighlight] = useDraft(pack.highlight)
  const [idea, setIdea] = useDraft(pack.idea ?? '')
  // The owner's words for a picture change: plain local state, not a stored value.
  const [note, setNote] = React.useState('')
  const generated = pack.source === 'generated'
  const died = (pack.state === 'planned' || pack.state === 'painting') && !pack.inFlight
  const waiting = locked || pack.inFlight
  const canRecompose = generated && pack.hasPicture && (pack.state === 'failed' || died)

  // The brief the picture is painted from. It is stored only by Regenerate picture,
  // with the paint, so the card never holds a brief no picture was asked for.
  const [subject, setSubject] = useDraft(pack.subject)
  const [framing, setFraming] = useDraft(pack.framing)
  const briefChanged =
    generated && (subject.trim() !== pack.subject || framing.trim() !== pack.framing)
  const willShow = briefChanged
    ? ownerBrief({
        subject,
        framing,
        cast,
        dismissed: dismissed.map((name) => ({ name })),
      }).shown
    : []

  const headlineChanged = generated && headline.trim() !== pack.headline
  const highlightChanged = generated && highlight.trim() !== pack.highlight
  // Typed words that are not in the typed headline; Save waits until they are.
  const highlightMisses =
    generated && highlight.trim() !== '' && headlineHighlight(headline, highlight) === null
  const ideaChanged = !generated && idea !== (pack.idea ?? '')
  // Save changes is for the free edits; it never counts or sends the brief.
  const changed = headlineChanged || highlightChanged || ideaChanged

  const save = () =>
    act(
      () =>
        saveThumbnail(pack.id, {
          ...(headlineChanged ? { headline: headline.trim() } : {}),
          ...(highlightChanged ? { highlight: highlight.trim() } : {}),
          ...(ideaChanged ? { idea: idea === '' ? null : (idea as ThumbnailIdea) } : {}),
        }),
      'Changes saved',
      `save-${pack.id}`,
    )

  // The field empties only when the request went through; a refusal keeps the words.
  const requestChange = () =>
    act(
      () => changeThumbnailPicture(pack.id, note.trim()),
      'Changing the picture',
      `change-${pack.id}`,
    ).then((ok) => {
      if (ok) setNote('')
    })

  const otherSide = pack.textSide === 'left' ? 'right' : 'left'

  return (
    <article
      aria-label={`Thumbnail ${index + 1}`}
      className="flex flex-col gap-2 rounded-[8px] border border-[var(--color-border)] p-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-semibold text-[var(--color-text-primary)]">
          {index + 1}
        </span>
        {pack.inFlight ? (
          <Badge tone="muted">
            <Loader2 aria-hidden className="animate-spin" />
            Being made
          </Badge>
        ) : null}
      </div>

      {pack.url ? (
        // A presigned R2 URL, not an optimisable asset: plain img.
        <img
          src={pack.url}
          alt={`Thumbnail ${index + 1}`}
          className="aspect-video w-full rounded-[4px] border border-[var(--color-border)] object-cover"
        />
      ) : (
        <span className="flex aspect-video w-full items-center justify-center rounded-[4px] border border-[var(--color-border)] text-[12px] text-[var(--color-text-muted)]">
          PNG
        </span>
      )}

      {generated ? (
        <>
          <p className="text-[12px] text-[var(--color-text-secondary)]">
            Idea: {pack.idea ? IDEA_LABELS[pack.idea] : 'None'}
          </p>
          {pack.angle ? (
            <p className="text-[12px] text-[var(--color-text-secondary)]">Promises: {pack.angle}</p>
          ) : null}
        </>
      ) : null}

      {pack.depicts.length > 0 ? (
        <p className="text-[12px] text-[var(--color-text-secondary)]">
          Shows: {pack.depicts.join(', ')}
        </p>
      ) : null}

      {pack.pairedTitle ? (
        <p className="text-[12px] text-[var(--color-text-secondary)]">
          Paired title: {pack.pairedTitle}
        </p>
      ) : null}
      {open && generated ? (
        <>
          <label className="flex flex-col gap-1 text-[12px] text-[var(--color-text-secondary)]">
            Headline
            <Input
              value={headline}
              maxLength={HEADLINE_MAX}
              onChange={(event) => setHeadline(event.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-[12px] text-[var(--color-text-secondary)]">
            Highlight
            <Input
              value={highlight}
              maxLength={HIGHLIGHT_MAX}
              placeholder="A word from the headline"
              onChange={(event) => setHighlight(event.target.value)}
            />
          </label>
          {highlightMisses ? (
            <p className="text-[12px] text-[var(--color-danger)]">
              The highlight must be words from the headline.
            </p>
          ) : null}
        </>
      ) : !generated && (open || ideaOpen) ? (
        <label className="flex flex-col gap-1 text-[12px] text-[var(--color-text-secondary)]">
          Idea
          <select
            value={idea}
            onChange={(event) => setIdea(event.target.value)}
            className={FIELD_CLASS}
          >
            <option value="">None</option>
            {THUMBNAIL_IDEAS.map((option) => (
              <option key={option} value={option}>
                {IDEA_LABELS[option]}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {pack.state === 'failed' && pack.error ? (
        <p className="text-[12px] text-[var(--color-danger)]">{pack.error}</p>
      ) : null}
      {died ? <p className="text-[12px] text-[var(--color-danger)]">This did not finish.</p> : null}

      {pack.warnings.length > 0 ? (
        <ul className="flex flex-col gap-0.5 text-[12px] text-[var(--color-warning)]">
          {pack.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      ) : null}

      {open && generated ? (
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-[12px] text-[var(--color-text-secondary)]">
            Picture
            <textarea
              value={subject}
              rows={2}
              maxLength={PICTURE_SUBJECT_MAX}
              disabled={waiting}
              onChange={(event) => setSubject(event.target.value)}
              className={FIELD_CLASS}
            />
          </label>
          <label className="flex flex-col gap-1 text-[12px] text-[var(--color-text-secondary)]">
            Framing
            <textarea
              value={framing}
              rows={2}
              maxLength={PICTURE_FRAMING_MAX}
              disabled={waiting}
              onChange={(event) => setFraming(event.target.value)}
              className={FIELD_CLASS}
            />
          </label>
          {briefChanged ? (
            <p className="text-[12px] text-[var(--color-text-secondary)]">
              {`Will show: ${willShow.length > 0 ? willShow.join(', ') : 'nobody from the cast'}`}
            </p>
          ) : null}
          <p className="text-[12px] text-[var(--color-text-muted)]">
            Regenerate picture paints what this says and buys a new image.
          </p>
          <p className="text-[12px] text-[var(--color-text-muted)]">
            Use my own picture is free: the headline goes on your PNG or JPEG.
          </p>
        </div>
      ) : null}

      {open && generated && pack.hasPicture ? (
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-[12px] text-[var(--color-text-secondary)]">
            Change the picture
            <textarea
              value={note}
              rows={2}
              maxLength={PICTURE_CHANGE_MAX}
              disabled={waiting}
              onChange={(event) => setNote(event.target.value)}
              className={FIELD_CLASS}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              busy={pressed === `change-${pack.id}`}
              disabled={waiting || canRecompose || note.trim() === ''}
              onClick={() => void requestChange()}
            >
              Change picture
            </Button>
            {pack.hasPrevious ? (
              <Button
                variant="outline"
                busy={pressed === `switch-${pack.id}`}
                disabled={waiting}
                onClick={() =>
                  void act(
                    () => switchThumbnailPicture(pack.id),
                    'Putting the previous picture back',
                    `switch-${pack.id}`,
                  )
                }
              >
                Back to previous picture
              </Button>
            ) : null}
          </div>
          <p className="text-[12px] text-[var(--color-text-muted)]">
            Change picture buys a new image. Back to previous picture is free.
          </p>
        </div>
      ) : null}

      {open || (ideaOpen && !generated) ? (
        <div className="flex flex-wrap gap-2">
          {changed ? (
            <Button
              variant="outline"
              busy={pressed === `save-${pack.id}`}
              disabled={waiting || highlightMisses}
              onClick={() => void save()}
            >
              <Save aria-hidden className="h-4 w-4" />
              Save changes
            </Button>
          ) : null}
          {open && canAddVariant && !pack.inLineUp && pack.state === 'ready' && pack.hasImage ? (
            <Button
              variant="outline"
              busy={pressed === `variant-${pack.id}`}
              disabled={waiting}
              onClick={() =>
                void act(
                  () => addAsVariant(targetId, { thumbnailId: pack.id }),
                  'Added to the line-up',
                  `variant-${pack.id}`,
                )
              }
            >
              Add as a variant
            </Button>
          ) : null}
          {open && generated ? (
            <>
              {canRecompose ? (
                <Button
                  variant="outline"
                  busy={pressed === `recompose-${pack.id}`}
                  disabled={waiting}
                  onClick={() =>
                    void act(
                      () => recomposeThumbnail(pack.id),
                      'Composing the thumbnail again',
                      `recompose-${pack.id}`,
                    )
                  }
                >
                  Compose again
                </Button>
              ) : null}
              <Button
                variant="outline"
                busy={pressed === `regen-${pack.id}`}
                disabled={waiting || canRecompose || (briefChanged && subject.trim() === '')}
                onClick={() =>
                  void act(
                    () =>
                      briefChanged
                        ? regenerateThumbnailPicture(pack.id, {
                            subject: subject.trim(),
                            framing: framing.trim(),
                          })
                        : regenerateThumbnailPicture(pack.id),
                    'Painting a new picture',
                    `regen-${pack.id}`,
                  )
                }
              >
                <RefreshCw aria-hidden className="h-4 w-4" />
                Regenerate picture
              </Button>
              <OwnPictureButton
                thumbnailId={pack.id}
                disabled={waiting || canRecompose}
                act={act}
                pressed={pressed}
              />
              {canRecompose ? (
                <p className="w-full text-[12px] text-[var(--color-text-muted)]">
                  Compose again is free. Regenerate picture and Change picture wait for it.
                </p>
              ) : null}
              <Button
                variant="outline"
                busy={pressed === `side-${pack.id}`}
                disabled={waiting}
                onClick={() =>
                  void act(
                    () => saveThumbnail(pack.id, { textSide: otherSide }),
                    'Headline moved',
                    `side-${pack.id}`,
                  )
                }
              >
                {otherSide === 'right' ? 'Text right' : 'Text left'}
              </Button>
            </>
          ) : null}
          {open ? (
            <Button
              variant="outline"
              busy={pressed === `remove-${pack.id}`}
              disabled={waiting}
              onClick={() =>
                void act(
                  () => removeThumbnailAction(pack.id),
                  'Thumbnail removed',
                  `remove-${pack.id}`,
                )
              }
            >
              Remove
            </Button>
          ) : null}
        </div>
      ) : null}
    </article>
  )
}

export function ThumbnailSet({ item }: { item: PublishItemModel }) {
  const router = useRouter()
  const { act, busy: acting, pressed } = useAction()
  const record = item.record
  const packages = record?.thumbnails ?? []
  const phase = record?.lineUp?.phase ?? 'open'
  const variantCount = record?.lineUp?.variants.length ?? 0
  const uploading = phase === 'uploading'
  const working = acting
  const planning = record?.planning ?? false
  const inFlight = planning || packages.some((pack) => pack.inFlight)
  const canAddVariant = (phase === 'open' || phase === 'published') && variantCount < VARIANTS_MAX

  // The route is re-read while a run works. A run that died has inFlight false
  // and is not polled for.
  React.useEffect(() => {
    if (!inFlight) return
    const timer = setInterval(() => router.refresh(), POLL_MS)
    return () => clearInterval(timer)
  }, [inFlight, router])

  // No place free: uploads and the thumbnails a variant uses are held; anything else is replaced by a new set.
  const full = freePlaces(packages, record?.lineUp?.variants ?? []) === 0

  const generateLabel =
    item.thumbnailSetCostUsd === null
      ? 'Generate a set'
      : `Generate a set · about $${item.thumbnailSetCostUsd.toFixed(2)}`

  return (
    <div className="flex w-full flex-col gap-3">
      {uploading ? null : (
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              busy={pressed === 'generate-set'}
              disabled={working || inFlight || full || (record?.text.job?.running ?? false)}
              onClick={() =>
                void act(
                  () => generateThumbnailSet('master', item.targetId),
                  'Making the set',
                  'generate-set',
                )
              }
            >
              <Sparkles aria-hidden className="h-4 w-4" />
              {generateLabel}
            </Button>
            {full ? (
              <span className="text-[12px] text-[var(--color-text-secondary)]">{ALL_HELD}</span>
            ) : null}
          </div>
          <p className="text-[12px] text-[var(--color-text-secondary)]">
            It starts from the best titles above. New titles it writes are scored by VidIQ, at most{' '}
            {SET_TITLE_CREDITS_MAX} credits.
          </p>
          {record?.thumbnailSetNote ? (
            <p className="text-[12px] text-[var(--color-warning)]">{record.thumbnailSetNote}</p>
          ) : null}
          {item.styleReferencesLeftOut ? (
            <p className="text-[12px] text-[var(--color-text-secondary)]">
              Reference thumbnails were left out: {item.styleReferencesLeftOut} takes none.
            </p>
          ) : null}
          {/* Your own PNG takes a place like a generated one; with none free the
              sentence above says why this waits. */}
          <ThumbnailUploader item={item} act={act} disabled={working || full} />
        </div>
      )}

      {planning ? (
        <p className="text-[12px] text-[var(--color-text-muted)]">Planning the set.</p>
      ) : null}

      {packages.length === 0 ? (
        planning ? null : (
          <p className="text-[12px] text-[var(--color-text-muted)]">No thumbnails stored yet.</p>
        )
      ) : (
        <div className="grid [grid-template-columns:repeat(auto-fit,minmax(340px,1fr))] gap-3">
          {packages.map((pack, index) => (
            <PackageCard
              key={pack.id}
              pack={pack}
              index={index}
              targetId={item.targetId}
              cast={record?.thumbnailCast ?? []}
              dismissed={record?.thumbnailDismissed ?? []}
              open={!uploading && !pack.locked}
              ideaOpen={!uploading}
              canAddVariant={canAddVariant}
              locked={working || inFlight}
              act={act}
              pressed={pressed}
            />
          ))}
        </div>
      )}
    </div>
  )
}
