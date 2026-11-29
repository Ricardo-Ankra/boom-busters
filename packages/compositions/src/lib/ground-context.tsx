import { createContext, useContext, type ReactNode } from 'react'
import { useCurrentFrame, useVideoConfig } from 'remotion'
import type { TimelineSlot } from '@boom-busters/schemas'
import { groundAt, type Ground } from './ground'

/**
 * The ground under text drawn straight on the picture, as context (decision
 * 492). The provider reads the frame once at the composition's own clock
 * (outside any Sequence, so the time is absolute), and only the components
 * that read the ground re-render, when it changes at a slot boundary; the
 * slots themselves do not re-render every frame for it. Outside a provider
 * the ground is footage, which is how such text was always drawn.
 */
const GroundContext = createContext<Ground>('footage')

export function GroundProvider({
  slots,
  children,
}: {
  slots: readonly TimelineSlot[]
  children: ReactNode
}) {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  return (
    <GroundContext.Provider value={groundAt(slots, (frame / fps) * 1000)}>
      {children}
    </GroundContext.Provider>
  )
}

/** The ground a component was given, else the one its provider says is under it now. */
export function useGround(given?: Ground): Ground {
  const ambient = useContext(GroundContext)
  return given ?? ambient
}
