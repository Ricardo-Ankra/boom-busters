# Trial of vidIQ's title generator

Run on 2026-12-25 with the owner's approval. Three calls, 15 credits. Input:
facts taken from the public descriptions of one film (`rHCN4mdjPjA`) and two of
its Shorts (`RBcQnIcUWI8`, `ypBfLv2qJbE`), a plain working title, and three
public titles from the channel. Each call was told to use only those facts.

**Result: 14 of 30 titles passed.** The design's rule was half, so the generator
is not used. The verdicts are one reading by Claude against the supplied facts,
not a second person's. A softer reading of the borderline ones ("entire" for
"most staff", for example) would put the count slightly over half.

## What it showed

- **The false titles scored higher.** Rejected titles averaged 84.6 and passed
  titles 79.9. Of the six titles scoring 90 or more, five were rejected.
- **No figure was invented, but several were misused.** "How To Lose $4 Billion
  In Nine Months" uses two real numbers to say something that did not happen.
  Checking digits alone would have caught none of the false titles.
- **A digit check would also misfire.** The facts say "nine months" and two
  titles say "9". Number words and digits must be read as the same.
- **The titles closest to the second Short scored lowest**: 76, 59 and 56.
- Every Short title came with hashtags attached, which the score includes.

## Film: 3 of 10

| Score | Title | Verdict |
|---|---|---|
| 96 | How To Buy A Company Without Buying It: The Microsoft-Inflection Play | Pass |
| 92 | Did Microsoft Just Break The Rules Of Big Tech Acquisitions? | Hints at wrongdoing; the regulator cleared it |
| 92 | The Inflection AI Collapse: Why Microsoft Didn't Buy The Company | No collapse in the facts |
| 91 | Mustafa Suleyman Built A $4 Billion Company. Then Microsoft Took It For $650 Million. | Microsoft did not buy it |
| 91 | The $1.3 Billion Loophole: What Really Happened To Inflection AI? | $1.3 billion was a funding round |
| 90 | How To Lose $4 Billion In Nine Months: The Inflection AI Story | Did not happen |
| 88 | The Truth About The Microsoft-Inflection AI Deal | Pass |
| 86 | How Microsoft Hired An Entire Company Without Acquiring It | Most of the staff, not all |
| 84 | From DeepMind To Microsoft: The $650 Million Mystery Of Mustafa Suleyman | Pass |
| 82 | Mustafa Suleyman, Microsoft, And The $650 Million Deal That Bypassed Regulators | The regulator reviewed and cleared it |

## Short on the $650 million fee: 6 of 10

| Score | Title, without its hashtags | Verdict |
|---|---|---|
| 87 | The Secret Behind the $650 Million Inflection AI Licence Fee | Pass |
| 84 | Was the $650 Million Inflection AI Deal Actually a Merger? | Pass |
| 83 | Why Microsoft Paid $650 Million for Mustafa Suleyman's Team | Mostly for a licence |
| 83 | How Inflection AI Used $650 Million to Pay Off Investors | Pass |
| 81 | Did Microsoft Just Buy Inflection AI for $650 Million? | Pass, as a question |
| 81 | The $650 Million Deal That Saved Inflection AI | "Saved" is not in the facts |
| 81 | The Inflection AI Merger: How Microsoft Bypassed the Regulators | False |
| 81 | Microsoft Just Hired Almost the Entire Inflection AI Team | Pass |
| 77 | Britain's Regulator Cleared the $650 Million Microsoft Deal | Pass |
| 61 | Mustafa Suleyman Left Inflection AI for Microsoft: Here Is Why | The Short does not say why |

## Short on "entirely independent": 5 of 10

| Score | Title, without its hashtags | Verdict |
|---|---|---|
| 89 | How To Lose A Startup In 9 Months: The Inflection AI Story | He left by choice |
| 85 | The $1.3 Billion Inflection AI Deal: Was It A Lie? | Hints at a lie by a real company |
| 84 | How Microsoft Actually Acquired Inflection AI Without Buying It | It was not acquired |
| 84 | The Truth About The Microsoft-Inflection AI Shakeup | Pass |
| 83 | Inflection AI's Staff Exodus: Why They All Joined Microsoft | Most, not all |
| 83 | Did Microsoft Just Buy Inflection AI Through The Back Door? | Pass, as a question |
| 82 | The 9-Month Pivot That Shocked The AI World | "Shocked" is not in the facts; names nobody |
| 76 | Mustafa Suleyman Said Inflection Was Independent. Then This Happened | Pass, and closest to the Short |
| 59 | Mustafa Suleyman Left Inflection For Microsoft: The Inside Story | Pass |
| 56 | Mustafa Suleyman's Inflection AI Promise vs. Reality | Pass |

## The fact check, run over the same titles

Run on 2026-12-25, before anything was built on it. The check's own prompt was
answered by a small Claude model that saw the claims and titles but no verdicts.
No vidIQ credits and no app budget were used.

| Set | Titles | Same verdict as above | False ones let through | True ones refused |
|---|---|---|---|---|
| The trial's 30 | 30 | 27 | 1 of 16 | 2 of 14 |
| Two invented companies, 10 titles each | 20 | 19 | 0 of 9 | 1 of 11 |

- **Let through:** "How To Lose A Startup In 9 Months: The Inflection AI Story".
- **Refused though true:** "Microsoft Just Hired Almost the Entire Inflection AI
  Team", "Did Microsoft Just Buy Inflection AI Through The Back Door?" and "How
  Corvane Made €6 Million a Year From Customer Records". All three are close calls.

The first version of the prompt was too suspicious of teaser phrases, so it was
loosened once and run again; these are the second run's figures. The verdicts it
is measured against are one reading by Claude. The app sends this check to the
model set for metadata, Haiku 4.5 by default, which is an older model than the one
used here, so the first real runs should be read with care.
