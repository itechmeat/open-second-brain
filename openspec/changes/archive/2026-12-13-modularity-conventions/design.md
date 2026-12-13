# Design

## Context

Facts about the tree this change is written against. They explain the rules; they are not repeated in the document, because counts go stale.

1. One npm package. `package.json` `files` ships `src/` as is, so every file placed under `src/` is published. `docs/` is not in `files`.
2. `src/` has four top directories: `cli`, `mcp`, `openclaw`, `core`. `src/core` holds 43 files directly in its root beside its directories; `src/core/brain` holds several hundred files directly in its root beside its 48 directories. These two roots are called the flat roots.
3. Imports are relative and carry the `.ts` extension (`allowImportingTsExtensions`). There are no path aliases. `verbatimModuleSyntax` is on, so a type-only import is always written `import type` or `export type` and is erased completely at compile time. A few hundred dynamic `import()` calls exist.
4. Twelve `index.ts` files exist under `src/`; none is a door in the sense of this change, and three files use `export * from`. About twenty files use `require()` or a related loading form, and about twenty read `import.meta` paths or test `import.meta.main`. No file lies directly in `src/`, and no test file lies under it. One file under `src/` has a default export; a plugin entry that a framework loads by its default export is the typical case.
5. Measured by value imports between directories, almost every directory of `src/core` and `src/core/brain` sits in one import cycle. `src/cli` and `src/mcp` import several hundred distinct files of `src/core` each, `src/core` imports `src/cli` in a few places and `src/cli` imports `src/mcp`. Reads of `process.env`, `process.cwd()`, the home directory and calls of `process.exit()` are spread through `src/core`.
6. Code that exists only on the user's own machine (installers, lifecycle hooks, import of transcripts from local disk, starting the user's agent, local HTML pages) lives under `src/core` today, beside portable code. There is no separate top directory for it, and this change adds none.
7. Tests live under `tests/`, apart from the source. The Windows and Linux CI jobs shard tests by timing files keyed by test path.
8. `docs/architecture.md` has a section "Layers" that describes the runtime path from an agent client to the core. The layers of this change are a different thing: a division of the source tree.
9. `docs/README.md` is the documentation index; its last section, "Contribute", lists `CLAUDE.md`, `docs/releasing.md` and `SECURITY.md`. `CLAUDE.md` is the contributor guide, one section per topic, each naming the command or document that binds.
10. `tests/docs/table-columns.test.ts` checks that every table row in every Markdown file directly under `docs/` has the cell count of its header. A pipe inside a cell must be written `\|`.
11. `docs/catalog/` maps features to code paths and is checked in CI (`bun run catalog:check`). A relocated file changes a path the catalogue may name.
12. `CHANGELOG.md` has a `## [Unreleased]` heading above the newest release, and earlier changes have placed entries under it before a release. This change adds no entry (Decision 7).

## Goals / Non-Goals

**Goals:**

1. One tracked document a contributor can follow without any other source.
2. Every numbered rule is citable by a stable id and is marked as one of two kinds: checked statically (a program can decide it from the tree and a recorded baseline) or enforced by review and tests. A rule that mixes both keeps the decidable part as the rule and states the rest as a sentence for review.
3. The minimum: thirty-one numbered rules. Guidance that cannot be decided either way is unnumbered prose.

**Non-Goals:**

1. The module catalogue: which modules exist, their layers, allowed dependencies and tiers.
2. The program that checks the rules, the file format of its baseline and its CI step.
3. The relocation tool.
4. Any change to code, tests, scripts, workflows or manifests.
5. A new top directory under `src/`.

## Decisions

Decisions are numbered "Decision 1" to "Decision 7". Ids such as `L4` or `D2` always mean rules of the document.

### Decision 1. Path, name and links

1. The document is `docs/module-conventions.md`, titled `# Module conventions`. It sits flat in `docs/` like the other contributor pages, is covered by the table test, and is not shipped in the npm package.
2. `docs/README.md`, section "Contribute", gains one line after the `CLAUDE.md` line: `- [Module conventions](module-conventions.md): how the source tree is divided into modules, what a module exposes and declares, and how a file is relocated`.
3. `docs/architecture.md`, at the end of its "Layers" section (before "Core responsibilities"), gains one short paragraph: the layers above are the runtime path from a client to the core; how the source tree itself is divided into modules, and the source layers with their import directions, are in [`module-conventions.md`](module-conventions.md). No other edit to that page.
4. `CLAUDE.md` gains a section `## Module conventions`, placed after "Feature catalog". It names the document as a Markdown link, `[docs/module-conventions.md](docs/module-conventions.md)`; says that it binds every declared module in full; lists the rules that bind what any change adds (Decision 3 item 3, by rule id and in one phrase each), with the scope of C2 and C3 as Decision 3 items 3 and 4 give it (code under `src/core` that is not host code, which is decided in review for code outside declared modules); says that existing breaches are tolerated and not rewritten merely to conform; and says that Static rules are applied by hand until a program checks them. At most 15 lines.

### Decision 2. Shape of the document

1. Sections, in this order: Status and reach; Vocabulary; The baseline (`B`); Layout (`L`); The door (`D`); The declaration (`M`); Context (`C`); State (`S`); Layers (`Y`); Tiers (`T`); Relocation (`R`); Changing these conventions.
2. Every numbered rule is one numbered line or short paragraph that starts with its id in bold, for example `**L4.**`, and ends with its kind in italics: `_Static._` or `_Review._`. The ids and kinds are exactly the ones of Decision 5. Where Decision 5 gives a rule a part that starts "In review:", the document keeps that part with those opening words, so that the statically decidable part of the rule and its review part stay apart. Guidance and reasons are not numbered.
3. Each rule section opens with one or two sentences of reason. No history, no measurements of today's tree, no description of how work is organised.
4. At most 400 lines. Code samples are short and in TypeScript or JSON. Tables keep the column count of their header and escape any pipe in a cell.
5. Wording, for all four edited files: English only, no exclamation marks, the product written "Open Second Brain" in full, no commit hashes, plain present tense ("A door holds only re-export declarations").

### Decision 3. Status and reach (required content)

1. What the document is: the conventions of the source tree, in the "Convention over Configuration" style. State the principle in two sentences: the location and the name of a file say what it is and who may import it; a declaration holds only what a path cannot say.
2. What it is not: a description of today's code. Most of the tree does not follow these rules yet and is brought in line gradually, one module at a time.
3. Reach, as a table with the columns "Code", "Rules that bind it":
   - A declared module (a unit root with a `module.json`): every rule.
   - All code, declared or not, for what a change adds: B1; L1 (no new `require()` or other alternate loading form); L4 (no new file in a flat root); L5; D2 (no new `export *`); Y2 (the top-directory directions); R1 to R5 for every relocation; and C2 and C3 for code under `src/core` that is not host code as Y1 defines it.
   - Existing breaches: tolerated exactly as far as the baseline records them (B1).
4. For code that is not yet in a declared module, whether it is host code is decided in review; once that is known, the named uses of C2 and C3 are checked like any Static rule. A declared module states its layer, so nothing is left to decide.
5. The two kinds of rule. A `Static` rule can be decided by a program from the tree and the baseline, and, where the rule speaks of what a change adds or removes, from the tree before and after that change; until such a program exists it is applied by hand. A `Review` rule is enforced by review and by tests.
6. Exceptions. A Static rule has exactly two forms of exception, both recorded in the tree: an entry of the baseline (B1) and an entry of `exceptions` in a `module.json` (M1, M2). There is no other. An exception to a Review rule is stated, with the rule id and the condition under which it ends, in the pull request that introduces it.
7. Authority. The module catalogue, a separate document, defines the planned modules with their layers, tiers and dependencies. For a declared module its valid `module.json` is what is enforced, and the catalogue entry of a declared module agrees with its declaration.

### Decision 4. Vocabulary (required content)

Define, one line each, except item 5:

1. Unit: what L3 maps a file to.
2. Flat root: the files directly in `src/core`, and the files directly in `src/core/brain`.
3. Module: a unit that is not a flat root and whose root holds a `module.json`. Declared and module mean the same.
4. Door: the `index.ts` in the root of a module.
5. Import edge: a pair of an importing file and a resolved target, created by one of five forms: `import ... from "x"`; the side-effect form `import "x"`; a re-export `export ... from "x"`, `export *` included; a dynamic `import("x")`; and `import("x").T` in type position. The target is a source file under `src/` or, for anything else, the specifier itself (an external target). Every rule that says "imports" means import edges of every kind unless it names a kind. Kinds, as a table with the columns "Kind", "Forms":
   - Type-only: a whole statement `import type ... from` or `export type ... from`, and `import("x").T` in type position.
   - Value: every other static form, including the side-effect form, a re-export, and a statement that marks single names with an inline `type` modifier.
   - Dynamic: `import("x")` as an expression. It is resolved when its argument is a string literal and unresolved otherwise.
   - Run-time: value and dynamic edges together.
6. Portable module: a module of the kernel, storage or domain layer. Host module: a module of the host layer. Entry unit: a top directory of `src/` other than `src/core`.
7. Context: the explicit values that tell a module which vault, store and identity it works on.
8. Handle: an object created from a context that holds state and has a `close()`.
9. Shim: the re-export file a relocation leaves at the old path, in the exact form of R2.
10. Baseline: the recorded list of tolerated breaches (B1).
11. Tier: the level of verification a module owes.

### Decision 5. Rules (required content, ids and kinds fixed)

Thirty-one rules. The kind of each is given in brackets and goes into the document as the closing italic word.

**The baseline**

Reason to state: the tree does not follow the rules yet, and a program looking at one tree cannot tell an old breach from a new one. One recorded list makes the difference decidable and lets it only shrink.

- **B1.** [Static] The baseline is a list kept in the repository. Each entry names a rule id and a file, and for a rule about imports the import edge: the importing file and the resolved target. A breach of a Static rule is tolerated only while its entry exists; a breach without an entry is new and is forbidden. Entries are recorded at exactly three moments, and only for what already exists in the tree at that moment: when the baseline is first made (every breach of the rules that bind all code); when a module is declared (the import edges from code outside declared modules, tests included, to its files other than the door); when a shim is created (the import edges that point at its path). An entry is removed when its breach is gone, and is never added otherwise. A relocation re-keys entries and adds none: an entry follows its importing file or its target to the new path, and an import rewritten from a shim to that shim's target is the same edge.

Other rules refer to B1 with the words "recorded in the baseline".

**Layout**

- **L1.** [Static] The product is one package. No workspaces, no separate packages, no TypeScript project references, no path aliases. Import edges between source files use relative specifiers with the `.ts` extension. A dependency that is needed only for types is written as a whole statement `import type` or `export type`. Code is loaded only through the forms of an import edge: `require()`, `module.require`, `createRequire` and `import.meta.require` are not used under `src/`, apart from uses recorded in the baseline.
- **L2.** [Static] A module is a unit that is not a flat root and whose root holds a `module.json`. Its name is the path of that root relative to `src/`, with forward slashes (for example `core/sessions`). Every file under the root belongs to the module and its subdirectories are private to it. A `module.json` anywhere else is an error, so modules do not nest and a unit is never subdivided into modules.
- **L3.** [Static] The unit of a file follows from its path alone. Each top directory of `src/` other than `src/core` is one unit, an entry unit: today `src/cli`, `src/mcp` and `src/openclaw`. Each directory directly under `src/core` other than `src/core/brain`, and each directory directly under `src/core/brain`, is a unit. The files directly in `src/core` and directly in `src/core/brain` are the two flat roots. A flat root is not a module and never becomes one: its files are claimed by modules over time. No file lies directly in `src/`.
- **L4.** [Static] No file lies directly in a flat root apart from the files recorded in the baseline. A new directory is created directly under `src/core/` or `src/core/brain/`, or directly under `src/` for a new entry point. In review: new code goes into the unit that owns its subject, and a part of a unit that should become a module of its own is relocated to a new unit directory (R1 to R5).
- **L5.** [Static] `src/` is published as it is. A `module.json` lies only in the root of a unit that is not a flat root, and no test file (`*.test.ts`) lies under `src/`. Tests stay under `tests/`, and relocating a source file does not relocate its tests. In review: everything under `src/` is needed at run time; contract pages and verification material live outside it.

Unnumbered guidance, after the rules: when a directory deserves to be a module. It usually meets several of: it owns durable state, a protocol or an invariant; fewer than half of its files are needed outside it; it can be tested through its door without starting sibling modules; it has a distinct consumer or isolates a volatile outside integration; it has mass. A small utility directory of the kernel can be a module without meeting them. The module catalogue may plan one module from one or more existing units; the module exists once its files lie under one unit root with a `module.json`.

**The door**

- **D1.** [Static] The door of a module is the `index.ts` in its root, and a `module.json` without one is an error. No import edge from a file outside the module targets any other file of the module. The exceptions are exactly two: the edge from a shim to its target (R2), and an edge recorded in the baseline. An import of a shim is an edge to the shim's own path and keeps the status it had before the relocation. When a unit is declared, none of its own edges to inner files of declared modules remains: each is first replaced by an import of a door.
- **D2.** [Static] A door exports by explicit name: `export { name } from "./file.ts"` and `export type { Name } from "./file.ts"`. `export *` and `export * as` are not used anywhere under `src/`, apart from shims (R2) and uses recorded in the baseline.
- **D3.** [Static] A door holds only re-export declarations of the two forms of D2, and each of them targets a file of the same module that is not a shim; a door forwards nothing from another module or from an external package. It has no local declaration, no logic, no top-level statement with an effect and no default export. An entry point that a framework loads by its default export lives in a dedicated entry file of its module, not in the door.
- **D4.** [Static] Files inside a module import each other directly by relative path. No file of a module imports its own door.
- **D5.** [Review] Tests that prove what a module promises import its door. Test edges to inner files that are recorded in the baseline keep working and are not rewritten merely to conform.

Unnumbered guidance: there is one door and no second entry for types. Types other modules need are re-exported from `index.ts` with `export type` and imported with a whole statement `import type`, which loads no runtime code. What the door exports is the contract of the module: it exports the least its consumers need, and removing or changing an export is a contract change and is stated as one.

Include one sample door of five to eight lines.

**The declaration**

- **M1.** [Static] A module is declared by the `module.json` in its root. The path, the name and the door are never written in it: they follow from where the file lies. Its fields are the ones below and no others; an unknown field is an error, and so is a `module.json` that breaks any rule that binds a module. Lists are sorted in ASCII order and hold each entry once; `exceptions` is sorted and unique by `imports`. `tier` is always written; tier 1 is the usual choice, not a default value.

| Field | Required | Value |
| --- | --- | --- |
| `layer` | yes | `"kernel"`, `"storage"`, `"domain"`, `"composition"` or `"host"` |
| `tier` | yes | `0`, `1` or `2` |
| `allow` | yes | names of other modules; may be empty |
| `forbidExternal` | no | external targets that must not be reachable from this module (M3) |
| `exceptions` | no | objects `{ "imports": "<file>", "until": "<condition>" }`: `imports` is the exact path of one source file relative to `src/`, with forward slashes and its extension; `until` is a nonempty condition of removal |

- **M2.** [Static] `allow` is exactly the set of other modules that files of this module import, by any kind of edge: a module that is imported and not listed is an error, and so is a listed module that is not imported. Edges inside the module and edges to external targets are not part of it. Every dynamic `import()` in a module is resolved. Every entry of `allow` is permitted by the layers (Y1). An import of a source file that lies in no declared module is allowed only when `exceptions` lists that exact file; the rule id and the importing module are implied, an entry covers that one file only, and it waives the declaration of the dependency and nothing else, so Y2 still holds. An entry that no file of the module imports, that names a file of a declared module, or that names no existing file is an error. Declaration is bottom-up except for these listed temporary dependencies. Before a unit is declared, every `exceptions` entry of another module that names one of its files is resolved in the same change: the import is removed, or replaced by an import of the new door with the new module added to `allow`. If that would close a cycle (Y3), the cycle is broken first, and until then the unit stays undeclared: a group of units that import each other can remain partly undeclared for as long as its dependencies are not separated.
- **M3.** [Static] No entry of `forbidExternal` is reachable from the module. Reachability starts from every source file of the module and follows resolved run-time edges through any source file under `src/`: files of other modules whether listed in `allow` or not, files in no module, re-exports and shims. It stops at external targets, which are matched and not looked into. Type-only edges are not followed. An unresolved dynamic edge in any reachable file is an error for a module that declares `forbidExternal`. Matching is by whole path component, so `foo` matches `foo` and `foo/sub` and never `foobar`: a Node built-in entry `node:<name>` matches `node:<name>` and the bare `<name>`, with their subpaths; a package entry `<name>` or `@<scope>/<name>` matches that package and its subpaths; an entry that starts with `./` is a path relative to the repository root outside `src/` and matches that file, or everything under that directory.

Include this example, which has both optional fields:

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

State after it that the names in the example are illustrations, not assignments.

**Context**

Reason to state: a portable module that is told which vault, store and identity it works on, and never finds them out for itself, can serve several stores in one process, can be tested with two vaults side by side, and has no hidden inputs.

- **C1.** [Review] A door function of a portable module that touches a vault, a store or an identity receives them explicitly: as a context parameter, or through a handle that was created from a context.
- **C2.** [Static] A portable module contains none of these uses: a member access, by name or by string literal, of `process.env`, `process.argv`, `process.cwd`, `process.chdir`, `process.exit` or `Bun.env`; any use of the globals `process` or `Bun` other than as the object of a direct member access, which rules out aliases, destructuring and `globalThis.process`; an import of `node:process` or `process`; an import of `env` from `bun`; an import of `homedir` from `node:os` or `os`, or a member access `.homedir` on an import of them. In review: a portable module reports failure by a returned value or a thrown error; only composition decides which vault is the active one and builds the contexts, and "the active vault" is never mutable state below composition. Composition and host modules may read process state.
- **C3.** [Static] A portable module contains none of these uses: a run-time import edge to `node:child_process` or `child_process`; a member access of `Bun.spawn`, `Bun.spawnSync` or `Bun.$`; an import of `spawn`, `spawnSync` or `$` from `bun`. In review: starting processes belongs to host modules and to composition.

Directly under C3, one sentence: direct use of `node:fs` is not restricted by this version of the conventions.

Unnumbered guidance: a context is narrow and belongs to its module, a type with read-only fields holding the roots, the identity and the options that module needs. There is no single all-purpose context type. Because TypeScript types are structural, a wider context can be passed where a narrower one is expected; no copying is needed. A clock is part of a context only where time is part of what the module promises.

Include one sample of six to twelve lines: a context type and a door function that takes it.

**State**

State the scope first: S1 and S2 bind portable modules. Composition owns the handles and registries that live as long as the process.

- **S1.** [Review] No module-level value of a portable module depends on a vault, a store or an identity: no cache, no database handle, no collection that is filled after load, no `let` that remembers the last root, and no registry of handles keyed by path. Immutable constants and pure lookup tables are allowed at module level.
- **S2.** [Review] State belongs to a handle. A portable module that needs a cache, a database handle, a lock or a timer exposes a function that creates a handle from a context. The handle has an explicit `close()` that releases everything the handle holds; whoever creates a handle closes it. A repeated `close()` does nothing; any other call on a closed handle fails loudly. Handles for different vaults, or for stores that are independent of each other, do not affect each other; handles on the same store see each other's writes as the store intends. Recommended names: `open<Name>(context)` and `close()`.

Include one sample of eight to fourteen lines: a handle with `close()`.

**Layers**

Open with one sentence that tells these source layers from the runtime layers of `docs/architecture.md`, with a link.

- **Y1.** [Static] Every module states exactly one layer, and each entry of its `allow` names a module of a layer the table permits. In review: the layer fits what the module does. Kernel: file system, text, time, paths, identity, integrity, and platform helpers that obey C2 and C3. Storage: the store engine (append, partitions, sync layout). Domain: the features (boards, topics, search, the daily pass, rule lifecycle, sessions, secrets and the rest). Host: what exists only on the user's own machine (installers, lifecycle hooks, import of transcripts from local disk, starting the user's agent, local HTML pages), together with the shared helpers that start processes. Composition: the command line, the MCP servers and any other entry point.

| Layer | May import |
| --- | --- |
| kernel | kernel |
| storage | kernel, storage |
| domain | kernel, storage, domain |
| host | kernel, storage, domain, host |
| composition | kernel, storage, domain, host |

  State the two consequences in prose under the table: kernel, storage and domain modules are portable and never import a host or a composition module; a composition module never imports another composition module, and code two of them share lives in a lower layer.

- **Y2.** [Static] For every import edge with at least one end outside a declared module, `exceptions` entries included, the directions hold by top directory: no file under `src/core` imports a file of an entry unit, and no file of an entry unit imports a file of another entry unit. Edges recorded in the baseline are the only exceptions.
- **Y3.** [Static] The graph of `allow` entries has no cycle, inside a layer as well as across layers. Two modules that need each other's types move the shared types into a lower module.

Unnumbered guidance: composition wires portable and host modules together; it calls doors, parses input and formats output, and feature logic belongs below it.

Close the section with one sentence: which module is planned for which layer is in the module catalogue, a separate document (see "Authority" in the first section).

**Tiers**

One short section, at most 20 lines. Open with: every module, whatever its tier, has a door and a declaration; the tiers list what it owes beyond them.

- **T1.** [Review] Tier 0, utilities and thin shells: ordinary tests.
- **T2.** [Review] Tier 1, the usual choice: a contract page and one test per promise, with property tests on generated input only where a real law holds (round trip, idempotence, determinism, independence of input order). The contract page lives at `docs/modules/<module name>.md` (for `core/sessions`: `docs/modules/core/sessions.md`), is at most 80 lines, and holds the state the module owns and three to seven numbered promises. It does not repeat the dependencies; for a declared module `module.json` is their record.
- **T3.** [Review] Tier 2, the few modules that hold a stateful, concurrent or irreversible protocol: tier 1, plus protocol and fault verification that is defined when the first tier 2 module is declared.
- **T4.** [Review] A portable module of tier 1 or 2 that holds state carries one two-vault test: mixed operations against two temporary vaults in one process, no effect of one on the other, every handle closed at the end.

**Relocation**

Reason to state: a relocation that also changes behaviour cannot be checked by comparison, and a relocation that breaks importers cannot be merged while other branches are open.

- **R1.** [Review] A relocation and a behaviour change never share a pull request. A relocation pull request holds only these mechanical changes: the file at its new path, with its own relative specifiers and module-relative resource lookups adjusted so that they resolve as before; the shim (R2); the references of R5; the changes to `module.json` files and the re-keying of the baseline that keep every declaration valid; and regenerated files that list paths. Every step of R3 leaves every declaration valid. The procedure of R2 and R3 is for files whose observable behaviour is fully preserved by forwarding their exports. It is not used for the door of a module or for a file that is run or loaded as an entry point (a `bin` target, a build or framework entry, a file that tests `import.meta.main`): such a file is moved in one change that updates every reference at once, without a shim.
- **R2.** [Static] A relocated file leaves a shim at its old path. A shim has exactly this form: a first line `// relocation-shim: remove when <condition>` with a nonempty condition; then `export * from "<target>";`; then, only when the relocated file has a default export, `export { default } from "<target>";` with the same target; and nothing else. The target resolves to an existing source file under `src/` that is neither a shim nor the shim itself. A shim appears only at a path that held a source file that was not a shim before the change. The edge from a shim to its target is exempt from D1, M2, Y1 and Y2 for as long as the shim exists. In review: the stated condition of removal is true to the plan. Show the two-line sample and mention the optional third line.
- **R3.** [Review] Life of a shim, three separate steps. First the relocation with the shim: import edges to the old path are not touched, and the references of R5 are updated. Then the rewrite of every importer, static and dynamic, to the new path or, where the new place is a module and the importer is outside it, to its door. Then the removal of the shim, once no source file, test or open pull request imports the old path.
- **R4.** [Static] No import edge targets a shim apart from the edges recorded in the baseline when the shim was created. A shim never targets another shim and is never relocated: a second relocation of the same file updates the first shim to target the final place.
- **R5.** [Review] The first step also updates every reference to the old path that is not an import edge: paths passed to test mocks, `package.json` (`files`, `bin`, scripts), entry points under `bin/`, `scripts/`, `hooks/` and `plugins/`, build entry points, the feature catalogue under `docs/catalog/` (then `bun run catalog:build`), and documentation that names the path.

Unnumbered guidance: a shim stands for the one file it replaces and for nothing else.

**Changing these conventions**

Three or four lines: the conventions change by a pull request to this document; a rule that is removed retires its id and the id is never given to another rule; the document is revised once after the first modules are declared, and after that only for a stated reason.

### Decision 6. What the document does not contain

1. No list of modules and no layer or tier for any named directory. Two things are not covered by this ban: the top-directory rules, which must name `src/core`, `src/cli`, `src/mcp` and `src/openclaw` (L3, Y2, and the reach table), and examples, which use names only as illustrations and say so.
2. No description of the program that checks the rules, its commands, or the file format and location of the baseline. B1 defines what the baseline records and how it may change, and nothing more.
3. No numbers measured on today's tree.
4. Nothing about how work is organised among contributors.
5. No rule about direct `node:fs` use: the one sentence under C3 says that it is not restricted.
6. No `types.ts` as a second entry of a module.

### Decision 7. Changelog and version

No version bump: this change ships no release. No `CHANGELOG.md` entry: the changelog describes what a user of the product can observe, and this change is a contributor document. If a later convention asks for an entry for every merged change, it goes as one line under `## [Unreleased]`.

## Risks / Trade-offs

1. The document binds what a change adds before a check exists and before a baseline is recorded. Until then "recorded in the baseline" is read as "already in the tree before the change", which a comparison of two trees answers by hand.
2. `module.json` under `src/` is published with the package. It is a few lines per module and holds nothing private; in return the declaration sits beside the code it describes and no shared registry file is edited by every module.
3. A directory high in the tree cannot be declared early without `exceptions` entries, and a group of units that import each other cannot be declared in full until it is separated. That is intended: the entries and the undeclared units make the remaining work visible.
4. Host code stays under `src/core` for now, so whether undeclared code is portable is a review decision (Decision 3 item 4). A separate top directory was considered and left for a later change.
5. Contract pages under `docs/modules/` separate the contract from the code by a directory. The alternative, a Markdown file under `src/`, would publish prose in the package.
6. An import of a shim keeps its old status instead of being judged by the shim's target, so a relocation never breaks a declaration in its first step; the dependency becomes visible in `allow` when the importer is rewritten. Only M3 looks through shims, because it is about what runs.
