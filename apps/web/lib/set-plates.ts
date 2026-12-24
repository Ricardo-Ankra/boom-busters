import { layoutView, OPPOSITE_DIRECTION, parseLayout, parseOccupants } from '@boom-busters/schemas'
import { stripBannedWordsFor } from '@boom-busters/providers'
import { plateLine } from './photograph-lines'
import type {
  ImageLook,
  ProjectSet,
  SetCamera,
  SetPlateDirection,
  SetViewRequest,
  ShotSize,
  StillBrief,
} from '@boom-busters/schemas'

/**
 * The brief a generated set plate is drawn from (decision 264, amended 273,
 * 275).
 *
 * Its own module because both the Set card's action and the project page's
 * estimate build it, and a 'use server' file may export only async functions.
 *
 * A set's first plate comes from the look alone. Every later one is another
 * view of the same room, so the brief names the set and the plates the set
 * already holds travel with it: `generateStillCandidates` attaches them and
 * closes the prompt telling the model to photograph the room anew from the
 * framing below, never to copy the plates' own. That is how a set comes to
 * hold more than one viewpoint, and why stills of it stop repeating one.
 */

/** The first plate: the room seen whole, before any direction exists. */
const FIRST_PLATE_FRAMING =
  'a wide establishing photograph of the whole room, taken from its entrance at eye level with a 24mm lens'

const VIEW_FRAMING: Record<SetViewRequest, string> = {
  north: 'a wide photograph of the whole room facing north',
  east: 'a wide photograph of the whole room facing east',
  south: 'a wide photograph of the whole room facing south',
  west: 'a wide photograph of the whole room facing west',
  detail:
    "a close photograph of one part of the room, its furniture, surfaces and materials at arm's length with a 50mm lens",
}

/** The same framings for a painting, which has no lens: the width words `describeCamera` uses. */
const PAINTED_FIRST_PLATE_FRAMING =
  'a wide view of the whole room, painted from its entrance at eye level'

const PAINTED_VIEW_FRAMING: Record<SetViewRequest, string> = {
  north: 'a wide view of the whole room facing north',
  east: 'a wide view of the whole room facing east',
  south: 'a wide view of the whole room facing south',
  west: 'a wide view of the whole room facing west',
  detail:
    "a close view of one part of the room, its furniture, surfaces and materials at arm's length",
}

/*
 * Every plate names its own lens (decision 275 final review): the house line
 * carries none. The first plate and a detail say it in the framing above; a
 * compass view of a plated set says it in its camera sentence (35mm, decision
 * 287, as the contact sheet's panels are), which `generateStillCandidates`
 * appends through `describeCamera`.
 */

/**
 * The contact sheet's prompt (decision 275): the grid first, then each
 * panel's direction, then the room. Four panels labelled by direction cannot
 * all copy the reference, and one pass resolves the whole room, so the walls
 * the reference never showed agree with each other.
 */
export function buildSetSheetPrompt(input: {
  name: string
  layout: string
  look: string
  imageLook?: ImageLook
}): string {
  const imageLook: ImageLook = input.imageLook ?? { medium: 'photograph' }
  const painted = imageLook.medium === 'painting'
  // Each panel names the wall it looks at (live run 1, 2026-09-24): with
  // directions alone the east panel repeated the north wall. A wall said in
  // its panel is not said again in the room line.
  const layout = parseLayout(input.layout)
  const labelled = [layout.north, layout.east, layout.south, layout.west].some(
    (line) => line !== undefined,
  )
  const looking = (direction: 'north' | 'east' | 'south' | 'west', lead: string): string => {
    const line = layout[direction]
    return line === undefined ? '' : `, ${lead} the ${direction} wall: ${line}`
  }
  const room = labelled
    ? [
        layout.centre !== undefined ? `Centre: ${layout.centre}.` : '',
        layout.light !== undefined ? `Light: ${layout.light}.` : '',
        layout.rest,
      ]
        .filter((part) => part !== '')
        .join(' ')
    : (input.layout.trim() !== '' ? input.layout.trim() : input.look.trim()).replace(/\r?\n/g, ' ')
  // stripBannedWords (spec 7.4): name, layout and look are user-authored
  // text, the same class of input every other still prompt runs through the
  // assembler for. Run here, once, so the app (set-sheet.ts) and the live
  // set-to-shot harness never diverge on what actually gets sent.
  return stripBannedWordsFor(
    [
      `A 2x2 contact sheet of four ${painted ? 'paintings' : 'photographs'} of one room, ${input.name}, separated by thin white borders of equal width, each panel 16:9.`,
      // Each panel runs to the gutter, never a framed print inside it (decision 571).
      'Each panel is full-bleed: its scene runs right up to the white borders on all four sides.',
      painted
        ? 'All four show the same room at the same moment in the same light, each painted at eye level from the middle of the opposite wall, with no people in the room.'
        : 'All four show the same room at the same moment in the same light, each taken at eye level with a 35mm lens from the middle of the opposite wall, with no people in the room.',
      `Top left: facing north, the view in reference image 1${looking('north', 'looking at')}.`,
      `Top right: facing east${looking('east', 'looking straight at')}.`,
      `Bottom left: facing south${looking('south', 'looking straight at')}.`,
      `Bottom right: facing west${looking('west', 'looking straight at')}.`,
      ...(room !== '' ? [`The room: ${room}`] : []),
      plateLine(imageLook),
    ].join('\n'),
    imageLook.medium,
  )
}

export function setPlateBrief(
  set: Pick<ProjectSet, 'name' | 'look' | 'plates'>,
  view: SetViewRequest,
  imageLook?: ImageLook,
): StillBrief {
  const referenced = set.plates.length > 0
  const painted = imageLook?.medium === 'painting'
  const framing = painted
    ? referenced
      ? PAINTED_VIEW_FRAMING[view]
      : PAINTED_FIRST_PLATE_FRAMING
    : referenced
      ? VIEW_FRAMING[view]
      : FIRST_PLATE_FRAMING
  // A compass view of a plated set is shot from the middle of the opposite
  // wall, so the camera sentence and the plates nearest it travel (Task 10).
  const camera =
    referenced && view !== 'detail'
      ? {
          facing: view,
          position: `the middle of the ${OPPOSITE_DIRECTION[view]} wall, at eye level`,
          // 35mm, as the contact sheet's panels are (decision 287).
          lens: '35mm',
        }
      : undefined
  return {
    type: 'still',
    coversText: set.name,
    description: set.look,
    shotSize: view === 'detail' ? 'close' : 'wide',
    motion: { kind: 'static' },
    transition: 'cut',
    ...(referenced ? { set: set.name } : {}),
    ...(camera ? { camera } : {}),
    // A plate is the room, not a scene in it: people belong to the stills.
    // The assembler adds the photograph line and strips anchors before this
    // ever reaches a model (decision 287); this brief carries the scene alone.
    // The look draws the first plate only (spec 5.2, 7.3): once a camera
    // stands in for it, `describeCamera` already says what the room holds,
    // and the look repeated furniture the camera sentence never put in frame.
    prompt: `${set.name}, empty of people: ${framing}.${camera ? '' : ` ${set.look}`}`.trim(),
    negativePrompt: 'people, figures',
  }
}

/**
 * The brief a set's occupied view is drawn from (decision 549): the room from
 * the north viewpoint with its occupants in it, so every later still of the
 * room can be given the same faces. It names the set, and the north plate
 * travels as the facing wall, as for any compass view. It never sets
 * `occupants: true`: the view is the source of the faces, not a consumer.
 * Generated as kind 'occupied' (assembled like a still, bought like a plate).
 */
export function occupiedViewBrief(
  set: Pick<ProjectSet, 'name' | 'look' | 'plates' | 'occupants'>,
  imageLook?: ImageLook,
): StillBrief {
  const painted = imageLook?.medium === 'painting'
  const people = parseOccupants(set.occupants)
    .map((occupant) => `${occupant.label}, ${occupant.look}`)
    .join('; ')
  const framing = painted
    ? 'a wide view of the whole room facing north'
    : 'a wide photograph of the whole room facing north'
  return {
    type: 'still',
    coversText: set.name,
    description: set.look,
    shotSize: 'wide',
    motion: { kind: 'static' },
    transition: 'cut',
    set: set.name,
    camera: { facing: 'north', position: 'the middle of the south wall, at eye level' },
    prompt: `${set.name}, with the people who belong in it: ${framing}. In the room: ${people}. Each stands or sits where the room puts them, every face visible to the camera, and nobody else is in the room.`,
    negativePrompt: 'extra people, crowd',
  }
}

/**
 * The camera sentence and what it sees (decision 275, amended 287): where
 * the camera stands, then the inventory lines for the wall in frame, the
 * walls at the edges, the centre and the light. Stated positively, so the
 * model is given the new picture to make rather than an old one to avoid.
 * The wall behind the camera, and the rest of the room's own inventory, are
 * never named (decision 287): a named thing is drawn, and naming what the
 * lens cannot see is how an extra desk got into a still.
 */
/**
 * How much of the room a shot shows (live run 5, 2026-09-24): an 85mm close
 * shot given the whole inventory (the wall ahead, both edges, the table)
 * came back as a wide view of the room with the subject small. A brief's
 * shot size decides; without one, a lens of 70mm or longer reads as close.
 */
type Framing = 'wide' | 'medium' | 'close'

function framingOf(shotSize: ShotSize | undefined, lens: string | undefined): Framing {
  if (shotSize === 'close' || shotSize === 'macro') return 'close'
  if (shotSize === 'medium') return 'medium'
  if (shotSize !== undefined) return 'wide'
  const mm = Number(/(\d+)\s?mm/.exec(lens ?? '')?.[1])
  return Number.isFinite(mm) && mm >= 70 ? 'close' : 'wide'
}

/**
 * The framing, said first (live run 6, 2026-09-24): stated at the end of the
 * prompt, "a close shot" lost to a wide opening sentence and a wide reference
 * plate. A still with a camera now opens with how tight it is; a wide shot
 * needs no lead. Every still gets it now, with or without a set (decision
 * 287); it is a sentence of its own because the camera sentence follows it.
 */
export function framingLead(
  camera: SetCamera | undefined,
  shotSize?: ShotSize,
  imageLook?: ImageLook,
): string {
  const framing = framingOf(shotSize, camera?.lens)
  if (framing === 'close') {
    if (imageLook?.medium === 'painting') {
      return 'A close shot: the subject fills most of the frame, the background soft.'
    }
    return 'A close shot: the subject fills most of the frame, the background soft and out of focus.'
  }
  if (framing === 'medium') return 'A medium shot: the subject from the waist up.'
  return ''
}

/** Where each compass direction falls for a camera facing one way. */
const FRAME_SIDE: Record<SetPlateDirection, Record<SetPlateDirection, string>> = {
  north: {
    north: 'ahead',
    east: "to the camera's right",
    south: 'behind the camera',
    west: "to the camera's left",
  },
  east: {
    east: 'ahead',
    south: "to the camera's right",
    west: 'behind the camera',
    north: "to the camera's left",
  },
  south: {
    south: 'ahead',
    west: "to the camera's right",
    north: 'behind the camera',
    east: "to the camera's left",
  },
  west: {
    west: 'ahead',
    north: "to the camera's right",
    east: 'behind the camera',
    south: "to the camera's left",
  },
}

/**
 * The light line with each compass word placed in the frame (live run 13,
 * 2026-09-25): "daylight from the west windows" means nothing to a model that
 * does not know where west is, and naming the window wall itself pulled it in
 * behind a close subject.
 */
function orientLight(light: string, facing: SetPlateDirection): string {
  return light.replace(
    /\b(north|east|south|west)\b/gi,
    (word) => `${word} (${FRAME_SIDE[facing][word.toLowerCase() as SetPlateDirection]})`,
  )
}

/** A lens as a width in words, for a painting, which has no lens: under 30 wide, 30 to 60 medium, over 60 close. */
function viewWidth(lens: string | undefined): string {
  const mm = Number.parseFloat(/^\s*(\d+(?:\.\d+)?)/.exec(lens ?? '')?.[1] ?? '')
  if (!Number.isFinite(mm)) return 'a view'
  if (mm < 30) return 'a wide view'
  if (mm <= 60) return 'a medium view'
  return 'a close view'
}

export function describeCamera(
  camera: SetCamera,
  layout: string,
  shotSize?: ShotSize,
  imageLook?: ImageLook,
): string {
  const painted = imageLook?.medium === 'painting'
  const lens = camera.lens ? `, ${camera.lens}` : ''
  const sentences = [
    painted
      ? `The viewpoint is at ${camera.position}, facing ${camera.facing}, ${viewWidth(camera.lens)}.`
      : `The camera stands at ${camera.position}, facing ${camera.facing}${lens}.`,
  ]
  const view = layoutView(parseLayout(layout), camera.facing)
  const framing = framingOf(shotSize, camera.lens)
  const light = view.light
    ? `The room's own light: ${orientLight(view.light, camera.facing)}.`
    : null
  // A close shot orients by its light alone: naming a side wall's contents
  // pulled that wall in behind the subject (live run 13).
  if (framing === 'close') {
    if (view.inFrame)
      sentences.push(`Behind, soft${painted ? '' : ' and out of focus'}: ${view.inFrame}.`)
    if (light) sentences.push(light)
    return sentences.join(' ')
  }
  // Which wall stands on which side (live run 10): without it the room came
  // back mirrored, its windows on the wrong side.
  if (framing === 'medium') {
    if (view.inFrame) sentences.push(`Ahead, beyond the subject: ${view.inFrame}.`)
    if (view.left) sentences.push(`To the camera's left: ${view.left}.`)
    if (view.right) sentences.push(`To the camera's right: ${view.right}.`)
    if (light) sentences.push(light)
    return sentences.join(' ')
  }
  if (view.inFrame) sentences.push(`In frame: ${view.inFrame}.`)
  if (view.left) sentences.push(`Frame left: ${view.left}.`)
  if (view.right) sentences.push(`Frame right: ${view.right}.`)
  if (view.centre) sentences.push(`Centre: ${view.centre}.`)
  if (light) sentences.push(light)
  // The wall behind the camera and the room's other lines are never named
  // (decision 287): a named thing is drawn, and the extra desk came from
  // naming furniture the lens could not see. An inventory with no wall
  // labels is kept, since it is all the room text there is.
  const labelled = view.inFrame ?? view.left ?? view.right ?? view.centre ?? view.light
  if (!labelled && view.rest) sentences.push(`The room: ${view.rest.replace(/\.$/, '')}.`)
  return sentences.join(' ')
}

/**
 * Every photo a set card shows, keyed by content hash: the plates and the
 * occupied view (decision 549). The card looks the occupied view up in the
 * same map, so a map built from the plates alone leaves it blank.
 */
export async function presignSetPlateUrls(
  sets: readonly Pick<ProjectSet, 'plates' | 'occupiedPlate'>[],
  presign: (r2Key: string) => Promise<string>,
): Promise<Record<string, string>> {
  const urls: Record<string, string> = {}
  for (const set of sets) {
    const plates = [...set.plates, ...(set.occupiedPlate ? [set.occupiedPlate] : [])]
    for (const plate of plates) urls[plate.contentHash] = await presign(plate.r2Key)
  }
  return urls
}
