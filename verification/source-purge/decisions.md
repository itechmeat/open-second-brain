# Decisions of the folder forget model

The choices of the folder forget model of Open Second Brain and why they were
made. The rules are those of [the verification rules](../../docs/verification.md);
the design is the change `restore-and-forget-folders`, decisions 6 to 8.

## Boundary

Inside the model are one folder, the entries made from its files, the preview,
the confirmation that names it, and three appends of the removal: the entries of
the shared partition, those of the private one, and the rule. The
entries are the page of a file, which is written anew when the file is taken in
again and is then another entry, in the shared partition; a signal in the private
one; the rule that rests on it; and a shared signal that arrives later. The
environment is every other process: it adds, replaces or removes an entry at any step, also between
two appends, and ends the process of the forget at any step. The one who types
the commands may name an old preview, also after a crash.

The hash of a preview is modelled as the set it was made from. That two sets have
two hashes is the claim of the hash and not of this model.

## The limit

The entries are looked up again inside the write, and the model takes this look
and the append that follows it as one step. The two are not one for another
process: an entry that is replaced in the milliseconds between them is removed
in its new form. The witness `replacedBehindTraceUnreached` shows the wider span,
from the second trace to the write, in which a recovery point is made: an entry
replaced there stays.

## Outside the model

1. What belongs to the folder and why an entry stays. The scenario tests and the
   property in `tests/core/brain/source-scope.test.ts` hold it.
2. The rows of the manifest and the originals. They are part of the hash and go
   after the entries; the same tests hold them.
3. The archived texts. One goes before the last page that cites it, in the store in
   an append of its own before the first of the model. A process that dies in
   between leaves the page, and the next preview names it.
4. The partition of a rule. The model has one shared rule. A folder can have rules
   in both partitions, and their step then writes two appends, `shared` first; a
   process that dies in between leaves the private rules whole, and the next preview
   holds them.
5. Other machines. An entry that has not arrived is an entry that comes later,
   and the next preview shows it.
6. An append that fails and lets its process live. Unlike after a crash the forget
   goes on: a rule still goes when all its signals went, and stays where one of
   them did. The command names what is left:
   `tests/core/brain/source-cleanup-batch.test.ts`.
7. A part of the store that cannot be read. The confirmation is refused before it
   compares anything.
8. How a preview finds a rule whose signals went before a stop. It reads the
   records of the removed signals, which a compaction takes away: a rule left by a
   stop and previewed only after a compaction is not found. Where pages are files
   nothing tells of a removed signal, and such a rule is not found either. The
   forget of one source reads no such records and never finds one.

## State and observations

`entries` is what a reader finds. An entry with records in both partitions is gone
for every reader once its shared removal is written, so no state between whole and
removed is modelled. `shown` is the preview, `plan` what the second trace found, `confirmed` the preview of the latest accepted confirmation
and `wiped` what that confirmation removed: raw facts recorded at the step.
`arrived`, `others` and `removed` are the record of what happened to the entries;
`rest` is computed from them and not from `entries`, so that a preview is
compared with the history. No guard reads these three, except that an entry
arrives only once. `phase` and `up` are the process. `stopped` is history for a
witness.

## Guided export

The machine is parameterized by `guided` and `SCHEDULE`. The ordinary model and
the control take `guided = false` with an empty schedule. The trace export takes
`guided = true` with one named schedule, which narrows the choice of the next
action and leaves every guard and rule unchanged. No action has a choice of its
own. The declaration `const guided: bool` and the instance bindings name the
parameter; every use of it is one of two forms, which
`tests/verification/source-purge/guided.ts` checks:

1. a branch conjunct `not(guided) or SCHEDULE[idx].act == "<name>"`;
2. the index update `idx' = if (guided) idx + 1 else idx`.

The trace tool is the one in the rule-lifecycle test folder.

## Conformance, properties and seeded faults

`tests/verification/source-purge/` replays every kept trace on a device
(`mapping.md`), draws histories from a fixed seed and holds the invariant after
every action, with a counter for each situation a history must reach, and stages
one patch that leaves out the comparison with the hash: the property then reports
the wrong result of the row, `removed-what-the-preview-did-not-hold`.

## Model layout

`model.qnt` holds the constants and the one machine with its invariant and
witnesses; `controls.qnt` holds the negative control, the same machine with one
weakened rule: `SKIP_COMPARE` lets the confirmation remove what it finds without
comparing it with the preview. A set of entries is a record of five booleans,
because sets that grow with every step cost the checker minutes.

## Bounds and assumptions

The table is held to `checks.json` by the protocol's checks: one row per
invariant id with that id's `maxSteps`. The longest story of the sources, a
preview, a confirmation that stops behind the signals, and a new preview with its
whole confirmation, takes eleven steps.

| Id | Folders | Entries | Confirmations | Environment actions | Crashes | Partitions | maxSteps | Assumptions |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| purgeMatches | 1 | 5 | any within the bound | arrive, take in, leave | any within the bound | 2 | 11 | One append is atomic, together with the look before it; a hash tells two sets apart |

A step is one of `preview`, `confirm`, `appendShared`, `appendPrivate`,
`appendRules`, `arrive`, `takeIn`, `leave`, `crash` or `restart`.
