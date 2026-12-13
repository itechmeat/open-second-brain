# Design

## Context

Facts about the tree this change is written against. Counts are measurements of that tree by throwaway parser prototypes; they explain the design and go stale. A count that has drifted is re-measured and recorded, never a reason to stop (see `tasks.md`).

1. `docs/module-conventions.md` is the binding source for every term used here: import edge and its five forms, the kinds (type-only, value, dynamic, run-time), unit, flat root, entry unit, module, baseline (rule B1) and the rule ids. Where this design and that document disagree, the document wins and the disagreement is recorded in the summary.
2. `src/` holds 1975 files whose name ends in `.ts` (two of them `.d.ts`) and 11 other files (templates, a page, images, one Markdown file), none of them directly in a flat root, in four top directories: `cli`, `mcp`, `openclaw`, `core`. By rule L3 they form 81 units: 3 entry units, 28 directories directly under `src/core` other than `brain`, 48 directories directly under `src/core/brain`, and the two flat roots (44 files directly in `src/core`, 345 directly in `src/core/brain`). No file lies directly in `src/`. No `module.json` exists. No directory under `src/` has a name that starts with a dot.
3. Specifiers between source files are relative and carry the `.ts` extension. Resolved exactly as written, with no extension added and no index lookup, every relative specifier in the tree names an existing file. Two relative specifiers resolve outside `src/`: `hooks/lib/stdin.ts` and `package.json`.
4. The tree holds about 14600 distinct pairs of importing file and target: about 13100 with a source file as target and about 1500 with an external target. Two dynamic `import()` expressions have no string literal. 4 statements are `export *`. About 28 calls of `require()` exist.
5. Cycles depend on the edge set. Over value edges alone no two files form a cycle. Over run-time edges (value and dynamic) two cycles exist, of 96 and 11 files. Over all edges two cycles exist, of 223 and 11 files. Lifted to units with the two flat roots counted as two vertices, 74 of the 81 units form one cycle under each of the three edge sets, value edges included, although no two files form a value cycle. That figure is an effect of the flat roots: `core` and `core/brain` are hubs, and an edge from unit A into one file of a flat root together with an edge from another file of that flat root into unit B reads as a path from A to B that no file follows. A flat root never becomes a module and has no `allow` list, so the figure would stay high while real cycles between units are cut. The unit cycles without the flat roots were not measured; the first real report gives them. `tests/core/architecture/import-cycles.test.ts` already asserts that static import statements form no cycle; it uses regular expressions and its own edge set, and this change does not touch it.
6. Direction faults by rule Y2: 37 distinct edges. `src/cli` to `src/mcp` in 33 of them, `src/core` to `src/cli` in 3, `src/openclaw` to `src/mcp` in 1.
7. Distinct files of `src/core` imported from `src/cli`: 581; from `src/mcp`: 439; from `src/openclaw`: 11.
8. About 100 files under `src/core` hold one of the member accesses that rule C2 names, and about 26 hold a use that rule C3 names.
9. Code outside `src/` imports source files: `tests/` holds about 3100 `.ts` files with about 14000 import statements that name a path under `src/`, `hooks/` 48 files with about 240, `scripts/` 16 files with about 36, `plugins/` one file with none. Rule B1 records the edges from tests to inner files of a module when that module is declared, so these importers belong to the graph.
10. Parsing with `ts.createSourceFile` and walking once takes about 1.0 second for `src/`, 1.7 seconds for `tests/` and under 0.1 second for the other roots on a development machine. A second walk per source file adds a few hundred milliseconds.
11. `tsconfig.json` includes `scripts/**/*.ts` and `tests/**/*.ts`, so the script and the tests are type-checked, linted and formatted by the gate. `verbatimModuleSyntax` and `esModuleInterop` are on; existing tests import the parser as `import ts from "typescript"`.
12. `package.json` `files` lists single launcher files of `scripts/`, never the directory, so nothing this change adds is packed.
13. The Windows job and the Linux job cut the suite into shards by timing files; a test file those files do not list weighs the median (a few hundred milliseconds). `CLAUDE.md` "Windows test shards": a pull request that adds a test file slower than a few seconds on Windows folds its own CI run into the Windows timing file.
14. `tests/helpers/temp-dir.ts` exports `tempDirs()`, the factory for temporary directories that a test file is guaranteed to remove.

## Goals / Non-Goals

**Goals:**

1. Import edges exactly as the conventions define them: five forms, three kinds, source and external targets never merged.
2. An inventory of every file under `src/`, of any extension, from which units, declarations and layout facts follow; units by rule L3, from the path alone.
3. The importers outside `src/` (tests and the other TypeScript roots) as participants of the graph with no unit, kept out of every metric of the source tree.
4. Cycles at file level and at unit level, over three edge sets, as maximal strongly connected components.
5. Direction faults by rule Y2.
6. Counts of the uses rules C2, C3, L1 and D2 name that a shrinking baseline can rest on: not changed by a rename, an alias of an import, a shadowed local or an alternate spelling, as far as syntax inside one file can tell; where it cannot, the file is marked.
7. Breach records in the two shapes rule B1 gives a baseline entry, with a rule id type that already holds every Static rule.
8. A report with the progress numbers, as text and as JSON, deterministic and independent of the platform.
9. The whole run on the real tree within eight seconds on Linux.

**Non-Goals:**

1. A gate. Nothing fails because of what the report finds in the real tree; no CI step, no pre-commit line, no baseline file. The one real-tree test case gates the consistency of the program with itself, nothing about the tree (Decision 11).
2. Reading the content of a `module.json`. The door rules (D1, D3, D4), the declaration rules (M1 to M3), the layer rules (Y1, Y3) and the shim rules (R2, R4) are not checked.
3. Deciding which code under `src/core` is host code. The policy input for it exists and is empty.
4. Proposing which edges to cut in a cycle.
5. Any change under `src/`, to `tests/core/architecture/import-cycles.test.ts`, to `.githooks/`, `CLAUDE.md` or `docs/`, or to `.github/` apart from `.github/windows-test-timings.json` when Decision 13 item 2 requires it.
6. A type checker. Everything is decided from the syntax of one file at a time.

## Decisions

Decisions are numbered "Decision 1" to "Decision 13". Ids such as `L4` or `C2` always mean rules of `docs/module-conventions.md`.

### Decision 1. Files

New files, and no others apart from the one line of Decision 12:

| Path | Holds |
| --- | --- |
| `scripts/module-boundaries.ts` | the entry: argument parsing, `runModuleBoundaries`, exit codes |
| `scripts/boundaries/types.ts` | the shared types of Decision 2 |
| `scripts/boundaries/tree-files.ts` | `listTreeFiles`, `listImporterFiles` |
| `scripts/boundaries/units.ts` | `unitOf`, `listUnits`, `listDeclarations`, `partitionUnit` (pure) |
| `scripts/boundaries/scopes.ts` | `resolvesToLocal`: the syntactic binding lookup of Decision 7 |
| `scripts/boundaries/imports.ts` | `collectImports`: one parsed file to its raw imports and the counted forms of L1 and D2 |
| `scripts/boundaries/process-uses.ts` | `collectProcessUses`: one parsed file to its counted uses of C2 and C3 |
| `scripts/boundaries/resolve.ts` | `resolveSpecifier` |
| `scripts/boundaries/graph.ts` | `buildGraph`: reads the tree, parses each file once, returns the graph; `exactFileExists` |
| `scripts/boundaries/cycles.ts` | `stronglyConnected`, `fileCycles`, `unitCycles` |
| `scripts/boundaries/directions.ts` | `directionFaults` |
| `scripts/boundaries/breaches.ts` | `collectBreaches` |
| `scripts/boundaries/report.ts` | `buildReport`, `renderReportJson`, `renderReportText` |
| `tests/helpers/boundaries-tree.ts` | `writeBoundariesTree(root, files)`: writes a map of relative path to text below `root`, creating parent directories |
| `tests/scripts/boundaries-imports.test.ts` | Decision 4 |
| `tests/scripts/boundaries-units.test.ts` | Decision 3 |
| `tests/scripts/boundaries-process-uses.test.ts` | Decision 7 |
| `tests/scripts/boundaries-graph.test.ts` | Decisions 5, 6 and 8 |
| `tests/scripts/boundaries-report.test.ts` | Decisions 9, 10 and 11 |

That is twenty new files. Every file stays under 700 lines. The helper files import each other with relative specifiers and the `.ts` extension. Only `graph.ts` and `tree-files.ts` read the file system; every other helper is a pure function of its arguments, so tests call it with strings and callbacks.

Paths are handled the same way on every platform. Every path inside the program is relative to the repository root and uses forward slashes; `listTreeFiles` and `listImporterFiles` replace the separator of the platform once, where they read directory entries, and all path arithmetic after that uses `node:path/posix`, never the platform flavour of `node:path`. Names are compared by exact string, so letter case counts on every platform, also where the file system ignores it.

Fixture sources are strings inside the test files, written where a test needs a tree to a directory from `tempDirs()`. No fixture `.ts` file is checked in: it would be type-checked and linted, and the fixtures hold broken imports and forbidden forms on purpose.

### Decision 2. The data model

Field names are fixed for this change. What later changes may rely on, and what they extend, is stated in "How the later changes build on this"; nothing else is promised.

```ts
export type EdgeKind = "type" | "value" | "dynamic";

export type ImportForm = "import-from" | "side-effect" | "re-export" | "dynamic-import" | "import-type";

export interface RawImport {
  readonly specifier: string;
  readonly kind: EdgeKind;
  readonly form: ImportForm;
  readonly exportStar: boolean;
}

export type LoadingForm = "require" | "module.require" | "createRequire" | "import.meta.require" | "import-equals";

export interface ProcessUse {
  readonly rule: "C2" | "C3";
  readonly form: string;
  readonly count: number;
}

export interface SourceFileFacts {
  readonly path: string;
  readonly unit: string;
  readonly imports: ReadonlyArray<RawImport>;
  readonly unresolvedDynamic: number;
  readonly loadingForms: Readonly<Partial<Record<LoadingForm, number>>>;
  readonly exportStars: number;
  readonly uses: ReadonlyArray<ProcessUse>;
  readonly aliased: boolean;
}

export interface ImportEdge {
  readonly from: string;
  readonly to: string;
  readonly external: boolean;
  readonly kinds: ReadonlyArray<EdgeKind>;
  readonly forms: ReadonlyArray<ImportForm>;
  readonly exportStar: boolean;
}

export interface Unit {
  readonly name: string;
  readonly kind: "entry" | "unit" | "flat-root";
  readonly declared: boolean;
  readonly files: number;
  readonly sourceFiles: number;
}

export interface Declaration {
  readonly path: string;
  readonly unit: string | null;
  readonly placed: boolean;
}

export interface GraphError {
  readonly code: "unresolved" | "outside-repository" | "no-unit";
  readonly file: string;
  readonly detail: string;
}

export interface ModuleGraph {
  readonly treeFiles: ReadonlyArray<string>;
  readonly files: ReadonlyArray<SourceFileFacts>;
  readonly units: ReadonlyArray<Unit>;
  readonly declarations: ReadonlyArray<Declaration>;
  readonly edges: ReadonlyArray<ImportEdge>;
  readonly importers: ReadonlyArray<string>;
  readonly importerEdges: ReadonlyArray<ImportEdge>;
  readonly errors: ReadonlyArray<GraphError>;
}

export type StaticRuleId =
  | "B1" | "L1" | "L2" | "L3" | "L4" | "L5"
  | "D1" | "D2" | "D3" | "D4"
  | "M1" | "M2" | "M3"
  | "C2" | "C3"
  | "Y1" | "Y2" | "Y3"
  | "R2" | "R4";

export type Breach =
  | { readonly form: "edge"; readonly rule: StaticRuleId; readonly file: string; readonly target: string; readonly external: boolean }
  | { readonly form: "count"; readonly rule: StaticRuleId; readonly file: string; readonly count: number };

export interface BoundaryPolicy {
  readonly hostPaths: ReadonlyArray<string>;
  readonly shims: ReadonlySet<string>;
}

export const EMPTY_POLICY: BoundaryPolicy;
```

1. The identity of a target is the pair of `external` and `to`, never `to` alone: the relative specifier `./b.ts` in `src/cli/a.ts` and the bare specifier `src/cli/b.ts` both give the string `src/cli/b.ts`, the first as a source file and the second as a package name. An import edge is one triple of `from`, `external` and `to`. All statements and expressions of one file that resolve to the same target identity are one edge; `kinds` and `forms` hold the distinct values they contributed, `kinds` in the order `type`, `value`, `dynamic` and `forms` in the order of the type above; `exportStar` is true when at least one of them is an `export *`.
2. An edge is type-only when `kinds` is exactly `["type"]`, and run-time otherwise. `cycles.ts` and `report.ts` share one exported predicate for each of the three edge sets of Decision 5.
3. `ModuleGraph.treeFiles` is every file under `src/`, of any extension, directories whose name starts with a dot included. A source file is a tree file whose name ends in `.ts`, declaration files included. `ModuleGraph.files` holds the facts of the source files that have a unit; they are the files that are parsed for the source tree.
4. A tree file directly in `src/` has no unit. When it is a source file it is not parsed, it is no part of `files`, it is no target of an edge (an import of it is `unresolved` by Decision 5 item 5), and it is recorded once in `errors` with the code `no-unit`; a file of another extension directly in `src/` is recorded the same way. So `SourceFileFacts.unit` is always a unit name.
5. `GraphError.detail` is the specifier as written for `unresolved` and `outside-repository`, and the fixed text `file lies directly in src/` for `no-unit`.
6. `importers` are the `.ts` files outside `src/` that the graph reads (Decision 5): participants with no unit. `importerEdges` are their edges to source files of the graph, in the same `ImportEdge` shape with `external` false; their other imports are not kept, and what they cannot resolve is not an error. Importers and their edges enter no cycle, no direction fault, no reach figure and no count of the source tree; the report gives their two totals and nothing else.
7. `StaticRuleId` holds every rule the conventions mark Static, so a later change that produces records for D1, R4 or any other Static rule changes no type. A rule added to the conventions later adds a member; that is the only way the union grows.
8. A `Breach` is one of the two shapes rule B1 gives a baseline entry: the rule, the file and, for a breach that is an import edge, the target identity; or the rule, the file and the number of breaches of that file. A record never has both a target and a count, and never neither.
9. `BoundaryPolicy` carries what a program cannot decide from the tree. `hostPaths` lists paths under `src/core` that review has decided are host code: a file, or a directory with a trailing `/` that covers everything below it. `shims` is the set of paths of validated shims. `EMPTY_POLICY` has both empty; this change never passes anything else, and the functions that take a policy are tested with a filled one.
10. Order. The lists of `ModuleGraph` are sorted by code unit order so that two runs give identical output: `treeFiles` and `importers` as strings, `files` and `declarations` by `path`, `units` by `name`, `edges` and `importerEdges` by `from`, then `external` (false first), then `to`, `errors` by `file`, then `code`, then `detail`. Four orders are not code unit order and are stated where they are defined: `SourceFileFacts.imports` in source order, `kinds` and `forms` in their fixed order, cycle components by descending size, breaches as Decision 8 says.

### Decision 3. Tree files, units and declarations

`listTreeFiles(root)` returns every file under `<root>/src`, of any extension, as paths relative to the root with forward slashes, sorted. It follows no symbolic link and skips no directory: a directory whose name starts with a dot is walked like any other; a `src` that is itself a symbolic link is an error. `listImporterFiles(root, roots)` returns, for each given top directory that exists as a directory and is no symbolic link, every file below it whose name ends in `.ts`, the same way, skipping directories named `node_modules`.

`unitOf(path)` takes a path that starts with `src/` and returns the unit name, the path of the unit root relative to `src/` with forward slashes, for a file of any extension:

| Path | Unit name | Kind |
| --- | --- | --- |
| `src/cli/main.ts`, `src/cli/brain/verbs/log.ts` | `cli` | `entry` |
| `src/mcp/tools.ts` | `mcp` | `entry` |
| `src/newentry/x.ts` (any top directory other than `core`) | `newentry` | `entry` |
| `src/core/config.ts`, `src/core/notes.json` | `core` | `flat-root` |
| `src/core/fs/atomic.ts`, `src/core/fs/a/b.ts`, `src/core/fs/module.json` | `core/fs` | `unit` |
| `src/core/brain/paths.ts` | `core/brain` | `flat-root` |
| `src/core/brain/sessions/read.ts`, `src/core/brain/sessions/a/b.ts` | `core/brain/sessions` | `unit` |
| `src/x.ts`, `src/notes.txt` (a file directly in `src/`) | none: `unitOf` returns `null` | |

A unit name is unique, and for a unit that is not a flat root it equals the module name of rule L2.

`listUnits(treeFiles: ReadonlyArray<string>): ReadonlyArray<Unit>` derives the units from the inventory of all files, so a unit exists as soon as its root holds any file: a directory that holds only a `module.json` is a unit, and it is declared. `files` counts all tree files of the unit and `sourceFiles` those that end in `.ts`. `declared` is true when the unit is not a flat root and the inventory holds `src/<name>/module.json`. A flat root is a unit only while it holds at least one file.

`listDeclarations(treeFiles)` returns one record per tree file named `module.json`: `unit` as `unitOf` gives it, and `placed` true only when the file is exactly `src/<unit>/module.json` of a unit that is not a flat root. Every other `module.json` (in a flat root, deeper inside a unit, directly in `src/`) has `placed` false. Nothing of its content is read.

`partitionUnit(breach, graph)` returns the unit a breach record is filed under: the unit of `file` when `file` is a source file of the graph; for a record whose `file` is an importer outside `src/`, the unit of its target. It is the one rule by which a later baseline is cut into files per unit, and it gives an importer without a unit a place.

`tests/scripts/boundaries-units.test.ts` holds: one case per row of the table, with the paths of the table; `listUnits` on a list in which `src/core/fs/module.json` is the only file of `core/fs` (the unit exists, is declared, has `files` 1 and `sourceFiles` 0); `listUnits` on a list with a file `src/core/notes.json` (the flat root `core` has `files` 1 and `sourceFiles` 0); `listDeclarations` on a list with a placed declaration, one in a flat root, one two levels inside a unit and one directly in `src/` (one `placed`, three not); `partitionUnit` for a record of a source file and for a record of a test file whose target lies in `core/fs`; and `listTreeFiles` on a temporary tree with a nested directory, a directory named `.hidden` and a file that is not TypeScript (all are listed, with forward slashes, sorted), and `listImporterFiles` on the same tree with a `tests/` directory that holds a `node_modules` directory (skipped).

### Decision 4. Import collection

`collectImports(sourceFile)` takes the result of `ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)` and visits every node once. It returns the raw imports in source order, the number of unresolved dynamic imports, the counts of loading forms and the number of `export *` statements. It reads syntax only: no type checker, no program.

| Source | Result |
| --- | --- |
| `import { a } from "./a.ts";` | `value`, `import-from` |
| `import a, * as ns from "./a.ts";` | `value`, `import-from` |
| `import type { A } from "./a.ts";` | `type`, `import-from` |
| `import { type A, type B } from "./a.ts";` | `value`, `import-from` (inline modifiers do not make a statement type-only) |
| `import { type A, b } from "./a.ts";` | `value`, `import-from` |
| `import "./a.ts";` | `value`, `side-effect` |
| `export { a } from "./a.ts";` | `value`, `re-export` |
| `export type { A } from "./a.ts";` | `type`, `re-export` |
| `export * from "./a.ts";` | `value`, `re-export`, `exportStar` true, and `exportStars` plus one |
| `export * as ns from "./a.ts";` | `value`, `re-export`, `exportStar` true, and `exportStars` plus one |
| `export type * from "./a.ts";` and `export type * as ns from "./a.ts";` | `type`, `re-export`, `exportStar` true, and `exportStars` plus one |
| `const m = await import("./a.ts");` | `dynamic`, `dynamic-import` |
| `await import("./a.json", { with: { type: "json" } })` | `dynamic`, `dynamic-import`: only the first argument is read, whatever the number of arguments |
| `import(name)`, `import("./" + x)`, an `import()` whose argument is a template literal, with or without substitutions | no raw import; `unresolvedDynamic` plus one |
| `let x: import("./a.ts").A;` | `type`, `import-type` |
| `type T = typeof import("./a.ts");` | `type`, `import-type` |
| `export const a = 1;` and `export { a };` (no specifier) | nothing |
| `// import { a } from "./a.ts"` and the same text inside a string or template literal | nothing |
| `declare module "x" { }` | nothing |

Only a string literal in double or single quotes counts as a resolved argument of a dynamic `import()`; the conventions say "string literal".

The loading forms rule L1 excludes are counted by callee shape. A form is counted only for a call expression, or for the declaration of the last row; a reference without a call counts nothing. Parentheses around a callee are looked through.

| Source | Result |
| --- | --- |
| `require("./a.ts")`: a call whose callee is the identifier `require`, whatever `require` is bound to in the file | loading form `require` plus one |
| `const r = require;`, `typeof require` | nothing |
| `module.require("./a.ts")`, `module["require"]("./a.ts")`: a call whose callee is a member access named `require`, by name or by string literal, on the identifier `module` | loading form `module.require` plus one |
| `import.meta.require("./a.ts")`, `import.meta["require"]("./a.ts")` | loading form `import.meta.require` plus one |
| `createRequire(import.meta.url)`: a call whose callee is the identifier `createRequire` | loading form `createRequire` plus one |
| `import { createRequire as make } from "node:module"; make(import.meta.url)`: a call whose callee is the local name of an import specifier that imports `createRequire` from `node:module` or `module` | loading form `createRequire` plus one |
| `m.createRequire(u)`, `m["createRequire"](u)`: a call whose callee is a member access named `createRequire`, by name or by string literal, on any expression | loading form `createRequire` plus one |
| `import { createRequire } from "node:module";` with no call | nothing: the import alone loads nothing |
| `import x = require("./a.ts");`: an import-equals declaration whose reference is an external module reference (`ts.isExternalModuleReference`) | loading form `import-equals` plus one |
| `import x = Ns.A;`: an import-equals declaration that aliases a namespace member | nothing |

The local names of `createRequire` imports are collected from the import declarations of the file before the calls are inspected, so the order of statements does not change the result.

`tests/scripts/boundaries-imports.test.ts` holds one case per row of both tables, each parsing the source text of the row (wrapped in an `async` function where the row uses `await`) and comparing the whole result.

### Decision 5. Resolution and the graph

`resolveSpecifier(from, specifier, sourceFiles, exists)` returns a target identity or an error. `sourceFiles` is the set of the paths of `ModuleGraph.files`; `exists` answers whether a repository-relative path names an existing regular file. The items are applied in this order, and the first that matches decides:

1. A specifier that is not `.` or `..` and does not start with `./` or `../` is not relative: an external target kept as written (`node:fs`, `proper-lockfile`, `bun:sqlite`), also when the text happens to equal the path of a source file.
2. A relative specifier is resolved against the directory of the importing file with `node:path/posix`, exactly as written: no extension is added and no `index.ts` is looked up.
3. The resolved path leaves the repository root (it is `..` or starts with `../`): the error `outside-repository`. This is decided before any existence check, so the answer does not depend on what lies outside the repository.
4. The resolved path is in `sourceFiles`: a source target, that path. The membership test is an exact string comparison.
5. The resolved path lies under `src/` and ends in `.ts` but is not in `sourceFiles`: the error `unresolved`, whatever the file system says. So a specifier that differs from a file name only by letter case, and an import of a file directly in `src/`, never resolve, on any platform.
6. `exists(resolved)` answers true: an external target, the resolved path with a leading `./` (for example `./package.json`, `./hooks/lib/stdin.ts`, and `./src/core/x/page.html` for a file under `src/` that is not a source file).
7. Otherwise: the error `unresolved`.

`exactFileExists(root)` in `graph.ts` builds the `exists` callback that `buildGraph` uses. It answers true only when every component of the path equals, by exact string, an entry of its parent directory as `readdirSync` lists it, and the last component is a regular file. It keeps the listing of each directory it has read. A directory (`.`, `..`, `./dir`) and a name that differs only by letter case (`../../../Package.json` from `src/core/fs/a.ts` beside `package.json`) therefore answer false on every platform, also where the file system ignores letter case.

```ts
export const IMPORTER_ROOTS: ReadonlyArray<string>; // "hooks", "plugins", "scripts", "tests"

export interface BuildGraphOptions {
  readonly importerRoots?: ReadonlyArray<string>;
  readonly visit?: (path: string, sourceFile: ts.SourceFile, text: string) => void;
}

export function buildGraph(root: string, options?: BuildGraphOptions): ModuleGraph;
```

`buildGraph` lists the tree files, derives units and declarations, records the files with no unit, reads and parses each source file with a unit exactly once, runs `collectImports` and `collectProcessUses` on the parsed file, resolves every raw import and merges the results into edges as Decision 2 item 1 says. Then it lists the importer files of `importerRoots` (`IMPORTER_ROOTS` when absent; an empty list reads none), parses each once, runs `collectImports` only, and keeps one edge per importer and source file it imports: a relative specifier that resolves by items 2 to 4 to a file of `sourceFiles`. Every other import of an importer is dropped without an error. `visit`, when given, is called once for every parsed file, source files and importers alike, with its path, its parsed tree and its text, after the collectors of this change ran; it lets a later check gather facts of its own in the same parse. `buildGraph` never throws for what it finds in a file; errors are returned in `errors`.

The three edge sets, used by cycles and by the report, are sets of `ModuleGraph.edges`; importer edges are in none of them:

| Name | Edges |
| --- | --- |
| `all` | every edge between two source files |
| `runTime` | those whose `kinds` include `value` or `dynamic` |
| `value` | those whose `kinds` include `value` |

A cycle, in every figure of this change, is a maximal strongly connected component with at least two vertices: the largest group in which every member reaches every other along edges of the set. Three files in a ring with a chord are one cycle of three, never also cycles of two. An edge from a vertex to itself makes no cycle, and a vertex with only such an edge is in none.

`stronglyConnected(nodes, successors)` is an iterative implementation (no recursion: the largest component has several hundred nodes) and returns the components of more than one node, each sorted by code unit order, the list sorted by descending size and then by first member.

`fileCycles(graph, set)` runs it over files.

`unitCycles(graph, set, options?: { includeFlatRoots?: boolean })` runs it over units, with an edge between two different units when any file edge of the set joins them; edges inside one unit are dropped. By default (`includeFlatRoots` absent or false) the two flat roots are no vertices: every file edge with an end in a flat root is dropped before the lift, so a cycle is a cycle among units that can become modules, the graph rule Y3 will bind. With `includeFlatRoots` true each flat root is one vertex like any unit. Both results are reported (Decision 9), because the second shows how much of the tangle runs through the flat roots and the first is the one that shrinks when a cycle between units is cut (see "Context" item 5).

Cases of `tests/scripts/boundaries-graph.test.ts` for this decision. Each tree is written to its own temporary directory; `resolveSpecifier` cases that need no tree call the function with a set and a callback.

| Tree | Expected |
| --- | --- |
| `src/cli/a.ts` imports `./b.ts`; `src/cli/b.ts` exists | one edge `src/cli/a.ts` to `src/cli/b.ts`, not external |
| `a.ts` holds `import type { B } from "./b.ts"` and `import { b } from "./b.ts"` | one edge with `kinds` `["type", "value"]` |
| `src/cli/a.ts` holds `import { b } from "./b.ts"` and `import x from "src/cli/b.ts"`; `src/cli/b.ts` exists | two edges from `src/cli/a.ts`, both with `to` `src/cli/b.ts`: one with `external` false, sorted first, one with `external` true; the external one is in no edge set and no cycle |
| `a.ts` imports `./b` (no extension) while `b.ts` exists | error `unresolved` with detail `./b`, no edge |
| `resolveSpecifier("src/cli/a.ts", "./B.ts", new Set(["src/cli/a.ts", "src/cli/b.ts"]), () => true)` | error `unresolved`: item 5 decides before the callback is asked |
| `src/core/fs/a.ts` imports `../../../package.json`, which exists | one external edge to `./package.json` |
| `src/core/fs/a.ts` imports `../../../Package.json` while only `package.json` exists | error `unresolved` on every platform |
| `src/cli/a.ts` imports `./sub` while `src/cli/sub/` is a directory | error `unresolved` |
| `a.ts` imports `node:fs` and `proper-lockfile` | two external edges with those targets |
| `src/cli/a.ts` imports `../../../outside.ts`, which does not exist | error `outside-repository` with detail `../../../outside.ts` |
| a file `src/x.ts` beside `src/cli/a.ts`, which imports `../x.ts` | errors `no-unit` for `src/x.ts` (detail `file lies directly in src/`) and `unresolved` for `src/cli/a.ts`; `files` holds `src/cli/a.ts` only; `treeFiles` holds both |
| `a.ts` and `b.ts` import each other by value | `fileCycles` gives one cycle of two under all three sets |
| `a.ts` imports `b.ts` by value, `b.ts` imports `a.ts` with `import type` | one cycle under `all`, none under `runTime` and `value` |
| `a.ts` imports `b.ts` by value, `b.ts` holds `await import("./a.ts")` | one cycle under `all` and `runTime`, none under `value` |
| `a.ts` imports `b.ts`, `b.ts` imports `c.ts`, `c.ts` imports `a.ts`, `a.ts` also imports `c.ts`, and `d.ts` imports itself | `fileCycles` gives exactly one cycle, of `a.ts`, `b.ts` and `c.ts`; `d.ts` is in none |
| `src/core/fs/a.ts` imports `src/core/text/b.ts` and back, both by value | `unitCycles` gives one cycle of `core/fs` and `core/text`, with and without flat roots |
| three files of one unit in a cycle | `unitCycles` gives nothing |
| `src/core/fs/a.ts` imports `src/core/x.ts`; `src/core/y.ts` imports `src/core/text/b.ts`; `src/core/text/b.ts` imports `src/core/fs/a.ts` | `fileCycles` gives nothing; `unitCycles` gives nothing by default and one cycle of `core`, `core/fs` and `core/text` with `includeFlatRoots` true |
| `src/core/fs/a.ts`, `src/core/fs/inner.ts`, and `tests/x.test.ts` holding `import { a } from "../src/core/fs/inner.ts"`, `import { expect } from "bun:test"` and `import "./missing.ts"` | `importers` is `["tests/x.test.ts"]`; `importerEdges` holds one edge, to `src/core/fs/inner.ts`; `errors` is empty; `edges` does not hold it; with `importerRoots: []` both importer lists are empty |
| the same tree, `buildGraph` with a `visit` callback | the callback is called exactly once per parsed file, the test file included, each time with a parsed tree whose `fileName` is the path |
| every path of `treeFiles`, `files`, `units`, `declarations`, `edges`, `importers`, `importerEdges` and `errors` of a tree with a nested directory | holds no backslash |

### Decision 6. Direction faults

`directionFaults(graph, policy)` returns the edges of `ModuleGraph.edges` between two source files that break rule Y2:

1. the importing file lies under `src/core` and the target lies in an entry unit; or
2. the importing file lies in an entry unit and the target lies in a different entry unit.

Two kinds of edge are left out. An edge whose two ends both lie in units with `declared` true, because Y2 speaks of edges with at least one end outside a declared module. An edge whose importing file is in `policy.shims`, because rule R2 exempts the edge from a shim to its target from Y2 while the shim exists. The edge stays in the graph and in every edge set; only the fault is not reported. Edges of every kind count, type-only included. Cases in `tests/scripts/boundaries-graph.test.ts`:

1. `src/core/install/a.ts` importing `src/cli/b.ts` is a fault.
2. `src/cli/a.ts` importing `src/mcp/b.ts` with `import type` is a fault.
3. `src/cli/a.ts` importing `src/core/fs/b.ts` is none.
4. `src/cli/a.ts` importing `src/cli/x/b.ts` is none.
5. `src/cli/a.ts` importing `src/mcp/b.ts` while both `src/cli/module.json` and `src/mcp/module.json` exist is none; with only `src/cli/module.json` it is a fault.
6. Case 1 with a policy whose `shims` holds `src/core/install/a.ts` is none, and `graph.edges` still holds the edge.

### Decision 7. Counted uses of process state and child processes

`collectProcessUses(sourceFile)` returns the uses of one file as records of rule, form and count, sorted by rule and then by form, with no record for a count of zero, and the flag `aliased`. The forms are the ones rules C2 and C3 list. They are decided from the syntax of the one file, in two passes: first the names the file binds are collected, then the references are classified, so that the order of statements never changes a count.

**Bindings.** `resolvesToLocal(identifier)` in `scopes.ts` answers whether an identifier refers to a binding declared in the file. It walks from the identifier up through its ancestors and, at each node that opens a scope (the source file, a function of any form, an enum, a block, a `for`, `for in` or `for of` statement, a `catch` clause, a `case` block, a class, a namespace body), asks whether that scope declares the name: a parameter of that function (from inside a parameter, only the parameters and the function's own name: a `var` of the body lives in a scope of its own); a member of that enum, from inside the enum; a `let`, `const` or `class` or function or enum or namespace declaration directly in that block; a `var` declaration anywhere inside that function or source file that no nested function contains; the variable of that `catch`; the variable of that `for`; the name of that class or function expression itself; a name bound by an import declaration of the file. Binding patterns are walked, so every name a destructuring declares counts. A declaration later in the same scope shadows as well: the lookup does not model the dead zone.

**Names that stand for a global.** Before references are classified, the import declarations and the variable declarations of the file give three sets of local names; an `os` name is held with the scope that declares it, since a dynamic import may bind it inside a function, and it counts only where a reference resolves to that scope:

1. `process` names: the default or namespace binding of an import of `node:process` or `process`, and `default as x` of such an import.
2. `Bun` names: the default or namespace binding of an import of `bun`, and `default as x` of such an import.
3. `os` names: the default or namespace binding of an import of `node:os` or `os`, `default as x` of such an import, and the name of a `const`, `let` or `var` whose initialiser is `import("node:os")`, `import("os")`, `require("node:os")` or `require("os")`, with or without `await` and parentheses around it.

A reference to the global `process` is an identifier that is named `process` and does not resolve to a local binding, or an identifier that is one of the `process` names of the file; the same for `Bun`. An identifier named `process` that resolves to a local binding which is not a `process` name is a local variable and counts nothing. An identifier is no reference at all in these positions: the name of a property access or the right side of a qualified name (`x.process`); a declared name (variable, parameter, function, class, interface, type alias, enum, enum member, namespace, type parameter, method, method signature, property, property signature, accessor, import clause, namespace import, import-equals); either name of a binding element, an import specifier or an export specifier; the key of a property assignment; a label; any position inside a type node. A shorthand property (`{ process }`) is a reference.

"A member access of X named n" below means a property access `X.n` or `X?.n`, or an element access `X["n"]` with a string literal, with parentheses around `X` looked through.

| Source | Rule and form |
| --- | --- |
| a member access of a `process` reference named `env`, `argv`, `cwd`, `chdir` or `exit`: `process.env`, `process.env.X`, `process?.env`, `process["env"]`, `(process).exit(1)` | C2 `process.env`, `process.argv`, `process.cwd`, `process.chdir`, `process.exit` |
| a counted member access handed to another name, through parentheses, `as`, `satisfies` or a non-null assertion: `const env = process.env;`, `const spawn = Bun.spawn;`, `e = process.env;`, `(e = process.env) => 1` | the form of the member; the file is `aliased` |
| the same on a `process` name: `import p from "node:process"; p.env`; `import * as proc from "process"; proc.exit(1)` | the same forms |
| a member access of a `Bun` reference named `env`: `Bun.env`, `Bun["env"]`; `import b from "bun"; b.env`; `import * as b from "bun"; b.env` | C2 `Bun.env` |
| a member access of a reference named anything else: `process.platform`, `process["platform"]`, `process.stdout.write(x)`, `Bun.file(p)` | nothing: a direct member access of a name the rules do not list |
| any other reference: `const p = process;`, `f(process)`, `(proc = process) => 1`, `typeof Bun`, `process as unknown`, `{ process }`, `process[name]`, `const { env } = process;` | C2 `process:other` or `Bun:other`, one per reference; the file is `aliased` |
| a member access of the identifier `globalThis` named `process` or `Bun`, when `globalThis` does not resolve to a local binding | C2 `process:other`, `Bun:other`; the file is `aliased` |
| `function f(process: { env: string }) { return process.env; }`; `const process = { env: 1 }; process.env;`; `try { } catch (process) { process.exit; }` | nothing: the name resolves to a local binding |
| the same function body with the parameter renamed, so that `process.env` reaches the global: `function f(p: { env: string }) { return process.env; }` | C2 `process.env`, count 1 |
| a named specifier `env`, `argv`, `cwd`, `chdir` or `exit` in an import or re-export declaration of `node:process` or `process`, of any kind: `import { env } from "node:process";`, `import type { exit } from "process";`, `export { cwd } from "node:process";` | C2 `process.<name>`, one per specifier; the file is `aliased` |
| a named specifier `env` in an import or re-export declaration of `bun`, of any kind, with or without `as` | C2 `import:bun.env`, one per specifier |
| a named specifier `homedir` in an import or re-export declaration of `node:os` or `os`, of any kind, with or without `as` | C2 `os.homedir`, one per specifier |
| a member access named `homedir` of an `os` name: `import os from "node:os"; os.homedir()`; `import * as o from "os"; o["homedir"]`; `import { default as os } from "node:os"; os.homedir()`; `const o = await import("node:os"); o.homedir()` | C2 `os.homedir`, one per member access |
| a member access named `homedir` of an `import("node:os")` or `import("os")` expression, with or without `await` and parentheses: `(await import("node:os")).homedir()`, `(await import("os"))["homedir"]` | C2 `os.homedir`, one per member access |
| a destructuring of such an expression or of `require("node:os")` that binds `homedir`: `const { homedir } = await import("node:os");` | C2 `os.homedir`, one per such binding element |
| `x.homedir()` where `x` is none of the above | nothing |
| any import edge whose specifier is `node:process` or `process`, of any kind and form | C2 `import:process`, one per statement or expression |
| a value import, a re-export without `type`, a side-effect import or a dynamic `import()` of `node:child_process` or `child_process` | C3 `import:child_process`, one per statement or expression |
| `import type { ChildProcess } from "node:child_process";`, `export type { ChildProcess } from "node:child_process";` | nothing: C3 names run-time edges for this module |
| a member access of a `Bun` reference or `Bun` name named `spawn`, `spawnSync` or `$`: `Bun.spawn(c)`, `Bun.spawnSync(c)`, ``Bun.$`ls` ``, `Bun["spawn"]`, `import b from "bun"; b.spawn(c)` | C3 `Bun.spawn`, `Bun.spawnSync`, `Bun.$` |
| a named specifier `spawn`, `spawnSync` or `$` in an import or re-export declaration of `bun`, of any kind, with or without `as`: `import { spawn } from "bun";`, `import type { spawn } from "bun";`, `export { $ } from "bun";`, `export type { spawnSync } from "bun";` | C3 `import:bun.spawn`, `import:bun.spawnSync`, `import:bun.$`, one per specifier: C3 qualifies only the `child_process` edge as run-time, not these imports |
| `x.process`, `interface A { process: string }`, `interface W { process(x: string): void }`, `class C { get process() { return 1; } }`, `let v: typeof process;`, `type process = number;`, `enum E { process }`, `process: for (;;) { break process; }` | nothing |

A member access that the table gives a C2 or C3 form is counted once, under that form, and not also as `:other`.

**What syntax cannot follow, and the mark.** Once a file hands the global, or a member of it, to another name, uses through that name are invisible without a type checker: `const p = process; p.env`, `const { env } = process; env.X`, `import { env } from "node:process"; env.X`. Each such hand-over is itself counted, once, at the place it happens, and the file gets `aliased` true. The count of an aliased file is a lower bound: uses made through the other name are not in it, so moving a direct use behind an existing alias lowers the count by one without removing a use. For an aliased file a falling count is therefore no proof; the report gives the number of aliased files, the text report names the limit, and the gate change must not lower the recorded count of an aliased file without the alias being gone. A value that flows through a function call or another file is not followed.

`tests/scripts/boundaries-process-uses.test.ts` holds one case per row with the source texts of the row and the whole expected result including `aliased`, and these further cases: a file with two `process.env` and one `process.exit` yields counts 2 and 1; a file in which a function with a parameter named `process` reads `process.env` yields nothing, and the same file with the parameter renamed yields one `process.env` (so replacing a shadowed use by a global one changes the count); a function that calls `os.homedir()` and stands above the statement `import os from "node:os"` in the file is counted, as is the same file with the two in the other order; a file that imports `spawn` from `bun` with `import type` yields C3 `import:bun.spawn`.

### Decision 8. Breaches

`collectBreaches(graph, policy)` returns the records a baseline of rule B1 would hold for the rules this change can decide. A breach that is an import edge is an `edge` record, identified by its target, so that replacing one forbidden target by another is a new breach even when the number of forbidden imports of the file stays the same. Every other breach is a `count` record.

| Rule | Form | One record per | Fields |
| --- | --- | --- | --- |
| Y2 | edge | direction fault of Decision 6 | `file`, `target`, `external` false |
| D2 | edge | edge of the graph with `exportStar` true, unless `file` is in `policy.shims` | `file`, `target`, `external` |
| C2 | edge | edge from a file under `src/core` that is not host, to the external target `node:process` or `process`, of any kind | `file`, `target`, `external` true |
| C3 | edge | edge from a file under `src/core` that is not host, to the external target `node:child_process` or `child_process`, with a run-time kind | `file`, `target`, `external` true |
| C2 | count | file under `src/core` that is not host with at least one C2 use other than `import:process` | `file`, `count` (the sum over those forms) |
| C3 | count | file under `src/core` that is not host with at least one C3 use other than `import:child_process` | `file`, `count` |
| L1 | count | source file with at least one loading form | `file`, `count` (the sum over the forms) |
| L4 | count | tree file, of any extension, directly in a flat root | `file`, `count` 1 |
| L5 | count | tree file named `module.json` whose declaration has `placed` false, and tree file under `src/` whose name ends in `.test.ts` | `file`, `count` 1 |

1. A file is host when it equals an entry of `policy.hostPaths` or lies below an entry that ends in `/`. With the empty policy no file is host, so C2 and C3 records are produced for every file under `src/core`. Entry units produce no C2 or C3 record, since composition may read process state.
2. The occurrence counts of every form, `import:process` and `import:child_process` included, stay in `SourceFileFacts.uses` and in the report; only the breach records split by shape.
3. The records are sorted by code unit order of `rule`, then `file`, then `form` (`count` before `edge`), then `external` (false first), then `target`.

Cases in `tests/scripts/boundaries-graph.test.ts`:

1. A tree with `src/core/a.ts` (flat root, holds `process.env` twice), `src/core/fs/b.ts` (holds `export * from "./c.ts"` and `require("x")`), `src/core/fs/c.ts`, `src/cli/d.ts` (holds `process.exit(1)` and imports `../mcp/e.ts`) and `src/mcp/e.ts` yields, with the empty policy, exactly these records in this order: C2 count `src/core/a.ts` 2; D2 edge `src/core/fs/b.ts` to `src/core/fs/c.ts`; L1 count `src/core/fs/b.ts` 1; L4 count `src/core/a.ts` 1; Y2 edge `src/cli/d.ts` to `src/mcp/e.ts`. There is no C2 record for `src/cli/d.ts`.
2. `src/core/fs/a.ts` holding `import { spawn } from "node:child_process";` yields one C3 edge record with target `node:child_process`. The same file with the specifier changed to `child_process` yields one C3 edge record with target `child_process`: the same number of occurrences, a different record.
3. `src/core/fs/a.ts` holding `import "node:process"; Bun.spawn(c); process.env;` yields a C2 count record 1, a C2 edge record to `node:process` and a C3 count record 1.
4. Case 1 with a policy whose `hostPaths` is `["src/core/a.ts"]` yields no C2 record; with `["src/core/"]` likewise; with `["src/core/fs/"]` the C2 record stays.
5. Case 1 with a policy whose `shims` holds `src/core/fs/b.ts` yields no D2 record, the L1 record stays, and `graph.files` still gives that file `exportStars` 1.
6. A tree with `src/core/notes.json`, `src/core/brain/module.json`, `src/core/fs/deep/module.json`, `src/core/fs/module.json` and `src/core/fs/x.test.ts` yields L4 records for the first two, L5 records for `src/core/brain/module.json`, `src/core/fs/deep/module.json` and `src/core/fs/x.test.ts`, and none for `src/core/fs/module.json`.

### Decision 9. The report

`buildReport(graph, policy)` returns the object below; `renderReportJson` prints it with `JSON.stringify(report, null, 2)` and a final line feed. Keys appear in exactly this order.

```json
{
  "schema": 1,
  "treeFiles": 0,
  "sourceFiles": 0,
  "units": { "total": 0, "entry": 0, "flatRoot": 0, "declared": 0 },
  "declarations": { "total": 0, "misplaced": 0 },
  "flatRootFiles": { "core": 0, "core/brain": 0 },
  "importers": { "files": 0, "edges": 0 },
  "edges": { "total": 0, "source": 0, "external": 0, "typeOnly": 0, "runTime": 0, "unresolvedDynamic": 0 },
  "fileCycles": {
    "all": { "cycles": 0, "files": 0, "sizes": [] },
    "runTime": { "cycles": 0, "files": 0, "sizes": [] },
    "value": { "cycles": 0, "files": 0, "sizes": [] }
  },
  "unitCycles": {
    "all": { "cycles": 0, "units": 0, "sizes": [] },
    "runTime": { "cycles": 0, "units": 0, "sizes": [] },
    "value": { "cycles": 0, "units": 0, "sizes": [] }
  },
  "unitCyclesWithFlatRoots": {
    "all": { "cycles": 0, "units": 0, "sizes": [] },
    "runTime": { "cycles": 0, "units": 0, "sizes": [] },
    "value": { "cycles": 0, "units": 0, "sizes": [] }
  },
  "directionFaults": { "total": 0, "byDirection": {} },
  "reachIn": {},
  "processState": {
    "core": { "uses": 0, "files": 0, "byForm": {} },
    "entry": { "uses": 0, "files": 0, "byForm": {} }
  },
  "childProcess": {
    "core": { "uses": 0, "files": 0, "byForm": {} },
    "entry": { "uses": 0, "files": 0, "byForm": {} }
  },
  "aliasedFiles": 0,
  "loadingForms": { "uses": 0, "files": 0, "byForm": {} },
  "exportStar": { "uses": 0, "files": 0 },
  "nodeFsImporters": 0,
  "breaches": { "L1": 0, "L4": 0, "L5": 0, "D2": 0, "Y2": 0, "C2": 0, "C3": 0 },
  "errors": 0
}
```

1. `treeFiles` is the number of all files under `src/`. `sourceFiles` is the length of `ModuleGraph.files`: the parsed `.ts` files that have a unit. `units.flatRoot` is the number of flat roots that hold at least one file (0, 1 or 2). `flatRootFiles` counts all tree files directly in each flat root, of any extension, and always has the two keys. `declarations.total` counts the tree files named `module.json` and `misplaced` those with `placed` false.
2. `importers.files` and `importers.edges` are the lengths of `ModuleGraph.importers` and `ModuleGraph.importerEdges`. No other figure of the report counts an importer or an importer edge.
3. `edges.source` and `edges.external` count the edges of `ModuleGraph.edges` by target identity, and `edges.total` is their sum. `edges.typeOnly` and `edges.runTime` count edges between two source files only and add up to `edges.source`. `edges.unresolvedDynamic` is not a count of edges: it is the sum of `SourceFileFacts.unresolvedDynamic` over all files, and it is no part of `edges.total`.
4. `sizes` lists the component sizes in descending order; `files` (or `units`) is their sum and `cycles` their number. `unitCycles` is without the flat roots; `unitCyclesWithFlatRoots` is with `includeFlatRoots` true.
5. `directionFaults` is `directionFaults(graph, policy)`; `byDirection` has one key per pair of top directories that occurs, written `cli->mcp`, sorted by key. A file under `src/core` contributes the name `core`.
6. `reachIn` has one key per entry unit that exists, sorted, with the number of distinct files under `src/core` that files of that unit import, by any kind of edge.
7. `byForm` maps each form that occurs to its number of uses, sorted by key. `uses` is their sum and `files` the number of files with at least one. `core` covers files under `src/core`, `entry` every other file of `ModuleGraph.files`. `aliasedFiles` is the number of files with `aliased` true.
8. `exportStar.uses` is the sum of `exportStars` over all files, shims included. `nodeFsImporters` is the number of files with an edge to the external target `node:fs`, `fs`, `node:fs/promises` or `fs/promises`; it is information.
9. `breaches` counts the records of `collectBreaches(graph, policy)` by rule, both shapes together.
10. `errors` is the length of `ModuleGraph.errors`.
11. The report holds no time, no absolute path and no platform-dependent value.

`renderReportText` prints one line per leaf of the same object, in the same order, as `<dotted key>: <value>`, with a list printed as its values joined by commas and an empty list or object printed as `-` (for example `fileCycles.runTime.sizes: 96,11`, `directionFaults.byDirection.cli->mcp: 33`, `reachIn: -`). Then follow two fixed lines: `note: uses are counted by syntax inside one file; in an aliased file (aliasedFiles) the count is a lower bound` and `note: importers outside src/ are counted in importers only`. Every line, the last included, ends with a line feed.

### Decision 10. The entry

`scripts/module-boundaries.ts` exports:

```ts
export interface ModuleBoundariesRunOptions {
  readonly root: string;
  readonly argv: ReadonlyArray<string>;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
}

export function runModuleBoundaries(options: ModuleBoundariesRunOptions): number;
```

and, guarded by `import.meta.main`, calls it with the repository root (the parent of the script's directory), `process.argv.slice(2)` and the process streams, and exits with the returned code. The shape follows `scripts/link-ratchet.ts`. It builds the graph once, with the default importer roots and the empty policy.

The accepted arguments are `--report` and `--json`, in either order, each at most once.

| Arguments | Standard output | Standard error | Exit code |
| --- | --- | --- | --- |
| `--report` | the text report | one line per graph error, then one line `elapsed: <n> ms` | 0, or 1 when the graph has errors |
| `--report --json` or `--json --report` | the JSON report and nothing else | one line per graph error and nothing else: no `elapsed` line, so it is empty when the graph has no error | 0, or 1 when the graph has errors |
| no argument, `--json` alone, a repeated argument, or any other argument | nothing | one usage line | 2 |

A graph error line is `error <code> <file>: <detail>`, in the order of `ModuleGraph.errors`. The report is printed also when the graph has errors.

Two words are kept apart in every text of this change. An extraction error is something that keeps the graph from being read faithfully: an unresolved relative specifier, a specifier that leaves the repository, a file with no unit. It is listed in `errors` and turns the exit code to 1, because the numbers beside it are then incomplete. A finding is what a faithfully read graph shows: cycles, direction faults, counted uses, breach records. No finding ever changes the exit code.

### Decision 11. Report and entry tests

`tests/scripts/boundaries-report.test.ts` holds three groups.

**Literal reports.** Two trees, each with the complete expected JSON object written as a literal in the test and compared key for key, and the complete expected text report written as a literal and compared as one string, notes and final line feed included.

Tree 1 is the tree of Decision 8 case 1. Its report, every key that is not 0, empty or `-`: `treeFiles` 5, `sourceFiles` 5; `units` total 4 (`cli`, `core`, `core/fs`, `mcp`), entry 2, flatRoot 1; `flatRootFiles` core 1; `edges` total 2, source 2, runTime 2 (from `src/core/fs/b.ts` to `src/core/fs/c.ts` and from `src/cli/d.ts` to `src/mcp/e.ts`; the `require("x")` call is no edge); `directionFaults` total 1 with `cli->mcp` 1; `reachIn` has the keys `cli` and `mcp`, both 0; `processState.core` uses 2, files 1, `process.env` 2; `processState.entry` uses 1, files 1, `process.exit` 1; `loadingForms` uses 1, files 1, `require` 1; `exportStar` uses 1, files 1; `breaches` L1 1, L4 1, D2 1, Y2 1, C2 1.

Tree 2 exercises what tree 1 leaves at zero:

| Path | Content |
| --- | --- |
| `src/cli/main.ts` | `import { a } from "../core/fs/a.ts"; import type { A } from "../core/fs/a.ts"; import { b } from "../core/fs/b.ts"; import { x } from "../core/x.ts"; export async function load(name: string) { return import(name); }` |
| `src/mcp/tool.ts` | `import { a } from "../core/fs/a.ts"; import { readFileSync } from "node:fs"; export const tool = [a, readFileSync];` |
| `src/core/fs/a.ts` | `import { t } from "../text/t.ts"; export const a = t; export type A = number;` |
| `src/core/fs/b.ts` | `import { spawn } from "node:child_process"; import { t } from "../text/t.ts"; export const b = [spawn, t];` |
| `src/core/fs/module.json` | `{}` |
| `src/core/text/t.ts` | `import type { A } from "../fs/a.ts"; export const t = 1; export async function later(): Promise<A> { await import("../fs/b.ts"); return 1; }` |
| `src/core/x.ts` | `import { y } from "./brain/y.ts"; export const x = y;` |
| `src/core/brain/y.ts` | `import { x } from "../x.ts"; export const y = x;` |
| `tests/a.test.ts` | `import { a } from "../src/core/fs/a.ts"; import { t } from "../src/core/text/t.ts"; import { expect } from "bun:test";` |

Its report, every key:

1. `treeFiles` 8, `sourceFiles` 7.
2. `units`: total 6 (`cli`, `core`, `core/brain`, `core/fs`, `core/text`, `mcp`), entry 2, flatRoot 2, declared 1. `declarations`: total 1, misplaced 0. `flatRootFiles`: core 1, core/brain 1.
3. `importers`: files 1, edges 2.
4. `edges`: source 10 (main to a with kinds type and value, main to b, main to x, tool to a, a to t, b to t, t to a type-only, t to b dynamic, x to y, y to x), external 2 (`node:fs`, `node:child_process`), total 12, typeOnly 1, runTime 9, unresolvedDynamic 1.
5. `fileCycles`: `all` has 2 cycles, 5 files, sizes 3 and 2 (a, b and t; x and y); `runTime` has 2 cycles, 4 files, sizes 2 and 2 (b and t; x and y); `value` has 1 cycle, 2 files, size 2 (x and y).
6. `unitCycles`: `all` 1 cycle of 2 units (`core/fs`, `core/text`); `runTime` the same; `value` none.
7. `unitCyclesWithFlatRoots`: `all` 2 cycles, 4 units, sizes 2 and 2 (`core` with `core/brain`; `core/fs` with `core/text`); `runTime` the same; `value` 1 cycle of 2 units (`core`, `core/brain`).
8. `directionFaults`: total 0, `byDirection` empty.
9. `reachIn`: cli 3, mcp 1.
10. `processState`: all 0. `childProcess.core`: uses 1, files 1, `import:child_process` 1; `childProcess.entry`: 0. `aliasedFiles` 0.
11. `loadingForms` 0, `exportStar` 0, `nodeFsImporters` 1.
12. `breaches`: C3 1 (the edge record from `src/core/fs/b.ts` to `node:child_process`), L4 2, every other rule 0. `errors` 0.

A report function that always returned empty cycles, a zero reach, zero child process uses or zero importers would fail on tree 2. If the implementation yields another number for either tree, the tree and the hand count above are compared entry by entry; a wrong hand count is corrected here and in the test in the same commit and named in the summary.

A third case: two calls of `renderReportJson(buildReport(buildGraph(root), EMPTY_POLICY))` on tree 2 return identical strings.

**The entry**, calling `runModuleBoundaries` in process with a temporary tree as root:

1. `--report --json` prints text that parses to the report, writes nothing to stderr and returns 0; `--json --report` gives the same output.
2. `--report` prints the text report and exactly one stderr line, which matches `elapsed: <digits> ms`.
3. A tree with an unresolved specifier: `--report` returns 1, still prints the report, and writes the `error unresolved` line before the `elapsed` line; `--report --json` returns 1 and writes the error line only; the number of `error` lines equals the `errors` value of the printed report.
4. An empty argument list, `--json` alone, `--report --report` and `--frobnicate` each return 2 with empty stdout.

**The real repository.** One `beforeAll`, with a timeout of 30000 milliseconds, calls `buildGraph(repositoryRoot, { importerRoots: ["hooks"] })` exactly once, builds the report from it once, and keeps both; every assertion below reads those two values, so the tree is read once in the whole file. `hooks/` is the smallest root that imports source files, so importers are exercised on real files at the cost of a few dozen files; the full set of roots is read by the report command, not by the suite.

This case is not a gate on the tree. It does not require the tree to be free of extraction errors or of any finding, and it asserts no number of the tree. It gates only that the program is consistent with itself and with an independent listing, which is what this specification means to hold on every pull request:

1. No path in `graph.treeFiles`, `graph.files`, `graph.units` (names), `graph.declarations`, `graph.edges` (`from`, and `to` of edges that are not external), `graph.importers`, `graph.importerEdges` and `graph.errors` (`file`) holds a backslash.
2. `graph.treeFiles` equals, as a sorted list, the result of a walk the test writes itself: a recursive `readdirSync` of `src/` with `withFileTypes`, every directory entered, hidden ones included, every regular file kept, the separator replaced by a forward slash.
3. `report.sourceFiles` plus the number of `no-unit` errors whose file ends in `.ts` equals the number of paths of that walk that end in `.ts`.
4. `report.errors` equals `graph.errors.length`, and every error has one of the three codes and a detail that is not empty.
5. `edges.typeOnly + edges.runTime` equals `edges.source`, and `edges.source + edges.external` equals `edges.total`.
6. `units.flatRoot` equals the number of keys of `flatRootFiles` with a value above 0, and `units.declared` is an integer from 0 to `units.total - units.flatRoot`.
7. In each of the nine cycle entries the member count equals the sum of `sizes`, `cycles` equals the length of `sizes`, and no size is below 2.
8. The L4 count of `breaches` equals the sum of the two values of `flatRootFiles`.
9. Every edge of `graph.importerEdges` has a `from` that starts with `hooks/` and a `to` that is the path of a file of `graph.files`.

Every assertion stays true while files are relocated, flat roots are emptied, modules are declared, cycles are cut, and also while the tree holds an unresolved import. That the real tree has no extraction error today is checked once, by the self-check of `tasks.md`, not by the suite.

### Decision 12. The package script

`package.json` `scripts` gains one line, placed directly after `"link-ratchet:check"`:

```json
"boundaries:report": "bun run scripts/module-boundaries.ts --report",
```

`bun run boundaries:report -- --json` prints the JSON form. No other key of `package.json` changes, and `bun.lock` does not change.

### Decision 13. Time budget, changelog and version

1. Budget of the command: `bun run boundaries:report` finishes within 8000 milliseconds on Linux on the real tree, importers of all four roots included (about five thousand files; "Context" item 10 puts the parse at about three seconds). The figure of the `elapsed` line is measured three times and the largest is recorded in the summary. No test asserts a duration.
2. Budget of the tests: on Linux each of the four fixture test files runs within 3000 milliseconds, and `tests/scripts/boundaries-report.test.ts`, which reads `src/` and `hooks/` once in process, within 6000 milliseconds; its real-tree `beforeAll` keeps the separate timeout of 30000 milliseconds. Any of the five new test files that the Windows shards of the pull request report above 5000 milliseconds is folded into `.github/windows-test-timings.json` with `.github/scripts/windows-timings.sh <run-id>`, as `CLAUDE.md` "Windows test shards" says, and the changed timing file is part of the pull request. Otherwise no timing file changes.
3. No version bump and no release heading. No line under `## [Unreleased]` of `CHANGELOG.md`: that section lists what a user of the product can observe, and a development script is not that.
4. No entry in `docs/catalog/`: the catalogue covers CLI verbs, MCP tools, hook scripts, skills and settings, and this change adds none.

## How the later changes build on this

What is fixed here and what each later change extends. Where a point says "extends", that change edits the named type or function; nothing in this change promises otherwise.

1. **Fixed, with no type change expected.** `ImportEdge` with the target identity of `external` and `to`; `StaticRuleId` (every Static rule is in it); the two shapes of `Breach`; `partitionUnit`; the three edge sets; `unitOf`; cycles as maximal components; `BoundaryPolicy` as the input for what review decides.
2. **The ratchet gate** adds `scripts/boundaries/baseline.ts` and the forms `--check` and `--update` to the entry, the package scripts and the CI step, and updates the existing section "Module conventions" of `CLAUDE.md`. Recording follows rule B1 and happens in stages that are stated here so that no stage can grandfather what an earlier one should have caught:
   - The first baseline is made once, by that change, from `collectBreaches` for every rule that binds all code: L1, L4, L5, D2, Y2, C2 and C3. Y2 needs no data of the module catalogue. For C2 and C3 the host classification of undeclared code under `src/core` is decided before that recording and is tracked as the `hostPaths` of a policy file that change adds; C2 and C3 records exist only for files that are not host. A baseline is never made a second time from a later tree: after the first recording `--update` only removes entries and lowers counts.
   - A later change to `hostPaths` can only add host paths, which removes records. It never adds one.
   - Entries for D1 are recorded when a module is declared and entries for R4 when a shim is created, as B1 says, from `ModuleGraph.edges` and `ModuleGraph.importerEdges`; a record whose `file` is an importer is filed under the unit of its target by `partitionUnit`. For example, when `core/fs` is declared while `tests/core/fs/atomic.test.ts` imports `src/core/fs/inner.ts`, the record `{ form: "edge", rule: "D1", file: "tests/core/fs/atomic.test.ts", target: "src/core/fs/inner.ts", external: false }` is filed under `core/fs`; when a shim is left at `src/core/brain/sessions.ts` that the same kind of test imports, the R4 record names the test as `file` and the shim as `target` and is filed under `core/brain`.
   - That change extends: the entry (new arguments), the report (a new key and a higher `schema` number when it adds one). It defines the format and the file names of the baseline; this change defines neither.
3. **The rules on process state and flat roots** take the C2, C3 and L4 records as they are. They add no baseline entry.
4. **Declared-module enforcement** extends more than it reuses, and this change does not pretend otherwise:
   - It adds its own function that reads the content of `module.json` from the file system and extends `Unit` or adds a type beside it for layer, tier and `allow`.
   - The door rule D3 and the shim rule R2 need facts this change does not keep: whether a file holds a local declaration, the first line and the exact statement sequence of a shim, default exports. They are gathered through the `visit` callback of `buildGraph` in the same parse, into a collection that change defines.
   - Rule R2 also needs the tree before the change (a shim appears only at a path that held a source file). No input for a previous tree exists here; that change adds it to the run options.
   - Validated shim paths then enter `BoundaryPolicy.shims`, and `directionFaults` and `collectBreaches` apply the exemptions of R2 and D2 with no further edit. Forwarding edges stay in `ModuleGraph.edges` for the reachability of M3.
5. **The cycle report** adds a form that prints the membership `fileCycles` and `unitCycles` already compute and proposes edges to cut. It works on `unitCycles` without the flat roots. Its tracked cut list is defined by that change, under these requirements stated now: an entry names one resolved file edge (`from`, `to`) and the edge set it belongs to, never a component number or a position; a proposal at unit level keeps the file edges that make up the unit edge; the list is sorted by edge set, `from` and `to`, independent of component size and of traversal order; and adding an unrelated cycle to the tree leaves every existing entry byte for byte the same, which that change proves with a fixture.

## Risks / Trade-offs

1. Syntax inside one file cannot follow a value through an alias, a call or another file. Shadowed locals are resolved, so a local variable named `process` is no longer counted and cannot hide a later global use behind an unchanged count; what remains is the lower bound of aliased files, which the report states. A type checker would close it at several times the run time and is a non-goal.
2. The binding lookup does not model the temporal dead zone or `with`. A use before a `let` of the same name in the same scope is read as local, as the language itself reads it.
3. The existing cycle test and this report use different edge sets and so different numbers, and the report gives unit cycles twice, with and without the flat roots.
4. `ts.createSourceFile` does not report syntax errors through its public interface. A file with a syntax error yields whatever the parser recovered. The type check of the gate catches syntax errors before this matters.
5. Reading the importers triples the number of parsed files for the command. The suite reads one small root only.
6. The hand counts of tree 2 in Decision 11 may hold an error. The procedure there says what to do: compare entry by entry, correct the count in both places, name it in the summary.
7. The numbers of "Context" were taken with prototypes. The implementation is the measure; drift is recorded, not a stop.
