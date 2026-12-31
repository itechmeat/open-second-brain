# pulse-session Specification

## Purpose

What an agent session sees of the pulse board without asking for it, and how a reply the owner types as `=<number>` reaches the agent that raised the item, on hosts with hooks and on hosts without them.

## Requirements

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

### Requirement: The pulse block has English fixed words and names no language

The pulse block of the session start context SHALL have English fixed words and SHALL name no language. The line under its header SHALL be the one instruction on the language of the board's texts that `pulse-board` "The board has no language" states.

#### Scenario: Items in the user's language (A9)
- **WHEN** a session starts in a project whose items are written in the user's language
- **THEN** the pulse block's fixed words are English, its items' summaries are in the user's language, and the line under its header is that instruction

### Requirement: The block survives a compaction

The block SHALL be delivered on every session start the hook serves, the start after a context compaction included, and never on the post-compaction event, which carries no context. A start event that names a subagent SHALL deliver no block.

#### Scenario: After a compaction
- **WHEN** the host compacts the context of a session in project `alpha`, which holds open items, and fires the session start event with source `compact`
- **THEN** the context delivered for it holds the current pulse block, and the post-compaction event delivers nothing

#### Scenario: After a compaction inside a subagent
- **WHEN** the session start event has source `compact` and carries an `agent_id`
- **THEN** the delivered context holds no pulse block and no board duty

### Requirement: The session block stays within its budget

The pulse block's text SHALL be at most 562 characters in the host's own measure, not counting the untrusted-source framing every vault-derived block carries. Items that do not fit SHALL be counted in one closing `+<n> more` part. The block SHALL be placed after the scoped operator rules and before the topic heads.

#### Scenario: Many long items
- **WHEN** the group holds 25 open items, each with a 400-character summary
- **THEN** the block's text is within its budget and ends with the count of the items it does not show

#### Scenario: Order in the context
- **WHEN** the session start context holds scoped operator rules, topic heads and a pulse block
- **THEN** the pulse block comes after the scoped rules and before the topic heads

### Requirement: The block is charged before the heads and the pinned context

The block SHALL be delivered only when it fits beside the standing rules, the scoped rules and the session notices under the host's ceiling, and charged against the session start budget before the topic heads and the pinned context are sized, so they shrink to make room for it and the whole context stays within the ceiling.

#### Scenario: Near the host's ceiling
- **WHEN** the standing rules, the scoped rules and the memory context of a session fill the host's context ceiling and the group has open items
- **THEN** the delivered context still fits the ceiling with the pulse block in it, its memory context being the part that is cut

### Requirement: The block marks stale items and waiting replies

The block SHALL list the project's open items in the page's order, mark stale items, and name the tokens of answered items whose reply the agent has not picked up.

#### Scenario: A stale blocked item
- **WHEN** the project holds an item whose author has been silent for three days
- **THEN** the block lists that item in number order with the stale mark

### Requirement: Hosts without hooks get the block from brain_context

Every answer of `brain_context` SHALL carry a `pulse` field holding the same block for the server's group, or an empty string when the session block would be empty, the server has no group, the session is a child, or the machine is not on the store.

#### Scenario: A host without hooks
- **WHEN** an agent on a host without hooks calls `brain_context` in project `alpha`, which holds open items
- **THEN** the answer's `pulse` field holds the same block text the session start hook would inject

#### Scenario: A context answer without a memory layer
- **WHEN** `brain_context` answers on a vault without a `Brain` folder, or one whose memory cannot be examined
- **THEN** the answer still carries the `pulse` field

### Requirement: A reply line has an exact grammar

A reply line SHALL be a prompt line that starts in its first column with `=`, followed at once by a spelling and then by the end of the line, or white space, or white space and `?` or `!` and then the end of the line or white space and text; any other character after the spelling makes it no reply.

#### Scenario: Lines that are replies
- **WHEN** the prompt holds the lines `=osb12 yes, go ahead`, `=2.1 use the old schema`, `=7`, `=osb4 ?`, `=osb4` and `=osb4 ! do it`
- **THEN** the items `osb12`, `2.1`, `7` and `osb4` are recognised, the fourth and fifth as a show, the sixth as insistence

#### Scenario: Lines that are not replies
- **WHEN** the prompt holds `x=osb12`, `= osb12`, ` =osb12` (indented), `> =osb12`, `=osb012`, `=osb4abc`, `=osb1.0`, `=osb1,000`, `=osb12.`, `=osb12,`, `=osb4!do it`, `=q` or `=osb1234567890` (a number of ten digits)
- **THEN** no item is recognised

### Requirement: The spelling of a reply line is a token or an old number

The spelling of a reply line SHALL be a token `(?:q|[a-z0-9]{1,3}[a-z])[1-9][0-9]{0,8}`: letters of a project (two to four lower-case letters and digits, the last a letter) or `q`, and a number without leading zero of at most nine digits; or a 2.2.0 number: one to nine digits not starting with `0`, optionally `.` and one to nine digits not starting with `0`, optionally `@` and a device id.

#### Scenario: An old displaced spelling
- **WHEN** the prompt holds the line `=1@dev-b use the old schema`
- **THEN** it is a reply line, the spelling resolves through the one resolver to the one item it names, and no device id reaches the hook's lines

### Requirement: The hook and the resolver read one grammar of a token

The token of a reply line SHALL be the same grammar the resolver of `pulse-board` accepts, so the hook and the resolver never disagree on what a token is.

#### Scenario: Letters with a digit
- **WHEN** the prompt holds the lines `=o2b12 yes` and `=ab24 yes`
- **THEN** the first names item 12 of the project `o2b`, and the second item 24 of the project `ab`, as the resolver reads both

### Requirement: A reply line has one of three forms

A reply line SHALL have one of three forms: a reply with words, a show (`?`, or a bare spelling, or `!` with nothing after it) and an insistence (`!` with words).

#### Scenario: The three forms
- **WHEN** the prompt holds `=osb4 fix it`, `=osb4 ?`, `=osb4` and `=osb4 !`
- **THEN** the first is a reply, the second and third are shows, and the fourth is a show too, since there is nothing to record

### Requirement: At most five reply lines of a prompt are read

Lines SHALL be split on `\n` with a trailing `\r` removed. Lines starting with `>` and lines inside a fenced code block, fence lines included, SHALL be ignored. At most five distinct reply lines of one prompt SHALL be read, in the order of survival: the `!` forms and the plain replies first, then the shows, then the spellings that name no item, each in prompt order.

#### Scenario: More than five reply lines
- **WHEN** the prompt holds seven reply lines: an insistence, a reply, two shows and three spellings that name no item
- **THEN** the hook reads the insistence, the reply, the two shows and one of the unknown spellings, and its last line says how many reply lines were not read

### Requirement: Fenced code blocks hold no reply

Lines inside a fenced code block, its fence lines included, SHALL be ignored. A fence opens on a line that holds, after at most three spaces, a run of at least three backticks (the rest of the line holding no backtick) or at least three tildes; it closes on a line that holds, after at most three spaces, a run of the same character at least as long, followed only by spaces or tabs; a fence not closed runs to the end of the prompt.

#### Scenario: Fences
- **WHEN** the prompt holds a line `` ```inline``` ``, then `=12 yes`; and later a fence opened by ```` ``` ```` holding a line `~~~` and a line `=13 no`, closed by ```` ``` ````
- **THEN** item `12` is recognised and item `13` is not

### Requirement: The prompt hook injects the item line and writes nothing

On a host with hooks, for each recognised reply line naming exactly one item, the prompt hook SHALL inject one line, its fixed words English, with the token, kind, state and project of the item and its summary cut to 300 characters in quotation marks after the fixed label `summary`, on one line with every quotation mark of its own made a single quote, so the item's text reads as data and cannot stand as an instruction of its own.

#### Scenario: A summary with quotation marks
- **WHEN** the owner types `=osb2 use B` and the summary of `osb2` holds the text `say "yes" now`
- **THEN** the hook's line holds `summary "say 'yes' now"`, so the only quotation marks are the ones after the label

#### Scenario: A reply to a closed item
- **WHEN** the owner replies to an item that is `done`
- **THEN** the injected line says the item is done and that it is reopened with a reason if the reply needs it

### Requirement: The item line says what the owner's line asks for

In the item's own project the injected line SHALL say that the owner's line is a reply to act on, record and close; a `?` or a bare spelling says the item is shown and nothing is to be recorded; `!` says the same as a reply. When any reply line was not read, the last line SHALL say how many and ask that the owner send them again.

#### Scenario: A reply in the asking project
- **WHEN** the owner types `=osb2 use B` in a session of project `osb`, where item `osb2` is an open question
- **THEN** the hook injects one line naming item `osb2`, its kind, state, project and summary in quotation marks after the label `summary`, and the store holds no new record

### Requirement: The prompt hook answers from the state on disk

The prompt hook SHALL append no record to the store and never block the prompt, and SHALL answer within its time bound from the device-local state on disk: the snapshot, and the index of spellings beside it, which the hook SHALL read only when the prompt holds a reply line; a snapshot of the previous build without an index file SHALL be answered as before the index existed.

#### Scenario: The hook fails
- **WHEN** the store cannot be read while the hook runs
- **THEN** the prompt goes on with no injected line and the failure is noted in the device-local hook audit

#### Scenario: The refresh lock is held by the watch loop
- **WHEN** the watch loop holds the refresh lock while the hook runs and a snapshot is on disk
- **THEN** the hook answers from the snapshot on disk within its time bound

### Requirement: The prompt hook says when the board could not be read

When the refresh lock stays held past the hook's lock budget and no usable snapshot is on disk, the hook SHALL fold no stream and SHALL inject one line saying that the board could not be read just now and that the agent reads the item with `brain_pulse` before acting on the owner's line.

#### Scenario: The lock budget spent with no snapshot
- **WHEN** the refresh lock stays held past the hook's lock budget and no usable snapshot is on disk, and the prompt holds a reply line
- **THEN** the hook folds no stream and injects one line saying that the board could not be read just now and to read the item with `brain_pulse` before acting

### Requirement: A reply to another group's item is reported and left untouched

When a recognised spelling names exactly one item of another project, a reply line (`=osb4 text`) SHALL inject one line in English saying that the item belongs to that project and that nothing was recorded, and naming the `?` and `!` forms; the board SHALL be unchanged. `=osb4 ?` or `=osb4` in a prompt of another project SHALL show the item and record nothing.

#### Scenario: An item of another project
- **WHEN** the owner types `=osb4 do it` in a session of project `gf` and item `osb4` belongs to `osb`
- **THEN** the injected line says item `osb4` belongs to project `osb`, that nothing was recorded and how to show or insist, and the board is unchanged

#### Scenario: A show from another project (A6)
- **WHEN** the owner types `=osb4 ?` in a session of project `gf`
- **THEN** the item is shown and the board is unchanged

### Requirement: An insisted reply to another project's item is recorded by its id

`=osb4 ! text` in a prompt of another project SHALL inject a line instructing the agent to record the answer on the item by its immutable id and to do no work and no close, which stay with the item's project. Repetition or an agent's inference is not insistence.

#### Scenario: Insistence from another project (A6)
- **WHEN** the owner types `=osb4 ! do it` in a session of project `gf` and the agent then records the answer by the item id
- **THEN** the answer is on `osb4` with the owner's words, and no close of `osb4` was written from project `gf`

### Requirement: A spelling that names no item or several records nothing

A spelling that names no item SHALL inject one line saying so. A spelling that more than one item holds, held or lost (a renumber within seven days included) SHALL inject one line listing at most five such items, each with its current token, project, summary cut to 80 code points and raise time, then "and N more: read them with the tool" when more exist, then the closing instruction of the reply rule, and nothing SHALL be recorded; the tool and the command list every such item.

#### Scenario: An unknown number
- **WHEN** the owner types `=osb404 ok` and no item has that spelling
- **THEN** the injected line says no item has that spelling

#### Scenario: A displaced number
- **WHEN** the owner types `=osb4 yes` within seven days of a renumber
- **THEN** the injected line lists both items with their tokens, projects, summaries cut to 80 code points and raise times, then the closing instruction, and the store holds no new record

#### Scenario: A spelling that names seven items
- **WHEN** the owner types a spelling that names seven items
- **THEN** the injected line lists five candidates with summaries cut to 80 code points, then "and 2 more: read them with the tool", then the closing instruction, and the tool's read of the same spelling lists all seven

### Requirement: Quoted text is no reply

Text inside a fenced block or on a quoted line SHALL never count as a reply; text pasted without a fence or a quote mark cannot be told from typed text in what the host gives the hook, which the documentation states.

#### Scenario: Fenced or quoted (A6)
- **WHEN** the same lines stand inside a fenced block or start with `>`
- **THEN** nothing is recognised and the board is unchanged

#### Scenario: A prompt without a reply line
- **WHEN** the owner submits a prompt without a reply line
- **THEN** the hook reads no index of spellings, injects nothing and the prompt costs what it did before the index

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

### Requirement: A pre-tool hook denies a subagent's write

On a host whose pre-tool hook sees a `brain_pulse` call, the hook SHALL deny a call whose `op` is `write` when the payload marks a subagent (`agent_id` present) or the hook's environment sets `OPEN_SECOND_BRAIN_SESSION_ROLE` to `child`, with a reason telling it to report instead. A read and every call of a main session SHALL pass with no output.

#### Scenario: A subagent writes
- **WHEN** the pre-tool hook receives a `brain_pulse` call with `op` `write` and an `agent_id`
- **THEN** it prints a deny decision whose reason says a subagent puts its questions into its report

#### Scenario: A subagent reads
- **WHEN** the hook receives a `brain_pulse` call with `op` `read` and an `agent_id`
- **THEN** it prints nothing and the call proceeds

### Requirement: A pre-tool hook denies an agent's shell run of the verb's writes

On a host whose pre-tool hook sees a shell call, the hook SHALL deny, for every agent, the main thread included, a shell command any segment of which runs one of the owner's verbs (`owner-verbs`), those of `o2b brain pulse` among them, by one grammar (segments, stripped prefixes, the command word, wrappers to a depth of three), naming `brain_pulse`. Only words written out SHALL count, except the program in front. It SHALL also deny a command whose text names a write route of the pulse page.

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

#### Scenario: A post to the page
- **WHEN** the hook receives a `Bash` call without `agent_id` whose command is `cd repo && curl -X POST http://127.0.0.1:7857/seen -d '{}'`
- **THEN** it prints a deny decision whose reason names the pulse page

#### Scenario: A computed program
- **WHEN** the hook receives `Bash` calls whose commands are `$O2B brain pulse done osb5`, `$B src/cli/main.ts brain pulse done osb5` and `bun run --no-install $W/src/cli/deps-bootstrap.ts brain pulse done osb5`
- **THEN** it prints a deny decision for each

### Requirement: The verb named only as data passes

A command naming the verb only as data, and the accepted misses D12 lists, SHALL pass with no output, except inside `cmd`, `powershell` or `pwsh` ("The Windows shells are judged by their text").

#### Scenario: The verb named as data passes
- **WHEN** the hook receives `Bash` calls whose commands are `echo "o2b brain pulse done 5"`, `grep -F "o2b brain pulse done" docs`, `git commit -m "o2b brain pulse done 5"` and `zg --rg -F 'o2b brain pulse done'`
- **THEN** it prints nothing for each, and each call proceeds

### Requirement: The Windows shells are judged by their text

Inside `cmd`, `powershell` or `pwsh`, the text after the shell's switch SHALL be judged as a command whatever it is meant as, so the verb there is denied also as data.

#### Scenario: Windows shells around the command
- **WHEN** the hook receives `Bash` calls whose commands are `cmd /c"o2b brain pulse done 5"`, `pwsh -OutputFormat Text -Command "o2b brain pulse done 5"`, `cmd /c echo "o2b brain pulse done 5"`, `cmd /c o2b brain pulse list` and `echo cmd /c o2b brain pulse done 5`, and `exec_command` calls with the arrays `["pwsh", "-Command", "echo", "hi;", "o2b", "brain", "pulse", "done", "5"]` and `["cmd.exe", "/c", "git", "commit", "-m", "fix; o2b brain pulse done 5"]`
- **THEN** it prints a deny decision for each call whose text inside `cmd`, `powershell` or `pwsh` holds the verb, also as data, and prints nothing for the reading call and the one that only names `cmd` as data

#### Scenario: Commands that pass
- **WHEN** the hook receives `Bash` calls whose commands are `o2b brain pulse show 5`, `o2b brain pulse`, `o2b brain pulse trigger test`, `o2b brain pulse trigger run` and `o2b brain attention-flows`
- **THEN** it prints nothing for each, and each call proceeds

#### Scenario: Accepted misses
- **WHEN** the hook receives `Bash` calls whose commands are `./close-item.sh 5` (a script file that runs the verb), `close5` (an alias or a shell function), the verb echoed into a shell's standard input (a shell reading its script from a pipe) and a script file fed to a shell's standard input (a shell reading its script from a redirected file)
- **THEN** it prints nothing for each, and the program refuses the verb there (`owner-verbs`)

### Requirement: The pre-tool hook checks the tool name itself

The hook SHALL act only on a call whose tool name is `brain_pulse`, alone or after a server prefix ending in `__`, or one of the shell tools `Bash`, `exec_command` and `shell`, because some hosts run pre-tool hooks for every tool. Every call of another tool SHALL pass with no output.

#### Scenario: Another tool
- **WHEN** the hook receives a call of another tool whose input carries `op` `write` and a `command` `o2b brain pulse done 5`, from a subagent or in a child session
- **THEN** it prints nothing and the call proceeds

### Requirement: The hooks run on Windows

The prompt hook, the pre-tool hook and the session-end hook SHALL be registered for Claude Code and in the generated Codex hook file, with the Windows command form, within the Codex time cap, and SHALL handle prompts with CRLF line ends as lines.

#### Scenario: CRLF prompt
- **WHEN** the prompt is `ok\r\n=osb12 yes\r\n`
- **THEN** item `osb12` is recognised

### Requirement: The session-end hook appends one end record

On a host with hooks, the session-end event of a main session on the brain store SHALL append one `pulse-session-end` record for the session's project and session stamp when that session has a block of work lines on the board (a session that wrote none appends nothing), through the session-end hook entry point registered beside the existing session-end hooks. A second event for the same session SHALL append nothing more.

#### Scenario: A main session ends (A12)
- **WHEN** a main session of project `alpha` that wrote work lines ends
- **THEN** one `pulse-session-end` record is appended for its project and session, and its block leaves the page at the next fold

### Requirement: The end of a subagent or a child session is not recorded

The session-end event of a subagent (an `agent_id` in the payload) or of a child session (`OPEN_SECOND_BRAIN_SESSION_ROLE` `child`) SHALL append nothing.

#### Scenario: A subagent ends
- **WHEN** the session-end event carries an `agent_id`
- **THEN** no record is appended

### Requirement: The session-end hook never blocks the event

The session-end hook SHALL never block the event, and a failure SHALL be noted in the device-local hook audit.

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

### Requirement: The session block names a project by its display name

The header of a session's pulse block SHALL name the project by its display name when one is set, rendered defensively, and as before otherwise, within the block's budget. The block of a session in a folder with no project, before its first write, SHALL be as before this change and SHALL carry no line about an adoption.

#### Scenario: A named project
- **WHEN** the display name `My App` is set for the project of key `my-app` and a session of that project starts
- **THEN** the block's header names `My App`, and without the name it names `my-app`

#### Scenario: A name of 64 code points
- **WHEN** the project's display name is 64 code points long and the project holds open items
- **THEN** the block stays within its budget

#### Scenario: Before the first write from a folder with no project
- **WHEN** a session starts in a folder with no project whose 2.2.0 group nobody adopted holds open items
- **THEN** the block shows those items as it did before this change, and carries no line about the adoption

### Requirement: The session block budgets its text as printed

The budget of the session block SHALL count the block as it is printed, after its text is neutralised (a tag-like `<` printed as `&lt;`). A label too long for the least block (the header, the replies line naming no item, the count of every item) SHALL be cut with the block's ellipsis `...` to the longest prefix that fits; the budget SHALL never be raised for it.

#### Scenario: A name and summaries that grow when neutralised
- **WHEN** the display name is 21 `<b>` tags and an `x`, and the summaries of the project's items hold tags
- **THEN** the block as printed, every `<` of a tag as `&lt;`, stays within its budget

#### Scenario: A name too long for the block
- **WHEN** the display name is 64 emoji and the host measures the block in UTF-8 bytes
- **THEN** the header names the longest prefix of the name that fits followed by `...`, and the block stays within its budget, counted in those bytes

### Requirement: An injected line names a project by its display name

Every line the prompt hook injects that names a project (an item of another project, the candidates of a spelling that names several items) SHALL name it by its display name when one is set, rendered defensively, and as before otherwise. Nothing else of the reply rule SHALL change.

#### Scenario: An item of a named project
- **WHEN** the display name `My App` is set for `my-app` and the owner types `=ma1 yes` in a session of another project, where `ma1` is an item of `my-app`
- **THEN** the injected line says item `ma1` belongs to project `My App`, and nothing is recorded

#### Scenario: Candidates of a spelling
- **WHEN** a spelling names two items, one of the named project `my-app`
- **THEN** the injected line names that candidate's project `My App`

### Requirement: The pre-tool hook denies the owner's naming, adoption and pulse settings

On a host whose pre-tool hook sees a shell call, the hook SHALL deny, for every agent, the main thread included, by the grammar that denies `o2b brain pulse rename`, a shell command any segment of which runs `o2b brain pulse name` or `adopt`, or `o2b brain settings set` or `unset` of `pulse.project_names` or `pulse.project_order` under any spelling the settings command accepts for them (with or without `brain.`, with white space around), with a reason naming `brain_pulse`.

#### Scenario: The owner's naming and adoption from a shell
- **WHEN** the hook receives a `Bash` call without `agent_id` whose command is `cd repo && o2b brain pulse name my-app "My App"`, a `Bash` call `o2b brain pulse adopt zz q`, and a `shell` call with the array `["bash", "-lc", "o2b brain pulse adopt zz q"]`
- **THEN** it prints a deny decision for each, whose reason names `brain_pulse`, and the same calls written for a Windows shell are denied too

#### Scenario: A wrapper and a multi-line command
- **WHEN** the hook receives `Bash` calls whose commands are `bash -lc 'o2b brain pulse name my-app Shop'`, `env -i o2b brain pulse adopt zz q`, and `cd repo`, a newline and `o2b brain pulse name my-app Shop`
- **THEN** it prints a deny decision for each

#### Scenario: The settings command on a pulse setting, under every spelling
- **WHEN** the hook receives `Bash` calls whose commands are `o2b brain settings set pulse.project_names "my-app My App"`, `o2b brain settings set brain.pulse.project_names "my-app My App"`, `o2b brain settings set " pulse.project_names " x`, `o2b brain settings unset pulse.project_names`, `o2b brain settings set pulse.project_order 01J` and `o2b brain settings unset brain.pulse.project_order`
- **THEN** it prints a deny decision for each, and the same calls in an array and for a Windows shell are denied too

#### Scenario: The settings command elsewhere
- **WHEN** the hook receives `Bash` calls whose commands are `o2b brain settings set pulse.language en`, `o2b brain settings get pulse.project_names` and `o2b brain settings list`
- **THEN** it prints no decision for any of them

#### Scenario: The verb named as data
- **WHEN** the hook receives a `Bash` call whose command is `cat <<< 'o2b brain pulse name my-app My App'`
- **THEN** it passes with no output

### Requirement: The hook reads every word as Bash passes it

The hook SHALL read each word as Bash passes it, an ANSI-C string cut at the first NUL it decodes to, and a word the shell computes or reads by the locale SHALL be read in every way it may expand where the verb's words stand: a word its literal start allows, no word, several words after the binary written out, and for a program word each launcher the grammar lists with its own flags.

#### Scenario: A word cut at a NUL, and a word the shell computes
- **WHEN** the hook receives `Bash` calls whose commands are `o2b brain pulse $'adopt\0x' zz q` and `C=name; o2b brain pulse $C my-app Shop`
- **THEN** it prints a deny decision for each

#### Scenario: A word that expands to nothing, and a computed launcher
- **WHEN** the hook receives `Bash` calls whose commands are `unset X; o2b $X brain pulse adopt zz q`, `unset X; o2b $X brain settings unset pulse.project_names` and `L=command; "$L" -- o2b brain pulse adopt zz q`
- **THEN** it prints a deny decision for each

#### Scenario: An ordinary command with a computed argument
- **WHEN** the hook receives `Bash` calls whose commands are `o2b brain pulse list --project "$P"`, `o2b brain settings set recall.k "$K"` and `o2b brain settings set --vault="$PWD" pulse.language en`
- **THEN** it prints no decision for any of them

### Requirement: The hook's guarantee is stated for what it sees

The documentation of the hook SHALL state that its denial holds only for the forms its grammar sees on a host whose pre-tool hook runs, and SHALL name what it does not see: a script file, an alias or a shell function, the binary with more words in one variable or expansion, a launcher the grammar does not list, a script read from a pipe or a redirected file, and every call on a host whose pre-tool hook does not run.

#### Scenario: A command held in a variable
- **WHEN** the hook receives a `Bash` call whose command is `C="o2b brain pulse name my-app Shop"; $C`
- **THEN** it prints no decision, and the documentation names this form among the paths the hook does not see

### Requirement: The session block counts notices apart

The header of the session block SHALL count the open items that are not notices, the answered items, the open notices and the stale items, which no notice is among, in English words. The block SHALL list the open notices after the asks and the answered items, ordered by newest change first, each marked by its kind, within the block's budget.

#### Scenario: Asks, an answered item and notices
- **WHEN** a session starts in project `alpha`, which holds two open questions, one answered approval and three open notices
- **THEN** the block's header reads "2 open, 1 answered, 3 notices, 0 stale", and the block lists the two questions, then the notices from the newest to the oldest, each line naming its kind

#### Scenario: A notice in the user's language
- **WHEN** the project holds an open notice written in the user's language
- **THEN** the header counts it under the English word for notices, and its line shows the summary as written

#### Scenario: A burst of notices
- **WHEN** the project holds fifteen open notices raised before two open questions
- **THEN** the block lists both questions before any notice and ends with the count of the items it does not show

#### Scenario: A notice of a silent agent
- **WHEN** the project holds one question and one notice, both raised four days ago by an agent silent since
- **THEN** the header counts 1 stale, the question's line carries the stale word and the notice's line does not

### Requirement: The session block's footer carries the notice rule

The closing line of the session block SHALL carry the notice rule's duty, in English and in the wording the rule's one definition gives, with the list of the outcome kinds and `brain_pulse` named. The replies line SHALL carry the same sentence, and the ask rule's clause SHALL follow it in both. While `pulse.turn_reminder` is on, the block SHALL be injected also on an empty board, carrying its header, the footer and nothing else of the board, and SHALL stay within its budget.

#### Scenario: The footer in English
- **WHEN** a session starts in a project with one open item and no answered item
- **THEN** the block holds the sentence "Each turn: merge, release, verdict, failure, published task, changed decision, on the board with brain_pulse.", followed by the ask rule's clause

#### Scenario: The footer beside texts in the user's language
- **WHEN** the same session starts and the item is written in the user's language
- **THEN** the footer is the same English sentence

#### Scenario: Replies that wait
- **WHEN** the project holds an answered item
- **THEN** the line that names its token holds the same sentence, followed by the ask rule's clause

#### Scenario: A long project name
- **WHEN** the project's display name is 64 code points long and the project holds open items
- **THEN** the block, its footer included, stays within its budget

#### Scenario: A project with nothing live
- **WHEN** a session starts in a project that holds only closed items and `pulse.turn_reminder` is on
- **THEN** the session start context holds the block with the footer, and no item line and no address of the web page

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

### Requirement: The pre-tool hook denies a shell call that names a write route of the page

The hook SHALL deny, for every agent, the main thread included, a shell call whose command text, read as one string with no shell parsing, holds a colon, a port from 7857 to 7866 (leading zeros allowed) not followed by a digit, a run of characters that are neither white space nor a quote, then `/seen` or `/order` not followed by a letter, a digit or one of `_`, `-`, `.`, `%`, `/`. The reason SHALL name the pulse page and the owner's authority. Every other call SHALL pass with no output.

#### Scenario: A post that marks a notice seen
- **WHEN** the hook receives a `Bash` call without `agent_id` whose command is `curl -X POST http://127.0.0.1:7857/seen -H 'Origin: http://127.0.0.1:7857' -H 'Content-Type: application/json' -d '{"item":"x","seen":null}'`
- **THEN** it prints a deny decision whose reason names the pulse page and the owner's authority

#### Scenario: The order route, the token prefix and the ports the page moves to
- **WHEN** the hook receives `Bash` calls whose commands are `curl -X POST http://localhost:7860/tok3n/order -d '{"order":[]}'` and `curl -X POST 'http://127.0.0.1:7866/seen?x=1'`
- **THEN** it prints a deny decision for each

#### Scenario: Any client and any spelling of the address
- **WHEN** the hook receives calls whose commands are `wget --post-data=x http://[::1]:7857/seen`, `node -e "fetch('http://127.1:7858/seen',{method:'POST'})"`, `python3 -c "import urllib.request as u; u.urlopen(u.Request('http://0.0.0.0:7857/order', b'{}'))"`, `curl -X POST http://pulse.example.org:7857/seen`, `curl -X POST http://127.0.0.1:07857/seen`, `curl -X POST http://127.0.0.1:7857'/se'en` and the array `["pwsh", "-Command", "Invoke-RestMethod -Method Post http://localhost:7857/seen"]`
- **THEN** it prints a deny decision for each

#### Scenario: The shell tools read an argument array under either key
- **WHEN** the hook receives an `exec_command` call whose `cmd` is the array `["bash", "-lc", "curl -X POST http://127.0.0.1:7857/seen"]` and one whose `cmd` is the array `["env", "curl", "-X", "POST", "http://127.0.0.1:7857/seen"]`
- **THEN** it prints a deny decision for each

#### Scenario: A quote or a line continuation inside the address
- **WHEN** the hook receives `Bash` calls whose commands are `curl -X POST "http://127.0.0.1:7857"'/seen'`, `curl -X POST http://127.0.0.1:'7857'/seen` and a command whose address is split by a backslash at the end of a line
- **THEN** it prints a deny decision for each, since the text is judged as a copy from which every backslash-newline pair and every single and double quote character is removed as well, and a match in either denies

#### Scenario: A subagent
- **WHEN** the hook receives the first call with a non-empty `agent_id`
- **THEN** it prints the same deny decision

#### Scenario: Reads and other addresses pass
- **WHEN** the hook receives `Bash` calls whose commands are `curl http://127.0.0.1:7857/`, `curl http://127.0.0.1:7857/board.json`, `curl -N http://127.0.0.1:7857/events`, `curl http://127.0.0.1:7857/health`, `curl -X POST http://127.0.0.1:3000/order -d '{}'`, `curl http://127.0.0.1:7857/seenlist`, `curl http://127.0.0.1:7857/order/7` and `curl http://127.0.0.1:78570/seen`
- **THEN** each passes with no output

#### Scenario: The address as data
- **WHEN** the hook receives a `Bash` call whose command is `echo "http://127.0.0.1:7857/seen"`, and one that writes a file with `cat > notes.md <<'EOF'`, a body that holds that address, and `EOF`
- **THEN** the first is denied, since the text is not parsed, and the second passes, since the gate holds the body of that here-document to be data

#### Scenario: What the rule does not see
- **WHEN** the hook receives `Bash` calls whose commands are `P=7857; curl -X POST "http://127.0.0.1:$P/seen"`, `curl -X POST https://pulse.example.org/seen`, `curl -X POST http://127.0.0.1:41234/seen`, `exec 3<>/dev/tcp/127.0.0.1/7857; printf 'POST /seen HTTP/1.1' >&3`, `curl --connect-to ::127.0.0.1:7857 http://pulse.example.org/seen`, `curl -X POST http://127.0.0.1:07856/seen` and `bun run mark-seen.ts`
- **THEN** each passes with no output: a computed address, a published host name without the port, a port the system chose, a client that writes the request itself on a socket it opens, an address the client's own options rewrite, a neighbour port of the range and a script file are accepted misses, which the documentation and the header of the hook name

### Requirement: The tail tells agents to hand the owner the exact command

The first sentence of `PULSE_TAIL_PARAGRAPH` SHALL instruct agents that when the board needs an owner-only change (ending a notice, moving an item to its project, adopting a group, naming or ordering projects), they do not stop at saying they cannot but give the owner the exact command with token and project. The core shell guard SHALL also name `move`, while keeping the core within 2048 characters and every guard within 4096 in every scope. On Claude Code the writer alone holds the tail.

#### Scenario: Instructions carry the sentence and stay within offsets
- **WHEN** the full, writer and catalog instructions of a vault without a purpose are rendered with agent names of 9 and 64 characters
- **THEN** the tail opens with the owner-command sentence, the core shell guard names `move`, the core ends at or before 2048, every guard ends at or before 4096, and the writer tail ends at or before 4096

### Requirement: The pre-tool hook denies an agent's shell run of move

The pre-tool hook SHALL deny an agent's shell run of `o2b brain pulse move` everywhere it denies `adopt`: main session, subagent, and child session; `Bash`, `exec_command`, and `shell`; string and argument-array forms; and Windows shell invocations.

#### Scenario: Shell runs of move are denied
- **WHEN** the hook receives a `Bash`, `exec_command`, or `shell` call running `o2b brain pulse move al1 beta` as a string, an array, or under a Windows shell, from a main session, subagent, or child session
- **THEN** it prints a deny decision naming `brain_pulse` and `move`

### Requirement: The hook leaves computed words to the program and refuses the statement

The hook SHALL let a command pass whose words of a verb are computed by the shell, since the program checks the call (`owner-verbs`). It SHALL deny every entry of the table of owner's verbs that is written out, and a command whose text names the program and `--as-owner`, the body of a here-document that is certain to be data left out. A command made only of parts that print, search, record or send text SHALL pass, and so SHALL a form of a verb that writes nothing.

#### Scenario: The statement of the owner
- **WHEN** the hook receives a `Bash` call whose command is `run() { o2b "$@"; }; run brain pulse done 5 --as-owner`
- **THEN** it prints a deny decision

#### Scenario: Computed words are left to the program
- **WHEN** the hook receives `Bash` calls whose commands are `run() { bun src/cli/main.ts "$@"; }`, `for c in status doctor; do o2b $c; done`, `$A $B $C`, and a here-document for an interpreter with a line of three words in backticks
- **THEN** it prints nothing for each, and each call proceeds

### Requirement: A cut summary ends at a word

Where a line for an agent (the session block, a reply line, a compact listing) has no room for a whole summary, the summary SHALL end at the end of a word with an ellipsis, and SHALL be cut inside a word only when the words before it fill less than half of the room.

#### Scenario: A long summary an earlier release stored
- **WHEN** the board holds an item whose summary has 400 characters in words, and the session block and the compact listing are built
- **THEN** each holds the beginning of the summary up to the end of a word, and an ellipsis

#### Scenario: A summary without spaces
- **WHEN** the summary has 400 characters and no white space
- **THEN** it is cut where the room ends, with an ellipsis

### Requirement: The last line of a start text gives way to the block

The line at the end of a start text on what is missing SHALL never cost a session its pulse block. Where both do not fit under the host's limit, that line SHALL take its short form first, and then the text of lower rank SHALL be cut.

#### Scenario: Operator rules that fill the start text
- **WHEN** the operator's rules and the block together are the longest text that 2.7.1 delivered with its block, whether or not rules are left out
- **THEN** the block is delivered whole, and the last line still gives the counts, their reasons and how to read the rest
