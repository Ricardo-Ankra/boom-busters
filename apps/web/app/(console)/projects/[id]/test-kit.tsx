'use client'

import * as React from 'react'
import { TEST_TYPE_LABELS, VARIANTS_MAX } from '@boom-busters/schemas'
import { addWinnerToReferences } from '@/app/(console)/c/[slug]/settings/thumbnail-reference-actions'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { VariantProp } from '@/lib/line-up-model'
import type { PublishItemModel } from '@/lib/publish-review'
import { testRunningReason } from '@/lib/test-running'
import { addAsVariant, markLineUpTestStarted, recordLineUpResult } from './line-up-actions'
import { useCopyTitle } from './line-up-parts'
import { useAction } from './project-controls'

type Outcome = { winner: string } | 'same' | 'inconclusive'

function resultSentence(variants: VariantProp[]): string | null {
  const won = variants.find((v) => v.result === 'won')
  if (won) return `Variant ${won.position + 1} won.`
  if (variants[0]?.result === 'same') return 'The variants performed the same.'
  if (variants[0]?.result === 'inconclusive') return 'The test was inconclusive.'
  return null
}

function TestPanel({ item, variants }: { item: PublishItemModel; variants: VariantProp[] }) {
  const { act, busy, pressed } = useAction()
  const record = item.record
  const startedAtIso = record?.testStartedAtIso ?? null
  const endedAtIso = record?.testEndedAtIso ?? null
  // Share fields keep local drafts, seeded from what was stored; never reset by an effect.
  const [shares, setShares] = React.useState<Record<string, string>>(() =>
    Object.fromEntries(
      variants.flatMap((v) =>
        v.watchTimeShare === null ? [] : [[v.id, String(v.watchTimeShare)]],
      ),
    ),
  )
  const [changing, setChanging] = React.useState(false)
  // The server refuses a start while the video is still uploading.
  const canStart =
    record?.status === 'uploaded' || record?.status === 'scheduled' || record?.status === 'live'

  if (variants.length < 2) {
    return (
      <p className="text-[13px] text-[var(--color-text-muted)]">
        Line up a second variant to test.
      </p>
    )
  }

  if (!startedAtIso) {
    return (
      <div className="flex flex-col gap-1">
        {record?.status === 'uploading' ? (
          <p className="text-[12px] text-[var(--color-text-muted)]">
            The video is still uploading. Start the test once it is on YouTube.
          </p>
        ) : record?.status === 'live' ? null : (
          <p className="text-[12px] text-[var(--color-text-muted)]">
            YouTube tests only a public video. Start the test once this one is public.
          </p>
        )}
        {canStart ? (
          <div>
            <Button
              variant="outline"
              busy={pressed === 'test-started'}
              disabled={busy}
              onClick={() =>
                void act(
                  () => markLineUpTestStarted(item.targetId),
                  'Test marked as started',
                  'test-started',
                )
              }
            >
              I have started the test
            </Button>
          </div>
        ) : null}
      </div>
    )
  }

  if (endedAtIso && !changing) {
    const sentence = resultSentence(variants)
    const given = variants.flatMap((v) =>
      v.watchTimeShare === null ? [] : [{ id: v.id, n: v.position + 1, share: v.watchTimeShare }],
    )
    return (
      <div className="flex flex-col gap-1">
        {sentence ? (
          <p className="text-[13px] font-semibold text-[var(--color-text-primary)]">{sentence}</p>
        ) : null}
        {given.length > 0 ? (
          <ul className="flex flex-col gap-0.5 text-[12px] text-[var(--color-text-secondary)]">
            {given.map((entry) => (
              <li key={entry.id}>
                Variant {entry.n}: {entry.share}%
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          {variants
            .filter((v) => v.result === 'won')
            .map((v) => (
              <Button
                key={v.id}
                variant="outline"
                busy={pressed === `reference-${v.id}`}
                disabled={busy}
                onClick={() =>
                  void act(
                    () => addWinnerToReferences(v.id),
                    'Added to references',
                    `reference-${v.id}`,
                  )
                }
              >
                Add to references
              </Button>
            ))}
          <Button variant="outline" disabled={busy} onClick={() => setChanging(true)}>
            Change the result
          </Button>
        </div>
      </div>
    )
  }

  const send = (outcome: Outcome, press: string) => {
    const typed: Record<string, number> = {}
    for (const [id, text] of Object.entries(shares)) {
      if (text.trim() !== '') typed[id] = Number(text)
    }
    void act(
      () => recordLineUpResult(item.targetId, { outcome, shares: typed }),
      'Result recorded',
      press,
    ).then((ok) => {
      if (ok) setChanging(false)
    })
  }

  return (
    <div className="flex flex-col gap-2">
      {!endedAtIso ? (
        <p className="text-[12px] text-[var(--color-text-muted)]">
          {testRunningReason({ testStartedAt: new Date(startedAtIso), testEndedAt: null })}
        </p>
      ) : null}
      <h4 className="text-[13px] font-semibold text-[var(--color-text-primary)]">
        How did the test end?
      </h4>
      <div className="flex flex-wrap gap-2">
        {variants.map((v) => (
          <Button
            key={v.id}
            variant="outline"
            busy={pressed === `won-${v.id}`}
            disabled={busy}
            onClick={() => send({ winner: v.id }, `won-${v.id}`)}
          >
            {v.position + 1} won
          </Button>
        ))}
        <Button
          variant="outline"
          busy={pressed === 'result-same'}
          disabled={busy}
          onClick={() => send('same', 'result-same')}
        >
          Performed the same
        </Button>
        <Button
          variant="outline"
          busy={pressed === 'result-inconclusive'}
          disabled={busy}
          onClick={() => send('inconclusive', 'result-inconclusive')}
        >
          Inconclusive
        </Button>
      </div>
      <p className="text-[12px] text-[var(--color-text-secondary)]">Watch time share, optional</p>
      <div className="flex flex-wrap gap-2">
        {variants.map((v) => (
          <label
            key={v.id}
            className="flex items-center gap-1 text-[12px] text-[var(--color-text-secondary)]"
          >
            <span aria-hidden>{v.position + 1}</span>
            <Input
              type="number"
              min={0}
              max={100}
              step="any"
              aria-label={`Watch time share, variant ${v.position + 1}`}
              className="w-24"
              value={shares[v.id] ?? ''}
              onChange={(event) => setShares({ ...shares, [v.id]: event.target.value })}
            />
            %
          </label>
        ))}
      </div>
      {endedAtIso ? (
        <div>
          <Button variant="outline" onClick={() => setChanging(false)}>
            Keep the recorded result
          </Button>
        </div>
      ) : null}
    </div>
  )
}

function DownloadLink({ href, label }: { href: string | null; label: string }) {
  if (href === null) {
    return (
      <Button variant="outline" disabled>
        {label}
      </Button>
    )
  }
  return (
    <Button asChild variant="outline">
      <a href={href} download>
        {label}
      </a>
    </Button>
  )
}

/**
 * What a published video opens on: the line-up as things to carry to Studio
 * (a thumbnail to download, a title to copy, which test type to pick), the
 * test panel, and what was made but not lined up.
 */
export function TestKit({ item }: { item: PublishItemModel }) {
  const { act, busy, pressed } = useAction()
  const copy = useCopyTitle()
  const record = item.record
  const lineUp = record?.lineUp ?? null
  const variants = lineUp?.variants ?? []
  const phase = lineUp?.phase ?? 'open'
  const onVideo = variants.find((v) => v.onVideo) ?? variants[0]
  const canAdd = phase === 'published' && variants.length < VARIANTS_MAX
  const spareTitles = (record?.titles ?? []).filter((t) => !t.inLineUp)
  const spareThumbnails = (record?.thumbnails ?? []).filter((p) => !p.inLineUp && p.hasImage)

  return (
    <section className="flex flex-col gap-3" aria-labelledby={`test-kit-${item.targetId}`}>
      <h3 id={`test-kit-${item.targetId}`} className="text-[14px] font-medium">
        Test kit
      </h3>

      <ul className="flex flex-col gap-2">
        {variants.map((v) => {
          const isOnVideo = onVideo?.id === v.id
          // The on-video row offers both files; the others only what differs from it.
          const offerThumbnail = isOnVideo
            ? v.thumbnailUrl !== null
            : v.thumbnailId !== onVideo?.thumbnailId
          const offerTitle = isOnVideo || v.titleId !== onVideo?.titleId
          return (
            <li
              key={v.id}
              className="flex flex-wrap items-center gap-3 rounded-[8px] border border-[var(--color-border)] p-3"
            >
              {isOnVideo ? (
                <Badge tone="success">On the video</Badge>
              ) : (
                <span className="text-[12px] font-semibold">Variant {v.position + 1}</span>
              )}
              {v.thumbnailUrl ? (
                <img
                  src={v.thumbnailUrl}
                  alt=""
                  width={96}
                  className="aspect-video w-24 rounded-[4px] object-cover"
                />
              ) : null}
              <span className="min-w-[160px] flex-1 text-[13px]">{v.title}</span>
              {offerThumbnail ? (
                <DownloadLink href={v.thumbnailUrl} label="Download thumbnail" />
              ) : null}
              {offerTitle ? (
                <Button variant="outline" onClick={() => void copy(v.title)}>
                  Copy title
                </Button>
              ) : null}
            </li>
          )
        })}
      </ul>

      {lineUp?.testType ? (
        <p className="text-[13px] text-[var(--color-text-secondary)]">
          In Studio choose &quot;{TEST_TYPE_LABELS[lineUp.testType]}&quot;.
        </p>
      ) : null}
      {item.studioUrl ? (
        <div>
          <Button asChild variant="outline">
            <a href={item.studioUrl} target="_blank" rel="noreferrer">
              Open this video in Studio
            </a>
          </Button>
        </div>
      ) : null}

      <TestPanel item={item} variants={variants} />

      {spareTitles.length > 0 || spareThumbnails.length > 0 ? (
        <div className="flex flex-col gap-3">
          <h4 className="text-[13px] font-semibold">Also made, not in the line-up</h4>
          {spareTitles.length > 0 ? (
            <div className="flex flex-col gap-2">
              <span className="text-[12px] text-[var(--color-text-secondary)]">Titles</span>
              <ul className="flex flex-col gap-2">
                {spareTitles.map((t) => (
                  <li
                    key={t.id}
                    className="flex flex-wrap items-center gap-3 rounded-[8px] border border-[var(--color-border)] p-3"
                  >
                    <span className="min-w-[160px] flex-1 text-[13px]">{t.text}</span>
                    {t.score !== null ? (
                      <span className="text-[12px] text-[var(--color-text-secondary)]">
                        VidIQ {t.score}
                      </span>
                    ) : null}
                    <Button variant="outline" onClick={() => void copy(t.text)}>
                      Copy
                    </Button>
                    {canAdd ? (
                      <Button
                        variant="outline"
                        busy={pressed === `add-title-${t.id}`}
                        disabled={busy}
                        onClick={() =>
                          void act(
                            () => addAsVariant(item.targetId, { titleId: t.id }),
                            'Added to the line-up',
                            `add-title-${t.id}`,
                          )
                        }
                      >
                        Add as a variant
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {spareThumbnails.length > 0 ? (
            <div className="flex flex-col gap-2">
              <span className="text-[12px] text-[var(--color-text-secondary)]">Thumbnails</span>
              <ul className="flex flex-col gap-2">
                {spareThumbnails.map((p) => (
                  <li
                    key={p.id}
                    className="flex flex-wrap items-center gap-3 rounded-[8px] border border-[var(--color-border)] p-3"
                  >
                    {p.url ? (
                      <img
                        src={p.url}
                        alt=""
                        width={96}
                        className="aspect-video w-24 rounded-[4px] object-cover"
                      />
                    ) : null}
                    {p.idea ? (
                      <span className="min-w-[120px] flex-1 text-[13px]">Idea: {p.idea}</span>
                    ) : (
                      <span className="flex-1" />
                    )}
                    <DownloadLink href={p.url} label="Download" />
                    {canAdd ? (
                      <Button
                        variant="outline"
                        busy={pressed === `add-thumb-${p.id}`}
                        disabled={busy}
                        onClick={() =>
                          void act(
                            () => addAsVariant(item.targetId, { thumbnailId: p.id }),
                            'Added to the line-up',
                            `add-thumb-${p.id}`,
                          )
                        }
                      >
                        Add as a variant
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
