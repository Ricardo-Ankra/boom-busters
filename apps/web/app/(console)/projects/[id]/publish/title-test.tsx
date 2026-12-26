'use client'

import * as React from 'react'
import { TEST_TYPE_LABELS, VARIANTS_MAX } from '@boom-busters/schemas'
import { addWinnerToReferences } from '@/app/(console)/c/[slug]/settings/thumbnail-reference-actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { VariantProp } from '@/lib/line-up-model'
import type { BarPress } from '@/lib/publish-bar'
import { recordLineUpResult } from '../line-up-actions'
import { useCopyTitle } from '../line-up-parts'
import { usePress } from './action-bar'
import { Note, PartHeading } from './step'
import type { StepProps } from './step'
import { MorePictures, OwnThumbnail, Pairs, SetNotes } from './thumbnails-step'
import { variantRole } from './title-list'
import { useTyping } from './typing'

/**
 * The film's title and thumbnail test once it is on YouTube: the pairs to carry
 * to Studio, more pairs until the test starts, and how it ended.
 */
export function TitleTest({ offered, ...props }: StepProps & { offered: BarPress | null }) {
  const copy = useCopyTitle()
  const press = usePress()
  const { item, runner, disabled } = props
  const record = item.record
  const lineUp = record?.lineUp
  const variants = lineUp?.variants ?? []
  const onVideo = variants.find((variant) => variant.onVideo) ?? variants[0]
  const open = lineUp?.phase === 'published'
  const room = (lineUp?.places.length ?? 0) < VARIANTS_MAX

  return (
    <section aria-label="Title and thumbnail test" className="flex flex-col gap-4">
      <PartHeading>Title and thumbnail test</PartHeading>
      <SetNotes item={item} />
      <Pairs
        {...props}
        extra={(place, pack) => {
          if (place.kind !== 'pair') return null
          // The pair on the video offers both; another only what differs from it.
          const first = place.variantId === onVideo?.id
          return (
            <>
              {first || place.titleId !== onVideo?.titleId ? (
                <Button variant="outline" onClick={() => void copy(place.title)}>
                  Copy title
                </Button>
              ) : null}
              {first || place.thumbnailId !== onVideo?.thumbnailId ? (
                pack?.url ? (
                  <Button asChild variant="outline">
                    <a href={pack.url} download>
                      Download
                    </a>
                  </Button>
                ) : (
                  <Button variant="outline" disabled>
                    Download
                  </Button>
                )
              ) : null}
            </>
          )
        }}
      />
      {lineUp?.testType ? (
        <Note>In Studio choose &quot;{TEST_TYPE_LABELS[lineUp.testType]}&quot;.</Note>
      ) : null}
      {open ? (
        <>
          {variants.length < 2 ? (
            <Note>
              A test needs a second pair. Make more pictures, or choose another title further down.
            </Note>
          ) : offered === 'test-started' ? null : (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                variant="outline"
                busy={runner.pressed === 'test-started'}
                disabled={disabled}
                onClick={() => press('test-started')}
              >
                I have started the test
              </Button>
              {record?.status === 'scheduled' ? (
                <Note>Only once the video is public in Studio.</Note>
              ) : null}
            </div>
          )}
          {room ? (
            <>
              <MorePictures {...props} label="Make more pictures" />
              <OwnThumbnail {...props} />
            </>
          ) : null}
        </>
      ) : null}
      {record?.testStartedAtIso ? <Outcome {...props} variants={variants} /> : null}
    </section>
  )
}

type Ended = { winner: string } | 'same' | 'inconclusive'

function resultWords(variants: VariantProp[]): string | null {
  const won = variants.find((variant) => variant.result === 'won')
  if (won) return `"${won.title}" won.`
  if (variants[0]?.result === 'same') return 'The pairs performed the same.'
  if (variants[0]?.result === 'inconclusive') return 'The test was inconclusive.'
  return null
}

function Outcome({
  item,
  runner: { act, pressed },
  disabled,
  variants,
}: StepProps & { variants: VariantProp[] }) {
  const typing = useTyping()
  const [changing, setChanging] = React.useState(false)
  const ended = Boolean(item.record?.testEndedAtIso)

  if (ended && !changing) {
    const words = resultWords(variants)
    const shares = variants.filter((variant) => variant.watchTimeShare !== null)
    const won = variants.find((variant) => variant.result === 'won')
    return (
      <div className="flex flex-col gap-2">
        {words ? <PartHeading>{words}</PartHeading> : null}
        {shares.length > 0 ? (
          <ul
            aria-label="Watch time share"
            className="flex flex-col gap-0.5 text-[13px] text-[var(--color-text-secondary)]"
          >
            {shares.map((variant) => (
              <li key={variant.id}>
                {variant.title}: {variant.watchTimeShare}%
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {won ? (
            <Button
              variant="outline"
              busy={pressed === `reference-${won.id}`}
              disabled={disabled}
              onClick={() =>
                void act(
                  () => addWinnerToReferences(won.id),
                  'Added to the references',
                  `reference-${won.id}`,
                )
              }
            >
              Add to references
            </Button>
          ) : null}
          <Button variant="outline" disabled={disabled} onClick={() => setChanging(true)}>
            Change the result
          </Button>
        </div>
      </div>
    )
  }

  // Shares are held with the other typing, so opening another video keeps them.
  const box = (variant: VariantProp) => `share:${variant.id}`
  const shareOf = (variant: VariantProp) =>
    typing.box(box(variant)) ??
    (variant.watchTimeShare === null ? '' : String(variant.watchTimeShare))
  const send = (outcome: Ended, press: string) =>
    void act(
      () =>
        recordLineUpResult(item.targetId, {
          outcome,
          shares: Object.fromEntries(
            variants.flatMap((variant) => {
              const share = shareOf(variant).trim()
              return share === '' ? [] : [[variant.id, Number(share)]]
            }),
          ),
        }),
      'Result recorded',
      press,
    ).then((ok) => {
      if (!ok) return
      setChanging(false)
      for (const variant of variants) typing.setBox(box(variant), undefined)
    })
  const answers: [string, Ended, string][] = [
    ...variants.map((variant): [string, Ended, string] => [
      `${variant.onVideo ? 'The one on the video' : variantRole(variant)} won`,
      { winner: variant.id },
      `won-${variant.id}`,
    ]),
    ['Performed the same', 'same', 'result-same'],
    ['Inconclusive', 'inconclusive', 'result-inconclusive'],
  ]

  return (
    <div className="flex flex-col gap-3">
      <PartHeading>How did the test end?</PartHeading>
      <fieldset className="flex flex-wrap gap-4">
        <legend className="pb-2 text-[13px] text-[var(--color-text-secondary)]">
          Watch time share from Studio, optional. Fill it in before you press the result.
        </legend>
        {variants.map((variant) => (
          <label
            key={variant.id}
            className="flex items-center gap-2 text-[13px] text-[var(--color-text-secondary)]"
          >
            {variantRole(variant)}
            <Input
              type="number"
              min={0}
              max={100}
              step="any"
              className="w-24"
              value={shareOf(variant)}
              disabled={disabled}
              onChange={(event) => typing.setBox(box(variant), event.target.value)}
            />
            <span aria-hidden>%</span>
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        {answers.map(([words, outcome, press]) => (
          <Button
            key={press}
            variant="outline"
            busy={pressed === press}
            disabled={disabled}
            onClick={() => send(outcome, press)}
          >
            {words}
          </Button>
        ))}
        {ended ? (
          <Button variant="ghost" onClick={() => setChanging(false)}>
            Keep the recorded result
          </Button>
        ) : null}
      </div>
    </div>
  )
}
