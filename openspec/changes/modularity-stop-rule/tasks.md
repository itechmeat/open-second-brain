# Tasks

Two pull requests, the last of the planned work. Documents only. Section 1 is the first, the rest the second.

## 1. Before anything is written

- [ ] 1.1 Every change listed under "The changes of the plan" in Decision 7 is merged, and a release that holds them is out. If one is not, stop here.
- [ ] 1.2 Bring the delta of `claims-light-door` up to date. Then archive the 13 merged changes of the plan, those of the first list that are not archived yet, and the 29 others of [open-ends.md](open-ends.md), with `openspec archive <id> --yes` in the order in which they reached `main`. The tool refuses four of the 29 today; each is repaired or left with its reason. In the scratch copy 21 more specifications failed the strict check afterwards: 11 have the placeholder the tool writes as a purpose, and 75 more requirements are longer than 500 characters. Write each purpose and split each long requirement without changing what it demands. Tick or strike each open box with a word on what happened. Then `openspec validate --specs` passes, and `--strict` names no specification it did not name before. This is a pull request of its own.
- [ ] 1.3 Every id of the plan lies under `openspec/changes/archive`.
- [ ] 1.4 Go through [open-ends.md](open-ends.md): each line marked "Do" is done; each line marked "Keep" is recorded where the table says.

## 2. The check

- [ ] 2.1 On the released commit run the commands of conditions 1 to 7 and write every figure into `check.md`. `verify:models` needs Java 17 or newer and the checker in `QUINT_HOME`, which the first run downloads. For condition 5 count the lines of `boundaries/callers/reasons.jsonl` in the commit that added it, `git log --diff-filter=A --format=%H -- boundaries/callers/reasons.jsonl`.
- [ ] 2.2 Run `coverage.py` with the two instants of Decision 2 on that tree and state the commit count and both shares, by owner and by declared root. Lower the strict floor only by the rows condition 4 excuses. Run it again for the 90 days before that day and print the result beside it.
- [ ] 2.3 State the release and its whole-suite run.
- [ ] 2.4 Write "holds" or "does not hold" for each condition. If one does not hold, the pull request is not opened; the cause is repaired in the change it belongs to.
- [ ] 2.5 Compare each expected figure with the measured one and give the reason of each difference.
- [ ] 2.6 The maintainer confirms condition 9 in the pull request.

## 3. The pages

- [ ] 3.1 The graduation page gains the section "After the plan" with the rules of Decision 5, the findings of Decision 6, the date and the question of the review, the table of Decision 3 with the figures of that day, with `core/answers` if the row exists and with each row condition 4 excuses, and the table of the flat files, read from the tree on that day. Its admission of a substantive batch and of a mechanical wave names a finding of Decision 6 as the first condition.
- [ ] 3.2 The catalogue page states that its ranking orders no work after the end.
- [ ] 3.3 `CLAUDE.md`, section "Module conventions": one sentence that points to "After the plan".
- [ ] 3.4 Delete the folder of `feeder-file-move` with `git rm -r openspec/changes/feeder-file-move`. It is not archived, because it was not carried out.

## 4. Acceptance

- [ ] 4.1 `openspec validate --strict`, format, both path checks, the two language tests, `boundaries:check`, `boundaries:catalogue`, `catalog:check` and the tests that read the two pages pass: `tests/contract/relocation-rules.test.ts`, `tests/contract/module-pages.test.ts` and `tests/scripts/relocation-tool-contract.test.ts`.
- [ ] 4.2 No file under `src/`, `hooks/`, `plugins/`, `scripts/` or `tests/` differs from the base, apart from two comments in `tests/core/view/pulse-page.test.ts` that quote the title of a requirement.
- [ ] 4.3 The changelog, the version by its command, and this change archived with `check.md` in the same pull request.

## 5. The review, no part of this pull request

On 2027-03-31 the maintainer answers the two questions of Decision 6. The answer is one edit of the table in the graduation page.
