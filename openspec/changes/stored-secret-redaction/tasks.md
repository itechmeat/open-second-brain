# Tasks

Each check is written and seen to fail before the code it guards.

## 1. Settings tables

- [ ] 1.1 Failing properties: a value beside a credential name is hidden in the note, a value beside any other name or beside a sentence stays, both layouts, with and without a header, private regions across rows
- [ ] 1.2 Read rows as settings in `src/core/sources/ingest/table-note.ts`, from the source cells
- [ ] 1.3 Failing property: the archived copy of a table differs from the source only in the hidden cells
- [ ] 1.4 Hide the same cells before the source is archived

## 2. Names that declare a credential

- [ ] 2.1 Failing properties: a field with a credential name is stored hidden for every type of value and keeps its private mark, the field names the product writes stay, references in `by_source` and `verdicts` stay
- [ ] 2.2 One test `keyHidesValue` in `src/core/redactor.ts`, used by the audit trail, the tables and the stored rows
- [ ] 2.3 Hide by name in `src/core/audit/continuity/redaction.ts`, with the sibling and argument shapes of the export

## 3. Shapes the redactor reads

- [ ] 3.1 Failing property and correction: a value hidden with token redaction off is hidden with it on
- [ ] 3.2 Failing properties and correction: a credential after a colour code, and nothing shown that was hidden before
- [ ] 3.3 Failing properties and correction: password share links
- [ ] 3.4 Time check on hostile input for each rule, and the comparison with the frozen earlier redactor

## 4. Sign-in secrets in received text

- [ ] 4.1 Failing properties: codes and login links are found, ordinary numbers, sentences and links stay, a private region beside a link stays closed
- [ ] 4.2 `stripSignInSecrets` with its named word list
- [ ] 4.3 Failing test and correction: captures
- [ ] 4.4 Failing tests and correction: one reading of a stored turn for import with its resumed part, session hooks, handoff note and its rebuild; filters and boundaries judge the original
- [ ] 4.5 Failing tests and correction: activity rows and stored session payloads
- [ ] 4.6 Failing tests and correction: ingested sources, page and archived copy; the source file keeps its bytes
- [ ] 4.7 A search of every file of a scratch vault and store for the synthetic code

## 5. Documentation

- [ ] 5.1 `docs/architecture.md`, `docs/how-it-works.md`, `docs/catalog/trust.json`, `docs/catalog/capture.json` and the generated index
- [ ] 5.2 `CHANGELOG.md` under Unreleased
- [ ] 5.3 Build `openclaw/index.js` again
