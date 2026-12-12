# Tasks: pulse-writing-language

## 1. Tests first

- [x] 1.1 No `brain_pulse` answer or refusal names a board language, on a store an earlier release gave one (`tests/core/pulse/writing-language.test.ts`).
- [x] 1.2 A spoken text in the Latin script and in three scripts outside it (an alphabet with case, a caseless script written without spaces between words, a right-to-left script) is accepted, whatever tag the write states or an old record holds.
- [x] 1.3 A store with an old `pulse.language` record behaves as one without it; a write appends no setting; the settings verb names no such setting.
- [x] 1.4 The session block and the turn reminder carry the one instruction and no tag.
- [x] 1.5 The change document: per-change tags and the top-level value; an owner-made and a product-made change silent with a key (`tests/core/pulse/sentence-key.test.ts`).

## 2. Build

- [x] 2.1 Remove the setting, the seed, the language fields of the answers, the language lines and the script rule.
- [x] 2.2 The instruction in every place the pulse rules are told.
- [x] 2.3 The tag on the records, the fold, the snapshot, the diff, the queue and the document.
- [x] 2.4 The voice rule: no fixed sentence spoken.
- [x] 2.5 The pages: no language in the header; `lang=""` on record texts.

## 3. Docs

- [x] 3.1 `docs/mcp.md`, `docs/brain-store.md`, `docs/cli-reference.md`, `docs/pulse-web.md`, `FORMAT.md`, the catalog, the skill and its Codex mirror, the aider template, `CHANGELOG.md`.
