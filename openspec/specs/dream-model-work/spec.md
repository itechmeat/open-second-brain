# dream-model-work Specification

## Purpose

The queue of dream work that needs a model: what an item is, when it may be taken, how an answer is accepted and applied, what failure does, where the records live, and what the user sees. Who answers the queue is specified by a later change.

## Requirements

### Requirement: Work that needs a model is a durable item

Dream work that needs a model SHALL be recorded as an item in the brain store before the pass that produced it reports success. An item's identity SHALL be derived from its operation, subject, occurrence, input and the versions of its prompt and answer schema, so that producing the same work again creates no second item. An item SHALL survive a crash, a restart and a transfer of the dream owner.

#### Scenario: The same work produced twice

- **WHEN** a pass produces work that an earlier pass already produced with the same input
- **THEN** the queue holds one item for it

#### Scenario: A crash after producing

- **WHEN** the process ends right after an item was recorded
- **THEN** the next process finds the item waiting

#### Scenario: The owner moved

- **WHEN** the dream owner is transferred to another machine that holds the item's partition
- **THEN** that machine sees the item in the same state

### Requirement: The queue needs the brain store

The queue SHALL exist only for a brain served from the brain store. A brain that is not yet on the store SHALL keep its pass unchanged and have no queue.

#### Scenario: A brain that is not on the store

- **WHEN** a live pass runs on a brain with no store, or on a machine that has not switched to it
- **THEN** the pass outcome is what it was before this change and no queue record is written

### Requirement: Ordered work stays in order and unrelated work proceeds

An item SHALL declare the items it comes after and the resources it touches. An item SHALL be offered only when every predecessor is finished and no earlier item that is neither finished nor closed touches one of its resources, except a stale holder: an item that is parked, of an operation the build does not know, past its life, or 72 hours from its first asking with no live lease SHALL hold a resource only when no other item needs it, and SHALL wait behind the items that do.

#### Scenario: A cancelled holder frees its resource

- **WHEN** an earlier item that touches a resource is cancelled and a later item touches the same resource
- **THEN** the cancelled item does not block the later item

#### Scenario: Unrelated work

- **WHEN** an item is parked and another item shares no predecessor and no resource with it
- **THEN** the other item is offered

### Requirement: A stale holder waits behind the items that need its resource

An item out on a live lease, or holding an answer, SHALL never be a stale holder, whatever its operation. Among stale holders, one that can still run (waiting, of a known operation, within its life) SHALL come before one that cannot (parked, of an unknown operation, past its life). An item out on a live lease SHALL keep its resources before every other item: an earlier item that a retry or a new record makes ready SHALL wait for that lease to end.

#### Scenario: A newer build's item out on a lease

- **WHEN** an item of an operation this build does not know is out on a live lease and a later item touches the same resource
- **THEN** the later item is not offered until the lease ends

#### Scenario: A stuck head

- **WHEN** an item that touches a topic is parked and a later item touches the same topic
- **THEN** the later item is offered, and the parked item waits behind it

#### Scenario: Two old items, one parked

- **WHEN** an earlier parked item and a later waiting item touch the same resource and both are 72 hours from their first asking
- **THEN** the later item is offered, and the parked item waits behind it

#### Scenario: A retried item behind a live lease

- **WHEN** a parked item is retried while a later item that touches the same resource is out on a live lease
- **THEN** the retried item is not offered until that lease ends

### Requirement: No kind of question starves another

A run SHALL be handed work in a fair share per operation: each operation with ready work the run may take SHALL get an equal part of the run's item budget and time budget; the next item SHALL come from the operation that has used the least of its part (the larger of its share of leases and its share of time); an operation with nothing ready SHALL give its part to the others; within an operation the item whose subject was asked first SHALL come first.

#### Scenario: Board intake ahead of topic questions

- **WHEN** thirty board items whose occurrences sort first and ten topic routing questions are ready, and a run may take ten items
- **THEN** the run takes five of each

### Requirement: Leases of one operation count their shared time once

The queue's own order SHALL decide only which item holds a resource. A lease's time SHALL count from the lease until its answer or attempt, its item's close, a later lease, or its expiry, whichever is first; leases of one operation out at once in one run SHALL count their shared time once.

#### Scenario: A batch of one kind

- **WHEN** a run takes five items of one operation at once and answers them all a minute later
- **THEN** that operation has used one minute of the run's time, not five

### Requirement: An item with a life is dropped when it ends

An operation MAY give its items a life: a time since the subject was first asked and a number of runs that served the operation since then. An item waiting or parked past both, with no live lease, SHALL NOT be offered and SHALL be closed by the next take with the note `life over: not answered in time`. Its question SHALL NOT be asked again. The take SHALL close every item whose life ended in one batch, with one write, however many there are.

#### Scenario: A routing question nobody answered

- **WHEN** a routing question waited 73 hours and two runs that served routing questions passed without answering it
- **THEN** the next take closes it with the life-over note, and the topic planner reads its record as free to group

#### Scenario: A night when hundreds end

- **WHEN** five hundred routing questions end their life before one take
- **THEN** that take closes them all with one batch write

### Requirement: A question that still stands is asked again

A question that still stands after the queue closed its asking for a reason other than the end of its life SHALL be asked again, at most five times, and the items that come after it SHALL follow its new asking (asked again themselves when the queue closed theirs). A standing verdict about a subject SHALL be the one settled last, by the store's clock, whatever the queue's order of the items.

#### Scenario: A routing question asked again

- **WHEN** the queue closed a routing question ten hours after it was first asked, the question was asked again sixty hours after that first asking, and two runs that served routing questions passed since the first asking
- **THEN** seventy-three hours after the first asking the next take closes the asking again with the life-over note

#### Scenario: A new-topic question asked again

- **WHEN** the queue closed a new-topic question and its wording question, and the group still stands
- **THEN** both are asked again, the wording waits for the new asking's answer, and an approval and a wording create the topic

### Requirement: One live lease per item

Taking an item SHALL be allowed only on the dream owner's device and SHALL record a lease whose generation is above every earlier lease of that item. Only the newest lease of an item SHALL be live. A lease SHALL carry a unique token for that take.

#### Scenario: Two workers on the owner's machine

- **WHEN** two processes on the owner's device take at the same moment
- **THEN** they receive different items, or one of them receives nothing and is told the queue is busy

#### Scenario: A machine that is not the owner

- **WHEN** a take is attempted on a device that is not the dream owner
- **THEN** it is refused with the dream owner error and nothing is written

### Requirement: The first lease of a generation wins

If stale-lock takeover creates leases with the same generation, the first lease in fold order SHALL win and later leases of that generation SHALL be rejected. Answer, release and apply records SHALL name the winning token. A lease past its expiry SHALL free the item for a new take, and nothing done under an older lease or a losing token SHALL be accepted afterwards.

#### Scenario: A stale lock holder resumes after takeover

- **WHEN** two leases are written at the same generation and the later fold-order lease token tries to answer
- **THEN** the first lease token wins and the losing answer is rejected

#### Scenario: A worker that came back late

- **WHEN** a worker answers under a lease that expired and was replaced by a newer lease
- **THEN** the answer is refused and the item's state does not change

### Requirement: An answer is accepted only against the current input

An answer SHALL be accepted only when its generation and lease token match the live lease, the item's input reread at that moment equals the input the answer was produced for, every predecessor is still finished, and the value fits the item's answer schema. An accepted answer SHALL record the agent and the model that produced it. Submitting the same answer again under the same lease SHALL return the first result and write nothing.

#### Scenario: The input changed while the item was out

- **WHEN** an answer arrives for an item whose input is no longer what was sent
- **THEN** the answer is not accepted, the item is superseded by an item for the new input, and the attempt is recorded

#### Scenario: A value outside the schema

- **WHEN** an answer does not fit the answer schema
- **THEN** it is refused, the attempt is recorded as failed with the reason, and the item can be taken again after its retry time

#### Scenario: A repeated submission

- **WHEN** the same answer is submitted twice under one live lease
- **THEN** the second call returns the first receipt

### Requirement: Accepted is not finished

An item SHALL be finished only when its accepted answer has been applied by the operation that produced it, on the dream owner's device. An item that is waiting, leased, accepted but not applied, or parked SHALL never be reported as completed work.

#### Scenario: Accepted and then a crash

- **WHEN** the process ends after an answer was accepted and before it was applied
- **THEN** the next pass on the owner's device applies it once

#### Scenario: A dry run

- **WHEN** a pass runs as a dry run or a preview
- **THEN** it produces no item and applies no answer

#### Scenario: Nobody can answer yet

- **WHEN** items wait and no executor exists
- **THEN** the pass reports them as waiting, and no surface counts them as done

### Requirement: Failed work is retried, then parked and named, never decided by a rule

A failed attempt SHALL set a retry time with bounded backoff. After the fixed number of failed attempts the item SHALL be parked. A parked item SHALL be named in doctor with its reason and the command that retries it. No fixed rule SHALL decide an item in place of an answer.

#### Scenario: Repeated failure

- **WHEN** an item fails the fixed number of times
- **THEN** it is parked, doctor names it with the reason and the retry command, and its dependants wait

#### Scenario: A manual retry

- **WHEN** the user retries a parked item
- **THEN** it is offered again with its attempts counted from zero

### Requirement: An item that lost its subject is closed

When the subject of an item is deleted or retired, the item SHALL be cancelled with the reason recorded. An item that waited on a cancelled item SHALL be cancelled or released as its operation declares.

#### Scenario: The subject is gone

- **WHEN** the record an item is about is retired while the item waits
- **THEN** the item is cancelled with that reason and is no longer offered

### Requirement: Private evidence stays in the private partition

An item, its evidence references and its answers SHALL be written to the partition of the most private record they are built from. A device that does not hold that partition SHALL neither take nor apply such items and SHALL show nothing of them. A device that held the partition and lost it SHALL say that private work is unknown.

#### Scenario: A machine without the private partition

- **WHEN** the queue is listed on a device that does not hold the private partition
- **THEN** no private item, subject, evidence or answer is shown, and no private item is offered to a take

#### Scenario: A machine that lost the private partition

- **WHEN** the queue is listed on a device whose held-partition ledger shows the private partition as lost
- **THEN** the listing says that private work is unknown

### Requirement: The queue is visible

Doctor, the dream owner status and a queue verb SHALL show the number of items by state, the age of the oldest item that is ready, and every parked item with its reason. The queue verb SHALL list items, retry a parked item and cancel an item, and SHALL be refused for writes on a device that is not the dream owner.

#### Scenario: A backlog

- **WHEN** ready items have waited longer than the reporting threshold
- **THEN** doctor reports the count and the age of the oldest

#### Scenario: Listing as JSON

- **WHEN** the queue verb is run with the JSON flag
- **THEN** standard output holds one JSON document with the counts and the items

### Requirement: The rollup ladder's model step is queued

When the rollup ladder fires a rung that needs a model, the pass SHALL produce a queue item for it in place of the request that was only printed, and SHALL keep reporting the rung in its summary.

#### Scenario: A rung fires

- **WHEN** a pass fires a rollup rung
- **THEN** the queue holds one item for that rung with the facts it must summarise, and a second pass over the same state adds none

#### Scenario: Supersession is interrupted

- **WHEN** the process stops after writing a changed-input successor but before closing the old item
- **THEN** the old item remains open, the successor is durable, and the next recheck closes the old item with that successor so dependants can follow it

#### Scenario: Evidence exceeds one item

- **WHEN** a fact rung fires with more than 200 new facts
- **THEN** the same pass records all facts in separate items of at most 200 evidence ids each

#### Scenario: A forced owner transfer lands during a queue write

- **WHEN** ownership changes after the pre-lock gate and before the entry point writes
- **THEN** the under-lock ownership recheck refuses the write

#### Scenario: A shared item follows private work on the same resource

- **WHEN** an earlier open private item and a later shared item touch the same resource
- **THEN** the shared item records only the opaque resource barrier, and a shared-only owner does not offer it before private work is visible

### Requirement: Every closed question is a queue item

For each kind of closed question the pass SHALL produce one queue item per eligible subject, oldest first, with no limit by age. Production MAY stop at the pass deadline, leaving unreached subjects for the next pass. The thresholds that decide whether a subject is eligible SHALL stay as they are.

#### Scenario: A backlog older than eight weeks

- **WHEN** two hundred unassigned records exist, some three months old
- **THEN** eligible subjects are produced oldest first until the pass deadline

### Requirement: A subject is asked once per input and version

A subject whose question is already waiting, answered or abstained for the same input, prompt version and schema version SHALL NOT get a second item. A new item SHALL be allowed when either version changes, even if an earlier version is waiting, answered or abstained.

#### Scenario: A second pass after incomplete production

- **WHEN** the first pass reaches its deadline before producing every eligible item, and the state is unchanged
- **THEN** the second pass produces the remaining eligible items and no duplicate items

### Requirement: The fixed rule does not answer in place of a model

A closed question SHALL be decided only by an accepted answer. A record SHALL NOT be routed to a topic by ranking alone, and no outcome SHALL be derived because a model was absent, slow, refused or wrong. Until its item is answered the subject SHALL stay as it is.

#### Scenario: No decision model

- **WHEN** a pass runs on a brain with no decision model in force and unassigned records exist
- **THEN** the records stay unassigned, their items wait, and nothing is written for them

#### Scenario: A timeout

- **WHEN** the decision model times out for an item
- **THEN** the item waits with a retry time and the subject is unchanged

### Requirement: The decision model chain answers queue items

When a decision model is active and a use is set to enforce, ready items of that use SHALL be taken in queue order, asked one item per request through the decision model chain, and answered with the provider's and the model's name. The chain's privacy and egress checks, its daily cost gate and its fallback between entries SHALL apply unchanged, and the executor SHALL stop when its budget is spent.

#### Scenario: Enforce

- **WHEN** a routing item is ready, its use is enforced, and the model returns a valid answer whose confidence meets or exceeds the routing threshold
- **THEN** the model is asked once for that item, the answer is accepted and applied, and the record is routed to the chosen topic

#### Scenario: Private evidence and a hosted model

- **WHEN** an item is built from a private record and the chain may not receive it
- **THEN** nothing is sent, the item waits without a failed attempt, and the status says it waits for a local executor

#### Scenario: The budget is spent

- **WHEN** the executor's budget ends with items still ready
- **THEN** the pass continues without them and they are counted as waiting

### Requirement: Modes per use keep their meaning for queue items

A use set to off SHALL be left untouched for another executor. A use set to shadow SHALL be asked once per item and input and recorded, without the item being answered.

#### Scenario: Shadow

- **WHEN** an item's use is in shadow
- **THEN** the model's answer is recorded for tuning, the item keeps waiting, and nothing is applied

#### Scenario: Off

- **WHEN** an item's use is off
- **THEN** the decision model is not asked and the item waits for another executor

### Requirement: An unsure answer decides nothing and is not asked again

For a kind of question that has a threshold, an answer whose confidence is below it, or that carries no confidence, SHALL finish the item as abstained. The two kinds whose every answer is a decision (whether a group deserves a topic, whether a note is readable) SHALL never abstain. The subject SHALL stay as it is, and SHALL get a new item only when its input changes.

#### Scenario: Below the threshold

- **WHEN** a routing answer names a topic with confidence below the routing threshold
- **THEN** the record stays unassigned, the item is finished as abstained, and the next pass asks nothing for it

#### Scenario: The input changed

- **WHEN** a new topic appears that changes the options of an abstained routing question
- **THEN** a new item is produced for that record

### Requirement: Answers are applied through the existing writes, once

Applying an accepted answer SHALL write what the same verdict writes today (a route, an approved or vetoed topic creation, a derived item, a resolution or completion proposal, a keep or hide verdict), with the answering model recorded, and SHALL have one result when repeated. An answer whose subject no longer matches the current state SHALL not be applied.

#### Scenario: A stale subject

- **WHEN** a record was assigned by a person while its routing item was out
- **THEN** the answer is not applied and the item is superseded or cancelled

#### Scenario: A veto holds in later passes

- **WHEN** a group's creation was vetoed and the next pass sees the same group
- **THEN** the topic is not created and nothing is asked again

#### Scenario: A merge hint survives the pass

- **WHEN** a "same topic" item is answered
- **THEN** the hint is shown by the topic review in later sessions

### Requirement: Topic judgment and topic planning run on the dream owner's device

On a brain with a dream owner, producing, answering and applying closed questions and planning topics SHALL happen only on the owner's device. Any other device SHALL produce, apply and plan nothing, and its pass SHALL say that judgment runs elsewhere. On a brain with no owner bound, no closed question SHALL be decided.

#### Scenario: Owner and view writer on different devices

- **WHEN** the dream owner is one device and the view writer another
- **THEN** the owner's device produces the items, applies the answers and plans the topics, and the other device renders the view from what has synced and plans nothing

#### Scenario: A pass that changes nothing else

- **WHEN** a live pass on the owner's device finds no other change and unassigned records exist
- **THEN** their items are still produced

### Requirement: Waiting is visible and explained

Doctor and the dream status SHALL show, per kind of closed question, how many items wait, the age of the oldest, and why they wait: no decision model in force for that use, a use in shadow, private evidence with a hosted chain, a retry time, the daily decision model cost gate, or simply not reached yet within the budget. Each reason SHALL come with the action that changes it.

#### Scenario: Nothing can answer

- **WHEN** routing items wait and the routing use is off
- **THEN** doctor reports the count, says that no decision model answers routing, and names the setting that turns it on

### Requirement: The launch command is a machine setting with fallbacks

The command that starts the dream agent SHALL be read from the machine configuration only and SHALL never be a setting shared between machines. It SHALL be either the name of a preset or a program with its list of arguments. An ordered fallback list SHALL be tried when the first command cannot start or fails its run.

#### Scenario: A preset

- **WHEN** the setting names a preset and that agent's program is installed
- **THEN** the session is started with the preset's command

#### Scenario: The first agent is not available

- **WHEN** the first command cannot start and a fallback is configured
- **THEN** the fallback is used and the run records which agent answered

#### Scenario: No command

- **WHEN** no command is configured and work waits that only an agent may do
- **THEN** nothing is started, the work waits, and doctor says a dream agent is not set and how to set it

### Requirement: The command is verified by a real call

`o2b dream agent check` SHALL start a real session with the configured command against a canary item and SHALL report success only when the session took the item, answered it and finished. The result and its time SHALL be recorded on the machine. A command that was never verified SHALL be reported by doctor and at session start, and SHALL not be used for real work.

#### Scenario: A working command

- **WHEN** the check is run with a working command
- **THEN** the canary is answered, the check reports the agent and the model that answered, and the command is marked verified

#### Scenario: A command that does not reach the tools

- **WHEN** the session starts and never calls the tools
- **THEN** the check fails within its time limit, says what it saw, and the command stays unverified

### Requirement: The session works only through three operations

The session SHALL be given exactly three operations: take the next item, answer an item, finish. Take SHALL return one ready item with its bounded evidence and its answer shape, or nothing. Answer SHALL follow the queue's rules for a lease, its input and its shape. Finish SHALL release what the session still holds. Whether the pass is complete SHALL be decided by the worker, not by the session.

#### Scenario: A full loop

- **WHEN** a session takes an item, answers it and asks for the next until nothing is returned
- **THEN** every answered item is accepted with the session's agent and model recorded, and finish releases nothing

#### Scenario: The session stops early

- **WHEN** a session ends without finishing
- **THEN** the worker releases its leases and the items are offered again

### Requirement: A run authorises the operations, a marker does not

The three operations SHALL work only for a live run that the worker created: a run with an identity, a secret, the owner's revision and an expiry, known to this machine only. A call without a matching live run SHALL be refused and write nothing. The marker that tells hooks to stay out SHALL grant nothing by itself.

#### Scenario: The marker without a run

- **WHEN** a process sets the marker in its environment and calls take
- **THEN** the call is refused

#### Scenario: An expired run

- **WHEN** a session answers after its run expired
- **THEN** the answer is refused and the item is unchanged

### Requirement: The session is kept apart

The session's server SHALL expose no tool but the three, no resource and no prompt. In a process that carries the marker, hooks SHALL do nothing and no dream SHALL be started. The session's transcript SHALL never be captured, neither while it runs nor when a host's sessions are imported later. An agent whose command cannot restrict the session to this server SHALL be treated as an agent with no command-line mode.

#### Scenario: No capture

- **WHEN** a dream session runs
- **THEN** no session record, signal or log entry is written by hooks on its behalf

#### Scenario: A later import

- **WHEN** a host's sessions are imported after a dream session ran on it
- **THEN** the dream session's transcript is skipped

#### Scenario: Nothing but the tools

- **WHEN** a client of the session's server lists or reads resources
- **THEN** it gets none

#### Scenario: No recursion

- **WHEN** a dream session starts
- **THEN** it does not start another dream

### Requirement: Text work is done only by the launched agent

A rollup summary and the title and goal of a new topic SHALL be written only by an answer of the launched agent. No rule SHALL write them, and no decision model SHALL be asked for them. Until the answer exists the note is not written and the topic is not created.

#### Scenario: A new topic

- **WHEN** a group qualifies, its creation is approved and its wording item is answered
- **THEN** the topic is created with the agent's title and goal, and its record names the agent and the model

#### Scenario: No agent

- **WHEN** a group qualifies and no agent answers
- **THEN** the topic is not created and its wording item waits

### Requirement: Text written by a model is a draft until it is applied

Every text answer SHALL be kept with its author. With `dream.apply_drafts` set to `auto` it SHALL be applied by the next pass. With `review` it SHALL wait until a person approves or rejects it, and the status SHALL list what waits for review.

#### Scenario: Review

- **WHEN** drafts are set to review and a summary is answered
- **THEN** nothing is written until the user approves it, and after approval the note is written with its author

#### Scenario: Rejected

- **WHEN** the user rejects a draft
- **THEN** nothing is written and the item is closed with that reason

### Requirement: The agent answers closed questions nobody else answers

A closed question whose use is off for the decision model, or on a machine with no decision model, SHALL be offered to the session. Its answer SHALL carry a confidence, and the threshold of its use SHALL apply as for any answer.

#### Scenario: No decision model

- **WHEN** routing items wait, no decision model is configured and a verified agent command exists
- **THEN** the session answers them and the records are routed

### Requirement: A run is bounded

A run SHALL have a time budget and an item budget. The time budget SHALL never exceed what the caller of the pass has left, less a reserve for the pass itself. When either is spent the worker SHALL end the session, release its leases and leave the rest waiting.

#### Scenario: Too little time

- **WHEN** the caller's remaining time is under the minimum a run needs
- **THEN** no session is started in this pass and the status says why

#### Scenario: A session that hangs

- **WHEN** a session does not finish within the time budget
- **THEN** the worker ends it, its leases are released, and the pass completes

### Requirement: A take fits what a host leaves in the conversation

The answer of a take SHALL be at most 38,000 bytes, measured on the whole answer as the host receives it, with the escaping of JSON counted. The batch size SHALL remain the highest number of items of a take. An item that no longer fits SHALL NOT be leased by that take. The tools of the session SHALL declare the size a text answer may have as `anthropic/maxResultSizeChars`, and no behaviour SHALL depend on a host that reads it.

#### Scenario: Ten large items

- **WHEN** ten items whose texts together exceed the limit are ready and the batch size is ten
- **THEN** each take answers within the limit, only the items it holds are leased, and all ten are answered in one session

#### Scenario: Text that grows when it is escaped

- **WHEN** the texts of the items consist of quotation marks and line breaks, or of characters of several bytes
- **THEN** each take still answers within the limit

### Requirement: An item larger than one answer is handed out in parts

An item that does not fit one answer SHALL be handed out in numbered parts, one per take, each within the limit. Every part but the last SHALL say that a text that is cut goes on in the next one, and the pieces of a text in sequence SHALL be the whole text. The item SHALL be answered once, and an answer before its last part was handed out SHALL be refused and recorded nowhere, also after the session's server was started again.

#### Scenario: An item of several parts

- **WHEN** a session takes an item of four parts, answers after the first, takes the other three and answers again
- **THEN** the first answer is refused, the second is accepted, and the parts held the whole text of the item

#### Scenario: A queue from an earlier release

- **GIVEN** a queue whose large items were leased many times and never answered
- **WHEN** passes run after the update
- **THEN** the items are handed out in parts and answered, without a command

### Requirement: A lease that ends between two parts ends no session

When the lease of an item ends between two of its parts, the next take SHALL hand out other ready work, and the item SHALL be handed out again from its first part. The same SHALL hold when the session's server is started again between two parts.

#### Scenario: The lease ends between two parts

- **WHEN** a session took the first part of an item and its lease ends before the next take
- **THEN** that take hands out another ready item, and the first one comes again in the same session

#### Scenario: The server is started again between two parts

- **WHEN** a session took the first part of an item and its server is started again
- **THEN** an answer to the item is refused, and the item is handed out again from its first part

### Requirement: Work that cannot be handed out hides no other

When everything a take chose turns out closed, or not readable now, the take SHALL look for other ready work, a large item that came back included, before it answers that nothing is left.

#### Scenario: The last small question is gone

- **GIVEN** a large item that came back, and a small question whose subject is gone
- **WHEN** a session takes work
- **THEN** it gets the large item

### Requirement: A large item holds up nothing

A large item that was handed out before without an answer SHALL give way to everything else that is ready until half of the session's time or items is used, and the first take of a session SHALL hand out other work where there is any. The parts of an item SHALL count as one item of the item budget.

#### Scenario: A large item that was never answered

- **GIVEN** a large item an earlier session gave back, and small items that are ready
- **WHEN** a session takes work
- **THEN** it gets the small items first and the large one after them

### Requirement: An item has at most eight parts

An item that would need more than eight parts SHALL have its longest texts shortened at a marked place that says how much is left out. An item that still needs more than eight parts SHALL fail with that reason as a failed attempt, and the take SHALL go on with other ready work.

#### Scenario: An item of several million characters

- **WHEN** an item holds a text far above what eight parts carry
- **THEN** it is handed out in the parts allowed, with the beginning and the end of the text and a mark with the number of characters left out between them

### Requirement: Large items that came back take turns

Once half of the time or of the items of a session is used, a session of two items or more SHALL hand out one large item that came back, also while other work is ready. Among such items the one leased longest ago SHALL come first.

#### Scenario: Small work fills every session

- **GIVEN** two large items that came back, and more small items than a session holds
- **WHEN** several sessions run
- **THEN** each hands out one of the large items, and the two take turns

### Requirement: Work that was not reached names its cause

Where the dream agent answers an operation, the reason `not-reached` SHALL name what the agent's last run on this machine met: no time left in the pass, a session that used all its time, a session that ended early for another reason, a session that ended before the item, or no run yet. It SHALL name `dream.model_budget_ms` only for work the decision model answers.

#### Scenario: The session used its time

- **WHEN** items of the dream agent wait after a session that ended at its time limit
- **THEN** the hint names `dream_agent_budget_ms` and not `dream.model_budget_ms`

#### Scenario: The decision model did not reach a question

- **WHEN** a question waits whose use the decision model enforces
- **THEN** the hint names `dream.model_budget_ms`
