# Shorts a stranger can follow: shared telling rules, and a study format

Date: 2026-12-27. Status: approved by the owner on 2026-12-27, including the stop to read scripts. Nothing is built yet.

All code references are to `origin/master` at 4afc2dab. The main checkout is far behind it: read and build from `origin/master`.

## Why

The owner reviewed the five Shorts of "Why You Instantly Dislike Some People (and Click With Others)" on 2026-12-27. The pictures are good. The scripts feel disjointed and rushed, and give too little context, and some joins between paragraphs sound clipped.

They asked for a separate strategy for Shorts: one Short per study, opening on what was being tested, what had to be found out and why, or on the shocking claim. They approved the five-part shape and the sample script below, with one correction: the opening said "scores" without saying scores of what.

What the review measured:

- The Short writer never receives the film's storytelling rules. `buildPointScriptRequest` and `buildTalkingPointsRequest` get the bible's script rules and the hook block only. The house style ("Spell it out for the listener"), the reading level, the science craft and the owner's passages (decisions 555 and 557) do not reach them.
- The Short rules work against context: a first sentence of 4 to 9 words with no setup and no question (decision 537), 95 to 125 words in all (decision 500), and a last line written to run into the first. Three of the five Shorts end mid-sentence.
- Pace is not the cause. The Shorts run at 173 words a minute overall and the film at 178.
- `SHORT_RULES.paragraphGapMs` is 150. The silence heard at a join is 240 ms at the median, against 530 ms between two sentences inside a paragraph. The film uses 700 ms.
- 8 of the 25 takes end while the sound is still at speech level (above -45 dBFS in the last 10 ms). They arrive like that from ElevenLabs.
- In a Graphics only Short no picture is planned from the last paragraph on, because "the end card covers them". Decision 537 removed the end card, so the last graphic holds 8 to 14 s.

## Goals

1. A viewer who has never seen the film understands every sentence of the Short the first time they hear it.
2. The opening makes them curious in one or two sentences that stand alone.
3. The narration is as unhurried at its joins as inside its paragraphs.
4. The five Shorts of the instant-dislike film can be made again this way.

## Non-goals

- The Boom & Busters story shape and its hook formulas. They stay; only the telling around them loosens.
- The film prompts of either channel, and calm films.
- The film's own takes. They have the same abrupt endings, less exposed at 700 ms. Left for later.
- The look of the graphics.
- Upload, scheduling and titles.

## What would make this a failure

- A Short that is longer but still leaves the listener asking "scores of what?" or "which clips?".
- A fact, number or reaction that is not in the film's script or its claims.
- A lecture: the curiosity goes because every sentence is background.

## Approaches considered

- **A. A separate study format for channels whose films explain.** Keeps hooks that suit money stories on Boom & Busters. On its own it leaves that channel's Shorts without the storytelling rules.
- **B. Loosen the one rule book for both channels.** Fixes the telling everywhere. On its own it forces a study and a money story into one shape.
- **A and B together. Chosen** (the owner, 2026-12-27: "A & B both have their merits"). The telling rules and the sound are shared by both channels; the shape, the opening and the length belong to each format.
- **C. Rewrite the five Shorts by hand.** Quickest, but the next film would have the same problem.

## What both channels share

These hold for every point Short made from now on, a story Short (Boom & Busters) or a study Short (Human Psychology Explained):

- **Nothing is mentioned before it is introduced.** No clips, group, person, deal or meeting the Short has not set up itself.
- **The film's "spell it out" rules reach the Short writer:** the house style, the reading level and the owner's passages. The film-structure rules (chapters, withholding, the opening's first minute) do not. Where a Short's own rules disagree, the Short's win and the prompt says so.
- **The opening makes sense alone** to someone who knows nothing about the film.
- **The last line is a complete sentence.** It never stops part-way to run into the opening.
- **The writer can use claims as well as the script**, so it can add who someone was or what they were asked. It gets the claims the point's source chapters cite, plus every other claim that shares a source with one of those. It never gets the whole project's claims, which would let another study or deal in. UNVERIFIED claims are left out. ALLEGED claims keep their marker and the film's attribution rule, on both channels.
- **A cold read** checks each script before its voice is bought (below).
- **The sound fixes** (below).

## The story Short: what loosens on Boom & Busters

- The five phases, the four types, the talking-points rules and the hook formulas stay. The first sentence keeps its rules: 4 to 9 words, a statement, no date, no hedge.
- The hook may take a second sentence, which says who or what the first is about. Today it is held to one.
- 110 to 140 words, about 50 s, in place of 95 to 125 and 45 s. A script over 155 words is refused and asked for once more. The **Render anyway** limit moves from 55 s to 60 s.
- Phases done by 7, 14, 36, 48 and 55 s. The last line runs 2 to 7 s.
- The last line may still echo the opening, which is what the loop was for, as long as it is a whole sentence.

No recent Boom & Busters Short was read for this review. These changes follow from the rules the two channels share, not from a fault measured there.

## The study Short

### When it applies

A Short is a study Short when `filmExplains(format.intent, bible)` is true for its project: a tension format on a channel whose research profile is science. Today that is Human Psychology Explained. There is no new setting.

Every other point Short is a story Short. The format, story or study, is recorded on the approved talking-point set and on each Short's stored script. Every check, label and limit reads the stored value, so a Short is always judged by the rules it was written under. A record with no value was made before this design and keeps today's rules and limits. This follows how a plan remembers its `pictures` (decision 581).

### The five parts

The stored phase ids stay the same, because renaming them breaks stored scripts and parked runs. Only their jobs and labels change.

| Phase id | Label in the studio | What it does | Done by |
| --- | --- | --- | --- |
| `hook` | Hook | The shocking claim or the question, clear on its own, in one or two sentences | 10 s |
| `stakes` | Why they asked | What the researchers wanted to find out and why, and how they set it up | 24 s |
| `delivery` | The test | Who took part, what they saw or did, and what they were asked | 36 s |
| `resolution` | What happened | What anyone would expect, then the result, joined by but | 50 s |
| `bridge` | What it means | What it says about the viewer, ending on a complete sentence | 60 s |

### Length

- 135 to 160 words, about 55 s. A written script over 165 words is refused and asked for once more.
- 45 to 60 s of runtime. Over 60 s it renders only on **Render anyway**, as the 55 s limit works today. The limit is 60 because YouTube blocks a Short over a minute while a copyright claim on it is open.
- The last part runs 5 to 14 s (the loop line was 1.5 to 4).
- Before a voice exists, the studio estimates runtime at 175 words a minute, the pace measured on the five Shorts, plus the gaps. Today it uses 160 and leaves the gaps out.
- The old pace finding (150 to 170 words a minute) becomes 150 to 200 for a study Short.

### The opening

- One or two sentences, 30 words at most.
- A statement or a question. A question must be one the Short answers.
- It names who was involved and what they saw or did, so it makes sense to someone who knows nothing.
- **It says what was judged, never only that it was measured.** "Their impressions of that teacher closely matched those of the students who'd had them all semester", never "Their scores matched". This is the owner's correction and applies to every study Short.
- It never opens on a date, a researcher's name or a journal.
- It never claims more than the study found. A single study's finding is told as what happened in it, not as a law about people.

Checked in code on a model's answer, never on the owner's own edit: the length, the date, the existing hedge words, and any of these in the opening: scores, scored, ratings, accuracy, correlation, or a spoken decimal ("point seven six").

### The telling

- One study per Short. A second study may be mentioned only if the first cannot be understood without it.
- The film's own running scene (the Monday meeting, the new colleague) is not available to the Short.
- The researchers' names are optional. "Two Harvard psychologists" is enough; a name earns its place only when it helps.
- No correlation figure is spoken at all. The Short says how closely two things matched, in words. A percentage may be said in a form people can picture ("about seven times in ten").
- A result says which people it was about. In the frown study, fidgeting went with the students' own ratings and frowning with the strangers', and the two are never merged.
- The last part ends on a full sentence that would make sense if the video stopped there. It never leads into the opening and never points at the film, the channel or a link.

On top of the shared rules, the study writer gets the "In the viewer's words" section of the science craft.

### The model script

This goes into the prompt as the telling to copy, with the instruction never to copy its subject or wording. It is about 160 words, near 57 s.

> Strangers watched a teacher for thirty seconds with the sound off. Their impressions of that teacher closely matched those of the students who'd had them all semester.
>
> Two Harvard psychologists wanted to know how much a first glance really tells you. So in 1993 they filmed thirteen teachers, each taking a real class, and cut every hour down to three ten-second clips.
>
> They played the clips on mute to undergraduates with no training in judging teachers, and asked how warm and how competent each one seemed.
>
> You'd expect that to be guesswork. But the teachers the strangers scored highest were, by and large, the ones whose own students scored them highest. And it wasn't just good looks, because allowing for those barely changed the match.
>
> So when you meet someone new and feel you already have a read on them, you may be picking up something real. But it's how they come across, not proof of what they're like.

"Scored" is allowed in the fourth part because the third has said what was being scored.

### Talking points

For a film that explains, the proposal picks studies rather than questions:

- Each point names its study: who ran it and what it tested, in one line. The talking-points screen shows it.
- No two points use the same study.
- A study is proposed only if the script or the claims say who took part, what they saw or did, and what happened.
- The studies with the most surprising result come first.
- One to five points, instead of three to five, so a film with few well-told studies is not padded. The rule asking for two different types is dropped for these sets.
- The draft hook follows the opening rules above. The bible's Short hook formulas are still shown, as ideas and not as a form to fill.

## A cold read before the voice is bought, on both channels

After a script passes its checks, one more model call reads it with no film, no chapters and no title. It lists anything a first-time listener could not follow: a person, group, clip or number not explained, a missing step, a sentence that stops short. If it lists anything, the writer gets the list and rewrites once. Whatever is still open then goes on the Short's card as a note. It never blocks the Short.

A cold read that fails or never answers is skipped with a note. **Rewrite with AI** does not run it: the owner is reading the result themselves.

## Reading the scripts before voice and graphics are bought, on both channels

Approving talking points today runs straight through to paid voice and graphics. The build now stops once the scripts are written:

- The Shorts stage shows every script of the set on one screen, in full, with its length and anything the cold read left open.
- Each script can be edited, or rewritten with a note.
- **Approve scripts** starts voice, pictures and the build for all of them. The cost estimate for that part sits beside the button.
- A script that could not be written shows its reason and does not hold up the others.
- A Short already past its script when this ships carries on as it did.

## The studio

- Each format shows its own labels and time windows.
- **Tighten** aims at the Short's own format's length.
- Rewriting the opening or the last part follows the Short's own format's rules.

## The sound, on both channels

1. **The gap between a Short's paragraphs becomes 700 ms**, the film's own beat, which the owner has settled on twice. It adds about 2 s to a Short. Stored Shorts keep their timing until they are assembled again.
2. **A take that ends mid-sound is bought once more.** After a paragraph is voiced, the last 10 ms of the vendor's audio is measured. Above -45 dBFS, it is synthesised a second time and the quieter ending is kept. If that one is still loud, its last 40 ms fade out and the Short's card says which paragraph. One extra take costs about 2 US cents. The second purchase goes through the same budget check as the first.
3. **The last paragraph gets its own pictures** in a Graphics only Short. The rule that keeps shots off it goes, since there is no end card any more.
4. **The Short holds for 500 ms after its last word**, so it does not stop dead. The last picture stays up through it.

## Making the five Shorts again

Once talking points are approved, nothing in the app can replace a Short. The Shorts screen gains one button, **Plan these Shorts again**, for point Shorts of either kind:

- It is available while none of the project's point Shorts is scheduled, uploading, uploaded or live. An uploaded Short counts even while it is private, because removing it here would leave its video on YouTube with nothing pointing to it. Otherwise the button is disabled and says which Short is in the way.
- It replaces point Shorts only. Excerpt and teaser Shorts are kept and do not block it.
- On 2026-12-27 none of the five instant-dislike Shorts had a publish record.
- It asks first, and says that the current Shorts stay until new talking points are approved and are then removed.
- It proposes a new set and returns the stage to the talking-points screen, with the usual cost estimate before **Approve**.
- On approval the old Shorts are removed and the new ones are built. Until then **Keep the current Shorts** goes back with nothing changed.

For the instant-dislike film the expected set is the teacher clips, judging people unseen, clothes and race, the sad film, and Todorov's election faces in place of the frown study. The model proposes and the owner decides on the screen.

## Constraints

- No paid call in development or tests: mock providers only.
- Nothing a later Inngest step needs is read outside a step, and a run parked before the deploy must replay without the new fields.
- The film prompts of both channels, calm included, keep their lifted fixtures unchanged. Only the Shorts prompts change.
- If a timeline schema changes, the render broker needs a redeploy. The design aims to avoid that: the 500 ms hold can be the last slot running past the narration.

## How we will know it worked

- First use: the owner presses **Plan these Shorts again** on the instant-dislike film and reads the scripts on the new screen before any voice or graphic is bought.
- After release: compare these Shorts with the channel's earlier ones on the share of viewers who stay to watch and on how long they stay. Longer Shorts may lose some viewers before the end. Until several are published, this format is a reasoned bet and not a proven one.

## Decided by the owner

- One Short per study, with a separate strategy for Shorts.
- Approaches A and B together.
- The opening leads on what was tested, what had to be found out, or the shocking claim.
- The five-part shape and the sample script.
- The opening says what was judged, never just "scores".

## Calls made for the owner to check

- Study Shorts aim at 55 s and story Shorts at 50 s, in place of 45 s. Both stop at 60 s.
- The mid-sentence loop goes on both channels. A story Short may still echo its opening.
- A story Short's hook may take a second sentence.
- No spoken correlation figures in a Short.
- The cold read, which adds one or two model calls per Short.
- The stop to read scripts before voice and graphics are bought.
- One retake for a clipped ending, then a fade.
- 700 ms between paragraphs on both channels, and a 500 ms hold at the end.
- **Plan these Shorts again** removes the old Shorts once the new set is approved.

## Left to the builder

- Where the format value lives in the schemas, and its name.
- Whether the rule book becomes two objects or one with overrides.
- The wording of the cold-read prompt and of the notes on the card.
- How the last slot is stretched for the 500 ms hold.
