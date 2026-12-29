'use client'

import * as React from 'react'
import { useRouter } from 'next/navigation'
import { CAST_PHOTO_VIEWS, MAX_CAST_PHOTOS, noticesFor, soloPerson } from '@boom-busters/schemas'
import type {
  CastMember,
  CastMode,
  CastPhotoView,
  Notice,
  SlotCandidate,
} from '@boom-busters/schemas'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input, Label, Select } from '@/components/ui/input'
import { useToast } from '@/components/ui/toast'
import { ConfirmButton } from '@/components/confirm-button'
import { Notices } from '@/components/notices'
import { candidateThumb } from '@/components/candidate-media'
import { readImageSize, toUploadableImage } from '@/lib/client-image'
import {
  addCastMemberAction,
  addCastPhotoFromUrlAction,
  addCharacterAction,
  chooseCastPortraitAction,
  createCastPhotoUploadAction,
  describeCastMemberAction,
  finaliseCastPhotoAction,
  generateCastPortraitAction,
  keepRedrawnPortraitAction,
  paintCastMemberAction,
  redrawPortraitsAction,
  removeCastMemberAction,
  removeCastPhotoAction,
  restoreCastFromBookAction,
  updateCastMemberAction,
  type ActionResult,
} from './cast-actions'

/**
 * The Cast card (decision 253): the real people this film shows and the
 * producer's reference photographs of them. Lives on the project page from
 * the script stage onward, in every phase, because the faces are needed long
 * after the Direction card has left the screen.
 *
 * The people arrive by themselves: each draft of the Director's Book adds
 * every named principal with a role, identity string and guardrail
 * (decision 253 (j)). The card opens itself while anyone is still without a
 * photo, because the photo is the one thing only the producer can supply.
 *
 * Photos go browser → R2 on a presigned PUT, the board's "Upload own" shape:
 * hash the file, ask for a URL, PUT, read the dimensions, finalise. A photo
 * can also arrive by its web address, which the server fetches and stores by
 * the same route (decision 253 (k)). The server writes the identity string
 * from the first photo; the text areas hold raw text and save on the button,
 * never on a keystroke.
 *
 * A removal sticks when the book is drafted again; "Restore from the book"
 * (decision 291) is the producer's own way back for the people it still names.
 */

const DESCRIBE_ESTIMATE = '≈$0.02'
const VIEW_LABELS: Record<CastPhotoView, string> = {
  front: 'Front',
  'three-quarter': 'Three-quarter',
  profile: 'Profile',
  full: 'Full length',
  other: 'Other',
}

export interface CastCardProps {
  projectId: string
  members: readonly CastMember[]
  /** Presigned GET per photo content hash; absent in mock storage. */
  photoUrls: Readonly<Record<string, string>>
  /** People removed whom the Director's Book still names (decision 291). */
  restorable?: readonly string[]
  /**
   * The project's open notices (decision 293); each member's row shows its
   * own, such as an identity the describe call trimmed to fit.
   */
  notices?: readonly Notice[]
  /** The channel's cast mode: invented characters have generated portraits, not likenesses. */
  castMode?: CastMode
  /** Content hashes of generated portraits drawn under an older style than the film's now. */
  outOfStyleHashes?: readonly string[]
  /** What one portrait costs on the portrait route, for the redraw button's estimate. */
  redrawPortraitPriceUsd?: number
  /** What a first portrait costs, for a real person who has none (decision 589). */
  paintPortraitPriceUsd?: number
}

/** A redraw waiting to be kept or discarded. */
type Redraw = { memberId: string; view: 'front' | 'three-quarter'; candidate: SlotCandidate }

export function CastCard({
  projectId,
  members,
  photoUrls,
  restorable = [],
  notices = [],
  castMode = 'real',
  outOfStyleHashes = [],
  redrawPortraitPriceUsd = 0,
  paintPortraitPriceUsd = 0,
}: CastCardProps) {
  const invented = castMode === 'invented'
  const router = useRouter()
  const { toast } = useToast()
  const [busy, setBusy] = React.useState<string | null>(null)
  const [redraws, setRedraws] = React.useState<Redraw[]>([])
  const flagged = invented ? outOfStyleHashes.length : 0
  // Open while anyone still needs a photo or has a notice to read: both sit
  // on the member's row, which only the open card shows.
  const [open, setOpen] = React.useState(
    invented ||
      members.length === 0 ||
      members.some((member) => member.photos.length === 0) ||
      members.some((member) => noticesFor(notices, 'cast', member.id).length > 0),
  )
  // In an invented film a real person is drawn only once the owner has them
  // painted (decision 589), so only the characters count towards what needs a face.
  const counted = invented ? members.filter((member) => member.kind === 'invented') : members
  const unphotographed = counted.filter((member) => member.photos.length === 0).length

  const act = React.useCallback(
    async (key: string, run: () => Promise<ActionResult>, success: string) => {
      setBusy(key)
      try {
        const result = await run()
        if (result.ok) {
          // A warning is a part that failed while the rest worked (a character
          // added whose portrait could not be made); it is told, not hidden.
          toast(
            result.warning
              ? {
                  title: `${success}; the portrait could not be made: ${result.warning}`,
                  variant: 'error',
                }
              : { title: success },
          )
          router.refresh()
        } else {
          toast({ title: 'That did not work', description: result.error, variant: 'error' })
        }
      } catch {
        toast({
          title: 'That did not work',
          description: 'The request never reached the server. Try again.',
          variant: 'error',
        })
      } finally {
        setBusy(null)
      }
    },
    [router, toast],
  )

  return (
    <Card aria-label="Cast">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle>{invented ? 'Cast (invented for this film)' : 'Cast'}</CardTitle>
          <CardDescription>
            {invented
              ? 'The characters this film invents, and any real person you have had painted. Each gets a generated casting portrait that goes to the image model as a reference, so every still shows the same face. Generate again if a portrait is wrong, add another angle, or upload a photo of your own.'
              : null}
            {invented ? null : (
              <>
                The real people this film shows. Everyone the Director&apos;s Book names is added
                here with a description when it is drafted; add anyone it missed, remove anyone it
                should not show. Upload one photo of each person: it goes to the image model as a
                reference so generated stills show this person, and is never placed in the video.
              </>
            )}
          </CardDescription>
          {unphotographed > 0 ? (
            <p className="mt-2 text-[12px] text-[var(--color-warning)]" role="status">
              {invented
                ? unphotographed === 1
                  ? '1 character still needs a portrait.'
                  : `${unphotographed} characters still need a portrait.`
                : unphotographed === 1
                  ? '1 person still needs a photo.'
                  : `${unphotographed} people still need a photo.`}
            </p>
          ) : null}
          {restorable.length > 0 ? (
            <p className="mt-2 text-[12px] text-[var(--color-text-secondary)]">
              Removed, but still in the Director&apos;s Book: {restorable.join(', ')}.
            </p>
          ) : null}
          {/* Restore was read as the only way on (decision 550): say where a new cast comes from. */}
          {restorable.length > 0 ? (
            <p className="mt-1 text-[12px] text-[var(--color-text-secondary)]">
              Restore brings back the same people. For new ones, press Redraft with a new cast and
              sets on the Direction card.
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {flagged > 0 ? (
            <Button
              variant="outline"
              disabled={busy !== null}
              onClick={() =>
                void act(
                  'redraw',
                  async () => {
                    const result = await redrawPortraitsAction(projectId)
                    if (result.ok) setRedraws(result.redraws ?? [])
                    return result
                  },
                  'Redrawn portraits ready to review',
                )
              }
            >
              Redraw portraits in the current style · est. $
              {(flagged * redrawPortraitPriceUsd).toFixed(2)}
            </Button>
          ) : null}
          {restorable.length > 0 && !invented ? (
            <Button
              variant="outline"
              disabled={busy !== null}
              onClick={() =>
                void act(
                  'restore',
                  () => restoreCastFromBookAction(projectId),
                  `Restored ${restorable.length} from the book. ` +
                    `Press Re-plan shot list for the plan to use ${restorable.length === 1 ? 'it' : 'them'}.`,
                )
              }
            >
              Restore {restorable.length} from the book
            </Button>
          ) : null}
          {members.length > 0 ? (
            <Button variant="outline" onClick={() => setOpen((value) => !value)}>
              {open ? 'Hide cast' : 'Edit cast'}
            </Button>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        {!open ? (
          <ul aria-label="Cast members" className="flex flex-wrap gap-3">
            {members.map((member) => (
              <li key={member.id} className="flex items-center gap-2">
                <Avatar member={member} photoUrls={photoUrls} />
                <span className="text-[13px]">
                  {member.name}
                  {member.channelCharacterId ? <ChannelTag /> : null}
                  {invented && member.kind !== 'invented' && member.photos.length === 0 ? (
                    <span className="text-[var(--color-text-muted)]">
                      {' '}
                      · not shown in this film
                    </span>
                  ) : member.photos.length === 0 ? (
                    <span className="text-[var(--color-text-muted)]"> · no photo yet</span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <>
            {members.map((member) =>
              invented && member.kind !== 'invented' && member.photos.length === 0 ? (
                <UnusedRealRow
                  key={member.id}
                  member={member}
                  priceUsd={paintPortraitPriceUsd}
                  busy={busy}
                  act={act}
                />
              ) : invented ? (
                <InventedRow
                  key={member.id}
                  member={member}
                  notices={noticesFor(notices, 'cast', member.id)}
                  photoUrls={photoUrls}
                  busy={busy}
                  act={act}
                  outOfStyle={new Set(outOfStyleHashes)}
                  redraws={redraws.filter((redraw) => redraw.memberId === member.id)}
                  onKeep={(redraw) =>
                    act(
                      `${member.id}:keep`,
                      async () => {
                        const result = await keepRedrawnPortraitAction({
                          memberId: member.id,
                          view: redraw.view,
                          r2Key: redraw.candidate.r2Key ?? null,
                          sourceUrl: redraw.candidate.sourceUrl,
                          width: redraw.candidate.width ?? 0,
                          height: redraw.candidate.height ?? 0,
                        })
                        if (result.ok) setRedraws((all) => all.filter((entry) => entry !== redraw))
                        return result
                      },
                      `Portrait of ${member.name} saved`,
                    )
                  }
                  onDiscard={(redraw) =>
                    setRedraws((all) => all.filter((entry) => entry !== redraw))
                  }
                />
              ) : (
                <MemberRow
                  key={member.id}
                  member={member}
                  notices={noticesFor(notices, 'cast', member.id)}
                  photoUrls={photoUrls}
                  busy={busy}
                  act={act}
                />
              ),
            )}
            {invented ? (
              <>
                <AddCharacter projectId={projectId} busy={busy} act={act} />
                {restorable.length > 0 ? (
                  <Button
                    variant="outline"
                    disabled={busy !== null}
                    onClick={() =>
                      void act(
                        'restore',
                        () => restoreCastFromBookAction(projectId),
                        `Restored ${restorable.length} from the book. Press Re-plan shot list for the plan to use ${restorable.length === 1 ? 'it' : 'them'}.`,
                      )
                    }
                  >
                    Restore from the book
                  </Button>
                ) : null}
              </>
            ) : (
              <AddPerson projectId={projectId} busy={busy} act={act} />
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}

function Avatar({
  member,
  photoUrls,
}: {
  member: CastMember
  photoUrls: Readonly<Record<string, string>>
}) {
  const first = member.photos[0]
  const url = first ? photoUrls[first.contentHash] : undefined
  const initials = member.name
    .split(/\s+/)
    .map((part) => part[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase()
  return url ? (
    <img
      src={url}
      alt={member.name}
      className="h-10 w-10 rounded-full object-cover"
      width={40}
      height={40}
    />
  ) : (
    <span
      aria-hidden
      className="grid h-10 w-10 place-items-center rounded-full bg-[var(--color-surface-2)] text-[12px]"
    >
      {initials}
    </span>
  )
}

type Act = (key: string, run: () => Promise<ActionResult>, success: string) => Promise<void>

/**
 * Browser → R2 for one photo: convert, hash, ask for a URL, PUT, read the size, finalise.
 * Shared by the real card's rows and the invented card's Upload a photo.
 */
async function uploadPhoto(
  memberId: string,
  picked: File,
  view: CastPhotoView,
): Promise<ActionResult> {
  // An AVIF becomes a JPEG before anything else happens, so the hash, the
  // upload and the recorded photo all describe the file the models will
  // actually be given (decision 266).
  const ready = await toUploadableImage(picked)
  if (!ready.ok) return ready
  const file = ready.file

  const bytes = new Uint8Array(await file.arrayBuffer())
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const contentHash = Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')

  const created = await createCastPhotoUploadAction({
    memberId: memberId,
    mimeType: file.type,
    fileSize: file.size,
    contentHash,
  })
  if (!created.ok || !created.url) return created

  const put = await fetch(created.url, {
    method: 'PUT',
    body: file,
    headers: { 'Content-Type': file.type },
  })
  if (!put.ok) {
    return { ok: false, error: `Storage refused the upload (${put.status}). Try again.` }
  }

  const size = await readImageSize(file)
  return finaliseCastPhotoAction({
    memberId: memberId,
    mimeType: file.type,
    contentHash,
    width: size.width,
    height: size.height,
    view,
  })
}

function MemberRow({
  member,
  notices,
  photoUrls,
  busy,
  act,
}: {
  member: CastMember
  notices: readonly Notice[]
  photoUrls: Readonly<Record<string, string>>
  busy: string | null
  act: Act
}) {
  const [name, setName] = React.useState(member.name)
  const [role, setRole] = React.useState(member.role)
  const [identity, setIdentity] = React.useState(member.identityString)
  const [guardrail, setGuardrail] = React.useState(member.guardrail)
  const [view, setView] = React.useState<CastPhotoView>('front')
  const [photoUrl, setPhotoUrl] = React.useState('')
  const inputRef = React.useRef<HTMLInputElement | null>(null)
  const rowBusy = busy !== null && busy.startsWith(member.id)

  const upload = (picked: File): Promise<ActionResult> => uploadPhoto(member.id, picked, view)

  return (
    <section
      aria-label={member.name}
      className="space-y-3 rounded-md border border-[var(--color-border)] p-3"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={`cast-${member.id}-name`}>Name</Label>
          <Input
            id={`cast-${member.id}-name`}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`cast-${member.id}-role`}>Role</Label>
          <Input
            id={`cast-${member.id}-role`}
            value={role}
            onChange={(event) => setRole(event.target.value)}
          />
        </div>
      </div>

      <div className="space-y-2">
        <p className="text-[12px] text-[var(--color-text-muted)]">
          Reference photos
          {member.photos.length === 0 ? (
            <span className="text-[var(--color-warning)]">
              {' '}
              · none yet; stills of {member.name} are drawn from the description alone until one is
              uploaded
            </span>
          ) : null}
        </p>
        <ul aria-label={`${member.name} photos`} className="flex flex-wrap gap-3">
          {member.photos.map((photo) => {
            const url = photoUrls[photo.contentHash]
            return (
              <li key={photo.contentHash} className="w-28 space-y-1">
                {url ? (
                  <img
                    src={url}
                    alt={`${member.name}, ${VIEW_LABELS[photo.view].toLowerCase()} view`}
                    className="h-28 w-28 rounded-md object-cover"
                    width={112}
                    height={112}
                  />
                ) : (
                  <div className="grid h-28 w-28 place-items-center rounded-md bg-[var(--color-surface-2)] text-[12px]">
                    {VIEW_LABELS[photo.view]}
                  </div>
                )}
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] text-[var(--color-text-muted)]">
                    {VIEW_LABELS[photo.view]}
                  </span>
                  <Button
                    variant="ghost"
                    disabled={rowBusy}
                    aria-label={`Remove ${VIEW_LABELS[photo.view].toLowerCase()} photo of ${member.name}`}
                    onClick={() =>
                      act(
                        `${member.id}:photo`,
                        () =>
                          removeCastPhotoAction({
                            memberId: member.id,
                            contentHash: photo.contentHash,
                          }),
                        'Photo removed',
                      )
                    }
                  >
                    Remove
                  </Button>
                </div>
              </li>
            )
          })}
          {member.photos.length < MAX_CAST_PHOTOS ? (
            <li className="w-28 space-y-1">
              <Button
                variant="outline"
                className="h-28 w-28"
                disabled={rowBusy}
                onClick={() => inputRef.current?.click()}
              >
                Add photo
              </Button>
              <Select
                aria-label={`View of the next photo of ${member.name}`}
                value={view}
                onChange={(event) => setView(event.target.value as CastPhotoView)}
              >
                {CAST_PHOTO_VIEWS.map((option) => (
                  <option key={option} value={option}>
                    {VIEW_LABELS[option]}
                  </option>
                ))}
              </Select>
              <input
                ref={inputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/avif,.avif"
                className="hidden"
                aria-label={`Upload a photo of ${member.name}`}
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ''
                  if (!file) return
                  void act(`${member.id}:upload`, () => upload(file), 'Photo added')
                }}
              />
            </li>
          ) : null}
        </ul>
        {member.photos.length < MAX_CAST_PHOTOS ? (
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[240px] flex-1 space-y-1">
              <Label htmlFor={`cast-${member.id}-url`}>Or paste an image address</Label>
              <Input
                id={`cast-${member.id}-url`}
                value={photoUrl}
                placeholder="https://example.com/photo.jpg"
                onChange={(event) => setPhotoUrl(event.target.value)}
              />
            </div>
            <Button
              variant="outline"
              disabled={rowBusy || photoUrl.trim() === ''}
              onClick={() =>
                void act(
                  `${member.id}:url`,
                  async () => {
                    const result = await addCastPhotoFromUrlAction({
                      memberId: member.id,
                      url: photoUrl,
                      view,
                    })
                    if (result.ok) setPhotoUrl('')
                    return result
                  },
                  'Photo added',
                )
              }
            >
              Add from address
            </Button>
          </div>
        ) : null}
        <p className="text-[12px] text-[var(--color-text-muted)]">
          One clear front view is enough, but two or three help: add a three-quarter and a profile.
          Up to three travel with every still that shows this person. Even light, no sunglasses, the
          face at least 512 px wide, from the years the film covers. An address must point at the
          image file itself, the one from &quot;Copy image address&quot;, not the page it sits on.
        </p>
      </div>

      <Notices notices={notices} />

      <div className="space-y-1">
        <Label htmlFor={`cast-${member.id}-identity`}>Identity string</Label>
        <textarea
          id={`cast-${member.id}-identity`}
          rows={3}
          value={identity}
          onChange={(event) => setIdentity(event.target.value)}
          className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] p-2 text-[13px]"
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`cast-${member.id}-guardrail`}>Guardrail</Label>
        <textarea
          id={`cast-${member.id}-guardrail`}
          rows={2}
          value={guardrail}
          onChange={(event) => setGuardrail(event.target.value)}
          className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] p-2 text-[13px]"
        />
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          disabled={rowBusy}
          onClick={() =>
            act(
              `${member.id}:save`,
              () =>
                updateCastMemberAction(member.id, {
                  name,
                  role,
                  identityString: identity,
                  guardrail,
                }),
              `${name.trim() || member.name} saved`,
            )
          }
        >
          Save
        </Button>
        <Button
          variant="outline"
          disabled={rowBusy || member.photos.length === 0}
          onClick={() =>
            act(
              `${member.id}:describe`,
              () => describeCastMemberAction(member.id),
              'Description written from the photos',
            )
          }
        >
          Describe from photos · {DESCRIBE_ESTIMATE}
        </Button>
        <ConfirmButton
          variant="outline"
          busy={rowBusy}
          label="Remove person"
          confirmLabel={`Remove ${member.name}`}
          consequence="Their photos are deleted and a redraft of the Director's Book will not add them back. Stills already generated are kept."
          onConfirm={() =>
            act(`${member.id}:remove`, () => removeCastMemberAction(member.id), 'Person removed')
          }
        />
      </div>
    </section>
  )
}

function AddPerson({ projectId, busy, act }: { projectId: string; busy: string | null; act: Act }) {
  const [name, setName] = React.useState('')
  const [role, setRole] = React.useState('')
  return (
    <form
      aria-label="Add a person"
      className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
      onSubmit={(event) => {
        event.preventDefault()
        void act(
          'add',
          async () => {
            const result = await addCastMemberAction(projectId, { name, role })
            if (result.ok) {
              setName('')
              setRole('')
            }
            return result
          },
          `${name.trim()} added to the cast`,
        )
      }}
    >
      <div className="space-y-1">
        <Label htmlFor="cast-new-name">Full name</Label>
        <Input
          id="cast-new-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Emad Mostaque"
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="cast-new-role">Role</Label>
        <Input
          id="cast-new-role"
          value={role}
          onChange={(event) => setRole(event.target.value)}
          placeholder="Founder and former CEO, Stability AI"
        />
      </div>
      <Button
        type="submit"
        variant="outline"
        disabled={busy !== null || !name.trim() || !role.trim()}
      >
        Add person
      </Button>
    </form>
  )
}

/**
 * A real person on an invented film's cast with no portrait: left there by a
 * Director's Book drafted for real people, or cast by the owner when the
 * portrait failed. The film shows them only once they are painted (decision 589).
 */
function UnusedRealRow({
  member,
  priceUsd,
  busy,
  act,
}: {
  member: CastMember
  priceUsd: number
  busy: string | null
  act: Act
}) {
  const rowBusy = busy !== null && busy.startsWith(member.id)
  // One portrait cannot be the face of two people.
  const onePerson = soloPerson(member.name) !== null
  return (
    <section
      aria-label={member.name}
      className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-[var(--color-border)] p-3"
    >
      <div className="space-y-1">
        <p className="text-[14px] font-medium">{member.name}</p>
        <p className="text-[12px] text-[var(--color-text-secondary)]">
          {onePerson
            ? "A real person. This film's pictures do not show them until you have them painted."
            : 'Not one named person, so no portrait can stand for them. A held shot on the visual board can paint each person on their own.'}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {onePerson ? (
          <Button
            variant="outline"
            busy={rowBusy}
            disabled={busy !== null}
            onClick={() =>
              void act(
                `${member.id}:paint`,
                () => paintCastMemberAction(member.id),
                `${member.name} painted`,
              )
            }
          >
            Paint as a cast member · ≈${priceUsd.toFixed(2)}
          </Button>
        ) : null}
        <ConfirmButton
          variant="outline"
          busy={rowBusy}
          label="Remove person"
          confirmLabel={`Remove ${member.name}`}
          consequence="A redraft of the Director's Book will not add them back."
          onConfirm={() =>
            act(`${member.id}:remove`, () => removeCastMemberAction(member.id), 'Person removed')
          }
        />
      </div>
    </section>
  )
}

/** The newest generated or uploaded front view, else whatever photo comes first. */
function mainPhoto(member: CastMember) {
  return member.photos.find((photo) => photo.view === 'front') ?? member.photos[0]
}

type PortraitCandidate = { view: 'front' | 'three-quarter'; candidate: SlotCandidate }

/** Marks the member copied from the channel's recurring character. */
function ChannelTag() {
  return (
    <span className="ml-2 inline-block rounded-[4px] bg-[var(--color-surface-2)] px-1.5 py-0.5 text-[10px] font-semibold">
      Channel
    </span>
  )
}

function InventedRow({
  member,
  notices,
  photoUrls,
  busy,
  act,
  outOfStyle,
  redraws,
  onKeep,
  onDiscard,
}: {
  member: CastMember
  notices: readonly Notice[]
  photoUrls: Readonly<Record<string, string>>
  busy: string | null
  act: Act
  outOfStyle: ReadonlySet<string>
  redraws: readonly Redraw[]
  onKeep: (redraw: Redraw) => Promise<void>
  onDiscard: (redraw: Redraw) => void
}) {
  const [editing, setEditing] = React.useState(false)
  const [look, setLook] = React.useState(member.identityString)
  const [pending, setPending] = React.useState<PortraitCandidate | null>(null)
  const inputRef = React.useRef<HTMLInputElement | null>(null)
  const rowBusy = busy !== null && busy.startsWith(member.id)
  const main = mainPhoto(member)
  const hasFront = member.photos.some((photo) => photo.view === 'front')
  const generatedFront = member.photos.some(
    (photo) => photo.view === 'front' && photo.origin === 'generated',
  )
  // An uploaded face is the producer's own: nothing generated sits beside it.
  const uploadedFront = member.photos.some(
    (photo) => photo.view === 'front' && photo.origin === 'uploaded',
  )
  const full = member.photos.length >= MAX_CAST_PHOTOS
  const mainUrl = main ? photoUrls[main.contentHash] : undefined
  // The channel's recurring character was drawn in Settings and copied here:
  // its portrait is redrawn there, never from this card.
  const isChannel = Boolean(member.channelCharacterId)

  const generate = (view: 'front' | 'three-quarter') =>
    act(
      `${member.id}:generate`,
      async () => {
        const result = await generateCastPortraitAction(member.id, view)
        if (!result.ok) return result
        const candidate = result.candidates?.[0]
        if (!candidate) return { ok: false, error: 'No portrait came back. Try again.' }
        setPending({ view, candidate })
        return result
      },
      `New portrait of ${member.name} ready to review`,
    )

  const useCandidate = (choice: PortraitCandidate) =>
    act(
      `${member.id}:choose`,
      async () => {
        const result = await chooseCastPortraitAction({
          memberId: member.id,
          r2Key: choice.candidate.r2Key ?? null,
          sourceUrl: choice.candidate.sourceUrl,
          width: choice.candidate.width ?? 0,
          height: choice.candidate.height ?? 0,
          view: choice.view,
        })
        if (result.ok) setPending(null)
        return result
      },
      `Portrait of ${member.name} saved`,
    )

  const thumb = pending ? candidateThumb(pending.candidate) : undefined

  return (
    <section
      aria-label={member.name}
      className="space-y-3 rounded-md border border-[var(--color-border)] p-3"
    >
      <div className="flex flex-wrap items-start gap-4">
        <div className="space-y-1">
          {mainUrl ? (
            <img
              src={mainUrl}
              alt={`${member.name}, portrait`}
              className="h-40 w-32 rounded-md object-cover"
              width={128}
              height={160}
            />
          ) : (
            <div className="grid h-40 w-32 place-items-center rounded-md bg-[var(--color-surface-2)] px-2 text-center text-[12px] text-[var(--color-text-muted)]">
              {main ? VIEW_LABELS[main.view] : 'No portrait yet'}
            </div>
          )}
          {main?.origin === 'generated' ? (
            <span className="inline-block rounded-[4px] bg-[var(--color-surface-2)] px-1.5 py-0.5 text-[10px] font-semibold">
              generated
            </span>
          ) : null}
        </div>
        {pending ? (
          <div className="space-y-2">
            {thumb ? (
              <img
                src={thumb}
                alt={`New portrait of ${member.name}`}
                className="h-40 w-32 rounded-md object-cover"
                width={128}
                height={160}
              />
            ) : (
              <div className="grid h-40 w-32 place-items-center rounded-md bg-[var(--color-surface-2)] text-[12px]">
                New portrait
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                disabled={rowBusy}
                onClick={() => void useCandidate(pending)}
              >
                Use this one
              </Button>
              <Button variant="outline" disabled={rowBusy} onClick={() => setPending(null)}>
                Keep the current one
              </Button>
            </div>
          </div>
        ) : null}
        <div className="min-w-[220px] flex-1 space-y-2">
          <div>
            <p className="text-[14px] font-medium">
              {member.name}
              {isChannel ? <ChannelTag /> : null}
            </p>
            <p className="text-[12px] text-[var(--color-text-muted)]">{member.role}</p>
            {member.kind === 'real' ? (
              <p className="text-[12px] text-[var(--color-text-secondary)]">
                {uploadedFront
                  ? 'A real person, painted from your photo.'
                  : 'A real person. The face is painted from the look below, not from a photo, so it is not a true likeness.'}
              </p>
            ) : null}
          </div>
          {editing ? (
            <div className="space-y-2">
              <Label htmlFor={`cast-${member.id}-look`}>{`Look of ${member.name}`}</Label>
              <textarea
                id={`cast-${member.id}-look`}
                rows={3}
                value={look}
                onChange={(event) => setLook(event.target.value)}
                className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] p-2 text-[13px]"
              />
              <div className="flex gap-2">
                <Button
                  variant="primary"
                  disabled={rowBusy}
                  onClick={() =>
                    void act(
                      `${member.id}:save`,
                      async () => {
                        const result = await updateCastMemberAction(member.id, {
                          identityString: look,
                        })
                        if (result.ok) setEditing(false)
                        return result
                      },
                      `${member.name} saved`,
                    )
                  }
                >
                  Save
                </Button>
                <Button
                  variant="outline"
                  disabled={rowBusy}
                  onClick={() => {
                    setLook(member.identityString)
                    setEditing(false)
                  }}
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-1">
              <p className="text-[13px]">{member.identityString}</p>
              <Button variant="ghost" disabled={rowBusy} onClick={() => setEditing(true)}>
                Edit
              </Button>
            </div>
          )}
        </div>
      </div>

      <Notices notices={notices} />

      {redraws.length > 0 ? (
        <ul aria-label={`${member.name} redrawn portraits`} className="flex flex-wrap gap-3">
          {redraws.map((redraw) => {
            const redrawThumb = candidateThumb(redraw.candidate)
            const replaces = member.photos.find(
              (photo) => photo.view === redraw.view && photo.origin === 'generated',
            )
            const replacesUrl = replaces ? photoUrls[replaces.contentHash] : undefined
            return (
              <li key={redraw.candidate.id} className="space-y-2">
                <div className="flex gap-2">
                  {replacesUrl ? (
                    <img
                      src={replacesUrl}
                      alt={`${member.name}, current ${VIEW_LABELS[redraw.view].toLowerCase()} portrait`}
                      className="h-40 w-32 rounded-md object-cover"
                      width={128}
                      height={160}
                    />
                  ) : null}
                  {redrawThumb ? (
                    <img
                      src={redrawThumb}
                      alt={`${member.name}, redrawn ${VIEW_LABELS[redraw.view].toLowerCase()} portrait`}
                      className="h-40 w-32 rounded-md object-cover"
                      width={128}
                      height={160}
                    />
                  ) : (
                    <div className="grid h-40 w-32 place-items-center rounded-md bg-[var(--color-surface-2)] text-[12px]">
                      Redrawn {VIEW_LABELS[redraw.view].toLowerCase()}
                    </div>
                  )}
                </div>
                <div className="flex gap-2">
                  <Button variant="primary" disabled={rowBusy} onClick={() => void onKeep(redraw)}>
                    Keep
                  </Button>
                  <Button variant="outline" disabled={rowBusy} onClick={() => onDiscard(redraw)}>
                    Discard
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>
      ) : null}

      {member.photos.length > 0 ? (
        <ul aria-label={`${member.name} photos`} className="flex flex-wrap gap-2">
          {member.photos.map((photo) => (
            <li
              key={photo.contentHash}
              className="flex items-center gap-1 rounded-md border border-[var(--color-border)] px-2 py-1"
            >
              <span className="text-[12px]">{`${VIEW_LABELS[photo.view]}, ${photo.origin}`}</span>
              {outOfStyle.has(photo.contentHash) ? (
                <span className="rounded-[4px] bg-[var(--color-surface-2)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--color-warning)]">
                  Drawn in an older style
                </span>
              ) : null}
              <Button
                variant="ghost"
                disabled={rowBusy}
                aria-label={`Remove ${VIEW_LABELS[photo.view].toLowerCase()} photo of ${member.name}`}
                onClick={() =>
                  void act(
                    `${member.id}:photo`,
                    () =>
                      removeCastPhotoAction({
                        memberId: member.id,
                        contentHash: photo.contentHash,
                      }),
                    'Photo removed',
                  )
                }
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {isChannel ? null : (
          <Button
            variant="outline"
            disabled={rowBusy || uploadedFront || (full && !generatedFront)}
            onClick={() => void generate('front')}
          >
            {hasFront ? 'Generate again' : 'Generate portrait'}
          </Button>
        )}
        <Button
          variant="outline"
          disabled={rowBusy || !hasFront || full || uploadedFront}
          onClick={() => void generate('three-quarter')}
        >
          Generate another angle
        </Button>
        <Button
          variant="outline"
          disabled={rowBusy || (full && !generatedFront)}
          onClick={() => inputRef.current?.click()}
        >
          {generatedFront ? 'Upload a photo instead' : 'Upload a photo'}
        </Button>
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/avif,.avif"
          className="hidden"
          aria-label={`Upload a photo of ${member.name}`}
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (!file) return
            void act(
              `${member.id}:upload`,
              () => uploadPhoto(member.id, file, uploadedFront ? 'three-quarter' : 'front'),
              'Photo added',
            )
          }}
        />
        {uploadedFront ? (
          <p className="basis-full text-[12px] text-[var(--color-text-muted)]">
            Remove the uploaded photo to generate one
          </p>
        ) : null}
        <ConfirmButton
          variant="outline"
          busy={rowBusy}
          label="Remove"
          confirmLabel={`Remove ${member.name}`}
          consequence="Their portraits are deleted and a redraft of the Director's Book will not add them back. Stills already generated are kept."
          onConfirm={() =>
            act(`${member.id}:remove`, () => removeCastMemberAction(member.id), 'Character removed')
          }
        />
      </div>
    </section>
  )
}

function AddCharacter({
  projectId,
  busy,
  act,
}: {
  projectId: string
  busy: string | null
  act: Act
}) {
  const [name, setName] = React.useState('')
  const [role, setRole] = React.useState('')
  const [look, setLook] = React.useState('')
  return (
    <form
      aria-label="Add a character"
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault()
        void act(
          'add',
          async () => {
            const result = await addCharacterAction(projectId, { name, role, look })
            if (result.ok) {
              setName('')
              setRole('')
              setLook('')
            }
            return result
          },
          `${name.trim()} added to the cast`,
        )
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="cast-new-character-name">Name</Label>
          <Input
            id="cast-new-character-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Maya"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="cast-new-character-role">Role</Label>
          <Input
            id="cast-new-character-role"
            value={role}
            onChange={(event) => setRole(event.target.value)}
            placeholder="a first-time investor"
          />
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor="cast-new-character-look">Look</Label>
        <textarea
          id="cast-new-character-look"
          rows={2}
          value={look}
          onChange={(event) => setLook(event.target.value)}
          placeholder="woman in her thirties, short black hair, green coat"
          className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] p-2 text-[13px]"
        />
      </div>
      <Button
        type="submit"
        variant="outline"
        disabled={busy !== null || !name.trim() || !role.trim() || !look.trim()}
      >
        Add a character
      </Button>
    </form>
  )
}
