'use client'

import * as React from 'react'
import type { SearchPhrase } from '@boom-busters/schemas'
import { ConfirmButton } from '@/components/confirm-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { PublishItemModel } from '@/lib/publish-review'
import { EMPTY_TEXT_PROP } from '@/lib/publish-text-prop'
import type { ActionRunner } from './project-controls'
import { chooseSearchPhrase } from './text-actions'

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
export function SearchPhraseField({
  item,
  live,
  lookupCredits,
  disabled,
  runner: { act, busy, pressed },
}: {
  item: PublishItemModel
  live: boolean
  /** What VidIQ charges to measure one new phrase. */
  lookupCredits: number
  disabled: boolean
  runner: ActionRunner
}) {
  const { searchPhrase, searchPhraseOptions, searchPhraseNote } =
    item.record?.text ?? EMPTY_TEXT_PROP
  const [open, setOpen] = React.useState(false)
  const [typed, setTyped] = React.useState('')

  const choose = (keyword: string, press: string) =>
    act(
      () => chooseSearchPhrase(item.targetType, item.targetId, keyword),
      'Search phrase chosen',
      press,
    ).then((ok) => {
      if (!ok) return
      setOpen(false)
      setTyped('')
    })

  return (
    <div className="flex flex-col gap-2">
      <span className="text-[12px] text-[var(--color-text-secondary)]">Search phrase</span>
      {searchPhrase ? (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="text-[13px] font-semibold">{searchPhrase.keyword}</span>
          {searchPhrase.weak ? <Badge tone="warning">weak</Badge> : null}
          <span className="text-[12px] text-[var(--color-text-secondary)]">
            {[reading(searchPhrase), `measured ${DAY.format(new Date(searchPhrase.measuredAt))}`]
              .filter((text) => text !== '')
              .join(' · ')}
          </span>
        </div>
      ) : (
        <p className="text-[13px] text-[var(--color-text-muted)]">
          No search phrase yet. Writing the text finds one, or choose your own.
        </p>
      )}
      {searchPhraseNote ? (
        <p className="text-[12px] text-[var(--color-warning)]">{searchPhraseNote}</p>
      ) : null}

      <div>
        <Button
          variant="outline"
          aria-expanded={open}
          disabled={busy || disabled}
          onClick={() => setOpen(!open)}
        >
          {open
            ? 'Keep it as it is'
            : searchPhrase
              ? 'Change the search phrase'
              : 'Choose a search phrase'}
        </Button>
      </div>

      {open ? (
        <div className="flex flex-col gap-3 rounded-[8px] border border-[var(--color-border)] p-3">
          {searchPhraseOptions.length > 0 ? (
            <ul className="flex flex-col gap-2" aria-label="Phrases already measured">
              {searchPhraseOptions.map((option) => (
                <li key={option.keyword} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Button
                    variant="outline"
                    busy={pressed === `phrase-${option.keyword}`}
                    disabled={busy || disabled}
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
              className="min-w-[240px] flex-1"
              placeholder="Another search phrase"
              value={typed}
              maxLength={PHRASE_MAX}
              disabled={busy || disabled}
              onChange={(e) => setTyped(e.target.value)}
            />
            {live ? (
              <ConfirmButton
                label="Measure and use it"
                confirmLabel="Measure it"
                consequence={`VidIQ measures the phrase for ${lookupCredits} VidIQ credits, against this month's cap. One it has already measured costs nothing.`}
                confirmVariant="primary"
                busy={pressed === 'phrase-typed'}
                disabled={busy || disabled || typed.trim() === ''}
                onConfirm={() => choose(typed, 'phrase-typed')}
              />
            ) : (
              <Button
                variant="outline"
                busy={pressed === 'phrase-typed'}
                disabled={busy || disabled || typed.trim() === ''}
                onClick={() => void choose(typed, 'phrase-typed')}
              >
                Measure and use it (mock)
              </Button>
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}
