# Decisions of the settlement report model

## Boundary

Inside the model are one staged entry of the review queue, the interest
file its staging writes when the owner asked for reports, two session
starts of the agent on that device, the claim of the file by rename, the
report, the deletion of the claim and the return of a claim that is older
than any start may live. The review queue, the decision ledger, its sync between devices
and the rendering of the line are environment: the model takes the verdict
as known to a start once the entry settled. A row that syncs late is a
later settlement to the start that reads it.

Out of the model: the match of an interest with the verdict on its own
entry where an id is used twice, the end of an interest after 90 days without a verdict
and the limit of three reports a start, which leave a file untouched or
remove one that never got a verdict; all three are example tests.

## The environment

- A start can stop at any step after it looked (`crash`): the host kills a
  hook at its time limit.
- A holder can outlive the age of its claim (`misjudge`): a start is
  stopped by its host long before, but a machine can sleep between two
  steps. The model allows it once. It can repeat a report and never loses
  one, which is the side the requirement chooses.

There is no progress or fairness assumption: every property is a safety
property, reported as no violation up to the bound.

## Bound

One entry, two starts, one crash, one wrong judgement, ten steps. The
longest situation a witness asks for, a crash between claim and report
followed by a report of the second start, takes nine.

## One file with a rule parameter

The controls import the ordinary machine with one rule weakened by name,
as the sample does with its flag, so a control differs from the model in
that rule and in nothing else.
