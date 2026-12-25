# Spec Delta: owner-verbs

## ADDED Requirements

### Requirement: An agent's record does not count for an owner's setting

The fold of the settings SHALL ignore a record of any authority but the owner's for every setting only the owner sets, and for a whole block that holds one, in every order of the records. `guardrails.ambient_writeback` and `dream.apply_drafts` SHALL be excepted, because released versions let agents set them.

#### Scenario: No record of the owner

- **WHEN** the only record for `vault.ignore_paths` is one of agent authority
- **THEN** the default holds

#### Scenario: A record of a whole block

- **WHEN** the only record is one of agent authority for `brain.vault` with a list of its own under `ignore_paths`
- **THEN** the default holds

#### Scenario: A record of the owner beside it

- **WHEN** an owner's record and a later record of agent authority exist for the same setting
- **THEN** the owner's value holds in every order of the two

#### Scenario: A stricter value from before

- **WHEN** an agent set `dream.apply_drafts` to `review` with a released version
- **THEN** the value holds
