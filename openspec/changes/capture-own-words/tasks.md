# Tasks

Rules for every slice: the test is written first and is seen to fail. No load figure is raised. No existing test is weakened. Unit files run with `--isolate`.

Slices 1 and 2 can be built side by side. Slice 3 needs neither. 4 needs 3. 5 needs 1, 2 and 4. 6 and 7 need 4 and can be built side by side.

## 1. The person's words as text (side by side with 2 and 3)

- [x] 1.1 Test first: `tests/core/text/person-words.test.ts`: each tag, opening at a line start and in a sentence, unclosed, nested, two blocks, arguments kept, paste kept, unchanged text is the same string, idempotence as a property over generated blocks.
- [x] 1.2 `personWords` in `src/core/text/untrusted-source.ts`, beside the list of tags it asks, `src/core/text/index.ts`, `docs/modules/core/text.md`, the door test of the module.
- [x] 1.3 `hooks/lib/transcript.ts` uses it. If the figure of `hygiene-digest` or `stop-log-guardrail` would grow, the copy stays and `tests/hooks/transcript.test.ts` holds both lists equal.

## 2. The marks of a turn (side by side with 1 and 3)

- [x] 2.1 Test first: adapter tests under `tests/core/brain/sessions/`: `origin.kind` present and not `human` gives `inserted`; `human` gives `typed`; absent gives neither.
- [x] 2.2 `src/core/paths/session-adapter.ts`, `src/core/brain/sessions/claude.ts`.
- [x] 2.3 The board's quote check and the dream queue read `inserted` already: one test each that a notification is no source of a quote.

## 3. The outbox (side by side with 1 and 2)

- [x] 3.1 Test first: `tests/core/delivery/capture-outbox.test.ts`: order, attempts, parking, refused write without an attempt, a refused fact beside an accepted one, a lasting refusal, one place out of reach beside a reachable one, a closed boundary, a session held by a child, the five orders the model found (the line looked for at the first attempt, one session captured twice at once, a parked resume between two ends, a second firing captured first, a later end that is no resume), a lost resume between two ends, a failed start, a time limit, limits, expiry, permissions of files and folder, foreign settings, a worker of a dream session. `tests/core/brain/anticipatory-queue.test.ts` is rewritten for events: it kills the worker, the stand-in of `tests/core/delivery/fixtures/`, at every step and compares what is left with one clean capture; it counts how often each step was hit.
- [x] 3.2 Test first: `tests/core/delivery/capture-entry.test.ts`: the projection of a payload is captured as the payload; no credential, code, unlisted variable or file content in an entry; the boundary's answer for a prompt that was changed; the list of settings against a recording environment, in `tests/core/delivery/capture-settings.test.ts`.
- [x] 3.3 `src/core/delivery/anticipatory-queue.ts` and `src/core/delivery/capture-entry.ts`, the folder's name in `src/core/store/store-paths.ts`.
- [x] 3.4 Model, before the code of 3.3: `verification/capture-outbox/` with `source-packet.md`, `model.qnt`, `controls.qnt`, `checks.json`, `invariants.md`, `mapping.md`, `decisions.md`, traces. Actions: write, claim, capture, line, end parts, remove, refuse, crash, park, second worker, second firing. Invariants: `noEventLost`, `oneLinePerEvent`, `refusalParksNothing`, `endPartsRun`, `runningSessionKept`. Controls: removal before the capture; no look into the log; a refused write counts; a found line skips the end parts. Run `bun run verify:models`.
- [x] 3.5 `src/core/brain/policy/destructive-sites.ts`, `tests/core/architecture/write-site-census.test.ts`, `tests/core/brain/vault-guard-census.test.ts`.

## 4. The hook and its worker

- [x] 4.1 Test first: `tests/hooks/session-capture.test.ts`, `session-capture-outbox.test.ts` in the place of `session-capture-anticipate.test.ts`, and `session-capture-kill.test.ts` with the real capture: the hook returns while the store's lock is held; read-only store, then writable; kill after the hand-over; malformed before valid; the key in the environment; two vaults; the hand-over switched off.
- [x] 4.2 `hooks/session-capture.ts`: the short route imports the outbox, the reader of standard input and the starter of processes, everything else on demand in the worker. The mode `--anticipate` and the temporary spool go; old files of the exact name pattern are removed after a day.
- [x] 4.3 `src/core/brain/session-lifecycle.ts`, `src/core/brain/lifecycle/lifecycle-line.ts` and `capture-event.ts`: `event_id` in the lifecycle line, the look for it, a refused write told to the caller and no line after it, the cache refresh inline.
- [x] 4.4 `tests/hooks/hook-load-pins.test.ts`: the short routes with their lower figures; the worker as routes of its own with the figures of today as their limit.
- [x] 4.5 `bun run scripts/store-golden.ts`: the snapshot stays, because its scenario captures without an outbox and such a line has no `event_id`.

## 5. The miners ask for the person's words

- [x] 5.1 Test first: `tests/core/brain/sessions/mined-words.test.ts` with one turn of each kind and the counts expected by hand; `session-lifecycle.test.ts`, `session-lifecycle.interrupted.test.ts` and `session-lifecycle.boundary.test.ts` for the live path; a turn without a block gives byte-equal results.
- [x] 5.2 `minedPrompt` and `minedWords` in `src/core/brain/sessions/dream-transcript.ts`, `import.ts`, the module's door and page.
- [x] 5.3 `src/core/brain/session-lifecycle.ts`: prompt, interrupted end, handoff. Order: boundary, blocks, sign-in secrets, miners.

## 6. The end of a session (side by side with 7)

- [x] 6.1 Test first: `tests/hooks/session-end-worker.test.ts`: a slow capture after the hook has returned, the group killed, two firings, resumed session, a resume before the end was handled, a kill between the parts, all three parts done, a missing pulse board does not stop the promotion of gaps. `tests/hooks/hooks-json-shape.test.ts`: one command at `SessionEnd`.
- [x] 6.2 `hooks/hooks.json`, `bun run sync-plugin-mirrors`, `src/core/install/grok-asset.ts` with its golden file, `tests/core/install/adapters/opencode-hook-parity.test.ts`, `install/opencode.md`, `bun run scripts/plugin-surface.ts`.
- [x] 6.3 `hooks/session-resume.ts`: the bounded wait, only with handoff notes on; its figure stays.
- [x] 6.4 `tests/scripts/codex-windows-hook.test.ts` prints the time of the short hook on Windows. It is a report and no gate.

## 7. Doctor, notice, places (side by side with 6)

- [x] 7.1 Test first: doctor names waiting and parked entries by number and age and holds no text; one notice at session start while a parked entry exists; nothing on a healthy machine, byte-equal.
- [x] 7.2 `src/core/brain/doctor/device-state-check.ts` with the host member that looks at the outbox, `exits.ts`, `src/core/brain/runtime-notices.ts`, `src/core/install/ownership.ts`.

## 8. Records and acceptance

- [x] 8.1 `docs/how-it-works.md`, `hooks/README.md`, `docs/catalog/capture.json`, `CHANGELOG.md` under Unreleased.
- [x] 8.2 `bun run catalog:build`, `bun run boundaries:update -- --base origin/main`, `bun run scripts/pack-manifest.ts --write`, the OpenClaw bundle when its bytes change.
- [x] 8.3 In a scratch home: the import of eight turns gives one fact; the read-only case gives the event back; `/clear` with handoff notes shows the note.
