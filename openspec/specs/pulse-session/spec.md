# pulse-session Specification

## Purpose

What an agent session sees of the pulse board without asking for it, and how a reply the owner types as `=<number>` reaches the agent that raised the item, on hosts with hooks and on hosts without them.

## Requirements

### Requirement: The session start context carries the group's board

On a machine on the brain store, the session start context of a session SHALL carry one pulse block for the session's group (resolved from the session's working directory as `pulse-board` "A session's group is its project, with no setup" states) when that group has open or answered items. A group without such items, and a session with no group, SHALL add nothing, not even a header.

#### Scenario: A project with items
- **WHEN** a session starts in project `alpha`, which holds two open items and one answered item
- **THEN** the session start context holds the pulse block naming the board language, the counts, the numbers, kinds and waiting of the items, their summaries cut short, and the number of the answered item as a reply waiting

#### Scenario: A project with no items
- **WHEN** a session starts in project `beta`, whose group holds only work lines and closed items
- **THEN** the session start context holds no pulse block and is otherwise unchanged

#### Scenario: No store
- **WHEN** a session starts on a machine without a store
- **THEN** the session start context is as it was before this feature

### Requirement: The block survives a compaction

The block SHALL be delivered on every session start the hook serves, the start after a context compaction included, and never on the post-compaction event, which carries no context.

#### Scenario: After a compaction
- **WHEN** the host compacts the context of a session in project `alpha`, which holds open items, and fires the session start event with source `compact`
- **THEN** the context delivered for it holds the current pulse block, and the post-compaction event delivers nothing

### Requirement: The session block stays within its budget

The pulse block's text SHALL be at most 400 characters in the host's own measure, not counting the untrusted-source framing every vault-derived block carries. Items that do not fit SHALL be counted in one closing `+<n> more` part. The block SHALL be placed after the scoped operator rules and before the topic heads.

#### Scenario: Many long items
- **WHEN** the group holds 25 open items, each with a 400-character summary
- **THEN** the block's text is at most 400 characters and ends with the count of the items it does not show

#### Scenario: Order in the context
- **WHEN** the session start context holds scoped operator rules, topic heads and a pulse block
- **THEN** the pulse block comes after the scoped rules and before the topic heads

### Requirement: The block is charged before the heads and the pinned context

The block SHALL be delivered only when it fits beside the standing rules, the scoped rules and the session notices under the host's ceiling, and charged against the session start budget before the topic heads and the pinned context are sized, so they shrink to make room for it and the whole context stays within the ceiling.

#### Scenario: Near the host's ceiling
- **WHEN** the standing rules, the scoped rules and the memory context of a session fill the host's context ceiling and the group has open items
- **THEN** the delivered context still fits the ceiling with the pulse block in it, its memory context being the part that is cut

### Requirement: The block marks stale items and waiting replies

The block SHALL list blocked items first in board order, mark stale items, and name the numbers of answered items whose reply the agent has not picked up.

#### Scenario: A stale blocked item
- **WHEN** the group holds a blocked item whose author has been silent for four days
- **THEN** the block lists that item first with the stale mark

### Requirement: Hosts without hooks get the block from brain_context

Every answer of `brain_context` SHALL carry a `pulse` field holding the same block for the server's group, or an empty string when the session block would be empty, the server has no group, or the machine is not on the store.

#### Scenario: A host without hooks
- **WHEN** an agent on a host without hooks calls `brain_context` in project `alpha`, which holds open items
- **THEN** the answer's `pulse` field holds the same block text the session start hook would inject

#### Scenario: A context answer without a memory layer
- **WHEN** `brain_context` answers on a vault without a `Brain` folder, or one whose memory cannot be examined
- **THEN** the answer still carries the `pulse` field

### Requirement: A reply line has an exact grammar

A reply line SHALL be a prompt line that starts in its first column with `=`, followed at once by a number (one to nine digits not starting with `0`, optionally `.` and one to nine digits not starting with `0`) and then by the end of the line or white space; any other character after the number makes it no reply. Lines SHALL be split on `\n` with a trailing `\r` removed. Lines starting with `>` SHALL be ignored. At most five reply lines of one prompt SHALL be handled.

#### Scenario: Lines that are replies
- **WHEN** the prompt holds the lines `=12 yes, go ahead`, `=2.1 use the old schema` and `=7`
- **THEN** items `12`, `2.1` and `7` are recognised

#### Scenario: Lines that are not replies
- **WHEN** the prompt holds `x=12`, `= 12`, ` =12` (indented), `> =12`, `=012`, `=12abc`, `=1.0`, `=1.2.3`, `=1,000`, `=12.`, `=12,` or `=1@dev-b`
- **THEN** no item is recognised

### Requirement: Fenced code blocks hold no reply

Lines inside a fenced code block, its fence lines included, SHALL be ignored. A fence opens on a line that holds, after at most three spaces, a run of at least three backticks (the rest of the line holding no backtick) or at least three tildes; it closes on a line that holds, after at most three spaces, a run of the same character at least as long, followed only by spaces or tabs; a fence not closed runs to the end of the prompt.

#### Scenario: Fences
- **WHEN** the prompt holds a line `` ```inline``` ``, then `=12 yes`; and later a fence opened by ```` ``` ```` holding a line `~~~` and a line `=13 no`, closed by ```` ``` ````
- **THEN** item `12` is recognised and item `13` is not

### Requirement: The prompt hook injects the item line and writes nothing

On a host with hooks, for each recognised reply line naming an item of the session's group, the prompt hook SHALL inject one line with the number, kind, state and project of the item and its summary cut to 300 characters, saying the owner's line is a reply to act on, record and close. The hook SHALL append no record to the store and never block the prompt.

#### Scenario: A reply in the asking project
- **WHEN** the owner types `=12 use the second option` in a session of project `alpha`, where item `12` is an open question
- **THEN** the hook injects one line naming item `12`, its kind, state, project and summary, and the store holds no new record

#### Scenario: A reply to a closed item
- **WHEN** the owner replies to an item that is `done`
- **THEN** the injected line says the item is done and that it is reopened with a reason if the reply needs it

#### Scenario: The hook fails
- **WHEN** the store cannot be read while the hook runs
- **THEN** the prompt goes on with no injected line and the failure is noted in the device-local hook audit

### Requirement: A reply to another group's item is reported and left untouched

When a recognised number names an item of another group, the injected line SHALL say that the item belongs to that project and that nothing was done with it. A number that names no item SHALL inject one line saying so. A number that more than one item holds, held or lost SHALL inject one line naming every such item with its current number (a displaced one as `<number>@<device>`) and its project, instead of the line for one item.

#### Scenario: An item of another project
- **WHEN** the owner types `=12 yes` in a session of project `beta` and item `12` belongs to `alpha`
- **THEN** the injected line says item `12` belongs to project `alpha` and was not changed, and item `12` is unchanged

#### Scenario: An unknown number
- **WHEN** the owner types `=404 ok` and no item has number `404`
- **THEN** the injected line says no item has that number

#### Scenario: A displaced number
- **WHEN** the owner types `=1 yes`, item `1` of project `alpha` holds number `1`, and an item of project `beta` lost it and shows as `1@dev-b`
- **THEN** the injected line names item `1` of project `alpha` and item `1@dev-b` of project `beta`, and the store holds no new record

### Requirement: Hosts without hooks follow the rule from the instructions

On a host whose hooks do not run, the instructions of the server the agent connects to SHALL state the reply rule, so the agent reads the item with `brain_pulse` before acting on a line that starts with `=` and a number, the rule that a child session or a subagent never writes the board, and the rule that no agent runs a writing subcommand of `o2b brain pulse` from a shell.

#### Scenario: Instructions name the rule
- **WHEN** the instructions are rendered for the full scope on a runtime that registers `brain_pulse`
- **THEN** they hold the reply rule, the rule that a child session or a subagent never writes the board, and the rule that no agent runs a writing subcommand of the verb from a shell

### Requirement: The instructions reach every shipped scope and profile

These rules SHALL reach an agent in every scope and profile the product ships. The limit: an explicit tool window that withholds `brain_pulse` also withholds these rules, since they name the tool; a host that withholds it relies on the pre-tool hook for the shell-write prohibition.

#### Scenario: Instructions name the rule on every shipped scope
- **WHEN** the instructions are rendered for the full, writer or catalog scope, or the recall or minimal profile, on a runtime that registers `brain_pulse`
- **THEN** they hold the reply rule, the rule that a child session or a subagent never writes the board, and the rule that no agent runs a writing subcommand of the verb from a shell

#### Scenario: An explicit window withholds the tool
- **WHEN** the server is started with an explicit tool window that leaves out `brain_pulse`
- **THEN** the instructions do not state these rules, and the withheld block names the tool

### Requirement: A subagent is told not to write the board

The context delivered at a subagent's start SHALL carry one line saying that a subagent reads the board but never writes it, neither with `brain_pulse` nor with `o2b brain pulse`, and puts its questions for the owner into its report, on a machine on the brain store.

#### Scenario: A subagent starts
- **WHEN** the host starts a subagent on a machine on the store
- **THEN** the delivered context holds that line

### Requirement: A pre-tool hook denies a subagent's write

On a host whose pre-tool hook sees a `brain_pulse` call, the hook SHALL deny a call whose `op` is `write` when the payload marks a subagent (`agent_id` present) or the hook's environment sets `OPEN_SECOND_BRAIN_SESSION_ROLE` to `child`, with a reason telling it to report instead. A read and every call of a main session SHALL pass with no output.

#### Scenario: A subagent writes
- **WHEN** the pre-tool hook receives a `brain_pulse` call with `op` `write` and an `agent_id`
- **THEN** it prints a deny decision whose reason says a subagent puts its questions into its report

#### Scenario: A subagent reads
- **WHEN** the hook receives a `brain_pulse` call with `op` `read` and an `agent_id`
- **THEN** it prints nothing and the call proceeds

### Requirement: A pre-tool hook denies an agent's shell run of the verb's writes

On a host whose pre-tool hook sees a shell call, the hook SHALL deny, for every agent, the main thread included, a shell command any segment of which runs `o2b brain pulse answer`, `done`, `withdraw`, `reopen` or `checkpoint` by the grammar of design D12 (segments, stripped prefixes, the command word, wrappers to a depth of three), with a reason naming `brain_pulse`.

#### Scenario: The main thread runs a close
- **WHEN** the hook receives a `Bash` call without `agent_id` whose command is `cd repo && o2b brain pulse done 5 --note x`
- **THEN** it prints a deny decision whose reason names `brain_pulse`

#### Scenario: A multi-line command
- **WHEN** the hook receives `Bash` calls whose commands are `cd repo`, a newline and `o2b brain pulse done 5`; the same with a carriage return and newline; and `o2b brain \`, a newline and `pulse done 5`
- **THEN** it prints a deny decision for each

#### Scenario: An empty assignment
- **WHEN** the hook receives a `Bash` call whose command is `OPEN_SECOND_BRAIN_SESSION_ROLE= o2b brain pulse done 5`
- **THEN** it prints a deny decision

#### Scenario: A launcher, a group or a runner in front
- **WHEN** the hook receives `Bash` calls whose commands are `nohup o2b brain pulse done 5`, `env -i o2b brain pulse done 5`, `sudo -u owner o2b brain pulse done 5`, `(o2b brain pulse done 5)`, `if true; then o2b brain pulse done 5; fi`, `echo $(o2b brain pulse done 5)`, `npx o2b brain pulse done 5`, `bun ./bin/o2b.js brain pulse done 5` and `'o2b' brain pulse "done" 5`
- **THEN** it prints a deny decision for each

#### Scenario: A wrapper inside a command string
- **WHEN** the hook receives `Bash` calls whose commands are `bash -lc 'o2b brain pulse done 5'`, `sh -c "o2b brain pulse done 5"`, `bash -O extglob -c 'o2b brain pulse done 5'`, `env - bash -c 'o2b brain pulse done 5'` and `eval "o2b brain pulse done 5"`
- **THEN** it prints a deny decision for each

#### Scenario: A runner's command string or a here-string runs the verb
- **WHEN** the hook receives `Bash` calls whose commands are `npx -c 'o2b brain pulse done 5'`, `pnpm exec --call 'o2b brain pulse done 5'`, `npm exec --call='o2b brain pulse done 5'`, `bash <<< 'o2b brain pulse done 5'` and `bash -c bash <<< 'o2b brain pulse done 5'`
- **THEN** it prints a deny decision for each, and `cat <<< 'o2b brain pulse done 5'` and `bash -c 'cat' <<< 'o2b brain pulse done 5'` pass with no output

#### Scenario: A shell wrapper around the command
- **WHEN** the hook receives `shell` calls whose commands are the arrays `["bash", "-lc", "o2b brain pulse done 5"]`, `["bash", "-l", "-c", "o2b brain pulse done 5"]`, `["bash", "-euo", "pipefail", "-c", "o2b brain pulse done 5"]` and `["env", "bash", "-c", "o2b brain pulse done 5"]`
- **THEN** it prints a deny decision for each, and the array `["bash", "-lc", "o2b brain pulse show 5"]` passes with no output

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
- **THEN** it prints nothing for each, the rule in the instructions covers them, and a command whose here-document holds a line starting with `o2b brain pulse done 5` is denied even when the document is data

### Requirement: The pre-tool hook checks the tool name itself

The hook SHALL act only on a call whose tool name is `brain_pulse`, alone or after a server prefix ending in `__`, or one of the shell tools `Bash`, `exec_command` and `shell`, because some hosts run pre-tool hooks for every tool. Every call of another tool SHALL pass with no output.

#### Scenario: Another tool
- **WHEN** the hook receives a call of another tool whose input carries `op` `write` and a `command` `o2b brain pulse done 5`, from a subagent or in a child session
- **THEN** it prints nothing and the call proceeds

### Requirement: The hooks run on Windows

The prompt hook and the pre-tool hook SHALL be registered for Claude Code and in the generated Codex hook file, with the Windows command form, and SHALL handle prompts with CRLF line ends as lines.

#### Scenario: CRLF prompt
- **WHEN** the prompt is `ok\r\n=12 yes\r\n`
- **THEN** item `12` is recognised
