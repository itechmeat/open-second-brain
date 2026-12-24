# Spec Delta

## MODIFIED Requirements

### Requirement: Imports of declared modules go through their doors

For every path of the sweep's scope list, an outside statement that the door can serve SHALL import the door, not the shim, inner file or named forwarder. A statement SHALL keep its old import only for a recorded reason: a test edge to an inner file recorded in the baseline, a form the door cannot serve, a declaration that would have to change, a direction fault, a withheld name, a change of what loads, or a cycle.

#### Scenario: A servable import comes back

- **WHEN** a change adds a source import of an inner kernel file whose names the door forwards
- **THEN** the door preview lists the statement for retargeting and the boundary gate rejects the new edge

#### Scenario: The default clock stays where it was

- **WHEN** an existing caller of `isoSecond` imports it from the paths door instead of its old path
- **THEN** the binding is the same one, the call without an argument still uses the current instant, and an invalid date gives the same result as before

### Requirement: A retained forwarding path is named and dated

Every shim and forwarder of the scope list that stays SHALL have exactly one row in the register `docs/modules/forwarding-paths.md`, and inner files SHALL have none. A row SHALL record the path, its kind, every reason that keeps it, the importer count across both graph lists, the details its reasons need, the date it was recorded and its end condition. A mixed forwarder SHALL have a row while it forwards a name from the door.

#### Scenario: Withheld names keep a shim

- **WHEN** every remaining importer of a shim requests a name the door does not export
- **THEN** the shim stays, and its row gives `withheld` with the importer count, the names, the date and the end condition
