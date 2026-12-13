# cli-surface-snapshot Specification

## Purpose

The recorded state of the command surface of Open Second Brain (commands, subcommands, summaries, flags, flag types and the help texts) and the check that fails when the code and the record differ without a regenerated record.

## Requirements

### Requirement: The command tree is recorded in a checked-in file

The repository SHALL hold `tests/contract/snapshots/cli-surface.txt`, generated from the command manifest as `o2b help --json` reports it. It SHALL record the name and the flags of the root command and, for every command and subcommand in manifest order, its path, its summary, whether it runs by itself, and each of its flags in order with the flag type and the inherited mark.

#### Scenario: A flag is renamed

- **WHEN** a flag of any command is renamed in the manifest and the snapshot is not regenerated
- **THEN** the test fails and names the snapshot file and the first differing line

#### Scenario: A command is removed everywhere else

- **WHEN** a command is removed from the dispatcher, the manifest and the feature catalogue together and the snapshot is not regenerated
- **THEN** the test fails

#### Scenario: Two commands change places

- **WHEN** the order of two commands in the manifest is swapped and the snapshot is not regenerated
- **THEN** the test fails

#### Scenario: The root command is renamed

- **WHEN** only the name of the root command changes in the manifest
- **THEN** the rendered record differs in the line of the root

### Requirement: The outputs of the help renderers are recorded byte for byte

The repository SHALL hold `tests/contract/snapshots/cli-help.txt` with exactly the bytes the help renderer returns for the complete index and `tests/contract/snapshots/cli-usage.txt` with exactly the bytes the usage renderer returns for a missing or unknown command. The record is of the renderer outputs; it makes no claim about the bytes a started process prints.

#### Scenario: The layout of the help text changes

- **WHEN** the help renderer changes a heading, the banner or the layout of a line and the snapshot is not regenerated
- **THEN** the test fails although the help text still names every command of the manifest

### Requirement: A difference fails the test and says what to do

A test in the suite SHALL compare the bytes of each snapshot file with the UTF-8 encoding of what the code renders and SHALL fail when they are not equal. For each file that is not the same the failure SHALL give exactly one diagnostic: that the file is missing; that its bytes are not valid UTF-8; or the number of the first differing line with the recorded and the rendered line. It SHALL name the file by its path with forward slashes, and the update command.

#### Scenario: A differing line

- **WHEN** the test fails because one line of a snapshot file differs
- **THEN** its message holds the path of the snapshot file, the line number, both versions of the line and the text `bun run scripts/cli-surface.ts`

#### Scenario: A snapshot file is deleted

- **WHEN** one of the three files does not exist
- **THEN** the test fails and reports that file as missing, with no line number

#### Scenario: A file that differs only in its final line feed

- **WHEN** a snapshot file lacks its final line feed and is otherwise equal to what the code renders
- **THEN** the test fails and reports the position after the last line

#### Scenario: Bytes that are not text

- **WHEN** a snapshot file holds a byte sequence that is not valid UTF-8
- **THEN** the test fails and reports that, and does not treat the file as equal to any text

### Requirement: One command regenerates the record

`bun run scripts/cli-surface.ts` SHALL rewrite the three snapshot files from the code and report which of them changed. With `--check` it SHALL write nothing and exit with code 1 when a file is not the same, through the same comparison the write form uses. `CLAUDE.md` SHALL name the files and the command.

#### Scenario: The manifest gains a command

- **WHEN** a command is added to the manifest and the update script runs
- **THEN** the snapshot files change, the test passes, and the diff of the snapshot shows the added command with its summary and flags

#### Scenario: Nothing changed

- **WHEN** the update script runs on an unchanged tree
- **THEN** it rewrites no file and reports each as unchanged

### Requirement: The record cannot silently miss a part of the manifest

The renderer SHALL refuse a manifest it cannot record without loss, with an error that names the offending root, command or flag: an unknown field of the root, of a command or of a flag; a root command name, command name or flag name the format cannot hold; a summary that is empty, blank, padded with white space or spanning lines; an unknown flag type; a `runnable` or `inherited` mark with a value other than true.

#### Scenario: The manifest gains a field

- **WHEN** a new field is added to a command of the manifest and the renderer is not extended
- **THEN** rendering fails with an error that names the command, and so does the test

#### Scenario: A flag gains an unknown type

- **WHEN** a flag is given a type other than the three known ones
- **THEN** rendering fails with an error that names the command and the flag

### Requirement: The check is cheap and the same on every platform

The test SHALL run in process, start no child process, read no user state and write only below temporary directories it removes. The snapshot files SHALL be text with line feeds on every platform. The check SHALL read and write only its own three files in `tests/contract/snapshots/`.

#### Scenario: The Windows shards

- **WHEN** the suite runs on Windows
- **THEN** the test compares the same bytes as on Linux, and a timing file changes only when the new test file takes more than five seconds there

#### Scenario: The other snapshot change merged first

- **WHEN** `tests/contract/snapshots/` already holds the files of the MCP surface snapshot
- **THEN** this check leaves them alone and passes
