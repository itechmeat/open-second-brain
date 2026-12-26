# Tasks

One pull request.

## Rules

1. Failing test first, through the program and the hook as they are started.
2. No test runs a verb against the machine's real brain. A test of a refusal uses a brain that is not scratch by D4: a folder outside the temporary ones, without the mark, removed at the end.
3. No command and no hook loads another file, `o2b view --help` excepted (D7). The pins stay as they are or fall.
4. No existing test of a refusal is weakened. A test that expects a refusal of a computed word is replaced by one that shows the program refusing the same call.

## 1. The table (D3)

- [x] 1.1 Failing first: the function over the table answers every entry, every spelling of the owner's settings, flags among the operands, and nothing for the reading subcommands.
- [x] 1.2 `OWNER_VERBS` and its reader in `src/core/store/constants.ts`; `hooks/lib/detect.ts` takes its places and words from it.
- [x] 1.3 A test that reads the subcommands of the board from its help and holds them against the table.

- [x] 1.4 One list of the settings only the operator sets, read by `brain_settings`, by the store's own settings and by the table; a test holds the three together.
- [x] 1.5 A census of the places under `src/cli` that give a write the owner's authority: each is in the table or an exception with its reason, and what the census does not see is named in its head.
- [x] 1.6 The forms that write nothing, each run against its handler with the store compared; `--dry-run` refused by a command that has none.

## 2. The program (D1, D2, D4, D6)

- [x] 2.1 Failing first, each entry of the table: no terminal and no statement is refused `owner-only` with exit 1, plain and with `--json`, and the store is byte for byte the same.
- [x] 2.2 The routes of the design: wrapper, loop, script file, child process of another runtime, stripped environment, pipe into a shell.
- [x] 2.3 A terminal: runs with each of the three streams alone being one; refused with each agent name set; runs with `CLAUDECODE` alone and with `GROK_AGENT` naming a file. On Windows the judgement is tested with the facts given to it.
- [x] 2.4 `--as-owner`: runs, before and after the operands; not after `--`; refused by other commands; refused in a child session.
- [x] 2.5 Scratch: both folders temporary; a link out of the temporary folder; a temporary configuration that names a vault elsewhere; `--vault` and `--config` elsewhere; the mark; the mark beside the vault of the default file; a temporary folder that contains the home folder.
- [x] 2.6 The check in `src/cli/helpers.ts`, asked by the router after the help arms and inside the scope of `--config`.

## 3. The hook (D5)

- [x] 3.1 Failing first: the wrappers, loops, interpreter scripts and prose that were refused by mistake pass. Every form of the verb written out in the present tests is still denied.
- [x] 3.2 The matcher without the readings of computed words; the bridge; the text rule for `--as-owner`. The headers of both files say what is judged now.
- [x] 3.3 Both entry files of the product count, and the program refuses through every way in.
- [x] 3.4 The time of the hook over the present corpus of ordinary commands, before and after.

## 4. The texts

- [x] 4.1 The sentence in `src/mcp/pulse-instructions.ts`, within its length limits; the vendored schemas are untouched.
- [x] 4.2 Help texts, `docs/cli-reference.md`, `docs/pulse-web.md`, `scratch_brain` where the configuration keys are listed, and the limits of the check: a mistake and overreach, not a hostile process of the same user.
- [x] 4.3 The changelog, led by the change for scripts and timers.
- [x] 4.4 Every command the product prints for the owner to type holds the statement.
- [x] 4.5 The commands that hand out a token for the network server, or change one, are in the table; their help, their printed commands and the documents say how the owner runs them.
- [x] 4.6 The feature catalog, the plugin mirrors and the bundle.

## 5. Checks

- [x] 5.1 Types, lint, format, the affected tests, the load pins and the command surface snapshot.
- [x] 5.2 The whole suite in its four parts. (Run whole on Linux, Windows and macOS in the complete run of the release 2.7.0.)
