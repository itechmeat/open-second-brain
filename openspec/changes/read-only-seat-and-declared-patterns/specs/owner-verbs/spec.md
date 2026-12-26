# Spec Delta: owner-verbs

## ADDED Requirements

### Requirement: Letting a program write again is the owner's word

`o2b install --target <program> --allow-writes --apply` and `o2b setup` with `--allow-writes` and `--apply` SHALL be among the owner's commands. The same commands without `--apply`, and `--read-only`, SHALL be free to anybody. `--allow-writes` and `--read-only` together SHALL end with exit code 2.

#### Scenario: An agent's shell

- **WHEN** an agent runs it with `--apply`
- **THEN** it is refused as the owner's commands are, and nothing is written

#### Scenario: The plan

- **WHEN** an agent runs it without `--apply`
- **THEN** the plan is shown

### Requirement: The list of patterns is the owner's

`o2b brain redaction add` and `o2b brain redaction remove` SHALL be among the owner's commands. `list` and `check` SHALL be free to anybody at the machine.

#### Scenario: An agent adds an exception

- **WHEN** an agent runs `o2b brain redaction add "acme*" --except "acme*"`
- **THEN** it is refused and the list is as before

#### Scenario: An agent removes a pattern

- **WHEN** an agent runs `o2b brain redaction remove 1`
- **THEN** it is refused and the list is as before
