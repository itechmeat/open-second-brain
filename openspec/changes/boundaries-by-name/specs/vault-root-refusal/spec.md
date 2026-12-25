# Spec Delta: vault-root-refusal

## Purpose

The folders that are never meant as a vault: everything, the system, the whole home folder, and keys.

## ADDED Requirements

### Requirement: Some folders are refused as a vault, a source or a project

A file system root, a top system folder, the home folder itself and a folder that holds keys, with all below it, SHALL be refused by name wherever a user chooses a vault, a source or a project that is kept: by a command that creates a brain, sets up a host, or adds a profile, a source or a project link. The refusal SHALL say which of these it is and name a way out. Nothing SHALL be written.

#### Scenario: The home folder

- **WHEN** `o2b init --vault ~` runs on a machine without a brain there
- **THEN** it is refused, no store and no configuration is written, and the message proposes a folder inside

#### Scenario: A tilde no shell has expanded

- **WHEN** `o2b init --vault=~` hands the program the character itself
- **THEN** it is read as the home folder and refused

#### Scenario: A tilde before a folder inside

- **WHEN** `o2b init --vault=~/notes` hands the program the character itself
- **THEN** the vault is `notes` in the home folder, for the check and for the command

#### Scenario: A profile named by a relative path

- **WHEN** `o2b vault profile create work .` runs in a folder that may be a vault
- **THEN** the profile keeps the full path, so it names the same folder wherever a command runs later

#### Scenario: A folder inside

- **WHEN** `o2b init --vault ~/notes` runs
- **THEN** it works as before

#### Scenario: A link to the home folder

- **WHEN** the path given is a link to the home folder
- **THEN** it is refused

#### Scenario: A folder of a container

- **WHEN** `/vault`, `/data`, `/srv/notes` or `/mnt/notes` is given
- **THEN** it is accepted

#### Scenario: The questions of the interactive setup

- **WHEN** the home folder holds an Obsidian vault and `o2b init --interactive` asks for the vault
- **THEN** the home folder is not offered, and when it is typed the refusal is shown and the question is asked again

#### Scenario: A tilde typed as the answer

- **WHEN** `~/notes` is typed there and a `Brain/` folder lies in it
- **THEN** the vault is the folder `notes` in the home folder and the setup offers what fits a brain that is there

### Requirement: A command that only works on a vault goes on

A command that is given such a folder with `--vault` and does not keep it, the server included, SHALL go on with the output and the exit code it has for any other folder. When it takes the flag through the shared rule and the folder is not known as a vault, it SHALL write one line on stderr that says what the folder is and names a better one.

#### Scenario: A store elsewhere and a server that names the home folder

- **WHEN** `o2b init` ran without a vault, the store lies outside the home folder, and a host starts `o2b mcp --vault` with the home folder
- **THEN** the server starts and writes one line of warning on stderr

#### Scenario: A scheduled note

- **WHEN** `o2b brain note` runs on that machine with `--vault` and the home folder
- **THEN** the note is written, the exit code is 0, and stderr holds one line of warning

#### Scenario: A token for a server that runs

- **WHEN** `o2b mcp token mint` is given such a folder with `--vault`
- **THEN** the token is minted and stderr holds one line of warning

#### Scenario: Machine-readable output

- **WHEN** such a command is asked for JSON
- **THEN** stdout holds the JSON alone

### Requirement: A brain that exists keeps working

A folder that is a vault already SHALL be accepted without a warning on stderr although it is on the list: one that holds a store or a `Brain/` folder, and one this machine has as a vault in `VAULT_DIR`, its configuration, a profile, a linked project, or a present or earlier binding to a store. A project that is linked already SHALL be accepted when it is linked again. Doctor SHALL warn about it and say how to move it.

#### Scenario: A vault in the home folder from before

- **WHEN** an installed program starts its server with `--vault` and such a home folder
- **THEN** the server starts, and doctor shows the warning `vault-root-broad`

#### Scenario: A store outside the vault

- **WHEN** the home folder is this machine's configured vault and its store lies in another folder
- **THEN** a command with `--vault` and the home folder runs as before
