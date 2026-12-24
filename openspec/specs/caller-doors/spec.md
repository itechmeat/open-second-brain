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
