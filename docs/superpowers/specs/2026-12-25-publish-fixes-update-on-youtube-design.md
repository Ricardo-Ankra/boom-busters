# Publish fixes and "Update on YouTube"

Date: 2026-12-25. Approved by the owner in conversation, after the Publish
stage audit of the same day.

## Why

The audit found four defects in what the Publish stage sends to YouTube, and
the owner has live Shorts whose descriptions need correcting. Today the upload
is the only time the app sends text.

## The four defects

1. **A waiting upload sends old text and a passed slot.** The runner remembers
   the record before it sleeps for the quota day. YouTube publishes a video at
   once when its `publishAt` is in the past.
2. **A Short with no description of its own goes out with the film's.**
3. **Rewriting tags keeps the last rewrite's tags** as if the owner typed them,
   so new ones have no room.
4. **Retry skips the schedule guards**: slot clash, running test, point-Short
   order.

## Design

- One function composes the upload's description and tags from the draft. The
  schedule action, the runner and the YouTube update all use it, so an edit made
  while an upload waits, or before a retry, is sent.
- After a wait the runner reads the whole record again. An upload made for a
  slot is refused in words, with a notification, once that slot has passed. When
  the wait would outlast the slot, the owner is told at once and not the next
  day. "Publish now" has no slot and still waits its turn.
- A Short needs its own description before it can be scheduled, published,
  retried or updated. An empty one, or the film's opening word for word, is not
  its own.
- The draft records which tags a write added. The next write replaces those and
  keeps the rest. Tags written before this ships are recognised only when they
  came from the brief or the channel; the others are kept, because the app
  cannot tell them from the owner's.
- Retry goes through the same guards and the same compose step as Schedule.
- **Update on YouTube**, on a scheduled or live item: the opening, chapter
  notes, hashtags and tags become editable again. The button reads the video
  from YouTube and shows its text beside the app's. A second button sends it.

## Limits

- Only the description and tags change. The title, category and languages are
  read from YouTube and written back as they were, because the API replaces the
  whole snippet. The thumbnail is not touched.
- Nothing is sent without the owner's press on the comparison they were shown.
  If YouTube's text or the draft changed since, it refuses and asks to compare
  again.
- Refused while a Test & Compare is running.

The rule of 2026-11-28 stands: the app never changes a live video's title or
thumbnail.

## Approaches considered

- *Send edits automatically on save.* Rejected: it could overwrite a Studio
  edit nobody looked at.
- *Write a missing Short description at scheduling.* Rejected: it would publish
  text the owner has not read.

## Out of scope

vidIQ's part in writing titles, search phrases for Shorts, description checks,
and the redesign of the screen.
