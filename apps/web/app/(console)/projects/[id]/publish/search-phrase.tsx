'use client'

import type { SearchPhrase } from '@boom-busters/schemas'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { EMPTY_TEXT_PROP } from '@/lib/publish-text-prop'
import { chooseSearchPhrase } from '../text-actions'
import { AskButton } from './action-bar'
import { Note, PartHeading } from './step'
import type { StepProps } from './step'
import { useTyping } from './typing'

const PHRASE_MAX = 100

const DAY = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' })

/** VidIQ's reading of a phrase in words; a number it did not give is left out. */
function reading(phrase: SearchPhrase): string {
  const part = (label: string, value: number | null) =>
    value === null ? null : `${label} ${Math.round(value)}`
  return [
    phrase.marketMonthlySearch === null
      ? null
      : `${phrase.marketMonthlySearch.toLocaleString('en-US')} searches a month`,
    part('VidIQ', phrase.overall),
    part('competition', phrase.competition),
  ]
    .filter((text) => text !== null)
    .join(' · ')
}

/**
 * The phrase a video's title and description are written around (decision
 * 579): what it is, what VidIQ measured, and a way to take another.
 */
export function SearchPhraseField({ item, model, view, live, runner, disabled }: StepProps) {
  const typing = useTyping()
  const box = `phrase:${view.key}`
  const typed = typing.box(box)
  const { searchPhrase, searchPhraseOptions, searchPhraseNote } =
    item.record?.text ?? EMPTY_TEXT_PROP

  const choose = (keyword: string, press: string) =>
    runner
      .act(
        () => chooseSearchPhrase(item.targetType, item.targetId, keyword),
        'Search phrase chosen',
        press,
      )
      .then((ok) => {
        if (ok) typing.setBox(box, undefined)
        return ok
      })

  return (
    <section aria-label="Search phrase" className="flex flex-col gap-2">
      <PartHeading>Search phrase</PartHeading>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {searchPhrase ? (
          <>
            <span className="text-[13px] font-semibold text-[var(--color-text-primary)]">
              {searchPhrase.keyword}
            </span>
            {searchPhrase.weak ? <Badge tone="warning">weak</Badge> : null}
            <span className="text-[12px] text-[var(--color-text-secondary)]">
              {[reading(searchPhrase), `measured ${DAY.format(new Date(searchPhrase.measuredAt))}`]
                .filter((text) => text !== '')
                .join(' · ')}
            </span>
          </>
        ) : (
          <Note>None yet. Writing the text finds one, or choose your own.</Note>
        )}
        {typed === undefined ? (
          <Button variant="ghost" disabled={disabled} onClick={() => typing.setBox(box, '')}>
            {searchPhrase ? 'Change it' : 'Choose one'}
          </Button>
        ) : null}
      </div>
      {searchPhraseNote ? (
        <p className="text-[13px] text-[var(--color-warning)]">{searchPhraseNote}</p>
      ) : null}

      {typed === undefined ? null : (
        <div className="flex flex-col gap-3 rounded-[8px] border border-[var(--color-border)] p-3">
          {searchPhraseOptions.length > 0 ? (
            <ul className="flex flex-col gap-2" aria-label="Phrases already measured">
              {searchPhraseOptions.map((option) => (
                <li key={option.keyword} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Button
                    variant="outline"
                    className="h-auto min-h-10 whitespace-normal"
                    busy={runner.pressed === `phrase-${option.keyword}`}
                    disabled={disabled}
                    onClick={() => void choose(option.keyword, `phrase-${option.keyword}`)}
                  >
                    {`Use "${option.keyword}"`}
                  </Button>
                  {option.weak ? <Badge tone="warning">weak</Badge> : null}
                  <span className="text-[12px] text-[var(--color-text-secondary)]">
                    {reading(option)}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label="Another search phrase"
              className="min-w-[200px] flex-1"
              placeholder="Another search phrase"
              value={typed}
              maxLength={PHRASE_MAX}
              disabled={disabled}
              onChange={(e) => typing.setBox(box, e.target.value)}
            />
            <AskButton
              live={live}
              runner={runner}
              press="phrase-typed"
              sentence={`VidIQ measures "${typed.trim()}" for ${model.tagScoreCredits} VidIQ credits. One it has already measured costs nothing.`}
              confirmLabel="Measure it"
              disabled={disabled || typed.trim() === ''}
              run={() => choose(typed, 'phrase-typed')}
            >
              Measure and use it
            </AskButton>
            <Button variant="ghost" onClick={() => typing.setBox(box, undefined)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
