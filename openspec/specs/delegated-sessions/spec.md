# delegated-sessions Specification

## Purpose

States what a session that works for another session receives: a subagent of the host, or a session its launcher declares a child. It obeys the rules, reports to the session that started it, and answers to the owner for nothing.

## Requirements

### Requirement: A declared child gets the rules and its reporting line

The start text of a session with `OPEN_SECOND_BRAIN_SESSION_ROLE=child` SHALL hold the rules that apply to it and one line telling it to put outcomes, findings and questions for the owner into its report. It SHALL hold no pulse block, topic head, board card, request to classify rules, pinned note or block of another lane, and SHALL not name the pulse board. With the prompt memory deferred it SHALL be what a main session gets then, the operator's rules alone.

#### Scenario: A child starts
- **WHEN** a child session starts in a project with rules, topics, cards, a pinned note and open board items
- **THEN** its text holds the rules and the reporting line, and none of the others

#### Scenario: A child after a compaction
- **WHEN** the host compacts a child session and starts it again
- **THEN** the same text is delivered again

### Requirement: A child is asked for no record

A child session SHALL get no turn reminder, no edit reminder, no end-of-turn request to record and no optional block at a prompt. Its server text SHALL state its identity, the reporting line and how to look something up, and nothing else: no duty of recording or of a board, and no list of withheld tools; one general sentence may say that the server withholds its others. The requirements on the texts of the server scopes SHALL not apply to it.

#### Scenario: A prompt and an edit in a child
- **WHEN** a child session with every optional lane switched on gets a prompt without an item token and changes a file
- **THEN** no hook adds a text

#### Scenario: The instructions of a child's servers
- **WHEN** a child session connects both servers
- **THEN** neither text names `brain_feedback`, `brain_note`, `brain_pulse` or `brain_board`

### Requirement: A child sees the tools for looking up

A server of a child session SHALL list `brain_context`, `brain_search`, `brain_query`, `brain_read_note`, `brain_artifact_get` and `second_brain_capabilities`, and on the writer server `brain_context` alone. Only a profile or window named by the flags or the environment of that launch SHALL win over this; the profile of the machine config SHALL not, nor a flag beside `--host-target`, which `o2b install` writes.

#### Scenario: The list of a child
- **WHEN** a client of a server started with the role `child` lists the tools
- **THEN** the list holds those tools and no writing tool

#### Scenario: A profile named at the launch
- **WHEN** the same server is started with `--tool-profile full`
- **THEN** it lists the full profile

#### Scenario: A profile in the config
- **WHEN** the machine config holds `mcp_tool_profile: "working"` and a child's server starts without a flag
- **THEN** it lists the child's tools

#### Scenario: A profile an installer wrote
- **WHEN** a child's server starts with `--tool-profile working --host-target codex`
- **THEN** it lists the child's tools

#### Scenario: The environment beside an installed profile
- **WHEN** that child's environment names the profile `minimal`
- **THEN** it lists the profile `minimal`, and a main session with both lists `working`

#### Scenario: Two connections of one process
- **WHEN** a main session and a child session share one server process
- **THEN** each lists its own tools

### Requirement: The plugin of a host keeps its own calls in a child

What the plugin of a host calls by itself SHALL work in a child as in a main session, and SHALL stand in no list. On Hermes these are the recall gate, the context pack, the skills to attach, the memory bridge and the capture.

#### Scenario: A session of Hermes that is a child
- **WHEN** the provider of Hermes runs a turn with a memory write in a child session
- **THEN** the turn and the memory write are stored, the list holds the child's tools alone, and a write of the pulse board is refused

### Requirement: A session without the declaration is as before

A session whose environment does not set the role to `child` SHALL receive the texts, tools and instructions of a main session, also when it runs headless. The product SHALL not guess the role.

#### Scenario: A headless session
- **WHEN** a headless session starts without the variable
- **THEN** its texts and tools are those of a main session

### Requirement: A launcher learns of the declaration where it starts a session

The page of each supported host with a known headless form, the skill `open-second-brain` and the answer of `o2b doctor` SHALL name the variable and what it changes. When a main session's shell call starts an agent host in its headless form without the variable, the pre-tool hook SHALL say so in one line, once per session, and SHALL never deny the call for it.

#### Scenario: The first headless start
- **WHEN** a main session runs a headless agent command without the variable, twice
- **THEN** the first call gets the line, the second gets none, and both run

#### Scenario: The variable is set
- **WHEN** the command sets the variable for the host it starts, in front of it or of the shell that runs it, or by an export before it
- **THEN** no line is added

#### Scenario: The variable is only named
- **WHEN** the prompt of the start or another command names the variable
- **THEN** the line is added as without it

### Requirement: A subagent's start text is about its work

The start text of a subagent SHALL hold the rules that apply to its work and, where the store opens and the prompt memory is not deferred, the reporting line; the fallback after a tool call carries no such line, as in 2.7.1. The text SHALL hold no request to classify rules, no digest announcement, no notice about the main session and no name of the pulse board. What the host itself shows a subagent of its main session, the server instructions and the tools, is outside this.

#### Scenario: A subagent starts
- **WHEN** a subagent starts on a machine with unclassified rules and a pending digest
- **THEN** its text holds the rules and the reporting line and none of the others

#### Scenario: Without the reporting line
- **WHEN** a subagent starts on a machine without a brain store or with the prompt memory deferred, or gets its text from the fallback
- **THEN** it gets the rest of its text without that line, and nothing when there is no rest

### Requirement: Every start of a subagent is answered

The subagent start hook SHALL answer each event with the whole text, also for a subagent it served before. Whether the text enters the context is the host's decision, which knows whether the first copy is still there.

#### Scenario: A later message
- **WHEN** the host fires the subagent start again for the same subagent
- **THEN** the hook prints the whole text

### Requirement: An edit inside a subagent gets no edit reminder

The reminder after an edit SHALL not be given when the payload names a subagent, and SHALL then not count as given to the main session.

#### Scenario: The subagent edits first
- **WHEN** a subagent edits a file before the main session does
- **THEN** the subagent gets no reminder, and the first edit of the main session gets the full one

### Requirement: A compacted subagent gets its own text

When a session start event carries an `agent_id`, the hook SHALL deliver the subagent's start text and SHALL change no delivery state of the main session, and the other hooks of that event that print context SHALL print nothing. The field `agent_type` SHALL decide nothing. An event without `agent_id` SHALL be answered as before.

#### Scenario: A compaction inside a subagent
- **WHEN** the session start event has source `compact` and an `agent_id`
- **THEN** the text is the subagent's, with the reporting line and without the pulse block

#### Scenario: The main session's state
- **WHEN** that event was answered
- **THEN** what the main session was given, and what it is still to be given, is unchanged

#### Scenario: A main session with an agent of its own
- **WHEN** the event has source `compact`, an `agent_type` and no `agent_id`
- **THEN** the main session's text is delivered

### Requirement: No hook waits for one that leaves early

A hook that leaves early for a child or a subagent SHALL do so before it reads the store. A hook that waits for another's result SHALL not expect one from a hook that leaves early. Capture, the view, the host backup, the refusal of a board write, the quote check and the line about an outdated session SHALL work in a child as before.

#### Scenario: The end of a child's turn
- **WHEN** a child session ends a turn with the end-of-turn guard and the hygiene digest switched on
- **THEN** the hook that delivers their results ends without waiting for them

#### Scenario: A child writes the board
- **WHEN** a child session calls `brain_pulse` with `op` `write`
- **THEN** the call is refused with its reason, as before

### Requirement: One session reports the outcome of delegated work

The session that reads a report SHALL be accountable for telling the owner its outcome, once per subject. A subagent and a child session SHALL raise nothing. The documentation SHALL say that whoever starts a child arranges a reader for its report, and SHALL name the cases nothing covers: a parent that ends first or ignores the report, a launcher that is no session, a child on another device, and a child that is killed.

#### Scenario: A child merges a change
- **WHEN** a child reports a confirmed merge
- **THEN** the session that reads the report raises one notice

#### Scenario: Two workers report one subject
- **WHEN** two workers report on the same subject and the first is corrected by the second
- **THEN** the board holds one open notice with the facts that are true
