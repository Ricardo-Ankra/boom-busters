# Titles and descriptions built with vidIQ

Date: 2026-12-25. Approved by the owner the same day, with a trial of vidIQ's
title generator first. The trial failed its own rule (see "The trial"), so the
titles are written by our writer, approach A.
Follows the Publish stage audit and decision 575.

## Why

The owner asked for high-scoring titles and descriptions that are about the
piece they sit on, the film or the one Short. Today vidIQ marks titles after
they are written and little happens with the mark.

## How it works today

| Step | Film | Short |
|---|---|---|
| Search phrase | From the case research. None if the project started without it, and none can be added later | The film's phrase only |
| Titles written | 8, by our own writer | 3, by our own writer |
| Scored by vidIQ | The first 3, and only with case research | All 3 |
| After scoring | Listed in the order written | Listed in the order written |
| Fact check on titles | In the instructions only | In the instructions only |
| Description | Written once, not checked | Written once, not checked |

Three findings shaped this design:

1. **vidIQ sells the same thing two ways.** Scoring one title costs 5 credits.
   Its title generator returns up to 10 titles, already scored, for 5 credits.
   The app has never used the generator, and after the trial it will not.
2. **vidIQ has no score for descriptions.** Its tools score titles and
   thumbnails. A "high-scoring description" has to mean one that passes our own
   checks.
3. **The title score knows nothing about the film.** It reads the title, the
   format and the channel, and estimates clicks. It cannot tell a true title
   from an invented one, so facts must be checked before scores are compared. In
   the trial the false titles scored higher on average than the true ones.

One correction to the audit: scores do reach the thumbnail planner, as a note
beside each title. What is missing is any ranking, any score on the titles the
planner writes itself, and any score on the line-up screen.

## What the owner gets

One button on every film and Short: **Write title, description and tags**. It
runs in the background and shows which step it is on. The separate buttons stay
for redoing one part.

```
Search phrase   emad mostaque    [Change]
                (searches a month, competition, when it was measured)

Titles, best first
  1. <title>      VidIQ 78   Best
  2. <title>      VidIQ 74
  3. <title>      VidIQ 71   Its figure is first heard at 11:51
  [Show 5 more]   3 left out: 2 said something the research does not
                  support, 1 stated an allegation as fact

Description     Search phrase in the opening: yes
                Every figure is in the research: yes
                About this Short: yes
```

The numbers above only show the layout. They are not measurements.

## Design

### 1. A search phrase for every film and Short

The phrase is what somebody would type to find this video. It is stored with
the video's draft text, so no database change is needed.

- **Film with case research:** the research's target phrase. Free.
- **Film without it** (Stability AI, for example): the model names up to two
  starting phrases, usually the company and the person. vidIQ looks up each
  with its related searches, at 5 credits a lookup.
- **Short:** first, any phrase already measured for its film that the Short
  itself says. That is free. If there is none, one lookup on the person or
  company the Short names, for 5 credits.

A Short's phrase must be spoken in the Short. The app picks the best phrase
with the rule case research uses, and marks it "weak" when it falls below that
rule's floor. The owner can pick another from the list or type their own (5
credits to measure). A reading is reused for 30 days.

A person's name is preferred when it measures well. Earlier reviews of this
channel found its search views come mostly from people's names.

### 2. Titles: write, check, score, try again, rank

1. **Our writer writes 8 titles for a film, 3 for a Short**, as now, with the
   search phrase in front of it.
2. **Every title is checked before it is scored**, so no credits go on a title
   that cannot be used:
   - by code: each figure must be in the verified claims, reading "nine" and "9"
     as the same number;
   - by the model, against the claims: the title must say something the claims
     support, not only use their numbers; an allegation must not be stated as
     fact, or hinted at in a question; and a Short's title must be about that
     Short.
   Titles that fail are dropped, with the count and reasons shown.
3. **vidIQ scores the ones that pass**, at 5 credits each.
4. **Our writer tries again**, 4 more for a film and 2 for a Short. It sees the
   scored titles and is asked for different angles on the same facts. It is not
   asked to beat the best score, because the trial showed that high scores go to
   titles that claim too much. These are checked and scored the same way.
5. **The list is ranked.** Titles that name the subject, or hold the search
   phrase, and have every part the format requires come first. Within each
   group the higher score wins. Unscored titles go last.

A film shows its best 3 with the rest behind a button, 8 at most. A Short keeps
3, as the owner chose in decision 565. The owner's own titles are never removed
or reworded, and nothing is selected without a press.

If a film title's figure is first heard after 90 seconds, the title carries a
note with the time. It is a note and not a block. In the 11 December review the
Theranos title promised something the film reaches at 11:51.

### 3. Descriptions: one job for the opening, then checks

The current instructions give the first 150 characters up to four jobs: the
subject with its figures, the exact search phrase, a channel keyword and a
dated scene. One result was "Inflection AI Microsoft acquihire what happened
is the question...".

The new rule for the first sentence: say what happened, to whom, in plain
English, using the words of the search phrase in any order. The channel keyword
moves to the tags. The rest of the description keeps its present shape.

After writing, the app checks that:

- the words of the search phrase are in the first 150 characters;
- every figure is in the verified claims;
- a Short's description is about that Short, and is not the film's;
- it does not open with the title repeated.

A failure is sent back to the writer once, with the reason. If it fails again
the text is kept and the failed check is shown, so the owner can fix it by hand.
This uses no vidIQ credits.

### 4. Tags

The search phrase goes first. Everything else stays as it is. YouTube says tags
play a minimal role, so no credits are spent on them without a press.

### 5. Scores reach the thumbnails and the line-up

- The thumbnail planner gets the ranked list and is told to take from the top
  unless its idea needs a new title.
- A new title the planner writes is scored when the set lands: 3 at most, 15
  credits.
- The line-up shows each variant's score beside its title.

YouTube's Test & Compare still decides the winner. Having the scores beside the
results will show, over several films, whether vidIQ's favourite tends to win.

## What it costs

vidIQ credits for each press of the main button:

| | Now | New, at most |
|---|---|---|
| Film with case research | 15 | 60 |
| Film without it | 0, nothing is scored | 70 |
| Short, phrase already known | 15 | 25 |
| Short, phrase looked up | not possible | 30 |

One film with case research and eight Shorts comes to between 260 and 300
credits at most, plus up to 15 when a thumbnail set is made. A title dropped by
the checks is not scored, so the real figure is often lower. The plan renews
2,000 credits a cycle and the app's own monthly cap is 1,000 by default, which
is about three such films with little left for case research. The model calls are
extra and count against the usual budget.

The confirmation shows the most a press can cost. If the credits, the cap or
vidIQ itself is not available, the first 8 or 3 titles are still written and
checked. They are left unscored, and the screen says why.

## Approaches considered

**A. Our writer writes, vidIQ scores, our writer tries again. Chosen after the
trial.** Closest to today and the best grounded in the film. It costs up to 60
credits a film (8 titles, then 4) and 25 a Short.

**B. vidIQ's generator alone.** Cheapest, at 5 credits. It does not know the
channel's style or which claims are allegations, and after the checks there may
be little left.

**C. Both.** vidIQ's generator supplies a wide, scored set cheaply and our writer
adds to it. This was the recommendation until the trial.

## The trial

Three calls on one published film and two of its Shorts, 15 credits, using only
public text. The rule agreed beforehand was that at least half the titles must
survive the fact checks. **14 of 30 did.** Of the six titles that scored 90 or
more, five were false or misleading. Every title and verdict is in
`2026-12-25-vidiq-titles-descriptions-probe.md`.

It changed two things besides the choice of writer: the fact check has to judge
what a title says and not only its numbers, and no writer is told to chase the
score.

## Limits

- A score is vidIQ's estimate of clicks. It does not promise views, and it has
  not been compared with this channel's results. It is used only to order titles
  that have already passed the checks.
- Earlier reviews found that weak openings cost the channel more viewers than
  titles do. Better text helps people find and choose a video. It will not keep
  them watching.
- A live video's title and thumbnail are still never changed by the app. A new
  description reaches a live video only through "Update on YouTube".
- Films that already have titles keep them until the button is pressed.

## Build order

Each step works on its own and ships with tests, using mock answers.

1. The search phrase, with its lookup and picker.
2. The title steps: write, check, score, try again, rank. Films no longer need
   case research to be scored. The check is run over the trial's 30 titles first:
   it must reject the clearly false ones and keep the good ones.
3. The description rule and its checks.
4. Scores in the thumbnail planner and the line-up.
5. The background job and the main button.

It ships with the normal deploy. The new background job needs the Inngest
registration refreshed afterwards.

## Out of scope

The redesign of the Publish screen, which comes next; scoring thumbnails with
vidIQ; and adding case research to a project that has already started.
