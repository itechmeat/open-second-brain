# Proposal

## Why

The step that creates the brain store on a machine, `ensureBrainStore`, lies in `src/core/upkeep/init-store.ts`. Installation creates a store; upkeep does not. No file of upkeep imports the step. Its three importers in the product are the install step of `src/core/install/init.ts` and two files of the command line, `src/cli/dispatch.ts` and `src/cli/store-migration-host.ts`.

The place also stands in the way of declaring `core/upkeep` as a module: the file reads the device, the agent and the vault from the configuration of the machine, which a host module may do and a portable one may not, and the import from install into upkeep could not stay recorded once both are declared.

## What Changes

- Move `src/core/upkeep/init-store.ts` to `src/core/install/init-store.ts` by one direct relocation with the repository tool and the plan `moves.json`. The old path is gone and leaves no forwarding file.
- Point every importer to the new path: the three product files above and four test files.
- Follow the move in the records that name the file or its owner: the architecture test of dependency directions, the rows and the correction text of the module catalogue, and the package file list.

No behaviour changes. The text of the moved file is unchanged, and no load point loads more files.

## Capabilities

### Modified Capabilities

- `source-layout`: a new requirement gives the creation of a store its place in the installation module.

## Impact

`src/core/install/`, `src/core/upkeep/`, two files under `src/cli/`, five test files, `docs/module-catalogue.json`, `docs/module-catalogue.md` and `package-files.txt`. Commands, tools, stored bytes, the bundle for OpenClaw and supported upgrades are untouched. No version change, release heading or changelog entry is due.
