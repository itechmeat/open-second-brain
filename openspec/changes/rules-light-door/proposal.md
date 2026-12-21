# Proposal

## Why

The door of `core/rules` re-exports 321 values from 80 module files, so loading it loads 414 source
files. Every route that takes one rule operation through the door pays for all of them: an owned command
such as `brain rules` loads 556 files where it needs about 380, and a route of another module that must
call one rule operation, as the notes module will, would gain up to 139 files at its demand point. The
policy door already solves this with a light door and operation groups loaded on demand.

## What Changes

- Add `src/core/rules/open.ts`: `openRules()` returns the rules handle, one method per group of
  operations, each loading only its own files through literal dynamic imports, and `groups(...)`, which
  loads several groups together and returns their members in one object.
- The door exports `openRules`, the group and handle types, and the type inventory it exports today. The
  321 values it exports today become members of exactly one of 18 groups, each the identical binding its
  file declares. `storeSignal` of `signal-state.ts` and the type `WriteDispositionPolicy` are added.
- Every command, tool and module that loads the door at its point of use loads the groups it reads
  instead. The contract tests and the lifecycle replay reach the same bindings through the groups.
- The census of durable writes reachable from the MCP tool handlers and the visibility census follow the
  members of the rules handle to the files that define them through one shared reading of the opener
  forms, and fail on any form they cannot follow, naming the file and the line.

## Capabilities

### New Capabilities

- `rules-light-door` covers the shape of the rules door, the groups of the rules handle and what loading
  the door and a group loads.

### Modified Capabilities

- `rule-lifecycle-module`, the capability the change `rule-lifecycle-door` adds: the requirement "The door
  is the only public entry" is modified so that its inventory is the opener and the types of the
  requirement "The door holds the opener and the types", every value the door exported being a group
  member. The delta applies once that change is archived; every other requirement of the capability holds
  unchanged.

## Impact

`src/core/rules/index.ts`, the new `src/core/rules/open.ts`, the 24 files that load the rules door at
their point of use, the rules door tests, the route pins, the contract tests and replay adapters that
import the door, the two censuses, the module page and the package manifest. No inner file of the module
changes.

Commands, tools, hooks, stored bytes, outputs and every surface snapshot do not change. Each owned rules
command loads 81 to 180 fewer files and each owned rules tool 7 to 26 fewer; `brain note`, `brain_note`,
every hook and every route of another module load exactly what they load on the base.
