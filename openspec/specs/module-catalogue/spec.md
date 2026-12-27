# module-catalogue Specification

## Purpose

The tracked plan of the modules of the Open Second Brain source tree: which modules are planned, their layers, tiers and allowed dependencies, which existing code feeds each, and where change happens.

## Requirements

### Requirement: One tracked catalogue in two forms

The repository SHALL hold the module catalogue as a document, `docs/module-catalogue.md`, and as a data file, `docs/module-catalogue.json`. The module table of the document SHALL equal the data file in every column, and the data file SHALL be the only record of which flat-root files feed a module. The documentation index SHALL list the document and the module conventions SHALL link to it. Neither file SHALL be part of the published npm package.

#### Scenario: Finding the catalogue

- **WHEN** a contributor opens `docs/README.md` or `docs/module-conventions.md`
- **THEN** each holds a Markdown link to `docs/module-catalogue.md`, and each link resolves to the file

#### Scenario: The two forms are compared

- **WHEN** the module rows of the document are compared with the entries of the data file
- **THEN** every column is equal, and for flat-root groups the document shows their number and points to the data file for the patterns

### Requirement: The catalogue states its status

The document SHALL open by saying that it is a plan and not a description of today's code, that it is not the feature catalogue and not the baseline of tolerated breaches, and that for a declared module the declaration is what is enforced. It SHALL say that its numbers are estimates of import occurrences and of named syntactic indicators, give their date and how they are produced, and say that exact figures come from the boundary check.

#### Scenario: Reading a count

- **WHEN** a reader finds a count of imports or of files in the document
- **THEN** the document says that it is an estimate, and does not present it as the import edges or the uses that the module conventions define

### Requirement: One row per planned module

The catalogue SHALL list every planned module once, with its name (the path of its planned root relative to `src/`), its layer, its tier, whether it is portable, the existing units that feed it whole, the flat-root groups that feed it, and the modules it may depend on. The number of modules below the composition layer SHALL be between 20 and 40, and the composition layer SHALL hold exactly the entry units.

#### Scenario: Looking up a directory

- **WHEN** a contributor wants to know which module a directory under `src/core` or `src/core/brain` is planned to belong to
- **THEN** the directory is named as feeding exactly one module

#### Scenario: Counting modules

- **WHEN** the modules below the composition layer are counted
- **THEN** the count is between 20 and 40

#### Scenario: The briefs and the session context

- **WHEN** the catalogue is read for the files that brief a person and the files that give a session its context
- **THEN** they are two rows, and the hypothesis that tested them is recorded as settled

### Requirement: Dependencies of declared and undeclared rows

For a row whose module is not declared, the dependency list SHALL be the planned set estimated from the code. For a row whose module is declared, the layer, the tier and the dependency list SHALL equal its declaration, and what the module still imports as listed exceptions SHALL be reported apart from the list.

#### Scenario: A module is declared with exceptions

- **WHEN** a module is declared while a module it will depend on is not declared yet
- **THEN** its catalogue row carries the dependency list of the declaration, and the check of the catalogue does not fail because the planned dependency is missing from it

#### Scenario: A declaration differs from the catalogue

- **WHEN** a module is declared with a layer, tier or dependency list that differs from its catalogue row
- **THEN** the check of the catalogue fails until the row is brought to agree

### Requirement: Intended dependencies

A row MAY list dependencies that the plan intends and the code does not show yet. A module that nothing feeds today SHALL have such a list and SHALL be marked as a hypothesis that says what it will receive and which modules will import it. An intended dependency SHALL respect the order and the layers, SHALL NOT repeat a measured dependency, and SHALL be no part of what a declaration enforces.

#### Scenario: A module that nothing feeds today

- **WHEN** a planned module has no unit and no flat-root group yet
- **THEN** the catalogue lists what it is intended to depend on, and the rows of its future importers list it as intended

#### Scenario: The first files arrive

- **WHEN** a dependency that was intended appears in the measured list of a row
- **THEN** it is removed from the intended list of that row

### Requirement: Hypotheses are marked and argued

Every module whose composition or placement is not settled by the measured imports SHALL be marked as a hypothesis in both forms of the catalogue. For each, the document SHALL give what is joined, split or placed, the evidence, a test, and the consequence of each outcome of the test.

#### Scenario: A joined module

- **WHEN** a reader asks why several units feed one module
- **THEN** the hypotheses section gives the measured imports between them or says that the join rests on subject, and names the test and what follows from it

### Requirement: Every unit has exactly one planned module

Every existing unit of the source tree SHALL feed exactly one module of the catalogue, and the catalogue SHALL name no unit that does not exist. An entry unit SHALL feed the composition module of its own name.

#### Scenario: A unit is added to the tree

- **WHEN** a unit exists that no module of the data file names
- **THEN** the check of the catalogue reports it and fails

### Requirement: Flat roots are covered by named groups only

The catalogue SHALL assign files of the two flat roots only through named groups: patterns over the path of a file that lies directly in a flat root. A file belongs to the first module in the planned order one of whose patterns matches it, and every pattern SHALL claim at least one existing file for its own module. The catalogue SHALL state how many flat-root files the groups claim and how many they leave, and SHALL NOT list a planned module for the files they leave.

#### Scenario: A flat-root file outside every group

- **WHEN** a contributor looks up a flat-root file that no group matches
- **THEN** the document says that the file has no planned module yet and when one is decided

#### Scenario: A pattern for one file

- **WHEN** a pattern has no wildcard
- **THEN** it names one file that anchors the subject of its module; the only wildcard of any pattern is `*`, which stays within the file name

#### Scenario: A pattern shadowed by earlier modules

- **WHEN** every file a pattern matches is claimed by modules earlier in the order
- **THEN** the check of the catalogue reports the pattern and fails

### Requirement: The dependency plan is acyclic by its form

The modules SHALL be listed in one order such that a module may depend only on modules that come before it and that its layer is permitted to import. Imports of today that fail either condition SHALL be counted per pair of planned modules as imports against the plan. The document SHALL say what its totals leave out: imports between units of one planned module, and imports with an end in a flat-root file that no group claims, with their number.

#### Scenario: A dependency on a later module

- **WHEN** the data file gives a module a measured or intended dependency on a module that comes after it, or on a layer it may not import
- **THEN** the check of the catalogue fails

#### Scenario: Two modules that import each other today

- **WHEN** a reader looks up two planned modules whose files import each other
- **THEN** a table names the lower and the higher of the two and the number of imports in each direction

#### Scenario: Two modules that may not import each other in either direction

- **WHEN** two planned modules import each other and the plan permits neither direction
- **THEN** the pair is listed apart from the other mutual pairs and the text says what becomes of it

#### Scenario: An import against the plan with no counterpart

- **WHEN** a module imports a module the plan does not permit, and that module does not import it back
- **THEN** the pair is not a row of a pairs table, and its imports are part of the sum the document gives per target module

### Requirement: The four named pairs are given a direction with reasons

The document SHALL state, with the estimated imports in both directions broken into value, dynamic and type-only and with a reason, the direction between the pulse board and the human view, the task board and the human view, topics and the human view, and search and the decision model. It SHALL say what becomes of the imports against each direction, and SHALL record that entry units import another entry unit today, how often each does, and which planned module receives what they share.

#### Scenario: The human view and a board

- **WHEN** a contributor asks whether a board may import the human view
- **THEN** the document answers that the view depends on the board and not the reverse

#### Scenario: Helpers two modules share

- **WHEN** a reader asks where the outbound HTTP helpers that search and the decision model both use belong
- **THEN** the document names one module below both, the condition under which it is that module, and the module it is otherwise

#### Scenario: Local pages and the human view

- **WHEN** a reader asks which module owns a local HTML page and which owns the Markdown pages of the view folder
- **THEN** the document names a host module for the first and the portable view for the second

### Requirement: Tier 2 is decided by a stated criterion

The document SHALL state the criterion by which a module is tier 2, list the tier 2 modules with the test each meets, and name the candidates that were assessed and not made tier 2 with the reason for each. The owner of a protocol that meets the criterion SHALL be tier 2 whatever its size, or be split out into a module of its own. The tier 2 list SHALL hold between one and eight modules, and the document SHALL say what happens when more than eight qualify.

#### Scenario: Why a module is tier 2

- **WHEN** a reader asks why a module owes tier 2 verification
- **THEN** the tier section names the test of the criterion that the module meets

#### Scenario: A candidate that was not settled

- **WHEN** the evidence did not establish whether a protocol meets the criterion
- **THEN** the document says so, and gives the test and the consequence of each outcome

### Requirement: Portable and host

The catalogue SHALL say of every module whether it is portable, host or an entry module, by its layer. For every portable module the document SHALL give the number of files that carry a named indicator of starting a process, of reading process state, and of either, each file once and by the same ownership as the module table, and SHALL say that before the module is declared each such file leaves it or loses that use.

#### Scenario: A portable module with indicators of process use

- **WHEN** a portable module holds files that mention a way to start a process
- **THEN** the document gives their number as an estimate and says what must happen before the module is declared

### Requirement: Portable modules are given what they need

The document SHALL prescribe that a portable module imports no host module and receives what it needs in a narrow, read-only context type that the module itself defines, and that the entry units create the contexts and own the long-lived handles. It SHALL state how many imports by portable modules today target the machine configuration, the description of state inside a vault, and host facilities.

#### Scenario: A portable module needs a setting

- **WHEN** a contributor wants a portable module to read a setting of the machine
- **THEN** the document says that the value arrives in a typed context and that the module does not import the host module that reads the file

#### Scenario: A portable operation needs an effect outside the process

- **WHEN** a portable operation needs a program to be run or a service to be asked
- **THEN** the document says that it receives the resolved result or an interface named for that one subject, and never a general way to run a program

#### Scenario: Where the configuration schema lives

- **WHEN** a contributor asks which module owns the configuration schema, its defaults and its validation
- **THEN** the document names a portable module and the condition it must meet, and says that reading the file, the environment and the platform directories stays in a host module

### Requirement: A reproducible ranking by change frequency

The document SHALL rank the modules by file touches read from a named, fixed state of the history from a fixed instant in UTC, give the exact commands that reproduce the measure, print the whole ranking with shares and running totals, and state the rank at which the running total reaches 80 percent. For every module it SHALL give, beside the touches, the imports against the plan, and for every portable module the count of files with indicators of process use.

#### Scenario: Reproducing the ranking

- **WHEN** the stated commands are run later with the same data file and tree
- **THEN** they yield the rows of the ranking table

#### Scenario: Rows of the ranking

- **WHEN** a module has no touch in the window, or touches fall on flat-root files that no group claims or on units that no longer exist
- **THEN** the module still has a row, and the other touches have one row each that is marked as not a module

### Requirement: The line is an order of priority

The document SHALL state that the 80 percent line orders the planned work and does not limit it: a module above the line brings with it every module it depends on, directly or through others, and every module that must change to break a cycle it is part of, to retire a listed exception or to remove a host dependency from it. It SHALL state that after the end of the planned work the ranking orders no work and serves the review alone.

#### Scenario: A dependency that ranks low

- **WHEN** a module above the line depends on a module far below it that has no import against the plan
- **THEN** the document's rule includes that module, because declaration is bottom-up

#### Scenario: A high rank after the end

- **WHEN** a contributor finds a row without a door high in the ranking after the end of the planned work
- **THEN** the document says that its rank alone opens no work, and points to the graduation page

#### Scenario: The review reads the ranking

- **WHEN** the maintainer answers the review on its date
- **THEN** the ranking of the 90 days before gives the share of each row that is looked at

### Requirement: The catalogue stays within its subject

The catalogue SHALL NOT create or describe a declaration, a door or a relocation, SHALL NOT list the import edges to cut, and SHALL NOT describe the boundary check or how work is organised among contributors. It SHALL name no person, no host name and no detail of anyone's own machine. The document SHALL be at most 500 lines. The change that adds it SHALL change no file under `src/`.

#### Scenario: Looking for a declaration

- **WHEN** the tree is searched for `module.json` after this change
- **THEN** none is found

### Requirement: Shared answer rules have a row of their own

The catalogue SHALL hold the row `core/answers`, of the domain layer and tier 0, directly after `core/brain/policy`. It SHALL own the rules commands and tools share when they shape an answer: counts, cursors, progress, response shape and the limits of a model window. The relative order of the other rows SHALL NOT change.

#### Scenario: Who owns the response shape

- **WHEN** a contributor looks up the owner of `response-shape.ts`
- **THEN** the row `core/answers` gives it, and no entry unit or feature row does

#### Scenario: The order of the older rows

- **WHEN** the order check compares the rows with the recorded order
- **THEN** every older pair keeps its order, and the new row is the only addition

### Requirement: Every flat-root file has an owner

Each file of the two flat roots SHALL be claimed by a group of the row that owns its subject, wherever the file lies. Recording an owner SHALL move no file. The facade `createBrain` SHALL belong to `core/serving`, since an owner in the row of the configuration would tie every module it opens to the cycle of that row.

#### Scenario: A file without an owner

- **WHEN** a flat-root file matches no group
- **THEN** the test of the owners names the file and fails

#### Scenario: The cycle after the owners

- **WHEN** the cycle report runs once every owner is recorded
- **THEN** its members are policy, secrets, runtime and the store engine, as before
