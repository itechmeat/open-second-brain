# Proposal

## Why

Open Second Brain has four declared kernel modules and no declared feature module. The import of agent sessions is the first feature unit to become a module: small (16 files), outside every file cycle, with one command of its own. Declaring it shows what a module above the kernel costs and fixes the steps that later modules repeat.

## What Changes

- Declare `src/core/brain/sessions/` in place as the host module `core/brain/sessions`, tier 1, with a door that exports by name what other code imports from it today. No file moves and no shim is created.
- Take the module's timestamps from an explicit instant through the `core/paths` door, so its only declared dependency is `core/paths`. List each other imported file, 34 in all, as a temporary exception with its condition of removal.
- Move the `brain import-session` command and one type-only importer to the door. Keep the other importers on the edges recorded at declaration, by a stated rule: no load point may load more files and no cycle may form.
- Add the contract page with five promises, door tests, an in-process command test, the catalogue row, the baseline records and the package list.
- Record the graduation template in `design.md`: the steps, what this module did at each, and what remains before it counts as graduated.

## Capabilities

### New Capabilities

- `sessions-module` covers the door, declared dependencies, consumers and promises of the module that imports agent sessions.

## Impact

Declaring the unit does not graduate it. The base does not support two premises of the plan, and the design records both:

- The unit depends on storage. `discover.ts` imports two files planned for `core/store`, and `import.ts` writes through files planned for `core/audit`.
- One door is heavy. The four files of the import pipeline load 104 to 302 files each. Most importers outside the module cannot use the door without making a hook, the MCP server or a command load more files.

The module therefore leaves this change with 34 exceptions and with 117 recorded inner edges from 10 source files and 52 test and hook files. Exceptions end as their owners are declared. Recorded edges end in later sweeps.

About 28 changed files: 7 source, 7 boundary records, 3 documentation, 3 test, the package list and 7 OpenSpec files. The OpenClaw bundle is included only if its rebuilt output changes. This change is smaller than the usual 70 to 90 because the pilot is small. It is not padded.

Commands, tools, stored bytes and supported upgrades do not change. No version change, release heading or changelog entry is due.
