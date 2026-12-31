# pulse-owner-asks Specification

## Purpose

Makes what an agent needs from the owner reach the pulse board: the rule that every question, approval or action is raised as an item, an advisory check at the end of a turn, by question marks and, where a decision model is enabled, by its verdict, a route to the board for a session whose server refuses writes, and a count on the pages of servers that cannot write it.

## Requirements

### Requirement: The pulse rule tells agents to raise what they need from the owner

The core of the pulse rule in the server instructions, which stands before a host's cut at 2048 characters (`pulse-board`, "The core of the pulse rule arrives before a cut at 2048 characters"), SHALL say that every question, approval or action an agent needs from the owner is raised as an item with `brain_pulse` before the turn ends, and that the chat names such an item by its token on the line that asks it. A child session's server is exempt (`delegated-sessions`).

#### Scenario: The instructions of a server with the pulse tool
- **WHEN** a host reads the instructions of a server that offers `brain_pulse`
- **THEN** the core of the pulse rule holds the rule to raise each question, approval or action for the owner before the turn ends and to name its token where it is asked

#### Scenario: A host that cuts the instructions at 2048 characters
- **WHEN** the first 2048 characters of the instructions of the full scope, and of the writer scope, are read alone
- **THEN** each holds that rule whole

### Requirement: Each question line of the final message carries a token

The end-of-turn check SHALL read only the final assistant message the Stop payload carries. A question line SHALL be a line outside fenced code (a fence recognised after any indentation and list markers) and quoted lines whose last character, after inline code spans are removed and closing marks (`*`, `_`, quotes, `)`, `]`) are stripped, is `?` or `？`.

#### Scenario: Five questions, one token
- **WHEN** the final message holds five question lines and only one of them names `=osb4`, an open question
- **THEN** four question lines count as uncovered

#### Scenario: A token elsewhere in the message
- **WHEN** the final message names `=osb4` on a line of its own and asks `Which schema should I keep?` on another line
- **THEN** the question line counts as uncovered

#### Scenario: Questions that are not lines of the message to the owner
- **WHEN** the only `?` endings are inside a fenced block, on a quoted line, inside an inline code span, or in a message to a subagent that is not the final message
- **THEN** no line counts as a question line

### Requirement: Only the token of an ask covers a question line

A question line SHALL count as covered only when it names, as a whole word, the token of an open or answered item of the board whose kind is `question`, `approval` or `action`. The token of a notice SHALL cover no question: a line that names only a notice SHALL count as uncovered, like a line that names no token.

#### Scenario: A question that names only a notice
- **WHEN** the board holds the open notice `osb7` and the final message ends with `The release is out. Shall I announce it? =osb7`
- **THEN** the line counts as uncovered, the turn continues once, and the text quotes the line and says that a notice asks the owner nothing

#### Scenario: A question that names an ask and a notice
- **WHEN** the board holds the open notice `osb7` and the open approval `osb8`, and a question line names both
- **THEN** the line counts as covered

#### Scenario: A notice the owner answered
- **WHEN** the owner answered the notice `osb7` by its token and a question line of the final message names only `osb7`
- **THEN** the line counts as uncovered

### Requirement: An inline code span is kept across lines

Inline code spans SHALL be found per paragraph: a run of backticks opens a span that the next run of its length in the paragraph closes, on its line or a later one; a run with no such closing run SHALL count as text. Each line SHALL be judged by its own text outside the spans, so each span closes on its own.

#### Scenario: A code span across lines
- **WHEN** a backtick code span opens on one line and closes on a later one, and a line between them ends with `?`
- **THEN** that line counts as no question line, and a line after the closing one does

#### Scenario: Text between two spans
- **WHEN** a line closes one span, then asks `Continue?`, then opens another span that closes on a later line
- **THEN** that line counts as a question line

#### Scenario: A later span that never closes
- **WHEN** a closed span covers a line ending with `?` and a later run of backticks in the paragraph never closes
- **THEN** the covered line still counts as no question line, and the text after the unclosed run counts

#### Scenario: Closing marks
- **WHEN** the final message ends a line with `**Keep both?**` or `(should I merge?)`
- **THEN** the line counts as a question line

#### Scenario: Part of a longer word
- **WHEN** a line reads `Keep osb4_extra?` with `osb4` open
- **THEN** the line counts as uncovered

#### Scenario: A fence inside a list item
- **WHEN** a list item opens a fence (`- ```text`) and its question and closing fence are indented with the item
- **THEN** no line inside that fence counts as a question line

### Requirement: A token after the question mark is that line's token

A token reference after a line's question mark (`=` with a word anywhere after it, or a bare word of a token's form at the line's end) SHALL leave the line a question line and SHALL be that line's token, checked like any other: a token of no open or answered item leaves the line uncovered.

#### Scenario: A token after the question mark
- **WHEN** a line reads `Keep it? =osb4` with `osb4` open, and another reads `Continue? =invented`
- **THEN** the first line counts as covered and the second as uncovered

#### Scenario: A token after the question mark inside a sentence
- **WHEN** a line reads `Continue? Item =invented.`
- **THEN** the line counts as an uncovered question line

### Requirement: The check runs only where an owner can be asked

The check SHALL run only for a main session with a person in the conversation: no `agent_id` in the payload, not a child session, not a dream run, not an automated run (`CI` set), on a machine on the brain store, with a working folder that is not empty (under the rule a `brain_pulse` write applies it always gives a group; no project is looked up under it). In every other case it SHALL print nothing, silently.

#### Scenario: A subagent or a child session
- **WHEN** the Stop payload carries an `agent_id`, or `OPEN_SECOND_BRAIN_SESSION_ROLE` is `child`
- **THEN** the check prints nothing

#### Scenario: No group
- **WHEN** the payload carries no working folder, so a `brain_pulse` write would be refused with `no-group`
- **THEN** the check prints nothing

#### Scenario: Every question covered
- **WHEN** each question line of the final message names an open item's token
- **THEN** the check prints nothing

### Requirement: The check stays silent while an ask stands or work runs

The check SHALL print nothing when the payload says that background work is still running, when a question, an approval or an action that this turn raised or edited still stands open or answered on the board, or when the session already holds an open ask of its own. When the board's snapshot is older than the turn's own accepted write, so that the check cannot tell, it SHALL print nothing.

#### Scenario: The turn raised the ask
- **WHEN** the turn raised an approval that is still open and the final message asks for it with no token on that line
- **THEN** the check prints nothing

#### Scenario: The turn raised only a notice
- **WHEN** the turn's one board write raised a notice, the session holds no open ask and the final message asks an uncovered question
- **THEN** the turn continues once

#### Scenario: Background work
- **WHEN** the payload lists a running background task and the final message asks an uncovered question
- **THEN** the check prints nothing

### Requirement: The check reads little and waits on nothing

Without a question line and without a decision model for this use, the check SHALL read the machine config and nothing of the board. It SHALL read the board's snapshot only when it is a regular file under a size cap, and SHALL read nothing under the working folder.

#### Scenario: No question line and no model
- **WHEN** the final message holds no question line and no decision model is enabled
- **THEN** the check reads no snapshot and prints nothing

#### Scenario: A FIFO at the snapshot's place
- **WHEN** the snapshot's path holds a FIFO and the final message asks an uncovered question
- **THEN** the hook ends in time, prints nothing and exits 0

#### Scenario: A FIFO at the working folder's pointer file
- **WHEN** the working folder holds a FIFO at its pointer file's place and the final message asks an uncovered question
- **THEN** the hook reads nothing under that folder, ends in time, answers as it would without the FIFO and exits 0

### Requirement: An uncovered question continues the turn once without an error

With an uncovered question line, the check SHALL continue the turn once: on Claude Code with `hookSpecificOutput.additionalContext`, the form the other Stop advisories use in their synchronous mode, and with `decision: "block"` and a `reason` only on a host with no other way to continue. Its text SHALL quote at most three of the lines and name two ways and no third: raise what is the owner's and name its token on that line, or take the decision and do the step now.

#### Scenario: Claude Code
- **WHEN** a Claude Code turn ends with a final message that asks the owner a question with no token
- **THEN** the hook prints `hookSpecificOutput.additionalContext` and no `decision`, the turn continues once, and the next Stop of the turn, with `stop_hook_active` true, ends it

#### Scenario: Codex
- **WHEN** a Codex turn ends the same way
- **THEN** the hook prints `decision: "block"` with the text as its `reason`, and the next Stop of the turn ends it

#### Scenario: A false alarm
- **WHEN** the agent reads the text after a rhetorical question
- **THEN** the text tells it to take the decision itself, never to finish waiting for the owner's word, and the next Stop of the turn ends it whatever the agent did

### Requirement: A decision model may find a wait without a question mark

When no question line is uncovered and a decision model is enabled for the use `pulse_ask`, the check SHALL ask it whether the answer withholds a step until the owner's word or asks the owner to choose or approve. A verdict at or over the threshold SHALL continue the turn once, with the same two ways, where the use runs in `enforce`; in `shadow` it SHALL only be recorded. A closing line that names the token of an ask SHALL send nothing.

#### Scenario: An ask without a question mark
- **WHEN** a decision model is enabled in `enforce`, the final message ends with `Waiting for your word.` and the model judges it a wait
- **THEN** the turn continues once with a text that quotes the closing line

#### Scenario: No answer in time
- **WHEN** the model does not answer in time, fails, may not be asked, or answers under the threshold
- **THEN** the check prints nothing

### Requirement: The model use is on only where a model may enforce

The use `pulse_ask` SHALL be `enforce` by default where an enabled decision model may enforce: a calibrated provider, or an uncalibrated one the user allowed. It SHALL never enable a model by itself. `decision_model_uses: "pulse_ask:off"` SHALL switch off the model's part alone.

#### Scenario: No model is configured
- **WHEN** no decision model is enabled on the machine
- **THEN** no text leaves the check, and the question lines alone decide

#### Scenario: The model's part is off
- **WHEN** a decision model is enabled and `decision_model_uses` holds `pulse_ask:off`
- **THEN** nothing is sent for the check, and an uncovered question line still continues the turn

### Requirement: What the check may send to the model is bounded

The check SHALL send the model at most the last 600 characters of the closing prose and the first 400 characters of the owner's last message. On Claude Code it SHALL send nothing of that message when the host started the turn; a host whose transcript does not mark such a turn is not told apart. Before any cut, private regions, code, quoted lines and what the redactor hides SHALL be removed from the whole text.

#### Scenario: A private region in the answer
- **WHEN** the final message holds a `<private>` region and ends with a line that asks for approval with no question mark
- **THEN** the request holds nothing of the region

#### Scenario: A turn the host started
- **WHEN** on Claude Code the turn was started by the notice of a background task
- **THEN** the request holds the closing prose and no message of the owner

### Requirement: A text the check cannot vouch for is not sent

A text whose structure is in doubt (a fence or a run of backticks left open, a private marker without its pair, markup) or that is longer than 262144 UTF-16 code units SHALL NOT be sent. When that text is the answer, or nothing of the answer is left, no request SHALL be made and the question lines alone SHALL decide. The same SHALL hold when a configured vault cannot be examined, so that its opt-out from decision models cannot be read.

#### Scenario: A fence that never closes
- **WHEN** the final message opens a code fence that never closes and asks nothing with a question mark
- **THEN** no request is made and the check prints nothing

### Requirement: Each hit of the check is recorded with its source

Each continuation the check asks for SHALL be written, best effort, as one line of the device-local hook audit that names its source, the question mark or the decision model.

#### Scenario: A hit by a question mark
- **WHEN** an uncovered question line continues the turn
- **THEN** the hook audit gains one line that names the question mark as the source

### Requirement: One continuation carries both texts

The check SHALL run inside the Stop log guardrail's hook. When both want the turn continued in one Stop event, that hook SHALL print one continuation holding the ask check's text, then the guardrail's; the guardrail's text SHALL then not be handed over as well. When only the guardrail fires, it SHALL behave as before.

#### Scenario: Both fire on Claude Code
- **WHEN** a Claude Code turn changed files without a brain event and its final message asks the owner a question with no token
- **THEN** one `additionalContext` holds both texts, and the guardrail's hand-over for the deferred delivery holds no text

#### Scenario: Only the guardrail fires
- **WHEN** a Claude Code turn changed files without a brain event and asks nothing
- **THEN** the guardrail hands its text over as before and nothing continues the turn

### Requirement: The end-of-turn check states its limits and can be switched off

The check SHALL be an advisory heuristic: it SHALL guarantee at most one continuation per turn and nothing about what the agent then does, SHALL not detect an ask without a question mark where no decision model is enabled, and SHALL treat a rhetorical or quoted question outside code as an ask. It SHALL exit 0 on every path. The machine setting `pulse_ask_check_enabled`, default on, or its environment variable SHALL switch it off.

#### Scenario: A known miss
- **WHEN** no decision model is enabled and the final message ends with `Should I proceed.`
- **THEN** the hook prints nothing for it

#### Scenario: Switched off
- **WHEN** `pulse_ask_check_enabled: false` is set in the machine config
- **THEN** the check prints nothing for any message, and the guardrail behaves as before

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

### Requirement: The bridge refuses the names of a prototype

`o2b tool-call` SHALL build the tool's arguments with no prototype and SHALL refuse an argument named `__proto__`, `constructor` or `prototype` (exit 2, nothing called), so that what the gate lets run never reaches the handler as a write.

#### Scenario: A prototype key the gate does not read
- **WHEN** a subagent's shell call passes `--tool-arg '__proto__={"op":"write"}'` beside valid raise changes, which the gate lets run
- **THEN** the bridge exits 2 naming the key and nothing is written

### Requirement: The gate reads the bridge's arguments as the bridge does

The gate SHALL take the effective `op` from the bridge's own grammar (flags before or after the tool's name, inline values, JSON decoding with its escapes), also inside a Windows shell's text in either order, and SHALL count the product's own entry file run by `bun` or `node` as the binary.

#### Scenario: Other spellings the gate reads
- **WHEN** a subagent's shell call passes `--tool-arg op=write` before `brain_pulse` inside `pwsh -Command`, a JSON string `"\u0077rite"`, or runs `bun run <root>/src/cli/main.ts tool-call brain_pulse --tool-arg op=write`
- **THEN** the pulse write gate denies each

### Requirement: The gate's reach and the hard stop are stated

The documentation SHALL describe the bridge rule as the reach of a pre-tool gate, which sees the command an agent types and not what a script file, a wrapper or a variable expansion runs. The handler itself SHALL refuse a write of a child session through the bridge whether or not the gate runs.

#### Scenario: A child session with no gate
- **WHEN** a child session runs a write through the bridge on a host that runs no pre-tool hook
- **THEN** the handler refuses it with `child-session` and nothing is written

### Requirement: A refusal of an outdated server names a working way to the board

A `server_outdated` refusal for a version SHALL end with a way to the board: on a POSIX system the installed version's own script, named by its full path, run as `tool-call brain_pulse` from the project folder; on Windows no command line, only that the restart lets the session write the board again and the documentation's section on this refusal. A refusal for the layout SHALL keep its own text and leave no mark.

#### Scenario: A refused write in a plugin cache
- **WHEN** a server of `2.3.1` is refused because `2.3.2` is installed in the cache folder `<plugin folder>/2.3.2`
- **THEN** the message names `<plugin folder>/2.3.2/scripts/o2b tool-call brain_pulse`, whatever the PATH entry leads to

#### Scenario: A refusal for the layout
- **WHEN** a server is refused because its machine moved into the brain store after it started
- **THEN** the message names no way to the board and the server writes no mark

#### Scenario: A refusal on Windows
- **WHEN** a server on Windows is refused for a version
- **THEN** the message names no command line, says that the restart is what lets the session write the pulse board again, and names the section "The outdated-server refusal" of `docs/mcp.md`

### Requirement: The pages count the servers that cannot write the board

A server started by `o2b mcp` SHALL keep one device-local mark of the store it serves while its guard refuses for a version, writing it again at a refused call when it is missing. The web page SHALL show a line naming how many live refused servers this machine has, the Markdown page the same for the machine that writes it, and no line at zero. The count SHALL be documented as trusting whoever can write the machine's own state folder.

#### Scenario: One session, two servers
- **WHEN** both servers of one session were refused and still run
- **THEN** the pages say two servers cannot write the board, and never call them sessions

#### Scenario: A process ended
- **WHEN** one refused server's process ends
- **THEN** the next check counts one and removes the ended process's mark

#### Scenario: The words of the line
- **WHEN** one refused server is counted
- **THEN** the Markdown page and the web page show the line in English, like every other fixed word of each page

### Requirement: A check of the marks is bounded

A check SHALL start its deadline before any file system work, judge entries up to a cap, read a mark only as a regular file under a size cap that is no link, and ask start identities only while the deadline leaves room. An unjudged live mark SHALL count by the one-day rule. The count SHALL be exact only when the whole folder was read within the cap and the deadline, every mark judged, or the folder was confirmed absent in time; otherwise "at least", zero included.

#### Scenario: A folder that cannot be read
- **WHEN** opening or reading the folder of the marks fails with anything but its absence, or the read ends past the deadline
- **THEN** both pages say the check could not be completed, never an exact zero

#### Scenario: More entries than the cap
- **WHEN** the folder of the marks holds one entry more than a check reads
- **THEN** every check says the count is unknown on both pages, never an exact zero

#### Scenario: A FIFO, a link or an oversized file
- **WHEN** a mark's name holds a FIFO, a link to a mark, or a file over the size cap
- **THEN** the check ends in time, never opens the FIFO, follows no link, and counts none of them

#### Scenario: A slow identity query
- **WHEN** eighteen live marks wait on slow process start identity queries
- **THEN** each check stops asking at its deadline, keeps every mark it did not judge, and reports at least eighteen, on every check

### Requirement: A mark counts only while its server lives

A mark SHALL not count, and the next check SHALL remove it, when its process has ended, when the process of its id has another start identity, when it does not parse or is no regular file under the size cap, or when its server's start identity is unknown (none recorded, or none readable now) and the mark is more than one day old. The checks SHALL be those of the watch service and of each Markdown page build; with neither running, marks wait for the next one.

#### Scenario: A process id used again
- **WHEN** a mark names a process id that another process now has, with another start identity
- **THEN** the mark does not count and is removed

#### Scenario: A mark that could not be written
- **WHEN** a refused server's first mark write fails
- **THEN** its next refused call writes it

#### Scenario: An identity that cannot be read now
- **WHEN** a mark recorded a start identity, its process lives, the identity cannot be read now, and the mark is more than one day old
- **THEN** the mark does not count and is removed

### Requirement: The watch service records its version

The watch service SHALL record its version in its state file. Until an older service is replaced, pages that a service of 2.3.0 writes SHALL be allowed to lack the line of the count.

#### Scenario: A service of this release
- **WHEN** a watch service of this release starts
- **THEN** its state file names its version

### Requirement: An update restarts only the unit that runs this store's older service

`o2b update` SHALL restart the watch unit only when a unit of this product exists for this user, the service manager reports it active with a main process, that process is the one this store's watch state names, and that state names a version older than the update's (no version counts as older). It SHALL do so after moving the launcher's pointer in the same run.

#### Scenario: A unit that runs this store's older service
- **WHEN** the unit is active, its main process is the one this store's watch state names, and that state names no version
- **THEN** `o2b update` restarts the unit after moving the pointer

### Requirement: An update says whether the restart took

After a restart the update SHALL read the state again and say "restarted" only when it names a new process of the update's version, else that the restart did not take, with the command to run. When the restart fails, the line SHALL say whether the service runs, or that the service manager does not say so.

#### Scenario: A restart that did not take

- **WHEN** the manager accepts the restart but the old process still runs, or the new one names the old version
- **THEN** the update says the restart did not take and names the command to run

#### Scenario: A load that fails after the stop on macOS

- **WHEN** the agent was booted out and no load of the bounded number goes through
- **THEN** the line of the update says that the service is not running and names the load command

### Requirement: An update leaves every other service as it is

In every case but the one that restarts, `o2b update` SHALL change nothing and print one line saying what it found and what the owner can run. A service of an equal or newer version, or of one that is no version, SHALL never be touched. The ownership and version checks SHALL run before any change to an existing unit: a unit that serves another store than the one this update resolves SHALL be left as it is, with one line naming the command that installs the unit for that store.

#### Scenario: A newer service
- **WHEN** the running service's state names a version newer than the update's
- **THEN** the update runs no command of the service manager and leaves it

#### Scenario: A detached service, or a unit that runs another process
- **WHEN** an older service runs with no unit of this product, or the unit is inactive, or the unit's main process is not the one this store's state names
- **THEN** the update leaves every process as it is and prints one line naming the service's process and the commands the owner can run

#### Scenario: A unit that serves another store
- **WHEN** the existing unit was installed for another brain store's machine config and `o2b update` runs with this store's
- **THEN** the unit is neither rewritten, restarted nor stopped, the service manager is asked nothing, and the line names `o2b install --target <host> --apply` with this machine config

#### Scenario: A unit whose service is newer
- **WHEN** the unit serves this store and its service runs a version newer than the update's
- **THEN** the unit is left as it is and the line says so

### Requirement: An update changes a unit only for its own store

`o2b update` SHALL rewrite, restart or remove an existing unit only after establishing that it serves this update's store, resolved from the unit's own facts, relative paths from the unit's own start folder, never from the updater's environment or folder. When either store cannot be established the unit SHALL be left as it is, with one line naming the install command. A running unit SHALL be changed only when this store's state names its main process.

#### Scenario: The ordinary machine
- **WHEN** one vault names its vault-local store, no environment names a store or a vault, and the unit's service is older
- **THEN** the update recognizes the unit as this store's and restarts its service

#### Scenario: A store root only in the updater's shell
- **WHEN** the unit records no store root and the update runs with `OPEN_SECOND_BRAIN_STORE_ROOT` naming another store
- **THEN** the unit is left as it is and the manager is asked nothing

#### Scenario: A relative store root
- **WHEN** the unit records a relative store root and the update runs from a folder holding a store of that name
- **THEN** the unit's store is read from its own start folder and the unit is left as it is

#### Scenario: A running unit without agreement
- **WHEN** the unit runs and the manager cannot name its main process, or this store's watch state is missing or names another process
- **THEN** the unit is neither rewritten nor restarted, and a stopped unit of this store is still rewritten and started

#### Scenario: A unit edited by hand
- **WHEN** the unit carries a setting, section or value form the product does not write, or a drop-in folder
- **THEN** its store is unknown and the unit is left as it is

#### Scenario: No store for this update
- **WHEN** the update finds no initialized store, or the unit cannot be read or is not this product's
- **THEN** the unit is left as it is, nothing is removed, and the line names `o2b install --target <host> --apply`

### Requirement: A watch service that ran before an update runs after it

On macOS the restart SHALL wait until launchd no longer knows the label before it loads the service again, and SHALL try again a bounded number of times. A load that answers an error and starts the service all the same SHALL count as done.

#### Scenario: The label stays for a moment

- **WHEN** launchd still lists the label for 300 ms after the stop
- **THEN** no load is tried in that time, the service runs the new version, and the update succeeds

#### Scenario: The first load fails

- **WHEN** the first load fails with error 5 and the next one succeeds
- **THEN** the service runs and the update succeeds

#### Scenario: A load answers an error and the service runs

- **WHEN** the load answers an error and launchd then lists the service as running
- **THEN** no second load is tried and the update succeeds

#### Scenario: The service is not loaded

- **WHEN** the unit is loaded for the first time and launchd does not know the label
- **THEN** it is loaded at once

### Requirement: An update names a watch service it left down

When a service that ran before the update does not run after it, `o2b update` SHALL print the exact command that starts it, also under `--json`, and SHALL exit 1 unless it exits 4 for an entry changed by hand or 3 for a drift. It SHALL NOT print a restart command for a service that is not loaded.

#### Scenario: Every load fails

- **WHEN** every load fails
- **THEN** the update exits 1 and prints the exact load command

#### Scenario: The unit was removed on purpose

- **WHEN** the update removes a unit because the user turned the watch service off
- **THEN** the service that no longer runs is no failure

#### Scenario: The label never goes

- **WHEN** launchd still lists the label when the wait ends
- **THEN** no load is tried, and the update exits 1 and names the service

#### Scenario: The new service ends at every start on Linux

- **WHEN** systemd reports the restarted unit as waiting for its next start
- **THEN** the update exits 1 and prints the command that starts it

### Requirement: A manager that gives no answer decides nothing alone

An answer of the service manager that proves nothing SHALL NOT make a running service count as lost. Where the manager gives no answer and the service does not answer either, the service SHALL count as lost, and the line SHALL say that the manager did not answer.

#### Scenario: An answer proves nothing

- **GIVEN** a service of this version under a unit that needs no change
- **WHEN** one answer of launchd, or every one from it on, fails without saying that the service or the domain of the user is unknown
- **THEN** the update does not stop or load it and does not call it lost

#### Scenario: Neither the manager nor the service answers

- **WHEN** the restart fails, the service manager gives no answer after it, and the process of the service has ended
- **THEN** the update exits 1, says that the manager does not say whether the service runs, and prints the command that starts it

### Requirement: A unit that goes leaves no loaded agent behind

On macOS the update and `o2b uninstall --apply-local` SHALL remove the file of an agent only once the stop was accepted or launchd says that it does not know the agent. Otherwise the file SHALL stay, so that a later run finds the agent, and the line SHALL say that the agent may still be loaded and name the exact `launchctl bootout` command. The uninstall SHALL then keep the machine-local configuration and exit 1.

#### Scenario: The stop fails and launchd says nothing

- **WHEN** the machine needs the service no more, `launchctl bootout` fails, and launchd does not say that it does not know the agent
- **THEN** the file stays, the line names the command, and a later run whose stop goes through removes the file

#### Scenario: The agent is not loaded

- **WHEN** `launchctl bootout` fails and launchd answers that it does not know the agent
- **THEN** the file is removed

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
