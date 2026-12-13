# Module conventions

## Status and reach

This page holds the conventions of the source tree of Open Second Brain, written in the "Convention over Configuration" style. The location and the name of a file say what it is and who may import it; a declaration holds only what a path cannot say.

It is not a description of today's code. Most of the tree does not follow these rules yet and is brought in line gradually, one module at a time.

| Code | Rules that bind it |
| --- | --- |
| A declared module (a unit root with a `module.json`) | every rule |
| All code, declared or not, for what a change adds | B1; L1 (no new `require()` or other alternate loading form); L4 (no new file in a flat root); L5; D2 (no new `export *`); Y2 (the top-directory directions); R1 to R5 for every relocation; C2 and C3 for code under `src/core` that is not host code as Y1 defines it |
| Existing breaches | tolerated exactly as far as the baseline records them (B1) |

For code that is not yet in a declared module, whether it is host code is decided in review; once that is known, the named uses of C2 and C3 are checked like any Static rule. A declared module states its layer, so nothing is left to decide.

Every numbered rule carries an id and one of two kinds. A Static rule can be decided by a program from the tree and the baseline, and, where the rule speaks of what a change adds or removes, from the tree before and after that change; until such a program exists it is applied by hand. A Review rule is enforced by review and by tests. Guidance that is neither is unnumbered prose.

Exceptions. A Static rule has exactly two forms of exception, both recorded in the tree: an entry of the baseline (B1) and an entry of `exceptions` in a `module.json` (M1, M2). There is no other. An exception to a Review rule is stated, with the rule id and the condition under which it ends, in the pull request that introduces it.

Authority. The [module catalogue](module-catalogue.md), a separate document, defines the planned modules with their layers, tiers and dependencies. For a declared module its valid `module.json` is what is enforced, and the catalogue entry of a declared module agrees with its declaration.

## Vocabulary

- Unit: what L3 maps a file to by its path.
- Flat root: the files directly in `src/core`, and the files directly in `src/core/brain`.
- Module: a unit that is not a flat root and whose root holds a `module.json`. Declared and module mean the same.
- Door: the `index.ts` in the root of a module.

Import edge: a pair of an importing file and a resolved target, created by one of five forms: `import ... from "x"`; the side-effect form `import "x"`; a re-export `export ... from "x"`, `export *` included; a dynamic `import("x")`; and `import("x").T` in type position. The target is a source file under `src/` or, for anything else, an external target: a relative specifier that resolves outside `src/` becomes its resolved path relative to the repository root, written with a leading `./`, and any other specifier is kept as written. Every rule that says "imports" means import edges of every kind unless it names a kind.

| Kind | Forms |
| --- | --- |
| Type-only | a whole statement `import type ... from` or `export type ... from`, and `import("x").T` in type position |
| Value | every other static form, including the side-effect form, a re-export, and a statement that marks single names with an inline `type` modifier |
| Dynamic | `import("x")` as an expression; resolved when its argument is a string literal, unresolved otherwise |
| Run-time | value and dynamic edges together |

- Portable module: a module of the kernel, storage or domain layer.
- Host module: a module of the host layer.
- Entry unit: a top directory of `src/` other than `src/core`.
- Context: the explicit values that tell a module which vault, store and identity it works on.
- Handle: an object created from a context that holds state and has a `close()`.
- Shim: the re-export file a relocation leaves at the old path, in the exact form of R2.
- Baseline: the recorded list of tolerated breaches (B1).
- Tier: the level of verification a module owes.

## The baseline

The tree does not follow the rules yet, and a program that looks at one tree cannot tell an old breach from a new one. One recorded list makes the difference decidable and lets it only shrink.

**B1.** The baseline is a list kept in the repository. Each entry names a rule id and a file, and for a rule about imports the import edge: the importing file and the resolved target; for any other rule, the number of breaches the file holds. A breach of a Static rule is tolerated only while its entry exists; a breach without an entry is new and is forbidden. For a rule about imports the breach an entry tolerates is the edge it names; for any other rule it tolerates the breaches of its file up to the number it records, and a breach beyond that number is new. Until the baseline is first made, every breach already in the tree counts as recorded in it, and only a breach that a change adds is new. Entries are recorded at exactly three moments, and only for what already exists in the tree at that moment: when the baseline is first made (every breach of the rules that bind all code); when a module is declared (the import edges from code outside declared modules, tests included, to its files other than the door); when a shim is created (the import edges that point at its path). An entry is removed when its breach is gone, and is never added otherwise; the number an entry records shrinks with the breaches it counts. A relocation adds no entries other than those recorded when its shim is created. An entry for an import edge follows its importing file when that file moves, and follows its target to the new path only when the import is rewritten there; until then it stays at the path the import still targets, and an import rewritten from a shim to that shim's target is the same edge. Any other entry follows its file, apart from an L4 entry, which stays at the old path while a shim lies there (L4). _Static._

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

**D5.** Tests that prove what a module promises import its door. Test edges to inner files that are recorded in the baseline keep working and are not rewritten merely to conform. _Review._

There is one door and no second entry for types. Types other modules need are re-exported from `index.ts` with `export type` and imported with a whole statement `import type`, which loads no runtime code. What the door exports is the contract of the module: it exports the least its consumers need, and removing or changing an export is a contract change and is stated as one.

A sample door; the names are illustrations:

```ts
export { openSessions } from "./open.ts";
export { listSessions, readSession } from "./read.ts";
export type { SessionContext } from "./context.ts";
export type { SessionHandle } from "./open.ts";
export type { SessionSummary } from "./summary.ts";
```

## The declaration

The declaration records only what a path cannot say: the layer, the tier and the other modules this one depends on.

**M1.** A module is declared by the `module.json` in its root. The path, the name and the door are never written in it: they follow from where the file lies. Its fields are the ones below and no others; an unknown field is an error, and so is a `module.json` that breaks any rule that binds a module. Lists are sorted in ASCII order and hold each entry once; `exceptions` is sorted and unique by `imports`. `tier` is always written; tier 1 is the usual choice, not a default value. _Static._

| Field | Required | Value |
| --- | --- | --- |
| `layer` | yes | `"kernel"`, `"storage"`, `"domain"`, `"composition"` or `"host"` |
| `tier` | yes | `0`, `1` or `2` |
| `allow` | yes | names of other modules; may be empty |
| `forbidExternal` | no | external targets that must not be reachable from this module (M3) |
| `exceptions` | no | objects `{ "imports": "<file>", "until": "<condition>" }`: `imports` is the exact path of one source file relative to `src/`, with forward slashes and its extension; `until` is a nonempty condition of removal |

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
    { "imports": "core/brain/paths.ts", "until": "paths are claimed by a kernel module" }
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

**S1.** No module-level value of a portable module depends on a vault, a store or an identity: no cache, no database handle, no collection that is filled after load, no `let` that remembers the last root, and no registry of handles keyed by path. Immutable constants and pure lookup tables are allowed at module level. _Review._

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

| Layer | May import |
| --- | --- |
| kernel | kernel |
| storage | kernel, storage |
| domain | kernel, storage, domain |
| host | kernel, storage, domain, host |
| composition | kernel, storage, domain, host |

Two consequences follow. Kernel, storage and domain modules are portable and never import a host or a composition module. A composition module never imports another composition module; code two of them share lives in a lower layer.

**Y2.** For every import edge with at least one end outside a declared module, `exceptions` entries included, the directions hold by top directory: no file under `src/core` imports a file of an entry unit, and no file of an entry unit imports a file of another entry unit. Edges recorded in the baseline are the only exceptions. _Static._

**Y3.** The graph of `allow` entries has no cycle, inside a layer as well as across layers. Two modules that need each other's types move the shared types into a lower module. _Static._

Composition wires portable and host modules together: it calls doors, parses input and formats output, and feature logic belongs below it.

Which module is planned for which layer is in the [module catalogue](module-catalogue.md), a separate document (see "Authority" under "Status and reach").

## Tiers

Every module, whatever its tier, has a door and a declaration; the tiers list what it owes beyond them.

**T1.** Tier 0, utilities and thin shells: ordinary tests. _Review._

**T2.** Tier 1, the usual choice: a contract page and one test per promise, with property tests on generated input only where a real law holds (round trip, idempotence, determinism, independence of input order). The contract page lives at `docs/modules/<module name>.md` (for example, for `core/sessions`: `docs/modules/core/sessions.md`), is at most 80 lines, and holds the state the module owns and three to seven numbered promises. It does not repeat the dependencies; for a declared module `module.json` is their record. _Review._

**T3.** Tier 2, the few modules that hold a stateful, concurrent or irreversible protocol: tier 1, plus protocol and fault verification that is defined when the first tier 2 module is declared. _Review._

**T4.** A portable module of tier 1 or 2 that holds state carries one two-vault test: mixed operations against two temporary vaults in one process, no effect of one on the other, every handle closed at the end. _Review._

## Relocation

A relocation that also changes behaviour cannot be checked by comparison, and a relocation that breaks importers cannot be merged while other branches are open.

**R1.** A relocation and a behaviour change never share a pull request. A relocation pull request holds only these mechanical changes: the file at its new path, with its own relative specifiers and module-relative resource lookups adjusted so that they resolve as before; the shim (R2); the references of R5; the changes to `module.json` files and the re-keying of the baseline that keep every declaration valid; and regenerated files that list paths. Every step of R3 leaves every declaration valid. The procedure of R2 and R3 is for files whose observable behaviour is fully preserved by forwarding their exports. It is not used for the door of a module or for a file that is run or loaded as an entry point (a `bin` target, a build or framework entry, a file that tests `import.meta.main`): such a file is moved in one change that updates every reference at once, without a shim. _Review._

**R2.** A relocated file leaves a shim at its old path. A shim has exactly this form: a first line `// relocation-shim: remove when <condition>` with a nonempty condition; then `export * from "<target>";`; then, only when the relocated file has a default export, `export { default } from "<target>";` with the same target; and nothing else. The target resolves to an existing source file under `src/` that is neither a shim nor the shim itself. A shim appears only at a path that held a source file that was not a shim before the change. The edge from a shim to its target is exempt from D1, M2, Y1 and Y2 for as long as the shim exists. In review: the stated condition of removal is true to the plan. _Static._

A shim; the names are illustrations, and a relocated file with a default export adds the third line `export { default } from "./sessions/read.ts";`:

```ts
// relocation-shim: remove when the importers of core/brain/sessions are rewritten
export * from "./sessions/read.ts";
```

**R3.** Life of a shim, three separate steps. First the relocation with the shim: import edges to the old path are not touched, and the references of R5 are updated. Then the rewrite of every importer, static and dynamic, to the new path or, where the new place is a module and the importer is outside it, to its door. Then the removal of the shim, once no source file, test or open pull request imports the old path. _Review._

**R4.** No import edge targets a shim apart from the edges recorded in the baseline when the shim was created. A shim never targets another shim and is never relocated: a second relocation of the same file updates the first shim to target the final place. _Static._

**R5.** The first step also updates every reference to the old path that is not an import edge: paths passed to test mocks, `package.json` (`files`, `bin`, scripts), entry points under `bin/`, `scripts/`, `hooks/` and `plugins/`, build entry points, the feature catalogue under `docs/catalog/` (then `bun run catalog:build`), and documentation that names the path. _Review._

A shim stands for the one file it replaces and for nothing else.

## Changing these conventions

The conventions change by a pull request to this document. A rule that is removed retires its id, and the id is never given to another rule. The document is revised once after the first modules are declared, and after that only for a stated reason.
