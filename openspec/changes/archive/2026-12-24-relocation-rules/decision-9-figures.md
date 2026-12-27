# Decision 9 figures (tasks 0.4 and 5.5)

The budget of rule 13 is 900 seconds: half of the 30 minute timeout
of one leg. Decision 9 is final when the expected sum over the
protocols exceeds that budget on either machine.

## The last completed CI run on main

Step times of the single `verification` job before the split, in
the latest run on main, which already carries the store append
protocol (65 checks in all):

- model checks: 700 seconds
- self-test: 11 seconds
- trace rederivation: 55 seconds
- sum: 766 seconds

The run before the store append protocol landed read 701, 18 and
78 seconds (a sum of 797 seconds) over 48 checks.

## This machine

Load average during the local runs: between 8 and 15, with the 15 GiB
swap space exhausted by other tenants of the machine. Apalache
server connections dropped under that pressure.

- model checks, warm run 1: a duration sum of 378.4 seconds over
  48 checks, no mismatches
- model checks, warm run 2: a duration sum of 373.7 seconds over
  48 checks, no mismatches
- model checks, warm run 3: not reproduced. Three attempts ended
  with inconclusive checks (18, 15 and 19 of 48, the evidence
  reading "Connection dropped") and an exit of 1, so no third
  figure is recorded. The two valid sums differ by 4.7 seconds.
- self-test: 24.9 seconds in one timed run, the bad model caught
- trace rederivation: 19.8 seconds in one timed run, 49 traces agree
- sum of the three steps locally: about 421 seconds, the mean of
  the two valid model sums plus the self-test and trace times
- mean time of a check locally: about 7.8 seconds

## Protocols an open change adds

Estimates are the number of checks times the mean time of a pulse
check, each marked as an estimate:

- the store append protocol of the foundation work, 17 checks:
  its checks are counted in the CI model step above and in the
  local estimates below
- the store migration protocol of `preparatory-cuts`, 36 checks:
  an estimated 389 seconds on the CI mean of 10.8 seconds a check
  in the latest run, and an estimated 281 seconds on the local
  mean of 7.8 seconds a check
- the tier 2 protocols (secret custody, the rule lifecycle and the
  daily pass) record no check count or sum yet, so they add an
  unmeasured amount on top of the estimate above

## The verdict

On the CI figures the expected sum is already 766 plus an
estimated 389 seconds, which exceeds 900 seconds before the tier 2
protocols are counted. On the local figures the same sum is about
421 plus 133 (the store append protocol, which the local runs
predate) plus 281 seconds, about 835 seconds, under the budget
before the tier 2 protocols are counted. The restructuring of
Decision 9 is final because the CI sum exceeds the budget.

## Task 5.5: pending

Task 5.5 compares the legs of the split job with the sum of task
0.4, within the spread of three warm runs. That comparison is not
made yet, and no figure above stands for it:

- the local runs above predate the store append protocol and cover
  48 checks, while the head lists 65 checks over three protocol
  folders;
- task 0.4 has two valid warm runs of the model checks, not three,
  and one timed run each of the self-test and of the trace
  rederivation, so no spread of three runs exists to compare
  within;
- the head runs each protocol with `--only` in a leg of its own and
  rederives the traces of the store append protocol as well, which
  no run above timed;
- no CI run of the split shape exists while the change is unpushed.

The comparison needs, on the same machine and the same inventory of
protocols, three warm runs of the single-job shape and three of the
legs of the split shape (each `--only` run, the self-test and each
trace rederivation), with the totals of each shape and their spread.
Until those exist, task 5.5 stays open. The verdict above does not
depend on it: it rests on the CI step times of the last completed
run on main.
