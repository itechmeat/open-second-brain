# Proposal

## Why

Two faults were reproduced on scratch data.

- Installing Open Second Brain into a host opens the host's configuration to every user of the machine. A file of mode 0600 becomes 0644 and stays so after an uninstall, and a symbolic link becomes a regular file. The file can hold keys of other servers. The same happens to an unreadable file, which is taken for an empty one and replaced.
- An incremental `o2b brain git ingest` that meets more new commits than its bound (1000 by default) stores the newest, moves its watermark past the others and says nothing. The commits between are never read.

## What Changes

- An atomic write keeps the mode and the group of the file it replaces, and its temporary file is private until the content is whole. This holds for every caller of `atomicWriteFileSync` that names no mode of its own.
- A write into a file of another program also goes through a symbolic link, creates an absent file private and refuses a file it cannot read. The machine configuration is written through a link too, and so is a managed file of an upgrade when the link stays inside `Brain/`.
- A snapshot archive is private, since it holds private files of the vault.
- An incremental git ingest never moves its watermark past a commit it left unread. It reports what is left, and the next run reads it. An ordinary run also finds the commits an earlier version passed over.
- Tests hold three guards that no test held: the migration gate of `brain init`, and the write guards of the explicit upgrade and of the git ingest.

## Capabilities

### New Capabilities

- `host-file-writes`: the access and the place of a file that is replaced.
- `git-history-ingest`: what a bounded read of a git history may leave and how it is read later.

### Modified Capabilities

None.

## Impact

- `src/core/fs-atomic.ts` and its callers in `src/core/install/adapters/`, `src/core/brain/policy/protect.ts`, `src/core/config.ts`, `src/core/runtime/device-config.ts` and `src/core/maintenance/upgrade.ts`; `src/core/snapshots/snapshot.ts`; `src/core/project-history/git/`.
- `o2b brain git ingest --json` gains `remaining_commits`. The other fields keep their meaning.
- A file whose mode an earlier version widened is not narrowed again: the mode it had is not recorded.
