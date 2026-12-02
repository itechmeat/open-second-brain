# outdated-session-notice Specification Delta

## Purpose

Tells the agent of a session whose own Open Second Brain hooks are not the version installed for its working folder, in one line it cannot miss, that only a restart changes the version, and states the same rule in the documentation.

## ADDED Requirements

### Requirement: The session start says the session runs another version

At every session start (startup, resume, clear, compact) a hook whose own code has the `installed-version` verdict `outdated` for the payload's working folder SHALL put this line before any other injected text: `Open Second Brain <X> is installed, this session runs <Y>: restart the session to run <X>. A reconnect of the servers or a resume in the same host process keeps <Y>.` It SHALL print it also with no vault, and no budget of the injection SHALL cut it.

#### Scenario: A resume after an update
- **WHEN** a session of a host process started on the cache folder `2.3.1` resumes after the applying entry moved to the version folder `2.3.2`
- **THEN** the injected context starts with `Open Second Brain 2.3.2 is installed, this session runs 2.3.1: restart the session to run 2.3.2. A reconnect of the servers or a resume in the same host process keeps 2.3.1.`

#### Scenario: A resume after a rollback
- **WHEN** a session started on `2.3.2` resumes after the applying entry moved back to `2.3.1`
- **THEN** the injected context starts with the same line naming `2.3.1` as installed and `2.3.2` as running, and says nothing of an update

#### Scenario: A current session
- **WHEN** the hook's own code is the version that applies, or the verdict is `unknown`
- **THEN** no such line is printed

#### Scenario: No vault
- **WHEN** the outdated session's machine has no configured vault
- **THEN** the line is still printed

### Requirement: The prompt hook says it once per session

The prompt hook `pulse-reply` SHALL print the same line once per session and installed version, on the first prompt after the verdict became `outdated`, for a payload that carries a session id; a payload without one SHALL get no line from the prompt hook. The versions the line was given for SHALL be kept apart from the latest verdict, so a look that could not read the record in between does not make the line repeat.

#### Scenario: A long session with no new start
- **WHEN** an outdated session sends three prompts
- **THEN** only the first carries the line

#### Scenario: A second change in the same session
- **WHEN** the line was given for `2.3.2` and the applying entry then moves to `2.3.3`
- **THEN** the next prompt carries the line naming `2.3.3`

#### Scenario: A record read while the host rewrites it
- **WHEN** the line was given for `2.3.2`, one prompt reads the record cut off, and the next reads the same record whole
- **THEN** neither prompt carries the line


### Requirement: A verdict with no line stands at most a minute

The prompt hook SHALL trust a verdict that gave no line for at most 60 seconds per session, even while the record is unchanged, so that a folder the host replaced in place is noticed within a minute. An `outdated` verdict SHALL keep its once-per-session rule.

#### Scenario: A folder replaced in place
- **WHEN** a current session's own folder `2.3.1` is replaced in place by `2.3.2` while the record is left as it was
- **THEN** the first prompt more than a minute after the last look carries the line naming `2.3.2`

### Requirement: The notice speaks only for the hook's own code

The line SHALL be printed only by a hook whose own code is outdated. A host whose hooks run through the launcher runs the pointer's version in its hooks while its server may be older; its agent SHALL learn of the outdated server only from the server's `server_outdated` refusal.

#### Scenario: An adapter host
- **WHEN** an adapter host's hooks run through the launcher at `2.3.2` while its server still runs `2.3.1`
- **THEN** no hook prints the line, and the server's next write tool is refused with `server_outdated`

### Requirement: The notice never blocks

Every path of the notice SHALL exit 0 within the hook's budget; a record or a folder that cannot be read SHALL give no line, never an error shown to the agent or the owner.

#### Scenario: An unreadable record
- **WHEN** the host's record cannot be parsed
- **THEN** the hook prints no line and exits 0

### Requirement: The documentation names what applies an update

`docs/updating.md` SHALL state that only a new host process applies an update or a rollback, that a reconnect of the servers and a resume inside the same process keep the version that process started with, that the commands on PATH follow at the first session of the installed version, and that the session start says so; `scripts/o2b-hook` SHALL describe `$CLAUDE_PLUGIN_ROOT` as the version of the host process's start.

#### Scenario: The operator's update steps
- **WHEN** an operator reads the Claude Code update step in `docs/updating.md`
- **THEN** it says to quit and start every host process again after the update, and that a reconnect of the servers or a resume does not apply it
