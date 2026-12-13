# Tasks: decouple storage and diagnostics

Work in order. Read the corresponding design decision and requirement before each section. Tick each box as soon as its evidence is complete. Resume from the first open box, retaining correct partial work.

For every new behaviour test, run it and observe the intended failure before changing the implementation. A compatibility test written against the old behaviour must first pass on the old implementation.

## Phases and what each may change

One change on `refactor/decouple-store-and-diagnostics` covers all three parts.

| Phase | Deliverables it may create or change | Bookkeeping it may change |
| --- | --- | --- |
| Implementation, sections 0 to 7 | The implementation allowlist below | `openspec/changes/decouple-store-and-diagnostics/tasks.md` for ticks and `review.md` for findings and verdict |
| Archive | None | The move of `openspec/changes/decouple-store-and-diagnostics/` to `openspec/changes/archive/<date>-decouple-store-and-diagnostics/` and the new `openspec/specs/dependency-direction/spec.md` |
| After CI | Only the timing files under the conditions in Workflow follow-up | None |

### Implementation allowlist

1. Under `src/`, the importing and target files of the pairs identified by the design measurement, their direct callers that must supply extracted operations, the entry assembly that supplies them and narrowly owned files needed for Decisions 1 to 3. New files belong to existing or planned units. No new flat-root file. Prerequisite whole-file relocations remain separate.
2. The entry and assembly files include `src/cli/dispatch.ts`, `src/cli/brain/verbs/pulse-watch.ts`, `src/cli/mcp-shared.ts`, `src/cli/mcp-drain.ts`, `src/cli/mcp-fault-guard.ts`, `src/cli/shared-doctor.ts`, `src/cli/shared-update.ts`, `src/mcp/index.ts`, `src/mcp/server.ts`, `src/mcp/tools.ts`, `src/mcp/tool-contract.ts`, `src/mcp/profiles.ts`, `src/mcp/capabilities.ts`, `src/mcp/http.ts`, `src/mcp/stdio.ts`, `src/mcp/shared/server.ts`, `src/mcp/vault-path-field.ts`, `src/core/runtime/vault-path-field.ts`, `src/openclaw/index.ts`, `src/core/doctor.ts`, `src/core/brain/index.ts`, `src/core/brain/doctor.ts`, `src/core/brain/diagnostics.ts` and `src/core/brain/doctor/store-side-pass.ts`. Include the CLI and MCP provider assembly files identified in 0.7.
3. Launch routes are comparison inputs only. Leave `bin/`, the command scripts, `scripts/_shared-forward.sh`, `native/forward/o2b-forward.c`, `src/cli/main.ts`, `src/cli/deps-bootstrap.ts`, `src/core/maintenance/o2b-command.ts` and the detached spawn and environment logic in `src/core/pulse/watch.ts` unchanged. Keep CLI start-up helpers and token management in place.
4. Existing `index.ts` and `module.json` files of affected units when their exposed names or actual dependencies change. No new `module.json`. Create the planned host unit `src/core/serving/` with `src/core/serving/index.ts`. Permit `src/core/brain/doctor/index.ts`, lower fact files in `src/core/brain/policy/`, kernel comparison code in `src/core/text/` and the planned `src/core/delivery/` unit for status assembly where needed.
5. `tests/core/architecture/dependency-direction.test.ts`, `tests/core/architecture/vault-path-census.test.ts`, `tests/core/brain/doctor-exit-census.test.ts`, focused tests under `tests/cli/`, `tests/mcp/`, `tests/core/` and `tests/contract/`, affected launcher and package tests under `tests/scripts/` and temporary fixture helpers under `tests/helpers/`. Existing tests may change for an extracted operation's calling convention or source location, with their former assertions retained. No change to stored expectations, smoke exclusions or the phase 1 harness contract.
6. The existing baseline partitions under `boundaries/` that contain records removed by Decision 4, the existing host classification file for genuine host extractions including `src/core/serving/`, and the existing tracked cycle cut list. Resolve their exact names in 0.3. No gate implementation change.
7. `docs/module-catalogue.json` and `docs/module-catalogue.md` together for the explicit ownership corrections, new units, measured dependencies and resolved hypotheses. If an extracted responsibility changes a named feature reference, the affected area files under `docs/catalog/` and generated `docs/catalog/INDEX.md` may change. Check `docs/catalog/setup.json`, `docs/catalog/store.json`, `docs/catalog/knowledge.json`, `docs/catalog/search.json`, `docs/catalog/delivery.json` and `docs/catalog/planning.json`.
8. `package-files.txt` for actual published path changes and `openclaw/index.js` for the rebuilt bundle.

No other deliverable changes. In particular, `package.json`, `bun.lock`, `CHANGELOG.md`, `CLAUDE.md`, `docs/module-conventions.md`, `.github/workflows/ci.yml`, hooks, plugin mirrors and verification commands are outside this change.

### Shared files and concurrent changes

Before implementation, record the concrete paths selected by the allowlist, including baseline partitions and the cycle list. Compare this inventory with the actual diff at the gate. Add a path to the inventory only with the dependency or generated output that requires it.

| Shared file | Reconciliation |
| --- | --- |
| Entry and assembly files in item 2 | Reapply the dependency cut to combined registrations. Verify unchanged routes against item 3. Retain every independent command, tool, provider and option. Repeat assembly and surface tests. |
| Affected `index.ts` and `module.json` | Merge named exports by responsibility. Derive `allow` and any resolved exceptions again from the combined graph. |
| `docs/module-catalogue.json`, `docs/module-catalogue.md` | Preserve independent ownership decisions. Recompute affected rows on the combined tree and check both files together. |
| Baseline partitions, host classification and cycle cut list identified in 0.3 | Begin with the latest shared records. Run the shrink operation on the combined tree and recompute the cycle report. Never restore a retired record or discard an independent cut. |
| Affected `docs/catalog/` area files and `docs/catalog/INDEX.md` | Merge source references by feature and rebuild the index. |
| `package-files.txt` | Derive the path set from the combined package. Preserve optional paths and existing size limits. |
| `openclaw/index.js` | Rebuild from combined source with the CI-pinned Bun version. Never merge generated JavaScript by hand. |
| Existing tests affected by both changes | Preserve both sets of cases. Run them against the combined implementation. |
| `.github/windows-test-timings.json`, `.github/linux-test-timings.json` | Apply the corresponding timing procedure to the latest base file. Keep independent measurements. |

## Rules

1. Read `openspec/project.md`, `CLAUDE.md`, the module conventions and catalogue, this design and the delta. The rules for tracked text and release bookkeeping in the proposal apply throughout.
2. Use a temporary directory outside the checkout for measurements, synthetic source trees, stores, vaults, configuration, state, captured output and comparison data. Use `tests/helpers/temp-dir.ts` and the existing isolation helpers. Never read real user state.
3. Do not temporarily alter tracked source, declarations, baseline records, fixtures or snapshots to make a guard fail. Use a synthetic input or an isolated temporary tree.
4. Use the installed graph resolver. Normalize separators before comparison and sorting. Preserve case. Exercise both slash forms, drive-qualified temporary roots where supported, case differences and line endings accepted on Windows.
5. Keep existing test paths where possible. New tests belong under `tests/`. Keep new source files under 700 lines. Do not expand an oversized source file to hold an extracted responsibility.
6. During each section run affected tests and the relevant graph check. Run the full gate in section 6.
7. No second baseline, new exception, new exclusion, snapshot regeneration or widening of fixture tolerances can satisfy this change.

## 0. Preconditions

- [ ] 0.1 Confirm the change name, branch and active or archived location. Read the current verdict. If implementation has started, inspect the diff and existing evidence before continuing. A completed archive resumes at archive verification or after CI. Do not recreate the active change.
- [ ] 0.2 Run `bun install --frozen-lockfile`. Confirm every existing deliverable at an intended new path is partial work of this change or a compatible addition from the base. Resolve conflicting responsibilities before writing there. Preserve unrelated edits.
- [ ] 0.3 Locate the merged boundary check and shrink commands, baseline partitions, host classification, cycle report and cut list, relocation tool, verification commands, in-process harness, upgrade cases and golden fixtures through `package.json`, tracked implementations and specifications. Record exact paths and invocations. Set `O2B_CATALOGUE_AID=openspec/changes/archive/2026-12-13-module-catalogue/measure.py` and verify the file exists.
- [ ] 0.3a Verify the phase 1 graph and policy contracts in design Context. Confirm exact resolved edges, import kinds, shim resolution, host-directory classification and the permitted liveness transfer without a new allowance. If policy prohibits that transfer, require completed host lock injection before section 3.
- [ ] 0.3b Verify the phase 1 harness accepts explicit entry runners, supports isolated repeated assembly and requires no product import between entries. Verify the compatibility and upgrade commands and their supported cases. A missing contract blocks dependent tasks.
- [ ] 0.3c Confirm the separate migration relocation and settlement prerequisite in Decision 2 is complete. Verify `core/state` retains layout, `core/store-migration` owns migration and state moves, and no effective storage import reaches those operations. Exercise automatic adoption, seeding, restoration, read-only peek, Windows owner-only access and writer exclusion. Require the prerequisite before section 3. Do not add temporary ACL injection or combine mechanical moves with this change.
- [ ] 0.4 Establish the comparison point on the unmodified merged base after prerequisites. On resume use original recorded evidence or an isolated read-only comparison of that base. Never use partial implementation results as the starting baseline.
- [ ] 0.5 Run both design measurement commands and the installed cycle report. Save resolved pairs, original owner mapping, relevant unclaimed endpoints, breach records and cut list outside the checkout. Derive the corrected mapping from Decisions 2 and 3. Record every reclassified pair, prerequisite removal and other drift from the original figures.
- [ ] 0.6 Run `bun test tests/contract --timeout 60000`, installed compatibility and released-version upgrade tests, the boundary check and existing cycle checks. Establish that original surface and storage expectations are available and existing failures cannot mask required comparisons.
- [ ] 0.7 Record the affected-path inventory and reference behaviour for Decision 6. Capture exact membership, position, eligibility and failure policy for full vault, store-only and archived-tree passes. Identify the proposed CLI and MCP assembly files and exact public check and repair names they may bind. Record every existing liveness observation and its callers. Reuse existing tests and fixtures where they capture these facts.

## 1. Make the dependency cuts observable

Design Decision 4 and the requirements on independent entries and durable verification.

- [ ] 1.1 Add graph assertions in `tests/core/architecture/dependency-direction.test.ts`, reusing installed graph and ownership rules. Check original and corrected ownership, allowed downward dependencies and internal imports. Report each rejected importer, target, kind and effective owner. Require zero core-to-entry and OpenClaw-to-MCP pairs. Permit no entry-to-entry pairs except a subset of the three existing literal dynamic imports from `src/cli/dispatch.ts` to `src/mcp/dream-executor.ts`, `src/mcp/tools.ts` and `src/mcp/server.ts` under Decision 1. List the active subset explicitly and require an exact match. Check every use and require the original Y2 record for each pair.
- [ ] 1.2 Exercise synthetic trees containing core-to-entry and entry-to-entry imports, domain imports from claimed storage files, feature imports of doctor internals and unauthorised repair bindings. Cover side effects, re-exports, literal dynamic imports, whole type imports and type-position imports. Prove that all three live exceptions, a smaller live subset and the empty set pass. Reject a different importer or target, a static or type import alongside an allowed dynamic import, an eager load, an unlisted pair even with its original Y2 record and an active list entry with no corresponding import.
- [ ] 1.3 Exercise a recognised shim, intermediate forwarding export, wrong-case relative target and path with Windows separators. A correctly cased valid path passes. A missing or incorrectly cased target fails extraction. A forwarded forbidden operation fails the direction assertion.
- [ ] 1.4 Prove that replacing two old forbidden pairs by one new pair fails. Confirm the installed gate rejects an added allowance and the cycle check rejects a new forbidden cycle on synthetic inputs.
- [ ] 1.5 Prove the named composition bindings pass and that a private symbol, a different importer, an additional host observation or an unrelated ownership reassignment fails. Run the assertions on the real tree and account for every failure against 0.5 before making the cuts.

## 2. Separate composition

Design Decision 1 and the requirement on independent entry units.

- [x] 2.1 Cover launcher inspection from CLI, MCP and OpenClaw. Use a temporary valid launcher, damaged pointer, stale destination and missing entry. Check original finding names, severity and remediation. Remove the three dependencies of the installation check.
- [ ] 2.2 Cover CLI and MCP forms of batch plans, changes, storage and truth with the same inputs. Include invalid bounds, watermark reset, refused storage measurement and restricted reach. Extract their shared operations.
- [ ] 2.3 Create `src/core/serving/index.ts` and its host unit. Register the directory in host policy and the unit in the catalogue. Reconcile `allow`, `intended` and affected importers. Apply the helper limits in Decision 1. Use local named re-exports, whole type exports and literal dynamic imports inside local operations. Invert transport construction and supply MCP operations explicitly. Check both doors for D1 and D3, including transitive loads, genuine MCP wrappers and removal of cross-owner forwarding.
- [ ] 2.4 Keep CLI dispatch, bootstrap token handling, `resolveMcpLaunch`, `runSharedProcess` and watch selection in place. Check secret resolver installation before config use. Bind the isolated executor, probe and server at the demand points in Decision 1. Exercise stdio, HTTP, scopes, profiles, capabilities, authentication, token lookup and shared `serve`, `status`, `drain` and `handover`. Verify lock before listener, contention, per-connection resolution, isolation, signal drain and cleanup. Exercise independent repeated assembly and missing suppliers. A failed probe cannot succeed.
- [ ] 2.4a Compare the unchanged launch routes with 0.7 for `o2b-mcp`, `o2b mcp`, `o2b tool-call`, shared starts and hooks. Check argv, runtime, environment before Bun starts, streams, signals, failures, status and process count. Cover both Windows scripts and both native paths. Verify the existing package launcher and child, inherited timer and session values and child watch PID. Separately verify shell preparation for shared serve and exact shared watch, one resident Bun on the installed shell service path and equality of manager and state PIDs under systemd and launchd.
- [ ] 2.4b Exercise direct CLI, missing-tree bootstrap and harness invocation without a relay. Check install order, flush and broken pipe. Cover detached starts from pulse open, sessions and update restart, including forced sharing, inherited sharing and sharing off. Check the existing `o2bCommand()` forms, single detached spawn, log handling, config, session removal, timer and stand-in before startup. For a newly started watch compare the returned PID with the live process, `watch-state.json`, shared socket status and `shared_mcp.watch_started` where applicable.
- [ ] 2.4c Exercise held watch with `watch: "held"`, `takeOver: true`, matching and mismatched socket PIDs, automatic, held and stand-in cases, disabled idle exit, same-process standalone fallback on private folder or libc failure, environment cleanup and exits `0`, `75` and `78`. Cover watch status, help, extra arguments, unsupported platforms and sharing off.
- [ ] 2.4d Compare launcher, direct and bootstrap stdout, stderr and status with the base for `mcp` and `tool-call` help, `mcp shared status --json`, `mcp token list --json` and isolated token mint, list, rotate and revoke. Check one CLI fallback envelope for non-probe MCP JSON including errors, internal JSON for probes and tool calls and unchanged origins. Cover successful and failed tool calls, missing name, malformed arguments, prototype keys, decoding, CLI reach, working-folder guard and `brain_pulse` workspace handling. Invalid arguments must not load the server.
- [ ] 2.4e Extend `tests/cli/entry-lazy.test.ts` with fresh-process traces before extraction. Preserve positive controls, retain built-in specifiers as well as source paths and verify tracer coverage and compare each route with 0.7. Check the serving door alone against every heavy dependency in Decision 1. Check `--version`, `version`, `--help` and command help skip dispatch and serving. For `mcp --probe` require tools and capabilities without HTTP, stdio, shared listener or signal drain. For stdio `mcp` verify a real handshake and clean EOF with stdio loaded and HTTP absent. Check no new eager lock, libc, config, install environment, token store or pulse watch loads at each stage. Exercise HTTP and shared serving as positive controls. Compare cold start and time to first reply with the base under identical conditions.
- [ ] 2.5 Cover OpenClaw host-path disclosure, withholding and an unresolved reference. Extract `vaultPathField`, `hostPathReference` and `foldHostHome` into `src/core/runtime/vault-path-field.ts` under `core/machine`. Keep `VAULT_PATH_OUTPUT_SCHEMA` in MCP. Remove the OpenClaw MCP import. In `tests/core/architecture/vault-path-census.test.ts` change the asserted import to `import { vaultPathField } from "../core/runtime/vault-path-field.ts"` and preserve all census assertions. Require no OpenClaw dependency on `core/serving` and no serving code, `bun:ffi` or `node:child_process` in its M3 run-time reachability through re-exports or its rebuilt Node bundle. Run `bun test tests/core/architecture/vault-path-census.test.ts tests/mcp/vault-path-field.test.ts tests/cli/entry-lazy.test.ts` and the affected launcher, shared-server and transport tests.
- [ ] 2.6 Run the direction report and permanent graph assertions. Require zero core-to-entry and OpenClaw-to-MCP pairs and zero other entry-to-entry pairs outside the live Decision 1 subset. Check every remaining CLI-to-MCP pair against the exact importer, target, kind and use. Reject replacements, eager loads and new allowances. Review each removal condition across all production routes. If it holds, remove the import, active list entry and Y2 record in the same change. Record each live exception and its removal condition in 7.1 now. Complete this task when these checks, the preserved launch scenarios and the tool, command and start-up checks pass.

## 3. Remove storage imports of features

Design Decision 2 and the requirement on storage.

- [ ] 3.1 Reconcile the migration prerequisite and reclassify `brain/init-store.ts`, `brain/shared-namespace.ts`, `brain/payload-inventory.ts` and `brain/store-record-visibility.ts` in both catalogue forms as specified in Decision 2. Narrow the payload group without losing the remaining files. Verify the corrected owner of every affected endpoint and retain the original pair inventory.
- [ ] 3.2 Extract pure version comparison into `core/text`. Give storage the direct requirements reader and mandatory batch check without a module-level mutable cache. Test the lowest public append operation and both entry surfaces with allowed, exempt, frozen and blocked records, changed requirements and a mixed blocked batch. Verify refusal before clock advancement or partial append. No caller can disable the check.
- [ ] 3.3 Cover repair links, voids and mixed records in cached and uncached folds. Cover persisted setting grammar, privacy, expiry, reference resolution, withholding, identifiers, event shapes and single-line sanitisation. Include malformed input, unreadable references and a private record. Extract shared interpretations.
- [ ] 3.4 Cover recorded switch facts, live, dead and indeterminate holders, PID reuse, time bounds, cheap and exact judgements, device identity and state layout. Transfer only the recorded liveness observations to `core/machine` under the verified phase 1 contract. Compare actual pairs with the inventory from 0.7.
- [ ] 3.5 Cover partition departure with and without a board, failed cleanup and recovery. Require the topic contributor on `foldHashes`, `buildDigestBody` and `publishStateDigest` and verify streaming input selection. Verify identical digests at the same cut, older digest cases, pending data and refusal before publication when the contribution is missing.
- [ ] 3.6 Assemble location and status in `core/delivery`. Cover search available and unavailable, migration in progress, view location, cohort, relocation, topic outcome and a withheld private partition. Compare both entry results. Register any newly created planned unit in both catalogue forms.
- [ ] 3.7 Cover new and existing stores, ownership claims, signal publication, visibility, inventory and snapshot refusal. Verify a refused backup prevents removal. Exercise the corrected flat-root owners and the remaining storage contributors.
- [ ] 3.8 Interleave operations on two independent temporary stores in one process, reopen both, verify isolation and close every handle. Run stored-data and released-version upgrade suites.
- [ ] 3.9 Run storage assertions. Both `unit` and `rest` are empty under corrected ownership. Reject hidden forwarding, unclaimed new destinations, additional host access and any transfer outside the liveness contract.

## 4. Detach diagnostics

Design Decision 3 and the requirement on registered checks.

- [ ] 4.1 Capture the three original ordered check sets and eligibility from `DOCTOR_CHECKS`, `STORE_SIDE_CHECKS` and `runArchivedTreePass`. Prove with synthetic providers that an omitted, duplicated or reordered check is detected in each pass. Exercise a soft failure followed by a finding and a structural failure that propagates.
- [ ] 4.2 Assemble full vault, store-only and archived-tree registrations explicitly. Verify the archived sequence `[...STORE_RECORD_CHECKS, ...ARCHIVE_VAULT_CHECKS, ...STORE_SIDE_CHECKS, migrationCheck]` with no log scan or semantic-health pass. Verify collection before duplicate detection, semantic findings where eligible, uncertainty, trust, instruction warnings and verification counts in their original order.
- [ ] 4.3 Cover an absent root, unreadable root, missing vault and store-only installation. Verify that a read-only pass does not record seen state or perform repair.
- [ ] 4.4 Establish composition-time registration of the six installation and machine checks from Hypothesis 15. Supply their registrations independently while retaining their current physical files until the separate R1 relocation. Give vault checks resolved inputs. Assemble twice for two temporary stores and verify membership, position and isolation.
- [ ] 4.5 Separate `DIAGNOSTIC_SIGNALS`, `resolveSignal`, pure codes, naming and consent contracts into lower files. Invert the check-code dependencies and preserve the literal census rule. Run `bun test tests/core/brain/doctor-exit-census.test.ts` and the affected next-step, signal and repair tests without weakening their assertions.
- [ ] 4.5a Reclassify `core/brain/status.ts` to `core/delivery` in both catalogue forms. Preserve its implementation and exports. Verify `brain_context`, `second_brain_status` and `o2b://status` without loading the doctor implementation.
- [ ] 4.5b Replace remaining incoming dependencies with results, operations and facts from Decision 3. Cover semantic health, records, permissions, dependencies, timestamps and managed-file order, approval filtering and damaged-ledger behaviour for `lessonsBlockStates`.
- [ ] 4.6 Bind `planRepair` and `applyRepair` from `core/brain/diagnostics.ts` only at the named composition sites alongside the doctor provider. Compare `o2b brain doctor --repair` and MCP `brain_doctor` findings, exit behaviour, supplied findings, preview, refusal, consent, application and verification. Include malformed findings, unsupported repairs, withheld data and missing bindings. Run `bun test tests/core/brain.diagnostics.test.ts` with affected doctor, health, repair and entry tests.
- [ ] 4.7 Run diagnostic assertions. Report all raw `signals` pairs and verify the forbidden subset is empty. No other core owner imports the planned doctor owner. Every remaining entry dependency is a named public assembly binding. Verify no doctor door forwards the repair driver or another owner's implementation.

## 5. Reconcile the tracked records

Design Decisions 4 and 5.

- [ ] 5.1 Compare original and current graphs by exact pair. Match each original pair to its removed dependency, extracted fact, supplied operation, permitted binding, live Decision 1 exception, ownership correction or prerequisite relocation. Verify no other change of owner hides a forbidden pair.
- [ ] 5.2 Run the installed baseline shrink command. Inspect the complete difference by rule, importer and target, and by file for counted rules. Verify removal of the Y2 records for all 3 `core->cli`, 1 `openclaw->mcp` and 30 unlisted `cli->mcp` pairs. Retain only the original Y2 records for the live Decision 1 subset, with no new allowances. Verify the boundary gate passes. A second shrink run produces no difference.
- [ ] 5.3 Run the installed cycle report. Retire only cuts now satisfied. Verify every retained cut describes the combined graph and that no new forbidden cycle appears. Run `bun test tests/core/architecture/import-cycles.test.ts`.
- [ ] 5.4 Reconcile the affected catalogue rows, unit membership, flat-root groups, measured `allow`, remaining `intended`, hypotheses and both catalogue forms. Use `O2B_CATALOGUE_AID` from 0.3. Run `python3 -I "$O2B_CATALOGUE_AID" check docs/module-catalogue.json` and `python3 -I "$O2B_CATALOGUE_AID" doc docs/module-catalogue.json docs/module-catalogue.md`. Both pass. Check that an incorrect dependency list and a mismatched document row fail on temporary copies.
- [ ] 5.5 Check feature references, mock paths, source censuses and package references to extracted responsibilities. If feature references changed, run `bun run catalog:build`. Preserve the coverage of every existing census.
- [ ] 5.6 Rebuild with `bunx bun@1.4.4 run build:openclaw` using the pin of the merged CI configuration if it has changed. Check the rebuilt output against a second build in a temporary directory.
- [ ] 5.7 Reconcile the published path list in `package-files.txt` with the actual package, including new serving files and the unchanged CLI entry. Preserve optional paths and size ceilings. Run `bun run pack:check`. Use existing pack tests to confirm that a missing or extra path fails.

## 6. The gate

- [ ] 6.1 Run `bun test tests/contract/cli-surface.test.ts tests/contract/mcp-surface.test.ts tests/contract/startup-smoke.test.ts --timeout 60000`. The original snapshots and smoke exclusions are unchanged. Confirm existing synthetic cases detect a changed command, changed tool metadata and a failing module load.
- [ ] 6.2 Run merged in-process CLI and MCP verification, stored-data golden tests and upgrade tests for every supported released version. Confirm their synthetic mismatch cases reject a changed stored field and an incompatible upgrade. Use temporary copies if an additional negative case is needed.
- [ ] 6.3 Run `bun test tests/contract --timeout 60000`, installed boundary and cycle gates, graph assertions and both design measurements. Compare with 0.5 and 0.6 using Decision 4. Require zero entry direction violations outside the exact Decision 1 subset. Review each removal condition recorded in 7.1 across all production routes and confirm none holds for a remaining pair.
- [ ] 6.4 Run `bun run test`.
- [ ] 6.5 Run `bunx tsc --noEmit -p .`.
- [ ] 6.6 Run `bun run lint`.
- [ ] 6.7 Run `bun run fmt:check`.
- [ ] 6.8 Run `bun run check:paths`.
- [ ] 6.9 Run `bun run sync-plugin-mirrors:check`.
- [ ] 6.10 Run `bun run scripts/sync-version.ts --check`.
- [ ] 6.11 Run `bun run catalog:check`, `bun run link-ratchet:check`, any additional required checks installed by the merged verification toolchain.
- [ ] 6.12 Run `PATH="$PWD/scripts:$PATH" python -m unittest discover -s tests/python -v` in the CI environments on Linux and Windows. From `tests/python` with the same scripts directory on PATH, run `python -m unittest test_static_schemas -v`. Confirm `test_static_schemas_match_live_tools_list` ran against the live server on each platform. A missing or skipped case fails the gate.
- [ ] 6.13 Run `bun run scripts/test-mcp-modes.ts --mode shared` with the CI forwarder setup. Verify shared server start, forwarding, lock ownership and handover.
- [ ] 6.14 Run `bun run check:hermes-scan`.
- [ ] 6.15 Run `bun test tests/scripts/registry-install.test.ts --timeout 30000` against the reconciled package.
- [ ] 6.16 Run `openspec validate decouple-store-and-diagnostics --strict`. Compare `git status --short --untracked-files=all` and the full change against the phase allowlists and inventory. Check that recorded surfaces, golden data and release files have no difference.

## 7. Summary

- [ ] 7.1 Record initial and final pairs by class, both ownership mappings, named public bindings, transferred liveness observations, retired baseline records and cycle cuts, unchanged or remaining unrelated records, actual changed-file count and all drift from the initial measurement. Reconcile the temporary pairs and removal conditions recorded in 2.6 with the final graph.
- [ ] 7.2 Record the compatibility matrix, supported upgrade cases, generated outputs, shared-file reconciliation, each gate result and any deviation from the design with its reason. Resolve any unproved required behaviour before archive.

## Workflow follow-up

- Confirm sections 0 to 7 are complete and the implementation passed the gate. Live Decision 1 exceptions verified in 6.3 and recorded with their removal conditions in 7.1 do not block archive. Run `openspec archive decouple-store-and-diagnostics --yes`.
- Verify the archive contains this change and `openspec/specs/dependency-direction/spec.md` contains the added requirements. Run `openspec validate dependency-direction --type spec --strict`. Check that archive changed only its bookkeeping allowlist. On resume verify an existing archive instead of archiving a second time.
- After CI, inspect Windows shard measurements for every new test file. If any exceeds 5000 milliseconds, run `.github/scripts/windows-timings.sh <run-id>` once for that run and include the changed `.github/windows-test-timings.json`. Otherwise leave it unchanged.
- Inspect Linux `validate-tests` shard summaries against the preceding successful base run. If new or changed tests cause shard durations to drift apart, run `.github/scripts/linux-test-timings.sh <run-id>` and include the changed `.github/linux-test-timings.json`. Otherwise leave it unchanged.
- Use the measured run for the corresponding platform. If the shared file changed meanwhile, start with the latest base version and run the corresponding script again. Verify the resulting JSON retains unrelated entries and names existing test paths with forward slashes and exact case.
- Resolve failed tests, missing measurements and incomplete shards before adjusting timing data. No other file is in scope for this phase.
