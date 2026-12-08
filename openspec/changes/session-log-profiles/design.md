# Design: session-log-profiles

Read with `proposal.md`. Every statement about the code of `main` (v2.5.1, `7582e41eb`) names its `path:line`.

## Context

**What exists.** `resolveSessionRootsFor(runtime, ctx)` (`src/core/runtime/host-facts.ts:744-753`) is the one declaration every reader of session logs uses: the discovery sweep (`src/core/brain/sessions/discover.ts:386-398`), the board's dream enumeration (`src/core/board/session-logs.ts:357-375`), the explicit import's containment check (`discover.ts:468-480`), the discipline scanners and the pulse rename (`src/core/pulse/rename.ts:78`). For Claude Code the roots are (`host-facts.ts:765-813`): the `projects` folder of `CLAUDE_CONFIG_DIR` when the context's environment names one, first; the declared `~/.claude/projects`; then `claude_session_roots`, each deduplicated by real path (`host-facts.ts:771-777`, `realPathOf` at `:816-822`). The docblock says it in so many words: "Nothing is scanned but these: a sibling directory (`~/.claude-other` or any other) is never walked" (`:741-742`). The module's relative imports are pinned to two files (`tests/core/runtime/host-facts.test.ts:473-476`), so anything new here uses `node:` builtins or lives in the two allowed modules.

**What the lifecycle keeps.** `captureSessionLifecycleEvent` reads `transcript_path` into `normalized.transcriptPath` (`src/core/brain/session-lifecycle.ts:121`, `:703`) and uses it for the dream-session check (`:247`), the capture boundary (`:263`), the interrupted close (`:457-459`) and the handoff note (`:495`). The two things it persists, the `Brain/log` event body (`:897-908`) and the audit row (`:548-592`), carry `session_id` and no path. The board finds a lifecycle session's log by id under the roots: `lifecycleSessions` reads every device's `reliability-audit` rows of the `session-lifecycle` folder (`src/core/board/session-logs.ts:293-331`), and `enumerateSessionLogs` admits a file whose recorded session id is in that set (`:401-404`) - but only among the files the roots yielded (`:357-375`). A session of a profile no root names is therefore recorded and never found.

**Where lifecycle rows live.** The audit row is a `reliability-audit` ledger row, placed `private` when the writing machine holds that partition and `shared` when it does not (`src/core/store/FORMAT.md:308`; `src/core/store/dual-write-records.ts:313-324`). It is not device-local.

**The device-local partition that already holds board state.** `<device state>` is the per-store folder outside the store root, "never synced" (`FORMAT.md:504-506`). The board keeps its scan ledger there, `<device state>/board/scanned.json`, "Device-local, never synced ... Written atomically, with mode 0600 in a `board/` folder of mode 0700" (`src/core/board/scan-ledger.ts:1-23`, `:121-122`), and the quiet notice's day state beside it (`src/core/board/quiet-notice-day.ts:38-39`, `:60-66`). Both leave with the private partition: the leave clears the day state on its clearing path (`src/core/store/partition-leave.ts:299-301`), and a lost private partition runs `purgeLostBoardHtml` from three callers without opening the store (`partition-leave.ts:146-167`; callers `src/core/board/actions.ts:674`, `src/core/view/auto-render.ts:109`, `src/core/brain/dream-owner/gate.ts:142`).

**Hard time limits.** Every Claude Code hook in `hooks/hooks.json` has `timeout: 10`; the Codex mirror caps SessionEnd at 3 s. `session-capture` runs on SessionStart, UserPromptSubmit, PostToolUse and Stop (`hooks/session-capture.ts:173`).

---

## D1. How Claude profile roots are discovered

### Decision

`claudeCodeRoots` (`host-facts.ts:765-813`) returns, in this order and deduplicated by real path as today:

1. `resolve(CLAUDE_CONFIG_DIR)/projects`, when the environment names a non-empty value (D2);
2. `~/.claude/projects`, the declared root;
3. **new** `<home>/<name>/projects` for every entry `name` of the home folder whose name starts with `.claude-` and for which `statSync(<home>/<name>/projects)` reports a directory; in name order (`String` comparison, so the order is the same on every platform); ids `claude-code-projects-sibling-1`, `-2`, ... numbered after the dedup;
4. `claude_session_roots`, the operator's extras, as today (`claude-code-projects-extra-n`).

The strict test is exactly one `statSync` that follows symbolic links and must answer "directory". A name that is a file (`~/.claude.json` is not even a candidate: the dash is required), a folder without `projects`, a folder whose `projects` is a file, or a folder that cannot be stat'ed, is **not a root and is not reported anywhere**: it is not an error, since a `~/.claude-backup` or `~/.claude-old` beside a real profile is ordinary. A sibling whose `projects` resolves by real path to an earlier root's (a symlink to `~/.claude`) is dropped by the dedup and the earlier spelling is kept, the rule the `CLAUDE_CONFIG_DIR` case already follows (`host-facts.ts:788-796`).

The listing is one `readdirSync(home, { withFileTypes: true })`; only names with the prefix are stat'ed. Measured on the reporting machine (123 entries in the home, three `.claude-*` names): 0.039 ms per listing, 0.003 ms per stat (`.apb/tmp/readdir-cost.ts`, under the git-ignored scratch folder). A home that cannot be listed (absent, a file, unreadable) yields no siblings and raises nothing.

### Why this test

`projects/` is the folder Claude Code writes a session log into under whatever `CLAUDE_CONFIG_DIR` it runs with; it is the same fact the declared root and the `CLAUDE_CONFIG_DIR` root are built on (`host-facts.ts:492-494`, `:783`). A folder that holds it was a profile's configuration directory at some point; one that does not was not. The test is one stat because that is the whole cost of admitting a root, and it never opens a file.

### Alternatives rejected

- **A glob `~/.claude*/projects` through `Bun.Glob`.** Rejected: without the dash it matches `~/.claude.json` (a file) and any `.claude.*` the operator keeps; with or without the dash a glob over the home visits every entry and keeps the match set, where the prefix filter does the same in one listing with no second pass; and a glob result says "exists", not "is a directory" (`~/.claude-x/projects` as a file would match).
- **A new setting `claude_profiles` that names the profile folders.** Rejected: it asks the operator to tell the tool what the host already laid out on disk, which is the failure the card reports - the profiles exist and nobody declared them. `claude_session_roots` already covers the odd case (a profile outside the home); it stays.
- **Reading Claude Code's own settings for a profile list.** Rejected: no documented, stable file names that fact; a coupling to a host's private layout for a one-stat question.
- **Discovering siblings only in the dream worker, not in `resolveSessionRootsFor`.** Rejected: the explicit import's containment check (`discover.ts:471-476`), the discipline scanner and the pulse rename all read the same function; a root family known to one reader and not another is the drift the module exists to prevent (`host-facts.ts:500-510`).
- **A cache of the listing.** Rejected: the listing costs less than a cache's invalidation would; and a profile folder created between a hook's start and its first event must be seen by the next reader without a TTL.

### Bounds on the hook paths

No hook calls `resolveSessionRootsFor` on SessionStart; the readers are the dream worker, discovery, the explicit import (a CLI verb), the discipline scanners (CLI) and `brain_pulse` rename (one MCP call). Each gains one listing of the home and at most one stat per `.claude-*` name. No recursion, no file content read.

---

## D2. A relative `CLAUDE_CONFIG_DIR` gives an absolute root

### Decision

`claudeCodeRoots` builds the profile root from `resolve(configDir)` instead of `join(configDir, "projects")` (`host-facts.ts:783`). `resolve` is the process's working folder when the value is relative, which is what Claude Code itself does with a relative `CLAUDE_CONFIG_DIR`; the root is then absolute as `SessionRootSpec.resolve` promises (`host-facts.ts:225-226`). The real-path dedup and the default-spelling rule are unchanged.

### Why

Discovery's gap paths are absolute (`discover.ts:346`, `join(root.path, rel)`); a relative root yields relative paths that `pathIsInside` then judges against the resolved root (`src/core/path-safety.ts:165-168`), so a sweep over a relative root could report paths no later containment check accepts. The fix is one function.

### Alternatives rejected

- **Refusing a relative value (no profile root, a problem line).** Rejected: the host accepts it, so a refusal would hide sessions the operator runs; and `resolveSessionRootsFor` has no channel for problems (the sweep has, `discover.ts:381-383`, and the dream reads drop them, `src/core/board/dream-reads.ts:128-132`).
- **Resolving against the home instead of the working folder.** Rejected: that is not what the host does with the variable.

---

## D3. The ledger is keyed by the root's spelling, judged by real path

### Decision

1. `runtimeForPath` (`discover.ts:468-480`) judges `pathIsInside(realPathOf(path), realPathOf(root.path))`, where `realPathOf` is the existing try-realpath-else-as-given helper (`host-facts.ts:816-822`), now exported beside `codexHome` as it is (`host-facts.ts:423-434`).
2. A new `sessionLogKey(path, host)` in `discover.ts` returns, for a path inside a root by that judgment, `join(root.path, relative(realPathOf(root.path), realPathOf(path)))` - the root's spelling plus the file's name inside it - and the path as given otherwise. `recordSessionImports` keys the entry by `sessionLogKey(record.path)` (`discover.ts:304-316`), and the explicit import's two call sites pass their records through unchanged (`src/cli/brain/verbs/import-session.ts:407`, `:615-624`). `runtimeForPath` is kept as the pure runtime question and the two share the loop.

**As implemented - two additions to the above.** (1) The pure judge is exported as `sessionLogKeyOn(path, roots, platform, realPath = identity)`: `roots` are `{ runtime, root }` pairs, `platform` is the `pathIsInsideOn` name, and `realPath` is a parameter so the Windows-judged test passes identity. The key is built with the NAMED platform's own `path` module (`path.win32.join`/`relative` for a win32 judgment), not the host's: a POSIX host judging Windows-spelled paths with POSIX `join` would have normalised `..` into a nonsense key. `sessionLogKey(path, host?)` and `runtimeForPath(path, host?)` are the host-taking wrappers, one `currentHost()` call shared. (2) `recordSessionImports` gained an optional fourth parameter `host?: HostContext` (`now` stays third): without it the key is judged on `currentHost()`, as the sweep without a host is, which is what the two call sites do; with it a test judges the key on the context it built, the same seam `discoverSessions` and `runtimeForPath` already have.

**As revised by review round 1 (finding 8) - coverage by real path.** D1 adds roots that 2.5.1 did not know, and a sibling wins the real-path deduplication over an operator's `claude_session_roots` entry: when `~/.claude-work` links to `/srv/claude`, a log 2.5.1 recorded as `/srv/claude/projects/p/s.jsonl` is swept in 2.5.2 as `~/.claude-work/projects/p/s.jsonl`, and the direct key lookup would report it outstanding again. No migration: when `discoverSessions` computes its coverage, a ledger entry counts for a log when their real paths are equal, whatever spelling it was recorded under. The lookup (`ledgerLookup` in `discover.ts`) tries the log's own key first; on the first miss of a sweep it resolves every ledger key once (`realPathOf`, which answers a key naming nothing here with itself, so such a key matches no file), and every later miss is one `realPathOf` of the log. Nothing is written: the ledger keeps the spelling it was recorded under. The board's admission by "the vault recorded the import of the log's path" (`session-logs.ts`) and the board's scan ledger still look a log up by its own spelling; for a log whose spelling the sibling rule changed, the first is the same miss and the second offers the log as never seen. Both are named in the review report as residual risks for a decision, not changed here.

### Why

The sweep walks `root.path` and joins (`discover.ts:335-346`), so the key it looks up is the root's spelling (`:425`). Canonicalising the containment alone - the card's first option - makes the import "count" as inside the runtime yet writes the entry under the alias spelling, and the sweep still reports the log outstanding. Recording under the spelling the sweep reads is the card's second option; it needs the real-path judgment of the first to know which root. The entry for a path that is inside no root is unchanged (a log copied to a temp folder is still never recorded, `discover.ts:457-467`).

### Alternatives rejected

- **Canonicalising the sweep's keys instead (real paths everywhere).** Rejected: every existing ledger key would change meaning on the update, and `readSessionLedger` refuses nothing about keys, so an update would silently mark every log of a symlinked root as new. The sweep's keys are what a report prints; the import follows the sweep.
- **Dropping the alias root from `resolveSessionRootsFor` when it resolves to a declared one, and nothing else.** That is already the behaviour (`host-facts.ts:788-796`) and is the cause: the alias spelling is kept nowhere, so an import named through it has no root.

---

## D4. The detection head's byte bound with CRLF

### Decision

`tryReadSessionDetectHead` reads `SESSION_DETECT_HEAD_BYTES + 2` instead of `+ 1` (`src/core/brain/sessions/head.ts:35`). **As revised by review round 1 (finding 9):** `completeLines` now works on the bytes, not the decoded text, and the two bytes past the bound may hold the line terminator only: a `\n`-terminated line is kept when its content (the `\r` of a CRLF aside) ends no later than `SESSION_DETECT_HEAD_BYTES` bytes from the start of the read, the byte order mark included, and a last line without a newline is kept when the whole read is within the bound. Without that, `N + 1` content bytes and an LF fit in the `N + 2` bytes read and were taken as a line one byte past the stated bound. The lines are decoded one by one after the cut, and a trailing `\r` is stripped as before. The head reader already stops earlier when twenty lines are found or the file ends (`src/core/board/regular-file.ts:194-212`), so the extra byte is read only by a file whose first twenty lines run past the bound.

### Why

A line of exactly `SESSION_DETECT_HEAD_BYTES` content bytes needs `N + 1` bytes to end in LF and `N + 2` to end in CRLF. With `N + 1` the CRLF line arrives as content plus `\r`, with no `\n`, and the reader did not reach the end of the file, so `completeLines` drops it (`head.ts:54-57`). Two past the bound covers both terminators; the LF case's one spare byte changes nothing, since the cut decision still needs a `\n`.

### Alternatives rejected

- **Treating a trailing `\r` at the cut as a terminator.** Rejected: a `\r` can be the first byte of a CRLF that was cut or the last byte of a line that ends in bare CR; only reading the next byte tells them apart.

---

## D5. Where the hook's transcript path is kept

### Decision

**A device-local file, not a store record.** `src/core/board/session-paths.ts` (new) owns `<device state>/board/session-paths.json`:

```
{ "schema_version": 1, "sessions": { "<session id>": { "path": "<absolute path>", "at": "<ISO second>" } } }
```

- **Written by the lifecycle.** `captureSessionLifecycleEvent`, after its capture wrote (`session-lifecycle.ts:530-546`), when `mayWrite`, not `dryRun`, the payload carries `session_id` and an **absolute** `transcript_path`, and the configured store is a board the machine holds (`configuredBoardStore` and `boardHeld`, `src/core/board/read.ts:99-103`, `:152-156`). Dream sessions write nothing, as before (`session-lifecycle.ts:244-261`). `agent_transcript_path` is still not lifted (`:136-143`). The whole step is fail-soft: a store that cannot be opened (a lost partition), a folder that cannot be made or a file that cannot be written costs the capture nothing.
- **A cache, rebuilt by the hooks.** An entry is written when the session has none, when its path differs, or when its `at` is older than a day; otherwise the step is one read. So an unchanged path is refreshed at most once a day, and a changed path (a session resumed into another file) is written at once. At a write, entries older than 30 days are dropped and, past `SESSION_PATHS_MAX = 2000` sessions, the oldest go first. A file that is present and cannot be parsed reads as empty and is replaced at the next write: nothing in it cannot be learned again from the next hook event, so it needs no kept copy (unlike the scan ledger, `scan-ledger.ts:15-22`).
- **Read by the enumeration.** `enumerateSessionLogs` (`session-logs.ts:344-468`), after the roots' walk and before the sort, adds every indexed path that is a regular file (the walk's own `lstat`/`stat` rule, `:363-369`) and whose real path no root-found file has, as a file of a synthetic root `{ id: "claude-code-projects-lifecycle", adapter: claude, format: the Claude format }` with `runtime: claude-code`. It is then admitted **because the index names it** (this machine's hook was handed the path for this store's board), and, like every file, offered only when its head detects the Claude adapter (`:391-393`); a Codex rollout a hook was handed is already under a declared `$CODEX_HOME` root and never reaches this branch. **As implemented:** the adapter check for a file of that root is a check *for Claude*, made before admission: a file of another runtime's format copied to an indexed path (a Codex rollout beside a Claude log) is offered nothing and counts as neither admitted nor withheld, which the task text's "admission is `true` after the adapter check" left open. The `named` map for the relayed quotes' sessions (`:396-398`) gets these files for free.
- **As revised by review round 1 - the index is a hint, never an authority (finding 1).** A hook payload's path is not trusted: an indexed path is offered only when all of these hold, checked in this order: it is absolute; its file name is `<session id>.jsonl` for the session id of its entry; its final component is no symbolic link (`lstat`); its real path (`realpathSync`) lies outside the vault, the store root and the view folder (`destinationRefusal` of `state-destination.ts`, the rule the HTML page is refused by, with the view folder resolved once per pass); that real path is a regular file; and its head, read at the real path within the detection head's bound, is a Claude Code head naming that same session id. Nothing of a file that fails a check is read beyond the bounded head the last check needs: `recorded` reads the detection head first and reads the first line (up to its own 1 MiB bound) only once that head is an adapter's, which leaves every result as it was. The check runs on every entry, before the deduplication against the roots' files.
- **As revised by review round 1 - membership is the index's own (findings 6 and 7).** The real path of every entry that passes is kept in a set of its own, and a file is admitted when that set holds its real path, whichever root supplied it: a log a declared root also finds is admitted by the index (taken once, under the root's spelling) where its folder and the vault alone would withhold it, also on a machine with no vault. The set of real paths already found grows after each accepted entry, so no file is offered twice; after the name and head checks two distinct entries cannot both pass for one file anyway.
- **A moved or deleted log.** An indexed path that is no regular file at enumeration is skipped silently - not added to `unreadable`, since a profile folder that moved is ordinary and the sweep reports roots, not the index - and the entry stays until it ages out or the session's next event names the new path. Nothing is offered from a path that does not read.
- **It leaves with the private partition.** `clearSessionPaths(home, options)` (in the new module, never throws, answers whether no file is left) is called (a) by `purgeLostBoardHtml` after it has the store id and before its page check, so a store that never had a page still loses the index (`partition-leave.ts:146-167`), and (b) by `leavePartition` on its clearing path, before the held marker goes. Both callers already hold what the step needs; the purge's name and return value are unchanged (the page), and its docblock says the index goes too. **As revised by review round 1 (finding 4):** the leave does not report a clean leave while the file stays: a removal that fails (a lock that stays busy past the store's wait, a sharing violation, a folder that refuses the removal) refuses the leave as `clear-failed` with the held marker still in place, as every other failed clearing does, and the operator runs the leave again. The purge tries the lock once (`lockWaitMs: 0`), answers for the page as before, and tries again on its next pass (every board command, view pass and dream gate runs it while the partition is not held).
- **As revised by review round 1 - where the index may lie (finding 2).** The index is neither read nor written when its resolved folder lies inside the vault, the store root or the view folder: `state-destination.ts` holds the one rule, and `boardStateRefused` of `html-state.ts` asks it for the HTML page as before (the code moved, it was not copied). In such a place an index file reads as empty, no write is made and no lock folder is made; the clear still removes a file found there.
- **As revised by review round 1 - one lock (finding 3).** The read-merge-rename of a write and the removal of the clear each run under one directory lock, `<device state>/board/session-paths.lock` (`acquireDirLock` of `local-lock.ts`, the store's stale rule). A hook's write waits at most `SESSION_PATHS_HOOK_LOCK_WAIT_MS` (250 ms) and is then skipped, never waited for longer (the next event learns the path again); the leave waits the store's budget. Under the lock, before the rename, the write asks `held` again; the lifecycle's `held` is `boardStillHeld(store)` of `read.ts`, which reads the store's identity files again (`heldPartitionsChecked`), not the partitions of the handle the hook made before, since a leave or a loss may have run in between. So two hooks cannot merge one snapshot and lose an entry, and a hook in flight cannot bring the index back after a leave.
- **As revised by review round 1 - bounded reads (finding 5).** The index is read as a regular file of its own name only (`readOwnRegularFile`: no link at its name, opened without waiting, so a FIFO never blocks), and only when it is at most `SESSION_PATHS_FILE_MAX_BYTES` (1 MiB); a larger file, a folder or a FIFO in its place, `sessions` that is not a plain object (an array) or a schema other than 1 reads as no index and is replaced at the next write. A session id over 256 bytes, a path over 4096 bytes and a stamp over 64 bytes are refused on the write and dropped on the load, and the cap of 2000 sessions holds on the load too, the oldest dropped. The stamp is written with `isoSecond` of `src/core/brain/time.ts`, the tree's one definition of that format.
- **Never synced.** The device state is outside the store root and "never synced" (`FORMAT.md:504-506`, `:516`). The file is named in that section of `FORMAT.md` with one sentence, as the pulse board's files are (`:514`).
- **No migration.** Nothing in the store changes: no record kind, no field, no format version. An update cannot fail on it; a rollback to 2.5.1 leaves a file 2.5.1 never reads. The first 2.5.2 hook event of a session writes its entry.

### Why not a field on the lifecycle row

The row is a `reliability-audit` ledger row placed `private` **when the machine holds that partition and `shared` when it does not** (`FORMAT.md:308`, `dual-write-records.ts:313-324`). A transcript path is device-local data; on a shared-only machine (a server) it would sync to every device of the store, and on any machine the row is an append-only shard that a leave or a loss cannot rewrite, so the path could never be purged. It is also a stored field with a schema change in `FORMAT.md` and a reader that must tolerate it on every release - what the card asked to avoid.

### Alternatives rejected

- **A new field `transcript_path` on the lifecycle row, in `private` only.** Rejected: a machine without `private` would lose the whole audit row (the appender refuses a private record there, `src/core/store/dual-write-records.ts:259-261`), which is the memory-integrity trail; and the row still could not be purged.
- **The scan ledger (`scanned.json`).** Rejected: it is keyed by log path and written by the dream; a hook would then take a writer's role on the dream's ledger and its lock for every event.
- **A store record in a new device-local stream.** Rejected: the store has no device-local stream; every partition syncs (`FORMAT.md:44`).
- **Deriving the path from `~/.claude-*/projects` alone (D1) and skipping the index.** Rejected: D1 covers home siblings only; a profile the operator keeps elsewhere (`CLAUDE_CONFIG_DIR=/srv/claude`) and never named in `claude_session_roots` is still invisible to a worker that runs without that variable, and the hook had the path all along.
- **Multiple paths per session (every file the hook was handed).** Rejected for now: a Claude session resumes into one file; a Codex session's rollouts live under a declared root. One path keeps the file small and the read one lookup; the roots' walk already returns every log naming a session (`session-logs.ts:171-174`).

### Performance

Hook: one store look-up (the held markers and identity files, a few small reads), one read of the index under its lock (a few KB typical; at the cap, 2000 entries of about 150 bytes, 300 KB and a parse of about a millisecond; never more than 1 MiB), and a write only when the path is new, changed or a day old; a write asks the identity files once more under the lock. The lock is waited for at most 250 ms. Dream pass: per indexed path one `lstat`, one `realpathSync`, the containment checks against the vault, the store and the view folder (the machine config read once per pass for the view), one `stat` and the bounded head reads of the Claude check, which the admission reuses for a file only the index found. Both are bounded by the cap and add no directory walk.

---

## D6. Windows and macOS

- **Paths.** Every root is built with `join`/`resolve` of `node:path` as today (`host-facts.ts:493`, `:783`), so a Windows home gives backslash roots. The ledger key is `join(root.path, relative(realRoot, realFile))` with the host's own `path`, and the sweep builds its keys with the same `join` (`discover.ts:346`), so the two agree on separators. `realpathSync` on Windows returns the on-disk spelling (its implementation reads each folder's entries), which also folds case for the dedup; the containment check's own case folding is `pathIsInsideOn`'s (`path-safety.ts:170-182`), pinned from any host by `tests/core/path-safety.test.ts:103-160`.
- **The sibling prefix** is compared as written (`.claude-`), as Claude Code writes it; a `Projects` spelled with a capital on a case-insensitive volume still passes, because the test is a `statSync`, not a name comparison.
- **CRLF.** D4 is covered by a new CRLF twin of the exact-bound test, which writes bytes and runs on every platform; the head reader's terminator stripping (`head.ts:60`) is unchanged.
- **Tests that cover them.** The sibling-discovery, relative-`CLAUDE_CONFIG_DIR`, CRLF and index tests create real folders and files under a temp home and run in the Windows shards; the symlink tests (dedup of a linked sibling, the alias-spelled import) stay `test.skipIf(IS_WINDOWS)` as the two existing ones are (`tests/core/runtime/host-facts.test.ts:506`, `:539`), and the Windows rules they would exercise are pinned by `tests/core/path-safety.test.ts`. The index file's POSIX modes are asserted as the scan ledger's are, skipped on Windows.

---

## D7. The documentation says where an invalid setting is named

`docs/board.md:318` says of the four machine settings "A value a key does not take is ignored, and the answer names it". For `claude_session_roots` only the discovery sweep names it (`discover.ts:189-199`, `:381-383`); the dream reads take `.roots` and drop `.problems` on purpose (`dream-reads.ts:128-132`). The row is reworded to say so; `docs/dream.md:419-427` lists the sibling folders; the catalog line `docs/catalog/search.json:326` and the task board feature of `docs/catalog/planning.json` gain a line each. No code changes here: the fail-open reads are the design (a board pass must not stop for a setting).

---

## D8. The three date-bound tests (osb-6uwew)

Checked on `main` first; none of the three is fixed there.

**1. `tests/e2e/update-two-machines-by-vault-copy.test.ts` - still date-bound; cause confirmed.** The fixture's day is 2026-11-24 (`tests/e2e/fixtures/legacy-v1.98-two-machines/Brain/log/2026-11-24.*`). Machine A's first start migrates and stamps records now; the silence rule takes the newest evidence not later than the wall clock as its reference and retires a cohort device whose last evidence is over `migration.silent_device_days` older (`src/core/store-migration/device-silence.ts:14-21`; the default 30 days is read from the store's shared settings, `src/core/store-migration/migration-records.ts:363-365`). From 2026-12-25 device B is retired by silence at A's first start, A removes the tree at once, and the log says `removed` where line 78 expects `pending`. The card's guess was right. *Fix:* `machine()` of `tests/e2e/fixtures/update-machine.ts:73-89` redates its copy of the fixture - the fixed day is replaced, in file names and file contents, by yesterday's UTC day - through a new `redateFixture(vault, fromDay, toDay)` in that module. The `h`/`prev` chain of the legacy rows is not verified by the migration (the chain fields are stripped before comparison, `src/core/store-migration/convert.ts:157-170`), so stale hashes are harmless. The other user of the fixture (`tests/e2e/update-from-200-store-outside-vault.test.ts`) asserts store paths only and benefits for free. *Rejected:* turning the rule off - `migration.silent_device_days` is a store setting with no legacy-file twin (`migration-records.ts:364`) and the store does not exist before A's migration, which is the step that decides; *rejected:* a fake `now` - the starts are real child processes.

**2. `tests/scripts/launcher-bootstrap.test.ts` 'a fresh checkout starts the real CLI' - not date-bound.** The test copies the tree without `node_modules` and runs the real launcher, whose precheck runs `bun install --frozen-lockfile` against the registry (`scripts/_bun-precheck.sh:65-100`, `tests/scripts/launcher-bootstrap.test.ts:298-323`, an empty bun cache). The shifted-clock run fails it in 320 ms from 2027-01-21; the registry's certificate (`registry.npmjs.org`) is valid until **Jan 20 11:16:47 2027 GMT** (read with `openssl s_client` during this reconnaissance - the one network call this work made; see the report). A TLS handshake under a clock past that instant fails before any install; the launcher prints its "automatic install failed" line and exits 1. The test is correct and the clock is wrong for it. *Decision:* no change to the test. The standing guard excludes this file, and the finding is recorded on the card.

**3. `tests/core/brain/store-only-lifecycle-writers.test.ts` 'merge pointers and lint consolidation' - still date-bound; cause confirmed.** `prefInput` writes stable preferences with `created_at: 2026-11-01` (`:78-86`). `lintConsolidate`'s `demote-stale-stable` demotes a stable page older than `PAGE_STALE_DAYS_DEFAULT = 180` with no recent evidence (`src/core/brain/lint-consolidate.ts:10-13`, `:256-275`; `src/core/brain/page-meta/lifecycle.ts:63`), so from 2027-04-30 the call at `:227-229` writes three demotions beside the one link fix: `filesWritten` 4, not 1 (the shifted-clock log shows exactly that). *Fix:* the call passes `now: new Date("2026-11-15T00:00:00Z")`, an option the function already takes (`lint-consolidate.ts:121-122`). *Rejected:* making `created_at` relative - the input is a stored frontmatter value and the test is about pointers, not age.

**The standing guard - deferred to a follow-up pull request (orchestrator's decision; `.github/` is not touched by this change's pull request).** A weekly job in `.github/workflows/ci.yml` (`schedule:` cron, `workflow_dispatch` for a hand run) runs the suite on Ubuntu with `libfaketime` (`apt-get install -y libfaketime`, `LD_PRELOAD`, `FAKETIME=+400d`) through a `PATH` wrapper named `bun`, as the local harness did (`~/.cache/osb-faketime/bin/bun`), excluding `tests/scripts/launcher-bootstrap.test.ts`. *Why a process-level shift and not a test preload:* the preload of the local harness shifted `Date` and `fs` times in the test process only, and 132 test files start children by absolute path with a hand-built environment; `LD_PRELOAD` reaches every child. *Why not on every push:* the job needs a system package and doubles the suite's time; a week catches a drift long before a 30- or 180-day window closes. The wrapper is a three-line shell script in the job, not a repository file.

---

## D9. The release

Patch release 2.5.2: fixes only. `package.json` then `bun run scripts/sync-version.ts`; `CHANGELOG.md` under `## [2.5.2] - <date>` with its `[2.5.2]: .../compare/v2.5.1...v2.5.2` reference; `bun run catalog:build` and `catalog:check` after the two catalog lines. No skill or `hooks/hooks.json` changes, so `sync-plugin-mirrors` is not needed.

**As implemented - the catalog.** `docs/catalog/search.json` carries the new `session-recall` line, in the schema's 110 characters. The `task-board` capability line of `docs/catalog/planning.json` is **not added**: that feature already holds the schema's maximum of ten capability lines (`feature-catalog.schema.json`, `maxItems: 10`), so the line could only replace a documented behaviour, and merging it into another line would break the catalog's one-behaviour-per-line rule. The behaviour stays documented in `docs/dream.md` and `src/core/store/FORMAT.md`. The weekly shifted-clock job is deferred to a follow-up pull request (section 7 of `tasks.md`).

## Risks / Trade-offs

- [A developer's real profile folders are read by tests that use the real home] The default host reads `process.env.HOME` (`discover.ts:193`, `dream-reads.ts:129`); the suite's preload sandboxes the per-user bases but not `HOME` for in-process code (`tests/setup.ts:265-274`). → The sibling listing is read-only and a root without logs adds nothing; the real-home guard (`tests/helpers/real-home-guard.ts`) watches writes only. A test that asserts an exact root list with the process's own home would now see the developer's siblings: every such test already passes a `HostContext` (`host-facts.test.ts:481-584`).
- [A `~/.claude-*` folder that is not a profile but holds `projects`] It is offered as a root and its `*/*.jsonl` files are found; a log whose head no adapter reads is reported as found and neither admitted nor offered (`session-logs.ts:391-393`). → Accepted: the strict test is the one the host itself uses.
- [An indexed path outside every root is offered although the operator never named it] It was handed to this machine's hook for a session whose rows this store's board already reads; the board's admission by lifecycle rows is the same fact. → The index is a hint (review round 1, finding 1): the path is offered only when its name, its head and its session id agree with its entry, it is no link at its own name, and its real path lies outside the vault, the store and the view. A forged entry can name only a real Claude Code log of the session it is filed under. Documented in `docs/dream.md`.
- [Stop-payload detection under a profile] `hooks/lib/detect.ts:2309` knows the needles `/.claude/projects/`; a `~/.claude-c1/projects/...` path matches none, and detection lands on `claudecode` by the later rules (`hooks/lib/detect.ts:2363-2367`, `:2370-2377`), as it has since the `CLAUDE_CONFIG_DIR` fix. → Out of the four cards; noted on the card for a later change.
- [The weekly job is red on a real drift] → That is its purpose; the exclusion list is the one file whose failure is the registry's, and the job's log says so in a comment.
- [The redated fixture and the hash chain] The chain is not verified; if a later change verifies it, the redate must recompute `h`. → A comment in `redateFixture` says so.

## Migration Plan

Update the release. Nothing in the store changes; the index file appears at the first hook event after the update and is ignored by 2.5.1. Roll back at any time: 2.5.1 reads no index, the roots it knows are the ones it had, and the ledger keys written by 2.5.2 are the sweep's own spellings, which 2.5.2's sweep and 2.5.1's sweep both produce for a root it declares. The date-test changes and the workflow are test-only.
