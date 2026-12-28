import { copyFileSync, existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { bundle } from '@remotion/bundler'
import { ensureBrowser, renderStill, selectComposition } from '@remotion/renderer'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'
import { beforeAll, describe, expect, it } from 'vitest'
import { FIXTURE_MASTER_CLOSING_RAISED_TIMELINE } from '../fixtures/timeline'
import { msToFrames } from '../lib/motion'
import { webpackOverride } from '../webpack-override'

/**
 * Frame snapshots (build spec section 13): every fixture composition renders
 * one representative still through the real pipeline — webpack bundle,
 * headless Chrome — and is compared against a committed golden PNG.
 *
 * The compare is perceptual, not byte-exact: Chrome rasterises fonts
 * differently across platforms, so goldens regenerated on Windows must still
 * pass on Linux CI. pixelmatch with a small allowed differing-pixel ratio
 * absorbs antialiasing while still catching a missing map, a wrong colour or
 * an unstyled headline. Stills render at 0.25 scale to keep goldens small.
 *
 * Regenerate after an intentional visual change: REGEN_GOLDEN=1 pnpm test
 */

const here = path.dirname(fileURLToPath(import.meta.url))
const goldenDir = path.join(here, 'golden')

interface SnapshotCase {
  id: string
  /** The golden's name, when one composition is pinned at more than one frame. */
  name?: string
  frame: number
  /** Text-heavy frames get more antialiasing headroom. */
  maxDiffRatio?: number
}

const CASES: SnapshotCase[] = [
  { id: 'KenBurnsImageFixture', frame: 75 },
  { id: 'ChartRevealLine', frame: 160, maxDiffRatio: 0.05 },
  // The bar chart is where the figures live (decision 254): frame 200 is past
  // the reveal, so both bars have arrived and both say their number.
  { id: 'ChartRevealBar', frame: 200, maxDiffRatio: 0.05 },
  { id: 'ChartRevealWaterfall', frame: 200, maxDiffRatio: 0.05 },
  // Two scales, two units, one chart (decision 259).
  { id: 'ChartRevealDualAxis', frame: 200, maxDiffRatio: 0.05 },
  { id: 'AnimatedMapFixture', frame: 200, maxDiffRatio: 0.05 },
  // Frame 60 is two seconds in: the clipping has settled and the marker has
  // finished its sweep (decision 257).
  { id: 'HeadlineCardWide', frame: 60, maxDiffRatio: 0.06 },
  { id: 'HeadlineCardTall', frame: 60, maxDiffRatio: 0.06 },
  // A composed graphic (decision 268, Plan B): frame 45 is 1.5 s in, every
  // element has entered and the figure has finished counting.
  { id: 'GraphicCardWide', frame: 45, maxDiffRatio: 0.06 },
  { id: 'GraphicCardTall', frame: 45, maxDiffRatio: 0.06 },
  // Graphics that move with the narration (decision 290): one staged scene at
  // three moments. 1.5 s: the first bar alone fills the width. 4 s: the second
  // bar has grown, the first is a quarter, and the first title is about to
  // leave. 8.5 s: the second title, the bars shifted to red, the camera in.
  {
    id: 'GraphicCardStagedWide',
    name: 'GraphicCardStagedWide-1500ms',
    frame: 45,
    maxDiffRatio: 0.06,
  },
  {
    id: 'GraphicCardStagedWide',
    name: 'GraphicCardStagedWide-4000ms',
    frame: 120,
    maxDiffRatio: 0.06,
  },
  {
    id: 'GraphicCardStagedWide',
    name: 'GraphicCardStagedWide-8500ms',
    frame: 255,
    maxDiffRatio: 0.06,
  },
  {
    id: 'GraphicCardStagedTall',
    name: 'GraphicCardStagedTall-8500ms',
    frame: 255,
    maxDiffRatio: 0.06,
  },
  // The designer's code (decision 295): frame 150 is 5 s into the 8 s slot.
  // The title is up, the figure landed on $4bn at 1.3 s, the underline under
  // it is a little past half its sweep, and the second line (in at 4 s) is up.
  { id: 'GraphicCodeWide', frame: 150, maxDiffRatio: 0.06 },
  { id: 'GraphicCodeTall', frame: 150, maxDiffRatio: 0.06 },
  // A painted channel's graphic on the paper ground (graphicGround 'paper'), a
  // light palette: fibre visible but quiet, the edges softly darker.
  { id: 'GraphicCodePaper', frame: 150, maxDiffRatio: 0.06 },
  // Frame 45 is 1.5 s in: the card has settled and the highlight's sweep has
  // finished (decision 284).
  { id: 'SocialPostWide', frame: 45, maxDiffRatio: 0.06 },
  { id: 'SocialPostTall', frame: 45, maxDiffRatio: 0.06 },
  { id: 'LowerThirdBar', frame: 60, maxDiffRatio: 0.06 },
  { id: 'ChapterCardFull', frame: 40, maxDiffRatio: 0.06 },
  { id: 'TitleCardFull', frame: 40, maxDiffRatio: 0.06 },
  // The picture card (decision 572): frame 100 is 3.3 s, every word in and the
  // highlighter across, before the fade out at 3.8 s.
  { id: 'ChapterCardPictureWide', frame: 100, maxDiffRatio: 0.06 },
  { id: 'ChapterCardPictureTall', frame: 100, maxDiffRatio: 0.06 },
  // The seal card (decision 587), settled: lines whole, words and ticks in.
  { id: 'ChapterCardSealWide', frame: 85, maxDiffRatio: 0.06 },
  { id: 'ChapterCardSealTall', frame: 85, maxDiffRatio: 0.06 },
  { id: 'KaraokeCaptionsWide', frame: 20, maxDiffRatio: 0.06 },
  { id: 'KaraokeCaptionsTall', frame: 20, maxDiffRatio: 0.06 },
  { id: 'DocumentaryMaster', frame: 200, maxDiffRatio: 0.06 },
  // Frame 190 ≈ 6.3 s: the clipped chart, a live caption word and the CTA
  // ending card all on screen at once — the Short's whole vocabulary.
  { id: 'ShortVertical', frame: 190, maxDiffRatio: 0.06 },
  { id: 'EndCtaFixture', frame: 60, maxDiffRatio: 0.06 },
  // The point Shorts' additions (spec 4.5, 4.6) on a 1080 x 1920 frame. Frame 9
  // is 300 ms: the punch has landed (250 ms). Frame 30 is 1 s: the arrow and
  // the badge have slid in, mid-pulse for the arrow.
  { id: 'PunchImageFixture', frame: 9, maxDiffRatio: 0.06 },
  { id: 'RelatedArrowFixture', frame: 30, maxDiffRatio: 0.06 },
  { id: 'SubscribeBadgeFixture', frame: 30, maxDiffRatio: 0.06 },
  // The real mount path: ShortVertical over the bridge timeline. Frame 120 is
  // 4 s: the punched, left-cropped still with both overlays (3 to 5 s) up.
  { id: 'ShortBridgeVertical', frame: 120, maxDiffRatio: 0.06 },
  // The point Short's end card (decisions 479, 481) on the real mount path.
  // Frame 95 is 3.17 s: the still half way into the frame. Frame 135 is 4.5 s:
  // the card settled, the landscape still whole in the 16:9 frame, the arrow
  // up. Frame 200 is 6.67 s: the portrait chart fitted whole inside the frame.
  { id: 'ShortEndCardVertical', frame: 95, maxDiffRatio: 0.06, name: 'ShortEndCardShrinking' },
  { id: 'ShortEndCardVertical', frame: 135, maxDiffRatio: 0.06 },
  { id: 'ShortEndCardVertical', frame: 200, maxDiffRatio: 0.06, name: 'ShortEndCardChart' },
  // The closing card, trimmed to the mark, the name and the prompt (decision 481).
  { id: 'FollowCardFixture', frame: 45, maxDiffRatio: 0.06 },
  // The film's closing card (decision 482) on the master's mount path. The
  // fixture's last word ends at 14 s; frame 423 is 14.1 s, the card half faded in
  // over the held shot, and frame 480 is 16 s, the card settled.
  { id: 'MasterClosingCard', frame: 423, maxDiffRatio: 0.06, name: 'MasterClosingCardFading' },
  { id: 'MasterClosingCard', frame: 480, maxDiffRatio: 0.06 },
  // The channel mark in the corner (decision 268): an image, not the wordmark.
  { id: 'WatermarkLogo', frame: 10, maxDiffRatio: 0.03 },
]

let serveUrl: string
let outDir: string

beforeAll(async () => {
  await ensureBrowser()
  outDir = mkdtempSync(path.join(tmpdir(), 'bb-snapshots-'))
  serveUrl = await bundle({ entryPoint: path.join(here, '..', 'studio.ts'), webpackOverride })
}, 300_000)

describe('composition snapshots', () => {
  for (const snapshot of CASES) {
    const name = snapshot.name ?? snapshot.id
    it(`${name} still matches its golden frame`, async () => {
      const composition = await selectComposition({ serveUrl, id: snapshot.id })
      const output = path.join(outDir, `${name}.png`)
      await renderStill({
        composition,
        serveUrl,
        output,
        frame: snapshot.frame,
        scale: 0.25,
      })

      const goldenPath = path.join(goldenDir, `${name}.png`)
      if (process.env['REGEN_GOLDEN'] === '1') {
        copyFileSync(output, goldenPath)
        return
      }

      expect(existsSync(goldenPath), `no golden for ${name} — run REGEN_GOLDEN=1 pnpm test`).toBe(
        true,
      )

      const actual = PNG.sync.read(readFileSync(output))
      const golden = PNG.sync.read(readFileSync(goldenPath))
      expect([actual.width, actual.height]).toEqual([golden.width, golden.height])

      const differing = pixelmatch(
        actual.data,
        golden.data,
        undefined,
        actual.width,
        actual.height,
        {
          threshold: 0.1,
        },
      )
      const ratio = differing / (actual.width * actual.height)
      expect(
        ratio,
        `${name} differs from its golden by ${(ratio * 100).toFixed(2)}% of pixels`,
      ).toBeLessThanOrEqual(snapshot.maxDiffRatio ?? 0.03)
    })
  }
})

/**
 * The designer's code stacks its own layers with `zIndex` (the house
 * exemplars do). Without a stacking boundary at the sandbox, a raised layer
 * paints over every overlay of the film, so the closing card looked see-through
 * with the last shot's text on top of it.
 */
describe("the designer's raised layers stay inside their slot", () => {
  async function magentaShare(frame: number): Promise<number> {
    const composition = await selectComposition({
      serveUrl,
      id: 'MasterClosingOverRaisedGraphic',
    })
    const output = path.join(outDir, `MasterClosingOverRaisedGraphic-${frame}.png`)
    await renderStill({ composition, serveUrl, output, frame, scale: 0.25 })
    const png = PNG.sync.read(readFileSync(output))
    let magenta = 0
    for (let i = 0; i < png.data.length; i += 4) {
      const [r, g, b] = [png.data[i]!, png.data[i + 1]!, png.data[i + 2]!]
      if (r > 200 && g < 60 && b > 200) magenta += 1
    }
    return magenta / (png.width * png.height)
  }

  const closing = FIXTURE_MASTER_CLOSING_RAISED_TIMELINE.overlays.find(
    (overlay) => overlay.kind === 'followCard',
  )!
  const lastSlot = FIXTURE_MASTER_CLOSING_RAISED_TIMELINE.slots.find(
    (slot) => slot.payload.kind === 'graphic-code',
  )!

  it('draws the raised graphic on its own shot', async () => {
    expect(await magentaShare(msToFrames(lastSlot.startMs + 500, 30))).toBeGreaterThan(0.5)
  })

  it('shows none of it once the closing card has settled over the hold', async () => {
    expect(await magentaShare(msToFrames(closing.startMs + 2000, 30))).toBe(0)
  })

  // Real type in a real browser: letters as wide as m and w once ran a title
  // into the engraved ring (decision 587), which an estimated width cannot show.
  for (const title of ['Mammoth mismanagement', 'WeWork, MMM, WMWM']) {
    it(`the seal card keeps "${title}" clear of its ring`, async () => {
      const base = await selectComposition({ serveUrl, id: 'ChapterCardSealWide' })
      const inputProps = { ...base.defaultProps, title }
      const composition = await selectComposition({ serveUrl, id: base.id, inputProps })
      const output = path.join(outDir, `seal-${title.length}.png`)
      await renderStill({ composition, serveUrl, output, frame: 85, scale: 0.5, inputProps })
      const { data, width } = PNG.sync.read(readFileSync(output))
      // The clear air, 964 to 1000 of 1920, beside the title; the ring starts at 1004.
      const bright: number[] = []
      for (let y = 100; y < 440; y += 1) {
        for (let x = 484; x < 500; x += 1) {
          if (data[(y * width + x) * 4]! > 90) bright.push(x)
        }
      }
      expect(bright).toEqual([])
    }, 120_000)
  }
})
