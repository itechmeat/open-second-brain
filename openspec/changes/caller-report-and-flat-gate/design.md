# Design

Marks: M measured on the tree of this proposal, F forecast from the import graphs of this tree and the open door branches put together, never built.

## Decision 1. Who is a caller

Every TypeScript file of an entry unit, of `hooks` and of `plugins`.

- The entry units are found as rule L3 finds them: every directory directly under `src/` other than `src/core`. The four names of today are not written down, so a new entry point is a caller on its first day, with an empty list.
- The hooks fit the same rule. D1 and R4 bind them already, and they load on the routes where a wide load costs most.
- `plugins` is shipped. Its one TypeScript file imports nothing of the product (M), so its list is empty, and the rule keeps it so.

Only files that end in `.ts` are read, as everywhere in these programs. So a code file with another ending (`.mts`, `.cts`, `.tsx`, `.js`, `.mjs`, `.cjs`, `.jsx`) under `src`, `hooks` or `plugins` is refused by itself: it could load anything unseen, or give on a name from the middle of a chain. The tree holds none (M). Packages below a `node_modules` directory are left out.

Not callers: `tests` (D5 lets them reach inside) and `scripts` (not shipped). A caller therefore may not import a code file of `scripts`, `tests` or `plugins`: that would be a way round the list. No caller does it today (M). A file of `plugins` may import another one of `plugins`, which has the same list. An entry unit called `hooks` or `plugins` would share the list of that caller, so the name is refused.

## Decision 2. A name counts for the file that declares it

A target is not the path in the import. It is the file that declares the name. The gate follows re-exports, also those written as an import and an export, from file to file. It stops at the file that declares the name, or at the last file before a declared module.

| Import of a caller | Target |
| --- | --- |
| A name the file declares | that file |
| A name the file only forwards from an undeclared file | the file that declares it |
| A name forwarded from a declared module | the forwarding file, since the way into the module is judged there by D1 |
| A name through a shim | the file the shim points at; the edge to the shim stays under R4 |
| A name whose declaration only stands for an imported name | the file that declares the imported name |
| The whole file: a namespace, a side effect, an `await import` that is not taken apart, a `require` | that file and every undeclared file that declares a name it forwards |

This closes the plain relay: a listed file that starts to forward a name of an unlisted one brings the unlisted target into view for every caller that takes the name. It also makes the lists independent of the forwarding files. When `import-path-rewrite` turns a caller from a forwarder to the declaring file, the target is the same.

**Checked:** the preview of the rewrite tool, given the forwarding files that serve a door name, turns 166 statements of callers and none to a target the caller does not reach today (M). Given every forwarding file, it finds one flat file by path, `brain/dedup-index-cache.ts` behind `audit/dedup-telemetry.ts`. Counted by declaration it is on the lists of `cli` and `mcp` from the start.

A declaration only stands for an imported name in these forms: a constant or a default set to the name, also inside parentheses, casts and `!`; a type without parameters or arguments that is the name, its `typeof` or an `import("x").Name`, also inside parentheses; `import a = b.c`; a member of a namespace, by a dot or a literal in brackets, and a namespace taken apart into names; and a chain of these inside one file. Following them changes no list of today (M).

**What stays possible.** An undeclared file can hold a function of its own that calls new code, and a caller can use it. That is how product code grows and no relay. The gate judges who reaches which file, not what a file does.

**Known gaps, not chased.** These also count for the file that holds them: a function that gives back an `import()`; a constant set to an awaited `import()`; an object or a list that holds an imported name; an interface or a class that extends one; a `namespace` or a class with a member that is set to one; a type with arguments, such as `Readonly<F>`; a name declared twice, once as a value of its own and once as a type that stands for another.

## Decision 3. Loads the gate cannot see

The graph drops these forms for files outside `src/`, and goes on to do so, since the relocation tool reads it too; the gate reads them in the same parse. No rule refuses a computed `import()` in an entry unit. They exist in three files (M):

| Place | Form |
| --- | --- |
| `hooks/lib/hook-vault.ts` | one `require` of a literal path |
| `hooks/lib/pulse-watch-start.ts` | two `require` of a literal path |
| `src/cli/deps-bootstrap.ts` | two `import()` of a computed path |

1. A `require` of a literal relative path in a caller makes an edge like an import. So its target is judged. One that reaches past the door of a declared module, or a shim of one, is refused by D7 itself, since D1 and R4 read imports alone. None exists (M), so none is recorded.
2. Every loading form and every unresolved `import()` is counted per file and form. An `import()` of a template text counts as unresolved, since the graph follows a string literal alone; the path of a `require` is read from both.
3. A `require` whose path is computed, absolute or an address is the form `require()`, apart from `require` with a literal. So a recorded literal one cannot turn into it. None exists (M).
4. A use of `require` or `createRequire` that is no plain call is the form `require as a value`: another name for it, `require.call`, a cast, `(0, require)`, a member of `globalThis`, `module` or `process.mainModule`, a binding taken from one. None exists (M).
5. The counts of today are recorded once. A higher count, or a form in another file, is refused. A count is bound to the recorded path and moves only with the whole file, as Decision 7 says. L1 goes on to forbid `require` under `src/`.
6. An import error in a hook or a plugin is a finding of the gate and an error of the report, as it is under `src/`; a `require` whose path has no extension counts as one. A measurement and the proof of a relocation do not refuse it, since a run time resolves such a path and both accepted it before. An `import x = require(...)` of a sum of texts is a syntax error, and the finding names the first text alone; that is left so, since no such file compiles.

**Not seen, and not chased.** A program a caller starts as a child process, and a worker: they load by a path given to the system. Text run as code (`eval`, `new Function`, `node:vm`), the inner functions of `node:module` such as `_load`, and a member whose name is computed (`globalThis[name]`). A symbolic link, and a file without an ending that is started by its first line. The report does not claim to count any of them.

## Decision 4. One caller that goes through another

Y2 does not judge hooks, and `hooks/active-inject.ts` imports two files of `src/cli` (M). A hook could so use what only the list of `cli` allows. The other direction exists as well: two files of `src/cli` import `hooks/lib/stdin.ts` (M). The four edges are recorded, and a new edge from `hooks` or `plugins` to an entry unit, or from an entry unit to `hooks`, is refused. Imports between entry units stay with Y2.

These four lines follow no moved file: a move of one of the files they name removes the edge or needs a decision of its own. The counts of Decision 3 do follow one (Decision 7).

## Decision 5. Rule D7 and its first scope

**D7.** What a caller takes from `src/core` is declared behind the door of a declared module, is reached by an edge the baseline records under D1 or R4, or is declared in a file that the list of the caller holds. Until the lists cover the units, the rule judges only targets in the two flat roots. Static.

A type counts like a value.

**Lists of targets, not of edges.** A new command needs `config.ts` as much as the ones that import it today. A list of edges would refuse each new command, and the way out would be an edit by hand. The price is that edges can grow while a list stays equal, so the report states both.

Figures by declaration, files on the list and pairs of importer and file (M):

| Caller | Flat files | Pairs | Files in undeclared units, not gated yet | Pairs |
| --- | --- | --- | --- | --- |
| `cli` | 69 | 346 | 353 | 795 |
| `mcp` | 68 | 326 | 250 | 622 |
| `openclaw` | 7 | 7 | 4 | 4 |
| `hooks` | 23 | 66 | 93 | 185 |
| `plugins` | 0 | 0 | 0 | 0 |

## Decision 6. The files

`boundaries/callers/<caller>.txt`: one path relative to the repository per line, sorted by code unit, each once, with a final line feed. A caller without a target has no file.

`boundaries/callers/loads.jsonl`: one line for each recorded count of Decision 3 and each edge of Decision 4, sorted.

`boundaries/recorded.txt` gets the line `callers flat-roots`. It is permanent like the line of a rule. The word after `callers` is the scope, so that the later change can record the units at a moment of its own.

A line holds no owner and no condition. Both follow from the catalogue, and the report derives them.

## Decision 7. How a flat list changes

A line is stale when no file of the caller takes a name the file declares, or when the file is gone. The update removes it. A line the base lacks is refused. There is no successor: L4 lets no new file into a flat root, so no flat target can have a new path. A flat file that moves into a unit leaves the list, and its new path is not judged until the units are.

**A moved file with a recorded count.** The update with a base moves a line of `loads.jsonl` to a new path when the old file is gone and exactly one file that the base lacks, of the same caller, holds that form with the same count. The gate with the base accepts the moved line by the same test, so no line can be gained: a copy beside the old file, a split, a higher count, two files that both fit, a file the base holds already, another form and another caller are refused. Two files that become one keep the count of one. Without a base nothing moves. A split of `hooks/lib/hook-vault.ts` or `hooks/lib/pulse-watch-start.ts` therefore leaves the load in the file at the recorded path, and the finding says so.

**The dry run (M).** Thirteen open branches were read by the gate as built and compared with the lists and `loads.jsonl` of this change: the doors of search, topics, the task board, the pulse board, the human view, upkeep, upkeep with diagnostics and the host group, the seams of the store migration and of dream, the corrections for store appends and for a given configuration path, and the door names with the rewrite tool. None adds a flat target, a load, an edge between callers or a refused file. Each was read as it stands, not merged. An import of `brain/note-path.ts`, which the branch of the dream seams still has, is an edge to a shim and judged by R4.

The host group takes one flat file less for `hooks` and one less for `mcp`. Joined with this change it leaves two stale lines, which the update removes.

The dry run is repeated on the day of the merge. If it finds a target of an open change, the lists take it in or this part waits; the report merges in either case.

**A revert.** Reverting a change that took the last import of a listed file brings back a line the base lacks, and the gate refuses it. This is so for D1 today. It is not solved here: the revert keeps the import at its new place, or the maintainer decides about the red check by hand.

**A listed file folded into an unlisted one.** When a flat file moves its code into another flat file that a caller does not list, and leaves a forward behind, the caller has a new target that no update can add. The same pull request turns the caller to a door.

**Two pull requests that each take one of the last two uses.** Both pass alone, and the line is stale once both are merged. Run the update after every merge of the series.

**What a refusal says.** Each finding of D7 ends with the next step: the door of the owner, an import in place of a load, the update for a stale line or a moved count, or the file of the base for a line written by hand.

## Decision 8. The report

The key `callers` holds for each caller:

| Key | Meaning |
| --- | --- |
| `doorEdges` | pairs of a file and a door |
| `innerByModule` | edges to inner files per declared module; the gate refuses those by `require` |
| `shimByModule` | recorded edges to shims, per module or unit of the target |
| `listedTargets` | undeclared targets, flat files and files of units apart |
| `listedEdges` | pairs behind them, in the same two parts |
| `listedByOwner` | targets per row of the catalogue |
| `withoutOwner` | targets no row claims |
| `unresolvedLoads` | the counts of Decision 3 |
| `entryEdges` | edges to a file of another caller: Decision 4, and between entry units |

Beside the key `callers` stands the key `recorded` with `flatRoots` and `units`, each `true` or `false`: whether the lists of that scope are recorded. The schema number rises. The text form prints one line per caller. The gate prints the listed targets and edges of each caller after its verdict and never fails for them.

The figures of a base are had with `boundaries:measure -- --save <dir> --base <ref>`, which writes the report of that revision. The gate itself does not build the graph of the base, since that would double its time.

**What a check of the end of the work reads.** Edges past doors per module, so also per graduated module; direction faults, which the report has; an owner for each exception; whether the rule is on. The reason of each recorded inner edge comes with `caller-imports-through-doors`. How much of the churn the modules cover needs a measurement of its own.

## Alternatives

- **Wait for the full gate.** Then growth is seen once, at the end. The flat roots hold 98 of the 380 targets of the forecast (F), each counted once.
- **The path in the import as the target.** Every relay passes, and the rewrite would look like growth.
- **A lint rule on paths.** It knows neither declarations nor a base.
