import { timelineDurationMs } from '@boom-busters/schemas'
import type { ShortFormat, Timeline } from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { compileShortMaster } from './point'
import { pointFixtureInput } from './point.fixture'
import { checkShortRules } from './point-rules'
import type { RuleFinding } from './point-rules'

const BASE_NEW_IMAGES = 2

function clean() {
  const input = pointFixtureInput()
  return {
    timeline: compileShortMaster(input),
    paragraphs: input.paragraphs.map((p) => ({ text: p.text, phase: p.phase })),
    newImageCount: BASE_NEW_IMAGES,
  }
}

/**
 * Lengthen (or shorten) one narration paragraph and move the later ones with it.
 * The last picture moves too, so the Short still ends its hold after the words.
 */
function stretch(timeline: Timeline, index: number, extraMs: number): Timeline {
  const copy = structuredClone(timeline)
  copy.narration.forEach((segment, i) => {
    if (i === index) segment.durationMs += extraMs
    if (i > index) segment.startMs += extraMs
  })
  copy.slots.at(-1)!.startMs += extraMs
  return copy
}

function only(findings: RuleFinding[], rule: RuleFinding['rule']): RuleFinding {
  expect(findings.map((f) => f.rule)).toEqual([rule])
  return findings[0]!
}

describe('checkShortRules', () => {
  it('finds nothing in the fixture Short', () => {
    expect(checkShortRules(clean())).toEqual([])
  })

  it('flags too many words, with the count', () => {
    const base = clean()
    const extra = ' ' + Array.from({ length: 18 }, () => 'more').join(' ')
    const paragraphs = base.paragraphs.map((p) =>
      p.phase === 'resolution' ? { ...p, text: p.text + extra } : p,
    )
    // 126 words cannot be voiced inside the phase limits at 170 a minute, so
    // the pace is flagged too; the count is what this case reads.
    const words = checkShortRules({ ...base, paragraphs }).filter((f) => f.rule === 'words')
    expect(words).toHaveLength(1)
    expect(words[0]!.message).toBe('The script is 126 words; the rule book wants 95 to 125')
  })

  it('flags too few words, with the count', () => {
    const base = clean()
    const paragraphs = base.paragraphs.map((p) =>
      p.phase === 'delivery' ? { ...p, text: 'Only a few words here.' } : p,
    )
    const words = checkShortRules({ ...base, paragraphs }).filter((f) => f.rule === 'words')
    expect(words).toHaveLength(1)
    expect(words[0]!.message).toContain('words')
  })

  it('flags a runtime over the limit', () => {
    const base = clean()
    // A Short that ends past 55 s (decision 500); its bridge runs long too.
    const findings = checkShortRules({ ...base, timeline: stretch(base.timeline, 4, 15_000) })
    const runtime = findings.filter((f) => f.rule === 'runtime')
    expect(runtime).toHaveLength(1)
    expect(runtime[0]!.message).toBe('The Short runs 58.5 s; the rule book wants 35 s to 55 s')
  })

  it('flags a runtime under the limit', () => {
    const base = clean()
    const timeline = stretch(base.timeline, 2, -8700)
    // The earlier pictures still sit on the old clock; the last one alone follows the words.
    timeline.slots = timeline.slots.slice(-1)
    const findings = checkShortRules({ ...base, timeline })
    const runtime = findings.filter((f) => f.rule === 'runtime')
    expect(runtime).toHaveLength(1)
    expect(runtime[0]!.message).toContain('34.8 s')
  })

  it('flags narration that is too slow', () => {
    const base = clean()
    // Nine words fewer over the same voiced time; a longer take would run late.
    const paragraphs = base.paragraphs.map((p) =>
      p.phase === 'delivery' ? { ...p, text: p.text.split(' ').slice(0, -9).join(' ') } : p,
    )
    const finding = only(checkShortRules({ ...base, paragraphs }), 'pace')
    expect(finding.message).toContain('148 words a minute')
  })

  it('flags narration that is too fast', () => {
    const base = clean()
    const extra = ' ' + Array.from({ length: 8 }, () => 'more').join(' ')
    const paragraphs = base.paragraphs.map((p) =>
      p.phase === 'delivery' ? { ...p, text: p.text + extra } : p,
    )
    const finding = only(checkShortRules({ ...base, paragraphs }), 'pace')
    expect(finding.message).toContain('173 words a minute')
  })

  it('flags a phase that runs past its done-by time', () => {
    const base = clean()
    const finding = only(
      checkShortRules({
        ...base,
        // The hook runs long; the stakes give the time back, so only the hook is late.
        timeline: stretch(stretch(base.timeline, 0, 1100), 1, -1100),
      }),
      'phase-timing',
    )
    expect(finding.phase).toBe('hook')
    expect(finding.message).toBe('The hook runs 3.7 s; the rule book wants it done by 3.6 s')
  })

  it('flags a shot that holds too long', () => {
    const base = clean()
    const timeline = structuredClone(base.timeline)
    timeline.slots[3]!.durationMs = 5300
    const finding = only(checkShortRules({ ...base, timeline }), 'shot-length')
    expect(finding.shotIndex).toBe(3)
    expect(finding.message).toContain('5.3 s')
  })

  it('flags a shot that is too brief', () => {
    const base = clean()
    const timeline = structuredClone(base.timeline)
    timeline.slots[2]!.durationMs = 1000
    const finding = only(checkShortRules({ ...base, timeline }), 'shot-length')
    expect(finding.shotIndex).toBe(2)
    expect(finding.message).toContain('1.0 s')
  })

  it('lets a chart card hold to 6 s but not beyond', () => {
    const base = clean()
    const chart = base.timeline.slots.findIndex((slot) => slot.type === 'chart')
    expect(chart).toBeGreaterThan(0)
    const ok = structuredClone(base.timeline)
    ok.slots[chart]!.durationMs = 5500
    expect(checkShortRules({ ...base, timeline: ok })).toEqual([])
    const long = structuredClone(base.timeline)
    long.slots[chart]!.durationMs = 6100
    const finding = only(checkShortRules({ ...base, timeline: long }), 'shot-length')
    expect(finding.shotIndex).toBe(chart)
    expect(finding.message).toContain('6.1 s')
  })

  it('does not hold the last shot to the minimum', () => {
    const base = clean()
    const timeline = structuredClone(base.timeline)
    timeline.slots[timeline.slots.length - 1]!.durationMs = 500
    expect(checkShortRules({ ...base, timeline })).toEqual([])
  })

  it('flags a hook shot with no punch-in by 1.2 s', () => {
    const base = clean()
    const timeline = structuredClone(base.timeline)
    // The fixture has a later punch (not in the first 1.2 s); it must not count.
    timeline.slots[0]!.motion = { kind: 'static' }
    expect(timeline.slots.some((s, i) => i > 0 && s.motion.kind === 'punch')).toBe(true)
    const finding = only(checkShortRules({ ...base, timeline }), 'hook-punch')
    expect(finding.message).toContain('1.2 s')
  })

  it('asks for no punch-in when the hook is drawn, which is never zoomed (decision 588)', () => {
    const base = clean()
    const timeline = structuredClone(base.timeline)
    const chart = timeline.slots.find((slot) => slot.type === 'chart')!
    timeline.slots[0] = {
      ...timeline.slots[0]!,
      type: 'chart',
      payload: chart.payload,
      motion: { kind: 'static' },
    }
    expect(checkShortRules({ ...base, timeline }).filter((f) => f.rule === 'hook-punch')).toEqual(
      [],
    )
  })

  it('flags a bridge that runs long', () => {
    const base = clean()
    const finding = only(
      checkShortRules({ ...base, timeline: stretch(base.timeline, 4, 500) }),
      'bridge-length',
    )
    expect(finding.phase).toBe('bridge')
    expect(finding.message).toBe('The bridge runs 4.2 s; the rule book wants 1.5 s to 4 s')
  })

  it('flags a bridge that is too short', () => {
    const base = clean()
    // The delivery takes the bridge's time, so the pace stays in range.
    const timeline = stretch(stretch(base.timeline, 2, 2300), 4, -2300)
    const finding = only(checkShortRules({ ...base, timeline }), 'bridge-length')
    expect(finding.message).toContain('1.4 s')
  })

  it('flags a dissolve', () => {
    const base = clean()
    const timeline = structuredClone(base.timeline)
    timeline.slots[5]!.transition = 'dissolve'
    const finding = only(checkShortRules({ ...base, timeline }), 'transition')
    expect(finding.shotIndex).toBe(5)
    expect(finding.message).toContain('dissolve')
  })

  it('flags too many new images', () => {
    const base = clean()
    const finding = only(checkShortRules({ ...base, newImageCount: 5 }), 'new-images')
    expect(finding.message).toContain('5 new images')
  })

  it('never throws on an empty Short', () => {
    const base = clean()
    const timeline = { ...structuredClone(base.timeline), narration: [], slots: [] }
    expect(() => checkShortRules({ timeline, paragraphs: [], newImageCount: 0 })).not.toThrow()
  })
})

describe('checkShortRules new-image caps by mode', () => {
  const newFindings = (extra: object) =>
    checkShortRules({ ...clean(), ...extra } as Parameters<typeof checkShortRules>[0]).filter(
      (f) => f.rule === 'new-images',
    )

  it('counts stills and graphics against their own caps in new mode', () => {
    expect(newFindings({ pictures: 'new', newImageCount: 8, newGraphicCount: 3 })).toEqual([])
    expect(newFindings({ pictures: 'new', newImageCount: 9, newGraphicCount: 0 })).toHaveLength(1)
    expect(newFindings({ pictures: 'new', newImageCount: 0, newGraphicCount: 4 })).toHaveLength(1)
  })

  it("keeps today's check without a mode", () => {
    expect(newFindings({ newImageCount: 5 })).toHaveLength(1)
    expect(newFindings({ pictures: 'film', newImageCount: 4 })).toEqual([])
  })
})

describe('checkShortRules for a Graphics only Short', () => {
  const of = (extra: object, rule: string) =>
    checkShortRules({ ...clean(), ...extra } as Parameters<typeof checkShortRules>[0]).filter(
      (f) => f.rule === rule,
    )

  it('names every shot that is not a graphic, and only in this mode', () => {
    const base = clean()
    const drawn = base.timeline.slots.map((slot) => slot.payload.kind === 'graphic-code')
    const findings = of({ pictures: 'graphics' }, 'graphics-only')
    expect(findings.map((f) => f.shotIndex)).toEqual(
      drawn.flatMap((isGraphic, index) => (isGraphic ? [] : [index])),
    )
    expect(findings.length).toBeGreaterThan(0)
    expect(findings[0]!.message).toMatch(
      /^Shot \d+ is an? [a-z]+, not a graphic; this Short is Graphics only$/,
    )
    expect(of({ pictures: 'new' }, 'graphics-only')).toEqual([])
    expect(of({}, 'graphics-only')).toEqual([])
  })

  it('allows eight graphics and flags a ninth', () => {
    expect(of({ pictures: 'graphics', newGraphicCount: 8 }, 'new-images')).toEqual([])
    const [finding, ...rest] = of({ pictures: 'graphics', newGraphicCount: 9 }, 'new-images')
    expect(rest).toEqual([])
    expect(finding!.message).toBe(
      'The Short has 9 graphics; the rule book allows 8 in a Graphics only Short',
    )
  })
})

describe('checkShortRules and the hold at the end', () => {
  it('counts the hold in the runtime and not in the phases or the pace', () => {
    const base = clean()
    // The words end at 54.8 s; the hold takes the Short past 55 s.
    const findings = checkShortRules({ ...base, timeline: studyTimeline({ endMs: 55_300 }) })
    expect(findings.find((f) => f.rule === 'runtime')!.message).toContain('55.3 s')
    const bridge = findings.find((f) => f.rule === 'phase-timing' && f.phase === 'bridge')
    expect(bridge!.message).toContain('54.8 s')
  })

  it('does not count the hold against the last shot’s longest time', () => {
    const base = clean()
    const timeline = structuredClone(base.timeline)
    timeline.slots.at(-1)!.durationMs = 5_500
    expect(checkShortRules({ ...base, timeline }).filter((f) => f.rule === 'shot-length')).toEqual(
      [],
    )
    timeline.slots.at(-1)!.durationMs = 5_600
    timeline.slots.at(-1)!.startMs -= 100
    expect(checkShortRules({ ...base, timeline }).map((f) => f.rule)).toContain('shot-length')
  })
})

/** The fixture Short with its last take stretched until the Short ends at `endMs`. */
function studyTimeline({ endMs }: { endMs: number }): Timeline {
  const { timeline } = clean()
  return stretch(timeline, 4, endMs - timelineDurationMs(timeline))
}

describe('checkShortRules by format', () => {
  const of = (timeline: Timeline, format: ShortFormat | undefined) =>
    checkShortRules({ ...clean(), timeline, ...(format ? { format } : {}) })

  it('judges a study’s runtime by its own window', () => {
    const rules = (format: ShortFormat | undefined) =>
      of(studyTimeline({ endMs: 58_000 }), format).map((f) => f.rule)
    expect(rules('study')).not.toContain('runtime')
    expect(rules(undefined)).toContain('runtime')
  })

  it('names a late part and a long last part by the format’s labels', () => {
    const late = of(stretch(clean().timeline, 1, 15_000), 'study')
    expect(late.find((f) => f.rule === 'phase-timing' && f.phase === 'stakes')!.message).toBe(
      '"Why they asked" runs 25.0 s; the rule book wants it done by 24 s',
    )
    const long = of(stretch(clean().timeline, 4, 12_000), 'study')
    expect(long.find((f) => f.rule === 'bridge-length')!.message).toBe(
      '"What it means" runs 15.7 s; the rule book wants 5 s to 14 s',
    )
  })
})
