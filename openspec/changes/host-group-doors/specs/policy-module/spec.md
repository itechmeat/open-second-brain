# Spec Delta

## ADDED Requirements

### Requirement: The setting reads serve the host modules

The group `settingReads` of the policy handle SHALL also hold the safe reader of the install settings and the reader of the vault configuration. Opening the group SHALL load no file more than before, and every member it had SHALL stay.

#### Scenario: The same results

- **WHEN** each new member is called beside the function of its owner, for a valid, a missing and a malformed configuration
- **THEN** the results and the errors are equal

#### Scenario: The group loads nothing new

- **WHEN** the group is opened on the base and after the change
- **THEN** the same files are loaded
