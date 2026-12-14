# Tasks for the store door

## Phases and what each may change

Two pull requests on the branch line of `refactor/store-door`, as design Decision 9 divides them. Part 2 starts from the merged Part 1. Each row is a separate allowlist. No other paths change.

| Phase | Sections | Deliverables | Bookkeeping under `openspec/` |
| --- | --- | --- | --- |
| Part 1 | 0 through 6 | The Part 1 entries of design Decision 8 | `changes/store-door/tasks.md` ticks and `changes/store-door/review.md` |
| Part 2 | 7 through 10 | The Part 2 entries of design Decision 8 | `changes/store-door/tasks.md` ticks and `changes/store-door/review.md` |
| Archive, in Part 2 | 11 | None | Move `changes/store-door/` to `changes/archive/<date>-store-door/` and add `specs/store-door/spec.md` |
| After CI of each part | Final section without boxes | Only new run files under `.github/test-timings/<platform>/` | None |

## Rules

Follow the spec delta and the numbered design decisions. For each promise first run a discriminating failing test, then the passing case with the change. Apply the model-first rule of `docs/verification.md`. Decision 7 governs all probes, including negative tests. No reference refresh to hide a change. Preserve unrelated edits on the base. The release decision is in the proposal. Neither part contains or needs a relocation.

## Part 1. Model and read side

### 0. Establish the input

- [x] 0.1 Read `openspec/project.md`, the repository gate and timing guidance in `CLAUDE.md`, `docs/module-conventions.md`, both module catalogue files, `docs/verification.md`, `verification/README.md` and the change artifacts. Run `openspec validate store-door --strict`.
- [x] 0.2 Identify the integrated base as `<base>` for all comparisons. Confirm the prerequisite state in the design after `decouple-store-and-diagnostics`, `relocate-serving-and-migration` and `decouple-storage-and-diagnostics`. Check kernel doors, `core/store-migration/state-migrate.ts`, settlement in `core/state/machine-state.ts` and `core/state/state-moves.ts`, read-only peeks, owner protection, the storage-owned mandatory batch gate in `store/appender.ts`, absence of reverse feature dependencies, registered diagnostics and the live dispatch subset. Map the legacy paths to their current owners. Never recreate pre-separation imports.
- [x] 0.3 Run the Context measurement, `bun run boundaries:check -- --base <base>`, `bun run boundaries:report -- --json`, `bun run boundaries:cycles -- --json` and `bun test tests/contract --timeout 60000`. Retain results and both input edge lists outside the tree. Resolve extraction errors before using any count.
- [x] 0.4 Enumerate the Decision 8 files and assign each to its part by Decision 9, including the six affected store fault tests, the verified-prefix pin test, `format-doc-text.ts` and `tests/mcp/lane-private-partition-reach-census.tsv`. Record inherited dormant shims and separate OpenClaw source and bundle inventories. Account for every overlapping change and generated output. Classify all remaining feeds by Decision 4. Recompute measurements on a changed base.

### 1. Specify and exercise the model

- [x] 1.1 Write the contract page and the source packet of Decision 6. Tie promises 2, 5 and 6 to their public types, existing format clauses, paired cases and door tests as far as they use Part 1 names, and state the T3 exception of Decision 9 on the page. Verify the state description, line limit and promise count.
- [x] 1.2 Define the model boundary, assumptions, bounds, actions, invariants, controls, witnesses and check list. State the bounded clock-lock assumption with the lock as environment, exercise mistaken live shard takeover and prove the concurrent same-device property with its own pair, control and witness. Run `bun run verify:models --only store-append --json`. Require each expected word and a reachable witness at the same bound. Account for every counterexample. Record each invariant as `modelled`.
- [x] 1.3 Establish the per-trace invocation manifest, trace re-derivation, structured ITF comparison on Linux and Windows and the portable diff applier for disposable trees with intact relative dependencies. Demonstrate that a changed intermediate state fails the comparison while metadata and document line endings alone do not.

### 2. Preserve the in-place boundary

- [x] 2.1 Reject the R1 exception. Verify no relocation, new shim, shim removal or migration of old importers. Leave the command bridge and comparison utility in place. Specify the named HLC and torn-line adapters and the error re-exports of Decision 5 item 2 for every error class.
- [x] 2.2 Capture the defining sources, digests, escaped failure assertions, verdict corpus and prefix layout before extraction. Establish failing cases for a wrong digest, a mismatched constructor of any door error class and an outside import of a private engine file.

### 3. Establish the engine boundary and the read side

- [x] 3.1 Apply Decisions 1 and 4 to the integrated tree. Declare `core/store-engine` only. Verify the kernel scope, catalogue transition and finite ownership inventory in `docs/module-store-remainder.md`, including device retirement, collection hints and the host-side lock rows. Parse the six-column inventory against AST exports and execute all three removal predicates on copies with synthetic failing inputs. Create `src/core/store/format-doc-text.ts` and check the two-target M2 ceiling with no engine edge to `format-doc.ts`, `local-lock.ts`, `process-lock.ts` or legacy `safe-fs.ts`. Resolve inverse edges, including type-only and indirect edges. Verify every eligible undeclared dependency against its actual closure.
- [x] 3.2 Expose the Part 1 door subset of Decision 9 with its exact names and signatures. Run the surface tests and type check including the negative type cases. Verify direct internal edges, no forwarding of foreign names, no import of the door from within, and no outside private import, including from tests.
- [x] 3.3 Apply `ReadOnlyStoreContext` and `StoreResources` to location checks, inspection, the read-only open, listing, `readShard`, `scanShard` and close. Add the path reads with optional `trust` and `storesStateDir`, and the floor and verified-prefix resource operations. Cover invalid locations and the three unheld handle reads, and the diagnostic read of a root that cannot be opened. Run promises 2, 5 and 6 as far as they use Part 1 names, including the decoy and same-root machine cases.
- [x] 3.4 Turn the read-side legacy files into adapters: `reader.ts` over the path reads with the legacy trust, state base and an explicit floor raise before each record, `shard-list.ts`, `clock-floor.ts` and `verified-prefixes.ts` over the resource operations with one legacy default resource object, and the error re-exports of every door class. Verify pins, the retargeted source pin in `verified-prefixes.test.ts`, error identity over every door error export and unchanged results of `verified-prefixes-mid-read.test.ts`. Move to real files, `node:fs` spies or context callbacks those of the six Decision 8 fault tests whose spies the read side bypasses, never to private engine imports. Check that product protections, registration and the dispatch exceptions remain intact.

### 4. Reconcile shared records

- [x] 4.1 Apply Decision 8 to the combined tree. Check the site censuses and feature catalogue coverage. Regenerate affected derived files from their inputs. Check a second generation makes no difference.
- [x] 4.2 Use `openspec/changes/archive/2026-12-13-module-catalogue/measure.py` as `<aid>`. Run `python3 -I <aid> check docs/module-catalogue.json` and `python3 -I <aid> doc docs/module-catalogue.json docs/module-catalogue.md`. Both must pass.
- [x] 4.3 Run `bun run boundaries:update -- --base <base>` and `bun run boundaries:check -- --base <base>`. Compare both reports from 0.3 with the result. Require the new module record, zero engine D1 debt and no new R4 entries. Reject unrelated growth, stale entries and new cycle cuts. Check that a second update is empty.
- [x] 4.4 Examine proposed cuts separately from listed cuts. Reject cycles through engine files, new reverse dependencies and new access through dormant shims. Check the effective owners separately from raw forwarders. Run `bun test tests/scripts/boundaries tests/core/architecture --timeout 60000` including the import-cycle and dependency-direction assertions. Require specific failures for a new edge and stale exception.

### 5. Acceptance gate

- [x] 5.1 Run `bun test tests/core/store tests/cli/store-init-claim.test.ts tests/cli/store-device.test.ts tests/cli/store-shard.test.ts tests/contract tests/verification/store-append --timeout 60000`. Confirm the Decision 7 suites of the part actually ran, including start-up smoke, inventory and both passes for each kept release. Require each compatibility proof to run without skips or new exclusions.
- [x] 5.2 Run `bun run scripts/cli-surface.ts --check`, `bun run scripts/mcp-surface.ts --check`, `bun run scripts/plugin-surface.ts --check` and `bun run scripts/store-golden.ts --check`. Compare the snapshot and released fixture directories with the base, including untracked files. Require no difference.
- [ ] 5.3 Time `bun run verify:models` and `bun run verify:models --self-test` together. Require discovery of the store list, sample, all Decision 6 verdicts and self-test, with measured headroom including setup under the ten-minute CI verification timeout. Split slow Windows verification tests into case files with shared fixtures per `CLAUDE.md`. Keep every bound, witness and timeout intact.
- [ ] 5.4 Run the local gate of `openspec/project.md` in full, then `bun run catalog:check`, `bun run link-ratchet:check`, `bun run pack:check` and the base-aware boundary check again. Include all of the following checks.
  - Run the Hermes plugin suite with `python -m unittest discover -s tests/python -v` with this checkout's `scripts/` first on the command search path as in `CLAUDE.md`. Confirm `test_static_schemas_match_live_tools_list` ran and passed. A missing or skipped case fails. Verify the Windows live schema result too.
  - Run `bun run check:hermes-scan` with all new files included. Run `bun run scripts/test-mcp-modes.ts --mode shared` with the CI forwarder setup and a short isolated temporary root.
  - Rebuild `openclaw/index.js` with the CI pin. Run `bun test tests/openclaw/bundle-node.test.ts` and require the Node import, registration and contended status case to pass without skips, Bun globals or new child-process access. Check both OpenClaw inventories from 0.4 separately and enforce zero engine reach to `node:child_process`.
- [x] 5.5 Compare `git diff --name-status --no-renames <base>` and `git status --short --untracked-files=all` with the phase table and the part's file list from 0.4. Verify scope, names, casing and the absence of product version, snapshot or released fixture changes.

### 6. Evidence for Part 1

- [x] 6.1 Record the integrated input, the actual path count of the part, in-place extraction evidence, resolved shared paths, exception conditions including the T3 exception, baseline and cycle differences, public subset, state ownership and the checks for each Part 1 promise. Include model bounds, assumptions, versions, words and traces. Identify any deviations with reasons. Recheck `openspec validate store-door --strict`.

## Part 2. Write side, conformance and archive

### 7. Complete the door

- [ ] 7.1 Recompute `<base>` as the merged Part 1 and repeat 0.3. Expose the complete Decision 2 surface. Run the surface tests and the type check against the full surface, including the negative type cases for read-only appends and legacy descriptors.
- [ ] 7.2 Apply `StoreContext` to creation, the writable open, layout, clock reservation, blob publication, both appends, spill, `appendedBeforeFailure(error)` after close, own-append evidence, seen recording and `readStreamRecords`. Cover empty partitions, invalid generated ids and unreadable clocks. Run promises 1, 3 and 4 and the rest of 2, 5 and 6, the isolation matrix and the failure boundaries, including the `node:fs` spy, `onShardAppended` and legacy `afterShard` stops.
- [ ] 7.3 Add `storeWriteAdmission()` to `src/core/store/appender.ts` and the admission census to `tests/core/architecture/write-site-census.test.ts`. Check mandatory direct-write enforcement and that a synthetic second definition or a foreign admission fails the census.
- [ ] 7.4 Bind `withLock`, `processLockHeld` and `awaitProcessLock` to the existing host-side locking. Run the lock interplay case in both directions under one stale rule. Confirm that every live resource has a closing owner.
- [ ] 7.5 Turn the write-side legacy files into adapters and connect `src/cli/store.ts` and `src/core/view/writer.ts`. Remove `noteOwnAppend` with its last caller. Verify compatibility signatures including both view-writer handle shapes and `options.now`. Exercise the remaining Decision 8 fault tests through real files, `node:fs` spies or context callbacks, never private engine imports. Run the two-way integration proof and the in-process product paths.

### 8. Conformance

- [ ] 8.1 Write `mapping.md`, the replay, the property generators with thresholds and the seeded faults of Decision 6 under `faults/`. Show each clean run passes, each isolated patch fails its own assertion, a bad intermediate observation fails at its step and a generator missing its required situation fails its threshold. Confirm the original source tree is unchanged by these tests.
- [ ] 8.2 Raise the invariants to `conformant` and `gated`, remove the T3 exception from the contract page and run `bun test tests/contract/store-door tests/verification/store-append --timeout 60000`.

### 9. Reconcile and accept Part 2

- [ ] 9.1 Run every box of sections 4 and 5 again on the Part 2 tree against its base, including the released upgrades, the census recounts, the boundary update and both surface checks.

### 10. Evidence for Part 2

- [ ] 10.1 Record the actual path count of the part, the complete public surface, state ownership and the checks for each promise. Include counter coverage, caught faults, each release and both pass results. Identify any deviations with reasons.
- [ ] 10.2 Recheck `openspec validate store-door --strict`. Account for every implementation box of both parts before archiving.

### 11. Archive in the same pull request

- [ ] 11.1 With implementation complete, mark the archive boxes for the archived copy and run `openspec archive store-door --yes`. Require exactly the bookkeeping paths of the archive row.
- [ ] 11.2 Run `openspec validate store-door --type spec --strict` and compare the resulting requirements with the delta. If the archive or validation fails, correct the discrepancy and leave no false completion mark.

## After CI of each part

Read the completed Windows and Linux shard summaries independently. Verify the Linux model job ran the store checks and self-test. Missing or failed coverage leaves acceptance incomplete.

- Judge each platform on its own measurements. When a new test file of the part takes more than 5000 milliseconds on a platform (exactly 5000 does not count), run `.github/scripts/<platform>-timings.sh <run-id>` once for that platform on that part's run and commit only the new file `.github/test-timings/<platform>/<run-id>.json`. Otherwise add nothing for that platform.
- Never edit `.github/windows-test-timings.json`, `.github/linux-test-timings.json` or an existing run file, and make no other change in this phase.
