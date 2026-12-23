# Mapping of the pulse model to the code

How the symbols of the pulse model of Open Second Brain translate into
store envelopes and how the observation of the model maps to the result
of `foldPulse`. The dictionary is complete for the fifteen rows.
`tests/verification/pulse/dictionary.ts` holds it as code, every kept
trace under `traces/` carries the envelope facts of its row and variant,
and `tests/verification/pulse/replay.ts` applies the translation below.

## Translation contract

1. Every concrete record is built with `buildRecord` from
   `src/core/store/envelope.ts`, with the envelope id, clock, device, agent
   and body of its symbol below, and must pass `verifyEnvelope(record).ok`
   before it reaches `foldPulse`. An envelope that fails, such as one with
   an uppercase device id or a body that does not match its checksum, is
   refused before the fold is called.
2. A delivery appends exactly one envelope to a reader's input; a repeat
   appends the same envelope again. A restart calls the fold again on the
   unchanged input. An advance changes only the time passed as `now`.
3. The fold is `foldPulse(input, { now })` of `src/core/pulse/fold.ts`,
   taken from the group `fold` of the door `src/core/pulse/index.ts` and
   called in process with the reader's input in arrival order and
   `now` = T plus the reader's time offset.
4. The adapter translates symbols and nothing else: it supplies no
   default, reorders nothing and leaves out no mapped field.

## Constants

| Symbol | Value |
| --- | --- |
| T | 2030-01-02T00:00:00.000Z, 1893542400000 ms |
| A, B, C | the devices `dev-a`, `dev-b`, `dev-c`, in ascending code unit order |
| W, H | the authorities `agent` and `human` |
| Agent | `agent-1` on every envelope |
| Project | key `alpha`, name `alpha`, letters `al`, origin `repository`, id `01KD0000000000000000000001` |
| Item X | id `01KE0000000000000000000001` |
| Item Y | id `01KE0000000000000000000002` |
| NULL | an explicit JSON `null` |
| Number n | the token `al` followed by n |
| Time offset t | the clock T + t ms with counter zero |

## Records

Every record carries `authority` (W unless stated) and the fields below;
every record but the project and the renumber also carries the `text`
sentence `Verification record <symbol>.`; `item` names X unless stated. A
slot j is the offset -1000 + j.

| Symbol | Envelope id | Kind | Device | Offset | Body |
| --- | --- | --- | --- | --- | --- |
| PRJ | `01KC0000000000000000000001` | `pulse-project` | A | -20000 | the project above |
| X | `01KC0000000000000000000002` | `pulse-raise` | A | -10000; slot 1 in the token rows | claim 1, kind `question`, summary Base, details NULL, waiting `continuing`, meanwhile Work, deadline NULL, key NULL, session NULL |
| Y | `01KC0000000000000000000003` | `pulse-raise` | B | slot 1 | item Y, claim 1, or 2 in `firstClaim` variant 2; the fields of X |
| U | `01KC0000000000000000000004` | `pulse-transition` `edited` | A | slot 1 | fields summary Red, details Extra |
| V | `01KC0000000000000000000005` | `pulse-transition` `edited` | B | slot 1 in `sameBoard`, slot 2 in `fieldMerge` | fields summary Blue; with details NULL in variant `clear` |
| N | `01KC0000000000000000000006` | `pulse-transition` `edited` | A | slot 1 | fields kind `notice`, waiting NULL, meanwhile NULL |
| M | `01KC0000000000000000000007` | `pulse-transition` `edited` | B | slot 2 | fields meanwhile Later |
| P | `01KC0000000000000000000008` | `pulse-transition` `answered` | A | slot 1; slot 2 in `afterAnswer` | answer Yes, authority H |
| Q | `01KC0000000000000000000009` | `pulse-transition` `answered` | B | slot 2; slot 3 in `answerRound` | answer Yes, authority H |
| D | `01KC0000000000000000000010` | `pulse-transition` `closed` | A | slot 1; slot 2 in `archiveWinner`; offset 2 in `archiveSuperseded` | authority H, ref `01KF0000000000000000000001`, round 1, answer Done, keep_until 2030-01-03, checkpoint NULL, sees NULL |
| F | `01KC0000000000000000000011` | `pulse-transition` `withdrawn` | C | slot 2 in `closeRank` and `reopenOnce`, slot 3 in `afterAnswer` and `roundFence`, slot 4 in `latestSeen` | authority W or H by variant, ref `01KF0000000000000000000002`, round 1, answer Stop, keep_until 2030-01-02, checkpoint NULL, sees NULL, or the envelope id of P or Q as stated |
| G | `01KC0000000000000000000012` | `pulse-transition` `closed` | B | slot 3 | ref `01KF0000000000000000000003`, round 1, answer Seen, keep_until 2030-01-02, checkpoint NULL, sees the envelope id of Q |
| L | `01KC0000000000000000000013` | `pulse-transition` `reopened` | A | slot 3 in `reopenOnce`, slot 2 in `roundFence` and `answerRound` | closes the ref of D, or of F in `reopenOnce` variant F; reason First, waiting NULL, meanwhile NULL |
| K | `01KC0000000000000000000014` | `pulse-transition` `reopened` | B | slot 4 | closes the ref of D, reason Second, waiting NULL, meanwhile NULL |
| E | `01KC0000000000000000000015` | `pulse-transition` `withdrawn` | C | slot 1 | ref `01KF0000000000000000000004`, round 1, answer NULL, keep_until 2030-01-01, checkpoint NULL, sees NULL |
| Z | `01KC0000000000000000000016` | `pulse-archive-2` | C | 1 | round 1, reason `retention`, closes the ref of E |
| R | `01KC0000000000000000000017` | `pulse-renumber` | C | slot 3 | item Y, claim 2 |

## Observation

The model observes a reader's board as items X and Y, the rejected records
and the owed archives. Each maps to the fold's result as follows.

| Model | `foldPulse` result |
| --- | --- |
| item present | `items` holds the item's id; absent otherwise |
| `number` | `number`, translated by the token rule |
| `displaced` | `displaced` |
| `was`, `wasUntil` | `was` (a token or null) and `wasUntil` (T plus the offset, or null) |
| `round`, `state`, `reopenReason` | `round`, `state`, `reopenReason` |
| `archived`, `archiveRecorded` | `archived`, `archiveRecorded` |
| `stored`, `fields` | `stored` and `fields`, field by field, nulls included |
| `close` | `close`: null, or the winning close's `ref`, `state`, `authority`, `answer`, `keepUntil`, `checkpoint`, `replacedBy`, `at` and `device` from its symbol |
| `answers` | `answers` in order: each entry's `id` (the envelope id of its symbol), `round`, and the `text`, `authority`, `at` and `device` of its symbol |
| `rejected` | `rejected` in order: each entry's `id` and `kind`; the reason is prose and is not compared |
| `due` | `dueArchives` in order: `item`, `round`, `reason` `retention` and `closes`, the ref of the close's symbol |

The model's projection holds the item, number and field values as
symbols; the translation above turns each into the concrete value the
fold returns, so a fold that returns another close, answer, time or
device than its symbol's differs from the translated observation.

## Reproduction

Run the checks of the protocol with the pinned tools on Linux, Java 17 or
newer and an isolated `QUINT_HOME`, as `verification/README.md` describes:

```sh
bun run verify:models --only pulse --json
```

Rederive every kept trace on Quint's TypeScript simulator and compare it
with the committed one, or write the traces into a fresh directory:

```sh
bun tests/verification/pulse/traces.ts --check
bun tests/verification/pulse/traces.ts --out <empty dir>
```

Prove every seeded fault against its own row (an isolated copy of
`src/core/pulse/fold.ts` per patch, no file of the checkout changed):

```sh
bun tests/verification/pulse/faults.ts
```

One check by hand, from an empty directory:

```sh
quint verify <repo>/verification/pulse/rows/closeRank.qnt --main closeRankModel \
  --invariant closeRank --max-steps 4 --apalache-version 0.62.4
```
