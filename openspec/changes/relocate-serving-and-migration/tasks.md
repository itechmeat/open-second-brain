# Tasks for mechanical relocation

Start from `main` with `decouple-store-and-diagnostics` merged. Use `PLAN=openspec/changes/relocate-serving-and-migration/moves.json` at the repository root. The plan holds 16 moves: the two into the declared `core/text` are withheld (design, Decision 1, implementation note), so the counts of 18 below read as 16 for this pull request. Save the original, step-one and step-two evidence separately outside the checkout. Resume from the last verified state. Never relocate tests or remove a shim here, and edit product logic only in the profile cut of design Decision 5.

## Scope and commands

Only the 18 plan files, destinations, exact shims, importer specifiers, R5 references, affected declaration and catalogue paths, generated records, the seven source files of the profile cut, its one new test `tests/cli/tool-profile-parity.test.ts`, the one case it adds to `tests/cli/serving-load-trace.test.ts` and this change's archive may differ. Keep historical evidence, exclusions, test assertions, lockfile, dependencies, release metadata and launch logic intact. No new tests or contracts inside the move and rewrite diffs. Use existing tests and isolated comparisons.

Use the merged base for this pull request. For Unix tests use the isolated environment in `design.md` from the repository root. On Windows use equivalent fresh home, application data and XDG directories with `CI=true` and Open Second Brain variables unset. Record the affected paths before edits and reconcile them against the combined diff. Use temporary trees for adverse cases. Run compatibility tests green on the old paths first. Keep existing tests and assertions when adapting call sites. Keep snapshots, golden data, release files, dependencies, verification commands and exclusions unchanged.

Use `scripts/boundaries/graph.ts`, `bun run boundaries:report -- --json` and `bun run boundaries:cycles`. Host classification comes from `docs/module-catalogue.json`. Compare `boundaries/baseline/`, `boundaries/recorded.txt` and `boundaries/cycle-cuts.jsonl` with the base. Use `bun run boundaries:update -- --base origin/main` then `bun run boundaries:check -- --base origin/main`. A second update must be clean. Preserve independent changes and never hand-edit tolerances.

Set `O2B_CATALOGUE_AID=openspec/changes/archive/2026-12-13-module-catalogue/measure.py`. Use `python3 -I "$O2B_CATALOGUE_AID" check docs/module-catalogue.json` and `python3 -I "$O2B_CATALOGUE_AID" doc docs/module-catalogue.json docs/module-catalogue.md`. Recompute measured `allow` and residual `intended` together. A forbidden direction never becomes an allowed dependency.

Use `bun test tests/helpers/in-process-cli.test.ts tests/helpers/in-process-mcp.test.ts` for the harness and `bun test tests/contract --timeout 60000` for surfaces, startup, stored golden data and released stores. Include the inventory and every supported upgrade, currently 2.0.1, 2.2.0, 2.6.1 and 2.6.4.

## 0. Establish the base and cut the profile pair

- [x] 0.1 Verify the merged prerequisite `decouple-store-and-diagnostics` (archived or still under `openspec/changes/`), its entry assertions, prepared transport operations and read-only layout. Preserve original and projected owner maps, file bytes, surfaces, package files, baseline, cycle cuts and both graph lists. Verify that all four migration directory names come from storage layout and `machine-state.ts` no longer imports migration. Record the R1 and R3 exceptions from the design in this pull request, including their expiry on merge.
- [x] 0.2 Run `bun scripts/relocate.ts check --plan "$PLAN" --json` and `bun scripts/relocate.ts move --plan "$PLAN" --dry-run --json`. Add `--other` for any concurrent plan. Require 18 fresh moves on a new base, no refusal or overlap and no write. On resume account for every already applied endpoint. Compare distinct destinations, edited paths and importers with the estimate: on `main` with the prerequisite merged the check gives 18 destinations, 50 edited paths, 75 importer files (99 importer records) and 133 distinct paths. Resolve each unreadable mock note by inspection, including the two `mock.module` sites at lines 47 and 49 of `tests/core/pulse/board-write-store.test.ts`. At the checkpoint `switchAfter` receives only pulse outcomes and snapshot paths, both outside the plan.
- [x] 0.3 Check exact casing and projected imports for all plan files against Decision 1. Reject entry, door, resource, path-sensitive or destination conflicts and any projected core import of MCP. Confirm `core/store-migration/migrate.ts` is preserved. Run `bun test tests/core/architecture/serving-move-set.test.ts` and confirm its 13 files are exactly the serving moves of the plan, with `src/mcp/profiles.ts` outside. Run the comparison suites in section 4 before moving.
- [x] 0.4 Record on the base the probe outputs, exit codes and refusal texts of design Decision 5 item 4 and the load traces of item 5, whose refusal traces hold `src/mcp/profiles.ts`. Make the edits of the profile cut, its new test and the added load-trace case. Do not commit yet.
- [x] 0.5 Run `bun run boundaries:update -- --base origin/main`, then check Decision 5 items 1 to 3: 16 direction faults, the graph program silent, exactly the one Y2 record removed and the boundary check clean. Repeat the plan check of 0.2: the same 18 fresh moves, no refusal, and any edited or importer path it adds is a file of the cut.
- [x] 0.6 Check Decision 5 items 4 and 5 and run sections 3 and 4 on the tree after the cut, including the package manifest entry of the new resolver file and Hypothesis 21. Then commit the cut, its tests and the records it changed (baseline, package manifest, both catalogue forms, the rebuilt bundle) as the one commit before any `move`; the staged boundary check of the pre-commit hook refuses the commit while the removed record is still in the baseline. The move and rewrite comparisons start from this commit.

## 1. Move and leave shims

- [x] 1.1 Run `bun scripts/relocate.ts move --plan "$PLAN" --json`. Check normalized bytes, export identity, resources, intra-plan references, exact R2 shims and direct targets. Compare every outside importer with the original. Test old and new module identity in isolation.
- [x] 1.2 Audit the R5 inventory in Decision 3, including computed mocks, hooks, launch comments, feature references, source censuses, smoke inventory and package paths. Point `native/forward/o2b-forward.c` lines 19, 266 and 411 to `src/core/serving/shared-socket.ts` and correct `scripts/_shared-forward.sh` line 19 from the automatic `src/core/serving/shared/protocol.ts` rewrite to `src/core/serving/shared-socket.ts`. Point native line 77 and shell line 25 to `src/core/runtime/session-only-env.ts`. Verify R5 leaves `tests/core/architecture/dependency-direction.test.ts` unchanged, including all 20 frozen pairs and synthetic targets. Run the reported follow-up commands as specified in section 3.
- [x] 1.3 Verify R4 captures only the existing incoming shim edges. Check the complete first-step diff and all gates in sections 3 and 4 before rewriting. Repeat the move preview and confirm no further relocation edits.

## 2. Rewrite importers

- [x] 2.1 Preview `bun scripts/relocate.ts rewrite --plan "$PLAN" --dry-run --json` against the actual first step. Compare the importer inventory with preflight, including every type and dynamic occurrence. Run `bun scripts/relocate.ts rewrite --plan "$PLAN" --json` separately.
- [x] 2.2 Inspect every rewrite fallback. Check both graph lists and literal references. Require zero incoming imports of moved shims. Verify the 13 remaining PR 2 pairs now resolve into serving, the profiles pair stays absent and the three conditional pairs are unchanged unless already retired. `directionFaults` is 3. Check type and value imports from the same file separately. A second rewrite preview must be clean.
- [x] 2.3 Keep all 18 forwarding paths for a separate R3 step 3 pull request. Verify the life and removal condition of each in the summary. Repeat sections 3 and 4 on the combined result. Record the storage prerequisite from Decision 2 as satisfied only with graph and behaviour evidence.

## 3. Regenerate and reconcile after each step

- [x] 3.1 Run the reported follow-ups at the relevant step. Include `bun run catalog:build`, `bun run fmt`, `bun run scripts/pack-manifest.ts --write` and `bunx bun@1.4.4 run build:openclaw` as indicated by the tool and the merged CI pin. Keep formatting confined to mechanical edits. Rebuild the bundle twice, compare and check manifest ceilings with `bun run pack:check`.
- [x] 3.2 Run the boundary and catalogue commands above. Check R4, existing declarations, the revised Hypothesis 3, unit membership and both ownership maps. Record in Hypothesis 21, in both catalogue forms, that the profile choice lies in `core/serving` and the registration-derived windows stay in `mcp`. Verify retirement of the ACL C2 and C3 breaches in host code without adding allowances. Inspect exact successors for C2, C3, Y2 and cycle cuts. After rewrite shrink obsolete shim and direction records. Compare with both the prior step and the merged base.
- [x] 3.3 Run `bun test tests/scripts/relocation-*.test.ts tests/scripts/boundaries-*.test.ts tests/core/architecture/dependency-direction.test.ts tests/core/architecture/import-cycles.test.ts`. Check a fresh shim importer and shim chain are rejected by existing negative cases.

## 4. Comparison suites

- [x] 4.1 Run `bun test tests/core/state tests/core/store-migration tests/core/architecture/state-surface-census.test.ts tests/core/architecture/write-site-census.test.ts --timeout 60000`. Compare the full Decision 2 matrix in independent temporary roots, including direct calls, read-only trees, competing writers, injected interruption and Windows protection.
- [x] 4.2 Run `TMPDIR="$short" bun test tests/cli/entry-lazy.test.ts tests/cli/mcp-scope-arg.test.ts tests/cli/serving-load-trace.test.ts tests/cli/tool-profile-parity.test.ts tests/mcp/profiles.test.ts tests/mcp/dream-executor-profile.test.ts tests/core/install/tool-ceiling.test.ts tests/mcp/http*.test.ts tests/mcp/stdio*.test.ts tests/mcp/shared tests/cli/shared-doctor.test.ts tests/cli/shared-update.test.ts`. Use the short root in design.md. Compare default probe, profile probes and refusals, stdio handshake and EOF, HTTP, authentication, lock, takeover, handover, watch and drain before and after each step.
- [x] 4.3 Run the harness and contract suites above, affected version, health, history, policy, status, launcher, reach, context and OpenClaw tests. Preserve startup inventory and compare all original assertions, snapshots and golden data.

## 5. Settlement and ownership

- [x] 5.1 Compare the read-only inventory and the settling facade across both steps. Check each original storage importer against its effective target. Show that settlement stays in storage and neither layout nor settlement reaches migration orchestration through imports or re-exports. Report dormant shim edges separately. Preserve the uncut storage and doctor rows for the final change.
- [x] 5.2 Verify `state-migrate.ts` in migration and `machine-state.ts` and `state-moves.ts` in storage. Trace the unchanged `restrictToOwner` call to `core/runtime/owner-acl.ts` through the shim and then directly. Check OpenClaw against the mapped PR 1 limits. Compare the installed path, ordinary path lookup and read-only peek on the same fixture. Record the precise evidence for the next change.

## 6. Combined gate

- [ ] 6.4 Run `TMPDIR="$short" bun run test` inside the isolated environment in `design.md`.
- [x] 6.5 Run `bunx tsc --noEmit -p .`.
- [x] 6.6 Run `bun run lint`.
- [x] 6.7 Run `bun run fmt:check`.
- [x] 6.8 Run `bun run check:paths`.
- [x] 6.9 Run `bun run sync-plugin-mirrors:check`.
- [x] 6.10 Run `bun run scripts/sync-version.ts --check`.
- [x] 6.11 Run `bun run catalog:check`, `bun run link-ratchet:check`, any additional required checks installed by the merged verification toolchain.
- [ ] 6.12 Run `PATH="$PWD/scripts:$PATH" python -m unittest discover -s tests/python -v` in the CI environments on Linux and Windows. From `tests/python` with the same scripts directory on PATH, run `python -m unittest test_static_schemas -v`. Confirm `test_static_schemas_match_live_tools_list` ran against the live server on each platform. A missing or skipped case fails the gate.
- [x] 6.13 Run `bun run scripts/test-mcp-modes.ts --mode shared` with the CI forwarder setup. Verify shared server start, forwarding, lock ownership and handover.
- [x] 6.14 Run `bun run check:hermes-scan`.
- [x] 6.15 Run `bun test tests/scripts/registry-install.test.ts --timeout 30000` against the reconciled package.
- [x] 6.16 Run `openspec validate relocate-serving-and-migration --strict`. Check both diffs, actual distinct file count, untouched expectations, idempotence, shared file reconciliation, settlement evidence and remaining shims against the plan. Record all results before archive.

## Workflow follow-up

- Confirm all listed sections are complete and the implementation passed the gate. Run `openspec archive relocate-serving-and-migration --yes`.
- Verify the archive contains this change and `openspec/specs/dependency-direction/spec.md` contains the accumulated requirements. Run `openspec validate dependency-direction --type spec --strict`. Limit archive edits to the dated move of this change and the accumulated specification. On resume verify an existing archive instead of archiving a second time.
- After CI, inspect the Windows and Linux shard measurements of every new test file, each platform on its own. For each platform where one takes more than 5000 milliseconds (exactly 5000 does not count), run `.github/scripts/windows-timings.sh <run-id>` or `.github/scripts/linux-timings.sh <run-id>` once for that run and commit the new `.github/test-timings/<platform>/<run-id>.json` it writes. Otherwise add no timing data.
- Never edit the starting maps `.github/windows-test-timings.json` and `.github/linux-test-timings.json` or an existing run file. Verify the new run file names existing test paths with forward slashes and exact case.
- Resolve failed tests, missing measurements and incomplete shards before adding timing data. No other file is in scope for this phase.
