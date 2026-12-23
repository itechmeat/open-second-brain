# Tasks

One pull request, made by a program with six listed edits by hand. It waits for `forwarder-removal`. The rules file can be drafted now from `moves.md`.

## Rules

1. Paths change and nothing else. A fault found on the way is another pull request.
2. No declaration, owner or row changes.
3. No generated file and no baseline is edited by hand.

## 1. Plan

- [ ] 1.1 Check that none of the receiving rows is declared on the merged base or on an open branch.
- [ ] 1.2 Write the rules file from `moves.md`, with `located` and `manual`, and derive the plan. Commit both.
- [ ] 1.3 Save the loads of the merged base.

## 2. Move

- [ ] 2.1 `direct --dry-run`, then `direct`, then the regeneration commands it lists. Rebuild the OpenClaw bundle with the pinned Bun version.
- [ ] 2.2 The six edits by hand of the design. The preview on the merged base replaces the list.
- [ ] 2.3 The documents, the area files of the feature catalogue and the open changes that name a moved path.

## 3. Proof

- [ ] 3.1 `verify --plan <plan> --base <ref> --report <file>` has no finding.
- [ ] 3.2 `boundaries:measure --compare <dir> --plan <plan> --exact` exits 0.
- [ ] 3.3 The explorer page and the identity reminder, read from an unpacked package, have the bytes they had.

## 4. Acceptance

- [ ] 4.1 The baseline has 40 fewer entries of rule L4 and no new one; the cycle test passes.
- [ ] 4.2 Surfaces, golden store and released stores unchanged; the whole suite once in its shards.
- [ ] 4.3 The changelog lists the old and new paths and the three restart steps.
- [ ] 4.4 Archive this change in the same pull request.
