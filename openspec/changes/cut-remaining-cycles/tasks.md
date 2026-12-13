# Tasks for cutting the remaining cycles

Work in order. Each pull request of design Decision 4 starts only after the previous one has merged, and after `decouple-storage-and-diagnostics` for the first. Read the corresponding design decision and requirement before each section. Tick each box as soon as its evidence is complete. Resume from the first open box and keep correct partial work.

Run every new rejection test to its intended failure before changing the implementation. Run a compatibility test green on the old implementation before changing it. Keep existing tests and assertions when adapting call sites. Keep snapshots, golden data, release files, dependencies, verification commands and exclusions unchanged. Use temporary trees and temporary worktrees for adverse cases. Never edit tracked code or recorded expectations to show a failure.

For Unix tests use the isolated environment in the design of the archived `decouple-store-and-diagnostics` change. On Windows use equivalent fresh home, application data and XDG directories with `CI=true` and Open Second Brain variables unset.

Use the measurement program in design "What remains", `bun run boundaries:cycles -- --json`, `bun run boundaries:report -- --json` and `scripts/boundaries/graph.ts`. Run `bun run boundaries:update -- --base origin/main` then `bun run boundaries:check -- --base origin/main`. A second update must be clean. Never hand-edit a record.

Set `O2B_CATALOGUE_AID=openspec/changes/archive/2026-12-13-module-catalogue/measure.py`. Run `python3 -I "$O2B_CATALOGUE_AID" check docs/module-catalogue.json` and `python3 -I "$O2B_CATALOGUE_AID" doc docs/module-catalogue.json docs/module-catalogue.md`. Recompute measured `allow` and residual `intended` together. A forbidden direction never becomes an allowed dependency.

Use `bun test tests/helpers/in-process-cli.test.ts tests/helpers/in-process-mcp.test.ts` for the harness. Use `bun test tests/contract --timeout 60000` for surfaces, start-up, stored golden data and released stores, including every supported upgrade (currently 2.0.1, 2.2.0, 2.6.1 and 2.6.4).

## Phases and what each may change

| Phase | Deliverables it may create or change | Bookkeeping it may change |
| --- | --- | --- |
| Pull requests 1 to 6 | The allowlist below for the owners of that pull request | Ticks in this file |
| Pull request 7 | The two dormant upward shims, their records and exceptions, and the references R5 names | Ticks in this file |
| Archive, with the last pull request | None | The move of this change to `openspec/changes/archive/<date>-cut-remaining-cycles/` and the accumulated `openspec/specs/dependency-direction/spec.md` |
| After CI | Only the timing files under the conditions in Workflow follow-up | None |

### Implementation allowlist

1. Under `src/`, the importing files of the closing edges whose importing owner belongs to the pull request. Also the files that receive a moved fact, and the direct callers that must now supply a value or an operation, up to the host or entry code that supplies it. New files go only into existing unit directories or into a planned root registered in both catalogue forms. No new flat-root file.
2. `src/core/paths/`, including its door and `module.json`, for the configuration split in pull request 1. The doors and `module.json` files of other declared modules only when their exported names or actual dependencies change.
3. Never a path on the store door's allowlist before the store door merges (design Decision 6). Never a launch route: `bin/`, the command scripts, `scripts/_shared-forward.sh`, `native/forward/o2b-forward.c`, `src/cli/main.ts` and `src/cli/deps-bootstrap.ts`.
4. Tests of the changed files and `tests/core/architecture/module-cycles.test.ts`. The census tests and their tables only where a site moves.
5. `boundaries/cycle-cuts.jsonl`, `boundaries/recorded.txt` and `boundaries/baseline/` through the update only. Also `docs/module-catalogue.json` and `docs/module-catalogue.md`, `package-files.txt` and `openclaw/index.js` regenerated, and `docs/catalog/` area files with `docs/catalog/INDEX.md` when references change.

## 0. Evidence at the start of every pull request

- [ ] 0.1 Confirm the change name, the branch and the merged base. Confirm which earlier lane pull requests have merged and whether the store door has merged. Read the current allowlist of the store door's design.
- [ ] 0.2 Run the measurement program, the cycles form and the report on the merged base. Save the output outside the checkout. List the closing edges, unlisted proposals, shim proposals and dropping edges of the pull request's owners. List every closing edge whose cut would need a store door path.
- [ ] 0.3 Forecast the changed files as Decision 4 states and re-balance the group if needed. Record the final owner set and the forecast.
- [ ] 0.4 Run `bun install --frozen-lockfile`. Record the affected paths before editing. Reconcile them against the combined diff at the end.

## 1. Pull request 1: kernel, policy, host facts, lazy loads, configuration split and the assertion

- [ ] 1.1 Write `tests/core/architecture/module-cycles.test.ts` with the synthetic cases of Decision 5 and `FINISHED` empty. Run it on synthetic trees and observe each intended failure. Run it on the real tree.
- [ ] 1.2 Characterise configuration resolution for every key that a caller of this lane reads: file, environment overrides, invalid values, secret references and the platform directory roots. Run on the old implementation first.
- [ ] 1.3 Create the portable configuration files under `src/core/paths/` and export them by name through the door. Lower the five groups of names `core/config.ts` takes from storage and domain modules, or take them out of the configuration contract. Keep the readers in `core/config.ts` and `core/platform-dirs.ts`. Confirm that `src/core/paths/module.json` is still valid and that no process state is read.
- [ ] 1.4 Cut the closing edges of `core/fs`, `core/text`, `core/integrity`, `core/paths` and `core/egress` by Decision 2. Move the environment resolver of `core/brain/text/neutralize-markdown.ts` to host code.
- [ ] 1.5 Cut the closing edges of `core/brain/policy`. Give the host facts that `core/runtime/host-facts.ts` takes from `core/brain/sessions` a lower owner.
- [ ] 1.6 Cut the file-level back references in `cli` and `core/search`. Run the fresh-process traces of the first change, `bun test tests/cli/entry-lazy.test.ts` and both shared-mode commands of the isolated environment.
- [ ] 1.7 Add the owners of this pull request to `FINISHED`. Show the negative control of Decision 4 on a temporary worktree. Show that the selector picks the test for a source-only change, as Decision 5 describes.
- [ ] 1.8 Run the acceptance of Decision 4 and section 8.

## 2. Pull request 2: secrets, audit and the decision model

- [ ] 2.1 Cut the closing edges of `core/brain/secrets`. Supply owner protection to the custody files as a required interface. Cover the Windows protection path, the warning behaviour and a missing interface. Record the exception for the owner-protection shim with its date and condition.
- [ ] 2.2 Cut the closing edges of `core/audit`, including the attestation signing import of owner protection.
- [ ] 2.3 Cut the closing edges of `core/decision-model`. Settle the two helpers and the two use reports as Direction 4 and Hypothesis 5 state, without moving a file.
- [ ] 2.4 Extend `FINISHED` and run the acceptance of Decision 4 and section 8.

## 3. Pull request 3: claims and rules

- [ ] 3.1 Cut the closing edges of `core/claims`.
- [ ] 3.2 Cut the closing edges of `core/rules`. Keep the tombstone and supersede protocol behaviour and its tier 2 tests unchanged.
- [ ] 3.3 Extend `FINISHED` and run the acceptance of Decision 4 and section 8.

## 4. Pull request 4: notes, sources, portability and the link graph

- [ ] 4.1 Cut the closing edges of `core/brain/notes`, `core/sources`, `core/brain/portability` and `core/brain/link-graph`.
- [ ] 4.2 Cut the import from `core/sources` to `core/brain/link-graph` that the storage exceptions hold, or any edge the program now shows in its place.
- [ ] 4.3 Extend `FINISHED` and run the acceptance of Decision 4 and section 8.

## 5. Pull request 5: search, store migration and the daily pass

- [ ] 5.1 Cut the closing edges of `core/search`. The reindex start reaches the search pipeline from host code.
- [ ] 5.2 Cut the closing edges of `core/store-migration`. Keep liveness and identity probes as the third change left them.
- [ ] 5.3 Cut the closing edges of `core/dream`. The entry units hand the board, topic and view steps to the pass as a list. Cover the order of the steps and a failing step.
- [ ] 5.4 Extend `FINISHED` and run the acceptance of Decision 4 and section 8.

## 6. Pull request 6: topics to delivery and the final form

- [ ] 6.1 Cut the closing edges of `core/topics`, `core/commitments`, `core/board`, `core/pulse`, `core/surface`, `core/upkeep`, `core/repairs` and `core/delivery`. The view asks topics and the board. The pulse page service receives the view operations from the command that starts it.
- [ ] 6.2 Cut every proposal the program still shows that no exception covers or holds, by the rule of Decision 1.
- [ ] 6.3 Record the storage-to-machine exceptions from the program's output on this tree, each with its date and end condition. Switch the assertion to its final form. Show that a new storage import of `core/machine` fails on a temporary worktree.
- [ ] 6.4 Confirm `bun run boundaries:cycles -- --json | jq '[.fileCycles[]] | map(length) | add'` prints 0. Confirm that the remaining module cycles disappear once the exception edges are removed.
- [ ] 6.5 Run the acceptance of Decision 4 and section 8.

## 7. Pull request 7: removal of the dormant upward shims

- [ ] 7.1 For each shim exception, confirm that no source file, test or open pull request imports the old path.
- [ ] 7.2 Remove each shim whose condition holds with `bun scripts/relocate.ts remove --plan <plan>` on the archived relocation plan, limited to those paths. Remove their exceptions, update R5 references and run the update.
- [ ] 7.3 Confirm that the proposals the removed shims held are gone. Name every shim kept and the open pull request that imports it.
- [ ] 7.4 Run section 8.

## 8. Gates for every pull request

- [ ] 8.1 Run the harness and contract commands above with unchanged snapshots and exclusions. Confirm their negative controls.
- [ ] 8.2 Run `bun test tests/core/architecture/module-cycles.test.ts tests/core/architecture/import-cycles.test.ts tests/core/architecture/dependency-direction.test.ts tests/scripts`.
- [ ] 8.3 Run `bunx tsc --noEmit -p .`, `bun run lint`, `bun run fmt:check` and `bun run check:paths`.
- [ ] 8.4 Run `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check`, `bun run catalog:check` and `bun run link-ratchet:check`.
- [ ] 8.5 Run both catalogue aid commands. Show that an incorrect dependency list and a mismatched document row fail on temporary copies.
- [ ] 8.6 Rebuild with `bunx bun@1.4.4 run build:openclaw`, using the pin of the merged CI configuration. Compare the result with a second build in a temporary directory. Compare its run-time reach with the base and reject any new `node:child_process`, `bun:ffi` or `core/serving` path.
- [ ] 8.7 Run `bun run scripts/pack-manifest.ts --write` if the source list changed, then `bun run pack:check` and `bun test tests/scripts/registry-install.test.ts --timeout 30000`.
- [ ] 8.8 Run `PATH="$PWD/scripts:$PATH" python -m unittest discover -s tests/python -v` and `bun run check:hermes-scan`. Confirm that the live schema case ran.
- [ ] 8.9 Run `bun run scripts/test-mcp-modes.ts --mode shared` with the CI forwarder setup.
- [ ] 8.10 Run `openspec validate cut-remaining-cycles --strict`. Compare the full diff and the untracked files with the allowlist.
- [ ] 8.11 Record the measured closing edges, listed and unlisted totals, the actual changed files, the exceptions recorded or removed, and any deviation from the forecast.

## Workflow follow-up

- Archive with the last pull request of the lane: run `openspec archive cut-remaining-cycles --yes`. Verify the archive and the accumulated `openspec/specs/dependency-direction/spec.md` with `openspec validate dependency-direction --type spec --strict`. On resume, verify an existing archive instead of archiving twice.
- After CI, inspect the Windows shard measurements for every new test file. If any exceeds 5000 milliseconds, run `.github/scripts/windows-timings.sh <run-id>` once and include the changed `.github/windows-test-timings.json`.
- Inspect the Linux `validate-tests` shard summaries against the preceding successful base run. If they drift apart, run `.github/scripts/linux-timings.sh <run-id>` and include the changed `.github/linux-test-timings.json`.
- Verify that the resulting JSON keeps unrelated entries and names existing test paths with forward slashes and exact case. Resolve failed tests and incomplete shards before adjusting timing data.
