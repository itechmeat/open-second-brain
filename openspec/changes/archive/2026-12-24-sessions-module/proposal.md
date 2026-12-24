# Proposal

## Why

Open Second Brain has four declared kernel modules and no declared feature module. The import of agent sessions is the first feature unit to become a module: small (16 files), outside every file cycle, with one command of its own. Declaring it shows what a module above the kernel costs and fixes the steps that later modules repeat.

## What Changes

- Declare `src/core/brain/sessions/` in place as the host module `core/brain/sessions`, tier 1, with a door that exports by name what other code may import from it by the plan: 17 values and 7 types. No file moves and no shim is created.
- Take the module's timestamps from an explicit instant through the `core/paths` door, so its only declared dependency is `core/paths`. List each other imported file, 34 in all, as a temporary exception whose condition of removal follows its planned owner.
- Move the `brain import-session` command to the door. Keep every other importer on the edges recorded at declaration, by a stated rule of four conditions, and name for each how its edges end. No load point may gain a file other than a door or a file of `core/paths`, no cycle may form, and no listed cycle cut may change.
- Add the contract page with five promises, door tests, an in-process command test, the catalogue row with its intended dependencies, the baseline records and the package list.
- Record the graduation template in `design.md`: the eleven steps, what this module did at each, and the four conditions under which a module counts as graduated.

## Capabilities

### New Capabilities

- `sessions-module` covers the door, declared dependencies, consumers and promises of the module that imports agent sessions.

## Impact

Declaring the unit does not graduate it. The base does not support two premises of the plan, and the design records both:

- The unit depends on storage. `discover.ts` imports two files planned for `core/store`, and `import.ts` writes through files planned for `core/audit`.
- One door is heavy. The four files of the import pipeline load 104 to 302 files each. Most importers outside the module cannot use the door without making a hook, the MCP server or a command load more files, and five of them belong to modules that may not import this one at all.

The module therefore leaves this change with 34 exceptions and with 118 recorded inner edges from 11 source files and 52 test and hook files. Exceptions end as their owners are declared or as claims are rewritten. Recorded edges end by the disposition the design names for each importer.

About 27 changed files: 6 source, 7 boundary records, 3 documentation, 3 test, the package list and 7 OpenSpec files. The OpenClaw bundle is included only if its rebuilt output changes; it holds no file of the unit today. The usual size of 70 to 90 files is not reached, and the reviews named no addition that fits this pull request:

- A portable module for the session formats needs nothing from the store, but it needs a 39th module below composition, where the catalogue allows 38, and the relocation of ten files, which R1 keeps out of a pull request with behaviour changes.
- More importers on the door each fail a condition the design measures: three are planned into the module, five belong to modules that may not import it, and four would load 4 to 57 more files at an entry, a verb or the dynamic import of a hook.
- Claiming the module's own flat-root files is a relocation, which R1 keeps out of this pull request, and one of the two proposed files imports two files planned for `core/store`. It is the next pull request, before any second module copies the template.

Commands, tools, stored bytes and supported upgrades do not change. No version change, release heading or changelog entry is due.
