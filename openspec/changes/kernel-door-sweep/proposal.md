# Proposal

## Why

The foundation changes of Open Second Brain leave forwarding paths behind: six kernel shims, eighteen serving and migration shims, named compatibility exports beside the store engine, and imports that still reach past the kernel doors into inner files. The baseline keeps one entry for each of those edges, and every later change has to work around the old paths. Once `decouple-store-and-diagnostics`, `relocate-serving-and-migration`, `decouple-storage-and-diagnostics`, `store-door` and `cut-remaining-cycles` have merged, one sweep can move the importers to the doors and retire what is left.

## What Changes

- Add a `doors` command to the relocation tool. It finds the imports of declared modules that do not go through the door, retargets each statement the door can serve and reports the rest with a reason. The existing `rewrite` stays as it is. Its fallback to inner paths writes edges that the gate cannot record.
- Retarget the importers of the kernel shims, of the store engine's named forwarders and of inner kernel files to the doors, in source, tests, scripts and hooks. Test imports of inner files stay as recorded under D5.
- Remove the dormant serving and migration shims. In a later pull request, remove the kernel shims and pure forwarders that the rewrite drained, together with their records, catalogue groups, inventory rows and references.
- Record each forwarding path that has to stay with its reason, remaining importers, date and end condition.

## Capabilities

### New Capabilities

- `forwarding-paths`: importers use the doors of declared modules, drained forwarding paths are removed and the remaining paths are named.

### Modified Capabilities

- `relocation-tool`: adds the door rewrite command.

## Impact

On `main` of 2026-12-13, about 340 to 360 changed files: 261 importer files, about 40 baseline partitions, up to 24 removed shims and forwarders, and the command, tests and generated records. That is about four times the 70 to 90 target. The work therefore lands in four pull requests of about 85 files in the order of design "Delivery". Repeat the count on the merged base.

Open Second Brain keeps its commands, tools, process model, dependencies, stored bytes and supported upgrades. No documented entry point, manifest, hook or bundle names a path that goes. No version change, release heading or changelog entry is due.
