# Brainstorm

## Problem

Prove that the command surface did not change unless the change was intended. The proof must cover commands, subcommands, their order, summaries, flags and flag types, and the shape of the help text as far as it is stable; it must cost almost nothing to run on every pull request on Linux and Windows; and an intended change must be one command and one readable diff.

## Related work

What already pins the surface, and what each leaves open:

1. `tests/cli/manifest-completeness.test.ts` reads the dispatchers and requires the manifest to model every case, and the reverse. It compares two parts of the same tree, so a command removed from both passes.
2. `tests/cli/help-surface-parity.test.ts` parses the text of `o2b help` back into commands, summaries and flags and requires the result to equal the manifest, and requires the parsed output of `o2b help --json` to equal `manifestForJson()`. It proves that the help is derived from the manifest, not what the manifest holds, and it compares parsed content, not bytes.
3. `tests/cli/manifest-runnable.test.ts` runs every command that has subcommands and holds the `runnable` field to what the command does.
4. `tests/cli/completions.test.ts` holds the completion scripts to the manifest.
5. `bun run catalog:check` requires every coverable command to belong to exactly one feature of `docs/catalog/`. It knows command paths, not flags, types, summaries or order, and a command removed together with its catalogue entry passes.
6. No change in flight under `openspec/changes/` records the surface.

The gap is a recorded state: the content of the manifest itself, and the rendered help text.

## Doubts

1. Whether the snapshot should come from running `o2b help --json` in a child process. That would record printed bytes, at the price of process starts in a check meant to cost nothing. The record is instead defined as what the manifest and the two renderers return in process; that a started process prints those values unchanged is not claimed, and the parity test above holds the printed content to the manifest.
2. Whether a JSON file is the right form. `bun run fmt:check` formats every `*.json` file, so a generated JSON file would have to match the formatter byte for byte; and 176 kilobytes of nested JSON make a poor diff.
3. Whether order belongs to the surface. It does: the help text and the completions follow manifest order.
4. Whether the help text needs a file of its own when item 2 proves it equals the manifest. That test proves content, not shape: section order, headings, the banner and the layout of flag lines are free to change under it.
5. Whether completions need files too. Six shells, each derived from the manifest by a renderer with its own tests; recorded files would repeat the manifest six times.
6. Whether exit codes and the usage text of single commands belong here. They are behaviour of running commands, written by hand in about a hundred files, and only a process start per command reaches them.
7. Line endings on Windows: `.gitattributes` checks every text file out with line feeds, and the renderers write line feeds.

## Approaches considered

1. **A snapshot matcher of the test runner.** Its files live beside the test in a format of the runner, and the update command is a flag of the runner that rewrites every snapshot of the file. A plain text file with a named script is easier to read in a diff and to regenerate alone.
2. **One JSON file with the output of `manifestForJson()`.** Exact, but formatted by the gate and hard to read (see Doubts 2).
3. **A line-oriented text file**, one block per command with one line per attribute, in manifest order, plus the rendered help text verbatim. A changed flag is a one-line diff under the path of its command; two branches that touch different commands merge cleanly. Chosen.
4. **A script with a write form and a check form sharing one code path**, as `scripts/link-ratchet.ts` and `scripts/sync-version.ts` do, with the test calling the check form in process. Chosen: what the test detects and what the write form records cannot diverge.
5. **A CI step for the check form.** Not needed: the test runs in the suite on Linux and on the Windows shards.
6. **A package script for the update command.** It would put a line into `package.json` beside the lines other open changes add there. The command is `bun run scripts/cli-surface.ts`, printed by the failing test and named in `CLAUDE.md`.

## Decision

Three text files under `tests/contract/snapshots/`, rendered in process from `manifestForJson()`, `renderHelp()` and `renderUsage()` by `scripts/cli-surface.ts`; one test that calls the check form of the same script; the update command documented in `CLAUDE.md` and printed on failure. The renderer refuses a manifest field it does not know, so a new field of the manifest forces a decision about the snapshot instead of slipping past it. The comparison is of bytes, so a file that is not valid text can never pass as equal. Every proof that the check can fail works on a temporary directory or on a manifest built as a value; none edits a tracked file.

## Rejected

1. Starting the command line in a child process to take the snapshot: slower; the record is defined as the renderer outputs, and a byte comparison with process output is left to a later change.
2. A JSON snapshot: reformatted by the gate, poor diff.
3. Snapshot files of the completion scripts: derived, tested elsewhere, six times the size.
4. Recording exit codes and the usage text of single commands: needs one process start per command; a later change with an in-process harness can add it.
5. A `package.json` script and a CI step: not needed for the check, and both are files that other open changes edit.
6. A `CHANGELOG.md` entry: nothing a user can observe changes.
