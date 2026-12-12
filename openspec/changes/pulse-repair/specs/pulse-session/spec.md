# pulse-session Specification Delta

## ADDED Requirements

### Requirement: The session-end hook appends one end record

On a host with hooks, the session-end event of a main session on the brain store SHALL append one `pulse-session-end` record for the session's project and session stamp when that session has a block of work lines on the board (a session that wrote none appends nothing), through the session-end hook entry point registered beside the existing session-end hooks. The event of a subagent (an `agent_id` in the payload) or of a child session (`OPEN_SECOND_BRAIN_SESSION_ROLE` `child`) SHALL append nothing. A second event for the same session SHALL append nothing more. The hook SHALL never block the event, and a failure SHALL be noted in the device-local hook audit.

#### Scenario: A main session ends (A12)
- **WHEN** a main session of project `alpha` that wrote work lines ends
- **THEN** one `pulse-session-end` record is appended for its project and session, and its block leaves the page at the next fold

#### Scenario: A subagent ends
- **WHEN** the session-end event carries an `agent_id`
- **THEN** no record is appended

#### Scenario: The store cannot be read
- **WHEN** the store cannot be read while the hook runs
- **THEN** the event goes on and the failure is noted in the device-local hook audit

### Requirement: Each host gives a session identity or none

The product SHALL take a session identity only from a host that gives a reliable one, and the documentation SHALL list each host with what it gives: Claude Code, its session id; a writer started with `OPEN_SECOND_BRAIN_SESSION_ID` reaching both the writer and the hook, that value; Codex, Hermes, Grok Build, OpenClaw and opencode without that variable, none. On a host with none, items SHALL be accepted and replaceable work lines SHALL be refused `invalid` naming `session`.

#### Scenario: A host with an identity
- **WHEN** a session of Claude Code in project `alpha` writes lines
- **THEN** the lines are kept under that session's block

#### Scenario: A host without an identity
- **WHEN** a session on a host that gives no session identity writes lines
- **THEN** the call is refused `invalid` naming `session`, and a raise from the same session is recorded

## MODIFIED Requirements

### Requirement: The session start context carries the group's board

On a machine on the brain store, the session start context of a session SHALL carry one pulse block for the session's project (resolved from the session's working directory as `pulse-board` "A session's group is its project, with no setup" states, "Outside projects" included, together with the group 2.2.0 wrote for the same folder while no write has adopted it yet) when that project has open or answered items or work lines of other sessions. A project without them, and a session with no project, SHALL add nothing, not even a header. The block SHALL be written in the board language and SHALL name it.

#### Scenario: A project with items
- **WHEN** a session starts in project `alpha`, which holds two open items and one answered item
- **THEN** the session start context holds the pulse block in the board language naming the counts, the tokens, kinds and waiting of the items in the page's order, their summaries cut short, and the token of the answered item as a reply waiting

#### Scenario: A project with no items
- **WHEN** a session starts in project `beta`, whose project holds only closed items
- **THEN** the session start context holds no pulse block and is otherwise unchanged

#### Scenario: No store
- **WHEN** a session starts on a machine without a store
- **THEN** the session start context is as it was before the pulse board

#### Scenario: A board in the user's language (A9)
- **WHEN** the board language is the user's language and a session starts in a project with items
- **THEN** the pulse block holds no English fixed word

### Requirement: The block marks stale items and waiting replies

The block SHALL list the project's open items in the page's order, mark stale items, and name the tokens of answered items whose reply the agent has not picked up.

#### Scenario: A stale blocked item
- **WHEN** the project holds an item whose author has been silent for three days
- **THEN** the block lists that item in number order with the stale mark

### Requirement: A reply line has an exact grammar

A reply line SHALL be a prompt line that starts in its first column with `=`, followed at once by a spelling (a token `(?:q|[a-z]{2,4})[1-9][0-9]{0,8}`: two to four lower-case letters, or the single letter `q`, and a decimal number without leading zero of at most nine digits; or a 2.2.0 number: one to nine digits not starting with `0`, optionally `.` and one to nine digits not starting with `0`, optionally `@` and a device id) and then by the end of the line, or white space, or white space and `?` or `!` and then the end of the line or white space and text; any other character after the spelling makes it no reply. A reply line SHALL have one of three forms: a reply with words, a show (`?`, or a bare spelling, or `!` with nothing after it) and an insistence (`!` with words). The token SHALL be the same grammar the resolver of `pulse-board` accepts, so the hook and the resolver never disagree on what a token is. Lines SHALL be split on `\n` with a trailing `\r` removed. Lines starting with `>` and lines inside a fenced code block, fence lines included, SHALL be ignored. At most five distinct reply lines of one prompt SHALL be read, in the order of survival: the `!` forms and the plain replies first, then the shows, then the spellings that name no item, each in prompt order.

#### Scenario: Lines that are replies
- **WHEN** the prompt holds the lines `=osb12 yes, go ahead`, `=2.1 use the old schema`, `=7`, `=osb4 ?`, `=osb4` and `=osb4 ! do it`
- **THEN** the items `osb12`, `2.1`, `7` and `osb4` are recognised, the fourth and fifth as a show, the sixth as insistence

#### Scenario: Lines that are not replies
- **WHEN** the prompt holds `x=osb12`, `= osb12`, ` =osb12` (indented), `> =osb12`, `=osb012`, `=osb4abc`, `=osb1.0`, `=osb1,000`, `=osb12.`, `=osb12,`, `=osb4!do it`, `=q` or `=osb1234567890` (a number of ten digits)
- **THEN** no item is recognised

#### Scenario: The three forms
- **WHEN** the prompt holds `=osb4 fix it`, `=osb4 ?`, `=osb4` and `=osb4 !`
- **THEN** the first is a reply, the second and third are shows, and the fourth is a show too, since there is nothing to record

#### Scenario: An old displaced spelling
- **WHEN** the prompt holds the line `=1@dev-b use the old schema`
- **THEN** it is a reply line, the spelling resolves through the one resolver to the one item it names, and no device id reaches the hook's lines

#### Scenario: More than five reply lines
- **WHEN** the prompt holds seven reply lines: an insistence, a reply, two shows and three spellings that name no item
- **THEN** the hook reads the insistence, the reply, the two shows and one of the unknown spellings, and its last line says how many reply lines were not read

### Requirement: The prompt hook injects the item line and writes nothing

On a host with hooks, for each recognised reply line naming exactly one item, the prompt hook SHALL inject one line in the board language with the token, kind, state and project of the item and its summary cut to 300 characters in quotation marks after the fixed label `summary`, on one line with every quotation mark of its own made a single quote, so the item's text reads as data and cannot stand as an instruction of its own. In the item's own project the line SHALL say that the owner's line is a reply to act on, record and close; a `?` or a bare spelling says the item is shown and nothing is to be recorded; `!` says the same as a reply. When any reply line was not read, the last line SHALL say how many and ask that the owner send them again. The hook SHALL append no record to the store and never block the prompt, and SHALL answer within its time bound from the device-local state on disk: the snapshot, and the index of spellings beside it, which the hook SHALL read only when the prompt holds a reply line; a snapshot of the previous build without an index file SHALL be answered as before the index existed. When the refresh lock stays held past the hook's lock budget and no usable snapshot is on disk, the hook SHALL fold no stream and SHALL inject one line saying that the board could not be read just now and that the agent reads the item with `brain_pulse` before acting on the owner's line.

#### Scenario: A reply in the asking project
- **WHEN** the owner types `=osb2 use B` in a session of project `osb`, where item `osb2` is an open question
- **THEN** the hook injects one line naming item `osb2`, its kind, state, project and summary in quotation marks after the label `summary`, and the store holds no new record

#### Scenario: A summary with quotation marks
- **WHEN** the owner types `=osb2 use B` and the summary of `osb2` holds the text `say "yes" now`
- **THEN** the hook's line holds `summary "say 'yes' now"`, so the only quotation marks are the ones after the label

#### Scenario: A reply to a closed item
- **WHEN** the owner replies to an item that is `done`
- **THEN** the injected line says the item is done and that it is reopened with a reason if the reply needs it

#### Scenario: The hook fails
- **WHEN** the store cannot be read while the hook runs
- **THEN** the prompt goes on with no injected line and the failure is noted in the device-local hook audit

#### Scenario: The refresh lock is held by the watch loop
- **WHEN** the watch loop holds the refresh lock while the hook runs and a snapshot is on disk
- **THEN** the hook answers from the snapshot on disk within its time bound

#### Scenario: The lock budget spent with no snapshot
- **WHEN** the refresh lock stays held past the hook's lock budget and no usable snapshot is on disk, and the prompt holds a reply line
- **THEN** the hook folds no stream and injects one line saying that the board could not be read just now and to read the item with `brain_pulse` before acting

### Requirement: A reply to another group's item is reported and left untouched

When a recognised spelling names exactly one item of another project, a reply line (`=osb4 text`) SHALL inject one line in the board language saying that the item belongs to that project and that nothing was recorded, and naming the `?` and `!` forms; the board SHALL be unchanged. `=osb4 ?` or `=osb4` there SHALL show the item and record nothing. `=osb4 ! text` there SHALL inject a line instructing the agent to record the answer on the item by its immutable id and to do no work and no close, which stay with the item's project. A spelling that names no item SHALL inject one line saying so. A spelling that more than one item holds, held or lost (a renumber within seven days included) SHALL inject one line listing at most five such items, each with its current token, project, summary cut to 80 code points and raise time, then "and N more: read them with the tool" when more exist, then the closing instruction of the reply rule, and nothing SHALL be recorded; the tool and the command list every such item. Text inside a fenced block or on a quoted line never counts; text pasted without a fence or a quote mark cannot be told from typed text in what the host gives the hook, which the documentation states. Repetition or an agent's inference is not insistence.

#### Scenario: An item of another project
- **WHEN** the owner types `=osb4 do it` in a session of project `gf` and item `osb4` belongs to `osb`
- **THEN** the injected line says item `osb4` belongs to project `osb`, that nothing was recorded and how to show or insist, and the board is unchanged

#### Scenario: A show from another project (A6)
- **WHEN** the owner types `=osb4 ?` in a session of project `gf`
- **THEN** the item is shown and the board is unchanged

#### Scenario: Insistence from another project (A6)
- **WHEN** the owner types `=osb4 ! do it` in a session of project `gf` and the agent then records the answer by the item id
- **THEN** the answer is on `osb4` with the owner's words, and no close of `osb4` was written from project `gf`

#### Scenario: Fenced or quoted (A6)
- **WHEN** the same lines stand inside a fenced block or start with `>`
- **THEN** nothing is recognised and the board is unchanged

#### Scenario: An unknown number
- **WHEN** the owner types `=osb404 ok` and no item has that spelling
- **THEN** the injected line says no item has that spelling

#### Scenario: A displaced number
- **WHEN** the owner types `=osb4 yes` within seven days of a renumber
- **THEN** the injected line lists both items with their tokens, projects, summaries cut to 80 code points and raise times, then the closing instruction, and the store holds no new record

#### Scenario: A spelling that names seven items
- **WHEN** the owner types a spelling that names seven items
- **THEN** the injected line lists five candidates with summaries cut to 80 code points, then "and 2 more: read them with the tool", then the closing instruction, and the tool's read of the same spelling lists all seven

#### Scenario: A prompt without a reply line
- **WHEN** the owner submits a prompt without a reply line
- **THEN** the hook reads no index of spellings, injects nothing and the prompt costs what it did before the index

### Requirement: Hosts without hooks follow the rule from the instructions

On a host whose hooks do not run, the instructions of the server the agent connects to SHALL state the reply rule with its `?` and `!` forms and the rule that a spelling of another project records nothing unless the owner insists, the rule that owner-facing text is written in the board language, the rule that a child session or a subagent never writes the board, and the rule that no agent runs a writing subcommand of `o2b brain pulse` from a shell.

#### Scenario: Instructions name the rule
- **WHEN** the instructions are rendered for the full scope on a runtime that registers `brain_pulse`
- **THEN** they hold the reply rule with its forms, the language rule, the rule that a child session or a subagent never writes the board, and the rule that no agent runs a writing subcommand of the verb from a shell

### Requirement: The instructions reach every shipped scope and profile

These rules SHALL reach an agent in every scope and profile the product ships. The limit: an explicit tool window that withholds `brain_pulse` also withholds these rules, since they name the tool; a host that withholds it relies on the pre-tool hook for the shell-write prohibition.

#### Scenario: Instructions name the rule on every shipped scope
- **WHEN** the instructions are rendered for the full, writer or catalog scope, or the recall or minimal profile, on a runtime that registers `brain_pulse`
- **THEN** they hold the reply rule with its forms, the language rule, the rule that a child session or a subagent never writes the board, and the rule that no agent runs a writing subcommand of the verb from a shell

#### Scenario: An explicit window withholds the tool
- **WHEN** the server is started with an explicit tool window that leaves out `brain_pulse`
- **THEN** the instructions do not state these rules, and the withheld block names the tool

### Requirement: A pre-tool hook denies an agent's shell run of the verb's writes

On a host whose pre-tool hook sees a shell call, the hook SHALL deny, for every agent, the main thread included, a shell command any segment of which runs `o2b brain pulse answer`, `done`, `withdraw`, `reopen`, `checkpoint` or `rename` by the grammar of the 2.2.0 design (segments, stripped prefixes, the command word, wrappers to a depth of three), with a reason naming `brain_pulse`.

#### Scenario: The main thread runs a close
- **WHEN** the hook receives a `Bash` call without `agent_id` whose command is `cd repo && o2b brain pulse done osb5 --note x`
- **THEN** it prints a deny decision whose reason names `brain_pulse`

#### Scenario: A multi-line command
- **WHEN** the hook receives `Bash` calls whose commands are `cd repo`, a newline and `o2b brain pulse done osb5`; the same with a carriage return and newline; and `o2b brain \`, a newline and `pulse done 5`
- **THEN** it prints a deny decision for each

#### Scenario: An empty assignment
- **WHEN** the hook receives a `Bash` call whose command is `OPEN_SECOND_BRAIN_SESSION_ROLE= o2b brain pulse done osb5`
- **THEN** it prints a deny decision

#### Scenario: A launcher, a group or a runner in front
- **WHEN** the hook receives `Bash` calls whose commands are `nohup o2b brain pulse done osb5`, `env -i o2b brain pulse done osb5`, `sudo -u owner o2b brain pulse done osb5`, `(o2b brain pulse done osb5)`, `if true; then o2b brain pulse done osb5; fi`, `echo $(o2b brain pulse done osb5)`, `npx o2b brain pulse done osb5`, `bun ./bin/o2b.js brain pulse done 5` and `'o2b' brain pulse "done" 5`
- **THEN** it prints a deny decision for each

#### Scenario: A wrapper inside a command string
- **WHEN** the hook receives `Bash` calls whose commands are `bash -lc 'o2b brain pulse done osb5'`, `sh -c "o2b brain pulse done osb5"`, `bash -O extglob -c 'o2b brain pulse done osb5'`, `env - bash -c 'o2b brain pulse done osb5'` and `eval "o2b brain pulse done osb5"`
- **THEN** it prints a deny decision for each

#### Scenario: A runner's command string or a here-string runs the verb
- **WHEN** the hook receives `Bash` calls whose commands are `npx -c 'o2b brain pulse done osb5'`, `pnpm exec --call 'o2b brain pulse done osb5'`, `npm exec --call='o2b brain pulse done osb5'`, `bash <<< 'o2b brain pulse done osb5'` and `bash -c bash <<< 'o2b brain pulse done osb5'`
- **THEN** it prints a deny decision for each, and `cat <<< 'o2b brain pulse done osb5'` and `bash -c 'cat' <<< 'o2b brain pulse done osb5'` pass with no output

#### Scenario: A shell wrapper around the command
- **WHEN** the hook receives `shell` calls whose commands are the arrays `["bash", "-lc", "o2b brain pulse done osb5"]`, `["bash", "-l", "-c", "o2b brain pulse done osb5"]`, `["bash", "-euo", "pipefail", "-c", "o2b brain pulse done osb5"]` and `["env", "bash", "-c", "o2b brain pulse done osb5"]`
- **THEN** it prints a deny decision for each, and the array `["bash", "-lc", "o2b brain pulse show osb5"]` passes with no output

### Requirement: The hooks run on Windows

The prompt hook, the pre-tool hook and the session-end hook SHALL be registered for Claude Code and in the generated Codex hook file, with the Windows command form, within the Codex time cap, and SHALL handle prompts with CRLF line ends as lines.

#### Scenario: CRLF prompt
- **WHEN** the prompt is `ok\r\n=osb12 yes\r\n`
- **THEN** item `osb12` is recognised
