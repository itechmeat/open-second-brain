# Independent review

## Reviewers

Two agents, each of a different model family than the author, read-only and independent of each other. Each read both versions of all artifacts and checked them against the code. In round 1 the numbers with N are reviewer 1's and those with A reviewer 2's; in round 2 those with C are reviewer 1's and those with B reviewer 2's.

## Round 1

Both answered with objections. Each was checked against the code before it was answered.

| No. | Objection | Answer |
|---|---|---|
| N1 | A rule's own label makes its project known, so an invented name hides the rule; aliases and ambiguity are lost | Accepted: a table of names grouped by project, from project records and topic scopes only (D13) |
| N2 | The server texts pass the cut of 4,096 characters, `catalog` is missing, a description cap would break | Accepted: measured sums for all three scopes, longest 4,095; the cap stays (D11). The objection counted a purpose of 200 characters, the code cuts at 110 |
| N3 | The audit after a compaction still writes the shared note; clearing ignores authority and partition | Accepted: the audit uses the project's note; a clear names partition and record and respects authority (D14). The clear was removed in round 2 (B2) |
| N4 | A profile in the machine config undoes the child's tool list; a registered window cannot express it | Accepted: only the launch wins, through an explicit window (D8) |
| N5 | The fallback for a gone parent lacks three facts it needs | Accepted: removed; the launcher's duty stays and the gaps are documented (D16) |
| N6 | Two existing requirements contradict the child's exemption; eight hooks do not know the role | Accepted: both are modified, every hook is named, with those that must not leave (D8) |
| N7 | What 2.7.1 does with an unknown outbox entry is known already; a private answer is routed, not refused | Accepted: envelope version 2 for this entry; private routing as today (D6.5) |
| N8 | New behaviour cannot pass on the baseline; no scenario covers the texts of a change; two wrong paths | Accepted: classes, L22, the path of the package list. The second path no longer matters, because the flag it carried is gone (D4, D11) |
| N9 | Four mismatches with the code: the Windows search, the ledger reader, the pinned wire keys, the decision actions | Accepted: tasks 8.3, 10.3, 21.1, 28.1 |
| A1 | Without the writer server an agent learns no pulse rule | Accepted: core and guards in both texts, all three reply forms included; scenario L21 (D11) |
| A2 | Foreign notes are found by search, also on 2.7.1 | Changed: no hook and no automatic recall carries a note's text to another project, the one open path is closed, and a hit names its project. Declined that an explicit search may not find it: it finds every kind of record of every project today. 2.7.1 can inject the kind's name only (D14) |
| A3 | Two repositories of one name share a note; a machine not on the store delivers one note to all | Accepted: an origin in the record; such a machine takes no new note (D14) |
| A4 | Assigning the old note can give it to two projects or lose it | Accepted: no assignment; show, a normal write, and a clear against the observed record (D14). The clear was removed in round 2 (B2) |
| A5 | As N1, and an incomplete read can hide a second match | Accepted: only one match on a complete read leaves a rule out (D13) |
| A6 | A filtered fallback copy reaches another project; filtering after the budget loses rules | Accepted: choice before budget, the copy is bound to its receiver (D13) |
| A7 | As N8: the baseline must pass what it cannot do | Accepted: scenarios are classed first (D4, D5) |
| A8 | As N5: remove the fallback, state the launcher's duty | Accepted (D16) |
| A9 | A blank variable means "ask the config"; an early leave makes another hook wait | Accepted: every doubt starts the hook; producer and consumer share the test (D6.2, D8) |
| A10 | A read back by one hour misses records after a clock was set back | Accepted: a memory bound to a verified prefix, independent of order (D6.4) |
| A11 | Equal answers collapse; an older worker sets the entry aside; the digest file can be stale | Accepted: identity per turn, newer envelope, the digest from the same memory (D6.4, D6.5) |
| A12 | A write of ended predecessors alone is a false record; duplicates escape; `lines` must stay | Accepted: such a write answers `already_recorded`, all predecessors are checked first, the answer keeps its form (D12, D15) |
| A13 | The largest charge seen bounds nothing; isolation is checked too late | Accepted: a ceiling per session the host enforces, reserved before the launch; isolation before the start (D3) |
| A14 | The Stop hooks were off in the pilot; the rule for fresh rounds is undefined | Accepted: hooks as in production, sample, threshold, missing results and precedence are stated (D4, D5) |
| A15 | Wrong path, bridge without a folder, Hermes reads one field, missing registration of the release | Accepted: tasks 1.1, 26.1, 26.3, 27.7, 30.1, and the deltas of `pulse-owner-asks` and `agent-context` |

On the questions put to both:

| Question | Reviewer 1 | Reviewer 2 | Decision |
|---|---|---|---|
| One guard run for several cuts | yes, by receiver | yes, by receiver | declined: a loss could not be traced to a cut, and the cost is approved. The false alarms are met by the rule of D5 |
| Which tools are deferred | three, after a probe | two | two; the probe was run |
| Where the duties stand when the writer server is missing | behind a call | core and guards in both | core and guards in both |
| The benchmark as a pull request of its own | consider it | one pull request | one pull request and one release |
| Leave out the ledger, outbox and digest work | no | unless proven | kept, with a mechanism that depends on no order and no clock |

## Round 2

Reviewer 1 answered with consensus and three small points, reviewer 2 with five open objections. Both accept the position on search: an explicit search finds the notes of every project, and nothing carries a note's text into another project by itself.

| No. | Point | Answer |
|---|---|---|
| B1 | Two ports, or two cases of a path, give one origin to unrelated repositories | Accepted: port and case of the path count, only the host's case and a default port do not; an ambiguous remote neither gets nor takes a note (D14) |
| B2 | A clear of the old note can remove a newer one of another machine | Accepted, with less: no command clears the old note and no start text names it. The proposed dismissal is declined: 2.7.1, which alone delivers the note, would ignore it (D14) |
| B3 | A remembered prefix hides that a body outside the shard was lost | Accepted: such a prefix is not reused. That is rare, so the digest part stays (D6.4) |
| B4 | A cut is judged by what a later cut builds; a new behaviour has no threshold after a confirmation | Accepted: three checks for L18, seeds fixed for section 25, at least 18 of 20 and 19 for the pulse (D4, D5) |
| B5, C1 | The sentence on `change_text` is demanded of the core and stands in the tail | Accepted: tail, or the description of the field. The second quotation of the scenario stood nowhere in the code and is replaced (`pulse-board`, 24.3) |
| C2 | How the board is shown stands in the parameter descriptions, not in the answers | Accepted (D11, `board-capture`, 24.4) |
| C3 | A failure of the base alone must not start a confirmation | Accepted (D5, `internal-benchmark`); the figures of D5 rest on this rule already |
| Notes | End date in the search, delta of `board-capture` when section 23 falls, false alarms over eleven scenarios, authority of a clear | Accepted: tasks 27.8 and 23.2, D5. The last falls with the clear |

## Round 3

Both reviewers and the author's side read the same third version. Both answered with consensus, found every point of round 2 resolved and named no new objection. Both accept that no command of this version clears the old shared note.

Hints for the implementation, none of them a change of the text:

1. The hash of an origin treats the leading slash alike in the two forms of a remote, `host:Org/Api.git` and `https://host/Org/Api.git`, and keeps the case of the path (27.1).
2. Where the documents name the command that clears the old note, "2.7.1 only" stands right beside it: in this version the same operation clears the note of the project (31.5).

## After the baseline, 2026-12-30

Eight rounds of 2.7.1, with the text and without it, showed two places where the plan was wrong.

| Measured | What follows |
|---|---|
| Every check of L18 also fails when the child tries to write the board. The child tried in all eight rounds, because the servers' text asks for it until section 16 | L18 is judged once, after section 16, against the build before section 14. Section 14 is guarded by L14 and its tests, section 15 by its tests. The check, its hash and the baseline stay as they are (D4, 14.5, 15.5, 16.3) |
| L12 passes 8 of 8 without the text: the question check at the end of a turn, off in the prototype and on in production, steps in. L15 passes 6 of 8 without it | The figures of D4 are those of the baseline. L12 stays as a check of the way to the board, and no section relies on it alone. Sections 18, 23 and 24 name it; each also names a scenario that fails without the text: L11 in 18, L2 and L16 in 23, L2, L16, L21 and L22 in 24. In section 18 L11 judges the rules in the text and not the reporting line, which its tests hold |

## After sections 14 to 17, 2026-12-30

| Built | What follows |
|---|---|
| The board may not import the role module: Y2 and the layers of `docs/module-conventions.md` forbid it | `src/core/pulse/handler.ts` keeps its own function, and a test holds both to the same answers (14.1) |
| `internal-benchmark` still let the check of the start text judge its cut alone | In line with rule 3 of D4: all checks of L18 are judged once, after the last of the three sections |
| A token line in a child's prompt was answered with the order to record the answer on the board | The answer may name the item, because the prompt did; it asks for the answer in the child's report and for no write (`pulse-session`) |

## After sections 18 to 22, 2026-12-31

| Built | What follows |
|---|---|
| A subagent gets the reporting line only where the store opens and the prompt memory is not deferred; the fallback after a tool call has none. This is the released behaviour, and the text said the line is always there | The requirement names the three cases (`delegated-sessions`, `pulse-session`) |

## Known limits

1. Without a clear, the old note stays findable by an explicit search once no machine runs the earlier version any more.
2. The full server's text ends four characters before the cut in the longest case.

## Verdict

No objection is open.

Ready for implementation: yes
