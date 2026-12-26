# Graphics only: a third choice under Short pictures

Date: 2026-12-26. Status: approved by the owner ("Proceed", 2026-12-26).

## Why

The owner sees retention holding on motion graphics and wants to try Shorts
made only of them. A review of 18 videos on 2026-12-26 did not confirm it once
position in the video was corrected for, so this is an experiment: the setting
must make graphics-only Shorts easy to alternate with normal ones. The one
Short with 100 or more views that opened on a graphic kept the most viewers at
8 seconds, so the opening graphic matters most.

## Goals

1. `features.shortPictures` gains `'graphics'`, labelled "Graphics only",
   per channel. The default stays "From the film".
2. Every shot of a point Short made with it is a designed graphic: a film
   graphic where one fits the words, else a new one. Both are designed for
   9:16 from the Short's words, as today (decisions 476 and 548).
3. The first shot shows the Short's biggest number, or its main claim when it
   says no number.
4. A graphic may cover words with no figure. A graphic over a figure must cite
   the claim it comes from.
5. At most 8 graphics. The estimate counts 8 designs and no stills.
6. Back-to-back graphics are not late: the hold after a graphic's last word is
   0.7 s in these Shorts, not 2.2 s.
7. A graphic that cannot be made becomes a still. The Short's card names it,
   and the studio offers "Redesign this graphic" on it.
8. A plan stores the choice it was made with, so switching the setting never
   raises warnings on Shorts made with another choice.

## Non-goals

- A choice per Short. The setting is per channel.
- Teaser and excerpt Shorts.
- Captions, the end card, and any change to "From the film" or "New for the
  Short".

## Anti-goals

- A number on screen that no claim holds.
- A paid design under the end card, where nobody sees it.
- A Short with an empty frame because a design failed.

## Approaches

1. **A third mode in the Short planner (chosen).** The planner knows every shot
   is a graphic and cuts for it.
2. Film graphics only. Smaller, but fails when the film has no graphic for a
   line: the Nate film has 7.
3. Plan as now, then swap stills for graphics. Keeps cuts timed for stills
   (about 3 s), while a Short's graphics run about 9 s (median of 76).

## Calls made by the builder

- Only library entries that are designed code (`graphic-code`) are offered. An
  old chart card is not paced by its words.
- The planner is told, and the parser enforces, that no shot starts in the
  bridge: the end card covers it. A shot that does is dropped with a repair
  note, and the graphic before it runs on.
- A graphic cites at most 6 claims, the most a stored brief can hold.
- A fallback still shows a place, an object or a document, never a person: a
  fallback carries no reference photos.
- A plan stored before this change carries no choice. It is read as "New for
  the Short" when the channel is on that, else as "From the film".
- No migration (both fields live in jsonb) and no broker or Remotion deploy:
  the timeline schema does not change.
