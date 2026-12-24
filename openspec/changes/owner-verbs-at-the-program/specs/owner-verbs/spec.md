# Spec Delta

## ADDED Requirements

### Requirement: The program checks who runs an owner's verb

An owner's verb SHALL run only when one of standard input, output and error is a terminal and the environment holds no name of an agent's shell call, or when the call states `--as-owner`, or when the brain of the call is a scratch brain. Every other call SHALL exit 1 with reason `owner-only`, write nothing, and name what an agent does instead and how the owner states the call. This SHALL hold on every host, with or without its hooks.

#### Scenario: A wrapper with computed words

- **WHEN** an agent's shell with no terminal runs `run() { o2b "$@"; }; run brain pulse done 5` against the real brain
- **THEN** the program exits 1 with reason `owner-only`, and the item is unchanged

#### Scenario: A script file

- **WHEN** an agent runs a script file that holds `o2b brain settings set repairs.off all`
- **THEN** the program exits 1 with reason `owner-only`, and the setting is unchanged

#### Scenario: A stripped environment

- **WHEN** the verb is run with an empty environment and no terminal
- **THEN** it is refused the same way

#### Scenario: An agent's call with a terminal

- **WHEN** a host gives an agent's shell call a terminal and sets its name in the environment
- **THEN** the verb is refused

#### Scenario: The owner's terminal

- **WHEN** the owner runs the verb in a terminal, with its output piped or not
- **THEN** it runs as before, with no question

#### Scenario: Another verb

- **WHEN** an agent runs `o2b brain pulse list` or `o2b brain settings set` of a setting that is not the owner's
- **THEN** it runs as before

### Requirement: The owner states a call that has no terminal

`--as-owner` before any `--` SHALL let an owner's verb run without a terminal. It SHALL be a flag of the call only; no variable and no setting SHALL stand for it. A command that is no owner's verb SHALL refuse it as an unknown flag. A child session SHALL stay refused with it.

#### Scenario: A timer

- **WHEN** a timer of the owner runs `o2b brain pulse order web api --as-owner`
- **THEN** the order is written with human authority

#### Scenario: The word as an operand

- **WHEN** a call with no terminal is `o2b brain pulse name web -- --as-owner`
- **THEN** the word is the name and not the statement, and the call is refused

#### Scenario: A child session

- **WHEN** `OPEN_SECOND_BRAIN_SESSION_ROLE` is `child` and a write of `o2b brain pulse` states `--as-owner`
- **THEN** it is refused `child-session`

### Requirement: A scratch brain needs no statement

A brain SHALL count as scratch when its store and its vault, when it has one, both lie in a temporary folder of the machine after links are resolved, or when the configuration file of the call holds `scratch_brain: true` and is not the account's default file. A temporary folder that contains the account's home folder SHALL NOT count.

#### Scenario: A test

- **WHEN** a test runs an owner's verb with no terminal against a brain in the system's temporary folder
- **THEN** it runs

#### Scenario: A temporary configuration for the real vault

- **WHEN** a configuration file in a temporary folder names a vault outside it
- **THEN** the brain is not scratch, and the verb is refused

#### Scenario: A second real brain

- **WHEN** the environment names another configuration than the default one, without `scratch_brain`, and its vault lies outside the temporary folders
- **THEN** the brain is not scratch

#### Scenario: The mark in the default file

- **WHEN** the account's default configuration holds `scratch_brain: true`
- **THEN** the mark is ignored

### Requirement: One table names the owner's verbs

The program and the pre-tool hook SHALL take the owner's verbs from one table and one function that reads it. Adding a verb SHALL be one entry. The check SHALL add no file to what a command or a hook loads.

#### Scenario: Every entry is enforced

- **WHEN** each entry of the table is run through the program with no terminal and no statement, and given to the hook written out
- **THEN** both refuse it, and the store is unchanged
