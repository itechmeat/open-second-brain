# Proposal

## Why

The pulse board named a board language (`pulse.language`, seeded from an agent's `owner_language`) in every answer, in the session block, the turn reminder and the page, and held a spoken text to that language's script. The owner's ruling: there is no board language in principle; the only prose on the board is what an agent writes, in the language it speaks with the user in its session, by default the user's language, and nothing forbids another language the user asks for. The product hard-wires no language other than English, its system words.

## What Changes

1. The setting `pulse.language`, its seed from `owner_language`, the `language` and `language_note` of every `brain_pulse` answer and refusal, `seed_warning`, the language line of the session block, the turn reminder and the reply hook, the language in the Markdown page's header and the verb's first line, and the rule that refused a spoken text for a letter outside the board language's script are removed. A `pulse.language` a store holds is ignored without an error.
2. One instruction, a fixed English text naming no language, is told once wherever the pulse rules are told: "Write every text on the board in the language you speak with the user, or one they ask for."
3. `owner_language` stays optional and is never refused; it seeds nothing and is recorded, when it is a tag, on the agent's records of the write.
4. A change no agent wrote carries the English fixed sentence in `text`, its key and values, and `spoken` `null`; no fixed sentence is put into `spoken` anywhere.
5. Every item, line and project change of the change document gains `language`, the tag the writing agent stated, else `null`; the top-level `language` stays a string, the newest such tag, else `en`.
6. `pulse/board.json` keeps `language` (`en`) and `language_seeded` (`false`) as constants for readers of earlier releases; the web page's `/board.json` keeps `language` `en`.
7. The web page stays `lang="en"` for its fixed words and marks every record text `lang=""`.

## Capabilities

### Modified Capabilities

- `pulse-board`: no board language; the one instruction; `owner_language` optional and never refused; no refusal of a text for its language or script.
- `pulse-trigger`: `language` on every change and the document's compatibility value; no fixed sentence spoken.

## Impact

1. Tool answers: `language`, `language_note` and `seed_warning` leave every `brain_pulse` answer; a read answer carries `note`, the ask rule's line.
2. Records: an agent's `pulse-transition`, `pulse-lines-session` and `pulse-rename` may carry `owner_language` (a field releases before ignore); a `pulse-raise` carried it before.
3. Settings: `pulse.language` is no setting; its records fold as an unknown key's and change nothing.
4. Change command document: `language` on item, line and project changes (additive, schema 2); `spoken` `null` on every change no agent wrote and on every project change.
5. Documentation: `docs/mcp.md`, `docs/brain-store.md`, `docs/cli-reference.md`, `docs/pulse-web.md`, `src/core/store/FORMAT.md`, the catalog, the brain-memory skill, the aider context template, `CHANGELOG.md`.
