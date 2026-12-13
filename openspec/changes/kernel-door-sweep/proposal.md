# Proposal

## Why

The foundation changes of Open Second Brain leave forwarding paths behind: six kernel shims, up to sixteen serving and migration shims, named compatibility exports beside the store engine, and imports that still reach past the kernel doors into inner files. The baseline keeps one entry for each of those edges, and every later change has to work around the old paths. Once `decouple-store-and-diagnostics`, `relocate-serving-and-migration`, `decouple-storage-and-diagnostics`, `store-door` and `cut-remaining-cycles` have merged, one sweep can move the importers to the doors and retire what is left.

## What Changes

- Add a `doors` command to the relocation tool. It fixes its candidates before any edit, retargets each statement whose door can serve it, and keeps every other statement with a reason, so it never writes an inner edge, a declaration change, a direction fault, a cycle or a new load. The existing `rewrite` stays as it is. Its fallback to inner paths writes edges that the gate cannot record.
- Record the scope of the sweep once, from the first preview on the merged base, and act only on it.
- Retarget the importers of the kernel shims, of the store engine's named forwarders and of inner kernel files to the doors, in source, tests, scripts and hooks. Test imports of inner files stay as recorded under D5.
- In a last pull request, remove the dormant serving and migration shims and the kernel shims, pure forwarders and forwarded names that the earlier pull requests drained, together with their records, catalogue groups, inventory rows and references.
- Name each forwarding path that has to stay in a live register, `docs/modules/forwarding-paths.md`, with its reasons, importer counts, date and end condition, and check the register with a test.

## Capabilities

### New Capabilities

- `forwarding-paths`: importers use the doors of declared modules, drained forwarding paths are removed and the remaining paths are named in a checked register.

### Modified Capabilities

- `relocation-tool`: adds the door rewrite command.

## Impact

On `main` of 2026-12-13, about 360 to 390 changed files: 261 importer files, about 40 baseline partitions, up to 22 removed shims and forwarders, three edited mixed forwarders, and the command, tests, register and generated records. The merged base adds forwarders and door exports, so the count can only grow. That is about four and a half times the 70 to 90 target. The work therefore lands in five pull requests of 70 to 90 files in the order of design "Delivery", and a part is added when the forecast on the merged base needs one.

Open Second Brain keeps its commands, tools, process model, dependencies, stored bytes and supported upgrades. No documented entry point, manifest, hook or bundle names a path or name that goes. No version change, release heading or changelog entry is due.
