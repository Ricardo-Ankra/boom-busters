'use client'

import * as React from 'react'
import { ImagePlus, Loader2 } from 'lucide-react'
import {
  headlineHighlight,
  HIGHLIGHT_MAX,
  IDEA_LABELS,
  ownerBrief,
  PICTURE_CHANGE_MAX,
  PICTURE_FRAMING_MAX,
  PICTURE_SUBJECT_MAX,
  THUMBNAIL_IDEAS,
} from '@boom-busters/schemas'
import type { ThumbnailIdea } from '@boom-busters/schemas'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/cn'
import type { VariantProp } from '@/lib/line-up-model'
import { dollars } from '@/lib/publish-bar'
import type { ThumbnailProp } from '@/lib/publish-review'
import { removeVariantAction, saveVariantAction } from '../line-up-actions'
import { PreviewGround } from '../line-up-parts'
import {
  changeThumbnailPicture,
  recomposeThumbnail,
  regenerateThumbnailPicture,
  saveThumbnail,
  switchThumbnailPicture,
  uploadThumbnailPicture,
} from '../thumbnail-actions'
import { prepareThumbnailFile, THUMB_UPLOAD_TYPES } from '../thumbnail-upload'
import { AskButton } from './action-bar'
import { Note, PartHeading } from './step'
import type { StepProps } from './step'
import { pictureBox, useTyping } from './typing'

const HEADLINE_MAX = 60

const FIELD =
  'rounded-[8px] border border-[var(--color-border-strong)] bg-[var(--color-background)] px-3 py-2 text-[13px] text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] disabled:opacity-60'
const LABEL = 'flex flex-col gap-1 text-[12px] text-[var(--color-text-secondary)]'

const forPrice = (usd: number | null) => (usd === null ? '' : ` for about ${dollars(usd)}`)

/** A picture that stopped short: it failed, or the run making it died. */
export const didNotFinish = (pack: ThumbnailProp) => pack.state !== 'ready' && !pack.inFlight

/** The way back for a picture that did not finish: free when only the words are missing. */
export function RepairButton({
  pack,
  item,
  live,
  runner,
  disabled,
}: Pick<StepProps, 'item' | 'live' | 'runner' | 'disabled'> & { pack: ThumbnailProp }) {
  if (!didNotFinish(pack) || pack.source !== 'generated' || pack.locked) return null
  const name = pack.pairedTitle ?? pack.headline
  if (pack.hasPicture) {
    const press = `recompose-${pack.id}`
    return (
      <Button
        variant="outline"
        aria-label={`Compose again: ${name}`}
        busy={runner.pressed === press}
        disabled={disabled}
        onClick={() =>
          void runner.act(() => recomposeThumbnail(pack.id), 'Composing it again', press)
        }
      >
        Compose again
      </Button>
    )
  }
  const press = `regen-${pack.id}`
  return (
    <AskButton
      aria-label={`Paint it again: ${name}`}
      live={live}
      runner={runner}
      press={press}
      sentence={`This paints a new picture${forPrice(item.pictureCostUsd)}.`}
      confirmLabel="Paint it"
      disabled={disabled}
      run={() => runner.act(() => regenerateThumbnailPicture(pack.id), 'Painting it again', press)}
    >
      Paint it again
    </AskButton>
  )
}

/** A field that holds typing until it is saved, and otherwise follows the saved words. */
function usePictureField(id: string, field: Parameters<typeof pictureBox>[1], saved: string) {
  const typing = useTyping()
  const box = pictureBox(id, field)
  const value = typing.box(box) ?? saved
  return {
    value,
    changed: value.trim() !== saved.trim(),
    set: (next: string) => typing.setBox(box, next === saved ? undefined : next),
    drop: () => typing.setBox(box, undefined),
  }
}

/**
 * Everything that can be done to one picture, and to its pair when it is in
 * one. Pictures are painted only after the bar has asked with a price; the
 * words on them, the side and the way back are free.
 */
export function PictureTools({
  pack,
  variant,
  role,
  item,
  live,
  runner,
  disabled,
}: StepProps & {
  pack: ThumbnailProp
  variant: VariantProp | null
  /** What the heading calls it: the pair's role, or "Not in use". */
  role: string
}) {
  const { act, pressed } = runner
  const { id } = pack
  const record = item.record
  const generated = pack.source === 'generated'
  const editable = generated && !pack.locked
  const waiting =
    disabled ||
    record?.planning === true ||
    (record?.thumbnails.some((other) => other.inFlight) ?? false)
  // A stored picture without its words: painting or changing it now would waste it.
  const needsComposing = generated && pack.hasPicture && didNotFinish(pack)

  const headline = usePictureField(id, 'headline', pack.headline)
  const highlight = usePictureField(id, 'highlight', pack.highlight)
  const idea = usePictureField(id, 'idea', pack.idea ?? '')
  const subject = usePictureField(id, 'subject', pack.subject)
  const framing = usePictureField(id, 'framing', pack.framing)
  const change = usePictureField(id, 'change', '')

  const highlightMisses =
    editable &&
    highlight.value.trim() !== '' &&
    headlineHighlight(headline.value, highlight.value) === null
  const saves = editable ? headline.changed || highlight.changed : !generated && idea.changed
  const save = () =>
    act(
      () =>
        saveThumbnail(
          id,
          editable
            ? {
                ...(headline.changed ? { headline: headline.value.trim() } : {}),
                ...(highlight.changed ? { highlight: highlight.value.trim() } : {}),
              }
            : { idea: idea.value === '' ? null : (idea.value as ThumbnailIdea) },
        ),
      'Changes saved',
      `save-${id}`,
    ).then((ok) => {
      if (ok) for (const field of [headline, highlight, idea]) field.drop()
    })

  const briefChanged = subject.changed || framing.changed
  const brief = briefChanged
    ? ownerBrief({
        subject: subject.value,
        framing: framing.value,
        cast: record?.thumbnailCast ?? [],
        dismissed: (record?.thumbnailDismissed ?? []).map((name) => ({ name })),
      })
    : null
  const paint = () =>
    act(
      () =>
        briefChanged
          ? regenerateThumbnailPicture(id, {
              subject: subject.value.trim(),
              framing: framing.value.trim(),
            })
          : regenerateThumbnailPicture(id),
      'Painting a new picture',
      `regen-${id}`,
    )
  const otherSide = pack.textSide === 'left' ? 'right' : 'left'
  const saveButton = saves ? (
    <Button
      variant="outline"
      busy={pressed === `save-${id}`}
      disabled={waiting || highlightMisses}
      onClick={() => void save()}
    >
      Save changes
    </Button>
  ) : null

  return (
    <section
      aria-label={`Change the picture: ${role}`}
      className="flex flex-col gap-6 rounded-[8px] border border-[var(--color-border-strong)] p-4"
    >
      <div>
        <PartHeading>Change the picture: {role}</PartHeading>
        {generated && (pack.angle || pack.depicts.length > 0) ? (
          <Note>
            {[
              pack.idea ? `Idea: ${IDEA_LABELS[pack.idea]}.` : '',
              pack.angle ? `Promises: ${pack.angle}.` : '',
              pack.depicts.length > 0 ? `Shows: ${pack.depicts.join(', ')}.` : '',
            ]
              .filter((part) => part !== '')
              .join(' ')}
          </Note>
        ) : null}
      </div>

      {editable ? (
        <Tool name="Words on the picture">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={LABEL}>
              Headline
              <Input
                value={headline.value}
                maxLength={HEADLINE_MAX}
                onChange={(event) => headline.set(event.target.value)}
              />
            </label>
            <label className={LABEL}>
              Highlight
              <Input
                value={highlight.value}
                maxLength={HIGHLIGHT_MAX}
                placeholder="A word from the headline"
                onChange={(event) => highlight.set(event.target.value)}
              />
            </label>
          </div>
          {highlightMisses ? (
            <p className="text-[13px] text-[var(--color-danger)]">
              The highlight must be words from the headline.
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {saveButton}
            <Button
              variant="outline"
              busy={pressed === `side-${id}`}
              disabled={waiting}
              onClick={() =>
                void act(
                  () => saveThumbnail(id, { textSide: otherSide }),
                  'Text moved',
                  `side-${id}`,
                )
              }
            >
              Put the text on the {otherSide}
            </Button>
          </div>
        </Tool>
      ) : generated ? null : (
        <Tool name="Its idea">
          <label className={LABEL}>
            Idea
            <select
              value={idea.value}
              disabled={waiting}
              onChange={(event) => idea.set(event.target.value)}
              className={cn(FIELD, 'h-10 max-w-[320px]')}
            >
              <option value="">None</option>
              {THUMBNAIL_IDEAS.map((option) => (
                <option key={option} value={option}>
                  {IDEA_LABELS[option]}
                </option>
              ))}
            </select>
          </label>
          {saveButton ? <div>{saveButton}</div> : null}
        </Tool>
      )}

      {editable ? (
        <Tool name="The picture itself">
          {needsComposing ? (
            <div className="flex flex-wrap items-center gap-2">
              <RepairButton {...{ pack, item, live, runner }} disabled={waiting} />
              <Note>Compose it again first, which is free. The picture is there already.</Note>
            </div>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={LABEL}>
              Picture
              <textarea
                value={subject.value}
                rows={3}
                maxLength={PICTURE_SUBJECT_MAX}
                disabled={waiting}
                onChange={(event) => subject.set(event.target.value)}
                className={FIELD}
              />
            </label>
            <label className={LABEL}>
              Framing
              <textarea
                value={framing.value}
                rows={3}
                maxLength={PICTURE_FRAMING_MAX}
                disabled={waiting}
                onChange={(event) => framing.set(event.target.value)}
                className={FIELD}
              />
            </label>
          </div>
          {brief ? (
            <Note>
              {`Will show: ${brief.shown.length > 0 ? brief.shown.join(', ') : 'nobody from the cast'}`}
            </Note>
          ) : null}
          {brief?.issue ? (
            <p className="text-[13px] text-[var(--color-warning)]">{brief.issue}</p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <AskButton
              live={live}
              runner={runner}
              press={`regen-${id}`}
              sentence={`This paints a new picture${forPrice(item.pictureCostUsd)}.`}
              confirmLabel="Paint it"
              disabled={waiting || needsComposing || Boolean(brief?.issue)}
              run={paint}
            >
              Paint a new picture
            </AskButton>
            {pack.hasPrevious ? (
              <Button
                variant="outline"
                busy={pressed === `switch-${id}`}
                disabled={waiting}
                onClick={() =>
                  void act(
                    () => switchThumbnailPicture(id),
                    'Putting the previous picture back',
                    `switch-${id}`,
                  )
                }
              >
                Back to the previous picture
              </Button>
            ) : null}
            <OwnPictureButton
              thumbnailId={id}
              disabled={waiting || needsComposing}
              runner={runner}
            />
          </div>
          {pack.hasPicture ? (
            <>
              <label className={LABEL}>
                What to change in it
                <textarea
                  value={change.value}
                  rows={2}
                  maxLength={PICTURE_CHANGE_MAX}
                  disabled={waiting}
                  onChange={(event) => change.set(event.target.value)}
                  className={FIELD}
                />
              </label>
              <div>
                <AskButton
                  live={live}
                  runner={runner}
                  press={`change-${id}`}
                  sentence={`This paints the picture with your change${forPrice(item.pictureCostUsd)}.`}
                  confirmLabel="Change it"
                  disabled={waiting || needsComposing || change.value.trim() === ''}
                  run={() =>
                    act(
                      () => changeThumbnailPicture(id, change.value.trim()),
                      'Changing the picture',
                      `change-${id}`,
                    ).then((ok) => {
                      if (ok) change.drop()
                      return ok
                    })
                  }
                >
                  Change this picture
                </AskButton>
              </div>
            </>
          ) : null}
        </Tool>
      ) : null}

      {variant ? (
        <PairTools
          key={`${variant.thumbnailId}:${variant.titleId}`}
          variant={variant}
          item={item}
          runner={runner}
          disabled={waiting}
        />
      ) : null}
    </section>
  )
}

function Tool({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={name} className="flex flex-col gap-3">
      <h4 className="text-[13px] font-semibold text-[var(--color-text-primary)]">{name}</h4>
      {children}
    </div>
  )
}

/** Which picture and title stand together, how that looks on YouTube, and the way out. */
function PairTools({
  variant,
  item,
  runner: { act, pressed },
  disabled,
}: Pick<StepProps, 'item' | 'runner' | 'disabled'> & { variant: VariantProp }) {
  const [thumbnailId, setThumbnailId] = React.useState(variant.thumbnailId)
  const [titleId, setTitleId] = React.useState(variant.titleId)
  const changed = thumbnailId !== variant.thumbnailId || titleId !== variant.titleId
  const packs = item.record?.thumbnails ?? []
  const titles = item.record?.titles ?? []
  const url = packs.find((pack) => pack.id === thumbnailId)?.url ?? variant.thumbnailUrl
  const title = titles.find((option) => option.id === titleId)?.text ?? variant.title

  return (
    <Tool name="This pair">
      {variant.locked ? null : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={LABEL}>
              Picture of this pair
              <select
                value={thumbnailId}
                disabled={disabled}
                onChange={(event) => setThumbnailId(event.target.value)}
                className={cn(FIELD, 'h-10')}
              >
                {packs.map((pack, index) =>
                  pack.hasImage ? (
                    <option key={pack.id} value={pack.id}>
                      {`Picture ${index + 1}${pack.headline ? `: ${pack.headline}` : ''}`}
                    </option>
                  ) : null,
                )}
              </select>
            </label>
            <label className={LABEL}>
              Title of this pair
              <select
                value={titleId}
                disabled={disabled}
                onChange={(event) => setTitleId(event.target.value)}
                className={cn(FIELD, 'h-10')}
              >
                {titles.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.score === null ? option.text : `${option.text} (VidIQ ${option.score})`}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            {changed ? (
              <Button
                variant="outline"
                busy={pressed === `pair-${variant.id}`}
                disabled={disabled}
                onClick={() =>
                  void act(
                    () => saveVariantAction(variant.id, { thumbnailId, titleId }),
                    'Pair changed',
                    `pair-${variant.id}`,
                  )
                }
              >
                Use these
              </Button>
            ) : null}
            <Button
              variant="outline"
              busy={pressed === `out-${variant.id}`}
              disabled={disabled}
              onClick={() =>
                void act(
                  () => removeVariantAction(variant.id),
                  'Pair taken out',
                  `out-${variant.id}`,
                )
              }
            >
              Take this pair out
            </Button>
          </div>
        </>
      )}
      {url ? (
        <div className="flex flex-wrap gap-3">
          <PreviewGround url={url} title={title} tone="dark" />
          <PreviewGround url={url} title={title} tone="light" />
        </div>
      ) : null}
    </Tool>
  )
}

/**
 * Use my own picture (decision 525): the owner's PNG or JPEG takes the painted
 * picture's place and the headline is set on it. The server re-checks the file.
 */
function OwnPictureButton({
  thumbnailId,
  disabled,
  runner: { act, pressed },
}: {
  thumbnailId: string
  disabled: boolean
  runner: StepProps['runner']
}) {
  const [error, setError] = React.useState<string | null>(null)
  const [note, setNote] = React.useState<string | null>(null)
  const [preparing, setPreparing] = React.useState(false)
  const press = `own-${thumbnailId}`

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
    const form = new FormData()
    form.set('thumbnailId', thumbnailId)
    form.set('file', prepared.file)
    const sent = await act(
      () => uploadThumbnailPicture(form),
      'Setting the headline on your picture',
      press,
    )
    if (sent) setNote(prepared.note)
  }
  const Icon = preparing || pressed === press ? Loader2 : ImagePlus

  return (
    <>
      <label
        className={cn(
          'inline-flex min-h-10 items-center gap-2 rounded-[8px] border border-[var(--color-border-strong)] px-3 text-[13px] font-medium text-[var(--color-text-primary)]',
          'focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--color-accent)]',
          disabled
            ? 'cursor-not-allowed opacity-50'
            : 'cursor-pointer hover:bg-[var(--color-surface-raised)]',
        )}
      >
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
        <Icon aria-hidden className={cn('size-4', Icon === Loader2 && 'animate-spin')} />
        Use my own picture…
      </label>
      {error ? <p className="w-full text-[13px] text-[var(--color-danger)]">{error}</p> : null}
      {note ? (
        <div className="w-full">
          <Note>{note}</Note>
        </div>
      ) : null}
    </>
  )
}
