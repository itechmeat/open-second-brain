# caller-doors Specification

## Purpose

The commands, the tool servers, the hooks and the OpenClaw plugin of Open Second Brain take what they need of a declared module from its door. An import of an inner file that stays is recorded with its reason, and no such exchange makes a route load more files than its recorded number.

## Requirements

### Requirement: Types come from the door

A caller SHALL take a type of a declared module from the door of that module. An import of a type loads no file, so no edge of that kind SHALL stay recorded for want of room.

#### Scenario: A tool that needs a type

- **WHEN** a tool needs a type that a declared module declares in an inner file
- **THEN** the door exports the type and the tool imports it there

### Requirement: A name for the callers keeps its conditions

A door that offers a name to the callers SHALL keep the reach, trust, lane and privacy conditions the inner operation had, and SHALL ask the caller for them instead of filling in a default. An error class and a function that marks text as untrusted SHALL have one declaration on every path.

#### Scenario: An operation that needs a reach

- **WHEN** a tool takes through the door an operation whose inner form is given a reach
- **THEN** the door asks for the reach, and leaving it out is refused by the type check

#### Scenario: An error caught by class

- **WHEN** an operation behind the door throws a refusal and the command catches it by its class from the door
- **THEN** the catch matches and the text and code of the refusal are as before

### Requirement: A recorded inner edge of a caller has a reason

`boundaries/callers/reasons.jsonl` SHALL hold for a recorded inner edge of a caller one of the reasons `room`, `at-load`, `sync`, `condition` and `shim`, and for `room` the route concerned and whether its figure is `measured` or `computed`. `measured` SHALL mean that the edge was turned to the door and its route counted; `computed` SHALL mean that the files of the door were counted which the caller does not load on its own way, so a route that opens the door in another branch can still show room. `at-load` SHALL mean that code that runs while the caller is loaded uses the name, or that the file is imported only for what it does when it loads. `sync` SHALL mean that a function that no asynchronous function encloses uses the name. The gate SHALL refuse an unknown reason, a line without its edge, an `at-load` or `sync` whose caller has no such use, and a `room` whose route is no file of the tree. The report SHALL count the edges per reason and those without one, and SHALL NOT fail for the latter.

#### Scenario: An edge ends

- **WHEN** a command turns from an inner file to the door
- **THEN** the line of that edge is stale until the update removes it

#### Scenario: A synchronous function becomes asynchronous

- **WHEN** the only synchronous function that used the name becomes asynchronous
- **THEN** the line `sync` of the edge is stale until the update removes it, and the edge has no reason until it is turned to the door or gets another one

#### Scenario: A route is renamed

- **WHEN** a line `room` names a route whose file is gone
- **THEN** the gate refuses the line until it names a file of the tree or the update removes it

#### Scenario: Asking why an exception exists

- **WHEN** a maintainer reads the JSON form of the report
- **THEN** it gives the number of inner edges per reason and the number without a reason

### Requirement: Loads can be held to recorded numbers

The comparison of loads SHALL accept a file with a number for each load point and each route of a caller, and SHALL report every one that loads more files than its number. A load point or route without a number SHALL NOT grow against the saved tree.

#### Scenario: A door that costs too much

- **WHEN** a route has lost two forwarding files and gains three files of a door
- **THEN** the comparison names the route, its number and the present count

#### Scenario: An even exchange

- **WHEN** a route has lost two forwarding files and gains the two files of a door
- **THEN** the comparison by number has no finding

### Requirement: Every shipped importer of the core is a caller

Each TypeScript file of an entry unit, of `hooks` and of `plugins` SHALL be a caller, and the entry units SHALL be derived from the directories under `src/`, not from a list of names. Tests and development scripts SHALL be no callers. A caller SHALL NOT import a code file of `scripts`, `tests` or, from outside it, `plugins`, and an entry unit SHALL NOT have the name of another caller.

#### Scenario: A new entry point

- **WHEN** a new directory directly under `src/` holds a file that takes a name of a flat-root file
- **THEN** the gate fails, because the new caller has an empty list

#### Scenario: Through a development script

- **WHEN** a command imports a file under `scripts/`
- **THEN** the gate fails and names the import

### Requirement: The gate reads every shipped code file

A code file under `src`, `hooks` or `plugins` whose name does not end in `.ts` SHALL be refused, since the gate does not read it.

#### Scenario: A code file with another ending

- **WHEN** a listed file forwards a name through a new `.mts` file
- **THEN** the gate fails and names the `.mts` file

#### Scenario: A data file

- **WHEN** a new `.json` file lies in an entry unit
- **THEN** the gate passes

### Requirement: A name counts for the file that declares it

The target of an import SHALL be the file that declares the name, found by following re-exports, shims, names imported and exported again, and declarations that only stand for an imported name. The search SHALL stop at the last file before a declared module. An import of a whole file SHALL count for that file and for each undeclared file that declares a name it forwards.

#### Scenario: A listed file becomes a relay

- **WHEN** a listed file starts to forward a name of an unlisted flat-root file and a command takes that name
- **THEN** the gate fails and names the declaring file

#### Scenario: A forwarding file goes

- **WHEN** a command takes the same name from the declaring file instead of the forwarding one
- **THEN** no list changes and the gate passes

#### Scenario: One name forwarded twice

- **WHEN** a file forwards a name of a listed file under two names through a file that only passes it on, and a command imports it as a whole
- **THEN** the gate names neither of the forwarding files

#### Scenario: A constant that is an imported name

- **WHEN** an undeclared file sets an exported constant to a name of an unlisted flat-root file and a command takes the constant
- **THEN** the gate fails and names the declaring file

### Requirement: Loads that cannot be followed are recorded

A `require` of a literal relative path in a caller SHALL be judged like an import, and one that reaches past the door of a declared module SHALL be refused. Every loading form and every `import()` without a literal text SHALL be counted per file and form. A `require` whose path is computed, and a use of `require` or `createRequire` other than a plain call, SHALL each be a form of its own. The counts SHALL be recorded once, and the gate SHALL refuse a higher count and a form in another file.

#### Scenario: A hidden load in a hook

- **WHEN** a hook gains a `require` of an unlisted flat-root file
- **THEN** the gate fails for the target and for the form

#### Scenario: A computed path

- **WHEN** a command gains an `import()` whose path is put together at run time
- **THEN** the gate fails and names the file

#### Scenario: A recorded require becomes a computed one

- **WHEN** a hook with one recorded `require` puts its path together at run time
- **THEN** the gate fails for the new form

#### Scenario: A recorded require turns to an inner file

- **WHEN** a hook with one recorded `require` names an inner file of a declared module instead
- **THEN** the gate fails and names the door to import

#### Scenario: A recorded require stays

- **WHEN** a hook with one recorded `require` names another file that a caller may take
- **THEN** the gate passes

#### Scenario: Another name for require

- **WHEN** a hook sets a constant to `require` and calls the constant
- **THEN** the gate fails and names the file

### Requirement: A recorded count moves only with the whole file

The update with a base SHALL move a recorded count to a new path when the old file is gone and exactly one file the base lacks, of the same caller, holds the same form with the same count. The gate with the base SHALL accept that line and no other new one. For a count that does not move so, the finding SHALL say that it is bound to the recorded path.

#### Scenario: A hook with a recorded require moves

- **WHEN** a hook with two recorded `require` moves to a new path and the update runs with the base
- **THEN** the line names the new path and the gate passes

#### Scenario: A split

- **WHEN** a hook with two recorded `require` is replaced by two new files with one each
- **THEN** the gate fails for both, before and after the update, and says that the count is bound to the recorded path

#### Scenario: A copy

- **WHEN** a new hook repeats the `require` of a recorded one that stays
- **THEN** the update adds no line and the gate fails

### Requirement: A caller does not reach the core through another caller

The edges from `hooks` and `plugins` to files of entry units, and from entry units to files of `hooks`, SHALL be recorded once, and the gate SHALL refuse a new one.

#### Scenario: A hook borrows from a command

- **WHEN** a hook starts to import a file of `src/cli`
- **THEN** the gate fails and names the edge

#### Scenario: A command borrows from a hook

- **WHEN** a command starts to import another file of `hooks`
- **THEN** the gate fails and names the edge

### Requirement: A caller takes from the flat roots only what its list holds

`boundaries/callers/<caller>.txt` SHALL hold the flat-root files whose names the caller takes, one path per line, sorted, each once. The gate SHALL refuse a target the list lacks and, with a base that has the line `callers flat-roots`, a line the base lacks. A line whose target the caller no longer takes SHALL be stale. The first update SHALL record the lists and that line; later ones SHALL only remove. A finding SHALL say what to do next.

#### Scenario: A new command uses a listed file

- **WHEN** a new command takes a name from the configuration file, which the list of `cli` holds
- **THEN** the gate passes and no list changes

#### Scenario: A list of another caller

- **WHEN** a hook takes a name of a flat-root file that only the list of `mcp` holds
- **THEN** the gate fails

#### Scenario: A line written by hand

- **WHEN** a change takes a name of an unlisted file and writes its line
- **THEN** the gate with the base fails and names the line as grown

#### Scenario: The last import goes

- **WHEN** the last command that takes a name of a listed file turns to a door
- **THEN** the gate reports the line as stale until the update removes it

### Requirement: The report states how far the callers are

The report SHALL give for each caller its edges to doors, to inner files and to shims per module, the undeclared targets and the edges to them, in flat roots and units apart, the targets per owner and without one, the loads that cannot be followed and the edges to other callers. It SHALL say for each scope whether its lists are recorded. It SHALL stay no gate.

#### Scenario: Growth behind an equal list

- **WHEN** a new command takes a name from a listed file
- **THEN** the number of edges of `cli` rises by one and the number of targets does not

#### Scenario: A graduated module

- **WHEN** a maintainer asks who still reaches past the door of one module
- **THEN** the key `callers` of the JSON form gives the edges of each caller to that module
