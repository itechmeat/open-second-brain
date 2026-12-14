# module-graduation Specification

## Purpose

How a planned module of Open Second Brain becomes a declared module and later a graduated one: the tracked graduation template, the level each declared module has, the fixed conditions of its temporary exceptions, the committed measurement of a module and of load points, the shape of a contract page, and how one change spans several pull requests.

## Requirements

### Requirement: The graduation template is a tracked page

A page `docs/module-graduation.md` SHALL hold the admission conditions of a graduation change and twelve numbered steps in order: measure, level, root and claims, parts, clear, own imports, declare, door, importers, routes, contract and tests, records and acceptance. Each step SHALL state the decision it prescribes. The page SHALL name no person, role or tool that runs the work, and SHALL cite the module conventions by rule id.

#### Scenario: Choosing the root of a module

- **WHEN** a design decides where the files of a catalogue row will lie
- **THEN** the page gives one answer: the unit the row names when it exists, otherwise the existing unit that holds more than half of the files the catalogue plans for the row, with the row renamed to it, otherwise a new root named by the row

#### Scenario: When the files are claimed

- **WHEN** a design orders the claims of a module's files and its declaration
- **THEN** the page requires the declaration in place when the root exists and holds the files the door needs, the claims of the other files afterwards, and claims first only when the root does not exist or lacks a file the door needs

#### Scenario: A part below the usual size

- **WHEN** a part of a graduation change holds fewer than 70 changed files
- **THEN** the page requires the design to say why nothing compatible can join it

#### Scenario: Two changes answer the same question

- **WHEN** two graduation designs each decide how an owned command loads the door
- **THEN** the page gives both the same answer: a literal dynamic import of the door inside the command's handler, with the load of that route measured and stated

#### Scenario: An importer that only partly qualifies

- **WHEN** an outside importer has several imports of the module's files and only some of them could take the door
- **THEN** the page requires the importer to move to the door as a whole file or to keep one disposition for all of them

### Requirement: The report states the level of every declared module

The boundaries report SHALL state, under a higher schema number, the level of each placed declaration and the numbers of graduated modules and of invalid declarations; its number of declared modules SHALL count every placed declaration. A module SHALL be graduated exactly when the five conditions of rule G2 of the module conventions hold, declared otherwise, and `invalid` when the fields of its declaration cannot be used.

#### Scenario: The tree after this change

- **WHEN** the report runs on the tree this change leaves
- **THEN** it states five declared modules, each at the level declared, no graduated module and no invalid declaration

#### Scenario: A declaration with a defect of form

- **WHEN** the only declaration of a tree is an empty object
- **THEN** the report gives it the level invalid, counts one invalid declaration, and still counts one declared module

#### Scenario: A test still imports an inner file

- **WHEN** a module meets every condition except that a test file keeps a recorded edge to one of its inner files
- **THEN** the module is graduated

#### Scenario: A hook still imports an inner file

- **WHEN** a module meets every condition except that a top-level hook keeps a recorded edge to one of its inner files
- **THEN** the module is declared, and the report names that condition as unmet

#### Scenario: A recorded breach in the module's own file

- **WHEN** a module meets every condition except that the baseline records a C2 breach in one of its files
- **THEN** the module is declared

#### Scenario: A shim inside the root

- **WHEN** a module meets every condition except that a shim lies under its root
- **THEN** the module is declared

#### Scenario: A missing contract page

- **WHEN** a module meets every condition except that its contract page is missing
- **THEN** the module is declared

### Requirement: The condition of an exception has a fixed form

The gate SHALL fail when the `until` of an `exceptions` entry differs from the form rule M1 gives for its target, with the owner the module catalogue plans for the file and the shim read through its target. The finding SHALL name the declaration, the file and the expected form.

#### Scenario: A declaration with a defect of form

- **WHEN** a declaration has an unknown field or an unsorted `exceptions` list
- **THEN** the gate reports that defect alone and no form finding for its entries

#### Scenario: A wrong owner

- **WHEN** the sessions declaration names `core/rules` in the condition of `core/brain/continuity/store.ts`, which the catalogue plans for `core/audit`
- **THEN** the gate fails and names that entry and the form `core/audit claims this file and the import uses its door`

#### Scenario: An owner declared before it claims the file

- **WHEN** the planned owner of an excepted file is declared without that file
- **THEN** the entry keeps its form and stays valid until the owner claims the file and the import uses its door

#### Scenario: A shim

- **WHEN** an entry of an existing declaration of a module that may import `core/paths` names a shim whose target the catalogue plans for `core/paths`
- **THEN** only the form `core/paths claims this file and the import uses its door` is accepted, the form of its target

#### Scenario: A file without a planned owner

- **WHEN** an entry names a file that no catalogue row plans
- **THEN** only the form `a module claims this file and the import uses its door` is accepted

### Requirement: A declaring change carries no shim and no removal

With a base, the gate SHALL fail when a module the base does not record as declared holds an `exceptions` entry that names a shim or takes the form `the import is removed`.

#### Scenario: A new declaration that carries a shim

- **WHEN** a change declares a module whose `exceptions` name a shim, and the gate runs with the base of that change
- **THEN** the gate fails and names the entry

#### Scenario: An existing declaration whose target became a shim

- **WHEN** a module the base records as declared holds an entry for a file that a later relocation turned into a shim
- **THEN** the gate accepts the entry in the form of the shim's target

### Requirement: One module can be measured by a committed command

A committed command SHALL print, for one module, its files, the files its row plans outside its root, the `allow` and `exception` lines a declaration needs with their planned owners and forms, a marker for each target a declaration cannot carry, the entries of the baseline the module carries, every incoming importer with its class, the names a door would export, and its level with each unmet condition and its count. It SHALL write nothing to the tree.

#### Scenario: The sessions module

- **WHEN** the command runs for `core/brain/sessions` on the tree this change leaves
- **THEN** its `allow` and `exception` lines equal the declaration, and it prints no marker

#### Scenario: An inner import

- **WHEN** a file of the sessions module imports an inner file of `core/fs`
- **THEN** the command prints an inner marker for that file

#### Scenario: A host file below the host layer

- **WHEN** a file of a portable module imports a file that the catalogue plans for a host module and that no declaration holds yet
- **THEN** the command prints a host marker for that file

#### Scenario: An importer in two classes

- **WHEN** an outside importer is both reachable from the module and planned for a module that may not import it
- **THEN** the command gives it the class reachable, the first class in the stated order

#### Scenario: A name only tests use

- **WHEN** a name of the module is imported only by files under `tests/`, or by development scripts the package does not ship
- **THEN** the command gives those importers the class development, which is never eligible, and prints no door line for the name

#### Scenario: A row without its root

- **WHEN** the command runs for a catalogue row whose root does not exist yet
- **THEN** it prints no file of the module and lists the row's planned files

### Requirement: Load points are saved for a tree or a revision

The command SHALL save the set of files each load point loads, with the import graph and the cut list the comparison needs, for the working tree or for a named git revision. A load set SHALL follow relative imports among the files under `hooks/` as well as into `src/`.

#### Scenario: What a load point is

- **WHEN** the listing is saved
- **THEN** it holds `src/cli/main.ts`, `src/mcp/index.ts`, `src/openclaw/index.ts`, every top-level file of `hooks/` and the literal target of every dynamic import in a file under `src/` or `hooks/`, each with its sorted set of files

#### Scenario: A hook that reaches the source through a helper

- **WHEN** a top-level hook imports a helper under `hooks/lib/` that imports a source file, and another hook imports a helper by a literal dynamic import
- **THEN** the first hook's saved set holds the helper and the source file, and the dynamically imported helper is a load point of its own

#### Scenario: The base of a change

- **WHEN** the listing is saved with a named git revision
- **THEN** it measures the tracked files of that revision with the current code, saves that revision's cut list, and leaves the working tree untouched

### Requirement: Load points are compared as sets

The command SHALL compare a later tree with a saved one, following moved files through validated shims and a given move plan. It SHALL report each file added at an existing load point that is not a door of a declared module, not a file of a declared kernel module and not listed for that point in a given accept file, and SHALL exit 1 on any finding.

#### Scenario: One file swapped for another

- **WHEN** a load point loads the same number of files as before but one of them is a different file
- **THEN** the comparison reports the added file

#### Scenario: A relocation

- **WHEN** a change moves a file and leaves a validated shim at its old path
- **THEN** the comparison counts the new path as the old one and reports no finding for it

### Requirement: An accept file lists exactly the accepted additions

An accept file SHALL map load points to sorted lists of unique files, and the comparison SHALL require each list to equal the additions D6 does not admit at that point, reporting every unknown point, every surplus file and every missing file.

#### Scenario: An accepted load

- **WHEN** a change moves an importer to a door, the move adds files at one load point, and the accept file lists exactly those files for that point
- **THEN** the comparison exits 0, and it exits 1 when the accept file lacks one of them or lists one more

#### Scenario: An unknown load point

- **WHEN** the accept file names a load point the tree does not have
- **THEN** the comparison reports it and exits 1

### Requirement: The comparison covers new load points and the cycle figures

The comparison SHALL list every load point that is new or gains a dynamic importer, with its count and its files, and SHALL report a finding when the number of declared modules changed by other than the stated number, when unlisted proposals or proposals grew, or when a planned module joined a module cycle of an edge set. Both trees SHALL use the later tree's catalogue, each saved file read at the path that succeeds it.

#### Scenario: A hook that takes the door at its dynamic import

- **WHEN** a hook's literal dynamic import of an inner file of a module is pointed at the module's door
- **THEN** the comparison lists the door with its count as a load point that is new or gains a dynamic importer, and reports no added file at the hook

#### Scenario: A new demand point

- **WHEN** an owned handler loads the door by a literal dynamic import
- **THEN** the comparison lists the door as a new load point with its files and reports no finding for it

#### Scenario: An import that closes a module cycle

- **WHEN** a change adds an import from a lower planned module that is a member of no module cycle in that edge set to a higher one that already reaches it
- **THEN** the comparison names the new proposal and the new cycle member and exits 1, although the report and the cycles form both exit 0

#### Scenario: An unlisted proposal

- **WHEN** a change adds an import that the cycles form proposes to cut and the cut list does not list it
- **THEN** the comparison reports that the number of unlisted proposals grew and exits 1

#### Scenario: A relocation that drops a feeder unit

- **WHEN** a relocation moves the files of a feeder unit of a row in a module cycle into the root, leaves a validated shim at each old path, and the later catalogue no longer names that unit
- **THEN** the comparison reads the saved files at their new paths, with the same owner, and reports no new cycle member and no new proposal

### Requirement: A contract page has a checked shape

A test SHALL hold every page under `docs/modules/` to at most 80 lines, a title naming its module and a `## State` section; a page of a module of tier 1 or 2 SHALL hold a `## Promises` section with three to seven numbered promises; lines under `## Exceptions` SHALL name a Review rule and an `until` condition. Every declared module SHALL have a page.

#### Scenario: Too many promises

- **WHEN** a contract page holds eight numbered promises
- **THEN** the test fails and names the page

#### Scenario: An exception without its end

- **WHEN** a line under `## Exceptions` has no `until` condition
- **THEN** the test fails and names the page and the line

#### Scenario: A baseline entry on the page

- **WHEN** a line under `## Exceptions` names a Static rule
- **THEN** the test fails and names the page and the line

#### Scenario: A declared module without a page

- **WHEN** a declared module of tier 0 has no page
- **THEN** the test fails and names the module

### Requirement: The catalogue aid has a committed command

The measurement aid of the module catalogue SHALL lie under `scripts/` and SHALL be run by one package script that runs its `check` on the data file and its `doc` on both catalogue forms, and fails when either fails. The catalogue page SHALL name that command and no environment variable; the data file SHALL keep its schema.

#### Scenario: A declared row that lost its dependencies

- **WHEN** the row of a declared module in a copy of the data file has an empty `allow`
- **THEN** the package script exits 1

#### Scenario: The two forms disagree

- **WHEN** one row of the page form differs from the data file and nothing else changed
- **THEN** the package script exits 1

### Requirement: A change may span several pull requests

A change MAY land in several pull requests when its design names every part with its own acceptance, its tasks have one section per part, no part leaves a requirement of `openspec/specs/` false, and the last part archives the change. Every other change SHALL map to one pull request. An earlier part SHALL be pushed without an archive. `openspec/project.md` SHALL state this.

#### Scenario: A graduation change in four parts

- **WHEN** a module is claimed in two relocation parts, its seams land in a third and it is declared in a fourth
- **THEN** the change stays active through the first three parts, its requirements become true in the fourth, and the fourth archives it

### Requirement: A part that would falsify a requirement carries a change of its own

A part whose edit would make an existing requirement of `openspec/specs/` false SHALL carry that edit as a change of its own, with its delta, archived in that part.

#### Scenario: A seam part that widens a pinned door

- **WHEN** a part adds a name to a door whose inventory an existing specification pins
- **THEN** the part carries that addition as a change of its own with its delta and archives it, while the graduation change stays active
