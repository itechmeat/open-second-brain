# Tasks for cutting the remaining cycles

Work in order. The lane has seven groups (design Decision 4). A group lands as one or more parts, each a pull request near 70 to 90 changed files with its own acceptance. Each part starts only after the previous one has merged. The first part starts only after `decouple-storage-and-diagnostics` and `store-door` have merged. Read the corresponding design decision and requirement before each section. Run section 0 at the start of every part and section 8 at its end. Tick each box as soon as its evidence is complete. Where a group has several parts, tick a box once every part it covers has merged. Resume from the first open box and keep correct partial work.

Run every new rejection test to its intended failure before changing the implementation. Run a compatibility test green on the old implementation before changing it. Keep existing tests and assertions when adapting call sites. The one assertion this lane replaces is named in design Decision 5. Keep snapshots, golden data, release files, dependencies, verification commands and exclusions unchanged. Use temporary trees and temporary worktrees for adverse cases. Never edit tracked code or recorded expectations to show a failure.

For Unix tests use the isolated environment in the design of the archived `decouple-store-and-diagnostics` change. On Windows use equivalent fresh home, application data and XDG directories with `CI=true` and Open Second Brain variables unset.

Use the measurement program in design "What remains", `bun run boundaries:cycles -- --json`, `bun run boundaries:report -- --json` and `scripts/boundaries/graph.ts`. Run `bun run boundaries:update -- --base origin/main` then `bun run boundaries:check -- --base origin/main`. A second update must be clean. Never hand-edit a record.

Set `O2B_CATALOGUE_AID=openspec/changes/archive/2026-12-13-module-catalogue/measure.py`. Run `python3 -I "$O2B_CATALOGUE_AID" check docs/module-catalogue.json` and `python3 -I "$O2B_CATALOGUE_AID" doc docs/module-catalogue.json docs/module-catalogue.md`. Recompute measured `allow` and residual `intended` together. A forbidden direction never becomes an allowed dependency.

Use `bun test tests/helpers/in-process-cli.test.ts tests/helpers/in-process-mcp.test.ts` for the harness. Use `bun test tests/contract --timeout 60000` for surfaces, start-up, stored golden data and released stores, including every supported upgrade (currently 2.0.1, 2.2.0, 2.6.1 and 2.6.4).

## Phases and what each may change

| Phase | Deliverables it may create or change | Bookkeeping it may change |
| --- | --- | --- |
| Groups 1 to 6, each part | The allowlist below for the owners and units of that part | Ticks in this file |
| Group 7 | The dormant upward shims whose condition holds, their records, exceptions and held proposals, and the references R5 names | Ticks in this file |
| Archive, with the last part | None | The move of this change to `openspec/changes/archive/<date>-cut-remaining-cycles/` and the accumulated `openspec/specs/dependency-direction/spec.md` |
| After CI | Only the timing files under the conditions in Workflow follow-up | None |

### Implementation allowlist

1. Under `src/`, the importing files of the closing edges whose importing owner or unit belongs to the part, the importing files of the residual-cycle edges design Decision 1 assigns to the part, and the importing files of the edges design Decision 1 item 4 assigns to the part, whatever group their owner belongs to. Also the files that receive a moved fact, and the file a moved fact leaves, for the import and re-export of that fact only. Also the direct callers that must now supply a value or an operation, up to the host or entry code that supplies it. In the part that completes `core/search`, also the new `src/core/search/feedback-capture.ts` and `src/core/search/index-repair.ts`, `src/core/search/self-heal.ts` for the declarations that move to `index-repair.ts` and their named re-export, and `src/core/search/visibility-surface-registry.ts` for the one reason text that names the capture file. In the parts of the carrier and the part that completes `core/search`, also `src/core/search/types.ts` and `src/core/search/search.ts` for the reindex-start option and its hand-over, and the `search()` call sites of design Decision 2, class 3, with their callers up to entry code, for that input only. New files go only into existing unit directories or into a planned root registered in both catalogue forms. No new flat-root file.
2. `src/core/paths/`, including its door and `module.json`, for the configuration split in group 1. The doors and `module.json` files of other declared modules only when their exported names or actual dependencies change.
3. Never a launch route: `bin/`, the command scripts, `scripts/_shared-forward.sh`, `native/forward/o2b-forward.c`, `src/cli/main.ts` and `src/cli/deps-bootstrap.ts`. Files under `src/core/store-engine/` and the storage files of the store door only for the moved facts of design Decision 6, within the store door's checks.
4. Tests of the changed files, the test files that call `search()` and one shared helper under `tests/helpers/` for the reindex-start input only, `tests/core/architecture/module-cycles.test.ts` and, from the part that completes `core/search` on, `tests/core/architecture/search-cycles.test.ts`. `tests/core/architecture/import-cycles.test.ts` only for the replacement design Decision 5 names. The census tests and their tables only where a site moves.
5. `boundaries/cycle-cuts.jsonl`, `boundaries/recorded.txt` and `boundaries/baseline/` through the update only. Also `docs/module-catalogue.json` and `docs/module-catalogue.md`, `package-files.txt` and `openclaw/index.js` regenerated, `docs/catalog/` area files with `docs/catalog/INDEX.md` when references change, and the rows of `docs/modules/core/store-remainder.md` for files whose exports the part changes.

## 0. Evidence at the start of every part

- [ ] 0.1 Confirm the change name, the branch, the merged base, the group and the part. Confirm which earlier parts have merged and that the store door has merged. Read the merged store door's design, its engine declaration and `docs/modules/core/store-remainder.md`.
- [ ] 0.2 Run the measurement program, the cycles form and the report on the merged base. Save the output outside the checkout. List the closing edges, unlisted proposals, shim proposals and dropping edges of the part's owners, the closing edges of every owner outside the finished set, and every file cycle of the `all` set outside the run-time cycles. Remove every closing edge and every exception edge from the graph and list the residual cycles with their lowest module. On the reduced graph, list the proposals the exception edges alone hold (design Decision 1).
- [ ] 0.3 Forecast the changed files as Decision 4 states. For the first part, run the pilot of ten importing files or use the ratio 3.08, and record which. Add callers beyond the importing files by name: for the parts of the carrier of design Decision 2, class 3, the `search()` call sites, their callers up to entry code and the test files that call `search()`. Cut the part, record its owner set, its units and the forecast.
- [ ] 0.4 Run `bun install --frozen-lockfile`. Record the affected paths before editing. Reconcile them against the combined diff at the end.

## 1. Group 1: kernel, policy, host facts, the lazy loads of the command line, configuration split and the assertion

- [ ] 1.1 Write `tests/core/architecture/module-cycles.test.ts` with the records and assertions of design Decision 5. Write `ORDER`, `EXCEPTIONS`, `HELD_BY_SHIMS` and `UNLISTED` from the program's output on the base, the last two by level, importing file and target: both shim exceptions and every storage-to-machine edge, each with its date and end condition from the closed list of Decision 3, and the mark `unlisted` where the cut list does not hold it. Put only the storage row, matched by its layer, into `FINISHED`. Run every synthetic case of Decision 5 and observe each intended failure. Run it on the real tree.
- [ ] 1.2 Characterise configuration resolution for every key that a caller of this lane reads: file, environment overrides, invalid values, secret references and the platform directory roots. Run on the old implementation first.
- [ ] 1.3 Create the portable configuration files under `src/core/paths/` and export them by name through the door. They import only declared kernel doors. Add each door they use to `allow` and to the row in both catalogue forms, and add no `exceptions` entry. Move a needed pure type or validator of an undeclared flat-root file into `src/core/paths/` or `src/core/text/` with a downward re-export. Lower the groups of names `core/config.ts` takes from storage and domain modules, or take them out of the configuration contract. The dual-write names stay with `core/config.ts`. Keep the readers in `core/config.ts` and `core/platform-dirs.ts`. Confirm that `src/core/paths/module.json` is valid under M1 and M2 and that no process state is read.
- [ ] 1.4 Cut the closing edges of `core/fs`, `core/text`, `core/integrity`, `core/paths` and `core/egress` by Decision 2. Give `STORE_VAULT_DIR` and `isPathInside` an owner in a kernel door the engine allows, as Decision 6 states. Confirm that the store door's reach, inventory and census checks pass. Move the environment resolver of `core/brain/text/neutralize-markdown.ts` to host code. Hand the resolved mode as a required input to its five callers in `core/sources` and `core/brain/doctor`. Cover each caller's route from its entry with and without the override.
- [ ] 1.5 Cut the closing edges of `core/brain/policy`. Give the host facts that `core/runtime/host-facts.ts` takes from `core/brain/sessions` a lower owner.
- [ ] 1.6 Cut the 13 file-level back references in `cli`. Run the fresh-process traces of the first change, `bun test tests/cli/entry-lazy.test.ts` and both shared-mode commands of the isolated environment.
- [ ] 1.7 Cut any residual-cycle edges Decision 1 assigns to this group. Add the completed owners to `FINISHED`. Show the negative control of Decision 4 on a temporary worktree. Show that the selector picks the test for a source-only change, as Decision 5 describes.
- [ ] 1.8 Run the acceptance of Decision 4 and section 8 for every part of this group.

## 2. Group 2: secrets, audit and the decision model

- [ ] 2.1 Cut the closing edges of `core/brain/secrets`. Supply owner protection to the custody files as a required interface. Cover the Windows protection path, the warning behaviour and a missing interface. Cut both edges of `core/secret-resolver.ts` to `core/config.ts` as Decision 2 states. Keep the install before configuration use and launch resolution on every route that loads the resolver. Compare OpenClaw M3 reach and the bundle's `node:child_process` imports with the base.
- [ ] 2.2 Cut the closing edges of `core/audit`, including the attestation signing import of owner protection.
- [ ] 2.3 Cut every closing edge of `core/decision-model` in place as Decision 2 states. Lower the pure bodies of the two search helpers to `core/egress` with kernel-owned types, or to `core/decision-model`. Invert the five use reports, `reports/index.ts`, `thresholds-fit.ts` and `eval/grade.ts` so that `src/cli/decision-model.ts` supplies the reads of their subjects. Move no file.
- [ ] 2.4 Cut any residual-cycle edges assigned to this group. Extend `FINISHED` and run the acceptance of Decision 4 and section 8 for every part.

## 3. Group 3: claims, then rules

- [ ] 3.1 Cut the closing edges of `core/claims` in the first part.
- [ ] 3.2 Cut the closing edges of `core/rules` in the following part or parts, split by unit where the forecast requires. Keep the tombstone and supersede protocol behaviour and its tier 2 tests unchanged.
- [ ] 3.3 Cut any residual-cycle edges assigned to this group. Extend `FINISHED` per completed owner and run the acceptance of Decision 4 and section 8 for every part.

## 4. Group 4: notes, sources, portability and the link graph

- [ ] 4.1 Cut the closing edges of `core/brain/notes`, `core/sources`, `core/brain/portability` and `core/brain/link-graph`.
- [ ] 4.2 Cut the import from `core/sources` to `core/brain/link-graph` that the storage exceptions hold (`core/brain/capture/inbox-drain.ts` to `core/brain/link-graph/hub-candidates.ts` in the projection), or any edge the program now shows in its place. Assertion item 3 of Decision 5 shows that no proposal of a finished owner stays held by exception edges alone.
- [ ] 4.3 Cut any residual-cycle edges assigned to this group. Extend `FINISHED` and run the acceptance of Decision 4 and section 8 for every part.

## 5. Group 5: search, store migration and the daily pass

- [ ] 5.1 Cut the closing edges of `core/search` at both levels, through tasks 5.1a to 5.1f. The carrier of class 3 lands first, in parts of its own, as design Decision 4 states. Cut the four file-level back references and the module-level edges together. Cut `core/search/pipeline/store-open.ts` to `core/maintenance/ensure-current.ts` once: the reindex start reaches the search pipeline from host code. Cut the three internal file-level entries by the techniques of design Decision 2, "The internal search cycle". Cut no type-only edge inside search. At task 0.2 of the part, also run the search measurement program of that section, list the internal edges still present (three expected) and the type-only edges inside the cycles, and record each internal edge already gone, which is not cut again. Run the fresh-process traces and the start-up smoke.
- [ ] 5.1a Write `tests/core/architecture/search-cycles.test.ts` as design Decision 5 states, with its floors and synthetic cases. Run it on the merged base and observe the failure that names the cycles task 0.2 listed.
- [ ] 5.1b Characterise the background-build check on the old implementation: own overrides keep the build in the search, a throwing child resolution gives no target, and an equal shape starts the child once for concurrent searches of one shape.
- [ ] 5.1c Class 1: split `captureRecallFeedback` into the lower function in `src/core/search/feedback.ts` and the new `src/core/search/feedback-capture.ts`, with the lazy load of `search.ts` kept. Re-export it from `index.ts` by name. Move the import of `tests/core/search/feedback-spend-gate.test.ts` and the reason text of `src/core/search/visibility-surface-registry.ts`. Run `bun test tests/core/search/feedback.test.ts tests/core/search/feedback-spend-gate.test.ts tests/mcp/recall-feedback-tool.test.ts tests/core/architecture/visibility-surface-census.test.ts tests/core/architecture/write-site-census.test.ts tests/core/architecture/brain-literal-census.test.ts`.
- [ ] 5.1d Class 2: move the upgrade decisions verbatim to the new `src/core/search/index-repair.ts`, re-export them from `self-heal.ts` by name and point the lazy load of `indexStatus` at the new file. Confirm that `self-heal.ts` and `entity-refresh.ts` hold no top-level statement with an effect. Run `bun test tests/core/search/self-heal.test.ts tests/core/search/self-heal-keeps-embeddings.test.ts tests/core/search/index-repair-plan.test.ts tests/core/search/store-open-locked-upgrade.test.ts tests/core/search/indexer.test.ts`.
- [ ] 5.1e Class 3: hand `store-open.ts` the reindex-start input from host code with its required members: the reindex start, the default configuration path and the configuration the started child resolves. Host code implements them with `startSelfHealReindex`, `defaultConfigPath` and `resolveSearchConfig` from the search door, in code the route already loads, each loading its module lazily when first called. The carrier is the member `backgroundBuild` of `SearchOptions` whenever `selfHeal` is not `false`, which `search.ts` hands to `openReadOrSelfHeal` with `serveBuilding`. In the parts of the carrier, before the part that completes `core/search`, add the member as optional with the old lazy loads kept for its absence, thread it through the `search()` call sites of design Decision 2 and their callers up to entry code, and make the test files that call `search()` pass the input through one shared helper. In the part that completes `core/search`, make the member required and remove the lazy loads of `ensure-current.ts`, `src/core/config.ts` and `index.ts` from `store-open.ts`. Show that a search reaching the background build without the input fails before any start. Run task 5.1b again and `bun test tests/core/search/first-search-background-build.test.ts tests/core/search/config.test.ts` in every part of the carrier and in that part, and compare the fresh-process traces with the base. Skip the configuration field with a note when task 0.2 found the edge to `index.ts` gone.
- [ ] 5.1f Run the search measurement program and confirm 0 cycles in every edge set and that the type-only edges left the cycle without a cut. Run the search acceptance of design Decision 4 on the head, and both of its known violations on a temporary worktree of the head, and observe each failure it names.
- [ ] 5.2 Cut the closing edges of `core/store-migration`. Keep liveness and identity probes as the third change left them.
- [ ] 5.3 Cut the closing edges of `core/dream`, including `core/brain/dream-types.ts` to `core/board/dream-step.ts`. The entry units hand the board, topic and view steps to the pass as a list. Cover the order of the steps and a failing step.
- [ ] 5.4 In the part after which `importCycles` over the deferred graph of `src/` is empty, replace the assertion of `tests/core/architecture/import-cycles.test.ts` as Decision 5 states. First observe the old assertion fail on that tree. Then show that the synthetic case fails when deferred imports are counted as static ones.
- [ ] 5.5 Cut any residual-cycle edges assigned to this group. Extend `FINISHED` and run the acceptance of Decision 4 and section 8 for every part.

## 6. Group 6: topics to delivery, the residual cycles and the final form

- [ ] 6.1 Cut the closing edges of `core/topics`, `core/commitments`, `core/board`, `core/pulse`, `core/surface`, `core/upkeep`, `core/repairs` and `core/delivery`. The view asks topics and the board. The pulse page service receives the view operations from the command that starts it.
- [ ] 6.2 Cut every residual cycle that remains, by the rule of Decision 1, whatever group the lowest module belongs to, including owners in no group such as `core/view` and `core/brain/sessions`. Then cut every proposal the program still shows that no exception covers or holds.
- [ ] 6.3 Switch the assertion to its final form. Remove from `UNLISTED` and `HELD_BY_SHIMS` every pair that is gone. Show that a new storage import of `core/machine` fails on a temporary worktree.
- [ ] 6.4 Confirm `bun run boundaries:cycles -- --json | jq '[.fileCycles[]] | map(length) | add'` prints 0. Confirm that the remaining module cycles disappear once the exception edges are removed.
- [ ] 6.5 Run the acceptance of Decision 4 and section 8 for every part.

## 7. Group 7: removal of the dormant upward shims

- [ ] 7.1 For each shim exception, confirm that no source file, test or open pull request imports the old path.
- [ ] 7.2 When no shim qualifies, skip this task with a note: write no plan, run no removal and keep both exceptions. Otherwise write a derived plan in a temporary directory outside the checkout, as Decision 4 states. Run `bun scripts/relocate.ts remove --plan <derived plan> --dry-run` and confirm it names exactly the qualifying shims. Run it without `--dry-run`. Remove their exceptions and held proposals from the assertion, update R5 references and run the update.
- [ ] 7.3 Confirm that the proposals the removed shims held are gone. Name every shim kept and the source file, test or open pull request that imports it.
- [ ] 7.4 Run section 8.

## 8. Gates for every part

- [ ] 8.1 Run the harness and contract commands above with unchanged snapshots and exclusions. Confirm their negative controls.
- [ ] 8.2 Run `bun test tests/core/architecture/module-cycles.test.ts tests/core/architecture/import-cycles.test.ts tests/core/architecture/dependency-direction.test.ts tests/scripts`, with `tests/core/architecture/search-cycles.test.ts` added once it exists.
- [ ] 8.3 Run `bunx tsc --noEmit -p .`, `bun run lint`, `bun run fmt:check` and `bun run check:paths`.
- [ ] 8.4 Run `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check`, `bun run catalog:check` and `bun run link-ratchet:check`.
- [ ] 8.5 Run both catalogue aid commands. Show that an incorrect dependency list and a mismatched document row fail on temporary copies.
- [ ] 8.6 Rebuild with `bunx bun@1.4.4 run build:openclaw`, using the pin of the merged CI configuration. Compare the result with a second build in a temporary directory. Compare its run-time reach with the base and reject any new `node:child_process`, `bun:ffi` or `core/serving` path. Run `bun test tests/openclaw/bundle-node.test.ts`.
- [ ] 8.7 Run `bun run scripts/pack-manifest.ts --write` if the source list changed, then `bun run pack:check` and `bun test tests/scripts/registry-install.test.ts --timeout 30000`.
- [ ] 8.8 Run `PATH="$PWD/scripts:$PATH" python -m unittest discover -s tests/python -v` and `bun run check:hermes-scan`. Confirm that the live schema case ran.
- [ ] 8.9 Run `bun run scripts/test-mcp-modes.ts --mode shared` with the CI forwarder setup.
- [ ] 8.10 Run the store door's inventory and reach tests. Run `openspec validate cut-remaining-cycles --strict`. Compare the full diff and the untracked files with the allowlist.
- [ ] 8.11 Record the measured closing edges per owner, the residual cycles, listed and unlisted totals, the actual changed files and ratio, the exceptions recorded or removed, and any deviation from the forecast.

## Workflow follow-up

- Archive with the last part of the lane: run `openspec archive cut-remaining-cycles --yes`. Verify the archive and the accumulated `openspec/specs/dependency-direction/spec.md` with `openspec validate dependency-direction --type spec --strict`. On resume, verify an existing archive instead of archiving twice.
- After CI, inspect the Windows shard measurements for every new test file. If any exceeds 5000 milliseconds, run `.github/scripts/windows-timings.sh <run-id>` once and commit the new run file under `.github/test-timings/windows/`.
- Inspect the Linux `validate-tests` shard measurements for every new test file in the same way. If any exceeds 5000 milliseconds, run `.github/scripts/linux-timings.sh <run-id>` once and commit the new run file under `.github/test-timings/linux/`.
- Verify that each new run file names existing test paths with forward slashes and exact case. Never edit the starting maps or a run file by hand. Resolve failed tests and incomplete shards before adjusting timing data.
