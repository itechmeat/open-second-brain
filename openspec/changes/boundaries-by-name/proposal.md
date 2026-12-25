# Proposal

## Why

An empty variable in a script makes a command read or show more than was asked for, and starts a tool server without the key it was given. Notes beside keys are indexed with default settings, and a list of ignored folders the user writes takes away the protection of the version control folders. The home folder can become the vault. In each case the program acts on a wider boundary than the user named and says nothing.

## What Changes

1. A blank value of a flag is refused and the flag is named. **BREAKING** for scripts that pass blanks: they end with exit code 2.
2. A fixed list of folders, those of version control and those that hold keys, is never indexed and never written by the note tools, whatever the settings say.
3. The file system root, the top system folders, the home folder and the folders that hold keys are refused where a new vault, source or project is chosen. Any other command that is given such a folder goes on, and most of them warn.
4. A record of an agent does not count for a setting only the owner sets, in every order of the records. `guardrails.ambient_writeback` and `dream.apply_drafts` are excepted, because agents could set them in released versions.

## Capabilities

### New Capabilities

- `blank-flag-values`: what a command does with an empty value of a flag.
- `vault-fixed-core`: the folders no setting brings into the index or opens to the note tools, and how a link is judged.
- `vault-root-refusal`: the folders that are refused as a vault, a source or a project.

### Modified Capabilities

- `owner-verbs`: whose record the fold of the settings counts.

## Impact

- `src/cli/argparse.ts` and `src/cli/brain.ts` (the refusal and its exit code), the commands whose blank value has a meaning, and the two commands that read their arguments themselves.
- `src/core/brain/policy/vault-scope/`, `src/core/search/walker.ts` and `src/core/brain/notes/create-note.ts`, and the page lists of `src/core/vault.ts` (the fixed core).
- `src/core/paths/vault-pointer.ts`, `src/cli/helpers.ts`, `src/cli/brain/helpers.ts`, `src/cli/dispatch.ts`, `src/core/brain/portability/` and the doctor (folders that are no vault).
- `src/core/store/constants.ts` and `src/core/store/fold-settings.ts` (the owner's settings).
- No new store record and no migration. Pages of the fixed core leave the search index at its next run. A machine with an older version goes on counting an agent's record until it is updated.
- No command, hook or tool loads another file.
