# Design

## Context

Facts this change is written against. It is the second of three changes in one pull request and builds on `boundaries-gate`; the section "One pull request, three changes" of that design says what the three share, and nothing of it is repeated here. In this pull request that design lies in the archive, under `openspec/changes/archive/`, in the directory whose name ends in `boundaries-gate`.

1. `docs/module-conventions.md` is the binding source of every rule and term: module, door, shim, import edge and its kinds, the rule ids. Where this design and that document disagree, the document wins and the disagreement is recorded in the summary. This design decides only what that document leaves to a program: which findings exist, which of them can be recorded, and how a shim is recognised.
2. `buildGraph(root, options)` returns `declarations`, one record per file named `module.json` under `src/` with its `path`, its `unit` and `placed` (true when it lies in the root of a unit that is not a flat root). A unit with a placed declaration has `declared` true. Discovery uses the path alone. The `module-boundaries` delta permits the subsequent content check in Decision 2. A declaration that is not placed already gives an L5 breach record.
3. `options.visit(path, sourceFile, text)` is called once for every parsed file, source files and importers alike, after the collectors of the graph ran. It is the way to gather further facts in the same parse.
4. `ModuleGraph.edges` holds the edges of source files, `ModuleGraph.importerEdges` the edges from files outside `src/` (tests, hooks, scripts, plugins) to source files. A source file has `unresolvedDynamic`, the number of its `import()` calls whose argument is no string literal. `isRunTime(edge)` tells whether an edge has a value or dynamic kind.
5. `BoundaryPolicy.shims` is a set of paths. `directionFaults` leaves out an edge whose importing file is in it, and an edge whose two ends lie in declared units; `collectBreaches` produces no D2 record for a file in it.
6. The gate of `boundaries-gate` gives findings of the classes `error`, `unrecorded`, `malformed`, `new`, `stale` and `grown`, the update, the base with its path list and the text of single files, the successor relation, `boundaries/recorded.txt` with `rule` lines, and the baseline files.
7. `docs/module-catalogue.json` holds for every planned module its `name`, `layer`, `tier` and `allow`.
8. Today the real tree holds no `module.json` and no file whose first line starts with `// relocation-shim:`. The command that says so: `bun run boundaries:report -- --json`, keys `declarations.total` and, after this change, `modules.shims`.

## Goals / Non-Goals

**Goals:**

1. Every Static rule that binds a declared module is decided by the gate: M1, M2, M3, D1, D2, D3, D4, Y1, Y3, and for shims R2 and R4.
2. Exactly two kinds of breach of these rules can be recorded, each once: the edges into a module from outside declared modules at its declaration, and the edges to a shim at its creation.
3. A declaration agrees with its catalogue row.
4. A relocation with a shim, and the later rewrite of importers, keep their tolerated entries without a new recording.
5. Every finding is proved by a fixture tree that has it and a neighbour that does not.
6. The verdict of the gate on the real tree does not change.

**Non-Goals:**

1. Declaring a module of the real tree, or relocating a file.
2. The Review rules: C1, S1, S2, T1 to T4, R1, R3, R5 and the review halves of the Static rules. D5 is served only by the recording of Decision 3.
3. A tool that writes shims or rewrites importers.
4. Proving on the base tree that a recorded edge existed there.
5. Any new command, CI step or hook line.

## Decisions

### Decision 1. Findings that cannot be recorded

This change adds one class of finding to the gate: `forbidden`. A `forbidden` finding has the form of every finding of the gate, with the rule id, or `-` where no numbered rule applies, and it fails the gate. No entry tolerates it and the update never records it: it is repaired in the code, in the `module.json` or in the catalogue.

Every finding of this change is `forbidden`, apart from the D1 and R4 breaches of Decisions 3 and 7, which are breach records in the edge shape and are handled by the classes of the gate (`new`, `stale`, `grown`, `unrecorded`).

B1 keeps existing C2, C3, L1 and inner-file D2 entries valid on declaration while their breaches persist within the recorded limits. Declaration creates no new allowance for them. For a star export in a door, suppress the ordinary D2 record from `collectBreaches` before baseline comparison and emit only `forbidden D2` for that defect. Any obsolete baseline entry becomes stale.

### Decision 2. Reading a declaration (M1)

Only a placed `module.json` is a declaration; the unit it lies in is the module, named by the path of its root relative to `src/`. Its text is read as strict JSON. Each of the following is a `forbidden M1` finding that names the `module.json`:

1. the text is no JSON, or no object;
2. a key other than `layer`, `tier`, `allow`, `forbidExternal` and `exceptions`;
3. `layer`, `tier` or `allow` is missing;
4. `layer` is not one of `kernel`, `storage`, `domain`, `composition`, `host`; `tier` is not the number 0, 1 or 2;
5. `allow` or `forbidExternal` is not an array of nonempty strings, is not sorted in code unit order, or holds an entry twice;
6. an entry of `allow` is the module itself or names no declared module;
7. `exceptions` is not an array of objects with exactly the keys `imports` and `until`, both nonempty strings, sorted in code unit order by `imports` with no `imports` twice.

A module with an M1 finding is still a module for every other module and for Decisions 3, 4 and 7. Skip checks that need its fields (Decisions 5, 6, 8 and 9), including its outgoing Y3 dependencies. For a valid importer, retain the target in the M2 comparison but skip Y1 for each `allow` target with an M1 finding because its layer is unreliable. Continue checking all other targets.

### Decision 3. The door is the only way in (D1)

The door of a module is the file `index.ts` in its root. A declared module without it is a `forbidden D1` finding that names the `module.json`.

For every edge, of `edges` and of `importerEdges`, whose target is a file of a declared module other than its door and whose importing file is no file of that module:

| Importing file | Result |
| --- | --- |
| a validated shim, and the edge is its forwarding edge (Decision 7) | nothing |
| a file of another declared module | `forbidden D1`, naming the edge |
| anything else: a source file of a unit that is not declared, a flat-root file, a file outside `src/` | a D1 breach record in the edge shape, tolerated only by an entry |

The D1 breach records of a module are recorded once, when it is declared (Decision 10). An edge to a shim that lies inside a module is an edge to an inner file like any other, as rule D1 says.

### Decision 4. The door holds only named re-exports (D2, D3, D4)

Decided on the syntax tree of the door, with the facts gathered through `visit`. Each defect is a `forbidden D3` finding that names the door, unless another id is given:

1. a statement that is not an export declaration with a module specifier (a local declaration, an import, an expression, an `export default`, an export without `from`);
2. `export *` or `export * as` (id D2);
3. an export that makes `default` a name of the door (`export { default } from` or `export { x as default } from`);
4. a single name marked with an inline `type` modifier: a type is re-exported with the whole statement `export type { ... } from`;
5. a specifier that does not resolve to a source file of the same module, or resolves to the door itself or to a shim.

A door with no statement is valid. Comments are free.

An inner file of a module that has an edge to its own door is a `forbidden D4` finding that names the edge. A door referencing itself fails D3 alone for that reference.

### Decision 5. `allow` is exact (M2)

Exclude the forwarding edge of every validated shim from both `allow` and `exceptions` throughout M2, including the check for unused exceptions. R2 exempts that edge from D1, M2, Y1 and Y2. Imports of the shim itself remain subject to the ordinary checks.

For a module M, the imported set is every other declared module that holds the target of an edge from a file of M, edges of every kind. Edges to external targets and edges inside M are no part of it.

1. A module of the imported set that `allow` does not list, and an entry of `allow` that is not in the imported set, are each a `forbidden M2` finding that names the `module.json` and the module.
2. An edge from a file of M to a source file that lies in no declared module needs an entry of `exceptions` whose `imports` is that file's path relative to `src/`. Without it: `forbidden M2`, naming the edge. The entry waives only this; rule Y2 still applies to the edge.
3. An entry of `exceptions` that no file of M imports, that names a file of a declared module, or that names no existing source file: `forbidden M2`, naming the `module.json` and the entry.
4. A file of M with an unresolved dynamic import: `forbidden M2`, naming the file.

### Decision 6. Layers and cycles (Y1, Y3)

1. An entry of `allow` whose module has a layer that the table of rule Y1 does not permit for the layer of M: `forbidden Y1`, naming the `module.json` and the entry. The table: kernel may import kernel; storage kernel and storage; domain kernel, storage and domain; host kernel, storage, domain and host; composition kernel, storage, domain and host.
2. The graph of `allow` entries among declared modules has a strongly connected component of two or more modules: `forbidden Y3`, one finding per module of the component, each naming the other members in sorted order.

### Decision 7. Shims (R2, R4)

A shim candidate is a source file under `src/` whose first line starts with `// relocation-shim:`. Nothing else makes a file a shim: an `export *` in a file without that line stays a D2 breach.

A candidate is a validated shim when all of this holds; each failure is a `forbidden R2` finding that names the file:

1. The first line starts exactly with `// relocation-shim: remove when `. Its condition must have positive length after trimming whitespace. Accept LF or CRLF.
2. Parse the complete file without syntax errors. Scan comment tokens throughout the file, including inside statements, and allow only the marker. Ignore whitespace and line breaks after the marker. Require exactly one or two non-type-only `ExportDeclaration` statements with string literal module specifiers, no attributes and the same specifier text. The first has no export clause (`export * from "<target>";`). The optional second has a named clause with one non-type-only `ExportSpecifier` whose name is the identifier `default` and whose `propertyName` is absent (`export { default } from "<target>";`). Reject namespace exports, aliases including `default as default`, and extra statements.
3. The target resolves to an existing source file under `src/` that is neither the file itself nor a shim candidate.
4. Require the second statement exactly when the target has a syntactic run-time default. Inspect its top-level nodes gathered during the same parse. Count an `ExportAssignment` with `isExportEquals` false or absent, a value declaration (class or function with implementation) bearing `ExportKeyword` and `DefaultKeyword`, or a non-type-only named `ExportSpecifier` with exported name `default` in a non-type-only export, local or forwarded. A namespace re-export named `default` also supplies a value unless type-only. Exclude `export =`, default interfaces, ambient declarations and type-only clauses or specifiers. With `verbatimModuleSyntax` in `tsconfig.json`, forwarding a type as a value can fail compilation.
5. With a base: the base inventory holds the path, and the file of the base at that path is a source file. A candidate at a path the base did not hold is a failure. A path that held a shim in the base is the same shim, also when its target changed. Without a base this item is not checked.

The validated shims are the `shims` of the policy. So the forwarding edge of a shim, the edge to its target, is exempt from D2 and Y2 by the existing code and from D1, M2 and Y1 by Decisions 3 and 5; it stays in the graph for Decision 8. A candidate that is not validated gets no exemption.

Rule R4. Every edge, of `edges` and of `importerEdges`, whose target is a validated shim is an R4 breach record in the edge shape, tolerated only by an entry. The R4 records of a shim are recorded once, when it is created (Decision 10). A shim that targets a shim is already a failure of item 3.

A shim at the path of a door is caught by Decision 4. A shim in a flat root is a file of that flat root: its L4 entry stays, as rule L4 says.

### Decision 8. `forbidExternal` (M3)

For a module that declares the field, the reachable set starts from every source file of the module and follows resolved run-time edges through any source file under `src/`, of any module or of none, shims included. Type-only edges are not followed. Match only external targets of run-time edges and stop there. A direct type-only external edge cannot trigger M3.

1. A reachable external target that an entry matches: `forbidden M3`, naming the `module.json`, the entry, and the first importing file in sorted order.
2. For each reachable source file with an unresolved dynamic import, emit `forbidden M3 <module.json> -> <reachable file>` once per declaring module. M3 in `docs/module-conventions.md` explicitly makes this an error for a module that declares `forbidExternal`. An empty array declares the field and matches no external targets, but the unresolved import still fails. Omitting the field skips M3. M2 independently checks the module's own files.

Matching is by whole path component, as rule M3 states: an entry `node:<name>` matches `node:<name>` and the bare `<name>` with their subpaths; an entry `<name>` or `@<scope>/<name>` matches that package and its subpaths; an entry that starts with `./` has trailing slashes removed after the leading `./` before matching that file or everything under that directory among the external targets written with a leading `./`. `foo` never matches `foobar`.

### Decision 9. A declaration agrees with the catalogue, and decides host code

1. A declared module needs a row of `docs/module-catalogue.json` with its name, and the `layer`, the `tier` and the `allow` of the row equal those of the declaration. No row, or a difference: `forbidden -`, naming the `module.json` and the field. `intended` and the other fields of the row are not compared.
2. For rules C2 and C3 a declared unit with a valid declaration is host code when its layer is `host` or `composition`, and is not host code otherwise, whatever the catalogue says about its unit. Start with the catalogue set. Under `src/core`, remove `src/<unit>/` for each valid kernel, storage or domain declaration even if another host row lists that unit, and add it for host or composition. Sort and deduplicate after the overrides. This explicit removal matters because `isHostPath` in `scripts/boundaries/breaches.ts` accepts any matching prefix. Units without a valid declaration retain the catalogue default.

### Decision 10. The two recording moments

`boundaries/recorded.txt` gains two kinds of line: `module <name>` and `shim <path>`, for example `module core/fs` and `shim src/core/brain/sessions.ts`. D1 and R4 join the rules a baseline entry may name.

| Situation | `--update` | `--check` |
| --- | --- | --- |
| a declared module without its line | records every D1 breach of that module and adds the line | `unrecorded` |
| a validated shim without its line | records every R4 breach of that shim and adds the line | `unrecorded` |
| a line and its module or shim both exist | keeps live entries and transfers eligible successors with a base | `new` for a D1 or R4 breach without an entry, `stale` for an entry without a breach |
| a line whose module is no longer declared, or whose path is no longer a validated shim | removes the line and the entries | `stale` |

With a base, use the module line of the target for D1 and the shim line of the target for R4. If that line exists in the base, a tree entry without the same base identity or an eligible predecessor is `grown`. So the edges are recorded in the change that declares the module or creates the shim, and in no later one.

### Decision 11. Successors through shims and doors

Extend the one-to-one matching of `boundaries-gate` Decision 7 in two ways.

1. A path `q` succeeds `p` when the current tree holds a validated shim at `p` forwarding to `q`. This applies to a moved file and to a rewritten edge target. The unchanged imports at `p` retain their identities. L4 stays at the shim.
2. For an edge target only, `q` can also be the door of the declared module containing `p` or containing the target of the validated shim at `p`. R3 routes outside importers through this door, even when it already exists in the base. An unrelated door never qualifies.

Both commands use the same matching with a base. Only a surviving breach of the same rule can inherit an entry. Rewriting to a door removes obsolete D1 and R4 entries while a continuing Y2 edge can follow the rewrite once. Two rewritten imports cannot share a single predecessor.

### Decision 12. Report and `CLAUDE.md`

The report gains one key after `baseline`, and `schema` rises by one:

```json
"modules": { "declared": 0, "exceptions": 0, "shims": 0 }
```

`declared` counts placed declarations, `exceptions` the entries of `exceptions` over all readable declarations, `shims` the shim candidates. The zeros are today's values. The `entries` map of the `baseline` key gains the rules D1 and R4.

The section "Module conventions" of `CLAUDE.md` gains this paragraph at its end; a parallel pull request that edits the section is reconciled by keeping both texts:

```markdown
A `module.json` and a relocation shim are checked by the same gate. A
finding marked `forbidden` cannot be recorded: repair the code, the
declaration or the catalogue row. The pull request that declares a module
or leaves a shim runs `bun run boundaries:update -- --base origin/main`
once, which records the imports that already reach past the door or point
at the shim; no later change can add to them.
```

No other shared file changes: not `package.json`, not `.github/workflows/ci.yml`, not `.githooks/pre-commit`. No line in `CHANGELOG.md`.

### Decision 13. Windows

The rules of the gate hold. In addition: a name in `allow` and a path in `exceptions` are compared by exact string with forward slashes, so a path written with a backslash names no existing file; the first line of a shim is recognised with or without a carriage return at its end.

### Decision 14. Tests

Every case runs on a tree the test writes into a directory from `tempDirs()` with `writeBoundariesTree`, with its own `docs/module-catalogue.json`. No case edits a tracked file and none reads the real tree. The starting tree, called F below, has two declared modules, `core/fs` (kernel) and `core/sessions` (domain, `allow` `core/fs`), each with a valid door and inner files, catalogue rows that agree, one file of an undeclared unit, a flat-root file with its L4 entry and one test under `tests/`, and passes the gate after `--update`. Run variants independently with unrelated rules satisfied. Mirror valid declaration changes in the catalogue except for deliberate mismatches. Each negative case must assert gate exit 1 and the specified findings. An update cannot record a forbidden defect and the next check must still fail. Test the repaired neighbour to exit 0. The file names under `tests/scripts/` start with `boundaries-` and are otherwise left to the implementation.

| # | Change to F | Must hold |
| --- | --- | --- |
| 1 | none | `--check` exits 0; `recorded.txt` holds `module core/fs` and `module core/sessions` |
| 2 | each defect of Decision 2 items 1 to 7, one per case | `forbidden M1` naming the `module.json`; with the defect in `core/fs`, no M2 finding for `core/fs` or Y1 against its unknown layer. An independent invalid dependency of `core/sessions` still fails Y1 |
| 3 | the door of `core/fs` removed | `forbidden D1` |
| 4 | a file of `core/sessions` imports an inner file of `core/fs` | `forbidden D1`; `--update` records nothing |
| 5 | before the first `--update`, a file of the undeclared unit and the test import an inner file of `core/fs` | after `--update` two D1 entries, the one of the test filed under `core/fs`; `--check` exits 0 |
| 6 | after 1, the same two imports added | `new D1` twice; `--update` adds no entry |
| 7 | each defect of Decision 4 items 1 to 5 in a door, one per case; an inner file importing its own door | `forbidden D3` including door self-reference without D4, only `forbidden D2` for a star without `new D2`, `forbidden D4` for the inner file |
| 7a | empty and comment-only doors without consumers of named exports, then a validated shim replacing a door | first two pass, shim fails `forbidden D2`. Named forwarding from a shim fails `forbidden D3` |
| 8 | `core/sessions` stops importing `core/fs`; `core/fs` imports the door of `core/sessions` without listing it | `forbidden M2` for the listed and not imported module; for the imported and not listed module |
| 8a | make the only import of a door type-only and remove its allow entry | `forbidden M2` until the entry is restored |
| 9 | a file of `core/fs` imports a flat-root file: without an `exceptions` entry; with it; the entry kept after the import is removed; an entry naming a file of `core/sessions`; an entry naming no file | `forbidden M2`; exit 0; `forbidden M2` three times |
| 9a | add an import of undeclared `cli/a.ts` in `core/fs` with the exact exception | `new Y2` without M2. Update adds no Y2 entry |
| 10 | a file of `core/fs` holds `import(name)` | `forbidden M2` |
| 11 | `core/fs` lists a new declared host module in `allow` and imports it | `forbidden Y1` |
| 11a | for every ordered layer pair use two distinct modules and one import with matching `allow` | every prohibited pair including composition to composition gives `forbidden Y1`, each permitted pair passes |
| 12 | two declared domain modules list and import each other | `forbidden Y3` for both |
| 13 | `core/sessions` declares `forbidExternal` `["node:child_process"]` and an inner file of `core/fs`, reached from it through the door, imports `child_process`; the same import as `import type`; a reached file with `import(name)`; an entry `node:child` (pre-record the independent C3 edge for value cases) | `forbidden M3`; exit 0; `forbidden M3`; exit 0 |
| 13a | run-time targets `@scope/pkg/sub`, `./tools/run.ts` outside `src/`, `node:fs/promises`, forbidden by `@scope/pkg`, `./tools/` (also `./tools` and the exact file) or `node:fs` | `forbidden M3` each. Direct type-only imports, `@scope/pkg2`, `./tools2/run.ts` and a type-only intermediate hop pass |
| 13b | reach a forbidden package through a validated shim, then through an excepted undeclared file, using dynamic literal and re-export edges | `forbidden M3` with declaration and importing file on each route |
| 13c | two modules reach one excepted undeclared file with `import(name)`, one with a nonempty list and one with `[]` | two distinct `forbidden M3 <module.json> -> <reachable file>` findings. Omit both fields and the check passes |
| 14 | the layer or tier of `core/fs` differs from its row; the row is missing; the `allow` of the row has one more name | `forbidden -` each time |
| 15 | `core/sessions` declared `host` in declaration and row, a file of it reads `process.env`; then declared `domain` again | no C2 breach; `new C2` |
| 15a | another host row feeds `core/sessions`. Declare it portable and add process state and spawn uses, then test host and composition without the other row | `new C2` and `new C3` for portable, no findings for host or composition |
| 15b | before declaring a portable unit, record C2 and C3 counts and edges, L1 and a star in an inner file. Declare with an empty door | unchanged entries pass, each increase or additional edge fails as `new`. A star in the door gives `forbidden D2` |
| 16 | base F with a recorded L1 count and existing importers before the move; a file `a.ts` of the undeclared unit that holds a `require()` call is moved to a new unit directory, a valid shim left at the old path, importers untouched; `--update --base`, `--check --base` | exit 0; `recorded.txt` holds the `shim` line; one R4 entry per importer; the count entry of the moved file is at the new path |
| 16a | move an inner file of a declared module to an undeclared unit with a validated shim at its old path, no exception. Repeat to another declared module whose layer would fail Y1 | forwarding alone passes without M2, Y1 or D1. An exception used only by forwarding fails M2. An ordinary import instead fails the applicable rules |
| 16b | forward from core into an entry unit with a validated shim, then invalidate its condition | no Y2 on forwarding, then `forbidden R2` and `new Y2` |
| 16c | leave a shim in a flat root, then remove it after rewriting imports | L4 stays at the old path until removal, then becomes stale and update removes it |
| 16d | run gate cases 27 and 28 with real validated shims | update and check with base pass with both transfers, an extra unpaired breach fails |
| 17 | after 16 as the base, a new import of the shim | `new R4`; `--update --base` adds nothing |
| 18 | record Y2 from undeclared core to `src/mcp/bar.ts`. Leave a shim there targeting `src/mcp/sub/bar.ts`. Use the updated tree as base and rewrite to the target while undeclared | update with base transfers Y2 and removes R4, check with base passes |
| 18a | with `mcp` declared and its door already in the base, rewrite a recorded import from the shim or from the inner file to `src/mcp/index.ts`. Repeat with the shim in another entry unit | update and check with base pass, one Y2 follows and obsolete D1 and R4 disappear. An unrelated door or second edge gives `new Y2` and a hand-added entry gives `grown Y2` |
| 19 | vary the shim of 16 with a syntax error, missing star, missing or whitespace-only condition, wrong marker suffix, extra statement, trailing or embedded comment (`export /* x */ * from`), type-only star, namespace star, type-only default clause or specifier, `default as default`, reversed statements, export attributes or differing specifiers | each fails `forbidden R2` without exemptions. An ordinary star also gives `new D2` |
| 19a | target self, a shim candidate, a missing file or an external target | `forbidden R2` each, plus extraction error for a missing relative target |
| 19b | default expression, default function, default class, `export { x as default }`, forwarded `export { default }` and `export * as default` targets (pre-record any independent target D2 breach) | exact second statement passes, omission gives `forbidden R2` for each |
| 19c | no default, `export =`, default interface, ambient declaration, `export type { X as default }` or `export { type X as default }` | star alone passes, adding a value default gives `forbidden R2` for each |
| 20 | a file with the marker line at a path the base did not hold | `forbidden R2` with the base; no R2 finding without it |
| 21 | a file with `export *` and no marker line | `new D2` and no R2 finding |
| 22 | after rewriting all importers, the shim of 16 removed with its line and entries still present | `stale`; after `--update` the line and the entries are gone |
| 23 | base F; the line `module core/fs` and the D1 entries deleted, a new outside import of an inner file added, `--update`; `--check --base` | `grown` for the new entry |
| 23a | base from 16. Delete the `shim <path>` line, add an importer and run update | check with base reports `grown R4` for that entry |
| 23b | base already holds a shim. Relocate its target again and point the first shim straight to the final file, preserving its importers | update and check with base pass without a second recording. Chaining gives `forbidden R2` |
| 23c | omit a live module or shim line separately before update, then remove an otherwise unreferenced declaration while retaining its line | `unrecorded` for each omission, `stale` for the obsolete line. Update repairs each |
| 23d | remove a test import and delete its inner target or shim, including a variant deleting the last unit file | `stale` for D1 or R4 without `malformed`, then update removes the entry and check passes |
| 24 | the report of F and of 16 | `modules` with the hand counts; `schema` one above the gate's |
| 25 | `exceptions` with a path written with a backslash; a shim whose first line ends in a carriage return | `forbidden M2`; a validated shim |

## Risks / Trade-offs

1. The edges recorded when a module is declared are not proved to have existed before that change: a change that declares a module and adds an import past its door in the same pull request records it. The added D1 lines of a declaring pull request show every recorded edge.
2. A module that is undeclared and declared again in a later change is recorded again. Both steps are visible as a removed and an added `module` line.
3. Reachability for `forbidExternal` follows what syntax resolves. An unresolved dynamic import is an error for that reason, not a gap.
4. A validated shim whose marker line is removed becomes an ordinary file with an `export *`, which is a new D2 breach. That is intended: a shim ends by being deleted.
5. No real module exercises this code until the first declaration. The fixtures are the proof until then, and the first declaring pull request is the first real run.
