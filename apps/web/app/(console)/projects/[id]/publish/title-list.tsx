'use client'

import * as React from 'react'
import { formatTimestamp, TITLES_SHOWN_FIRST, VARIANTS_MAX } from '@boom-busters/schemas'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/cn'
import { SLOT_LABEL, titleScoreLabel } from '@/lib/line-up-model'
import type { TitleCandidateProp, VariantProp } from '@/lib/line-up-model'
import { titlesLocked } from '@/lib/video-text'
import { useCopyTitle } from '../line-up-parts'
import {
  chooseTitleAction,
  editTitle,
  removeTitle,
  scoreTitle,
  takeTitleOutAction,
} from '../title-actions'
import { AskButton } from './action-bar'
import { Note, PartHeading } from './step'
import type { StepProps } from './step'
import { useTyping } from './typing'

export const TITLE_MAX = 100

/** What the button of a film's chosen title says: where it goes. */
export const placeLabel = (place: number) => (place === 0 ? 'On the video' : `Test ${place + 1}`)

/** What a pair on YouTube is: the one the video carries, or a number in the test. */
export const variantRole = ({ onVideo, position }: Pick<VariantProp, 'onVideo' | 'position'>) =>
  onVideo ? placeLabel(0) : `Test ${position + 1}`

const sameWords = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * Every title a video can go out with, best first, and which are in use: up to
 * three for a film, one for a Short. `spare`, after upload, lists only those not
 * in use: a film's can still go into a test, a Short's can only be copied.
 */
export function TitleList({ spare = false, ...props }: StepProps & { spare?: boolean }) {
  const { item, disabled } = props
  const record = item.record
  const film = item.targetType === 'master'
  const own = film ? null : (record?.title?.trim() ?? '') || null
  const all = record?.titles ?? []
  const [showAll, setShowAll] = React.useState(false)
  const typing = useTyping()

  const inUse = (title: TitleCandidateProp) =>
    film ? title.place !== null : own !== null && sameWords(title.text, own)
  const titles = spare ? all.filter((title) => !inUse(title)) : all
  const kept = (title: TitleCandidateProp, index: number) =>
    index < TITLES_SHOWN_FIRST ||
    title.origin === 'owner' ||
    inUse(title) ||
    typing.box(`title:${title.id}`) !== undefined
  const more = titles.filter((title, index) => !kept(title, index)).length
  const shown = showAll ? titles : titles.filter(kept)
  const best = all[0]?.score != null ? all[0].id : null

  const full = film && (record?.lineUp?.places.length ?? 0) >= VARIANTS_MAX
  const phase = record?.lineUp?.phase
  const choosable =
    !disabled &&
    (film ? phase !== 'testing' && phase !== 'tested' : !titlesLocked('short', record ?? undefined))
  if (spare && titles.length === 0) return null

  return (
    <section aria-label={spare ? 'Other titles' : 'Titles'} className="flex flex-col gap-2">
      <div>
        <PartHeading>{spare ? 'Other titles' : 'Titles'}</PartHeading>
        <Note>
          {spare
            ? film
              ? 'Until a test starts, one of these can still go into it.'
              : 'Copy one to change the title in Studio.'
            : film
              ? 'Best first: a title that names the subject comes before a higher score. Choose up to three: the first goes on the video, the others are tested against it.'
              : 'Best first: a title that names the subject comes before a higher score. Choose the one it goes out with.'}
        </Note>
      </div>
      <ul aria-label={spare ? 'Other titles' : 'Titles'} className="flex flex-col gap-2">
        {film || spare ? null : own === null ? (
          <Row>
            <Words text={item.label} />
            <span className="text-[13px] text-[var(--color-text-secondary)]">
              Working title, used until you choose one
            </span>
          </Row>
        ) : all.some(inUse) ? null : (
          // Typed on the old screen, or its suggestion has since been replaced.
          <Row chosen>
            <InUse text={own} />
            <Words text={own} />
            <CopyButton text={own} />
          </Row>
        )}
        {shown.map((title) => (
          <TitleRow
            key={title.id}
            {...props}
            title={title}
            best={title.id === best}
            chosen={inUse(title)}
            choosable={choosable && !full}
            copyOnly={spare && !film}
          />
        ))}
      </ul>
      {full && titles.some((title) => !inUse(title)) ? (
        <Note>Take one out to choose another.</Note>
      ) : null}
      {more > 0 ? (
        <div>
          <Button variant="ghost" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
            {showAll ? 'Show fewer' : `Show ${more} more`}
          </Button>
        </div>
      ) : null}
      {record?.titleScoreNote ? (
        <p className="text-[13px] text-[var(--color-warning)]">{record.titleScoreNote}</p>
      ) : null}
    </section>
  )
}

function Row({ chosen = false, children }: { chosen?: boolean; children: React.ReactNode }) {
  return (
    <li
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[8px] border px-3 py-2',
        chosen ? 'border-[var(--color-accent-text)]' : 'border-[var(--color-border)]',
      )}
    >
      {children}
    </li>
  )
}

function Words({ text }: { text: string }) {
  return (
    <span className="min-w-[180px] flex-1 text-[14px] break-words text-[var(--color-text-primary)]">
      {text}
    </span>
  )
}

/** A Short's one title: another is chosen instead of taking this one out. */
function InUse({ text }: { text: string }) {
  return (
    <Button variant="selected" aria-pressed aria-label={`In use: ${text}`}>
      In use
    </Button>
  )
}

function CopyButton({ text }: { text: string }) {
  const copy = useCopyTitle()
  return (
    <Button variant="ghost" aria-label={`Copy ${text}`} onClick={() => void copy(text)}>
      Copy
    </Button>
  )
}

function TitleRow({
  item,
  model,
  live,
  runner,
  disabled,
  title,
  best,
  chosen,
  choosable,
  copyOnly,
}: StepProps & {
  title: TitleCandidateProp
  best: boolean
  chosen: boolean
  choosable: boolean
  copyOnly: boolean
}) {
  const { act, pressed } = runner
  const typing = useTyping()
  const box = `title:${title.id}`
  // A title a test holds cannot change: a refresh that locks it closes the box.
  const typed = title.locked ? undefined : typing.box(box)
  const { id, text } = title
  const pairs = item.record?.lineUp?.variants.filter(({ titleId }) => titleId === id).length ?? 0

  if (typed !== undefined) {
    const save = `edit-${id}`
    return (
      <Row chosen={chosen}>
        <Input
          aria-label="Edit title"
          className="min-w-[200px] flex-1"
          value={typed}
          maxLength={TITLE_MAX}
          disabled={disabled}
          onChange={(e) => typing.setBox(box, e.target.value)}
        />
        <span className="text-[12px] text-[var(--color-text-secondary)]">
          {typed.length} of {TITLE_MAX}
        </span>
        <Button
          variant="outline"
          busy={pressed === save}
          disabled={disabled || typed.trim() === ''}
          onClick={() =>
            void act(() => editTitle(id, typed), 'Title saved', save).then((ok) => {
              if (ok) typing.setBox(box, undefined)
            })
          }
        >
          Save
        </Button>
        <Button variant="ghost" onClick={() => typing.setBox(box, undefined)}>
          Cancel
        </Button>
      </Row>
    )
  }

  const choose = `choose-${id}`
  const takeOut = () => act(() => takeTitleOutAction(id), 'Title taken out', choose)
  const fixed = title.locked || copyOnly
  return (
    <Row chosen={chosen}>
      {fixed ? null : chosen && title.place === null ? (
        <InUse text={text} />
      ) : title.place !== null && pairs > 1 ? (
        // One press on one row would undo work on two or three thumbnails.
        <AskButton
          variant="selected"
          aria-pressed
          aria-label={`${placeLabel(title.place)}: ${text}`}
          live={live}
          runner={runner}
          press={choose}
          sentence={`"${text}" is on ${pairs === 2 ? 'two' : 'three'} pairs. Taking it out removes ${pairs === 2 ? 'both' : 'all three'}. The pictures stay.`}
          confirmLabel="Take it out"
          disabled={disabled}
          run={takeOut}
        >
          {placeLabel(title.place)}
        </AskButton>
      ) : title.place !== null ? (
        <Button
          variant="selected"
          aria-pressed
          aria-label={`${placeLabel(title.place)}: ${text}`}
          busy={pressed === choose}
          disabled={disabled}
          onClick={() => void takeOut()}
        >
          {placeLabel(title.place)}
        </Button>
      ) : (
        <Button
          variant="outline"
          aria-pressed={false}
          aria-label={`Use ${text}`}
          busy={pressed === choose}
          disabled={!choosable}
          onClick={() => void act(() => chooseTitleAction(id), 'Title chosen', choose)}
        >
          Use
        </Button>
      )}
      <Words text={text} />
      {best ? <Badge tone="success">Best</Badge> : null}
      <span className="text-[12px] whitespace-nowrap text-[var(--color-text-secondary)]">
        {titleScoreLabel(title)}
      </span>
      <span className="flex flex-wrap items-center">
        {fixed || title.scored ? null : (
          <AskButton
            variant="ghost"
            aria-label={`Score ${text}`}
            live={live}
            runner={runner}
            press={`score-${id}`}
            sentence={`VidIQ scores "${text}" for ${model.titleScoreCredits} VidIQ credits.`}
            confirmLabel="Score it"
            disabled={disabled}
            run={() => act(() => scoreTitle(id), 'Title scored', `score-${id}`)}
          >
            Score
          </AskButton>
        )}
        {fixed ? null : (
          <Button
            variant="ghost"
            aria-label={`Edit ${text}`}
            disabled={disabled}
            onClick={() => typing.setBox(box, text)}
          >
            Edit
          </Button>
        )}
        <CopyButton text={text} />
        {fixed || chosen ? null : (
          <Button
            variant="ghost"
            aria-label={`Remove ${text}`}
            busy={pressed === `remove-${id}`}
            disabled={disabled}
            onClick={() => void act(() => removeTitle(id), 'Title removed', `remove-${id}`)}
          >
            Remove
          </Button>
        )}
      </span>
      {title.slotMisses.length > 0 ? (
        <span className="basis-full text-[12px] text-[var(--color-warning)]">
          Missing: {title.slotMisses.map((slot) => SLOT_LABEL[slot]).join(', ')}
        </span>
      ) : null}
      {title.lateFigureMs !== null ? (
        <span className="basis-full text-[12px] text-[var(--color-warning)]">
          Its figure is first heard at {formatTimestamp(title.lateFigureMs)}
        </span>
      ) : null}
    </Row>
  )
}
