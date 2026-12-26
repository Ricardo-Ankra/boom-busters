'use client'

import * as React from 'react'
import {
  CLIP_SOUND_MAX_MS,
  CLIP_SOUND_MIN_MS,
  RIGHTS_BASES,
  RIGHTS_LABELS,
  rightsGaps,
} from '@boom-busters/schemas'
import type { RightsBasis, SlotCandidate } from '@boom-busters/schemas'
import { Button } from '@/components/ui/button'
import { Input, Label, NumberInput, Select } from '@/components/ui/input'
import { saveUploadDetailsAction } from './visuals-actions'
import type { ActionResult } from './visuals-actions'

/**
 * Whose footage an upload is, and whether it is heard (decision 582).
 *
 * The board waits for the first answer before it can be approved: a film that
 * shows news, television or another channel's work needs the source, the owner
 * and the reason on record before it is published, not when a claim arrives.
 * The second is what lets a person be heard: the narrator stops, the clip
 * plays with its own sound, and the narrator carries on.
 */

/** Where a pasted picture came from; an upload off the disk has no address. */
function knownLink(candidate: SlotCandidate): string {
  return /^https?:\/\//.test(candidate.sourceUrl) ? candidate.sourceUrl : ''
}

const seconds = (ms: number) => String(Math.round(ms / 100) / 10)

interface UploadDetailsProps {
  slotId: string
  projectId: string
  candidate: SlotCandidate
  /** The slot's lock: any action on this card holds the form too. */
  busy: boolean
  pressed?: string | null
  act: (
    slotId: string,
    run: () => Promise<ActionResult>,
    success: string,
    press?: string,
  ) => Promise<ActionResult>
}

/** A reused clip is heard once, where it was first shown. */
const canBeHeard = (candidate: SlotCandidate) =>
  candidate.kind === 'video' && candidate.reusedFrom === undefined

export function UploadDetails(props: UploadDetailsProps) {
  const { candidate, busy } = props
  const complete = rightsGaps(candidate.rights).length === 0
  const [editing, setEditing] = React.useState(false)

  // The form is mounted afresh each time, so it always opens on what is stored:
  // the answer may have come from another card that shows the same file.
  if (!complete || editing) {
    return <DetailsForm {...props} complete={complete} onDone={() => setEditing(false)} />
  }
  return (
    <div
      className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--color-text-secondary)]"
      role="group"
      aria-label="Footage details"
    >
      <span>
        {RIGHTS_LABELS[candidate.rights!.basis]}
        {candidate.rights!.owner ? ` · ${candidate.rights!.owner}` : ''}
        {candidate.sound
          ? ` · heard for ${seconds(candidate.sound.durationMs)} s from ${seconds(candidate.sound.fromMs)} s`
          : ''}
      </span>
      <Button variant="ghost" disabled={busy} onClick={() => setEditing(true)}>
        {canBeHeard(candidate) ? 'Edit source and sound' : 'Edit source'}
      </Button>
    </div>
  )
}

function DetailsForm({
  slotId,
  projectId,
  candidate,
  busy,
  pressed = null,
  act,
  complete,
  onDone,
}: UploadDetailsProps & { complete: boolean; onDone: () => void }) {
  const id = React.useId()
  const [basis, setBasis] = React.useState<RightsBasis | ''>(candidate.rights?.basis ?? '')
  const [link, setLink] = React.useState(candidate.rights?.sourceUrl ?? knownLink(candidate))
  const [owner, setOwner] = React.useState(candidate.rights?.owner ?? '')
  const [reason, setReason] = React.useState(candidate.rights?.reason ?? '')
  const [heard, setHeard] = React.useState(candidate.sound !== undefined)
  const [from, setFrom] = React.useState(seconds(candidate.sound?.fromMs ?? 0))
  const [length, setLength] = React.useState(
    seconds(candidate.sound?.durationMs ?? Math.min(8_000, candidate.durationMs ?? 8_000)),
  )
  const [subtitle, setSubtitle] = React.useState(candidate.sound?.subtitle ?? '')

  const soundOffered = canBeHeard(candidate)
  // What the chosen answer asks for; a field it hides is not sent either.
  const asksSource = basis !== '' && basis !== 'own'
  const asksReason = basis === 'commentary'

  const save = () => {
    const trimmed = (value: string) => (value.trim() === '' ? undefined : value.trim())
    void act(
      slotId,
      () =>
        saveUploadDetailsAction(projectId, slotId, candidate.id, {
          rights: {
            basis,
            sourceUrl: asksSource ? trimmed(link) : undefined,
            owner: asksSource ? trimmed(owner) : undefined,
            reason: asksReason ? trimmed(reason) : undefined,
          },
          sound:
            soundOffered && heard
              ? {
                  fromMs: Math.round(Number(from) * 1000),
                  durationMs: Math.round(Number(length) * 1000),
                  subtitle: trimmed(subtitle),
                }
              : null,
        }),
      'Footage details saved',
      'upload-details',
    ).then((result) => {
      if (result.ok) onDone()
    })
  }

  return (
    <form
      className={`flex flex-col gap-2 rounded-[8px] border p-3 ${
        complete ? 'border-[var(--color-border)]' : 'border-[var(--color-warning)]'
      }`}
      aria-label="Footage details"
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-basis`}>Whose footage is this?</Label>
        <Select
          id={`${id}-basis`}
          value={basis}
          onChange={(event) => setBasis(event.target.value as RightsBasis | '')}
        >
          <option value="" disabled>
            Choose one
          </option>
          {RIGHTS_BASES.map((entry) => (
            <option key={entry} value={entry}>
              {RIGHTS_LABELS[entry]}
            </option>
          ))}
        </Select>
      </div>
      {asksSource ? (
        <>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-link`}>Link to the original</Label>
            <Input
              id={`${id}-link`}
              type="url"
              value={link}
              placeholder="https://"
              onChange={(event) => setLink(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-owner`}>
              {basis === 'licensed'
                ? 'Who made it (optional)'
                : 'Who made it, as the film credits them'}
            </Label>
            <Input
              id={`${id}-owner`}
              value={owner}
              maxLength={80}
              placeholder="France 24"
              onChange={(event) => setOwner(event.target.value)}
            />
          </div>
        </>
      ) : null}
      {asksReason ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-reason`}>What does the narration say about it?</Label>
          <Input
            id={`${id}-reason`}
            value={reason}
            maxLength={300}
            placeholder="It answers the claim they make about open models"
            onChange={(event) => setReason(event.target.value)}
          />
          <p className="text-[12px] text-[var(--color-text-muted)]">
            Footage the narration discusses is far easier to defend than footage used as decoration.
            A claim is still possible. Go to the original, and avoid a stretch with music in it.
          </p>
        </div>
      ) : null}
      {soundOffered ? (
        <>
          <div>
            <Button
              type="button"
              variant={heard ? 'selected' : 'outline'}
              aria-pressed={heard}
              onClick={() => setHeard(!heard)}
            >
              Play with its own sound
            </Button>
          </div>
          {heard ? (
            <>
              <div className="flex flex-wrap gap-3">
                <div className="flex w-[130px] flex-col gap-1">
                  <Label htmlFor={`${id}-from`}>Start at (seconds)</Label>
                  <NumberInput
                    id={`${id}-from`}
                    min={0}
                    step={0.1}
                    value={from}
                    onChange={(event) => setFrom(event.target.value)}
                  />
                </div>
                <div className="flex w-[130px] flex-col gap-1">
                  <Label htmlFor={`${id}-length`}>Length (seconds)</Label>
                  <NumberInput
                    id={`${id}-length`}
                    min={CLIP_SOUND_MIN_MS / 1000}
                    max={CLIP_SOUND_MAX_MS / 1000}
                    step={0.1}
                    value={length}
                    onChange={(event) => setLength(event.target.value)}
                  />
                </div>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor={`${id}-subtitle`}>Subtitle (optional)</Label>
                <Input
                  id={`${id}-subtitle`}
                  value={subtitle}
                  maxLength={200}
                  placeholder="For another language, or sound that is hard to hear"
                  onChange={(event) => setSubtitle(event.target.value)}
                />
              </div>
              <p className="text-[12px] text-[var(--color-text-muted)]">
                The narrator finishes this shot&rsquo;s words, stops while the clip plays, then
                carries on. The film runs that much longer.
              </p>
            </>
          ) : null}
        </>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant="primary"
          busy={pressed === 'upload-details'}
          disabled={busy || basis === ''}
        >
          Save footage details
        </Button>
        {complete ? (
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  )
}
