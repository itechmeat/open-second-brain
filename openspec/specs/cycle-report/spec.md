# cycle-report Specification

## Purpose

The report of the cycles in the import graph of the source tree of Open Second Brain, with the import edges proposed for cutting, and the tracked list of those edges that the boundaries gate holds to the tree and that only shrinks.

## Requirements

### Requirement: The members of every cycle are printed

The program SHALL offer a form, `bun run boundaries:cycles`, as text and, with `--json`, as JSON, that prints the members of every cycle among files, among units with and without the flat roots, and among the planned modules of `docs/module-catalogue.json`, for each of the three edge sets. It SHALL be no gate: no cycle and no proposal changes its exit code.

The form SHALL exit 1 on extraction or catalogue errors and 2 for invalid arguments.

#### Scenario: Invalid input or usage

- **WHEN** a catalogue cannot be read or extraction fails
- **THEN** the command exits 1, while an unsupported flag such as `--base` gives exit 2

#### Scenario: The JSON form

- **WHEN** `bun run boundaries:cycles -- --json` runs
- **THEN** stdout holds one JSON object whose cycle keys list the members of each cycle in sorted order

#### Scenario: A tree with cycles

- **WHEN** the form runs on a tree that holds cycles
- **THEN** it prints them and exits with code 0

### Requirement: Proposals follow the planned order and the kinds of an edge

The first catalogue row matching a non-flat unit by `name` or `units`, or a flat-root file by `groups`, SHALL assign the file. Module proposals SHALL be edges from earlier to later modules in one `all` cycle. File proposals SHALL be exactly the edges in `runTime` without a value kind whose ends share a run-time file cycle. Each proposal SHALL name the resolved file edge and its narrowest edge set.

#### Scenario: A planned destination with no feeding units

- **WHEN** a listed endpoint moves into the planned module directory with an empty `units` array and no earlier matching row
- **THEN** the endpoint remains assigned and its continuing proposal can follow the move

#### Scenario: A type-only chord

- **WHEN** a pure type edge joins two members of a run-time file cycle
- **THEN** the edge has no file proposal even if it qualifies at module level

#### Scenario: An edge with the order

- **WHEN** a file of a later module imports a file of an earlier module inside a cycle
- **THEN** that edge is not proposed at module level

#### Scenario: A type-only edge against the order

- **WHEN** the only import between two files against the order within a planned-module cycle is a whole statement `import type`
- **THEN** it is proposed at module level and labelled with the edge set `all`

#### Scenario: A lazy import that closes a file cycle

- **WHEN** two files import each other, one of them only by a dynamic `import()`
- **THEN** the dynamic edge is proposed at file level and labelled `runTime`, and the value edge is not

#### Scenario: A file without a planned module

- **WHEN** an edge has an end in a flat-root file that no group of the catalogue claims
- **THEN** it is no proposal at module level, and the number of unassigned files is reported

### Requirement: Proposals do not depend on how cycles are found

The proposals SHALL be sorted by level, edge set, importing file and target, SHALL be the same bytes whatever order the files and edges of the graph are given in, and the proposals of one cycle SHALL not change when another cycle that shares no member with it appears, changes or ends.

#### Scenario: An unrelated cycle appears

- **WHEN** a cycle among other modules and other files is added to the tree
- **THEN** every earlier proposal line is present byte for byte and in the same relative order

#### Scenario: Another traversal order

- **WHEN** the proposals are computed from the same graph with its files and edges in reverse order
- **THEN** the output is the same bytes

### Requirement: The cut list is made once and only shrinks

Without the `cuts` line in `boundaries/recorded.txt`, check SHALL report unrecorded and update SHALL add the line and list all proposals in `boundaries/cycle-cuts.jsonl`. Later updates SHALL only remove, relabel or transfer entries using the gate's deterministic maximum one-to-one edge matching per level. Against a base with `cuts`, check SHALL reject a missing line or an added identity without a matched predecessor as grown.

#### Scenario: Repeating the initial recording

- **WHEN** a change removes the recorded line and runs update with a new proposal
- **THEN** checking against the base fails for the added identity even after the line is restored

#### Scenario: The list empties

- **WHEN** the last listed edge ceases to qualify
- **THEN** update deletes the file and retains the recording line

#### Scenario: A new import inside a cycle

- **WHEN** a change adds an import that would be proposed, after the list was made
- **THEN** the update adds no line, the gate passes, and the form reports one proposal that is not listed

#### Scenario: A line added by hand

- **WHEN** a change writes a new entry into the list
- **THEN** the gate with the base fails and names the entry as grown

#### Scenario: A file of a listed edge moves

- **WHEN** a file at one end of a listed edge is moved to a path the base did not hold and the update runs with the base
- **THEN** the entry names the new path and the gate with the base passes

### Requirement: The gate holds every entry to the tree

The gate SHALL fail on an entry of the cut list that is no proposal of the tree, the edge that no longer exists included, on an entry whose label is not the narrowest edge set of its edge, and on a list outside the canonical format after CRLF normalisation. Each line SHALL hold one proposal with keys `level`, `set`, `from`, `to` in that order. Identity SHALL consist of level and endpoints.

#### Scenario: A listed import is removed

- **WHEN** a change removes an import the list names and leaves the line
- **THEN** the gate fails with a stale finding that names the edge, until the update removes the line

#### Scenario: The cycle ends

- **WHEN** the last edge that closed a cycle of planned modules is removed
- **THEN** every remaining entry of that cycle is stale

#### Scenario: Lines out of order

- **WHEN** the lines of the list are not in sorted order
- **THEN** the gate fails with a malformed finding and the update restores the order

### Requirement: The report counts the cuts

The report form SHALL state the number of listed entries, per level and in total, and the number of proposals that are not listed, under a higher schema number.

#### Scenario: A cut is made

- **WHEN** a listed import and its line are removed
- **THEN** the listed total of the report falls by one
