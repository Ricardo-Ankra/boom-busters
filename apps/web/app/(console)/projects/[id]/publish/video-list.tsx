'use client'

import { Check, CircleAlert, Loader2, TriangleAlert } from 'lucide-react'
import { LiveRefresh } from '@/components/live-refresh'
import { ConfirmButton } from '@/components/confirm-button'
import { cn } from '@/lib/cn'
import type { PublishModel } from '@/lib/publish-review'
import type { VideoStatus, VideoView } from '@/lib/publish-view'
import { markProjectDone } from '../publish-actions'
import type { ActionRunner } from '../project-controls'
import { TONE } from './action-bar'
import { When } from './when'

/** Every video of the project with where it stands, and what closes the project. */

const ICONS = { ok: Check, need: CircleAlert, busy: Loader2, failed: TriangleAlert }

export function StatusLine({ status }: { status: VideoStatus }) {
  const Icon = ICONS[status.icon]
  return (
    <span className={cn('flex items-start gap-1.5 text-[13px]', TONE[status.tone])}>
      <Icon
        aria-hidden
        className={cn(
          'mt-0.5 size-3.5 shrink-0',
          status.icon === 'busy' && 'animate-spin motion-reduce:animate-none',
        )}
      />
      <span>
        {status.words}
        {status.atIso ? (
          <>
            {' '}
            <When iso={status.atIso} />
          </>
        ) : null}
      </span>
    </span>
  )
}

export function VideoList({
  projectId,
  model,
  views,
  openKey,
  unsaved,
  following,
  pulse,
  canFinish,
  runner,
  onOpen,
}: {
  projectId: string
  model: PublishModel
  views: readonly VideoView[]
  openKey: string
  /** The videos with text typed and not saved. */
  unsaved: ReadonlySet<string>
  /** Whether something is on its way: the page then asks if anything changed. */
  following: boolean
  /** The change token when the page was read, so that the first look compares. */
  pulse: string
  canFinish: boolean
  runner: ActionRunner
  onOpen: (key: string) => void
}) {
  return (
    <section
      aria-label="Videos"
      className="flex flex-col rounded-[8px] border border-[var(--color-border)] bg-[var(--color-surface)] p-2 lg:w-[264px] lg:shrink-0"
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <h2 className="text-[14px] font-semibold text-[var(--color-text-primary)]">Videos</h2>
        <LiveRefresh
          active={following}
          pulseUrl={`/api/pulse?project=${projectId}`}
          initialPulse={pulse}
        />
      </div>
      <ul className="flex flex-col gap-1">
        {views.map((view) => (
          <li key={view.key}>
            <button
              type="button"
              aria-current={view.key === openKey ? 'true' : undefined}
              onClick={() => onOpen(view.key)}
              className={cn(
                'flex w-full flex-col gap-0.5 rounded-[8px] border px-3 py-2.5 text-left',
                'transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)]',
                view.key === openKey
                  ? 'border-[var(--color-accent-text)] bg-[var(--color-surface-raised)]'
                  : 'border-transparent hover:bg-[var(--color-surface-raised)]',
              )}
            >
              <span className="text-[12px] text-[var(--color-text-secondary)]">{view.kind}</span>
              <span className="text-[13px] font-semibold break-words text-[var(--color-text-primary)]">
                {view.name}
              </span>
              <StatusLine status={view.status} />
              {view.todo ? (
                <span className={cn('text-[13px]', TONE.warning)}>To do: {view.todo.words}</span>
              ) : null}
              {unsaved.has(view.key) ? (
                <span className={cn('text-[13px]', TONE.warning)}>Unsaved text</span>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex flex-col gap-3 border-t border-[var(--color-border)] px-3 py-3">
        <p className="text-[12px] text-[var(--color-text-secondary)]">
          {model.uploadsToday} of {model.dailyUploadBudget} uploads used today. More than that
          waits, and starts by itself when the daily limit resets.
        </p>
        {canFinish ? (
          <ConfirmButton
            label="Mark project as Done"
            confirmLabel="Mark it Done"
            consequence="The project moves to Done on the Projects list. Uploads with a time still go out, and every screen can still be opened."
            confirmVariant="outline"
            busy={runner.pressed === 'done'}
            disabled={runner.busy}
            onConfirm={() => runner.act(() => markProjectDone(projectId), 'Marked as Done', 'done')}
          />
        ) : null}
      </div>
    </section>
  )
}
