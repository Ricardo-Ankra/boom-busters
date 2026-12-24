import sharp from 'sharp'

/**
 * Cutting off the frame a picture model draws round a picture (decision 569).
 *
 * Asked for a painted still or plate, Gemini now and then hands back the
 * picture mounted like a print: a white margin of about 1% all round, then a
 * thin black rule, then the scene. The margin is even on all four sides,
 * so the model drew it; no crop of ours made it. A set's contact sheet asks
 * for white gutters, and the cutter keeps any rule a panel was drawn inside,
 * or a strip where one gutter ran wider than its neighbour, so the plate goes
 * on to teach every still of the set a frame.
 *
 * The frame is found, never guessed: a still is trimmed only when white paper
 * runs along all four edges (a pale sky or a white wall reaches one or two),
 * and nothing deeper than `MAX_DEPTH` of a side counts as a mount. The trimmed
 * picture is cropped back to its own shape and scaled back to its own size, so
 * the width and height on its asset row stay true.
 */

/** A line (a whole row or column) this bright on average, and nowhere darker than `PAPER_MIN`, is paper. */
const PAPER_MEAN = 240
const PAPER_MIN = 200
/** A line this dark on average is the rule. The sample's rule measured 19 to 51; its scene edge 136. */
const INK = 80
/** Lines between paper and rule, or rule and scene, softened by anti-aliasing. */
const BLEND = 3
/** A rule thicker than this is a dark scene, not a rule. */
const MAX_RULE = 12
/** Lines cut past the frame, so no anti-aliased trace of it stays. */
const INSET = 2
/** A frame deeper than this share of its side is something else: leave the picture alone. */
const MAX_DEPTH = 0.06

type Side = 'top' | 'right' | 'bottom' | 'left'
const SIDES: readonly Side[] = ['top', 'right', 'bottom', 'left']

interface Lines {
  /** Mean and minimum luminance of the `index`th line in from `side`. */
  mean(side: Side, index: number): number
  min(side: Side, index: number): number
  /** How many lines deep a side runs: the height for top and bottom, the width for the others. */
  count(side: Side): number
}

async function linesOf(bytes: Buffer): Promise<{ lines: Lines; width: number; height: number }> {
  const { data, info } = await sharp(bytes).greyscale().raw().toBuffer({ resolveWithObject: true })
  const { width, height, channels } = info
  const rowMean = new Float64Array(height)
  const rowMin = new Float64Array(height).fill(255)
  const colMean = new Float64Array(width)
  const colMin = new Float64Array(width).fill(255)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const value = data[(y * width + x) * channels]!
      rowMean[y] = rowMean[y]! + value
      colMean[x] = colMean[x]! + value
      if (value < rowMin[y]!) rowMin[y] = value
      if (value < colMin[x]!) colMin[x] = value
    }
  }
  for (let y = 0; y < height; y += 1) rowMean[y] = rowMean[y]! / width
  for (let x = 0; x < width; x += 1) colMean[x] = colMean[x]! / height
  const at = (side: Side, index: number): { array: 'row' | 'col'; i: number } =>
    side === 'top'
      ? { array: 'row', i: index }
      : side === 'bottom'
        ? { array: 'row', i: height - 1 - index }
        : side === 'left'
          ? { array: 'col', i: index }
          : { array: 'col', i: width - 1 - index }
  return {
    width,
    height,
    lines: {
      mean(side, index) {
        const { array, i } = at(side, index)
        return (array === 'row' ? rowMean : colMean)[i]!
      },
      min(side, index) {
        const { array, i } = at(side, index)
        return (array === 'row' ? rowMin : colMin)[i]!
      },
      count: (side) => (side === 'top' || side === 'bottom' ? height : width),
    },
  }
}

/** What frames one side: lines of paper from the edge, then how deep the cut goes to clear a rule too. */
function frameOf(lines: Lines, side: Side): { paper: number; depth: number } | null {
  const limit = Math.floor(lines.count(side) * MAX_DEPTH)
  let paper = 0
  while (
    paper <= limit &&
    lines.mean(side, paper) >= PAPER_MEAN &&
    lines.min(side, paper) >= PAPER_MIN
  ) {
    paper += 1
  }
  // White past the limit is not a mount: a blank, a vignette or a white scene.
  if (paper > limit) return null

  // A rule: within a few blended lines of the paper, a run of ink that ends.
  let at = paper
  while (at < paper + BLEND && lines.mean(side, at) > INK) at += 1
  let rule = 0
  while (rule <= MAX_RULE && lines.mean(side, at + rule) <= INK) rule += 1
  const ruled = rule > 0 && rule <= MAX_RULE
  const end = ruled ? at + rule : paper
  if (end === 0) return { paper: 0, depth: 0 }
  // Past the rule's own blended edge as well as the inset.
  let depth = end
  if (ruled) {
    while (depth < end + BLEND && lines.mean(side, depth) < lines.mean(side, depth + 1) - 30) {
      depth += 1
    }
  }
  depth += INSET
  return depth > limit + MAX_RULE + 2 * BLEND + INSET ? null : { paper, depth }
}

/**
 * The picture with its drawn frame cut off, at its own size and in its own
 * format, or null when it has none.
 *
 * A still needs paper on all four sides. A panel cut from a contact sheet
 * (`panel`) is trimmed on any side that shows paper or a rule, since each of
 * its edges was a gutter or the sheet's edge and any frame there is left over.
 *
 * Bytes it cannot read come back as null too: the picture is already paid
 * for, and an untrimmed one is worth more than a failed step.
 */
export async function trimDrawnFrame(
  bytes: Buffer,
  options: { panel?: boolean } = {},
): Promise<Buffer | null> {
  try {
    return await trim(bytes, options)
  } catch {
    return null
  }
}

async function trim(bytes: Buffer, options: { panel?: boolean }): Promise<Buffer | null> {
  const { lines, width, height } = await linesOf(bytes)
  const frames = SIDES.map((side) => frameOf(lines, side))
  if (frames.some((frame) => frame === null)) return null
  const found = frames as { paper: number; depth: number }[]

  const framed = options.panel
    ? found.some((frame) => frame.depth > 0)
    : found.every((frame) => frame.paper >= 2)
  if (!framed) return null

  const [top, right, bottom, left] = found.map((frame) => frame.depth) as [
    number,
    number,
    number,
    number,
  ]
  let boxWidth = width - left - right
  let boxHeight = height - top - bottom
  if (boxWidth < width / 2 || boxHeight < height / 2) return null

  // Back to the picture's own shape, centred in what is left.
  let boxLeft = left
  let boxTop = top
  if (boxWidth / boxHeight > width / height) {
    const fitted = Math.round((boxHeight * width) / height)
    boxLeft += Math.floor((boxWidth - fitted) / 2)
    boxWidth = fitted
  } else {
    const fitted = Math.round((boxWidth * height) / width)
    boxTop += Math.floor((boxHeight - fitted) / 2)
    boxHeight = fitted
  }

  const { format } = await sharp(bytes).metadata()
  return sharp(bytes)
    .extract({ left: boxLeft, top: boxTop, width: boxWidth, height: boxHeight })
    .resize({ width, height, fit: 'fill' })
    .toFormat(format === 'jpeg' || format === 'webp' ? format : 'png')
    .toBuffer()
}
