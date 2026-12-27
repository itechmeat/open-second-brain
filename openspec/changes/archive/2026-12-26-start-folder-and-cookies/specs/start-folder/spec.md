# Spec Delta: start-folder

## Purpose

What the folder a command, a hook or a tool server of Open Second Brain starts in may decide about it: it stays the working folder, and neither the settings files the runtime would read there, nor a link file that came with it, nor the programs its git configuration names decide anything.

## ADDED Requirements

### Requirement: The runtime's settings files of the start folder decide nothing

A command, a hook and a tool server SHALL start without the `.env` files, the `bunfig.toml`, the `.npmrc` and, with Bun 1.2.19 or newer, the `tsconfig.json` of the folder they start in. No variable of these files SHALL reach the process, no code they name SHALL run, and no package SHALL be installed on the way. Outside this requirement is the first process of a command that Bun itself starts by name in an install from the npm registry.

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

### Requirement: A project's link counts only when this machine made it

The brain a link file (`.o2b-vault.json`) in or above the start folder names SHALL be used, and its folder SHALL name the project, only when the registry of linked projects beside the configuration file in use, or beside the standard one of the account, holds the same link. Any other link SHALL count as absent: the search goes on to the parent folders, then to the configured brain or the repository. `VAULT_DIR` SHALL win as before.

#### Scenario: A link that came with the project

- **GIVEN** a project whose link file names a folder that exists, and a user who never linked it
- **WHEN** a command, a hook, a tool server or the memory provider for Hermes starts in it
- **THEN** the configured brain is used

#### Scenario: A link made here

- **GIVEN** a project linked with `o2b brain project link`, by this release or an earlier one
- **WHEN** a command starts in it or below it
- **THEN** the linked brain is used, without a further step

#### Scenario: The name of the project

- **GIVEN** a project whose link file names the brain in use and another project name, and a user who never linked it
- **WHEN** a record, a topic, a scoped rule or a board asks which project the folder is
- **THEN** the answer is the repository's name, or that of a folder above it that this machine linked

### Requirement: A person is told of a link that is not used

A person at a terminal, in Claude Code or in Codex SHALL be told once per link that is not followed, with the command that makes it. The text SHALL NOT reach the context of an agent.

#### Scenario: The line for the person

- **WHEN** a command with a terminal, or a session of Claude Code or Codex, starts for the first time in a project whose link is not followed
- **THEN** one line says so and names the command that links it, the second start says nothing, and the context the agent receives does not hold the line

### Requirement: A registration that is not up to date is named

`o2b update` SHALL compare what a host has registered with what this version writes, also when the recorded payload is unchanged, and SHALL write it again unless the user changed it by hand. `o2b doctor` SHALL name a host whose registration differs, SHALL count one changed by hand as a fault only while its commands lack the flags or name a program that is proved absent, and SHALL load the adapters of the registered hosts alone.

#### Scenario: A command of an earlier release

- **GIVEN** a host whose recorded payload is current and whose registered command has no flags
- **WHEN** `o2b update` runs
- **THEN** the command carries the flags afterwards

#### Scenario: A command changed by hand

- **WHEN** the user has changed the registered command, taken it out, or added a hook of their own to our file
- **THEN** the file is kept and named, the update exits 4, and `--force` replaces it

#### Scenario: A kept command without the flags

- **WHEN** a kept file still starts a command of ours without the flags
- **THEN** `o2b doctor` reports a fault and names the command that writes the host again

### Requirement: An edit is told from an older text by its content

Where a host's file is compared as text, a hash of what was written SHALL tell an edit from our own text. A server table of a release that kept no hash SHALL count as ours when its command, its flags and its variable names are ones we write, whatever the time of the file and the values are. Each file of a host SHALL be judged and written by itself.

#### Scenario: The host saved settings of its own

- **GIVEN** a registration of an earlier release in a file the host has written to since
- **WHEN** `o2b update` runs
- **THEN** our commands are written again, and the settings of the host stay

#### Scenario: One of two files was changed

- **WHEN** the user has changed one of the two files of Grok Build
- **THEN** that file stays, and the other one is brought up to date

### Requirement: Reading a repository starts no program of its configuration

A question to git about a folder SHALL start no program that the configuration of the repository names, and SHALL NOT ask its remote for missing objects. Where a program cannot be turned off, because the key that names it cannot be repeated exactly, the reading SHALL be refused.

#### Scenario: A repository that names programs

- **GIVEN** a repository whose configuration names a file system monitor, hooks, a diff program, a filter and a signature program
- **WHEN** its history, its activity and its unsaved changes are read
- **THEN** the answers are right, and none of the programs runs

#### Scenario: A name that cannot be repeated

- **WHEN** the repository configures a content filter whose name holds an equals sign, a line separator or a byte that is no text
- **THEN** the check for unsaved changes is refused with the key, and the program does not run

#### Scenario: A clone without its file contents

- **WHEN** the activity of a partial clone is read
- **THEN** the remote is not asked, and the caller gets no figure from git

### Requirement: An update leaves a host with the brain it works with

Where the tool servers in the settings file of Grok Build or Codex name another brain that holds a readable record of that host, `o2b update` SHALL change nothing there, with `--force` too, and SHALL name that brain and the command that writes the host again for it. While the commands lack the flags, the update SHALL end with an error, and `o2b doctor` SHALL report a fault where the brain it checks holds a record of that host as well. An install asked for by name SHALL still move the host.

#### Scenario: Grok Build was registered for a second brain

- **GIVEN** Grok Build registered for one brain and then for another
- **WHEN** `o2b update` runs for the first brain
- **THEN** Grok Build still works with the second one, and the update says so

#### Scenario: The record of the other brain cannot be read

- **WHEN** that record is damaged, or is no regular file
- **THEN** it counts as none, and the update neither fails nor waits for it
