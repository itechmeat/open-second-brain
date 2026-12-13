# Brainstorm

## Problem

Turn the breach records the boundaries program already produces into a ratchet: a change that adds a breach fails, a change that removes one makes the recorded list smaller, and the list can never be made larger again, by a program or by hand. The data must survive many parallel pull requests that each remove a few entries.

## Related work

1. `scripts/module-boundaries.ts` with `scripts/boundaries/` builds the graph and returns, from `collectBreaches(graph, policy)`, one sorted record per breach of L1, L4, L5, D2, Y2, C2 and C3 in the two shapes rule B1 names. `partitionUnit` files live records. Stored entries need path-only derivation because their targets can disappear.
2. `scripts/link-ratchet.ts` is the precedent for a ratchet with a `--check` form run in CI. It keeps one number; a number cannot say which breach is new.
3. `docs/module-catalogue.json` lists the planned modules with their layers, the units that feed them and the flat-root groups. It is the reviewed decision about which code is host code.
4. `bun run catalog:check` is the precedent for a check that runs both in the `validate-static` job and in the pre-commit hook.

## Doubts

1. A program that sees one tree cannot tell an entry that was added by hand from one that was recorded at the first baseline. Without a second tree the "only shrinks" half of B1 is not enforced, and the cheapest way to turn a red gate green is to add a line.
2. One baseline file for the whole tree would be edited by every pull request that removes a breach. One file per unit spreads the edits, but two flat roots hold most entries and will still be edited often.
3. A JSON array is not merge-friendly: removing the last element changes the line before it, and the formatter of the repository reflows `.json` files.
4. A relocation moves a file, and B1 says its entries follow it. A check that compares entries by identity would call every moved entry new.
5. When the first baseline is made in a branch and `main` moves before the merge, breaches that other pull requests added meanwhile have no entry.
6. Whether host code is a separate policy file or is derived from the catalogue. A second file is a second authority for one fact.
7. The pre-commit hook pays the run time of the program on every commit, about three seconds today.

## Approaches considered

1. **One count per rule, as the link ratchet does.** Small, but a change can remove one breach and add another. Rejected: B1 identifies breaches.
2. **Per-unit JSON arrays.** Rejected for doubt 3.
3. **Per-unit files of one JSON object per line (`.jsonl`), sorted.** A removal is the deletion of one line, the formatter does not touch the extension, and any conflict is resolved by keeping the lines of both sides and running the update. Chosen.
4. **Trusting review to see added lines.** Rejected for doubt 1.
5. **A comparison with a base tree named by a git ref.** The gate reads the baseline of the base and the list of paths of the base, and fails on an entry the base lacks. Entries that follow a moved file are recognised from the two path lists alone, with no rename detection. Chosen.
6. **A separate initialisation form.** A form that adds entries can be run twice. Rejected in favour of a tracked record of recording moments: the update records every breach of a rule only while that rule has no line in `boundaries/recorded.txt`, and the comparison with the base refuses an added entry of a rule the base has a line for.
7. **A policy file for host paths.** Rejected in favour of reading `docs/module-catalogue.json`: one authority.

## Decision

Tracked data under `boundaries/`: `recorded.txt` names the recording moments that have happened, and `baseline/<unit>.jsonl` holds the entries of one unit, sorted, one per line. `--check` fails on a breach without an entry, on an entry without a breach, on a file that is not in the form the program writes, and, with `--base`, on an entry the base lacks unless it follows a moved file. `--update` rewrites the files and can only remove, apart from the first recording of a rule and from entries that follow a moved file. Host code for C2 and C3 is derived from the catalogue. CI passes the first parent of the checked-out commit as the base; the pre-commit hook passes `HEAD`.

## Rejected

1. A count per rule: it lets a breach be swapped.
2. JSON arrays and one file for the tree: conflicts and formatter churn.
3. A form that initialises: it can be run again.
4. A policy file of host paths: a second authority beside the catalogue.
5. Rename detection by git: it is a heuristic over content, and the two path lists decide the same question exactly.
6. Gating cycles or new dependencies between units: the conventions bind undeclared code by the rules listed above and by no other.
7. A line in `CHANGELOG.md`: nothing a user can observe changes.
