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

Claude Code was measured in an isolated configuration, with the names of the environment only. Codex and Hermes were read in their sources, Grok Build and OpenCode in the installed program, Cursor in its documentation.

Two facts decide the design. In Claude Code nothing distinguishes the person's typed command from the agent's call. And where the terminal of an agent's call could be established, there is none unless the call asks for one, and such a call carries a name of its host.

`CLAUDECODE` and `AI_AGENT` are not used: editors set the first in the person's own integrated terminal, and the second names no call. `GROK_AGENT` counts only with the value `1`, because the same name also selects an agent file.

## Decisions

### D1. The program decides, by proof of the owner and not by proof of an agent

An owner's verb runs when one of these holds:

1. **Terminal.** One of standard input, output and error is a terminal, and none of the names of an agent's shell call is set: `CLAUDE_CODE_CHILD_SESSION`, `CODEX_TOOL_CALL_ID`, `CODEX_CI`, `GROK_AGENT=1`, `OPENCODE_SESSION_ID`, `CURSOR_AGENT`.
2. **Statement.** The line holds `--as-owner` before any `--`.
3. **Scratch.** The brain of the call is a scratch brain (D4).

Everything else is refused. An unknown host, a stripped environment (`env -i`) and a child process therefore need no entry in any list: they have no terminal. The names are needed for one case only, an agent's call that asked its host for a terminal.

A child session stays refused as today, `--as-owner` or not.

### D2. `--as-owner` is a flag of the call, never a variable

A variable exported in a shell is inherited by every agent started from it, and the check would be off without anyone deciding so. A flag is stated per call and stays visible in a unit file or a script. The router takes it off the line before the handler parses it, for owner's verbs only, so another command refuses it as an unknown flag.

It is a statement, not a secret. An agent can write it, and that is then a false statement in its own words and not an accident. The hook refuses it where it is written out (D5).

### D3. One table

`OWNER_VERBS` in `src/core/store/constants.ts`, beside `OWNER_SETTINGS`. An entry holds the words after the program and, where the words alone do not decide, what its operands must hold:

| Words | Operands |
| --- | --- |
| `view accept` | |
| `brain rules classify` | |
| `brain repair undo`, `brain repair withdraw` | |
| `brain pulse` with `answer`, `done`, `withdraw`, `reopen`, `checkpoint`, `rename`, `name`, `order`, `adopt`, `move` | |
| `brain settings set`, `brain settings unset` | a name of `OWNER_SETTINGS`, with or without `brain.`, trimmed |

One function answers which entry a list of words runs. The program calls it with the arguments it was started with, the hook with the words of a segment. `brain bank-import` with the operand `--trusted-restore` is one more line. The text of the refusal and of the hook's reason is made from the table.

The router asks after its help arms and before it loads the handler. A contract test runs every entry through the router with no terminal and no statement, and expects `owner-only` and an unchanged store. A second test holds the table against the handlers that write with human authority.

### D4. Scratch brains

A brain is scratch when either holds:

1. Its store and its vault, when it has one, both lie in a temporary folder of the machine (the system's temporary folder, `/tmp`, `/var/tmp`), with links resolved. A temporary folder that holds the account's home folder does not count.
2. The configuration file of the call says `scratch_brain: true`, and that file is not the account's own default one. The account's folder is taken from the system's user record and not from `HOME`.

The store and the vault are the ones this call would act on: `--config`, `--vault`, the environment and the pointer files are followed as the verb follows them. So a temporary configuration that names the real vault is not scratch.

A machine may hold two real brains, so "another configuration than the default" is no sign of a scratch brain.

This is asked only when rules 1 and 2 of D1 did not answer.

### D5. The hook refuses what is written out

- A segment that runs an entry of the table with every one of its words written out. The binary may be computed (`$O2B brain pulse done 5`), and so may the runtime in front of the entry file. Quotes, escapes, launchers, runners, `bash -c`, `eval`, here-strings, substitutions and the rule for data in here-documents are read as before.
- A computed word is no word of the verb. The readings of what a word may become, and the evidence gathered for them, go away.
- The bridge's write in a subagent: `tool-call` and `brain_pulse` written out. A computed `op` beside them is still refused.
- An address of the page's write routes, unchanged.
- New: a text that names the program (`o2b` or its entry file) and `--as-owner`. It is judged as text, like the address, with the bodies left out that are certain to be data. A wrapper or a script made and run in the same command cannot carry the statement past the hook. The words are rare enough that a false refusal needs a text about this very flag.

A command past the work bound is still refused.

### D6. What an agent and the owner read

One refusal for both, on standard error, or as JSON with `status`, `reason` and `message`:

> `o2b brain pulse done` records the owner's own authority, and this call has no terminal of the owner. An agent does not run it: write the board with brain_pulse, or give the owner this command to type. Owner: run it in a terminal, or add --as-owner where there is none (a script, a timer, the shell prefix of an agent host).

The middle sentence follows the entry: `brain_pulse` for the board, `brain_rules` for the rules, the command to hand over for the others. The instructions of the server gain half a sentence: a command handed to the owner for the host's shell prefix ends in `--as-owner`.

### D7. Nothing slower

The table goes into a file that the router and the hook load today. The check goes into `src/cli/argparse.ts`, which every command loads, and uses the resolvers the router already holds. No command and no hook gains a file. The terminal is asked with `isatty`, which opens no stream. The matcher of the hook loses its costliest part.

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
| Shell bridge of a subagent with its words computed | Refused by the hook | Writes as an agent, as the main session does |
| Page, plain request | Refused by the page, and by the hook | The same |
| Page, request with a forged `Origin`, or a browser the agent drives | Runs unless the hook reads the address | The same |

Two rows get easier. An older copy called with computed words loses the hook's guess; a script file already reached it. A subagent's bridge call with computed words writes with agent authority, which was never the owner's. Every other row is equal or stricter.

## What the owner sees

| Where | Before | After |
| --- | --- | --- |
| A terminal, a login over ssh | Runs | Runs |
| The shell prefix of an agent host | Runs | Add `--as-owner`; where the host hands on its terminal, runs |
| A single remote command with no terminal | Runs | Add `--as-owner`, or ask ssh for a terminal |
| A script or timer with no terminal | Runs | Add `--as-owner` once |
| A terminal that inherited an agent's names | Runs | Add `--as-owner` |
| A terminal on Windows that gives programs pipes | Runs | Add `--as-owner` |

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

- A script of the owner stops at its first run after the update. It is refused, not half done, and the message names the flag. The changelog leads with it.
- An agent learns the flag from the refusal. Hiding it would only hide it from the owner. The statement is false when an agent makes it, and the sentence before it says so.
- The hook and the program update apart. The row on older copies names what is open until both are new.
