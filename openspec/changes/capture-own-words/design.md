# Design

## Context

Open Second Brain captures a session through hooks and through the import of transcripts. Three faults were reproduced on the code before this change.

1. Text the host or Open Second Brain wrote into a user turn is mined as the person's words. In a test import of eight user turns, one of them typed, all eight gave a stored fact. The live prompt hook has the same fault: a background task's notification with a link was stored.
2. An event whose write is refused is lost, and an event whose worker is killed is left as a file in the temporary folder that nothing reads again.
3. Three hooks run at the end of a session and load 464, 276 and 268 files of Open Second Brain. Codex stops each after 3 seconds.

## What a user sees

| Situation | Before | After |
|---|---|---|
| A background task reports a link | the link becomes a fact "the user said" | nothing is stored |
| An imported transcript holds a skill's text, a reminder, a command's output | links, addresses and amounts in it become facts | only typed text counts |
| The store cannot be written for an hour | the events of that hour are gone | they are captured by the next hook run after the store is writable |
| An event that can never be captured | silent loss | set aside, named by doctor and at the next session start |
| A prompt is sent | the capture hook works about 0.25 s | the hook writes one file and returns |
| Codex closes a session | the capture may be cut at 3 s | the hook hands over, the work continues without the host |

No command, tool, setting or skill is added.

## Part 1: the person's words

**Decision 1.1: one pure function.** `personWords(text)` in `core/text`, exported by its door, returns the text without host blocks, or `null` when nothing the person wrote is left. The text module is a leaf that every caller may import.

1. A block counts only when its opening tag starts a line or stands right behind another block. In the transcripts read for this design 279 of 281 reminders and all but one or two of each other kind began a line; the others were quotations. So a person who mentions a tag inside a sentence loses nothing.
2. Removed with their content: `system-reminder`, `untrusted_source` of every origin, `task-notification`, `command-name`, `command-message`, `local-command-caveat`, `local-command-stdout`, `local-command-stderr`, `bash-input`, `bash-stdout`, `bash-stderr`. Of `command-args` only the tags are removed: the person typed the arguments.
3. `pasted_content` stays. The person chose to paste it.
4. A block without its closing tag is removed to the end of the text. Removing only the opening tag would leave the host's text as the person's words.
5. `personWords` returns a text without any such tag unchanged, the same string. The function is idempotent, and its time is linear in the length of the text.
6. An opening of a host envelope that Codex writes (`environment_context`, `user_instructions`) keeps its present mark in the Codex adapter.

**Decision 1.2: the turn's marks are read.** The Claude adapter also marks a turn `inserted` when `origin.kind` is present and is not `human`. It marks a turn `typed` when `origin.kind` is `human`. An older transcript without `origin` gets neither mark and is treated as today.

**Decision 1.3: one question for the miners.** `minedWords(turn)` in `core/brain/sessions` answers `null` for a user turn that is `inserted` or belongs to a delegated agent. Otherwise it answers `minedPrompt(turn.text)`: the person's words with their credentials hidden, private regions left in place. A live prompt has no turn, so the capture asks `minedPrompt` itself. The hiding is `hideCredentials` of the common redactor, which the entry of the outbox uses as well. So a marker or a fact has one content hash on every route, live, imported or repeated. A fact whose text the redactor hides is no longer stored; that is intended. Import (facts, markers, mentions), the live prompt, the interrupted end and the handoff note ask it. Assistant turns are read as today, for markers and mentions.

**Decision 1.4: order.** The capture boundary judges the turn as received, so a pattern that suppresses a message still sees all of it. Then the secrets are hidden, block by block, then the host blocks go, then the miners read. Hidden first, a text that waited in the outbox gives the same words as the text itself.

**Decision 1.5: the hooks' own copy ends.** `claudeUserPrompt` in `hooks/lib/transcript.ts` uses the same function. It stands in the file of `core/text` that already names the tags, so no route of a hook loads a file more.

What stays: the recall lane keeps whole turns, because it is a record of the conversation and not a claim of the person. Records written before are not touched. A transcript already imported is not read again.

## Part 2: the capture outbox

**Decision 2.1: one path for every event.** The `session-capture` hook reads its input, writes one entry into a folder of this device and starts a worker. The worker captures. The inline capture stays for three cases only: `OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER=0`, an entry that cannot be written, and a worker that cannot be started (Decision 2.9). The spool in the temporary folder, the worker lock there and the separate queue for the context cache go: the worker refreshes the cache itself.

**Decision 2.2: the existing queue is generalised.** `src/core/delivery/anticipatory-queue.ts` already writes to a temporary name and renames, counts attempts in the file name, removes after success and judges its lock by the holder's process. It takes capture events instead of cache requests. The file keeps its name in this change, because the boundary lists follow names and a rename is a change of its own.

**Decision 2.3: the entry holds only what is read.** `<storesStateDir>/capture-outbox/<time>-<kind>-<session>-<id>.json`, folder 0700, file 0600, never synchronised. An attempt adds `-a<number>` to the name. `kind` is `end` for a session end and `event` otherwise, `session` is the first half of the stamp the log gives the session, so a reader can join the two; it learns both from the directory listing. Fields: `version`, `id`, `at`, `kind`, `payload`, `cwd` and `settings`, for an end the size of its transcript, for a prompt whose secrets were hidden the answer of the boundary, and what the folder came to when the event happened: the `vault` of the nearest pointer this machine linked, and the `project`.

1. `payload` is a projection: the fields the capture and the two other parts of a session end read, under their normal names. The input and the answer of a tool call are kept only for a replayed `brain_feedback` call; the content a session writes into its files is never in the outbox. One list names the fields, and a property holds that the projection of a payload is captured exactly as the payload itself.
2. Secrets are hidden before the file is written: the one-time codes and login links of received text, and every credential the common redactor knows. The redaction reads the text fields only, never a path or an identity. The text of a private region is scanned like the rest and the region keeps its tags, because the capture has to see them; the file is readable by its owner alone.
3. The capture boundary has to judge the text as received. When the redaction changed the prompt, the hook asks the boundary itself before it writes, and the entry carries the answer (`suppressed`); a message it excludes is not in the entry. When the settings cannot be read, the message counts as suppressed, as it does today. This happens only for a prompt with a secret in it, so an ordinary prompt loads nothing for it: the worker asks the boundary about that one, and it waits in the entry until then.
4. `settings` are the named variables the capture and the end parts read, in four groups: place (home, the folders of this user on each system, configuration, vault, store root, dual write, index file), identity (agent, device, session, role, work, lane, dream run), policy (write approval, durability list, captured roles, handoff, gap loop and its threshold) and running (ceilings, lock wait, dedup cache, context window, `PATH`). The list is fixed; a name that is not set is recorded as not set. The remaining names of search and embedding are left out: they tune reading, and one of them is a key. A child gets the environment of the worker with the listed names replaced or removed. The environment is never copied and never matched by a prefix, because it can hold keys. A test runs all three parts with a recording environment and fails when they read a name that is neither on the list nor on a second list of names left out with a reason.

5. `project` holds the linked folder or the main folder of the repository, how it was found, and its name. A repository whose `config` names a remote has no name there: the remote gives it, and only the worker loads the code that reads it. When the folder of a session is gone, its records and the end of its pulse lines take the project from here. A repository with a remote that was removed as a whole then has no project.

A dream session leaves no entry: the hook asks for its mark and its first line before it writes.

**Decision 2.4: the worker.** It holds the folder's lock and takes the entries oldest first.

1. Take the lock of the entry's session, named by the hash of the session in the file name. An entry that is not readable, or has no object as payload, is parked; one of a later version is left alone.
2. Rename the entry to the next attempt. The process that captures holds the lock of the session: when a worker is stopped while its child still captures, the next worker leaves every entry of that session alone. A lock of the entry alone would let an end and its second firing be captured at the same time, each without the other's line.
3. Recorded `settings` and `cwd` equal to its own: capture in this process. Otherwise: one child process with those settings, in that folder, captures this entry. The folder counts because a project's pointer file names the vault of the sessions below it. Where a pointer named it, the recorded vault counts too and is set as `VAULT_DIR`: the folder is not asked again, and before its first write the capture checks that it writes into that vault. So an entry of another vault, another agent or an ordinary session is never judged by the environment of the worker that happened to run.
4. At every attempt, in the process that captures and under the lock, look for the entry's `id` in the lifecycle log, from its newest line back to the time of the event, in every partition and month file in between. Found: the capture is complete; the transcript path is recorded again, and it goes on with 6.
5. Capture, with the entry's time as the time of the event. Signals and facts are recognised by their content hash, taken over the text as it is stored, those that wait for approval included. The lifecycle log line carries `event_id` and is written after every fact and signal. After a refused part neither that line nor the rows beside it are written, so an hour of refusals leaves no trail of repeated rows. After the first refusal that passes no further part is begun either: each would wait for the same lock, and the whole event is captured again.
6. For a session end, run its two other parts (Decision 2.7).
7. Remove the entry. Only then does the task board look at the work of the session (change board-observed-work), in the time the worker has left: no event and no part of an end waits for git. A child answers its worker before that look, and it is told when it has to end, so it stops by itself before the worker ends it.

**Decision 2.5: recorded once.** An entry's `id` is random. An end is a second firing when all of this holds: the nearest other lifecycle line of its session, before or after it, is itself an end at most ten minutes away; no event of the session that is not an end lies between the two, neither as a line nor as an entry of the outbox, waiting or parked; and the transcript had the same size at both. A second firing writes no second line, and its two end parts run all the same. The look goes both ways because the later firing may be captured first. The entry and the line of an end carry the size of the transcript in bytes. It settles the case in which a session was resumed and ended again within ten minutes while the capture of the resume was lost altogether: the transcript has grown, so the second end is written. When a host writes to the transcript between two firings, the end has two lines; a doubled line is preferred to a lost event. Without a transcript there is nothing in an end but its line, and two ends without one are told by the other two conditions. A crash between the log line and the removal is met by step 4; a crash before the log line is met by the content hashes. Rows that only explain (lineage, audit, skipped lines, the dedup report) may be written again by a repeated attempt, or be missing after a crash behind the line; nothing reads them as memory.

**Decision 2.6: refused, broken, crashed.**

1. A refused write leaves the entry in place, and its attempt is taken back. Refused means one of a closed list of temporary causes, on a machine whose brain is the store and on one with a vault alike: the lock is held, the place is read-only, full, unreachable or not permitted, the settings cannot be read, the machine is short of memory or file handles. The capture boundary says that it is closed; the worker never takes this for a session the person excluded. After a refusal the worker goes on only with entries of other settings, so one unreachable vault does not hold the rest; where only a part of an end was refused, its place took the event and holds nothing back. The next hook run starts a worker.
2. The lifecycle line says "all of this event is stored", so it is written only when no signal or fact of the event was refused by the store. Without this a refused fact beside a written line would be taken for complete.
3. A record the store rejects for what it holds, its name included, is no refusal of the store: it is counted as today and does not hold the entry.
4. A capture that throws anything else, that ran into its time limit or that ended its worker counts, and so does a lasting refusal (no store, a store inside the vault, another store's identity). An error that says the line itself stands is no failure. After three attempts the entry is parked: moved to `parked/` beside a note with the error's class and time, never the text.
5. Every part of the capture reports a refusal to the worker, where today some only count it or say nothing: the log line, facts, signals, the handoff note, the end of the focus and the transcript path. Of the transcript path only a held lock counts, since its index is a cache. The worker has ten minutes for one run, as it has today.
6. Limits: 256 entries, 1 MiB each, 14 days for waiting and parked entries. A full outbox makes the hook capture inline, as today. What expires is counted in the store's count of skipped writes.
7. Doctor names the number of parked entries and the age of the oldest. It names waiting entries the same way, but only once the oldest has waited for more than ten minutes, the longest a worker runs: a few that wait are the usual state of a machine in use, and a finding at every run would say nothing. A session start says the number of parked entries in one runtime notice while there are any. Neither tells a caller below local reach.

**Decision 2.7: the end of a session.** `hooks.json` keeps one command at `SessionEnd`: `session-capture`. After the capture of an end the worker runs `pulse-session-end` and `gap-promote` as child processes, each with the payload on standard input and the recorded settings and folder. Both keep their load figures; started by the worker they end with an error code when the store refused them, so the entry waits for the rest of its end. Neither stops the other. Both may run a second time after a crash: a second end record of one session changes nothing, and a promoted gap is found by its key. A session counts as resumed when the outbox holds a later entry of it that is not an end, waiting or parked, or when the log holds a later line of it that is not an end; a later end alone is a second firing and proves no resume. The pulse lines are kept under the name a launcher gave the session, when it gave one, so for them a later event of another session under that name counts as well. The outbox is asked once more right before the end of the pulse lines, because a session can be resumed while its end is being captured. A start that arrives while that part already runs is not seen; the running session writes its lines again with its next change. Then `pulse-session-end` is left out and the capture leaves the session's focus alone, because both belong to the session that runs again, which will have its own end. A hook that captures the end itself runs both parts after its capture.

**Decision 2.8: a start right after an end.** `/clear` ends one session and starts the next at once, and the start hook may read the handoff note of the first. With `session_handoff` on, the `session-resume` hook looks into the outbox and waits at most 500 ms while an `end` entry of the last minute is there. An older one is kept back by something half a second does not mend, such as a read-only store, and would cost every start that time. With the setting off, the default, it does not wait. The line "Last session" of the project block needs the end as well: where that block is built, the hook lists the outbox once and takes a waiting `end` entry of the session for its end, unless a later event of the session waits behind it: that session runs again.

**Decision 2.9: a worker that cannot start.** The hook gives the start two seconds, less than the shortest limit of a host. When it fails, the hook takes the entry itself, under the same lock, and captures it inline as today. When the host stops the hook before that, the entry waits for the next hook run.

**Privacy.** A session the capture boundary ignores leaves no entry after its first look. The worker applies the same boundary, reach, lane and trust rules as the inline capture, since it is the same function. The uninstaller's list of places names the folder.

### Cost

Measured on Linux, small store, warm files, median of 7 runs before the change. The hook that was built was measured on a busier machine, beside the old one.

| Hook at session end | Files before | Time before | After |
|---|---|---|---|
| `session-capture` | 464 | 234 ms | 80 files, 41 ms where the old hook took 163 ms |
| `pulse-session-end` | 276 | 80 ms | not started by the host |
| `gap-promote` | 268 | 63 ms | not started by the host |

The pins hold the finished hook at 80 files on each of its routes, and its worker at no more than the figures of before. The total work does not shrink: it moves to a process nobody waits for. An ordinary prompt starts such a process before this change too, for the context cache.

On Linux the started worker survived the kill of the hook's whole process group. For Windows and macOS this is not known, and neither is the time a cold Bun takes on Windows. The Windows test run reports the time of the new hook. If the start of Bun alone passes 3 seconds, no hook written in TypeScript can meet the limit; the lost event is then the `end` line only, because the prompts were captured one by one.

## Modules and doors

| Place | Change | Imports, loads, census |
|---|---|---|
| `core/text` | `personWords`, a name of the door | leaf, nothing added |
| `core/paths` | `SessionTurn.typed` | a type |
| `core/redactor.ts` | `hideCredentials`, for the miners and the outbox | imports nothing |
| `core/brain/sessions` | adapter marks, `minedPrompt` and `minedWords` in `dream-transcript.ts`, import | `core/text` through its door |
| `core/brain/session-lifecycle.ts` | asks `minedPrompt` and `minedWords`; `event_id`; tells a refused write | no file more than before on any route |
| `core/brain/lifecycle` | `lifecycle-line.ts`, the look for the line of an event; `capture-event.ts`, the capture that is repeated | loaded for an event of the outbox only |
| `core/store/write-refusal.ts` | the closed list of temporary causes | read by the capture and the outbox |
| `core/rules` | the capture boundary says when it is closed | nothing added |
| `core/audit/dedup-index-cache.ts` | the content hashes of signals that wait for approval | one more folder read |
| `core/project-history/resume` | takes the ends that still wait from its caller | nothing added |
| `core/delivery/anticipatory-queue.ts` | becomes the outbox | write sites in the census of writes |
| `core/delivery/capture-entry.ts` | the form of an entry, its fields and settings | the redactor and `core/paths` |
| `core/maintenance/o2b-command.ts` | the start of a detached process with a time limit | nothing added |
| `core/store/constants.ts` | the folder's name, for the hook, doctor and the notice | a name only |
| `core/brain/doctor`, `core/brain/runtime-notices.ts`, `core/install/ownership.ts` | name the outbox; doctor reads it through a member of its host, which `core/serving` supplies | read names and ages, no text |
| `hooks/session-capture.ts`, `hooks.json` and its Codex and Grok forms | the short hook, one command at the end | everything but the short route is loaded on demand |
| `hooks/lib/capture-worker.ts` and the files beside it | the worker, the parts of an end, the wait of a start, the files older versions left | loaded by the worker, or where the hook captures itself |

`core/brain/link-graph` does not change: the miner receives text that is already cleaned. No reader of private pages is added. Built again: the OpenClaw bundle, the Codex mirror, the catalog index, the package list.

## Windows and macOS

1. A rename onto an open file and the removal of an open file fail on Windows. An entry is read and closed before it is renamed; a failed rename leaves the entry for the next run.
2. File modes mean nothing on Windows; the folder lies in the user's own profile there.
3. Names in the outbox hold digits, small letters, `-` and their extension only, so a file system that ignores case tells them apart.
4. Process groups differ: the kill test runs on Linux and macOS, and Windows reports only the hook's time.

## Failure cases

| Case | Result |
|---|---|
| Hook killed before the rename | a temporary file, swept after ten minutes; the event is lost, as when the host never starts the hook |
| Worker killed during a capture | the next run repeats it; nothing is stored twice |
| Two workers | one holds the lock, the other leaves |
| Worker stopped while a child of it captures | the child holds the lock of the session, the next worker skips its entries |
| Host that ends a session without ever having sent an event of it | the end is captured as any other |
| Worker of an older version beside a new one | two events may be captured at the same time; the store's own lock keeps every write whole |
| Entry for a vault that is gone | captured into the store as a hook without a vault does; when the store is gone too it is parked after three attempts |
| Entry whose vault a pointer named, and that vault is gone | parked after three attempts with the reason `RecordedVaultGone`, never captured into another one; a machine whose brain is the store serves it from there |
| Folder of the session gone before the capture | vault and project come from the entry |
| Machine on which neither a vault nor a store is set up | the entry is removed, nothing can hold it |
| Files left by an older version in the temporary folder | the worker removes this user's own files of the exact name pattern after one day |
| Requests left by an older version in the queue of the context cache | removed; the cache is rebuilt by the next prompt |
| Clock moved back | entries keep their order by name; an entry from the future is not expired |

## Verification

| Statement | Level | Pair | Fault the check must catch | Check |
|---|---|---|---|---|
| Text inside a host block of an imported or live user turn, a recall fence included, never becomes a fact, a marker, a signal or a line of the handoff note | law | "use tabs" followed by a recall fence with "prefers spaces": one signal, use tabs; without the fence the same one signal | only the opening tag is removed | property in `tests/core/text/person-words.test.ts` and in `tests/core/brain/sessions/mined-words.test.ts` |
| A user turn that is wholly a host's prompt or a disguised tool result is left out of mining and of the handoff note | law | a task notification with a link gives nothing; the same link typed gives a fact | the miner ignores the mark `inserted` | property in `tests/core/brain/sessions/mined-words.test.ts` |
| The person's words outside a host block are mined as in a turn without one, a turn without a block is mined as before apart from hidden credentials, and cleaning twice equals cleaning once | law | "fix the port" with and without a reminder behind it | a block is recognised inside a sentence | property in `tests/core/text/person-words.test.ts` |
| An event leaves the outbox only after its capture succeeded, and a crash between any two writes stores it neither twice nor not at all | protocol | a write refused once: captured at the next run; a kill after the lifecycle line: one line | the entry is removed before the capture; the log is not asked | `verification/capture-outbox`, invariants `noEventLost` and `oneLinePerEvent`, each with control and witness; kill at every step in `tests/core/brain/anticipatory-queue.test.ts`, over the real capture in `tests/hooks/session-capture-kill.test.ts` |
| A malformed event is parked with a note and newer events are still captured, and a refused write parks nothing | protocol | a malformed event before a valid one: the first parked, the second captured | a refused write counts as an attempt | `verification/capture-outbox`, invariant `refusalParksNothing` |
| The hook writes the event and returns without waiting for the capture | example | the store's lock held for 5 seconds: the hook returns, the event is captured after the release | the hook captures inline | `tests/hooks/session-capture-outbox.test.ts` |
| A session end is recorded, together with the end of its pulse lines and the promotion of gaps, when the host kills the hook and its process group after the hand-over | law | a capture of 8 seconds: the hook is back inside the limit and the line is in the store afterwards | the child ends with the hook | `tests/hooks/session-end-worker.test.ts`; `verification/capture-outbox`, invariants `endPartsRun` and `runningSessionKept` |
| A session end is recorded once, also when the hook fires twice or the next session starts before the worker ends | protocol | two firings: one line; resumed and ended again: two lines | the id of an end is random | `verification/capture-outbox`, invariant `oneLinePerEvent`; `tests/hooks/session-end-worker.test.ts` |
| An event that was set aside is named by doctor and at the next session start, without its text | example | one parked entry: one notice; none: byte-equal output | the parked folder is not read | `tests/core/brain/doctor-outbox.test.ts` |
| No file of the outbox holds a credential, a one-time code, a variable that is not on the list or the content of a written file | law | a prompt with a generated key: the key is in no file; the same prompt without it: unchanged | the payload is written as received | property in `tests/core/delivery/capture-entry.test.ts` |

A new model folder `verification/capture-outbox/` holds the protocol. Its states: the entries with their attempts, the store writable or not, the stored content and lines, the parked entries, the workers. Its actions: write, second firing, a start that is lost, claim, hand over to a child, look, fact, line, the two end parts, settle, crash of the worker and of the child, park, a store that opens and closes. It has one worker at a time and one child: a second worker finds the lock and leaves, or comes after a crash and meets the child that outlived the first.

## Left out

1. Cleaning facts stored from host text in the past. Their source line does not prove who wrote them.
2. A promise about the cold start on Windows. It needs a measurement on Windows.

## Rejected alternatives

1. Pattern lists in each adapter: four copies that drift apart.
2. Dropping every turn that holds a host block: loses the typed words beside it.
3. Removing only recall fences: other fences of Open Second Brain are host text too.
4. Keeping the spool and deleting it later: the temporary folder is shared and swept by others.
5. Only failed events in the outbox: a killed process never gets to write its failure.
6. Writing the event as received and hiding secrets after a first failed attempt: a killed worker leaves the secret on the disk.
7. A resident service: it loads the machine for a task of milliseconds.
8. A receipt file for each event: the lifecycle line already is the receipt.
9. Saving the payload in the shell launchers: three languages of code, two of them untestable on Linux.
10. A longer time limit for Codex: the host cuts it.
