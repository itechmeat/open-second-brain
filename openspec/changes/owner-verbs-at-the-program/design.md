# Design

## Context

What holds today:

- The router (`src/cli/dispatch.ts`) hands an owner's verb to its handler, which writes with human authority. The handlers of `o2b brain pulse` refuse `child-session` when `OPEN_SECOND_BRAIN_SESSION_ROLE` is `child`. Nothing else is checked.
- The hook (`hooks/pulse-gate.ts`, `hooks/lib/detect.ts`) sees the text of a shell call, on the hosts that run it. It reads a computed word in every way it may expand, because a miss is final.
- MCP cannot record the owner's authority in place of these verbs. `brain_pulse` writes as an agent, and `brain_settings` answers `operator_only_setting` for the owner's settings.
- The page takes a write only with an `Origin` that is its own (`sameOriginWrite` in `src/core/pages/pulse/web-server.ts`), besides the access token when one is set. A plain client request is answered `403`.

### What tells the owner's call from an agent's

| Host | Agent's shell call | A command the person types behind the host's shell prefix | Told apart |
| --- | --- | --- | --- |
| Claude Code 2.1 | `CLAUDE_CODE_CHILD_SESSION`, `CLAUDECODE`; no terminal | The same names; no terminal; no pre-tool hook runs | No |
| Codex | `CODEX_TOOL_CALL_ID`, `CODEX_CI`; a terminal only when the call asks for one | `CODEX_THREAD_ID` without these two; no terminal | By the environment |
| Grok Build | `GROK_AGENT=1` | Not established | Not established |
| OpenCode | `OPENCODE_SESSION_ID`, `OPENCODE`, `AGENT` | Not established | Not established |
| Cursor | `CURSOR_AGENT` | The editor's own terminal is a plain terminal | By the environment |
| Hermes | A session of its own with no terminal | The person's terminal is inherited | By the terminal |
| Copilot CLI | `COPILOT_AGENT_SESSION_ID`, `COPILOT_CLI` | Not established | Not established |
| Gemini CLI | `GEMINI_CLI` | The same name | No |

Claude Code was measured in an isolated configuration, with the names of the environment only. Codex and Hermes were read in their sources, Grok Build and OpenCode in the installed program, Cursor, Copilot CLI and Gemini CLI in their documentation.

Two facts decide the design. In Claude Code nothing distinguishes the person's typed command from the agent's call. And where the terminal of an agent's call could be established, there is none unless the call asks for one, and such a call carries a name of its host.

`CLAUDECODE` and `AI_AGENT` are not used: editors set the first in the person's own integrated terminal, and the second names no call. `GROK_AGENT` counts only with the value `1`, because the same name also selects an agent file.

## Decisions

### D1. The program decides, by proof of the owner and not by proof of an agent

An owner's verb runs when one of these holds:

1. **Terminal.** One of standard input, output and error is a terminal, and none of the names of an agent's shell call is set: `CLAUDE_CODE_CHILD_SESSION`, `CODEX_TOOL_CALL_ID`, `CODEX_CI`, `GROK_AGENT=1`, `OPENCODE_SESSION_ID`, `CURSOR_AGENT`, `COPILOT_AGENT_SESSION_ID`, `COPILOT_CLI`, `GEMINI_CLI`.
2. **Statement.** The line holds `--as-owner` before any `--`.
3. **Scratch.** The brain of the call is a scratch brain (D4).

Everything else is refused. An unknown host, a stripped environment (`env -i`) and a child process therefore need no entry in any list: they have no terminal. The names are needed for one case only, an agent's call that has a terminal. A host that types into the person's own terminal and sets no name of its own stays open, as it is today.

A child session is refused, `--as-owner` or not, unless the brain is a scratch one. The handlers of `o2b brain pulse` refuse it there too, as today.

### D2. `--as-owner` is a flag of the call, never a variable

A variable exported in a shell is inherited by every agent started from it, and the check would be off without anyone deciding so. A flag is stated per call and stays visible in a unit file or a script. The router takes it off the line before the handler parses it, for owner's verbs only, so another command refuses it as an unknown flag.

It is a statement, not a secret. An agent can write it, and that is then a false statement in its own words and not an accident. The hook refuses it where it is written out (D5).

### D3. One table

`OWNER_VERBS` in `src/core/store/constants.ts`, beside `OWNER_SETTINGS`. An entry holds the words after the program and, where the words alone do not decide, what its operands must hold:

| Words | Operands |
| --- | --- |
| `view accept` | only with `--apply`; without it the command is a preview |
| `brain rules classify` | |
| `brain repair undo`, `brain repair withdraw` | |
| `brain standing-rules set`, `brain standing-rules clear` | |
| `dream queue approve`, `dream queue reject` | |
| `brain schema apply` | only with `--adopt-unattested`; any other apply an agent makes with `schema_apply_mutations` as well |
| `brain bank-import` | only with `--trusted-restore`; any other import an agent makes as well |
| `mcp token mint`, `mcp token limit`, `mcp token rotate` | |
| `bootstrap` | only with `--token` or `--rotate`; any other call prints no token |
| `brain pulse` with `answer`, `done`, `withdraw`, `reopen`, `checkpoint`, `rename`, `name`, `order`, `adopt`, `move` | |
| `brain settings set`, `brain settings unset` | a name of `OPERATOR_ONLY_SETTINGS` or of the `integrity` block, with or without `brain.`, trimmed |

`OPERATOR_ONLY_SETTINGS` is the one list of the settings that hold a safety or privacy boundary. `brain_settings` refuses an agent's write of them, and the mark on the store's own settings is taken from the list. It stands beside the table because the router and the hook load that file already. `OWNER_SETTINGS`, the four of which the fold ignores an agent's record too, is part of it; what the fold does with the others does not change.

**Forms that write nothing.** A call that cannot write needs no proof, in the program and in the hook. An entry says so for its command: `writesWith` names the flag without which it is a preview, and `dryRun` is set only where the handler heeds the flag. `brain repair undo` and `brain schema apply` do. `brain repair withdraw` and `brain rules classify` took `--dry-run`, ignored it and wrote; they refuse it now, as the rest always did. Of two verbs of one command the one that always writes stands first in the table, since a flag's value may be the word of the other. `--help` passes everywhere: no handler knows it as a flag, so none writes. Both flags count only before a `--` and not behind another flag, whose value they might be.

**A verb nobody entered.** A test reads the sources of the commands and finds each place that gives a write the owner's authority. Each must be named with a command of the table, or stand on a list of exceptions with its reason: an agent records the owner's words with it by contract (`topic record --as-human`), it says which machine does the work (`brain set-primary`, `view writer --here`, `dream owner --here`), it is an everyday command (`topic create`, the board of tasks), or it is part of setting up or migrating a store. The ordinary writes of a command, a pin or `brain feedback --force-confirmed`, take their authority from the channel; they are named there as out of its sight.

One function answers which entry a list of words runs. The program calls it with the arguments it was started with, the hook with the words of a segment. `brain bank-import` with `--trusted-restore` is one more line. The text of the refusal and of the hook's reason is made from the table.

The router asks after its help arms and before it loads the handler. Every way into the program ends there: `src/cli/main.ts`, `src/cli/deps-bootstrap.ts`, the launcher of the package and the script that starts the checkout. A contract test makes a command of every entry of the table, runs it with no terminal and no statement, and expects `owner-only` and an unchanged store; it starts one command through each way in. A second test reads the subcommands of the board from its help and expects each in the table, except the readers and the service.

**How a later change adds an entry.** One object in `OWNER_VERBS`, and nothing else in code:

- `words`: the places of the command after the program, each with the words that may stand there. A family is one entry: `[["mcp"], ["token"], ["mint", "limit", "rotate"]]` is the commands that change who may use the network server.
- `flagsBeforeLast`: set when the command takes flags in front of its last word, as `brain rules --json classify` does.
- `onlyWith`: the flag with which alone the command is the owner's, as `brain schema apply` is with `--adopt-unattested`. `brain bank-import` is written the same way with `--trusted-restore`. A command with two such flags has two entries, as `bootstrap` has.
- `operand`: a test for the first operand of the command, when neither the words nor one flag decide. Flags and their values are passed over. The word goes into the list of operands of the contract test, which fails without it.
- `writesWith`, `dryRun`: the forms that write nothing, as above.
- `agent`: what an agent does instead, when a tool does the same with an agent's authority. Without it the refusal says to give the owner the command to type.

A flag of the command that takes no value goes into `OWNER_VERB_SWITCHES`, one list for the whole table: any other flag is taken to have the word behind it as its value. A test holds the list to the declarations of the commands.

The check, the hook, the commands its reason lists, the statement and the contract tests then hold for it. What an agent does instead is a fixed sentence in the hook's reason (`shellWriteReason`), written by hand. The help of the command must say how the owner runs it, with the shared text `OWNER_CALL_HELP`, and the refusal names that help: the contract test asks for both. The table of spellings of the hook's tests must name the command, or a test says so. A command that agents or a setup without a terminal run today breaks by its entry, so a change that adds one says who runs it now.

**What belongs in the table.** A command that records the owner's authority, or that widens who may read or write the brain. `mcp token mint`, `limit` and `rotate` do the second, and so does `bootstrap` with `--token` or `--rotate`: two of them print a token, and `limit` can lift what holds one. Who runs them now: the owner by hand, and a setup script, which adds `--as-owner` once.

Out of the table by the same rule:

- `mcp token revoke` and `bootstrap --remove` take an access away, and `mcp token list` shows no token.
- `mcp http start`, `stop` and `restart`. A server on another address than loopback starts only when a key or a token exists, and the background one takes no key. On loopback without required tokens it serves every program of the machine, those of other accounts too, exactly as `o2b mcp --transport http` does, which any host starts. To hold one of the two would hold neither.
- `uninstall --apply-local` stops what runs and removes the machine's configuration. It gives nobody an access and records nothing.

### D4. Scratch brains

A brain is scratch when either holds:

1. Its store, its vault and the folder of its pages, where it has them, and the token map beside the call's configuration file all lie in a temporary folder of the machine (the system's temporary folder, `/tmp`, `/var/tmp`), with links resolved. A temporary folder that holds the account's home folder does not count.
2. The configuration file of the call says `scratch_brain: true`.

Neither holds when a folder of the brain is, holds or lies in a folder of the brain that the account's own default configuration names. The account's home is taken from the system's user record and not from `HOME`. On Windows that record is the profile list of the registry, since the runtime answers from `USERPROFILE` there; where that record cannot be read as a plain local path (a name past ASCII, a network folder, a variable in it), the home is the one the variable names. That configuration is read without the environment. So a temporary configuration, a temporary folder set by a variable, or a mark in a file of an agent's own makes nothing scratch when it points at the real vault, and the mark in the default file counts for nothing.

The folder the pages are written to counts as a folder of the brain, because an owner's verb may write there. So does each partition of the store, which may be a link of its own: a copy of a store that keeps such a link still writes to the original. A store that moved is opened where its marker says, so that root counts too, for the call's brain and for the account's.

The token map of the network server lies beside the configuration file. A scratch configuration in the folder of the account's own shares the map, so it makes nothing scratch, for any verb: it belongs in a folder of its own.

The store and the vault are the ones this call would act on: `--config`, `--vault`, the environment and the pointer files are followed as the verb follows them. So a temporary configuration that names the real vault is not scratch.

A machine may hold two real brains, so "another configuration than the default" is no sign of a scratch brain. Only the one the default configuration names is known to be real, though: a call that sets the temporary folder to a folder above the second one takes that one for scratch. This is within the limit of the check, a mistake and not a process that means to pass.

This is asked only when rules 1 and 2 of D1 did not answer.

### D5. The hook refuses what is written out

- A segment that runs an entry of the table with every one of its words written out. The binary may be computed (`$O2B brain pulse done 5`), and so may the runtime in front of an entry file. Both entry files count, `src/cli/main.ts` and `src/cli/deps-bootstrap.ts`. Quotes, escapes, launchers, runners, `bash -c`, `eval`, here-strings, substitutions and the rule for data in here-documents are read as before.
- A computed word is no word of the verb. The readings of what a word may become, and the evidence gathered for them, go away.
- The bridge's write in a subagent: `tool-call` and `brain_pulse` written out. A computed `op` beside them is still refused.
- An address of the page's write routes, unchanged.
- New: a text that names the product (`o2b`, its package, an entry file, or the first word of an owner's verb) and `--as-owner`. It is judged as text, like the address, with the bodies left out that are certain to be data. A wrapper or a script made and run in the same command cannot carry the statement past the hook. A command that only prints, searches, records or sends text (`echo`, `grep`, `jq`, a printing `sed -n` or `awk`, `git commit`, `git push`, `gh pr create`, the shell bridge) passes, when the whole command is made of such parts. A variable of the language, the time zone or the colours may stand in front of one; any other may make it start a program. The escapes of ANSI-C quoting are decoded. Beside any other command the statement is refused, wherever it stands: telling which part reads it would take a second reader of the shell's language. The words are rare enough that a false refusal needs a text about this very flag.

A command past the work bound is still refused.

### D6. What an agent and the owner read

One refusal for both, on standard error, or as JSON with `status`, `reason` and `message`:

> o2b brain pulse done acts with the owner's own authority, and nothing shows that the owner makes this call: it runs at no terminal, or in a shell an agent's program opened. Nothing was written. An agent does not run this command: it writes the board with brain_pulse, or gives the owner the command to type. If this is the owner's own script or terminal, o2b brain pulse --help says how the owner runs it there.

A child session reads another one, with the reason `child-session`: it never records the owner's authority, and puts the question into its report.

The refusal does not name the flag. An agent reads it at the moment it wants the command to run, and a text that ends in the missing word would teach the way round. The flag stands where the owner looks: in the help of each command, in `docs/cli-reference.md`, in the changelog, and at the end of every command that is handed to the owner to type. The preview of `view accept` says it in words beside its `command` field, so that the field run by a program is refused.

**Why an agent that reads the help is still held.** It learns what the flag says: "the owner makes this call". Three things stand against its use. The hook refuses every command that holds the flag beside the product, whatever wraps it, and that rule reads text, so computed words do not help. The help, the skill and the server's instructions say in the same sentence that only the owner types it. And what remains is no mistake any more: an agent that builds the flag from pieces, or takes it from a file, writes a false statement knowingly. This change is made for the first kind of failure and names the second as open.

**A command handed to the owner must work.** Refusals of the board, the doctor, the render report and the session's summary print a command for the owner. Each that writes now ends in `--as-owner`, or holds it before `--` (the preview of `view accept` excepted, as above), since the owner may type it at a terminal or behind the prefix of a session, and the program cannot know which. The tables of the skill and of `docs/mcp.md` do the same.

### D7. Nothing slower

The table goes into a file that the router and the hook load today. The check goes into `src/cli/helpers.ts`, which the router loads already, together with every module the check asks. It does not go into `src/cli/argparse.ts`, which the light arms of the entry load without the router. No command and no hook gains a file, with one exception by intent: `o2b view --help` prints the help of the command, where it printed a link, and loads 240 files for it (9 before), about 80 ms where it took 14. `o2b bootstrap --help` adds how the owner runs the command to its link and loads one file more, the one that holds the table. The terminal is asked with `isatty`, which opens no stream. The matcher of the hook loses its costliest part.

## Routes, before and after

"Runs" means that the owner's authority is recorded on the real brain.

| Route of an agent | Before | After |
| --- | --- | --- |
| Verb written out in a shell call | Refused by the hook; runs on a host without it | Refused by the hook, and by the program everywhere |
| Wrapper or loop with computed words | Refused by the hook, with every harmless wrapper; runs on a host without it | Refused by the program |
| Whole verb in one variable, an alias, a pipe into a shell | Runs | Refused by the program |
| Script file written earlier | Runs | Refused by the program; runs if the script states `--as-owner` |
| Another runtime or a child process starting `o2b` | Runs | Refused by the program |
| Stripped environment | Refused when written out, else runs | Refused by the program: no terminal |
| Any call with `--as-owner` written out | No such flag; the verb is refused by the hook | Refused by the hook; runs on a host without it |
| `--as-owner` brought in from a file or an earlier command | The same call without the flag runs | Runs |
| Typing into a terminal the agent controls (a multiplexer, a forced remote terminal) | Runs | Runs |
| Code that imports the product's modules or writes the store's files | Runs | Runs |
| An older copy of the product, called with computed words | Refused by the hook | Runs: the older program does not check |
| Shell bridge, MCP | No owner's authority | No owner's authority |
| Shell bridge of a child session | Refused by the hook, and by the handler (`child-session`) | The same |
| Shell bridge of a subagent with its words computed | Refused by the hook | Writes as an agent, as the main session does |
| Page, plain request | Refused by the page, and by the hook | The same |
| Page, request with a forged `Origin`, or a browser the agent drives | Runs unless the hook reads the address | The same |

Two rows get easier. An older copy called with computed words loses the hook's guess; a script file already reached it. A subagent's bridge call with computed words writes with agent authority, which was never the owner's. The bridge cannot refuse it by itself: a subagent runs in its session's process environment, and nothing in the call says which of the two made it. A child session is told by its role, and there the handler refuses with no hook at all. Every other row is equal or stricter.

## What the owner sees

| Where | Before | After |
| --- | --- | --- |
| A terminal, a login over ssh | Runs | Runs |
| The shell prefix of an agent host | Runs | Add `--as-owner`; where the host hands on its terminal, runs |
| A single remote command with no terminal | Runs | Add `--as-owner`, or ask ssh for a terminal |
| A script or timer with no terminal | Runs | Add `--as-owner` once |
| A terminal that inherited an agent's names | Runs | Add `--as-owner` |
| A terminal on Windows that gives programs pipes (some windows of Git Bash; not tested) | Runs | Add `--as-owner` |

## Alternatives

1. **Refuse only when an agent's names are set.** Scripts of the owner go on unchanged. Lost: a stripped environment and every host not on the list pass, and Claude Code's typed command is refused all the same. It would make a route easier than the hook leaves it now.
2. **A mark the hook puts on the agent's call** (`updatedInput`). Lost: Claude Code checks its permission rules against the changed command, so allow rules for ordinary commands stop matching, and in automatic mode a changed call can be denied. Every shell call would pay for a verb that is almost never run. Hosts without the hook get no mark.
3. **A mark file the hook writes.** Lost: a write for every shell call, and a background command outlives its mark.
4. **Reading the host's transcript** for the command the person typed. Claude Code records it before the command ends. Lost: an undocumented form, different in every host, for the comfort of one flag.
5. **A question at the terminal.** Lost: the calls that need it have no terminal.
6. **A code to repeat.** Lost: the agent reads the same output. It costs the owner a second call and proves no more than the flag.
7. **A variable instead of the flag.** Lost by inheritance, D2.
8. **A better reading of the text.** Lost: it can move the line between false refusals and misses and never remove it.
9. **No hook.** Lost: it still covers a shell call with a terminal on a host that is not on the list, an older program and the statement written out, and it answers before anything runs.

## Risks

- A script of the owner stops at its first run after the update. It is refused, not half done, and the message names the help that says what to add. The changelog names the flag itself, in the list of what to do after the update.
- An agent learns the flag from the help or from a command it was told to hand over. D6 says what holds it then and what does not.
- The hook and the program update apart. The row on older copies names what is open until both are new.
