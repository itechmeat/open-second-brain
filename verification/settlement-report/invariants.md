# Invariants of the settlement report

Each row is one sentence, its sources in `source-packet.md`, a pair of
hand-worked inputs that differ in one fact with both expected results,
its control and its witness. The checks are those of `checks.json`: the
id, then `-control` and `-witness`.

## Statuses

Every row is **modelled** and **gated** by the model checks. The tie to
the code is `tests/verification/settlement-report/interleavings.test.ts`,
which runs the real functions through every order of the steps of two
starts with a crash at every step, states the same four sentences over
what was written, and shows for each that a seeded fault breaks it. No
trace is replayed: the module that holds the code is of tier 1, which owes
no model (rule 1 of the page); this one is kept because the steps are
concurrent and a crash can fall between any two of them.

## The rows

| Id | Definition | Sentence | Sources | Control rule | Witness |
| --- | --- | --- | --- | --- | --- |
| `after-settled` | `reportAfterSettled` | A report is given only after the entry settled. | S1 | `skip-verdict` | `neverReported` |
| `once` | `reportOnce` | A settlement is reported once, and once more only for a start stopped between the report and the deletion of its claim, or for a start that outlived the age of its claim. | S2 | `mark-after` | `neverTwoLooked` |
| `not-lost` | `reportNotLost` | A settled entry whose interest was recorded and whose report nobody got keeps its interest. | S2 | `drop-first` | `neverReportedAfterCrash` |
| `only-asked` | `reportOnlyAsked` | Without the owner's setting at the staging nothing is reported. | S3 | `ask-nobody` | `neverSettledUnasked` |

## Pairs

- `after-settled`: an entry staged with consent and applied, then a start: one report. The same entry still open, then a start: none.
- `once`: one settled entry and two starts that both looked at the open interest: one report. The same with the claim replaced by a mark after the report: two.
- `not-lost`: a start stopped after its claim and before its report, then a second start: one report. The same with the interest deleted at the claim: none, and no interest left.
- `only-asked`: an entry staged with the setting on and applied: one report. The same staged with the setting off: none.
