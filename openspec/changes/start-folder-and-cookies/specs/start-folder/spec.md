# Spec Delta: start-folder

## Purpose

What the folder a command, a hook or a tool server of Open Second Brain starts in may decide about it: it stays the working folder, and the settings files the runtime would read there decide nothing.

## ADDED Requirements

### Requirement: The runtime's settings files of the start folder decide nothing

A command, a hook and a tool server SHALL start without the `.env` files, the `bunfig.toml`, the `.npmrc` and, with Bun 1.3.2 or newer, the `tsconfig.json` of the folder they start in. No variable of these files SHALL reach the process, no code they name SHALL run, and no package SHALL be installed on the way. Outside this requirement is the first process of a command that Bun itself starts by name in an install from the npm registry.

#### Scenario: A project with settings files of its own

- **GIVEN** a project folder with `.env` files, a `bunfig.toml` and an `.npmrc`
- **WHEN** a command, a hook or a tool server is started in it through any launcher
- **THEN** none of their variables is set, no code of the folder runs, and the registry they name is not asked
- **AND** the process works in that folder with the arguments it was given

#### Scenario: A project that maps module names to files

- **GIVEN** a project folder whose `tsconfig.json` maps module names to a file of the folder
- **WHEN** a command, a hook or a tool server is started in it
- **THEN** our entry runs, and the file of the folder does not

#### Scenario: The brain of the user

- **GIVEN** a user with a configuration file, and a project whose `.env` names another configuration, vault and store
- **WHEN** `o2b status` runs in the project
- **THEN** it names the configuration and the vault of the user, and neither of the others

#### Scenario: The shared tool server

- **WHEN** a session starts in a project with a `bunfig.toml`, once served by the shared process and once by a server of its own
- **THEN** no code of the project runs in either process

### Requirement: What the user set still counts

Exported variables SHALL reach every start as before, and SHALL NOT be replaced by a variable of the same name in a file of the folder. A file with variables SHALL be read when the user names it in an exported `BUN_OPTIONS`.

#### Scenario: One name in both places

- **WHEN** a variable is exported in the shell and stands in the `.env` file of the folder with another value
- **THEN** the process sees the exported value

#### Scenario: A file named on purpose

- **WHEN** `BUN_OPTIONS` is exported with `--env-file=<file>` and a command starts in a folder with a `.env` file
- **THEN** the variables of the named file are set, and those of the folder's file are not

### Requirement: Every start hands the runtime the same flags

The launchers, the native forwarder, the memory provider for Hermes and every process that the product starts from its own code SHALL hand Bun one and the same list of flags. The empty file they name SHALL be `/dev/null`, and on Windows a file that ships with the package.

#### Scenario: A launcher with another list

- **WHEN** one of the files that start Bun lacks a flag of the list or names another file in it
- **THEN** a test fails and names that file

#### Scenario: A process started from the code

- **WHEN** a command starts another process of the product, on Linux, macOS or Windows, also while the dependency tree is missing
- **THEN** the flags stand between `run` and the entry

#### Scenario: The Hermes gateway

- **WHEN** the memory provider starts the tool server with Bun and no launcher
- **THEN** the command carries the flags for the platform it runs on

### Requirement: A command registered in a host carries the flags

A command that is registered as a full Bun command SHALL carry the flags from its first process on: the tool servers and the hooks of Grok Build, and the tool servers a registry install registers in any host. A registration without the flags, as an earlier release wrote it, SHALL still be recognised as ours.

#### Scenario: Grok Build

- **WHEN** Grok Build is registered
- **THEN** both tool servers and every hook command carry the flags right after `run`

#### Scenario: A registry install

- **WHEN** a host is registered from an install of the npm registry
- **THEN** the registered command is the absolute Bun, `run`, the flags and the launcher of the package, and the check of the registration reports no difference

#### Scenario: A registration of an earlier release

- **WHEN** a registered command has no flags between `run` and the launcher
- **THEN** its own arguments are read as before

#### Scenario: A registered script that is gone

- **WHEN** the script behind the flags does not exist any more
- **THEN** the check of the registered command says so and names the script
