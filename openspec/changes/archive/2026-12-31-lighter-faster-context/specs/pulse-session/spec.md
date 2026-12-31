# Spec Delta

## ADDED Requirements

### Requirement: The last line of a start text gives way to the block

The line at the end of a start text on what is missing SHALL never cost a session its pulse block. Where both do not fit under the host's limit, that line SHALL take its short form first, and then the text of lower rank SHALL be cut.

#### Scenario: Operator rules that fill the start text
- **WHEN** the operator's rules and the block together are the longest text that 2.7.1 delivered with its block, whether or not rules are left out
- **THEN** the block is delivered whole, and the last line still gives the counts, their reasons and how to read the rest

## MODIFIED Requirements

### Requirement: The session start context carries the group's board

On a machine on the brain store, the session start context of a session SHALL carry one pulse block for the session's project (resolved from the session's working directory as `pulse-board` "A session's group is its project, with no setup" states, "Outside projects" included, together with the group 2.2.0 wrote for the same folder while no write has adopted it yet) when that project has open or answered items. A child session gets none.

#### Scenario: A project with items
- **WHEN** a session starts in project `alpha`, which holds two open items and one answered item
- **THEN** the session start context holds the pulse block naming the counts, the tokens, kinds and waiting of the items in the page's order, their summaries cut short, and the token of the answered item as a reply waiting

#### Scenario: No store
- **WHEN** a session starts on a machine without a store
- **THEN** the session start context is as it was before the pulse board

#### Scenario: A child session
- **WHEN** a session with the role `child` starts in project `alpha`, which holds open items
- **THEN** its context holds no pulse block

### Requirement: A project without open or answered items gets the reminder block alone

While `pulse.turn_reminder` is on, a project without open or answered items, work lines or not, SHALL get the block with its header and its footer and nothing else of the board. While the setting is off, such a project SHALL add no pulse block, not even a header. A session with no project and a child session SHALL add none in either case, and neither SHALL an answer of `brain_context` that finds no such item on a board it could not read whole.

#### Scenario: A project with no items
- **WHEN** a session starts in project `beta`, whose project holds only closed items, and `pulse.turn_reminder` is on
- **THEN** the session start context holds the block with its header and its footer, and no item line

#### Scenario: A project with no items and the reminder off
- **WHEN** the same session starts and `pulse.turn_reminder` is `false`
- **THEN** the session start context holds no pulse block and is otherwise unchanged

#### Scenario: A child session in a project with no items
- **WHEN** a session with the role `child` starts in project `beta` and `pulse.turn_reminder` is on
- **THEN** its context holds no pulse block

### Requirement: The block survives a compaction

The block SHALL be delivered on every session start the hook serves, the start after a context compaction included, and never on the post-compaction event, which carries no context. A start event that names a subagent SHALL deliver no block.

#### Scenario: After a compaction
- **WHEN** the host compacts the context of a session in project `alpha`, which holds open items, and fires the session start event with source `compact`
- **THEN** the context delivered for it holds the current pulse block, and the post-compaction event delivers nothing

#### Scenario: After a compaction inside a subagent
- **WHEN** the session start event has source `compact` and carries an `agent_id`
- **THEN** the delivered context holds no pulse block and no board duty

### Requirement: A subagent is told where its questions go

On a brain store with prompt memory not deferred, the context at a subagent's start, and after a compaction inside it, SHALL carry one line telling it to put outcomes, findings and questions for the owner into its report. No text a hook delivers to a subagent or a child session, and no server text of a child session, SHALL name the pulse board, `brain_pulse` or `o2b brain pulse`, except the refusal of their write and the answer to an item's token in a child's prompt.

#### Scenario: A subagent starts
- **WHEN** the host starts a subagent on a machine on the store
- **THEN** the delivered context holds that line and does not name the board

#### Scenario: A subagent after a compaction
- **WHEN** a session start event with source `compact` names a subagent
- **THEN** the delivered context holds that line and does not name the board

#### Scenario: It writes all the same
- **WHEN** a subagent calls `brain_pulse` with `op` `write`
- **THEN** the call is denied as before, with the reason that it puts its questions into its report

#### Scenario: A token line in a child's prompt
- **WHEN** the prompt of a session with the role `child` holds the line `=osb4 use the second option`
- **THEN** the hook injects one line that names the item, since the prompt named it, and asks for the answer in the report and for no write of the board

#### Scenario: What the line of a child's prompt asks
- **WHEN** that line asks to see the item, insists from another project, replies to an item of another project without insisting, or replies to a closed item
- **THEN** the hook says which of these it is and what the report holds, that a closed item must be reopened first, and that nothing is to be recorded when the line only shows, does not insist from another project or insists on a closed item there

### Requirement: Hosts without hooks get the block from brain_context

Every answer of `brain_context` SHALL carry a `pulse` field holding the same block for the server's group, or an empty string when the session block would be empty, the server has no group, the session is a child, or the machine is not on the store.

#### Scenario: A host without hooks
- **WHEN** an agent on a host without hooks calls `brain_context` in project `alpha`, which holds open items
- **THEN** the answer's `pulse` field holds the same block text the session start hook would inject

#### Scenario: A context answer without a memory layer
- **WHEN** `brain_context` answers on a vault without a `Brain` folder, or one whose memory cannot be examined
- **THEN** the answer still carries the `pulse` field

### Requirement: A prompt without an item token carries the turn reminder

On every prompt that holds no reply line, the prompt hook SHALL inject the turn reminder as one line, in English, in the wording the rule's one definition gives, wrapped as the hook's other output is. On a prompt that holds a reply line it SHALL NOT add the reminder. The shared setting `pulse.turn_reminder` (a boolean, `true` by default) SHALL take the reminder line and the empty-board block away when it is `false`, and SHALL leave the footer's wording unchanged. A child session gets none.

#### Scenario: A plain prompt
- **WHEN** the owner sends a prompt that holds no line that starts with `=` and a token
- **THEN** the hook injects one line that begins "A significant outcome this turn", names `brain_pulse` and ends with the one instruction on the language of the board's texts

#### Scenario: A prompt with a token
- **WHEN** the prompt holds the line `=osb4 use the second option`
- **THEN** the hook injects the item's line and no reminder

#### Scenario: The reminder switched off
- **WHEN** `pulse.turn_reminder` is `false`
- **THEN** a plain prompt injects nothing, and a session of a project with nothing live gets no pulse block

#### Scenario: A child session
- **WHEN** a prompt without a token reaches a session with the role `child`
- **THEN** the hook injects nothing

### Requirement: Hosts without hooks follow the rule from the instructions

On a host whose hooks do not run, the instructions of the server the agent connects to SHALL state the reply rule with its `?` and `!` forms and the rule on another project's token, the ask rule and the notice rule, the one instruction on the language of the board's texts, the rule for child sessions and subagents, and the rule that no agent runs a writing subcommand of `o2b brain pulse` from a shell. A child session's server is exempt.

#### Scenario: Instructions name the rule
- **WHEN** the instructions are rendered for the full scope on a runtime that registers `brain_pulse`
- **THEN** they hold the reply rule with its forms, the rule to raise every ask, the notice rule, the language rule, the rule that a child session or a subagent never writes the board, and the rule that no agent runs a writing subcommand of the verb from a shell

### Requirement: The instructions reach every shipped scope and profile

These rules SHALL reach an agent in every scope and profile the product ships. The limit: an explicit tool window that withholds `brain_pulse` also withholds these rules, since they name the tool; a host that withholds it relies on the pre-tool hook for the shell-write prohibition. A server of a child session is outside this rule (`delegated-sessions`).

#### Scenario: Instructions name the rule on every shipped scope
- **WHEN** the instructions are rendered for the full, writer or catalog scope, or the recall, minimal or working profile, on a runtime that registers `brain_pulse`
- **THEN** they hold the reply rule with its forms, the rule to raise every ask, the notice rule, the language rule, the rule that a child session or a subagent never writes the board, and the rule that no agent runs a writing subcommand of the verb from a shell

#### Scenario: An explicit window withholds the tool
- **WHEN** the server is started with an explicit tool window that leaves out `brain_pulse`
- **THEN** the instructions do not state these rules, and the withheld block names the tool

### Requirement: The tail tells agents to hand the owner the exact command

The first sentence of `PULSE_TAIL_PARAGRAPH` SHALL instruct agents that when the board needs an owner-only change (ending a notice, moving an item to its project, adopting a group, naming or ordering projects), they do not stop at saying they cannot but give the owner the exact command with token and project. The core shell guard SHALL also name `move`, while keeping the core within 2048 characters and every guard within 4096 in every scope. On Claude Code the writer alone holds the tail.

#### Scenario: Instructions carry the sentence and stay within offsets
- **WHEN** the full, writer and catalog instructions of a vault without a purpose are rendered with agent names of 9 and 64 characters
- **THEN** the tail opens with the owner-command sentence, the core shell guard names `move`, the core ends at or before 2048, every guard ends at or before 4096, and the writer tail ends at or before 4096

## RENAMED Requirements

- FROM: `### Requirement: A subagent is told not to write the board`
- TO: `### Requirement: A subagent is told where its questions go`
