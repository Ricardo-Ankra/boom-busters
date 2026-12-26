'use client'

import * as React from 'react'
import {
  CHAPTER_GLOSS_MAX,
  DESCRIPTION_MAX_CHARS,
  describedText,
  formatTimestamp,
  spokenWordSet,
  splitHashtags,
  tagNamedIn,
  YOUTUBE_TAGS_MAX_CHARS,
  youtubeTagChars,
} from '@boom-busters/schemas'
import type { TagScore } from '@boom-busters/schemas'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { uploadDescription } from '@/lib/publish-view'
import { Folded, Note, PartHeading } from './step'
import type { StepProps } from './step'
import { fieldBox, storedText, useTyping } from './typing'
import type { TextTyping } from './typing'

/**
 * A video's description, tags, hashtags and chapter notes: text until Edit is
 * pressed. What is typed is held by `useTyping` and saved from the bar.
 */

const WARNING = 'text-[13px] text-[var(--color-warning)]'

const splitTags = (tags: string) =>
  tags
    .split(',')
    .map((tag) => tag.trim())
    .filter((tag) => tag !== '')

export function useTextFields({ item, view }: StepProps) {
  const typing = useTyping()
  const stored = storedText(item)
  const typed = typing.text(view.key)
  return {
    typing,
    fields: {
      body: typed.body ?? stored.body,
      tags: typed.tags ?? stored.tags,
      hashtags: typed.hashtags ?? stored.hashtags,
      glosses: { ...stored.glosses, ...typed.glosses },
    },
    set: (patch: TextTyping) => typing.setText(view.key, patch, stored),
    /** Whether a field is open for editing, by name. */
    open: (field: 'body' | 'tags') => typing.box(fieldBox(view.key, field)) !== undefined,
    toggle: (field: 'body' | 'tags', on: boolean) =>
      typing.setBox(fieldBox(view.key, field), on ? '' : undefined),
  }
}

/** `children` go between the tags and the folded hashtags. */
export function TextFields({ children, ...props }: StepProps & { children?: React.ReactNode }) {
  return (
    <>
      <Description {...props} />
      <Tags {...props} />
      <div>
        {children}
        <Folded
          label={
            props.item.targetType === 'master' && props.model.chapters.length > 0
              ? 'Hashtags and chapter notes'
              : 'Hashtags'
          }
        >
          <HashtagsAndNotes {...props} />
        </Folded>
      </div>
    </>
  )
}

function EditToggle({
  name,
  open,
  disabled,
  onToggle,
}: {
  name: string
  open: boolean
  disabled: boolean
  onToggle: (open: boolean) => void
}) {
  return (
    <Button
      variant="ghost"
      aria-expanded={open}
      aria-label={open ? `Close the ${name}` : `Edit the ${name}`}
      disabled={disabled}
      onClick={() => onToggle(!open)}
    >
      {open ? 'Close' : 'Edit'}
    </Button>
  )
}

function Description(props: StepProps) {
  const { item, model, live, disabled } = props
  const { fields, set, open, toggle } = useTextFields(props)
  const film = item.targetType === 'master'
  const text = item.record?.text
  const { body } = fields

  // An opening written for an earlier script (decision 303): said here until
  // it is the current one, so a typo fixed in it does not hide the note.
  const version = item.record?.bodyScriptVersion ?? null
  const stale =
    item.record?.bodyStale && body.trim() !== model.hook.trim()
      ? `This opening was written ${
          version === null ? 'before the current script' : `for script v${version}`
        }; the film is now script v${model.scriptVersion}.`
      : null

  const whole = uploadDescription(item, model, {
    body,
    hashtags: splitHashtags(fields.hashtags),
    glosses: fields.glosses,
  })
  const over = whole.description.length > DESCRIPTION_MAX_CHARS

  // A check speaks only for the words it read (decision 579), and mock mode reads none.
  const check = live ? (text?.descriptionCheck ?? null) : null
  const notes = model.chapters.map((chapter) => fields.glosses[chapter.id] ?? '')
  const current = check !== null && check.text === describedText(body, film ? notes : [])

  return (
    <section aria-label="Description" className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <PartHeading>Description</PartHeading>
        <EditToggle
          name="description"
          open={open('body')}
          disabled={disabled}
          onToggle={(on) => toggle('body', on)}
        />
      </div>
      {stale ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className={WARNING}>{stale}</p>
          {film ? (
            <Button variant="outline" disabled={disabled} onClick={() => set({ body: model.hook })}>
              Use the current opening
            </Button>
          ) : null}
        </div>
      ) : null}
      {open('body') ? (
        <textarea
          aria-label="Description"
          value={body}
          rows={6}
          disabled={disabled}
          onChange={(e) => set({ body: e.target.value })}
          className="max-w-[720px] rounded-[8px] border border-[var(--color-border-strong)] bg-[var(--color-background)] px-3 py-2 text-[14px] leading-relaxed text-[var(--color-text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)] disabled:opacity-60"
        />
      ) : body.trim() === '' ? (
        <Note>
          {film
            ? "None yet. The video would go out with the script's opening."
            : 'None yet. A Short needs one of its own before it can go out.'}
        </Note>
      ) : (
        <p className="max-w-[720px] text-[14px] leading-relaxed break-words whitespace-pre-wrap text-[var(--color-text-primary)]">
          {body}
        </p>
      )}
      <Note>
        {film
          ? 'Chapters, sources and the disclaimer are added below it.'
          : 'Sources and the disclaimer are added below it.'}
      </Note>
      {check === null || body.trim() === '' ? null : !current ? (
        <Note>Edited since it was checked against the research.</Note>
      ) : check.problems.length === 0 ? (
        <Note>Checked against the research: nothing wrong was found.</Note>
      ) : (
        <div className={WARNING}>
          <p>Checked against the research. Look at this before you publish:</p>
          <ul className="flex list-disc flex-col gap-0.5 pl-4">
            {check.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      )}
      {over ? (
        <p role="alert" className="text-[13px] text-[var(--color-danger)]">
          Over YouTube&apos;s limit of {DESCRIPTION_MAX_CHARS} characters. Make the opening or the
          chapter notes shorter.
        </p>
      ) : null}
      <Folded
        label={`See it as YouTube gets it: ${whole.description.length} of ${DESCRIPTION_MAX_CHARS} characters`}
      >
        <pre
          tabIndex={0}
          aria-label="The description as YouTube gets it"
          className="max-h-[420px] overflow-auto rounded-[8px] border border-[var(--color-border)] bg-[var(--color-background)] p-3 font-sans text-[13px] break-words whitespace-pre-wrap text-[var(--color-text-secondary)] focus-visible:outline-2 focus-visible:outline-[var(--color-accent)]"
        >
          {whole.description}
        </pre>
        {whole.droppedSources > 0 ? (
          <Note>
            {whole.droppedSources === 1
              ? '1 source was left out to fit.'
              : `${whole.droppedSources} sources were left out to fit.`}
          </Note>
        ) : null}
      </Folded>
    </section>
  )
}

function Tags(props: StepProps) {
  const { item, disabled } = props
  const { fields, set, open, toggle } = useTextFields(props)
  const record = item.record
  const tags = splitTags(fields.tags)
  const chars = youtubeTagChars(tags)

  return (
    <section aria-label="Tags" className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <PartHeading>Tags</PartHeading>
        <EditToggle
          name="tags"
          open={open('tags')}
          disabled={disabled}
          onToggle={(on) => toggle('tags', on)}
        />
      </div>
      {chars > YOUTUBE_TAGS_MAX_CHARS ? (
        <p role="alert" className="text-[13px] text-[var(--color-danger)]">
          Over YouTube&apos;s tag limit: {chars} of {YOUTUBE_TAGS_MAX_CHARS} characters, and a tag
          with a space counts its two quotes. Take some out.
        </p>
      ) : null}
      {open('tags') ? (
        <>
          <label className="flex flex-col gap-1 text-[12px] text-[var(--color-text-secondary)]">
            Tags, a comma between them. {chars} of {YOUTUBE_TAGS_MAX_CHARS} characters
            <Input
              value={fields.tags}
              disabled={disabled}
              onChange={(e) => set({ tags: e.target.value })}
            />
          </label>
          {tags.length > 0 ? <TagCheck tags={tags} item={item} /> : null}
          {record?.tagScoreNote ? <p className={WARNING}>{record.tagScoreNote}</p> : null}
          {(record?.channelTagsDropped ?? []).length > 0 ? (
            <Note>Left out to keep room: {record?.channelTagsDropped.join(', ')}</Note>
          ) : null}
        </>
      ) : (
        <p className="max-w-[720px] text-[13px] break-words text-[var(--color-text-secondary)]">
          {tags.length === 0 ? 'None yet.' : tags.join(', ')}
        </p>
      )}
    </section>
  )
}

function HashtagsAndNotes(props: StepProps) {
  const { item, model, disabled } = props
  const { fields, set } = useTextFields(props)
  return (
    <>
      <label className="flex flex-col gap-1 text-[12px] text-[var(--color-text-secondary)]">
        Hashtags, three at most, shown above the title
        <Input
          value={fields.hashtags}
          disabled={disabled}
          onChange={(e) => set({ hashtags: e.target.value })}
        />
      </label>
      {item.targetType === 'master' && model.chapters.length > 0 ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="pb-1 text-[12px] text-[var(--color-text-secondary)]">
            Chapter notes for search, printed after each chapter title
          </legend>
          {model.chapters.map((chapter, index) => (
            <label
              key={chapter.id}
              className="flex flex-col gap-1 text-[12px] text-[var(--color-text-secondary)]"
            >
              {index === 0 ? '0:00' : formatTimestamp(chapter.startMs)} {chapter.title}
              <Input
                aria-label={`Search note for ${chapter.title}`}
                value={fields.glosses[chapter.id] ?? ''}
                maxLength={CHAPTER_GLOSS_MAX}
                disabled={disabled}
                onChange={(e) => set({ glosses: { [chapter.id]: e.target.value } })}
              />
            </label>
          ))}
        </fieldset>
      ) : null}
    </>
  )
}

/** VidIQ's numbers for one tag, in words. */
function scoreWords(score: TagScore | undefined): string {
  if (!score) return 'not scored'
  if (score.overall === null && score.volume === null && score.competition === null) {
    return 'VidIQ has no data'
  }
  const part = (label: string, value: number | null) =>
    value === null ? null : `${label} ${Math.round(value)}`
  return [
    part('VidIQ', score.overall),
    part('volume', score.volume),
    part('competition', score.competition),
  ]
    .filter((text): text is string => text !== null)
    .join(' · ')
}

/** A tag's overall score as a tone: the label carries the meaning, the tone the accent. */
function scoreTone(score: TagScore | undefined): 'success' | 'warning' | 'muted' | 'neutral' {
  if (!score || score.overall === null) return 'muted'
  if (score.overall >= 60) return 'success'
  if (score.overall < 30) return 'warning'
  return 'neutral'
}

/**
 * Each tag in the field, as typed: whether the Short names it (a Short only),
 * where it came from, and VidIQ's reading of it (decision 564).
 */
function TagCheck({ tags, item }: { tags: string[]; item: StepProps['item'] }) {
  const lower = (list: readonly string[] | undefined) =>
    new Set((list ?? []).map((tag) => tag.toLowerCase()))
  const spoken = React.useMemo(
    () => (item.spokenText ? spokenWordSet(item.spokenText) : null),
    [item.spokenText],
  )
  const fromVidiq = lower(item.record?.searchTags)
  const fromChannel = lower(item.record?.channelTags)
  const scores = item.record?.tagScores ?? {}
  return (
    <ul className="flex flex-col gap-1" aria-label="Tag check">
      {tags.map((tag, index) => {
        const key = tag.toLowerCase()
        const score = Object.hasOwn(scores, key) ? scores[key] : undefined
        return (
          <li
            key={`${key}-${index}`}
            className="flex flex-wrap items-center gap-1.5 text-[13px] text-[var(--color-text-primary)]"
          >
            <span>{tag}</span>
            {spoken ? (
              tagNamedIn(tag, spoken) ? (
                <Badge tone="success">In this Short</Badge>
              ) : (
                <Badge tone="muted">Film-wide</Badge>
              )
            ) : null}
            {fromChannel.has(key) ? <Badge tone="muted">Channel</Badge> : null}
            {fromVidiq.has(key) ? <Badge tone="muted">from VidIQ</Badge> : null}
            <Badge tone={scoreTone(score)}>{scoreWords(score)}</Badge>
          </li>
        )
      })}
    </ul>
  )
}
