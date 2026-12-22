# Module `core/text`

The text module of the kernel of Open Second Brain: the normal form two texts are compared in for duplicates, and the name of the caller's own vocabulary nearest to a mistyped one. It is a tier 0 module, used through its door, `src/core/text/index.ts`; its door is tested in `tests/contract/kernel-text-integrity.test.ts`, and the names the door exports in `tests/contract/kernel-doors.test.ts`.

The door also exports `WRITE_REFUSAL_NEXT_COMMAND`, the command a write refusal names, lowered from the policy module for `core/rules`, and `readLabels`, the reader of a note's labels that the claims and decision model doors re-export by name. It holds pure claims facts lowered from the claims module, in files of their subject: the topic key with the quote folds and the shape pass it is built from beside the dedup normaliser, and the contamination marker, the provenance level and the provenance trust ordering beside the untrusted-source stamps. Beside the plain-text pass it holds the wiki-link output format vocabulary lowered from the link graph module: the choices `WIKI_LINK_FORMATS`, the validator `isWikiLinkFormat` and the type `WikiLinkFormat`, which the configuration reader, the links command and the link graph's normalizer take from this door.

It holds the scan of a text for hardcoded home paths, `scanHardcodedPaths` with `HYGIENE_ALLOW_MARKER`, that the hygiene check of the installer and the advisory of a note write share.

## State

The module owns no state. It keeps no cache, no handle, no registry and no value that outlives a call, and it reads no file, no environment and no clock. Its module-level values are fixed limits. Every result is a value computed from the arguments of the call and returned to the caller.
