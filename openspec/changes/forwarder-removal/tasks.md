# Tasks

One pull request. All of it waits for the changes named in the proposal.

## Rules

1. No behaviour changes, and no file moves.
2. A load point that gains a file stops the slice, and no pin is raised.
3. No generated file and no baseline is edited by hand.

## 1. Before

- [x] 1.1 On the merged base, save the loads and run the preview of the rewrite with its scope list. It proposes nothing.
- [ ] 1.2 Take the removal set with the check of open pull requests. Open: the removal set is taken; the open pull request that imports ten of the paths was not looked up again, so those paths stay with their rows.

## 2. Removal

- [x] 2.1 Remove the drained files, the forwards in files that stay, and the barrel.
- [ ] 2.2 Failing first: the register test on a forwarding file without a row, and on a forward beside real code. Then the register: removed paths go, the three that stay get their measured reasons. Open: the test asks for a row for every path the `doors` command lists, 27 today. About 80 files that forward names of other doors or of their own module have none, so the requirement "Only named forwarding paths remain" is not met.
- [x] 2.3 Remove the catalogue groups and inventory rows that named only removed files.

## 3. Format names

- [x] 3.1 Move the declarations as Decision 2 says and remove the exception for `constants.ts`. The contract page names the one that stays.
- [x] 3.2 The reach test: a point with only a setting key loads no file of the engine.

## 4. Owners

- [x] 4.1 Failing first: a test that every flat-root file has an owner.
- [x] 4.2 The row `core/answers` in both catalogue forms, the bound of 40 in the check, and the groups of `owners.md`.
- [x] 4.3 The condition texts and the `allow` lists the gate asks for; then the records by their commands.
- [x] 4.4 The cycle test passes without a new record, and the cycle has its four members.

## 5. Acceptance

- [x] 5.1 The changelog lists the removed paths and the three restart steps.
- [x] 5.2 The raw comparison of loads reports no added file. Type check, lint, format, `boundaries:check`, `catalog:check`, the package list and the OpenClaw bundle.
- [x] 5.3 The upgrade from every released store, the golden store, the surface snapshots, and the whole suite once in its shards.
- [ ] 5.4 Archive this change in the same pull request. Open until 1.2 and 2.2 are done.
