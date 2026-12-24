'use client'

import * as React from 'react'
import { useRouter } from 'next/navigation'
import { ImagePlus, Loader2, PenLine, RefreshCw, Save, Search, X } from 'lucide-react'
import { SHORT_PHASE_WINDOWS, SHORT_RULES, cropObjectPosition } from '@boom-busters/schemas'
import type { CropFocus, PointShotMotion, ShortPhase } from '@boom-busters/schemas'
import { ConfirmButton } from '@/components/confirm-button'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { readImageSize, toUploadableImage } from '@/lib/client-image'
import type { PointStudioModel, PointStudioShot } from '@/lib/point-studio-model'
import { formatRuntime, overShortLength } from '@/lib/short-length'
import type { ShortCardModel } from '@/lib/shorts-review'
import {
  assemblePoint,
  createPointUpload,
  fetchPointShotOptions,
  finalisePointUpload,
  generatePointStill,
  rebuildPointFromScript,
  redesignPointGraphic,
  replanPoint,
  revoicePoint,
  rewritePointScript,
  savePointScript,
  savePointShot,
  tightenPointScript,
} from './point-studio-actions'
import type { ActionResult } from './point-studio-actions'
import { useAction } from './project-controls'
import { ShortRewrite } from './short-rewrite'

/**
 * The point Short studio (playbook Shorts design 6): Script, Voice, Shots,
 * then Assemble and render, in one place below the card grid, the way the
 * teaser studio works for a teaser. Saving the script and picking shots are
 * free and take effect at Assemble; Re-voice buys only paragraphs whose words
 * changed; Re-plan shots buys one plan call and any new pictures; assembling
 * compiles for free and spends only on the render. Findings tell the owner
 * what the rule book would flag; they never block a render. Only a cut over
 * the rule book's longest runtime asks for "Render anyway" (decision 500).
 */

const PHASE_LABELS: Record<ShortPhase, string> = {
  hook: 'Hook',
  stakes: 'Stakes',
  delivery: 'Delivery',
  resolution: 'Resolution',
  bridge: 'Loop',
}

/** The rule book's runtime, said once for the meter: "aim for 45 s, 35 to 55 s". */
const RUNTIME_AIM =
  `aim for ${SHORT_RULES.runtimeTargetMs / 1000} s, ` +
  `${SHORT_RULES.runtimeMinMs / 1000} to ${SHORT_RULES.runtimeMaxMs / 1000} s`

const CROPS: { value: CropFocus; label: string }[] = [
  { value: 'left', label: 'Left' },
  { value: 'centre', label: 'Centre' },
  { value: 'right', label: 'Right' },
]

const MOTIONS: { value: PointShotMotion; label: string }[] = [
  { value: 'static', label: 'Still' },
  { value: 'kenburns-in', label: 'Push in' },
  { value: 'kenburns-out', label: 'Pull out' },
  { value: 'punch', label: 'Punch' },
]

const WORKING_WORDS: Record<string, string> = {
  voice: 'Re-voicing the script…',
  plan: 'Re-planning the shots…',
  stock: 'Searching the stock providers…',
  still: 'Generating the still…',
  ingest: 'Preparing the picked clip…',
  assemble: 'Assembling the cut…',
  rebuild: 'Rebuilding from the new script…',
  graphic: 'Redesigning the graphic…',
}

const AREA_CLASS =
  'rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-[13px] text-[var(--color-text-primary)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]'

/** A paragraph's name in the rewrite: its phase, numbered when the phase has more than one. */
function phaseLabel(
  all: readonly { phase: ShortPhase }[],
  paragraph: { phase: ShortPhase },
  index: number,
): string {
  const same = all.filter((other) => other.phase === paragraph.phase).length
  if (same < 2) return PHASE_LABELS[paragraph.phase]
  const nth = all.slice(0, index + 1).filter((other) => other.phase === paragraph.phase).length
  return `${PHASE_LABELS[paragraph.phase]} ${nth}`
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`
}

export function PointStudio({
  short,
  live,
  onClose,
}: {
  short: ShortCardModel
  live: boolean
  onClose: () => void
}) {
  const studio = short.studio
  const router = useRouter()
  const { act, busy: acting, pressed } = useAction()
  const [note, setNote] = React.useState('')

  // The script's paragraphs, flat in phase order, each with its words as edited.
  const flat = React.useMemo(
    () =>
      studio
        ? studio.phases.flatMap((block) =>
            block.paragraphs.map((paragraph) => ({ phase: block.phase, ...paragraph })),
          )
        : [],
    [studio],
  )
  // The stored script as the rewrite reads and saves it.
  const stored = React.useMemo(
    () => flat.map(({ phase, text, chapterIndex }) => ({ phase, text, chapterIndex })),
    [flat],
  )
  const [texts, setTexts] = React.useState(() => flat.map((paragraph) => paragraph.text))
  const dirty = texts.some((text, index) => text !== flat[index]?.text)

  // Work is running server-side: read the page again until it lands, so the
  // shots and the voice fill in by themselves.
  const pending = studio?.pending ?? null
  React.useEffect(() => {
    if (!pending) return
    const timer = window.setInterval(() => router.refresh(), 2500)
    return () => window.clearInterval(timer)
  }, [pending, router])

  if (!studio) return null
  const busy = acting || pending !== null
  const staleCount = flat.filter((paragraph) => !paragraph.voiced).length
  const words = dirty
    ? texts.reduce((sum, text) => sum + text.split(/\s+/).filter(Boolean).length, 0)
    : studio.words
  const inWindow =
    studio.estimatedRuntimeSec * 1000 >= SHORT_RULES.runtimeMinMs &&
    studio.estimatedRuntimeSec * 1000 <= SHORT_RULES.runtimeMaxMs
  // Decision 499: a stored script over the rule book's words or runtime is
  // offered Tighten, one press to a reviewed proposal at about 45 s.
  // Exact milliseconds, the number the server's gate reads.
  const overLength = overShortLength(studio.estimatedRuntimeMs)
  const runsLong = studio.words > SHORT_RULES.wordsMax || overLength

  return (
    <Card aria-label="Point Short studio">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-[14px]">
          <span className="truncate">Short studio: {short.title}</span>
          <Button variant="ghost" className="ml-auto" onClick={onClose}>
            <X aria-hidden className="h-4 w-4" />
            Close the studio
          </Button>
        </CardTitle>
        <p className="text-[12px] text-[var(--color-text-muted)]">
          Script, Voice, Shots, then Assemble and render. Edits and shot picks are free; Re-voice
          buys only changed paragraphs, Re-plan buys one plan and any new pictures, and assembling
          spends only on the render.
        </p>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {pending ? (
          <p
            role="status"
            className="flex items-center gap-1.5 text-[13px] text-[var(--color-text-muted)]"
          >
            <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />
            {WORKING_WORDS[pending] ?? 'Working…'}
          </p>
        ) : null}
        {studio.failure ? (
          <p className="text-[13px] text-[var(--color-danger)]">
            The last request stopped: {studio.failure}
          </p>
        ) : null}

        {studio.scriptBehind ? (
          <section
            aria-label="Earlier script"
            className="flex flex-col gap-2 rounded-[8px] border border-[var(--color-warning)] p-3"
          >
            <p className="text-[13px]">This Short was written from an earlier script.</p>
            <p className="text-[12px] text-[var(--color-text-secondary)]">
              Nothing is rebuilt or bought until you press the button. A rebuild throws away this
              Short&apos;s script, voice and shots and writes them again from the new script. The
              card leaves the Shorts screen while it rebuilds and comes back, with a fresh render,
              once it is assembled.
            </p>
            <div>
              <ConfirmButton
                label="Rebuild from the new script"
                confirmLabel="Rebuild it"
                consequence={
                  live
                    ? 'Writes the script, the narration, the shot plan and any new pictures again, then renders. This costs about as much as the first build, and the card is hidden until it is done.'
                    : 'Mock mode: the build runs on mock providers and nothing is spent. The card is hidden until it is done.'
                }
                confirmVariant="primary"
                busy={pressed === 'rebuild'}
                disabled={busy}
                onConfirm={() =>
                  act(
                    () => rebuildPointFromScript(short.id),
                    'Rebuilding from the new script',
                    'rebuild',
                  )
                }
              />
            </div>
          </section>
        ) : null}

        {/* Script: five labelled phases, with the words and the runtime read live. */}
        <section aria-label="Script" className="flex flex-col gap-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-[13px] font-semibold">Script</h3>
            <p
              className={
                'text-[12px] ' +
                (inWindow && !dirty
                  ? 'text-[var(--color-text-muted)]'
                  : 'text-[var(--color-warning)]')
              }
            >
              {words} words
              {dirty
                ? ' (save to see the runtime)'
                : `, about ${studio.estimatedRuntimeSec} s`}; {RUNTIME_AIM}
            </p>
          </div>
          {studio.phases.map((block) => (
            <div
              key={block.phase}
              role="group"
              aria-label={`${PHASE_LABELS[block.phase]} phase`}
              className="flex flex-col gap-1.5 rounded-[8px] border border-[var(--color-border)] p-3"
            >
              <div className="flex items-baseline justify-between text-[12px] text-[var(--color-text-muted)]">
                <span className="font-semibold text-[var(--color-text-secondary)]">
                  {PHASE_LABELS[block.phase]}
                </span>
                <span>{SHORT_PHASE_WINDOWS[block.phase]}</span>
              </div>
              {block.paragraphs.length === 0 ? (
                <p className="text-[12px] text-[var(--color-text-muted)]">
                  This script has no {block.phase} paragraph.
                </p>
              ) : null}
              {flat.map((paragraph, index) =>
                paragraph.phase !== block.phase ? null : (
                  <label
                    key={index}
                    className="flex flex-col gap-1 text-[12px] text-[var(--color-text-secondary)]"
                  >
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {PHASE_LABELS[block.phase]} words, from{' '}
                        {paragraph.chapterTitle ?? `chapter ${paragraph.chapterIndex + 1}`}
                      </span>
                      <span className="text-[var(--color-text-muted)]">
                        {paragraph.voiced && texts[index] === paragraph.text
                          ? 'voiced'
                          : 'not voiced for these words yet'}
                      </span>
                    </span>
                    <textarea
                      value={texts[index] ?? ''}
                      rows={2}
                      maxLength={400}
                      onChange={(event) =>
                        setTexts((current) =>
                          current.map((text, at) => (at === index ? event.target.value : text)),
                        )
                      }
                      className={AREA_CLASS}
                    />
                  </label>
                ),
              )}
            </div>
          ))}
          {dirty ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                busy={pressed === 'save-script'}
                disabled={busy}
                onClick={() =>
                  void act(
                    () =>
                      savePointScript(
                        short.id,
                        flat.map((paragraph, index) => ({
                          phase: paragraph.phase,
                          text: texts[index] ?? '',
                          chapterIndex: paragraph.chapterIndex,
                        })),
                      ),
                    'Script saved',
                    'save-script',
                  )
                }
              >
                <Save aria-hidden className="h-4 w-4" />
                Save the script
              </Button>
              <p className="text-[12px] text-[var(--color-text-muted)]">
                Save first: voicing and assembling read what is stored.
              </p>
            </div>
          ) : null}
          <ShortRewrite
            current={stored}
            targets={stored.map((paragraph, index) => phaseLabel(stored, paragraph, index))}
            labelOf={(paragraph, index, all) => phaseLabel(all, paragraph, index)}
            live={live}
            held={
              dirty
                ? 'Save or undo your edits first: the rewrite works on the saved script.'
                : pending
                  ? 'Wait for the running work to land.'
                  : null
            }
            rewrite={(rewriteNote, target) => rewritePointScript(short.id, rewriteNote, target)}
            accept={(paragraphs) => savePointScript(short.id, paragraphs)}
            tighten={
              runsLong
                ? {
                    label: `Tighten to ${SHORT_RULES.runtimeTargetMs / 1000} s`,
                    why: `The saved script is ${studio.words} words, about ${studio.estimatedRuntimeSec} s. Shorts aim for ${SHORT_RULES.wordsMin} to ${SHORT_RULES.wordsMax} words, about ${SHORT_RULES.runtimeTargetMs / 1000} s.`,
                    run: () => tightenPointScript(short.id),
                  }
                : undefined
            }
          />
        </section>

        {/* Voice */}
        <section aria-label="Voice" className="flex flex-col gap-2">
          <h3 className="text-[13px] font-semibold">Voice</h3>
          <p className="text-[12px] text-[var(--color-text-muted)]">
            {staleCount === 0
              ? 'Every paragraph is voiced for its current words.'
              : `${staleCount} of ${flat.length} paragraphs are not voiced for their current words.`}
          </p>
          <div>
            <ConfirmButton
              label={live ? 'Re-voice' : 'Re-voice (mock)'}
              confirmLabel="Synthesise the paragraphs"
              consequence={
                live
                  ? `${staleCount === 0 ? 'Every paragraph' : `${staleCount} of ${flat.length} paragraphs`} ` +
                    'will be synthesised, a few cents each; unchanged words are re-served free. ' +
                    'Nothing is cut yet. Re-plan the shots afterwards if the words changed.'
                  : 'Mock mode: the bookkeeping runs; no vendor is called and nothing is spent.'
              }
              confirmVariant="primary"
              busy={pressed === 'voice'}
              disabled={busy || dirty}
              onConfirm={() => act(() => revoicePoint(short.id), 'Re-voicing the Short', 'voice')}
            />
          </div>
        </section>

        {/* Shots */}
        <section aria-label="Shots" className="flex flex-col gap-2">
          <h3 className="text-[13px] font-semibold">Shots</h3>
          {studio.planBehind ? (
            <p className="text-[12px] text-[var(--color-warning)]">
              These shots were planned for an earlier voice. Re-plan the shots before you assemble.
            </p>
          ) : null}
          {studio.planUnreadable !== null ? (
            <p role="alert" className="text-[12px] text-[var(--color-warning)]">
              This Short has a shot plan, but the app cannot read it, so its shots cannot show (
              {studio.planUnreadable}).
            </p>
          ) : null}
          <div
            tabIndex={0}
            aria-label="Shot list"
            className="flex max-h-[520px] flex-col gap-2 overflow-y-auto pr-1"
          >
            {studio.shots.map((shot) => (
              <ShotRow
                key={shot.index}
                shortId={short.id}
                shot={shot}
                studio={studio}
                live={live}
                busy={busy}
                stillEstimateUsd={studio.stillEstimateUsd}
              />
            ))}
          </div>

          <div className="flex flex-col gap-2 rounded-[8px] border border-[var(--color-border)] p-3">
            <label className="flex flex-col gap-1 text-[12px] text-[var(--color-text-secondary)]">
              Note for the plan (optional)
              <textarea
                value={note}
                rows={2}
                maxLength={500}
                onChange={(event) => setNote(event.target.value)}
                className={AREA_CLASS}
              />
            </label>
            <div>
              <ConfirmButton
                label={live ? 'Re-plan shots' : 'Re-plan shots (mock)'}
                confirmLabel="Plan the shots again"
                consequence={
                  live
                    ? 'Buys one shot-plan call and any new pictures it asks for, over the voice you have now. Your picks are replaced by the new plan; fetched pictures stay in the pool. Nothing is cut yet.'
                    : 'Mock mode: the bookkeeping runs; no model is called and nothing is spent.'
                }
                confirmVariant="primary"
                busy={pressed === 'replan'}
                disabled={busy || dirty}
                onConfirm={() =>
                  act(() => replanPoint(short.id, note), 'Re-planning the shots', 'replan')
                }
              />
            </div>
          </div>
        </section>

        {/* Findings */}
        <section aria-label="Findings" className="flex flex-col gap-1.5">
          <h3 className="text-[13px] font-semibold">Findings</h3>
          {studio.findings.length === 0 ? (
            <p className="text-[12px] text-[var(--color-text-muted)]">
              The rule book has nothing to flag on this cut. Findings read the last assembled cut,
              and never block a render.
            </p>
          ) : (
            <>
              <p className="text-[12px] text-[var(--color-text-muted)]">
                What the rule book would flag on the last assembled cut. They never block a render.
              </p>
              <ul className="flex flex-col gap-1">
                {studio.findings.map((finding, index) => (
                  <li key={index} className="text-[13px] text-[var(--color-warning)]">
                    {finding.message}
                    {finding.shotIndex !== undefined ? ` (shot ${finding.shotIndex + 1})` : ''}
                    {finding.phase ? ` (${PHASE_LABELS[finding.phase]})` : ''}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        {/* Assemble and render: free compile, then the render's spend. */}
        <div className="flex flex-wrap items-center gap-2">
          <ConfirmButton
            label={
              (overLength ? 'Assemble and render anyway' : 'Assemble and render') +
              (live ? '' : ' (mock)')
            }
            confirmLabel="Cut it and start the render"
            consequence={
              (overLength
                ? `The voice runs ${formatRuntime(studio.estimatedRuntimeMs)}, over the ${SHORT_RULES.runtimeMaxMs / 1000} s a Short may run; Tighten is the way to 45 s. `
                : '') +
              (staleCount > 0
                ? 'Some paragraphs are not voiced for the current words yet, so the assemble will refuse until Re-voice has run.'
                : live
                  ? `Compiles the cut from your script, voice and shots (free), then renders on Remotion Lambda for about $${short.estimatedCostUsd.toFixed(2)}.`
                  : 'Mock mode: the cut is compiled and stored; no Lambda is invoked and nothing is spent.')
            }
            confirmVariant="primary"
            busy={pressed === 'assemble'}
            disabled={busy || dirty}
            onConfirm={() =>
              act(
                () => assemblePoint(short.id, overLength ? { overLength: true } : {}),
                'Assembled, the render starts now',
                'assemble',
              )
            }
          />
          {dirty ? (
            <p className="text-[12px] text-[var(--color-text-muted)]">Save the script first.</p>
          ) : null}
        </div>
      </CardContent>
    </Card>
  )
}

/** Repeated server-side: a big file fails here, before it uploads. */
const UPLOAD_MAX_BYTES = 8 * 1024 * 1024

const TYPE_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
}

/**
 * The owner's own picture for one shot (decision 560): presign, PUT straight
 * to R2, then finalise, which puts it in the shot. An AVIF becomes a JPEG
 * first, as on the long form's board. A browser that reports no type for a
 * plain PNG or JPEG still has the file's name to go by.
 */
async function uploadShotPicture(
  shortId: string,
  shotIndex: number,
  picked: File,
): Promise<ActionResult> {
  const ready = await toUploadableImage(picked)
  if (!ready.ok) return ready
  const file = ready.file
  const fileType =
    file.type || TYPE_BY_EXTENSION[file.name.split('.').pop()?.toLowerCase() ?? ''] || ''
  if (file.size > UPLOAD_MAX_BYTES) {
    return { ok: false, error: `That file is over the ${UPLOAD_MAX_BYTES / 1024 / 1024} MB limit.` }
  }

  // The Uint8Array view matters: digest() rejects an ArrayBuffer from
  // another realm (jsdom in tests), and a fresh view is always local.
  const bytes = new Uint8Array(await file.arrayBuffer())
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const contentHash = Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')

  const created = await createPointUpload(shortId, shotIndex, {
    fileType,
    fileSize: file.size,
    contentHash,
  })
  if (!created.ok || !created.url) return created

  const put = await fetch(created.url, {
    method: 'PUT',
    body: file,
    headers: { 'Content-Type': fileType },
  })
  if (!put.ok) {
    return { ok: false, error: `Storage refused the upload (${put.status}). Try again.` }
  }

  const size = await readImageSize(file)
  return finalisePointUpload(shortId, shotIndex, {
    fileType,
    fileName: file.name,
    contentHash,
    width: size.width,
    height: size.height,
  })
}

/** One shot: its picture, its time, Swap, Upload, crop and motion. */
function ShotRow({
  shortId,
  shot,
  studio,
  live,
  busy: busyOutside,
  stillEstimateUsd,
}: {
  shortId: string
  shot: PointStudioShot
  studio: PointStudioModel
  live: boolean
  busy: boolean
  stillEstimateUsd: number
}) {
  const { act, busy: acting, pressed } = useAction()
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState('')
  const [prompt, setPrompt] = React.useState('')
  const [redesigning, setRedesigning] = React.useState(false)
  const [steer, setSteer] = React.useState('')
  // The crop a pointer or focus rests on, framed in the preview before it is saved.
  const [hoverCrop, setHoverCrop] = React.useState<CropFocus | null>(null)
  const fileRef = React.useRef<HTMLInputElement | null>(null)
  const busy = busyOutside || acting
  const n = shot.index + 1
  const graphic = shot.type === 'graphic'
  const framedCrop = hoverCrop ?? shot.crop
  const previewing = hoverCrop !== null && hoverCrop !== shot.crop
  const framing = { objectPosition: cropObjectPosition(framedCrop) }

  return (
    <div
      role="group"
      aria-label={`Shot ${n}`}
      className="flex flex-col gap-2 rounded-[8px] border border-[var(--color-border)] p-3"
    >
      <div className="flex flex-wrap items-center gap-3">
        {/* The 9:16 frame the render fills, cropped as the render crops it. */}
        <div className="flex shrink-0 flex-col items-center gap-1">
          <div
            aria-label={`Shot ${n} preview, cropped ${framedCrop}`}
            data-crop={framedCrop}
            className={`flex h-[128px] w-[72px] items-center justify-center overflow-hidden rounded-[4px] border bg-black text-[10px] text-[var(--color-text-muted)] ${
              previewing ? 'border-[var(--color-accent)]' : 'border-[var(--color-border)]'
            }`}
          >
            {shot.thumbUrl && shot.thumbKind === 'video' ? (
              <video
                src={shot.thumbUrl}
                muted
                playsInline
                preload="metadata"
                className="h-full w-full object-cover"
                style={framing}
              />
            ) : shot.thumbUrl ? (
              <img
                src={shot.thumbUrl}
                alt=""
                className="h-full w-full object-cover"
                style={framing}
              />
            ) : (
              <span className="px-0.5 text-center capitalize">{shot.type}</span>
            )}
          </div>
          {previewing ? (
            <span className="text-[11px] text-[var(--color-accent)]">Preview: not saved</span>
          ) : null}
        </div>
        <div className="flex min-w-[160px] flex-1 flex-col text-[12px] text-[var(--color-text-secondary)]">
          <span className="font-semibold">Shot {n}</span>
          <span>
            {seconds(shot.startMs)} for {seconds(shot.durationMs)} · {shot.type} · {shot.source}
          </span>
          {/* A new still not yet drawn: what it will be, and who is in it. */}
          {shot.prompt !== undefined ? (
            <span className="mt-1">
              Still prompt: {shot.prompt}
              <br />
              Shows: {shot.depicts && shot.depicts.length > 0 ? shot.depicts.join(', ') : 'nobody'}
              {shot.set ? ` · set: ${shot.set}` : ''}
            </span>
          ) : null}
        </div>
        <Button
          variant="outline"
          aria-expanded={open}
          aria-label={`Swap shot ${n}`}
          disabled={busy}
          onClick={() => setOpen((value) => !value)}
        >
          <RefreshCw aria-hidden className="h-4 w-4" />
          {open ? 'Hide the swap options' : 'Swap'}
        </Button>
        {/* The owner's own picture (decision 560): free, and it goes straight
            into the shot, as Upload own does on the long form's board. */}
        <Button
          variant="outline"
          aria-label={`Upload a picture for shot ${n}`}
          busy={pressed === 'upload'}
          disabled={busy}
          onClick={() => fileRef.current?.click()}
        >
          <ImagePlus aria-hidden className="h-4 w-4" />
          Upload a picture
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/avif,.avif"
          className="hidden"
          aria-label={`Shot ${n} picture file`}
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (!file) return
            void act(
              () => uploadShotPicture(shortId, shot.index, file),
              `Uploaded. Shot ${n} shows it now`,
              'upload',
            )
          }}
        />
        {/* A designed graphic can be drawn again for this Short (decision 546). */}
        {graphic && shot.pendingGraphic ? (
          <span className="text-[12px] text-[var(--color-text-muted)]">
            Redesign is available once this graphic has been made.
          </span>
        ) : graphic ? (
          <Button
            variant="outline"
            aria-expanded={redesigning}
            aria-label={`Redesign shot ${n}'s graphic`}
            disabled={busy}
            onClick={() => setRedesigning((value) => !value)}
          >
            <PenLine aria-hidden className="h-4 w-4" />
            {redesigning ? 'Close the redesign' : 'Redesign this graphic'}
          </Button>
        ) : null}
      </div>

      {graphic && redesigning ? (
        <form
          aria-label={`Shot ${n} redesign`}
          className="flex flex-col gap-2 rounded-[8px] border border-[var(--color-border)] p-3"
          onSubmit={(event) => {
            event.preventDefault()
            void act(
              () => redesignPointGraphic(shortId, shot.index, steer),
              'Redesigning: the shot updates when it lands',
              'redesign-graphic',
            ).then((ok) => {
              if (ok) {
                setSteer('')
                setRedesigning(false)
              }
            })
          }}
        >
          <label className="flex flex-col gap-1 text-[12px] text-[var(--color-text-secondary)]">
            Shot {n}: what should change? (optional)
            <textarea
              value={steer}
              rows={2}
              maxLength={500}
              placeholder="Leave this empty to just ask for a different design."
              onChange={(event) => setSteer(event.target.value)}
              className={AREA_CLASS}
            />
          </label>
          <p className="text-[12px] text-[var(--color-text-muted)]">
            {live
              ? "The designer draws this graphic again from the Short's words for its 9:16 frame, then a reviewer checks it: a few minutes, on the graphics budget. The note is used once and not kept. If no design comes back, the graphic stays as it is."
              : 'Mock mode: the fixture design runs through every check; no model is called and nothing is spent.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              variant="primary"
              busy={pressed === 'redesign-graphic'}
              disabled={busy}
            >
              {live ? 'Redesign it' : 'Redesign it (mock)'}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setRedesigning(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}

      {/* What the voice says while this shot is on screen, so a pick can be
          judged against its words. */}
      {shot.narration ? (
        <p
          aria-label={`Shot ${n} narration`}
          className="border-l-2 border-[var(--color-border)] pl-2 text-[13px] text-[var(--color-text-primary)]"
        >
          &ldquo;{shot.narration}&rdquo;
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label={`Shot ${n} crop`}
          // On the group, not the buttons: a button disabled mid-save fires no
          // mouseleave, which would leave the preview stuck on its crop.
          onMouseLeave={() => setHoverCrop(null)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null))
              setHoverCrop(null)
          }}
        >
          <span className="text-[12px] text-[var(--color-text-secondary)]">Crop</span>
          {CROPS.map((crop) => (
            <Button
              key={crop.value}
              variant={shot.crop === crop.value ? 'primary' : 'outline'}
              aria-pressed={shot.crop === crop.value}
              aria-label={`Shot ${n} crop ${crop.label}`}
              busy={pressed === `crop-${crop.value}`}
              disabled={busy || shot.crop === crop.value}
              onMouseEnter={() => setHoverCrop(crop.value)}
              onFocus={() => setHoverCrop(crop.value)}
              onClick={() =>
                void act(
                  () => savePointShot(shortId, shot.index, null, crop.value, shot.motion),
                  `Shot ${n} cropped ${crop.label.toLowerCase()}`,
                  `crop-${crop.value}`,
                )
              }
            >
              {crop.label}
            </Button>
          ))}
        </div>
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label={`Shot ${n} motion`}
        >
          <span className="text-[12px] text-[var(--color-text-secondary)]">Motion</span>
          {MOTIONS.map((motion) => (
            <Button
              key={motion.value}
              variant={shot.motion === motion.value ? 'primary' : 'outline'}
              aria-pressed={shot.motion === motion.value}
              aria-label={`Shot ${n} motion ${motion.label}`}
              busy={pressed === `motion-${motion.value}`}
              disabled={busy || shot.motion === motion.value}
              onClick={() =>
                void act(
                  () => savePointShot(shortId, shot.index, null, shot.crop, motion.value),
                  `Shot ${n} motion set`,
                  `motion-${motion.value}`,
                )
              }
            >
              {motion.label}
            </Button>
          ))}
        </div>
      </div>

      {open ? (
        <div className="flex flex-col gap-2 rounded-[8px] border border-[var(--color-border)] p-3">
          <span className="text-[12px] text-[var(--color-text-secondary)]">
            Shot {n}: pick from the long form&apos;s shots
          </span>
          <div className="flex max-h-[220px] flex-wrap items-center gap-2 overflow-y-auto">
            {studio.library.map((option, optionIndex) => (
              <button
                key={optionIndex}
                type="button"
                aria-pressed={option.selected}
                aria-label={`Shot ${n} library option ${optionIndex + 1} (${option.kind})`}
                aria-busy={pressed === `lib-${optionIndex}` || undefined}
                disabled={busy}
                onClick={() =>
                  void act(
                    () =>
                      savePointShot(
                        shortId,
                        shot.index,
                        { ref: optionIndex },
                        shot.crop,
                        shot.motion,
                      ),
                    `Shot ${n} swapped`,
                    `lib-${optionIndex}`,
                  )
                }
                className={
                  'flex h-[72px] min-w-[72px] items-center justify-center rounded-[8px] border p-1 ' +
                  (option.selected
                    ? 'border-[var(--color-accent)]'
                    : 'border-[var(--color-border)]')
                }
              >
                {option.url && option.kind === 'image' ? (
                  <img
                    src={option.url}
                    alt=""
                    className="h-full w-[88px] rounded-[4px] object-cover"
                  />
                ) : option.url && option.kind === 'video' ? (
                  <video
                    src={option.url}
                    muted
                    preload="metadata"
                    className="h-full w-[88px] rounded-[4px] object-cover"
                  />
                ) : (
                  <span className="px-2 text-[11px] text-[var(--color-text-secondary)] capitalize">
                    {option.kind}
                  </span>
                )}
              </button>
            ))}
          </div>

          {studio.fetched.length > 0 ? (
            <>
              <span className="text-[12px] text-[var(--color-text-secondary)]">
                Shot {n}: pick from the pictures fetched or uploaded for this Short
              </span>
              <div className="flex max-h-[220px] flex-wrap items-center gap-2 overflow-y-auto">
                {studio.fetched.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={option.selected}
                    aria-label={`Shot ${n} fetched option ${option.id} (${option.origin} ${option.kind})`}
                    aria-busy={pressed === `fetched-${option.id}` || undefined}
                    disabled={busy}
                    onClick={() =>
                      void act(
                        () =>
                          savePointShot(
                            shortId,
                            shot.index,
                            { candidateId: option.id },
                            shot.crop,
                            shot.motion,
                          ),
                        `Shot ${n} swapped`,
                        `fetched-${option.id}`,
                      )
                    }
                    className={
                      'flex h-[72px] min-w-[72px] items-center justify-center rounded-[8px] border p-1 ' +
                      (option.selected
                        ? 'border-[var(--color-accent)]'
                        : 'border-[var(--color-border)]')
                    }
                  >
                    {option.url && option.previewKind === 'video' ? (
                      <video
                        src={option.url}
                        muted
                        preload="metadata"
                        className="h-full w-[88px] rounded-[4px] object-cover"
                      />
                    ) : option.url ? (
                      <img
                        src={option.url}
                        alt=""
                        className="h-full w-[88px] rounded-[4px] object-cover"
                      />
                    ) : (
                      <span className="px-2 text-[11px] text-[var(--color-text-secondary)] capitalize">
                        {option.origin} {option.kind}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </>
          ) : null}

          <div className="flex flex-col gap-2 border-t border-[var(--color-border)] pt-2">
            {/* A painted channel has no stock footage: no search is offered. */}
            {studio.medium === 'painting' ? null : (
              <>
                <label className="flex flex-col gap-1 text-[12px] text-[var(--color-text-secondary)]">
                  Shot {n} stock search
                  <Input
                    value={query}
                    maxLength={200}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </label>
                <div>
                  <Button
                    variant="outline"
                    busy={pressed === 'fetch-stock'}
                    disabled={busy}
                    onClick={() =>
                      void act(
                        () => fetchPointShotOptions(shortId, shot.index, query),
                        'Searched. The results are in the pool above',
                        'fetch-stock',
                      )
                    }
                  >
                    <Search aria-hidden className="h-4 w-4" />
                    {live ? 'Fetch stock options (free)' : 'Fetch stock options (mock)'}
                  </Button>
                </div>
              </>
            )}
            <label className="flex flex-col gap-1 text-[12px] text-[var(--color-text-secondary)]">
              Shot {n} still prompt
              <textarea
                value={prompt}
                rows={2}
                maxLength={2000}
                onChange={(event) => setPrompt(event.target.value)}
                className={AREA_CLASS}
              />
            </label>
            <div>
              <ConfirmButton
                label={
                  live
                    ? `Generate a still · est. $${stillEstimateUsd.toFixed(2)}`
                    : 'Generate a still (mock)'
                }
                confirmLabel="Generate it"
                consequence={
                  live
                    ? `Buys a generation pass from the routed model for about $${stillEstimateUsd.toFixed(2)}, framed 9:16. The images land in the pool above; nothing is picked for you.`
                    : 'Mock mode: the bookkeeping runs; no generator is called and nothing is spent.'
                }
                confirmVariant="primary"
                busy={pressed === 'generate-still'}
                disabled={busy}
                onConfirm={() =>
                  act(
                    () => generatePointStill(shortId, shot.index, prompt),
                    'Generated. The stills are in the pool above',
                    'generate-still',
                  )
                }
              />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
