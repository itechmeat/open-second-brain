# Module `core/text`

The text module of the kernel of Open Second Brain: the normal form two texts are compared in for duplicates, and the name of the caller's own vocabulary nearest to a mistyped one. It is a tier 0 module, used through its door, `src/core/text/index.ts`; its door is tested in `tests/contract/kernel-text-integrity.test.ts`, and the names the door exports in `tests/contract/kernel-doors.test.ts`.

The door also exports `WRITE_REFUSAL_NEXT_COMMAND`, the command a write refusal names, lowered from the policy module for `core/rules`, and `readLabels`, the reader of a note's labels, which the claims files and the label command and tool take from this door and the decision model door re-exports by name. It holds pure claims facts lowered from the claims module, in files of their subject: the topic key with the quote folds and the shape pass it is built from beside the dedup normaliser, and the contamination marker, the provenance level and the provenance trust ordering beside the untrusted-source stamps. Beside the plain-text pass it holds the wiki-link output format vocabulary lowered from the link graph module: the choices `WIKI_LINK_FORMATS`, the validator `isWikiLinkFormat` and the type `WikiLinkFormat`, which the configuration reader, the links command and the link graph's normalizer take from this door. It holds the read half of the knowledge-pack provenance stamp beside the session stamp, and the deterministic session codec, lowered from the rules module, beside the plain-text form.

It holds the scan of a text for hardcoded home paths, `scanHardcodedPaths` with `HYGIENE_ALLOW_MARKER`, that the hygiene check of the installer and the advisory of a note write share.

It holds the pure detector of the context guard, `maskPromptInjection` with `CONTEXT_GUARD_PLACEHOLDER`: it returns the text unchanged when no prompt injection pattern matches, and the placeholder in place of the whole text when one matches in the text or in the fields of its source, with every reason found. The guard of the policy module composes it with the fence of untrusted content, and the preview of a knowledge pack reads it directly, so no caller of either supplies a detector.

Beside the plain-text pass it holds `describe`, the short name of a value a validation message shows, lowered from the field checks of the policy module, whose blocks and the dream module read it here.

## State

The module owns no state. It keeps no cache, no handle, no registry and no value that outlives a call, and it reads no file, no environment and no clock. Its module-level values are fixed limits. Every result is a value computed from the arguments of the call and returned to the caller.
