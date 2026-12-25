import 'server-only'
import {
  buildCopyCheckRequest,
  mockCopyCheck,
  mockProvidersEnabled,
  parseCopyCheck,
} from '@boom-busters/providers'
import type { CopyVerdict } from '@boom-busters/providers'
import { unsupportedFigures } from '@boom-busters/schemas'
import { callForAnswer } from '@/lib/answer'
import { completeForProject } from '@/lib/answer-call'
import type { TextContext } from '@/lib/text-context'

/**
 * The fact check on written copy (decision 579), in two parts: code reads the
 * figures, which costs nothing, and the model reads what the words say. A text
 * whose figures already fail is not sent on. When the model gives no usable
 * verdict the caller gets the failure: unchecked is never passed off as checked.
 */

export type CopyCheck = { ok: true; verdicts: CopyVerdict[] } | { ok: false; error: string }

/** The figures a text uses that no verified claim carries, as one sentence; empty when all are supported. */
export function figureProblem(
  context: TextContext,
  text: string,
  formatWords: readonly string[] = [],
): string {
  const missing = unsupportedFigures(text, [
    ...context.grounding.claims.map((claim) => claim.text),
    // A name may hold a figure of its own ("23andMe"), and a format its runtime.
    context.project.caseTitle,
    context.project.searchBrief?.subject ?? '',
    ...context.people,
    ...formatWords,
  ])
  return missing.length === 0
    ? ''
    : `The research does not carry ${missing.length === 1 ? 'the figure' : 'the figures'} ${missing.join(', ')}.`
}

export async function checkCopy(
  context: TextContext,
  input: {
    kind: 'title' | 'description'
    texts: readonly string[]
    /** What the format itself puts in a title (its keyword, the runtime): labels, not claims. */
    formatWords?: readonly string[]
  },
): Promise<CopyCheck> {
  const { kind, texts, formatWords = [] } = input
  if (texts.length === 0) return { ok: true, verdicts: [] }
  // Mock copy is obviously mock, and is about nothing the claims say.
  if (mockProvidersEnabled()) return { ok: true, verdicts: mockCopyCheck(texts.length) }

  const figures = texts.map((text) => figureProblem(context, text, formatWords))
  const toRead = texts.filter((_, index) => figures[index] === '')
  let read: CopyVerdict[] = []
  if (toRead.length > 0) {
    try {
      const answer = await callForAnswer({
        request: buildCopyCheckRequest({
          bible: context.frozen,
          kind,
          texts: toRead,
          claims: context.grounding.claims,
          ...(formatWords.length > 0 ? { formatWords } : {}),
          ...(context.shortText ? { shortText: context.shortText } : {}),
        }),
        parse: (text) => parseCopyCheck(text, toRead.length),
        complete: completeForProject(context.projectId, {
          estimateOutputTokens: 200 + toRead.length * 80,
        }),
      })
      if (!answer.ok) return { ok: false, error: answer.issue }
      read = answer.value
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }
  let next = 0
  return {
    ok: true,
    verdicts: figures.map((problem) =>
      problem === '' ? read[next++]! : { ok: false, reason: problem },
    ),
  }
}
