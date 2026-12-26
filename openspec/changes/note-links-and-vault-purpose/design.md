# Design

## Context

What the code holds today, read before this design:

1. `src/core/brain/link-graph/graph-index.ts` builds the neighbours of every note with their direction from the resolved links of the search index, keeps the counts and an undirected list, and drops the directions. `brain_backlinks` answers for pages of the brain only. No path search exists.
2. The door `src/core/brain/link-graph/index.ts` opens groups on demand. The module may import neither the search nor the serving side.
3. Which notes a caller may read is asked of one judge, `readableAtContextReachOrUndefined` (`src/mcp/brain/reach-readable.ts`): reach, the owner gate, and the marks of the page.
4. `src/core/search/dangling-targets.ts` already tests whether a page still names a target outside its private regions, for links that resolve to nothing. In the front matter it looks for the target as a part of the text, which can find a target in an unrelated word.
5. `src/mcp/instructions.ts` builds the handshake from the segments of `src/mcp/instruction-segments.ts`. Hosts cut it at 2,048 or 4,096 characters. The last guard sentence ends at 3,944 characters in the full scope, 2,653 in the writer scope and 4,088 in the catalog scope with an agent name of 64 characters (`tests/mcp/pulse-instruction-offsets.test.ts`).
6. `src/core/brain/vault-instruction-file.ts` reads the instruction file (`VAULT.md`, or the one `link_graph.vault_instruction_file` names). `brain_context` gives it to a caller at the caller's reach: a private file is not there, a private region is replaced. The handshake does not read it.

## Goals and Non-Goals

Goals: one call shows what a note is linked to, and one shows how two notes hang together; an agent with several vaults reads what each is for before its first call.

Non-goals: no command, setting or hook; nothing new is stored and the index is not changed; no weights, kinds or texts of links in the answer; no other chain than the shortest; no change of which links the index resolves; no purpose for a machine without a vault.

## Decisions

### D1. The answer of `brain_note_links`

1. Kind `read`. Arguments: `path` (required), `to`, `limit` (1 to 200, 50 when absent; it cuts the rows and has no meaning for a chain).
2. Without `to`: `{path, links: [{path, directions}], total}`. `path` is the resolved one. `directions` is `["outgoing"]`, `["incoming"]` or both in that order, and holds the directions that are open to the caller. `total` counts all rows before the cut.
3. With `to`: `{path, to, connected: true, hops, chain}`, where `chain` is the notes in order; every note but the first has `directions`, the directions of the link between it and the note before it, seen from the note before. Without a chain: `{path, to, connected: false, max_hops: 6}`, never an empty chain.
4. `limit` is a cap of a report with an exact total and not a cursor: below local reach every row is judged for its total, so a second page would judge all of them again, and a note with more than 200 partners is an index page whose text lists them.
5. The tool has no preview budget, which would hand out a stub of 2,000 characters in place of the default 50 rows. The limit bounds the answer.

### D2. The name of a note

Resolved over the notes the caller may read, in this order: the exact path, the path with `.md`, the file name with or without `.md` when only one readable note has it. The name is put in the form of the index first (`canonicalNotePath`): letters composed and, on Windows, `\` as `/`. A path comes before a file name: with `Plan.md` and `a/Plan.md` in the vault, `Plan` means the first. A file name that fits several readable notes is refused with the request for the path and without listing them. Unknown and unreadable are one refusal, which also says that a note written after the last index run is not in the index yet. Judging the candidates of a name reads the pages that carry that name and no other.

### D3. The graph and the chain

1. The graph is built from what was written, not from what the index resolved: every link with its written target, and the notes that target can mean by the rules of the index: the exact path, the path with `.md`, a nested note with that file name when it is the only one, an alias for a link in double brackets when no note has that file name. The rules are those of `src/core/search/store/links.ts` and `aliases.ts`; a test holds the two equal when everything is open. A name is resolved among the notes of the caller who asks, so a hidden note neither takes a link away nor makes a name ambiguous.
2. A breadth-first search from `to`, at most six steps, gives the distance of every note over all possible links. It reads no page. Each written target is unfolded once in each direction, so a name that many notes share costs no more than its links.
3. From `path` a walk goes down those distances, neighbours in the order of their paths. A note, a link and the meaning of a written target are judged when the walk reaches them, once, and the judgement is kept; a note from which `to` is not reached is remembered as dead. A step is open when one of its directions is, and both directions of the steps of the answer are judged. The first walk that arrives is the shortest chain whose paths come first in order.
4. When every chain of that length is closed, the search runs again without what was found closed. Each round that fails raises the length by at least one, so at most six rounds run.
5. Pages are read only for notes that stand on a shortest possible chain and for notes whose name such a chain depends on. The answer equals that of a plain search over the graph the caller may read.
6. The order of paths compares code units, so that it does not depend on the locale of a machine. Of several notes with one alias the first in the order of the index is meant, which compares the bytes of UTF-8.

Rejected: a search that removes one closed note and starts again, which can restart once for every hidden note; a filter over the whole graph before the search, which reads every page below local reach; the resolved links of the index as the graph, because a name has to be resolved for the caller who asks.

### D4. What is there for the caller

1. A note counts when the shared judge lets the caller read it and its file is still in the vault. The second holds at every reach. The index composes the letters of a file name; at local reach with the owner gate off a file whose name stands decomposed on a file system that keeps the two apart is found all the same. The shared judge, which is asked below local reach and with the owner gate on, does not find it, so that note is closed there, as for every tool. Records of the store are no notes and have no links in the index.
2. Below local reach a link counts only when the page it stands in still has it in open text: the links are extracted from the present text without its private regions and from the open front matter with the same functions the indexer uses, and compared with the written target the index holds, its kind included. A comparison with a part of the text is not enough. A link that was removed from the page after the last index run is therefore not told either. An alias counts only when it stands in the open front matter of its page.
3. The test leaves `dangling-targets.ts` for a file of the search module that both callers use; the answers for links that resolve to nothing keep their present tests.
4. Judges arrive at the graph as functions. The graph code never learns why a note is not there, and its answer holds nothing about it: no count, no note, no difference in the refusal.
5. The time of a call may differ with the number of notes judged. This is so for every filtered read of the product and is not hidden.
6. A link inside a code block that the index cut into two pieces is held by the index and not found in the whole page: a remote caller misses it, a local one sees it. That is the closed side. So is a reference link whose brackets hold a line end other than a line feed right before another opening bracket: such links are read as if a line ended there.
7. The time to read a page grows with its length: the patterns for links pass over an opening that starts no link in one step. What they find is what it was, so the index does not change.

### D5. The purpose

1. `purpose:` in the front matter of the vault's instruction file, on one line. One reader, `readVaultPurpose`, stands beside `readVaultInstructionFile` and uses it at the caller's reach, as `brain_context` does. The two callers share the function that builds the reach. The handshake reads it with private text withheld as a tool call does, and shows a path of the host as the answers of the tools do, before the text is cut.
2. The text becomes one line: control characters and characters that are not seen go, those that turn the direction of text included, white space is joined, a double quotation mark becomes a single one, and after 110 characters it is cut at the last word. The joiners of some letters and symbols are among the characters that go: left in, they would hide a path of the host. Without them a path can stand joined to a word, where it is not recognised either: below local reach a line that held such characters and names a folder of the host is no purpose, unless `expose_host_paths` lets such paths be shown. Paths are looked for in the text as written and again in the line, because a folder whose own name holds two spaces or a double quotation mark does not read as its name in the line. A single word, or one that follows nothing but placeholders of private regions, longer than that is cut without splitting a character. A field that is no text, is empty, holds only the mark of a block of several lines (`|` or `>`, which the reader of front matter does not follow) or only the placeholder of a private region is no purpose.
3. The paragraph is `Vault purpose, in the owner's words: "<purpose>"`, at most 149 characters. It is a quoted description, because a synchronised file can hold anything, and it stands after the guards.
4. It is a paragraph of its own with a fixed place in every scope: directly after the guard sentences of the pulse board, also where those are withheld. The guard sentences of the task board follow it. In the full scope the last of them then ends at 4,095 at most. In the catalog scope it ends at 4,088 without a purpose, so with one, and only then, the heading paragraph of that scope and the paragraph that begins with "Do not invent substitute workflows" stand behind the board text, and the last guard ends at 4,063. In the writer scope the paragraph on the rarer mechanics of the board follows the purpose and then ends at 4,239 at most, where change `pulse-notices` asked for 4,096. With a purpose this is allowed: a host that cuts there loses the last sentences, about `owner_language` and the spoken text, and both stand in the schema of `brain_pulse` as well. The check of that length stays as it is for a text without a purpose and gets a second figure for one with it.
5. Any error of the reader means no purpose. `brain_context` still tells a local caller why the file could not be read; a caller below local reach is not told that there is a file.
6. A server that defers its instructions sends none, so no purpose either; `brain_context` gives the file.

## Where it lives

| Piece | Unit and door | Loads |
|---|---|---|
| the graph of written links, `linkedNotes`, `shortestChain` | `core/brain/link-graph`: `note-links.ts`, pure, new group `noteLinks` of its door; the present snapshot of `graph-index.ts` is not changed | the group is loaded on the call; no import is added to `module.json` |
| all written links, and all aliases | `core/search`: `store/links.ts` and `store/aliases.ts`, two methods of `Store`, named in the port of the graph (`graph-store.ts`) | in files loaded today |
| the links and aliases of a page in open text | `core/search`: `open-links.ts`, a group `openLinks` of its door | with that group, and below local reach for the links that resolve to nothing |
| the definition of the tool | `src/mcp/brain/knowledge-tools.ts` beside `brain_bridges`, its two limits in `knowledge-lane-tools.ts`; registered at the end of the table by the owner file of the module, outside the frozen `BRAIN_TOOLS`, as `brain_search_fields` is | no new file at the start of a server |
| the handler | the arguments and the errors in `src/mcp/brain/knowledge-lane-tools.ts`, the answer in `src/mcp/brain/note-links-tool.ts`, imported on the call | the second on the call only |
| the purpose | `src/core/brain/vault-instruction-file.ts`, which every server loads today; the paragraph in `src/mcp/instructions.ts` and `instruction-segments.ts` | none |

Hooks and commands load nothing new. Nothing is written to disk. The tool is a new reader of pages below local reach and joins the register of surfaces that respect visibility (`src/core/search/visibility-surface-registry.ts`) and the generated tests of remote readers.

Built again: the MCP snapshots, the catalog index, the caller lists under `boundaries/`, the OpenClaw bundle when its inputs changed. The vendored Hermes schemas stay, because the tool is not among the memory tools.

Windows and macOS: paths of the index hold `/` on every system, and a caller's `\` is folded on Windows, where it separates folders; elsewhere it is a character of a name. A file system that ignores case is not guessed: a name is compared exactly. The index is closed before the answer is returned, so no file stays open. Line ends of the instruction file do not matter, because white space is joined.

## Cost

A handshake reads one small file more. `tools/list` holds one tool more. A call of the tool opens the index, reads the graph once and closes it; measured on one machine with 10,000 notes and 60,000 links that is 40 to 60 ms, for rows and for a chain of four steps, at local and at remote reach. Below local reach the rows of one note read one page for each linked note, so a note with 1,075 linked notes took 430 ms there.

## Verification

None of the behaviours touches a protocol with a model.

| Behaviour | Level | Sentences | Pair or fault | Check |
|---|---|---|---|---|
| Links of a note | example | a row for each linked note with every direction that exists for the caller, counted once; no links give an empty list and an unknown name is refused by name; a note the caller may not read is in no row, not in the total and refused in the words for an unknown one | pair: Alpha links to Beta and Gamma links to Alpha give `outgoing` for Beta and `incoming` for Gamma; without the second link Gamma is in no row | `tests/mcp/note-links.test.ts` |
| Chain | law | the chain equals that of a plain search over the graph of readable notes and open links, written names resolved among them, with at most six steps, each with its direction; it is the same for every order in which notes and links are read; a chain that exists only through what the caller may not read gives the answer of no chain | fault: the walk returns the first chain it finds and not the shortest; the judgement of links is left out; names are resolved over all notes | `tests/contract/link-graph-note-links.test.ts`, `tests/mcp/note-links.test.ts` |
| Purpose | example | a handshake of the full, writer and catalog scope holds the purpose of its own vault; without a purpose the text is today's, byte for byte; every guard of the pulse board ends inside its present limit | pair: two servers with two vaults each show their own; the same vault without the file gives today's text | `tests/mcp/vault-purpose.test.ts`, `tests/mcp/pulse-instruction-offsets.test.ts` |

## Risks

1. The index can be behind the vault. Rows and chains tell what the index holds; notes that are gone are left out, and links written after the last run are missing until the next one.
2. A purpose is text of a file that may be synchronised. It is shown as a quotation after the rules, on one line and of bounded length. It can still mislead a reader who trusts it.
3. In the writer scope a host that cuts at 4,096 characters loses two hints that stand elsewhere too.
4. A host that cuts at 2,048 characters does not show the purpose in any scope while `brain_pulse` is offered: what guards the owner's authority comes first.

## Left out

1. A purpose for a machine that holds its brain without a vault: the instruction file is a file of the vault.
2. The words of the link and the kind of a relation in the rows: the page shows them.
3. A command for the shell: the call bridge serves every tool.
4. Links the index does not resolve today, for this tool as for the others of the graph: a link in double brackets with a heading, one with the file name and `.md` of a note in a folder (`[[Plan.md]]` for `a/Plan.md`; the whole path with `.md` is resolved), and a Markdown link with a path relative to its page. The description of the tool says that it shows the links the search index resolves.
