'use client'

import { TITLE_CANDIDATES_MAX, TITLE_ROUND_SIZES } from '@boom-busters/schemas'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { titlesLocked } from '@/lib/video-text'
import { CohesionPanel } from '../cohesion-panel'
import { DemandNowCard } from '../demand-now-card'
import { generateDescription, scoreTags } from '../publish-actions'
import { addTitle, scoreAllTitles, suggestTitles } from '../title-actions'
import { AskButton, usePress } from './action-bar'
import { SearchPhraseField } from './search-phrase'
import { ShortThumbnail } from './short-thumbnail'
import { Folded, Note, PartHeading } from './step'
import type { StepProps } from './step'
import { TextFields, useTextFields } from './text-fields'
import { TITLE_MAX, TitleList } from './title-list'
import { storedText, unsavedText, useTyping } from './typing'

/** Step 1 of a video: what it is found by, its titles, its description and its tags. */
export function TextStep(props: StepProps & { projectId: string }) {
  const { item, model, projectId } = props
  const record = item.record
  const job = record?.text.job ?? null
  const running = job?.running ?? false
  // A run that is writing holds every field it will write.
  const step: StepProps = { ...props, disabled: props.disabled || running }
  const film = item.targetType === 'master'

  const { fields, open } = useTextFields(step)
  const hasTitles = (record?.titles.length ?? 0) > 0 || Boolean(record?.title?.trim())
  const hasWords = [fields.body, fields.tags, fields.hashtags].some((text) => text.trim() !== '')
  const written = hasTitles || hasWords || open('body') || open('tags')
  const leftOut = record?.text.titlesLeftOut ?? []
  // What the last run said, once it is over. One that died never got to say it.
  const problem =
    !job || running
      ? ''
      : job.state === 'running'
        ? 'The last run did not finish. Press the button to run it again.'
        : job.error

  return (
    <section aria-label="Text" className="flex flex-col gap-6">
      <SearchPhraseField {...step} />
      {running ? (
        <Note>{job?.step || 'Writing the text'}. The fields open when it is done.</Note>
      ) : null}
      {problem ? (
        <p role="alert" className="text-[13px] text-[var(--color-warning)]">
          {problem}
        </p>
      ) : null}
      {written ? null : running ? null : (
        <div className="flex flex-col gap-1">
          <PartHeading>Nothing written yet</PartHeading>
          <Note>
            {film
              ? 'The button below finds a search phrase, writes titles that VidIQ scores, then a description, chapter notes and tags. All of it is checked against the research.'
              : 'The button below finds a search phrase, writes titles that VidIQ scores, then a description and tags. All of it is checked against the research.'}
          </Note>
        </div>
      )}
      {hasTitles ? <TitleList {...step} /> : null}
      {written ? (
        <TextFields {...step}>
          {leftOut.length > 0 ? (
            <Folded label={`Titles left out (${leftOut.length})`}>
              <Note>The research does not support {leftOut.length === 1 ? 'it' : 'them'}.</Note>
              <ul className="flex flex-col gap-2 text-[13px]">
                {leftOut.map((title, index) => (
                  <li key={`${index}-${title.text}`} className="flex flex-col">
                    <span className="text-[var(--color-text-primary)]">{title.text}</span>
                    <span className="text-[var(--color-text-secondary)]">{title.reason}</span>
                  </li>
                ))}
              </ul>
            </Folded>
          ) : null}
          <OnePart {...step} written />
        </TextFields>
      ) : null}
      <div>
        {written ? null : <OnePart {...step} written={false} />}
        {film ? (
          item.cohesion || model.demandNow ? (
            <Folded label={checkLabel(item.cohesion?.gaps.length ?? 0)}>
              {item.cohesion ? (
                <CohesionPanel
                  report={item.cohesion}
                  fit={item.briefFit?.fit ?? null}
                  casePillarKey={item.briefFit?.casePillarKey ?? null}
                  pillars={item.briefFit?.pillars ?? []}
                />
              ) : null}
              {model.demandNow ? (
                <DemandNowCard
                  projectId={projectId}
                  model={model.demandNow}
                  live={props.live}
                  runner={props.runner}
                  disabled={props.disabled}
                />
              ) : null}
            </Folded>
          ) : null
        ) : (
          <Folded label="Thumbnail, optional">
            <ShortThumbnail {...step} />
          </Folded>
        )}
      </div>
    </section>
  )
}

const checkLabel = (gaps: number) =>
  gaps === 0
    ? 'Keyword check and demand'
    : `Keyword check and demand: ${gaps} thing${gaps === 1 ? '' : 's'} to look at`

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

function OnePart(props: StepProps & { written: boolean }) {
  return (
    <Folded label={props.written ? 'Write one part again' : 'Write one part yourself'}>
      <PartTools {...props} />
    </Folded>
  )
}

/** Each part of the text by itself: written again by the app, or by the owner. */
export function PartTools({ written, ...props }: StepProps & { written: boolean }) {
  const { item, model, view, live, runner, disabled } = props
  const { act, pressed } = runner
  const press = usePress()
  const typing = useTyping()
  const { toggle } = useTextFields(props)
  const { targetType: type, targetId: id, record } = item
  const titles = record?.titles ?? []
  const unsaved = Object.keys(unsavedText(typing.text(view.key), storedText(item))).length > 0
  const withTitles = !titlesLocked(type, record ?? undefined)

  const suggested = type === 'master' ? TITLE_ROUND_SIZES.master[0] : model.shortTitleCount
  const unscoredTitles = titles.filter((title) => !title.scored).length
  const scores = record?.tagScores ?? {}
  const unscoredTags = (record?.tags ?? []).filter(
    (tag) => !Object.hasOwn(scores, tag.toLowerCase()),
  ).length

  const ownBox = `own-title:${view.key}`
  const own = typing.box(ownBox) ?? ''
  const full = titles.length >= TITLE_CANDIDATES_MAX
  const shared = { live, runner }

  return (
    <>
      {withTitles ? (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label="Your own title"
            className="min-w-[200px] flex-1"
            placeholder="Your own title"
            value={own}
            maxLength={TITLE_MAX}
            disabled={disabled || full}
            onChange={(e) => typing.setBox(ownBox, e.target.value)}
          />
          <Button
            variant="outline"
            busy={pressed === 'add-title'}
            disabled={disabled || full || own.trim() === ''}
            onClick={() =>
              void act(() => addTitle(type, id, own), 'Title added', 'add-title').then((ok) => {
                if (ok) typing.setBox(ownBox, undefined)
              })
            }
          >
            Add it
          </Button>
          {full ? (
            <Note>{TITLE_CANDIDATES_MAX} titles at most. Remove some to add your own.</Note>
          ) : null}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {written ? null : (
          <Button variant="outline" disabled={disabled} onClick={() => toggle('body', true)}>
            Write the description yourself
          </Button>
        )}
        {withTitles ? (
          <AskButton
            {...shared}
            press="suggest"
            sentence={`This writes ${suggested} titles, checks them against the research and has VidIQ score the ones that pass, for at most ${suggested * model.titleScoreCredits} VidIQ credits. It replaces the suggestions you have not chosen.`}
            confirmLabel="Suggest them"
            disabled={disabled}
            run={() => act(() => suggestTitles(type, id), 'Titles suggested', 'suggest')}
          >
            Suggest {suggested} titles
          </AskButton>
        ) : null}
        {withTitles && unscoredTitles > 0 ? (
          <AskButton
            {...shared}
            press="score-all"
            sentence={`VidIQ scores ${plural(unscoredTitles, 'title')} for ${unscoredTitles * model.titleScoreCredits} VidIQ credits.`}
            confirmLabel={unscoredTitles === 1 ? 'Score it' : 'Score them'}
            disabled={disabled}
            run={() => act(() => scoreAllTitles(type, id), 'Titles scored', 'score-all')}
          >
            Score {plural(unscoredTitles, 'title')}
          </AskButton>
        ) : null}
        <AskButton
          {...shared}
          press="description"
          sentence={`This writes the description${type === 'master' ? ', the chapter notes' : ''}, the hashtags and the tags, for no VidIQ credits. What the app wrote before is replaced. Tags you typed stay.`}
          confirmLabel="Write them"
          disabled={disabled || unsaved}
          run={() => act(() => generateDescription(type, id), 'Description written', 'description')}
        >
          Write the description and tags
        </AskButton>
        {unscoredTags > 0 ? (
          <AskButton
            {...shared}
            press="score-tags"
            sentence={`VidIQ measures ${plural(unscoredTags, 'tag')} for ${unscoredTags * model.tagScoreCredits} VidIQ credits.`}
            confirmLabel={unscoredTags === 1 ? 'Score it' : 'Score them'}
            disabled={disabled || unsaved}
            run={() => act(() => scoreTags(type, id), 'Tags scored', 'score-tags')}
          >
            Score {plural(unscoredTags, 'tag')}
          </AskButton>
        ) : null}
        {written ? (
          <Button
            variant="outline"
            disabled={disabled || unsaved}
            onClick={() => press('write-text')}
          >
            Write all of it again
          </Button>
        ) : null}
      </div>
      {unsaved ? <Note>Save or undo your changes first.</Note> : null}
    </>
  )
}
