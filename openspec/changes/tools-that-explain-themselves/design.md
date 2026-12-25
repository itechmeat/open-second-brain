# Design

## Context

What the code holds today, read before this design:

1. `tools/list` sends `name`, `description`, `inputSchema` and `outputSchema` (`handleToolsList`, `src/mcp/server.ts`). Without annotations the protocol's defaults apply: not read-only, destructive, open world. A host that reads them treats every tool as dangerous.
2. Every tool declares `kind`, `read` or `write`, by its strongest form (`src/mcp/tool-contract.ts`). `tests/mcp/token-access-reads.test.ts` and `tests/mcp/token-access-read-tools.test.ts` compare the bytes of a brain before and after each read, so kind `read` is proven. Three reading tools leave a record of the call when the caller asks for one with `telemetry` or `receipt`. No tool says whether a writing one only adds or also replaces and deletes.
3. A refusal for an unknown argument names it and the closest declared name, and counts the declared ones without naming them (`src/mcp/argument-guard.ts`). The names stand only in the structured part, which a model may never see. A refusal for a missing argument names that one alone.
4. `brain_query` reads one preference by id. No read takes the id of a signal. More than one selector is refused.
5. Nothing reads a `deprecated` line of a `SKILL.md`. Both ways of offering skills go through `rankSkillCandidates` (`src/core/surface/skill-attach.ts`).

## Goals and Non-Goals

Goals: a host can tell a read from a deletion; a refused call shows the way in one step; several memories come in one call; a caller that fills every selector is answered; a retired skill leaves the offers and stays readable.

Non-goals: no new tool, command, setting or hook; nothing new is stored; no right changes. Ids of search chunks and the note reads are not part of this change. Nested arguments stay unchecked, as `argument-guard.ts` states.

## Decisions

### D1. Marks

1. `readOnlyHint` is `kind === "read"`. Nothing else sets it. It speaks of the content of the brain. The product's own records of a call and its daily upkeep, which any request may set off, are not counted, and neither is a record the caller asks for in the call.
2. `destructiveHint` is sent for writing tools only, from a new field `replaces: true | false` of the tool's registration. The strongest form decides. In doubt it is `true`, the protocol's own default. "Replaces" means that content can be gone afterwards: a change that keeps the former content readable in the product only adds. A view, an index, a cache or a snapshot of the same day that the product derives itself is no such content.
3. `openWorldHint` is `false` except for the tools that can start a program outside the product: an agent, a resolver or a command the owner declared, the commands of a host, `codegraph`, `git`. The registration says so with a second field. A process of the product itself does not count, nor does a tool of the system that packs, protects or watches its files, and an embedding endpoint or a decision model the owner configured is part of the brain.
4. `idempotentHint` is not sent: its default, "no", is true or harmless, and a "yes" would need a proof for each tool.
5. The marks are the same for every caller and profile. No check of rights reads them.
6. The server that gives the agent of a dream its three own tools for one run is no surface of a client and lists them without marks.
7. The field lives in the registration files, one word per tool, and the composition carries it to the list. A writing tool without it, and a reading tool with it, fail by name when the table is composed. The list and the scripts that measure and record it share one projection.

Rejected: the marks in each definition, because `kind` and they could then disagree; a list of destructive tools in `compose.ts`, which holds no list of items by its own rule; `brain_search` as read-only, because it stores what was opened.

### D2. Guidance in a refusal

1. After the present sentence for an unknown argument, the message holds `Send: <tool> <call>`, built from the schema and the names of the caller's call: known arguments stay by name, a mistyped one takes the suggested name, missing required ones are added. Every value is a placeholder of the declared type (`"<string>"`, `"<true|false>"`, `1`, `"positive|negative"`). A flag is never shown as a finished `true`, because the caller may have sent `false` to ask for a preview.
2. A call that would be empty is replaced by `Arguments: <the declared names>`.
3. A call that a handler refused as invalid gets the same sentence when a check of its top level against the schema finds a missing required argument, a wrong type or a value outside its list, and the refusal names that argument. A refusal for another reason, such as a feature that is off, gets nothing added. The check runs only after a refusal, so an accepted call costs nothing and nothing new is refused.
4. No value of the caller is repeated in the added text. What the refusals say today, some of them with the value, does not change. The structured part of the refusal is unchanged.
5. The code stays in `src/mcp/argument-guard.ts`, which every tool call loads already, and is called from `invokeToolHandler`, which serves `tools/call` and the commands. A refusal of a read token, of a frozen vault or of a running migration gets nothing added.

It promises what the schema declares. A tool that demands more in one of its forms says so itself.

### D3. Memories by id

1. `brain_query` takes `ids`, 1 to 20 texts. The answer is `{mode: "ids", items}`, one row for each asked id in the asked order, a repeated id repeated.
2. The row of a `pref-` or `ret-` id is `{id, found: true}` with the `preference` and `evidence` of its single read. The row of a `sig-` id is `{id, found: true, signal}` with the fields the answer for its topic gives it.
3. Unknown, malformed and withheld are one row, `{id, found: false}`. A readable record whose page is damaged gives `{id, found: false, reason: "unparseable"}`, so the fault is named and the others are answered. Under an owner scope it is a plain miss, because the owner of a damaged page is unknown. The read of one `preference` keeps the parser's error.
4. Reading by id hides nothing for its age: a preference past its expiry is found, as in its single read, and so is a signal, with its `expiration_date`. A signal that was corrected away or still waits in the pending folder is not found, as in the answer for its topic.
5. The log is read once for the whole call, and only when a rule is among the ids. The page of a signal is found by its name, not by reading the folder.
6. A list that is empty counts as not sent, as an empty text does today.

### D4. The narrowest selector

1. One function in `src/mcp/coerce.ts` takes the selectors in their documented order, each with a way to try it, and returns the applied one, its answer and the ignored ones. The order of `brain_query` is `preference`, `ids`, `topic`, `since`.
2. A preference finds something when its single read would answer, and a damaged page of it ends the call with the error of that read, because the record is there (under an owner scope its owner is unknown, and it is a miss); `ids` when one row is found, `topic` when it has a signal, a rule or a log event for the caller, `since` when an event is left for the caller.
3. With more than one selector the answer holds `selector: {applied, ignored: [{name, reason}]}`, with `lower_precedence` for those after the applied one and `not_found` for those passed over. A selector the caller may not read is `not_found`, so the receipt tells nothing about hidden records. With one selector the answer is byte-identical to today's, but for a `topic` under an owner scope: its rule is now selected under that scope, so a foreign rule is absent as an unknown one is. Before, its log rows were still answered, and they would now decide which selector is applied.
4. When nothing finds anything, the first one sent answers as if it stood alone: a preference with its refusal, the others with their empty answer and the receipt.
5. `at` and `show_expired` belong to `topic`. Beside a sent `topic` that is not applied the entry of `topic` names them, `{name: "topic", reason, arguments: ["at", "show_expired"]}`; without `topic` they are refused as today. A caller that fills every argument fills these too, and the receipt keeps the omission visible.
6. A value of the wrong form stays refused before any selector is tried, also for a selector that would be ignored.
7. One telemetry row is written for a call. It names the applied selector alone, with `ids` as a kind of its own, and the number of found rows. It holds no id and no ignored selector.

### D5. Retired skills

1. `deprecated: true` or `deprecated: <reason>` in the front matter retires a skill. `false` and an empty value do not.
2. `rankSkillCandidates` drops a retired skill before it counts words, so it changes no other score.
3. `list_skills` and `get_skill` add `deprecated`, `true` or the reason, to a retired skill only.
4. A retired local copy still hides a shipped skill of the same name: neither is offered.
5. A retired skill still covers the page it was made from, so the page is not proposed as a new skill.

## Units, loads and records

| Task | Unit and door | Loads | Built again |
|---|---|---|---|
| Marks | entry unit `src/mcp` | no new file | MCP snapshots |
| Guidance | entry unit `src/mcp`, `argument-guard.ts` | no new file | none |
| Ids and selectors | `src/mcp`; the read of a signal behind the group `records` of the door `src/core/search` | no new file; the group's file is loaded by the tool today | MCP snapshots, Hermes schemas |
| Retired skills | `src/core/surface` | no new file | none |

No task writes to disk, adds an import to a `module.json` or loads a file more than today. `brain_query` is in the census of readers of private pages already; its new read of a signal goes through the same check of reach. The OpenClaw bundle is built again if a changed file is part of it. Nothing depends on a path separator, a file held open, a signal of the system or a line end; the front matter is read by the parser that serves every platform today.

## Verification

None of the laws touches a protocol with a model.

| Behaviour | Level | Sentences | Pair or fault | Check |
|---|---|---|---|---|
| Marks | law | `readOnlyHint` is true exactly for kind `read`; every writing tool states whether it replaces, and one whose name or whose enum values delete or overwrite says yes or has a stated reason; each profile lists and refuses the same tools as before | `brain_delete_by_source` registered as only adding | `tests/mcp/tool-annotations.test.ts` |
| Guidance | law | the shown call has only declared names and every required one, and passes the guard and the top-level check once filled; the call stays refused; no value of the caller is in the added text | a placeholder taken from the value of the caller; the unknown name kept in the call | `tests/mcp/call-guidance.test.ts` |
| Ids | law | each row equals the single read of its id, in the asked order; an unknown, malformed or withheld id is one and the same row and the others are answered | rows in the order of the folder; the check of reach left out for signals; a repeated id answered once | `tests/mcp/query-selectors.test.ts` |
| Selectors | law | exactly one selector is applied, the first in order that finds something; applied and ignored together are the selectors that were sent; the answer without `selector` equals that of the applied one sent alone; an unknown argument stays refused | the last selector that finds something is applied; the receipt names another one than the answer | `tests/mcp/query-selectors.test.ts` |
| Retired skills | example | a retired skill is never offered, also when the turn repeats its name; `get_skill` returns it with the mark | the same skill with and without `deprecated: true` | `tests/core/surface/skill-retirement.test.ts`, `tests/mcp/skill-tools.test.ts` |

## Risks

1. The marks are hints, and a host may ignore them. They cost about 9 KB in a list of about 183 KB.
2. A tool with one harmful form is marked as a whole, so a host may ask before a harmless call of it. The protocol knows only tools, and an unmarked tool counts as destructive today.
3. A tolerant read can answer a question the caller did not mean. The receipt names what was ignored, and the order runs from narrow to wide.
4. An older version ignores `deprecated` and offers the skill as before.
