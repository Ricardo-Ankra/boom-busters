/**
 * Wording rules shared by the research prompts. They live in a leaf module so
 * `dossier.ts` and `dossier-profiles.ts` can both use them without importing
 * each other. `dossier.ts` re-exports them.
 */
export const NAME_AS_PRINTED_RULE =
  'Name a person exactly as the cited document prints the name. An initial stays an initial; never supply a first name the document does not print.'
export const QUOTE_ONLY_RULE =
  '`text` states only what its quotes say: no cause, purpose, role or consequence the quotes do not state.'
export const REFERENCE_LIST_RULE =
  'A reference list, bibliography or citation page supports only the fact of publication: who published what, where and when.'
