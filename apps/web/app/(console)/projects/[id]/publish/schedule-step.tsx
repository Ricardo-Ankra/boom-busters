'use client'

import * as React from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/cn'
import type { PublishItemModel } from '@/lib/publish-review'
import { offeredDays, timeOffReason } from '@/lib/publish-slots'
import type { OfferedTime } from '@/lib/publish-slots'
import { usePress } from './action-bar'
import { Note, PartHeading } from './step'
import type { StepProps } from './step'
import { useTyping } from './typing'
import { useHydrated, whenWords } from './when'

/**
 * Step 3 of a video, and Move once it is on YouTube: the channel's times for
 * its kind. A press only picks; the bar schedules (design 2026-12-26).
 */
export function ScheduleStep({
  picked,
  onPick,
  moving,
  now,
  unsaved = false,
  ...props
}: StepProps & {
  /** The picked time while it can be used. */
  picked: string | null
  onPick: (iso: string | null) => void
  /** The video is on YouTube already and only its time changes. */
  moving: boolean
  now: Date
  /** Text is typed and not saved: it would not be in the upload. */
  unsaved?: boolean
}) {
  const { item, model, disabled } = props
  const film = item.targetType === 'master'
  const hydrated = useHydrated()
  // The server cannot know the owner's time zone: the first paint is in UTC.
  const zone = hydrated ? undefined : 'UTC'
  const [another, setAnother] = React.useState(false)
  const days = offeredDays(item, model, now, film || another ? 2 : 1, zone)

  const typing = useTyping()
  const box = `time:${props.view.key}`
  const typed = typing.box(box) ?? ''
  const typedAt = typed === '' ? NaN : new Date(typed).getTime()
  const typedIso = Number.isNaN(typedAt) ? null : new Date(typedAt).toISOString()
  const typedOff = typedIso ? timeOffReason(item, model, now, typedIso) : null

  return (
    <section
      aria-label={moving ? 'Move to another time' : 'Schedule'}
      className="flex flex-col gap-6"
    >
      {moving ? null : <MadeWithAi item={item} />}
      <div className="flex flex-col gap-3">
        <div>
          <PartHeading>{moving ? 'Move to another time' : 'When it goes out'}</PartHeading>
          <Note>In your own time{hydrated ? '' : ' (UTC until the page has loaded)'}.</Note>
        </div>
        {days.length === 0 ? (
          <Note>
            No times are set for {film ? 'full videos' : 'Shorts'} in Settings, Publishing. Choose
            another time below.
          </Note>
        ) : (
          <ul className="flex flex-col gap-3">
            {days.map((day) => (
              <li
                key={day.dayIso}
                className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-4"
              >
                <span className="min-w-[88px] text-[13px] font-semibold text-[var(--color-text-primary)] sm:pt-3">
                  {whenWords(day.dayIso, now, zone).split(',')[0]}
                </span>
                <span className="flex flex-wrap gap-2">
                  {day.times.map((time) => (
                    <Time
                      key={time.iso}
                      time={time}
                      words={whenWords(time.iso, now, zone)}
                      picked={time.iso === picked}
                      disabled={disabled}
                      onPick={() => onPick(time.iso)}
                    />
                  ))}
                </span>
              </li>
            ))}
          </ul>
        )}
        {film || another ? null : (
          <div>
            <Button variant="ghost" onClick={() => setAnother(true)}>
              Show another week
            </Button>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-[13px] font-semibold text-[var(--color-text-primary)]">
            Another time
            <Input
              type="datetime-local"
              className="font-normal"
              value={typed}
              disabled={disabled}
              onChange={(event) => typing.setBox(box, event.target.value)}
            />
          </label>
          <Button
            variant={typedIso !== null && typedIso === picked ? 'selected' : 'outline'}
            aria-pressed={typedIso !== null && typedIso === picked}
            disabled={disabled || typedIso === null || typedOff !== null}
            onClick={() => onPick(typedIso)}
          >
            Use this time
          </Button>
        </div>
        {typedOff ? (
          <p className="text-[13px] text-[var(--color-warning)]">That time is {typedOff}.</p>
        ) : null}
      </div>

      {moving ? null : <PublishNow {...props} unsaved={unsaved} />}
    </section>
  )
}

function Time({
  time,
  words,
  picked,
  disabled,
  onPick,
}: {
  time: OfferedTime
  words: string
  picked: boolean
  disabled: boolean
  onPick: () => void
}) {
  const note = time.mine ? 'the time it has' : time.offReason
  return (
    <button
      type="button"
      aria-pressed={picked}
      aria-label={note ? `${words}, ${note}` : words}
      disabled={disabled || note !== null}
      onClick={onPick}
      className={cn(
        'flex min-h-11 min-w-[76px] flex-col items-center justify-center rounded-[8px] border px-3 py-1.5 text-[13px] font-medium',
        'transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]',
        picked
          ? 'border-[var(--color-accent-text)] bg-[var(--color-surface-raised)] text-[var(--color-text-primary)]'
          : note
            ? 'border-[var(--color-border)] text-[var(--color-text-secondary)]'
            : 'border-[var(--color-border-strong)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-raised)]',
      )}
    >
      <span>{words.split(', ')[1]}</span>
      {note ? <span className="max-w-[180px] text-[12px] font-normal">{note}</span> : null}
    </button>
  )
}

function PublishNow({
  item,
  model,
  view,
  runner,
  disabled,
  unsaved,
}: StepProps & { unsaved: boolean }) {
  const press = usePress()
  // The server's rule: a talking-point Short follows a film that is live.
  const waitsForFilm =
    item.shortKind === 'point' &&
    model.items.find((other) => other.targetType === 'master')?.record?.status !== 'live'
  return (
    <div className="flex flex-col gap-2">
      <PartHeading>Without a time</PartHeading>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="outline"
          busy={runner.pressed === 'publish-now'}
          disabled={disabled || unsaved || waitsForFilm || view.missing.length > 0}
          onClick={() => press('publish-now')}
        >
          Publish now
        </Button>
        <Note>
          {waitsForFilm
            ? 'Publish now opens once the full video is live.'
            : unsaved
              ? 'Save the text first.'
              : 'The upload starts at once instead of waiting for a time.'}
        </Note>
      </div>
    </div>
  )
}

/** Who in the video is made by AI, and what YouTube is told about it. */
export function MadeWithAi({ item }: { item: PublishItemModel }) {
  const invented = item.inventedPeople
  const real = item.syntheticLikenesses.filter((name) => !invented.includes(name))
  const notes = [
    real.length > 0 ? `AI likenesses of real people: ${real.join(', ')}.` : '',
    invented.length > 0 ? `People invented with AI: ${invented.join(', ')}.` : '',
    item.syntheticLikenesses.length > 0 ? 'The altered-content label is set on upload.' : '',
  ].filter((note) => note !== '')
  return notes.length > 0 ? <Note>{notes.join(' ')}</Note> : null
}
