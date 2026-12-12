# Tasks: modularity conventions

Work in order, one section at a time. Before a section, read its part of
`design.md` and the spec requirement it names. Tick each box (`- [x]`) as
soon as it is done.

This change writes documentation only. There is no behaviour to test
first; the checks of sections 3 and 5 stand in for tests.

## Rules

1. Everything needed is in this change's `proposal.md`, `brainstorm.md`, `design.md` and the spec delta.
2. Change exactly four files: `docs/module-conventions.md` (new), `docs/README.md`, `docs/architecture.md`, `CLAUDE.md`. No file under `src/`, `tests/`, `scripts/`, `.github/`, `hooks/`, `plugins/` or `skills/` changes, and neither does `package.json`, `CHANGELOG.md` or any manifest.
3. English only, no exclamation marks, the product name written "Open Second Brain" in full, no commit hashes. No version bump and no changelog entry (design Decision 7).
4. The document states rules; it lists no modules and does not describe how work is organised (design Decision 6).
5. The rule ids and kinds of design Decision 5 are fixed. Do not renumber, merge, split or drop a rule, and do not number the unnumbered guidance. Wording may be tightened. If a rule cannot be stated as written because a fact in `design.md` does not match the tree, keep the id, take the smallest deviation and list it in the summary.

## 0. Preconditions

- [ ] 0.1 Read `CLAUDE.md`, `openspec/project.md`, then this change's `proposal.md`, `brainstorm.md`, the spec delta and `design.md`.
- [ ] 0.2 Confirm that `docs/module-conventions.md` and `docs/modules/` do not exist. Run `bun test tests/docs --timeout 30000` and note the counts.
- [ ] 0.3 Check the facts of `design.md` "Context" items 1 to 4, 6 and 8 to 10 against the tree (`package.json` `files`, the top directories of `src/`, `tsconfig.json`, where installers and hooks live, the "Layers" heading of `docs/architecture.md`, the "Contribute" section of `docs/README.md`). Note any mismatch for the summary.

## 1. The document (spec: every requirement except "One tracked conventions document")

- [ ] 1.1 Create `docs/module-conventions.md` with the sections of design Decision 2 item 1, in that order.
- [ ] 1.2 "Status and reach" and "Vocabulary" (design Decisions 3 and 4), including the reach table, the two kinds of rule, the two forms of exception, the authority paragraph and the table of import edge kinds; then "The baseline" with rule B1.
- [ ] 1.3 Layout rules L1 to L5, then the unnumbered guidance on when a directory deserves to be a module.
- [ ] 1.4 Door rules D1 to D5, the unnumbered guidance (one door, types through `index.ts`, the door as contract) and the sample door.
- [ ] 1.5 Declaration rules M1 to M3, with the field table, the JSON example with both optional fields and the sentence that the names in the example are illustrations.
- [ ] 1.6 Context rules C1 to C3 with the stated reason, the sentence about `node:fs` directly under C3, the unnumbered guidance and the sample.
- [ ] 1.7 State rules S1 and S2 with their scope sentence and the sample.
- [ ] 1.8 Layer rules Y1 to Y3, with the opening sentence that links `architecture.md`, the direction table, the two consequences in prose, the unnumbered guidance and the closing sentence about the module catalogue.
- [ ] 1.9 Tier rules T1 to T4, within 20 lines.
- [ ] 1.10 Relocation rules R1 to R5 with the shim sample, and the closing section "Changing these conventions".
- [ ] 1.11 Check every TypeScript sample by eye against L1, D2 and D3: relative imports with `.ts`, `import type` for types, no `export *` outside the shim sample, no local declaration in the sample door.

## 2. Links (spec: "One tracked conventions document")

- [ ] 2.1 `docs/README.md`: the line of design Decision 1 item 2, in "Contribute", after the `CLAUDE.md` line.
- [ ] 2.2 `docs/architecture.md`: the one paragraph of design Decision 1 item 3 at the end of "Layers". No other edit.
- [ ] 2.3 `CLAUDE.md`: the section of design Decision 1 item 4, after "Feature catalog", at most 15 lines, with the Markdown link and the scope of C2 and C3.

## 3. Self-check against the spec

- [ ] 3.1 Every id of design Decision 5 appears exactly once as a bold rule marker: for each of B1, L1-L5, D1-D5, M1-M3, C1-C3, S1-S2, Y1-Y3, T1-T4, R1-R5, `grep -c -F '**<id>.**' docs/module-conventions.md` prints 1 (31 rules in all), and each rule carries `_Static._` or `_Review._` as Decision 5 gives it (20 static, 11 review). Every "In review:" part of Decision 5 is present with those words.
- [ ] 3.2 `wc -l docs/module-conventions.md` is at most 400.
- [ ] 3.3 The document contains no exclamation mark, in prose or in code samples.
- [ ] 3.4 The document names no directory as a module with a layer or a tier apart from the top-directory rules and marked illustrations, holds no measured counts of today's tree, has no `types.ts` entry, and does not describe the checking program or the format of the baseline (design Decision 6).
- [ ] 3.5 "Recorded in the baseline" is defined once, in B1, and every rule that tolerates existing breaches uses those words. "Import edge" is defined once, in the vocabulary.
- [ ] 3.6 Each scenario of the spec delta can be answered from the document alone.

## 4. Docs

- [ ] 4.1 No `CHANGELOG.md` entry and no change to `docs/catalog/` (no verb, tool, hook, skill or setting is added).

## 5. The gate

- [ ] 5.1 `bun test tests/docs tests/scripts/ci-scope.test.ts --timeout 30000`: no new failure against 0.2 (`table-columns` covers the new file). The full suite is not required: no file a test executes changes.
- [ ] 5.2 `bun run fmt:check`, `bun run link-ratchet:check`, `bun run catalog:check`, `bun run check:paths`, `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check`, each on its own.
- [ ] 5.3 `git status --short` lists exactly the four files of rule 2 and this change's directory.
- [ ] 5.4 The wording rules of design Decision 2 item 5 hold in all four files.
- [ ] 5.5 Every relative link added in the three edited files and in the new document resolves to an existing file.

## 6. Summary

- [ ] 6.1 Write a summary: the four files and their line counts, the result of each check of sections 3 and 5, every deviation from `design.md` with its reason, and every fact of "Context" that did not match the tree.

## 7. Archive

- [ ] 7.1 Archive the change as `openspec/project.md` describes, so that `openspec/specs/modularity-conventions/spec.md` ships with it.
