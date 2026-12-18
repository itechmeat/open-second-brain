# Tasks: the three preparatory cuts

Work in order, one section at a time. Before a section, read its decision in `design.md` and the spec delta it names. Tick each box (`- [x]`) as soon as it is done, so an interrupted run can resume from the first open box. Partial edits from an earlier attempt may already be in the tree: review them, keep what is right, finish the rest.

Every characterisation test is written first and passes on the base before the cut it guards is edited. Every rejection test is run to its intended failure before the code changes. Existing tests and assertions are kept when call sites are adapted; snapshots, golden data and released-store fixtures are never edited.

## Environment and rules

- Work only in this checkout. Make one temporary directory outside it, `T=$(mktemp -d)`, for saved measurements, the trial plan and disposable copies, and remove it at the end.
- A disposable copy is made as `docs/module-graduation.md`, "Acceptance", describes, and has no history. A violation that needs none is made in such a copy. The trial move runs `verify` against the base, so it is made in a detached worktree under `$T`, removed afterwards.
- Tests use temporary vaults and stores and never read or write real user state. Models and tests use synthetic records only.
- No file is moved or renamed. A new file goes into an existing unit directory, never into a flat root.
- Boundary records change only through `bun run boundaries:update -- --base origin/main`.
- English only, no exclamation marks, "Open Second Brain" in full. No machine path, host name or account name in any file.
- During a section run the test files it names; the full gate is section 7.

## 0. Preconditions

- [ ] 0.1 Confirm the branch, that `relocation-rules` and `stale-session-after-update` are merged in code (both not archived, and the `outdated-server-guard` delta of this change is an ADDED requirement of the capability `stale-session-after-update` creates), and that `decouple-storage-and-diagnostics`, `store-door`, `cut-remaining-cycles` and `kernel-door-sweep` are merged. Run `bun install --frozen-lockfile` and `bun run boundaries:check -- --base origin/main`.
- [ ] 0.2 Confirm on the merged base what each cut relies on: the marker and archive paths of `src/core/brain/gates/legacy-archive.ts` and the importers of its names; the owner protection interface of the custody files; the process probes under `src/core/runtime/`; no import of the detached launch in `src/core/pulse/trigger.ts`. A missing fact stops the cut that needs it and is reported.
- [ ] 0.3 Save the base: `bun run boundaries:measure -- --save "$T/base" --base origin/main`. With `buildGraph`, list every edge of the Context table of `design.md` and save the list. The measured list stands where it differs.
- [ ] 0.4 Write the trial plan `$T/tails.json` of the 22 files with the destinations of the Context table; it carries the resource bundle of the pulse page and the located entry of `web-page.ts`, without which the direct relocation refuses the page file. In a detached worktree of the base under `$T` apply it with `bun scripts/relocate.ts direct`, add the unit `core/pages` to its catalogue row there and run `bun scripts/relocate.ts verify` as Decision 6 gives it. Keep its `direction` findings as the known violation.

## 1. The seam test (Decision 6, delta `dependency-direction`)

- [x] 1.1 Write `tests/core/architecture/relocation-seams.test.ts` with its six cases and the one list of the 22 paths. Run it on the base and confirm that its cases pin exactly the edges of 0.3, the type-only import and the `require()` of `auto-render.ts` among them, and that an added edge fails its case.
- [x] 1.2 Add synthetic cases for a `require()` literal, a dynamic import and a type-only import of a page file, each of which must fail the case it belongs to.

## 2. D1, the model (Decision 2, delta `store-migration-verification`)

- [ ] 2.1 Write `verification/store-migration/` in the layout of rule 12 of `docs/verification.md`: the source packet from `docs/brain-store.md`, `invariants.md` with the twelve properties and their statuses, `decisions.md` with the boundary, the assumptions and the bound of every check, the row files, `checks.json` with 36 checks, `mapping.md`.
- [ ] 2.2 Run `bun run verify:models --only store-migration --json`: 12 `PASS`, 24 `FAIL`. Show for one property that a control equal to its invariant reports `PASS` and fails the command.
- [ ] 2.3 Write the trace export and `tests/verification/store-migration/traces.ts`, the adapter and the replay test on the code where it lies, the property tests with fixed seeds and their generator counters, and one fault patch per property with the strict applier. Each fault must make its own property report the named wrong result.
- [ ] 2.4 Measure the warm sum of the protocol (the model checks and the trace rederivation), three runs, with the load of the machine. It stays within the budget of Decision 2, of its leg or of the one job; an overrun stops the work until an escalation of rule 13 is applied and written down as a contract change.
- [ ] 2.5 Write `tests/contract/store-migration-reports.test.ts` and confirm that it passes on the base. Confirm in a disposable copy that the violation the acceptance row names changes a recorded report or digest; if it does not, name one that does and report the replacement.

## 3. D1, the four files (Decision 3, delta `dependency-direction`)

- [ ] 3.1 `removal-marker.ts` and `legacy-kept.ts`: the two paths computed in storage, and the four re-exported names taken from the rules file by their importers. A test holds that each path equals the path of the base.
- [ ] 3.2 `owner-only-copy.ts`: owner protection as a required parameter; adapt `backup.ts` and `local-state.ts`, its only importers. Test first: a call without protection is refused before any byte is copied; the Windows protection path and the warning behaviour stay as on the base.
- [ ] 3.3 The device configuration operations as a required field of the migration context; adapt `migrate.ts`, `outcome.ts`, `rollback.ts`; write the host builder and adapt the migration commands and `src/core/maintenance/ensure-current.ts`. Test first: a context without the field is refused before any write.
- [ ] 3.4 Run the tests of 2.2, 2.3 and 2.5 and `bun test tests/core/store-migration`; cases 4 to 6 of the seam test list no edge. Change the rows of `docs/module-store-remainder.md` only where an export of a storage file changed, and run `bun test tests/contract/store-door/inventory.test.ts`.

## 4. D2, the board page (Decision 4)

- [x] 4.1 Write `tests/contract/page-steps.test.ts`, green on the base: the answers of the board command and tool for `open` and `show` through the in-process harnesses; the bytes of the board page; the refresh after a `dream` pass when the page exists and none at a session start; the session block and the vault page of the pulse board with and without a served address.
- [ ] 4.2 Declare `BoardPages` and the types and constants of its signature in a board file that is no page file; re-export them by name from the page files that held them; export the builder from `html-state.ts`.
- [ ] 4.3 Pass the operation set in the action context from the board command and the MCP board tool; adapt `actions.ts` and `show.ts`.
- [ ] 4.4 Hand the board page step to the automatic view pass from the entry code that starts it; remove the `require()` in `auto-render.ts`.
- [ ] 4.5 Cases 1 and 3 of the seam test pass for the board files; `bun test tests/core/board tests/core/view tests/contract/page-steps.test.ts` is green.

## 5. D3, the pulse page service (Decision 5)

- [ ] 5.1 Create `src/core/pulse/wake-signal.ts` with the three functions unchanged; adapt `web-wake.ts` and the six importers; a census row keyed by a moved function follows it with an equal population.
- [ ] 5.2 The reader of the served address in the input of the session block; adapt `src/mcp/brain/context-active-tools.ts` and `hooks/lib/agent-context-blocks.ts`.
- [ ] 5.3 The page host of `src/core/view/pulse-page.ts`; export its builder from `watch-state.ts`; adapt every caller chain up to host or entry code.
- [ ] 5.4 The probes of the outdated-server count as required inputs; adapt `watch.ts` and the page host.
- [ ] 5.5 Cases 2 and 3 of the seam test pass in full; `bun test tests/core/pulse tests/core/view tests/contract/page-steps.test.ts` is green; `bun run verify:models --only pulse --json` has every expected word and `git diff --stat origin/main -- verification/pulse` prints nothing.

## 5a. The guard of a checkout server (Decision 7, delta `outdated-server-guard`)

- [x] 5a.1 Tests first, in `tests/mcp/stale-server.test.ts`: the set of paths under `src/` and `hooks/` read from a list, with the lines that start with `#` or `?` ignored; a remembered path that is gone refuses the next write with the restart message and keeps the mark; an added path, a changed size line, a reordered list and a removed path outside `src/` and `hooks/` change nothing; a list that is missing, a link or above 1 MiB, and no set remembered at the start, count as unchanged; a plugin cache is judged as on the base; the look runs at most once a minute and never on a read. See the removed-path case fail first.
- [x] 5a.2 Implement the read and the comparison inside `src/mcp/stale-server.ts`. Do not edit `src/core/install/installed-version.ts`.
- [x] 5a.3 Document the refusal where the documentation describes the refusal for a version. The three surface checks stay unchanged.

The time parser and the version comparison are already in the text kernel: merged work did that, and the two remaining forwarders belong to a later change.

## 6. Acceptance

- [ ] 6.1 Run `bun run boundaries:update -- --base origin/main`, then the check, then a second update that changes nothing. Entries only leave.
- [ ] 6.2 Repeat the trial move of 0.4 in a detached worktree of the head: no `direction` finding, and equal load sets in the exact comparison.
- [ ] 6.3 Run every row of the acceptance table of `design.md` and make each named violation in a disposable copy; record the command, the result and the failing output.
- [ ] 6.4 Confirm that no file of the 22 changed its path and that no source file ended; `git diff --diff-filter=R --stat origin/main -- src` lists nothing else.

## 7. The gate

- [ ] 7.1 Each on its own: `bun run test`, `bunx tsc --noEmit -p .`, `bun run lint`, `bun run fmt:check`, `bun run check:paths`, `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check`, `bun run catalog:check`, `bun run pack:check`, `bun run boundaries:catalogue`, `bun test tests/contract --timeout 60000`, the three surface checks and `bun run scripts/store-golden.ts --check`.
- [ ] 7.2 Rebuild the OpenClaw bundle with the pinned Bun version in a clean copy with its own install; commit `openclaw/index.js` only when its bytes changed, and compare the bundle's reach of `node:child_process` with the base.
- [ ] 7.3 Run the Python plugin tests with this checkout's `scripts/` first on `PATH`.
- [ ] 7.4 `openspec validate preparatory-cuts --strict`. Remove `$T`.

## 8. Report

- [ ] 8.1 Report: the edges of 0.3 and the findings of 0.4 and 6.2; the measured sums of 2.4; every acceptance row with its violation; each open question of `design.md` with what the merged base decided.

### Record of the first pull request

- Boxes ticked: 1.1, 1.2, 4.1, 5a.1, 5a.2 and 5a.3. The pulse half of the page-steps test of 5.5 is written under 4.1; box 5.5 stays open because cases 2 and 3 still pin the edges of the base and the pulse model check and the byte-identity diff belong to that box.
- Changed paths: 2 new test files (`tests/core/architecture/relocation-seams.test.ts` with six cases, one existence check and six synthetic edge cases, and `tests/contract/page-steps.test.ts` with five tests), 2 source files (`src/mcp/stale-server.ts` and the one call in `src/mcp/server.ts`), 2 documentation files (`docs/mcp.md` and `docs/updating.md`) and the 6 files of this specification folder (the `kernel-doors` delta removed). No snapshot, golden file, released-store fixture or `src/core/install/installed-version.ts` changed, and no file moved.
- Measured seams of 1.1: the six cases pin 21 edges: 14 graph edges outside the view (board 5, pulse 6, the two migration tails to `src/core/brain/gates/legacy-archive.ts`, and the owner-only copy to `src/core/runtime/owner-acl.ts`), 3 graph edges in the view (`auto-render.ts` to `html-paths.ts` by static import at line 33, `auto-render.ts` to `html-state.ts` by type query, and `pulse-page.ts` to `watch-state.ts`) and the `require()` literal of `html-state.ts` at `auto-render.ts` line 174, and in case 6 the three imports of `device-config.ts` by `migrate.ts`, `outcome.ts` and `rollback.ts`. Case 6 also characterises the move: no file outside the unit imports `device-config.ts` and moving it to `src/core/runtime/` adds no direction proposal because `core/store-migration` already reaches `core/machine`. The six synthetic cases fail their cases for the require literal, a `createRequire()` loader, a pulse file that imports a board page file, an added importer of `device-config.ts` in the unit, the dynamic import and the type-only import. An added edge and a renamed file fail the test on a disposable copy.
- Checks: `bun test tests/core/architecture/relocation-seams.test.ts` exit 0, 13 pass, 0 fail; `bun test tests/contract/page-steps.test.ts` exit 0, 5 pass, 0 fail, 39 expect calls; `bun test tests/mcp/stale-server.test.ts` exit 0, 41 pass, 0 fail, 115 expect calls, the removed-path cases first failing before the code; `bun run scripts/cli-surface.ts --check`, `bun run scripts/mcp-surface.ts --check` and `bun run scripts/plugin-surface.ts --check` exit 0 unchanged; `bunx tsc --noEmit -p .` exit 0; `bun run lint` exit 0; `bun run fmt:check` exit 0; `bun run check:paths:strict` exit 0; `bun run catalog:check` exit 0; `bun run boundaries:check -- --base origin/main` exit 0; `bun test tests/mcp tests/contract tests/core/architecture` exit 0, 5893 pass, 2 skip, 0 fail; `openspec validate preparatory-cuts --strict` exit 0.
- Still open: the remaining boxes of the change, including the board and pulse cuts, the trial move, the model and the full gate.

## Workflow follow-up

- Do not commit, push or open a pull request from these tasks; that follows the independent review of the result.
- The pull request records the warm sum of the new protocol on its own CI run.
- The pull request describes the guard as a user-visible behaviour change in plain words: a session of a checkout install whose source files were removed or moved by a pull is told to restart at its next write. The pull request carries no version change.
- Slow new test files are folded into the timing files as `CLAUDE.md` describes, after the first CI run.
- The change is archived inside its pull request.
