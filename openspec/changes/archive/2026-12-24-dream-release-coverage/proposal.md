# Proposal

## Why

Two faults of the dream owner and the dream pass could repeat a day's work or lose it:

1. A release of the dream owner role names the last window the releasing device covered, and the next owner waits for exactly that window. When a file of that coverage could not be read, the release was written all the same and named an earlier window, so the next owner could start before the later days had reached it.
2. A brain served from the store was stopped late while a store migration, its rollback or the removal of the legacy tree held this machine. A pass wrote its first window, a snapshot and the accepted answers of the dream queue into the store before it was refused, and then said that nothing was written. Staging a pass was not refused at all.

## What Changes

1. A release that cannot read its own coverage whole is refused and writes nothing. `o2b dream owner --release` and `brain_dream_owner` name the file and what to do.
2. A pending request then stays pending, and `o2b dream owner`, `brain_dream_owner` and the doctor say why. The release goes through at the first look after the file can be read. `o2b dream owner --here --force` on the other device works as before.
3. A device that takes a role released to nobody waits for the window that release names, as the successor a release names does. `o2b dream owner --here --force` ends that wait for a previous owner that is gone for good, also on the device that already owns the role: it writes a forced claim, and dream goes on from the windows this device holds.
4. A live pass, the staged routes that write, and the one dream step that writes check the freeze and the migration before their first write. No question is produced and no model is asked for a pass that will be refused. Every change of the work queue and every replay record makes the same check. A stopped pass is no failed day, and the maintenance lane skips its dream task with the reason.

## Capabilities

### New Capabilities

- `dream-release-coverage`: a release names coverage the owner could read, and a stopped brain is not written by a pass.

## Impact

`src/core/dream/replay/transfer.ts`, `src/core/dream/owner/` (the fold, the release, the forced claim, the status and the check before the first write), the entries that call that check (`dream.ts`, `dream-stage.ts`, `dream-step.ts`, `queue/queue.ts` and `replay/pass.ts` of `src/core/dream/`, `src/core/topics/decide-auto.ts`), the callers that handle its refusal (`src/core/dream/trigger/due.ts`, `src/core/dream/trigger/outcome.ts`, `src/core/upkeep/maintenance/lane-tasks.ts`), `src/cli/dream/owner.ts`, `src/mcp/brain/dream-owner-tool.ts`, the owner check of the doctor and `docs/dream.md`. The JSON status of the owner gains `release_blocked`. No setting, command or stored format changes.
