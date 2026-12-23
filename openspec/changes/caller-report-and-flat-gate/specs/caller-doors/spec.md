# Spec Delta

## ADDED Requirements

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
