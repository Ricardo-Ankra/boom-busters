import 'server-only'

import { googleFont } from '@boom-busters/compositions/fonts'
import { paletteIssues } from '@boom-busters/compositions/palette-checks'
import { currentBible, getActiveChannelCharacter, getChannelSettings } from '@boom-busters/db'
import {
  buildPaintedThemeRequest,
  mockPaintedTheme,
  MAX_OUTPUT_TOKENS,
  mockProvidersEnabled,
  parsePaintedTheme,
} from '@boom-busters/providers'
import type { PaintedThemeFonts, PaintedThemeProposal } from '@boom-busters/providers'
import { imageLookOf, ValidationError } from '@boom-busters/schemas'
import { styleSourceOf } from '@/lib/channel-character'
import { db } from '@/lib/db'
import { callLlm } from '@/lib/llm'
import { imageForModel } from '@/lib/reference-images'
import { getObjectBytes } from '@/lib/storage'

/**
 * A painted theme for the channel's motion graphics, proposed from the
 * character's picture (the "Match the painted look" card). Nothing is saved.
 * At most two model calls, counted at the model: the second is made only when
 * the first answer did not parse or carried content the app would refuse, and
 * it is told exactly what was wrong. What is still wrong after the second
 * answer is settled here, not asked for a third time.
 */

const STYLE_GUIDE_MAX = 4000
const GUIDE_TOO_LONG = 'The style guide came back too long, so it was left out.'

export interface PaintedThemeResult {
  proposal: Omit<PaintedThemeProposal, 'styleGuideMd'> & { styleGuideMd: string | null }
  /** Colour checks the proposal still fails. */
  issues: string[]
  /** What was changed or left out of the proposal, in plain words. */
  notes: string[]
}

const FONT_ROLES = ['heading', 'title', 'body'] as const

/** What is wrong with an answer that parsed, as sentences the model can act on. */
function contentProblems(proposal: PaintedThemeProposal): string[] {
  const problems = [...paletteIssues(proposal.colors)]
  for (const role of FONT_ROLES) {
    const family = proposal.fonts[role]
    if (!googleFont(family)) {
      problems.push(`The ${role} font "${family}" is not a Google Fonts family.`)
    }
  }
  if (proposal.styleGuideMd.length > STYLE_GUIDE_MAX) {
    problems.push(
      `The style guide is ${proposal.styleGuideMd.length} characters; the most allowed is ${STYLE_GUIDE_MAX}.`,
    )
  }
  return problems
}

function tryParse(text: string): { proposal: PaintedThemeProposal } | { error: string } {
  try {
    return { proposal: parsePaintedTheme(text) }
  } catch (error) {
    if (error instanceof ValidationError) return { error: error.message }
    throw error
  }
}

export async function proposePaintedTheme(channelId: string): Promise<PaintedThemeResult> {
  const { bible } = await currentBible(db, channelId)
  const look = imageLookOf(bible)
  if (look.medium !== 'painting') {
    throw new ValidationError("Set the channel's medium to painting first.", { field: 'medium' })
  }
  const character = await getActiveChannelCharacter(db, channelId)
  const source = styleSourceOf(character)
  if (!source) {
    throw new ValidationError('Upload a picture of the recurring character first.', {
      field: 'paintedTheme',
    })
  }

  const settings = await getChannelSettings(db, channelId)
  const { typography, colors } = settings.brandKit
  const current = {
    colors,
    fonts: {
      heading: typography.heading.family,
      title: typography.title.family,
      body: typography.body.family,
    } satisfies PaintedThemeFonts,
    styleGuideMd: settings.motion.styleGuideMd,
  }
  if (mockProvidersEnabled()) {
    const mock = mockPaintedTheme(current)
    return { proposal: mock, issues: [], notes: [] }
  }

  const picture = await imageForModel(await getObjectBytes(source.r2Key))
  const input = { picture, styleLine: look.styleLine, ...current }
  // The same two calls callForAnswer makes, kept as two plain calls because
  // the second must see the first's parse: a reply cut off at its length
  // limit is asked again at double the budget (never past the ceiling), and
  // a reply that was refused is asked again with its reason. Either way the
  // ledger row says it was a retry (decision 292).
  type Ask = { proposal: PaintedThemeProposal } | { error: string; cutOff: boolean }
  type Retry = { cutOff: true } | { cutOff: false; rejection: string }
  const ask = async (retry?: Retry): Promise<Ask> => {
    const base = buildPaintedThemeRequest(
      retry !== undefined && !retry.cutOff ? { ...input, rejection: retry.rejection } : input,
    )
    const request = retry?.cutOff
      ? { ...base, maxTokens: Math.min(MAX_OUTPUT_TOKENS, base.maxTokens * 2) }
      : base
    const purpose =
      retry === undefined ? undefined : retry.cutOff ? 'retry: cut off' : 'retry: refused'
    let reply: { text: string; truncated?: boolean }
    try {
      reply = await callLlm(request, { channelId, ...(purpose ? { purpose } : {}) })
    } catch (error) {
      if (error instanceof ValidationError && error.field === 'maxTokens') {
        return { error: error.message, cutOff: true }
      }
      throw error
    }
    const parsed = tryParse(reply.text)
    if ('error' in parsed) return { error: parsed.error, cutOff: reply.truncated === true }
    return parsed
  }

  const notes: string[] = []
  let answer = await ask()
  if ('error' in answer) {
    answer = await ask(
      answer.cutOff ? { cutOff: true } : { cutOff: false, rejection: answer.error },
    )
  } else {
    const first = answer.proposal
    const problems = contentProblems(first)
    if (problems.length > 0) {
      answer = await ask({ cutOff: false, rejection: problems.join('\n') })
      if ('error' in answer) {
        answer = { proposal: first }
        notes.push('The second answer could not be read, so the first is shown.')
      }
    }
  }
  if ('error' in answer) throw new ValidationError(answer.error, { field: 'paintedTheme' })

  const final = answer.proposal
  const fonts = { ...final.fonts }
  for (const role of FONT_ROLES) {
    if (!googleFont(fonts[role])) {
      notes.push(
        `"${fonts[role]}" is not a Google Fonts family, so the ${role} font stays ${current.fonts[role]}.`,
      )
      fonts[role] = current.fonts[role]
    }
  }
  let styleGuideMd: string | null = final.styleGuideMd
  if (styleGuideMd.length > STYLE_GUIDE_MAX) {
    styleGuideMd = null
    notes.push(GUIDE_TOO_LONG)
  }
  return {
    proposal: { ...final, fonts, styleGuideMd },
    issues: paletteIssues(final.colors),
    notes,
  }
}
