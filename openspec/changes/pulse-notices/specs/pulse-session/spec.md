# pulse-session Specification Delta

## ADDED Requirements

### Requirement: The session block counts notices apart

The header of the session block SHALL count the open items that are not notices, the answered items, the open notices and the stale items, which no notice is among, in the board language. The block SHALL list the open notices after the asks and the answered items, ordered by newest change first, each marked by its kind, within the block's budget of 400 characters.

#### Scenario: Asks, an answered item and notices
- **WHEN** a session starts in project `alpha`, which holds two open questions, one answered approval and three open notices, with board language `en`
- **THEN** the block's header reads "2 open, 1 answered, 3 notices, 0 stale", and the block lists the two questions, then the notices from the newest to the oldest, each line naming its kind

#### Scenario: A board in the user's language
- **WHEN** the board language is the user's language and the project holds an open notice
- **THEN** the header counts it under the word for notices in the user's language, and the block holds no English fixed word

#### Scenario: A burst of notices
- **WHEN** the project holds fifteen open notices raised before two open questions
- **THEN** the block lists both questions before any notice and ends with the count of the items it does not show

#### Scenario: A notice of a silent agent
- **WHEN** the project holds one question and one notice, both raised four days ago by an agent silent since
- **THEN** the header counts 1 stale, the question's line carries the stale word and the notice's line does not

### Requirement: The session block's footer carries the notice rule

The closing line of the session block SHALL carry the notice rule's duty, in the board language and in the wording the rule's one definition gives, with the list of the outcome kinds and `brain_pulse` named. The replies line SHALL end with the same sentence. The block SHALL be injected also on an empty board, carrying the footer and nothing else of the board, and SHALL stay within its budget of 400 characters.

#### Scenario: The footer in English
- **WHEN** a session starts in a project with one open item and no answered item, with board language `en`
- **THEN** the block ends with "Each turn: merge, release, verdict, failure, published task, changed decision, on the board with brain_pulse."

#### Scenario: The footer in the user's language
- **WHEN** the same session starts with the user's language as the board language
- **THEN** the block ends with the same sentence in the user's language, which names the same outcome kinds and `brain_pulse`

#### Scenario: Replies that wait
- **WHEN** the project holds an answered item
- **THEN** the line that names its token ends with the same sentence

#### Scenario: A long project name
- **WHEN** the project's display name is 64 code points long and the project holds open items
- **THEN** the block, its footer included, stays within 400 characters

#### Scenario: A project with nothing live
- **WHEN** a session starts in a project that holds only closed items
- **THEN** the session start context holds the block with the footer, and no item line and no address of the web page

### Requirement: A prompt without an item token carries the turn reminder

On every prompt that holds no reply line, the prompt hook SHALL inject the turn reminder as one line, in the board language, in the wording the rule's one definition gives, wrapped as the hook's other output is. On a prompt that holds a reply line it SHALL NOT add the reminder. The shared setting `pulse.turn_reminder` (a boolean, `true` by default) SHALL take the reminder line and the empty-board block away when it is `false`, and SHALL leave the footer's wording unchanged.

#### Scenario: A plain prompt
- **WHEN** the owner sends a prompt that holds no line that starts with `=` and a token
- **THEN** the hook injects one line that begins "A significant outcome this turn" and names `brain_pulse`, in the board language

#### Scenario: A prompt with a token
- **WHEN** the prompt holds the line `=osb4 use the second option`
- **THEN** the hook injects the item's line and no reminder

#### Scenario: The reminder switched off
- **WHEN** `pulse.turn_reminder` is `false`
- **THEN** a plain prompt injects nothing, and a session of a project with nothing live gets no pulse block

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

The first sentence of `PULSE_TAIL_PARAGRAPH` SHALL instruct agents that when the board needs an owner-only change (ending a notice, moving an item to its project, adopting a group, naming or ordering projects), they do not stop at saying they cannot and instead give the owner the exact command with token and project filled in. The core shell guard SHALL also name `move`, while keeping the core within 2048 characters and every guard within 4096 in every scope.

#### Scenario: Instructions carry the sentence and stay within offsets
- **WHEN** the full, writer and catalog instructions are rendered with agent names of 9 and 64 characters
- **THEN** the tail opens with the owner-command sentence, the core shell guard names `move`, the core ends at or before 2048, every guard ends at or before 4096, and the writer tail ends at or before 4096

### Requirement: The pre-tool hook denies an agent's shell run of move

The pre-tool hook SHALL deny an agent's shell run of `o2b brain pulse move` everywhere it denies `adopt`: main session, subagent, and child session; `Bash`, `exec_command`, and `shell`; string and argument-array forms; and Windows shell invocations.

#### Scenario: Shell runs of move are denied
- **WHEN** the hook receives a `Bash`, `exec_command`, or `shell` call running `o2b brain pulse move al1 beta` as a string, an array, or under a Windows shell, from a main session, subagent, or child session
- **THEN** it prints a deny decision naming `brain_pulse` and `move`

## MODIFIED Requirements

### Requirement: Hosts without hooks follow the rule from the instructions

On a host whose hooks do not run, the instructions of the server the agent connects to SHALL state the reply rule with its `?` and `!` forms and the rule that a spelling of another project records nothing unless the owner insists, the ask rule and the notice rule, the rule that owner-facing text is written in the board language, the rule that a child session or a subagent never writes the board, and the rule that no agent runs a writing subcommand of `o2b brain pulse` from a shell.

#### Scenario: Instructions name the rule
- **WHEN** the instructions are rendered for the full scope on a runtime that registers `brain_pulse`
- **THEN** they hold the reply rule with its forms, the rule to raise every ask, the notice rule, the language rule, the rule that a child session or a subagent never writes the board, and the rule that no agent runs a writing subcommand of the verb from a shell

### Requirement: The instructions reach every shipped scope and profile

These rules SHALL reach an agent in every scope and profile the product ships. The limit: an explicit tool window that withholds `brain_pulse` also withholds these rules, since they name the tool; a host that withholds it relies on the pre-tool hook for the shell-write prohibition.

#### Scenario: Instructions name the rule on every shipped scope
- **WHEN** the instructions are rendered for the full, writer or catalog scope, or the recall or minimal profile, on a runtime that registers `brain_pulse`
- **THEN** they hold the reply rule with its forms, the rule to raise every ask, the notice rule, the language rule, the rule that a child session or a subagent never writes the board, and the rule that no agent runs a writing subcommand of the verb from a shell

#### Scenario: An explicit window withholds the tool
- **WHEN** the server is started with an explicit tool window that leaves out `brain_pulse`
- **THEN** the instructions do not state these rules, and the withheld block names the tool

### Requirement: A pre-tool hook denies an agent's shell run of the verb's writes

On a host whose pre-tool hook sees a shell call, the hook SHALL deny, for every agent, the main thread included, a shell command any segment of which runs `o2b brain pulse answer`, `done`, `withdraw`, `reopen`, `checkpoint` or `rename` by the grammar of the 2.2.0 design (segments, stripped prefixes, the command word, wrappers to a depth of three), with a reason naming `brain_pulse`. It SHALL also deny a shell command whose text names a write route of the pulse page.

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
