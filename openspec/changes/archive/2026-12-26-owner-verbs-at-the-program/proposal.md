# Proposal

## Why

Some commands of `o2b` record the owner's own authority: the writing subcommands of `o2b brain pulse`, `o2b view accept`, `o2b brain rules classify`, `o2b brain repair undo` and `withdraw`, `o2b brain standing-rules set` and `clear`, `o2b dream queue approve` and `reject`, `o2b brain schema apply --adopt-unattested`, `o2b brain bank-import --trusted-restore`, and `o2b brain settings set` and `unset` of the settings only the operator may set. Others give someone access to the brain: `o2b mcp token mint`, `limit` and `rotate`, and `o2b bootstrap` with `--token` or `--rotate`. `brain_settings` refuses those settings to an agent, and its refusal names the command that sets them, which then ran from the same agent's shell. The program does not check who runs them; it refuses some of them in a child session only. The one check that covers an agent's shell is the pre-tool hook, which reads the text of the command.

Text is a poor place to decide this, in both directions:

1. It refuses commands that run none of these verbs. A word the shell computes may become any word, so `run() { bun src/cli/main.ts "$@"; }`, a loop over `$c`, and a line of prose or code in a here-document with three words in backticks are read as the verb.
2. It lets the verb through where the text does not show it. A script file written first and run later records the owner's authority with no question asked.

The arguments are exact in one place only: in the program, when it runs.

## What Changes

1. **The program checks.** An owner's verb runs when it is called from a terminal that is not an agent's shell call, when the caller states `--as-owner`, or when the brain it acts on is a scratch brain. Every other call is refused with exit 1 and reason `owner-only`, writes nothing, and says what an agent does instead.
2. **BREAKING for scripts:** a script, timer or remote command of the owner that runs one of these verbs with no terminal needs `--as-owner` once in its line. The refusal points to the help that says so.
3. **The hook refuses what is certain.** The verb written out, the bridge's write written out in a subagent, an address of the page's write routes, and a command that names `--as-owner` together with the program. A word the shell computes no longer counts as a word of the verb. The program meets that call with its real arguments.
4. **One table.** The owner's verbs are entries of one table, read by the program with the real arguments and by the hook with the words written out. A new verb is one entry. The settings only the operator sets are one list, which `brain_settings` and the table both read.
5. **Scratch brains.** A brain whose store, vault and folder of pages all lie in a temporary folder of the machine needs no ceremony. A scratch brain anywhere else says so in its own configuration file with `scratch_brain: true`. Neither counts for the brain the account's own configuration names.
6. **Forms that write nothing pass.** `--help`, the preview of `o2b view accept`, and `--dry-run` of `o2b brain repair undo` and `o2b brain schema apply` need no proof. The other commands have no `--dry-run`: `o2b brain rules classify` and `o2b brain repair withdraw`, which took the flag and wrote all the same, refuse it.

The page's writes need no new check. The page already refuses a write that does not carry its own origin.

This guards against an agent's mistake and overreach. It is no defence against a hostile process of the same user, which can write the store's files directly.

## Capabilities

### New Capabilities

- `owner-verbs`: which commands record the owner's authority, who may run them, and how the owner states it where no terminal shows it.

### Modified Capabilities

- `pulse-board`: the verb's writes are checked by the program.
- `pulse-session`: the pre-tool hook judges words written out and leaves computed ones to the program.

## Impact

- `src/core/store/constants.ts` (the table), `src/cli/helpers.ts` and `src/cli/dispatch.ts` (the check), `hooks/lib/detect.ts` and `hooks/pulse-gate.ts` (the smaller matcher), `src/mcp/pulse-instructions.ts` (one sentence), the commands the product prints for the owner, the help texts, `docs/`, the `brain-memory` skill, the feature catalog and the generated copies.
- No command and no hook loads another file, with one exception: `o2b view --help` now prints the help of the command and loads 240 files for it (9 before, when it printed a link only), about 80 ms where it took 14. No stored form changes. No MCP tool changes its schema or the shape of its answers; the commands for the owner that `brain_pulse` and `brain_settings` name in a refusal hold `--as-owner`.
- `--trusted-restore` of `o2b brain bank-import` is one entry of the table; what the import does is the subject of the change `confirmed-rules-survive-import`.
