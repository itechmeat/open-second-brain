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
- [ ] 0.2 Identify the integrated base as `<base>` for all comparisons. Confirm the prerequisite state in design Context, including the kernel declarations, absence of reverse feature dependencies, registered diagnostics and exact remaining dispatch edges. Map the legacy paths to their current owners. Never recreate pre-separation imports.
- [ ] 0.3 Run the Context measurement, `bun run boundaries:check -- --base <base>`, `bun run boundaries:report -- --json`, `bun run boundaries:cycles -- --json` and `bun test tests/contract --timeout 60000`. Retain results and both input edge lists outside the tree. Resolve extraction errors before using any count.
- [ ] 0.4 Preview the Decision 5 plan and enumerate Decision 8 shared files. Account for every overlapping change and generated output. Classify all remaining feeds by Decision 4. Recompute measurements on a changed base.

## 1. Specify and exercise the proof

- [ ] 1.1 Write the contract page and the source packet of Decision 6. Tie each promise to its public types, existing format clauses, paired cases and a door test. Verify the state description, line limit and promise count.
- [ ] 1.2 Define the model boundary, assumptions, bounds, actions, invariants, controls, witnesses and check list. Run `bun run verify:models --only store-append --json`. Require each expected word and a reachable witness at the same bound. Account for every counterexample.
- [ ] 1.3 Establish the trace mapping, kept traces, re-derivation, property generators, thresholds and fault cases. Demonstrate that a bad intermediate observation and a generator missing its required situation fail independently.
- [ ] 1.4 Add the Decision 7 surface, dependency and ownership checks with synthetic failing inputs. Add behavioural tests for the six promises, the isolation matrix, old and new callers and the in-process product paths. Run `bun test tests/contract/store-door tests/verification/store-append --timeout 60000`. Distinguish an absent door from a behavioural failure as each operation becomes available.

## 2. Verify the mechanical result

- [ ] 2.1 Record the R1 exception and expiry from Decision 5. Run only the outstanding first-step moves with the tool and compare their result with the preview and the input. Verify the R2 and R5 cases, including the pin failure assertion, notes, computed mocks and idempotence.
- [ ] 2.2 Run the reported regeneration commands on the scoped changes. Check every existing declaration and its catalogue row remains valid. Compare importer pairs at this point, before the context refactoring. Compare the result with synthetic bad shim and destination samples. Keep the mechanical comparison in temporary storage.

## 3. Establish the engine boundary

- [ ] 3.1 Apply Decisions 1 and 4 to the integrated tree. Complete the declaration, catalogue transition and finite ownership inventory. Resolve inverse edges, including type-only and indirect edges. Verify every eligible undeclared dependency against its actual closure.
- [ ] 3.2 Expose the Decision 2 names and signatures. Run the surface tests and type check including the negative type cases. Verify direct internal edges, no forwarding of foreign names, no import of the door from within, and no outside private import beyond the plan's forwarders.
- [ ] 3.3 Apply Decision 3 to identity, creation, inspection, opening, layout, locking and close. Run promises 1, 2 and 6, including the decoy and same-root machine cases.
- [ ] 3.4 Bind clock, admission, placement, append, spill, read, verification and preparation to the supplied inputs. Run promises 3 through 5, repeat the lifetime cases and check refusal, partial failure and recovery. Confirm that every live resource has a closing owner.
- [ ] 3.5 Connect the established calls to the same protocol. Verify error identity, the previous compatibility signatures and the existing fault observations. Run the two-way integration proof. Check that product protections, registration and the dispatch exceptions remain intact.
- [ ] 3.6 Run the conformance and property tests from 1.4 with the finished door. Show each clean run passes and each isolated patch fails its own assertion. Confirm the original source tree is unchanged by these tests.

## 4. Reconcile shared records

- [ ] 4.1 Apply Decision 8 to the combined tree. Check the site censuses and feature catalogue coverage. Regenerate affected derived files from their inputs. Check a second generation makes no difference.
- [ ] 4.2 Use `openspec/changes/archive/2026-12-13-module-catalogue/measure.py` as `<aid>`. Run `python3 -I <aid> check docs/module-catalogue.json` and `python3 -I <aid> doc docs/module-catalogue.json docs/module-catalogue.md`. Both must pass.
- [ ] 4.3 Run `bun run boundaries:update -- --base <base>` and `bun run boundaries:check -- --base <base>`. Compare both reports from 0.3 with the result. Require the new module and applicable shim recording lines, no D1 debt for the engine and only surviving pre-existing pairs for the new R4 entries. Reject unrelated growth, stale entries and new cycle cuts. Preserve only legitimate successors and reductions. Check that a second update is empty.
- [ ] 4.4 Examine proposed cuts separately from listed cuts. Account for the host bridge's forwarding edge if reported. Reject new cycles through actual engine files and new reverse dependencies apart from validated R2 forwarding. Distinguish cycles reported for an entire planned feed from cycles through declared files. Run the existing synthetic gate and relocation refusal cases with `bun test tests/scripts/boundaries tests/scripts/relocation --timeout 60000`. Require specific failures for a new edge, malformed shim, stale exception and overlap.

## 5. Acceptance gate

- [ ] 5.1 Run `bun test tests/core/store tests/cli/store-init-claim.test.ts tests/cli/store-device.test.ts tests/cli/store-shard.test.ts tests/contract tests/verification/store-append --timeout 60000`. Confirm the Decision 7 suites actually ran, including start-up smoke, inventory and both passes for each kept release. Require each compatibility proof to run without skips or new exclusions.
- [ ] 5.2 Run `bun run scripts/cli-surface.ts --check`, `bun run scripts/mcp-surface.ts --check`, `bun run scripts/plugin-surface.ts --check` and `bun run scripts/store-golden.ts --check`. Compare the snapshot and released fixture directories with the base, including untracked files. Require no difference.
- [ ] 5.3 Run `bun run verify:models --json` and `bun run verify:models --self-test`. Verify discovery of the new list, verdicts and Decision 6 evidence. The sample alone cannot satisfy this task.
- [ ] 5.4 Run the local gate of `openspec/project.md` in full, then `bun run catalog:check`, `bun run link-ratchet:check`, `bun run pack:check` and the base-aware boundary check again. Check the bundle with the CI-pinned build. Existing tests and checks must pass without relaxing their expectations.
- [ ] 5.5 Compare `git diff --name-status --no-renames <base>` and `git status --short --untracked-files=all` with the phase table. Verify scope, names, casing and the absence of product version, snapshot or released fixture changes.

## 6. Evidence

- [ ] 6.1 Record the integrated input, actual path counts, mechanical comparison, resolved shared paths, exception conditions, baseline and cycle differences, public surface, state ownership and the checks for each promise. Include model bounds, assumptions, versions, words, traces, counter coverage and caught faults. Include each release and both pass results. Identify any deviations with reasons.
- [ ] 6.2 Recheck `openspec validate store-door --strict`. Account for every implementation box before archiving.

## 7. Archive in the same pull request

- [ ] 7.1 With implementation complete, mark the archive boxes for the archived copy and run `openspec archive store-door --yes`. Require exactly the bookkeeping paths of the archive row.
- [ ] 7.2 Run `openspec validate store-door --type spec --strict` and compare the resulting requirements with the delta. If the archive or validation fails, correct the discrepancy and leave no false completion mark.

## After CI in the same pull request

Read the completed Windows and Linux shard summaries independently. Verify the Linux model job ran the store checks and self-test. Missing or failed coverage leaves acceptance incomplete.

- If a new Windows test file exceeds 5000 milliseconds, fold that run into `.github/windows-test-timings.json` with `.github/scripts/windows-timings.sh <run-id>`. Otherwise leave it unchanged.
- Only if Linux shard durations drift apart, fold the run into `.github/linux-test-timings.json` with `.github/scripts/linux-timings.sh <run-id>`. Otherwise leave it unchanged.
- If a parallel change updated either affected file, rerun its script on the latest combined base. Preserve the other entries. No hand edits and no other files in this phase.
