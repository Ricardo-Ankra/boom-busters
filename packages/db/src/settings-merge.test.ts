import {
  DEFAULT_SETTINGS,
  DEFAULT_WORKSPACE_SETTINGS,
  SettingsPatchSchema,
} from '@boom-busters/schemas'
import { describe, expect, it } from 'vitest'
import { mergeSettings, mergeWorkspaceSettings, normaliseSettings } from './settings-merge'

describe('mergeSettings', () => {
  it('leaves everything untouched for an empty patch', () => {
    expect(mergeSettings(DEFAULT_SETTINGS, {})).toEqual(DEFAULT_SETTINGS)
  })

  it('applies one motion field and keeps the rest of the identity (spec 2026-11-04)', () => {
    const merged = mergeSettings(
      DEFAULT_SETTINGS,
      SettingsPatchSchema.parse({ motion: { overshoot: 'none' } }),
    )
    expect(merged.motion.overshoot).toBe('none')
    expect(merged.motion.changeEveryMs).toBe(DEFAULT_SETTINGS.motion.changeEveryMs)
    expect(merged.motion.techniques).toEqual(DEFAULT_SETTINGS.motion.techniques)
  })

  it('refuses a motion patch that breaks the identity as a whole', () => {
    expect(() =>
      mergeSettings(DEFAULT_SETTINGS, SettingsPatchSchema.parse({ motion: { stillMaxMs: 1000 } })),
    ).toThrow(/still limit/)
  })

  it("sets and clears the channel's default music bed without touching the Brand Kit", () => {
    const set = mergeSettings(
      DEFAULT_SETTINGS,
      SettingsPatchSchema.parse({ music: { defaultBedId: 'b-piano' } }),
    )
    expect(set.music.defaultBedId).toBe('b-piano')
    expect(set.brandKit).toEqual(DEFAULT_SETTINGS.brandKit)
    expect(mergeSettings(set, { music: { defaultBedId: null } }).music.defaultBedId).toBeNull()
    expect(mergeSettings(set, { render: { concurrency: 3 } }).music.defaultBedId).toBe('b-piano')
  })

  it('applies a single nested field without disturbing its siblings', () => {
    const next = mergeSettings(DEFAULT_SETTINGS, { render: { concurrency: 4 } })

    expect(next.render.concurrency).toBe(4)
    expect(next.render.timeoutMinutes).toBe(DEFAULT_SETTINGS.render.timeoutMinutes)
    expect(next.modelRouting).toEqual(DEFAULT_SETTINGS.modelRouting)
  })

  it('keeps an approved overage a ceiling change did not mention', () => {
    // The overage is the one budget field the app writes for itself (at a
    // budget gate), so a settings save must not quietly erase it.
    const withOverage = mergeWorkspaceSettings(DEFAULT_WORKSPACE_SETTINGS, {
      budgets: { approvedOverage: { month: '2026-08', usd: 10 } },
    })
    const next = mergeWorkspaceSettings(withOverage, { budgets: { monthlyCeilingUsd: 42 } })

    expect(next.budgets.approvedOverage).toMatchObject({ month: '2026-08', usd: 10 })

    // And null clears it explicitly.
    const cleared = mergeWorkspaceSettings(next, { budgets: { approvedOverage: null } })
    expect(cleared.budgets.approvedOverage).toBeUndefined()
  })

  it('reroutes one task and leaves the other five alone', () => {
    const next = mergeSettings(DEFAULT_SETTINGS, {
      modelRouting: { scripting: { provider: 'google', model: 'gemini-3-pro' } },
    })

    expect(next.modelRouting.scripting).toEqual({ provider: 'google', model: 'gemini-3-pro' })
    expect(next.modelRouting.research).toEqual(DEFAULT_SETTINGS.modelRouting.research)
  })

  it('keeps a chosen set-sheet route when another route is saved (decision 275)', () => {
    const current = mergeSettings(DEFAULT_SETTINGS, {
      modelRouting: { setSheet: { provider: 'google', model: 'gemini-3.1-flash-image' } },
    })
    // Parsed exactly as the settings action parses a save.
    const patch = SettingsPatchSchema.parse({
      modelRouting: { stills: { provider: 'google', model: 'gemini-3-pro-image' } },
    })

    const next = mergeSettings(current, patch)

    expect(next.modelRouting.stills.model).toBe('gemini-3-pro-image')
    expect(next.modelRouting.setSheet.model).toBe('gemini-3.1-flash-image')
  })

  it('keeps the phoneme hints when only voice stability is saved', () => {
    const hints = [{ term: 'Mostaque', hint: 'mos-TAHK' }]
    const current = mergeSettings(DEFAULT_SETTINGS, {
      tts: { voiceId: 'v1', stability: 'natural', phonemeHints: hints },
    })
    // Parsed exactly as the settings action parses a save.
    const next = mergeSettings(current, SettingsPatchSchema.parse({ tts: { stability: 'robust' } }))

    expect(next.tts.stability).toBe('robust')
    expect(next.tts.phonemeHints).toEqual(hints)
    expect(next.tts.voiceId).toBe('v1')
  })

  it('keeps stability when only the phoneme hints are saved', () => {
    const current = mergeSettings(DEFAULT_SETTINGS, { tts: { voiceId: 'v1', stability: 'robust' } })
    const next = mergeSettings(current, SettingsPatchSchema.parse({ tts: { phonemeHints: [] } }))
    expect(next.tts.stability).toBe('robust')
  })

  it('replaces arrays wholesale instead of concatenating', () => {
    const next = mergeSettings(DEFAULT_SETTINGS, { fallbackChain: ['google'] })
    expect(next.fallbackChain).toEqual(['google'])

    const cleared = mergeSettings(next, { fallbackChain: [] })
    expect(cleared.fallbackChain).toEqual([])
  })

  it('rejects a patch that would produce an invalid settings row', () => {
    expect(() => mergeSettings(DEFAULT_SETTINGS, { render: { timeoutMinutes: 999 } })).toThrow()
  })

  it('does not mutate the input', () => {
    const before = structuredClone(DEFAULT_SETTINGS)
    mergeSettings(DEFAULT_SETTINGS, { render: { concurrency: 1 } })
    expect(DEFAULT_SETTINGS).toEqual(before)
  })
})

describe('merging modelPrices (decision 288)', () => {
  it('replaces the whole price map when a patch carries one, and keeps it otherwise', () => {
    const priced = mergeWorkspaceSettings(DEFAULT_WORKSPACE_SETTINGS, {
      modelPrices: {
        llm: { 'anthropic:claude-fable-5-1': { inputPerMTok: 10, outputPerMTok: 50 } },
        image: {},
      },
    })
    expect(priced.modelPrices.llm['anthropic:claude-fable-5-1']?.outputPerMTok).toBe(50)

    const untouched = mergeWorkspaceSettings(priced, { budgets: { monthlyCeilingUsd: 120 } })
    expect(untouched.modelPrices).toEqual(priced.modelPrices)
  })
})

describe('normaliseSettings', () => {
  it('drops the keys that moved to the workspace from an old stored row', () => {
    const normalised = normaliseSettings({
      ...DEFAULT_SETTINGS,
      budgets: { monthlyCeilingUsd: 5 },
      modelPrices: { llm: {}, image: {} },
    })
    expect('budgets' in normalised).toBe(false)
    expect('modelPrices' in normalised).toBe(false)
  })

  it('passes a complete row through unchanged', () => {
    expect(normaliseSettings(DEFAULT_SETTINGS)).toEqual(DEFAULT_SETTINGS)
  })

  it('fills a section added since the row was written', () => {
    const stored = structuredClone(DEFAULT_SETTINGS) as Record<string, unknown>
    delete stored['features']

    const normalised = normaliseSettings(stored)

    expect(normalised.features).toEqual(DEFAULT_SETTINGS.features)
    expect(normalised.modelRouting).toEqual(DEFAULT_SETTINGS.modelRouting)
  })

  it('fills a field added inside an existing section', () => {
    const stored = structuredClone(DEFAULT_SETTINGS) as {
      publish: Record<string, unknown>
    }
    delete stored.publish['dailyUploadBudget']

    expect(normaliseSettings(stored).publish.dailyUploadBudget).toBe(
      DEFAULT_SETTINGS.publish.dailyUploadBudget,
    )
  })

  it('recovers a completely empty row', () => {
    expect(normaliseSettings({})).toEqual(DEFAULT_SETTINGS)
    expect(normaliseSettings(null)).toEqual(DEFAULT_SETTINGS)
  })

  it('folds a retired still model forward on read (decision 211)', () => {
    // The Imagen ids were briefly offered and are gone from the API; a row
    // that stored one must come forward instead of refusing every visuals
    // run at pre-flight.
    const stored = structuredClone(DEFAULT_SETTINGS)
    stored.modelRouting.stills = { provider: 'google', model: 'imagen-3.0-generate-002' }
    expect(normaliseSettings(stored).modelRouting.stills.model).toBe('gemini-2.5-flash-image')

    stored.modelRouting.stills = { provider: 'google', model: 'gemini-3-pro-image-preview' }
    expect(normaliseSettings(stored).modelRouting.stills.model).toBe('gemini-3-pro-image')
  })

  it('folds a retired set-sheet model id forward', () => {
    const stored = {
      ...DEFAULT_SETTINGS,
      modelRouting: {
        ...DEFAULT_SETTINGS.modelRouting,
        setSheet: { provider: 'google', model: 'gemini-3-pro-image-preview' },
      },
    }
    expect(normaliseSettings(stored).modelRouting.setSheet.model).toBe('gemini-3-pro-image')
  })

  it('gives a pre-decision-208 row the default stills route', () => {
    // The live settings row was written before `modelRouting.stills` existed.
    // It must come forward as routed-at-Gemini, not refuse to parse.
    const stored = structuredClone(DEFAULT_SETTINGS) as {
      modelRouting: Record<string, unknown>
    }
    delete stored.modelRouting['stills']

    expect(normaliseSettings(stored).modelRouting.stills).toEqual(
      DEFAULT_SETTINGS.modelRouting.stills,
    )
  })

  it('upgrades the short model names M1 and M2 wrote', () => {
    // The row in the live database still says `opus`. Left alone it parses
    // fine and then fails at the router's pre-flight, mid-run, as "anthropic
    // does not offer opus" — a long way from the cause.
    const stored = structuredClone(DEFAULT_SETTINGS)
    stored.modelRouting.research = { provider: 'anthropic', model: 'opus' }
    stored.modelRouting.scripting = { provider: 'anthropic', model: 'sonnet' }

    const normalised = normaliseSettings(stored)

    expect(normalised.modelRouting.research.model).toBe('claude-opus-5')
    expect(normalised.modelRouting.scripting.model).toBe('claude-sonnet-5')
  })

  it('upgrades model names even in a row that is otherwise incomplete', () => {
    const stored = structuredClone(DEFAULT_SETTINGS) as Record<string, unknown>
    delete stored['features']
    ;(stored['modelRouting'] as Record<string, unknown>)['research'] = {
      provider: 'anthropic',
      model: 'opus',
    }

    expect(normaliseSettings(stored).modelRouting.research.model).toBe('claude-opus-5')
  })

  it('leaves a model it does not recognise for pre-flight to reject', () => {
    const stored = structuredClone(DEFAULT_SETTINGS)
    stored.modelRouting.research = { provider: 'anthropic', model: 'claude-something-new' }

    expect(normaliseSettings(stored).modelRouting.research.model).toBe('claude-something-new')
  })

  it('still throws when a stored value is corrupt beyond repair', () => {
    const stored = structuredClone(DEFAULT_SETTINGS)
    stored.brandKit.colors.accent = 'not-a-colour'
    expect(() => normaliseSettings(stored)).toThrow()
  })
})

describe('normaliseSettings and the direction route (decision 252)', () => {
  it('fills the direction route for settings stored before it existed', () => {
    const stored = structuredClone(DEFAULT_SETTINGS) as Record<string, unknown>
    delete (stored['modelRouting'] as Record<string, unknown>)['direction']
    const settings = normaliseSettings(stored)
    expect(settings.modelRouting.direction).toEqual({
      provider: 'anthropic',
      model: 'claude-sonnet-5',
    })
  })
})

describe('merging the thumbnail settings', () => {
  const ref = (id: string, inUse: boolean) => ({
    id,
    r2Key: `boom-busters/thumb-references/c/${id}.png`,
    mimeType: 'image/png' as const,
    note: '',
    inUse,
  })
  const ids = [
    '01JD0000000000000000000001',
    '01JD0000000000000000000002',
    '01JD0000000000000000000003',
    '01JD0000000000000000000004',
  ]

  it('a thumbnails patch is merged, not dropped', () => {
    const merged = mergeSettings(
      DEFAULT_SETTINGS,
      SettingsPatchSchema.parse({
        thumbnails: { styleNote: 'Bold and plain', references: [ref(ids[0]!, true)] },
      }),
    )
    expect(merged.thumbnails.styleNote).toBe('Bold and plain')
    expect(merged.thumbnails.references).toHaveLength(1)
  })

  it('a mark placement patch keeps the style note and the references', () => {
    const current = mergeSettings(
      DEFAULT_SETTINGS,
      SettingsPatchSchema.parse({
        thumbnails: { styleNote: 'Bold and plain', references: [ref(ids[0]!, true)] },
      }),
    )
    const merged = mergeSettings(
      current,
      SettingsPatchSchema.parse({ thumbnails: { markPlacement: 'bl' } }),
    )
    expect(merged.thumbnails.markPlacement).toBe('bl')
    expect(merged.thumbnails.styleNote).toBe('Bold and plain')
    expect(merged.thumbnails.references).toHaveLength(1)
  })

  it('a layout patch and a mark patch leave each other alone', () => {
    const paper = mergeSettings(
      DEFAULT_SETTINGS,
      SettingsPatchSchema.parse({
        thumbnails: { styleNote: 'Bold and plain', references: [ref(ids[0]!, true)] },
      }),
    )
    const chosen = mergeSettings(
      paper,
      SettingsPatchSchema.parse({ thumbnails: { layout: 'paper' } }),
    )
    expect(chosen.thumbnails.layout).toBe('paper')
    expect(chosen.thumbnails.styleNote).toBe('Bold and plain')
    expect(chosen.thumbnails.references).toHaveLength(1)

    const moved = mergeSettings(
      chosen,
      SettingsPatchSchema.parse({ thumbnails: { markPlacement: 'bl' } }),
    )
    expect(moved.thumbnails.layout).toBe('paper')
    expect(moved.thumbnails.markPlacement).toBe('bl')
  })

  it('a patch with four references in use is refused at the merge', () => {
    const patch = SettingsPatchSchema.parse({
      thumbnails: { references: ids.map((id) => ref(id, true)) },
    })
    expect(() => mergeSettings(DEFAULT_SETTINGS, patch)).toThrow(
      /At most three reference thumbnails can be in use\./,
    )
  })
})

describe('merging the VidIQ cap', () => {
  it('writes the cap from a patch and keeps it through a budget-only save', () => {
    const capped = mergeWorkspaceSettings(DEFAULT_WORKSPACE_SETTINGS, {
      vidiq: { monthlyCreditCap: 500 },
    })
    expect(capped.vidiq.monthlyCreditCap).toBe(500)

    const later = mergeWorkspaceSettings(capped, { budgets: { monthlyCeilingUsd: 42 } })
    expect(later.vidiq.monthlyCreditCap).toBe(500)
  })
})
