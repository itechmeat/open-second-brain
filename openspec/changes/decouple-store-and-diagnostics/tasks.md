# Tasks: decouple storage and diagnostics

Work in order. Read the corresponding design decision and requirement before each section. Tick each box as soon as its evidence is complete. Resume from the first open box, retaining correct partial work.

For every new behaviour test, run it and observe the intended failure before changing the implementation. A compatibility test written against the old behaviour must first pass on the old implementation.

## Phases and what each may change

One change on `refactor/decouple-store-and-diagnostics` covers all three parts.

| Phase | Sections | Deliverables it may create or change | Bookkeeping it may change |
| --- | --- | --- | --- |
| Implementation | 0 to 7 | The implementation allowlist below | `openspec/changes/decouple-store-and-diagnostics/tasks.md` for ticks and `review.md` for findings and verdict |
| Archive | 8 | None | The move of `openspec/changes/decouple-store-and-diagnostics/` to `openspec/changes/archive/<date>-decouple-store-and-diagnostics/` and the new `openspec/specs/dependency-direction/spec.md` |
| After CI | Last section, without boxes | Only the timing files under the conditions given there | None |

### Implementation allowlist

1. Under `src/`, the importing and target files of the pairs identified by the design measurement, their direct callers that must supply the extracted operations, the entry assembly that supplies them, and the narrowly owned files needed for the extractions of Decisions 1 to 3. New files belong to existing or planned units. No new flat-root file.
2. The named entry and assembly files where needed include `src/cli/main.ts`, `src/cli/dispatch.ts`, `src/cli/mcp-shared.ts`, `src/cli/mcp-drain.ts`, `src/cli/mcp-fault-guard.ts`, `src/cli/shared-doctor.ts`, `src/cli/shared-update.ts`, `src/mcp/index.ts`, `src/mcp/server.ts`, `src/mcp/tools.ts`, `src/mcp/tool-contract.ts`, `src/mcp/profiles.ts`, `src/mcp/capabilities.ts`, `src/mcp/http.ts`, `src/mcp/stdio.ts`, `src/mcp/shared/server.ts`, `src/openclaw/index.ts`, `src/core/doctor.ts`, `src/core/brain/index.ts`, `src/core/brain/doctor.ts`, `src/core/brain/diagnostics.ts` and `src/core/brain/doctor/store-side-pass.ts`.
3. The published launch routes `bin/_launch.js`, `scripts/o2b`, `scripts/o2b-mcp`, `scripts/o2b.cmd` and `scripts/o2b-mcp.cmd` only if required by the entry handoff. Preserve all existing invocation forms.
4. Existing `index.ts` and `module.json` files of affected units when their exposed names or actual dependencies change. No new `module.json`. The public provider and serving surfaces may gain an `index.ts` in their existing unit.
5. `tests/core/architecture/dependency-direction.test.ts`, focused tests under `tests/cli/`, `tests/mcp/`, `tests/core/` and `tests/contract/`, and their temporary fixture helpers under `tests/helpers/`. Existing tests may change for an extracted operation's calling convention or source location, with their former assertions retained. No change to stored expectations, the smoke exclusions or the phase 1 harness contract.
6. The existing baseline partitions under `boundaries/` that contain records removed by Decision 4, the existing host classification file only for genuine host extractions, and the existing tracked cycle cut list. Resolve their exact names from the installed boundary commands in 0.3. No gate implementation change.
7. `docs/module-catalogue.json` and `docs/module-catalogue.md` together for changed ownership, dependencies and resolved hypotheses. If an extracted responsibility changes a named feature reference, the affected area files under `docs/catalog/` and the generated `docs/catalog/INDEX.md` may change. Check in particular `docs/catalog/setup.json`, `docs/catalog/store.json`, `docs/catalog/knowledge.json`, `docs/catalog/search.json`, `docs/catalog/delivery.json` and `docs/catalog/planning.json`.
8. `package-files.txt` for the actual published path changes and `openclaw/index.js` for the rebuilt bundle.

No other deliverable changes. In particular, `package.json`, `bun.lock`, `CHANGELOG.md`, `CLAUDE.md`, `docs/module-conventions.md`, `.github/workflows/ci.yml`, hooks, plugin mirrors and the verification commands are outside this change.

### Shared files and concurrent changes

Before implementation, record the concrete paths selected by the allowlist, including the baseline partitions and cycle list. Compare this inventory with the actual diff at the gate. Add a path to the inventory only with the dependency or generated output that requires it.

| Shared file | Reconciliation |
| --- | --- |
| The entry and assembly files in item 2, and the launch routes in item 3 | Reapply the dependency cut to the combined registrations and routes. Retain every independent command, tool, provider and option. Repeat the assembly and surface tests. |
| Affected `index.ts` and `module.json` | Merge named exports by responsibility. Derive `allow` and any resolved exceptions again from the combined graph. |
| `docs/module-catalogue.json`, `docs/module-catalogue.md` | Preserve independent ownership decisions. Recompute the affected rows on the combined tree and check both files together. |
| Baseline partitions, host classification and cycle cut list identified in 0.3 | Begin with the latest shared records. Run the shrink operation on the combined tree and recompute the cycle report. Never restore a retired record or discard an independent cut. |
| Affected `docs/catalog/` area files and `docs/catalog/INDEX.md` | Merge the source references by feature and rebuild the index. |
| `package-files.txt` | Derive the path set from the combined package. Preserve optional paths and existing size limits. |
| `openclaw/index.js` | Rebuild from the combined source with the CI-pinned Bun version. Never merge generated JavaScript by hand. |
| Existing tests affected by both changes | Preserve both sets of cases. Run them against the combined implementation. |
| `.github/windows-test-timings.json`, `.github/linux-test-timings.json` | Apply the corresponding timing procedure to the latest base file. Keep independent measurements. |

## Rules

1. Read `openspec/project.md`, `CLAUDE.md`, the module conventions and catalogue, this design and the delta. The rules for tracked text and release bookkeeping in the proposal apply throughout.
2. Use a temporary directory outside the checkout for measurements, synthetic source trees, stores, vaults, configuration, state, captured output and comparison data. Use `tests/helpers/temp-dir.ts` and the existing isolation helpers. Never read real user state.
3. Do not temporarily alter tracked source, declarations, baseline records, fixtures or snapshots to make a guard fail. Use a synthetic input or an isolated temporary tree.
4. Use the installed graph resolver. Normalize separators before comparison and sorting. Preserve case. Exercise both slash forms, drive-qualified temporary roots where supported, case differences and line endings accepted on Windows.
5. Keep existing test paths where possible. New tests belong under `tests/`. Keep new source files under 700 lines. Do not expand an oversized source file to hold an extracted responsibility.
6. During each section run the affected tests and the relevant graph check. Run the full gate in section 6.
7. No second baseline, new exception, new exclusion, snapshot regeneration or widening of fixture tolerances can satisfy this change.

## 0. Preconditions

- [ ] 0.1 Confirm the change name, branch and active or archived location. Read the current verdict. If implementation has already started, inspect the diff and existing evidence before continuing. A completed archive resumes at archive verification or after CI. Do not recreate the active change.
- [ ] 0.2 Run `bun install --frozen-lockfile`. Confirm that every existing deliverable at an intended new path is either partial work of this change or a compatible addition from the base. Resolve a conflicting responsibility before writing there. Preserve unrelated edits.
- [ ] 0.3 Locate the merged boundary check and shrink commands, the baseline partitions, host classification, cycle report and cut list, relocation tool, verification commands, in-process harness, upgrade cases and golden fixtures through `package.json`, the tracked command implementations and their specifications. Record the exact paths and invocations. Verify each assumption in design Context. A missing dependency is a prerequisite failure, never a reason to invent its format or replace its coverage.
- [ ] 0.4 Establish the comparison point on the unmodified merged base. On resume use the original recorded evidence or an isolated read-only comparison of that base. Never use partial implementation results as the starting baseline.
- [ ] 0.5 Run both design measurement commands and the installed cycle report. Save the resolved pairs, owner mapping, unclaimed endpoints relevant to the extractions, breach records and cut list outside the checkout. Confirm that extraction succeeded. Record drift from the design figures and account for every new or already removed pair. Counts alone do not block implementation.
- [ ] 0.6 Run `bun test tests/contract --timeout 60000`, the installed compatibility and released-version upgrade tests, the boundary check and the existing cycle checks. Record the results. Establish that the original surface and storage expectations are available and that existing failures cannot mask the required comparisons.
- [ ] 0.7 Record the affected-path inventory and the reference behaviour for the cases in design Decision 6, including the order and eligibility of both doctor passes. Reuse existing tests and fixtures where they already capture it.

## 1. Make the dependency cuts observable

Design Decision 4 and the requirements on independent entries and durable verification.

- [ ] 1.1 Add the graph assertions in `tests/core/architecture/dependency-direction.test.ts`, reusing the installed graph and ownership rules. Test allowed downward dependencies and internal imports first. Report each rejected importer, target, kind and effective owner.
- [ ] 1.2 Exercise synthetic trees containing core-to-entry and entry-to-entry imports, a domain import from a claimed storage file, a feature import of doctor internals, and an entry import of the signal driver. Cover a side effect, a re-export, a literal dynamic import, a whole type import and a type-position import. Verify that each forbidden pair is rejected.
- [ ] 1.3 Exercise a recognised shim, an intermediate forwarding export, a wrong-case relative target and a path with Windows separators. A correctly cased valid path passes. A missing or incorrectly cased target fails extraction. A forwarded forbidden operation fails the direction assertion.
- [ ] 1.4 Prove that replacing two old forbidden pairs by one new pair fails. Confirm the installed gate rejects an added allowance and the cycle check rejects a new forbidden cycle on synthetic inputs.
- [ ] 1.5 Run the assertions on the real tree. Observe the failures corresponding to 0.5 before making the cuts. On resume account for pairs already removed by partial work.

## 2. Separate composition

Design Decision 1 and the requirement on independent entry units.

- [ ] 2.1 Cover launcher inspection from CLI, MCP and OpenClaw. Use a temporary valid launcher, damaged pointer, stale destination and missing entry. Check the original finding names, severity and remediation. Remove the three dependencies of the installation check.
- [ ] 2.2 Cover the CLI and MCP forms of batch plans, changes, storage and truth with the same inputs. Include invalid bounds, watermark reset, refused storage measurement and restricted reach. Extract their shared operations.
- [ ] 2.3 Cover launch selection, scopes, profiles, capability filtering, authentication and token lookup. Prove that a missing supplier or failed probe cannot be reported as success. Separate serving from MCP assembly, including the type dependencies.
- [ ] 2.4 Exercise the direct CLI path, installed launchers and command scripts with stdio, HTTP and shared serving. Check ordinary and restricted scopes, an occupied lock, handover, drain, signal forwarding and the isolated dream route. Preserve the in-process invocation path and the original error and exit behaviour.
- [ ] 2.5 Cover OpenClaw host-path disclosure, withholding and an unresolved reference. Remove its MCP import. Run `bun test tests/mcp/vault-path-field.test.ts tests/cli/entry-lazy.test.ts` and the relevant launcher, shared-server and transport tests.
- [ ] 2.6 Run the direction report and the new graph assertions for composition. All entry direction sets are empty. Check the tool, command and start-up surfaces before proceeding.

## 3. Remove storage imports of features

Design Decision 2 and the requirement on storage.

- [ ] 3.1 Cover write restrictions at the lowest public append operation and through both entry surfaces. Include an allowed write, exempt record, frozen vault, unavailable required decision and a mixed blocked batch. Compare record counts and bytes before and after refusal. Separate restriction facts from feature policy.
- [ ] 3.2 Cover repair links and voids, cached and uncached folds, setting grammar, reference privacy, expiry, preference decoding and immutable log facts. Include malformed input, an unreadable reference and a private record. Extract the shared interpretations.
- [ ] 3.3 Cover recorded switch facts, live, dead and indeterminate lock holders, device identity, state layout, a held writer lock and access restriction during migration. Separate stored facts from host observations and migration orchestration.
- [ ] 3.4 Cover partition departure with and without a board, failed cleanup and recovery. Cover identical topic digests at the same cut, pending data and a missing fold contribution. Prove that no incomplete digest is published. Supply the required higher operations.
- [ ] 3.5 Cover location and status with search available and unavailable, migration in progress, a topic outcome and a withheld private partition. Compare both entry results. Assemble the report outside storage.
- [ ] 3.6 Cover a new and existing store, ownership claims, signal publication, visibility, inventory and snapshot refusal. Check that a refused backup prevents removal. Exercise the flat-root and state contributors listed in Decision 2.
- [ ] 3.7 Interleave operations on two independent temporary stores in one process, reopen both, verify isolation and close every handle. Run the stored-data and released-version upgrade suites.
- [ ] 3.8 Run the storage assertions. Both `unit` and `rest` are empty. Inspect the changed dependencies for new host access, unclaimed destinations and hidden forwarding.

## 4. Detach diagnostics

Design Decision 3 and the requirement on registered checks.

- [ ] 4.1 Capture the two original ordered check sets and their eligibility through observable findings or the existing registration interfaces. Prove with synthetic providers that an omitted, duplicated or reordered check is detected. Exercise a soft failure followed by a finding and a structural failure that propagates.
- [ ] 4.2 Assemble the vault and store-side registrations explicitly. Verify record collection before duplicate detection, semantic findings, uncertainty, trust, instruction warnings and verification counts in their original order.
- [ ] 4.3 Cover an absent root, unreadable root, archived tree, absent vault, store-only invocation and restricted reach. Check that a read-only pass does not record seen state or perform repair.
- [ ] 4.4 Supply machine and installation checks from the host. Give vault checks their resolved inputs. Assemble twice for two temporary stores and verify exact membership, order and isolation.
- [ ] 4.5 Replace incoming dependencies with the results, operations and shared facts of Decision 3. Preserve all status exports and verify the consumers of semantic health, signal hints, records, permissions, dependencies and timestamps.
- [ ] 4.6 Compare CLI and MCP findings, exit behaviour, repair preview, refusal, consent and application. Include a malformed finding and an unsupported repair. Run `bun test tests/core/brain.diagnostics.test.ts` with the affected doctor, health, repair and entry tests.
- [ ] 4.7 Run the diagnostic assertions. No source pair targets the signal driver. No other core owner imports the planned doctor owner. Every remaining entry dependency is a public assembly binding.

## 5. Reconcile the tracked records

Design Decisions 4 and 5.

- [ ] 5.1 Compare the original and current graph by exact pair. Match each original pair to its removed dependency, extracted fact, supplied operation or public binding. Ensure no change of owner merely hides a forbidden pair.
- [ ] 5.2 Run the installed baseline shrink command. Inspect the complete difference by rule, importer and target, and by file for counted rules. Verify the boundary gate passes. A second shrink run produces no difference.
- [ ] 5.3 Run the installed cycle report. Retire only cuts now satisfied. Verify every retained cut still describes the combined graph and no new forbidden cycle appears. Run `bun test tests/core/architecture/import-cycles.test.ts`.
- [ ] 5.4 Reconcile the affected catalogue rows and both forms of the catalogue. Use the tracked `measure.py` from the archived `module-catalogue` change. Run `python3 -I "$O2B_CATALOGUE_AID" check docs/module-catalogue.json` and `python3 -I "$O2B_CATALOGUE_AID" doc docs/module-catalogue.json docs/module-catalogue.md`. Both pass. Check that an incorrect dependency list and a mismatched document row fail on temporary copies.
- [ ] 5.5 Check feature references, mock paths, source censuses and package references to extracted responsibilities. If feature references changed, run `bun run catalog:build`. Preserve the coverage of every existing census.
- [ ] 5.6 Rebuild with `bunx bun@1.4.4 run build:openclaw` using the pin of the merged CI configuration if it has changed. Check the rebuilt output against a second build in a temporary directory.
- [ ] 5.7 Reconcile the published path list in `package-files.txt` with the actual package. Preserve its optional paths and size ceilings. Run `bun run pack:check`. Use the existing pack tests to confirm that a missing path or an extra path fails.

## 6. The gate

- [ ] 6.1 Run `bun test tests/contract/cli-surface.test.ts tests/contract/mcp-surface.test.ts tests/contract/startup-smoke.test.ts --timeout 60000`. The original snapshots and smoke exclusions are unchanged. Confirm that the existing synthetic cases detect a changed command, changed tool metadata and a failing module load.
- [ ] 6.2 Run the merged in-process CLI and MCP verification, stored-data golden tests and upgrade tests for every supported released version. Confirm that their synthetic mismatch cases reject a changed stored field and an incompatible upgrade. Use temporary copies if an additional negative case is needed.
- [ ] 6.3 Run `bun test tests/contract --timeout 60000`, the installed boundary and cycle gates, the graph assertions and both design measurements. Compare with 0.5 and 0.6.
- [ ] 6.4 Run `bun run test`.
- [ ] 6.5 Run `bunx tsc --noEmit -p .`.
- [ ] 6.6 Run `bun run lint`.
- [ ] 6.7 Run `bun run fmt:check`.
- [ ] 6.8 Run `bun run check:paths`.
- [ ] 6.9 Run `bun run sync-plugin-mirrors:check`.
- [ ] 6.10 Run `bun run scripts/sync-version.ts --check`.
- [ ] 6.11 Run `bun run catalog:check`, `bun run link-ratchet:check`, `bun run pack:check` and any additional required checks installed by the merged verification toolchain.
- [ ] 6.12 Run `openspec validate decouple-store-and-diagnostics --strict`. Compare `git status --short --untracked-files=all` and the full change against the phase allowlists and the inventory. Check that the recorded surfaces, golden data and release files have no difference.

## 7. Summary

- [ ] 7.1 Record the initial and final pairs by class, changed owners, public bindings, retired baseline records and cycle cuts, unchanged or remaining unrelated records, the actual changed-file count and all drift from the initial measurement.
- [ ] 7.2 Record the compatibility matrix, supported upgrade cases, generated outputs, shared-file reconciliation, each gate result and any deviation from the design with its reason. Resolve any unproved required behaviour before archive.

## 8. Archive

- [ ] 8.1 Confirm that sections 0 to 7 are complete and that the implementation passed the gate. Mark the archive boxes complete before running `openspec archive decouple-store-and-diagnostics --yes` so that the archived list has no open box. If the command fails, restore the unfinished archive boxes in the active change.
- [ ] 8.2 Verify that the archive contains this change and `openspec/specs/dependency-direction/spec.md` contains the added requirements. Run `openspec validate dependency-direction --type spec --strict`. Check that the archive phase changed only its bookkeeping allowlist. On resume verify an existing archive instead of archiving a second time.

## After CI

1. Inspect the Windows shard measurements for every new test file. If any exceeds 5000 milliseconds, run `.github/scripts/windows-timings.sh <run-id>` once for that run and include the changed `.github/windows-test-timings.json`. Otherwise leave it unchanged.
2. Inspect the Linux `validate-tests` shard summaries against the preceding successful base run. If the new or changed tests cause the shard durations to drift apart, run `.github/scripts/linux-timings.sh <run-id>` and include the changed `.github/linux-test-timings.json`. Otherwise leave it unchanged.
3. Use the measured run for the corresponding platform. If the shared file changed meanwhile, start with the latest base version and run the corresponding script again. Verify the resulting JSON retains unrelated entries and names existing test paths with forward slashes and exact case.
4. A failed test, missing measurement or incomplete shard is never repaired by changing timing data. Resolve the failure and use a complete run. No other file is in scope for this phase.
