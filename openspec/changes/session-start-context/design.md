# Design

## Context

Checked against the tree at 2.6.4.

1. **The start text has no free room.** `hooks/active-inject.ts` emits, in this order, the outdated-session line, the standing rules, the scoped rules, the pulse board, the topic heads, the pinned context, the board titles, the notices, the memory digest and the cut note. The memory digest fills what `inject_budget_chars` leaves, and the whole text stays under `HOST_CONTEXT_CEILING_CHARS` (9000). On a full brain about 650 characters are left under the ceiling, often fewer. A block added inside this hook either takes its characters from the rules or is dropped on the brains that need it most.
2. **The host measures each hook by itself** (`hooks/lib/host-context-ceiling.ts`). `log-catchup` is the precedent of a start lane with a hook, a cap and a switch of its own.
3. **What is known of the last session.** Digests (`src/core/brain/session-summary.ts`) and handoffs (`src/core/delivery/handoff.ts`) carry the raw session id; a digest may carry the project, a handoff does not; neither carries the state of the checkout. A handoff is written by the end of a session only with `session_handoff: true`, which is off by default, so a session without one is the ordinary case and not the sign of a crash. A log event of a note or a decision carries the project and no session. A `session-lifecycle` event carries the raw session id and the hook event, and no project.
4. **No record says that a session is alive.** A closed window and an idle window leave the same records. Only silence tells them apart, and it can be wrong.
5. **Reading whole streams is what a start pays for.** On a store of 685 MB (log 237 MB, ledgers 390 MB) the memory hook reads the whole log. A windowed log read still opens every shard from the month before the window on. A new lane must not add another read of that kind.
6. **The project of a folder** is `projectPlaceOf` (`src/core/brain/project-identity.ts`): the link of the project, else its remote, else its repository folder. It reads files only, in about 2 ms.
7. **Git** is started by hooks through `core/project-history` only, with a time limit, without the variables that point git at another repository. On a repository of 227 000 objects `git log -n 5` takes 11 ms, and the workspace identity 26 ms.
8. **A settled staged write** leaves one trace common to the lanes: the row of the decision ledger with `action: "resolution"`, the target, the verdict `resolved` or `rejected` and the reason, written last by `applyPendingLane` and `rejectPendingLane`. The staged entry records nobody. At most one entry is open per target, and an entry staged again on the same day for the same target takes the same id.
9. **What is shown once.** Every notice of the start is either marked after the output (two sessions that start together both show it) or claimed before the output (a crash loses it). None is right on both counts.

## Goals and non-goals

Goals: a new session learns in one short block where the project stands; an agent learns what became of its staged write; one process can run without memory text; a start costs less on a large and on an old brain. Nothing that a start carries today gets shorter or later.

Non-goals: closing or summarizing silent sessions; reading a transcript; a heartbeat or a process id of a session; a call of a model; new fields in the answers of tools; commit bodies, authors and file lists; a report on staged signals, which are staged in bulk by extraction; a report across devices.

## Decisions

### D1. One new start hook with a block of its own

`hooks/session-resume.ts` runs on `SessionStart` for `startup`, `resume` and `clear`, not for `compact`, after which the session still knows its work. It prints one `additionalContext` with up to two parts: the settled writes (D7) on all three events, then the project block (D3) on `startup` and `clear` only, because a resumed session still holds its own history. The project block is fenced as untrusted text of origin `session-resume`.

The hook of its own takes nothing from the rules, cannot delay or break them, and keeps its text out of the context receipt, the injection ledger and the re-delivery queue. It has two prices: one more process, 80 to 100 ms of processor time beside the others, and no block on a host that runs only the memory hook.

It is silent and exits 0 when: `project_resume_enabled` is off (environment `OPEN_SECOND_BRAIN_PROJECT_RESUME_ENABLED`, default on) and nothing settled; the prompt memory is deferred (D6); the session is a child session or an automated run. A failure of the project block or of the report leaves the other one, and any other failure leaves the start without both. In a folder that belongs to no project there is no project block, and settled writes are reported all the same. The switches are read before any other module is loaded.

The project block has a hard cap of `RESUME_BLOCK_MAX_CHARS` = 1200 characters, fence included, and is built from sections that each fit whole or are cut at a line. The project block has a time limit of `RESUME_BUDGET_MS` = 1200: a read that does not finish inside it is dropped with its section. Git gets at most 500 ms of it at the start, and once the other reads are done at most 500 ms of what they left for each question a record raises. The settled writes are looked up after the block, outside its limit, so a slow disk does not cost the report for good; what they read is the agent's own small folder and the decision ledger from the month of the oldest open interest on, and a failure there costs the report alone.

### D2. The home of the code

The selection and the rendering are pure functions of a new group `resume` behind the door of `core/project-history`, the unit that tells what a repository on this machine says about a project and the only one a hook may start git through. The hook hands in what it read (log events, digests, handoffs), so the module gains no dependency on the audit streams. The newest commit subjects are a new bounded read in `git/reader.ts`, offered by the existing group `repository`. Git runs first, because it is the cheapest and the most certain part, and is printed last.

### D3. What the project block says

In this order, each only when known:

1. `Project <name>, branch <branch>.`
2. The newest record of earlier work: the handoff or digest of this project with the latest time, never one marked private, never one of a session that has a private handoff (a later one repeats what its owner has hidden), and never one of another repository of the same name (both have a remote, and the two differ; a value without a remote may be of the time before the repository had one). One line with its kind, its time and its agent, one line on the checkout (D4), its request in one line, up to three next steps.
3. Instead of 2, when the newest session of this project left neither: the snapshot of that session (D5). No older record follows it.
4. The newest commit subjects of the checkout, at most five, each `<short id> <date> <subject>` with the subject cut at 72 characters.

Of the records of the project, the newest one written on the present branch is taken; only without one the newest of any branch. A record that names no project is not shown. Commits are read from the checkout the session is in and stored nowhere. A project linked to a folder below the top of the checkout is told only of the commits that touch that folder, so those of a sibling in the same repository do not appear; a session of the project that is the whole repository sees the commits of the checkout, those of folders linked inside it included. A record or an event whose time lies more than five minutes ahead of this device's clock is not shown, for it would stay the newest whatever follows it. Every value passes the one-line neutralizer, and a commit subject counts as foreign text like any other.

### D4. The state of the checkout in digests and handoffs

A digest payload gains an optional `workspace` with four optional values; a handoff carries the same in flat frontmatter keys, and gains `project`:

| Value        | Form                                                                                                                    | Why this form                                                                                                   |
| ------------ | ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `repository` | the project's name and eight hex digits of a hash over the host and path of its remote; the name alone without a remote | two clones compare equal over any transport, two repositories of one name do not, and no host or path is stored |
| `branch`     | twelve hex digits of a hash over the repository value and the branch name                                               | a record that syncs to other devices shows no branch name                                                       |
| `commit`     | the full id                                                                                                             | what the report compares                                                                                        |
| `device`     | the writing device                                                                                                      | whether named files can be looked for here                                                                      |

A value git cannot attest is left out; outside a repository there is no `workspace` at all.

- The values stay out of `content_hash`, `dedupe_key` and the idempotency payload of a checkpoint: a retry after a commit is still the same digest.
- They are written at the entry: the session end reuses the probe it has already made for the lineage; the tools and the commands make one bounded probe, at local reach only, because below it the server's folder is not the caller's.
- They follow the partition of their record.
- No tool answer shows `workspace`: one that returns a stored digest leaves it out. The answer about a digest written without a project now names the project of the folder, by the second repair below.

The comparison is one pure function over the record and the checkout. It states a difference and never a cause:

- `Recorded at the same commit.`
- `Recorded at <old>; this checkout is at <new>.`, with `, a commit this checkout does not hold` where that is so.
- `Recorded on branch <a>; this checkout is on <b>.` The recorded name is found by hashing the local branch names, with the repository value the record holds, which is done only when the two differ; when none fits, the line says `on another branch`.
- `Files it names that are gone: ...`, at most five of the files a handoff names, only for a record of this device and this branch, and only for absolute paths below the checkout and outside the vault: the folder a relative path belongs to is not recorded, and whether a page of the vault that is gone was private cannot be told.
- `Written on another device.`

A record without `workspace` leads to no such line.

Two faults on this path are repaired with it: `o2b brain handoff <file>` stores the file's name as the session id, so its handoff joins no other record of the session; and a digest written by the command or by `brain_session_summary` without a project carries none, although a checkpoint already takes it from the folder. Where a log names no folder, as those of Grok do, the project and the checkout of the folder the command runs in fill a page that holds neither and replace nothing.

### D5. The last session that left nothing

`appendBrainNote` and the decision records put the stamp of the writing session (`writerSessionKey`) into the log event as `writer_session`. It is a field of its own: `session` in a candidate record is the raw id that topic planning counts sessions by, and its meaning stays. A child session is not stamped: its lines are its parent's, not an interrupted session's. A lifecycle event gets the same field when `OPEN_SECOND_BRAIN_SESSION_ID` names the session, so that its end joins the stamps of its notes; else the stamp of its raw id joins them.

The hook reads a bounded tail of this device's log. Eligibility comes first and the choice after it: among the events of this project with a `writer_session` that is not the starting one, it takes the session with the newest event.

- A handoff or digest of that session replaces the snapshot, a private one too, of which the block then says nothing.
- With a recorded end, the snapshot is shown at once. Without one, only when the session has been silent for `RESUME_SILENCE_MS` = 30 minutes, and it says `last seen <time>, no end recorded; it may still be running`, with the name of the agent. It never says that a session crashed.
- It shows the newest five events that have a text, oldest first, each one line of at most 160 characters with its time and kind.
- Events of the private partition are never read. Of its pages the hook takes the names, to judge a text by, and of its handoffs and digests the session and the time alone, after everything it may show is read and only when there is an event, a handoff or a digest of this project; what it could not read of them leaves no snapshot, handoff or digest and costs nothing else.
- A page of the vault or a decision may be marked private after the record that names it was written. What is to be shown is therefore judged again: an event, a handoff or a digest of this project that names a private page, by a link, one in code too, or by its path, a handoff or digest whose session changed one, and a decision whose page is not open now, are not shown. A page is judged where it lies, the links on the way followed, so a vault reached through a link holds the same private pages. On a store a named page is also sought among the pages of its lanes: one marked private, held in the private partition, gone from the shared one, or not found for a record older than the part read counts as private, and so does one named by its place in a lane (`Brain/<lane>/...`) that is not found in either: it is older than both months. A note or decision is judged when it is about to be shown, the newest first, so a long log costs the start nothing. The vault is walked for its names only when a text holds a link.
- A handoff that left the shared partition is told as a private one: a device without the private partition sees only that it left. Its session has no other record shown, and none of a handoff it left for another project. Whose a handoff was that left while its text stands before the part read is sought in the whole of both months, inside the same deadline.
- Bounds: a private handoff written before the part that is read is not known, and a page is not recognised that a text names by its title or file name alone, by a path that starts inside the folders of the vault, or by a path with blanks and no `.md` at its end. The path of the page of a private rule is not recognised either: rules are no pages of a lane. A private page in the root of the brain, one named by a link by the folder of a lane without a page in the part read, and one that was private from its start and named by a link in code, are known only where the private partition is at hand and holds them in the part read. A path on the share of another machine is never looked at.
- On a vault without a store nothing has been put apart yet: what a store would keep in its private partition is judged by the rule its writers use. A handoff, digest or event of this project that names a private page or carries a private region is not shown, and neither is a decision whose page is private or not in its place. Events without a stamp belong to no session and are not shown.
- Where the reads cannot tell whether the session left a record (the tail of the digests or handoffs begins after the session's first known event, a shard cannot be read, the time ran out), there is no snapshot.

Sessions of a host that does not name its session to the tool server leave no stamp and so no snapshot; `OPEN_SECOND_BRAIN_SESSION_ID` gives them one.

**Bounded tails.** `readStreamRecords` gains `tailBytes`: a shard is read from the first line start in its last `tailBytes` bytes, and the read names the shards it did not read whole. Such a read never goes through the engine's whole-stream path, feeds no list of seen shards and trusts no verified prefix. It says of each such shard from which clock on it was read. A handoff is shown only when its version was written where every shard was read, because a newer version or the removal another device wrote may stand before; with an unreadable shard no handoff is shown. The hook reads the shards of the present and the previous month: 4 MiB each of this device's log, 4 MiB each of the events that hold handoffs, and 8 MiB each of the continuity ledger that holds the digests; records older than 30 days do not count. A digest further back is not found by the start; the commands and tools find it as before. On a brain without a store, the hook reads the day files of the last seven days and the newest handoff pages by name.

### D6. One switch for the prompt side

`OPEN_SECOND_BRAIN_PROMPT_MEMORY=deferred` (trimmed, any case) is read by `promptMemoryDeferred(env = callerEnv())` in `src/core/config.ts`, beside the other switches of the prompt lanes and in a file the server and every hook named here but `post-write-reminder` load already; that one loads it only when the variable is set. An absent variable or any other value changes nothing. It is an environment variable and no setting, because the point is one process and not the machine; read through `callerEnv()` it is also right for each connection of a shared server.

- `active-inject` keeps its upkeep (launcher, pulse watch, vault refresh, dream day check, empty injection epoch) and prints the outdated-session line, the standing rules and the scoped rules. It builds no memory digest, topic heads, pinned context, pulse or board block and no notice, marks nothing as delivered and gives the day note back.
- The other lanes that put memory into a prompt are silent: the memory part of `subagent-inject`, `neighbour-updates`, `recall-inject`, `nav-inject`, `reground-deliver`, `gap-agenda`, `backlog-nudge`, `log-catchup`, `counterparty-brief`, `hygiene-digest`, `post-write-reminder`, the reminder line of `pulse-reply` and `session-resume`. Gates, guardrails and the answer to an owner's reply stay.
- The answer to `initialize` carries no `instructions`. The day check still runs, and no note is marked as shown. `tools/list` is the same byte for byte.

**The operator's rule files stay.** `Brain/standing-rules.md` and the scoped rules are written by the owner, not learned by the product, and the hook's own rule is that nothing may drop them silently: a prohibition that vanishes with a memory switch is a fault. Who wants an empty prompt has no such file or leaves the plugin out.

A host that filters the environment of its tool server has to pass the variable on; `install/codex.md` says how for Codex, which filters it, and `docs/how-it-works.md` for any other. Hosts that take the memory text by another way than these hooks are not covered.

### D7. A report when a staged write settles

`write_approval.report_settled` (environment `OPEN_SECOND_BRAIN_WRITE_APPROVAL_REPORT_SETTLED`, default off) is the owner's consent. With it on, staging a note or a source page on this device by an agent identity is the registered interest: `stageForReview` takes an optional `onStaged` port, and the entry layer passes the one of the new group `settlement`. Extraction, which stages in bulk, passes none. The port writes one small file under the device-local state, `pending-interest/<vault key>/<agent key>/`, holding the lane, a digest of the entry's id, which spells its path out, a time taken before the staging and the target, or no target when the entry is stored privately. A failure to write it costs the report, never the staging.

The resolution row of the decision ledger, which a settling writes last, carries the id of its entry in its existing field `correlation_id`. A settling whose row could not be written warns, succeeds and is not reported. At the start the hook, with at least one interest file present:

1. puts back a claim older than `SETTLEMENT_CLAIM_MS` = 60 s: the host ends a hook long before;
2. reads the resolution rows once, from the shards of the month of the oldest open interest and later, and takes for each interest the first row with its id at or after its time and before the next staging of the same id; no row, no word: the interest stays, and is dropped after 90 days, or once a later staging of the same id was reported, whose verdict it would otherwise take for its own. Only the stagings this agent noted are known here: when the row of a verdict was never written and another agent, or this one with the reports off, stages the same id again, the first agent is told that later verdict;
3. claims the interest by renaming its file to a name that holds the time and a random part of its own; the loser of the rename reports nothing;
4. prints `Settled: note "<target>", staged <date>, was rejected: <reason>`, at most three lines and a count of the rest, which stay registered;
5. deletes the claim once the text is written to standard output.

Two sessions that start together report once. A crash between 3 and 5 repeats the report, never loses it. A private entry is reported as `a private note`, without path or reason. Whether it is private is asked twice: at the staging, so that the path is not written down, and again when the report is made, for the page may have been marked since. The second time a page that is not there any more counts as private, and so does an entry whose reason names a private page.

The interest lies under the name the tool server or the command staged with, so the hook has to look under the same one. Claude Code resolves one name on both sides, and the Grok adapter installs its hooks with the name of its servers. The Codex adapter gives only the servers a name, made from `agent_name`; the hook makes the same name from the same value when the start is Codex's. Codex gives its transcript as null for a session it does not keep; such a start cannot be told from another host's and takes nothing. Two cases are not followed. Codex servers registered by hand under another name: their reports are never given. A write the `o2b` command stages inside Codex: it lies under the plain name, so a start of Claude Code reports it, and one of Codex only when `agent_name` already is Codex's own. An interest is deleted only by a start of its own agent with the reports on, so the files of a name no start looks under stay until they are deleted by hand; the data inventory of `o2b install` names the folder.

The steps and the crash are a small concurrent protocol, so a Quint model `verification/settlement-report/` states them before the code (Verification).

### D8. The search for the last dream digest lists once

`logDayReader` keeps the one listing of `Brain/log/` it made for its dates and hands it to every day it reads, as `logDaysWithDevices` already does. A file another process adds during one walk is seen at the next start, which is what the walk did with a date added during it.

No stamp of the newest file and no remembered position: another device may add an older day at any time, so any bound that skips days misses a digest it brings. Of the 774 ms at 720 files reading the days costs 74 ms; the repeated listing was the rest.

On a store the same search costs nothing of its own: it is served from the one read of the log the digests need anyway.

### D9. The reads of a start on a large store

Measured on 685 MB with every prefix verified before: the memory hook spends 3.3 s of processor time, most of it on the whole log, of which its readers use two event types. Two changes, both without effect on what a read returns:

1. **A line nobody asked for is not parsed.** The start's log pass names the event types its readers use (`apply-evidence`, `dream`); a reader that asks for another type, or for all, still gets a read of its own. A typed read hands the scan a peek at the line. A line is passed over only when all of this holds: it lies in a prefix this machine verified before and that is unchanged; it begins with the envelope exactly as the store writes it, of kind `log-event`, with the device of its shard and an inline body whose event type is a plain word that was not asked for; none of the keys `hlc`, `device`, `kind`, `body` and `event_type` is named again after that, and the line holds no unicode escape. These five decide whether the record is one that was asked for, whose it is and what clock it raises; the version, the id and the checksum were judged when the prefix was verified. Its clock is taken from the envelope and raises the receive floor as if it had been read. Every other line, and with it every compaction, blob body, unknown spelling and unverified line, is parsed as today.
2. **The receive floor finds its store once.** Today two paths are checked and resolved for every record with a newer clock. The resource object remembers the last store it was asked for, its root, state folder and id, and computes the key again only when one of the three differs.

Together they take a third to two fifths off the processor time of the warm memory hook. Left out, with the reason:

- _The forced collections of a long read._ They cost about 0.3 s and bound the memory of the read; what it would hold without them is not measured.
- _The privacy judgement of the lifecycle record._ Its cost is the first read of the events (12 ms at 2 KB, 862 ms at 58 MB). Taking the seven counters out of the judgement saves about 1 ms; taking out `agent`, `event` or `session_id`, which can carry outside text, would weaken the rule. It stays.
- _Remembered rows of the digests in the device state._ It would help the first start after a reboot, and is a second truth beside the log.

A first start after the memory of verified prefixes was lost still reads and verifies everything once, and on a store of this size it can reach the hook's limit.

### D10. The view pass of a start runs beside it

The hourly pass of `view-render` reads the whole store before its limit applies to the first page; on 685 MB it takes 11.5 s of processor time, reaches its ceiling and writes no page, each hour again. The hook now only decides whether a pass is due and starts it as a detached process of the same script, with the same function and the same inputs, and returns.

- The decision is a file of its own in `core/view`: no store or no device id means nothing runs; the hourly record is read and written under a local lock, so two sessions that start together start one pass.
- The detached pass has a ceiling of `VIEW_WORKER_CEILING_MS` = 50 s and a page budget of 40 s, both under the 60 s after which another process may take the view's lock for abandoned. A timer cannot fire while the store is read, one synchronous step of the pass, so the read itself asks for the ceiling at each record and ends the pass there; each shard it read to its end stays verified, so the next pass gets further; a store with one shard too large to be verified in a single pass gets no page from a session start, and `o2b view render` renders it without a limit. The import of late writes of an older release runs before the lock is taken and has no limit of its own; the time it took counts against the ceiling.
- The pass holds no ledger row: no page uses one, and on that store 420 000 of them were kept and sorted.
- The pages are the same bytes, written by the same pass. Its failures go to the same audit file.
- `OPEN_SECOND_BRAIN_VIEW_WORKER=off` keeps the hook from starting a process, as the other detached workers have it; the common test preload sets it.

## Load points and generated files

| Part           | Owner and door                                | What may load more                                                                                                                         | Kept by                                                                         |
| -------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| D1 to D5 start | `core/project-history` `resume`, `repository` | only the new hook                                                                                                                          | dynamic imports after the switches; a pin for the hook with the lane off and on |
| D4 writing     | `core/brain` session files, `core/delivery`   | the session end, the tools                                                                                                                 | the probe is handed in by the entry                                             |
| D5 stamp       | `core/brain/notes`, decisions                 | none: a field of the origin                                                                                                                |                                                                                 |
| D5 tails       | `core/store/read/stream-read.ts`              | none                                                                                                                                       | an option of a function that is loaded today                                    |
| D6             | `src/core/config.ts`                          | none in an ordinary run: every hook named in D6 loads that file today but `post-write-reminder`, which loads it only with the variable set | no new import; there a dynamic one behind the variable, and the pin of the hook |
| D7             | `core/brain/notes` `settlement`               | only the new hook and the staging call                                                                                                     | the group is loaded only with the setting on                                    |
| D8, D9         | `core/audit/log-days.ts`, store readers       | none                                                                                                                                       | no new import                                                                   |
| D10            | `core/view`                                   | none for the pass; the start loads half of what it did                                                                                     | the pin of the hook                                                             |

New writes to disk, each with its census line: the interest file and its claim (D7), the detached start (D10). New reader of private pages: the hook's own reads take the session and the time of a private handoff or digest, never its text, so that the notes of that session are not shown in its place; everything shown comes from the shared partition, or from a vault without a store by the rule that fills it. The report of a settled write reads the page it was published as, or the retired copy, to tell whether its path may be said.

Rebuilt: the Codex mirrors, the feature catalogue, the plugin surface snapshot, the package list, the boundary records, the OpenClaw bundle where a bundled file changed, the vendored Hermes schemas if a tool text changed. The store golden changes only where its scenario writes a handoff, a digest or a note from a repository.

## Verification

Levels as in `docs/verification.md`: _example_ is a pair of inputs that differ in one fact, _law_ a generated-input property with a seeded fault, _protocol_ a model row with its control and witness.

| Part | Level    | Sentence                                                                                                                                                    | Pair or fault                                                                                                         | Check                                                                                   |
| ---- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| D9   | law      | A typed log read returns the same events, unreadable shards and receive floor whether lines were passed over or all were parsed.                            | Fault: a peek that ignores a repeated key, and one that does not raise the floor.                                     | `tests/core/store/unasked-log-lines.test.ts`                                            |
| D9   | example  | The start reads the log once and its text is that of a start that parses every line.                                                                        | A log with one dream event among many: one read, equal text. A reader of another type in the pass: a read of its own. | `tests/core/brain/log-days.test.ts`, `tests/hooks/active-inject-log-reads.test.ts`      |
| D8   | law      | For every set of day files, of one device or several, the search finds the digest a walk with a fresh listing finds.                                        | Fault: a bound at the newest day already seen, with an older day added by another device.                             | `tests/core/delivery/latest-digest-listing.test.ts`, "finds what a fresh listing finds" |
| D8   | example  | The log folder is listed once in a search, however many days it walks.                                                                                      | 3 day files: one listing. 60 day files: one listing.                                                                  | same file, "lists the folder once"                                                      |
| D10  | example  | A start with a pass due starts one detached pass and renders nothing itself; the pages are those of a pass run in place.                                    | Pass due: one start, pages byte for byte those of a pass in place. Pass done within the hour: none.                   | `tests/hooks/view-render-worker.test.ts`                                                |
| D4   | example  | A digest or handoff written in a repository records its repository, branch, commit and device, and one written outside records none.                        | Inside a repository: four values. The same in a plain folder: no `workspace`.                                         | `tests/core/brain/session-workspace.test.ts`                                            |
| D4   | example  | The start says before the next steps what differs between the recorded and the present checkout.                                                            | Recorded at `abc123` on `main` and resumed there: same commit. Resumed at `def456`: both ids named.                   | `tests/core/project-history/resume-drift.test.ts`                                       |
| D3   | example  | A start in a project shows its newest commit subjects and the newest handoff inside 1200 characters.                                                        | 30 commits and a handoff: five subjects and the request. A folder of no project: no output, exit 0.                   | `tests/hooks/session-resume.test.ts`                                                    |
| D3   | example  | Nothing of another project appears.                                                                                                                         | Two projects with commits and handoffs in one brain: only those of the first.                                         | same file                                                                               |
| D5   | example  | A session that left neither handoff nor digest is shown by its newest events, as recorded and without a model.                                              | Ten notes and no end, an hour later: the last five. The same with a handoff: the handoff and no snapshot.             | `tests/core/project-history/resume-snapshot.test.ts` and the hook test                  |
| D5   | law      | A tail read returns exactly the records of the last whole lines inside its bound, in order.                                                                 | Fault: the first, cut line is parsed.                                                                                 | `tests/core/store/stream-tail.test.ts`                                                  |
| D6   | example  | With the switch the prompts and the handshake hold no memory text and the tool list is identical.                                                           | `deferred`: no digest, no instructions, equal list. `on`: text and instructions as without the variable.              | `tests/hooks/prompt-memory-switch.test.ts`, `tests/mcp/prompt-memory-switch.test.ts`    |
| D7   | protocol | A report is given only after the entry settled.                                                                                                             | Control `skip-verdict`; witness `neverReported`.                                                                      | row `after-settled`                                                                     |
| D7   | protocol | One settlement is reported once by two starts, and again only after a start that stopped between report and deletion or that outlived the age of its claim. | Control `mark-after`; witness `neverTwoLooked`.                                                                       | row `once`                                                                              |
| D7   | protocol | A settlement nobody was told of is never lost.                                                                                                              | Control `drop-first`; witness `neverReportedAfterCrash`.                                                              | row `not-lost`                                                                          |
| D7   | protocol | Without the owner's setting nothing is recorded or reported.                                                                                                | Control `ask-nobody`; witness `neverSettledUnasked`.                                                                  | row `only-asked`                                                                        |

The four rows are tied to the code by `tests/verification/settlement-report/interleavings.test.ts`, which runs the real functions through every order of the steps of two starts, with a stop at every step, and shows for each sentence a seeded fault that breaks it.

A timing is no check of the suite. The figures of D8 to D10 are measured before and after on the same machine and reported with the change.

### Figures

A synthetic brain of 685 MB, the start hooks run at once as a host runs them, `main` and this change in turn, on a machine with a load of 14 to 24. The median of each round in its order; processor time is the user time of all hooks.

| start                                     | `main`, wall                        | this change, wall                   | `main`, processor                   | this change, processor              |
| ----------------------------------------- | ----------------------------------- | ----------------------------------- | ----------------------------------- | ----------------------------------- |
| warm, 7 rounds                            | 2.5, 4.1, 2.7, 2.6, 2.5, 2.6, 2.7 s | 2.7, 2.3, 1.7, 1.7, 1.5, 1.6, 1.9 s | 4.4, 5.2, 4.6, 4.6, 4.3, 4.5, 4.7 s | 5.3, 3.8, 3.5, 3.3, 3.3, 3.3, 3.7 s |
| nothing remembered of the store, 3 rounds | 6.9, 8.7, 6.5 s                     | 4.8, 4.7, 4.3 s                     | 11.4, 9.8, 8.6 s                    | 8.1, 7.3, 7.0 s                     |
| hourly view pass due, 3 rounds            | 11.2, 10.8, 12.6 s                  | 3.6, 1.9, 1.9 s                     | 19.6, 16.8, 18.0 s                  | 5.8, 3.6, 3.6 s                     |

One warm round of seven, the first, shows no gain; it did not come back and is not explained. The new hook takes 0.3 to 0.4 s in a warm start, beside the others. The text of the memory hook is byte for byte what `main` prints (8681 characters); the new block is a text of its own with a cap of 1200 characters. The hourly pass now ends and writes its pages, where on `main` it reached its limit and wrote none.
