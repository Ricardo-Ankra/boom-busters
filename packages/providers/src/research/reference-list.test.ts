import { describe, expect, it } from 'vitest'
import { looksLikeReferenceList } from './reference-list'

const entries = [
  'Modigliani, A. (1968). Embarrassment and embarrassability. Sociometry, 31, 313-326.',
  'Keltner, D., & Buswell, B. N. (1997). Embarrassment: Its distinct form and appeasement functions. Psychological Bulletin, 122, 250-270.',
  'Gilovich, T., Medvec, V. H., & Savitsky, K. (2000). The spotlight effect in social judgment. Journal of Personality and Social Psychology, 78, 211-222.',
  'Savitsky, K., Epley, N., & Gilovich, T. (2001). Do others judge us as harshly as we think? Journal of Personality and Social Psychology, 81, 44-56.',
  'Miller, R. S. (1987). Empathic embarrassment. Journal of Personality and Social Psychology, 53, 1061-1069.',
  'Edelmann, R. J. (1987). The psychology of embarrassment. Chichester: Wiley.',
  'Sabini, J., Siepmann, M., Stein, J., & Meyerowitz, M. (2000). Who is embarrassed by what? Cognition and Emotion, 14, 213-240.',
  'Parrott, W. G., & Smith, R. H. (1991). Embarrassment: Actual vs typical cases. Journal of Personality and Social Psychology, 60, 469-477.',
  'Tangney, J. P., Miller, R. S., Flicker, L., & Barlow, D. H. (1996). Are shame, guilt and embarrassment distinct emotions? JPSP, 70, 1256-1269.',
  'Goffman, E. (1956). Embarrassment and social organization. American Journal of Sociology, 62, 264-271.',
  'Cupchik, G. C., & Leventhal, H. (1974). Consistency between expressive behavior and the evaluation of humorous stimuli. JPSP, 30, 429-442.',
  'Apsler, R. (1975). Effects of embarrassment on behavior toward others. Journal of Personality and Social Psychology, 32, 145-153.',
  'Semin, G. R., & Manstead, A. S. R. (1982). The social implications of embarrassment displays. European Journal of Social Psychology, 12, 367-377.',
  'Buss, A. H. (1980). Self-consciousness and social anxiety. San Francisco: Freeman.',
  'Leary, M. R., & Meadows, S. (1991). Predictors, elicitors, and concomitants of social blushing. JPSP, 60, 254-262.',
  'Dijk, C., de Jong, P. J., & Peters, M. L. (2009). The remedial value of blushing in the context of transgressions. Cognition and Emotion, 23, 1148-1159.',
  'Feinberg, M., Willer, R., & Keltner, D. (2012). Flustered and faithful: Embarrassment as a signal of prosociality. JPSP, 102, 81-97.',
  'Cavalcanti, J. (2003). Social anxiety in adolescents. Developmental Psychology, 39, 12-20.',
  'Stipek, D. (1983). Shame and pride in young children. Child Development, 54, 1060-1071.',
  'Lewis, M. (1992). Shame: The exposed self. New York: Free Press.',
  'Darwin, C. (1872). The expression of the emotions in man and animals. London: Murray.',
]

describe('looksLikeReferenceList', () => {
  it('recognises a page of APA entries, one per line', () => {
    const page = `References on embarrassment\n${entries.join('\n')}`
    expect(entries.length).toBeGreaterThanOrEqual(20)
    expect(looksLikeReferenceList(page)).toBe(true)
  })

  it('recognises entries run together with several spaces', () => {
    expect(looksLikeReferenceList(entries.join('   '))).toBe(true)
    expect(looksLikeReferenceList(entries.join('\n\n'))).toBe(true)
  })

  it('rejects a plain article that cites three papers inline', () => {
    const sentence =
      'People often feel that everyone is watching them when they slip up in public, yet most onlookers barely register it. '
    const body = sentence.repeat(18)
    const article = [
      body,
      'In one study (Gilovich et al., 2000) students wore an embarrassing shirt into a room.',
      body,
      'Savitsky, Epley and Gilovich (2001) found that people overestimate how harshly others judge them.',
      body,
      'A later review (Keltner & Buswell, 1997) tied the feeling to appeasement.',
      body.repeat(2),
    ].join('\n\n')
    expect(article.split(/\s+/).length).toBeGreaterThan(1500)
    expect(looksLikeReferenceList(article)).toBe(false)
  })

  it('rejects an article with a handful of references at the foot', () => {
    const prose = 'The spotlight effect is a well known bias in social judgment. '.repeat(60)
    const foot = entries.slice(0, 3).join('\n')
    expect(looksLikeReferenceList(`${prose}\n\nReferences\n${foot}`)).toBe(false)
  })

  it('rejects an empty string', () => {
    expect(looksLikeReferenceList('')).toBe(false)
  })

  it('runs in linear time on a huge whitespace run', () => {
    const page = `${' '.repeat(100_000)}\n${'\n'.repeat(50_000)}${'\t'.repeat(50_000)}`
    const started = performance.now()
    expect(looksLikeReferenceList(page)).toBe(false)
    expect(performance.now() - started).toBeLessThan(200)
    expect(looksLikeReferenceList(`${' '.repeat(1000)}${entries.join('\n')}`)).toBe(true)
  })

  it('recognises entries that start with full given names', () => {
    const names = ['Andre', 'Dacher', 'Thomas', 'Kenneth', 'Robert', 'Mary']
    const full = Array.from(
      { length: 20 },
      (_, i) =>
        `Surname${String.fromCharCode(65 + i)}, ${names[i % 6]}${i % 2 ? ' Paul' : ''} (${1960 + i}). Embarrassment and embarrassability. Sociometry, 31, 313-326.`,
    )
    expect(looksLikeReferenceList(full.join('\n'))).toBe(true)
    expect(
      looksLikeReferenceList('Modigliani, Andre (1968). Embarrassment. Sociometry, 31, 313-326.'),
    ).toBe(false)
  })

  it('rejects a long article that ends with a bibliography', () => {
    const prose = 'The spotlight effect is a well known bias in social judgment. '
    const article = `${prose.repeat(Math.ceil(50_000 / prose.length))}\n\nReferences\n${entries.slice(0, 20).join('\n')}`
    expect(article.length).toBeGreaterThan(50_000)
    expect(looksLikeReferenceList(article)).toBe(false)
  })
})
