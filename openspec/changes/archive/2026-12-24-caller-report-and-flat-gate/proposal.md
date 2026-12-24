# Proposal

## Why

The command line, the tool servers and the hooks of Open Second Brain are to take product code only through the doors of modules. Nobody can say from a command how far they are, and nothing stops a new command from reaching into one more file of the flat roots. The gate for every file has to wait for the open door changes, because they still add targets. Two parts do not have to wait: the figures, and the gate for the flat roots, to which no open change adds a target.

## What Changes

1. The report gets the key `callers`: for each caller what goes through doors, what goes past them, into which module, and who owns the rest.
2. A new rule D7, for the flat roots first: a caller takes a name that a flat-root file declares only when the list of that caller holds the file. A list only shrinks.
3. A name counts for the file that declares it, so a forwarding file, a shim or a hook that goes through a command cannot hide a target.
4. Ways of loading that the gate cannot see through, and imports from one caller into another, are recorded once, and new ones are refused. A code file whose name does not end in `.ts` is refused, since the gate does not read it.
5. A table of the 89 flat files that stay, each with its owner, its callers and the condition that ends it: [flat-files.md](flat-files.md).

No product file changes. No command, tool, hook, setting or stored byte changes, and no load point changes.

## Capabilities

### New Capabilities

- `caller-doors`: which files are callers, what counts as a target, the lists, the refused forms and the figures of the report.

### Modified Capabilities

- `modularity-conventions`: the third form of a recorded exception and its recording moment.
- `boundaries-gate`: which files may lie under `boundaries/callers/`.

## Impact

- Four new files in `scripts/boundaries`, edits to its gate, recording, store, report, measurement and listing of files, the conventions page, five data files and new tests.
- It can be written and merged now. The design names the dry run that has to be repeated on the day of the merge.
- It can be reverted by itself until `caller-door-gate` is merged. After that the later change is reverted first.
