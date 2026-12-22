# Evidence

What was run for this change and what it showed. Figures are measurements of the merged base unless a line says otherwise.

## One configuration, with and without the scope (task 1.6)

`tests/core/brain/dream-one-configuration.test.ts` runs eleven entries on a brain while the environment names another one. The test found one entry that took no configuration at all: the list of staged bundles. It takes one now, and both of its callers pass it.

The same file runs a second time in a disposable copy whose `withConfigFile` only calls its argument. An entry that passes there needs no scope; an entry that fails there still holds a call that asks for the default configuration.

| Entry | Base, scope in place | Base, no scope |
| --- | --- | --- |
| A live pass, a second live pass, a dry pass | holds | reads the other brain |
| The scan step | reads the other brain (it takes no configuration) | reads the other brain |
| The staged forms | hold | read the other brain |
| The dream task of the maintenance lane | holds | reads the other brain |
| The state of the replay | holds | reads the other brain, through the pass before it |
| The state of the queue, the owner role, the day check with claim, outcome and status | hold | hold |

One fault outside this module was seen on the way: `runMaintenance` of the maintenance unit takes a configuration, but writes its journal and its run record to the store the environment names. It is not part of this change.

## Rules and settings through the pass operations (tasks 3.2 to 3.4)

`tests/contract/dream-operations.test.ts` takes each member away at each entry and expects the refusal by name with the brain unchanged, and it raises a refusal inside each catch of the scan, the retirement and both signal moves. The rows failed on the tree before the port, where no entry took operations.

One hundred traced routes (commands, tools and hooks on scratch brains) were compared with the merged base: exits, printed text and written files are equal, and no route loads more files than on the base.

## The place, the process and the agent programs (task 3.5)

`tests/contract/dream-place.test.ts` takes each member of the three records away at each entry and expects the refusal by name with nothing written. Three entries read the environment as the default of an argument before that check; they resolve it after the check now. The same file runs a claim held by a live, a stopped and a reused process number.

The status, the agent executor and the decision executor looked for the thresholds of the decision model beside the configuration the environment names. With another configuration given and no scope around the call, that was the other brain's file. They look beside the given one.

The census of ambient reads lost its eight rows of this unit: fifteen direct reads of the process environment before, none after.

## The decision model and the prose of a rule (task 3.6)

Nine runs were recorded on the merged base and on the changed tree and compared byte for byte: the seven closed questions through a fake provider, in shadow and enforced, with private records withheld and allowed, under two threshold files; and one session of the launched agent through a program that writes down its arguments, its server configuration and its environment. Requests, limits, thresholds, the records of the work queue and the status are equal. The two threshold files give different records, so the comparison would show a threshold that is lost.

`tests/contract/dream-place.test.ts` takes each of the four reads of the decision model, the settings reader and the prose reader away and expects the refusal by name with nothing written. Seven catches of the queue and of its front door turned such a refusal into a warning, a failed answer or an empty result; each rethrows it first now, and the count of rethrows in `tests/contract/search-refusals.test.ts` holds them.

The list of `tests/contract/dream-direction.test.ts` is empty: the unit imports no inner file, no shim, no host file and no later module.

Of one hundred traced routes four load more files than on the base, all of them `brain_dream`, by one file, within the growth Decision 6 names. Exits, printed text and written files are equal on every route.

## The door, the day check and the callers (tasks 4.2, 4.3, 5.1, 5.2, 6.1 to 6.3)

`tests/contract/dream-door.test.ts` holds the 17 groups, the files each one loads, the types and the places that load on demand. `tests/contract/dream-callers.test.ts` leaves one operation out of the assembly of `dream run`, `brain dream`, the lane, the summary and a rejection. Each refuses it by name before its claim, its handlers or its first write. The lane reported such a defect as a failed task before; it gives its lease back and raises it now.

The due day of the server and of the hook is covered in `tests/mcp/dream-day-check.test.ts` and `tests/hooks/active-inject-dream-day.test.ts`: one worker for two calls in parallel, the mark taken back after a failure, none started by a stale server, and a missing operation named on standard error while the answer goes on.

Two faults of this change were found by existing tests and repaired. The server answered a `tools/list` sent directly after `initialize` first, because `initialize` waits now; a request waits for the opening in progress. And the settings verb refused the name of a device setting before the writer did, with a message that lacked the value; the writer refuses it again.

A write of `dream.auto` clears the remembered owner check under the plain, the prefixed and the padded name, and a write of another key does not.

## The censuses, the recorded edges and the declaration (tasks 6.4, 8.1, 8.2)

The census of durable writes and the visibility census follow the handle of the dream door now. Before that, a write reached through the door had no handler in the census. The first run refused six files that passed a loaded group on as a whole or used it unbound: the composer of the operations, the two executors, the server of an agent session, the dream tool and the server. Each names its members now. The census then found one site and one caller it could not see before, because the due step was loaded by `require`: the check of the dream agent, which only a command runs, and the log of the detached worker, whose rows were reviewed again. A hole in the list of files a group loads, for a file loaded only for what it registers, binds nothing in the census.

The same run found an import cycle of types among `dream-types.ts`, `dream-refresh.ts`, `salience-gate.ts` and `replay/window.ts`, which this change had made. The three readers take the type of the rules group they use.

The recorded edges past the door are 60 in 30 shipped files, by reason in `RECORDED` of `tests/contract/dream-door.test.ts`. None is of a type alone.

The declaration lists 7 modules and 60 exceptions, equal to the lines of the measurement; no `inner`, `later`, `host`, `shim` or carried line is left of the 77. Of the conditions of graduation, 60 exceptions, 60 entries of the baseline and one exception on the contract page are open.

Against the saved base the measurement reports 665 load points, 41 files that arrive, all of them in `accepted-loads.json`, and no finding. The totals fall or stay at every point but `src/mcp/rule-claims-operations.ts`, which has 3 files in place of 1.

## Pins of the commands, and times (task 6.5)

`tests/cli/dream-routes.test.ts` pins 22 commands. Each loads as many files as before or fewer: a pass 825 in place of 829, the status of the owner 725 in place of 804, a change of the primary agent 374 in place of 407, a note 383 in place of 409. The two pins of `brain doctor` and `brain health` still hold the plan file, because the check of rule hygiene takes one function of it by a recorded edge.

The pins of the other modules that had slack are lowered to the measured figure in 15 files; none was exceeded. The tools of the server load 41 files fewer than their pins allowed at most.

Median of 20 runs, base and head by turns on one machine, each run on a fresh copy of the fixture, in milliseconds:

| Entry | Base | Head |
| --- | --- | --- |
| `active-inject` at a session start | 252 | 257 |
| `brain dream` | 1873 | 1883 |
| `dream run` | 1850 | 1865 |

The differences are 5, 10 and 15 milliseconds, at most 2 percent. The machine ran other work at the time.
