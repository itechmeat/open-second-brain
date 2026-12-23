# Tasks

One pull request, made by a program. Nothing here can start before the changes named in the proposal are merged.

## 1. Before

- [ ] 1.1 Save the loads of the merged base with `bun run boundaries:measure -- --save <dir> --base origin/main`.
- [ ] 1.2 Take the scope list from the dry run and commit it in this folder, with the kept statements and their reasons.
- [ ] 1.3 A kept statement that blocks a removal: repair its cause in a pull request of its own first.
- [ ] 1.4 From the saved loads, write the number of files of each load point to `loads-before.json` in the folder of `caller-imports-through-doors`. That change may use the room this one frees, up to these numbers. So no pin of a load is lowered here.

## 2. Rewrite

- [ ] 2.1 Run `bun scripts/relocate.ts doors --by-load-points` with one `--from` for each entry, then `bun run fmt`, `boundaries:update`, `boundaries:check` and `boundaries:catalogue`. No edit by hand.
- [ ] 2.2 Rebuild the OpenClaw bundle with the pinned Bun version if its bytes change.

## 3. Proof

- [ ] 3.1 The command on a clean checkout of the base gives the same tree. State the command and the counts.
- [ ] 3.2 `bun scripts/relocate.ts verify-doors --base <ref> --scope <file> --report <file>` has no finding. State the result in the pull request.
- [ ] 3.3 No load point gains a file; state how many lose files.

## 4. Acceptance

- [ ] 4.1 Type check, lint, format, `boundaries:check`; the whole suite once in its shards; golden store, released stores, plugin surface and the CLI and MCP snapshots unchanged.
- [ ] 4.2 Archive this change in the same pull request.
