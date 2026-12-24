# Tasks

One pull request. All of it waits for the changes named in the proposal.

## Rules

1. No behaviour changes: same answers, same refusals, same order of effects.
2. No load point and no route loads more files than `loads-before.json` says. A caller that passes a ceiling is dropped. No pin is raised, and that file is never edited.
3. `accepted-loads.json` names only files that importing a door loads.
4. A caller passes the same reach, trust, lane and privacy as before. A group that would fill one with a default is not used.
5. No new forwarding file, and no second declaration of a class or a rule.

## 1. Before

- [x] 1.1 Check `loads-before.json`, written by `import-path-rewrite`: measure the parent of the rewrite commit again and compare, if it can still be fetched. Add the numbers of the routes of the callers from the same revision, or from the parent of the merged change when only that is left.
- [x] 1.2 Failing first: the comparison of loads refuses a point and a route above its number, and a point without a number that grows.
- [x] 1.3 On the merged base, save the loads and list the caller edges of the baseline by module.
- [x] 1.4 Run the type check on a scratch copy with every edge turned to its door. The errors are the exact list of missing names. Correct [names.md](names.md).
- [x] 1.5 Compute the room of each route with the real files behind each door, and mark each edge as fitting or staying. State the number beside the forecast.

## 2. Per module, in the order of the design

- [x] 2.1 Failing first: a contract test that takes each new name through the door, and for a name with a condition a test of that condition.
- [x] 2.2 Add the names to the door or a group, with the contract page.
- [x] 2.3 Move every import of a type to the door, since it loads nothing.
- [x] 2.4 Move the other callers that fit: when no load point and no route passes its ceiling.
- [x] 2.5 Compare numbers and sets. Undo the callers whose route passes. Write the accepted door files.
- [x] 2.6 Run the tests of the module, of the commands, tools and hooks concerned.

The modules: rules, policy, decision model, pulse, upkeep, secrets, claims, view, dream, sessions, serving, topics, search, board, install.

## 3. Records

- [x] 3.1 The baseline by its update.
- [x] 3.2 Failing first: the form of `boundaries/callers/reasons.jsonl`, a stale line, an unknown reason, and the counts in the report.
- [x] 3.3 A line for every inner edge of a caller that stays, those of earlier declarations included.

## 4. Acceptance

- [x] 4.1 The comparison with `loads-before.json` has no finding, and neither has the comparison of the sets with `accepted-loads.json`.
- [ ] 4.2 One command, one tool and one hook that moved are started, and the files they really load are counted on both trees. The number is not higher than before the rewrite. Done for the hooks: 74 of 76 cases on both trees, 12 lower, 62 the same, none higher. The two cases of the recall hook with the injection on rarely end under the frozen clock of the count, on either tree, and are not counted. Commands and tools were started on this tree alone and stay within the figures the tests recorded before.
- [x] 4.3 The snapshots of the command surface, the tool surface and the stored data are unchanged.
- [ ] 4.4 Answers of the changed commands and tools are the same bytes as on the base, taken on one scratch store on each side. Not done: only the hooks were compared so. For commands and tools the existing tests are the evidence.
- [x] 4.5 The report shows fewer inner edges for each caller that had room, and none without a reason. The pull request names the numbers before and after.
- [ ] 4.6 The full gate and the whole suite, the changelog, the version by its command, and this change archived in the same pull request.
