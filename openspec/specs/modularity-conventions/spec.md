# modularity-conventions Specification

## Purpose

The tracked conventions of the Open Second Brain code base: how the directory layout gives module boundaries, what a module exposes and declares, how context and state are passed, which layers and verification tiers exist, and how a file is relocated.

## Requirements

### Requirement: One tracked conventions document

The repository SHALL hold the conventions in one tracked document, `docs/module-conventions.md`. The documentation index SHALL list it, the architecture page SHALL point to it, and the contributor guide at the repository root SHALL link to it. The document SHALL not be part of the published npm package.

#### Scenario: Finding the document

- **WHEN** a contributor opens `docs/README.md`, `docs/architecture.md` or `CLAUDE.md`
- **THEN** each holds a Markdown link to `docs/module-conventions.md`, and each link resolves to the file

#### Scenario: A fresh checkout

- **WHEN** the repository is cloned or a new working tree is added
- **THEN** the document is present without any untracked or ignored file

### Requirement: The document states its status and reach

The document SHALL open with its status: which rules bind a declared module, which bind what any change adds, and that existing breaches are tolerated only as far as they are recorded. It SHALL state that the module catalogue defines what is planned and that the declaration of a declared module is what is enforced.

#### Scenario: Reading a rule against old code

- **WHEN** a reader finds existing code that breaks a rule
- **THEN** the opening section tells them whether the rule binds that code yet

### Requirement: Existing breaches are recorded and only shrink

The document SHALL define, in one place, a baseline: a list kept in the repository of tolerated breaches of statically checked rules, each identified by rule and file and, for an import, by importing file and resolved target, and for any other rule by the number of breaches the file holds. It SHALL state the only moments at which entries are recorded, that an entry is otherwise only ever removed and that its recorded number only ever shrinks, and that a breach without an entry, or beyond the number a non-import entry records, is forbidden. The rules about doors, declarations, shims and new code SHALL refer to it.

#### Scenario: Declaring a module that others reach into

- **WHEN** a module is declared while code outside declared modules still imports its inner files
- **THEN** those existing imports are recorded and keep working, and a new import of an inner file is forbidden

#### Scenario: A recorded breach is fixed

- **WHEN** a recorded import is removed
- **THEN** its entry is removed and cannot come back

### Requirement: One definition of an import

The document SHALL define an import edge once, in its vocabulary: the syntactic forms that create one, its kinds (type-only, value, dynamic), and what counts as its target. Every dependency rule SHALL use that definition. The document SHALL state that other forms of loading code at run time are not used under `src/`.

#### Scenario: An import with inline type modifiers

- **WHEN** a statement imports names that are each marked with an inline `type` modifier
- **THEN** the vocabulary says which kind of edge it is

### Requirement: Every rule has a stable id and a kind

Every numbered rule of the document SHALL carry an id that is unique in the document, made of a section prefix and a number, and SHALL be marked as checked statically or as enforced by review and tests. Guidance that cannot be decided either way SHALL be unnumbered. A rule that is removed SHALL retire its id and never give it to another rule.

#### Scenario: Citing a rule

- **WHEN** another document cites a rule id of the conventions
- **THEN** exactly one rule in the conventions carries that id, and its kind is stated beside it

### Requirement: Layout gives boundaries

The document SHALL define a module as a directory under `src/`, named by its path, with no module nested in another. It SHALL define how a file's unit follows from its path, allow a declaration only at the root of a unit that is not a flat root, name the two flat roots (the files directly in `src/core` and in `src/core/brain`) as places that take no new files, and state that no file lies directly in `src/`.

#### Scenario: Where a new file goes

- **WHEN** a contributor adds a source file
- **THEN** the document tells them it goes into a directory, never directly into one of the two flat roots

### Requirement: One package, tests apart

The document SHALL state that the product stays one package with relative imports and no path aliases, that `src/` holds only what is published, and that tests stay under `tests/`.

#### Scenario: A contract page

- **WHEN** a contributor writes prose about a module
- **THEN** the document tells them it lives outside `src/`

### Requirement: The door

The document SHALL define the door of a module: its `index.ts`, holding only re-export declarations by explicit name and never `export *`, as the only file of the module that a file outside it imports, for values and for types alike. It SHALL state that a door re-exports only files of its own module, that there is no second entry for types, that files inside a module do not import their own door, and where an entry point that needs a default export lives.

#### Scenario: Importing from another module

- **WHEN** a file needs a value or a type from another declared module
- **THEN** the document allows an import of that module's `index.ts` and nothing else

### Requirement: The declaration

The document SHALL define the per-module declaration: a `module.json` file beside the door, its exact fields, their allowed values, what is derived from the path and therefore never written, and that an unknown field is an error. It SHALL include one complete example.

#### Scenario: Declaring a module

- **WHEN** a contributor writes a declaration from the document alone
- **THEN** every field name and value they need is stated there, with the example

### Requirement: Declared dependencies

The document SHALL state that the listed dependencies of a module are exactly the other modules its files import, and that a temporary import of a file outside every declared module is a listed exception naming that exact file with a condition of removal. It SHALL state that an unused exception and an exception naming a file of a declared module are errors, and SHALL describe how a group of units that import each other is declared step by step.

#### Scenario: A dependency that is not declared yet

- **WHEN** a module being declared still imports a file of a flat root
- **THEN** the document tells the contributor to list that file as an exception with its condition of removal

#### Scenario: Declaring the other half of a mutual dependency

- **WHEN** a unit is declared while another module lists one of its files as an exception
- **THEN** the document says that the exception is resolved in the same change and that a resulting cycle is broken first

### Requirement: Forbidden external dependencies

The document SHALL define when an external dependency a module forbids counts as reachable: by following resolved run-time imports from every file of the module through any source file, stopping at external targets. It SHALL define how entries match built-ins, packages, subpaths and paths outside `src/`, and that a dynamic import that cannot be resolved is an error for a module that forbids anything.

#### Scenario: A forbidden built-in behind an undeclared file

- **WHEN** a module forbids a built-in and one of its files imports an undeclared file that imports that built-in
- **THEN** the document counts the built-in as reachable

### Requirement: Explicit context

The document SHALL state that a portable module receives what it needs to know about a vault, a store and an identity explicitly at its door, reads no process-global state and starts no child process, and SHALL name the forbidden reads and calls, including those of the Bun runtime. It SHALL say which layers may read process state.

#### Scenario: A module needs the home directory

- **WHEN** a contributor wants a portable module to look up the home directory
- **THEN** the document tells them the value arrives in a context built by composition

### Requirement: Scoped state

The document SHALL state the pattern for state in portable modules: none at module level that depends on a vault, store or identity; state belongs to a handle created from a context, with an explicit, idempotent close. It SHALL give the reason in neutral terms: one process can then work with several stores at once, and a test can run two vaults in one process.

#### Scenario: A module needs a cache

- **WHEN** a contributor adds a cache or a database handle to a portable module
- **THEN** the document tells them where it lives, who creates it and who closes it

### Requirement: Layers

The document SHALL name the layers (kernel, storage, domain, composition, host), say what belongs to each, and state the allowed import directions between them, the same directions by top directory for every import with an end outside a declared module, and that the graph of declared dependencies has no cycle.

#### Scenario: Checking a dependency

- **WHEN** a contributor wants module A to import module B
- **THEN** the layers of A and B and the document's direction table answer whether it can be allowed

### Requirement: Tiers

The document SHALL define verification tiers 0, 1 and 2 in one short section: what a module of each tier owes beyond its door and declaration, including the contract page and the two-vault test, which applies to portable modules of tier 1 or 2 that hold state. For tier 2 it SHALL say only that protocol and fault verification are defined when the first tier 2 module is declared.

#### Scenario: What a tier 1 module owes

- **WHEN** a contributor reads the tier section
- **THEN** they can list what a tier 1 module must have before it counts as done

### Requirement: Relocation and re-export shims

The document SHALL state that a relocation and a behaviour change never share a pull request, define the exact form of a re-export shim left at the old path, what a shim is exempt from while it exists, the three steps of its life, that a shim gains no new importer and never chains, and which files are not relocated by this procedure.

#### Scenario: Moving a file

- **WHEN** a contributor relocates a file by the document alone
- **THEN** existing importers of the old path keep working after the first step, and the document names the references that are not imports and must change with it

### Requirement: The document stays within its subject

The document SHALL not list the modules of the product or assign a layer or tier to any named directory, apart from the direction rules for the top directories of `src/` and examples marked as illustrations. It SHALL not describe the automated check or how work is organised among contributors. It SHALL be at most 400 lines.

#### Scenario: Moving an entry point

- **WHEN** a contributor wants to relocate a file that is run as an entry point
- **THEN** the document says that it is moved in one change without a shim

#### Scenario: Looking for the module list

- **WHEN** a reader looks for which modules exist
- **THEN** the document says that the module catalogue is a separate document and does not attempt one
