# Design

## Context

`src/core/pulse/` merges records of agents and the owner into one board, and writes the snapshot, the index and the input of the change command from it. The catalogue gives it layer `domain` and tier 2.

M is a measurement, P a projection from the import graph. Loads were traced in a fresh process per route on the branch of the search module. Task 0.2 repeats every figure on the merged base.

| Fact | Figure |
| --- | --- |
| Files, lines | 55, 21050; the largest are `fold.ts` 2621, `snapshot.ts` 1777, `handler.ts` 1344, `trigger.ts` 1279 (M) |
| Inner files of declared modules it imports | 14: three settings files and `untrusted-source.ts` of policy, `owner-protection.ts` of secrets, `scoped-rule-key.ts` of rules, 8 of the decision model (M) |
| Host files it imports | 6: `src/core/config.ts`, `src/core/project-history/git/repo-root.ts` and, under `src/core/runtime/`, `host-facts.ts`, `process-alive.ts`, `process-identity.ts`, `run-program.ts` (M) |
| `exception` lines | 37: store files, board, topics, dream, egress, atomic writes, identities, strings; those of `config.ts` and `repo-root.ts` say that the import is removed (M) |
| Later modules, shims | 0, 0 (M) |
| Declared modules it depends on (`allow` lines) | 8: policy, secrets, decision-model, integrity, paths, rules, store-engine, text (M) |
| Carried baseline entries | 20: C2 for `handler.ts` and `trigger.ts`, C3 for `trigger-run.ts`, 17 of D1 (M) |
| Names and edges from outside | 139 names; 521 edges, from 138 test files and the shipped files of Decision 7 (M) |
| `require`, dynamic import, module state | none (M) |
| `catch` lines | 73 (M) |
| Cycles | the unit lies in the one large cycle of planned modules (M) |

```sh
bun run boundaries:measure -- --module core/pulse > "$T/pulse.txt"
grep -E '^(inner|host|later|shim|carried|exception|allow)' "$T/pulse.txt"   # out of the unit
grep '^incoming' "$T/pulse.txt" | grep -v ' tests/'                         # into the unit
grep '^door' "$T/pulse.txt"                                                 # names used outside
grep -rnE 'require\(|import\(|process\.|homedir\(|userInfo\(|uptime\(|/proc' src/core/pulse
grep -rnw catch src/core/pulse
git grep -n 'core/pulse/' -- 'src/**/module.json'                           # exceptions of others
bun run boundaries:cycles
```

**What no longer holds in the agreed version of this change.**

| Agreed earlier | Now | Why |
| --- | --- | --- |
| Six earlier changes are preconditions | only `search-door` and one correction | the page seams, the relocations and the kernel doors are merged |
| The page seams are created here | done: `wake-signal.ts`, the reader `webAddress`, `pulsePageHost()`; no edge into the page service is left (M) | merged earlier |
| A new launch and refresh host | extend `PulseViewOperations` | that record exists, and `src/core/maintenance/pulse-operations.ts` composes it |
| A static door of about 105 values, imported statically by the tool | `openPulse` with groups | a static door loads the whole unit at every hook that needs one name; the accepted pattern is the light door |
| `foldPulse` is a value of the door | a member of the group `fold` | same reason |
| A new host file `pulse-server-facts.ts` | the readers go to `process-identity.ts` | a new file would put the render hook above its pin, which has no slack |
| The child check runs before the store is opened, for reads too | the present order stays: view check, store, child, not on a store; a read is not refused | anything else changes answers |
| Settings go through the policy door as it was | a new policy group | the group `settings` takes no given store and has no `storeCommit` |

The agreed intent stays: a domain module of tier 2 in place, host values from the caller, the program runner in a host file, seven promises, the merge protocol untouched. The rejected alternatives stay rejected: the watch state inside the board, the whole of `trigger-run.ts` as host code, and the web address as a value read before the call.

**Preconditions.** `search-door`, which brings `MissingOperationError` and `requireOperationFacts`, and the correction of Decision 2.

## Decision 1. One pull request, after one correction

| Work | Acceptance | A violation that must fail |
| --- | --- | --- |
| Missing safety tests | every row of Decision 2 has a passing test | the guard of the row removed |
| Names, ports, refusals | no `inner` and no `host` line of `core/pulse` | one member left out at one entry |
| Door and declaration | the gate accepts the module; the door closure is two files | a value exported by the door |
| Importers and loads | the limits of Decision 6 | the door imported statically in `hooks/pulse-gate.ts` |
| Protocol evidence | fifteen rows with controls, witnesses, traces and faults | each seeded fault |

A second pull request would only merge a module with half of its ports. The correction is separate because it changes where records go, while this change must be able to state that no result changes.

**The neighbours.** The dream, the topics and the task board are declared on the same base, and between two declared modules no inner edge may be recorded. So the functions the board took from their inner files arrive as values (Decision 4), and what remains of these modules is types from their doors. Egress is not declared: its import is an `exception` line. No file of store migration is imported.

The delta for policy adds to a capability that `policy-door` creates. That change is merged and not archived yet, as are the other light doors. This change is archived after it; if the capability is still missing at the archive, it is carried there first.

| Step of `docs/module-graduation.md` | Decided in |
| --- | --- |
| 1 measure | Context, task 0.2 |
| 2 level | Decision 8 |
| 3 dependencies | Decisions 3, 4 and 8 |
| 4 context, host inputs, state | Decisions 4 and 5 |
| 5 door and own imports | Decisions 3 and 7 |
| 6 declaration | Decision 8 |
| 7 handlers and importers | Decision 7 |
| 8 contract page and tests | Decisions 8 and 9 |
| 9 tier 2 evidence | Decision 9 |
| 10 records and loads | Decisions 6 and 8 |

## Decision 2. Data safety

**Held today.** Paths are under `tests/core/pulse/` unless they begin with `tests/`.

| Property | Held by |
| --- | --- |
| Any order and grouping of records gives one board | `convergence.test.ts`, `collision.test.ts`, `verification/pulse` |
| A number is not reused; a displaced item stays addressable | `numbers.test.ts`, `numbers-two-process.test.ts`, `collision.test.ts`, `rename.test.ts` |
| Every record goes to the shared partition | `handler-write.test.ts` |
| A text with a private region is refused and nothing is written | `handler-write.test.ts`, `project-names-write.test.ts`, `tests/cli/brain-pulse.test.ts` |
| An unreadable shard refuses the write or marks the board incomplete | `handler-write.test.ts`, `project-names-write.test.ts`, `project-order.test.ts`, `seen.test.ts`, `watch-loop.test.ts` |
| A write stays in the store that was read (all writers but the renumber) | `board-write-store.test.ts`, `owner-settings-store.test.ts`, `project-order.test.ts`, `project-names-write.test.ts`, `seen.test.ts` |
| A child session writes nothing | `handler-write.test.ts`, `rename.test.ts`, `tests/mcp/brain-pulse.test.ts`, `tests/hooks/pulse-session-end.test.ts` |
| What only the owner may do is refused to others, and a relayed name or letters need the owner's quoted words | `project-order.test.ts`, `move.test.ts`, `rename.test.ts`, `seen.test.ts`, `tests/hooks/pulse-gate.test.ts` |
| A partial append is reported; retention keeps what is open | `partial-write.test.ts`, `append-order.test.ts`, `retention.test.ts` |
| The snapshot is whole or absent | `snapshot.test.ts` |
| The change command comes from the configuration file only | `trigger.test.ts`, `trigger-dispatch.test.ts`, `queue-lifecycle.test.ts` |
| A row of an outdated server names neither the user nor another user's process | `outdated-server-list.test.ts`, `outdated-marks.test.ts` |
| The web page needs its key and shows no device, session or machine path | `web-app.test.ts`, `web-port.test.ts`, `web-board.test.ts`, `web-order-route.test.ts`, `web-seen-route.test.ts` |
| The check of an ask redacts secrets before a model sees it | `tests/hooks/pulse-ask-wait.test.ts`, `pulse-ask-prose.test.ts`, `pulse-ask-check.test.ts`, `tests/core/decision-model/host-inputs.test.ts` |
| The vault page keeps private text out | `tests/core/view/board-privacy.test.ts`, `decisions-page.test.ts` |
| A hook never blocks its host | `tests/hooks/pulse-session-end.test.ts`, `tests/hooks/pulse-reply.test.ts` |

**Repaired by the correction `pulse-renumber-store`.** Each was reproduced on temporary stores.

- F1. `pulseRenumberDisplaced` passes its append the configuration path and not the store it read. When the watch service holds store A and the machine configuration then names store B, every check appends one `pulse-renumber` naming an item of A into B, reports it as done, and leaves the item of A displaced. Four checks gave four foreign records and none in A. The append takes the store that was read, as every other writer of the board does.
- F2. On a frozen store with a displaced item every check of the watch service throws in the renumber after the snapshot is written, so the hand-over to the web page is skipped and the page stops changing. No record is lost. The check treats the refusal of a frozen store as no renumber and goes on; any other error still ends the check.
- F3. A board write inside an operation whose privacy verdict is private answers `ok` with a token, while its records land in the private partition and appear on no board. No shipped path reaches it today. The writers of the board refuse there, as the writer of names already does.

**Repaired here.** Both were there before this change and were reproduced on temporary stores.

- F4. A running watch service follows its machine configuration. When it came to name another store or vault, the service took that brain's token, hosts, view folder and change command and published the board it held under them. It now holds the store and the vault of its start and proves, after it read a value, that the configuration still names both. Otherwise the listener is closed, not kept on its own old credentials: a page without a token is open to every local reader, the readers of the other brain included, and one rule for both cases is easier to rely on than two. The view operations the service uses are bound the same way, so the page and the change queue wait. The state is `listener-failed` with the reason, a state every reader of the file knows already.
- F5. With the view folder inside the vault, a board write rewrote the page while a migration held the gate, and a render pass wrote every page. The page now waits on the existing note of a page left for later, and the render pass is refused by the gate.

**Without a test today; written first here.**

| Row | Property | Today (M: probed) |
| --- | --- | --- |
| G1 | A frozen store gets no record from any writer | raise, session end, name, order and move refuse; adopt and seen were not reached by the probe |
| G2 | While the migration gate is held, a board write goes to the store and changes no vault file | holds for raise, move and session end; adopt and seen were not reached |
| G3 | A pulse record of the private partition reaches no answer, snapshot, index, page, block or change document | holds for answer and snapshot; the rest was not probed |
| G4 | Each missing member is refused by name before the first effect, and a hook that meets the refusal names it and still gives its other output | fails: without `refreshPage` or `renderPage` a write answers `ok` and no page is written; the outermost catch of `hooks/active-inject.ts` and `hooks/stop-log-guardrail.ts` is silent |
| G5 | Two vaults in one process do not affect each other | not probed |
| G6 | A changed environment, home folder or account of the process changes nothing | fails by construction: the unit reads them |
| G7 | An account that cannot be read withholds by the home folder's name | holds by reading the code |

G4 and G6 describe the result and turn green with Decisions 4 and 5. A row that turns out red for another reason is a fault: it is added to the correction, not repaired silently here.

## Decision 3. Names that need no port

The same binding is taken from the kernel door that owns it. A test compares the identity of each.

| Name | Files | From |
| --- | --- | --- |
| `fenceUntrustedContent`, `neutralizeUntrustedText` | `reply.ts`, `session-block.ts` | `core/text` |
| `scopedRuleKey` | `checkpoint-plan.ts`, `identity.ts`, `records.ts` | `core/text` |
| type `OwnerProtection` | every file that names it | `core/paths` |

`fold.ts` imports only the store engine door and store files, so it needs no edit.

## Decision 4. Ports

Each function declares a `Pick` of the port, holding only what its run uses. All ports are types in the module and are filled by the caller.

| Port | Members | Filled from |
| --- | --- | --- |
| `PulseViewOperations` (exists) | as today: `renderPage`, `refreshPage`, `pageFile`, `pageLocation`, `launch`, `servedAddress`, `outdatedServers`, `boardPage`, and new `viewWriterOf`, the device that writes the view by a set of topic records, and `host`: the facts below; the options of `launch` gain `configPath` | `src/core/maintenance/pulse-operations.ts` |
| `PulseHostFacts` | `env`, `homeDir`, `tempRoots`, `agentName`, `deviceId`, `config`, `pulseCommand`, `pulseCommandTimeoutMs`, `pulseCommandWindowMs`, `pulseCommandDefaultsMs`, `repositoryRoot`, `repositoryRootNameBefore`, `claudeSessionRoots`, `alive` | the same composer, as `PULSE_HOST_FACTS` |
| `PulseSettingsOperations` | `setBrainSetting`, `unsetBrainSetting`, `writeStoreSettingEntries`, `storeSettingEntriesPrivate`, `BrainSettingError` | the new policy group `boardSettings` |
| `PulseModelOperations` | the values `ask-verdict.ts` imports from the decision model today | the groups `config`, `run`, `questions`, `thresholds` of the decision model |
| `PulseQuoteOperations` | `readSessionTurns`, `locateQuote`, `checkTurnsQuote` | the group `quotes` of the task board, by `pulseQuoteOperations()` of the same composer |
| `PulseDispatcherHost` | `pid`, `alive`, `startIdentity`, `liveness`, `onStop`, `runCommand`, `stopCommandTree` | `pulseDispatcherHost()` in the new host file `src/core/runtime/pulse-command.ts` |

- **Values are read when they are read today.** `agentName`, `deviceId`, `config` and the command readers are functions with the configuration path as argument, not values read ahead: a watch service sees a changed configuration at its next check. `env` is a function too: it gives `process.env` as the process sees it at that moment, which in the shared process is the environment of the connection being served, the same record `callerEnv()` gives, so one composer serves commands, hooks and the tool. `setBrainSetting` keeps its unwrapped form with an explicit context and store. The settings operations are loaded by the composer's `pulseSettingsOperations` when a command, the tool or the page service is about to need them; a write that carries no `name` change needs none. `claudeSessionRoots` answers with a promise: the file that knows the session folders is loaded when a transcript is looked for, since the render hook has no room for it.
- **The view writer.** `pulseViewWriterRole` and the refresh fold the topic records of the store for the device that writes the view. The fold belongs to the topics, so it is the member `viewWriterOf`, required like `refreshPage`. The composer takes it from the new `src/core/view/writer-fold.ts`, a file of the view.
- **The owner's words.** `readCallerTranscript` and `ownerQuoteProblem` read the log of the session and look for the quote with functions of the task board. Only a relayed name or relayed letters need them, so the tool loads the group `quotes` when such a change is in the call and passes it with the transcript. A caller that names a transcript without the operations is refused by name before the first read. Which turns count, and that a quote is the owner's own, is decided by the same code as before.
- **The vault of a renumber.** `pulseRenumberDisplaced` takes the vault whose freeze and migration hold the write back. The watch service passes the vault of the brain it holds, whatever the configuration names later.
- **No raw commit leaves policy.** `storeCommit` takes any record of any setting and leaves the rules of who may write it to its caller, so the group does not hold it. `writeStoreSettingEntries` writes entries of list settings to the store it is given and refuses an agent where `writeSharedSettingEntries` does. It does not look at the configuration, which may name another store by then; that is why the existing writer does not serve. `storeSettingEntriesPrivate` gives the privacy verdict over the same entries and writes nothing.
- **The facts travel inside the view operations.** Every entry that refreshes the board takes `view` already, and `launch` lies in it for the same reason; a second record beside it would change every caller of the view pass, which `human-view-door` edits, and add nothing. The entries that take no `view` (the store opening, the project readers, the transcript reader, the renumber, the dispatcher) take the `Pick` they use as an argument; a caller that needs only the device id passes that one function and does not load the composer.
- **What the board does not need is not in the port.** The start identity and the process facts of a server reach the board through the options of the outdated count, and the account through its `user`; the dispatcher takes its own record. `pulseCommandDefaultsMs` holds the two defaults the judge of a beat falls back to while the configuration cannot be read.
- **`user` is `{ home, account }`.** `projectPlaceOf`, which reads the home folder of the process when no caller names one, is given `homeDir()`, and `tempRoots()` for the temporary folders, which it would read from the process too. `account` is required; `null` says it could not be read, and the home folder's name is still withheld. `serverHostName` and `serverFolderName` take it.
- **The readers of `/proc`** (`ownStartInstant`, `firstArgument` and the raw part of `processServerFacts`) move to `src/core/runtime/process-identity.ts`. It is loaded wherever `outdated-facts.ts` is (M) and imports only runtime modules, so no file arrives. Naming, withholding and the comparison of accounts stay in the board, over the raw facts. The user id is one of those facts.
- **The runner** (`runPulseCommandOnce`, `stopCommandTree`, `notStarted`, `CapturedStream`) moves to `pulse-command.ts`, with `settleMs` and `captureLimit` as arguments. That file imports nothing of the board. `onStop` returns a remover. It is loaded by a literal dynamic import in `trigger run` and `trigger test` only.
- **The start of the dispatcher** already goes through `launch.spawnSelfDetached`. The environment spread of `trigger.ts` moves into the composer, unchanged: the environment as the process sees it at that moment, with the configuration path the refresh read. In the shared process that view is the one of the running connection, as today.
- **Dream.** `handler.ts` passes the settings writer a function of `dream/trigger/forget.ts`. The writers of board names and order never write the setting that needs it, so they pass a member that raises `MissingOperationError` if it is ever called. `dream-door` plans the same edit; whichever merges second drops it.
- `wake-signal.ts` reads the platform once at load to choose a channel form. Rule C2 does not count the platform as process state, so this is no exception.

`repo-root.ts`, `process-identity.ts` and `config.ts` are loaded at every traced point that loads the composer (M), so filling `PulseHostFacts` there adds no file to a hook. Settings, model and dispatcher members are passed only by the callers that use them.

## Decision 5. Refusals

`requirePulseViewOperations` and its launch counterpart check today only that the record is present. They become checks by member. Their two error classes extend `MissingOperationError`, which extends `TypeError` as they do now, so existing assertions keep their meaning.

1. An entry point checks every member its run needs before the first read, write, start or early return.
2. A catch inside the module that would turn the error into another answer rethrows it first, as long as nothing was appended. After an append the answer stays the one of today, with `board_error`: a throw there would make a caller repeat a recorded write, and the check of point 1 has already refused a missing member.
   A write that appended no board record has no such record to protect: a display name alone that cannot be appended throws or is refused.
3. An outside caller whose own block is best effort reports the name on standard error and goes on. The hooks do this around the call into the board, not in their outermost catch, so a missing member costs the board's part and not the rules, the digest or the guardrail.

| Place | What a missing member looks like without the rule |
| --- | --- |
| `handler.ts`: store opening, first refresh, second refresh at session end, name append | "not on a store", a stale board, or success |
| `session-block.ts` | an empty block |
| `move.ts`, `rename.ts`, `project-order.ts` | a board warning, no session roots, no settings store |
| `ask-verdict.ts`, two places | no verdict |
| `trigger.ts`: fresh beat, command, start, queue, queue check | no command configured |
| `outdated-facts.ts`: names of the user, project name | a name shown or withheld wrongly |
| `hooks/pulse-reply.ts`, `hooks/pulse-session-end.ts`, `hooks/lib/pulse-watch-start.ts`, `hooks/lib/pulse-ask-check.ts`, `hooks/lib/agent-context-blocks.ts`, `src/mcp/brain/context-active-tools.ts` | a silent hook or an absent block |
| `src/mcp/stale-server.ts`, `src/mcp/brain/owner-quote.ts`, `src/core/view/render.ts`, `src/core/view/auto-render.ts`, `src/cli/update.ts`, `src/core/pages/pulse/watch.ts` | no mark, no quote found, an old page |

The four plain `TypeError`s of `askVerdictConfig` become `MissingOperationError`, which is one. The reading of task 0.3 left two kinds of catch:

- **Can hide a member and rethrows:** the places above that run before an append. Where the entry check comes before the whole guarded region, as in `project-names.ts`, `project-order.ts`, `outdated-marks.ts` and `outdated-facts.ts`, the check alone is enough, because the error leaves before the catch exists.
- **Calls no member, or runs after an append:** every other catch. In `snapshot.ts` they guard files, locks and parsing: writer role, turn reminder and shards read the store and call no member. In `trigger-run.ts` the runner is checked at the entry and the catches guard the process it started. In `handler.ts` the records known before a write and the names in force come from the store alone.

A hook that cannot reach the board because of a missing member writes one line, `<hook>: <consumer> requires a complete record of operations; missing: <member>`, through `noteMissingPulseOperation` of `src/core/maintenance/pulse-operations.ts`, which it already loads. The stop hook does not load that file and names the member in place, so no hook loads a file more for the refusal.

`hooks/lib/pulse-watch-start.ts` has two `require` calls. They exist before this change and stay as recorded: they load the page service and the detached launcher, which are host code.

## Decision 6. Loads

Total files, and files of the unit, at each route. "May leave" counts files no other importer at that route holds.

| Route | Total / unit (M) | May leave (P) |
| --- | --- | --- |
| hook session end | 525 / 45 | 12 |
| hook reply | 533 / 46 | 10 |
| hook stop, model off | 511 / 28 | 9 |
| hook view render | 487 / 30 | 0 |
| hook active inject, own fixture | 857 / 46 | 7 |
| hook gate | 76 / 1 | 0 |
| hook reminder after a write | 84 / 1 | 0 |
| `o2b brain pulse list`, `show`, `trigger run`, watch `status` | 471 / 50 | 44 |
| `o2b brain pulse trigger test` | 471 / 50 | 44, then `pulse-command.ts` arrives |
| tool `brain_pulse` read | 1556 / 46 | 0 or 1 |
| tool `brain_context` | 1563 / 46 | 0 or 1 |
| `o2b settings list`, `o2b brain help` | 360 / 1, 306 / 1 | 0 |

- **Arrivals.** `index.ts` and `open.ts` arrive wherever an importer moves to the door; `pulse-command.ts` arrives at the two trigger commands. The watch service opens the settings group of policy through its door, so `index.ts`, `open.ts`, `protect-targets.ts` and `safeguard.ts` of `src/core/brain/policy/` arrive there and ten files leave. The stop hook with the model on opens the decision model through its door, so `index.ts` and `open.ts` of `src/core/decision-model/` arrive there and eighteen leave. Nothing else may arrive.
- **Result (M).** Session end 515, reply 525, stop 490, view render 486, active inject 850 on the fixture of this table, gate 76, reminder 84; `list`, `show` and watch `status` 423, the two trigger commands 427; settings list and help as before. The hook pins and `tests/cli/pulse-routes.test.ts` hold the figures.
- **With the task board and the topics declared too (M).** Session end 500, reply 510, stop 486, view render 482, active inject 821 on the fixture of the hook pins; `list`, `show` and watch `status` 389, the two trigger commands 393; the tools 1422 and 1429. The table in `evidence.md` compares them with the tree before all four doors. `writer-fold.ts` of the view arrives wherever the composer is loaded, with the reader of the view writer it calls; `accepted-loads.json` names both.
- **Who moves is decided by the total.** An importer moves only if every route that reaches it stays at or below its base with the two files counted. The hooks for the session end, the reply and the stop have room; the gate, the reminder and the render hook have none and keep recorded edges.
- **The tool stays.** The server's two routes gained one file of room each (M: 1556 to 1555, 1563 to 1562), and the door brings two. Moving all three tool files frees `session-block.ts` at the read and nothing at `brain_context`: `src/mcp/stale-server.ts` holds `handler.ts` and the outdated files, and the page the rest. So `pulse-tools.ts`, `context-active-tools.ts` and `owner-quote.ts` keep recorded edges until the server's start has room.
- **Routes outside the table (M).** `o2b view render` and the view writer 433 to 432, the watch service 471 to 467, the stop hook with the model on 550 to 534. **Not traced:** the subcommands that record the owner's authority. `verbs/pulse.ts` imports them statically, so they load at least the set of `list`; their unchanged command tests hold what they do.

A pin is lowered where files leave and is never raised. The files that `boundaries:measure --compare` lists as added and D6 does not admit are written to `accepted-loads.json` with the reason here. They are the opener `open.ts` at the command file, the reply hook and the session end hook, which import the door (M: 662 load points, 30 new, none removed; no other file arrives with the accepted list and `--declared 1`). The three groups that commands open on demand (`boardSettings`, the decision model, `pulse-command.ts`) are stated from their `route` lines.

## Decision 7. The door

`index.ts` exports `openPulse` and types. `open.ts` has `groups` and one method per group, each with literal relative dynamic imports.

| Group | Holds |
| --- | --- |
| `call` | `pulseRead`, `pulseWrite`, `pulseSessionEnd`, `openPulseStore`, `isChildSession`, `pulseRenumberDisplaced`, the identity readers |
| `reply` | the reply renderers, the reply index, the wording and the rules shown to an agent |
| `block` | `pulseSessionBlock` |
| `board` | `refreshPulse`, `readPulseSnapshot`, `pulseViewWriterRole`, `pulseTurnReminderOn`, `readSettingsRecords`, `PulseBoardBusyError` |
| `listing` | sections, tally, deadlines, group order, shown names, marks, strings |
| `owner` | `adoptPulseGroup`, `movePulseItem`, names, order, the token resolver |
| `quote` | `ownerQuoteProblem`, `readCallerTranscript` |
| `seen` | `pulseMarkSeen` |
| `dispatch` | `runPulseDispatcher`, `testPulseCommand`, `pulseCommandFailure` |
| `outdated` | the marks, the count and the naming of outdated servers |
| `ask` | the ask verdict and prose names the hook uses |
| `wake` | the wake signal |
| `fold` | `foldPulse`, `readPulseRecords`, the two kind checks |

The door test pins each group's members and files. Static closures of the 13 groups in files (M): `call` 253, `reply` 235, `block` 254, `board` 233, `listing` 85, `owner` 241, `quote` 123, `seen` 254, `dispatch` 234, `outdated` 78, `ask` 86, `wake` 25, `fold` 155. The session end was planned as a group of its own; its closure equals the one of `call`, so it is a member there. Names that only tests import get no place in the door; tests keep their recorded edges.

**Importers that move**, subject to Decision 6: `src/cli/brain/verbs/pulse.ts`, `pulse-owner.ts`, `pulse-watch.ts`, `src/cli/update.ts`, `src/core/serving/shared/watch-module.ts`, and in `hooks/` `pulse-reply.ts`, `pulse-session-end.ts`. A file moves as a whole or not at all. A synchronous helper of a file that moves takes the members from its asynchronous entry. Type imports of `src/core/maintenance/` and `src/core/upkeep/` turn to the door's types, which load nothing.

**Recorded edges**, with the disposition of `docs/module-graduation.md`:

| Importer | Disposition |
| --- | --- |
| `src/cli/brain/help-text.ts`, `src/mcp/pulse-instructions.ts`, `src/mcp/brain/feedback-tools.ts`, `hooks/lib/messages.ts` | 5: values read when a table is built; a door that held them would load them at every command |
| `src/mcp/brain/`: `pulse-tools.ts`, `context-active-tools.ts`, `owner-quote.ts` | 5: the server's routes have room for one file, the door is two |
| `hooks/pulse-gate.ts` | 5: one constants file, no room for two more |
| files under `src/core/pages/pulse/` | 3: when the page service is declared |
| `src/core/view/`: `auto-render.ts`, `decisions-page.ts`, `dream-view-step.ts`, `pulse-page.ts`, `pulse-render.ts`, `render.ts` | 3: `human-view-door` |
| `src/cli/install/pulse-watch-unit.ts`, `src/mcp/stale-server.ts`, `hooks/lib/pulse-watch-start.ts`, `hooks/lib/agent-context-blocks.ts` | 5: synchronous, called from synchronous code |
| `hooks/lib/pulse-ask-check.ts` | 5: builds a pattern from the board's token form while it loads |
| `scripts/pulse-ask-closings.ts` | development, not shipped |

## Decision 8. Declaration, records and contract page

- `forbidExternal` (M3) is omitted while an importer with a recorded edge reaches a target it would name; it is added when the last recorded edge of disposition 3 ends.
- `module.json`: `layer` `domain`, `tier` 2, `allow` the `allow` lines printed after Decisions 3 and 4, one `exceptions` entry per remaining `exception` line. The gate holds the `allow` of the catalogue row to the one of the declaration, so `core/dream`, `core/rules` and `core/brain/secrets`, of which no file of the unit imports anything, leave the row, and `core/egress`, which it reaches by an exception alone, moves to `intended`, as in the row of `core/search`. `core/board` and `core/fs` stand in `allow`; nothing of `core/topics` is imported.
- The level is the one the report prints; conditions 2 and 3 may stay unmet, with the changes expected to meet them stated in the pull request.
- Three rows of `docs/module-store-remainder.md` plan to give the board the settings names, the order limit and the name grammar that `store/constants.ts`, `store/fold-settings.ts` and `store/setting-grammar.ts` hold. The settings writer and the fold of settings read them too, so taking them would make the store depend on the board. The rows are corrected to the storage owner, with the reason.
- Declared modules that list a file of the unit as an exception turn to the door or keep a recorded edge under the rule of Decision 6.
- `docs/modules/core/pulse.md`, at most 80 lines, has the promises and the state the module owns: the records of the pulse stream, and in the device-local folder of a store the snapshot with its index, the spellings, the marks of outdated servers, and the queue, the liveness file and the log of the change command. It has no `## Exceptions`. No value of a vault stays in the process.

The seven promises:

1. Any order, grouping or repetition of the same records gives the same board.
2. Numbers are never used again, and a displaced item stays addressable.
3. Only a board write appends, in the fixed order of refusals, to the store it was decided from and to the shared partition; what is the owner's needs the owner's authority or quoted words; a repeated write adds nothing; a frozen store gets nothing; a held migration gate changes no vault file.
4. A snapshot is written whole or not at all, from a whole read.
5. The change command neither slows nor fails a write, runs in one dispatcher at a time, and close changes make one call.
6. Host values come from the caller, and a missing member is refused by name before any effect.
7. Vaults do not affect each other.

## Decision 9. Tests and tier 2 evidence

- `tests/contract/pulse-door.test.ts` pins the inventory, the files of each group, the closure, the identity of members and the recorded edges with their dispositions.
- `tests/contract/pulse-direction.test.ts` pins that no file of the unit reaches a host file, the page service or the human view.
- `tests/contract/pulse-promises.test.ts` has one part per promise, through the door; `pulse-two-vaults.test.ts` holds promise 7.
- `tests/core/pulse/host-values.test.ts` and `missing-operation.test.ts` hold Decisions 4 and 5, the latter as a table of every entry and member.
- Census rows (`vault-guard-census`, `context-census`, `self-spawn-census`, the migration gate table) move with the code they count; no count is loosened.
- **Protocol.** `verification/pulse` stays byte-identical except `mapping.md`, which names the door. `dictionary.ts`, `replay.ts`, `properties.ts` and `fault-child.ts` reach the fold through the group `fold`, opened by a top-level `await`; `PulseAnswer` and `PulseClose` are derived from `FoldedItem`. `faults.ts` applies each patch in a disposable copy of `src/` and `package.json`, whose own door the child loads; the packages are reached by a directory link, a junction on Windows. The copy is staged first while the child still loads the staged `fold.ts`; the child turns to the staged door when the door exists. The rewriting of specifiers goes away; the test of a specifier that resolves to no file stays, and expects the refusal of a copy that does not load. The time stays within half of the leg's timeout.
- Every guard and promise has one recorded disabled-behaviour run.

## Risks

- **An agreed answer changes by checking earlier.** The member check comes first, but the order of all other refusals stays, held by the existing test that `child-session` precedes `not-on-store`.
- **The tool has too little room.** Then it keeps recorded edges. The gate accepts that, and the door still serves the commands.
- **Two changes edit `src/core/brain/policy/open.ts`.** Both only add a group: `dreamSettings` and `boardSettings` stand side by side, and the handle has eleven.
- **A split of the server facts loses a guard.** The start identity is still compared before and after the raw reads, in the host file, and every privacy assertion of the existing test is kept.
- **The projection of loads is static.** Only the traces of section 8 of the tasks decide.

## Open questions

None needs an answer before coding. Recorded edges of disposition 5 are dated with the merge and are read again when the module catalogue is next revised.
