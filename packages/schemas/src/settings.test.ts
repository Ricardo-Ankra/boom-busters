import { describe, expect, it } from 'vitest'
import {
  drawsNumberedCard,
  BrandKitStoredSchema,
  BrandKitTokensSchema,
  BrandLookSchema,
  DEFAULT_BIBLE_ROUTE,
  DEFAULT_CRITIC_ROUTE,
  DEFAULT_SET_SHEET_ROUTE,
  DEFAULT_THUMBNAIL_ROUTE,
  DEFAULT_SETTINGS,
  DEFAULT_WORKSPACE_SETTINGS,
  FeatureFlagsSchema,
  WorkspaceSettingsSchema,
  WorkspaceSettingsPatchSchema,
  LLM_PROVIDERS,
  PROVIDERS,
  LLM_TASKS,
  MAX_DAILY_UPLOAD_BUDGET,
  ModelPricesSchema,
  ModelRoutingSchema,
  SettingsPatchSchema,
  SettingsSchema,
  effectiveCeilingUsd,
  canonicalModelId,
  modelPriceKey,
  monthKey,
  resolveBrandKit,
} from './settings'
import { MUSIC_LICENCE_LABELS, MusicLicenceSchema } from './music'

describe('gradePreset (decision 287)', () => {
  it('is absent from an old timeline brand, which means ungraded', () => {
    const brand = BrandKitTokensSchema.parse({
      ...resolveBrandKit(DEFAULT_SETTINGS),
      look: { ...DEFAULT_SETTINGS.brandKit.look, gradePreset: undefined },
    })
    expect(brand.look.gradePreset).toBeUndefined()
  })

  it('resolves to muted for settings that never chose one', () => {
    const settings = structuredClone(DEFAULT_SETTINGS)
    delete (settings.brandKit.look as { gradePreset?: string }).gradePreset
    expect(resolveBrandKit(settings).look.gradePreset).toBe('muted')
  })

  it('keeps a chosen grade', () => {
    const settings = structuredClone(DEFAULT_SETTINGS)
    settings.brandKit.look.gradePreset = 'strong'
    expect(resolveBrandKit(settings).look.gradePreset).toBe('strong')
  })
})

describe('drawsNumberedCard (decision 587)', () => {
  it('is true only for the cards the app draws itself', () => {
    expect(
      (['full', 'corner', 'minimal', 'picture', 'seal'] as const).filter(drawsNumberedCard),
    ).toEqual(['picture', 'seal'])
  })
})

describe('SettingsSchema', () => {
  it('accepts the shipped defaults', () => {
    expect(SettingsSchema.parse(DEFAULT_SETTINGS)).toEqual(DEFAULT_SETTINGS)
  })

  it('routes every task named in the spec', () => {
    for (const task of LLM_TASKS) {
      expect(DEFAULT_SETTINGS.modelRouting[task]).toBeDefined()
    }
  })

  it('ships one spending ceiling on the workspace, not a matrix', () => {
    expect(DEFAULT_WORKSPACE_SETTINGS.budgets.monthlyCeilingUsd).toBeGreaterThan(0)
  })

  it('carries neither prices nor a budget: both belong to the workspace', () => {
    const parsed = SettingsSchema.parse(DEFAULT_SETTINGS)
    expect('modelPrices' in parsed).toBe(false)
    expect('budgets' in parsed).toBe(false)
  })

  it('rejects an unknown LLM provider in the routing matrix', () => {
    const bad = {
      ...DEFAULT_SETTINGS,
      modelRouting: {
        ...DEFAULT_SETTINGS.modelRouting,
        research: { provider: 'elevenlabs', model: 'opus' },
      },
    }
    expect(SettingsSchema.safeParse(bad).success).toBe(false)
  })

  it('rejects a malformed brand colour', () => {
    const bad = structuredClone(DEFAULT_SETTINGS)
    bad.brandKit.colors.accent = 'orange'
    expect(SettingsSchema.safeParse(bad).success).toBe(false)
  })

  it('rejects a chart palette with fewer than three series', () => {
    const bad = structuredClone(DEFAULT_SETTINGS)
    bad.brandKit.colors.chartSeries = ['#ffffff', '#000000']
    expect(SettingsSchema.safeParse(bad).success).toBe(false)
  })

  it('rejects a schedule slot that is not 24h UTC HH:MM', () => {
    const bad = structuredClone(DEFAULT_SETTINGS)
    bad.publish.defaultScheduleSlots = [{ kind: 'longform', weekday: 5, timeUtc: '3pm' }]
    expect(SettingsSchema.safeParse(bad).success).toBe(false)

    const alsoBad = structuredClone(DEFAULT_SETTINGS)
    alsoBad.publish.defaultScheduleSlots = [{ kind: 'longform', weekday: 5, timeUtc: '24:00' }]
    expect(SettingsSchema.safeParse(alsoBad).success).toBe(false)
  })

  it('rejects a render concurrency outside the broker cap', () => {
    const bad = structuredClone(DEFAULT_SETTINGS)
    bad.render.concurrency = 0
    expect(SettingsSchema.safeParse(bad).success).toBe(false)
  })

  it('defaults hero slots off — no video adapter exists at launch', () => {
    expect(DEFAULT_SETTINGS.features.heroSlots).toBe(false)
  })

  it('defaults Short pictures to the film', () => {
    expect(SettingsSchema.parse(DEFAULT_SETTINGS).features.shortPictures).toBe('film')
    expect(FeatureFlagsSchema.parse({}).shortPictures).toBe('film')
  })

  it('accepts a patch of only the Short pictures setting, with no defaults injected', () => {
    const patch = SettingsPatchSchema.parse({ features: { shortPictures: 'new' } })
    expect(patch.features).toEqual({ shortPictures: 'new' })
  })

  it('accepts Graphics only as a Short pictures choice', () => {
    const patch = SettingsPatchSchema.parse({ features: { shortPictures: 'graphics' } })
    expect(patch.features).toEqual({ shortPictures: 'graphics' })
    expect(SettingsPatchSchema.safeParse({ features: { shortPictures: 'cards' } }).success).toBe(
      false,
    )
  })

  it('defaults apiAuditPassed false so publish shows the manual checklist', () => {
    expect(DEFAULT_SETTINGS.publish.apiAuditPassed).toBe(false)
  })
})

describe('SettingsPatchSchema', () => {
  it('accepts a partial nested patch', () => {
    const patch = SettingsPatchSchema.parse({ render: { concurrency: 4 } })
    expect(patch.render?.concurrency).toBe(4)
  })

  it('refuses the workspace keys', () => {
    expect(SettingsPatchSchema.safeParse({ budgets: {} }).success).toBe(false)
    expect(SettingsPatchSchema.safeParse({ modelPrices: { llm: {}, image: {} } }).success).toBe(
      false,
    )
  })

  it('still validates the values inside a partial patch', () => {
    expect(SettingsPatchSchema.safeParse({ render: { concurrency: 99 } }).success).toBe(false)
  })
})

describe('the one-narrator migration', () => {
  /**
   * The production settings row predates the ElevenLabs-only decision: it says
   * `gemini` and names a Gemini voice. Parsing must neither crash the app nor
   * silently keep a voice id the new vendor has never heard of — it coerces to
   * the honest state, "no narrator chosen yet", which every screen already
   * knows how to prompt about.
   */
  it('coerces a settings row saved under a retired narrator', () => {
    const stored = structuredClone(DEFAULT_SETTINGS) as Record<string, unknown>
    stored['tts'] = {
      provider: 'gemini',
      voiceId: 'Charon',
      stylePrompt: 'Netflix-style documentary.',
      pacing: 0.95,
      phonemeHints: [{ term: 'Wirecard', hint: 'VEER-card' }],
    }

    const parsed = SettingsSchema.parse(stored)

    expect(parsed.tts.provider).toBe('elevenlabs')
    expect(parsed.tts.voiceId).toBe('')
    expect(parsed.tts.stability).toBe('natural')
    // The hint list survives: it belongs to the channel, not to the vendor.
    expect(parsed.tts.phonemeHints).toEqual([{ term: 'Wirecard', hint: 'VEER-card' }])
    // The retired fields are stripped rather than smuggled along.
    expect('stylePrompt' in parsed.tts).toBe(false)
    expect('pacing' in parsed.tts).toBe(false)
  })

  it('leaves an ElevenLabs row exactly as saved', () => {
    const stored = structuredClone(DEFAULT_SETTINGS)
    stored.tts = {
      provider: 'elevenlabs',
      voiceId: 'v-123',
      stability: 'robust',
      phonemeHints: [],
    }
    expect(SettingsSchema.parse(stored).tts).toEqual(stored.tts)
  })
})

describe('resolveBrandKit', () => {
  it('projects the narration voice into the Brand Kit snapshot', () => {
    const settings = structuredClone(DEFAULT_SETTINGS)
    settings.tts = {
      provider: 'elevenlabs',
      voiceId: 'v-123',
      stability: 'robust',
      phonemeHints: [{ term: 'Wirecard', hint: '/ˈvaɪɐkart/' }],
    }

    const kit = resolveBrandKit(settings)

    expect(kit.voice).toEqual(settings.tts)
    expect(kit.colors).toEqual(settings.brandKit.colors)
  })

  it('carries no identity unless given a channel, so older timelines render as before', () => {
    expect(resolveBrandKit(DEFAULT_SETTINGS).identity).toBeUndefined()
    expect('identity' in resolveBrandKit(DEFAULT_SETTINGS)).toBe(false)
    const kit = resolveBrandKit(DEFAULT_SETTINGS, { name: 'Other Channel', handle: '@other' })
    expect(kit.identity).toEqual({ name: 'Other Channel', handle: '@other' })
    expect(BrandKitTokensSchema.parse(kit).identity).toEqual({
      name: 'Other Channel',
      handle: '@other',
    })
  })
})

describe('the brand snapshot and the channel mark (decision 268)', () => {
  it('carries a materialised logo URL in the resolved form only', () => {
    const resolved = resolveBrandKit(DEFAULT_SETTINGS)
    const withUrl = BrandKitTokensSchema.parse({
      ...resolved,
      look: {
        ...resolved.look,
        logoR2Key: 'boom-busters/logos/abc.png',
        logoUrl: 'https://r2/abc',
      },
    })
    expect(withUrl.look.logoUrl).toBe('https://r2/abc')

    // The stored settings row never holds a URL: presigned URLs expire.
    const stored = BrandKitStoredSchema.parse({
      ...DEFAULT_SETTINGS.brandKit,
      look: { ...DEFAULT_SETTINGS.brandKit.look, logoUrl: 'https://r2/abc' },
    })
    expect('logoUrl' in stored.look).toBe(false)
  })
})

describe('canonicalModelId', () => {
  it('brings the short names M1 and M2 stored up to the adapters wire ids', () => {
    expect(canonicalModelId('anthropic', 'opus')).toBe('claude-opus-5')
    expect(canonicalModelId('anthropic', 'sonnet')).toBe('claude-sonnet-5')
    expect(canonicalModelId('anthropic', 'haiku')).toBe('claude-haiku-4-5-20251001')
  })

  it('leaves a current id alone', () => {
    expect(canonicalModelId('anthropic', 'claude-opus-5')).toBe('claude-opus-5')
    // Was `gemini-3-pro` here, which encoded the same wrong assumption the
    // adapter did: a test asserting a made-up id is current cannot notice that
    // it never was.
    expect(canonicalModelId('google', 'gemini-3.6-flash')).toBe('gemini-3.6-flash')
  })

  it('carries the Gemini ids that were never real, or have been retired', () => {
    expect(canonicalModelId('google', 'gemini-3-pro')).toBe('gemini-pro-latest')
    expect(canonicalModelId('google', 'gemini-3-flash')).toBe('gemini-3.6-flash')
    // Listed by `GET /models`, then 404 on use: "no longer available to new users".
    expect(canonicalModelId('google', 'gemini-2.5-pro')).toBe('gemini-pro-latest')
    expect(canonicalModelId('google', 'gemini-2.5-flash')).toBe('gemini-3.6-flash')
  })

  it('leaves an unknown id alone rather than guessing', () => {
    // The router's pre-flight is what rejects it, with a message naming the
    // task and pointing at Settings. Silently substituting a model here would
    // spend money on something the human did not choose.
    expect(canonicalModelId('anthropic', 'some-future-model')).toBe('some-future-model')
  })

  it('still lets an unlisted model be stored', () => {
    expect(
      SettingsSchema.safeParse({
        ...DEFAULT_SETTINGS,
        modelRouting: {
          ...DEFAULT_SETTINGS.modelRouting,
          research: { provider: 'anthropic', model: 'some-future-model' },
        },
      }).success,
    ).toBe(true)
  })

  it('ships defaults that are current ids, not legacy ones', () => {
    // The LLM tasks only: legacy short names were an LLM-routing artefact,
    // and the stills route (decision 208) never had a legacy spelling.
    for (const task of LLM_TASKS) {
      const route = DEFAULT_SETTINGS.modelRouting[task]
      expect(canonicalModelId(route.provider, route.model)).toBe(route.model)
    }
  })

  it('routes stills by default at Gemini, riding the key the LLM adapters already use', () => {
    expect(DEFAULT_SETTINGS.modelRouting.stills).toEqual({
      provider: 'google',
      model: 'gemini-3.1-flash-image',
    })
  })
})

describe('the setSheet route (decision 275)', () => {
  it('routes set sheets to Gemini 3 Pro Image by default, and fills it for an older row', () => {
    expect(DEFAULT_SETTINGS.modelRouting.setSheet).toEqual({
      provider: 'google',
      model: 'gemini-3-pro-image',
    })
    const { setSheet: _dropped, ...older } = DEFAULT_SETTINGS.modelRouting
    expect(ModelRoutingSchema.parse(older).setSheet).toEqual(DEFAULT_SET_SHEET_ROUTE)
  })

  it('leaves setSheet out of a patch that saves another route', () => {
    // A default inside .partial() still fires in Zod 4, so a patch built on
    // the defaulted schema would carry the default and overwrite the owner's
    // choice on every unrelated save.
    const patch = SettingsPatchSchema.parse({
      modelRouting: { stills: { provider: 'google', model: 'gemini-3.1-flash-image' } },
    })
    expect(patch.modelRouting).not.toHaveProperty('setSheet')
  })
})

describe('SettingsPatchSchema carries no defaults', () => {
  // Zod 4 applies a field's default inside .partial(): a patch built on the
  // defaulted shapes came back holding every other field's default, and the
  // merge then overwrote the owner's stored values with them.
  it('saves voice stability without touching the phoneme hints or provider', () => {
    const patch = SettingsPatchSchema.parse({ tts: { stability: 'robust' } })
    expect(patch.tts).toEqual({ stability: 'robust' })
  })

  it('saves phoneme hints without resetting stability', () => {
    const patch = SettingsPatchSchema.parse({ tts: { phonemeHints: [] } })
    expect(patch.tts).toEqual({ phonemeHints: [] })
  })

  it('saves one render, publish or feature field alone', () => {
    const patch = SettingsPatchSchema.parse({
      render: { concurrency: 3 },
      publish: { dailyUploadBudget: 2 },
      features: {},
    })
    expect(patch.render).toEqual({ concurrency: 3 })
    expect(patch.publish).toEqual({ dailyUploadBudget: 2 })
    expect(patch.features).toEqual({})
  })

  it('still validates the fields it carries', () => {
    expect(SettingsPatchSchema.safeParse({ tts: { stability: 'shouty' } }).success).toBe(false)
    expect(SettingsPatchSchema.safeParse({ render: { concurrency: 99 } }).success).toBe(false)
  })
})

describe('the daily upload budget runs from 1 to 25 (decision 566)', () => {
  const budget = (dailyUploadBudget: number) =>
    SettingsPatchSchema.safeParse({ publish: { dailyUploadBudget } }).success

  it('accepts every whole number from 1 to 25', () => {
    for (let count = 1; count <= 25; count += 1) expect(budget(count)).toBe(true)
    expect(MAX_DAILY_UPLOAD_BUDGET).toBe(25)
  })

  it('refuses 0, 26 and fractions', () => {
    expect(budget(0)).toBe(false)
    expect(budget(26)).toBe(false)
    expect(budget(2.5)).toBe(false)
  })
})

describe('effectiveCeilingUsd', () => {
  const march = new Date('2026-03-15T00:00:00.000Z')

  it('is the configured ceiling when no overage was approved', () => {
    expect(effectiveCeilingUsd({ monthlyCeilingUsd: 100 }, march)).toBe(100)
  })

  it('adds an overage approved for that same month', () => {
    expect(
      effectiveCeilingUsd(
        { monthlyCeilingUsd: 100, approvedOverage: { month: '2026-03', usd: 12 } },
        march,
      ),
    ).toBe(112)
  })

  it('expires the overage at the month boundary — March generosity is not April policy', () => {
    expect(
      effectiveCeilingUsd(
        { monthlyCeilingUsd: 100, approvedOverage: { month: '2026-03', usd: 12 } },
        new Date('2026-04-01T00:00:00.000Z'),
      ),
    ).toBe(100)
  })

  it('survives a settings row written before the ceiling existed', () => {
    // The production row carries the old shape: a per-provider matrix and a
    // kill switch. Zod strips what it does not know and catches the missing
    // ceiling at 100 — a parse failure here would take the whole app down.
    const parsed = WorkspaceSettingsSchema.parse({
      ...DEFAULT_WORKSPACE_SETTINGS,
      budgets: { perProviderMonthlyUSD: { anthropic: 30 }, killSwitch: true },
    })
    expect(parsed.budgets.monthlyCeilingUsd).toBe(100)
    expect('killSwitch' in parsed.budgets).toBe(false)
  })
})

describe('modelPrices (decision 288)', () => {
  it('defaults to no overrides on a row stored before it existed', () => {
    const older: Record<string, unknown> = { ...DEFAULT_WORKSPACE_SETTINGS }
    delete older['modelPrices']
    expect(WorkspaceSettingsSchema.parse(older).modelPrices).toEqual({ llm: {}, image: {} })
  })

  it('refuses a price that is not above zero', () => {
    const bad = { llm: { 'anthropic:claude-fable-5-1': { inputPerMTok: 0, outputPerMTok: 50 } } }
    expect(ModelPricesSchema.safeParse(bad).success).toBe(false)
  })

  it('accepts an image price by size', () => {
    const good = {
      image: { 'google:gemini-9-pro-image': { pricePerImage: 0.2, pricesBySize: { '4K': 0.3 } } },
    }
    expect(ModelPricesSchema.parse(good).image['google:gemini-9-pro-image']?.pricesBySize).toEqual({
      '4K': 0.3,
    })
  })

  it('keys a price by provider and id', () => {
    expect(modelPriceKey('anthropic', 'claude-fable-5-1')).toBe('anthropic:claude-fable-5-1')
  })
})

describe('monthKey', () => {
  it('is UTC and zero-padded', () => {
    expect(monthKey(new Date('2026-01-05T00:00:00.000Z'))).toBe('2026-01')
    expect(monthKey(new Date('2026-12-31T23:59:59.000Z'))).toBe('2026-12')
  })

  it('does not drift across a local-time boundary', () => {
    // 23:30 UTC on the last day of March is still March everywhere the
    // ledger cares about, whatever the server's local timezone says.
    expect(monthKey(new Date('2026-03-31T23:30:00.000Z'))).toBe('2026-03')
  })
})

describe('the graphics route (decision 289)', () => {
  it('is an LLM task with Opus 5.5 as its default', () => {
    expect(LLM_TASKS).toContain('graphics')
    expect(DEFAULT_SETTINGS.modelRouting.graphics).toEqual({
      provider: 'anthropic',
      model: 'claude-opus-5-5',
    })
  })

  it('fills the default into routing stored before it existed', () => {
    const { graphics: _dropped, ...stored } = DEFAULT_SETTINGS.modelRouting
    const parsed = ModelRoutingSchema.parse(stored)
    expect(parsed.graphics).toEqual({ provider: 'anthropic', model: 'claude-opus-5-5' })
  })
})

describe('the critic route (spec 2026-11-04, sections 10.4 and 12.2)', () => {
  it('is an LLM task on a cheaper model than the designer', () => {
    expect(LLM_TASKS).toContain('critic')
    expect(DEFAULT_CRITIC_ROUTE).toEqual({ provider: 'anthropic', model: 'claude-sonnet-5' })
    expect(DEFAULT_SETTINGS.modelRouting.critic).toEqual(DEFAULT_CRITIC_ROUTE)
  })

  it('fills the default into routing stored before it existed', () => {
    const { critic: _dropped, ...stored } = DEFAULT_SETTINGS.modelRouting
    expect(ModelRoutingSchema.parse(stored).critic).toEqual(DEFAULT_CRITIC_ROUTE)
  })
})

describe('the bible route', () => {
  it('is an LLM task on the scripting tier', () => {
    expect(LLM_TASKS).toContain('bible')
    expect(DEFAULT_BIBLE_ROUTE).toEqual(DEFAULT_SETTINGS.modelRouting.scripting)
    expect(DEFAULT_SETTINGS.modelRouting.bible).toEqual(DEFAULT_BIBLE_ROUTE)
  })

  it('fills the default into routing stored before it existed', () => {
    const { bible: _dropped, ...stored } = DEFAULT_SETTINGS.modelRouting
    expect(ModelRoutingSchema.parse(stored).bible).toEqual(DEFAULT_BIBLE_ROUTE)
  })
})

describe('WorkspaceSettingsSchema', () => {
  it('parses an empty object to the defaults', () => {
    const parsed = WorkspaceSettingsSchema.parse({})
    expect(parsed).toEqual(DEFAULT_WORKSPACE_SETTINGS)
    expect(parsed.budgets.monthlyCeilingUsd).toBe(100)
  })

  it('gives a stored workspace without a VidIQ section a cap of 1000 credits', () => {
    const older: Record<string, unknown> = { ...DEFAULT_WORKSPACE_SETTINGS }
    delete older['vidiq']
    expect(WorkspaceSettingsSchema.parse(older).vidiq).toEqual({ monthlyCreditCap: 1000 })
  })

  it('catches a bad stored cap back to 1000 rather than failing the parse', () => {
    const parsed = WorkspaceSettingsSchema.parse({ vidiq: { monthlyCreditCap: -5 } })
    expect(parsed.vidiq.monthlyCreditCap).toBe(1000)
  })

  it('keeps vidiq a credential provider but not an LLM provider', () => {
    expect(PROVIDERS).toContain('vidiq')
    expect(LLM_PROVIDERS).not.toContain('vidiq' as never)
  })

  it('accepts a VidIQ cap patch from 0 to 100000 and refuses the rest', () => {
    for (const ok of [0, 500, 100000]) {
      expect(
        WorkspaceSettingsPatchSchema.safeParse({ vidiq: { monthlyCreditCap: ok } }).success,
      ).toBe(true)
    }
    for (const bad of [-1, 100001, 2.5]) {
      expect(
        WorkspaceSettingsPatchSchema.safeParse({ vidiq: { monthlyCreditCap: bad } }).success,
      ).toBe(false)
    }
  })
})

describe('BrandLookSchema chapterMarking', () => {
  it('the Brand Kit look defaults chapterMarking to cards and refuses other words', () => {
    const look = BrandLookSchema.parse({})
    expect(look.chapterMarking).toBe('cards')
    expect(BrandLookSchema.safeParse({ chapterMarking: 'off' }).success).toBe(false)
    expect(DEFAULT_SETTINGS.brandKit.look.chapterMarking).toBe('cards')
  })
})

describe('thumbnail settings', () => {
  it('reads a row stored before thumbnails as the defaults', () => {
    const { thumbnails: _t, ...older } = DEFAULT_SETTINGS
    const { thumbnails: _r, ...routing } = older.modelRouting
    const parsed = SettingsSchema.parse({ ...older, modelRouting: routing })
    expect(parsed.thumbnails).toEqual({
      styleNote: '',
      markPlacement: 'tl',
      layout: 'fade',
      references: [],
    })
    expect(parsed.modelRouting.thumbnails).toEqual(DEFAULT_THUMBNAIL_ROUTE)
  })

  it('reads thumbnails stored before the layout as the fade', () => {
    const { layout: _l, ...stored } = DEFAULT_SETTINGS.thumbnails
    const parsed = SettingsSchema.parse({ ...DEFAULT_SETTINGS, thumbnails: stored })
    expect(parsed.thumbnails.layout).toBe('fade')
  })

  it('refuses a bottom right mark, where the duration badge sits', () => {
    expect(
      SettingsSchema.safeParse({
        ...DEFAULT_SETTINGS,
        thumbnails: { ...DEFAULT_SETTINGS.thumbnails, markPlacement: 'br' },
      }).success,
    ).toBe(false)
  })

  it('drops the corner an earlier build stored in the brand look', () => {
    const parsed = SettingsSchema.parse({
      ...DEFAULT_SETTINGS,
      brandKit: {
        ...DEFAULT_SETTINGS.brandKit,
        look: { ...DEFAULT_SETTINGS.brandKit.look, thumbnailMarkPlacement: 'bl' },
      },
    })
    expect('thumbnailMarkPlacement' in parsed.brandKit.look).toBe(false)
    expect(parsed.thumbnails.markPlacement).toBe('tl')
  })

  it('keeps the thumbnail corner out of the brand look', () => {
    expect('thumbnailMarkPlacement' in BrandLookSchema.parse({})).toBe(false)
    expect('thumbnailMarkPlacement' in DEFAULT_SETTINGS.brandKit.look).toBe(false)
  })

  it('refuses four references in use', () => {
    const ref = (n: number, inUse: boolean) => ({
      id: `01HZX3K9Q8W2N5M7R4T6V8Y0A${n}`,
      r2Key: `k${n}`,
      mimeType: 'image/png' as const,
      inUse,
    })
    const four = [1, 2, 3, 4].map((n) => ref(n, true))
    expect(
      SettingsSchema.safeParse({ ...DEFAULT_SETTINGS, thumbnails: { references: four } }).success,
    ).toBe(false)
    const three = [ref(1, true), ref(2, true), ref(3, true), ref(4, false)]
    expect(
      SettingsSchema.safeParse({ ...DEFAULT_SETTINGS, thumbnails: { references: three } }).success,
    ).toBe(true)
  })
})

describe("the channel's default music bed", () => {
  it('reads a row stored before it as no default, so the newest track', () => {
    const { music: _m, ...older } = DEFAULT_SETTINGS
    expect(SettingsSchema.parse(older).music).toEqual({ defaultBedId: null })
  })

  it('takes a bed id or null in a patch, and nothing else', () => {
    expect(SettingsPatchSchema.parse({ music: { defaultBedId: 'b1' } })).toEqual({
      music: { defaultBedId: 'b1' },
    })
    expect(SettingsPatchSchema.parse({ music: { defaultBedId: null } })).toEqual({
      music: { defaultBedId: null },
    })
    expect(SettingsPatchSchema.safeParse({ music: { defaultBedId: '' } }).success).toBe(false)
  })

  it('stays out of the Brand Kit a timeline snapshots', () => {
    const settings = { ...DEFAULT_SETTINGS, music: { defaultBedId: 'b1' } }
    expect(JSON.stringify(resolveBrandKit(settings))).not.toContain('defaultBedId')
  })
})

describe('music licences', () => {
  it('takes Pixabay, labelled as such', () => {
    expect(MusicLicenceSchema.parse('pixabay')).toBe('pixabay')
    expect(MUSIC_LICENCE_LABELS.pixabay).toBe('Pixabay')
  })
})

describe('graphicGround', () => {
  it('reads a stored look without graphicGround as undefined', () => {
    expect(BrandLookSchema.parse({}).graphicGround).toBeUndefined()
  })
  it('accepts paper and refuses an unknown ground', () => {
    expect(BrandLookSchema.parse({ graphicGround: 'paper' }).graphicGround).toBe('paper')
    expect(() => BrandLookSchema.parse({ graphicGround: 'canvas' })).toThrow()
  })
  it('resolveBrandKit keeps graphicGround absent on DEFAULT_SETTINGS', () => {
    expect(resolveBrandKit(DEFAULT_SETTINGS).look.graphicGround).toBeUndefined()
  })
})
