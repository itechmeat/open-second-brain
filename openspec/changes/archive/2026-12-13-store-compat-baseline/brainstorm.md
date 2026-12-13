# Brainstorm

## Problem

Give the relocation and the split of the storage code a baseline that fails when behaviour changes: the bytes a store holds, the ability to read what earlier releases wrote, and the plugin surface a host sees. Specify only what nothing pins today, and keep every part free of the network at test time.

## Related work

What already pins each part, and what it leaves open.

1. **Store bytes.** No test compares a shard line, a `store.json` or a blob with a recorded state. `tests/core/store/store-init.test.ts` compares the parsed `store.json`; `tests/core/store/envelope.test.ts` checks the field order; `tests/core/store/appender.test.ts` checks the shard path and the final line feed; `tests/core/integrity/digest.test.ts` holds known answers for the canonical JSON. `tests/core/store/dual-write-legacy-bytes.test.ts` compares two runs with each other, not with a record. `tests/core/store/format-doc.test.ts` and its siblings check that the format page names what the code defines; the copies of the page in a store are compared with the shipped page.
2. **View pages.** `tests/core/view/view-pages.test.ts`, `tests/core/view/decisions-page.test.ts` and `tests/core/topics/topic-pages.test.ts` compare the full text of single pages with literals. No test records the set of files a view folder holds, and `board.md` is compared by its first lines only.
3. **Earlier releases.** `tests/e2e/fixtures/legacy-v1.98-vault/` and `legacy-v1.98-two-machines/` hold what release 1.98.0 wrote, the last release without a store; four tests under `tests/e2e/` convert them. No script builds them. Every other old shape in the tests is written by hand or by the current code (`tests/core/store-migration/fixtures/legacy-vault.ts`, `tests/core/repairs/fixtures/`). Nothing was written by a release that had the store.
4. **Plugin surface.** Pinned today: the version of every manifest (`scripts/sync-version.ts --check`); the Codex copies against their sources (`bun run sync-plugin-mirrors:check`); the names of hook scripts and skills (`bun run catalog:check`) and the packed paths (`bun run pack:check`); the set of event and hook pairs, one timeout value and some orders and matchers (`tests/hooks/hooks-json-shape.test.ts`, `tests/core/architecture/migration-gate-census.test.ts`); the MCP servers of the Claude Code manifest (`tests/mcp/plugin-mcp-servers.test.ts`); the tool names of the OpenClaw manifest (`tests/openclaw/bundle.test.ts`); the count of the curated Hermes tools and their schemas (`tests/python/`). Not pinned: the description and any further header key of a skill; every other field of every manifest; both marketplace files; the hooks list of the two `plugin.yaml` files; four matchers, most status messages and the full command strings of `hooks/hooks.json`; which names the curated tool list holds and in what order.
5. Changes in flight under `openspec/changes/`: none records store files or the plugin surface. Snapshots of the command line surface and of the MCP tool surface are specified elsewhere with the same shape (a script with a `--check` form, a recorded text file under `tests/contract/snapshots/`, a test as the only gate, one section in `CLAUDE.md`); this change follows that shape and shares no file with them apart from `CLAUDE.md`.

## Doubts

1. Generated ids. Every record id ends in sixteen random characters, and no public input sets them. The time part follows the clock, which a test can fix.
2. Time. The high-level writers take no clock; `setSystemTime` of `bun:test` fixes it, and a probe today showed it also works in a plain `bun` process.
3. Checking a store in as a directory. The formatter gate covers every tracked `.json`, and a `store.json` is one compact line; git honours a `.gitignore` inside a fixture, drops empty directories and keeps no file mode beyond the executable bit.
4. How a test gets an earlier release without the network. CI checks out without tags, and installing a release needs the registry. A fixture built once and checked in needs neither.
5. What "reads correctly" means across releases. The state digest holds record ids and has no command; the JSON of read commands changes between releases. The texts the scenario wrote are known and can be asked for by the current commands.
6. Device-local state (clock file, identity bindings, seen-shard lists). It holds absolute paths, a hash of the store path and inode numbers.
7. Windows: path separators in a tree listing, line ends of recorded files, the cost of process starts.
8. How much of the plugin surface to record without repeating what is pinned.

## Approaches considered

1. **Golden store written through the command line.** Independent of source paths, but the command line has no clock, so every stamp, date and date-derived id would have to be masked, and little would be left to compare. Rejected.
2. **Golden store written in process with a fixed clock, ids replaced by numbered tokens.** Everything but the random part of an id is compared. Ids issued within one millisecond by one process are strictly increasing, so their sorted order is their creation order and gives stable numbers. Chosen.
3. **Replacing the id generator in the test.** Byte-exact ids, but it needs a module mock or a production seam. Rejected.
4. **Fixtures as directories.** Fails the formatter gate on compact JSON and loses files to nested ignore rules. Rejected in favour of one text file per tree, decoded into a temporary directory.
5. **A binary archive.** Not reviewable in a diff, and the language guard reads every tracked file as text. Rejected.
6. **Building earlier releases inside the test** (tags, install). Needs tags and the network in CI. Rejected.
7. **A script that extracts a tag with `git archive`, installs it and runs its own launcher on a fresh vault.** Probed today for 2.0.1, 2.2.0 and 2.6.1: each wrote a store, the current code opened it, ran the repairs with every rule converged, reported no error, answered the reads, left every earlier byte in place, and a second pass changed nothing. Chosen.
8. **Recording whole plugin files.** Simple and total; the overlap with the existing pins is small and harmless. Only the `version` values are left out, because they change with every release and are pinned by their own gate. Chosen over a field-by-field list of gaps.

## Decision

Three recorded baselines in one pull request, with one shared text format for a file tree. The golden store is written in process by a fixed scenario under a fixed clock and compared after three documented replacements (generated ids, the digests of content that held one, and the content digest of a record that held either). Four vaults written by released versions are checked in as text, built by a script from the release tags, and opened by the current code through the command line. The plugin surface is recorded from the manifests, the hook definitions, the skill headers and the curated tool list. Each recorded file has one update command, and each comparison has cases on synthetic inputs that show it can fail.

## Rejected

1. Device-local state in the golden: it is keyed by machine paths and inode numbers.
2. The legacy `Brain/` tree in the golden: a fresh install writes none, and the 1.98.0 fixture with its tests covers that shape.
3. A fixture of 2.0.0, whose store lay outside the vault: bringing it in is a manual command, covered by `tests/e2e/update-from-200-store-outside-vault.test.ts`.
4. A rebuilt 1.98.0 fixture: it exists and is used.
5. Pulse and board content in the released fixtures: the commands that write them differ by release and were not probed; the golden pins the layout of their streams.
6. The Codex copies of hooks and skills, the OpenClaw bundle and the Python entry points in the plugin record: each is pinned against its source or by its own test.
7. A `package.json` script, a CI step or a pre-commit step: the tests run with the suite.
8. A `CHANGELOG.md` entry: nothing a user can observe changes.
