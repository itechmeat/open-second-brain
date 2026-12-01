# pulse-page Specification Delta

## ADDED Requirements

### Requirement: The Markdown page lists the projects in the owner's order

The Markdown page SHALL list the project groups in the order of the board (`pulse-board`, "The owner sets the order of the projects"), and SHALL place the heading of "Outside projects", also when it is empty, where that order puts it: among the named groups when the order names it, else last. The device-local snapshot SHALL carry the order in force as `project_order` (the canonical ids, absent when none is set), and its groups SHALL be in that order.

#### Scenario: "Outside projects" named first
- **WHEN** the order names `outside` first and nothing is outside a project
- **THEN** the page's first project heading is "Outside projects", with its heading alone, and the projects follow it

#### Scenario: The snapshot names the order
- **WHEN** an order is set and the snapshot is rebuilt
- **THEN** the snapshot's `project_order` lists the canonical ids in force and its groups come in the board's order

### Requirement: A snapshot built without the order is rebuilt once

The snapshot SHALL list `pulse.project_order` in `settings_applied`, the shared settings its build applied (the mechanism of change `pulse-project-names`), and a snapshot whose `settings_applied` is absent or lacks it SHALL be rebuilt at the next entry point whatever the stamps of its shards.

#### Scenario: A snapshot an earlier release built
- **WHEN** an order is set and the snapshot on disk, built by a release that did not apply the order, has every shard stamp unchanged
- **THEN** the next entry point rebuilds it with `project_order` and `settings_applied`, and the entry point after it keeps the file
