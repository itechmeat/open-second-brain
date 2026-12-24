# Module conventions

## Status and reach

This page holds the conventions of the source tree of Open Second Brain, written in the "Convention over Configuration" style. The location and the name of a file say what it is and who may import it; a declaration holds only what a path cannot say.

It is not a description of today's code. Most of the tree does not follow these rules yet and is brought in line gradually, one module at a time.

| Code                                                 | Rules that bind it                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A declared module (a unit root with a `module.json`) | every rule                                                                                                                                                                                                                                                                                                                                                        |
| All code, declared or not, for what a change adds    | B1; L1 (no new `require()` or other alternate loading form); L4 (no new file in a flat root); L5; D2 (no new `export *`); Y2 (the top-directory directions); R1 to R5 for every relocation; D6 for a change that declares a module or moves an importer to a door; D7 for the callers; C2 and C3 for code under `src/core` that is not host code as Y1 defines it |
| Existing breaches                                    | tolerated exactly as far as the baseline records them (B1); a unit carries into its declaration every entry whose file or importing file lies in it, of any rule, and those entries keep the module from graduating (G2)                                                                                                                                          |

For code that is not yet in a declared module, whether it is host code is decided in review; once that is known, the named uses of C2 and C3 are checked like any Static rule. A declared module states its layer, so nothing is left to decide.

Every numbered rule carries an id and one of two kinds. A Static rule can be decided by a program from the tree and the baseline, and, where the rule speaks of what a change adds or removes, from the tree before and after that change; until such a program exists it is applied by hand. A Review rule is enforced by review and by tests. Guidance that is neither is unnumbered prose.

Exceptions. A Static rule has exactly three forms of exception, all recorded in the tree: an entry of the baseline (B1), an entry of `exceptions` in a `module.json` (M1, M2) and a line of the lists of the callers (D7). There is no other. An exception to a Review rule is stated, with the rule id and the condition under which it ends, in the pull request that introduces it; for a declared module it is also recorded on the module's contract page under `## Exceptions`, as one line `- <rule id> <subject>: until <condition>` whose rule id is that of a Review rule. Every declared module has a contract page, whatever its tier ("Tiers"). The entries of the baseline a module carries are not written on its page: the baseline is their only record. R1 and D6 take no exception.

Authority. The [module catalogue](module-catalogue.md), a separate document, defines the planned modules with their layers, tiers and dependencies, and it is the only source of the planned owner of a file. For a declared module its valid `module.json` is what is enforced, and the catalogue entry of a declared module agrees with its declaration. The steps by which a planned module is declared and graduates are fixed in the [graduation template](module-graduation.md).

## Vocabulary

- Unit: what L3 maps a file to by its path.
- Flat root: the files directly in `src/core`, and the files directly in `src/core/brain`.
- Module: a unit that is not a flat root and whose root holds a `module.json`. A module whose declaration is valid is declared (G1) and may be graduated (G2).
- Level: how far a declared module has come: declared, graduated, or `invalid` for a declaration whose fields cannot be used (G1, G2).
- Door: the `index.ts` in the root of a module.
- Planned owner: the module the catalogue plans for a file, by its units and groups; a file no row plans has none.
- Files of a row: every source file the catalogue plans for a module, the files of its units and the flat-root files its groups match.
- Contract page: the page of a declared module under `docs/modules/` ("Tiers").

Import edge: a pair of an importing file and a resolved target, created by one of five forms: `import ... from "x"`; the side-effect form `import "x"`; a re-export `export ... from "x"`, `export *` included; a dynamic `import("x")`; and `import("x").T` in type position. The target is a source file under `src/` or, for anything else, an external target: a relative specifier that resolves outside `src/` becomes its resolved path relative to the repository root, written with a leading `./`, and any other specifier is kept as written. Every rule that says "imports" means import edges of every kind unless it names a kind.

| Kind      | Forms                                                                                                                                        |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Type-only | a whole statement `import type ... from` or `export type ... from`, and `import("x").T` in type position                                     |
| Value     | every other static form, including the side-effect form, a re-export, and a statement that marks single names with an inline `type` modifier |
| Dynamic   | `import("x")` as an expression; resolved when its argument is a string literal, unresolved otherwise                                         |
| Run-time  | value and dynamic edges together                                                                                                             |

- Portable module: a module of the kernel, storage or domain layer.
- Host module: a module of the host layer.
- Entry unit: a top directory of `src/` other than `src/core`.
- Context: the explicit values that tell a module which vault, store and identity it works on.
- Handle: an object created from a context that holds state and has a `close()`.
- Caller: an entry unit, `hooks` or `plugins`; its files are the TypeScript files below that directory (D7).
- Shim: the re-export file a relocation leaves at the old path, in the exact form of R2.
- Baseline: the recorded list of tolerated breaches (B1).
- Shipped file: a file the package publishes, which `package-files.txt` lists.
- Load point, load set, demand point, accepted load: the terms of D6.
- Tier: the level of verification a module owes.

## The baseline

The tree does not follow the rules yet, and a program that looks at one tree cannot tell an old breach from a new one. One recorded list makes the difference decidable and lets it only shrink.

**B1.** The baseline is a list kept in the repository. Each entry names a rule id and a file, and for a rule about imports the import edge: the importing file and the resolved target; for any other rule, the number of breaches the file holds. A breach of a Static rule is tolerated only while its entry exists; a breach without an entry is new and is forbidden. For a rule about imports the breach an entry tolerates is the edge it names; for any other rule it tolerates the breaches of its file up to the number it records, and a breach beyond that number is new. Until the baseline is first made, every breach already in the tree counts as recorded in it, and only a breach that a change adds is new. Entries are recorded at exactly four moments, and only for what already exists in the tree at that moment: when the baseline is first made (every breach of the rules that bind all code); when a module is declared (the import edges from code outside declared modules, tests included, to its files other than the door; for a caller only the imports it had before, D7); when a shim is created (the import edges that point at its path); when a scope of the lists of the callers is first recorded (what the callers take in that scope, D7), which adds lines to those lists and none to the baseline. An entry is removed when its breach is gone, and is never added otherwise; the number an entry records shrinks with the breaches it counts. A direct relocation adds no entry; a relocation under the shim procedure adds only those recorded when its shim is created. An entry for an import edge follows its importing file when that file moves, and follows its target to the new path only when the import is rewritten there; until then it stays at the path the import still targets, and an import rewritten from a shim to that shim's target is the same edge. Any other entry follows its file, apart from an L4 entry, which stays at the old path while a shim lies there (L4). Under a direct relocation an entry follows a file only to the path the plan maps it to, never to another path that happens to appear in the same change, and the L4 entry of a flat-root file that moved away ends. _Static._

Other rules refer to B1 with the words "recorded in the baseline".

## Layout

The path of a file is its whole boundary: no registry says which file belongs where, so the layout itself has to be unambiguous.

**L1.** The product is one package. No workspaces, no separate packages, no TypeScript project references, no path aliases. Import edges between source files use relative specifiers with the `.ts` extension. A dependency that is needed only for types is written as a whole statement `import type` or `export type`. Code is loaded only through the forms of an import edge: `require()`, `module.require`, `createRequire` and `import.meta.require` are not used under `src/`, apart from uses recorded in the baseline. _Static._

**L2.** A module is a unit that is not a flat root and whose root holds a `module.json`. Its name is the path of that root relative to `src/`, with forward slashes (for example `core/sessions`). Every file under the root belongs to the module and its subdirectories are private to it. A `module.json` anywhere else is an error, so modules do not nest and a unit is never subdivided into modules. _Static._

**L3.** The unit of a file follows from its path alone. Each top directory of `src/` other than `src/core` is one unit, an entry unit: today `src/cli`, `src/mcp` and `src/openclaw`. Each directory directly under `src/core` other than `src/core/brain`, and each directory directly under `src/core/brain`, is a unit. The files directly in `src/core` and directly in `src/core/brain` are the two flat roots. A flat root is not a module and never becomes one: its files are claimed by modules over time. No file lies directly in `src/`. _Static._

**L4.** No file lies directly in a flat root apart from the files recorded in the baseline; a shim left at the path of such a file keeps its entry until the shim is removed. A new directory is created directly under `src/core/` or `src/core/brain/`, or directly under `src/` for a new entry point. In review: new code goes into the unit that owns its subject, and a part of a unit that should become a module of its own is relocated to a new unit directory (R1 to R5). _Static._

**L5.** `src/` is published as it is. A `module.json` lies only in the root of a unit that is not a flat root, and no test file (`*.test.ts`) lies under `src/`. Tests stay under `tests/`, and relocating a source file does not relocate its tests. In review: everything under `src/` is needed at run time; contract pages and verification material live outside it. _Static._

When a directory deserves to be a module: it usually meets several of these. It owns durable state, a protocol or an invariant; fewer than half of its files are needed outside it; it can be tested through its door without starting sibling modules; it has a distinct consumer or isolates a volatile outside integration; it has mass. A small utility directory of the kernel can be a module without meeting them. The module catalogue may plan one module from one or more existing units; the module exists once its files lie under one unit root with a `module.json`.

## The door

A module is used only through its door, so what it promises is visible in one file and everything behind the door can change without touching its importers.

**D1.** The door of a module is the `index.ts` in its root, and a `module.json` without one is an error. No import edge from a file outside the module targets any other file of the module. The exceptions are exactly two: the edge from a shim to its target (R2), and an edge recorded in the baseline. An import of a shim is an edge to the shim's own path and keeps the status it had before the relocation. When a unit is declared, none of its own edges to inner files of declared modules remains: each is first replaced by an import of a door. _Static._

**D2.** A door exports by explicit name: `export { name } from "./file.ts"` and `export type { Name } from "./file.ts"`. `export *` and `export * as` are not used anywhere under `src/`, apart from shims (R2) and uses recorded in the baseline. _Static._

**D3.** A door holds only re-export declarations of the two forms of D2, and each of them targets a file of the same module that is not a shim; a door forwards nothing from another module or from an external package. It has no local declaration, no logic, no top-level statement with an effect and no default export. An entry point that a framework loads by its default export lives in a dedicated entry file of its module, not in the door. _Static._

**D4.** Files inside a module import each other directly by relative path. No file of a module imports its own door. _Static._

**D5.** Tests that prove what a module promises import its door. Test edges to inner files that are recorded in the baseline keep working and are not rewritten merely to conform. A relocation rewrites the specifiers of existing tests to the final paths like those of any importer; the recorded edge is the same edge. _Review._

There is one door and no second entry for types. Types other modules need are re-exported from `index.ts` with `export type` and imported with a whole statement `import type`, which loads no runtime code. What the door exports is the contract of the module: it exports the least its consumers need, and removing or changing an export is a contract change and is stated as one.

A sample door; the names are illustrations:

```ts
export { openSessions } from "./open.ts";
export { listSessions, readSession } from "./read.ts";
export type { SessionContext } from "./context.ts";
export type { SessionHandle } from "./open.ts";
export type { SessionSummary } from "./summary.ts";
```

**D6.** A change that declares a module or moves an importer to a door adds, to no load point that exists before it, a file other than a door of a declared module or a file of a declared kernel module, unless the change names that point and the exact files as an accepted load with its reason. Sets are compared, never counts. _Review._

A relocation is held to equality, not to admission: with the plan applied to the earlier tree, every load point has the same set, no point is added or removed, and no accepted load is stated. Growth of a load set in a relocation shows a changed import and is a defect of the move.

- Load points: `src/cli/main.ts`, `src/mcp/index.ts`, `src/openclaw/index.ts`, every `*.ts` file directly in `hooks/` (not in `hooks/lib/`), and the resolved literal target of every dynamic import in a file under `src/` or `hooks/`. Tests and scripts add no load point.
- Load set: the point itself and every file reached from it by value edges, transitively. A relative specifier that resolves to a file under `src/` or `hooks/` is followed, even where the import edge it makes has an external target (Vocabulary); package and built-in specifiers, and files elsewhere, are not files of a load set. So a top-level hook loads the helpers under `hooks/lib/` it imports and the source files they import. Type-only edges are not followed, and neither is a dynamic edge: its target is a load point of its own, a helper under `hooks/lib/` included.
- Succession: a path of the later tree succeeds a path of the earlier one when a validated shim that the later tree holds at the earlier path, and the earlier tree did not, targets it, or when a move plan given to the comparison maps one to the other. A file is added at a point only when neither it nor a path it succeeds is in the earlier set of that point or of the point it succeeds; a renamed load point is compared with its predecessor.
- Demand point: the target of a literal `await import` of a door inside the async handler of an owned command or tool. Its route load is the number of files of its load set, stated in the change for every load point that is new or gains a dynamic importer. These conventions set no ceiling on it, because only that route pays it and the alternative, a second door, breaks L2; a change may set its own ceiling with a fallback.

A file of a declared kernel module is admitted because it obeys C2 and C3; a file of another allowed module is not, since a host module may start programs. Moves that D1 or M2 force follow D6 too: the growth they cause is an accepted load, never a reason to keep a unit undeclared. D6 binds changes that declare a module or move importers to doors, not feature work. A door that loads too much for its busy importers has three remedies that keep one door: loading it at a demand point; a handle whose methods load groups of operations by literal dynamic imports of inner files; and lowering pure facts into a lower module by a cut. The [graduation template](module-graduation.md) gives the command that compares the sets and the file that lists accepted loads.

**D7.** What a caller takes from `src/core` is declared behind the door of a declared module, or is reached by an edge the baseline records under D1 or R4, or is declared in a file that the list of the caller holds. A caller is an entry unit, `hooks` or `plugins`, so a new directory under `src/` is one, with an empty list; tests and development scripts are none. A name counts for the file that declares it: re-exports, names imported and exported again, declarations that only stand for an imported name, and shims are followed to that file, or to the last file before a declared module. An import of a whole file (a namespace, a side effect, an `import()` that is not taken apart, a `require`) counts for that file and for the undeclared files its other names come from. A type counts like a value. The rule judges every undeclared file under `src/core`: those of the two flat roots, recorded with the line `callers flat-roots` of `boundaries/recorded.txt`, and those of units, recorded with the line `callers units`. _Static._

The lists are `boundaries/callers/<caller>.txt`, one path per line. A new command may use a file its list holds; for any other it uses the door of the owner, or has the name added there. A list is not edited by hand: a line the base lacks is refused unless it follows a line or an entry of the base as said below, and a line whose file the caller no longer takes is stale until `bun run boundaries:update` removes it.

A listed file that moves or is cut keeps its place by the names it declares, not by its path or file name, and no plan is needed. The update writes a line for a file the base lacks when each name the caller takes from it was declared in the base by a file on the list of that caller, and that file is gone or no longer declares the name. An import of the whole file needs this for every name the file declares, and a file that declares none has no origin: before such a file moves, a change of its own exports a name from it. So a caller may follow the names of a cut, and may not take a new name from the new file in the same change. Two moves are refused and need another way: a name that is renamed while it moves is renamed in a change of its own, and a name that moves into an existing file no list holds is taken from the door of its owner. A name can be given another body while it moves, and one gone name can account for the same name in several new files; the diff shows both, and no figure does.

A declaration records for a caller only the imports it had before. An import of an inner file is recorded when the caller file is unchanged, when the import had an entry already, or when the same caller file took the same names in the base from files on its list, each being the same file or one that is gone or no longer declares the name. Every other import goes to the door in the declaring change. A caller file that is new or renamed counts as new, so it moves in a change of its own.

A revert passes this rule when it takes back a declaration, a move or a cut. After a declaration is taken back, a line returns when the base held an entry of the same caller for that file under D1 or R4, or when the same caller files took the same names in the base, read as if the module had not been declared. A file the base held returns only for names taken from that same file; a name follows another file only into one the base lacked. A change that also declares a module, as one that gives a module another path does, takes no declaration back. Other rules still hold: a file does not return to a flat root (L4), and a module another declaration allows is not taken back alone (M1). A revert that brings back an import whose line or entry has ended is refused: keep the caller at the door and revert what lies behind it.

Five more things are held for callers, because each would be a way round a list:

- A caller imports no code file of `scripts`, `tests` or `plugins`; `plugins` imports its own.
- An edge from `hooks` or `plugins` to an entry unit, and from an entry unit to `hooks`, is recorded once in `boundaries/callers/loads.jsonl`, and a new one is refused. Edges between entry units stay under Y2.
- A loading form of L1 and an `import()` whose argument is no string literal are counted per file and form in the same file; a higher count, or a form in another file, is refused. A count is bound to its path; the update moves it only when the file is gone and exactly one new file of the same caller holds that form with the same count. A `require` of a computed path, and a use of `require` or `createRequire` other than a plain call, are forms of their own. The literal path of a `require` is judged like an import as well, and one that reaches past the door of a declared module is refused.
- A code file under `src`, `hooks` or `plugins` ends in `.ts`; one with another ending is refused, since the gate does not read it.
- An import of a hook or a plugin that does not resolve is an error, as it is under `src/`.

Why an inner edge of a caller stays is written in `boundaries/callers/reasons.jsonl`, one line per edge: the file of the caller, the inner file and one reason. `room`: the route named in the line would load more files; it ends when the route has room or loads the door for another caller. Its `basis` says what the figure is: `measured`, the edge was turned to the door and the route counted, or `computed`, counted from the files of the door the caller does not load on its own way. The count of a route takes all its branches together, so a route that opens the door in another branch can show room for a `computed` edge; try such an edge with the tests that trace a started command. `at-load`: the name is needed while the file is loaded, or the file is imported only for what it does when it loads. `sync`: the name is used in a function that no asynchronous function encloses, so its code cannot wait for a group. `condition`: the door does not offer the name with the reach, trust, lane or privacy the caller passes. `shim`: the caller is a shim and the edge ends with it. The lines are written by hand. The gate refuses a line of another form, a line without its edge, an `at-load` or `sync` whose caller uses the name in no such place, and a `room` whose route is no file of the tree; the update removes the last three, so after a route is renamed write its new path into its lines first; an edge without a line is counted by the report and refused by nothing.

A program a caller starts as a child process, a worker, and text run as code are not seen. The report states for each caller, under the key `callers`, what goes through doors and what goes past them.

## The declaration

The declaration records only what a path cannot say: the layer, the tier and the other modules this one depends on.

**M1.** A module is declared by the `module.json` in its root. The path, the name and the door are never written in it: they follow from where the file lies. Its fields are the ones below and no others; an unknown field is an error, and so is a `module.json` that breaks any rule that binds a module. Lists are sorted in ASCII order and hold each entry once; `exceptions` is sorted and unique by `imports`. `tier` is always written; tier 1 is the usual choice, not a default value. _Static._

| Field            | Required | Value                                                                                                                                                                                                                                       |
| ---------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `layer`          | yes      | `"kernel"`, `"storage"`, `"domain"`, `"composition"` or `"host"`                                                                                                                                                                            |
| `tier`           | yes      | `0`, `1` or `2`                                                                                                                                                                                                                             |
| `allow`          | yes      | names of other modules; may be empty                                                                                                                                                                                                        |
| `forbidExternal` | no       | external targets that must not be reachable from this module (M3)                                                                                                                                                                           |
| `exceptions`     | no       | objects `{ "imports": "<file>", "until": "<condition>" }`: `imports` is the exact path of one source file relative to `src/`, with forward slashes and its extension; `until` is the condition of removal in the form the table below gives |

The `until` of an entry follows its target, with the planned owner of the file. The rows are tested in order, and the first that applies gives the form:

| Target                                                                 | `until`                                                  |
| ---------------------------------------------------------------------- | -------------------------------------------------------- |
| A validated shim                                                       | the form the rows below give for the shim's target       |
| A file planned into this module                                        | `this file is claimed into this module`                  |
| A file planned for a module this one may import by layers and order    | `<owner> claims this file and the import uses its door`  |
| A file planned for a module this one may not import by layers or order | `the import is removed`                                  |
| A file planned for no module                                           | `a module claims this file and the import uses its door` |

A module may import an owner by layers and order when the owner's layer is one that Y1 permits for this module's layer and the owner comes before this module in the catalogue order. A shim takes the form of its target because an import rewritten from a shim to its target is the same edge (B1). "Claims" covers a declaration that holds the file as well as a later claim, so an entry stays true when its owner is declared first. The catalogue is the only source of the owner: a file meant for another owner than the catalogue plans moves into a unit or group the catalogue plans for that owner, or the row changes, before a declaration names the file. A change that declares a module carries no entry that names a shim and none of the form `the import is removed`. Those two rows serve only entries whose target changed after the declaration, by a later relocation or a change of the catalogue; that change rewrites the entry's `until` in the same pull request and, for a removal, states the cut. A change that renames a catalogue row rewrites, in the same pull request, every `allow`, `intended` and `until` that names it.

**M2.** `allow` is exactly the set of other modules that files of this module import, by any kind of edge: a module that is imported and not listed is an error, and so is a listed module that is not imported. Edges inside the module and edges to external targets are not part of it. Every dynamic `import()` in a module is resolved. Every entry of `allow` is permitted by the layers (Y1). An import of a source file that lies in no declared module is allowed only when `exceptions` lists that exact file; the rule id and the importing module are implied, an entry covers that one file only, and it waives the declaration of the dependency and nothing else, so Y2 still holds. An entry that no file of the module imports, that names a file of a declared module, or that names no existing file is an error. Declaration is bottom-up except for these listed temporary dependencies. Before a unit is declared, every `exceptions` entry of another module that names one of its files is resolved in the same change: the import is removed, or replaced by an import of the new door with the new module added to `allow`. If that would close a cycle (Y3), the cycle is broken first, and until then the unit stays undeclared: a group of units that import each other can remain partly undeclared for as long as its dependencies are not separated. _Static._

**M3.** No entry of `forbidExternal` is reachable from the module. Reachability starts from every source file of the module and follows resolved run-time edges through any source file under `src/`: files of other modules whether listed in `allow` or not, files in no module, re-exports and shims. It stops at external targets, which are matched and not looked into. Type-only edges are not followed. An unresolved dynamic edge in any reachable file is an error for a module that declares `forbidExternal`. Matching is by whole path component, so `foo` matches `foo` and `foo/sub` and never `foobar`: a Node built-in entry `node:<name>` matches `node:<name>` and the bare `<name>`, with their subpaths; a package entry `<name>` or `@<scope>/<name>` matches that package and its subpaths; an entry that starts with `./` is a path relative to the repository root outside `src/` and matches that file, or everything under that directory. _Static._

An example with both optional fields:

```json
{
  "layer": "domain",
  "tier": 1,
  "allow": ["core/fs", "core/store"],
  "forbidExternal": ["node:child_process"],
  "exceptions": [
    {
      "imports": "core/brain/paths.ts",
      "until": "core/paths claims this file and the import uses its door"
    }
  ]
}
```

The module names and paths in the example are illustrations, not assignments.

## Context

A portable module that is told which vault, store and identity it works on, and never finds them out for itself, can serve several stores in one process, can be tested with two vaults side by side, and has no hidden inputs.

**C1.** A door function of a portable module that touches a vault, a store or an identity receives them explicitly: as a context parameter, or through a handle that was created from a context. _Review._

**C2.** A portable module contains none of these uses: a member access, by name or by string literal, of `process.env`, `process.argv`, `process.cwd`, `process.chdir`, `process.exit` or `Bun.env`; any use of the globals `process` or `Bun` other than as the object of a direct member access, which rules out aliases, destructuring and `globalThis.process`; an import of `node:process` or `process`; an import of `env` from `bun`; an import of `homedir` from `node:os` or `os`, or a member access `.homedir` on an import of them. In review: a portable module reads or writes no other process-global state either, such as `process.pid` or `process.exitCode`, and any such value it needs arrives through its context; a value that describes the runtime platform, such as `process.platform` or `process.arch`, is not process state. A portable module reports failure by a returned value or a thrown error; only composition decides which vault is the active one and builds the contexts, and "the active vault" is never mutable state below composition. Composition and host modules may read process state. _Static._

**C3.** A portable module contains none of these uses: a run-time import edge to `node:child_process` or `child_process`; a member access of `Bun.spawn`, `Bun.spawnSync` or `Bun.$`; an import of `spawn`, `spawnSync` or `$` from `bun`. In review: starting processes belongs to host modules and to composition. _Static._

Direct use of `node:fs` is not restricted by this version of the conventions.

A context is narrow and belongs to its module: a type with read-only fields holding the roots, the identity and the options that module needs. A value that C2 keeps a portable module from reading for itself, such as the home directory, arrives as a field of its context, which composition builds. There is no single all-purpose context type. Because TypeScript types are structural, a wider context can be passed where a narrower one is expected; no copying is needed. A clock is part of a context only where time is part of what the module promises.

A sample; the names are illustrations:

```ts
import { listSessionFiles } from "./files.ts";

export type SessionContext = {
  readonly storeRoot: string;
  readonly agent: string;
};

export function listSessions(context: SessionContext): string[] {
  return listSessionFiles(context.storeRoot, context.agent);
}
```

## State

S1 and S2 bind portable modules. Composition owns the handles and registries that live as long as the process. With state scoped this way, one process can work with several stores at once, and a test can run two vaults in one process.

**S1.** No module-level value of a portable module depends on a vault, a store or an identity: no cache, no database handle, no collection that is filled after load, no `let` that remembers the last root, and no registry of handles keyed by path. Immutable constants and pure lookup tables are allowed at module level. A value keyed by a resolved root, a path or an identity depends on them, however it revalidates or bounds itself; a value keyed by an object that belongs to one vault or store, such as a handle, a fold or a cache entry, depends on that vault; a value keyed by immutable content that holds no root, handle or identity is a pure lookup table. An exception to S1 is recorded on the contract page, and its condition names the handle that will hold the value. _Review._

**S2.** State belongs to a handle. A portable module that needs a cache, a database handle, a lock or a timer exposes a function that creates a handle from a context. The handle has an explicit `close()` that releases everything the handle holds; whoever creates a handle closes it. A repeated `close()` does nothing; any other call on a closed handle fails loudly. Handles for different vaults, or for stores that are independent of each other, do not affect each other; handles on the same store see each other's writes as the store intends. Recommended names: `open<Name>(context)` and `close()`. _Review._

A sample; the names are illustrations:

```ts
export function openSessions(context: SessionContext) {
  let db: SessionDatabase | undefined = openSessionDatabase(context.storeRoot);
  return {
    count(): number {
      if (db === undefined) throw new Error("session handle is closed");
      return db.countSessions();
    },
    close(): void {
      db?.close();
      db = undefined;
    },
  };
}
```

## Layers

These layers divide the source tree; they are not the runtime layers of [`architecture.md`](architecture.md#layers), which describe the path from an agent client to the core.

**Y1.** Every module states exactly one layer, and each entry of its `allow` names a module of a layer the table permits. In review: the layer fits what the module does. Kernel: file system, text, time, paths, identity, integrity, and platform helpers that obey C2 and C3. Storage: the store engine (append, partitions, sync layout). Domain: the features (boards, topics, search, the daily pass, rule lifecycle, sessions, secrets and the rest). Host: what exists only on the user's own machine (installers, lifecycle hooks, import of transcripts from local disk, starting the user's agent, local HTML pages), together with the shared helpers that start processes. Composition: the command line, the MCP servers and any other entry point. _Static._

| Layer       | May import                    |
| ----------- | ----------------------------- |
| kernel      | kernel                        |
| storage     | kernel, storage               |
| domain      | kernel, storage, domain       |
| host        | kernel, storage, domain, host |
| composition | kernel, storage, domain, host |

Two consequences follow. Kernel, storage and domain modules are portable and never import a host or a composition module. A composition module never imports another composition module; code two of them share lives in a lower layer.

**Y2.** For every import edge with at least one end outside a declared module, `exceptions` entries included, the directions hold by top directory: no file under `src/core` imports a file of an entry unit, and no file of an entry unit imports a file of another entry unit. Edges recorded in the baseline are the only exceptions. _Static._

**Y3.** The graph of `allow` entries has no cycle, inside a layer as well as across layers. Two modules that need each other's types move the shared types into a lower module. _Static._

Composition wires portable and host modules together: it calls doors, parses input and formats output, and feature logic belongs below it.

Which module is planned for which layer is in the [module catalogue](module-catalogue.md), a separate document (see "Authority" under "Status and reach").

## Tiers

Every module, whatever its tier, has a door, a declaration and a contract page; the tiers list what it owes beyond them and what its page holds. The page records each exception to a Review rule under `## Exceptions` ("Status and reach").

**T1.** Tier 0, utilities and thin shells: ordinary tests, and a contract page at the path and of the length T2 gives, with its title, the state the module owns under `## State` and, when it has any, `## Exceptions`. Promises are not required. _Review._

**T2.** Tier 1, the usual choice: a contract page and one test per promise, with property tests on generated input only where a real law holds (round trip, idempotence, determinism, independence of input order). The contract page lives at `docs/modules/<module name>.md` (for example, for `core/sessions`: `docs/modules/core/sessions.md`), is at most 80 lines, and holds the state the module owns and three to seven numbered promises. It does not repeat the dependencies; for a declared module `module.json` is their record. _Review._

**T3.** Tier 2, the few modules that hold a stateful, concurrent or irreversible protocol: tier 1, plus protocol and fault verification by the rules of [protocol verification](verification.md). That evidence is complete no later than the pull request that declares the module. It may land earlier against the code where it lies, and the declaring pull request moves its adapter to the door. _Review._

**T4.** Every module of tier 1 or 2 whose door touches a vault or a store, host modules included, has "Vaults do not affect each other" as its last promise, with one two-vault test: mixed operations against two temporary vaults with separate stores in one process, no effect of one on the other, every value under a recorded S1 exception exercised, every handle closed at the end. _Review._

## Relocation

A relocation that also changes behaviour cannot be checked by comparison, and a relocation that breaks importers cannot be merged while other branches are open.

**R1.** A relocation and a behaviour change never share a pull request, without exception. A relocation pull request holds only these mechanical changes:

1. each file at its new path, with its own relative specifiers adjusted so that they resolve as before and its whole-path references of R5 rewritten to the final paths, and nothing else changed in it;
2. the rewrite of the import specifiers of every importer to the final path of the moved file, in all five forms of an import edge, and of the literal specifier of an existing `require()`, `module.require`, `createRequire` or `import.meta.require` call, and nothing else in those files apart from the references of R5; no lazy load becomes static, no type-only import becomes a value import, and no new loading form appears;
3. packaged resources that a moved file reads beside its own location, moved with it byte for byte, and the lookup of that file adjusted only when the plan states it;
4. a rename of a registration file whose name follows a renamed catalogue row, with its importers;
5. the changes to `module.json` files and the re-keying of the baseline and of the cut list that keep every declaration valid, among them the `until` of every entry another declaration holds for a moved file;
6. the units, groups and scanned `allow` of the catalogue rows the move changes, in both catalogue forms, and the rename of a row with every `allow`, `intended` and `until` that names it;
7. the entries of registries keyed by path (destructive sites, censuses, recorded fixtures, inventory rows), which follow the moved file with equal populations and may be re-sorted where the registry is ordered by path; a file that enters a unit with an inventory of its files gains its row there, and a file that leaves one loses it;
8. regenerated files that list paths;
9. the equivalence report of R3;
10. the change's own folder under `openspec/changes/`, its archive and the files under `openspec/specs/` the archive updates;
11. under the shim procedure only: the shim (R2).

Rewriting an importer to a door is not on the list: D6 governs it, so it is a pull request of its own. A behaviour-preserving cut lands in a pull request before the relocation, never inside it, so that the move is compared against a base that already holds the cut. Every step of R3 leaves every declaration valid. No rule limits the number of files a relocation pull request moves or changes; its acceptance is the equivalence of R3. The door of a module, an entry file and a file whose behaviour depends on its own location move by direct relocation like any other file, the last with the resources it reads. _Review._

**R2.** A relocated file leaves a shim at its old path. A shim has exactly this form: a first line `// relocation-shim: remove when <condition>` with a nonempty condition; then `export * from "<target>";`; then, only when the relocated file has a default export, `export { default } from "<target>";` with the same target; and nothing else. The target resolves to an existing source file under `src/` that is neither a shim nor the shim itself. A shim appears only at a path that held a source file that was not a shim before the change. The edge from a shim to its target is exempt from D1, M2, Y1 and Y2 for as long as the shim exists. In review: the stated condition of removal is true to the plan. A shim is created only under the shim procedure of R3. _Static._

A shim; the names are illustrations, and a relocated file with a default export adds the third line `export { default } from "./sessions/read.ts";`:

```ts
// relocation-shim: remove when the importers of core/brain/sessions are rewritten
export * from "./sessions/read.ts";
```

**R3.** Direct relocation is the procedure: a relocation maps old paths to final paths in one validated plan and holds all five of these: every importer of an old path, static and dynamic, tests, hooks, scripts and plugins included, is rewritten to the final path in the same pull request; no file remains at an old path; no shim is created; the import graph of the later tree equals the graph of the earlier tree with the mapping applied to both ends of every edge, in kind and form; and every move plan of an open change is reconciled with the mapping. A file moves once: a plan names its final place, and a later plan does not move it again. The pull request carries an equivalence report, produced by a program, that explains every changed file by the plan. A file that files outside a declared module import is not claimed into that module by direct relocation: it is claimed before the module is declared, or after those imports are gone.

The shim procedure, the exception: the three steps (the relocation with the shim, the rewrite of importers, the removal of the shim) remain for exactly three cases: the rewrite and removal of a shim that exists in the tree on the date of this revision; a shim created by a change that was open on that date and names it in its design, which covers the foundation changes whichever side of this revision they merge on; and a relocation whose pull request states, as an exception to R3 with the condition under which it ends, why an importer must keep the old path, which is the case for a claim into an already declared module of a file that outside importers still import. Under it the rules of the earlier revision hold unchanged: an importer outside a declared destination keeps its edge to the shim until a later pull request moves it to the door under D6; steps one and two may share a pull request; step three never shares one with step one. _Review._

**R4.** No import edge targets a shim apart from the edges recorded in the baseline when the shim was created. A shim never targets another shim and is never relocated: a second relocation of the same file updates the first shim to target the final place. _Static._

**R5.** A relocation also updates every reference to the old path that is not an import edge: the literal specifiers of the alternate loading forms of L1; packaged resources and the files that list them; a census that locates files by a directory or a path prefix, whose population is equal after the mapping; paths a test or a script assembles from segments; patches and mapping pages under `verification/`; paths in workflow files under `.github/`; paths passed to test mocks, path fragments a census matches, messages that name the path, `package.json` (`files`, `bin`, scripts), entry points under `bin/`, `scripts/`, `hooks/` and `plugins/`, build entry points, the feature catalogue under `docs/catalog/` (then `bun run catalog:build`), and documentation that names the path. _Review._

A shim stands for the one file it replaces and for nothing else.

The files of a row are claimed into its root by direct relocation before the row is declared. A module whose root already holds every file of its row that the rules of a relocation do not hold is declared in place; a held file is claimed later under its stated condition.

## Levels

A declared module can still have files elsewhere, temporary exceptions and imports past its door. Two levels say how far it has come, and a program decides them.

**G1.** A module is declared when its valid `module.json` exists. A change that declares a module names declared as its level. A declaration with a defect of form (M1) gives its module neither level: its level is `invalid`. _Static._

**G2.** A declared module is graduated exactly when all five of these hold:

1. every file of its row lies under its root;
2. its `exceptions` is empty;
3. the baseline holds no entry whose file or importing file lies in the module, and no entry for an import edge into a file of the module other than its door whose importing file is a shipped file;
4. no shim targets a file of the module, and no shim lies under its root;
5. its contract page exists, and its `## Exceptions` section is absent or empty.

Otherwise it is declared. _Static._

Condition 3 counts only importers the package ships, because only they keep a reach into inner files alive for users: tests keep their recorded edges (D5), and the development scripts under `scripts/` are not shipped. Hooks, plugins and the launchers count. Condition 4 covers a shim inside the root as well, since such a shim forwards to another module. The entries a unit carries into its declaration stay tolerated and only shrink; they keep the module declared until they are gone. Graduation is reached by later changes, such as sweeps, lower declarations and shim removals; no change has to reach it. The boundaries report states the level of every placed declaration and counts the graduated modules and the invalid declarations; its count of declared modules counts every placed declaration.

## Changing these conventions

The conventions change by a pull request to this document. A rule that is removed retires its id, and the id is never given to another rule. The revision after the first modules were declared took place on 2026-12-14; every later change to this document states its reason. On 2026-12-14 the relocation rules changed because the claims of the remaining planned modules are made in one relocation, and a shim per file would have added a recorded edge per importer and a removal pass per module.
