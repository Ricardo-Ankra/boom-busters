# Invented cast: the same person in every still, for channels about ideas

**Date:** 2026-12-09. **Status:** draft for review. **Follows:** decision 253
(cast references) and its addendum (j), decision 264 (sets, the cast's twin),
decision 252 (the House Visual Bible's People section).

## Why

The Cast was built for Boom & Busters, where the founders and CEOs are the
story. It does two jobs there:

1. **Likeness.** The still has to look like the real Adam Neumann, so the
   producer uploads photographs and every still that shows him carries them.
2. **Consistency.** Because every still of him carries the same photographs,
   he is the same person in shot 3 and shot 40.

The Psych channel needs the second job and not the first. Its films are
about a behaviour ("why do we procrastinate", "the psychology of people who
over-apologise"), narrated in the second person. The researchers it cites
(Milgram, Ainsworth, Zimbardo) are footnotes, not leads, and uploading
photographs of them is effort that buys nothing the story needs.

Without a cast, the image model invents a new face for every still, so "you"
is a different person in each of twenty shots and the film reads as stock
imagery. The owner's call (2026-12-09): psych films get **invented cast
members, per film**. A small cast of fictional people the book writes for
the topic, each given a generated casting portrait that then works exactly
like an uploaded cast photo.

## Goals

- A psych film's recurring people look the same in every still they appear
  in, with no upload by the producer.
- The book chooses the people to suit the topic (a student for
  procrastination, a couple for attachment), per film.
- The producer can redraw a character they dislike, from the Cast card, in
  one or two clicks.
- Real people a psych script names are never generated and never asked for
  as uploads.

## Non-goals

- A channel-wide recurring character or mascot. Per film was the owner's
  choice; the table stays shaped so a channel library could sit above it
  later, as decision 253 already noted, but nothing here builds one.
- Changing how Boom & Busters works. Real-person mode is byte-for-byte what
  ships today.
- Video (hero clips) of invented characters. They inherit whatever the cast
  gets later, nothing more.

## Anti-goals (a failure even if it technically works)

- An invented character who resembles a real or public person.
- A Boom & Busters book, shot list or still prompt that changes in any way.
- A film that waits on the producer before its stills can be consistent.
  If the portraits only exist once someone clicks a button, a forgotten
  click puts us back to twenty different faces.
- Psych stills that show a generated likeness of a real researcher.

## Constraints

- **Parked runs replay old step results** (memory note): any new field read
  in the runner is read inside the step that uses it, never outside.
- **The house craft text is shared by all channels** and is embedded from
  `direction-craft.md`; a phrase a test asserts must sit whole on one line,
  then re-embed.
- **Lift fixtures** hold the Boom & Busters prompts byte for byte. They must
  not change.
- **The frozen bible.** A project reads the bible version it started with
  (`projects` column: "the bible version the project started with; editing
  the bible never moves it"). The freeze point is project start, not the
  first book draft, so the new mode applies only to projects started after
  the owner sets it, and a psych project already in flight keeps behaving as
  it does today.
- Image spend in production runs is normal pipeline spend and is recorded in
  `cost_ledger` like any still. In development everything runs on mock
  providers.

## Approaches considered

- **A. Invented characters inside the existing Cast (chosen).** A cast mode
  on the channel bible; a `kind` on each cast member; the book writes
  characters; the app generates a casting portrait for each through the
  same candidate route set plates use. After the portrait exists, an
  invented member is an ordinary photographed cast member, so the `depicts`
  join, still routing, reference spreading, warnings and the Cast card all
  work unchanged. Least new code; the precedent (generated set plates) is
  already in production.
- **B. A separate "characters" table, the cast's twin** (as sets are). Every
  join, warning, routing rule and card would be duplicated for people who
  behave identically once photographed. Rejected.
- **C. Text descriptions only, no portrait.** Cheapest, and does not work:
  decision 253's own premise is that text cannot pin a face. Rejected.

## Design

### 1. Cast mode on the channel bible

`ChannelBibleSchema` gains `castMode: z.enum(['real', 'invented']).default('real')`,
in the **look** section beside `visualRegister`. The owner sets Psych to
`invented` in Settings; Boom & Busters stays `real` by default. No data
migration: stored bibles without the key read as `real`.

Every place below that branches on the mode reads it from the project's
frozen bible (`BibleInUse`), never from the channel's current bible.

### 2. The Director's Book writes characters

`DirectorsBookSchema` gains
`characters: z.array(CharacterSchema).max(3).default([])`, where

```
CharacterSchema = {
  name: string,           // an invented given name, the join key ("Maya")
  role: string,           // "the viewer: the 'you' of the narration"
  identityString: string, // the look: age range, build, hair, skin tone,
                          // everyday clothing; draws the portrait
  guardrail: string,      // topic-specific exclusions
}
```

The default keeps every stored book parsing.

In **invented** mode the book request:

- asks for one to three characters, the first always the protagonist who
  stands for "you";
- names them with an ordinary invented first name only, never a real or
  famous person's name, unique within the film;
- describes each one's look in `identityString` (no named real person as a
  comparison);
- writes every real person the claims name (researchers, historical
  subjects) as a principal with depiction `"archival-only"`. Study
  participants, passers-by and crowds stay `"anonymous"` extras, as today.

In **real** mode the request is unchanged and never mentions characters;
`characters` is dropped if a model volunteers it.

`renderDirectorsBook` prints a `Characters:` block (name, role, look,
guardrail) when the list is non-empty, so the shot list knows who exists.
The book repair (decision 292) trims character text to `BOOK_TEXT_MAX` like
the principals'.

**The shot list's inputs mirror the principals exactly** (builder's call
settled here). Today a real principal reaches the shot list twice: in the
book block, with its identity string, and in the `photographed` list from
the `load-cast-and-sets` step, and the existing rule says a photographed
person's prompt carries no physical description. Characters follow the same
path with no new rule: the book block plus the `photographed` list.

**The Direction card** shows characters as editable lines, in the same way
it shows principals today. The authority rule is the one principals already
follow: the book only *seeds*. Once a name exists in `cast_members`, the
Cast card is the source of truth for it, and a later edit to that
character's look in the book does not change the member or its portrait.
A name added in the book is seeded (and its portrait made) on the next
run. A name the producer removed on the Cast card stays removed.

### 3. Seeding the cast

- `cast_members` gains `kind text not null default 'real'` (`'real' | 'invented'`),
  a new migration. `CastMemberSchema` gains the field.
- `CastPhotoSchema` gains `origin: z.enum(['uploaded', 'generated']).default('uploaded')`,
  mirroring `SetPlateSchema`. Stored photos read as uploaded.
- In **invented** mode `seedCastFromPrincipals` seeds nothing: real people
  never enter an invented-mode cast. A new `seedCastFromCharacters` inserts
  each character as `kind: 'invented'`, with the same rules the principals
  seeder has: skip a name already present, respect a dismissed member, and
  tolerate a racing draft (`onConflictDoNothing`).
- In **real** mode nothing changes.

`castWarnings` compares the cast against principals plus characters, so an
invented member is not reported as "the book has no principal for Maya".

### 4. The casting portrait

**Automatic, in the visuals runner.** The runner's `directors-book` step
drafts (or loads) the book and seeds the cast; its `load-cast-and-sets`
step then reads the cast for the shot list. There is no producer approval
between them: the plan screen reviews the book and shot list together
afterwards. The portrait steps go **between those two steps**. For each
invented member holding no photograph, one step generates a front portrait
and stores it as that member's photo (`view: 'front'`,
`origin: 'generated'`). So the `photographed` list already contains the
characters, and every brief can name them in `depicts`.

A redraft of the book (`visuals-replanner` calls `draftDirectorsBook`) does
not re-buy portraits. Seeding skips names that already exist, so the
portrait step finds them photographed. Only a new name costs a portrait.

- One step per character, named by the member's id, so a retry never buys
  the same portrait twice.
- The first candidate is taken; the producer can redraw from the card.
- A failed or refused portrait never stops the stage. The member stays
  unphotographed and behaves as an unphotographed real cast member does
  today: briefs may still name them, and those stills are drawn from the
  identity text, so the face can vary. The plan screen's existing reference
  warnings name the member. The card offers Generate, and after that the
  existing redo of the affected stills brings them into line. This is my
  call: a failed portrait should be rare, and blocking the film on it would
  cost more than an occasional inconsistent still.
- Cost: one image per character at the plain stills route's price (about
  $0.04 to $0.14), at most three per film, written to `cost_ledger` as any
  still is.

**The prompt.** A new `StillKind`, `'portrait'`, in `still-prompt.ts`: a
plain photographic head-and-shoulders casting portrait, facing the camera,
neutral expression, even soft light, plain neutral background, everyday
clothing from `identityString`, the film's era locks applied to clothing and
hair. It states that the face is an ordinary person resembling no real or
public person. No framing lead, no set, no references for the first
portrait. Routed on the plain stills route.

**From the card**, mirroring the set's plate flow (`generateSetPlateAction`
then `chooseSetPlateAction`):

- **Generate again**: new candidates from the current look line; the
  producer picks one; it replaces the generated front portrait. Uploaded
  photos are never replaced.
- **Generate another angle**: a three-quarter view conditioned on the
  front portrait, on the cast route (references). Up to `MAX_CAST_PHOTOS`,
  so `spreadReferencePhotos` can spend spare slots on it as it does for
  uploads.
- **Upload a photo** stays available (a producer may have a stock photo
  they prefer).
- Editing the look line does not redraw by itself; Generate again does.

A redraw does not touch stills already generated. Existing staleness rules
decide what the board flags, as they do when an uploaded photo changes.

### 5. The People rules in invented mode

`directionCraft(bible)` swaps the House Visual Bible's `## People` section
for an invented-mode section when `castMode` is `invented`. The section is a
second block in `direction-craft.md` (or a sibling file embedded the same
way); the real-mode section is untouched, so the Boom & Busters prompts and
lift fixtures stay identical. Every prompt that calls `directionCraft`
(book, shot list, rebrief, redirect) gets the right one.

The invented-mode section says, in substance:

- The film's recurring people are its characters, listed in the book. They
  are fictional; their faces resemble no real or public person.
- The protagonist is the "you" of the narration: shown doing what the
  narration describes, in ordinary settings, at natural scale, lit by the
  room.
- A photographed character's prompt names them and carries no physical
  description (the existing rule, kept).
- Real people the claims name are never generated. Their beats are an
  archival slot the producer fills, or a redirect: the apparatus, the room,
  the paper, the result, or a character living the finding.
- Study participants and crowds are anonymous extras, described by role,
  age range and clothing, faces natural and visible.
- The defamation and mockery line, and "mood from the room, never the
  face", carry over unchanged.

The channel's own `directionRulesMd` still layers on top, as today.

### 6. The YouTube altered-content label

**Decided by the owner (2026-12-09): on.** Today the label is set when a
chosen still depicts a cast member (`syntheticLikenesses`,
`lineUpDepicts`); anonymous generated people do not set it. Invented
characters are cast members, so the existing cast-wide check already labels
any psych video with a character in a chosen still. The check and the
publish runner do not change.

Only the publish screen's copy changes. "AI likenesses of real people
(names)" becomes accurate for both kinds: real members are listed as AI
likenesses of real people, invented ones as AI-generated invented people.
That needs the member's `kind` on the screen's side only.

Considered and declined: leaving the label off for invented characters, as
for anonymous extras. YouTube asks for the label on realistic content a
viewer could mistake for real, and a photographic invented person arguably
fits.

### 7. The Cast card in invented mode

```
Cast (invented for this film)
┌──────────┬──────────────────────────────────────────────┐
│ [photo]  │ Maya, the viewer: the "you" of the narration │
│          │ Look: late twenties, slim, dark curly hair,  │
│          │ grey hoodie, laptop bag            [Edit]    │
│          │ [Generate again] [Generate another angle]    │
│          │ [Upload a photo] [Remove]                    │
└──────────┴──────────────────────────────────────────────┘
[Add a character]   [Restore from the book]
```

- A generated photo carries a small "generated" tag, as generated plates do.
- No X handle field and no "find a photo by URL" prompt for invented
  members; the URL upload path stays reachable through Upload.
- **Add a character** inserts an invented member by name, role and look,
  and generates its portrait on save. Like every card generation (Generate
  again, another angle), it is a server action that mirrors
  `generateSetPlateAction` and `chooseSetPlateAction`: synchronous, through
  `generateStillCandidates`, recorded in `cost_ledger` like any plate.
- Real mode keeps today's card.

### 8. Mock mode

`mockDirectorsBook` returns one character in invented mode (a `[mock]` name)
and no characters in real mode. The portrait goes through the mock image
provider like any mock still, so `pnpm e2e` exercises the whole path with
no spend.

## Tests (land with the code)

- Schemas: `castMode` default and strict write; `characters` default on an
  old book; `kind` and photo `origin` defaults; `castWarnings` with
  characters.
- Prompts: real-mode book, shot list, rebrief and redirect requests are
  unchanged (the existing lift fixtures pass untouched); invented-mode
  requests carry the swapped People section and the characters block; new
  lift fixtures for invented mode.
- DB: `seedCastFromCharacters` skips existing and dismissed names; invented
  mode seeds no principals.
- Runner: one portrait step per unphotographed character; a failed portrait
  leaves the member unphotographed and the stage succeeds; a retry does not
  re-buy; the shot list request lists characters as photographed.
- Card: Generate again and choose; another angle; upload still works; real
  mode card unchanged.
- e2e: an invented-mode project reaches the board with the character's
  portrait on the Cast card and the character in a still's `depicts`.
- Publish: a psych video with an invented character in a chosen still sets
  the label, and the publish screen names that character as an invented
  person, not a real one.

## Left to the builder

- Whether the invented People section lives in `direction-craft.md` or a
  sibling file, provided both embed the same way and the real-mode text is
  unchanged.
- The exact portrait prompt wording, within section 4's content.
- Step names, action names, and the migration number (check the journal
  against origin/master; numbers collide across sessions).
- The decision number in PROGRESS.md, picked at merge time.
