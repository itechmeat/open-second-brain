# pulse-trigger Specification Delta

## ADDED Requirements

### Requirement: A change names its project's display name

Each change of `changes` and each line change of `line_changes` SHALL carry `project_name` beside `project`: the display name in force for that project in the rebuild that built the document, or `null` when none is set, for an old group and for "Outside projects". Every other field, the ops reported and their precedence, and the archival contract SHALL be as before this field, and the changelog SHALL name `project_name` for an operator's `pulse_command`.

#### Scenario: One raise
- **WHEN** an agent raises item `al14`, a blocked question in project `alpha`, which has no display name, on a machine with a command
- **THEN** the change carries `project` `alpha` and `project_name` `null`, and every other field is what it was before this change

#### Scenario: A named project
- **WHEN** the display name `My App` is set for the project of key `my-app`, an item of it is answered and a session of it writes its lines
- **THEN** the `answered` change carries `project` `my-app` and `project_name` `My App`, and the line change carries the same pair

#### Scenario: An archive with no record
- **WHEN** the retention of an item of the named project `my-app` ends with no record
- **THEN** the `archived` change carries `id` `null`, the fixed sentence, `project` `my-app` and `project_name` `My App`, and nothing else of it differs from the change without a name

#### Scenario: Changes of an adoption by the owner
- **WHEN** the owner binds the 2.2.0 group `zz` to `my-app`, named `My App`, with `adopt`
- **THEN** every change the rebuild reports for the items of `zz` carries `project` `my-app` and `project_name` `My App`, and the changes reported are those the diff reports for any adoption

#### Scenario: Named in the changelog
- **WHEN** the release notes of 2.3.1 are read
- **THEN** they name the added `project_name` as a change for an operator's `pulse_command`

### Requirement: A queue an earlier release left gets the display name at delivery

A change or a line change of a queue release 2.3.0 wrote (schema 2, no `project_name`), also one a rebuild of this release queued behind, SHALL get `project_name` when it is dispatched: the display name the snapshot read for the delivery shows for its project, or `null` when the project has none or names no project of the board.

#### Scenario: A queue release 2.3.0 left
- **WHEN** a machine updated from 2.3.0 holds that release's queue of a raise of `my-app`, named `My App` since, a raise of `alpha` and the work lines of `my-app` and of a project the board no longer holds, and the dispatcher delivers it
- **THEN** the raise of `my-app` and its line change carry `project_name` `My App`, the raise of `alpha` and the other line change carry `null`, and a change a rebuild queued behind them carries its own
