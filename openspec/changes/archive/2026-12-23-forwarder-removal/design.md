# Design

M marks a figure measured on the tree of `store-engine-release`, P a forecast on the merged graphs of the open changes. The merged base decides, and the figures are taken again there.

## Decision 1. What happens to each forwarding file

36 pure forwarders and 11 shims exist today (M). 11 of the forwarders end with their own door changes: the state destination of the board, the errors of policy, the requirement gate, the owner-only copy, two freshness trends, the version comparison of install, and four of the view. 25 forwarders and 11 shims are left (P).

| Files | Importers (P) | Where the importers went |
| --- | --- | --- |
| `graph/transport-reach`, `graph/visibility`, `graph/privacy-markers`, `graph/agent-scope` | 379, 85, 20, 15 | The paths door |
| `agent-identity`, `brain/claude-memory-plan`, `brain/claude-memory-render`, `brain/secrets/owner-protection`, `brain/sessions/head`, `brain/policy/permissions/resolve`, `brain/policy/recoverability`, `rules/gates/recoverability`, `rules/scoped-rule-axis` | 27, 3, 4, 20, 8, 8, 2, 11, 2 | The paths door |
| `claims/schema-vocab` | 6 | The paths and text doors |
| `brain/session-scope`, `brain/policy/write-refusal-exit`, `sources/provenance/trust-order` | 2, 1, 1 | The text door |
| `project-history/git/repo-root` | 1 | The door of `core/fs` |
| `rules/scoped-rule-key`, `search/recall-budget`, `store/legacy-kept` | 8, 7, 2 | The declaring file, which lies in no declared module |
| `brain/policy/rule-caps`, `store/torn-line` | 0, 0 | None |
| Shims `brain/time`, `brain/note-path` | 72, 2 | The paths door |
| The other nine shims | 0 | None |
| **Stays:** `brain/policy/config-exports` | 99 | 53 load points would gain files through the policy door |
| **Stays:** `brain/temporal/render/activity-line` | 3 | 4 points would gain files through the search door |
| **Stays:** the forward in `upkeep/maintenance/journal` | 4 | 3 points would gain the search door |

About 53 files with statements of their own also forward a door name (P). They lose the forward where nobody imports it, and stay.

The barrel `src/core/brain/index.ts` ends too; its two test importers left it in `door-names-and-rewrite-tool`.

**The result.** 29 files are removed. Four files of the table stay beside the three above, because the rewrite kept a statement that needs them: `brain/policy/permissions/resolve`, `brain/sessions/head` and `rules/gates/recoverability` for one import across a boundary each, `rules/scoped-rule-key` for five imports that would load more.

**What the register holds.** The register `docs/modules/forwarding-paths.md` has a row for each path the `doors` command, run without `--by-load-points`, lists as a shim, a forwarder or a mixed forwarder: 17 rows, all of them files with code of their own. That run lists a file outside every declared module that forwards a name from a door. With `--by-load-points` the command uses the same words more widely, for any such file that passes on a name, also without a door. A file of a declared module that hands names to the opener groups of that module is part of how the module is built, not a detour for an importer, so it needs no row.

**Open work, without a promise.** Further files forward names and have no row, in two groups measured on the tree after the removal:

- 83 files, among them the seven above that stay. Some hand names on for the opener groups of their own module. Others forward a name of another module, from inside a declared module or from a file behind a door.
- 58 more files outside every declared module, such as `src/cli/helpers.ts`, that pass on a name with no door in between. Only the run with `--by-load-points` shows them.

Nobody has judged them one by one, no change is planned for them, and the register says nothing about them.

**A path that came back.** Work that merges after the rewrite can take an old path again. So the preview of the rewrite runs first on the tree the removal starts from and has to propose nothing. If it proposes something, the rewrite runs again in a commit of its own.

## Decision 2. The format names move into the engine

The declarations of the 28 names and `STORE_RECORD_KINDS` move from `core/store/constants.ts` into `store-engine/format-names.ts`, which until then re-exports them. `FOLD_RECORD_KINDS` also lists kinds of features, so it goes to `core/store/format-doc.ts`. Setting keys, record kinds of features, `DAY_MS` and the expiration field stay in `constants.ts`: behind the engine's door, a hook that reads one key would load the engine.

**One exception stays.** The engine reads the text of the format document from `core/store/format-doc-text.ts`. This file does not lie in a flat root, and moving it with `FORMAT.md` changes a lookup by own place, the package list and four places that build the path from parts. It stays, with the condition that the file is claimed into the engine.

## Decision 3. Owners before places

[owners.md](owners.md) gives the owner of every file. Five owners that existed change, because the imports show another subject: `dedup-hash.ts` from integrity to paths, `log-chain.ts` and `log-days.ts` from the store engine to audit, `pack-stamp.ts` from portability to paths, `payload-json.ts` from the store engine to text. 61 files gain an owner (M). `brain/index.ts` gets none, since it ends.

Four files needed a decision:

| File | Owner | Reason |
| --- | --- | --- |
| `sdk.ts`, the facade `createBrain` | `core/serving` | It opens every module. In the row of the configuration it ties all of them to the cycle of that row. A row of its own as a composition unit is not possible: the check of the catalogue permits exactly `cli`, `mcp` and `openclaw` there |
| `manifest.ts` | `core/brain/notes` | After the split only the manual template and the display name of a vault are left |
| `intent-review.ts` | `core/rules` | It reviews rules against intentions, and its imports point there |
| `exact-state.ts` | `core/commitments` | The feature catalogue lists it with the intentions |

Recording owners is not part of a move. The proof of a relocation refuses a change of owner, and it refuses a new member of a cycle.

On a scratch copy with these owners and without the six cut imports, the cycle test passes and the cycle keeps policy, secrets, runtime and the store engine as its members (M). 56 condition texts of exceptions follow the new owners, as the gate asks. The baseline entry of rule C2 for `runtime-notices.ts` ends, because its owner is a host row.

## Decision 4. The row `core/answers`

Twelve files shape the answers of commands and tools: counts, cursors, progress, response shape, the limits of a model window. Search, notes, policy, claims and many others import them, so no feature can own them. The row stands directly after policy, which four of the files import.

It is the fortieth row. The check of the catalogue (`BELOW_MAX` in `scripts/catalogue/measure.py`) and the requirement both say 39. Both become 40 in this change. The bound is there to stop a split into very small modules; one row for twelve files with one subject does not do that. The alternative, spreading the twelve files over existing rows, gives a feature the ownership of rules that all others use.

The `allow` lists of about 20 rows that no declaration holds follow from the scan and are regenerated.

## Decision 5. Restart and revert

A process that started before the pull can still load a file by its old path at first use. Three kinds of process are concerned: an agent session, the shared server process, which is off by default and is found by root and version, and the pulse watch service. The changelog names the step for each: restart the session, `o2b mcp shared drain`, and a restart of `open-second-brain-pulse-watch.service`.

The changes of the series are reverted only last in, first out. Reverting the rewrite while the removal stands gives imports of files that do not exist.

## Not taken

Adapters over process defaults and their caches, the host edges and the present cycle of modules, the recorded process state, and the pairs `relocation-target.ts` and `safe-fs.ts`, which differ in behaviour. Each is a decision of its own. `core/state`, `core/reliability` and `core/vault-adapter` are units with an owner and stay.
