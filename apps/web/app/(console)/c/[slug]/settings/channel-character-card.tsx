'use client'

import {
  CAST_GUARDRAIL_MAX,
  CAST_IDENTITY_MAX,
  CHANNEL_CHARACTER_NAME_MAX,
  CHANNEL_CHARACTER_ROLE_MAX,
} from '@boom-busters/schemas'
import type { CastMode, CastPhoto, ChannelCharacter, SlotCandidate } from '@boom-busters/schemas'
import * as React from 'react'
import { candidateThumb } from '@/components/candidate-media'
import { ConfirmButton } from '@/components/confirm-button'
import { Button } from '@/components/ui/button'
import { Input, Label } from '@/components/ui/input'
import { useToast } from '@/components/ui/toast'
import {
  chooseCharacterCandidateAction,
  drawCharacterCandidatesAction,
  drawThreeQuarterAction,
  removeChannelCharacterAction,
  saveChannelCharacterAction,
} from './channel-character-actions'
import { textareaClass, mutedClass } from './bible-fields'

type PhotoUrls = Record<string, string | null>

interface Form {
  name: string
  role: string
  identityString: string
  guardrail: string
}

const EMPTY_FORM: Form = { name: '', role: '', identityString: '', guardrail: '' }

function formOf(character: ChannelCharacter | null): Form {
  return character
    ? {
        name: character.name,
        role: character.role,
        identityString: character.identityString,
        guardrail: character.guardrail,
      }
    : EMPTY_FORM
}

function photoOfView(character: ChannelCharacter, view: CastPhoto['view']): CastPhoto | undefined {
  return character.photos.find((photo) => photo.view === view)
}

/**
 * The channel's one recurring painted character: written here, drawn once,
 * copied into each new film's cast. The owner describes the character, draws
 * three front candidates, keeps one, then draws a three-quarter view from it.
 * Every action is a labelled button; Remove asks first.
 */
export function ChannelCharacterCard({
  channelId,
  character: initial,
  photoUrls: initialUrls,
  disabled,
  castMode,
}: {
  channelId: string
  /** The channel's Cast setting as shown now; the character is only used for Invented characters. */
  castMode: CastMode
  character: ChannelCharacter | null
  /** A link to look at each photo, by content hash; null when storage cannot serve one. */
  photoUrls: PhotoUrls
  /** The channel is archived, or another change is in flight. */
  disabled: boolean
}) {
  const { toast } = useToast()
  const idPrefix = React.useId()
  const [character, setCharacter] = React.useState(initial)
  const [urls, setUrls] = React.useState<PhotoUrls>(initialUrls)
  const [form, setForm] = React.useState<Form>(() => formOf(initial))
  const [editing, setEditing] = React.useState(false)
  const [candidates, setCandidates] = React.useState<SlotCandidate[]>([])
  const [busy, setBusy] = React.useState<string | null>(null)

  // The server's character wins whenever the page refreshes.
  React.useEffect(() => {
    setCharacter(initial)
    setUrls(initialUrls)
  }, [initial, initialUrls])

  const locked = disabled || busy !== null

  /** Runs an action: shows its refusal as a toast, otherwise hands back what it returned. */
  const run = async <T extends { ok: boolean; error?: string }>(
    label: string,
    failure: string,
    action: () => Promise<T>,
  ): Promise<(T & { ok: true }) | null> => {
    setBusy(label)
    try {
      const result = await action()
      if (!result.ok) {
        toast({ title: failure, description: result.error, variant: 'error' })
        return null
      }
      return result as T & { ok: true }
    } finally {
      setBusy(null)
    }
  }

  const take = (next: { character: ChannelCharacter; photoUrls: PhotoUrls }) => {
    setCharacter(next.character)
    setUrls(next.photoUrls)
  }

  const save = async () => {
    const result = await run('save', 'Could not save the character', () =>
      saveChannelCharacterAction(channelId, form),
    )
    if (!result) return
    take(result)
    setEditing(false)
  }

  const draw = async () => {
    if (!character) return
    const result = await run('draw', 'Could not draw the character', () =>
      drawCharacterCandidatesAction(channelId, character.id),
    )
    if (result) setCandidates(result.candidates)
  }

  const choose = async (candidate: SlotCandidate) => {
    if (!character) return
    const result = await run('choose', 'Could not keep that picture', () =>
      chooseCharacterCandidateAction(channelId, character.id, {
        r2Key: candidate.r2Key ?? null,
        sourceUrl: candidate.sourceUrl,
        width: candidate.width ?? 0,
        height: candidate.height ?? 0,
      }),
    )
    if (!result) return
    take(result)
    setCandidates([])
  }

  const drawThreeQuarter = async () => {
    if (!character) return
    const result = await run('three-quarter', 'Could not draw the three-quarter view', () =>
      drawThreeQuarterAction(channelId, character.id),
    )
    if (result) take(result)
  }

  const remove = async () => {
    if (!character) return
    const result = await run('remove', 'Could not remove the character', () =>
      removeChannelCharacterAction(channelId, character.id),
    )
    if (!result) return
    setCharacter(null)
    setUrls({})
    setCandidates([])
    setForm(EMPTY_FORM)
    setEditing(false)
  }

  const front = character ? photoOfView(character, 'front') : undefined
  const threeQuarter = character ? photoOfView(character, 'three-quarter') : undefined

  const field = (key: keyof Form) => ({
    id: `${idPrefix}-${key}`,
    value: form[key],
    disabled: locked,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setForm((current) => ({ ...current, [key]: event.target.value })),
  })

  // A real-cast channel never copies the character into a film, so the card offers nothing to draw.
  if (castMode === 'real') {
    return (
      <section
        aria-labelledby={`${idPrefix}-title`}
        className="flex flex-col gap-1 rounded-[8px] border border-[var(--color-border)] p-4"
      >
        <h3 id={`${idPrefix}-title`} className="text-[15px] font-medium">
          Recurring character
        </h3>
        <p className="text-[13px] text-[var(--color-text-secondary)]">
          Used only when Cast is Invented characters.
        </p>
      </section>
    )
  }

  return (
    <section
      aria-labelledby={`${idPrefix}-title`}
      className="flex flex-col gap-3 rounded-[8px] border border-[var(--color-border)] p-4"
    >
      <div className="flex flex-col gap-1">
        <h3 id={`${idPrefix}-title`} className="text-[15px] font-medium">
          Recurring character
        </h3>
        <p className="text-[13px] text-[var(--color-text-secondary)]">
          Shown wherever the narration means you. Drawn once for the channel; every new film gets a
          copy.
        </p>
      </div>

      {character && !editing ? (
        <div className="flex flex-col gap-1">
          <p className="text-[14px] font-medium">{character.name}</p>
          <p className="text-[13px] text-[var(--color-text-secondary)]">{character.role}</p>
          {character.identityString ? (
            <p className="text-[13px] whitespace-pre-wrap">{character.identityString}</p>
          ) : (
            <p className={mutedClass}>No description yet. Edit the character to write one.</p>
          )}
        </div>
      ) : null}

      {editing || !character ? (
        editing ? (
          <fieldset className="flex flex-col gap-3">
            <legend className="sr-only">Character details</legend>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${idPrefix}-name`}>Name</Label>
              <Input {...field('name')} maxLength={CHANNEL_CHARACTER_NAME_MAX} className="w-64" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${idPrefix}-role`}>Role</Label>
              <Input {...field('role')} maxLength={CHANNEL_CHARACTER_ROLE_MAX} className="w-80" />
              <p className={mutedClass}>For example: You, the viewer.</p>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${idPrefix}-identityString`}>Look</Label>
              <textarea
                {...field('identityString')}
                maxLength={CAST_IDENTITY_MAX}
                className={textareaClass}
              />
              <p className={mutedClass}>
                What the drawing should show: age, hair, clothes. The same words steer every film.
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${idPrefix}-guardrail`}>Never show</Label>
              <textarea
                {...field('guardrail')}
                maxLength={CAST_GUARDRAIL_MAX}
                className={textareaClass}
              />
              <p className={mutedClass}>Optional. What the character must never look like.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                disabled={locked || form.name.trim() === '' || form.role.trim() === ''}
                busy={busy === 'save'}
                onClick={() => void save()}
              >
                Save character
              </Button>
              <Button
                variant="ghost"
                disabled={locked}
                onClick={() => {
                  setForm(formOf(character))
                  setEditing(false)
                }}
              >
                Cancel
              </Button>
            </div>
          </fieldset>
        ) : (
          <div className="flex flex-col items-start gap-2">
            <p className={mutedClass}>This channel has no recurring character yet.</p>
            <Button
              variant="primary"
              disabled={locked}
              onClick={() => {
                setForm(EMPTY_FORM)
                setEditing(true)
              }}
            >
              Add character
            </Button>
          </div>
        )
      ) : null}

      {character ? (
        <>
          <div className="flex flex-wrap items-start gap-4">
            <Picture
              name={character.name}
              photo={front}
              url={front ? urls[front.contentHash] : null}
              view="front"
            />
            <Picture
              name={character.name}
              photo={threeQuarter}
              url={threeQuarter ? urls[threeQuarter.contentHash] : null}
              view="three-quarter"
            />
          </div>

          {candidates.length > 0 ? (
            <div className="flex flex-col gap-2">
              <p className="text-[13px] text-[var(--color-text-secondary)]">
                Pick the face to keep. Drawing again offers three new ones.
              </p>
              <div className="flex flex-wrap gap-3">
                {candidates.map((candidate, index) => {
                  const thumb = candidateThumb(candidate)
                  return (
                    <div key={`${candidate.id}-${index}`} className="flex flex-col gap-2">
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={`Candidate ${index + 1} for ${character.name}`}
                          className="h-40 w-32 rounded-md object-cover"
                          width={128}
                          height={160}
                        />
                      ) : (
                        <div className="grid h-40 w-32 place-items-center rounded-md bg-[var(--color-surface-2)] text-[12px]">
                          Candidate {index + 1}
                        </div>
                      )}
                      <Button
                        variant="primary"
                        disabled={locked}
                        busy={busy === 'choose'}
                        aria-label={`Use candidate ${index + 1}`}
                        onClick={() => void choose(candidate)}
                      >
                        Use this one
                      </Button>
                    </div>
                  )
                })}
              </div>
            </div>
          ) : null}

          {!editing ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" disabled={locked} onClick={() => setEditing(true)}>
                Edit
              </Button>
              <Button
                variant="outline"
                disabled={locked}
                busy={busy === 'draw'}
                onClick={() => void draw()}
              >
                Draw candidates
              </Button>
              <Button
                variant="outline"
                disabled={locked || !front}
                busy={busy === 'three-quarter'}
                onClick={() => void drawThreeQuarter()}
              >
                Draw the three-quarter view
              </Button>
              <ConfirmButton
                label="Remove"
                confirmLabel="Remove character"
                consequence="The character is taken off the channel. Films that already copied it keep their own copy."
                disabled={locked}
                onConfirm={remove}
              />
            </div>
          ) : null}
          {!front && !editing ? (
            <p className={mutedClass}>
              Draw candidates and keep one first. The three-quarter view is drawn from it.
            </p>
          ) : null}
        </>
      ) : null}
    </section>
  )
}

function Picture({
  name,
  photo,
  url,
  view,
}: {
  name: string
  photo: CastPhoto | undefined
  url: string | null | undefined
  view: 'front' | 'three-quarter'
}) {
  const label = view === 'front' ? 'Front view' : 'Three-quarter view'
  return (
    <div className="flex flex-col gap-1">
      {photo && url ? (
        <img
          src={url}
          alt={`${name}, ${label.toLowerCase()}`}
          className="h-40 w-32 rounded-md object-cover"
          width={128}
          height={160}
        />
      ) : (
        <div className="grid h-40 w-32 place-items-center rounded-md bg-[var(--color-surface-2)] px-2 text-center text-[12px] text-[var(--color-text-muted)]">
          {photo ? 'Saved; no preview here' : 'Not drawn yet'}
        </div>
      )}
      <span className={mutedClass}>{label}</span>
    </div>
  )
}
