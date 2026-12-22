# Module `core/brain/link-graph`

The domain module of Open Second Brain that owns the links between pages: the backlink index with its aliases, unlinked mentions and concept clusters, the audit of a map of content, the writing form of wiki links, the measures and communities of the document graph, and the associations and repairs proposed from them. It is used through its door, `src/core/brain/link-graph/index.ts`. The door exports `openLinkGraph()` and the types; every operation is a member of one of the 15 groups of the link graph handle, loaded with its own files at the point of use, and the groups with their files are pinned in `tests/helpers/link-graph-groups.ts`, to which `tests/contract/link-graph-door.test.ts` and `tests/contract/link-graph-loads.test.ts` hold the opener. The promises below are tested through that door in `tests/contract/link-graph-promises.test.ts`, and the loads of the commands and tools in `tests/cli/link-graph-routes.test.ts` and `tests/mcp/link-graph-routes.test.ts`.

A caller supplies the vault root or the open search store, the observation instant, the home folder of a mining run, and the operations of the policy, rules, claims and notes modules an operation reads; the ports that name them are types of this door. An operation refuses a value without a member it reads with an error that names the member, before it reads or writes anything (`tests/core/brain/link-graph/caller-operations-required.test.ts`). A synchronous reader outside the module, such as the doctor pass, the digest and the explorer, takes `buildBacklinkIndex` from its own caller the same way.

No name a kernel door declares is an export of this door or a member of a group. `core/text` declares the choices of the wiki link form (`WIKI_LINK_FORMATS`, `isWikiLinkFormat`), and `core/paths` the length limit of a mined key and the refusal code of a machine with no vault. The parser of a wiki link body lies outside the module in `src/core/brain/wikilink.ts`.

## State

A graph snapshot belongs to the open search store it was read from, a path index to the walk that built it, and the mentions already seen to one mining run; closing the owner releases them, and the module holds no value between calls. On disk the module keeps the proposals, dismissals and derived pages of its lanes and the staged hub candidates. A stub note, a signal without its session reference and a mined mention are written by the modules that own notes, signals and the continuity log.

## Promises

1. Backlinks keep identity and visibility: an alias and the canonical name are one target, a page never links to itself, two headings are two references, and a source the caller may not see adds neither a link nor a failure to an index or a cluster.
2. Normalization changes only a uniquely resolved path: labels, headings, blocks, code and unknown targets stay as written, an ambiguous target is left alone and reported once, and the preserving form returns the same text.
3. Graph measurements follow the index revision: self links and unknown endpoints do not count, two linked pages are one edge in whatever direction and number, and a closed index answers nothing.
4. Mining protects private input and bounds its writes: a turn with a private region is withheld whole, no secret and no home folder reaches the log, a repeated import adds nothing, and the keys beyond 512 in one session are counted and not written.
5. Repairs need evidence and confirmation: every repair is a plan unless it is applied with its exact phrase, a proposed edge that resolves to nothing readable fails the gate, a detached signal keeps its observation, and one run writes at most 25 changes by default.
6. State follows its owner: vaults, open indexes and mining runs of one process do not affect each other, and a closed one can be closed again and refuses further work.
