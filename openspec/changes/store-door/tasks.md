# Tasks for the store door

## Phases and what each may change

One pull request on `refactor/store-door`. Each column is a separate allowlist. No other paths change.

| Phase | Sections | Deliverables | Bookkeeping under `openspec/` |
| --- | --- | --- | --- |
| Implementation | 0 through 6 | Design Decision 8 only | `changes/store-door/tasks.md` ticks and `changes/store-door/review.md` |
| Archive | 7 | None | Move `changes/store-door/` to `changes/archive/<date>-store-door/` and add `specs/store-door/spec.md` |
| After CI | Final section without boxes | Only the qualifying timing files named there | None |

## Rules

Follow the spec delta and the numbered design decisions. For each promise first run a discriminating failing test, then the passing case with the change. Apply the model-first rule of `docs/verification.md`. Decision 7 governs all probes, including negative tests. No reference refresh to hide a change. Preserve unrelated edits on the base. The release decision is in the proposal.

## 0. Establish the input

- [ ] 0.1 Read `openspec/project.md`, the repository gate and timing guidance in `CLAUDE.md`, `docs/module-conventions.md`, both module catalogue files, `docs/verification.md`, `verification/README.md` and the change artifacts. Run `openspec validate store-door --strict`.
- [ ] 0.2 Identify the integrated base as `<base>` for all comparisons. Confirm the prerequisite state in the design after `decouple-store-and-diagnostics`, `relocate-serving-and-migration` and `decouple-storage-and-diagnostics`. Check kernel doors, `core/store-migration/state-migrate.ts`, settlement in `core/state/machine-state.ts` and `core/state/state-moves.ts`, read-only peeks, owner protection, mandatory storage checks, absence of reverse feature dependencies, registered diagnostics and the live dispatch subset. Map the legacy paths to their current owners. Never recreate pre-separation imports.
- [ ] 0.3 Run the Context measurement, `bun run boundaries:check -- --base <base>`, `bun run boundaries:report -- --json`, `bun run boundaries:cycles -- --json` and `bun test tests/contract --timeout 60000`. Retain results and both input edge lists outside the tree. Resolve extraction errors before using any count.
- [ ] 0.4 Enumerate only Decision 8 files, including the six affected store fault tests and `tests/mcp/lane-private-partition-reach-census.tsv`. Record inherited dormant shims and separate OpenClaw source and bundle inventories. Account for every overlapping change and generated output. Classify all remaining feeds by Decision 4. Recompute measurements on a changed base.

## 1. Specify and exercise the proof

- [ ] 1.1 Write the contract page and the source packet of Decision 6. Tie each promise to its public types, existing format clauses, paired cases and a door test. Verify the state description, line limit and promise count.
- [ ] 1.2 Define the model boundary, assumptions, bounds, actions, invariants, controls, witnesses and check list. State the bounded clock-lock assumption, exercise mistaken live shard takeover and prove the concurrent same-device property with its own pair, control, witness, counter and fault. Run `bun run verify:models --only store-append --json`. Require each expected word and a reachable witness at the same bound. Account for every counterexample.
- [ ] 1.3 Establish the trace mapping, per-trace invocation manifest, structured ITF comparison on Linux and Windows, replay, property generators, thresholds and fault cases. Apply patches portably to disposable trees with intact relative dependencies. Demonstrate that a bad intermediate observation and a generator missing its required situation fail independently.
- [ ] 1.4 Add the Decision 7 surface, dependency and ownership checks with synthetic failing inputs. Run TypeScript compiler diagnostics on positive and mutated fixtures, parse the six-column inventory against AST exports and execute all three removal predicates. Cover invalid locations, empty partitions, invalid generated ids, unreadable clocks and all three unheld read operations. Add behavioural tests for the six promises, the isolation matrix, old and new callers and the in-process product paths. Run `bun test tests/contract/store-door tests/verification/store-append --timeout 60000`. Distinguish an absent door from a behavioural failure as each operation becomes available.

## 2. Preserve the in-place boundary

- [ ] 2.1 Reject the R1 exception. Verify no relocation, new shim, shim removal or migration of old importers. Leave the command bridge and comparison utility in place. Specify the named HLC and torn-line adapters and constructor identity tests of Decision 5.
- [ ] 2.2 Capture the defining sources, digests, escaped failure assertions, verdict corpus and prefix layout before extraction. Establish failing cases for a wrong digest, mismatched constructor and an outside import of a private engine file.

## 3. Establish the engine boundary

- [ ] 3.1 Apply Decisions 1 and 4 to the integrated tree. Declare `core/store-engine` only. Verify the kernel scope, catalogue transition and finite ownership inventory including device retirement and collection hints. Remove any engine dependency on legacy `safe-fs.ts` and check the two-target M2 ceiling. Resolve inverse edges, including type-only and indirect edges. Verify every eligible undeclared dependency against its actual closure.
- [ ] 3.2 Expose the Decision 2 names and signatures. Run the surface tests and type check including the negative type cases. Verify direct internal edges, no forwarding of foreign names, no import of the door from within, and no outside private import, including from tests.
- [ ] 3.3 Apply the exact `StoreContext`, `ReadOnlyStoreContext` and `StoreResources` contracts to identity, creation, inspection, both opens, layout, locking and close. Exercise device-free listing and reading, `recordSeen`, prefix modes, clock sharing, sibling isolation and refusal of both read-only appends. Run promises 1, 2 and 6, including the decoy and same-root machine cases.
- [ ] 3.4 Bind clock, admission, placement, append, spill, read, verification and preparation to the supplied inputs. Run promises 3 through 5, repeat the lifetime cases and check mandatory direct-write enforcement, refusal, `appendedBeforeFailure(error)` after close and recovery. Confirm that every live resource has a closing owner.
- [ ] 3.5 Connect the established calls to the same protocol. Verify pins, error identity and compatibility signatures including both view-writer handle shapes and `options.now`. Exercise the six Decision 8 fault tests through real files, `node:fs` spies or context callbacks, never private engine imports. Run the two-way integration proof. Check that product protections, registration and the dispatch exceptions remain intact.
- [ ] 3.6 Run the conformance and property tests from 1.3 and 1.4 with the finished door. Show each clean run passes and each isolated patch fails its own assertion. Confirm the original source tree is unchanged by these tests.

## 4. Reconcile shared records

- [ ] 4.1 Apply Decision 8 to the combined tree. Check the site censuses and feature catalogue coverage. Regenerate affected derived files from their inputs. Check a second generation makes no difference.
- [ ] 4.2 Use `openspec/changes/archive/2026-12-13-module-catalogue/measure.py` as `<aid>`. Run `python3 -I <aid> check docs/module-catalogue.json` and `python3 -I <aid> doc docs/module-catalogue.json docs/module-catalogue.md`. Both must pass.
- [ ] 4.3 Run `bun run boundaries:update -- --base <base>` and `bun run boundaries:check -- --base <base>`. Compare both reports from 0.3 with the result. Require the new module record, zero engine D1 debt and no new R4 entries. Reject unrelated growth, stale entries and new cycle cuts. Check that a second update is empty.
- [ ] 4.4 Examine proposed cuts separately from listed cuts. Reject cycles through engine files, new reverse dependencies and new access through dormant shims. Check the effective owners separately from raw forwarders. Run `bun test tests/scripts/boundaries tests/core/architecture --timeout 60000` including the import-cycle and dependency-direction assertions. Require specific failures for a new edge and stale exception.

## 5. Acceptance gate

- [ ] 5.1 Run `bun test tests/core/store tests/cli/store-init-claim.test.ts tests/cli/store-device.test.ts tests/cli/store-shard.test.ts tests/contract tests/verification/store-append --timeout 60000`. Confirm the Decision 7 suites actually ran, including start-up smoke, inventory and both passes for each kept release. Require each compatibility proof to run without skips or new exclusions.
- [ ] 5.2 Run `bun run scripts/cli-surface.ts --check`, `bun run scripts/mcp-surface.ts --check`, `bun run scripts/plugin-surface.ts --check` and `bun run scripts/store-golden.ts --check`. Compare the snapshot and released fixture directories with the base, including untracked files. Require no difference.
- [ ] 5.3 Time `bun run verify:models` and `bun run verify:models --self-test` together. Require discovery of the store list, sample, all Decision 6 verdicts and self-test, with measured headroom including setup under the ten-minute CI verification timeout. Split slow Windows verification tests into case files with shared fixtures per `CLAUDE.md`. Keep every bound, witness and timeout intact.
- [ ] 5.4 Run the local gate of `openspec/project.md` in full, then `bun run catalog:check`, `bun run link-ratchet:check`, `bun run pack:check` and the base-aware boundary check again. Include all of the following checks.
  - Run the Hermes plugin suite with `python -m unittest discover -s tests/python -v` with this checkout's `scripts/` first on the command search path as in `CLAUDE.md`. Confirm `test_static_schemas_match_live_tools_list` ran and passed. A missing or skipped case fails. Verify the Windows live schema result too.
  - Run `bun run check:hermes-scan` with all new files included. Run `bun run scripts/test-mcp-modes.ts --mode shared` with the CI forwarder setup and a short isolated temporary root.
  - Rebuild `openclaw/index.js` with the CI pin. Run `bun test tests/openclaw/bundle-node.test.ts` and require the Node import, registration and contended status case to pass without skips, Bun globals or new child-process access. Check both OpenClaw inventories from 0.4 separately and enforce zero engine reach to `node:child_process`.
- [ ] 5.5 Compare `git diff --name-status --no-renames <base>` and `git status --short --untracked-files=all` with the phase table. Verify scope, names, casing and the absence of product version, snapshot or released fixture changes.

## 6. Evidence

- [ ] 6.1 Record the integrated input, actual path counts, in-place extraction evidence, resolved shared paths, exception conditions, baseline and cycle differences, public surface, state ownership and the checks for each promise. Include model bounds, assumptions, versions, words, traces, counter coverage and caught faults. Include each release and both pass results. Identify any deviations with reasons.
- [ ] 6.2 Recheck `openspec validate store-door --strict`. Account for every implementation box before archiving.

## 7. Archive in the same pull request

- [ ] 7.1 With implementation complete, mark the archive boxes for the archived copy and run `openspec archive store-door --yes`. Require exactly the bookkeeping paths of the archive row.
- [ ] 7.2 Run `openspec validate store-door --type spec --strict` and compare the resulting requirements with the delta. If the archive or validation fails, correct the discrepancy and leave no false completion mark.

## After CI in the same pull request

Read the completed Windows and Linux shard summaries independently. Verify the Linux model job ran the store checks and self-test. Missing or failed coverage leaves acceptance incomplete.

- If a new Windows test file exceeds 5000 milliseconds, fold that run into `.github/windows-test-timings.json` with `.github/scripts/windows-timings.sh <run-id>`. Otherwise leave it unchanged.
- Only if Linux shard durations drift apart, fold the run into `.github/linux-test-timings.json` with `.github/scripts/linux-timings.sh <run-id>`. Otherwise leave it unchanged.
- If a parallel change updated either affected file, rerun its script on the latest combined base. Preserve the other entries. No hand edits and no other files in this phase.
