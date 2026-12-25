/** What a "Write title, description and tags" run says it is doing (decision 579). */
export const TEXT_STEP = {
  starting: 'Waiting to start',
  phrase: 'Finding the search phrase',
  titles: 'Writing titles and checking them against the research',
  moreTitles: 'Writing a few more titles from different angles',
  scores: 'Scoring the titles with VidIQ',
  description: 'Writing and checking the description and tags',
} as const
