# The recurring character from your own picture (decision 533)

## Why

The Recurring character card in Settings (decision 531) asks for a Name, a
Role and a written Look, then draws three faces from the words. The owner
found the form confusing: describing a face in words is hard, and the Role
is always the same thing on this card. The film Cast card already works the
other way round (decision 253): upload a picture, a vision call writes the
description, the owner corrects it. The set inventory works the same way
(decision 275). The channel character should too.

## What changes

1. **Upload picture.** The card takes a picture of the character (JPEG, PNG
   or WebP up to 15 MB; an AVIF is converted in the browser first, as on the
   Cast card). It goes browser to R2 on a presigned PUT, the decision 213
   shape. The picture is the character's **reference**: it is not a face
   photo and is never copied into a film.
2. **The look is written from it.** On upload one vision call (the
   `direction` route, as cast identity) writes the Look from the picture,
   replacing what was there; the owner edits it as before. **Describe again**
   reruns the call on demand. Never show is not touched. If the call fails
   the picture is kept and the card says the look could not be written.
3. **Draw candidates draws from the picture** when there is one: the three
   front candidates carry the reference image as conditioning and the prompt
   asks for the same character, drawn in the channel's look rather than the
   picture's own style. The channel's character-sheet line (flat light,
   plain background, resembles no real person) still leads. With no picture
   it draws from the Look alone, as today.
4. **Use my picture as is.** Copies the reference into the character's
   photos as its front view (`origin: 'uploaded'`), replacing the old
   photos, as choosing a candidate does. For when the upload is already a
   finished sheet in the channel's style. The three-quarter view is then
   drawn from it as before.
5. **Remove picture.** Clears the reference. The photos are left alone.
6. **Role leaves the form.** The card writes the fixed role `the viewer` on
   every save. Existing rows keep their stored role until the next save.
   The book's protagonist rule already reads the role, so nothing else moves.
7. **Name gets a hint:** "The planner uses it to mark which shots show them."
   The card no longer prints the role line.

The real-cast card ("Used only when Cast is Invented characters") is
unchanged.

## Card layout

```
Recurring character
Shown wherever the narration means you. Drawn once for the channel; every new film gets a copy.

Mara
Look: early thirties, shoulder-length dark wavy hair, grey oversized T-shirt

[Your picture]  [Front view]  [Three-quarter view]

[Edit] [Upload picture] [Describe again] [Use my picture as is] [Remove picture]
[Draw candidates] [Draw the three-quarter view] [Remove]
```

Buttons appear only when they can act: Describe again, Use my picture as is
and Remove picture need a picture. Draw candidates needs a picture or a Look.
Upload picture reads "Replace picture" once one is held.

The add form has Name (required), Look (optional, hint: "Leave it empty and
upload a picture after saving; the look is written from it.") and Never show.

## Data

- `channel_characters.reference jsonb` (nullable), migration 0070. Holds one
  `CastPhoto` (view `front`, origin `uploaded`). `ChannelCharacterSchema`
  gains `reference: CastPhotoSchema.nullable()`.
- R2 key: `boom-busters/channels/<channelId>/characters/<characterId>/reference/<hash>.<ext>`,
  computed from the fingerprint so finalise only records an object this flow
  issued the URL for.
- `seedCastFromChannelCharacter` copies `photos` only. The reference never
  reaches a film.
- A replaced or removed reference's object is deleted unless a photo uses
  the same key (it never does: photos live one level up).

## The look prompt

`buildCharacterLookRequest` in `packages/providers/src/prompts`, beside
cast identity: one image, `direction` task, JSON `{"look": string}`, at most
`CAST_IDENTITY_MAX` characters, trimmed at its end if over (decision 293).
One sentence in this order: apparent age range, face shape, hair (colour,
length, style), facial hair, glasses or none, build, clothes with their
colours. Only what is visible. It never names a person the picture
resembles, never describes the drawing style or medium (the channel's look
decides that) and never guesses mood, health, nationality or ethnicity. It
does not begin with the name: the Look is the character's description, and
the name travels separately. Banned prompt words as for cast identity.
Mock mode returns a fixed `[mock]` look.

## Drawing from the picture

`portraitBrief` gains a `fromReference` option for the front view: the brief
names the character in `depicts`, the stand-in member's photos are the
reference alone, and the framing reads "A front view of the same character
as the reference image, head and shoulders, in this channel's look rather
than the reference image's own style." The reference rides the existing
cast-reference path (`referenceMaterials`), so its routing, reference limits
and pricing are the likeness route's, as a three-quarter view's already are.

## Actions (all re-check owner, channel writable, character is the channel's own)

- `createCharacterReferenceUploadAction(channelId, characterId, { mimeType, fileSize, contentHash })`
- `finaliseCharacterReferenceAction(channelId, characterId, { mimeType, contentHash, width, height })`:
  heads the object, records the reference, writes the look. Returns the
  character with a `warning` when the look could not be written.
- `describeCharacterAction(channelId, characterId)`
- `useReferenceAsFrontAction(channelId, characterId)`
- `removeCharacterReferenceAction(channelId, characterId)`
- `saveChannelCharacterAction` loses `role` from its input and writes `the viewer`.

The card's photo links include the reference's.

## Tests

- db: `setChannelCharacterReference` round trip, null clears, schema
  rejects a bad reference; seeding a film copies photos and not the reference.
- providers: the look request carries the one image, states the limit and
  the never-name rule; parse trims an over-long look; mock is fixed.
- portrait brief: `fromReference` names the character in `depicts` and says
  the channel's look leads.
- actions (test DB, mock providers): upload refused past 15 MB, for a bad
  type and a bad fingerprint; finalise refused when the object never
  arrived; finalise records the reference and writes the mock look over the
  old one; describe again rewrites it; use as is replaces photos with one
  uploaded front; remove clears the reference only; save writes role
  `the viewer`; drawing with a reference passes it as conditioning.
- card: no Role field; Name hint; picture buttons hidden without a picture;
  Draw candidates enabled with a picture and no Look.
- e2e `painted-channel.spec.ts`: drop the Role fill.

## Out of scope

- More than one reference picture.
- Uploading by web address (the Cast card's Add by URL).
- Rewriting Never show from the picture.
