import sharp, { type OverlayOptions } from 'sharp'
import { describe, expect, it } from 'vitest'
import { trimDrawnFrame } from './picture-frame'

/**
 * A picture of `width` x `height`: a mid-tone scene with a light band and a
 * dark band through it, so it is not one flat colour, optionally mounted the
 * way the model mounts one (decision 569): `paper` px of white all round, then
 * a `keyline` px black rule, then the scene. `sides` limits the paper to some
 * edges, the scene running to the rest.
 */
async function picture(options: {
  width?: number
  height?: number
  paper?: number
  keyline?: number
  sides?: readonly ('top' | 'right' | 'bottom' | 'left')[]
  format?: 'png' | 'jpeg'
}): Promise<Buffer> {
  const {
    width = 640,
    height = 360,
    paper = 0,
    keyline = 0,
    sides = ['top', 'right', 'bottom', 'left'],
    format = 'png',
  } = options
  const at = (side: 'top' | 'right' | 'bottom' | 'left') => (sides.includes(side) ? paper : 0)
  const inset = {
    top: at('top') + (at('top') > 0 ? keyline : 0),
    right: at('right') + (at('right') > 0 ? keyline : 0),
    bottom: at('bottom') + (at('bottom') > 0 ? keyline : 0),
    left: at('left') + (at('left') > 0 ? keyline : 0),
  }
  const sw = width - inset.left - inset.right
  const sh = height - inset.top - inset.bottom
  const scene = await sharp({
    create: { width: sw, height: sh, channels: 3, background: { r: 150, g: 120, b: 90 } },
  })
    .composite([
      {
        input: await sharp({
          create: {
            width: Math.floor(sw / 3),
            height: sh,
            channels: 3,
            background: { r: 230, g: 220, b: 200 },
          },
        })
          .png()
          .toBuffer(),
        left: Math.floor(sw / 2),
        top: 0,
      },
      {
        input: await sharp({
          create: {
            width: sw,
            height: Math.floor(sh / 5),
            channels: 3,
            background: { r: 60, g: 50, b: 40 },
          },
        })
          .png()
          .toBuffer(),
        left: 0,
        top: Math.floor(sh / 2),
      },
    ])
    .png()
    .toBuffer()
  const rule = { r: 20, g: 20, b: 20 }
  const layers: OverlayOptions[] = []
  if (keyline > 0 && paper > 0) {
    // The rule is a rectangle behind the scene, showing round it on the papered sides.
    const rl = Math.max(0, inset.left - keyline)
    const rt = Math.max(0, inset.top - keyline)
    layers.push({
      input: await sharp({
        create: {
          width: width - rl - Math.max(0, inset.right - keyline),
          height: height - rt - Math.max(0, inset.bottom - keyline),
          channels: 3,
          background: rule,
        },
      })
        .png()
        .toBuffer(),
      left: rl,
      top: rt,
    })
  }
  layers.push({ input: scene, left: inset.left, top: inset.top })
  return sharp({ create: { width, height, channels: 3, background: { r: 254, g: 254, b: 254 } } })
    .composite(layers)
    .toFormat(format)
    .toBuffer()
}

/** Mean luminance of one edge line of a picture: row 0, the last row, column 0 or the last column. */
async function edgeMeans(bytes: Buffer): Promise<number[]> {
  const { data, info } = await sharp(bytes).greyscale().raw().toBuffer({ resolveWithObject: true })
  const { width: w, height: h, channels: c } = info
  const px = (x: number, y: number) => data[(y * w + x) * c]!
  const row = (y: number) => [...Array(w).keys()].reduce((sum, x) => sum + px(x, y), 0) / w
  const col = (x: number) => [...Array(h).keys()].reduce((sum, y) => sum + px(x, y), 0) / h
  return [row(0), col(w - 1), row(h - 1), col(0)]
}

describe('trimDrawnFrame', () => {
  it('cuts a white mount and its black keyline off, back at the same size', async () => {
    const framed = await picture({ width: 1344, height: 756, paper: 13, keyline: 4 })
    const trimmed = await trimDrawnFrame(framed)
    expect(trimmed).not.toBeNull()
    const meta = await sharp(trimmed!).metadata()
    expect([meta.width, meta.height]).toEqual([1344, 756])
    for (const mean of await edgeMeans(trimmed!)) {
      // Scene, never paper (254) or rule (20).
      expect(mean).toBeGreaterThan(60)
      expect(mean).toBeLessThan(235)
    }
  })

  it('cuts a white mount that has no keyline', async () => {
    const trimmed = await trimDrawnFrame(await picture({ paper: 10 }))
    expect(trimmed).not.toBeNull()
    for (const mean of await edgeMeans(trimmed!)) expect(mean).toBeLessThan(235)
  })

  it('keeps a JPEG a JPEG', async () => {
    const trimmed = await trimDrawnFrame(await picture({ paper: 10, keyline: 3, format: 'jpeg' }))
    expect((await sharp(trimmed!).metadata()).format).toBe('jpeg')
  })

  it('leaves a picture that runs to its edges alone', async () => {
    expect(await trimDrawnFrame(await picture({}))).toBeNull()
  })

  it('leaves a picture alone when the white reaches only some of its edges', async () => {
    // A pale sky along the top and a white wall at one side are scenes, not mounts.
    expect(await trimDrawnFrame(await picture({ paper: 12, sides: ['top', 'left'] }))).toBeNull()
    expect(
      await trimDrawnFrame(await picture({ paper: 12, sides: ['top', 'left', 'right'] })),
    ).toBeNull()
  })

  it('leaves bytes it cannot read alone, so a bought picture is never lost to the trim', async () => {
    expect(await trimDrawnFrame(Buffer.from('not an image'))).toBeNull()
  })

  it('leaves a picture alone when the white is too deep to be a mount', async () => {
    // A tenth of the height in white all round is a vignette or a blank, not a border to cut.
    expect(await trimDrawnFrame(await picture({ paper: 40 }))).toBeNull()
  })

  describe('a cut panel', () => {
    it('cuts white left on only one side of a panel', async () => {
      // An uneven sheet leaves a strip on the side where its gutter was wider.
      const strip = await picture({ paper: 9, sides: ['right'] })
      const trimmed = await trimDrawnFrame(strip, { panel: true })
      expect(trimmed).not.toBeNull()
      expect((await edgeMeans(trimmed!))[1]).toBeLessThan(235)
    })

    it('cuts a keyline the panel was drawn inside', async () => {
      // The cutter stops at the rule: white outside it is gone, the rule stays.
      const ruled = await picture({ paper: 6, keyline: 4 })
      const panel = await sharp(ruled)
        .extract({ left: 6, top: 6, width: 640 - 12, height: 360 - 12 })
        .png()
        .toBuffer()
      const trimmed = await trimDrawnFrame(panel, { panel: true })
      expect(trimmed).not.toBeNull()
      for (const mean of await edgeMeans(trimmed!)) expect(mean).toBeGreaterThan(60)
    })

    it('leaves a clean panel alone', async () => {
      expect(await trimDrawnFrame(await picture({}), { panel: true })).toBeNull()
    })
  })
})
