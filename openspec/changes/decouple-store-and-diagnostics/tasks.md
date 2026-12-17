# Tasks for the first entry and diagnostic cuts

Resume the existing branch `refactor/decouple-store-and-diagnostics`. Preserve completed evidence. The gaps in numbering reflect work assigned to other changes. No relocation or completed migration is required.

## Scope

Allow the measured entry and feature files, same-owner extractions, transport callers, diagnostic facts and predicates, read-only state layout, the four directory constants and their consumers in storage and migration, and their tests. Include the existing catalogue, baseline, cycle, manifest and bundle changes, `docs/mcp.md`, `scripts/feature-catalog.ts`, `scripts/mcp-surface.ts` and `scripts/measure-token-surface.ts` for changed references. When feature references change, include the affected `docs/catalog/` area files and regenerate `docs/catalog/INDEX.md` with `bun run catalog:build`. Keep launch files, migration logic, declarations, gate implementation, mirrors and release files unchanged. Restrict OpenSpec bookkeeping to this change and its `dependency-direction` archive. Rebuild generated files from the combined tree.

Use the merged base for this pull request. For Unix tests use the isolated environment in `design.md` from the repository root. On Windows use equivalent fresh home, application data and XDG directories with `CI=true` and Open Second Brain variables unset. Record the affected paths before edits and reconcile them against the combined diff. Use temporary trees for adverse cases. Run new rejection tests to their intended failure first and run compatibility tests green on the old implementation before changing it. Keep existing tests and assertions when adapting call sites. Keep snapshots, golden data, release files, dependencies, verification commands and exclusions unchanged.

Use `scripts/boundaries/graph.ts`, `bun run boundaries:report -- --json` and `bun run boundaries:cycles`. Host classification comes from `docs/module-catalogue.json`. Compare `boundaries/baseline/`, `boundaries/recorded.txt` and `boundaries/cycle-cuts.jsonl` with the base. Use `bun run boundaries:update -- --base origin/main` then `bun run boundaries:check -- --base origin/main`. A second update must be clean. Preserve independent changes and never hand-edit tolerances.

Set `O2B_CATALOGUE_AID=openspec/changes/archive/2026-12-13-module-catalogue/measure.py`. Use `python3 -I "$O2B_CATALOGUE_AID" check docs/module-catalogue.json` and `python3 -I "$O2B_CATALOGUE_AID" doc docs/module-catalogue.json docs/module-catalogue.md`. Recompute measured `allow` and residual `intended` together. A forbidden direction never becomes an allowed dependency.

Use `bun test tests/helpers/in-process-cli.test.ts tests/helpers/in-process-mcp.test.ts` for the harness and `bun test tests/contract --timeout 60000` for surfaces, startup, stored golden data and released stores. Include the inventory and every supported upgrade, currently 2.0.1, 2.2.0, 2.6.1 and 2.6.4.

## 0. Evidence

- [x] 0.1 Confirm the change name, branch and active or archived location. Read the current verdict. If implementation has started, inspect the diff and existing evidence before continuing. A completed archive resumes at archive verification or after CI. Do not recreate the active change.
- [x] 0.2 Run `bun install --frozen-lockfile`. Confirm every existing deliverable at an intended new path is partial work of this change or a compatible addition from the base. Resolve conflicting responsibilities before writing there. Preserve unrelated edits.
- [x] 0.4 Reconcile the checkpoint with the original base, both owner mappings, changed paths and existing evidence. Repeat the design measurements on the final combined tree. Keep temporary results outside the checkout.
- [x] 0.5 Run both design measurement commands and the installed cycle report. Save resolved pairs, original owner mapping, relevant unclaimed endpoints, breach records and cut list outside the checkout.

## 1. Protect the completed cuts

- [x] 1.1 Run `bun test tests/core/architecture/dependency-direction.test.ts`. Retain zero core-to-entry, MCP-to-other-entry and OpenClaw-to-other-entry assertions. Freeze the 20 retired pairs from `pairs.md` in that test independently of the shrinking baseline. Store both paths relative to `src/` and add the prefix with a helper so R5 leaves them intact. Use synthetic MCP paths outside `moves.json`, such as `src/mcp/plain.ts`, for negative cases. Verify no replacement, wrong-case target, hidden forwarding, type-position import or backslash relative can evade the check.
- [x] 1.2 Keep the three dynamic pairs, smaller subset, empty set, unused row, different importer, mixed kinds and falling-total cases on synthetic trees. A still-recorded pending pair from the inventory may remain on this branch. No final exact-list assertion on the real tree.

## 2. Separate composition in place

- [x] 2.1 Cover launcher inspection from CLI, MCP and OpenClaw. Use a temporary valid launcher, damaged pointer, stale destination and missing entry. Check original finding names, severity and remediation. Remove the three dependencies of the installation check.
- [x] 2.2 Cover CLI and MCP forms of batch plans, changes, storage and truth with the same inputs. Include invalid bounds, watermark reset, refused storage measurement and restricted reach. Extract their shared operations.
- [x] 2.3 Verify the existing host unit, scopes, socket facts, drain states, capability and fault types, core version, catalogue and shared probe operation. Finish local named MCP exports and remove `slugify` forwarding. Invert transport construction and response operations at current paths as in Decision 1. Check the projected move set has no dependency on an entry outside the set.
- [x] 2.4 Compare CLI and MCP dispatch, secret resolution, token handling, origins, JSON and errors against the base. Verify valid and malformed tool calls, restricted scopes, refused authentication, profiles, probes, real stdio handshake and EOF, HTTP, lock before listener, contention, per-connection resolution, isolation, `serve`, `status`, `drain`, `handover`, cleanup, missing suppliers and repeated assembly. Check unchanged launcher files and defer the full cross-platform process matrix to the final integration change.
- [x] 2.4e Capture fresh-process traces with built-in and source positive controls for the serving door, version and help, probe, stdio, HTTP and shared starts. Preserve demand points and startup cost. Run `bun test tests/cli/entry-lazy.test.ts tests/mcp/profiles.test.ts tests/mcp/http*.test.ts tests/mcp/stdio*.test.ts tests/cli/brain-pulse-watch-shared.test.ts`.
- [x] 2.5 Verify the existing `src/core/runtime/vault-path-field.ts` extraction under `core/machine`, with `VAULT_PATH_OUTPUT_SCHEMA` in MCP. Check permitted, opaque, unresolved and absent fields and the direct runtime import in the census. Run `bun test tests/core/architecture/vault-path-census.test.ts tests/mcp/vault-path-field.test.ts tests/openclaw`. Compare M3 runtime reach and the rebuilt bundle against their respective source and caller inventories in Decision 4. Reject any new path to child processes or any serving or FFI dependency.
- [x] 2.6 Compare all 20 retired and 17 pending pairs with `pairs.md`. Record further removals by pair. Run the direction report and assertion without requiring the next change.

## 4. Separate facts and preserve working behaviour

- [x] 4.1 Characterize full vault, store-only and archived-tree order, eligibility and failure handling before changing shared predicates. Include a soft failure followed by a finding and a structural failure that propagates. Preserve original recordings for the final integration tests.
- [x] 4.3 Cover absent and unreadable roots, missing vault, store-only operation and read-only inventory with no seen-state write or repair. Separate the peek and location decision and move all four directory names into `src/core/state/layout.ts` per Decision 2. Check that neither layout nor `machine-state.ts` imports `core/store-migration` and both original pairs are retired. Verify no settling operation is imported by the read-only layout, ordinary lookups still settle and peeks create nothing. Run `bun test tests/core/state tests/core/architecture/state-surface-census.test.ts tests/core/architecture/write-site-census.test.ts`.
- [x] 4.5 Separate `DIAGNOSTIC_SIGNALS`, `resolveSignal`, pure codes, naming and consent contracts into lower files. Invert the check-code dependencies and preserve the literal census rule. Run `bun test tests/core/brain/doctor-exit-census.test.ts` and the affected next-step, signal and repair tests without weakening their assertions.
- [x] 4.5a Verify the committed assignment of status to delivery, unchanged implementation and exports, and equivalent results for the three status surfaces. Check direct imports only. Keep the five reclassified pairs separate from removals.
- [x] 4.5b Extract the shared predicates, record reads and evidence named in Decision 3. Test positive, missing, malformed, unreadable and restricted cases at both consumers. Keep the driver live. Run `bun test tests/core/brain.diagnostics.test.ts` and affected health, next-step and repair suites.

## 5. Reconcile records

- [x] 5.1 Compare the branch against the original base by importer, target and kind. Verify the three, one and sixteen Y2 removals, any further actual retirements and the 36 retired cycle cuts at the checkpoint. No increased count, new allowance or forbidden cycle.
- [x] 5.2 Run the boundary commands above. Inspect the exact difference by rule, importer and target, and by file for counted rules. Retain existing records only for pairs still present. Confirm a second shrink is clean.
- [x] 5.3 Run the installed cycle report. Retire only cuts now satisfied. Verify every retained cut describes the combined graph and that no new forbidden cycle appears. Run `bun test tests/core/architecture/import-cycles.test.ts`.
- [x] 5.4 Reconcile the affected catalogue rows, unit membership, flat-root groups, measured `allow`, remaining `intended`, hypotheses and both catalogue forms. Use `O2B_CATALOGUE_AID` above. Run `python3 -I "$O2B_CATALOGUE_AID" check docs/module-catalogue.json` and `python3 -I "$O2B_CATALOGUE_AID" doc docs/module-catalogue.json docs/module-catalogue.md`. Both pass. Check that an incorrect dependency list and a mismatched document row fail on temporary copies.
- [x] 5.5 Check feature references, mock paths, source censuses and package references to extracted responsibilities. If feature references changed, run `bun run catalog:build`. Preserve the coverage of every existing census.
- [x] 5.6 Rebuild with `bunx bun@1.4.4 run build:openclaw` using the pin of the merged CI configuration if it has changed. Check the rebuilt output against a second build in a temporary directory.
- [x] 5.7 Reconcile the published path list in `package-files.txt` with the actual package, including new serving files and the unchanged CLI entry. Preserve optional paths and size ceilings. Run `bun run pack:check`. Use existing pack tests to confirm that a missing or extra path fails.

## 6. Acceptance

- [x] 6.1 Run the harness and contract commands above with unchanged snapshots and exclusions. Confirm the negative controls for changed surfaces, failed loads, stored fields and incompatible upgrades.
- [x] 6.2 Run both shared-mode commands in `design.md`, first the three socket tests and then `TMPDIR="$short" bun test tests/mcp/shared tests/cli/shared-doctor.test.ts tests/cli/shared-update.test.ts` inside the same isolated environment.
- [x] 6.3 Run launcher, feature parity, context census, graph, catalogue and packaging tests on the combined tree. Check `bun test tests/core/architecture/import-cycles.test.ts`.
- [ ] 6.4 Run `TMPDIR="$short" bun run test` inside the isolated environment in `design.md`.
- [x] 6.5 Run `bunx tsc --noEmit -p .`.
- [x] 6.6 Run `bun run lint`.
- [x] 6.7 Run `bun run fmt:check`.
- [x] 6.8 Run `bun run check:paths`.
- [x] 6.9 Run `bun run sync-plugin-mirrors:check`.
- [x] 6.10 Run `bun run scripts/sync-version.ts --check`.
- [x] 6.11 Run `bun run catalog:check`, `bun run link-ratchet:check`, any additional required checks installed by the merged verification toolchain.
- [x] 6.12 Run `PATH="$PWD/scripts:$PATH" python -m unittest discover -s tests/python -v` in the CI environments on Linux and Windows. From `tests/python` with the same scripts directory on PATH, run `python -m unittest test_static_schemas -v`. Confirm `test_static_schemas_match_live_tools_list` ran against the live server on each platform. A missing or skipped case fails the gate.
- [x] 6.13 Run `bun run scripts/test-mcp-modes.ts --mode shared` with the CI forwarder setup. Verify shared server start, forwarding, lock ownership and handover.
- [x] 6.14 Run `bun run check:hermes-scan`.
- [x] 6.15 Run `bun test tests/scripts/registry-install.test.ts --timeout 30000` against the reconciled package.
- [x] 6.16 Run `openspec validate decouple-store-and-diagnostics --strict`. Compare the full diff and untracked files against scope.

## 7. Summary

- [x] 7.1 Record final versus base pairs, status reclassifications, baseline and cycle reductions, pending pair destinations and actual changed-file count.
- [x] 7.2 Record gate results, platform coverage, bundle and manifest comparisons and deviations. The checkpoint reported 2,052 passes, 20 skips and zero failures across 119 files including 199 contract passes. It did not establish the whole suite, Windows live schema run, shared mode, Hermes scan or registry install. Keep outstanding checks open until verified.

Record on current main, which holds this change whole. 4.5b: the shared record reads live in `src/core/brain/notes/record-reads.ts`, and `page-lint.ts` and `stale-dependency.ts` both import them there; the stance primitives live in `src/core/brain/policy/stance.ts`, the storage capacity codes in `src/core/brain/policy/signals/check-codes.ts`, and `planRepair` and `applyRepair` stay in `src/core/brain/diagnostics.ts`. `bun test tests/core/brain.diagnostics.test.ts` with the health, next-step, staleness, page lint, store-only reader and repair suites: 503 pass, 0 fail across 43 files. 6.12: on Linux, in the isolated environment of `design.md` with this checkout's `scripts/` first on the command search path, `python3 -m unittest discover -s tests/python -v` ran 232 tests, OK, with two skips that run on Windows only, and `python3 -m unittest test_static_schemas -v` from `tests/python` ran 19 tests, OK; `test_static_schemas_match_live_tools_list` ran and passed in both, the interpreter named `python3` here being the `python` of the box. The Windows half ran in the CI of main for the cycles cut that precedes this tree by one architecture test file and OpenSpec documents: its first Windows shard passed its Python plugin tests and its anti-drift step, which asserts that the live comparison ran. 6.4 stays open: `bun run test` in the isolated environment ran 41617 tests across 3078 files in 2322 seconds with 41545 pass, 68 skip and 4 fail, three cases of `buildOperatorSummary - structural envelope` in `tests/core/brain/trust/operator-summary.test.ts` and `custody entries without a protection > every entry refuses by name and creates no file or directory` in `tests/core/brain/secrets/owner-protection.test.ts`, the last by its 5000 ms timeout after 7723 ms. Both files pass alone six times of six, under CPU contention, and inside the whole `tests/core/brain` tree in one process (12881 pass, 0 fail), and the Linux shards of the CI of main passed the first file in the run that last changed it; the failures were not met outside the single-process whole suite on this loaded machine, and the box waits for a green run.

## Workflow follow-up

- Confirm all listed sections are complete and the implementation passed the gate. The pending pairs in the inventory do not block this archive. Run `openspec archive decouple-store-and-diagnostics --yes`.
- Verify the archive contains this change and `openspec/specs/dependency-direction/spec.md` contains the accumulated requirements. Run `openspec validate dependency-direction --type spec --strict`. Limit archive edits to the dated move of this change and the accumulated specification. On resume verify an existing archive instead of archiving a second time.
- After CI, inspect Windows shard measurements for every new test file. If any exceeds 5000 milliseconds, run `.github/scripts/windows-timings.sh <run-id>` once for that run and include the changed `.github/windows-test-timings.json`. Otherwise leave it unchanged.
- Inspect Linux `validate-tests` shard summaries against the preceding successful base run. If new or changed tests cause shard durations to drift apart, run `.github/scripts/linux-timings.sh <run-id>` and include the changed `.github/linux-test-timings.json`. Otherwise leave it unchanged.
- Use the measured run for the corresponding platform. If the shared file changed meanwhile, start with the latest base version and run the corresponding script again. Verify the resulting JSON retains unrelated entries and names existing test paths with forward slashes and exact case.
- Resolve failed tests, missing measurements and incomplete shards before adjusting timing data. No other file is in scope for this phase.
