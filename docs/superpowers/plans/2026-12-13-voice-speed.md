# Voice Speed and Paragraph Pause Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A format sets a voice speed (1.00x to 1.25x) and a paragraph pause; every take is time-stretched after synthesis from a kept original; a voiced project can be re-sped, after which the shot list must be re-planned.

**Architecture:** The vendor's PCM is kept as the take's source; the stored take is derived from it at the project's speed with ffmpeg `atempo` (real) or a sample-picking stretch (mock), word timings divided by the speed. One write site stores both. The project carries the speed its takes are at; a re-speed function re-derives current takes and flags the plan as made on old timings. The timeline compiler takes the pause from the format.

**Tech Stack:** TypeScript, Zod (`packages/schemas`), Drizzle + Postgres (`packages/db`), Inngest (`apps/web/inngest`), Next.js server actions, Remotion's bundled ffmpeg (`@remotion/compositor-*@4.0.512`), Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-13-voice-speed-design.md`

## Global Constraints

- Build on `origin/master` at or after `27418823` (decision 531 added `openingWindowSeconds`, `openingShotSeconds`, `bodyShotSeconds` to the format and migration 0068). Work in a worktree on branch `voice-speed`.
- Voice speeds: exactly `1, 1.05, 1.1, 1.15, 1.2, 1.25`; default `1`.
- Paragraph pause: integer ms, `650` to `1500`; default `700` (`PARAGRAPH_GAP_MS` today).
- A format stored without the fields reads speed `1` and pause `700`; every existing project behaves exactly as today.
- The pause is never stretched. Each paragraph is stretched alone, its own leading and trailing silence included.
- Narration audio: PCM s16le, mono, 24 000 Hz (`NARRATION_SAMPLE_RATE`); our WAVs carry a 44-byte header (`encodeWav`).
- Speed changes never call a vendor and never write a cost row; `costUsd` on a take is never overwritten by a re-derive.
- Mock-provider mode never spawns ffmpeg (`mockStretchPcm`); e2e runs without R2 (`R2_*` blank, `mock://` keys).
- Values read in an Inngest function that a parked run might replay are computed inside the step that uses them, with a fallback for old step output (`?? PARAGRAPH_GAP_MS`, `?? 1`).
- Button-first UI (spec section 11.1). Copy in this plan is exact.
- Migration is `0069_voice_speed` unless master has moved on; compare journals at merge (memory: migration numbers collide). Decision number `532` unless taken (memory: decision numbers collide).
- `pnpm format:check` on tracked files before every commit (memory: run format:check).
- Shorts (point build, point studio, teaser) are out of scope and stay at 1.00x.
- A render made before a re-speed needs no marker of its own: the board cannot be approved again until the re-plan (Task 8), and approving it re-runs assembly and the render.
- Current take = highest `takeNumber` per paragraph, and every new take is made at the project's speed, so an older take never becomes current at a stale speed; the spec's "a take that later becomes current" case needs no code.

## Review Focus

1. A take that `claimTake` returns as `existing` (re-running the voice stage over unchanged text) at a speed other than the project's: it must be re-derived, never served at the old speed. Test in Task 5.
2. Re-speeding 1.15 back to 1.00 must restore the source exactly: `r2Key === sourceR2Key`, `durationMs === sourceDurationMs`, timings equal to `sourceTimings`. Test in Task 4.
3. An assembly run parked before the deploy replays a `load-assembly` result with no `paragraphPauseMs`: it must compile with 700. Test in Task 6.
4. Re-speed pressed while a retake, the voice stage or a re-plan runs, and a retake requested while a re-speed runs: refused with the exact copy. Tests in Task 7.
5. The Settings pace line when nothing is measured yet, and when the voice speed is 1.00: no adjusted figure and no Use button. Test in Task 9.

---

### Task 1: Format fields and the re-speed event

**Files:**
- Modify: `packages/schemas/src/formats.ts` (schema, `defaultFormat`, `formatIsDefault`)
- Modify: `packages/schemas/src/events.ts` (new schema, registry map)
- Test: `packages/schemas/src/formats.test.ts`, `packages/schemas/src/events.test.ts` (or the file the registry is tested in)

**Interfaces:**
- Produces: `VOICE_SPEEDS: readonly [1, 1.05, 1.1, 1.15, 1.2, 1.25]`, `DEFAULT_VOICE_SPEED = 1`, `PARAGRAPH_PAUSE_MIN_MS = 650`, `PARAGRAPH_PAUSE_MAX_MS = 1500`, `DEFAULT_PARAGRAPH_PAUSE_MS = 700`; `ChannelFormat.voiceSpeed: number`, `ChannelFormat.paragraphPauseMs: number`; `spokenPace(naturalWpm: number, speed: number): number` (= `Math.round(naturalWpm * speed)`); `formatSpeed(speed: number): string` (= `speed.toFixed(2) + 'x'`, so `"1.15x"`); `VoiceRespeedRequestedSchema = z.object({ projectId: UlidSchema })` registered as `'voice/respeed.requested'`.

- [ ] **Step 1: Write the failing tests**

```ts
test('a stored format without the fields reads speed 1 and pause 700', () => {
  const { voiceSpeed, paragraphPauseMs, ...legacy } = defaultFormat()
  const parsed = ChannelFormatSchema.parse(legacy)
  expect(parsed.voiceSpeed).toBe(1)
  expect(parsed.paragraphPauseMs).toBe(700)
})
test('voice speed takes only the listed steps', () => {
  for (const ok of [1, 1.05, 1.1, 1.15, 1.2, 1.25])
    expect(ChannelFormatSchema.safeParse({ ...defaultFormat(), voiceSpeed: ok }).success).toBe(true)
  for (const bad of [0.95, 1.12, 1.3])
    expect(ChannelFormatSchema.safeParse({ ...defaultFormat(), voiceSpeed: bad }).success).toBe(false)
})
test('pause is a whole number from 650 to 1500', () => {
  for (const ok of [650, 652, 1500]) expect(parse({ paragraphPauseMs: ok }).success).toBe(true)
  for (const bad of [649, 1501, 700.5]) expect(parse({ paragraphPauseMs: bad }).success).toBe(false)
})
test('formatIsDefault is false once speed or pause moves', () => {
  expect(formatIsDefault({ ...defaultFormat(), voiceSpeed: 1.15 })).toBe(false)
  expect(formatIsDefault({ ...defaultFormat(), paragraphPauseMs: 652 })).toBe(false)
})
test('spokenPace and formatSpeed', () => {
  expect(spokenPace(138, 1.15)).toBe(159)
  expect(formatSpeed(1.15)).toBe('1.15x')
  expect(formatSpeed(1)).toBe('1.00x')
})
test('voice/respeed.requested carries a project id', () => {
  expect(EVENT_SCHEMAS['voice/respeed.requested'].safeParse({ projectId: ULID }).success).toBe(true)
})
```

(`parse` is a local helper over `{ ...defaultFormat(), ...patch }`; use the registry's real export name.)

- [ ] **Step 2: Run to verify they fail**

Run: `cd packages/schemas && pnpm exec vitest run formats events`
Expected: FAIL, `voiceSpeed` undefined and exports missing.

- [ ] **Step 3: Implement**

Add the constants and both fields beside `wordsPerMinute` (speed refined against `VOICE_SPEEDS` with a 1e-9 tolerance; pause `z.number().int().min(650).max(1500).default(700)`), both to `defaultFormat()` and to the `formatIsDefault` chain; the two helpers; the event schema and its registry entry.

- [ ] **Step 4: Run to verify they pass**, then `pnpm typecheck` at the root. Expect every package that builds a `ChannelFormat` literal to need the two fields; add them with the defaults.

- [ ] **Step 5: Commit** `feat(schemas): voice speed and paragraph pause on the format`

---

### Task 2: The stretch helpers

**Files:**
- Create: `packages/providers/src/tts/speed.ts`, `packages/providers/src/tts/ffmpeg-stretch.ts`
- Modify: `packages/providers/src/tts/index.ts` (export both), `packages/providers/package.json` (`optionalDependencies`: `"@remotion/compositor-linux-x64-gnu": "4.0.512"`, `"@remotion/compositor-win32-x64-msvc": "4.0.512"`)
- Test: `packages/providers/src/tts/speed.test.ts`, `packages/providers/src/tts/ffmpeg-stretch.test.ts`

**Interfaces:**
- Consumes: `WordTiming` from `@boom-busters/schemas`.
- Produces:
  - `type PcmStretcher = (pcm: Buffer, sampleRate: number, speed: number) => Promise<Buffer>`
  - `scaleTimings(timings: readonly WordTiming[], speed: number, durationMs: number): WordTiming[]`
  - `mockStretchPcm: PcmStretcher`
  - `ffmpegBinaryDir(): string`, `ffmpegStretchPcm: PcmStretcher`

- [ ] **Step 1: Write the failing tests**

```ts
// speed.test.ts
test('scaleTimings divides by the speed and rounds', () => {
  expect(scaleTimings([{ text: 'a', startMs: 0, endMs: 1150 }], 1.15, 1000))
    .toEqual([{ text: 'a', startMs: 0, endMs: 1000 }])
})
test('scaleTimings keeps words in order and inside the take', () => {
  const out = scaleTimings(
    [{ text: 'a', startMs: 0, endMs: 101 }, { text: 'b', startMs: 100, endMs: 2400 }], 1.2, 1990)
  expect(out[1]!.startMs).toBeGreaterThanOrEqual(out[0]!.endMs)
  expect(out[1]!.endMs).toBe(1990)
})
test('scaleTimings at speed 1 returns equal timings', () => { /* deep equal */ })
test('mockStretchPcm shortens by the speed and is the identity at 1', async () => {
  const pcm = Buffer.alloc(24_000 * 2) // 1 s
  expect((await mockStretchPcm(pcm, 24_000, 1.15)).length).toBe(Math.floor(24_000 / 1.15) * 2)
  expect(await mockStretchPcm(pcm, 24_000, 1)).toBe(pcm)
})

// ffmpeg-stretch.test.ts (runs the real binary: win32 locally, linux in CI)
test('ffmpegStretchPcm makes one second of tone 1/1.15 as long', async () => {
  const out = await ffmpegStretchPcm(sinePcm(1000), 24_000, 1.15)
  expect(Math.abs(out.length / 2 / 24 - 1000 / 1.15)).toBeLessThan(25) // ms
})
test('ffmpegStretchPcm at 1 returns the input without spawning', async () => { /* same Buffer */ })
test('ffmpegStretchPcm rejects with ffmpeg stderr on a bad speed', async () => {
  await expect(ffmpegStretchPcm(sinePcm(100), 24_000, 0)).rejects.toThrow(/atempo/i)
})
```

The ffmpeg test file must fail, not skip, when the binary is missing on win32 or linux x64.

- [ ] **Step 2: Run to verify they fail**: `cd packages/providers && pnpm exec vitest run speed ffmpeg-stretch` → FAIL, modules not found.

- [ ] **Step 3: Implement**

- `scaleTimings`: `Math.round(ms / speed)` on both ends; then each `startMs = max(startMs, previous.endMs)`, `endMs = max(endMs, startMs)`, both clamped to `durationMs`. Speed 1 returns a copy.
- `mockStretchPcm`: identity at 1; else output sample `i` = input sample `floor(i * speed)`, length `floor(samples / speed)`. Mock only: it shifts pitch, which nobody listens to.
- `ffmpegBinaryDir()`: `createRequire(import.meta.url)` then `require('@remotion/compositor-linux-x64-gnu').dir` on linux x64, `require('@remotion/compositor-win32-x64-msvc').dir` on win32 x64 (the packages export `dir`, as `@remotion/renderer`'s `get-executable-path.js:81` reads it); any other platform throws `ValidationError('Voice speed needs ffmpeg, which is not packaged for <platform>-<arch>.')`.
- `ffmpegStretchPcm`: identity at 1 (no spawn); else `spawn(join(dir, win32 ? 'ffmpeg.exe' : 'ffmpeg'), args, { cwd: dir, env: { ...process.env, LD_LIBRARY_PATH: dir } })` with args `-hide_banner -loglevel error -f s16le -ar <sr> -ac 1 -i pipe:0 -filter:a atempo=<speed> -f s16le -ar <sr> -ac 1 pipe:1`; write the PCM to stdin, collect stdout; reject with the collected stderr on a non-zero exit.

- [ ] **Step 4: Run to verify they pass** (after `pnpm install` picks up the optional dependencies).

- [ ] **Step 5: Commit** `feat(providers): time-stretch helpers for narration speed`

---

### Task 3: Database: take sources, take speed, project speed

**Files:**
- Modify: `packages/db/src/schema.ts` (`voiceTakes`, `projects`)
- Create: `packages/db/drizzle/0069_voice_speed.sql` (generated with `pnpm db:generate`, then the backfill appended by hand), journal and snapshot
- Modify: `packages/db/src/voice.ts`, `packages/db/src/projects.ts`, `packages/db/src/measured-pace.ts`
- Test: `packages/db/src/voice.integration.test.ts`, `packages/db/src/measured-pace.integration.test.ts` (create if absent; own rows plus `finally`, never the shared fixture, per memory)

**Interfaces:**
- Produces:
  - `voiceTakes.speed: doublePrecision('speed').notNull().default(1)`, `sourceR2Key: text('source_r2_key')`, `sourceDurationMs: integer('source_duration_ms')`, `sourceTimings: jsonb('source_timings').$type<WordTiming[]>()`
  - `projects.voiceSpeed: doublePrecision('voice_speed')` (null until the first voice run), `projects.voiceRespedAt: timestamp('voice_resped_at', { withTimezone: true })`
  - `storeTakeAudio(db, id, audio: { r2Key: string; durationMs: number; costUsd: number; waveform: number[]; timings?: WordTiming[] | null; speed: number; source: { r2Key: string; durationMs: number; timings: WordTiming[] | null } }): Promise<VoiceTakeRow>`
  - `storeDerivedTakeAudio(db, id, derived: { r2Key: string; durationMs: number; waveform: number[]; timings: WordTiming[] | null; speed: number }): Promise<VoiceTakeRow>` (leaves `costUsd`, `status` and the source columns alone)
  - `currentVoiceTakes(db, projectId): Promise<VoiceTakeRow[]>` (highest `takeNumber` per chapter and paragraph, `r2Key` not null)
  - `setProjectVoiceSpeed(db, projectId, speed: number, opts: { resped: boolean }): Promise<void>` (sets `voiceSpeed`; sets `voiceRespedAt = now()` only when `resped`)
  - `clearVoiceResped(db, projectId): Promise<void>`
  - `measuredPace` returns the natural pace: `sum(words) / sum(duration_ms * speed)` per minute.

Backfill appended to the migration:

```sql
UPDATE "voice_takes" SET "source_r2_key" = "r2_key", "source_duration_ms" = "duration_ms",
  "source_timings" = "timings" WHERE "source_r2_key" IS NULL AND "r2_key" IS NOT NULL;
UPDATE "projects" SET "voice_speed" = 1 WHERE "id" IN
  (SELECT DISTINCT "project_id" FROM "voice_takes" WHERE "r2_key" IS NOT NULL);
```

- [ ] **Step 1: Write the failing tests**: `storeTakeAudio` writes speed and source; `storeDerivedTakeAudio` changes r2Key, duration, timings, waveform, speed and keeps `costUsd` and the source; `currentVoiceTakes` returns one row per paragraph, the highest take; `setProjectVoiceSpeed` with `resped: false` leaves `voiceRespedAt` null and with `true` sets it; `clearVoiceResped` nulls it; `measuredPace` over one take at speed 1 (120 words, 60 000 ms) and one at 1.15 (115 words, 50 000 ms) returns 120.
- [ ] **Step 2: Run to verify they fail** (Docker Desktop running, `pnpm db:migrate:test`; one DB suite at a time, per memory): `cd packages/db && pnpm exec vitest run voice.integration measured-pace`.
- [ ] **Step 3: Implement** the columns, `pnpm db:generate`, the backfill, the functions; update every existing `storeTakeAudio` caller to compile by passing `speed: 1` and `source` equal to the stored values (Task 4 replaces those calls).
- [ ] **Step 4: Run to verify they pass**; then `pnpm typecheck`.
- [ ] **Step 5: Commit** `feat(db): take sources and speeds, the project's voice speed (migration 0069)`

---

### Task 4: One write site and the re-derive

**Files:**
- Create: `apps/web/lib/voice-speed.ts` (`server-only`)
- Modify: `apps/web/lib/tts.ts` (`Narration` gains `pcm: Buffer; sampleRate: number`), `apps/web/lib/storage.ts` (`voiceTakeKey` gains `speed?: number`)
- Test: `apps/web/lib/voice-speed.test.ts`, `apps/web/lib/storage.test.ts`

**Interfaces:**
- Consumes: Task 2's `PcmStretcher`, `mockStretchPcm`, `ffmpegStretchPcm`, `scaleTimings`; Task 3's `storeTakeAudio`, `storeDerivedTakeAudio`; `encodeWav`, `waveformPeaks`, `WaveformSchema`, `mockNarrationPcm`, `mockTakeSeed`, `isMockKey`, `mockVoiceTakeKey`, `getObjectBytes`, `putObject`, `takeStorage`.
- Produces:
  - `voiceTakeKey({ projectId, chapterId, paragraphIndex, takeId, speed? })`: unchanged when `speed` is absent or 1; else `.../<paragraph>-<takeId>@<speed.toFixed(2)>.wav`. The plain key always holds the source.
  - `resolveVoiceSpeed(project: { voiceSpeed: number | null }, format: { voiceSpeed?: number }): number` = `project.voiceSpeed ?? format.voiceSpeed ?? 1`
  - `pcmStretcher(): PcmStretcher` = `mockProvidersEnabled() ? mockStretchPcm : ffmpegStretchPcm`
  - `storeNarrationTake(db, input: { take: VoiceTakeRow; narration: Narration; speed: number }): Promise<VoiceTakeRow>`: the only place a synthesised take is stored. R2: put the source WAV at the plain key; at speed 1 that is also `r2Key`; else stretch, put at the `@speed` key. Mock storage: `mockVoiceTakeKey` for both, durations and timings derived arithmetically. Calls `storeTakeAudio` with `speed` and `source`.
  - `rederiveTake(db, take: VoiceTakeRow, speed: number, mock: { text: string; wordsPerMinute: number } | null): Promise<VoiceTakeRow>`: no vendor call. Source PCM from `getObjectBytes(take.sourceR2Key).bytes.subarray(44)` (our WAVs), or for a `mock://` key regenerated with `mockNarrationPcm(text, mockTakeSeed(take.voiceId, `${take.idempotencyKey}#${take.takeNumber}`), wordsPerMinute)`. At speed 1 it points `r2Key` back at `sourceR2Key` with the source duration and timings. Calls `storeDerivedTakeAudio`.

- [ ] **Step 1: Write the failing tests** (mock `@/lib/storage` and the db functions; stretcher injected or `MOCK_PROVIDERS=1`):
  - `storeNarrationTake` at 1: one `putObject`, `r2Key === source.r2Key`.
  - at 1.15: two `putObject` calls, the second at `...@1.15.wav`; stored duration `round(source / 1.15)` within 1 ms for the mock stretcher; timings scaled.
  - `rederiveTake` 1.00 to 1.15 then back to 1: the final row has `r2Key === sourceR2Key`, `durationMs === sourceDurationMs`, `timings` deep-equal `sourceTimings`, `costUsd` unchanged (Review Focus 2).
  - `voiceTakeKey` with and without speed.
- [ ] **Step 2: Run to verify they fail**: `cd C:/.../apps/web && pnpm exec vitest run voice-speed storage` (upper-case drive letter, per memory).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass.**
- [ ] **Step 5: Commit** `feat(voice): store takes from their source at the project's speed`

---

### Task 5: Voice runner, retaker and the mock audio route use the project's speed

**Files:**
- Modify: `apps/web/inngest/functions/voice-runner.ts` (setup step; `tts-*` step at ~:175 to 230), `apps/web/inngest/functions/voice-retaker.ts` (`synthesise-retake` step), `apps/web/app/api/voice-takes/[id]/audio/route.ts` (mock branch ~:49 to 98)
- Test: `apps/web/inngest/functions/voice-runner.test.ts`, `voice-retaker.test.ts`, `apps/web/app/api/voice-takes/[id]/audio/route.test.ts`

**Interfaces:**
- Consumes: Task 4's `resolveVoiceSpeed`, `storeNarrationTake`, `rederiveTake`; Task 3's `setProjectVoiceSpeed`; Task 2's `mockStretchPcm`.

Behaviour:
- Setup step: when `project.voiceSpeed === null`, `setProjectVoiceSpeed(db, projectId, format.voiceSpeed ?? 1, { resped: false })`.
- Each `tts-*` step and the retake step read the project inside the step and use `resolveVoiceSpeed(project, format)`.
- `claimTake` `existing` with `take.speed !== speed`: `rederiveTake(...)`, then count as reused (Review Focus 1). Same in the retaker.
- New takes: `synthesise` then `storeNarrationTake` (replaces the `putObject` plus `storeTakeAudio` pairs).
- Audio route, mock branch: after `mockNarrationPcm`, apply `mockStretchPcm(pcm, NARRATION_SAMPLE_RATE, take.speed)` before `encodeWav`.

- [ ] **Step 1: Write the failing tests** (fresh `InngestTestEngine` per event, per memory):
  - A project whose format says 1.15 and `voiceSpeed` null: after the run, `projects.voice_speed = 1.15` and every take has `speed = 1.15`.
  - A project with `voiceSpeed = 1` on a 1.15 format: takes are made at 1 (the project wins).
  - Re-running over unchanged text where the existing take has speed 1 and the project 1.15: the take is re-derived to 1.15 and no `synthesise` call is made.
  - A retake in a 1.15 project stores speed 1.15.
  - The audio route serves mock bytes whose length matches the stored `durationMs` at speed 1.15 within one sample block.
- [ ] **Step 2: Run to verify they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass**; then the whole `apps/web/inngest` folder (memory: focused suites miss cross-task regressions).
- [ ] **Step 5: Commit** `feat(voice): the voice stage and retakes narrate at the project's speed`

---

### Task 6: The format's pause in the timeline

**Files:**
- Modify: `packages/timeline/src/compile.ts` (`CompileInput` ~:125, `PARAGRAPH_GAP_MS` :233, uses :353 and :395), `apps/web/inngest/functions/assembly-runner.ts` (`load-assembly` ~:120 to 152, compile call ~:469)
- Test: `packages/timeline/src/compile.test.ts`, `apps/web/inngest/functions/assembly-runner.test.ts`

**Interfaces:**
- Consumes: `DEFAULT_PARAGRAPH_PAUSE_MS` (Task 1).
- Produces: `CompileInput.paragraphPauseMs?: number`; `PARAGRAPH_GAP_MS = DEFAULT_PARAGRAPH_PAUSE_MS` (still exported).

- [ ] **Step 1: Write the failing tests**:
  - Two paragraphs in one chapter with `paragraphPauseMs: 652`: the second narration segment starts at `first.durationMs + 652`.
  - Without the field: `+ 700`.
  - The reading-hold cap is `2000 - 652 - 1 = 1347` with 652.
  - Assembly: a `load-assembly` result without `paragraphPauseMs` (a replayed old step) compiles with 700 (Review Focus 3); with a 652 format, 652.
- [ ] **Step 2: Run to verify they fail.**
- [ ] **Step 3: Implement**: `const pauseMs = input.paragraphPauseMs ?? PARAGRAPH_GAP_MS` at both uses; `load-assembly` returns `paragraphPauseMs: format.paragraphPauseMs` (read the format in that step), and the compile call passes `setup.paragraphPauseMs ?? PARAGRAPH_GAP_MS`, as `chapterMarking` does at :477.
- [ ] **Step 4: Run to verify they pass**; then `cd packages/timeline && pnpm exec vitest run` (whole package).
- [ ] **Step 5: Commit** `feat(timeline): the format's pause between paragraphs`

---

### Task 7: Re-speed narration

**Files:**
- Create: `apps/web/inngest/functions/voice-respeeder.ts`
- Modify: `apps/web/inngest/events.ts` (`voiceRespeedRequested`), `apps/web/inngest/functions/index.ts` (register and re-export), `apps/web/app/(console)/projects/[id]/voice-actions.ts`, `apps/web/app/(console)/projects/[id]/voice-review.tsx`, `apps/web/lib/voice-review.ts`
- Test: `voice-respeeder.test.ts`, `voice-actions.test.ts`, `voice-review.test.tsx`

**Interfaces:**
- Consumes: Task 1's event schema and `formatSpeed`; Task 3's `currentVoiceTakes`, `setProjectVoiceSpeed`; Task 4's `rederiveTake`; `hasLiveRun` (`packages/db/src/runs.ts:494`), `runningReplan` and `REPLAN_RUNNING` (`apps/web/lib/replan-running.ts`), `takeUnit` for the mock text.
- Produces:
  - `voiceRespeeder`: id `voice-respeeder`, trigger `voice/respeed.requested`, singleton on `event.data.projectId` (mode skip), `cancelOn` `project/cancelled`. Steps: `load` returns `{ speed: format.voiceSpeed, chapters: { chapterId: string; takeIds: string[] }[] }` (current takes whose speed differs); `respeed-<chapterId>` re-derives each; `finish` calls `setProjectVoiceSpeed(db, projectId, speed, { resped: <the project has shot slots> })`.
  - `respeedNarrationAction(projectId: string): Promise<ActionResult>`
  - `VoiceReviewModel.speed: { narration: number | null; format: number; respeeding: boolean }`

Refusals, checked in this order, exact copy:
1. `project.stageStatus === 'running'`: `A stage is running. Wait for it to finish, then re-speed the narration.`
2. a live `voice-respeeder` run: `The narration is already being re-sped.`
3. a live `voice-retaker` run: `A retake is still being made. Wait for it to finish, then re-speed.`
4. `runningReplan(db, project)`: the existing `REPLAN_RUNNING[...]` copy.
5. no current takes: `There is no narration to re-speed yet.`
6. `narration === format`: `The narration is already at <formatSpeed>.`

`retakeVoiceTake`, `rereadParagraph` and `regenerateChangedParagraphs` refuse while a `voice-respeeder` run is live: `The narration is being re-sped. Wait for it to finish, then retake.`

UI, shown when `narration !== null && narration !== format`:

```
This narration is at 1.00x. The format now says 1.15x.
[ Re-speed narration to 1.15x ]        (while running: [ Re-speeding... ] disabled)
```

- [ ] **Step 1: Write the failing tests**: the function re-derives only mismatched current takes and sets the project speed; `resped` true only with shot slots; each refusal's copy (Review Focus 4); the retake refusal; the line and button render only on a mismatch, and the button calls the action.
- [ ] **Step 2: Run to verify they fail.**
- [ ] **Step 3: Implement.** (`voice-actions.ts` is `'use server'`: export only async functions, per memory.)
- [ ] **Step 4: Run to verify they pass.**
- [ ] **Step 5: Commit** `feat(voice): Re-speed narration`

---

### Task 8: The plan waits for a re-plan after a re-speed

**Files:**
- Modify: `apps/web/inngest/functions/visuals-replanner.ts` (after `replace-plan`, ~:441), `apps/web/inngest/functions/visuals-runner.ts` (after the step that saves the first plan), `apps/web/app/(console)/projects/[id]/visuals-actions.ts` (`approvePlanAction` ~:396, beside the `runningReplan` check ~:421), the visuals gate approval in `apps/web/app/(console)/projects/actions.ts` (the path that sends `events.visualsApproved`), `apps/web/lib/visuals-review.ts` (model), the board notice component
- Test: the matching test files

**Interfaces:**
- Consumes: Task 3's `clearVoiceResped`, `projects.voiceRespedAt`.
- Produces: `VisualsReviewModel.respedSincePlan: boolean` (= `project.voiceRespedAt !== null`).

Copy:
- Board notice, above Re-plan shot list: `The narration was re-sped after this shot list was planned, so its timings are out of date. Re-plan the shot list before fetching visuals or approving the board.`
- Refusal in `approvePlanAction` and the visuals gate approval: `The narration was re-sped after this shot list was planned. Re-plan the shot list first.`

- [ ] **Step 1: Write the failing tests**: a step `clear-resped` runs after `replace-plan` and after the first plan's save, and not when the re-plan fails before `replace-plan`; both refusals; the notice shows only while the flag is set.
- [ ] **Step 2: Run to verify they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass**; then the whole `apps/web` suite (re-run a flaky file alone before believing it, per memory).
- [ ] **Step 5: Commit** `feat(visuals): a re-sped narration waits for a re-plan`

---

### Task 9: Settings: speed, pause and the natural pace

**Files:**
- Modify: `apps/web/app/(console)/c/[slug]/settings/bible-fields.tsx` (edit fields ~:1024 to 1037; read-only card ~:1253 to 1345; `MeasuredPaceView` ~:1248)
- Test: `apps/web/app/(console)/c/[slug]/settings/bible-tab.test.tsx` (the `renderPace` tests ~:1398 to 1423)

**Interfaces:**
- Consumes: Task 1's `VOICE_SPEEDS`, `formatSpeed`, `spokenPace`; Task 3's natural `measuredPace` (same `{ wordsPerMinute, takes }` shape, now natural).

Edit form, under Narration pace:

```
Voice speed                        [ 1.15x  v ]     (select over VOICE_SPEEDS)
Pause between paragraphs (ms)      [ 652 ]          (number, 650 to 1500)
Your voice's natural pace: 138 words a minute, from 40 takes. At 1.15x: 159.
Scripts are sized at 150 but the voice will read at 159.   [ Use 159 ]
```

- The "At" sentence only when speed is not 1. The mismatch sentence and **Use N** only when `|wordsPerMinute - spokenPace| > 3`; Use sets the pace field.
- Nothing measured: the existing `Not measured yet` line, no sentence, no button (Review Focus 5).
- Read-only card gains rows `['Voice speed', '1.15x']` and `['Pause between paragraphs', '652 ms']`, and the natural pace line without the button.
- Field issues under each new field via `issuesAt(issues, `${path}.voiceSpeed`)` and `.paragraphPauseMs`.

- [ ] **Step 1: Write the failing tests**: the fields render and save; the natural line; the adjusted figure at 1.15; the Use button sets the pace to 159; no button within 3; no line or button when not measured or at 1.00.
- [ ] **Step 2: Run to verify they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run to verify they pass.**
- [ ] **Step 5: Commit** `feat(settings): voice speed, paragraph pause and the natural pace`

---

### Task 10: Ship ffmpeg, the production check, e2e and the record

**Files:**
- Modify: `apps/web/next.config.ts` (`serverExternalPackages` gains both compositor packages; `outputFileTracingIncludes` for `/api/inngest` and `/api/voice-speed/check` gains `../../node_modules/.pnpm/@remotion+compositor-linux-x64-gnu@*/node_modules/@remotion/compositor-linux-x64-gnu/**/*`)
- Create: `apps/web/app/api/voice-speed/check/route.ts`, `e2e/voice-speed.spec.ts`
- Modify: `PROGRESS.md` (decision 532 section)
- Test: `apps/web/app/api/voice-speed/check/route.test.ts`

**Interfaces:**
- Consumes: Task 2's `ffmpegStretchPcm`, `ffmpegBinaryDir`.
- Produces: `GET /api/voice-speed/check` (owner session required, else 401; `runtime = 'nodejs'`): stretches one second of 24 kHz silence at 1.15 and returns `200 { ok: true, inMs: 1000, outMs: <number> }`, or `500 { ok: false, error: <message> }`.

- [ ] **Step 1: Write the failing route test** (401 without a session; 200 with `outMs` within 25 of 870 using the real binary; 500 with the message when the stretcher throws).
- [ ] **Step 2: Run to verify it fails.**
- [ ] **Step 3: Implement** the route and the config.
- [ ] **Step 4: Verify the trace**: `pnpm --filter web build`, then confirm `apps/web/.next/server/app/api/inngest/route.js.nft.json` lists a path ending `compositor-linux-x64-gnu/ffmpeg` (on Windows the build traces the win32 package; check the include glob resolves by listing `.next` trace entries for `compositor`). If it cannot be made to appear, stop and report: the spec sends this back to the owner.
- [ ] **Step 5: e2e** `e2e/voice-speed.spec.ts`: the Bible tab sets Voice speed 1.15x and pause 652, saves, and the read-only card shows `1.15x` and `652 ms`; a seeded project with `voice_speed = 1` and takes on a 1.15 format shows `Re-speed narration to 1.15x`. If the seed touches `e2e/global-setup.ts`, run the whole e2e suite in batches (memory: fixture changes need the whole suite; the five known local failures are pre-existing).
- [ ] **Step 6: PROGRESS.md**: a `## Voice speed and paragraph pause (decision 532)` section with the task checklist and the decisions: the owner's listening ruling (1.15x, 652 ms, per format, re-speed allowed with a re-plan), atempo via Remotion's ffmpeg, mock stretch never spawns, Shorts left at 1.00x.
- [ ] **Step 7: Full verification**: `pnpm typecheck`, `pnpm lint`, `pnpm test` (one DB suite at a time), `pnpm format:check` on tracked files.
- [ ] **Step 8: Commit** `feat(voice): ship ffmpeg to the Inngest route, the production check, e2e and decision 532`

After merge (owner's steps, from the spec's Rollout): open `/api/voice-speed/check` on production and see `ok: true`; then set Boom & Busters to 1.15x, 652 ms and the suggested pace in Settings.
