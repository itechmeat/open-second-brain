# Restore a rule and forget a folder

## Why

A rule the nightly pass retired although it was in use cannot be brought back with its history. A folder of sources cannot be forgotten as a whole, and an entry that rests on two of its files cannot be forgotten at all. Forgetting many entries takes seconds, because each one is a write of its own.

Three smaller faults lie in the same area. After a freeze set by the system's administrator the owner cannot write even when the freeze is lifted. A reader on another machine can delete a note whose private part it is not shown. A link inside the vault opens a compiled list to such a reader, though the list itself is closed to it.

## What Changes

1. `o2b brain rules restore` shows the rules the pass retired because it had not seen a use yet, and restores them on the owner's word.
2. The pass counts the time without use from the later of the last use and the confirmation.
3. Doctor counts the rules that can be restored and names the command.
4. A forget writes its removals together: the archived texts, then the entries, then the rules that rested on them, one append for each partition.
5. `o2b brain forget-source <folder> --folder` forgets a folder in two steps.
6. Restoring rules and forgetting a folder are the owner's commands.
7. What the administrator writes into a brain belongs to the brain's owner.
8. A note or a derived page with a part the caller is not shown is not deleted by that caller.
9. A page reached through a link is judged by the file it leads to.

## Capabilities

### New Capabilities

- `rule-restore`: which retirements can be taken back, and how a rule returns.
- `source-purge`: a forget as one write, and a folder as its scope.
- `administrator-writes`: whose the files of a brain are after the administrator wrote there.
- `remote-note-access`: a deletion and a linked page asked for from another machine.

### Modified Capabilities

- `owner-verbs`: two commands join the owner's table.

## Impact

`src/core/rules/`, `src/core/dream/`, `src/core/delivery/digest-agent-summary.ts`, `src/core/sources/`, `src/core/brain/doctor/`, `src/core/brain/notes/lifecycle.ts`, `src/core/store/`, `src/core/store-engine/`, `src/core/fs/`, `src/core/paths/`, `src/core/audit/log-days.ts`, `src/mcp/brain/`, the verbs `rules` and `forget-source`, the owner's table, `verification/rule-lifecycle/` and the new `verification/source-purge/`. No tool, setting, hook, skill or record format is new.
