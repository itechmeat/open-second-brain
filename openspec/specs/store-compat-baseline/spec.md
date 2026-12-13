# store-compat-baseline Specification

## Purpose

The proof, run with the test suite on every pull request, that the files Open Second Brain writes to a store and its view folder are unchanged, that vaults written by released versions still open and read with the current code, and that the recorded plugin surface is unchanged.

## Requirements

### Requirement: The files of a store are compared with a recorded state

A test SHALL write a store and its view folder with one fixed scenario under a fixed clock and SHALL compare every file, by path and by content, with a recorded file in the repository. The comparison SHALL fail on any difference and SHALL name the first line that differs and the command that updates the record.

#### Scenario: A byte of a shard changes

- **WHEN** a change makes the product write a different field order, field value, line end or file name for a record of the scenario
- **THEN** the test fails until the record is updated, and the update shows in the diff of the pull request

#### Scenario: A file appears or disappears

- **WHEN** the scenario writes a file the record does not hold, or no longer writes one it holds
- **THEN** the test fails

### Requirement: Only generated ids and what is derived from them are replaced before the comparison

The recorded state SHALL hold the written bytes with exactly three replacements: a generated record id becomes a token numbered by creation order; the digest of a blob or view page that held such an id becomes the digest of its replaced bytes, in its path and wherever it is named; the content digest of a record whose body held either becomes a fixed token. Nothing else SHALL be replaced, and every run SHALL give the same text.

#### Scenario: Two runs

- **WHEN** the scenario is run twice in two fresh directories
- **THEN** both runs give the same text

#### Scenario: A reference between records

- **WHEN** one record names the id of another
- **THEN** both places carry the same token, so the reference is part of the comparison

#### Scenario: A digest beside no id

- **WHEN** the body of a record holds no generated id and names no content that held one
- **THEN** its content digest is recorded as written

#### Scenario: A blob whose content holds an id

- **WHEN** a view pass stores a merge base that holds generated ids, and a record names that blob by its digest
- **THEN** the blob is recorded under the digest of its replaced bytes, the record names the same digest, and two runs record the same path and the same line

#### Scenario: A blob whose content holds no id

- **WHEN** a stored blob holds no generated id
- **THEN** it is recorded under the digest the product gave it

### Requirement: The scenario covers every stream of the store

The recorded state SHALL hold at least one shard of every stream the store defines, one blob and at least one file of the view folder, and the test SHALL fail when a stream the store defines has no shard in it. The scenario SHALL claim the view writer for its device and SHALL fail unless its view pass reports that it rendered. No record of the scenario SHALL carry the project or the session of the place the scenario ran in.

#### Scenario: A new stream

- **WHEN** a stream is added to the store and the scenario writes nothing to it
- **THEN** the test fails and names the stream

#### Scenario: No view writer

- **WHEN** the view pass of the scenario answers anything other than a completed render
- **THEN** the scenario fails and names the answer

#### Scenario: Another working directory

- **WHEN** the scenario runs from a directory of another repository, or of none
- **THEN** it gives the same text

### Requirement: A file tree is recorded as one text file

A file tree SHALL be recorded as one text file that lists every file by path with its byte count, digest and content, sorted, with forward slashes, and SHALL decode to the same bytes on every platform. A path SHALL end its line, so that a space in it is unambiguous. Encoding SHALL refuse what it cannot hold exactly. Decoding SHALL refuse a text whose lines, counts, digests, order, paths or references between entries are wrong, and SHALL write nothing outside its directory.

#### Scenario: Round trip

- **WHEN** a tree with an empty file, a file without a final line feed and two files with equal bytes, the earlier of which has a space in its path, is encoded and decoded
- **THEN** every decoded file has the bytes of its source

#### Scenario: Content the format cannot hold

- **WHEN** a tree holds a file with a carriage return, a NUL character or bytes that are not UTF-8, a symbolic link, or a file name with a line feed
- **THEN** encoding refuses and names the path

#### Scenario: An edited record

- **WHEN** one character of a content line is changed by hand
- **THEN** decoding refuses the entry and names it

#### Scenario: A path that leaves the directory

- **WHEN** an entry names a path with a parent segment, a current-directory segment, a backslash or a leading slash
- **THEN** decoding refuses it and writes nothing for it

#### Scenario: A malformed text

- **WHEN** an entry appears twice, an entry line holds an unknown field, a line follows the content of the last entry, or an entry that refers to an equal earlier file disagrees with that file's byte count or digest
- **THEN** decoding refuses it and names the entry

### Requirement: Vaults written by released versions are kept in the repository

The repository SHALL hold, for each version of a fixed list of released versions, the vault that release itself wrote with a fixed sequence of its own commands, built once by a documented command and never at test time, with every command of the release run in a working directory outside any repository, so that the vault carries no project of the place it was built in. The suite SHALL fail when the set of kept vaults differs from the list or when a kept vault is not a whole store of its release.

#### Scenario: No network at test time

- **WHEN** the suite runs without the network and without release tags
- **THEN** every test of this capability still runs

#### Scenario: A fixture stamped with a project

- **WHEN** a record of a kept vault names a project
- **THEN** the suite fails

#### Scenario: A fixture without its list entry

- **WHEN** a kept vault is added, removed or renamed without the same change to the list
- **THEN** the suite fails

### Requirement: A released vault opens and reads with the current code

For each kept vault, a test SHALL open a copy with the current code through the command line, with content repairs on, and SHALL require that every command exits with success, that the repairs run without failure, that the health check reports no error, and that the rule, the signal and the topic the release wrote are read back with their texts. Every command SHALL run in the copied vault as its working directory.

#### Scenario: A release's record is no longer read

- **WHEN** a change makes the current code reject or lose a record that a released version wrote
- **THEN** the test of that version fails

#### Scenario: The repairs are switched off

- **WHEN** the environment of the test leaves content repairs off
- **THEN** the test fails, because it requires them on

#### Scenario: A read that fails

- **WHEN** a read command prints the expected content and exits with a failure
- **THEN** the test fails

### Requirement: Opening a released vault changes no earlier byte

After the current code opened a released vault, every shard the release wrote SHALL begin with the bytes it held, and every other file the release wrote SHALL be unchanged, apart from a copy of the format page that the current page may replace. A second pass of the same commands SHALL change no byte of the vault.

#### Scenario: A shard is rewritten

- **WHEN** opening a released vault changes or removes a line an earlier release wrote
- **THEN** the test fails and names the shard

#### Scenario: A second pass

- **WHEN** the repairs and the reads are run a second time
- **THEN** the files of the vault are the same, byte for byte, as after the first pass

### Requirement: The plugin surface is compared with a recorded state

A test SHALL compare a recorded file with the hook definitions, the header of every skill, the fields of every plugin manifest and marketplace file apart from the release version, the commands the package installs, and the names and order of the curated tool list of the memory provider plugin.

#### Scenario: A skill description changes

- **WHEN** the description in the header of a skill changes
- **THEN** the test fails until the record is updated

#### Scenario: A manifest field changes

- **WHEN** a field of a plugin manifest other than its version is added, removed or changed
- **THEN** the test fails until the record is updated

#### Scenario: A release

- **WHEN** only the version of the manifests changes
- **THEN** the test passes with no update

#### Scenario: A hook definition changes

- **WHEN** a matcher, a status message, a command or the order of the hooks of an event changes
- **THEN** the test fails until the record is updated

### Requirement: Each record has one update command and a check form

Each recorded file SHALL be written by one documented command, and that command SHALL have a form that writes nothing and exits with a failure when the record is missing or differs. A source the plugin record reads SHALL be an error when it is missing or cannot be read as specified, never an empty section: that holds for a manifest without the version it should have, an entry of the skills directory that is not a skill, and a curated tool list without a name.

#### Scenario: A source file is removed

- **WHEN** a manifest the plugin record reads no longer exists
- **THEN** the command fails and names it

#### Scenario: The record is out of date

- **WHEN** the check form runs while the record differs from what is rendered
- **THEN** it exits with a failure, names the first differing line and writes nothing

### Requirement: The proofs can fail and touch no tracked file

Every comparison of this capability SHALL be exercised on synthetic inputs in temporary directories that show it fails when its subject changes. No test and no script of this capability SHALL edit a tracked file, read or write real user state on any platform, or leave the system clock, the environment or a temporary directory behind, also where a file it wrote is read-only.

#### Scenario: The byte comparison of a released vault

- **WHEN** the comparison is given a synthetic tree in which one earlier shard line has one changed character
- **THEN** it reports that shard

#### Scenario: A read-only page in a temporary tree

- **WHEN** a view pass or a repair run wrote a read-only page into a temporary tree
- **THEN** the tree is removed on Windows as on Linux

#### Scenario: A developer's own settings

- **WHEN** the golden command runs on a machine whose environment names a real vault, a real configuration file or a real view folder
- **THEN** it reads and writes none of them, and its text is the recorded one

### Requirement: The records are the same on every platform

Every recorded file SHALL use line feeds and forward slashes and SHALL be rendered to the same text on Linux and on Windows.

#### Scenario: The Windows shards

- **WHEN** the suite runs on Windows, where a directory scan returns backslashes
- **THEN** the rendered texts equal the recorded files
