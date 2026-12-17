import type { ReactNode } from 'react'
import { AbsoluteFill } from 'remotion'
import type { BrandKitTokens, GraphicGround } from '@boom-busters/schemas'
import { PaperGround } from '../lib/paper'

/**
 * The house frame every drawn graphic sits in: the brand background with a
 * soft radial lift of the surface colour, or, for a painted channel
 * (`ground: 'paper'`), a static paper texture in its place. `GraphicCard` and
 * `GraphicCode` share this one component (decision 295), so a retune lands on
 * both.
 */
export function GraphicBackdrop({
  colors,
  ground,
  children,
}: {
  colors: BrandKitTokens['colors']
  /** Absent or `'flat'` draws the radial lift. */
  ground?: GraphicGround
  children?: ReactNode
}) {
  return (
    <AbsoluteFill style={{ backgroundColor: colors.background }}>
      {ground === 'paper' ? (
        <PaperGround colors={colors} />
      ) : (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: `radial-gradient(90% 75% at 50% 44%, ${colors.surface} 0%, ${colors.background} 72%)`,
          }}
        />
      )}
      {children}
    </AbsoluteFill>
  )
}
