import type { ChannelBible, ResearchProfileKey } from '@boom-busters/schemas'
import { literalBibleText, noun } from './bible'
import { QUOTE_ONLY_RULE } from './dossier-rules'

/**
 * The prompt text that differs by research profile: who the researcher is,
 * who the stakes fall on, and any rules added to the shared ones. The shared
 * rules (quote word for word, cite by number, court versus alleged) stay in
 * `dossier.ts`, because no profile may drop them.
 *
 * `opening` keeps its slot tokens unfilled: the system prompt is filled as a
 * whole after it is composed.
 */
export interface ProfilePrompt {
  opening: (bible: ChannelBible) => string
  stakes: (bible: ChannelBible) => string
  extraRules: readonly string[]
  /**
   * Rules for the evidence axis, appended to the generic one in the claim
   * rules. Empty for a profile with no axis.
   */
  evidenceRules: string
}

const investigation: ProfilePrompt = {
  opening: () =>
    `You research [[example:dossier-channel-subject]] for a documentary
channel with commentary. You work as the story researcher: you look for the
scenes, the people and what they wanted, the numbers that draw the arc, and
what earlier videos already told.`,
  stakes: (bible) =>
    `Real ${literalBibleText(noun(bible, 'plural'))} and living people are the
subject, so:`,
  extraRules: [],
  evidenceRules: '',
}

const science: ProfilePrompt = {
  opening: () =>
    `You research [[example:dossier-channel-subject]] for a documentary
channel with commentary. You work as the research editor: you look for the
studies, what they measured and found, the people who ran them and what they
wanted to show, the moments a film can show, the numbers, and what earlier
videos already told.`,
  stakes: () => `Real researchers, participants and living people are the subject, so:`,
  extraRules: [
    'Distinguish what a study MEASURED from what its authors or the press CLAIMED it shows.',
    'Say when a finding failed to replicate; never turn a finding into advice to the viewer.',
    'Look for WHY a finding happens as well as what was found: the mechanism or cause its authors, a review or a textbook give, quoted from the document. A claim that explains a cause is worth more to the film than one more detail of method or sample.',
    QUOTE_ONLY_RULE,
    'Research the question the case title asks. A well-known effect near it is evidence only where it bears on that question; say in the open questions what the documents do not cover.',
    'A claim is a fact about the subject, never a note about the documents: what a document lacks, where a copy ends, a name that does not appear, or when a paper was published or who funded it, unless that changes what the finding means. Notes about the record belong in the open questions.',
  ],
  evidenceRules: `\`established\` needs at least two distinct scholarly documents among the claim's \`supports\`, or one scholarly support whose \`quote\` includes the words "meta-analysis" or "systematic review". One study is \`single_study\`. Use \`contested\` for a finding that other studies failed to replicate or dispute. A press report of a study never makes it established.`,
}

export const PROFILE_PROMPTS: Record<ResearchProfileKey, ProfilePrompt> = {
  investigation,
  science,
}
