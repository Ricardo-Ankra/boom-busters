# Set occupants and the casting rule

Date: 2026-12-18. Status: draft for the owner's approval. Decision number
assigned at merge (parallel sessions collide on numbers).

## Why

Owner report, 2026-12-18, on the psych channel's films: "the animated
characters are inconsistent across the film besides the 3 characters we set.
So at the family table, the people sitting at the table always changed, which
makes it seem sloppy." The room holds; the people do not.

The cause is structural. Only the book's characters (and on psych the channel
character "You") get reference photographs. Everyone else is an extra, and an
extra exists only as words in one brief: "described by role, age range, build
and clothing" (`direction-craft.ts`, People section). Each chapter is planned
by its own call and each brief is written fresh, so the father at the table is
invented again in every shot. Set plates fix the room because they are
pictures; nothing pictures the people. The plates are empty by design
(`set-plates.ts`: "with no people in the room").

Two limits make "just cast them" fail today: the book casts at most 3
characters (`BOOK_CHARACTERS_MAX`, plus the channel character), and one still
carries at most 3 face photographs (`MAX_CHARACTER_REFERENCES`).

## The owner's rule (decided)

**The Director's Book decides who is who.** A person who appears in more than
one location is a cast member. A person who appears in only one location is an
**occupant** of that location's set. The rule enforces itself: occupants exist
only through their set, so the planner cannot carry one into another room.

## Goals

- People who share a scene look the same in every shot of that scene.
- People who travel between scenes look the same everywhere (cast).
- Both channels benefit: psych's family table, Boom & Busters' boardroom staff.

## Non-goals

- The model-proposed shot-matching pass (separate brainstorm, still open).
- A cheaper stills model for psych (separate, a side-by-side test pending).
- A "scene" concept spanning sets, cast and matching. Possibly later.
- Fresh 9:16 Short stills carrying set or cast references.
- Hero video clips.

## Anti-goals (a failure even if it technically works)

- Occupants appearing in shots of the empty room, or in another room.
- The occupied image's people overriding a cast member's face (a cast member
  turning into the father).
- A cast so large the planner confuses two people or forgets one.
- Any existing film changing, re-planning or re-buying a still on its own.

## Constraints

- Per-still reference budgets: the app's policy (`referenceBudgets`) under each
  model's own limits. Gemini 3.1 Flash Image takes 4 character and 10 object
  references, 3 Pro 5 and 6, 2.5 Flash undocumented (the app sends 3 and 2),
  fal 3 and 2. Set plates travel in the object pool.
- A brief's fields feed its fingerprint; a changed brief owes Fetch work. New
  fields must default so stored briefs hash as before.
- The painted medium (`imageLook.medium === 'painting'`) changes nouns in
  every prompt sentence ("reference images", "painted"); new sentences follow
  `referenceSentences`' pattern.
- Mock providers by default; any live run is asked for first, inside the $1
  live test budget.

## Approaches considered

**For the people in one room**

- **A. Fixed descriptions only.** The book writes each occupant's look once and
  it is stamped into every brief that shows them. Free, but words alone drift,
  especially in illustration. Kept as the backstop inside B, not on its own.
- **B. An occupied image per set (chosen).** The set gains a list of occupants
  and one extra reference image: the room with them in it. Shots that show the
  occupants carry it. Set images use the object pool, so this sidesteps the
  3-face limit, and it reuses the set machinery that already holds the room.
  Risk: a camera far from the image's viewpoint may still redraw them.
- **C. One master shot, the rest edited from it.** Strongest consistency, but
  shots wait on a master and it is the most pipeline work. The natural next
  step if B drifts.

**For the cast limit**

- Keep 3: forces travelling people into sets, which is the bug.
- Raise to a fixed 5: arbitrary in the same way 3 was.
- **Guidance plus a safety ceiling of 8 (chosen).** The 3 came from the
  invented-cast design (2026-12-09), reasoned only from portrait cost ("at
  most three per film", $0.04 to $0.14 each). Cost barely matters; story
  clarity and planner reliability do, and the casting rule plus "as few as the
  story allows" keeps the cast small by choice. The ceiling only stops a broken
  draft.

## The design

### 1. The book

- `DirectorsBookSchema.locations[]` gains `occupants`: an array of
  `{ label, look }`, at most 4 per location, default `[]`. `label` is how the
  narration and briefs refer to them ("the father"), `look` is a one-line
  identity string in the same register as a character's `identityString`
  ("50s, grey beard, navy jumper, reading glasses").
- The book prompt states the casting rule in both modes: a recurring person
  seen in more than one location is a character (invented mode) or a principal
  (real mode, unchanged); an unnamed person tied to one location is that
  location's occupant; passers-by and crowds stay anonymous extras as today.
  Occupants are never real people.
- `BOOK_CHARACTERS_MAX` becomes 8 (with the channel character, 9). The prompt
  stops saying "one to three" and says to cast only people who appear in more
  than one location, as few as the story allows. Every place that states,
  trims or renders the cap reads the constant (the repair's slice in
  `direction.ts`, the prompt text, any UI copy).

### 2. The set

- `project_sets` gains `occupants text not null default ''` (one line per
  person, `label: look`, editable on the set card, max 1200 characters) and
  `occupied_plate jsonb` nullable, holding one `SetPlate`. A separate column
  rather than a seventh entry in `plates`, so `platesForCamera`,
  `referencePlates`, the set sheet and the four-direction logic stay untouched
  and can never hand the occupied image to an empty-room shot.
- `seedSetsFromLocations` copies a location's occupants into a set it creates.
  It already leaves any set whose name exists alone, live or dismissed, so a
  redraft never touches an existing set's occupants, edited, cleared or never
  filled. A set seeded before this change gets occupants only from the card.
  No "edited" flag is needed.
- Each occupant line is at most 200 characters and a set holds at most 4, so
  the planner's set listing stays small.
- `ProjectSetSchema` gains `occupants` (string) and `occupiedPlate`
  (`SetPlateSchema.nullable()`), plus a parser `parseOccupants(text)` returning
  `{ label, look }[]`, tolerant of prose like `parseLayout`.

### 3. The occupied image

- Generated from the set's north plate as an object reference, plus the
  occupants' lines, on the reference-capable route. Prompt: the same room from
  the same viewpoint, at the same moment and light, with these people in it,
  each placed where the room puts them (seated at the table, at the counter),
  faces visible; nobody else in the room. Cast members are never in it.
- It is only ever generated by the owner, from the set card, as plates are
  today (`generateSetPlateAction`; no runner generates set images). The card
  offers "Generate occupied view" once the set has occupants and a north
  plate, with the same confirmation and cost line as "Generate a view", and
  the same button replaces it. Nothing generates it on seeding, on a redraft
  or on an approved film. Uploading one is allowed, like any plate.
- One occupied view per set, from the north viewpoint. Its job is the people,
  not the room's geometry: shots facing other walls still get their own wall
  plate beside it (section 5).
- A set with no occupants shows nothing new on its card.

### 4. The brief

- `StillBriefSchema` gains `occupants: z.boolean().optional()`. Absent means
  false, so stored briefs hash as before.
- `SET_RULES` gains: when the shot shows the set's occupants, set
  `"occupants": true` and refer to them by label in the prompt; never describe
  their faces or clothes (the references carry that); a shot of the empty room
  or of cast alone leaves it out.
- The set list the planner sees shows each set's occupants by label and look.
- A forgotten flag is caught as a note, never a block: a craft finding
  (`craftFindings`) flags a still whose set has occupants, whose prompt names
  an occupant's label, and whose `occupants` is not true ("shows the father
  but does not carry the occupied view"), in the same way it notes repeated
  motifs.
- The board's still card shows an "Occupants in shot" toggle when its set has
  occupants. Toggling it edits the brief like any brief edit (the slot owes
  work; nothing regenerates on its own; the toast says so).

### 5. Assembling the still

- `planStillReferences` takes the occupied image into account: when the brief
  has `occupants: true` and the set has an occupied plate, the occupied plate
  travels first and `platesForCamera` fills the rest, which puts the wall the
  camera faces next. For these shots the set's object allowance is one higher
  than `MAX_SET_REFERENCES` (3), still capped by the model's own object limit:
  on Gemini 3.1 Flash an east-facing shot carries the occupied view, the east
  plate and one adjacent plate; on a model limited to 2 it carries the
  occupied view and the east plate. Characters are unchanged and still come
  first overall.
- `referenceSentences` gains an occupants sentence, painted-aware: the image of
  `<set>` with its occupants is for the people only, and shows `<labels>`;
  keep each one's face, hair, age and clothing exactly; they sit where the
  text above places them; the room's walls and the camera come from the other
  images and the text. When cast members are also in the shot, it adds that
  `<cast names>` are not in that image and join the scene as the text says.
  The existing "Everyone else in the frame is a different person" sentence
  gains "apart from the occupants" when occupants travel, so the two do not
  argue. A cast member therefore never takes an occupant's face: the occupied
  image never contains cast (section 3), and the prompt says so.
- The occupants' look lines are stamped into the assembled prompt at read
  time (not into the stored brief, so no hash moves), as the text backstop. A
  brief with `occupants: true` whose set has no occupied image yet generates
  from the text alone, and the plan screen notes it.
- `routeForBrief` already sends any still with a set plate to the
  reference-capable route; an occupied plate counts the same way.
- The estimate and the generator keep reading the one shared function, so the
  bill and the run agree (the decision 253 lesson).

### 6. Group shots

- The shot-list prompt gains a framing rule: a still shows at most N cast
  faces clearly, where N is the character budget of the still's route; anyone
  beyond that is turned away, out of focus, or at the frame's edge.
- `MAX_CHARACTER_REFERENCES` stays 3 until the live test (section 8) shows 4
  holds faces apart on Gemini 3.1 Flash Image. If it does, it becomes 4;
  `referenceBudgets` already caps it at the model's own limit.

### 7. Existing films

Nothing changes on its own. To use this on a film already planned: add
occupants on the set card, generate the occupied view, toggle "Occupants in
shot" on the stills that need it, and fetch those slots. A book redraft and
re-plan picks everything up for new plans.

### 8. Live test (asked for before it runs)

On the live set harness (`apps/web/scripts/live-set-test.ts`), inside $1: one
set with three occupants and its occupied view, four stills facing north,
east, south and west, judged by eye for whether the occupants hold. Plus one
group still of four cast members at 3 photos and at 4 photos. Results go in
PROGRESS.md and decide section 6's number.

## Tests

- Schemas: occupants on the book and the set, `parseOccupants`, the brief
  field's default, the raised cap and its repair trim.
- Pure: `planStillReferences` (occupied plate first, then the camera's wall;
  an empty-room shot never gets it; object limits 0, 1, 2 and 10),
  `craftFindings` (the forgotten-flag note), `referenceSentences` (occupants
  sentence, the "apart from the occupants" change, painted nouns),
  `assembleStillPrompt` stamping looks without touching the stored brief.
- Prompts: the casting rule and the cap wording in the book prompt; the
  occupants rule and set listing in the shot-list prompt; the group framing
  rule. Bible phrases asserted by tests sit whole on one line.
- DB: migration, seeding occupants, an owner edit surviving a redraft, storing
  and replacing the occupied plate.
- Runner/actions: generating the occupied view (mock), refusing without a north
  plate, the estimate counting it.
- Board: the toggle shows only for sets with occupants; the set card's
  occupants field and button.
- E2E: on a seeded set, add occupants, generate the occupied view (mock),
  toggle a still, see the bill change.

## Left to the builder

- The set card's layout for the occupants field and occupied view.
- Exact prompt wording, within the rules above and the bible's register.
- The migration number (take the next free one at merge time).
- How `parseOccupants` treats a line with no colon (keep it whole, as
  `parseLayout` does with `rest`).

## Calls made without the owner (check these)

- Occupants are stored on the set, not the book alone, so the board can edit
  them after the plan is approved (the same reason sets have their own table).
- At most 4 occupants per location.
- A separate `occupied_plate` column instead of a new plate view.
- The occupied image takes the first object slot ahead of the wall the camera
  faces: people before rooms, as the app already spends references. Shots
  showing occupants get one extra object slot (3) where the model allows it,
  so they keep the camera's own wall.
- One occupied view per set, from the north, rather than one per direction;
  the live test shows whether that holds when the camera turns.
- The occupied view is generated only from the set card, never automatically.
- A forgotten "occupants" flag is a plan-screen note, not a block.
- Cast portrait spend is not capped separately: at the ceiling of 8, the worst
  case is about $1.12 a film at today's prices.
- The per-shot face limit stays 3 until the test says otherwise.
