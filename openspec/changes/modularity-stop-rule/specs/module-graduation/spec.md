# Spec Delta

## ADDED Requirements

### Requirement: The planned work has a recorded end

The graduation page SHALL state the day the planned work ended and SHALL point to the record of its check. The record SHALL give for each of the nine conditions the command, the figure and whether it holds. It SHALL state the share of product changes both by owning row and by files inside a declared root, each with its floor, and SHALL NOT present the first as a share behind doors.

#### Scenario: Is the work over

- **WHEN** a contributor asks whether more modules are planned
- **THEN** the page gives the day of the end, and the record shows the figure of each condition

#### Scenario: A condition that does not hold

- **WHEN** one condition does not hold on the day of the check
- **THEN** the end is not recorded, and the change that owns the condition is repaired

#### Scenario: The strict share is below 80 percent

- **WHEN** 83 percent of the changes have an owner with a declaration and 68 percent lie inside a declared root
- **THEN** the record gives both figures and says that the first counts ownership

#### Scenario: A planned door has no room

- **WHEN** the change that owns a row measured that its door would add a file to a load point
- **THEN** the row stands among the rows without a door with that reason, and the expected number of declarations is lower by one

#### Scenario: A row is missing without a reason

- **WHEN** a row with a planned door is not declared and no measurement says why
- **THEN** the condition on the declarations does not hold

### Requirement: Old code moves only for a feature or a fix

After the end, a pull request that only moves, declares or re-routes existing code SHALL be opened only directly before a feature or a fix that needs it and that it names, or for a finding that opens the work again. An edit of a file SHALL NOT oblige anyone to move it. A relocation and a change of behaviour SHALL stay in separate pull requests.

#### Scenario: A fix in a flat-root file

- **WHEN** a fix edits a file that lies in a flat root
- **THEN** the page asks for no move, and the file may stay where it is

#### Scenario: A feature needs a file in its module

- **WHEN** a feature cannot be written without a file entering a module
- **THEN** the move goes into a pull request directly before it, which names the feature

#### Scenario: A shorter list as the aim

- **WHEN** a pull request has no other aim than to shorten a list or the baseline
- **THEN** the page gives no ground for it

### Requirement: Three findings open the work again

The page SHALL name exactly three findings that open the work again: two repaired faults within 90 days that came from going round the boundary of one row, a protocol of tier 2 without evidence, and a row the review names. Each SHALL open the work for the named row alone. The page SHALL say who decides each.

#### Scenario: A gate fails

- **WHEN** the boundary gate refuses a change
- **THEN** that change is corrected, and no work on modules is opened

#### Scenario: A second fault of one kind

- **WHEN** a second fault within 90 days came from an import that goes round the promise of the same row
- **THEN** the maintainer may order a door for that row and for no other

### Requirement: Rows without a door have a verdict

The page SHALL list each catalogue row below the entry units that has no declaration on the day of the check, with its figures and one of two verdicts: looked at on the review date, or no door. A row SHALL get a door only when it reaches the stated share of changes or of faults, no load point gains a file, and the door ends more exceptions than it adds or closes a protocol.

#### Scenario: A row that changes little

- **WHEN** a contributor proposes a door for `core/graph` because it would be cheap
- **THEN** the page answers with its share of the changes and its verdict

#### Scenario: A row that a later change creates

- **WHEN** a change of the plan has created `core/answers` without a door
- **THEN** the page lists it with its figures and the verdict that it gets no door

#### Scenario: A row that passes

- **WHEN** a row reaches the share, no load point gains a file, and its door ends more exceptions than it adds
- **THEN** the review names it, and it gets a change of its own

### Requirement: The review happens once

The page SHALL give one review date, 2027-03-31, its questions and who answers them. A review that names no row SHALL end the dates and SHALL set no new one. The review SHALL decide whether the restore of a snapshot gets a model or its row loses tier 2.

#### Scenario: No row passes

- **WHEN** no row reaches the stated share or number of faults on the review date
- **THEN** the table keeps its rows without a door and no further date is written
