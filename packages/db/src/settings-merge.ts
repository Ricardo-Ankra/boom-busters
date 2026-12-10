import {
  DEFAULT_SETTINGS,
  LLM_TASKS,
  SettingsSchema,
  WorkspaceSettingsSchema,
  canonicalModelId,
  canonicalStillModelId,
} from '@boom-busters/schemas'
import type {
  Budgets,
  BudgetsPatch,
  ModelRouting,
  Settings,
  SettingsPatch,
  WorkspaceSettings,
  WorkspaceSettingsPatch,
} from '@boom-busters/schemas'

/**
 * Apply a patch to the settings row.
 *
 * The merge is two levels deep and no deeper, which matches the shape of
 * `SettingsPatchSchema`: each top-level section is optional, and any section
 * present in the patch supplies complete sub-objects. Going deeper would let
 * a half-written Brand Kit colour set through; stopping here means every
 * merge result is a complete, valid `Settings`.
 *
 * The result is re-validated before it is returned, so a patch can never
 * write a settings row that `SettingsSchema` would reject.
 */

/**
 * `approvedOverage: null` in a patch clears the grant; absent leaves it alone.
 * The distinction matters because an overage is the one budget field the app
 * writes for itself (at a budget gate), so a settings save that merely did not
 * mention it must not erase it.
 */
function mergeBudgets(current: Budgets, patch?: BudgetsPatch): Budgets {
  const overage =
    patch && 'approvedOverage' in patch
      ? (patch.approvedOverage ?? undefined)
      : current.approvedOverage

  return {
    monthlyCeilingUsd: patch?.monthlyCeilingUsd ?? current.monthlyCeilingUsd,
    ...(overage === undefined ? {} : { approvedOverage: overage }),
  }
}

export function mergeSettings(current: Settings, patch: SettingsPatch): Settings {
  const merged: Settings = {
    ...current,
    // Arrays are replaced wholesale, not concatenated.
    fallbackChain: patch.fallbackChain ?? current.fallbackChain,
    modelRouting: { ...current.modelRouting, ...patch.modelRouting },
    tts: { ...current.tts, ...patch.tts },
    render: { ...current.render, ...patch.render },
    publish: { ...current.publish, ...patch.publish },
    brandKit: { ...current.brandKit, ...patch.brandKit },
    features: { ...current.features, ...patch.features },
    motion: { ...current.motion, ...patch.motion },
    // `references` is an array, so a patch that carries it replaces it whole.
    thumbnails: { ...current.thumbnails, ...patch.thumbnails },
    music: { ...current.music, ...patch.music },
  }

  return SettingsSchema.parse(merged)
}

/** The workspace row's merge, on the same terms: prices replaced whole, the budget as above. */
export function mergeWorkspaceSettings(
  current: WorkspaceSettings,
  patch: WorkspaceSettingsPatch,
): WorkspaceSettings {
  return WorkspaceSettingsSchema.parse({
    modelPrices: patch.modelPrices ?? current.modelPrices,
    budgets: mergeBudgets(current.budgets, patch.budgets),
    vidiq: { ...current.vidiq, ...patch.vidiq },
  })
}

/**
 * Rewrite the short model names M1 and M2 stored (`opus`, `sonnet`, `haiku`)
 * into the wire ids the M3 adapters answer to.
 *
 * `SettingsSchema` accepts any non-empty string as a model, so a stale name
 * parses cleanly and only fails later, at the router's pre-flight, as "the
 * provider does not offer this model" — halfway into a run and nowhere near
 * the cause. Fixing it on read means the upgrade happens once, silently, at
 * the boundary where the old value enters the app.
 */
function canonicaliseRouting(routing: ModelRouting): ModelRouting {
  const migrated = { ...routing }
  for (const task of LLM_TASKS) {
    const route = migrated[task]
    migrated[task] = { ...route, model: canonicalModelId(route.provider, route.model) }
  }
  // Both stills routes fold retired ids the same way (decision 211): a stored
  // Imagen id would otherwise refuse every visuals run at pre-flight.
  migrated.stills = {
    ...migrated.stills,
    model: canonicalStillModelId(migrated.stills.model),
  }
  if (migrated.stillsLikeness) {
    migrated.stillsLikeness = {
      ...migrated.stillsLikeness,
      model: canonicalStillModelId(migrated.stillsLikeness.model),
    }
  }
  migrated.setSheet = {
    ...migrated.setSheet,
    model: canonicalStillModelId(migrated.setSheet.model),
  }
  return migrated
}

/**
 * Bring a stored row forward to the current schema. A settings row written by
 * an older deploy may be missing a section added since; filling from defaults
 * beats refusing to boot.
 */
export function normaliseSettings(stored: unknown): Settings {
  const parsed = SettingsSchema.safeParse(stored)
  if (parsed.success) {
    return { ...parsed.data, modelRouting: canonicaliseRouting(parsed.data.modelRouting) }
  }

  const partial = (stored ?? {}) as Partial<Settings>
  const merged = SettingsSchema.parse({
    ...DEFAULT_SETTINGS,
    ...partial,
    modelRouting: { ...DEFAULT_SETTINGS.modelRouting, ...partial.modelRouting },
    tts: { ...DEFAULT_SETTINGS.tts, ...partial.tts },
    render: { ...DEFAULT_SETTINGS.render, ...partial.render },
    publish: { ...DEFAULT_SETTINGS.publish, ...partial.publish },
    brandKit: { ...DEFAULT_SETTINGS.brandKit, ...partial.brandKit },
    features: { ...DEFAULT_SETTINGS.features, ...partial.features },
  })

  return { ...merged, modelRouting: canonicaliseRouting(merged.modelRouting) }
}
