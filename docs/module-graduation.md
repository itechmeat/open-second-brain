# Module graduation

## Status and reach

This page is the fixed template of a graduation change in the source tree of Open Second Brain: the change that turns a planned module of the [module catalogue](module-catalogue.md) into a declared module (G1), and the later changes that bring it to graduated (G2). Its rules are those of the [module conventions](module-conventions.md), cited by id. A design names every step below in this order, says what the step decides for its module, and says why when a step does not apply. A design does not choose an answer this page already gives.

A graduation change may span several pull requests, its parts, under the rule of `openspec/project.md`: the design names every part with its own acceptance, `tasks.md` has one section per part, and the last part archives the change.

## Admission

A graduation change starts only when all of these hold:

1. the changes it depends on are merged, and its design names them;
2. `bun run boundaries:check -- --base origin/main` passes on `main`;
3. no open change relocates the files of the row: `bun scripts/relocate.ts check --plan <file> --other <file>` refuses an overlap with the move plan of another open change;
4. the layer and the tier of the catalogue row stand.

## Steps

1. **Measure** on the merged base: `--save <dir> --base origin/main` and `--module <name>`. Every part measures again at its first task, and the design follows the program.
2. **Level.** The change reaches declared (G1). The design lists each unmet condition of G2 with its count from the `unmet` lines.
3. **Root and claims** by "Roots and claims", the rename of a row with every reference to it included.
4. **Parts**, of these kinds: relocations (R1 only); seams (context, host inputs, state, own imports, the door before the `module.json`); tier 2 evidence (at any time up to the declaration, T3); the declaration; routes, which may join the declaration; door rewrites of the outside importers of files claimed into the declared module (D6, `bun scripts/relocate.ts rewrite`); shim removal. Each part has its own acceptance, starts from the merged part before it, and needs no relocation made in a later part. A part holds 70 to 90 changed files; a smaller part states why nothing compatible can join it, and the design fixes in advance which whole items move when a part passes 90 files at its first task. A part whose edit would make an existing requirement of `openspec/specs/` false carries that edit as a change of its own, with its delta, archived in that part.
5. **Clear** what the declaration cannot carry: the incoming entries of M2, where a forced move whose importer's planned module may not import this module by layers (Y1) or by catalogue order, or whose dependency would close a cycle of `allow` (Y3), is cut in an earlier part; `later` and `host` targets, cut before the declaration; the context of C1; S1 and S2, by handles or by exceptions recorded on the contract page; C2, C3 and L1, cleared or carried, never added. `forbidExternal` (M3) is omitted while undeclared code still reaches the target, and the design states the condition that adds it.
6. **Own imports**: a sibling shim to its sibling; a shim whose target lies in an undeclared unit to that target (R3 step two); a shim whose target lies in a declared module, and an inner file of a declared module, to that module's door with explicit context, never to the inner path (D1, R3). A name the door lacks is added to it as a stated contract addition, and its door test widened. No entry of the declaration names a shim.
7. **Declare**: the catalogue's layer and tier, `allow` as listed, `exceptions` in the forms of M1.
8. **Door**: the names `eligible` importers take today, and the names the tier 2 adapter, its fault loader and its property tests need, each stated as a contract addition; one export per binding, from its defining file; nothing forwarded from another module (D3). Names that only tests use stay private, apart from names already taken through the path the door replaces. The door test pins the names literally.
9. **Importers**: an importer moves to the door as a whole file or not at all. An importer of a file claimed into the declared module stays on its recorded shim edge until it moves (R3). A forced move happens under D6; a voluntary move needs the class `eligible` and D6. Every other importer has one disposition ("Dispositions").
10. **Routes**: an owned command or tool handler takes the door by a literal `await import` inside its async function, a demand point of D6; bindings are passed to synchronous helpers, and type imports stay static. A value read when a table is built takes the door statically only within D6, and otherwise keeps a recorded edge, pinned by name in the door test. Registrations stay unchanged. A census of text recognises static and literal dynamic imports of the door with equal populations. In-process tests of the routes are written first and pass on the base and the head. The load of each route is stated from its `route` line.
11. **Contract and tests**: a contract page for the module, at most 80 lines, with `## State`, `## Exceptions` when it has any, and three to seven promises for tier 1 and 2 (T1, T2); door and promise tests; the two-vault test of T4; tier 2 evidence through the door (T3, [verification](verification.md)).
12. **Records and acceptance**: `bun run boundaries:update -- --base origin/main`, never by hand; both catalogue forms and `bun run boundaries:catalogue`; the package list; the OpenClaw bundle only when its bytes change. Every part runs `--compare` against its merged base, with `--declared 0` or `--declared 1`, its accept file and, for moves without a shim, `--plan`.

## Measurement

The program decides, not a forecast. One command measures a module and the load points of a tree, and writes nothing to the tree:

```sh
bun run boundaries:measure -- --module <name> [--json]
bun run boundaries:measure -- --save <dir> [--base <ref>]
bun run boundaries:measure -- --compare <dir> [--module <name>] [--accept <file>] [--declared <n>] [--plan <moves.json>]
```

`--module` prints, for one row:

- `file` lines for the files under its root, none for a row whose root does not exist yet, and `planned` lines for the files of the row outside the root;
- `allow` lines and `exception <path> <owner|unassigned> <form>` lines, the dependencies a declaration needs with the planned owner and the `until` form of M1;
- markers for the targets a declaration cannot carry: `inner`, a file of a declared module other than its door; `shim`, a validated shim; `host`, a file planned for a host row that lies in no declaration, imported by a portable module; `later`, a file planned for a module after this one in catalogue order or in a layer it may not import, and not `host`;
- `carried <rule> <file> [<target>]` for every baseline entry whose file or importing file lies in the module;
- `incoming <from> <to> <kinds> <class>` for every importer outside the module, with its class ("Classes of importers");
- `door <file> <name> value|type` for the names that `eligible` importers take;
- `level` with the level of a declared module and one `unmet <n> <count>` line per unmet condition of G2, or `level undeclared` for a row no declaration holds.

`--save <dir>` writes the load listing (each load point of D6 with its sorted file set and its dynamic importers), the import graph with the validated shims, the report, the cycles form and the entries of `boundaries/cycle-cuts.jsonl`. With `--base <ref>` it measures the tracked files of that revision, written to a temporary tree, with the current code, and leaves the working tree untouched.

`--compare <dir>` compares the tree with a saved one. It prints an `added <point> <file>` line for each file added at an existing load point that D6 does not admit and the accept file does not list, `surplus` and `unknown` lines for what the accept file lists beyond that, a `route <point> <count> <files>` line for every load point that is new or gains a dynamic importer (only the module's own points with `--module`), the three `figure` lines, and `load points N added A removed R findings F`. Its figures are computed for both trees with the catalogue of the later one: the declared count changed by exactly `--declared` (0 by default), else a `declared changed by` line; the unlisted proposals and the proposals of the cycles form grew by none, else a `grown` line and a `new proposal` line for each proposal the saved tree lacks; and in each edge set no planned module joined a module cycle, else a `new cycle member <set> <module>` line. Before the catalogue assigns owners, every saved path that a later path succeeds (a validated shim the later tree holds at the saved path and the saved tree did not, or the move plan given with `--plan`) is read at that later path, in the saved graph and cut list too. Exit 0 without a finding, 1 on a finding, 2 on a usage error, a saved directory it cannot read or a malformed accept file.

The accept file is `openspec/changes/<change>/accepted-loads.json`, committed with the change: an object from load point paths to sorted lists of unique file paths. Each list equals the additions D6 does not admit at that point, exactly; an unknown point, a surplus file and a missing file are findings. The design gives the reason for every accepted set. A new load point is stated in the design from its `route` line, never in the accept file. A load point that existed and gains a dynamic importer is stated from its `route` line as well, and the files added at it that D6 does not admit are listed in the accept file like those of any other existing point.

The catalogue has its own command, `bun run boundaries:catalogue`, which runs `check` of `scripts/catalogue/measure.py` on `docs/module-catalogue.json` and `doc` on both catalogue forms, and fails when either fails.

## Roots and claims

The files of a row are every source file the catalogue plans for it: the files of its units and the flat-root files its groups match. Its root is the unit the row names when that unit exists; otherwise the existing unit that holds more than half of the files of the row, and the row is renamed to it; otherwise a new root named by the row, created by the first relocation part. A row whose root does not exist yet is measured over its planned files. A feeder unit becomes a subdirectory of the root under its last path segment, without a prefix equal to the root's last segment; a flat-root file keeps its basename, and a collision is renamed in the move plan. A renamed row rewrites, in the same pull request, every `allow`, `intended` and `until` that names it, in both catalogue forms and in every declaration.

A module is declared in place when its root exists and holds the files its door needs; its other files are claimed afterwards, in relocation parts into the declared module. Claims come first, in a relocation part of their own, only when the root does not exist yet or lacks a file the door needs. This order is fixed here, not chosen per design.

## Forms of `until`

Every entry of `exceptions` takes the form M1 gives for its target, with the owner the catalogue plans for the file; the gate checks it. The rows are tested in order:

| Target | `until` |
| --- | --- |
| A validated shim | the form the rows below give for the shim's target |
| A file planned into this module | `this file is claimed into this module` |
| A file planned for a module this one may import by layers and order | `<owner> claims this file and the import uses its door` |
| A file planned for a module this one may not import by layers or order | `the import is removed` |
| A file planned for no module | `a module claims this file and the import uses its door` |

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

Each row of the acceptance table of a part has a command, a success condition and a known violation that must fail. A violation is made in a disposable copy of the tracked and untracked files, under a temporary directory `$T`, never in the checkout:

```sh
mkdir "$T/copy"
git ls-files -co --exclude-standard | tar -cf - -T - | tar -xf - -C "$T/copy"
ln -s "$PWD/node_modules" "$T/copy/node_modules"
```

In the copy the gate runs as `bun run boundaries:check`, without `--base`. A control that needs the base runs in a detached worktree of the part's head. The copy is removed after each control.
