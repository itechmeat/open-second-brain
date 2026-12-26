# Module catalogue

## Status

This page is the plan of the modules of the source tree of Open Second Brain: which modules the tree is divided into, the layer and tier of each, which existing code feeds it, which modules it may depend on, and where change happens. It is not a description of today's code: twenty-nine directories under `src/` hold a `module.json` (the kernel modules `core/fs`, `core/text`, `core/integrity` and `core/paths`, the storage module `core/store-engine`, the domain modules `core/brain/policy`, `core/brain/secrets`, `core/brain/notes`, `core/brain/portability`, `core/brain/link-graph`, `core/decision-model`, `core/claims`, `core/rules`, `core/search`, `core/store-migration`, `core/dream`, `core/topics`, `core/board`, `core/pulse`, `core/view`, `core/upkeep` and `core/brain/doctor`, and the host modules `core/runtime`, `core/brain/sessions`, `core/pages`, `core/maintenance`, `core/project-history`, `core/install` and `core/serving`), and most of the tree does not follow the plan. The boundaries report (`bun run boundaries:report`) gives the level of each declared module under `modules.levels`, as the conventions define the levels: each of the twenty-nine is declared, and none is graduated yet. It is not a list of features; the product by feature is described in [catalog/INDEX.md](catalog/INDEX.md). It is not the baseline of tolerated breaches either, and it records no breach.

Authority: the catalogue defines the planned modules with their layers, tiers and dependencies; for a declared module its valid `module.json` is what is enforced, and the row of a declared module agrees with its declaration, as the [module conventions](module-conventions.md) state.

The rows live in two forms. [module-catalogue.json](module-catalogue.json) holds the module list in the form a program reads, in the planned order, and is the only record of which flat-root files feed a module. This page holds the same rows and the reasons for them.

Every count on this page is an estimate: of import occurrences between files and of named syntactic indicators of process use. None of them is the import edges or the uses that the conventions define; exact figures come from the boundary check, which replaces these estimates. They were taken on the tree of 2026-12-13, and the touches on the release tag `v2.6.4`. They are produced by a measurement aid, `scripts/catalogue/measure.py`: an approximate scan by regular expression that counts one edge per pair of importing file and target file. Its commands run from the repository root. The package script below runs its `check` on the data file and its `doc` on both forms of the catalogue, and fails when either fails:

```sh
bun run boundaries:catalogue
```

## How to read a row

The module table has six columns:

- `Module`: the name, which is the path of the planned root relative to `src/`. Until a module is declared its name is a working name; the declaration fixes it and the catalogue follows.
- `Layer` and `Tier`: as the `module.json` of the module will state them.
- `Portable`: `yes` for the kernel, storage and domain layers, `host` for the host layer, `entry` for composition.
- `Fed by`: the existing units that feed the module whole, then the number of flat-root groups, then the mark `hypothesis` where the data file sets it. A flat-root group is a pattern over files that lie directly in `src/core` or `src/core/brain`; the number is a count, and the patterns are in [module-catalogue.json](module-catalogue.json).
- `May depend on`: for a module that is not declared, the modules its files are estimated to import today that come before it in the table and that its layer may import. Every other module it imports today is an import against the plan, counted and not listed. For a declared module, its `allow` as declared; what it still imports under `exceptions` is reported apart and not compared with the scan.
- `intended`: dependencies the plan intends and the code does not show yet. Each comes before the row and is permitted by its layer, none repeats a measured dependency, and an entry is removed when the dependency appears in the measured list. An intended dependency is no part of what a declaration enforces.

A row marked `hypothesis` is one whose composition or placement the measured imports do not settle; its item under "Hypotheses" says what is joined, split or placed, the evidence, the test, and the consequence of each outcome. The order of the table is the planned order: a module may depend only on modules above it in the table, and the module it depends on is the lower of the two. Elsewhere on this page "lower" and "higher" speak of that order.

## Modules

Rows of the data file as of 2026-12-13; the dependency lists are estimates. The rows of `core/fs`, `core/text` and `core/integrity` are declared and state their `allow` as declared, which is empty; `core/paths` is declared and states the `core/fs` and `core/text` its directory files import since the configuration split: the first declaration covers the files in each directory, not every file its row plans to admit. The row of the store is declared as `core/store-engine` (change `store-door`): the working name `core/store` is fixed at the same position, layer and tier, the declared unit `core/store-engine` joins the row and states its `allow` as declared (`core/fs`, `core/integrity`), and the old unit `core/store` with the other feeding units and groups stays in the row as outstanding feeds. A feed describes eventual ownership and grants no import right; what each remaining file still holds and which module takes it is listed in [module-store-remainder.md](module-store-remainder.md). The scan of the measurement aid reads every planned feeder of a row, flat-root groups included, so for these rows it still shows dependencies that no file in the declared directory has; those files stay where they are until their own prerequisites are met.

| Module | Layer | Tier | Portable | Fed by | May depend on |
| --- | --- | --- | --- | --- | --- |
| `core/fs` | kernel | 1 | yes | `core/fs`; 7 flat-root groups | nothing |
| `core/text` | kernel | 0 | yes | `core/text`, `core/brain/text`; 14 flat-root groups; hypothesis | nothing |
| `core/integrity` | kernel | 0 | yes | `core/integrity`; 0 flat-root groups | nothing |
| `core/paths` | kernel | 0 | yes | `core/paths`; 19 flat-root groups; hypothesis | `core/fs`, `core/text` |
| `core/graph` | kernel | 1 | yes | `core/graph`; 0 flat-root groups | `core/paths`, `core/text` |
| `core/egress` | kernel | 1 | yes | `core/egress`; 2 flat-root groups | `core/integrity`, `core/paths`, `core/text` |
| `core/store-engine` | storage | 2 | yes | `core/store-engine`, `core/store`, `core/vault-adapter`, `core/reliability`, `core/state`; 20 flat-root groups; hypothesis | `core/fs`, `core/integrity` |
| `core/brain/policy` | domain | 1 | yes | `core/brain/policy`; 0 flat-root groups | `core/fs`, `core/integrity`, `core/paths`, `core/store-engine`, `core/text` |
| `core/answers` | domain | 0 | yes | `core/answers`; 0 flat-root groups | `core/brain/policy`, `core/paths` |
| `core/brain/secrets` | domain | 2 | yes | `core/brain/secrets`; 0 flat-root groups | `core/fs`, `core/integrity`, `core/paths`; intended: `core/egress`, `core/store-engine`, `core/text` |
| `core/audit` | domain | 1 | yes | `core/audit`; 0 flat-root groups; hypothesis | `core/answers`, `core/brain/policy`, `core/brain/secrets`, `core/egress`, `core/fs`, `core/integrity`, `core/paths`, `core/store-engine`, `core/text` |
| `core/decision-model` | domain | 1 | yes | `core/decision-model`; 0 flat-root groups; hypothesis | `core/brain/secrets`, `core/fs`, `core/integrity`, `core/paths`, `core/text` |
| `core/claims` | domain | 1 | yes | `core/claims`; 0 flat-root groups; hypothesis | `core/brain/policy`, `core/brain/secrets`, `core/decision-model`, `core/fs`, `core/integrity`, `core/paths`, `core/store-engine`, `core/text` |
| `core/rules` | domain | 2 | yes | `core/rules`; 1 flat-root groups; hypothesis | `core/brain/policy`, `core/brain/secrets`, `core/claims`, `core/decision-model`, `core/fs`, `core/integrity`, `core/paths`, `core/store-engine`, `core/text` |
| `core/brain/notes` | domain | 2 | yes | `core/brain/notes`; 1 flat-root groups | `core/brain/policy`, `core/brain/secrets`, `core/claims`, `core/fs`, `core/integrity`, `core/paths`, `core/rules`, `core/text`; intended: `core/audit`, `core/egress`, `core/graph`, `core/store-engine` |
| `core/sources` | domain | 1 | yes | `core/sources`; 0 flat-root groups; hypothesis | `core/answers`, `core/audit`, `core/brain/notes`, `core/brain/policy`, `core/brain/secrets`, `core/claims`, `core/egress`, `core/fs`, `core/graph`, `core/integrity`, `core/paths`, `core/rules`, `core/store-engine`, `core/text` |
| `core/brain/portability` | domain | 1 | yes | `core/brain/portability`; 0 flat-root groups | `core/fs`, `core/paths`, `core/rules`, `core/text`; intended: `core/audit`, `core/brain/policy`, `core/egress`, `core/graph`, `core/integrity`, `core/sources`, `core/store-engine` |
| `core/brain/link-graph` | domain | 1 | yes | `core/brain/link-graph`; 0 flat-root groups | `core/brain/notes`, `core/brain/policy`, `core/claims`, `core/integrity`, `core/paths`, `core/rules`, `core/text`; intended: `core/audit`, `core/egress`, `core/fs`, `core/graph`, `core/store-engine` |
| `core/search` | domain | 1 | yes | `core/search`; 0 flat-root groups | `core/brain/link-graph`, `core/brain/notes`, `core/brain/policy`, `core/brain/portability`, `core/brain/secrets`, `core/claims`, `core/decision-model`, `core/fs`, `core/integrity`, `core/paths`, `core/rules`, `core/store-engine`, `core/text`; intended: `core/audit`, `core/egress`, `core/graph`, `core/sources` |
| `core/snapshots` | domain | 2 | yes | `core/snapshots`; 0 flat-root groups; hypothesis | `core/audit`, `core/brain/notes`, `core/brain/policy`, `core/fs`, `core/integrity`, `core/paths`, `core/rules`, `core/search`, `core/sources`, `core/store-engine`, `core/text` |
| `core/store-migration` | domain | 2 | yes | `core/store-migration`; 0 flat-root groups | `core/brain/policy`, `core/brain/secrets`, `core/claims`, `core/fs`, `core/integrity`, `core/paths`, `core/rules`, `core/search`, `core/store-engine`, `core/text`; intended: `core/audit`, `core/snapshots` |
| `core/dream` | domain | 2 | yes | `core/dream`; 0 flat-root groups | `core/brain/policy`, `core/decision-model`, `core/integrity`, `core/paths`, `core/rules`, `core/store-engine`, `core/store-migration`, `core/text`; intended: `core/audit`, `core/egress`, `core/fs`, `core/graph`, `core/snapshots` |
| `core/topics` | domain | 1 | yes | `core/topics`; 0 flat-root groups | `core/decision-model`, `core/dream`, `core/paths`, `core/store-engine`, `core/text`; intended: `core/fs` |
| `core/commitments` | domain | 1 | yes | `core/commitments`; 0 flat-root groups; hypothesis | `core/answers`, `core/brain/notes`, `core/brain/policy`, `core/claims`, `core/egress`, `core/fs`, `core/graph`, `core/integrity`, `core/paths`, `core/rules`, `core/sources`, `core/store-engine`, `core/text` |
| `core/board` | domain | 1 | yes | `core/board`; 0 flat-root groups | `core/dream`, `core/fs`, `core/paths`, `core/store-engine`, `core/text`, `core/topics`; intended: `core/audit`, `core/commitments`, `core/graph`, `core/sources` |
| `core/pulse` | domain | 2 | yes | `core/pulse`; 0 flat-root groups | `core/board`, `core/brain/policy`, `core/decision-model`, `core/fs`, `core/integrity`, `core/paths`, `core/store-engine`, `core/text`; intended: `core/egress` |
| `core/view` | domain | 1 | yes | `core/view`; 0 flat-root groups | `core/board`, `core/dream`, `core/fs`, `core/integrity`, `core/paths`, `core/pulse`, `core/rules`, `core/store-engine`, `core/text`, `core/topics` |
| `core/surface` | domain | 1 | yes | `core/surface`; 0 flat-root groups | `core/answers`, `core/audit`, `core/brain/notes`, `core/brain/secrets`, `core/decision-model`, `core/egress`, `core/fs`, `core/integrity`, `core/paths`, `core/search`, `core/store-engine`, `core/text` |
| `core/upkeep` | domain | 1 | yes | `core/upkeep`; 0 flat-root groups | `core/board`, `core/brain/link-graph`, `core/brain/notes`, `core/brain/policy`, `core/claims`, `core/decision-model`, `core/dream`, `core/fs`, `core/paths`, `core/pulse`, `core/rules`, `core/search`, `core/store-engine`, `core/text`, `core/topics`, `core/view`; intended: `core/audit`, `core/commitments`, `core/egress`, `core/graph`, `core/integrity`, `core/snapshots`, `core/sources`, `core/store-migration` |
| `core/repairs` | domain | 1 | yes | `core/repairs`; 0 flat-root groups | `core/brain/policy`, `core/claims`, `core/fs`, `core/integrity`, `core/paths`, `core/rules`, `core/sources`, `core/store-engine`, `core/store-migration`, `core/text`, `core/topics` |
| `core/brain/temporal` | domain | 1 | yes | `core/brain/temporal`; 0 flat-root groups | `core/answers`, `core/audit`, `core/board`, `core/brain/link-graph`, `core/brain/notes`, `core/brain/policy`, `core/brain/portability`, `core/claims`, `core/commitments`, `core/dream`, `core/egress`, `core/fs`, `core/integrity`, `core/paths`, `core/rules`, `core/search`, `core/sources`, `core/store-engine`, `core/store-migration`, `core/text`, `core/upkeep` |
| `core/delivery` | domain | 1 | yes | `core/delivery`; 0 flat-root groups | `core/answers`, `core/audit`, `core/board`, `core/brain/link-graph`, `core/brain/notes`, `core/brain/policy`, `core/brain/portability`, `core/brain/secrets`, `core/claims`, `core/commitments`, `core/decision-model`, `core/dream`, `core/egress`, `core/fs`, `core/integrity`, `core/paths`, `core/rules`, `core/search`, `core/sources`, `core/store-engine`, `core/store-migration`, `core/surface`, `core/text`, `core/topics`, `core/upkeep` |
| `core/brain/doctor` | domain | 1 | yes | `core/brain/doctor`; 0 flat-root groups | `core/board`, `core/brain/link-graph`, `core/brain/notes`, `core/brain/policy`, `core/brain/secrets`, `core/claims`, `core/decision-model`, `core/dream`, `core/fs`, `core/integrity`, `core/paths`, `core/rules`, `core/search`, `core/store-engine`, `core/store-migration`, `core/text`, `core/topics`, `core/upkeep`, `core/view`; intended: `core/audit`, `core/brain/temporal`, `core/commitments`, `core/graph`, `core/repairs`, `core/snapshots`, `core/sources` |
| `core/runtime` | host | 1 | host | `core/runtime`; 2 flat-root groups; hypothesis | `core/brain/policy`, `core/brain/secrets`, `core/fs`, `core/paths`; intended: `core/store-engine`, `core/text` |
| `core/brain/sessions` | host | 1 | host | `core/brain/sessions`, `core/discipline`, `core/brain/agent-backend`, `core/brain/lifecycle`; 17 flat-root groups; hypothesis | `core/brain/link-graph`, `core/brain/notes`, `core/brain/policy`, `core/claims`, `core/fs`, `core/paths`, `core/rules`, `core/runtime`, `core/text`; intended: `core/audit`, `core/board`, `core/delivery`, `core/dream`, `core/egress`, `core/integrity`, `core/search`, `core/snapshots`, `core/sources`, `core/store-engine`, `core/surface` |
| `core/pages` | host | 1 | host | `core/pages`; 0 flat-root groups; hypothesis | `core/board`, `core/brain/policy`, `core/fs`, `core/paths`, `core/pulse`, `core/runtime`, `core/store-engine`, `core/text`; intended: `core/integrity`, `core/store-migration`, `core/view` |
| `core/maintenance` | host | 1 | host | `core/maintenance`; 0 flat-root groups; hypothesis | `core/board`, `core/brain/policy`, `core/dream`, `core/fs`, `core/integrity`, `core/pages`, `core/paths`, `core/pulse`, `core/runtime`, `core/search`, `core/store-engine`, `core/store-migration`, `core/topics`, `core/view`; intended: `core/audit`, `core/brain/secrets`, `core/repairs`, `core/snapshots`, `core/text` |
| `core/project-history` | host | 1 | host | `core/project-history`; 0 flat-root groups; hypothesis | `core/brain/policy`, `core/paths`, `core/runtime`, `core/text`; intended: `core/audit`, `core/fs`, `core/graph`, `core/sources`, `core/store-engine` |
| `core/install` | host | 1 | host | `core/install`; 4 flat-root groups | `core/brain/notes`, `core/brain/policy`, `core/brain/secrets`, `core/brain/sessions`, `core/decision-model`, `core/fs`, `core/integrity`, `core/paths`, `core/project-history`, `core/runtime`, `core/search`, `core/store-engine`, `core/text`, `core/topics`; intended: `core/board`, `core/delivery`, `core/egress`, `core/sources`, `core/view` |
| `core/serving` | host | 1 | host | `core/serving`; 1 flat-root groups | `core/brain/secrets`, `core/install`, `core/maintenance`, `core/pages`, `core/paths`, `core/project-history`, `core/pulse`, `core/rules`, `core/runtime`, `core/text`; intended: `core/brain/sessions`, `core/delivery`, `core/graph`, `core/store-engine` |
| `cli` | composition | 0 | entry | `cli`; 0 flat-root groups | `core/answers`, `core/audit`, `core/board`, `core/brain/doctor`, `core/brain/link-graph`, `core/brain/notes`, `core/brain/policy`, `core/brain/portability`, `core/brain/secrets`, `core/brain/sessions`, `core/brain/temporal`, `core/claims`, `core/commitments`, `core/decision-model`, `core/delivery`, `core/dream`, `core/egress`, `core/fs`, `core/graph`, `core/install`, `core/integrity`, `core/maintenance`, `core/pages`, `core/paths`, `core/project-history`, `core/pulse`, `core/repairs`, `core/rules`, `core/runtime`, `core/search`, `core/serving`, `core/snapshots`, `core/sources`, `core/store-engine`, `core/store-migration`, `core/surface`, `core/text`, `core/topics`, `core/upkeep`, `core/view` |
| `mcp` | composition | 0 | entry | `mcp`; 0 flat-root groups | `core/answers`, `core/audit`, `core/board`, `core/brain/doctor`, `core/brain/link-graph`, `core/brain/notes`, `core/brain/policy`, `core/brain/portability`, `core/brain/secrets`, `core/brain/sessions`, `core/brain/temporal`, `core/claims`, `core/commitments`, `core/decision-model`, `core/delivery`, `core/dream`, `core/egress`, `core/fs`, `core/graph`, `core/install`, `core/integrity`, `core/maintenance`, `core/pages`, `core/paths`, `core/project-history`, `core/pulse`, `core/repairs`, `core/rules`, `core/runtime`, `core/search`, `core/serving`, `core/snapshots`, `core/sources`, `core/store-engine`, `core/store-migration`, `core/surface`, `core/text`, `core/topics`, `core/upkeep`, `core/view` |
| `openclaw` | composition | 0 | entry | `openclaw`; 0 flat-root groups | `core/brain/secrets`, `core/claims`, `core/egress`, `core/fs`, `core/install`, `core/paths`, `core/runtime` |

## Hypotheses

Every row below was tested. Rows whose test settled them carry no mark: `core/brain/policy` (the test of `core/brain/trust` moved that unit to `core/rules`; what remains rests on the mutual imports of `core/brain/policy` with `core/vault-scope`, 2 and 1, and with `core/write-binding`, 1 and 1), `core/brain/notes` (it imports `core/sources` 3 times and is imported by it 8 times, a few imports in one direction, so the two stay apart; `core/brain/templates` and `core/brain/templates.ts` have this one owner), `core/upkeep` (scheduled maintenance imports two files of memory hygiene, `core/brain/lint-consolidate.ts` and `core/brain/page-dedup.ts`, from `core/brain/maintenance/collect.ts`; the content repairs share none with either and are the module `core/repairs`; `core/brain/health` moved to `core/brain/doctor`), and `core/install` (the installation checks import the installer itself, so they stay here and do not move to `core/machine`), and `core/delivery` with the new row `core/brain/temporal` (item 14: the briefs and the session context share no file, and the ceiling of 39 modules below composition admits both rows). The other tested rows, in the order of the table; an item that says its row is settled leaves the row without a mark:

1. `core/text`. Joins `core/text` and `core/brain/text`, which import nothing from each other; the join rests on subject and size. Test: read the exports of both units and of the flat-root files the groups claim; does any of them hold something that is not handling of text. Outcome: two parts are not. `resolveMarkdownNeutralizeModeForProcess` in `core/brain/text/neutralize-markdown.ts` reads the environment and the configuration file, and `core/short-name.ts` holds the spellings of the product's short name, environment variable names and job names. Consequence: the pattern of `core/short-name.ts` is removed, and the file stayed unclaimed until `core/paths` took it; the resolver leaves the unit for host code before `core/brain/text` is admitted. The module is declared with `core/text` holding `nearest-name.ts` and the relocated `normalize.ts`; the other files of `core/brain/text` and the flat-root groups join it once the resolver is separated. The same file of `core/brain/text` holds 5 of the 6 imports against the plan of the row (`core/paths` 2, `core/brain/notes` 1, `core/sources` 1, `core/machine` 1); the sixth is an import of `core/vault.ts` by `core/brain/tag-syntax.ts`.
2. `core/paths`. Fed by flat-root files only: paths, identities of vault, scope, project and agent, clocks, the validation of values, the product version and the two `types.ts`. Evidence: almost every module imports several of them; the row imports modules it may not 25 times. Test: for each file, is it a path, an identity or a clock, and does it import a domain or host module. Outcome: `core/route-scope.ts` times the stages of protocol routes and is none of the three, so its pattern is removed; `core/answers` owns the file; `core/brain/types.ts` and `core/types.ts` hold types of several subjects (signals and preferences; checks, installation, frontmatter) and are split by subject before the module is declared; `core/brain/paths.ts`, `core/brain/project-identity.ts`, `core/brain/scope-identity.ts`, `core/brain/vault-identity.ts`, `core/scope-key.ts`, `core/vault.ts` and `core/brain/no-vault.ts` import storage, domain or host modules, and each such import is inverted or its target given a kernel owner. What remains does not form two unrelated groups, so the module is not split. The module is declared with a directory of its own, `core/paths`, holding the relocated `note-path.ts` and `time.ts` and an explicit-context form of both; the other files of its groups are admitted only after the split of the two `types.ts` and the inversions above. The configuration contract of "Context and host effects" is placed here only if it imports nothing but kernel modules and discovers nothing about the host; otherwise it is a kernel module of its own. Correction (change `cut-remaining-cycles`, group 6): the flat-root files `core/brain/paths.ts`, `core/brain/vault-identity.ts` and `core/brain/no-vault.ts` leave this row for the store row, and `core/brain/freeze-marker.ts` leaves `core/brain/policy` for the store row: each is a flat-root file whose remaining imports follow the plan under the store row, no module before the store row imports it, and the no-vault helper reads the host no-vault root through the storage compatibility file that already holds that host exception, so the corrections add no closing edge under either mapping.
3. `core/store`. Joins `core/store`, `core/vault-adapter`, `core/reliability` and `core/state`. Evidence: `core/vault-adapter` and `core/store` import each other 4 and 4 times; `core/reliability` imports `core/store` 6 times and is not imported back; `core/state` imports `core/store` 3 times and `core/store-migration` twice, and `core/store-migration` imports it 3 times. Test, per unit: does it start a process or depend on a domain module. Outcome: the command bridge of `core/reliability` starts a process and moves to `core/machine` before `core/store` is declared. In `core/state` the layout part (`machine-state.ts`, `surfaces.ts`) imports domain modules only for the names of directories (the migration layout and journal, the maintenance journal, the skill rewrite tasks), which it can own itself, so it is storage; the migration part (`migrate.ts`, `state-moves.ts`) imports `core/search` and `core/brain/secrets` and is relocated to `core/store-migration`. Correction (change `relocate-serving-and-migration`): only `migrate.ts`, the state migration command and the one user of the search writer lock, is relocated, to `core/store-migration/state-migrate.ts`. `state-moves.ts` stays in storage: its only caller is `machine-state.ts`, which adopts and seeds pending state on ordinary lookups, and its one import of `core/brain/secrets`, the owner protection `restrictToOwner`, now lies in `core/runtime/owner-acl.ts` in `core/machine`. Of the 32 imports of `core/state` by portable modules, 31 follow the plan and 1 does not. Correction (change `decouple-storage-and-diagnostics`): four flat-root files leave the row for the modules whose work they coordinate. `core/brain/init-store.ts` creates a store and coordinates the identity, view-writer and dream-owner claims, and `core/brain/payload-inventory.ts` inventories and collects payloads under the continuity references and the destructive snapshot gate, so both belong to `core/upkeep`; the pattern `core/brain/payload-*.ts` narrows to `core/brain/payload-json.ts` and `core/brain/payload-registry.ts`, which stay here. `core/brain/shared-namespace.ts` mirrors signals under the namespace policy and belongs to `core/rules`; `core/brain/store-record-visibility.ts` projects reach through the memory-page representation and belongs to `core/brain/notes` (superseded by the remainder correction of item 7, which assigns it to `core/rules`). The layout names `surfaces.ts` read from features (the skill benchmark directory and the maintenance journal's stem) lie in `core/state/layout-names.ts`, which the features read, so the layout imports no domain module. Two imports now run against the plan: `core/brain/init-store.ts` by `core/store-migration` and `core/brain/store-record-visibility.ts` by `core/rules`. Declaration (change `store-door`): the working name is fixed as `core/store-engine`, a new unit declared in place with `layer` storage, `tier` 2, `allow` `core/fs` and `core/integrity`, one exception for the format vocabulary of `core/store/constants.ts`, and `node:child_process` forbidden. The engine takes the store protocol that a caller can rely on through one door: location checks, identity inspection, the read-only open with one relocation followed, shard listing and reads, reads by path, gap classification, receive floors and the verified-prefix memory, and every error class of the store. The hypothesis still holds for the feeds that are not finished: the old unit `core/store`, `core/vault-adapter`, `core/reliability`, `core/state` and the flat-root groups keep their place in the row, and each of their remaining files is listed with its planned owner and the condition that ends it in [module-store-remainder.md](module-store-remainder.md); storage keeps what the engine does not yet take, and the rest goes to the domain modules named there. Correction (change `cut-remaining-cycles`, group 6): the flat-root files `core/brain/freeze-marker.ts`, `core/brain/no-vault.ts`, `core/brain/paths.ts` and `core/brain/vault-identity.ts` join the row. Each is a flat-root file whose remaining imports are kernel or storage modules, the no-vault root is read through the compatibility file `core/store/vault-of-store.ts` that already holds the host exception, no module before this row imports any of them, and the corrections add no closing edge under either mapping. The evidence is the import direction alone; by subject `core/brain/paths.ts` and `core/brain/vault-identity.ts` are paths and identity, which the conventions place in kernel, and `core/brain/no-vault.ts` is write policy, which they place in domain. The host read of the no-vault root by `core/brain/no-vault.ts` now travels through `core/store/vault-of-store.ts` under its `engine-adopted` exception, whose end is that the callers of that file consume the store engine door, so `core/brain/no-vault.ts` is a caller that condition waits on; the exception count does not rise. Correction (change `init-store-home`): the creation of a store, `init-store.ts`, leaves `core/upkeep` for `core/install`; the install step and the command line are its only importers, no file of upkeep imports it, and it reads the device, the agent and the vault from the configuration of the machine, which a host module may do.
4. `core/audit`. Joins the records of what happened: the event store of `core/brain/continuity` with context receipts and meters, the write ledger of `core/brain/lineage` with attestations and signing, and `core/brain/agent-source`. Test one: does the remaining module export unrelated groups. Outcome: the attestation and event-trace files import the event store and a meter 3 times, so the two groups are related; `core/brain/agent-source` exchanges no import with the rest of the row and is kept for its subject, which records who wrote what. Consequence: one module, and the join of `core/brain/agent-source` is retested when the module is declared. The snapshot files and `core/brain/agent-backend` left the row (items 10 and 17). The latency meter of protocol routes is left unclaimed; it belongs with `core/serving`.
5. `core/decision-model`. Placed lower than `core/claims` and `core/search`. Evidence: it imports `core/claims` 6 times, all from two reports of its uses (label suggestions; pair verdicts of entities and tensions), and `core/claims` imports it 12 times; it imports `core/search` 8 times: 5 are `core/search/embeddings/http-util.ts`, 1 is `core/search/embeddings/provider-resolve.ts`, 1 is the report of the recall-inject use reading recall telemetry, and 1 is a type-only import of `core/brain/recall-adequacy.ts`. Test: do the two reports belong to the subject of claims; do the two recall files belong to search. Outcome: yes to both. Consequence: the two reports move to `core/claims` and the recall-inject report to `core/search`, each of which may import the decision model; the two helpers are settled under "Directions"; the type the advisory signal reads gets a kernel owner if it imports no domain code, otherwise the order of the two modules is reconsidered with both counts. Outcome (change `decision-model-and-claims-doors`): `core/decision-model` is declared as a domain module of tier 1 in place at `src/core/decision-model/`, with `allow` `core/brain/secrets`, `core/fs`, `core/integrity`, `core/paths` and `core/text`; the use reports stay in the module because the report table and threshold fitting read them, and each report receives the reads of its subject as operations from the command that runs it.
6. `core/claims`. Joins `core/brain/truth` and `core/brain/entities` (10 imports one way, 1 the other) with the flat-root files of facts, schema packs, labels, tensions and dead ends. Test: do `core/brain/decisions` exchange imports with the two. Outcome: none; `core/brain/decisions` imports the obligation and commitment files twice, is imported by `core/brain/lifecycle` twice and by a file of this row once, and follows the trigger store in its design. Consequence: `core/brain/decisions` feeds `core/commitments`. The correction files of `core/brain/lifecycle` remain an open question under item 7. Outcome (change `decision-model-and-claims-doors`): `core/claims` is declared as a domain module of tier 1 in place at `src/core/claims/`, with `allow` `core/brain/policy`, `core/brain/secrets`, `core/decision-model`, `core/fs`, `core/integrity`, `core/paths` and `core/text`; its files reach the decision model through that module's door.
7. `core/rules`. Joins the preference, signal, rule and lesson files of the flat root with `core/brain/lifecycle`, the durability gates and `core/brain/trust`. Test one: does `core/brain/trust` exchange more imports with the rule files than with `core/brain/policy`. Outcome: 4 with the rule files, none with the unit `core/brain/policy`; consequence applied, it feeds this module. Test two: does `core/brain/lifecycle` import the preference and signal files more than it imports claims. Outcome: 4 imports of the rule files against 7 of `core/claims` (5 once `core/brain/decisions` has moved). The stated consequence, `core/brain/lifecycle` feeds `core/claims`, is not made: the unit holds the tombstone and supersede protocol of preferences and signals, which is the protocol that makes this module tier 2, and a protocol has one owner. Consequence instead: the correction files of truth claims (`correction.ts`, `validity.ts` and their kin) are relocated to `core/claims` before this module is declared, and the row stays marked until then. Correction (change `cut-remaining-cycles`): `core/brain/memory-pages.ts` and `core/brain/memory-page-records.ts`, the pattern `core/brain/memory-page*.ts`, build the pages of preferences, retired preferences and signals from the legacy tree or from the store, so they belong to this module, not to `core/brain/notes`. Evidence: they import the rule files `preference-body.ts`, `preference-page-meta.ts`, `preference-store.ts`, `preference.ts` and `signal.ts` and no file of `core/brain/notes`; eight files of this module import them, and no module before it does. Their one import of a later module, the codec version and `expand` from `core/brain/portability/codec.ts`, now reads those facts from `core/brain/lifecycle/session-codec.ts` in this module, where they moved, so the correction adds no closing edge under either mapping. Correction (change `cut-remaining-cycles`): `core/brain/commitment.ts`, the commitment tier vocabulary with its validator and tolerant reader, belongs to this module, not to `core/commitments`. Evidence: it imports only `core/brain/types.ts` in `core/paths`; it is read by `core/brain/preference.ts` here and by later modules (`core/commitments`, `core/delivery`, `core/brain/doctor`), and by no module before this one, so the correction adds no closing edge under either mapping. Correction (change `cut-remaining-cycles`, remainder): `core/brain/compiled-digest-path.ts`, `core/brain/dead-letter.ts`, `core/brain/session-mining-ledger.ts`, `core/brain/session-mining-surveys.ts`, `core/brain/store-record-visibility.ts`, `core/brain/capture-boundary.ts` and `core/brain/write-disposition.ts` belong to this module: each is a flat-root file whose remaining imports all follow the plan under either mapping, the rules unit reads it, and no module before this one imports it, so the corrections add no closing edge.
8. `core/sources`. Joins what turns a document into pages. Test: does `core/brain/research` reach the network only through `core/egress`. Outcome: no; `core/brain/research/external-fetch.ts` builds its own `fetch` transport and checks the endpoint with a helper of search, and imports only the redactor of `core/egress`. Consequence: that outbound call is replaced by one through `core/egress`; the unit stays here. Correction (change `cut-remaining-cycles`): `core/brain/quote-check-modes.ts` resolves the mode of each phase of the quote check from the configuration in force, through the readers of `core/config.ts`; only the two hooks that run the check import it, so it belongs to `core/machine`, which gains no dependency by it.
9. `core/search`. Joins `core/bench` and `core/brain/gaps`. Evidence: they import search 10 and 8 times, and search imports neither. Test: is `core/bench` used at run time by anything but its own command. Outcome: no; only the `bench` verb of the command line imports it. Consequence: it is a candidate to leave `src/`, and until then it stays here. Correction (change `decouple-storage-and-diagnostics`): `core/brain/near-duplicate.ts`, the lexical near-duplicate scorer the pattern `core/brain/near-duplicate*.ts` gave this row, imports only `jaccard` from `core/brain/similarity.ts` in `core/text` and never reads the vault, a vector or a model, so it belongs to `core/text`, which gains no dependency by it. The pattern narrows to `core/brain/near-duplicate-vectors.ts`, the embedding variant, which imports the search store and stays here. The existing imports of the scorer from `core/brain/retire-siblings.ts` in `core/rules` and from `core/brain/write-advisory.ts` in `core/brain/notes` then follow the plan.
10. `core/snapshots`. Split from `core/audit`: the snapshot files of the flat root. Test one: do they start a process. Outcome: yes, `core/brain/snapshot.ts` starts a program to write an archive; it is rewritten to write the archive in process with the tar writer of `core/brain/portability`, or the part that starts a program moves to `core/machine`. Test two: does anything other than this code keep the state that a restore replaces. Outcome: no; a restore deletes every live entry under the brain directory, and only the recovery point that the gated restore archives first, and keeps out of its own deletion, can rebuild it. Consequence: test 2 of the tier 2 criterion holds, and the files are a tier 2 module of their own. Placed higher than `core/search` because the archive is to be written with the tar writer of portability. Lower modules import its gate 9 times, against the plan (once from `core/store`, 8 times from domain modules); placed directly after `core/brain/secrets`, where the 8 domain imports would follow the plan, the total would be 687 instead of 685, with its own imports of portability, rules and search against the plan instead. Correction (change `portability-module`): `tar-extract.ts`, `tar-names.ts` and `tar-writer.ts` lie in `core/snapshots` since the change `combined-relocation`; they feed only the snapshot files, and no portability file imports them.
11. `core/store-migration`. Evidence: `core/store` imports it 12 times, against the plan; `core/pulse` imports its liveness and process-identity files. Test: can the record of whether a store has been switched, and the reading of recorded liveness, move into `core/store` without any look at running processes. Outcome: yes; `migration-records.ts` imports only `core/paths` and `core/store`, and the liveness rule needs the running process only through `process-identity.ts` and a signal probe. Consequence: the module moves higher than the domain modules it migrates, to the place directly before `core/dream`, which gives the lowest total among the places higher than `core/search`, `core/claims` and `core/rules`; the records and the liveness rule move to `core/store` and the process inspection to `core/machine`, which removes 7 of the 12 imports; the other 5 (the store status and the state layout) are cut before `core/store` is declared. Outcome (change `decouple-storage-and-diagnostics`): the liveness rule lies in `core/store/holder-liveness.ts`, which takes the signal probe and the start identity as explicit inputs and imports nothing; the look at a running process lies in `core/runtime/process-identity.ts` and the signal probe alone in `core/runtime/process-alive.ts`, both in `core/machine`. The three imports of the two liveness files by `core/store` are gone with the files; the process lock and the migration gate supply the two probes from `core/machine` to the storage rule, a bounded transfer that ends when the host operations are injected, before `core/store` is declared. `core/pulse` and `mcp` no longer depend on `core/store-migration`; `core/delivery` still does, since `core/delivery/store-status.ts` reads the migration reports, a direction the plan permits. The same change cut the other imports: the recorded switch and device facts lie in `core/store/switch-facts.ts`, which `migration-records.ts` reads and forwards by name; the store status is assembled in `core/delivery` (`core/delivery/store-status.ts`) from the storage facts of `core/store/store-status.ts` and the migration reports; and the state layout owns its names. Outcome (change `store-migration-door`): the module is declared at tier 2 in its place; it takes the owners of protected state, the identity of the process and the start of children from its callers, and imports no host file and no later module.
12. `core/dream`. Joins the queue, the ownership, the replay and the trigger of the daily pass with the `dream*.ts` files that run it. Evidence: `core/dream` imports `core/board` 5 times, `core/topics` 5 times and `core/view` twice, against the plan; 5 of the 12 come from the queue, 7 from the files that run the pass. Test: can those imports be inverted, so that the boards, topics and the view hand their steps to the pass. Outcome: yes, by reading: every target is a step or an operation that those modules define for the pass (`dream-step.ts`, `dream-operations.ts`, `board-candidates-operation.ts`, `decide-operations.ts`, the topic planning, the view renderer), so the entry units can hand them to the pass as a list. Consequence: one module; the 12 imports are inverted before it is declared.
13. `core/commitments`. Named anew: its groups claim more flat-root files than `core/brain/triggers` holds, and "triggers" does not name obligations and pledges. Test: does a trigger file import the board. Outcome: `core/board` imports this module 9 times and it imports the board none. Consequence: no inversion is needed and its place lower than the board stands. `core/brain/decisions` joins it (item 6); lower modules import that unit 5 times, against the plan (`core/brain/lifecycle` twice, `core/claims`, `core/store-migration` and `core/dream` once each), and those imports are inverted when it moves.
14. `core/delivery`. Joins the session-start context, the briefs and the files that pack, inject and pin. Test: do briefs for a person and context for a session share a file. Outcome: no; the briefs (`morning-brief.ts`, `monthly-review.ts`, `today-dashboard.ts`, `operator-snapshot.ts` with `core/brain/temporal` and `core/brain/render`) and the session context exchange no import. Consequence: two modules. Settled by the change `combined-relocation`, which raised the ceiling of the data file to 39 modules below composition for this split: the briefs are the row `core/brain/temporal`, placed directly before this row and named after the unit that holds most of their files, and this row keeps the session context and carries no mark for this item. Since the change `decouple-storage-and-diagnostics` the unit `core/delivery` feeds the row: it assembles the store's location report and the `store` status block that both entry units show, from storage facts, the view's target, the search summary, the migration reports and the topic planning outcome. Correction (change `cut-remaining-cycles`): `core/brain/prompt-prefix.ts` makes the prompt prefix of a generation handoff stable and records its metric; it imports only the metrics and gated telemetry of `core/audit` and a type of an unassigned flat-root file, and the decision panel of `core/brain/notes` and the context pack of this row import it, so it belongs to `core/brain/notes`, which gains no dependency by it. The import from the panel then follows the plan. Correction (change `portability-module`): `core/brain/pack-stamp.ts` stamps a context pack, not a knowledge pack, and imports only `core/integrity`, but it stays held in the row of `core/brain/portability`, where the change `combined-relocation` keeps it to avoid a cycle of 11 modules; it moves to this row once the vocabulary of the stamp has a lower home.
15. `core/brain/doctor`. Kept as a domain module without its installation checks, and joined by `core/brain/health`, which it imports 3 times while the rest of upkeep imports it once. Evidence: the row imports host modules 17 times. Test: is each a check of the installation or of the machine. Outcome: 9 are reads of the configuration file by checks of a vault, 1 (`core/brain/health/edit-history.ts`, since the change `relocate-serving-and-migration` `core/brain/lifecycle/edit-history.ts` in `core/rules`) reads the platform directories for the path of a device-local lock, and 1 reads the git store; 6 are checks of the installation or the machine (the discipline check, the session identity check, the check of the rules block written into agent hosts, the probe of the upgrade state). Consequence: the 6 move to `core/install`; the checks of a vault receive their settings, the git state and the path of the lock as context. Correction (change `decouple-store-and-diagnostics`): `core/brain/status.ts`, the operational status behind `brain_context`, `second_brain_status` and `o2b://status`, imports none of `core/brain/doctor.ts`, `core/brain/doctor/`, `core/brain/health/` or `core/brain/diagnostics.ts`, so it belongs to `core/delivery`, not to this row. Outcome (change `upkeep-and-diagnostics-doors`): the 6 checks of the installation or the machine stay in the module, because nothing is left that makes them host code: what they read of the agent hosts, the session logs, the upgrade lock, the device, the agent and git arrives as members of one record, `DoctorHost`, and the environment as a value of the pass, so `core/install` needs no dependency on the doctor. The module is declared as a domain module of tier 1 in place at `src/core/brain/doctor/`; it receives the operations of the settings, the rules, the claims, the notes, the links, the search index and the upkeep from its caller. `core/brain/health` held only the forwarding file `edit-history.ts` at the end and has left the row with that file.
16. `core/machine`. First among the host modules, so every other host module may import it: reading the configuration file, the environment and the platform directories, facts about the running host, the helper that starts programs, and the command bridge it receives. Evidence: its 7 imports of storage and domain modules all come from `core/config.ts`; `core/runtime/host-facts.ts` imports two constants and a type of `core/brain/sessions` (`SESSION_ADAPTER_ID`, `SESSION_FILE_EXTENSION`, `SessionAdapterId`), against the plan. Test: does any file need a domain module for anything but the types of the configuration. Outcome: yes, `core/config.ts` does. 2 of the 7 find the vault on the host (`resolvePointerVault` and `resolveActiveProfileVault` of `core/brain/portability`, called while the vault is resolved); the other 5 take validators, an error class and constants of configuration values that storage and domain modules own (`isSecretReferenceValue` and `SecretReferenceError` of `core/brain/secrets`, `BrainConfigError` of `core/brain/policy`, `resolveSkillRewriteMode` of `core/surface`, `isWikiLinkFormat` and `WIKI_LINK_FORMATS` of `core/brain/link-graph`, `STORE_DUAL_WRITE_CONFIG_KEY` and `STORE_DUAL_WRITE_ENV` of `core/store`). Consequence: the 2 imports that find the vault stay in `core/machine`, which as a host module may import domain modules; the configuration schema, defaults and validation leave for a portable module that imports only kernel modules ("Context and host effects"), so each of the 5 either gets a kernel owner and leaves with them or stays out of the configuration contract; the two constants and the type of sessions that `core/runtime/host-facts.ts` imports get an owner lower than `core/machine`. Correction (change `link-graph-module`, part A): `isWikiLinkFormat`, `WIKI_LINK_FORMATS` and the type `WikiLinkFormat` now come from the kernel module `core/text`, so `core/config.ts` no longer imports `core/brain/link-graph`, and 4 of the 5 remain to place. Correction (change `portability-module`): `resolvePointerVault` and `resolveActiveProfileVault`, the two readers that find the vault, now come from the kernel module `core/paths`, beside the pointer read they share, so `core/config.ts` no longer imports `core/brain/portability`; the writers of the pointer and of the registries stay in portability.
17. `core/brain/sessions`. Host, because the conventions name import of transcripts from local disk as host. Joined by `core/brain/agent-backend`, the format adapters of host memory, which below composition exchanges imports with this module (4 and 2) and otherwise only reads the configuration of `core/machine` once; `cli` imports it once. Evidence: it imports files that the planned `core/store` claims 15 times: once a file of the unit `core/store` (`core/discipline/log-counts.ts` reads the log events) and 14 times files of the other units and flat-root groups of that module; `core/board` imports it 10 times and it imports the board 4 times. Test: can the board be given the facts about sessions it needs as context. Outcome: yes; the 10 imports read the session registry and heads and discover session logs, which can arrive as values. Consequence: the 10 imports go and the board owns the types it uses; a portable module does not import this one in any case. Declaration: the unit `core/brain/sessions` is declared alone, with `allow` `core/paths` and 34 exceptions; the other feeding units and flat-root groups join the module when they are claimed. Open question 3 of the change `sessions-module`, whether the session formats become a portable module of their own, was closed on 2026-12-14: no separate module for the formats, and the ceiling of modules below composition was not raised for them; the change `combined-relocation` later raised it to 39 for the briefs (hypothesis 14). A format name that a module below the host layer needs moves into a kernel file by a cut, and other importers take the door at a demand point.
18. `core/maintenance`. Update and self-repair of the installation, split from `core/machine`. Evidence: portable modules import it 15 times, against the plan: 8 are `o2b-command.ts` and 5 are the state of the self-heal upgrade. Test: what do portable modules import from it. Outcome: none of the 8 imports of `o2b-command.ts` takes a path constant of the command entry; each takes the helpers that resolve the running runtime and start the command as a detached process (`currentRuntime`, `o2bCommand`, `detachedSpawnOptions`, `spawnSelfDetached`), which read the process and start programs; 4 read the state of the self-heal upgrade (its lock or its failure record), 1 (`core/store-migration/auto-state.ts`) takes its cooldown constants and rule (`SELF_HEAL_UPGRADE_LOCK_STALE_MS`, `SELF_HEAL_UPGRADE_MAX_COOLDOWN_MS`, `selfHealUpgradeCooldownMs`), which read nothing, and 2 start maintenance work (`startSelfHealReindex` of `ensure-current.ts`, `runSelfHealUpgrade` of `self-heal-upgrade.ts`). Consequence: those helpers stay in host code; each portable caller hands a launch or a start of maintenance work to host or entry code, or receives it as an interface named for its subject, a read of the state is replaced by a value handed in, and the cooldown constants and rule move to an owner the caller may import, or are handed in. Declared by the change `host-group-doors`: no declared portable module imports it, and it takes the operations of the pulse board, the task board, the view, the migration and the dream through their doors.
19. `core/project-history`. Joins reading a local git repository, the code structure scan and the code graph partner. Evidence: other modules import it 13 times against the plan: 6 are `core/brain/git/reader.ts`, which runs git, 4 the store of git records, 2 the finder of a repository root, 1 the manifests of the structure scan. Test: which of these read a repository. Outcome: the reader does; the store of records and the root finder run no program. Consequence: what runs git is given to portable modules as a result; a helper that reads no repository moves to a kernel module when it imports only kernel code, and the store of records, which imports storage, to the portable module of its subject. Correction (change `cut-remaining-cycles`): `core/brain/note-history.ts` reads the history of a note from the local git repository through `core/brain/git/reader.ts`; only the note history command and the synthesis tools of the transport import it, so it belongs here and leaves `core/brain/notes`, which gains no dependency by it. Declared by the change `host-group-doors`: the board and the migration receive the reader from their callers, and the lifecycle of sessions keeps the one import of the reader below the host layer.
20. `core/pages`. Fed by `core/pages`. It holds everything that makes a local page on the user's machine: the live web page of the pulse board with its server, watcher and service unit, the HTML page of the task board with its paths and state, and the detection of a desktop. `core/view` keeps the Markdown pages written into the view folder of a vault and the reading of edits made there; the boards keep their folds. Test: after the files are listed, are they imported by `core/view`, `core/pulse` or `core/board`. Outcome: 19 times (view 4, pulse 11, board 4). Consequence: each was inverted before the module was declared by the change `host-group-doors`. That change moved the row before `core/maintenance`, which builds the operations of the pages and imports three names of this door, while no file here imports maintenance. `cli` and `mcp` import it.
21. `core/serving`. Fed since the change `decouple-store-and-diagnostics` by `src/core/serving/`, which holds what the command line and the transports share without one entry unit importing the other: tool scopes, drain states, the shared process's socket names, key and paths, the types of a launch's tool window and of the fault counts, the JSON-RPC facts and the transport contract. Before it, nothing fed the row. `cli` imports `mcp` 33 times and `openclaw` imports it once, mostly the shared serving files, the protocol constants, the HTTP and stdio transports, the token source and the drain. The module receives managing the serving process, its lock and control channel, and transport code that does not know the tools; assembling the server, registering tools, the entry points and building contexts stay in the entry units, and an import of a tool module by `cli` is feature logic that moves into its domain module. Test: list every import of the 14 candidate files. Outcome: `mcp/http.ts`, `mcp/stdio.ts` and `mcp/shared/server.ts` import the server assembly, `mcp/shared/launch.ts` imports types of the tool contract, and `mcp/shared/handed-over.ts` imports a type of `mcp/shared/server.ts`; under `src/core` each of those would break Y2. Consequence: those 5 move only after their imports are inverted and stay in `mcp` until then; the other 9 can move. The same change then inverted them in place: the three transports receive their server construction and error answers through the contract `src/core/serving/transport-contract.ts`, which the command line fills from the server module it already loads, the JSON-RPC facts they frame with lie in `src/core/serving/json-rpc.ts`, and none of the 13 files of the move set, the 14 candidates without `mcp/profiles.ts`, imports an entry file outside the set any more (`tests/core/architecture/serving-move-set.test.ts`), so the 13 can move together. The change `relocate-serving-and-migration` moved them under `src/core/serving/`, where the row measures what they import, with the old paths left as forwarding shims. `mcp/profiles.ts` stays in `mcp`: since the change `registration-per-domain` it builds its windows from the MCP tool registrations. The change `relocate-serving-and-migration` split the profile choice from those windows: the choice lies in `core/serving` (`src/core/serving/tool-profiles.ts`), where the command line resolves it without importing `mcp`, and a windowed profile there names its registered window; the windows built from the tool registrations stay in `mcp`, where `evaluateToolSurface` expands the name before capability evaluation, which refuses a window still named. The row's `intended` list was what the 14 candidate files import below composition; since the move every one of those dependencies is measured, so none is left intended. `cli` and `mcp` import the row. The change `decouple-storage-and-diagnostics` completed the door: no file of the unit imports it, every source file outside the unit reaches the unit through it (the forwarding shims of the move aside), and its lazy operations, in the internal leaf files `load-transports.ts` and `shared/load-shared.ts`, load the HTTP and stdio transports, the token lookup, the shared control, lock, C library, listener and watch module only at their demand points, so loading the door loads none of them; the MCP door no longer forwards the transports.

## Directions

Four pairs need a direction argued in prose. The counts are estimated imports on 2026-12-13, by kind.

1. The pulse board and the human view. `core/view` imports `core/pulse` 14 times (13 value, 1 type-only): the pulse page, the decisions page and the renderer read the fold, the records, the listing and the constants of the board. `core/pulse` imports `core/view` 5 times (all value), from three files of the local page service (`snapshot.ts`, `watch.ts`, `watch-unit.ts`). Direction: the view depends on the pulse board. The page service goes to `core/pages`, which may import both, and its 5 imports go with it.
2. The task board and the human view. `core/view` imports `core/board` 11 times (7 value, 1 dynamic, 3 type-only). `core/board` imports `core/view` 9 times (all value), from the files that write the board into the vault and say where the view lives. Direction: the view depends on the board. The board states facts; where and how they are shown is the subject of the view, so those 9 imports are inverted: the view asks the board, the board does not write pages. The two imports of the HTML files of the board by the view go when those files move to `core/pages`.
3. Topics and the human view. `core/view` imports `core/topics` 19 times (14 value, 5 type-only). `core/topics` imports `core/view` 12 times (all value): topic actions and planning call the page writer and read page paths. Direction: the view depends on topics. A topic write does not render; the caller that wants a page asks the view.
4. Search and the decision model. `core/search` imports `core/decision-model` 11 times (7 value, 4 type-only). `core/decision-model` imports `core/search` 8 times (7 value, 1 type-only): 6 are the two helper files for outbound HTTP and provider selection, 2 are recall files of the flat root (item 5 of "Hypotheses"). Direction: search depends on the decision model. The two helpers go to `core/egress`, the kernel module lower than both, if once moved they import no domain code: today they import three files of search (its error type, a vector guard and a token estimate), which must become types that `core/egress` owns or be cut. If they cannot, the helpers go to `core/decision-model`, the lower of the two, which search may import.

The three view pairs agree with each other: the view is higher than topics, the task board and the pulse board. A board may not import the view.

Entry units. `cli` imports `mcp` 33 times (17 value, 14 dynamic, 2 type-only) and `openclaw` imports it once; `mcp` imports neither. A composition module never imports another one, so what they share is planned in `core/serving` (item 21 of "Hypotheses") and the imports of tool modules move to the domain modules they belong to. `core/install` imported `cli` 3 times, from its launcher check; nothing under `src/core` may import an entry unit, so the launcher's layout, its pointer rule and the reading of its entries now lie in `core/install` itself, and the command line imports them from there.

Every pair of planned modules that import each other, as of 2026-12-13; the counts are estimates.

| Lower | Higher | Imports that follow the plan | Imports against the plan |
| --- | --- | --- | --- |
| `core/fs` | `core/paths` | 11 | 2 |
| `core/text` | `core/paths` | 1 | 3 |
| `core/text` | `core/brain/notes` | 4 | 1 |
| `core/text` | `core/sources` | 9 | 1 |
| `core/text` | `core/machine` | 2 | 1 |
| `core/integrity` | `core/paths` | 5 | 2 |
| `core/integrity` | `core/store` | 14 | 1 |
| `core/integrity` | `core/brain/policy` | 4 | 1 |
| `core/integrity` | `core/brain/notes` | 5 | 1 |
| `core/paths` | `core/graph` | 6 | 4 |
| `core/paths` | `core/store` | 71 | 5 |
| `core/paths` | `core/brain/policy` | 46 | 2 |
| `core/paths` | `core/rules` | 122 | 5 |
| `core/paths` | `core/brain/portability` | 32 | 2 |
| `core/paths` | `core/board` | 8 | 1 |
| `core/paths` | `core/surface` | 19 | 2 |
| `core/paths` | `core/machine` | 2 | 3 |
| `core/paths` | `core/project-history` | 4 | 1 |
| `core/egress` | `core/brain/secrets` | 1 | 1 |
| `core/store` | `core/brain/policy` | 43 | 3 |
| `core/store` | `core/brain/secrets` | 7 | 1 |
| `core/store` | `core/audit` | 61 | 1 |
| `core/store` | `core/claims` | 68 | 1 |
| `core/store` | `core/rules` | 150 | 4 |
| `core/store` | `core/brain/notes` | 58 | 1 |
| `core/store` | `core/search` | 74 | 3 |
| `core/store` | `core/snapshots` | 6 | 1 |
| `core/store` | `core/store-migration` | 199 | 12 |
| `core/store` | `core/dream` | 106 | 3 |
| `core/store` | `core/topics` | 84 | 3 |
| `core/store` | `core/board` | 127 | 2 |
| `core/store` | `core/pulse` | 70 | 2 |
| `core/store` | `core/view` | 102 | 2 |
| `core/store` | `core/surface` | 29 | 1 |
| `core/store` | `core/upkeep` | 31 | 1 |
| `core/store` | `core/repairs` | 57 | 3 |
| `core/store` | `core/delivery` | 68 | 4 |
| `core/store` | `core/machine` | 1 | 41 |
| `core/brain/policy` | `core/claims` | 9 | 1 |
| `core/brain/policy` | `core/rules` | 14 | 5 |
| `core/brain/policy` | `core/brain/portability` | 7 | 1 |
| `core/brain/policy` | `core/search` | 10 | 1 |
| `core/brain/policy` | `core/dream` | 11 | 1 |
| `core/brain/policy` | `core/board` | 4 | 2 |
| `core/brain/policy` | `core/pulse` | 5 | 1 |
| `core/brain/policy` | `core/upkeep` | 20 | 2 |
| `core/brain/policy` | `core/brain/doctor` | 23 | 2 |
| `core/brain/policy` | `core/machine` | 1 | 6 |
| `core/brain/secrets` | `core/audit` | 3 | 1 |
| `core/brain/secrets` | `core/store-migration` | 4 | 1 |
| `core/brain/secrets` | `core/machine` | 1 | 3 |
| `core/audit` | `core/claims` | 3 | 2 |
| `core/audit` | `core/rules` | 6 | 7 |
| `core/audit` | `core/brain/notes` | 1 | 3 |
| `core/audit` | `core/sources` | 1 | 1 |
| `core/audit` | `core/search` | 11 | 10 |
| `core/audit` | `core/upkeep` | 9 | 1 |
| `core/audit` | `core/delivery` | 21 | 1 |
| `core/audit` | `core/brain/doctor` | 19 | 1 |
| `core/audit` | `core/brain/sessions` | 20 | 6 |
| `core/decision-model` | `core/claims` | 12 | 6 |
| `core/decision-model` | `core/rules` | 7 | 1 |
| `core/decision-model` | `core/search` | 11 | 8 |
| `core/decision-model` | `core/surface` | 5 | 1 |
| `core/decision-model` | `core/delivery` | 25 | 3 |
| `core/claims` | `core/rules` | 15 | 11 |
| `core/claims` | `core/brain/notes` | 7 | 7 |
| `core/claims` | `core/sources` | 12 | 2 |
| `core/claims` | `core/search` | 14 | 14 |
| `core/claims` | `core/commitments` | 12 | 2 |
| `core/claims` | `core/delivery` | 8 | 2 |
| `core/claims` | `core/brain/doctor` | 15 | 1 |
| `core/rules` | `core/brain/notes` | 21 | 19 |
| `core/rules` | `core/sources` | 10 | 4 |
| `core/rules` | `core/brain/portability` | 6 | 2 |
| `core/rules` | `core/search` | 17 | 6 |
| `core/rules` | `core/store-migration` | 4 | 1 |
| `core/rules` | `core/dream` | 23 | 6 |
| `core/rules` | `core/commitments` | 3 | 3 |
| `core/rules` | `core/upkeep` | 21 | 4 |
| `core/rules` | `core/repairs` | 11 | 4 |
| `core/rules` | `core/delivery` | 21 | 2 |
| `core/rules` | `core/brain/doctor` | 21 | 3 |
| `core/rules` | `core/brain/sessions` | 9 | 6 |
| `core/brain/notes` | `core/sources` | 8 | 3 |
| `core/brain/notes` | `core/brain/portability` | 7 | 3 |
| `core/brain/notes` | `core/brain/link-graph` | 6 | 2 |
| `core/brain/notes` | `core/search` | 6 | 7 |
| `core/brain/notes` | `core/surface` | 3 | 1 |
| `core/brain/notes` | `core/upkeep` | 18 | 2 |
| `core/brain/notes` | `core/delivery` | 12 | 1 |
| `core/brain/notes` | `core/brain/doctor` | 13 | 3 |
| `core/brain/notes` | `core/install` | 3 | 2 |
| `core/sources` | `core/commitments` | 2 | 1 |
| `core/sources` | `core/upkeep` | 10 | 4 |
| `core/sources` | `core/brain/sessions` | 7 | 1 |
| `core/brain/portability` | `core/search` | 3 | 2 |
| `core/brain/portability` | `core/snapshots` | 3 | 1 |
| `core/brain/portability` | `core/store-migration` | 2 | 1 |
| `core/brain/portability` | `core/machine` | 2 | 4 |
| `core/brain/link-graph` | `core/search` | 2 | 4 |
| `core/brain/link-graph` | `core/brain/doctor` | 2 | 3 |
| `core/search` | `core/store-migration` | 5 | 1 |
| `core/search` | `core/upkeep` | 27 | 3 |
| `core/search` | `core/delivery` | 22 | 10 |
| `core/search` | `core/brain/doctor` | 25 | 1 |
| `core/search` | `core/brain/sessions` | 5 | 1 |
| `core/search` | `core/maintenance` | 5 | 2 |
| `core/store-migration` | `core/dream` | 4 | 2 |
| `core/store-migration` | `core/view` | 1 | 1 |
| `core/store-migration` | `core/brain/doctor` | 12 | 1 |
| `core/store-migration` | `core/maintenance` | 6 | 5 |
| `core/dream` | `core/topics` | 21 | 5 |
| `core/dream` | `core/board` | 18 | 5 |
| `core/dream` | `core/upkeep` | 3 | 2 |
| `core/dream` | `core/delivery` | 3 | 6 |
| `core/dream` | `core/maintenance` | 1 | 2 |
| `core/topics` | `core/board` | 19 | 1 |
| `core/topics` | `core/view` | 19 | 12 |
| `core/topics` | `core/repairs` | 5 | 1 |
| `core/topics` | `core/delivery` | 5 | 2 |
| `core/commitments` | `core/delivery` | 6 | 2 |
| `core/commitments` | `core/brain/doctor` | 2 | 2 |
| `core/board` | `core/view` | 11 | 9 |
| `core/board` | `core/brain/sessions` | 4 | 10 |
| `core/pulse` | `core/view` | 14 | 5 |
| `core/surface` | `core/machine` | 1 | 3 |
| `core/upkeep` | `core/delivery` | 6 | `core/board`, `core/brain/link-graph`, `core/brain/notes`, `core/brain/policy`, `core/claims`, `core/decision-model`, `core/dream`, `core/fs`, `core/paths`, `core/pulse`, `core/rules`, `core/search`, `core/text`, `core/topics`, `core/view`; intended: `core/audit`, `core/commitments`, `core/egress`, `core/graph`, `core/integrity`, `core/snapshots`, `core/sources`, `core/store-engine`, `core/store-migration` |
| `core/upkeep` | `core/brain/doctor` | 5 | `core/board`, `core/brain/link-graph`, `core/brain/notes`, `core/brain/policy`, `core/claims`, `core/decision-model`, `core/dream`, `core/fs`, `core/paths`, `core/pulse`, `core/rules`, `core/search`, `core/text`, `core/topics`, `core/view`; intended: `core/audit`, `core/commitments`, `core/egress`, `core/graph`, `core/integrity`, `core/snapshots`, `core/sources`, `core/store-engine`, `core/store-migration` |
| `core/repairs` | `core/maintenance` | 1 | 1 |
| `core/delivery` | `core/brain/doctor` | 2 | 4 |
| `core/delivery` | `core/brain/sessions` | 2 | 3 |
| `core/machine` | `core/brain/sessions` | 8 | 1 |
| `core/install` | `cli` | 93 | 3 |

No pair of planned modules imports each other with imports against the plan in both directions.

Imports against the plan that have no import in the other direction are one-way and are work, not decisions. Summed by target module they are: `core/machine` 129, `mcp` 34, `core/project-history` 12, `core/snapshots` 7, `core/install` 6, `core/brain/sessions` 6, `core/search` 5, `core/maintenance` 5, `core/view` 4, `core/board` 3, `core/repairs` 3, `core/dream` 2, `core/commitments` 2, `core/surface` 2, `core/delivery` 2, `core/brain/link-graph` 1, together 223. With the 462 imports against the plan of the mutual pairs they make the total of 685 imports against the plan; 6567 imports follow it.

Two things are outside all of these numbers. Imports between units of one planned module are internal to it and are not counted. And 698 estimated edges have an end in a flat-root file that no group claims; the boundary check must tell those apart from imports that comply.

The dependency graph of this catalogue has no cycle, because a module may depend only on modules above it in the table.

## Context and host effects

A portable module imports no host module. What it needs arrives in a context: a type that the module itself defines, with read-only fields, holding only the values that module needs, such as resolved settings, the roots of the vault and the store, and the identity. A clock is a field only where time is part of what the module promises. There is no general context shared by all modules.

Effects: a portable module is never given a general way to run a program and never a command bridge. Choosing the program, its arguments, starting it and ending it stay in host modules and in the entry units. Where a portable operation needs something from outside, it receives one of two things: the resolved result, or an interface named for the one subject it serves, such as "ask the configured judge this question", whose implementation lives in a host module.

Who builds what: the entry units create the contexts from the host modules and own the long-lived handles and registries. A portable module creates a handle only from a context it was given, and whoever created the handle closes it.

Configuration is split. The configuration schema, its defaults and its validation live in a portable module, so that a portable module can type the settings it is given; that code imports nothing but kernel modules and discovers nothing about the host. It is planned in `core/paths` under that condition. Reading the configuration file, the environment and the platform directories stays in `core/machine`.

State inside a vault is portable: the description of where state lies inside a vault is not host code (item 3 of "Hypotheses").

Imports by portable modules today, estimated on 2026-12-13: of the configuration file `core/config.ts`, 134, all against the plan; of the state inside a vault, `core/state/`, 32, of which 1 against the plan; of host facilities (`core/platform-dirs.ts`, `core/runtime/`, `core/process/`, `core/maintenance/`), 71, all against the plan. The prescription above removes the first and the third. The commands:

```sh
python3 -I scripts/catalogue/measure.py uses docs/module-catalogue.json core/config.ts
python3 -I scripts/catalogue/measure.py uses docs/module-catalogue.json core/state/
python3 -I scripts/catalogue/measure.py uses docs/module-catalogue.json core/platform-dirs.ts core/runtime/ core/process/ core/maintenance/
```

## Tiers

A module is tier 2 when it owns a protocol for which at least one of three tests holds:

1. It decides how records written at the same time by several devices or processes are merged or ordered, or which of several devices may act, and a wrong outcome is stored and spreads to other devices.
2. It replaces or removes durable user data, and the earlier state can afterwards be rebuilt only from information that the module itself must write first and keep (a backup, an undo record, a tombstone). The order of those steps is the protocol.
3. It holds key material or decides who may read a secret.

The owner of such a protocol is tier 2 whatever its size. When the protocol is a small part of a module with another subject, the part is split out into a module of its own. Between one and eight modules are tier 2; if more than eight qualify, the boundaries are reconsidered, and if they stand, the cap is raised by a change of this catalogue, never by leaving a qualifying module at tier 1.

| Module | Test |
| --- | --- |
| `core/store-engine` | 1: append, partitions, clocks and the sync layout |
| `core/brain/secrets` | 3: encrypted custody of credentials |
| `core/brain/notes` | 1: which of several writers that read the same state of a note may write over it; a text lost there is stored and spreads with the vault |
| `core/rules` | 2: retires, merges, supersedes and expires rules, keeping what it replaces |
| `core/snapshots` | 2: a restore replaces the brain directory, which only the recovery point it archives first can rebuild |
| `core/store-migration` | 2: converts a legacy brain and removes it after its own backup |
| `core/dream` | 1: which device owns the pass, decided from records that several devices write |
| `core/pulse` | 1: the merge of the pulse board across devices |

Assessed and not made tier 2:

1. The lease of scheduled maintenance (`core/upkeep`): a single conditional write in a database local to one vault on one machine; it orders no records across devices and replaces no user data. Tier 1, with mutual exclusion as a promise.
2. The content repairs (`core/repairs`): an undo voids repair records, and the state before a repair is the superseded record that the append-only store keeps, so the module writes no backup of its own first; ordering across devices is the store's. Tier 1.
3. The lock and control channel of `core/serving`: between processes of one machine; nothing is stored that spreads. Tier 1.
4. The lock and atomic-write helpers of `core/fs`: primitives of one machine that merge nothing. Tier 1, not tier 0, because exclusive locking and atomic replacement are promises that storage relies on.
5. `core/board` and `core/topics`: their merge is the store's.
6. `core/brain/policy`: it decides who may write and holds no key; a wrong decision is corrected by the next read of the policy.
7. `core/egress`: it decides what may leave the machine and what is masked, and keeps no state between calls.

No candidate is open: the restore of a snapshot was the open one, and its test (item 10 of "Hypotheses") made `core/snapshots` tier 2. Tier 1 is every other domain module, the kernel modules `core/fs`, `core/graph` and `core/egress`, and every host module. Tier 0 is `core/text`, `core/integrity`, `core/paths` and the three entry units.

## Host and portable

A module is planned as host when what it is for needs the user's own machine: it installs into agent hosts, reads the configuration and the environment of the machine, starts processes, reads a local git repository, reads transcripts from local disk, or serves a local page or a protocol from a process. The host modules are `core/machine`, `core/brain/sessions`, `core/maintenance`, `core/project-history`, `core/install`, `core/pages` and `core/serving`. Every other module below composition is portable and keeps its layer even where some of its files use the process today: before the module is declared each such file either leaves it or loses that use.

Portable modules with at least one file that carries an indicator of process use, as of 2026-12-13. These are named indicators found as text (a mention of `node:child_process`, `Bun.spawn` or `Bun.$` for starting a process; of `process.env`, `Bun.env`, `process.cwd()`, `process.chdir(`, `homedir(`, `process.exit(` or `process.argv` for process state), each file counted once; they are estimates, not the uses the conventions define.

| Module | Files that start a process | Files that read process state | Files with either |
| --- | --- | --- | --- |
| `core/text` | 0 | 1 | 1 |
| `core/paths` | 0 | 1 | 1 |
| `core/egress` | 0 | 1 | 1 |
| `core/store` | 1 | 8 | 8 |
| `core/brain/policy` | 0 | 4 | 4 |
| `core/brain/secrets` | 2 | 5 | 5 |
| `core/audit` | 0 | 2 | 2 |
| `core/decision-model` | 0 | 4 | 4 |
| `core/claims` | 0 | 2 | 2 |
| `core/rules` | 0 | 3 | 3 |
| `core/brain/notes` | 0 | 1 | 1 |
| `core/sources` | 0 | 1 | 1 |
| `core/brain/link-graph` | 0 | 1 | 1 |
| `core/search` | 0 | 13 | 13 |
| `core/snapshots` | 1 | 1 | 1 |
| `core/store-migration` | 1 | 3 | 3 |
| `core/dream` | 1 | 8 | 8 |
| `core/board` | 1 | 4 | 4 |
| `core/pulse` | 2 | 4 | 6 |
| `core/view` | 0 | 1 | 1 |
| `core/upkeep` | 1 | 1 | `core/board`, `core/brain/link-graph`, `core/brain/notes`, `core/brain/policy`, `core/claims`, `core/decision-model`, `core/dream`, `core/fs`, `core/paths`, `core/pulse`, `core/rules`, `core/search`, `core/text`, `core/topics`, `core/view`; intended: `core/audit`, `core/commitments`, `core/egress`, `core/graph`, `core/integrity`, `core/snapshots`, `core/sources`, `core/store-engine`, `core/store-migration` |
| `core/delivery` | 0 | 1 | 1 |
| `core/brain/doctor` | 1 | 2 | 3 |

The other 8 portable modules have no file with either indicator.

## Where change happens

A file touch is one path under `src/` named by one commit. The touches are read from the release tag `v2.6.4`, from a fixed instant in UTC, without merges and without following renames, into a directory made for the purpose:

```sh
WORK="$(mktemp -d)"
git log -z --since=2026-09-14T00:00:00Z --no-merges --no-renames --name-only --pretty=format: v2.6.4 -- src > "$WORK/touches"
python3 -I scripts/catalogue/measure.py render docs/module-catalogue.json "$WORK/touches"
```

This gives 5383 touches from 158 commits. Two snapshots meet in the table: the touches come from the tag, and every other column from the tree and the data file of 2026-12-13. A path maps to its module by the data file, a path that no longer exists by its old place. `Imports against the plan` is the total of the module, `Host residue files` the number of files with either indicator of the previous section, and `-` marks a host module, an entry unit, or a row that is not a module.

Ranking by touches, estimated:

| Rank | Module | Touches | Share | Running total | Imports against the plan | Host residue files |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `cli` | 609 | 11.3% | 11.3% | 33 | - |
| 2 | `mcp` | 605 | 11.2% | 22.6% | 0 | - |
| 3 | `core/search` | 514 | 9.5% | 32.1% | 27 | 13 |
| 4 | `core/store` | 431 | 8.0% | 40.1% | 89 | 8 |
| 5 | `core/pulse` | 240 | 4.5% | 44.6% | 23 | 6 |
| 6 | `core/brain/doctor` | 238 | 4.4% | 49.0% | 17 | 3 |
| 7 | `core/dream` | 199 | 3.7% | 52.7% | 44 | 8 |
| 8 | `core/store-migration` | 175 | 3.3% | 55.9% | 27 | 3 |
| 9 | `core/rules` | 158 | 2.9% | 58.9% | 71 | 3 |
| 10 | `core/view` | 144 | 2.7% | 61.5% | 7 | 1 |
| 11 | flat roots, not claimed | 138 | 2.6% | 64.1% | - | - |
| 12 | `core/sources` | 130 | 2.4% | 66.5% | 16 | 1 |
| 13 | `core/delivery` | 128 | 2.4% | 68.9% | 12 | 1 |
| 14 | `core/claims` | 127 | 2.4% | 71.3% | 47 | 2 |
| 15 | `core/topics` | 127 | 2.4% | 73.6% | 20 | 0 |
| 16 | `core/install` | 127 | 2.4% | 76.0% | 3 | - |
| 17 | `core/brain/notes` | 125 | 2.3% | 78.3% | 34 | 1 |
| 18 | `core/brain/policy` | 124 | 2.3% | 80.6% | 22 | 4 |
| 19 | `core/upkeep` | 121 | 2.2% | 82.9% | 9 | 1 |
| 20 | `core/decision-model` | 95 | 1.8% | 84.6% | 25 | 4 |
| 21 | `core/brain/sessions` | 87 | 1.6% | 86.2% | 1 | - |
| 22 | `core/audit` | 83 | 1.5% | 87.8% | 44 | 2 |
| 23 | `core/paths` | 82 | 1.5% | 89.3% | 25 | 1 |
| 24 | `core/board` | 77 | 1.4% | 90.7% | 31 | 4 |
| 25 | `core/commitments` | 76 | 1.4% | 92.1% | 9 | 0 |
| 26 | `core/maintenance` | 46 | 0.9% | 93.0% | 0 | - |
| 27 | `core/machine` | 45 | 0.8% | 93.8% | 1 | - |
| 28 | `core/brain/secrets` | 41 | 0.8% | 94.6% | 5 | 5 |
| 29 | `core/brain/portability` | 40 | 0.7% | 95.3% | 12 | 0 |
| 30 | `core/brain/link-graph` | 38 | 0.7% | 96.0% | 7 | 1 |
| 31 | `core/surface` | 37 | 0.7% | 96.7% | 3 | 0 |
| 32 | `core/repairs` | 36 | 0.7% | 97.4% | 6 | 0 |
| 33 | `core/fs` | 31 | 0.6% | 98.0% | 2 | 0 |
| 34 | `core/project-history` | 25 | 0.5% | 98.4% | 0 | - |
| 35 | `core/text` | 24 | 0.4% | 98.9% | 6 | 1 |
| 36 | `core/egress` | 22 | 0.4% | 99.3% | 1 | 1 |
| 37 | `core/snapshots` | 22 | 0.4% | 99.7% | 0 | 1 |
| 38 | `core/graph` | 8 | 0.1% | 99.9% | 0 | 0 |
| 39 | `core/integrity` | 6 | 0.1% | 100.0% | 5 | 0 |
| 40 | `openclaw` | 1 | 0.0% | 100.0% | 1 | - |
| 41 | units that no longer exist | 1 | 0.0% | 100.0% | - | - |
| 42 | `core/pages` | 0 | 0.0% | 100.0% | 0 | - |
| 43 | `core/serving` | 0 | 0.0% | 100.0% | 0 | - |

The running total reaches 80 percent at rank 18.

The line is an order of priority, not a limit. Modules above it come first. Whatever such a module needs comes with it, wherever it ranks: every module in its `allow` and `intended` lists, and theirs in turn, because declaration is bottom-up; and every module whose imports must change to break a cycle it is part of, to retire an `exceptions` entry, or to remove a host dependency from it. A module below the line that none of this reaches waits.

After the end of the planned work the ranking orders no work and serves the review alone. The rank of a row without a door opens nothing by itself: [the graduation page](module-graduation.md#after-the-plan) names the findings that do, and the review reads the ranking of the 90 days before it.

## Flat roots

Of the 389 files that lie directly in `src/core` or `src/core/brain`, the groups of the data file claim 322 and leave 67. The files they leave took 138 of the 5383 touches, 2.6 percent. Since then every file of the two flat roots has an owner, and `tests/core/architecture/flat-root-owners.test.ts` holds that. A new row, `core/answers`, holds the rules commands and tools share when they shape an answer; it stands directly after `core/brain/policy`, which four of its files import, and it raises the ceiling of modules below composition to 40. An owner is a plan: recording it moves no file.

## Changing the catalogue

The catalogue changes by a pull request to both files, and `bun run boundaries:catalogue` passes on the result. When a module is declared, its row takes the layer, the tier and the `allow` of the declaration in the same change. An `intended` entry is removed when the dependency appears in `allow`. The measurements are repeated when they are used to decide something, not on a schedule.
