'use client'

import * as React from 'react'
import { Save, Sparkles } from 'lucide-react'
import {
  CHAPTER_GLOSS_MAX,
  composeDescription,
  describedText,
  formatTimestamp,
  splitHashtags,
  spokenWordSet,
  tagNamedIn,
  YOUTUBE_TAGS_MAX_CHARS,
  youtubeTagChars,
} from '@boom-busters/schemas'
import { ConfirmButton } from '@/components/confirm-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { TagScore } from '@boom-busters/schemas'
import type { PublishItemModel, PublishModel } from '@/lib/publish-review'
import { testRunningReason } from '@/lib/test-running'
import { hasOwnDescription, SHORT_NEEDS_DESCRIPTION } from '@/lib/video-text'
import { generateDescription, savePublishDraft, scoreTags } from './publish-actions'
import { useAction } from './project-controls'
import { UpdateOnYoutube } from './update-on-youtube'

/**
 * The description half of a publish card: the opening, the chapter notes
 * (masters), the hashtags and tags, and the live preview of what the upload
 * will write. It holds its own state and saves through `savePublishDraft`
 * without a title, so the title saves on its own.
 */

const splitTags = (tags: string) =>
  tags
    .split(',')
    .map((tag) => tag.trim())
    .filter((tag) => tag !== '')

export function DescriptionEditor({
  item,
  model,
  live,
  disabled,
}: {
  item: PublishItemModel
  model: PublishModel
  live: boolean
  /** An upload has read the text, or a run is writing it: every field and button is inert. */
  disabled: boolean
}) {
  const { act, busy, pressed } = useAction()
  const record = item.record
  const isMaster = item.targetType === 'master'
  // What is stored, as the fields hold it. When the stored draft changes
  // underneath (a description was just written), the fields follow.
  // `model.hook` is the film's opening: a master starts from it, a Short never does.
  const storedBody = record?.descriptionBody ?? (isMaster ? model.hook : '')
  const storedTags = (record?.tags ?? []).join(', ')
  const storedHashtags = (record?.hashtags ?? []).join(' ')
  // Glosses are stored by chapter id: one for a chapter the script no longer
  // has is never shown (decision 303, review).
  const storedGlosses = model.chapters.map((chapter) => record?.chapterGlosses[chapter.id] ?? '')
  const storedGlossesKey = storedGlosses.join('\u0000')
  const [body, setBody] = React.useState(storedBody)
  const [tags, setTags] = React.useState(storedTags)
  const [hashtags, setHashtags] = React.useState(storedHashtags)
  const [glosses, setGlosses] = React.useState(storedGlosses)
  React.useEffect(() => setBody(storedBody), [storedBody])
  React.useEffect(() => setTags(storedTags), [storedTags])
  React.useEffect(() => setHashtags(storedHashtags), [storedHashtags])
  React.useEffect(() => setGlosses(storedGlossesKey.split('\u0000')), [storedGlossesKey])

  const tagList = splitTags(tags)
  const tagChars = youtubeTagChars(tagList)
  const fromVidiq = new Set((record?.searchTags ?? []).map((tag) => tag.toLowerCase()))
  const fromChannel = new Set((record?.channelTags ?? []).map((tag) => tag.toLowerCase()))
  const tagScores = record?.tagScores ?? {}
  // What the Short says, for the tags it names (decision 564); null on the master.
  const spoken = React.useMemo(
    () => (item.spokenText ? spokenWordSet(item.spokenText) : null),
    [item.spokenText],
  )
  // Only saved tags are scored: the field may hold words the draft does not.
  const savedTags = record?.tags ?? []
  const unscored = savedTags.filter((tag) => !Object.hasOwn(tagScores, tag.toLowerCase())).length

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
    body !== storedBody ||
    tags !== storedTags ||
    hashtags !== storedHashtags ||
    (isMaster && glosses.join('\u0000') !== storedGlossesKey)

  // An opening saved for an earlier script (decision 303): said here, where
  // it would be published, with the current opening one press away. Shown
  // until the opening is the current one: a typo fixed in a stale opening does
  // not make it current.
  const staleNote =
    record?.bodyStale && body.trim() !== model.hook.trim()
      ? record.bodyScriptVersion !== null
        ? `This opening was written for script v${record.bodyScriptVersion}; the film is now script v${model.scriptVersion}.`
        : `This opening was written before the current script; the film is now script v${model.scriptVersion}.`
      : null

  // A check speaks only for the words it read (decision 579), and mock mode reads none.
  const check = live ? (record?.text.descriptionCheck ?? null) : null
  const checkCurrent = check !== null && check.text === describedText(body, glosses)

  const needsOwn = !isMaster && !hasOwnDescription(body, model.hook)

  const onYoutube =
    Boolean(record?.youtubeVideoId) && (record?.status === 'scheduled' || record?.status === 'live')
  const updateBlocked = dirty
    ? 'Save the draft first: YouTube gets the saved text.'
    : needsOwn
      ? SHORT_NEEDS_DESCRIPTION
      : testRunningReason({
          testStartedAt: record?.testStartedAtIso ? new Date(record.testStartedAtIso) : null,
          testEndedAt: record?.testEndedAtIso ? new Date(record.testEndedAtIso) : null,
        })

  const write = () =>
    act(
      () => generateDescription(item.targetType, item.targetId),
      'Search description written',
      'description',
    )

  const score = () =>
    act(() => scoreTags(item.targetType, item.targetId), 'Tags scored', 'score-tags')
  const scoreEstimate = unscored * model.tagScoreCredits

  return (
    <section className="flex flex-col gap-3" aria-label="Description and tags">
      <div className="flex flex-col gap-3">
        {/* The search description (decision 303): one call writes the opening,
            the chapter notes, the hashtags and tags from the claim list and
            the film; every part stays editable below. */}
        {live ? (
          <ConfirmButton
            label={
              <>
                <Sparkles aria-hidden className="h-4 w-4" />
                Write a search description
              </>
            }
            confirmLabel="Write it"
            consequence="Two to four small model calls, a few cents at most: it is written, checked against the research, and written once more if a check fails. It replaces the opening, the chapter notes, the hashtags and the tags it wrote before. Tags you typed stay."
            confirmVariant="primary"
            busy={pressed === 'description'}
            disabled={busy || disabled}
            onConfirm={write}
          />
        ) : (
          <Button
            variant="outline"
            busy={pressed === 'description'}
            disabled={busy || disabled}
            onClick={() => void write()}
          >
            <Sparkles aria-hidden className="h-4 w-4" />
            Write a search description (mock)
          </Button>
        )}

        {staleNote ? (
          <div className="flex flex-col gap-2 rounded-[8px] border border-[var(--color-warning)]/40 p-2">
            <p className="text-[13px] text-[var(--color-warning)]">{staleNote}</p>
            {isMaster ? (
              <Button
                variant="outline"
                disabled={busy || disabled}
                onClick={() => setBody(model.hook)}
              >
                Use the current opening
              </Button>
            ) : null}
          </div>
        ) : null}
        {needsOwn ? (
          <p className="text-[13px] text-[var(--color-warning)]">{SHORT_NEEDS_DESCRIPTION}</p>
        ) : null}

        <label className="flex flex-col gap-1 text-[12px] text-[var(--color-text-secondary)]">
          Description: your opening; chapters, sources and the disclaimer are appended
          <textarea
            value={body}
            rows={5}
            disabled={disabled}
            onChange={(e) => setBody(e.target.value)}
            className="rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-[13px] text-[var(--color-text-primary)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] disabled:opacity-60"
          />
        </label>

        {check === null ? null : !checkCurrent ? (
          <p className="text-[12px] text-[var(--color-text-secondary)]">
            Edited since it was checked against the research.
          </p>
        ) : check.problems.length === 0 ? (
          <p className="text-[12px] text-[var(--color-text-secondary)]">
            Checked against the research: nothing wrong was found.
          </p>
        ) : (
          <div className="flex flex-col gap-1 text-[12px] text-[var(--color-warning)]">
            <p>Checked against the research. Look at this before you publish:</p>
            <ul className="flex list-disc flex-col gap-0.5 pl-4">
              {check.problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          </div>
        )}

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
                  disabled={disabled}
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
          <Input
            value={hashtags}
            disabled={disabled}
            onChange={(e) => setHashtags(e.target.value)}
          />
        </label>

        <label className="flex flex-col gap-1 text-[12px] text-[var(--color-text-secondary)]">
          Tags, comma-separated (max 60) · {tagChars}/{YOUTUBE_TAGS_MAX_CHARS} characters
          <Input value={tags} disabled={disabled} onChange={(e) => setTags(e.target.value)} />
        </label>
        {tagChars > YOUTUBE_TAGS_MAX_CHARS ? (
          <p role="alert" className="text-[12px] text-[var(--color-danger)]">
            Over YouTube&apos;s tag limit: a tag with a space counts its two quotes. Remove some
            before you schedule.
          </p>
        ) : null}
        {tagList.length > 0 ? (
          <TagCheck
            tags={tagList}
            spoken={spoken}
            fromVidiq={fromVidiq}
            fromChannel={fromChannel}
            scores={tagScores}
          />
        ) : null}
        {/* Score tags (decision 564): on the owner's press only, saved tags without a score. */}
        <div className="flex flex-col gap-1">
          {live ? (
            <ConfirmButton
              label={`Score tags with VidIQ (about ${scoreEstimate} credits)`}
              confirmLabel="Score them"
              consequence={`VidIQ measures ${unscored} saved tag${unscored === 1 ? '' : 's'} at ${model.tagScoreCredits} credits each, against this month's cap.`}
              confirmVariant="primary"
              busy={pressed === 'score-tags'}
              disabled={busy || disabled || dirty || unscored === 0}
              onConfirm={score}
            />
          ) : (
            <Button
              variant="outline"
              busy={pressed === 'score-tags'}
              disabled={busy || disabled || dirty || unscored === 0}
              onClick={() => void score()}
            >
              Score tags with VidIQ (mock)
            </Button>
          )}
          <p className="text-[12px] text-[var(--color-text-secondary)]">
            {dirty
              ? 'Save the draft first: only saved tags are scored.'
              : savedTags.length === 0
                ? 'No saved tags to score yet.'
                : unscored === 0
                  ? 'Every saved tag is scored.'
                  : `${unscored} saved tag${unscored === 1 ? '' : 's'} not scored yet.`}
          </p>
          {record?.tagScoreNote ? (
            <p role="alert" className="text-[12px] text-[var(--color-warning)]">
              {record.tagScoreNote}
            </p>
          ) : null}
        </div>
        {(record?.channelTagsDropped ?? []).length > 0 ? (
          <p className="text-[12px] text-[var(--color-text-secondary)]">
            Left out to keep room: {(record?.channelTagsDropped ?? []).join(', ')}
          </p>
        ) : null}

        {dirty ? (
          <Button
            variant="outline"
            busy={pressed === 'save-draft'}
            disabled={busy || disabled}
            onClick={() =>
              void act(
                () =>
                  savePublishDraft(item.targetType, item.targetId, {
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
        {isMaster && model.chapters.length > 0 ? (
          <p className="text-[11px] text-[var(--color-text-muted)]">
            Chapter stamps come from the master timeline: first chapter at 0:00, last at{' '}
            {formatTimestamp(model.chapters[model.chapters.length - 1]!.startMs)}.
          </p>
        ) : null}
      </div>

      {/* Keyed to the text: a comparison never outlives the draft it was made from. */}
      {onYoutube ? (
        <UpdateOnYoutube
          key={`${preview.description}\u0000${tags}`}
          targetType={item.targetType}
          targetId={item.targetId}
          live={live}
          blockedReason={updateBlocked}
        />
      ) : null}
    </section>
  )
}

/** VidIQ's numbers for one tag, in words; "not scored" before Score tags reached it. */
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
function TagCheck({
  tags,
  spoken,
  fromVidiq,
  fromChannel,
  scores,
}: {
  tags: string[]
  spoken: ReadonlySet<string> | null
  fromVidiq: ReadonlySet<string>
  fromChannel: ReadonlySet<string>
  scores: Record<string, TagScore>
}) {
  return (
    <ul className="flex flex-col gap-1" aria-label="Tag check">
      {tags.map((tag) => {
        const key = tag.toLowerCase()
        const score = Object.hasOwn(scores, key) ? scores[key] : undefined
        return (
          <li
            key={key}
            className="flex flex-wrap items-center gap-1.5 text-[12px] text-[var(--color-text-primary)]"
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
