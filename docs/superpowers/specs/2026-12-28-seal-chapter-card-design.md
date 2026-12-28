# Seal chapter card for Boom & Busters

Date: 2026-12-28. Status: approved by the owner on 2026-12-28.

![The seal card, wide and tall, with a short and a long title](2026-12-28-seal-chapter-card-mockup.png)

## Why

Boom & Busters still opens its chapters with the plain card: a thin title under
a red rule. Human Psychology Explained moved to a bold, numbered card in
decision 572. The owner asked for the same step up here, drawn in the
engraved-banknote style of the channel's motion graphics, and then asked for no
photo on it.

## Goals

- A viewer sees "new chapter" at once, and which one it is.
- The card looks like it belongs with the channel's motion graphics.
- Every film gets the same card, with nothing extra to generate, pay for or check.

## Not included

- No photo and no drawing of the chapter's subject.
- No change to the Human Psychology Explained card, or to any other channel.
- No change to the film title card or to Shorts, which have no chapter cards.
- No change to how long a card stays up.

## Approaches

Designs the owner saw as mockups:

| Design | Outcome |
|---|---|
| A, B, C: photo in a certificate frame, photo turned into engraving, photo in a medallion | Dropped. The owner does not want a photo. |
| **D: a giant red seal holding the number** | **Chosen.** Bold, readable when small, the same on every film. |
| E: everything centred between engraved wave bands | Larger title, but a smaller number and a quieter card. |
| F: an engraved drawing of the chapter's subject | Says the most, but needs about six new drawings per film, each paid for and checked. |

Ways to build it:

1. **A new choice in the Chapter card setting (recommended).** It works like
   the picture card, so number and total are already worked out. It needs a
   deploy of all three parts of the app.
2. **Upload it as the channel's own card design.** No deploy, but those designs
   are only given the title, so the card could not show its number.
3. **Restyle the existing picture card per channel.** Less new code at first,
   but every later change to one channel's card could break the other's.

## The card

- **Border:** a certificate frame round the whole picture, with a double line,
  fine ticks between the lines and a solid block in each corner.
- **Seal:** a red disc with the number in near black, inside a ring of
  interlaced engraved lines. The lines are bolder than in the first mockups.
- **Title:** heavy Inter in off white, as written in the script. Up to 150 px
  on a 1080p frame. A long title breaks into up to four lines, and a long word
  makes the type smaller so that it never touches the seal.
- **Ticks:** one per card. Earlier ones are hatched, the current one is red and
  later ones are empty. They get narrower when a film has too many to fit.
- **Number:** counts cards, not chapters. The opening has no card, so the first
  card says 1. Numbers of 10 and up are set smaller to fit the disc.
- **Wide frame:** title left, seal right. **Tall frame:** seal above the title.
  Today only the portrait preview in Settings uses the tall layout.
- **Colours and fonts** come from the Brand Kit. If the accent is too close to
  the number's colour, the number switches to the brand's other ink.

## Movement

1. The border and the engraved ring draw on over about 0.7 seconds.
2. The red disc and number appear as the ring closes, with no bounce.
3. Title words arrive one at a time, at the pace every card already uses.
4. The ticks appear after the last word, and then the card holds still.
5. It fades out over 0.7 seconds, like every other card.

## What changes in the app

- **Setting:** `chapterCardVariant` gains `seal`, shown under Brand Kit,
  **Chapter card**, as "A large number in a banknote seal, with a bold title".
  The default stays as it is.
- **Timeline:** a chapter card overlay gains an optional `sealCard` holding
  `number` and `total`. It has no picture, so the code that resolves picture
  links does not change.
- **Compiler:** writes `sealCard` when the setting is `seal`, in place of the
  channel's card design.
- **Assembly:** skips loading the channel's card design for `seal`, as it
  already does for the picture card, so no note about an unused design appears.
- **Compositions:** a new `SealCard` component, drawn by `CardOverlay`. Title
  breaking reuses `cardTitleLayout`.
- **Settings preview:** plays the seal card when it is chosen, wide and tall.

## Testing

- Unit tests for the setting, the timeline schema, the compiler (numbers,
  total, no picture, other choices unchanged) and the assembly step.
- Component tests: one digit, two digits, one tick per card, long titles, a
  light background and the wide and tall layouts.
- Reference images for both layouts, and the browser test for the setting.
- All six chapter titles of the Mistral film rendered and looked at.
- A moving card encoded at a low YouTube-like bitrate and viewed at phone size.
  If the ring or border shimmers, the lines get thicker and fewer before release.

## Release

1. Deploy the web app, the render broker (`deploy:stacks boom-busters-broker`)
   and the compositions (`deploy:remotion`).
2. Only then choose the new card on Boom & Busters. The old broker refuses a
   film whose setting it does not know.
3. Cards are written at assembly. A film already assembled keeps its old cards
   until it is assembled again.

No database migration and no paid provider calls. The deploys and the switch on
the channel each wait for the owner's go-ahead.

## Left to the builder

Exact line counts and thicknesses in the ring, the smallest tick width, and the
easing of the draw-on, within the look of the mockup.
