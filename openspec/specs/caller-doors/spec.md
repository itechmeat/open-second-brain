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

`boundaries/callers/<caller>.txt` SHALL hold the flat-root files whose names the caller takes, one path per line, sorted, each once. The gate SHALL refuse a target the list lacks and, with a base that has the line `callers flat-roots`, a line the base lacks, unless a requirement below accepts it. A line whose target the caller no longer takes SHALL be stale. The first update SHALL record the lists and that line; later ones SHALL add only accepted lines. A finding SHALL say what to do next.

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

### Requirement: The lists cover every undeclared file

With the line `callers units` in `boundaries/recorded.txt`, the list of a caller SHALL also hold the files of undeclared units whose names the caller takes, and the gate SHALL refuse such a target that the list lacks. The first update SHALL record these files and that line, and SHALL NOT add a flat-root file.

#### Scenario: A new command reaches an unlisted file

- **WHEN** a command takes a name declared in a file of an undeclared unit that the list of `cli` does not hold
- **THEN** the gate fails and names the command, the file and the row that owns it

#### Scenario: A flat file slips into the recording

- **WHEN** the change that records the units also gives a command an unlisted flat-root file
- **THEN** the gate fails for the flat file

#### Scenario: A module is declared

- **WHEN** the unit of a listed file is declared as a module
- **THEN** the line ends, and the old imports past the new door are recorded one by one under D1

### Requirement: A listed file is succeeded by names

A line the base lacks SHALL be accepted as a successor only when its path did not exist in the base and each name the caller takes from it was declared in the base by a file on the list of that caller that is gone or no longer declares it. An import of the whole file SHALL need this for every name the file declares, and SHALL be refused when the file declares none. A shared file name, a shared owner or a plan SHALL NOT be enough.

#### Scenario: A file is deleted and an unrelated one added

- **WHEN** a change deletes a listed file and a command takes a name from a new file of another subject
- **THEN** the gate with the base fails and names the new file

#### Scenario: A flat file is cut into a unit

- **WHEN** a part of a listed flat-root file moves to a new file of an undeclared unit and a command follows it
- **THEN** the update lists the new file and the gate with the base passes

#### Scenario: A move under another name

- **WHEN** a listed file moves to a new path with another file name and declares the same names
- **THEN** the line follows without a plan

#### Scenario: A name that is new

- **WHEN** a command also takes from the new file a name no listed file declared
- **THEN** the gate with the base fails and names it

#### Scenario: The whole new file

- **WHEN** a tool imports the new file as a namespace and the file declares one name without an origin
- **THEN** the gate with the base fails

#### Scenario: A new file without a name

- **WHEN** a hook imports a new unlisted file only for what it does when it loads, and the file declares no name
- **THEN** the gate with the base fails and says that nothing shows its origin

### Requirement: A declaration records only what a caller took before

With a base that holds the line `callers units`, an entry of D1 that a declaration records for a caller SHALL be accepted only when the caller file is unchanged, when the edge inherits an entry of the base, or when the same caller file took the same names in the base from a file on its list that is the same file, is gone or no longer declares them. A caller file that is new or renamed SHALL count as new.

#### Scenario: A new import hidden in a declaration

- **WHEN** one change declares a module and a command starts to import an inner file of it that another command used before
- **THEN** the gate with the base fails and names the import

#### Scenario: A renamed command

- **WHEN** a declaring change also renames a command that imports an inner file of the module
- **THEN** the gate with the base fails and asks for the move in a change of its own

#### Scenario: A cut inside a declaring change

- **WHEN** a declaring change cuts a file and a command takes the same names from the new inner file
- **THEN** the entry is accepted

#### Scenario: A former shim

- **WHEN** a command took a name through a shim in the base and takes it from the inner file in the declaring change
- **THEN** the entry is accepted

### Requirement: A declaration can be reverted

A line the base lacks SHALL be accepted when the base held an entry under D1 or R4 of the same caller for that file, or when a change takes back the declaration of a module and the same caller files took the same names in the base, read as if the module had not been declared. A line that returns because the last import of a file was taken away earlier SHALL be refused.

#### Scenario: A declaration is taken back

- **WHEN** a change removes the declaration of a module and the commands that reached inside still do
- **THEN** their targets return to the lists and the gate with the base passes

#### Scenario: A caller that went through the door

- **WHEN** a change removes the declaration of a module whose door a command used, and the command takes the same names
- **THEN** the files that declare them return to the list and the gate with the base passes

#### Scenario: A new import hidden in a revert

- **WHEN** a change removes the declaration of a module, and a command also takes a name no command took before from a file of it for which the base held no entry of a command
- **THEN** the gate with the base fails and names it

#### Scenario: An import comes back

- **WHEN** a revert brings back an import whose line or entry the base has lost
- **THEN** the gate with the base fails and names it

### Requirement: A revert opens no other file

While a declaration is taken back, a file that existed in the base SHALL be accounted for only by names taken from that same file, and a file that declares no name only by itself. A change that also declares a module SHALL NOT count as taking a declaration back.

#### Scenario: A name moved into an existing file during a revert

- **WHEN** a change removes the declaration of a module, moves a name into another file that existed in the base and is on no list, and a command follows it
- **THEN** the gate with the base fails and names that file

#### Scenario: A module gets another path

- **WHEN** a change moves a declared module to another path and a command takes a name that left it from a new undeclared file
- **THEN** the gate with the base fails and names that file
