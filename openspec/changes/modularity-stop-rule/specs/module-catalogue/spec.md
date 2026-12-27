# Spec Delta

## MODIFIED Requirements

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
