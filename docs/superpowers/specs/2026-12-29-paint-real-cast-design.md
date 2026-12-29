# Painting a real person as a cast member

Approved by the owner in conversation on 2026-12-29. Decision 589 (check the
number again before merging).

## Why

Decision 574 stops any prompt that names a real person the film never draws,
because three stills had shown invented faces for named scientists. It also
stops the owner when they want the person shown. The case that raised it: a
painted psychology film, a shot of Thomas Gilovich, a card offering only
Redirect and Upload.

The owner wants a generated painting of the person, made as a cast member so the
face is the same in every shot. Not a photograph, and no photograph is needed.

## What the owner sees

- The held shot's card gains a first button, **Paint Thomas Gilovich as a cast
  member**, with its cost. One press adds the person to the cast, paints their
  portrait in the channel's style, rewrites the shot as a painting and, on the
  board, fetches it.
- Once the portrait exists, another held shot of the same person says **Show
  Thomas Gilovich's painted portrait here** and pays for the still alone.
- On the Cast card the person has a full row, marked as a real person: edit the
  look, Generate again, another angle, upload a photo, remove. A real person on
  an invented film with no portrait has a **Paint as a cast member** button
  beside Remove.

## Rules

- The portrait is the permission. In an invented film, a real person in the cast
  with at least one photo may be drawn. Anyone else is held back as before.
  Removing the person, or their last photo, holds them back again.
- A real-cast film is unchanged. "archival-only" there is the producer's own
  legal choice, and the Direction card changes it.
- The person stays `kind: 'real'`, so Publish lists them under "AI likenesses of
  real people" and the altered-content label is set.
- The check for "a genuine photograph" in a painted film stays. The shot's brief
  is rewritten to a plain painted portrait when its own words would still be
  held; otherwise the words are kept and the person is listed in `depicts`.
- The look comes from the book's identity string for that person. When that
  string only says they are archival, the look is their role and everyday
  clothing. The look never guesses anything else about them.
- The planner may show an owner-cast real person, in a plain portrait or at their
  own work, and never doing something the claims do not say. It is not told off
  for leaving them out.
- A portrait is never painted for a real person automatically.

## Approaches

1. **Drop the check.** One line, but any named person gets a different made-up
   face in every shot. Rejected.
2. **Add the person as an invented character.** Works today by hand, but the film
   would record a real person as made up and label them so. Rejected.
3. **The owner casts the person, and the portrait lifts the hold for them.**
   Chosen.

## Limits

Without a photo the painting is not a true likeness; the cast row says so. No
migration, no stack deploy, no change to films the owner does not touch.
