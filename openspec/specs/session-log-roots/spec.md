# session-log-roots Specification

## Purpose

State which folders of a machine hold the session logs of its hosts, and under which spelling an imported log is recorded.

## Requirements

### Requirement: The Claude Code roots of a machine

The Claude Code session roots of a machine SHALL be, in this order and deduplicated by real path: the `projects` folder of `CLAUDE_CONFIG_DIR` when the environment names a non-empty value; `~/.claude/projects`; the `projects` folder of every sibling folder of the home whose name starts with `.claude-` and whose `projects` is a directory, in name order; then the folders the machine setting `claude_session_roots` names, in the order they were named.

#### Scenario: Two profiles beside the default

- **GIVEN** a home that holds `.claude/projects`, `.claude-one/projects` and `.claude-two/projects` as directories, and no `CLAUDE_CONFIG_DIR`
- **WHEN** the Claude Code roots are resolved
- **THEN** they are `~/.claude/projects`, `~/.claude-one/projects` and `~/.claude-two/projects`, in that order, each with the glob `*/*.jsonl` and the Claude adapter

#### Scenario: The order with every source named

- **GIVEN** `CLAUDE_CONFIG_DIR=/profile/claude`, siblings `.claude-b` and `.claude-a`, and `claude_session_roots` naming `/srv/claude/projects`
- **WHEN** the Claude Code roots are resolved
- **THEN** they are `/profile/claude/projects`, `~/.claude/projects`, `~/.claude-a/projects`, `~/.claude-b/projects`, `/srv/claude/projects`, with the ids `claude-code-projects-profile`, `claude-code-projects`, `claude-code-projects-sibling-1`, `claude-code-projects-sibling-2`, `claude-code-projects-extra-1`

### Requirement: A root met twice keeps its first spelling

A Claude Code session root whose real path equals one already kept SHALL be dropped and the earlier spelling kept.

#### Scenario: A sibling that is the default in fact

- **GIVEN** `.claude-linked` is a symbolic link to `.claude`
- **WHEN** the Claude Code roots are resolved
- **THEN** one root is kept, spelled `~/.claude/projects`

### Requirement: A sibling folder is a profile by one test

A sibling folder SHALL be judged by one test, whether its `projects` is a directory, and by nothing else; a folder that fails it SHALL be neither a root nor a problem. Nothing else under the home SHALL be listed, read or walked for the roots: one listing of the home folder and one `stat` per `.claude-` name. A home that cannot be listed SHALL yield no sibling and throw nothing.

#### Scenario: A folder that is not a profile

- **GIVEN** a home that holds `.claude-backup` with no `projects` folder, `.claude-old` whose `projects` is a file, and a file `.claude.json`
- **WHEN** the Claude Code roots are resolved, and a discovery sweep runs
- **THEN** none of the three is a root, and the sweep's `unreadable` names none of them

#### Scenario: A home that cannot be listed

- **WHEN** the home folder does not exist or cannot be read
- **THEN** no sibling root is returned and nothing is thrown

### Requirement: A root is absolute

Every session root SHALL be an absolute path. A relative `CLAUDE_CONFIG_DIR` SHALL be resolved against the process's working folder before `projects` is appended, as the host itself resolves the variable; discovery's gap paths SHALL be absolute for every root.

#### Scenario: A relative profile directory

- **WHEN** `CLAUDE_CONFIG_DIR` is `cfg/claude`
- **THEN** the profile root is `<working folder>/cfg/claude/projects`, and a sweep over it reports absolute gap paths

### Requirement: An imported log is recorded under the spelling the sweep reads

Whether an imported log lies inside a declared root SHALL be judged on the real paths of both sides, so a log named through a symbolic link to a root counts as inside it. The ledger entry of a log inside a root SHALL be keyed by the root's spelling joined with the log's name inside the root, which is the key a sweep of that root produces. A log inside no root SHALL be recorded under the path it was given, as before.

#### Scenario: A log imported through a linked profile directory

- **GIVEN** `CLAUDE_CONFIG_DIR` names `~/.claude` through a link `~/.claude-linked`, and the log `~/.claude-linked/projects/p/log.jsonl`
- **WHEN** the log is imported by that path
- **THEN** the ledger holds one entry, keyed `~/.claude/projects/p/log.jsonl`, and the next sweep reports the log as imported, not outstanding

#### Scenario: A log outside every root

- **WHEN** a log copied to a temporary folder is imported
- **THEN** its path is inside no root and no ledger entry is written for it

#### Scenario: The Windows rules

- **WHEN** a log and a root are spelled with different letter case on Windows
- **THEN** the containment check judges the log inside the root, as `pathIsInside` does for the vault

### Requirement: Every known spelling of an imported log gets the same entry

An entry the ledger already holds for the same file under another spelling SHALL be written with the same entry, so no spelling of the file keeps the hash of bytes imported before.

#### Scenario: A ledger written under a spelling this release no longer reads

- **GIVEN** a ledger entry recorded by an earlier release under the spelling of a root the operator declared, and the same file found by a root this release adds (a sibling profile folder), whose spelling the sweep now reads
- **WHEN** discovery computes its coverage
- **THEN** the log counts as imported when its bytes match the entry, nothing is reported outstanding for it, the ledger is not rewritten, and each ledger key is resolved at most once per sweep

#### Scenario: A log imported again under another root's spelling

- **GIVEN** a log imported while `CLAUDE_CONFIG_DIR` named its profile folder, keyed by that spelling, and a sibling profile folder that links to the same folder
- **WHEN** the log grows and is imported again with no `CLAUDE_CONFIG_DIR`, under the sibling's spelling
- **THEN** both entries hold the hash of the bytes imported last, and a sweep with or without `CLAUDE_CONFIG_DIR` reports the log as imported

### Requirement: The detection head keeps a line of exactly the byte bound, ended by LF or CRLF

A line of exactly the detection head's byte bound of content bytes SHALL belong to the head when the next byte or two end it with LF or with CRLF; a line still open at the bound, or one whose content runs past it (one byte more and a newline), SHALL be dropped, as before. The reader SHALL ask for at most two bytes past the bound, and those bytes SHALL hold the line terminator only: the content boundary is enforced by byte offset.

#### Scenario: The CRLF twin

- **GIVEN** a log whose first line holds exactly `SESSION_DETECT_HEAD_BYTES` content bytes followed by CRLF
- **WHEN** the detection head is read
- **THEN** the line is returned without its carriage return, as the LF-terminated line of the same length is

#### Scenario: One byte past the bound

- **GIVEN** a log whose first line holds `SESSION_DETECT_HEAD_BYTES + 1` content bytes followed by LF, or by CRLF
- **WHEN** the detection head is read
- **THEN** no line is returned

#### Scenario: Still open at the bound

- **GIVEN** a log whose first line holds `SESSION_DETECT_HEAD_BYTES` content bytes and goes on
- **WHEN** the detection head is read
- **THEN** no line is returned
