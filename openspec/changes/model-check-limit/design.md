# Design: room for the slowest model check on a slow machine

## Context

Rule 7 of `docs/verification.md` names raising a timeout as a contract
change. Rule 13 bounds the warm time of one protocol's model checks and
of its trace rederivation by half of the timeout of the leg that runs
them, 900 seconds for a leg of 30 minutes, and names the three
escalations of `pulse-verification-pilot`; that change kept
`CHECK_TIMEOUT_MS` at 180 seconds because the escalations were about the
sum of the leg, not about one check. The failure here is one check that
needs longer on a slow machine, not a leg that grew.

## Goals / Non-Goals

**Goals:**

- `mergeOnce` ends `PASS` on a slow machine when the model is sound.
- What is proved stays the same: the same bound, model, traces, faults
  and verdict rules.
- The budget of rule 13 holds with the new limit.

**Non-Goals:**

- Lowering a bound, splitting the model, adding a retry or letting a
  timeout pass the gate.
- Changing the timeouts of the fault gate, the trace tool or the
  workflow.

## Decisions

1. **One limit for every check, raised to 360 seconds.** The default
   form. The limit is one constant that every check already shares, so
   the change is one number, and the runner, its validation and its
   tests stay as they are.
2. **Not a limit declared per check in `checks.json`.** The rules do not
   ask for it: rule 13 bounds the sum of a protocol, not one check, and
   rule 12 lets `checks.json` name a file per check for the budget, not
   a time. A per-check field would add an optional field to two field
   sets, a validation rule and a test, to keep every check at a value
   that is the default anyway. It becomes the cleaner form when a check needs
   a limit that is not the shared one, or when the shared limit has to
   drop.
3. **The budget holds by estimate.** On the measured run the leg took 648
   seconds with `mergeOnce` stopped at 180 seconds and the trace
   rederivation skipped. If the check uses the whole new limit and every
   other check keeps its measured time, the model checks end by 648 - 180
   + 360 = 828 seconds; with the rederivation, 22 seconds on the
   development machine, that is about 850 seconds, under the 900 seconds
   of rule 13. The limit is a ceiling, not a duration.
4. **The timeout keeps its meaning.** `wordOf` gives `INCONCLUSIVE` for
   a stopped checker, the run exits 1 and names the check, and the
   runner starts no check twice. The tests of that stay as they are.

## Risks / Trade-offs

- A check that really hangs now stops after six minutes instead of
  three, so such a run fails later. That is the cost of the room; the
  gate still fails.
- A second slow check could bring the leg over its budget. Then rule 13
  applies as before: the sum is recorded, and an overrun fails the
  acceptance of the change that adds or alters the checks.
