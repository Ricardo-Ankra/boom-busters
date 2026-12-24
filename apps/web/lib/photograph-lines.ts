import type { ImageLook } from '@boom-busters/schemas'

/**
 * The fixed words code adds to image prompts (decision 287). They name
 * qualities, never objects: the house line that named "a coffee ring, cable
 * runs, papers out of line" put a coffee ring in 44 of 46 stills of one film.
 * No lens, no height, no grain, no grade: each shot states its own lens, and
 * the compositor grades the film.
 */
export const PHOTOGRAPH_LINE =
  "An available-light documentary photograph: light from the scene's own sources, surfaces showing ordinary daily use, people caught candid and mid-moment, never posing or acting for the camera."

/**
 * The opening line of every still and plate prompt (decision 571): the model
 * now and then mounts a painted picture like a print, white paper round a
 * black rule. Said first, because the opening of a prompt wins (decision
 * 275's live runs), and said positively, because a fixed line that names a
 * thing gets it drawn (decision 287). `trimDrawnFrame` still cuts off any
 * frame that comes back (decision 569).
 */
export const FULL_BLEED_LINE = 'A full-bleed image: the scene runs to all four edges of the frame.'

/** Plates and sheets are rooms without people. */
export const PLATE_PHOTOGRAPH_LINE =
  "An available-light documentary photograph: light from the room's own sources, surfaces showing ordinary daily use."

/** The teaser is cropped to 9:16 by the compositor; this keeps the subject inside the crop. */
export const TEASER_COMPOSITION =
  'The subject sits in the centre third, with headroom above for the hook text and nothing important in the bottom quarter, where captions sit.'

/** A generated casting portrait of an invented character (invented cast): plain, so it can serve as a reference. */
export const PORTRAIT_PHOTOGRAPH_LINE =
  'A plain casting photograph: head and shoulders, neutral expression, even soft light, plain neutral background. An ordinary person who resembles no real or public person.'

/** The scene line for a channel's image look; photograph is `PHOTOGRAPH_LINE` verbatim. */
export function sceneLine(look: ImageLook): string {
  if (look.medium === 'painting') {
    return `${look.styleLine} Light from the scene's own sources, people caught mid-moment, never posing.`
  }
  return PHOTOGRAPH_LINE
}

/** The plate and sheet line: rooms without people. */
export function plateLine(look: ImageLook): string {
  if (look.medium === 'painting') return `${look.styleLine} Light from the room's own sources.`
  return PLATE_PHOTOGRAPH_LINE
}

/** The invented-cast character sheet line. */
export function portraitLine(look: ImageLook, styleTravels = false): string {
  if (look.medium === 'painting') {
    const light = styleTravels
      ? "light, colour and finish as in the channel's style picture,"
      : 'even flat light,'
    return `${look.styleLine} A character sheet: head and shoulders, neutral expression, ${light} plain neutral background, no patterned light or shadow on the face or clothing. An ordinary person who resembles no real or public person.`
  }
  return PORTRAIT_PHOTOGRAPH_LINE
}
