# Proposal

## Why

The work that gives the source tree of Open Second Brain modules with doors has no written end. Ten rows of the module catalogue have no planned door, up to 89 files stay in the flat roots, and several hundred imports keep a recorded exception. Each of them can be read as a reason for one more change. Without a rule that says when the work is over, it goes on for as long as somebody finds one more module.

## What Changes

1. One stop rule with nine conditions. Each has a command, a figure of today and the figure expected once the planned changes are merged.
2. A verdict for each of the ten rows, and for `core/answers` if it is created: no door now for any of them, a dated look at five, none for the others.
3. A section "After the plan" in the graduation page: from then on old code moves only when a feature or a fix needs it, and only three findings open the work again, for the named row alone.
4. One review by the maintainer on 2027-03-31, which either names a row by its figures or ends the dates.
5. A list of every open end with keep, do or drop: [open-ends.md](open-ends.md).

No product file and no gate changes. Two comments of one test change, and the vault that version 2.7.0 writes is kept with its test. No command, tool, hook, setting or stored byte changes.

## What it does not claim

The rule does not say that the tree is modular throughout. One of the twenty-nine declared modules is graduated, `core/integrity`, and one cycle of four planned modules stays. The 80 percent of condition 8 count changes in files that have an owner with a contract. They do not lie behind doors: about a third of the changes below the entry units will still land outside every declared root. Nor does the rule say that commands load no more than before the work. Most load points load less, 58 of 271 load more. The design names each of these.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `module-graduation`: the end of the planned work, what may move afterwards, what opens it again, and the review.
- `module-catalogue`: the ranking orders no work after the end.

## Impact

- The rule itself takes the graduation page, the catalogue page, `CLAUDE.md`, two specifications and this folder. `coverage.py` lies in this folder as evidence and is not a tool of the repository.
- The same pull request archives the merged changes that still lay among the open ones, keeps the vault of version 2.7.0 for later tests and adds the measured test times of its complete run.
- Merges last, after every change the design lists by id and after the release that holds them.
- Reverting it changes nothing but the rule.
