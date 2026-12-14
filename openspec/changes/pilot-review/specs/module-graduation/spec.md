# Spec Delta

## Purpose

How a planned module of Open Second Brain becomes a declared module and later a graduated one: the tracked graduation template, the level each declared module has, the fixed conditions of its temporary exceptions, the committed measurement of a module and of load points, the shape of a contract page, and how one change spans several pull requests.

## ADDED Requirements

### Requirement: The graduation template is a tracked page

A page `docs/module-graduation.md` SHALL hold the admission conditions of a graduation change and twelve numbered steps in order: measure, level, root, parts, clear, own imports, declare, door, importers, routes, contract and tests, records and acceptance. Each step SHALL state the decision it prescribes. The page SHALL name no person, role or tool that runs the work, and SHALL cite the module conventions by rule id.

#### Scenario: Choosing the root of a module

- **WHEN** a design decides where the files of a catalogue row will lie
- **THEN** the page gives one answer: the unit the row names when it exists, otherwise the existing unit that holds more than half of the row's files with the row renamed to it, otherwise a new root named by the row

#### Scenario: A part below the usual size

- **WHEN** a part of a graduation change holds fewer than 70 changed files
- **THEN** the page requires the design to say why nothing compatible can join it

#### Scenario: Two changes answer the same question

- **WHEN** two graduation designs each decide how an owned command loads the door
- **THEN** the page gives both the same answer: a literal dynamic import of the door inside the command's handler, with the load of that route measured and stated

### Requirement: The report states the level of every declared module

The boundaries report SHALL state, under a higher schema number, the level of each declared module and the number of graduated modules. A declared module SHALL be graduated exactly when the five conditions of rule G2 of the module conventions hold, and declared otherwise.

#### Scenario: The tree after this change

- **WHEN** the report runs on the tree this change leaves
- **THEN** it states five declared modules, each at the level declared, and no graduated module

#### Scenario: A test still imports an inner file

- **WHEN** a module meets every condition except that a test file keeps a recorded edge to one of its inner files
- **THEN** the module is graduated

#### Scenario: A hook still imports an inner file

- **WHEN** a module meets every condition except that a top-level hook keeps a recorded edge to one of its inner files
- **THEN** the module is declared, and the report names that condition as unmet

#### Scenario: A recorded breach in the module's own file

- **WHEN** a module meets every condition except that the baseline records a C2 breach in one of its files
- **THEN** the module is declared

### Requirement: The condition of an exception has a fixed form

The gate SHALL fail when the `until` of an `exceptions` entry differs from the form rule M1 gives for its target, with the owner the module catalogue plans for the file. The finding SHALL name the declaration, the file and the expected form.

#### Scenario: A wrong owner

- **WHEN** the sessions declaration names `core/rules` in the condition of `core/brain/continuity/store.ts`, which the catalogue plans for `core/audit`
- **THEN** the gate fails and names that entry and the form `core/audit claims this file and the import uses its door`

#### Scenario: An owner declared before it claims the file

- **WHEN** the planned owner of an excepted file is declared without that file
- **THEN** the entry keeps its form and stays valid until the owner claims the file and the import uses its door

#### Scenario: A shim

- **WHEN** an entry names a shim whose target the catalogue plans for `core/paths`
- **THEN** only the form `the import is rewritten from this shim to the door of core/paths` is accepted

#### Scenario: A file without a planned owner

- **WHEN** an entry names a file that no catalogue row plans
- **THEN** only the form `a module claims this file and the import uses its door` is accepted

### Requirement: One module can be measured by a committed command

A committed command SHALL print, for one module, its files, the files its row plans outside its root, the `allow` and `exception` lines a declaration needs with their planned owners, a marker for each target a declaration cannot carry, every incoming edge with its class, the names a door would export, and its level with each unmet condition. It SHALL write nothing to the tree.

#### Scenario: The sessions module

- **WHEN** the command runs for `core/brain/sessions` on the tree this change leaves
- **THEN** its `allow` and `exception` lines equal the declaration, and it prints no marker

#### Scenario: An inner import

- **WHEN** a file of the sessions module imports an inner file of `core/fs`
- **THEN** the command prints an inner marker for that file

#### Scenario: A host file below the host layer

- **WHEN** a file of a portable module imports a file that the catalogue plans for a host module and that no declaration holds yet
- **THEN** the command prints a host marker for that file, although the gate has no finding for it

### Requirement: Load points are compared as sets

The command SHALL save the set of files each load point loads and compare a later tree with a saved one. It SHALL report each file added at an existing load point that is not a door of a declared module, not a file of a declared kernel module and not listed for that point in a given accept file, and SHALL exit 1 on any finding.

#### Scenario: One file swapped for another

- **WHEN** a load point loads the same number of files as before but one of them is a different file
- **THEN** the comparison reports the added file

#### Scenario: An accepted load

- **WHEN** a change moves an importer to a door, the move adds files at one load point, and the accept file lists exactly those files for that point
- **THEN** the comparison exits 0, and it exits 1 when the accept file lacks one of them

#### Scenario: What a load point is

- **WHEN** the listing is saved
- **THEN** it holds `src/cli/main.ts`, `src/mcp/index.ts`, `src/openclaw/index.ts`, every top-level file of `hooks/` and the literal target of every dynamic import, each with its sorted set of files

### Requirement: The comparison covers new load points and the cycle figures

The comparison SHALL list every load point the saved tree does not have, with its files, and SHALL report a finding when the number of declared modules changed by other than the stated number, when unlisted cuts or proposals grew, or when a module cycle gained a member.

#### Scenario: A new demand point

- **WHEN** an owned handler loads the door by a literal dynamic import
- **THEN** the comparison lists the door as a new load point with its files and reports no finding for it

#### Scenario: An upward import

- **WHEN** a change adds an import that makes a lower module reach a higher one
- **THEN** the comparison reports the grown figures and exits 1, although the report and the cycles form both exit 0

### Requirement: A contract page has a checked shape

A test SHALL hold every page under `docs/modules/` to at most 80 lines, a title naming its module, a `## State` section, a `## Promises` section with three to seven numbered promises, and well-formed `## Exceptions` lines when that section is present. Every declared module of tier 1 or 2, and every declared module that records an exception to a Review rule, SHALL have a page.

#### Scenario: Too many promises

- **WHEN** a contract page holds eight numbered promises
- **THEN** the test fails and names the page

#### Scenario: An exception without its end

- **WHEN** a line under `## Exceptions` has no `until` condition
- **THEN** the test fails and names the page and the line

### Requirement: The catalogue aid has a committed command

The measurement aid of the module catalogue SHALL lie under `scripts/` and SHALL be run by one package script that runs its `check` on the data file and its `doc` on both catalogue forms. The catalogue page SHALL name that command and no environment variable.

#### Scenario: A declared row that lost its dependencies

- **WHEN** the row of a declared module in a copy of the data file has an empty `allow`
- **THEN** the command fails

### Requirement: A change may span several pull requests

A change MAY land in several pull requests when its design names every part with its own acceptance, its tasks have one section per part, no part leaves a requirement of `openspec/specs/` false, and the last part archives the change. Every other change SHALL map to one pull request. `openspec/project.md` SHALL state this.

#### Scenario: A graduation change in four parts

- **WHEN** a module is claimed in two relocation parts, its seams land in a third and it is declared in a fourth
- **THEN** the change stays active through the first three parts, its requirements become true in the fourth, and the fourth archives it
