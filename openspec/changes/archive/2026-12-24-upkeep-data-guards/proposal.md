# Proposal

## Why

Four upkeep paths can lose the owner's data or answer badly.

1. On a machine that keeps its memory in the brain store, `o2b brain payload gc --apply` counts references only in the vault folder. The session rows and pages that name a payload are store records there, so the command removes payloads still in use. The doctor recommends the command, and `o2b brain rollback` refuses on such a machine.
2. The same command treats a page or folder it cannot read as one that names nothing, and removes the payloads only that place names.
3. The opt-in heal step reads the frontmatter of a user page with a flat parser and prints it back. Comments, nested values and block text are lost.
4. `o2b brain lint --consolidate --apply` and `o2b brain payload gc --apply` answer a frozen vault with a stack trace.

The third fault is a pattern: other writers change one field of a page the same way.

## What Changes

1. References to a payload are also counted in the brain store partitions held on the machine and in the state it keeps outside the vault.
2. A place that could not be read makes the count incomplete. Then no payload is called unreferenced, the gc removes nothing, names the place and exits 1, and the doctor reports `payload-scan-incomplete`.
3. Below local reach the doctor says that a place could not be read and names none; a missing payload is counted and named only by references outside the private partition and the machine's own state.
4. One editor changes named fields of a page and keeps every other byte. It refuses where the changed field holds something the parser does not read. The heal step and the other writers of one field use it.
5. The two verbs refuse a frozen vault with one error line.
6. A source in a folder that may not be entered counts as unreadable, not as gone, so the page derived from it is not archived.

## Capabilities

### New Capabilities

- `payload-collection`: what counts as a reference to a payload, and what happens when the count is incomplete.
- `page-field-edits`: how a writer changes fields of a page without losing the rest.
- `upkeep-refusals`: how the upkeep verbs answer a frozen vault.

### Modified Capabilities

None.

## Impact

1. Code: `src/core/upkeep/payload-inventory.ts`, the new `src/core/upkeep/payload-store-references.ts`, `src/core/brain/doctor/payload-checks.ts`, `src/core/vault.ts`, `src/core/upkeep/heal-run.ts`, the writers listed in the design, and the CLI verbs `payload`, `lint` and `dream`.
2. `o2b brain payload gc` exits 1 where it exited 0 while something is unreadable. Its JSON gains `unread`, as does that of `list`, and `vaults_read`. The heal step's result gains `skipped`. The gc takes `--ignore-unread <place>`.
3. A graph import in `merge` mode adds to an existing page and no longer replaces its text.
4. A write that would have dropped part of a page keeps it, or is refused with the field named where it cannot.
5. A note delete, move, rename or archive is refused while a page that may link to the note cannot be read (`reference_scan_incomplete`); its plan gains `unread_files`. A page merge is refused then too, with an error that names the page.
6. A batch write is refused as `target_changed` when a note changed since it was read. All notes are compared before the first operation is written; when one changes after that, the operations before it stand and `operations_written` counts them.
7. An entry of the vault binding file gains `earlier`, the vaults bound to the store before.
8. The session reference repair reports a page it passes over as `skip-unsafe`.
