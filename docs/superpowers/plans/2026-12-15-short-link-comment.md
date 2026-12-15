# The documentary link as a comment on each Short (decision 538)

Spec: this plan is the spec. It records what the owner approved on 2026-12-15.

## Why

A Short that reached 1,331 views sent no viewers to its documentary: the
long form stayed at 48 views through the burst. The owner approved moving the
pointer out of the Short's narration (its closing line now loops back into
the hook, built on branch `short-hooks`) and into a comment with the link.

New Shorts get the comment automatically once they are public. Old Shorts get
a "Post link comment" button on the Publish screen; the owner chooses which.
The YouTube Data API cannot pin a comment, so the app posts it and the owner
pins it in Studio; the UI says so.

## Global constraints

- Work in `C:/Users/ricar/OneDrive/Desktop/Boom & Busters/boom-busters/.claude/worktrees/short-link-comment`
  on branch `short-link-comment`. Never touch the main checkout or another worktree.
- Decision number 538 (renumbered from 536, taken on master). Comments, tests and PROGRESS.md say "decision 538".
- The app already holds the `https://www.googleapis.com/auth/youtube` scope
  (`apps/web/lib/youtube.ts`), which covers `commentThreads.insert`. No new
  scope and no reconnect.
- YouTube refuses comments on a private video, and a scheduled Short is
  private until its `publishAt`. The comment is posted only once the Short is
  public: `publishAt <= now` and the record has a `youtubeVideoId` (statuses
  `scheduled`, `uploaded` or `live`; never `draft`, `uploading`, `failed`).
  A publish-now record with `privacyStatus` private is never public by the
  app's knowledge: skip it until the owner presses the button.
- The documentary must be public too: the project's master publish record has
  a `youtubeVideoId`, a status of `scheduled`, `uploaded` or `live`, and
  `publishAt <= now`. Until then the Short's comment waits.
- Comment text, exactly:
  `Watch the full documentary: <master title>\nhttps://www.youtube.com/watch?v=<master youtubeVideoId>`
  where the title is the master publish record's `metadata.title`, else the
  project title.
- Mock-provider mode (MOCK_PROVIDERS / mocked YouTube path, as the publish
  runner decides `mocked`) never calls YouTube: it records a posted comment
  with id `mock-comment-<last 8 of record id>`.
- The newest migration on master is `0070_character_reference.sql`. Generate
  the next number with drizzle-kit; before merging, the controller compares
  journals with origin/master (numbers collide across sessions).
- Before each commit: `pnpm exec prettier --check --ignore-unknown <changed files>`,
  `pnpm lint`, `pnpm typecheck`, and the affected tests. From a package
  directory use `pnpm exec vitest run <file basename>` to run one file.
  `cd` to the upper-case `C:/...` path before vitest. Never run two DB test
  suites at once.
- UI is button-first; every action is a visible labelled button. New UI
  strings use no em dashes or en dashes.

## Tasks

### Task 1: Storage and the YouTube call

- Migration on `publish_records`: `link_comment_status` (a new pg enum
  `link_comment_status`: `pending`, `posted`, `failed`; nullable, null means
  no comment wanted, which every existing row gets), `link_comment_id text`,
  `link_comment_error text`, `link_comment_posted_at timestamptz`. Drizzle
  schema in `packages/db/src/schema.ts`, generated SQL and journal.
- `packages/db`: `listDueLinkComments(db, now)` returns Short publish
  records with `link_comment_status = 'pending'`, a `youtube_video_id`, a
  status of `scheduled`, `uploaded` or `live`, and `publish_at <= now`;
  `setLinkComment(db, recordId, patch)`; and
  `requestLinkComment(db, recordId)` that sets `pending` and clears the
  error only on a Short record with a `youtube_video_id` whose status is not
  already `posted` (returns the row or undefined). Tests against the test DB;
  each test creates and removes its own rows (never mutate the shared
  fixture).
- `apps/web/lib/youtube.ts`: `insertComment(accessToken, videoId, text)`
  POSTs `https://www.googleapis.com/youtube/v3/commentThreads?part=snippet`
  with `{ snippet: { videoId, topLevelComment: { snippet: { textOriginal } } } }`
  and returns the new thread id. Errors map to: 401 and invalid grants as the
  module already maps auth errors (`YoutubeAuthError` with needsReconnect);
  403 with reason `commentsDisabled` or `forbidden`, and 400, to a
  non-retryable error whose message the record stores ("Comments are turned
  off on this Short." for commentsDisabled); 404 `videoNotFound` to a
  not-yet error (leave pending); 5xx and network to a retryable error. Follow
  the shapes `setThumbnail` and `videoProcessed` use. Unit tests with a
  mocked fetch.

### Task 2: The poster

- `apps/web/inngest/functions/link-comment-runner.ts`, registered where every
  function is (`apps/web/inngest/functions/index.ts`; its test lists them):
  triggers on a cron every 30 minutes (`TZ=UTC */30 * * * *`) and on a new
  event `publish/link_comment.requested` with `{ recordId }` (added to the
  events registry the way `analyticsRefreshRequested` is, with its schema in
  `packages/schemas/src/events.ts`). Concurrency limit 1.
- Each run lists due records (`listDueLinkComments`; the event run narrows
  to its record, and still posts only when the Short is public), and for each
  record, in its own step: find the Short's project and its master publish
  record; skip (leave pending) when the documentary is not public; build the
  exact comment text; in mock mode record the mock id; otherwise mint an
  access token for the project's channel the way `publish-runner.ts` does
  (`channelYoutubeToken`, `channelYoutubeConnected`, `refreshAccessToken`;
  never upload or post with a token on an unverified connection) and call
  `insertComment`. Posted: status `posted`, id, posted-at. A non-retryable
  YouTube error: `failed` with its message. Not-yet and transient errors leave
  it pending for the next run. A dead token marks the connection invalid as
  the publish runner does (one notification per transition).
- Compute everything inside steps (a parked run replays old step results).
- `publish-runner.ts`: when a Short is scheduled (both the mock path and the
  live path, at the point its record becomes `scheduled`), set
  `link_comment_status = 'pending'`. Masters never get one.
- Tests with the Inngest test engine (a fresh engine per event): due record
  posted; documentary not public yet leaves pending; private Short skipped;
  failed path stores the message; mock mode; publish-runner sets pending on a
  scheduled Short and not on a master.

### Task 3: The Publish screen

- `apps/web/app/(console)/projects/[id]/publish-screen.tsx` and
  `publish-actions.ts`: for each Short item with a `youtubeVideoId`, a line
  and a button by status:
  - null: button "Post link comment".
  - pending: "The link comment posts once this Short and the documentary are
    both public." (no button).
  - posted: "Link comment posted. Pin it on the Short in YouTube Studio."
    with a "Open in Studio" link to `https://studio.youtube.com/video/<id>/comments`.
  - failed: the stored error and a "Try again" button.
- The action (`requestLinkCommentAction`) calls `requestLinkComment` and
  sends `publish/link_comment.requested`; it refuses in words when the record
  has no video id. Server action files export only async functions.
- Tests: the action, and the screen's four states and buttons. Run the
  publish screen e2e spec if one covers Shorts, from the e2e package.

### Task 4: PROGRESS.md

Append "## The documentary link as a comment on each Short (decision 538)"
at the end of PROGRESS.md in the style of the last sections: a checklist, and
"Decisions made": posted only when both the Short and the documentary are
public; the cron every 30 minutes; the API cannot pin, so the owner pins in
Studio; old Shorts by button only, as the owner chose; the exact comment text;
mock mode never calls YouTube. Add decision 538 to the numbered decisions list
the way decision 534 was added (keep Markdown list numbering valid).
