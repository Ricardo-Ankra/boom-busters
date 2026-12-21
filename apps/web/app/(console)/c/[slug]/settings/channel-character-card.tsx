'use client'

import {
  CAST_GUARDRAIL_MAX,
  CAST_IDENTITY_MAX,
  CHANNEL_CHARACTER_NAME_MAX,
} from '@boom-busters/schemas'
import type {
  CastMode,
  CastPhoto,
  ChannelCharacter,
  ImageLook,
  SlotCandidate,
} from '@boom-busters/schemas'
import * as React from 'react'
import { candidateThumb } from '@/components/candidate-media'
import { ConfirmButton } from '@/components/confirm-button'
import { Button } from '@/components/ui/button'
import { Input, Label } from '@/components/ui/input'
import { useToast } from '@/components/ui/toast'
import { fingerprint } from '@/lib/client-hash'
import { readImageSize, toUploadableImage } from '@/lib/client-image'
import { isOutOfStyle, ownPicturesOf } from '@/lib/portrait-style'
import {
  chooseCharacterCandidateAction,
  createCharacterReferenceUploadAction,
  describeCharacterAction,
  drawCharacterCandidatesAction,
  drawThreeQuarterAction,
  finaliseCharacterReferenceAction,
  removeChannelCharacterAction,
  removeCharacterReferenceAction,
  removeThreeQuarterAction,
  saveChannelCharacterAction,
  useReferenceAsFrontAction,
} from './channel-character-actions'
import { textareaClass, mutedClass } from './bible-fields'

type PhotoUrls = Record<string, string | null>

/** The role is not asked for (decision 533): the server writes it. */
interface Form {
  name: string
  identityString: string
  guardrail: string
}

const EMPTY_FORM: Form = { name: '', identityString: '', guardrail: '' }

function formOf(character: ChannelCharacter | null): Form {
  return character
    ? {
        name: character.name,
        identityString: character.identityString,
        guardrail: character.guardrail,
      }
    : EMPTY_FORM
}

type Saved = { ok: true; character: ChannelCharacter; photoUrls: PhotoUrls; warning?: string }

/**
 * Browser to R2 for the owner's picture: convert an AVIF, fingerprint, ask
 * for an address, PUT, read the size, finalise. The finalise writes the look.
 */
async function uploadReference(
  channelId: string,
  characterId: string,
  picked: File,
): Promise<Saved | { ok: false; error: string }> {
  const ready = await toUploadableImage(picked)
  if (!ready.ok) return ready
  const file = ready.file
  const contentHash = await fingerprint(file)
  const created = await createCharacterReferenceUploadAction(channelId, characterId, {
    mimeType: file.type,
    fileSize: file.size,
    contentHash,
  })
  if (!created.ok) return created
  const put = await fetch(created.url, {
    method: 'PUT',
    body: file,
    headers: { 'Content-Type': file.type },
  })
  if (!put.ok) return { ok: false, error: `Storage refused the upload (${put.status}). Try again.` }
  const size = await readImageSize(file)
  return finaliseCharacterReferenceAction(channelId, characterId, {
    mimeType: file.type,
    contentHash,
    width: size.width,
    height: size.height,
  })
}

function photoOfView(character: ChannelCharacter, view: CastPhoto['view']): CastPhoto | undefined {
  return character.photos.find((photo) => photo.view === view)
}

/**
 * The channel's one recurring painted character: written here, drawn once,
 * copied into each new film's cast. The owner uploads a picture of the
 * character, which writes the look (decision 533), or describes it in words;
 * draws three front candidates from the picture or the words, keeps one (or
 * keeps the picture itself), then draws a three-quarter view from it.
 * Every action is a labelled button; Remove asks first.
 */
export function ChannelCharacterCard({
  channelId,
  character: initial,
  photoUrls: initialUrls,
  disabled,
  castMode,
  styleLook,
}: {
  channelId: string
  /** The channel's Cast setting as shown now; the character is only used for Invented characters. */
  castMode: CastMode
  character: ChannelCharacter | null
  /** A link to look at each photo, by content hash; null when storage cannot serve one. */
  photoUrls: PhotoUrls
  /** The channel is archived, or another change is in flight. */
  disabled: boolean
  /** The channel's image look now, to flag portraits drawn under an older style. */
  styleLook?: ImageLook
}) {
  const { toast } = useToast()
  const idPrefix = React.useId()
  const [character, setCharacter] = React.useState(initial)
  const [urls, setUrls] = React.useState<PhotoUrls>(initialUrls)
  const [form, setForm] = React.useState<Form>(() => formOf(initial))
  const [editing, setEditing] = React.useState(false)
  const [candidates, setCandidates] = React.useState<SlotCandidate[]>([])
  const [busy, setBusy] = React.useState<string | null>(null)
  // A picture chosen in the form, uploaded once Save character has made the character.
  const [picked, setPicked] = React.useState<File | null>(null)
  const [pickedUrl, setPickedUrl] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!picked || typeof URL.createObjectURL !== 'function') {
      setPickedUrl(null)
      return
    }
    const url = URL.createObjectURL(picked)
    setPickedUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [picked])

  // The server's character wins whenever the page refreshes.
  React.useEffect(() => {
    setCharacter(initial)
    setUrls(initialUrls)
  }, [initial, initialUrls])

  const locked = disabled || busy !== null

  /**
   * Runs an action: shows its refusal as a toast, otherwise hands back what it
   * returned. A throw (the network, or storage refusing the browser's PUT) is a
   * refusal too, so a click is never silently ignored.
   */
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
    } catch {
      toast({
        title: failure,
        description: 'The request never reached the server. Try again.',
        variant: 'error',
      })
      return null
    } finally {
      setBusy(null)
    }
  }

  const take = (next: { character: ChannelCharacter; photoUrls: PhotoUrls; warning?: string }) => {
    setCharacter(next.character)
    setUrls(next.photoUrls)
    setForm(formOf(next.character))
    if (next.warning) {
      toast({ title: 'The picture is saved', description: next.warning, variant: 'error' })
    }
  }

  const fileRef = React.useRef<HTMLInputElement | null>(null)
  const formFileRef = React.useRef<HTMLInputElement | null>(null)

  const uploadFor = async (characterId: string, file: File) => {
    const result = await run('upload', 'Could not upload the picture', () =>
      uploadReference(channelId, characterId, file),
    )
    if (!result) return
    take(result)
    // Faces drawn from the old picture are not this character any more.
    setCandidates([])
  }

  const upload = async (file: File) => {
    if (!character) return
    await uploadFor(character.id, file)
  }

  const describeAgain = async () => {
    if (!character) return
    const result = await run('describe', 'Could not write the look', () =>
      describeCharacterAction(channelId, character.id),
    )
    if (result) take(result)
  }

  const useAsIs = async () => {
    if (!character) return
    const result = await run('use-as-is', 'Could not keep the picture', () =>
      useReferenceAsFrontAction(channelId, character.id),
    )
    if (!result) return
    take(result)
    setCandidates([])
  }

  const removePicture = async () => {
    if (!character) return
    const result = await run('remove-picture', 'Could not remove the picture', () =>
      removeCharacterReferenceAction(channelId, character.id),
    )
    if (!result) return
    take(result)
    setCandidates([])
  }

  const save = async () => {
    const result = await run('save', 'Could not save the character', () =>
      saveChannelCharacterAction(channelId, form),
    )
    if (!result) return
    take(result)
    setEditing(false)
    // The picture needs the character to exist, so it goes up after the save.
    const chosen = picked
    setPicked(null)
    if (chosen) await uploadFor(result.character.id, chosen)
  }

  const closeForm = () => {
    setForm(formOf(character))
    setPicked(null)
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

  const removeThreeQuarter = async () => {
    if (!character) return
    const result = await run(
      'remove-three-quarter',
      'Could not remove the three-quarter view',
      () => removeThreeQuarterAction(channelId, character.id),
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
  const reference = character?.reference ?? null
  // Judged against the channel's current look; the owner's own pictures are never flagged.
  const ownPictures = character
    ? ownPicturesOf({ channelCharacterId: character.id }, character)
    : null
  const older = (photo: CastPhoto | undefined): boolean =>
    Boolean(styleLook && photo && ownPictures && isOutOfStyle(photo, styleLook, ownPictures))
  const canDraw = reference !== null || (character?.identityString.trim() ?? '') !== ''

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
          {character.identityString ? (
            <p className="text-[13px] whitespace-pre-wrap">Look: {character.identityString}</p>
          ) : (
            <p className={mutedClass}>
              No look yet. Upload a picture to have it written, or edit the character to write it.
            </p>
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
              <p className={mutedClass}>The planner uses it to mark which shots show them.</p>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${idPrefix}-picture`}>Picture</Label>
              <input
                ref={formFileRef}
                id={`${idPrefix}-picture`}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/avif,.avif"
                className="sr-only"
                tabIndex={-1}
                disabled={locked}
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ''
                  if (file) setPicked(file)
                }}
              />
              <div className="flex flex-wrap items-center gap-3">
                {pickedUrl ? (
                  <img
                    src={pickedUrl}
                    alt="The picture you chose"
                    className="h-20 w-16 rounded-md object-cover"
                    width={64}
                    height={80}
                  />
                ) : null}
                <Button
                  variant="outline"
                  disabled={locked}
                  onClick={() => formFileRef.current?.click()}
                >
                  {picked
                    ? 'Choose another picture'
                    : character?.reference
                      ? 'Replace picture'
                      : 'Upload picture'}
                </Button>
                {picked ? (
                  <>
                    <span className="text-[13px]">{picked.name}</span>
                    <Button variant="ghost" disabled={locked} onClick={() => setPicked(null)}>
                      Clear picture
                    </Button>
                  </>
                ) : null}
              </div>
              <p className={mutedClass}>
                A picture of the character, photo or drawing. It goes up when you save, and the look
                is written from it.
              </p>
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
                {picked
                  ? ' Leave it empty: the picture writes it, over anything typed here.'
                  : ' Uploading a picture writes it for you.'}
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
                disabled={locked || form.name.trim() === ''}
                busy={busy === 'save'}
                onClick={() => void save()}
              >
                Save character
              </Button>
              <Button variant="ghost" disabled={locked} onClick={closeForm}>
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
                setPicked(null)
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
              photo={reference ?? undefined}
              url={reference ? urls[reference.contentHash] : null}
              view="reference"
            />
            <Picture
              name={character.name}
              photo={front}
              url={front ? urls[front.contentHash] : null}
              view="front"
              outOfStyle={older(front)}
            />
            <Picture
              name={character.name}
              photo={threeQuarter}
              url={threeQuarter ? urls[threeQuarter.contentHash] : null}
              view="three-quarter"
              outOfStyle={older(threeQuarter)}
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
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/avif,.avif"
                className="sr-only"
                tabIndex={-1}
                aria-label={`Picture of ${character.name}`}
                disabled={locked}
                onChange={(event) => {
                  const picked = event.target.files?.[0]
                  event.target.value = ''
                  if (picked) void upload(picked)
                }}
              />
              <Button
                variant="outline"
                disabled={locked}
                busy={busy === 'upload'}
                onClick={() => fileRef.current?.click()}
              >
                {reference ? 'Replace picture' : 'Upload picture'}
              </Button>
              {reference ? (
                <>
                  <Button
                    variant="outline"
                    disabled={locked}
                    busy={busy === 'describe'}
                    onClick={() => void describeAgain()}
                  >
                    Describe again
                  </Button>
                  <Button
                    variant="outline"
                    disabled={locked}
                    busy={busy === 'use-as-is'}
                    onClick={() => void useAsIs()}
                  >
                    Use my picture as is
                  </Button>
                  <Button
                    variant="outline"
                    disabled={locked}
                    busy={busy === 'remove-picture'}
                    onClick={() => void removePicture()}
                  >
                    Remove picture
                  </Button>
                </>
              ) : null}
              <Button
                variant="outline"
                disabled={locked || !canDraw}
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
                {threeQuarter ? 'Redraw the three-quarter view' : 'Draw the three-quarter view'}
              </Button>
              {threeQuarter ? (
                <Button
                  variant="outline"
                  disabled={locked}
                  busy={busy === 'remove-three-quarter'}
                  onClick={() => void removeThreeQuarter()}
                >
                  Remove the three-quarter view
                </Button>
              ) : null}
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
              {reference
                ? 'Draw candidates from your picture and keep one, or use your picture as is. The three-quarter view is drawn from the front.'
                : 'Upload a picture of the character, or draw candidates from the look, and keep one. The three-quarter view is drawn from it.'}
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
  outOfStyle = false,
}: {
  name: string
  photo: CastPhoto | undefined
  url: string | null | undefined
  view: 'reference' | 'front' | 'three-quarter'
  outOfStyle?: boolean
}) {
  const label =
    view === 'reference' ? 'Your picture' : view === 'front' ? 'Front view' : 'Three-quarter view'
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
          {photo
            ? 'Saved; no preview here'
            : view === 'reference'
              ? 'No picture yet'
              : 'Not drawn yet'}
        </div>
      )}
      <span className={mutedClass}>{label}</span>
      {outOfStyle ? (
        <span className="w-fit rounded-[4px] bg-[var(--color-surface-2)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--color-warning)]">
          Drawn in an older style
        </span>
      ) : null}
    </div>
  )
}
