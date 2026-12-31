# Spec Delta

## ADDED Requirements

### Requirement: A board write and a decision count as records

The end-of-turn guard SHALL count as a Brain event of the turn a `brain_pulse` write with a result `recorded` or `updated`, and a `brain_decision` call that recorded something, called as a tool or through the shell bridge, beside the three it counts today. A read, a refused call, a write whose results are all `already_recorded` and a call of a subagent SHALL not count. The ask check SHALL judge the turn as before.

#### Scenario: A notice was raised
- **WHEN** a turn changed a file and raised a notice that was recorded
- **THEN** the guard asks for no further record

#### Scenario: The write changed nothing
- **WHEN** a turn changed a file and its one board write was refused or answered `already_recorded`
- **THEN** the guard asks as before

#### Scenario: A private decision and an open question
- **WHEN** a turn recorded a decision and its final message asks the owner a question with no token
- **THEN** the guard is silent and the ask check still continues the turn

## MODIFIED Requirements

### Requirement: The pulse rule tells agents to raise what they need from the owner

The core of the pulse rule in the server instructions, which stands before a host's cut at 2048 characters (`pulse-board`, "The core of the pulse rule arrives before a cut at 2048 characters"), SHALL say that every question, approval or action an agent needs from the owner is raised as an item with `brain_pulse` before the turn ends, and that the chat names such an item by its token on the line that asks it. A child session's server is exempt (`delegated-sessions`).

#### Scenario: The instructions of a server with the pulse tool
- **WHEN** a host reads the instructions of a server that offers `brain_pulse`
- **THEN** the core of the pulse rule holds the rule to raise each question, approval or action for the owner before the turn ends and to name its token where it is asked

#### Scenario: A host that cuts the instructions at 2048 characters
- **WHEN** the first 2048 characters of the instructions of the full scope, and of the writer scope, are read alone
- **THEN** each holds that rule whole

### Requirement: The shell bridge writes the board for the shell's project

`o2b tool-call brain_pulse` SHALL call the tool with the shell's working folder as the caller's folder and the session the environment names. `brain_pinned_context` and `brain_context` SHALL get the caller's folder too; other tools of the bridge SHALL get none, as before. The pulse write gate SHALL deny a subagent's or a child session's shell call of `o2b tool-call brain_pulse` whose effective `op` argument, read with the command's own flag grammar and value decoding, is `write`.

#### Scenario: A raise from the shell
- **WHEN** a main session runs `o2b tool-call brain_pulse` with `op` `write` and a raise from inside a project folder
- **THEN** the item is raised in that project under the agent's authority, and the answer names its token

#### Scenario: Spellings of a write
- **WHEN** a subagent's shell call passes the write as `--tool-arg op=write`, `--tool-arg=op=write` or `--tool-arg 'op="write"'`, also behind `env` or `bash -c`
- **THEN** the pulse write gate denies each

#### Scenario: A read through the bridge
- **WHEN** a subagent runs `o2b tool-call brain_pulse` with `op` `read`
- **THEN** the call runs

#### Scenario: A pinned note from the shell
- **WHEN** `o2b tool-call brain_pinned_context` writes a note from inside a project folder
- **THEN** the note belongs to that project
