'use client'

import { ImagePlus } from 'lucide-react'
import { useRouter } from 'next/navigation'
import * as React from 'react'
import {
  IDEA_LABELS,
  THUMB_REFERENCES_MAX,
  WINS_MIN_TESTS,
  type ThumbLayout,
  type ThumbMarkPlacement,
  type ThumbnailIdea,
} from '@boom-busters/schemas'
import { ConfirmButton } from '@/components/confirm-button'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input, Label, Select } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useToast } from '@/components/ui/toast'
import {
  removeThumbnailReference,
  saveThumbnailReference,
  saveThumbnailStyle,
  uploadThumbnailReference,
} from './thumbnail-reference-actions'

/**
 * The channel's thumbnail references: up to six pictures the owner kept as
 * style examples, three of them in use at a time, plus a style note, the
 * layout and the corner the channel mark takes on a generated thumbnail. The image model is
 * shown the in-use pictures as style references; they are never published.
 *
 * Every field keeps a local draft and saves with its own button, so nothing
 * here copies a prop into state after the first render.
 */

export interface ThumbnailReferenceView {
  id: string
  note: string
  inUse: boolean
  /** Presigned GET, or null when no storage is configured. */
  url: string | null
}

export interface IdeaResult {
  idea: ThumbnailIdea
  tests: number
  wins: number
}

export interface FinishedTests {
  withWinner: number
  same: number
  inconclusive: number
}

/**
 * Bottom right is not offered: YouTube draws the duration there. A stored 'tr'
 * means the same as 'tl' (the top, on the headline's side), so it opens as 'tl'.
 */
const CORNERS: { value: ThumbMarkPlacement; label: string }[] = [
  { value: 'tl', label: 'Top, beside the headline' },
  { value: 'bl', label: 'Bottom left' },
  { value: 'none', label: 'None' },
]

const LAYOUTS: { value: ThumbLayout; label: string }[] = [
  { value: 'fade', label: 'Fade' },
  { value: 'paper', label: 'Torn paper' },
]

function offered(placement: ThumbMarkPlacement): ThumbMarkPlacement {
  return placement === 'tr' ? 'tl' : placement
}

const TEXTAREA_CLASS =
  'min-h-24 w-full rounded-[8px] border border-[var(--color-border-strong)] bg-[var(--color-background)] ' +
  'px-3 py-2 text-[14px] text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] ' +
  'disabled:cursor-not-allowed disabled:opacity-50'

type Outcome = { ok: boolean; error?: string }

export function ThumbnailsTab({
  slug,
  styleNote,
  markPlacement,
  layout,
  references,
  ideaOutcomes,
  testTotals,
}: {
  slug: string
  styleNote: string
  markPlacement: ThumbMarkPlacement
  layout: ThumbLayout
  references: ThumbnailReferenceView[]
  /** Per idea, in the order of the ideas, counted on the server. */
  ideaOutcomes: IdeaResult[]
  testTotals: FinishedTests
}) {
  const router = useRouter()
  const { toast } = useToast()
  const fileRef = React.useRef<HTMLInputElement | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [noteDraft, setNoteDraft] = React.useState(styleNote)
  const [cornerDraft, setCornerDraft] = React.useState<ThumbMarkPlacement>(offered(markPlacement))
  const [layoutDraft, setLayoutDraft] = React.useState<ThumbLayout>(layout)
  // What the server last accepted, so Save wakes only for a real change.
  const [savedStyle, setSavedStyle] = React.useState({
    styleNote,
    markPlacement: offered(markPlacement),
    layout,
  })

  const run = async (work: () => Promise<Outcome>, success: string): Promise<boolean> => {
    setBusy(true)
    try {
      const result = await work()
      if (result.ok) {
        toast({ title: success })
        router.refresh()
      } else {
        toast({ title: 'That did not work', description: result.error, variant: 'error' })
      }
      return result.ok
    } catch {
      toast({
        title: 'That did not work',
        description: 'The request never reached the server. Try again.',
        variant: 'error',
      })
      return false
    } finally {
      setBusy(false)
    }
  }

  const styleChanged =
    noteDraft.trim() !== savedStyle.styleNote.trim() ||
    cornerDraft !== savedStyle.markPlacement ||
    layoutDraft !== savedStyle.layout
  const full = references.length >= THUMB_REFERENCES_MAX

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Thumbnail style</CardTitle>
          <CardDescription>
            A few plain words on how this channel&apos;s thumbnails should look, how they are laid
            out, and where the channel mark sits on them.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="space-y-1">
            <Label htmlFor="thumbnail-style-note">Style note</Label>
            <textarea
              id="thumbnail-style-note"
              className={TEXTAREA_CLASS}
              value={noteDraft}
              maxLength={600}
              placeholder="One face, big flat colour, four words at most"
              onChange={(event) => setNoteDraft(event.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="thumbnail-layout">Layout</Label>
            <Select
              id="thumbnail-layout"
              value={layoutDraft}
              className="sm:w-48"
              onChange={(event) => setLayoutDraft(event.target.value as ThumbLayout)}
            >
              {LAYOUTS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
            <p className="text-[12px] text-[var(--color-text-muted)]">
              Torn paper sets the headline on a paper side, as you type it. New thumbnails use it at
              once. Compose again applies it to one you already have, for free.
            </p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="thumbnail-mark-corner">Mark on thumbnails</Label>
            <Select
              id="thumbnail-mark-corner"
              value={cornerDraft}
              className="sm:w-48"
              onChange={(event) => setCornerDraft(event.target.value as ThumbMarkPlacement)}
            >
              {CORNERS.map((corner) => (
                <option key={corner.value} value={corner.value}>
                  {corner.label}
                </option>
              ))}
            </Select>
            <p className="text-[12px] text-[var(--color-text-muted)]">
              At the top, the mark sits on the headline&apos;s side. Bottom right is where YouTube
              draws the duration.
            </p>
          </div>
          <div>
            <Button
              disabled={busy || !styleChanged}
              onClick={() =>
                void run(async () => {
                  const result = await saveThumbnailStyle(slug, {
                    styleNote: noteDraft,
                    markPlacement: cornerDraft,
                    layout: layoutDraft,
                  })
                  if (result.ok) {
                    setSavedStyle({
                      styleNote: noteDraft,
                      markPlacement: cornerDraft,
                      layout: layoutDraft,
                    })
                  }
                  return result
                }, 'Thumbnail style saved')
              }
            >
              Save
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Reference thumbnails</CardTitle>
          <CardDescription>
            Up to six pictures, PNG, JPEG or WebP, 8 MB or less each. Switch on up to three to show
            the image model as style references. On a painted channel the bible’s style picture goes
            first, so a model that takes one style image sees only that. The notes on these still
            guide the plan.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            aria-label="Choose a reference thumbnail"
            onChange={(event) => {
              const chosen = event.target.files?.[0]
              event.target.value = ''
              if (!chosen) return
              const data = new FormData()
              data.set('slug', slug)
              data.set('file', chosen)
              void run(() => uploadThumbnailReference(data), 'Reference added')
            }}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              disabled={busy || full}
              onClick={() => fileRef.current?.click()}
            >
              <ImagePlus aria-hidden />
              Add a reference thumbnail
            </Button>
            {full ? (
              <span className="text-[12px] text-[var(--color-text-muted)]">
                Six reference thumbnails at most. Remove one first.
              </span>
            ) : null}
          </div>

          {references.length === 0 ? (
            <p className="text-[13px] text-[var(--color-text-muted)]">No references yet.</p>
          ) : (
            <ul aria-label="Reference thumbnails" className="grid gap-3 sm:grid-cols-2">
              {references.map((reference, index) => (
                <ReferenceCard
                  key={reference.id}
                  slug={slug}
                  reference={reference}
                  position={index + 1}
                  busy={busy}
                  run={run}
                />
              ))}
            </ul>
          )}
          <p className="text-[12px] text-[var(--color-text-muted)]">
            References steer the look. They are never published and never copied.
          </p>
        </CardContent>
      </Card>

      <Card role="region" aria-label="What has won">
        <CardHeader>
          <CardTitle>What has won</CardTitle>
          <CardDescription>
            How each idea has done in the Test &amp; Compare runs you recorded.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-col divide-y divide-[var(--color-border)]">
            {ideaOutcomes.map((row) => (
              <div
                key={row.idea}
                data-testid="idea-result"
                className="flex items-center justify-between gap-3 py-1.5 text-[13px]"
              >
                <span className="text-[var(--color-text-primary)]">{IDEA_LABELS[row.idea]}</span>
                <span className="text-[var(--color-text-secondary)]">
                  {row.tests === 0 ? 'No tests yet' : `${row.wins} of ${row.tests}`}
                </span>
              </div>
            ))}
          </div>
          <p className="text-[13px] text-[var(--color-text-secondary)]">
            {`Ended the same: ${testTotals.same}. Inconclusive: ${testTotals.inconclusive}.`}
          </p>
          {testTotals.withWinner < WINS_MIN_TESTS ? (
            <p className="text-[12px] text-[var(--color-text-muted)]">
              {`${testTotals.withWinner} of ${WINS_MIN_TESTS} tests with a winner. The planner is told nothing until there are five.`}
            </p>
          ) : null}
        </CardContent>
      </Card>
    </div>
  )
}

function ReferenceCard({
  slug,
  reference,
  position,
  busy,
  run,
}: {
  slug: string
  reference: ThumbnailReferenceView
  position: number
  busy: boolean
  run: (work: () => Promise<Outcome>, success: string) => Promise<boolean>
}) {
  const [note, setNote] = React.useState(reference.note)
  const [savedNote, setSavedNote] = React.useState(reference.note)
  const [inUse, setInUse] = React.useState(reference.inUse)
  const noteId = `thumbnail-note-${reference.id}`
  const switchId = `thumbnail-in-use-${reference.id}`

  return (
    <li
      aria-label={`Reference ${position}`}
      className="flex flex-col gap-2 rounded-md border border-[var(--color-border)] p-3"
    >
      <div className="grid aspect-video place-items-center overflow-hidden rounded-[8px] bg-[var(--color-background)]">
        {reference.url ? (
          <img
            src={reference.url}
            alt={`Reference thumbnail ${position}`}
            className="h-full w-full object-cover"
          />
        ) : (
          <span className="text-[12px] text-[var(--color-text-muted)]">
            No preview in mock storage
          </span>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Switch
          id={switchId}
          checked={inUse}
          disabled={busy}
          onCheckedChange={(next) => {
            const before = inUse
            setInUse(next)
            void run(
              async () => {
                const result = await saveThumbnailReference(slug, reference.id, { inUse: next })
                if (!result.ok) setInUse(before)
                return result
              },
              next ? 'Reference in use' : 'Reference set aside',
            )
          }}
        />
        <Label htmlFor={switchId}>In use</Label>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[160px] flex-1 space-y-1">
          <Label htmlFor={noteId}>Note</Label>
          <Input
            id={noteId}
            value={note}
            maxLength={200}
            placeholder="What to take from this one"
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
        <Button
          variant="outline"
          disabled={busy || note.trim() === savedNote.trim()}
          onClick={() =>
            void run(async () => {
              const result = await saveThumbnailReference(slug, reference.id, { note })
              if (result.ok) setSavedNote(note)
              return result
            }, 'Note saved')
          }
        >
          Save note
        </Button>
        <ConfirmButton
          variant="ghost"
          label="Remove"
          confirmLabel="Remove reference"
          consequence="The picture leaves this channel's references; thumbnails already made are not changed."
          disabled={busy}
          onConfirm={() =>
            run(() => removeThumbnailReference(slug, reference.id), 'Reference removed')
          }
        />
      </div>
    </li>
  )
}
