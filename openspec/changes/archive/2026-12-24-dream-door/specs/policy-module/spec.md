# Spec Delta

## ADDED Requirements

### Requirement: The policy handle has a read group for the daily pass

The policy handle SHALL have the further group `dreamSettings`, which holds `loadBrainConfig` and `resolveGuardrails`. `resolveGuardrails` is new on the handle. The door SHALL export its type `PolicyDreamSettingsGroup`. Every member the handle had before SHALL stay in its group. The method SHALL import only files that a daily pass loaded before the group existed.

#### Scenario: A pass reads its settings

- **WHEN** a caller loads the group `dreamSettings` in a fresh process
- **THEN** the settings writer, the permission ledger and the freeze writer are not loaded for it

#### Scenario: The same answer

- **WHEN** a brain is read through the group and through the function its file declares
- **THEN** both return an equal configuration, and an unreadable document raises the same error

#### Scenario: The handle is closed

- **WHEN** a function of the group is called after `close()`
- **THEN** it is refused as every member of the handle is
