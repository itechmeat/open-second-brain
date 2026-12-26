# Spec Delta

## MODIFIED Requirements

### Requirement: The verb's writes are the owner's

Every writing subcommand of `o2b brain pulse` SHALL write with human authority, except in a child session, where it is refused `child-session`. The program SHALL refuse a call that shows no sign of the owner (`owner-verbs`), so no run is given agent authority. An agent's shell run of one SHALL also be denied by the pre-tool hook where that hook sees it written out (`pulse-session`), and SHALL be a rule in the instructions everywhere.

#### Scenario: The owner's terminal
- **WHEN** the owner runs `o2b brain pulse withdraw 12` in a terminal where `OPEN_SECOND_BRAIN_SESSION_ROLE` is not `child`
- **THEN** item `12` is `withdrawn` with human authority

#### Scenario: An agent's shell
- **WHEN** an agent's shell with no terminal runs the same command against a brain that is not scratch
- **THEN** it exits 1 with reason `owner-only`, and no record is written
