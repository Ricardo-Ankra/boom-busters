# Publish screen redesign: a list of videos and steps

Date: 2026-12-26. Layout approved by the owner on a clickable mock-up the same
day. This document is waiting for the owner's approval; nothing is built yet.
Follows the Publish stage audit and decisions 575 and 579.

Mock-up (private to the owner): https://claude.ai/artifact/7pntj4vA9xJeGgQArSMPeJ

## In short

- The Publish screen becomes two parts: a list of the project's videos on the
  left, and one open video on the right.
- The open video has steps. The film has three: Text, Thumbnails, Schedule. A
  Short has two: Text, Schedule.
- A bar at the bottom of the open video says what is missing or what happens
  next, and holds the one purple button. Everything that spends money or credits,
  or changes something on YouTube, is confirmed in that bar.
- After upload the steps give way to what matters then: the viewer numbers, the
  title test, the text on YouTube.
- No tool is lost except one: dragging a video onto a time. Every tool has a new
  place, listed in "Where everything goes".

## Why

The owner's aim is a Publish stage where the plumbing works and the screen is
easy to use. Decisions 575 and 579 dealt with the plumbing. This is the screen.

Measured on the test project in a 1440 by 900 window:

| Today | Effect |
|---|---|
| The page for a Short is 3,130 px tall, for an uploaded film 4,777 px | Three and a half to over five screens of scrolling |
| Videos are picked at the top, times at the bottom | The video being scheduled is out of sight when its time is chosen |
| The schedule is offered when the upload will be refused | The reason only appears after the press |
| No main button anywhere | Nothing says what to do next |
| After upload every writing tool stays open and the title list shows twice | The test and the numbers are hard to find |
| The keyword table shows the film's results while a Short is open | It reads as if it were about the Short |

## Goals

1. At any moment the owner can see every video's state, and the next thing to do
   on the open one, without scrolling.
2. A press is never refused for a reason the screen already knew.
3. Nothing is spent and nothing new is sent to YouTube without a sentence saying
   what it costs or changes, and a second press. Trying again something already
   confirmed takes one press.
4. The common path is short: write, choose, make pictures, pick a time.

Checks for the finished screen, same window and test project, folded parts
closed: the steps and the bar are visible without scrolling in every state; a
Short's Text step is at most 1,500 px tall; an uploaded film is at most 2,000 px.

## Not part of this

- How text is written, checked and scored (decision 579), how pictures are made,
  and how uploads run, apart from noting when one is waiting.
- The Calendar page, the Shorts step, Settings, and the project's stage rail.
- Sending a new title or thumbnail to a video that is already on YouTube.
- Editing two videos at once, or scheduling several in one press.

## What would make it a failure

- The owner cannot find something that is there today.
- A video goes out with a title or picture the owner did not see on the screen as
  "On the video" or "In use".
- Typed text is lost by moving around the screen.
- Two purple buttons at once, or a purple button that does nothing.

## Constraints

- Spec section 11.1: every action a visible labelled button, one main button per
  screen in the one accent colour, two-step confirmation inline and never a
  browser pop-up, hit areas of at least 40 px, no layout animation, WCAG AA in the
  dark and light themes. Colour never carries a meaning alone: each status has
  words and an icon.
- Works from 390 px wide.
- Existing colours, buttons, badges and cards. No new library.
- The server keeps every check it has. The screen shows the reasons early; the
  server stays the judge.
- No database migration. The new stored values below are keys in the publish
  record's draft (`PublishDraftSchema`).
- Mock mode has the same buttons and the same confirmations as real mode. The
  confirming sentence starts "Mock mode: nothing is spent or sent." This replaces
  today's "(mock)" labels and one-press shortcuts on this screen.

## Approaches considered

| Approach | For | Against |
|---|---|---|
| **List and steps** (chosen by the owner) | Every video's state in sight, little scrolling, one clear next step | The biggest change to get used to |
| Same page, folded | Familiar, quickest to build | Still one long page, with the times far from the video |
| Calendar first | Good for planning two weeks | Writing and pictures squeezed into a side panel |

## The screen

```
[ + Uploads stay private for now. You make each one public in YouTube Studio. ]

+-- Videos ---------------+  +-- Full video ------------------------------+
| Full video              |  | Wirecard: the missing billions             |
| Wirecard: the missing…  |  | [1 Text  Done] [2 Thumbnails  To do] [3 …] |
| ! Needs thumbnails      |  |                                            |
|                         |  |   the open step                            |
| Short                   |  |                                            |
| The auditors said yes…  |  |                                            |
| ✓ Goes out Sun, 15:00   |  |                                            |
| To do: set the link     |  +--------------------------------------------+
|-------------------------|  | About $0.42. You confirm   [Make a set of  |
| 2 of 6 uploads used     |  | before anything is spent.   three]         |
| [Mark project as Done]  |  +--------------------------------------------+
+-------------------------+
```

### The private-uploads line

One amber line, only while YouTube's API audit is pending. It opens to show
today's checklist.

### The list

The film first, then the Shorts in the order the screen gets them today. Each row
is a button with the kind ("Full video", "Short", and "Teaser" where it is one),
the name and one status line. The name is the chosen title once there is one,
otherwise the working title.

| Status line | When |
|---|---|
| Writing its text | A text run is working |
| Not rendered yet | The render is missing |
| Needs its text | The Text step is not done |
| Making its thumbnails | Film: a set or its first picture is being made |
| Needs thumbnails | Film: the title on the video has no finished picture |
| Ready to schedule | Nothing is missing |
| Waiting to upload, for Sun 27 Dec, 15:00 | A time is saved, the upload has not started, and it will by itself |
| Upload did not start | A time is saved and the upload was refused, in the danger colour |
| Uploading, then "Uploaded, YouTube is finishing it" | As the record says |
| Goes out Sun 27 Dec, 15:00 | Scheduled, and the time is ahead |
| Not public yet | Scheduled, and the time has passed (also a private Publish now) |
| Live since Sat 19 Dec, 19:00 | Live |
| Upload failed | Failed, in the danger colour |

The first row that is true wins, except that the upload states (from "Waiting to
upload" down) win over the ones above them.

A second, amber line shows what is left after upload. It is one thing at a time, in
the order of the bar's after-upload table: "To do: put the new text on YouTube",
"To do: make it public in Studio" (or "check that it is public" once the audit has
passed), "To do: set the related video link", "To do: start the title test", "To do:
record the test result".

A row also says "Unsaved text" while its description, tags, hashtags or chapter
notes hold typing that is not saved.

Under the rows: "N of N uploads used today. More than that waits for tomorrow by
itself." and **Mark project as Done**, which confirms in place, as it is about
the project and not the open video. It shows when it does today.

**Which video opens first:** the film if it is not on YouTube; otherwise the first
Short that can be scheduled or has failed; otherwise the first video with a "To
do"; otherwise the film. It opens on its first step that is not done.

### The steps

Buttons numbered and labelled, each with "Done" or "To do". Schedule shows the
picked time instead. Any step can be opened at any time.

- **Text is done** when a title is chosen and the video has its own description.
- **Thumbnails is done** when the title on the video has a finished picture.

### The bar

It stays at the bottom of the open video while the page scrolls. Left: one or two
sentences. Right: the one purple button, and at most one outlined button beside it.
If the main button cannot be pressed, the sentence says why. The table is in order;
the first line that applies wins.

**Before upload**

| State | Sentence | Main button | Second button |
|---|---|---|---|
| Something is being confirmed | What it costs or changes | The action by name | Cancel |
| Text run working | The step it is on. "You can leave this page. It carries on." | none | |
| Unsaved text | "You have text that is not saved." | Save the text | Undo my changes |
| Text, not done | "At most N VidIQ credits. You confirm before anything is spent." | Write title, description and tags | |
| Text, done | "The text is ready." | Next: Thumbnails, or Next: Schedule on a Short | |
| Thumbnails, being made | "Making the pictures. You can leave this page. It carries on." | none | |
| Thumbnails, finished pictures with titles of their own, nothing chosen (a set made before this change) | "These pictures are not in use yet." | Use these pictures | |
| Thumbnails, no title chosen | "Choose a title first. The pictures start from your titles." | Make a set of three, off | Go to Text |
| Thumbnails, the picture for the title on the video did not finish | "The picture for the title on the video did not finish." | Compose again, or Paint it again when there is nothing to compose | |
| Thumbnails, the title on the video has no picture and a place is free | "About $0.42. You confirm before anything is spent." | Make a set of three (or the number of free places) | |
| Thumbnails, the title on the video has no picture and no place is free | "All three pictures are held. Give this title one of them, or take one out." | none | |
| Thumbnails, done | "Three pairs are ready." with the true number | Next: Schedule | |
| Schedule, something missing | "Missing: …" | Schedule, off | The button that goes to the missing thing |
| Schedule, a new time picked | "Going out Sun 27 Dec, 15:00." plus any warning | Schedule | |
| Schedule, upload waiting | "Today's uploads are used up. This one starts by itself after 09:10." or, with nothing stored, "The upload is starting." | Start the upload again | |
| Schedule, refused or failed, saved time still ahead | The stored reason or the mapped YouTube error | Start the upload again, or Retry upload | |
| Schedule, refused or failed, saved time passed | The same reason, then "Pick a new time above, or press Publish now." | Schedule, off | |
| Schedule, no time picked | "Pick a time above." | Schedule, off | |

A video that is waiting, was refused or has failed can still be changed in every
step, and picking another time schedules it there, as today.

**While uploading:** "The upload is running. You can leave this page." No button.
Everything on the video is shown and nothing can be changed.

**After upload**

| State | Sentence | Main button | Second button |
|---|---|---|---|
| Something is being confirmed | What it changes | The action by name | Cancel |
| Text run working | As before upload | none | |
| Unsaved text | "You have text that is not saved." | Save the text | Undo my changes |
| Moving, time picked or not | "New time: …" or "Pick a new time above." | Move, off until picked | Keep the time it has |
| Saved text not on YouTube yet | "Your new text is not on YouTube yet." | Update on YouTube | |
| Time passed, not seen public yet | Audit pending: "Make it public in Studio, then refresh." Audit passed: "Its time has passed. Refresh to see that it is public." | Refresh from YouTube | |
| Short, link not recorded | "In Studio, set this Short's related video to the full film, then say so here." | The link is set | |
| Live film, two or three pairs, no test | "Set up Test & Compare in Studio with these pairs, then say so here." | I have started the test | |
| Test running | "The test is running. When Studio shows the result, record it above." | none | |
| Scheduled film, time ahead | "YouTube tests only a public video. Start the test once this one is public." | none | |
| Nothing left | "Nothing left to do on this video." | none | |

**Confirming.** Pressing a button that needs it turns the bar into the question.
Focus moves to the confirming button, which is described by the sentence, and
Cancel returns it, as `ConfirmButton` does today. Opening another step or video
cancels it. These are confirmed in the bar: every VidIQ or model spend, every
bought picture (a set, a new picture, a changed picture), Schedule, Publish now,
Move, Update on YouTube, Post link comment, and Start over on YouTube. One press is
enough for free actions and for Retry upload and Start the upload again, which
repeat what was already confirmed.

The link, the test and the refresh also have their place in the panel, as outlined
buttons, whenever the bar is asking for something else.

### What blocks a schedule, and what only warns

The screen works these out from the data it already has and names all that apply,
not only the first. Each matches a refusal the server makes today.

| Missing | Second button |
|---|---|
| A finished render | Go to Assembly for the film, Go to the Shorts step for a Short |
| A title (film) | Go to Text |
| A description of its own (Short) | Go to Text |
| A finished picture for the title on the video (film) | Go to Thumbnails |
| Text that is still being written, or a picture still being made | none; it ends by itself |
| Text that fits YouTube's limits | Go to Text |
| The full video's time (a talking-point Short) | Go to the full video |

The mock-up only warned about a Short with no description of its own. The server has
refused that since decision 575, so here it blocks.

**Warnings, amber, never blocking:** a film with no written description ("It would
go out with the script's opening"); an opening written for an earlier script; a
Short that goes out under its working title; a chosen test title that has no picture
yet ("It will not be in the test"); a headline that was changed and not saved.

**When today's uploads are used up,** times before uploads start again are off and
marked "no uploads left before this". Publish now stays on, and its sentence says
when the upload starts by itself.

The server can still refuse for things the screen cannot know, such as another tab
taking the time. Its sentence is then shown in the bar.

### Step: Text

In this order:

1. **Search phrase** with **Change it**. The box and its other measured phrases
   work as today, and the 5 credit measuring is confirmed in the bar.
2. Before anything is written: "Nothing written yet" and one sentence on what the
   button does. While it is being written: the step it is on.
3. **Titles**, best first. Three are shown, then "Show N more"; a chosen or typed
   title is always shown. Each has its words, its VidIQ score, a "Best" mark on the
   top one, today's warnings (missing topic, a figure that comes late), and
   **Use**, **Edit**, **Copy**, **Remove**, with **Score** when it has none.
   - **Film: choose up to three.** The first is "On the video", the others "Test 2"
     and "Test 3". Press again to take one out. With three chosen the other Use
     buttons are off and one line says "Take one out to choose another."
   - **Short: choose one,** marked "In use". Until one is chosen the first row is
     the working title, marked "Working title, used until you choose one".
4. **Description**, shown as text, with **Edit** for the opening, the result of the
   research check, and **See it as YouTube gets it** for the full text with its
   length.
5. **Tags**, shown as text, with Edit. The per-tag marks and scores sit in the edit
   view.
6. Folded: **Titles left out (N)**; **Write one part again** (suggest titles, score
   the titles without a score, write the description and tags, score the tags, add
   my own title, write all of it again); **Hashtags and chapter notes** (a Short:
   Hashtags); **Keyword check and demand** (film only); **Thumbnail, optional** (a
   Short only).

### Step: Thumbnails (film)

- Up to three pairs side by side, one under the other on a phone. Each has the
  picture, its role ("On the video", "Test 2", "Test 3"), its title, its warnings,
  **Change picture**, and **Put on the video** on the ones that are not.
- **Change picture** opens that pair's tools under the row of pairs, one at a time:
  headline, highlight, side of the text, the picture and framing words, paint a new
  picture, change this picture, back to the previous picture, use my own picture,
  compose again, save changes, use another picture or title, take this pair out, and
  the picture on YouTube's dark and light backgrounds. What each does is unchanged.
- A chosen title with no picture keeps its place and role and shows "No picture yet",
  with **Use the picture that is on the video**, which makes a test of titles only.
  If it is the title on the video itself, the owner repairs or makes its picture,
  gives it one that is not in use, or presses **Put on the video** on another pair.
  The app never moves another title up by itself.
- Pictures that belong to no pair are listed under the pairs as "Not in use", each
  with **Use this picture** and **Remove**.
- A picture that failed shows its error and **Compose again** or **Paint it again**.
- Folded: **Use my own picture** (choose a file, Canva templates).
- The notes from a set run and "Reference thumbnails were left out" stay, above the
  pairs.

### Step: Schedule

- Only the times that fit this video, in the owner's own time: the film's slots for
  two weeks; a Short's for one week with **Show another week**.
- A press picks a time; nothing happens until **Schedule** in the bar. The pick is
  kept while the owner looks at other steps and videos.
- A taken time is shown, off, with who has it: the video's name in this project,
  "Taken by" and the project's name for another.
- A talking-point Short starts on its suggested time. Times before the film are off
  and marked "before the full video". When the film is moved, times at or after its
  earliest scheduled talking-point Short are off and marked "after its Shorts".
- **Another time:** a date and time box, any moment ahead of now.
- **Publish now**, outlined. Its confirming sentence says whether the video goes
  public or stays private, as today. It is off with the same "Missing" reasons, and
  for a talking-point Short until the film is live.
- Above the times: today's notes on AI likenesses, invented people and the
  altered-content label.

### After upload

The steps are replaced, in this order, by:

1. The time ("Goes out …" or "Live since …"), **Move** (scheduled only), **Open in
   Studio**. Move opens the times in the same place.
2. Short only: the related link's state with "The link is set", and the link comment
   line with its button. **Refresh from YouTube** beside Open in Studio.
3. Film only: **How many viewers are still watching**, the curve with its chapters
   and **Refresh from YouTube**. Before there are numbers, one sentence says when
   they come, with the same button.
4. Film only: **Title and thumbnail test**: the pairs with their role, Copy title
   and Download, which kind of test to choose in Studio, then by state the result
   buttons, the watch time share boxes, the recorded result, Add to references and
   Change the result. On a video that is scheduled and not yet live, "I have started
   the test" is here as an outlined button, because the server allows it and the
   app can be a day late in noticing that a video is public. Pairs 2 and 3 can
   be changed until the test starts, with the same tools as before upload, and
   while a place is free there is **Make more pictures** (confirmed in the bar) and
   **Use my own picture**. A film uploaded with one pair can still get a test.
5. **Text on YouTube**: the description and tags with Edit, and **Compare with
   YouTube**, which shows both texts side by side at any time.
6. Folded: **Search report and demand now** (film); **Everything else made for this
   video** (the writing tools, spare titles and spare pictures); **Something went
   wrong with this upload** (Start over on YouTube).

A failed upload that does have a video on YouTube shows the steps, and the "went
wrong" part under them.

### Text on YouTube

**Update on YouTube** fetches what YouTube has and shows the two texts side by side
in the panel, as today. The bar then asks: "This replaces the description and tags
on YouTube. The title and thumbnail stay as they are." with **Replace the text**.
If the texts are the same it says so and the bar moves on. It stays off, with the
reason, in the cases it does today: unsaved text, a Short without its own
description, a running test.

### Typing that is not saved

All typing is kept per video while the owner moves between steps and videos, until it
is saved or undone or the page is left. A refresh of the page's data never replaces
it.

- **The description, tags, hashtags and chapter notes** are what "unsaved text" means
  in the bar and the list. Save the text comes first in the bar, so a text run
  cannot start over them.
- **A title or the search phrase being edited** has its own Save and Cancel,
  outlined. **A headline and its highlight** have Save changes in the picture's
  tools.
- **A picture's and framing words** are only stored by painting, as today. They stay
  in the box and never hold up the bar.

### Phone and keyboard

Below 1024 px the list sits above the open video, and opening a video moves the page
to it. The bar stays at the bottom of the window; its sentence sits above its
buttons. On every size, opening a video moves focus to its heading, the open row and
step are announced as current, and changes in the bar's sentence are read out.

## Changes underneath

The layout needs these. Each is small, and each is here because the mock-up
promised something the app cannot do yet.

### 1. A film's titles can be chosen before any picture exists

Today a pair needs a picture, so a title chosen first has nowhere to be kept.

- **Three places.** Place 1 is "On the video", places 2 and 3 are "Test 2" and "Test
  3". A place holds a pair, or a chosen title that has no picture yet.
- A new draft key, `waitingTitles`, holds the titles without a picture, each with its
  place. Pairs stay the truth for everything that has a picture, and fill the other
  places in their own order. A waiting title that no longer exists is dropped and
  the places close up.
- **One rule joins them.** When a title is chosen or a picture becomes finished, by
  any route (a set, a repaint, composing again, the owner's own file), each finished
  picture that belongs to no pair takes a waiting title: the one it was made for if
  that is waiting, otherwise the one with the lowest place. The new pair goes into
  that title's place.
- At the end of a set run, and only then, pictures left over fill free places with
  the titles they were made for, as "Line up the pairs" does.
- **Put on the video** gives a pair place 1 and moves the others down in order.
- **Taking a pair out** unchooses its title and leaves its picture "Not in use". It
  does not start the joining rule, so the pair does not come straight back.
- **The set is planned from the owner's choice.** Chosen titles go to the top of the
  list the planner reads. Its instructions already tell it to take the highest title
  its idea can carry, so they do not change.
- A chosen title counts as used: writing new titles never deletes it.
- While place 1 is waiting, the record's own title is that of the first pair, as the
  server only knows pairs. The screen shows the waiting title as "On the video" and
  blocks the schedule, so nothing goes out until the owner has settled place 1.
- Existing lock rules hold: nothing joins once a test has started, and place 1 is
  fixed after upload.

### 2. The best titles are chosen for you, once

When a full text run ends and nothing is chosen, the app chooses: the best three for
a film, the best one for a Short. It never changes a choice that exists. Today a
Short goes out under its working title unless the owner saves another, however good
the written ones are. A title typed under "add my own title" is chosen at once if
there is a free place.

### 3. The app knows when its text is newer than YouTube's

A new draft key, `youtubeTextPending`, set when the description, tags, hashtags or
chapter notes are saved or written while the video is on YouTube, and cleared by an
upload and by Update on YouTube (also when the two texts turn out the same). It is
not worked out by comparing stored text, because older uploads would then ask for an
update nobody needs.

### 4. The price of one picture

The screen's data gains the price of a single picture, so a new or changed picture
can say what it costs before it is bought.

### 5. The app says when an upload is waiting

- A new draft key, `uploadWaitsUntil`, written by the upload run when it sleeps until
  the next quota day or before a retry, and cleared when it goes on, is refused, or
  the video is scheduled again. Without it the screen cannot tell an upload that
  will start by itself from one that will not.
- The screen's data gains the moment uploads start again when today's are used up,
  from the same function the run uses.

### 6. The page follows an upload by itself

While a video is uploading or YouTube is finishing it, the page re-reads its data
every few seconds, with the refresh the app already has.

## Where everything goes

| Today | New place |
|---|---|
| Audit checklist | The amber line at the top |
| Retention vs chapters | After upload, film |
| Search report, Demand now | Folded after upload; demand also in the film's Text step |
| Upload count | Under the list |
| Refresh analytics now | Refresh from YouTube, after upload |
| Item cards, status chips | The list |
| Edit metadata, Open titles and thumbnails, Open the test kit | Pressing the video in the list |
| Publish now | Schedule step |
| Retry upload | The bar |
| Start over on YouTube | Folded, "Something went wrong with this upload" |
| Related link reminder | The bar, and a "To do" in the list |
| Link comment line | After upload, Short |
| Likeness and altered-content notes | Schedule step, above the times |
| Write title, description and tags | The bar, Text step |
| Suggest, Generate, Score all, Add a title | Text step, folded "Write one part again" |
| Add as a variant, Line up the pairs, Move to first | Use on a title; pairs form by themselves; Put on the video |
| Line-up selects, Save variant, Remove | Inside Change picture |
| Thumbnail cards | The pairs, tools inside Change picture |
| Generate a set | The bar, Thumbnails step; after upload "Make more pictures" in the test |
| Upload strip and Canva link | Folded "Use my own picture"; a Short's Thumbnail part |
| Description, preview, chapter notes, hashtags, tags | Text step; after upload under "Text on YouTube" |
| Update on YouTube | The bar |
| Keyword table | Folded, film's Text step only |
| Schedule calendar and custom time | Schedule step |
| Dragging a card onto a time | Removed: list and times are no longer on the page together for every video, and a drag skips the confirmation |
| Mark project as Done | Under the list |

## How it is built and checked

- The screen is replaced in one go, not behind a switch. The old parts it no longer
  uses are deleted in the same branch.
- Two pure functions hold the rules, each with its own tests: one gives a video's
  status, steps, missing things and warnings; one gives the bar from that and the
  screen's state. The tables in this document are their test lists.
- One test per server refusal: the same state shows its reason on the screen before
  any press.
- The joining rule is tested against the database, including two pictures finishing
  at once, and a first title whose picture fails and is then repaired.
- Component tests cover each step, typing kept across steps and videos, one main
  button at a time, and focus around confirming.
- Browser tests in mock mode: a film from nothing to scheduled; a Short from nothing
  to scheduled; a move; an update on YouTube; a title test; the same screen at
  390 px. The three existing browser files that use today's labels are rewritten,
  keeping what they check.
- Screenshots of every state in both themes are looked at against the mock-up before
  the work is called finished, and the page heights above are measured.
- Spec section 11.3 (Publish) gets an amendment that replaces the four-section card
  and the drag, and `PROGRESS.md` gets the next free decision number.

## Left to the builder

- File and component split, and names.
- Exact spacing, icons and the narrow layout's details, within the mock-up's look.
- Short wording not given here, in the same plain style.
- How typing is held per video, as long as the behaviour above is met.
- Whether the shared rules are read by the server too, as long as the server's
  refusals stay as they are.
