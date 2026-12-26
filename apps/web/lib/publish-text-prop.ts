import { textJobRunning } from '@boom-busters/schemas'
import type {
  DescriptionCheck,
  PublishDraft,
  SearchPhrase,
  TextJob,
  TitleLeftOut,
} from '@boom-busters/schemas'

/** What the Publish screen shows about how a video's text was written (decision 579). */
export interface PublishTextProp {
  searchPhrase: SearchPhrase | null
  searchPhraseOptions: SearchPhrase[]
  /** Why there is no phrase, or only an old one; empty when all went well. */
  searchPhraseNote: string
  /** Written titles the fact check refused, and why. */
  titlesLeftOut: TitleLeftOut[]
  /** What the checks found in the description, with the words they read; null before one was written. */
  descriptionCheck: DescriptionCheck | null
  /** The last "Write title, description and tags" run; null before the first. */
  job: { running: boolean; state: TextJob['state']; step: string; error: string } | null
}

export const EMPTY_TEXT_PROP: PublishTextProp = {
  searchPhrase: null,
  searchPhraseOptions: [],
  searchPhraseNote: '',
  titlesLeftOut: [],
  descriptionCheck: null,
  job: null,
}

export function textPropOf(draft: PublishDraft, now: Date = new Date()): PublishTextProp {
  const { textJob } = draft
  return {
    searchPhrase: draft.searchPhrase ?? null,
    searchPhraseOptions: draft.searchPhraseOptions,
    searchPhraseNote: draft.searchPhraseNote,
    titlesLeftOut: draft.titlesLeftOut,
    descriptionCheck: draft.descriptionCheck ?? null,
    job: textJob
      ? {
          // Decided here, on the server's clock: a run that died is not running.
          running: textJobRunning(textJob, now),
          state: textJob.state,
          step: textJob.step,
          error: textJob.error,
        }
      : null,
  }
}
