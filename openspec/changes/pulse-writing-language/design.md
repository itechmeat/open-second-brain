# Design: pulse-writing-language

## D1. The one instruction

`src/core/pulse/language-rule.ts` holds the instruction, fixed English text naming no language. The server instructions' core renders it in place of the sentence that pointed at the board language, so the core keeps its length (91 characters for 92) and every pinned offset before the cut at 4096 holds. The description of `owner_language` of `brain_pulse` (the tool's own description is held to 300 characters), the session block (the line under its header), the turn reminder, the brain-memory skill and the aider context template carry it once each. The reply hook's context names no language.

## D2. The tag of a write

The handler records `owner_language` on the agent's records of the write whose kinds carry the agent's own words (a raise, a transition, a session's work lines, a rename), only when it is a tag by the shape a release before checks on a raise, so no record this release writes is refused by an earlier reader. The fold reads it back only from a record whose authority is the agent's (`statedLanguage`) and carries it on the diff entry, the work lines block and the record reference of a rename; the snapshot keeps it on entries and blocks; the diff copies it to the change. A queue an earlier release wrote restores it from the record's entry where reachable, else `null`.

## D3. No fixed sentence spoken

`spokenOfChange` takes the actor. A fixed sentence is never spoken: a change an agent made speaks `spoken_summary`, the summary's first sentence (the writer's words), a change the owner or the product made is silent with `spoken_summary` kept. Project changes are silent. A queue an earlier release wrote, whose `spoken` held a fixed sentence, is delivered by the same rule.

## D4. Compatibility

The snapshot keeps `language` `en` and `language_seeded` `false` because a release before refuses a snapshot without them, and keeps `pulse.language` in `settings_applied` so a release before on the same machine does not rebuild it in a loop. The document's top-level `language` stays a string because a consumer's ingest rejects a document without it. An older release on another machine of the same store keeps reading `pulse.language` and naming it; the records this release writes stay valid to it.

## D5. The page's language

The root of the web page stays `lang="en"`, the language of its fixed words. Every record text (summaries, details, work lines, answers, names) is already marked `dir="auto"`; it is now also marked `lang=""`, language unknown, which is correct for text of an unknown language inside an English page: assistive technology does not read it with English rules. The tag of a change is not used for the page: items carry no tag of their own, and a tag stated by one write does not cover the texts of another.
