import { describe, expect, it } from 'vitest'
import {
  perSlotStepsFit,
  STILL_BATCH_SIZE,
  visualsOtherSteps,
  VISUALS_FIXED_STEPS,
} from './slot-steps'
import { RESOLUTION_STEP_SLOTS } from './shot-list'

describe('visualsOtherSteps with still batches', () => {
  const base = { chapters: 15, designedSlots: 80, storeEach: true }

  it('adds nothing for a run with no batches', () => {
    expect(visualsOtherSteps(base)).toBe(visualsOtherSteps({ ...base, batches: 0 }))
  })

  it('counts send, wait, collect and both rescue chunk sets for each batch', () => {
    const perBatch = 3 + 2 * Math.ceil(STILL_BATCH_SIZE / RESOLUTION_STEP_SLOTS)
    expect(visualsOtherSteps({ ...base, batches: 4 }) - visualsOtherSteps(base)).toBe(4 * perBatch)
    expect(visualsOtherSteps({ chapters: 0, designedSlots: 0, storeEach: false, batches: 1 })).toBe(
      VISUALS_FIXED_STEPS + perBatch,
    )
  })

  it('keeps a 60-minute board of 855 slots, 600 of them Google stills, per-slot', () => {
    const batches = Math.ceil(600 / STILL_BATCH_SIZE)
    const others = visualsOtherSteps({ ...base, batches })
    // Only the 255 instant slots take a step each.
    expect(perSlotStepsFit(855 - 600, others)).toBe(true)
    // The same board with every slot instant does not fit, which is why batching matters.
    expect(perSlotStepsFit(855, visualsOtherSteps(base))).toBe(false)
  })
})
