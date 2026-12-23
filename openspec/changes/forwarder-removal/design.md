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
| `brain/policy/rule-caps`, `store/torn-line` | 0, 0 | None; the second waits for the open pull request |
| Shims `brain/time`, `brain/note-path` | 72, 2 | The paths door |
| The other nine shims | 0 | None; they wait for the open pull request that imports them |
| **Stays:** `brain/policy/config-exports` | 99 | 53 load points would gain files through the policy door. Ends when that door offers the names without its operations |
| **Stays:** `brain/temporal/render/activity-line` | 3 | 4 points would gain files through the search door. Ends when the text of an activity line has a lower home |
| **Stays:** the forward in `upkeep/maintenance/journal` | 4 | 3 points would gain the search door. Ends with the declaration of upkeep |

About 53 files with statements of their own also forward a door name (P). They lose the forward and stay.

The barrel `src/core/brain/index.ts` ends too; its two test importers left it in `door-names-and-rewrite-tool`.

The register `docs/modules/forwarding-paths.md` has 15 rows today. The rows of `envelope`, `local-lock` and `safe-fs` end when no forward is left in the file, while the file itself stays. The register then holds the three rows above and what the open pull request still needs.

**A path that came back.** Work that merges after the rewrite can take an old path again. So the preview of the rewrite runs first on the merged base and has to propose nothing. If it proposes something, the rewrite runs again in a pull request of its own.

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
