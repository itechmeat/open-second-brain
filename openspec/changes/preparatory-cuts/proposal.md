# Proposal

## Why

Phase 4 of the modularity programme of Open Second Brain moves every file of its planned modules once, in one mechanical pull request. Twenty-two of those files cannot move today. Their destinations belong to another owner than the unit they lie in, and files that stay behind still import them: after the move those imports would point from portable code at host code, or from storage at the migration. A relocation may not change an import, so the imports are cut first, each by a behaviour-preserving change, in one pull request that lands before the relocation.

## What Changes

- **Cut D1, the files that leave the store migration.** `removal-marker.ts` and `legacy-kept.ts` take their two remaining facts from storage, so they import nothing of the migration and nothing of the host. `owner-only-copy.ts` receives owner protection as a required operation. `device-config.ts` is not cut: its three importers, `migrate.ts`, `outcome.ts` and `rollback.ts`, keep their imports, which after the relocation point from the domain row at the host row and are removed before the store migration module is declared, whose layer forbids them. The migration is an irreversible protocol, so its model lands first in the same pull request: the twelve properties of the store migration with controls, witnesses, seeded faults, kept traces and a replay against the code where it lies, beside recorded reports of the migration commands.
- **Cut D2, the HTML page of the task board.** `actions.ts` and `show.ts` receive the page operations they use as one input, `BoardPages`, built by entry code; the types and constants its signature names stay with the board. The automatic view pass receives the board page step from its caller and imports no page file.
- **Cut D3, the page service of the pulse board.** The wake signal becomes a file of the board that the writers import. The session block receives the reader of the served address. The vault page of the view receives a page host with the served address and the count of outdated servers, and the outdated-server count receives its process probes.

The time parser and the version comparison are already in the text kernel: merged work did that, and the two remaining forwarders belong to a later change.
- One test of the import graph holds the three cuts and fails on each edge they remove.
- **The guard of a long-lived server of a checkout install.** A forwarding shim kept a server that started before a relocation able to load a moved file later; a relocation without shims does not. The guard of `src/mcp/stale-server.ts` remembers at its start the set of shipped paths under `src/` and `hooks/` and refuses a write once one of them is gone from the list. This is a user-visible behaviour change. It is described in the pull request and carries no version change in it.

No file is relocated and no module is declared; no source file ends. The cuts change no command, tool, stored byte or supported upgrade; the guard adds one refusal, for a session of a checkout install whose source files were removed or moved under it.

## Capabilities

### New Capabilities

- `store-migration-verification`: the model checks, kept traces and replay of the store migration protocol, against the code where it lies.

### Modified Capabilities

- `outdated-server-guard`: a server of a checkout refuses a write once a shipped path it started with is gone; an added requirement of the capability that `stale-session-after-update` creates.

- `dependency-direction`: files planned for another owner are imported only from code that may import that owner, for the migration tails, the board page files and the pulse page service; the cuts keep behaviour.

## Impact

`src/core/store-migration/` (the four files and their callers), `src/core/maintenance/` (the host builder of the migration context), `src/core/board/actions.ts` and `show.ts` with the entry code of the board command and tool, `src/core/view/auto-render.ts` and `pulse-page.ts` with their callers, `src/core/pulse/` (the wake signal, the session block, the outdated-server count, the writers), `hooks/lib/` and `src/mcp/` callers that supply the new inputs, `verification/store-migration/`, `tests/verification/store-migration/`, the tests of the changed files, and the boundary records through their update. The change starts after `relocation-rules` and `stale-session-after-update` are merged in code (the second is not archived; it creates the capability `outdated-server-guard`, to which this change adds a requirement), building on the 1 MiB limit of `stale-session-after-update` for the files the guard reads, and after the foundation changes `decouple-storage-and-diagnostics`, `store-door`, `cut-remaining-cycles` and `kernel-door-sweep` are merged. `combined-relocation` starts after it. No version change, release heading or changelog entry is due.
