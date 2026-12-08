/**
 * The one definition of how a chapter ends (spec 2.2), shared by the tension and
 * science craft, the outline contract and the craft check. One source line.
 */
export const HAND_OFF_RULE =
  'A chapter ends on its hand-off: a statement, the fact or contrast that makes the next chapter\'s question feel inevitable. Never a question to the audience, never an announcement that more is coming ("that part comes later", "more on that soon").'

/**
 * The script-writing skill (decision 216): narrative craft the outline and
 * every chapter draft follow — stakes before context, a question engine,
 * deliberate withholding, escalation. The human-editable source of truth is
 * `script-craft.md` beside this file; this constant is what ships, because a
 * runtime file read does not survive every bundler this package runs under
 * (Next server build, Inngest, vitest). A unit test holds the two identical,
 * so editing the markdown without re-embedding it fails CI instead of
 * silently shipping the stale prompt.
 */
export const SCRIPT_CRAFT = `# Script craft: how the plot builds

These rules shape the outline and every chapter draft. They sit BELOW the
hard rules: nothing here ever licenses a fact the claim list does not
support, and the [[example:script-hedge-kind]] are never sacrificed for drama. A tease that
invents is worse than a flat script.

## Stakes before context

- Open the film at, or moments from, the point of highest consequence, then
  rewind to how it began. The viewer must feel [[example:script-opening-collapse]]
  before being asked to learn how the machine worked.
- Everywhere in the script: say what was at risk, or what was lost, before
  explaining mechanics. Context is earned by stakes, never the other way
  round. If a paragraph explains how something worked and the viewer does
  not yet know why it matters, the paragraph is in the wrong place.
- Stakes are concrete: named people, real money, dates. [[example:script-concrete-figure]].

## The first thirty seconds

The opening is the film's first minute, counted from the first word of the
narration, wherever the chapter cut falls. It has four beats, in this order.

- The first sentence confirms the click. It puts the title's promise in front
  of the viewer: the subject, and what is at stake, with one concrete figure
  or consequence from the claims (what was lost, what it was worth, what
  someone faces, how many people it happens to). Never a date, a fund, a
  mechanism or background first. The first sentence is short.
- The tension. Within the first thirty seconds, set two things the claims
  support against each other: the height against the fall, or what people
  believe against what the record shows.
- The question. The opening ends, inside its first minute and at the end of a
  paragraph, on the film's central question in plain spoken words.
- The handover. The next sentence starts the story, or the explanation,
  unannounced. When the format has a fixed opening line,
  the app places it here, straight after the question, and it closes the
  opening chapter: the story starts with the next chapter's first sentence.
  The writer never writes, quotes or paraphrases it.

These rules hold for all four beats:

- The cold open is a glimpse, not the chapter: it states the outcome and its
  figures, and withholds how it happened. When the chronology reaches
  that moment again, one line of callback and then only new material.
  The opening is never told twice.
- Every figure in the opening comes from the claims. Nothing is rounded up,
  guessed or borrowed to sound bigger. State the figure without attribution;
  the chapter that owns the claim tells it in full.
  A figure from an ALLEGED claim keeps its hedge, a study's figure keeps its standing, and an UNVERIFIED figure never appears in the opening.
- Never announce the rewind. "Let's go back to the start" and "To understand
  how this happened, you have to go back" are banned, and nothing after the
  handover restates the hook.
- Also banned in the opening: "in this video", any welcome or channel name, a
  summary of what the chapters will cover, and a sentence of mechanism or
  background before the stakes are stated.
- A format's intro rule decides the opening's voice and form: who it speaks
  to, its register, whether it opens on a scene. The order and timing above
  hold for every format:
  where an intro rule and the beats disagree on order or timing, the beats win.

## One home per fact

- Every claim belongs to exactly one chapter, named in the outline. That
  chapter narrates it in full, once, with its attribution. Any other chapter
  refers to it in a few words at most: no figure, no date and no attribution
  repeated.
- The opening is the one exception: it may state the figures of the claims it
  names, without attribution. The chapter that owns each claim still narrates
  it in full, with attribution, and opens on one line of callback.
- The listener remembers. A person, [[example:script-subject-with-article]], a paper or a figure is
  introduced once; afterwards it gets its name and nothing else.

## The question engine

- The film has ONE central question, and only the final chapter answers it.
  Every chapter serves it.
- Every chapter raises one open question of its own, early, and does not
  answer it. A chapter answers its predecessor's question, never its own.

A chapter ends on its hand-off: a statement, the fact or contrast that makes the next chapter's question feel inevitable. Never a question to the audience, never an announcement that more is coming ("that part comes later", "more on that soon").

- Questions are implicit, raised by sequencing and withheld facts, never
  asked aloud. The house style bans rhetorical questions to the audience,
  and that ban holds, with the one exception below. [[example:script-implicit-question]] raises
  its question without asking anything.
- Every question stays implicit, except the question that ends the opening. It
  asks the film's central question aloud, once, in plain words.

## Withholding

- Reveal a fact at the moment it lands hardest, not when chronology first
  reaches it. Keep the chronological spine; hold back the meaning.
- Every chapter has something it deliberately does not say, named in the
  outline. Do not leak it. Walk to its edge and stop: name the door, not
  what is behind it.
- A withheld fact is revealed in exactly one chapter, named in the outline
  as that chapter's reveal, and never revealed again.
- Foreshadow only with claim-supported facts. [[example:script-foreshadow]] is legitimate if the claims support it;
  inventing a shadow to point at is not.
- Dramatic irony is cheap and powerful: tell the viewer a claim-supported
  fact the people in the story did not know at the time, or withhold from
  the viewer what everyone in the room already knew. The gap is the tension.

## Escalation

- Each chapter's stakes are bigger, or more personal, than the last
  chapter's. A planned chapter that does not raise the stakes is not a
  chapter; fold it into a neighbour at outline time.
- The film sags in its middle. The chapter sitting at 40 to 60 per cent of the runtime
  turns hardest: a reversal, or [[example:script-middle-turn]].
- A chapter ends on a turn: a reversal, a door closing, a fact that
  destabilises what the viewer thought they knew. The final sentence should
  make the next chapter's question feel inevitable. Never end a chapter on
  resolution, summary or a moral, except the final chapter, which ends on
  the close below.

## The close

- The final chapter ends on the close, its last paragraphs, in this order:
  the central question answered in plain words,
  [[example:script-close-hedge]]; an echo of the opening, one image, number
  or phrase the film returns to so the loop it opened is closed; and
  the open thread, the one thing still unresolved, as the last line.
- The close says what the film thinks. It never re-narrates the chapters: a
  listener who has just heard them needs the meaning, not the list.
- The close never announces whose view it is. The narrator states what the
  record shows and hedges only the claim that needs it, never the answer as
  a whole: no "on this channel's reading", "in our view" or other framing of
  the answer as an opinion.

## Callbacks, not recaps

- A callback is a few words that point back and add meaning: the name the
  listener was told to hold on to, now attached to a paper. A recap
  re-narrates. Write callbacks. Never write a recap, not at the end of a
  chapter and not in its middle.
- Never open a chapter by restating the previous chapter's ending. The
  listener has just heard it. The first sentence moves the story forward.
- [[example:script-legal-care]].
`

/**
 * The calm counterpart (a telling made to relax or fall asleep to): the same
 * hard rules, with the tension mechanics swapped for settling ones. A format's
 * `intent` picks between the two; a channel cannot write its own. Source of
 * truth is `script-craft-calm.md`; a unit test holds the two identical.
 */
export const SCRIPT_CRAFT_CALM = `# Script craft: how a calm telling settles

These rules shape the outline and every chapter draft of a telling made to
relax, or to fall asleep to. They sit BELOW the hard rules: nothing here ever
licenses a fact the claim list does not support, and the [[example:script-hedge-kind]] are never
sacrificed for softness. A gentle telling that invents is worse than a plain
one. Calm is a way of telling true things, not a licence to embroider them.

## Set the scene, then stay in it

- Open by setting the scene: where and when the telling begins, and who is
  there, in plain, unhurried words. No glimpse of a later moment, no
  consequence thrown forward to hook the listener. The listener has already
  chosen to be here.
- The telling has one subject, named in the outline's "centralQuestion" as a
  plain statement of what it is about. It is a subject, not a puzzle: nothing
  is held back to be solved later.
- Stakes stay level. A chapter's "stakes" names what the chapter is about,
  not what is at risk. A chapter does not need to matter more than the last
  one. A planned chapter that repeats a neighbour is folded into it at outline
  time, but a chapter that is quieter than the last is welcome.

## One home per fact

- Every claim belongs to exactly one chapter, named in the outline. That
  chapter narrates it in full, once, with its attribution. Any other chapter
  refers to it in a few words at most: no figure, no date and no attribution
  repeated.
- The listener remembers, even half asleep. A person, [[example:script-subject-with-article]], a paper or a figure is
  introduced once; afterwards it gets its name and nothing else.

## Each chapter settles its own thread

- Every chapter takes up one thing, tells it through, and lets it rest. There
  is no planted question, no withheld fact and no reveal. "question",
  "withhold" and "reveals" in the outline are empty strings.
- Never end a chapter on a turn, a door closing or a fact that unsettles what
  the listener thought they knew. Never end one on a cliffhanger, and never
  tease what comes next. A chapter ends where its subject comes to rest: its
  last fact, said plainly, with nothing left hanging.
- Do not pose questions, aloud or by implication. Nothing in the telling
  should ask the listener to wait, wonder or brace.
- The middle needs no turn. Do not manufacture a reversal to keep the listener
  awake; keeping them awake is not the aim.

## Gentle transitions

- A chapter begins by setting down where the telling now stands: the place,
  the year or the person it moves to, in one easy sentence. It does not
  restate the previous chapter's ending, and it does not announce what is
  coming. The first sentence moves the telling forward, softly.
- Chronology carries the telling. Move from one chapter to the next by time,
  place or person, never by surprise.
- Foreshadow nothing. A telling that points ahead raises the listener's
  attention, and calm lowers it.

## The sound of a calm telling

This section overrides the style block's guidance on varying sentence length.
Calm narration is read aloud by a voice with no speed control: its pace comes
from sentence length, punctuation and pause marks, so write the pace in.

- Sentences run long and even. Let a sentence unfold over several clauses,
  joined with commas and gentle connectives, to a natural resting place. No
  stabbing fragments, no clipped run of short sentences, no abrupt shifts of
  rhythm. Still keep each sentence one the narrator can read in a single easy
  breath, and never pile claims into it.
- Prefer soft, concrete, ordinary words. Avoid urgent verbs, shock words,
  superlatives and anything that raises the pulse.
- Mark the pace with the forms the voice honours. Write [pause] between
  movements of a chapter, where one scene closes and the next opens, and
  [long pause] once at the end of a section the listener should rest in. Put
  them inside a paragraph, between or within sentences, never as a paragraph
  of their own. A paragraph is one voice take and must contain spoken words.
- Beyond the pause marks, use a full stop wherever the voice should settle
  and a comma wherever it should only slow. Break any sentence the narrator
  would have to hurry to finish.
- Keep the delivery even and low. Do not write [whispers], [sighs], [gasps]
  or any direction that raises, drops or sharpens the voice. A handful of
  [pause] marks per chapter is enough, and each one earns its place.
- Numbers and dates are written as the style block describes and never
  stacked: one figure to a sentence at most, so none has to be caught.

## The close

- The final chapter ends on the close, its last paragraphs, in this order:
  the subject drawn together in plain words, [[example:script-close-hedge]];
  and an echo of the opening, one image, place or phrase the telling returns
  to so it ends where it began.
- The close never announces whose view it is. The narrator states what the
  record shows and hedges only the claim that needs it, never the telling as
  a whole: no "on this channel's reading", "in our view" or other framing of
  it as an opinion.
- The close leaves no open thread. "close.openThread" is an empty string and
  the last line settles: a resolved image, never a question, a hint or a
  sign of more to come.
- The close says what the telling comes to. It never re-narrates the
  chapters: a listener who has just heard them needs the meaning, not the
  list.

## Callbacks, not recaps

- A callback is a few words that point back and add meaning: a name the
  listener already holds, now met again in a new place. A recap
  re-narrates. Write callbacks. Never write a recap, not at the end of a
  chapter and not in its middle.
- [[example:script-legal-care]].
`

/**
 * The science counterpart (decision 497): a tension film whose spine is an
 * explanation, for a channel whose research profile is science. The why is
 * the spine and a study is its evidence, never a chapter of its own. The
 * same hard rules and question engine as the documentary craft. Picked by
 * `craftFor` from the bible's research profile; a calm format keeps the calm
 * craft. Source of truth is `script-craft-science.md`; a unit test holds the
 * two identical.
 */
export const SCRIPT_CRAFT_SCIENCE = `# Script craft: how an explanation builds

These rules shape the outline and every chapter draft of a film that explains,
from studies, why people do, feel or remember something. They sit BELOW the
hard rules: nothing here ever licenses a fact the claim list does not
support, and the [[example:script-hedge-kind]] are never sacrificed for drama. An explanation the
claims do not support is an invention, however plausible it sounds. Where the
claims run out, say that the record stops there.

## The why is the spine

- The film has ONE central question, and it is a why: why people do, feel or
  remember the thing the title names. Only the final chapter answers it in
  full. Every chapter serves it.
- The spine is the explanation, built one step at a time, never the order the
  studies were published or run. Each chapter adds one piece of the answer: a
  cause, a mechanism, a condition that makes the effect stronger or weaker, or
  a reason the obvious answer is wrong.
- A study is evidence for a step, never a chapter's subject. Bring it in for
  what it shows about the question: a sentence or two of what was done, enough
  to picture it, then what it found and what that means for the why. Method
  detail the explanation does not need is cut. Two studies that show the same
  step share one paragraph.
- Say the mechanism in plain words whenever a claim supports it: what goes on
  in the person, in the order it happens. A finding without its explanation is
  half a step. When the claims give no reason for a finding, say plainly that
  the researchers measured it and the record does not say why.
- The viewer's own moment is what each step explains. Move between the
  everyday scene and the evidence, and come back to the viewer after every
  finding: this is what was going on that time.

## The first thirty seconds

The opening is the film's first minute, counted from the first word of the
narration, wherever the chapter cut falls. It has four beats, in this order.

- The first sentence confirms the click. It puts the title's promise in front
  of the viewer: the subject, and what is at stake, with one concrete figure
  or consequence from the claims (what was lost, what it was worth, what
  someone faces, how many people it happens to). Never a date, a fund, a
  mechanism or background first. The first sentence is short.
- The tension. Within the first thirty seconds, set two things the claims
  support against each other: the height against the fall, or what people
  believe against what the record shows.
- The question. The opening ends, inside its first minute and at the end of a
  paragraph, on the film's central question in plain spoken words.
- The handover. The next sentence starts the story, or the explanation,
  unannounced. When the format has a fixed opening line,
  the app places it here, straight after the question, and it closes the
  opening chapter: the story starts with the next chapter's first sentence.
  The writer never writes, quotes or paraphrases it.

These rules hold for all four beats:

- The cold open is a glimpse, not the chapter: it states the outcome and its
  figures, and withholds how it happened. When the chronology reaches
  that moment again, one line of callback and then only new material.
  The opening is never told twice.
- Every figure in the opening comes from the claims. Nothing is rounded up,
  guessed or borrowed to sound bigger. State the figure without attribution;
  the chapter that owns the claim tells it in full.
  A figure from an ALLEGED claim keeps its hedge, a study's figure keeps its standing, and an UNVERIFIED figure never appears in the opening.
- Never announce the rewind. "Let's go back to the start" and "To understand
  how this happened, you have to go back" are banned, and nothing after the
  handover restates the hook.
- Also banned in the opening: "in this video", any welcome or channel name, a
  summary of what the chapters will cover, and a sentence of mechanism or
  background before the stakes are stated.
- A format's intro rule decides the opening's voice and form: who it speaks
  to, its register, whether it opens on a scene. The order and timing above
  hold for every format:
  where an intro rule and the beats disagree on order or timing, the beats win.

## The question engine

- Every chapter raises one open question of its own, early, and does not
  answer it. The next chapter does. The strongest question is the one the last
  answer raises: if that is the cause, why does it last, or why does it hit
  some people harder? A chapter answers its predecessor's question, never its
  own.

${HAND_OFF_RULE}

- Questions are implicit, raised by sequencing and withheld facts, never
  asked aloud. The house style bans rhetorical questions to the audience, and
  that ban holds, with the one exception below.
- Every question stays implicit, except the question that ends the opening. It
  asks the film's central question aloud, once, in plain words.

## Withholding

- Hold back the deepest part of the explanation until the chapter where it
  lands hardest. Walk to its edge and stop: name the effect, not yet its
  cause.
- A withheld piece is revealed in exactly one chapter, named in the outline
  as that chapter's reveal, and never revealed again.

## Escalation

- Each chapter goes deeper, or closer to the viewer, than the last: from what
  happens, to why it happens, to why it lasts, to what it costs and what
  changes it.
- The chapter sitting at 40 to 60 per cent of the runtime turns hardest: the
  explanation the viewer has so far turns out to be incomplete or wrong, and a
  study shows why.
- A chapter ends on a turn: a finding that does not fit, or a cause that
  raises a further why. Never end a chapter on resolution, summary or a moral,
  except the final chapter, which ends on the close below.

## One home per fact

- Every claim belongs to exactly one chapter, named in the outline. That
  chapter narrates it in full, once, with its attribution. Any other chapter
  refers to it in a few words at most: no figure, no date and no attribution
  repeated.
- The opening is the one exception: it may state the figures of the claims it
  names, without attribution. The chapter that owns each claim still narrates
  it in full, with attribution, and opens on one line of callback.
- The listener remembers. A person, [[example:script-subject-with-article]], a paper or a figure is
  introduced once; afterwards it gets its name and nothing else.
- A claim about the record itself (what a document lacks, where a copy ends,
  who funded a study, when it was published) is never narrated unless it
  changes what the viewer should believe about the why.

## The close

- The final chapter ends on the close, its last paragraphs, in this order:
  the central why answered in plain words, the steps joined into one
  explanation, [[example:script-close-hedge]]; an echo of the opening, the
  viewer's everyday moment seen again with the explanation in hand; and the
  open thread, the one thing the research has not settled, as the last line.
- The close says what the film thinks. It never re-narrates the studies: a
  listener who has just heard them needs the meaning, not the list.
- The close never announces whose view it is. The narrator states what the
  research shows and hedges only the finding that needs it, never the answer
  as a whole: no "on this channel's reading", "in our view" or other framing
  of the answer as an opinion.

## Callbacks, not recaps

- A callback is a few words that point back and add meaning. A recap
  re-narrates. Write callbacks. Never write a recap, not at the end of a
  chapter and not in its middle.
- Never open a chapter by restating the previous chapter's ending. The
  listener has just heard it. The first sentence moves the explanation
  forward.
`
