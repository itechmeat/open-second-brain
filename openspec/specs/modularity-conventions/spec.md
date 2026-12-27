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

The document SHALL define, in one place, a baseline: a list kept in the repository of tolerated breaches of statically checked rules. It SHALL state the only moments at which entries are recorded, that an entry is otherwise only ever removed and that its recorded number only ever shrinks, and that a breach without an entry, or beyond the number a non-import entry records, is forbidden. The rules about doors, declarations, shims and new code SHALL refer to it.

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

The document SHALL define verification tiers 0, 1 and 2 in one short section: what a module of each tier owes beyond its door and declaration, including the contract page, which every declared module has and which holds promises from tier 1 on, and the two-vault test, which applies to every module of tier 1 or 2 whose door touches a vault or a store. For tier 2 it SHALL refer to the rules of protocol verification and say when that evidence must be complete.

#### Scenario: What a tier 1 module owes

- **WHEN** a contributor reads the tier section
- **THEN** they can list what a tier 1 module must have before it counts as done

#### Scenario: A host module that keeps state per vault

- **WHEN** a host module of tier 1 reads and writes state of the vault it is given
- **THEN** the document requires the two-vault promise and its test

#### Scenario: Tier 2 evidence before the declaration

- **WHEN** the model of a tier 2 protocol is ready before its module can be declared
- **THEN** the document permits it to land against the code where it lies, and requires it complete no later than the declaring change

#### Scenario: The page of a tier 0 module

- **WHEN** a tier 0 module is declared
- **THEN** the document requires a contract page with its title, its state and any exception to a Review rule, and no promises

### Requirement: Relocation and re-export shims

The document SHALL state that a relocation and a behaviour change never share a pull request, without exception, and list the edits a relocation pull request may hold. It SHALL define direct relocation as the procedure: one mapping, every importer rewritten to the final path in the same pull request, no file at an old path, no shim. It SHALL confine the shim procedure to existing shims and a stated exception, keeping the form of a shim, its exemptions and its three steps.

#### Scenario: Moving a file

- **WHEN** a contributor relocates a file by the document alone
- **THEN** every importer of the old path is rewritten to the final path in the same pull request, nothing remains at the old path, and the document names the references that are not imports and must change with it

#### Scenario: A moved file that names a path

- **WHEN** a moved file names, by its whole path, a file that the same relocation moves
- **THEN** the document lets that reference follow the mapping like any reference that is not an import, beside the file's own relative specifiers, and permits no other change in the file

#### Scenario: A file that reads resources beside it

- **WHEN** a contributor wants to relocate a file that reads files next to its own location
- **THEN** the document says that it moves by direct relocation with those files, byte for byte, in the same pull request

#### Scenario: Moving and rewriting together

- **WHEN** a contributor asks whether the move and the rewrite of the importers may be separate pull requests
- **THEN** the document answers that a direct relocation holds both, lets the rewrite change only the specifiers and path references of the importers, and sets no limit on the number of files

#### Scenario: A claim into a declared module

- **WHEN** a relocation would move a file that files outside a declared module import into that module
- **THEN** the document forbids it as a direct relocation, requires the claim before the declaration or after those imports are gone, and permits the shim procedure only as an exception stated in the pull request with the condition under which it ends

#### Scenario: A moved file that another declaration excepts

- **WHEN** a relocation moves a file that an entry of another declaration names, and the move changes the form of that entry's condition
- **THEN** the document requires the relocation to rewrite that condition in the same pull request

#### Scenario: A file moves twice

- **WHEN** a plan names for a file a place that a later plan would leave again
- **THEN** the document's rule that a plan names the final place of a file makes the first plan wrong, not the second one necessary

#### Scenario: A shim of a change that was already open

- **WHEN** a change that was open on the date of the revision and names its shim in its design merges after the revision
- **THEN** the document counts that shim under the shim procedure and not as a breach

#### Scenario: A registry ordered by path

- **WHEN** a relocation re-keys a table whose lines are ordered by path
- **THEN** the document permits the re-sort, requires an equal population, and gives a file that enters a unit with an inventory of its files its row there

#### Scenario: A shim that exists

- **WHEN** a shim created under the earlier revision still has importers
- **THEN** the document keeps the rewrite and the removal of that shim under the three steps, with the removal in a pull request other than the one that created it

### Requirement: The document stays within its subject

The document SHALL not list the modules of the product or assign a layer or tier to any named directory, apart from the direction rules for the top directories of `src/` and examples marked as illustrations. It SHALL not describe the automated check or how work is organised among contributors. It SHALL be at most 400 lines.

#### Scenario: Moving an entry point

- **WHEN** a contributor wants to relocate a file that is run as an entry point
- **THEN** the document says that it is moved in one change without a shim

#### Scenario: Looking for the module list

- **WHEN** a reader looks for which modules exist
- **THEN** the document says that the module catalogue is a separate document and does not attempt one

### Requirement: Two levels of a module

The document SHALL define two levels of a module: declared, once its valid declaration exists, and graduated, by conditions a program decides from the tree, the baseline, the package file list and the contract page. It SHALL state that a change that declares a module names declared as its level, and that a declaration whose fields cannot be used has neither level.

#### Scenario: What a graduated module meets

- **WHEN** a reader lists what a graduated module must meet
- **THEN** the document names five conditions: every file the catalogue plans for it lies under its root, it lists no exception, the baseline records no entry for its own files and no import of its inner files from a file the package ships, no shim targets its files or lies under its root, and its contract page exists and records no exception to a Review rule

#### Scenario: A module with recorded test edges only

- **WHEN** a reader checks whether a module whose only remaining recorded edges come from test files or from development scripts the package does not ship is graduated
- **THEN** the document says that it is, because those importers keep their recorded edges and do not ship

### Requirement: The door load of a change

The document SHALL define a load point and the set of files it loads, and SHALL state that a change that declares a module or moves an importer to a door adds to no existing load point a file other than a door of a declared module or a file of a declared kernel module, unless the change names that point and those files as an accepted load. A moved file SHALL be compared with the path it succeeds.

#### Scenario: A light command of a heavy module

- **WHEN** a contributor routes a command of a module whose door loads many files
- **THEN** the document tells them to load the door by a literal dynamic import inside the command's handler, and that start-up and other commands must not load it

#### Scenario: A lighter door

- **WHEN** a contributor wants importers at busy load points to pay less for a heavy door
- **THEN** the document names three remedies that keep one door: loading at the point of use, a handle whose methods load operation groups on demand, and lowering pure facts into a lower module

#### Scenario: What a load point loads

- **WHEN** a reader asks which files a load point loads
- **THEN** the document says: the point itself and every file reached from it by static value edges, following relative specifiers to files under `src/` and `hooks/`, with type-only edges ignored and each literal dynamic import target counted as a load point of its own

#### Scenario: A hook that reaches the source through a helper

- **WHEN** a top-level hook imports a helper under `hooks/lib/` that imports source files
- **THEN** the document counts the helper and those source files in the hook's load set

### Requirement: Exceptions to Review rules are kept with the module

The document SHALL state that an exception to a Review rule of a declared module is recorded on the module's contract page with its rule id, its subject and the condition that ends it, that every declared module has a contract page whatever its tier, and that rule R1 takes no exception.

#### Scenario: A memo keyed by the vault

- **WHEN** a portable module keeps a module-level memo keyed by the resolved vault root, which checks its source on every call
- **THEN** the document treats the memo as state that depends on a vault, and the exception is recorded on the contract page with the handle that will hold it

#### Scenario: A value keyed by a handle

- **WHEN** a portable module keeps a module-level map keyed by an object that belongs to one vault or store, such as a handle or a fold
- **THEN** the document treats the map as state that depends on that vault

#### Scenario: A table keyed by content

- **WHEN** a portable module keeps a module-level table keyed by immutable content that holds no root, handle or identity
- **THEN** the document treats it as a pure lookup table, which needs no exception

### Requirement: Breaches a unit carries into its declaration

The document SHALL state that a unit carries into its declaration every entry the baseline records whose file or importing file lies in it, that its declaration adds none, that the baseline stays their only record, and that those entries keep it from graduating until they are gone.

#### Scenario: A recorded read of the environment

- **WHEN** a unit whose file holds a recorded C2 breach is declared as a portable module
- **THEN** the document says the breach stays tolerated, is not repeated on the contract page, and keeps the module declared

### Requirement: The condition of an exception follows its target

The document SHALL give one fixed form of the condition of an `exceptions` entry for each kind of target, decided by the owner the module catalogue plans for the file and by whether the declaring module may import that owner. A shim SHALL take the form of its target. It SHALL state that a declaring change carries no entry that names a shim or states that the import is removed.

#### Scenario: A renamed catalogue row

- **WHEN** a change renames a row of the catalogue that the condition of an entry names
- **THEN** the document requires that change to rewrite that condition in the same pull request

### Requirement: A tolerance follows only its mapped file

The document SHALL state that a direct relocation adds no entry to the baseline, that an entry follows a moved file or a moved target only to the path the plan maps it to, and that the flat-root entry of a file that moved away ends.

#### Scenario: A new breach beside a departed file

- **WHEN** a relocation removes a file with a recorded breach and the same pull request holds a breach of the same rule at a path the plan does not map that file to
- **THEN** the document counts the second breach as new and forbids it

#### Scenario: A flat-root file leaves

- **WHEN** a file recorded as lying in a flat root moves into a unit
- **THEN** its entry ends with the move, since no shim lies at the old path

### Requirement: A relocation leaves every load set equal

The document SHALL state that a relocation is compared by equality: with the plan applied to the earlier tree every load point has the same set of files, no load point is added or removed, and no accepted load is stated.

#### Scenario: A load set grows in a relocation

- **WHEN** a relocation pull request adds a file to the load set of an existing load point
- **THEN** the document calls it a defect of the move, whatever the file is, and gives no way to accept it

### Requirement: References that are not imports cover every loading form

The document SHALL list, among the references a relocation updates, the literal specifiers of the alternate loading forms, packaged resources and the files that list them, censuses that locate files by a directory or a prefix, paths assembled from segments, verification patches and mapping pages, and workflow files.

#### Scenario: A lazy load by another form

- **WHEN** a recorded `require()` call names a moved file by a literal specifier
- **THEN** the document requires the specifier to be rewritten where the call stands, with no new loading form and no change of the moment the file is loaded

#### Scenario: A census that walks a directory

- **WHEN** a census finds its files by a directory that a relocation empties
- **THEN** the document requires the census to cover the same population at the new paths, not a changed count

### Requirement: What identifies a recorded breach

The document SHALL state that a baseline entry is identified by rule and file, for an import by importing file and resolved target, and for any other rule by the number of breaches the file holds.

#### Scenario: Two imports of one file

- **WHEN** a file with a recorded import of one inner file starts to import a second one
- **THEN** the document says that the second import has no entry and is forbidden

### Requirement: Three forms of a recorded exception

The document SHALL name the lists of the callers as the third form of a recorded exception, beside the baseline and the `exceptions` of a declaration, with the first recording of a scope as their only moment.

#### Scenario: Counting the forms of exception

- **WHEN** a reader looks up which exceptions to a Static rule exist
- **THEN** the document names three forms and no sentence in it says there are two

### Requirement: Callers and their lists

The document SHALL hold rule D7: what an entry unit, a hook or a plugin takes from `src/core` comes from the door of a declared module, by an edge recorded in the baseline, or from a file that the list of its caller holds, where a name counts for the file that declares it.

#### Scenario: Writing a new command

- **WHEN** a contributor writes a command that needs product code
- **THEN** the document says to use the door of the owner, which existing files may still be used, and that a list is not edited by hand

### Requirement: Rule D7 reaches every undeclared file

The document SHALL state that rule D7 judges every undeclared file under `src/core`, that a file which moves or is cut keeps its place in a list by the names it declares, and that a declaration records for a caller only the imports it had before. It SHALL state which reverts the gate accepts.

#### Scenario: Preparing a door by a cut

- **WHEN** a contributor cuts a listed file so that a door can be made
- **THEN** the document says that the callers may follow the moved names and may not take new ones in the same change
