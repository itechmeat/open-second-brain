# Module graduation

## Status and reach

This page is the fixed template of a graduation change in the source tree of Open Second Brain: the change that turns a planned module of the [module catalogue](module-catalogue.md) into a declared module (G1), and the later changes that bring it to graduated (G2). Its rules are those of the [module conventions](module-conventions.md), cited by id. A design names every step below in this order, says what the step decides for its module, and says why when a step does not apply. A design does not choose an answer this page already gives.

## Admission

This page holds two templates. A mechanical wave claims the files of planned rows into their roots; a substantive batch declares and graduates the modules whose files lie at their final paths. Each template has its own admission.

The mechanical wave starts only when all of these hold:

1. its design names the finding of "After the plan" that opens the work again, and the row that finding names;
2. the changes it depends on are merged, and its design names them;
3. `bun run boundaries:check -- --base origin/main` passes on `main`;
4. every move plan of an open change is reconciled with the wave plan: `bun scripts/relocate.ts direct --plan <file> --other <file>` refuses an overlap with the move plan of another open change;
5. the destinations of its rules file agree with the module catalogue and with the roots "Roots and claims" fixes.

The substantive batch starts only when all of these hold:

1. its design names the finding of "After the plan" that opens the work again, and the row that finding names;
2. the mechanical wave that claims the files of its rows is merged, and its design names the path map the wave published;
3. `bun run boundaries:check -- --base origin/main` passes on `main`;
4. no open change relocates a file of its rows by direct relocation;
5. the layer and the tier of each catalogue row of the batch stand.

## Mechanical wave

The wave is one direct relocation (R1 only) of every file its rules file places, with no shim and no behaviour change. Its eight steps:

1. **Inventory and ownership.** Derive the plan from the rules file against the catalogue (`bun scripts/relocate.ts derive --rules <rules.json> --out <plan.json>`) on the merged base. Review every `owner` line and every `shim` line of the derivation; a validated shim is never moved (R4). Complete the `manual` list by measurement, each entry with its reason.
2. **Reservation.** No other pull request owns the import graph while the wave runs. Every move plan of an open change is given to `direct` with `--other`; an `overlap` stops the work. A plan names final places, so a later plan does not move a file of the wave again (R3).
3. **The merged base and its saved measurement.** Measure the base the wave applies to: `--save <dir> --base origin/main` and `--module <name>` for each row. The wave measures again at its first task on the base it merges, and the design follows the program.
4. **Prerequisite cuts verified by their own checks.** A cut the move rests on lands in a pull request before the wave, never inside it (R1), and its own acceptance passes on the merged base before any file moves.
5. **Direct relocation.** Preview with `direct --plan <plan.json> --dry-run`, then apply with `direct --plan <plan.json>`: every importer rewritten to the final path in the same pull request, no file at an old path, no shim created (R3). A file that files outside a declared module import is not claimed into that module here; it is held by the rules file with its condition.
6. **References, catalogue and records.** The hand edits of the `manual` files, each one a path, a directory name, a row name or an inventory row and nothing else. `docs/module-catalogue.json` is data: its rows change by hand exactly as the derivation report says, in both catalogue forms, the JSON file and the tables of `docs/module-catalogue.md`; `bun run boundaries:catalogue` then validates the JSON file against the tree and the tables against it, and writes neither. Then `bun run boundaries:update -- --base origin/main --plan <plan.json>`, never by hand, the package list, and the OpenClaw bundle only when its bytes change.
7. **Proof of graph, load, resource and behaviour equivalence.** `direct` itself stages the mapped graph check; afterwards `verify` proves every changed file against the base, and the exact comparison (`--compare` with `--plan` and `--exact`) holds every load set equal. The surface snapshots and the store golden data pass unchanged; they are never regenerated in a wave.
8. **The merged path map.** The derived plan and the equivalence report stay in the folder of the change and move with it into the archive. Every later change of the phase reads final paths from that map and moves no file of it again.

## Substantive batch

The batch moves no file. Its ten steps:

1. **Measure the modules at their final paths on the merged base**: `--save <dir> --base origin/main` and `--module <name>`. Every pull request of the batch measures again at its first task, and the design follows the program.
2. **Level.** The batch reaches declared (G1); confirm tier, dependencies and the level it reaches, with the count of each unmet condition of G2 from the `unmet` lines.
3. **Dependencies.** Resolve what a declaration cannot carry: the incoming entries of M2, where a forced move whose importer's planned module may not import this module by layers (Y1) or by catalogue order, or whose dependency would close a cycle of `allow` (Y3), is cut first; `later` and `host` targets, cut before the declaration. `forbidExternal` (M3) is omitted while undeclared code still reaches the target, and the design states the condition that adds it.
4. **Context, host inputs and state.** Clear C1 by explicit context, C2, C3 and L1 cleared or carried, never added, and S1 and S2 by handles or by exceptions recorded on the contract page.
5. **Doors and own imports.** Own imports first: a sibling shim to its sibling; a shim whose target lies in an undeclared unit to that target (R3); a shim whose target lies in a declared module, and an inner file of a declared module, to that module's door with explicit context, never to the inner path (D1, R3). No entry of a declaration names a shim. The door takes the names `eligible` importers take today and the names the tier 2 adapter, its fault loader and its property tests need, each stated as a contract addition; one export per binding, from its defining file; nothing forwarded from another module (D3). Names that only tests use stay private, apart from names already taken through the path the door replaces. The door test pins the names literally.
6. **Declare bottom-up, in catalogue order inside the batch**: the catalogue's layer and tier, `allow` as listed, `exceptions` in the forms of M1. A name the door lacks is added to it as a stated contract addition, and its door test widened.
7. **Handlers and eligible outside importers**, under D6 with the accept file. An owned command or tool handler takes the door by a literal `await import` inside its async function, a demand point of D6; bindings are passed to synchronous helpers, and type imports stay static. A value read when a table is built takes the door statically only within D6, and otherwise keeps a recorded edge, pinned by name in the door test. Registrations stay unchanged. A census of text recognises static and literal dynamic imports of the door with equal populations. In-process tests of the routes are written first and pass on the base and the head. The load of each route is stated from its `route` line. An importer moves to the door as a whole file or not at all; a forced move happens under D6, a voluntary move needs the class `eligible` and D6, and every other importer has one disposition ("Dispositions").
8. **Contract page and tier tests** (T1, T2, T4): a contract page for the module, at most 80 lines, with `## State`, `## Exceptions` when it has any, and three to seven promises for tier 1 and 2; door and promise tests; the two-vault test of T4.
9. **Tier 2 evidence where the tier asks for it** (T3, [verification](verification.md)): protocol and fault verification through the door, complete no later than the pull request that declares the module.
10. **Records, loads and the remaining conditions of G2.** `bun run boundaries:update -- --base origin/main`, never by hand, which records for a caller only the imports it had before (D7); both catalogue forms and `bun run boundaries:catalogue`; the package list; the OpenClaw bundle only when its bytes change. Every pull request runs `--compare` against its merged base, with `--declared <n>` counting the new declarations of the batch, its accept file and, for a move without a shim, `--plan`.

A pull request of the phase holds one kind of work. A mechanical change is one pull request of any size. Substantive work is one pull request per group that a review can hold as one dependency transition or one protocol boundary, with its own acceptance, or several such transitions that share one admission and each keep their own acceptance; the fewest pull requests the dependencies allow. A pull request whose edit would make an existing requirement of `openspec/specs/` false carries that edit as a change of its own, with its delta, archived in that pull request.

## Measurement

The program decides, not a forecast. One command measures a module and the load points of a tree, and writes nothing to the tree:

```sh
bun run boundaries:measure -- --module <name> [--json]
bun run boundaries:measure -- --save <dir> [--base <ref>]
bun run boundaries:measure -- --compare <dir> [--module <name>] [--accept <file>] [--declared <n>] [--plan <moves.json>] [--raw] [--ceiling <numbers.json>]
```

`--module` prints, for one row:

- `file` lines for the files under its root, none for a row whose root does not exist yet, and `planned` lines for the files of the row outside the root;
- `allow` lines and `exception <path> <owner|unassigned> <form>` lines, the dependencies a declaration needs with the planned owner and the `until` form of M1;
- markers for the targets a declaration cannot carry: `inner`, a file of a declared module other than its door; `shim`, a validated shim; `host`, a file planned for a host row that lies in no declaration, imported by a portable module; `later`, a file planned for a module after this one in catalogue order or in a layer it may not import, and not `host`;
- `carried <rule> <file> [<target>]` for every baseline entry whose file or importing file lies in the module;
- `incoming <from> <to> <kinds> <class>` for every importer outside the module, with its class ("Classes of importers");
- `door <file> <name> value|type` for the names that `eligible` importers take;
- `level` with the level of a declared module and one `unmet <n> <count>` line per unmet condition of G2, or `level undeclared` for a row no declaration holds.

`--save <dir>` writes the load listing (each load point of D6 with its sorted file set and its dynamic importers), the number of files of each load point and of each route in `numbers.json`, the import graph with the validated shims, the report, the cycles form and the entries of `boundaries/cycle-cuts.jsonl`. With `--base <ref>` it measures the tracked files of that revision, written to a temporary tree, with the current code, and leaves the working tree untouched.

`--compare <dir>` compares the tree with a saved one. It prints an `added <point> <file>` line for each file added at an existing load point that D6 does not admit and the accept file does not list, `surplus` and `unknown` lines for what the accept file lists beyond that, a `route <point> <count> <files>` line for every load point that is new or gains a dynamic importer (only the module's own points with `--module`), the three `figure` lines, and `load points N added A removed R findings F`. Its figures are computed for both trees with the catalogue of the later one: the declared count changed by exactly `--declared` (0 by default), else a `declared changed by` line; the unlisted proposals and the proposals of the cycles form grew by none, else a `grown` line and a `new proposal` line for each proposal the saved tree lacks; and in each edge set no planned module joined a module cycle, else a `new cycle member <set> <module>` line. Before the catalogue assigns owners, every saved path that a later path succeeds (a validated shim the later tree holds at the saved path and the saved tree did not, or the move plan given with `--plan`) is read at that later path, in the saved graph and cut list too. With `--raw` nothing is admitted at an existing load point: a door and a kernel file added there are findings like any other file, a moved file counts at its later path only, and an accept file is a usage error. Exit 0 without a finding, 1 on a finding, 2 on a usage error, a saved directory it cannot read or a malformed accept file.

`--ceiling <numbers.json>` also holds the counts to a file of numbers: an `above point` or `above route` line for every load point and route that loads more files than its number there, or, without a number, than in the saved tree, and the line `figure ceiling <n> above`. A route is what a command, a tool or a hook loads on the way: the files its program starts with, its own file, and what its code opens on demand, of the handle behind a door only the groups it names. The count is an upper bound, since every branch of the code is in it.

The accept file is `openspec/changes/<change>/accepted-loads.json`, committed with the change: an object from load point paths to sorted lists of unique file paths. Each list equals the additions D6 does not admit at that point, exactly; an unknown point, a surplus file and a missing file are findings. The design gives the reason for every accepted set. A new load point is stated in the design from its `route` line, never in the accept file. A load point that existed and gains a dynamic importer is stated from its `route` line as well, and the files added at it that D6 does not admit are listed in the accept file like those of any other existing point.

The catalogue has its own command, `bun run boundaries:catalogue`, which runs `check` of `scripts/catalogue/measure.py` on `docs/module-catalogue.json` and `doc` on both catalogue forms, and fails when either fails.

## Roots and claims

The files of a row are every source file the catalogue plans for it: the files of its units and the flat-root files its groups match. Its root is the unit the row names when that unit exists; otherwise the existing unit that holds more than half of the files of the row, and the row is renamed to it; otherwise a new root named by the row, created by the mechanical wave. A row whose root does not exist yet is measured over its planned files. A feeder unit becomes a subdirectory of the root under its last path segment, without a prefix equal to the root's last segment; a flat-root file keeps its basename, and a collision is renamed in the move plan. A renamed row rewrites, in the same pull request, every `allow`, `intended` and `until` that names it, in both catalogue forms and in every declaration.

The files of a row are claimed into its root by direct relocation before the row is declared, in the mechanical wave. A module whose root already holds every file of its row that the rules of a relocation do not hold is declared in place in a substantive batch; a held file is claimed later under its stated condition. This order is fixed here, not chosen per design.

## Forms of `until`

Every entry of `exceptions` takes the form M1 gives for its target, with the owner the catalogue plans for the file; the gate checks it. The rows are tested in order:

| Target                                                                 | `until`                                                  |
| ---------------------------------------------------------------------- | -------------------------------------------------------- |
| A validated shim                                                       | the form the rows below give for the shim's target       |
| A file planned into this module                                        | `this file is claimed into this module`                  |
| A file planned for a module this one may import by layers and order    | `<owner> claims this file and the import uses its door`  |
| A file planned for a module this one may not import by layers or order | `the import is removed`                                  |
| A file planned for no module                                           | `a module claims this file and the import uses its door` |

A declaring part carries no entry that names a shim and none of the form `the import is removed`; `bun run boundaries:check -- --base <ref>` refuses them for a module the base does not record as declared. A file whose intended owner differs from the catalogue's is moved or re-planned first.

## Classes of importers

Each importer of a file of the module from outside it takes the first class that applies, over every edge kind from that importer into the module:

1. `planned`: the importer is planned into this module;
2. `development`: a file under `tests/`, or a file under `scripts/` that is no shipped file;
3. `reachable`: a path of import edges of any kind leads from a file of the module to the importer;
4. `forbidden`: the importer's planned module may not import this module by layers or order, or a line of `boundaries/cycle-cuts.jsonl` names one of its edges into the module;
5. `eligible`: every other importer.

An importer outside `src/` that is not `development` (a hook, a plugin, a shipped launcher) is judged as composition; an importer planned for no module is judged by the cut list alone. A `development` importer is listed and never eligible, and no `door` line comes from its names: it keeps its recorded edges (D5).

## Dispositions

An importer that does not move to the door has exactly one disposition, stated in the design:

1. claimed with the row;
2. a named cut;
3. the door when its own module is declared;
4. an accepted load (D6);
5. a dated open question.

## Acceptance

Each row of the acceptance table of a part has a command, a success condition and a known violation that must fail. A violation is made outside the checkout, in the place its command needs:

```bash
mkdir "$T/copy"
git ls-files -co --exclude-standard -z |
  while IFS= read -r -d '' f; do
    if [ -e "$f" ] || [ -L "$f" ]; then printf '%s\0' "$f"; fi
  done |
  tar --null -cf - -T - | tar -xf - -C "$T/copy"
ln -s "$PWD/node_modules" "$T/copy/node_modules"
```

In the copy the gate runs as `bun run boundaries:check`, without `--base`. A violation that needs no history is made in a disposable copy of the tracked and untracked files. A control that runs `bun scripts/relocate.ts verify`, a command with `--base`, or `--compare` against a saved tree is made in a detached worktree of the head, or of the base where the control says so, under the temporary directory, because a copy of the files has no history to read a base from. The copy is removed after each control.

## After the plan

The planned work on modules ended on 2026-12-26 with version 2.7.0. The [record of its check](../openspec/changes/archive/2026-12-27-modularity-stop-rule/check.md) gives the command, the figure and the outcome of each of the nine conditions.

Of the product changes below the entry units in 90 days, 84.7 percent belong to a row with a declaration, and the floor is 80. That figure counts ownership and nothing else. 67.6 percent lie in files inside a declared root, and the floor is 67.6. A third of the changes therefore lies behind no door.

### Code that is touched later

1. A pull request that only moves, declares or re-routes old code is not opened. Being old, flat or listed is no reason.
2. A feature or a fix may take an import to a door, or add a name to a door, when no load point gains a file. It does not have to. Touching a file obliges nobody to move it.
3. Rule R1 stays: a move and a change of behaviour never share a pull request. A move that a feature or a fix needs goes directly before it and names it.
4. A flat-root file moves once, into its module, on the day the door can take it.
5. The lists and the baseline shrink as a by-product. The update removes what is stale in the pull request that made it stale. Nobody works to shorten a list.
6. New code follows every rule for new code. A new unit may be a module from its first day.
7. A recorded reason or an end condition that has come true is used by the next change that edits that file, and is no work of its own.

### What opens the work again

Only these three findings, and only for the row they name:

| Finding | Decided by |
| --- | --- |
| Two repaired faults within 90 days that came from going round a door or into an undeclared file of the row | The maintainer, from the changelog |
| A protocol that meets a test of tier 2 appears in a row without evidence | The change that brings it, checked in review |
| The review names a row by the three tests below | The maintainer, on 2027-03-31 |

A failing gate does not open the work. It is repaired in the change that made it fail. A wish for a better figure does not open it either.

### The review

The maintainer holds one review, on 2027-03-31, with the boundary report, the ranking of the 90 days before and the table below. It answers two questions:

1. Does a row marked "Review" pass the three tests?
2. Are machines without the brain store still supported? If they are, the restore of a snapshot gets a model, without a door. If they are not, `core/snapshots` loses tier 2.

A row that passes gets a change of its own. If none passes, the table is closed and no new date is set.

### Rows without a door

A row gets a door when all three hold:

1. It takes at least 4 percent of the product touches of 90 days below the entry units, or at least two faults repaired in that time came from an importer that went round what the row promises.
2. No load point gains a file.
3. The door ends more exceptions of other modules than its own declaration adds, or it closes a protocol of tier 2.

The touches are those from 2026-09-24T00:00:00Z to 2026-12-23T00:00:00Z, and the last 30 days are the end of that window. A fix touch is a file named by a commit of the kind fix. "Imports of callers" counts pairs of a file of the commands, the tools, the hooks or the OpenClaw plugin and a file of the row. The last column gives the lines under `exceptions` that name a file of the row, and the files of other rows, no door, that the row imports.

| Row | Files | Touches, share | Last 30 days | Fix touches, commits | Imports of callers | Exceptions a door ends, needs | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `core/sources` | 56 | 137, 3.3 % | 27 | 31, 13 | 119 | 28, 66 | Review |
| `core/delivery` | 44 | 101, 2.4 % | 19 | 24, 15 | 77 | 2, 124 | Review |
| `core/audit` | 55 | 97, 2.3 % | 7 | 18, 11 | 111 | 93, 61 | Review |
| `core/repairs` | 24 | 50, 1.2 % | 45 | 15, 5 | 14 | 8, 63 | Review |
| `core/snapshots` | 9 | 29, 0.7 % | 1 | 22, 17 | 43 | 8, 32 | Review, for its protocol |
| `core/commitments` | 26 | 77, 1.8 % | 25 | 34, 9 | 41 | 6, 46 | No door |
| `core/brain/temporal` | 27 | 52, 1.2 % | 5 | 8, 8 | 53 | 1, 67 | No door |
| `core/surface` | 20 | 35, 0.8 % | 11 | 11, 3 | 29 | 1, 44 | No door |
| `core/egress` | 8 | 25, 0.6 % | 6 | 7, 7 | 26 | 30, 1 | No door |
| `core/answers` | 12 | 8, 0.2 % | 2 | 1, 1 | 87 | 31, 4 | No door |
| `core/graph` | 4 | 8, 0.2 % | 0 | 0, 0 | 2 | 11, 1 | No door |

No row reaches 4 percent. A cheap door without a fault to prevent is the door these tests exist to refuse, so the balance of the last column alone gives `core/audit`, `core/egress`, `core/answers` and `core/graph` none.

`core/snapshots` is the only row of tier 2 without a model. Until the review, a change to the order of the restore steps brings its model along.

### Flat files that stay

These 88 files lie directly in `src/core` or `src/core/brain`. "Room" means that the owner is declared and the file moves on the day its door can offer the names without a load point gaining a file. "Declaration, then room" means that the owner has no declaration yet.

| File under `src/core/` | Owner | Waits for |
| --- | --- | --- |
| `brain/artifact-ref-resolve.ts` | `core/store-engine` | Room |
| `brain/artifact-ref-view.ts` | `core/store-engine` | Room |
| `brain/audit-dirs.ts` | `core/paths` | Room |
| `brain/checkpoint-store.ts` | `core/store-engine` | Room |
| `brain/claude-memory-manifest.ts` | `core/brain/sessions` | Room |
| `brain/claude-memory-parser.ts` | `core/brain/sessions` | Room |
| `brain/claude-memory-paths.ts` | `core/brain/sessions` | Room |
| `brain/config-template.ts` | `core/install` | Room |
| `brain/dedup-hash.ts` | `core/egress` | Declaration, then room |
| `brain/derived-artifact.ts` | `core/store-engine` | Room |
| `brain/export-transcripts.ts` | `core/brain/sessions` | Room |
| `brain/freeze-marker.ts` | `core/store-engine` | Room |
| `brain/gitignore-guard.ts` | `core/install` | Room |
| `brain/host-memory-promotions.ts` | `core/brain/sessions` | Room |
| `brain/host-memory-write.ts` | `core/brain/sessions` | Room |
| `brain/host-path-free.ts` | `core/text` | Room |
| `brain/idea-lineage.ts` | `core/brain/sessions` | Room |
| `brain/idempotency-ledger.ts` | `core/store-engine` | Room |
| `brain/idempotency-reach.ts` | `core/store-engine` | Room |
| `brain/import-census.ts` | `core/brain/sessions` | Room |
| `brain/import-claude-memory.ts` | `core/brain/sessions` | Room |
| `brain/intent-review.ts` | `core/rules` | Room |
| `brain/ledger-shards.ts` | `core/store-engine` | Room |
| `brain/log-append-io.ts` | `core/store-engine` | Room |
| `brain/log-events-at-reach.ts` | `core/store-engine` | Room |
| `brain/log-jsonl.ts` | `core/store-engine` | Room |
| `brain/log.ts` | `core/store-engine` | Room |
| `brain/manifest.ts` | `core/brain/notes` | Room |
| `brain/near-duplicate.ts` | `core/text` | Room |
| `brain/no-vault.ts` | `core/store-engine` | Room |
| `brain/pack-stamp.ts` | `core/paths` | Room |
| `brain/parse-error.ts` | `core/text` | Room |
| `brain/path-constants.ts` | `core/paths` | Room |
| `brain/paths.ts` | `core/store-engine` | Room |
| `brain/payload-json.ts` | `core/text` | Room |
| `brain/payload-registry.ts` | `core/store-engine` | Room |
| `brain/present-time.ts` | `core/paths` | Room |
| `brain/project-identity.ts` | `core/paths` | Room |
| `brain/recent-turns.ts` | `core/brain/sessions` | Room |
| `brain/recompile.ts` | `core/brain/sessions` | Room |
| `brain/record-name.ts` | `core/store-engine` | Room |
| `brain/record-origin.ts` | `core/store-engine` | Room |
| `brain/regions.ts` | `core/text` | Room |
| `brain/runtime-notices.ts` | `core/install` | Room |
| `brain/scope-identity.ts` | `core/paths` | Room |
| `brain/sdk.ts` | `core/serving` | Room |
| `brain/session-checkpoint.ts` | `core/brain/sessions` | Room |
| `brain/session-lifecycle.ts` | `core/brain/sessions` | Room |
| `brain/session-recall.ts` | `core/brain/sessions` | Room |
| `brain/session-summary.ts` | `core/brain/sessions` | Room |
| `brain/sync-lockfile.ts` | `core/store-engine` | Room |
| `brain/tag-syntax.ts` | `core/text` | Room |
| `brain/temporal-extract.ts` | `core/paths` | Room |
| `brain/thread-topics.ts` | `core/brain/sessions` | Room |
| `brain/tool-outcome.ts` | `core/brain/sessions` | Room |
| `brain/types.ts` | `core/paths` | Room |
| `brain/undated-quantity.ts` | `core/text` | Room |
| `brain/vault-identity.ts` | `core/store-engine` | Room |
| `brain/vault-instruction-file.ts` | `core/runtime` | Room |
| `brain/wikilink.ts` | `core/text` | Room |
| `brain/yaml-parse.ts` | `core/text` | Room |
| `config.ts` | `core/runtime` | Room |
| `diff.ts` | `core/text` | Room |
| `doctor.ts` | `core/install` | Room |
| `fs-atomic.ts` | `core/fs` | Room |
| `fs-lock.ts` | `core/fs` | Room |
| `fs-utils.ts` | `core/fs` | Room |
| `lock-wait-allowance.ts` | `core/fs` | Room |
| `markdown-fence.ts` | `core/text` | Room |
| `math.ts` | `core/text` | Room |
| `migration-gate.ts` | `core/store-engine` | Room |
| `origin-channel.ts` | `core/paths` | Room |
| `path-safety.ts` | `core/fs` | Room |
| `record-path.ts` | `core/paths` | Room |
| `redactor.ts` | `core/egress` | Declaration, then room |
| `scope-key.ts` | `core/paths` | Room |
| `shell-quote.ts` | `core/text` | Room |
| `short-name.ts` | `core/paths` | Room |
| `sqlite-close.ts` | `core/fs` | Room |
| `sqlite-file-set.ts` | `core/fs` | Room |
| `strings.ts` | `core/text` | Room |
| `types.ts` | `core/paths` | Room |
| `validate.ts` | `core/paths` | Room |
| `vault-backing.ts` | `core/paths` | Room |
| `vault-presence.ts` | `core/paths` | Room |
| `vault.ts` | `core/paths` | Room |
| `vault-unexaminable.ts` | `core/paths` | Room |
| `version.ts` | `core/paths` | Room |
