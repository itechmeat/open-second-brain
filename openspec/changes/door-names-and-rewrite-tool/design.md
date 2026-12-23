# Design

M marks a figure measured on the tree of `store-engine-release`, P a forecast on the merged graphs of the open changes.

## Decision 1. The guards that stay, and what they are judged by

| Guard | Without the option | With `--by-load-points` |
| --- | --- | --- |
| `load`, added files | Per statement; files of the door's module are free | Per load point, over all retargets together; no file is free |
| `load`, lost effect or lost package | Per statement | Per load point: kept only if a point would really lose the file or the package |
| `cycle`, files | A file of the target reaches the importer | The same |
| `cycle`, planned modules | The door's module reaches the importer's module | The same, except for a direction that exists already in the same edge set |
| `declaration` | Kept when a declaration would change | `allow` and `exceptions` are maintained by the program; `forbidExternal` still keeps the statement |
| `boundary` | Direction fault of rule Y2 | The same |
| `withheld` | A name the door does not export | The same, after a statement with several homes is split |
| `order` | Not asked | Kept when a load point would run two files in another order and one writes what the other reads or writes |
| `mock` | Not asked | Kept when a name would pass by a file that a test which loads the statement mocks, or meet one |

**Load points.** Each test, helper and script is a point of its own beside the entries, the hooks and the targets of imports on demand. A test loads few files, so it loses an effect or changes an order that every entry keeps.

**Order.** The runtime evaluates static imports depth first in source order. Two neighbouring files can change places without a visible difference when neither writes state that the other reads or writes, and any permitted order is reached by such swaps. Each file therefore gets marks for three places: it reads or writes the state of the tree, the state of the host, and the name and constants of the platform. What `load-effects.ts` does not list by name counts as all of them. A package reads and writes the host. The proof rests on facts of the repository, such as which accessors write, and a test holds them. A cycle needs no rule of its own: a member entered at another place is a change of order. On the tree of `main` the rule and the finer points together keep 231 statements that the option retargeted before (M).

**Imports under way at once.** `Promise.all([import(a), import(b)])` runs the files of the graph that is read first before the others, and a shorter way to a file can change which one that is. No reading of the code decides it, so both orders count as possible, for each pair of imports that may be under way together (`load-starts.ts`). A tree in which this order matters where it did not before is refused. A pair that depended on the time already is only listed: on the tree of `main` 1576 of 9976 pairs collide (M), nearly all through packages and code that is not proved, and keeping every statement in their graphs would have held up to 1416 of 3506 retargets on the tree measured before (M). The light doors begin their groups this way.

**A file that only reads.** Losing it matters only when an import on demand loads it later, after a writer. The guard keeps such a statement, and the comparison reports such a tree.

**Imports that never load.** The runtime drops an import without a value use, by the scopes of the language: a parameter with the same spelling is another name (`value-uses.ts`). The guard judges both readings, with such imports and without them, and keeps a statement that adds a file in either.

**Effects and packages.** Losing a file with a top-level effect changes behaviour as much as gaining one. The guard therefore stays, but the question is asked where it matters: at the load point.

**A direction that exists.** Four files of policy take format names: `settings-store-commit.ts`, `vault-scope/defaults.ts`, `vault-scope/index-admission.ts` and `vault-scope/index.ts` (M). Policy and the store engine are both in today's cycle of modules, and policy imports the row of the engine already. A second edge in that direction adds no member and no cycle. The guard of file cycles still holds for each of them. The edge sets are kept apart by kind, so a type-only edge does not excuse a value edge.

**Declarations.** Rule M2 makes `allow` and `exceptions` exact: an unused entry is an error, and so is a missing one. Policy and notes lack the store engine in `allow`, and nine declared modules name forwarders in `exceptions` (M): notes, policy, portability, secrets, sessions, claims, decision model, rules and search. Without maintenance by the program the last importer of each exception would stay on the forwarder, and the forwarder could never be removed. The program removes an entry without an importer, adds the door's module where layers, order and rule Y3 permit it, and updates the catalogue row. It derives the row of a module without a declaration from the imports of its files, and it writes both kinds of rows into the page of the catalogue. Where they do not permit it, the statement is kept as `declaration`.

The kept set is computed until it is stable: a kept statement can change the loads of others. The output is sorted, so two runs give the same bytes.

## Decision 2. The comparison is a command of its own

Repeating the program shows that nobody edited the result by hand. It does not show that the program is right. `bun scripts/relocate.ts verify-doors --base <ref> --scope <file> --report <file>` reads the base tree and the later tree and knows nothing of the rewrite rules:

1. With import and export statements removed, both versions of each changed file are equal. Layout by the formatter does not count, a comment inside such a statement does.
2. Each imported name resolves to the same declaration, as a value or as a type, as in the base. A type-only link anywhere on the way makes it a type. Import attributes stay.
3. The load sets of all points: nothing is added, and no file with a top-level effect and no package is lost.
4. The order of evaluation at all points stays, except between files that Decision 1 lets change places.
5. No run-time cycle of files is new.
6. No name leaves or meets a file that a test mocks, and no mock is left without a file that loads its path.
7. The lists of each `module.json` and the catalogue rows follow from the imports.
8. Files outside these rules are the scope list and the boundary records. The report lists each one.

It shares one thing with the rewrite: the reading of a single file (`load-facts.ts`, `load-effects.ts`, `load-starts.ts`, `value-uses.ts`). A fault there would pass both, so the listed classes have tests of their own.

As notes it lists what no import decides: two files that imports under way at once run in either order, in the base as well, when their graphs changed.

The scope list proves nothing beyond that its paths exist in the base. The report names those that still have importers.

Its tests build a wrong tree by hand for each rule and expect the finding.

**A run that stops.** The command checks every target before it writes, writes each file beside its target and renames it. A failed write names what is written. A repeated run computes the lists from the tree, not from its own edits, so it also finishes a run that stopped after the sources.

## Decision 3. Names that get a door

**Time.** 94 of the 103 importers of `brain/time.ts` (M) take `isoSecond`, `isoDate`, `compactRunStamp` or `relativeAge`, which read the clock when they get no date. The door withholds them today. Rewriting the calls to the forms with a stated instant would change what an invalid date does. So the door exports the four functions as they are. New portable code keeps taking the instant as an input, as rule C2 demands.

**Format names.** The engine reads 28 names of `core/store/constants.ts`. The new file `src/core/store-engine/format-names.ts` re-exports them through the exception the engine has today, and the door exports them. The declarations move in `forwarder-removal`, when no importer is left. `constants.ts` never forwards to the door, not even for one pull request: every hook that reads a setting key would then load the engine.

**Record checks.** `core/store/envelope.ts` holds second copies of seven checks. They end, and the file takes the checks from the door. `buildRecord` stays, because it mints an id and has another signature than the engine's. Recorded vectors run against both copies before one goes; a difference stops the slice.

## Alternatives not taken

- Edit the four policy files and the declarations by hand after the program: the rewrite would no longer be repeatable.
- Send every record helper to the door: 20 load points would gain files (P).
