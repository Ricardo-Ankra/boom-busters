'use client'

import * as React from 'react'
import { Button } from '@/components/ui/button'
import { editBriefAction } from './visuals-actions'
import type { ActionResult } from './visuals-actions'

/**
 * Whether a still shows its set's occupants (decision 548). The planner flags
 * the shots that need the people in the room; this toggle lets the owner flip
 * one before regenerating. Saving goes through `editBriefAction`, which changes
 * the brief, so the slot owes work again. The board shows the row only on a
 * still whose set has occupants.
 */
export function OccupantsRow({
  slotId,
  projectId,
  occupants,
  busy,
  pressed = null,
  act,
}: {
  slotId: string
  projectId: string
  /** Whether the brief currently shows the set's occupants. */
  occupants: boolean
  /** The slot's lock: any action on this card holds the toggle too. */
  busy: boolean
  /** Which control on the card is in flight; only `occupants` spins this row's button. */
  pressed?: string | null
  act: (
    slotId: string,
    run: () => Promise<ActionResult>,
    success: string,
    press?: string,
  ) => Promise<ActionResult>
}) {
  return (
    <div className="flex flex-col gap-2 rounded-[8px] border border-[var(--color-border)] p-3">
      <span className="text-[12px] text-[var(--color-text-secondary)]">Occupants</span>
      <div>
        <Button
          variant={occupants ? 'selected' : 'outline'}
          aria-pressed={occupants}
          disabled={busy}
          busy={pressed === 'occupants'}
          onClick={() =>
            void act(
              slotId,
              () => editBriefAction(projectId, slotId, { occupants: !occupants }),
              occupants
                ? 'Occupants left out. Fetch this shot again to see it.'
                : 'Occupants in shot. Fetch this shot again to see them.',
              'occupants',
            )
          }
        >
          Occupants in shot
        </Button>
      </div>
      <p className="text-[12px] text-[var(--color-text-muted)]">
        The people who belong in this room appear in the shot, with the faces from the set card.
      </p>
    </div>
  )
}
