import sharp from 'sharp'

/**
 * How much of a frame a graphic has drawn (decision 573): the share of pixels
 * that stand clear of the ground, which is whatever brightness most of the
 * frame has. A few small words on a dark ground are under 2%, and that is what
 * a viewer and YouTube's own first frame both read as a black screen.
 */

/** Brightness steps, of 255, a pixel must differ from the ground by to count as drawn. */
const CLEAR_OF_GROUND = 25
/** Under this share a frame reads as empty; the render's black scan uses the same 2%. */
export const EMPTY_FRAME_INK = 0.02

export async function inkShare(picture: Buffer): Promise<number> {
  const { data } = await sharp(picture).greyscale().raw().toBuffer({ resolveWithObject: true })
  const counts = new Uint32Array(256)
  for (const level of data) counts[level]! += 1
  let ground = 0
  for (let level = 1; level < 256; level += 1) if (counts[level]! > counts[ground]!) ground = level
  let drawn = 0
  for (let level = 0; level < 256; level += 1) {
    if (Math.abs(level - ground) > CLEAR_OF_GROUND) drawn += counts[level]!
  }
  return drawn / data.length
}

/** When the opening is looked at. A graphic that fills after the last is empty for all of it. */
const OPENING_MOMENTS = [500, 1000, 1500, 2000, 3000, 4000, 5000] as const

export function openingMoments(durationMs: number): number[] {
  return OPENING_MOMENTS.filter((atMs) => atMs < durationMs)
}
