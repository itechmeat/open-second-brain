# Brainstorm

## Problem

Moving only the transport entry files would leave imports into MCP. Moving the settling lookup would turn ordinary storage reads into migration dependencies. The existing store migration command already occupies the obvious destination name.

## Related work

R1 to R5 in `docs/module-conventions.md`, `openspec/specs/relocation-tool/spec.md` and catalogue hypotheses 3, 11, 15 and 21 govern the plan. The preceding change, now merged, separated assembly and read-only layout in place.

## Decision

Move the prepared dependency set together. Relative references within the set follow their final targets immediately. Give the state migration command a distinct name. Keep adoption and seeding in storage alongside the settling lookup. Move the owner ACL implementation to the machine host unit. Leave the profiles in MCP and resolve the profile choice below the entries.

## Rejected

- Editing logic during a relocation loses the mechanical comparison.
- Moving the state publication primitives without their storage caller would leave a storage dependency on migration.
- Removing shims as soon as the local tree is clean misses imports on open branches.
- Moving the profiles with the serving set would pull the tool registrations below the entries.
